import {
  type Account,
  type Address,
  type Chain,
  maxUint160,
  maxUint256,
  maxUint48,
  type PublicClient,
  type Transport,
  type WalletClient,
} from "viem";
import {
  type Deployment,
  exactInputSingle,
  permit2Abi,
  stateViewAbi,
  testTokenAbi,
  universalRouterAbi,
  waitForBlock,
} from "@ticktock/shared";

/**
 * A scripted trader for the testnet soak (docs/PLAN.md step 14), standing in for the arbitrage bots a testnet doesn't
 * have. Each step swaps a random amount through the Universal Router: in a random direction while the price is within
 * `rangeTicks` of where it started, back toward the start once it's outside. It mints what it pays with: the test
 * tokens are their own faucet.
 */

export type TraderOptions = {
  publicClient: PublicClient;
  walletClient: WalletClient<Transport, Chain, Account>;
  deployment: Deployment;
  /** How far the price may wander from where the trader found it, in ticks. */
  rangeTicks: number;
  /** The largest trade, in orders (one base token each). */
  maxOrders: number;
  /** Uniform in [0, 1). */
  random?: () => number;
  log?: (entry: Record<string, unknown>) => void;
};

export type Trade = { zeroForOne: boolean; amountIn: bigint; tickBefore: number; tickAfter: number; gasUsed: bigint };

export function createTrader(options: TraderOptions) {
  const { publicClient, walletClient, deployment: d, rangeTicks, maxOrders } = options;
  const random = options.random ?? Math.random;
  const log = options.log ?? ((entry) => console.log(JSON.stringify({ time: new Date().toISOString(), ...entry }, (_, v) => (typeof v === "bigint" ? v.toString() : v))));
  const account = walletClient.account.address;
  const approved = new Set<Address>();
  let anchor: number | undefined;
  let orderValues: Map<Address, bigint> | undefined;

  async function tick(blockNumber?: bigint): Promise<number> {
    const [, t] = await publicClient.readContract({
      abi: stateViewAbi,
      address: d.stateView,
      functionName: "getSlot0",
      args: [d.pool.id],
      blockNumber,
    });
    return t;
  }

  /** One order (one base token) in each token's raw units. */
  async function loadOrderValues() {
    const decimals = (token: Address) =>
      publicClient.readContract({ abi: testTokenAbi, address: token, functionName: "decimals" });
    const base = 10n ** BigInt(await decimals(d.tokens.base));
    const quote = BigInt(d.price) * 10n ** BigInt(await decimals(d.tokens.quote));
    return new Map([
      [d.tokens.base, base],
      [d.tokens.quote, quote],
    ]);
  }

  async function send(request: Parameters<typeof walletClient.writeContract>[0]) {
    const receipt = await publicClient.waitForTransactionReceipt({ hash: await walletClient.writeContract(request) });
    if (receipt.status !== "success") throw new Error(`${request.functionName} reverted: ${receipt.transactionHash}`);
    // The next call must see this transaction: a lagging node would miss an approval and fail the swap's estimate.
    await waitForBlock(publicClient, receipt.blockNumber);
    return receipt;
  }

  async function step(): Promise<Trade> {
    orderValues ??= await loadOrderValues();
    const tickBefore = await tick();
    anchor ??= tickBefore;

    // Selling token0 moves the price down.
    const offset = tickBefore - anchor;
    const zeroForOne = offset > rangeTicks ? true : offset < -rangeTicks ? false : random() < 0.5;
    const input = zeroForOne ? d.pool.currency0 : d.pool.currency1;
    const orders = 0.1 + random() * (maxOrders - 0.1);
    const amountIn = (orderValues.get(input)! * BigInt(Math.round(orders * 1_000))) / 1_000n;

    await send({ abi: testTokenAbi, address: input, functionName: "mint", args: [account, amountIn] });
    if (!approved.has(input)) {
      await send({ abi: testTokenAbi, address: input, functionName: "approve", args: [d.permit2, maxUint256] });
      await send({
        abi: permit2Abi,
        address: d.permit2,
        functionName: "approve",
        args: [input, d.universalRouter, maxUint160, Number(maxUint48)],
      });
      approved.add(input);
    }
    const { commands, inputs } = exactInputSingle(d, zeroForOne, amountIn);
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);
    const receipt = await send({
      abi: universalRouterAbi,
      address: d.universalRouter,
      functionName: "execute",
      args: [commands, inputs, deadline],
    });

    const trade = { zeroForOne, amountIn, tickBefore, tickAfter: await tick(receipt.blockNumber), gasUsed: receipt.gasUsed };
    log({ msg: "trade", ...trade, hash: receipt.transactionHash });
    return trade;
  }

  return { step, anchor: () => anchor };
}

import { poolKeyOf, tickTockHookAbi } from "@ticktock/shared/browser";
import { ANVIL_KEY, anvilAccount, deposit, type LocalChain, slot0, startLocalChain } from "@ticktock/shared/testing";
import { createPublicClient, createWalletClient, erc20Abi, http, parseEventLogs } from "viem";
import { unichainSepolia } from "viem/chains";
import { privateKeyToAccount } from "viem/accounts";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { readPositions } from "../src/data/positions";
import { explainError, revertName } from "../src/lib/errors";
import {
  depositQuote,
  levelStepUp,
  type Market,
  marketOf,
  nearestSellBaseLevel,
  placement,
  positionStatus,
  type StartWith,
  strategyAt,
  type Token,
} from "../src/lib/market";

// The app's strategy math against the hook itself (docs/FRONTEND.md section 5.3): deposits built by `strategyAt` on a
// local chain with TickTock deployed and seeded, then the group and the level read back. The seed puts orders on
// both sides of the price, one level apart.

let chain: LocalChain;
let m: Market;
/** The groups the tests deposited into. */
const deposited: bigint[] = [];

async function token(address: `0x${string}`): Promise<Token> {
  const read = (functionName: "symbol" | "decimals") =>
    chain.publicClient.readContract({ address, abi: erc20Abi, functionName });
  return { address, symbol: (await read("symbol")) as string, decimals: (await read("decimals")) as number };
}

beforeAll(async () => {
  chain = await startLocalChain("e2e-app", 8846);
  const d = chain.deployment;
  m = marketOf(d, await token(d.pool.currency0), await token(d.pool.currency1));
}, 600_000);

afterAll(async () => {
  await chain?.stop();
});

const hookRead = <const F extends "getGroup" | "getLevel">(functionName: F, args: readonly unknown[]) =>
  chain.publicClient.readContract({ address: chain.deployment.hook, abi: tickTockHookAbi, functionName, args } as never);

describe("deposits built by the app's math", () => {
  const cases: [StartWith, number, number][] = [
    ["base", 0, 0],
    ["base", 2, 3],
    ["quote", 1, 0],
    ["quote", 4, 5],
  ];

  test.each(cases)("start with %s, spread %i, %i levels past the nearest", async (startWith, k, extra) => {
    const { sqrtPriceX96 } = await slot0(chain);
    // Further from the price: up for a first sell, down for a first buy.
    const away = (startWith === "base" ? 1 : -1) * levelStepUp(m) * extra;
    const s = strategyAt(m, nearestSellBaseLevel(m, k, startWith, sqrtPriceX96) + away, k, startWith);
    expect(placement(s.first.level, s.first.isBid, sqrtPriceX96)).toBe("ok");

    const payToken = startWith === "base" ? m.base : m.quote;
    const amount = startWith === "base" ? 10n ** BigInt(m.base.decimals - 1) : 300n * 10n ** BigInt(m.quote.decimals);
    const expected = depositQuote(s.first.level, s.first.isBid, amount);
    const levelBefore = (await hookRead("getLevel", [m.poolId, s.first.level])) as { askLiquidity: bigint; bidLiquidity: bigint };
    const balance = () =>
      chain.publicClient.readContract({ address: payToken.address, abi: erc20Abi, functionName: "balanceOf", args: [anvilAccount.address] });
    const balanceBefore = await balance();

    const receipt = await deposit(chain, s.sellLevel, k, s.startWithToken0, amount);

    const [event] = parseEventLogs({ abi: tickTockHookAbi, eventName: "Deposit", logs: receipt.logs });
    expect(event!.args.amount).toBe(expected.paid);
    expect(event!.args.liquidity).toBe(expected.liquidity);
    // The harness mints `amount` first, so the balance grows by what the hook didn't charge.
    expect(balanceBefore + amount - (await balance())).toBe(expected.paid);

    const g = (await hookRead("getGroup", [event!.args.groupId])) as { sellLevel: number; spreadIndex: number; isBid: boolean };
    expect(g.sellLevel).toBe(s.sellLevel);
    expect(g.spreadIndex).toBe(k);
    expect(g.isBid).toBe(s.first.isBid);
    deposited.push(event!.args.groupId);

    const levelAfter = (await hookRead("getLevel", [m.poolId, s.first.level])) as { askLiquidity: bigint; bidLiquidity: bigint };
    const added = s.first.isBid
      ? levelAfter.bidLiquidity - levelBefore.bidLiquidity
      : levelAfter.askLiquidity - levelBefore.askLiquidity;
    expect(added).toBe(expected.liquidity);

    const status = positionStatus(m, g, (await slot0(chain)).sqrtPriceX96);
    expect(status.label).toBe(startWith === "base" ? "Waiting to sell" : "Waiting to buy");
  });

  test("a first order on the wrong side of the seeded book reverts, and the app explains why", async () => {
    const { sqrtPriceX96 } = await slot0(chain);
    // Two levels past the price on the wrong side: a first sell below the price, with seeded bids in the way.
    const nearest = nearestSellBaseLevel(m, 0, "base", sqrtPriceX96);
    const s = strategyAt(m, nearest - 3 * levelStepUp(m), 0, "base");
    expect(placement(s.first.level, s.first.isBid, sqrtPriceX96)).not.toBe("ok");

    const error = await chain.publicClient
      .simulateContract({
        address: chain.deployment.hook,
        abi: tickTockHookAbi,
        functionName: "deposit",
        args: [poolKeyOf(chain.deployment), s.sellLevel, 0, s.startWithToken0, 10n ** 15n, 0n, anvilAccount.address, 2n ** 40n],
        account: anvilAccount.address,
      })
      .then(() => undefined, (e: unknown) => e);
    expect(["OrdersInTheWay", "LevelInRange"]).toContain(revertName(error));
    expect(explainError(error)).toMatch(/Pick (a|another) level/);
  });
});

describe("the portfolio", () => {
  test("finds every position by scanning sharesOf, and loses one once it's withdrawn", async () => {
    const d = chain.deployment;
    // The app's client knows the chain, so multicall finds Multicall3: the local chain forks Unichain Sepolia.
    const client = createPublicClient({ chain: unichainSepolia, transport: http(chain.rpc), cacheTime: 0 });
    const positions = await readPositions(client, d.hook, anvilAccount.address);
    for (const id of deposited) expect(positions.map((p) => p.groupId)).toContain(id);
    for (const p of positions) {
      const shares = await chain.publicClient.readContract({
        address: d.hook,
        abi: tickTockHookAbi,
        functionName: "sharesOf",
        args: [anvilAccount.address, p.groupId],
      });
      expect(p.shares).toBe(shares);
      expect(p.amount0 + p.amount1).toBeGreaterThan(0n);
    }
    // Nobody else holds anything.
    expect(await readPositions(client, d.hook, "0x000000000000000000000000000000000000dEaD")).toEqual([]);

    // Withdrawing a whole position, as the withdraw panel does at 100%, removes it.
    const target = positions.find((p) => p.groupId === deposited[0])!;
    const { result } = await chain.publicClient.simulateContract({
      address: d.hook,
      abi: tickTockHookAbi,
      functionName: "withdraw",
      args: [target.groupId, target.shares, anvilAccount.address, 2n ** 40n],
      account: anvilAccount.address,
    });
    // What it pays out is what positionOf said the position was worth, rounded down at most a few units.
    expect(target.amount0 - result[0]).toBeLessThanOrEqual(2n);
    expect(target.amount1 - result[1]).toBeLessThanOrEqual(2n);
    expect(result[0] <= target.amount0 && result[1] <= target.amount1).toBe(true);

    const wallet = createWalletClient({ account: privateKeyToAccount(ANVIL_KEY), transport: http(chain.rpc) });
    const hash = await wallet.writeContract({
      chain: null,
      address: d.hook,
      abi: tickTockHookAbi,
      functionName: "withdraw",
      args: [target.groupId, target.shares, anvilAccount.address, 2n ** 40n],
    });
    expect((await chain.publicClient.waitForTransactionReceipt({ hash })).status).toBe("success");
    const after = await readPositions(client, d.hook, anvilAccount.address);
    expect(after.map((p) => p.groupId)).not.toContain(target.groupId);
    expect(after).toHaveLength(positions.length - 1);
  });
});

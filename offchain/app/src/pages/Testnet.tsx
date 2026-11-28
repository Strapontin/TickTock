import { exactInputSingle, permit2Abi, poolKeyOf, testTokenAbi, tickTockHookAbi, universalRouterAbi, v4QuoterAbi } from "@ticktock/shared/browser";
import { type ReactNode, useMemo, useState } from "react";
import { erc20Abi, maxUint160, maxUint256, maxUint48, parseUnits } from "viem";
import { useConnection, usePublicClient, useReadContracts, useSimulateContract, useWriteContract } from "wagmi";
import { RpcTrouble } from "../components/RpcTrouble";
import { TxStatus } from "../components/TxStatus";
import { chain, deployment, explorerTx } from "../config";
import { blockTime, useHookActivity } from "../data/logs";
import { useMarket, useOrderBook, usePoolPrice } from "../data/pool";
import { useTx } from "../data/tx";
import { explainError } from "../lib/errors";
import { formatAmount, formatPrice, parseAmount, timeAgo } from "../lib/format";
import { bookRows, levelPrice, type Market, sellsBase, type Token } from "../lib/market";

const key = poolKeyOf(deployment);

function Card({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-line bg-panel">
      <header className="border-b border-line px-4 py-3">
        <h2 className="text-sm font-semibold">{title}</h2>
        <p className="mt-0.5 text-xs text-muted">{subtitle}</p>
      </header>
      <div className="space-y-3 p-4">{children}</div>
    </section>
  );
}

const button =
  "rounded-lg bg-accent px-3 py-2 text-sm font-semibold text-accent-ink hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50";
const quietButton = "rounded-lg border border-line px-3 py-1.5 text-xs hover:bg-panel-2 disabled:cursor-not-allowed disabled:opacity-50";

function useBalances(market: Market | undefined) {
  const { address } = useConnection();
  const reads = useReadContracts({
    allowFailure: false,
    contracts: market
      ? [market.base, market.quote].map(
          (t) => ({ address: t.address, abi: erc20Abi, functionName: "balanceOf", args: [address!], chainId: chain.id }) as const,
        )
      : [],
    query: { enabled: Boolean(market && address), refetchInterval: 10_000 },
  });
  return reads.data as [bigint, bigint] | undefined;
}

// ---------------------------------------------------------------------------------------------------------------
// Faucet
// ---------------------------------------------------------------------------------------------------------------

function Faucet({ market }: { market: Market }) {
  const { address } = useConnection();
  const balances = useBalances(market);
  const write = useWriteContract();
  const tx = useTx();
  const amounts: [Token, string][] = [
    [market.base, "10"],
    [market.quote, String(Math.round(deployment.price * 10))],
  ];

  return (
    <Card title="Faucet" subtitle="The test tokens are their own faucet: anyone can mint them. They're worth nothing.">
      {amounts.map(([token, whole], i) => (
        <div key={token.address} className="flex items-center justify-between gap-3">
          <div className="num text-sm">
            <span className="font-medium">{token.symbol}</span>
            {balances && (
              <span className="ml-2 text-xs text-muted">balance {formatAmount(balances[i]!, token.decimals)}</span>
            )}
          </div>
          <button
            type="button"
            className={quietButton}
            disabled={!address || tx.busy}
            onClick={() =>
              tx.run(`Mint ${whole} ${token.symbol}`, () =>
                write.mutateAsync({
                  address: token.address,
                  abi: testTokenAbi,
                  functionName: "mint",
                  args: [address!, parseUnits(whole, token.decimals)],
                  chainId: chain.id,
                }),
              )
            }
          >
            Mint {Number(whole).toLocaleString("en-US")}
          </button>
        </div>
      ))}
      {!address && <p className="text-xs text-muted">Connect a wallet to mint.</p>}
      <TxStatus state={tx.state} />
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Trade
// ---------------------------------------------------------------------------------------------------------------

function Trade({ market }: { market: Market }) {
  const { address } = useConnection();
  const [buy, setBuy] = useState(true);
  const [amountText, setAmountText] = useState("");
  const pay = buy ? market.quote : market.base;
  const receive = buy ? market.base : market.quote;
  const zeroForOne = pay.address.toLowerCase() === deployment.pool.currency0.toLowerCase();
  const amount = parseAmount(amountText, pay.decimals);

  const approvals = useReadContracts({
    allowFailure: false,
    contracts: [
      { address: pay.address, abi: erc20Abi, functionName: "balanceOf", args: [address!], chainId: chain.id },
      { address: pay.address, abi: erc20Abi, functionName: "allowance", args: [address!, deployment.permit2], chainId: chain.id },
      {
        address: deployment.permit2,
        abi: permit2Abi,
        functionName: "allowance",
        args: [address!, pay.address, deployment.universalRouter],
        chainId: chain.id,
      },
    ],
    query: { enabled: Boolean(address), refetchInterval: 10_000 },
  });
  const [balance, toPermit2, permit2] = approvals.data ?? [];
  const now = Math.floor(Date.now() / 1000);
  const permit2Ok = permit2 !== undefined && amount !== null && permit2[0] >= amount && permit2[1] > now + 60;

  const quote = useSimulateContract({
    address: deployment.quoter,
    abi: v4QuoterAbi,
    functionName: "quoteExactInputSingle",
    args: amount ? [{ poolKey: key, zeroForOne, exactAmount: amount, hookData: "0x" }] : undefined,
    chainId: chain.id,
    query: { enabled: Boolean(amount), refetchInterval: 10_000 },
  });
  const out = quote.data?.result[0];

  const write = useWriteContract();
  const tx = useTx();

  async function step() {
    if (!amount || out === undefined || !address) return;
    if (toPermit2 === undefined || toPermit2 < amount) {
      await tx.run(`Approve ${pay.symbol} for Permit2`, () =>
        write.mutateAsync({ address: pay.address, abi: erc20Abi, functionName: "approve", args: [deployment.permit2, maxUint256], chainId: chain.id }),
      );
      return;
    }
    if (!permit2Ok) {
      await tx.run("Let the router spend it", () =>
        write.mutateAsync({
          address: deployment.permit2,
          abi: permit2Abi,
          functionName: "approve",
          args: [pay.address, deployment.universalRouter, maxUint160, Number(maxUint48)],
          chainId: chain.id,
        }),
      );
      return;
    }
    // At most 1% less than quoted.
    const { commands, inputs } = exactInputSingle(deployment, zeroForOne, amount, (out * 99n) / 100n);
    const receipt = await tx.run(buy ? `Buy ${receive.symbol}` : `Sell ${pay.symbol}`, () =>
      write.mutateAsync({
        address: deployment.universalRouter,
        abi: universalRouterAbi,
        functionName: "execute",
        args: [commands, inputs, BigInt(Math.floor(Date.now() / 1000) + 600)],
        chainId: chain.id,
      }),
    );
    if (receipt) setAmountText("");
  }

  const label = !address
    ? "Connect a wallet"
    : !amount
      ? "Enter an amount"
      : balance !== undefined && balance < amount
        ? `Not enough ${pay.symbol}`
        : toPermit2 === undefined || toPermit2 < amount
          ? `1/3 · Approve ${pay.symbol} for Permit2`
          : !permit2Ok
            ? "2/3 · Let the router spend it"
            : buy
              ? `Buy ${receive.symbol}`
              : `Sell ${pay.symbol}`;
  const enabled = Boolean(address && amount && out !== undefined && balance !== undefined && balance >= amount);

  return (
    <Card
      title="Trade"
      subtitle="A testnet has no arbitrage bots to move the price, so move it yourself: swaps go through Uniswap's Universal Router and fill the orders in the way."
    >
      <div className="flex rounded-lg bg-panel-2 p-0.5 text-xs">
        {[true, false].map((b) => (
          <button
            key={String(b)}
            type="button"
            onClick={() => setBuy(b)}
            className={`flex-1 rounded-md px-2 py-1.5 ${b === buy ? "bg-panel font-semibold shadow-sm" : "text-muted hover:text-ink"}`}
          >
            {b ? "Buy" : "Sell"} {market.base.symbol}
          </button>
        ))}
      </div>
      <div className="flex items-center rounded-lg border border-line pr-3">
        <input
          inputMode="decimal"
          placeholder="0.0"
          aria-label={`Amount of ${pay.symbol} to pay`}
          className="num w-full min-w-0 bg-transparent px-3 py-2 text-sm outline-none"
          value={amountText}
          onChange={(e) => setAmountText(e.target.value)}
        />
        <span className="text-xs text-muted">{pay.symbol}</span>
      </div>
      <p className="num text-xs text-muted">
        {balance !== undefined && <>Balance {formatAmount(balance, pay.decimals)} {pay.symbol} · </>}
        You get{" "}
        {out !== undefined ? (
          <span className="text-ink">
            ≈ {formatAmount(out, receive.decimals)} {receive.symbol}
          </span>
        ) : quote.isError ? (
          <span className="text-sell">{explainError(quote.error)}</span>
        ) : amount ? (
          "…"
        ) : (
          "–"
        )}
        {out !== undefined && amount && out > 0n && (
          <>
            {" "}
            at{" "}
            {formatPrice(
              buy
                ? Number(amount) / 10 ** pay.decimals / (Number(out) / 10 ** receive.decimals)
                : Number(out) / 10 ** receive.decimals / (Number(amount) / 10 ** pay.decimals),
            )}{" "}
            on average
          </>
        )}
      </p>
      <button type="button" className={`${button} w-full`} disabled={!enabled || tx.busy} onClick={step}>
        {tx.busy ? "Waiting…" : label}
      </button>
      <p className="text-[11px] text-muted">Approvals here are unlimited: these are test tokens.</p>
      <TxStatus state={tx.state} />
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Keeper status
// ---------------------------------------------------------------------------------------------------------------

function Keeper({ market }: { market: Market }) {
  const { address } = useConnection();
  const client = usePublicClient();
  const slot0 = usePoolPrice();
  const sqrtPriceX96 = slot0.data?.sqrtPriceX96;
  const book = useOrderBook(sqrtPriceX96);
  const logs = useHookActivity();
  const write = useWriteContract();
  const tx = useTx();
  const [checkError, setCheckError] = useState<string>();

  const rows = useMemo(
    () => (book.data && sqrtPriceX96 ? bookRows(market, book.data, sqrtPriceX96) : []),
    [market, book.data, sqrtPriceX96],
  );
  // Crossed levels, and the one the price is inside once 90% sold: what `flipLevel` accepts.
  const flippable = rows.filter((r) => r.state === "crossed" || (r.state === "filling" && r.soldBps >= 9_000));
  const skips = (logs.data?.items ?? []).filter((l) => l.kind === "skip").reverse().slice(0, 10);

  async function flipLevel(level: number, label: string) {
    if (!address) return;
    setCheckError(undefined);
    try {
      await client.simulateContract({ address: deployment.hook, abi: tickTockHookAbi, functionName: "flipLevel", args: [key, level], account: address });
    } catch (error) {
      setCheckError(explainError(error));
      return;
    }
    await tx.run(label, () =>
      write.mutateAsync({ address: deployment.hook, abi: tickTockHookAbi, functionName: "flipLevel", args: [key, level], chainId: chain.id }),
    );
  }

  async function flipCrossed() {
    if (!address) return;
    await tx.run("Flip everything crossed", () =>
      write.mutateAsync({
        address: deployment.hook,
        abi: tickTockHookAbi,
        functionName: "flipCrossed",
        args: [key, BigInt(deployment.maxOpsPerSwap)],
        chainId: chain.id,
      }),
    );
  }

  return (
    <Card
      title="Keeper status"
      subtitle="Swaps flip what they cross, within a budget. A keeper bot flips the rest; anyone can, from here."
    >
      {flippable.length === 0 ? (
        <p className="text-sm text-muted">{book.data ? "Nothing waits for a flip near the price." : "Reading the book…"}</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {flippable.map((r) => (
            <li key={`${r.level}-${r.isBid}`} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
              <span className="num">
                <span className={r.sellsBase ? "text-sell" : "text-buy"}>
                  {r.sellsBase ? "Sells" : "Buys"} at {formatPrice(r.price)}
                </span>{" "}
                <span className="text-xs text-muted">{r.state === "crossed" ? "crossed" : `${Math.floor(r.soldBps / 100)}% sold`}</span>
              </span>
              <button type="button" className={quietButton} disabled={!address || tx.busy} onClick={() => flipLevel(r.level, `Flip ${r.sellsBase ? "sells" : "buys"} at ${formatPrice(r.price)}`)}>
                Flip
              </button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className={quietButton} disabled={!address || tx.busy} onClick={flipCrossed}>
        Run flipCrossed (up to {deployment.maxOpsPerSwap} operations)
      </button>
      {checkError && <p className="rounded-md bg-warn-soft px-3 py-2 text-xs">{checkError}</p>}
      <TxStatus state={tx.state} />
      <div>
        <h3 className="mb-1 text-xs font-semibold">Skipped levels, last 24 hours</h3>
        {skips.length === 0 ? (
          <p className="text-xs text-muted">None.</p>
        ) : (
          <ul className="space-y-1 text-xs">
            {skips.map((s) => (
              <li key={`${s.transactionHash}-${s.logIndex}`} className="flex justify-between gap-2">
                <span className="num">
                  {sellsBase(market, s.bids) ? "Sells" : "Buys"} at {formatPrice(levelPrice(market, s.level))}
                </span>
                <a className="text-muted hover:text-ink" href={explorerTx(s.transactionHash)} target="_blank" rel="noreferrer">
                  {logs.data ? timeAgo(blockTime(logs.data, s.blockNumber)) : ""} ↗
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

export function Testnet() {
  const { market, isError } = useMarket();
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Testnet tools</h1>
        <p className="mt-1 text-sm text-muted">Get test tokens, move the price, and flip what's waiting. Only on {chain.name}.</p>
      </div>
      <RpcTrouble show={isError} />
      {!market ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-4">
            <Faucet market={market} />
            <Trade market={market} />
          </div>
          <Keeper market={market} />
        </div>
      )}
    </div>
  );
}

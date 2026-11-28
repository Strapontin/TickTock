import { poolKeyOf, tickTockHookAbi } from "@ticktock/shared/browser";
import { useEffect, useMemo, useState } from "react";
import { erc20Abi, formatUnits, maxUint256 } from "viem";
import { useReadContract, useSimulateContract, useSwitchChain, useWriteContract } from "wagmi";
import { chain, deployment, isTestnet } from "../config";
import { useTx } from "../data/tx";
import { useTokenAccount } from "../data/wallet";
import { explainError } from "../lib/errors";
import { formatAmount, formatFee, formatPercent, formatPrice, parseAmount } from "../lib/format";
import {
  depositQuote,
  displayPriceOfSqrt,
  levelStepUp,
  type Market,
  nearestSellBaseLevel,
  placement,
  roundTripGain,
  sellBaseLevelFor,
  spreadRatio,
  type StartWith,
  type Strategy,
  strategyAt,
} from "../lib/market";
import { Link } from "../router";
import { TxStatus } from "./TxStatus";

const MAX_UINT112 = (1n << 112n) - 1n;
const MAX_UINT128 = (1n << 128n) - 1n;
/** minShares is the simulated shares less 0.5%. */
const SLIPPAGE_BPS = 50n;
/** Deposits expire 20 minutes after they're signed. */
const DEADLINE_SECONDS = 20 * 60;
/** For previews only: a deadline that never passes. */
const FAR_DEADLINE = 2n ** 40n;

const sideRule = "A first sell has to sit above the price and a first buy below it: on the other side it would trade at once.";

function Segmented<T extends string | number>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex rounded-lg bg-panel-2 p-0.5 text-xs">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={`flex-1 rounded-md px-2 py-1.5 ${o.value === value ? "bg-panel font-semibold shadow-sm" : "text-muted hover:text-ink"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function StrategyForm({
  market,
  sqrtPriceX96,
  onPreview,
}: {
  market: Market;
  sqrtPriceX96: bigint | undefined;
  onPreview?: (s: Strategy | undefined) => void;
}) {
  const [startWith, setStartWith] = useState<StartWith>("quote");
  const [spreadIndex, setSpreadIndex] = useState(Math.min(2, market.spreads.length - 1));
  const [level, setLevel] = useState<number>();
  const [priceText, setPriceText] = useState<string>();
  const [amountText, setAmountText] = useState("");
  const [unlimited, setUnlimited] = useState(false);

  // Start one level away from the price, on the side the first order is allowed.
  useEffect(() => {
    if (level === undefined && sqrtPriceX96 !== undefined) {
      setLevel(nearestSellBaseLevel(market, spreadIndex, startWith, sqrtPriceX96));
    }
  }, [level, sqrtPriceX96, market, spreadIndex, startWith]);

  const strategy = useMemo(
    () => (level === undefined ? undefined : strategyAt(market, level, spreadIndex, startWith)),
    [market, level, spreadIndex, startWith],
  );
  useEffect(() => onPreview?.(strategy), [onPreview, strategy]);

  /** Switching sides or spreads keeps the price if the first order can still go there, else moves to the nearest. */
  function choose(nextStart: StartWith, nextK: number) {
    setStartWith(nextStart);
    setSpreadIndex(nextK);
    if (sqrtPriceX96 === undefined) return;
    if (level !== undefined) {
      const { first } = strategyAt(market, level, nextK, nextStart);
      if (placement(first.level, first.isBid, sqrtPriceX96) === "ok") return;
    }
    setLevel(nearestSellBaseLevel(market, nextK, nextStart, sqrtPriceX96));
  }

  function commitPrice() {
    if (priceText === undefined) return;
    const typed = Number(priceText.replace(/,/g, ""));
    if (typed > 0 && Number.isFinite(typed)) setLevel(sellBaseLevelFor(market, typed));
    setPriceText(undefined);
  }

  const payToken = startWith === "base" ? market.base : market.quote;
  const amount = parseAmount(amountText, payToken.decimals);
  const account = useTokenAccount(payToken.address);
  const place = strategy && sqrtPriceX96 !== undefined ? placement(strategy.first.level, strategy.first.isBid, sqrtPriceX96) : undefined;
  const quote = strategy && amount ? depositQuote(strategy.first.level, strategy.first.isBid, amount) : undefined;
  const sizeProblem =
    amount !== null && amount > MAX_UINT128
      ? "That amount is too large."
      : quote && quote.liquidity === 0n
        ? "The amount is too small for one level."
        : quote && quote.liquidity > MAX_UINT112
          ? "The amount is larger than one level can hold."
          : undefined;

  const slot = useReadContract({
    address: deployment.hook,
    abi: tickTockHookAbi,
    functionName: "slotGroup",
    args: strategy ? [market.poolId, strategy.first.level, strategy.first.isBid, spreadIndex] : undefined,
    chainId: chain.id,
    query: { enabled: Boolean(strategy) },
  });

  const key = useMemo(() => poolKeyOf(deployment), []);
  const funded = amount !== null && account.balance !== undefined && account.balance >= amount;
  const approved = amount !== null && account.allowance !== undefined && account.allowance >= amount;
  const canPreview =
    Boolean(account.address) && !account.wrongChain && strategy !== undefined && place === "ok" && !!amount && !sizeProblem && funded && approved;
  const simulation = useSimulateContract({
    address: deployment.hook,
    abi: tickTockHookAbi,
    functionName: "deposit",
    args:
      strategy && amount && account.address
        ? [key, strategy.sellLevel, spreadIndex, strategy.startWithToken0, amount, 0n, account.address, FAR_DEADLINE]
        : undefined,
    account: account.address,
    chainId: chain.id,
    query: { enabled: canPreview, refetchInterval: 12_000 },
  });

  const write = useWriteContract();
  const switchChain = useSwitchChain();
  const tx = useTx();

  async function approve() {
    if (!amount) return;
    await tx.run(`Approve ${payToken.symbol}`, () =>
      write.mutateAsync({
        address: payToken.address,
        abi: erc20Abi,
        functionName: "approve",
        args: [deployment.hook, unlimited ? maxUint256 : amount],
        chainId: chain.id,
      }),
    );
  }

  async function deposit() {
    if (!strategy || !amount || !account.address || !simulation.data) return;
    const [, shares] = simulation.data.result;
    const minShares = (shares * (10_000n - SLIPPAGE_BPS)) / 10_000n;
    const deadline = BigInt(Math.floor(Date.now() / 1000) + DEADLINE_SECONDS);
    const receipt = await tx.run("Create strategy", () =>
      write.mutateAsync({
        address: deployment.hook,
        abi: tickTockHookAbi,
        functionName: "deposit",
        args: [key, strategy.sellLevel, spreadIndex, strategy.startWithToken0, amount, minShares, account.address!, deadline],
        chainId: chain.id,
      }),
    );
    if (receipt) setAmountText("");
  }

  const price = sqrtPriceX96 === undefined ? undefined : displayPriceOfSqrt(market, sqrtPriceX96);
  const up = levelStepUp(market);
  const spread = market.spreads[spreadIndex]!;
  const firstPrice = strategy ? (startWith === "base" ? strategy.sellPrice : strategy.buyPrice) : undefined;

  // The one button, and why it's disabled when it is.
  let action: { label: string; onClick?: () => void; note?: string } = { label: "Create strategy" };
  if (!account.address) action = { label: "Connect a wallet to continue" };
  else if (account.wrongChain)
    action = { label: `Switch to ${chain.name}`, onClick: () => switchChain.mutate({ chainId: chain.id }) };
  else if (!strategy) action = { label: "Loading the price…" };
  else if (place === "inRange") action = { label: "Create strategy", note: "The price is inside this level right now. Pick another level, or wait." };
  else if (place === "wrongSide") action = { label: "Create strategy", note: sideRule };
  else if (!amount) action = { label: "Enter an amount" };
  else if (sizeProblem) action = { label: "Create strategy", note: sizeProblem };
  else if (account.balance === undefined || account.allowance === undefined) action = { label: "Reading your balance…" };
  else if (!funded) action = { label: `Not enough ${payToken.symbol}` };
  else if (!approved) action = { label: `Approve ${payToken.symbol}`, onClick: approve };
  else if (simulation.isError) action = { label: "Create strategy", note: explainError(simulation.error) };
  else if (!simulation.data) action = { label: "Checking…" };
  else action = { label: "Create strategy", onClick: deposit };

  return (
    <section className="rounded-xl border border-line bg-panel">
      <header className="border-b border-line px-4 py-2">
        <h2 className="text-sm font-semibold">New strategy</h2>
      </header>
      <div className="space-y-4 p-4">
        <div className="space-y-1.5">
          <span className="text-xs text-muted">Start with</span>
          <Segmented
            value={startWith}
            options={[
              { value: "quote", label: `${market.quote.symbol} (buy first)` },
              { value: "base", label: `${market.base.symbol} (sell first)` },
            ]}
            onChange={(v) => choose(v, spreadIndex)}
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="sell-price" className="flex items-baseline justify-between text-xs text-muted" title={sideRule}>
            <span>Sell {market.base.symbol} at</span>
            {price !== undefined && strategy && (
              <span className="num">{formatPercent(strategy.sellPrice / price - 1)} from the price</span>
            )}
          </label>
          <div className="flex items-stretch overflow-hidden rounded-lg border border-line">
            <button
              type="button"
              aria-label="One level lower"
              className="px-3 text-muted hover:bg-panel-2 hover:text-ink"
              onClick={() => level !== undefined && setLevel(level - up)}
            >
              −
            </button>
            <input
              id="sell-price"
              inputMode="decimal"
              className="num w-full min-w-0 bg-transparent px-2 py-2 text-center text-sm outline-none"
              value={priceText ?? (strategy ? formatPrice(strategy.sellPrice) : "")}
              onChange={(e) => setPriceText(e.target.value)}
              onBlur={commitPrice}
              onKeyDown={(e) => e.key === "Enter" && commitPrice()}
            />
            <button
              type="button"
              aria-label="One level higher"
              className="px-3 text-muted hover:bg-panel-2 hover:text-ink"
              onClick={() => level !== undefined && setLevel(level + up)}
            >
              +
            </button>
          </div>
          <p className="text-[11px] text-muted">Prices move in steps of one level, about {formatPercent(spreadRatio(market.levelSpacing))}.</p>
        </div>

        <div className="space-y-1.5">
          <span className="text-xs text-muted">Buy back lower by</span>
          <Segmented
            value={spreadIndex}
            options={market.spreads.map((s, k) => ({ value: k, label: formatPercent(spreadRatio(s), 1) }))}
            onChange={(k) => choose(startWith, k)}
          />
          {strategy && (
            <p className="num text-[11px] text-muted">
              Buys {market.base.symbol} back at {formatPrice(strategy.buyPrice)} {market.quote.symbol}
            </p>
          )}
        </div>

        <div className="space-y-1.5">
          <label htmlFor="amount" className="flex items-baseline justify-between text-xs text-muted">
            <span>Amount</span>
            {account.balance !== undefined && (
              <button
                type="button"
                className="num hover:text-ink"
                onClick={() => setAmountText(formatUnits(account.balance!, payToken.decimals))}
              >
                Balance {formatAmount(account.balance, payToken.decimals)} · Max
              </button>
            )}
          </label>
          <div className="flex items-center rounded-lg border border-line pr-3">
            <input
              id="amount"
              inputMode="decimal"
              placeholder="0.0"
              className="num w-full min-w-0 bg-transparent px-3 py-2 text-sm outline-none"
              value={amountText}
              onChange={(e) => setAmountText(e.target.value)}
            />
            <span className="text-xs text-muted">{payToken.symbol}</span>
          </div>
          {amountText !== "" && amount === null && <p className="text-[11px] text-sell">Not a valid amount.</p>}
          {isTestnet && account.address && account.balance === 0n && (
            <p className="text-[11px] text-muted">
              No {payToken.symbol} yet?{" "}
              <Link to="/testnet" className="text-accent hover:underline">
                Mint test tokens
              </Link>
            </p>
          )}
        </div>

        {strategy && firstPrice !== undefined && (
          <dl className="space-y-1.5 rounded-lg bg-panel-2 p-3 text-xs">
            <div className="flex justify-between gap-2">
              <dt className="text-muted">Sells at</dt>
              <dd className="num text-sell">{formatPrice(strategy.sellPrice)}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-muted">Buys at</dt>
              <dd className="num text-buy">{formatPrice(strategy.buyPrice)}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-muted">Each round trip</dt>
              <dd className="num" title={`${formatPercent(spreadRatio(spread))} spread, plus the ${formatFee(market.fee)} pool fee on both fills`}>
                about +{formatPercent(roundTripGain(market, spread))}
              </dd>
            </div>
            {quote && !sizeProblem && (
              <div className="flex justify-between gap-2">
                <dt className="text-muted">You pay</dt>
                <dd className="num">
                  {formatAmount(quote.paid, payToken.decimals)} {payToken.symbol}
                </dd>
              </div>
            )}
            <p className="border-t border-line pt-1.5 text-muted">
              {startWith === "base"
                ? `Your order sells ${market.base.symbol} at ${formatPrice(firstPrice)} once the price rises there, then buys it back at ${formatPrice(strategy.buyPrice)}, and repeats.`
                : `Your order buys ${market.base.symbol} at ${formatPrice(firstPrice)} once the price falls there, then sells it at ${formatPrice(strategy.sellPrice)}, and repeats.`}{" "}
              {slot.data !== undefined &&
                (slot.data === 0n
                  ? "It starts a new group."
                  : `It joins group #${slot.data.toString()}, already waiting there: you share its fills pro rata.`)}
            </p>
          </dl>
        )}

        {action.note && <p className="rounded-md bg-warn-soft px-3 py-2 text-xs">{action.note}</p>}
        {!approved && funded && amount && !account.wrongChain && (
          <label className="flex items-center gap-2 text-xs text-muted">
            <input type="checkbox" checked={unlimited} onChange={(e) => setUnlimited(e.target.checked)} />
            Approve an unlimited amount, so later deposits skip this step
          </label>
        )}
        <button
          type="button"
          disabled={!action.onClick || tx.busy}
          onClick={action.onClick}
          className="w-full rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-accent-ink hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {tx.busy ? "Waiting…" : action.label}
        </button>
        <TxStatus state={tx.state} />
        {tx.state.status === "done" && tx.state.label === "Create strategy" && (
          <Link to="/portfolio" className="block text-center text-xs text-accent hover:underline">
            See it in your portfolio
          </Link>
        )}
      </div>
    </section>
  );
}


import { useState } from "react";
import { useConnection } from "wagmi";
import { RpcTrouble } from "../components/RpcTrouble";
import { WithdrawPanel } from "../components/WithdrawPanel";
import { deployment } from "../config";
import { useMarket, usePoolPrice } from "../data/pool";
import { type Position, usePositions } from "../data/positions";
import { formatAmount, formatPercent, formatPrice } from "../lib/format";
import {
  displayPriceOfSqrt,
  inBaseAndQuote,
  type Market,
  positionStatus,
  spreadRatio,
  strategyOfSlot,
  valueInQuote,
} from "../lib/market";
import { Link } from "../router";

const poolLink = `/pool/${deployment.pool.id}`;

function quoteValue(value: number, m: Market): string {
  return `${value.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${m.quote.symbol}`;
}

function PositionCard({ market, position, sqrtPriceX96, price }: { market: Market; position: Position; sqrtPriceX96: bigint; price: number }) {
  const [open, setOpen] = useState(false);
  const { live } = position;
  const strategy = strategyOfSlot(market, live.sellLevel, live.spreadIndex);
  const status = positionStatus(market, live, sqrtPriceX96);
  const held = inBaseAndQuote(market, position.amount0, position.amount1);
  const tone =
    status.state === "crossed" ? "text-warn" : status.state === "filling" ? "text-accent" : status.sellsBase ? "text-sell" : "text-buy";

  return (
    <li className="rounded-xl border border-line bg-panel">
      <div className="grid gap-3 p-4 sm:grid-cols-[1.4fr_1fr_1.2fr_auto] sm:items-center">
        <div>
          <div className="text-sm font-medium">
            {market.base.symbol} / {market.quote.symbol}{" "}
            <span className="text-xs font-normal text-muted">· {formatPercent(spreadRatio(strategy.spread), 1)} spread</span>
          </div>
          <div className="num mt-0.5 text-xs text-muted">
            sells at <span className="text-sell">{formatPrice(strategy.sellPrice)}</span> · buys at{" "}
            <span className="text-buy">{formatPrice(strategy.buyPrice)}</span>
          </div>
          {position.group.mergedInto !== 0n && (
            <div className="mt-1 text-[11px] text-muted" title="Two groups of the same strategy and side met after a flip, and the older one took the other in. Your shares follow; withdrawing converts them.">
              Merged into group #{position.liveId.toString()}
            </div>
          )}
        </div>
        <div className={`text-sm font-medium ${tone}`}>{status.label}</div>
        <div className="num text-sm">
          <div>{quoteValue(valueInQuote(market, position.amount0, position.amount1, price), market)}</div>
          <div className="text-xs text-muted">
            {formatAmount(held.base, market.base.decimals)} {market.base.symbol} + {formatAmount(held.quote, market.quote.decimals)}{" "}
            {market.quote.symbol}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setOpen(!open)}
          className="rounded-lg border border-line px-3 py-1.5 text-sm hover:bg-panel-2"
          aria-expanded={open}
        >
          {open ? "Close" : "Withdraw"}
        </button>
      </div>
      {open && (
        <div className="border-t border-line p-4">
          <WithdrawPanel market={market} position={position} />
        </div>
      )}
    </li>
  );
}

export function Portfolio() {
  const { address } = useConnection();
  const { market, isError } = useMarket();
  const slot0 = usePoolPrice();
  const positions = usePositions(address);
  const sqrtPriceX96 = slot0.data?.sqrtPriceX96;
  const price = market && sqrtPriceX96 ? displayPriceOfSqrt(market, sqrtPriceX96) : undefined;

  const header = (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">Portfolio</h1>
      <p className="mt-1 text-sm text-muted">Your strategies, what they're worth now, and withdrawals. You can withdraw at any time.</p>
    </div>
  );

  if (!address) {
    return (
      <div className="space-y-4">
        {header}
        <div className="rounded-xl border border-line bg-panel p-8 text-center text-sm text-muted">
          Connect a wallet to see your strategies.
        </div>
      </div>
    );
  }

  const list = positions.data;
  const total =
    market && price !== undefined && list
      ? list.reduce((sum, p) => sum + valueInQuote(market, p.amount0, p.amount1, price), 0)
      : undefined;

  return (
    <div className="space-y-4">
      {header}
      <RpcTrouble show={isError || slot0.isError || positions.isError} />
      {market && total !== undefined && list && list.length > 0 && (
        <p className="text-sm">
          <span className="text-muted">Total value </span>
          <span className="num font-semibold">{quoteValue(total, market)}</span>
          <span className="text-muted"> at {formatPrice(price!)} {market.quote.symbol} per {market.base.symbol}</span>
        </p>
      )}
      {(!market || !list || sqrtPriceX96 === undefined || price === undefined) && !positions.isError && (
        <p className="text-sm text-muted">Reading your positions…</p>
      )}
      {list && list.length === 0 && (
        <div className="rounded-xl border border-line bg-panel p-8 text-center text-sm text-muted">
          No strategies yet.{" "}
          <Link to={poolLink} className="text-accent hover:underline">
            Create one on the pool page
          </Link>
          .
        </div>
      )}
      {market && list && list.length > 0 && sqrtPriceX96 !== undefined && price !== undefined && (
        <ul className="space-y-3">
          {list.map((p) => (
            <PositionCard key={p.groupId.toString()} market={market} position={p} sqrtPriceX96={sqrtPriceX96} price={price} />
          ))}
        </ul>
      )}
    </div>
  );
}

import { Fragment, useEffect, useMemo, useRef } from "react";
import type { BookLevel } from "../data/pool";
import { BOOK_RADIUS } from "../data/pool";
import { formatPercent, formatPrice } from "../lib/format";
import { type BookRow, bookRows, type Market } from "../lib/market";

function size(value: number): string {
  return value.toLocaleString("en-US", { maximumSignificantDigits: 5 });
}

/** A key for one side of a level: highlights the user's own orders. */
export const orderKey = (level: number, isBid: boolean) => `${level}:${isBid ? "bid" : "ask"}`;

function Row({ row, max, mine }: { row: BookRow; max: number; mine: boolean }) {
  const tone = row.sellsBase ? "text-sell" : "text-buy";
  const bar = row.sellsBase ? "bg-sell-soft" : "bg-buy-soft";
  return (
    <div className={`relative grid grid-cols-[1fr_1fr_auto] gap-2 px-3 py-1 text-xs ${mine ? "font-semibold" : ""}`}>
      <div className={`absolute inset-y-0 right-0 ${bar}`} style={{ width: `${Math.max(2, (row.baseSize / max) * 100)}%` }} />
      <span className={`num relative ${tone}`}>
        {formatPrice(row.price)}
        {mine && <span className="ml-1 text-accent">●</span>}
      </span>
      <span className="num relative text-right">{size(row.baseSize)}</span>
      <span className="relative w-20 text-right text-[11px]">
        {row.state === "crossed" && <span className="text-warn">flip pending</span>}
        {row.state === "filling" && <span className="text-muted">{Math.floor(row.soldBps / 100)}% filled</span>}
      </span>
    </div>
  );
}

export function OrderBook({
  market,
  levels,
  sqrtPriceX96,
  price,
  mine = new Set<string>(),
  loading,
}: {
  market: Market;
  levels: BookLevel[] | undefined;
  sqrtPriceX96: bigint | undefined;
  price: number | undefined;
  mine?: Set<string>;
  loading: boolean;
}) {
  const rows = useMemo(
    () => (levels && sqrtPriceX96 ? bookRows(market, levels, sqrtPriceX96) : []),
    [market, levels, sqrtPriceX96],
  );
  const max = Math.max(...rows.map((r) => r.baseSize), 0);
  const scroller = useRef<HTMLDivElement>(null);
  const marker = useRef<HTMLDivElement>(null);
  const centered = useRef(false);

  // Start with the price in the middle of the list.
  useEffect(() => {
    if (centered.current || !scroller.current || !marker.current || rows.length === 0) return;
    scroller.current.scrollTop = marker.current.offsetTop - scroller.current.clientHeight / 2;
    centered.current = true;
  }, [rows.length]);

  const above = price === undefined ? [] : rows.filter((r) => r.price > price);
  const below = price === undefined ? rows : rows.filter((r) => r.price <= price);
  const reach = formatPercent(1.0001 ** (BOOK_RADIUS * market.levelSpacing) - 1, 0);

  return (
    <section className="rounded-xl border border-line bg-panel">
      <header className="flex items-baseline justify-between border-b border-line px-3 py-2">
        <h2 className="text-sm font-semibold">Order book</h2>
        <span className="text-[11px] text-muted">within ±{reach} of the price</span>
      </header>
      <div className="grid grid-cols-[1fr_1fr_auto] gap-2 px-3 py-1.5 text-[11px] text-muted">
        <span>Price ({market.quote.symbol})</span>
        <span className="text-right">Size ({market.base.symbol})</span>
        <span className="w-20" />
      </div>
      <div ref={scroller} className="relative max-h-[28rem] overflow-y-auto pb-1">
        {loading && rows.length === 0 && <p className="px-3 py-6 text-center text-xs text-muted">Loading…</p>}
        {!loading && rows.length === 0 && (
          <p className="px-3 py-6 text-center text-xs text-muted">No orders near the price yet.</p>
        )}
        {above.map((r) => (
          <Row key={`${r.level}-${r.isBid}`} row={r} max={max} mine={mine.has(orderKey(r.level, r.isBid))} />
        ))}
        {rows.length > 0 && (
          <Fragment>
            <div
              ref={marker}
              className="num my-1 border-y border-line bg-panel-2 px-3 py-1.5 text-sm font-semibold"
            >
              {price === undefined ? "…" : formatPrice(price)}{" "}
              <span className="text-xs font-normal text-muted">price now</span>
            </div>
          </Fragment>
        )}
        {below.map((r) => (
          <Row key={`${r.level}-${r.isBid}`} row={r} max={max} mine={mine.has(orderKey(r.level, r.isBid))} />
        ))}
      </div>
      <footer className="flex gap-4 border-t border-line px-3 py-2 text-[11px] text-muted">
        <span>
          <span className="text-sell">■</span> sells {market.base.symbol}
        </span>
        <span>
          <span className="text-buy">■</span> buys {market.base.symbol}
        </span>
        <span>
          <span className="text-warn">flip pending</span>: crossed, a keeper flips it soon
        </span>
      </footer>
    </section>
  );
}

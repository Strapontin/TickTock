import { useMemo } from "react";
import { explorerTx } from "../config";
import { blockTime, type HookLog, type SwapLog, type Window } from "../data/logs";
import { swapInBase } from "../data/stats";
import { formatAmount, formatPrice, timeAgo } from "../lib/format";
import { displayPriceOfSqrt, levelPrice, type Market, sellsBase } from "../lib/market";

type Item = { key: string; block: bigint; logIndex: number; time: number; hash: string; text: string; tone: string };

/** The pool's last swaps and flips, newest first. */
export function Activity({
  market,
  swaps,
  hookLogs,
  limit = 30,
}: {
  market: Market;
  swaps: Window<SwapLog> | undefined;
  hookLogs: Window<HookLog> | undefined;
  limit?: number;
}) {
  const items = useMemo(() => {
    const out: Item[] = [];
    const { base, quote } = market;
    if (swaps) {
      for (const s of swaps.items) {
        const delta = swapInBase(market, s);
        const bought = delta.base > 0n;
        const baseAbs = delta.base < 0n ? -delta.base : delta.base;
        const quoteAbs = delta.quote < 0n ? -delta.quote : delta.quote;
        out.push({
          key: `s-${s.transactionHash}-${s.logIndex}`,
          block: s.blockNumber,
          logIndex: s.logIndex,
          time: blockTime(swaps, s.blockNumber),
          hash: s.transactionHash,
          tone: bought ? "text-buy" : "text-sell",
          text: `${bought ? "Bought" : "Sold"} ${formatAmount(baseAbs, base.decimals)} ${base.symbol} for ${formatAmount(
            quoteAbs,
            quote.decimals,
          )} ${quote.symbol}, price ${formatPrice(displayPriceOfSqrt(market, s.sqrtPriceX96))}`,
        });
      }
    }
    if (hookLogs) {
      for (const h of hookLogs.items) {
        if (h.kind !== "flip") continue;
        const sold = sellsBase(market, h.bids);
        out.push({
          key: `f-${h.transactionHash}-${h.logIndex}`,
          block: h.blockNumber,
          logIndex: h.logIndex,
          time: blockTime(hookLogs, h.blockNumber),
          hash: h.transactionHash,
          tone: "text-accent",
          text: `${sold ? "Sells" : "Buys"} at ${formatPrice(levelPrice(market, h.level))} filled and flipped${
            h.partialFill ? " (partly)" : ""
          }`,
        });
      }
    }
    return out
      .sort((a, b) => (a.block === b.block ? b.logIndex - a.logIndex : a.block < b.block ? 1 : -1))
      .slice(0, limit);
  }, [market, swaps, hookLogs, limit]);

  return (
    <section className="rounded-xl border border-line bg-panel">
      <header className="border-b border-line px-4 py-2">
        <h2 className="text-sm font-semibold">Activity</h2>
      </header>
      {items.length === 0 ? (
        <p className="px-4 py-6 text-center text-xs text-muted">
          {swaps ? "Nothing in the last 24 hours." : "Loading…"}
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {items.map((i) => (
            <li key={i.key} className="flex items-baseline gap-3 px-4 py-2 text-xs">
              <span className="w-16 shrink-0 text-muted">{timeAgo(i.time)}</span>
              <span className={`min-w-0 flex-1 ${i.tone}`}>{i.text}</span>
              <a className="shrink-0 text-muted hover:text-ink" href={explorerTx(i.hash)} target="_blank" rel="noreferrer">
                tx ↗
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

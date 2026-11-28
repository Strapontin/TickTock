import { orderLevel } from "@ticktock/shared/browser";
import { lazy, type ReactNode, Suspense, useMemo, useState } from "react";
import { useConnection } from "wagmi";
import { Activity } from "../components/Activity";
import { OrderBook, orderKey } from "../components/OrderBook";
import type { PriceMarker } from "../components/PriceChart";
import { RpcTrouble } from "../components/RpcTrouble";
import { StrategyForm } from "../components/StrategyForm";
import { deployment } from "../config";
import { useHookActivity } from "../data/logs";
import { useMarket, useOrderBook } from "../data/pool";
import { usePositions } from "../data/positions";
import { usePoolStats } from "../data/stats";
import { formatAmount, formatFee, formatPercent, formatPrice } from "../lib/format";
import { levelPrice, sellsBase, spreadRatio, type Strategy } from "../lib/market";
import { NotFound } from "./Placeholder";

// The chart library is the largest dependency after viem: load it only here.
const PriceChart = lazy(() => import("../components/PriceChart").then((m) => ({ default: m.PriceChart })));

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div className="text-[11px] text-muted">{label}</div>
      <div className="num text-sm font-medium">{children}</div>
    </div>
  );
}

export function Pool({ poolId }: { poolId: string }) {
  if (poolId.toLowerCase() !== deployment.pool.id.toLowerCase()) return <NotFound />;
  return <PoolPage />;
}

function PoolPage() {
  const { market, isError } = useMarket();
  const stats = usePoolStats(market);
  const book = useOrderBook(stats.sqrtPriceX96);
  const hookLogs = useHookActivity();
  const [preview, setPreview] = useState<Strategy>();
  const { address } = useConnection();
  const positions = usePositions(address);

  // The user's live orders: highlighted in the book, and drawn on the chart with the strategy being set up.
  const mine = useMemo(() => {
    const orders = new Map<string, { level: number; isBid: boolean }>();
    for (const p of positions.data ?? []) {
      const spread = deployment.spreads[p.live.spreadIndex] ?? 0;
      const level = orderLevel(p.live.sellLevel, spread, p.live.isBid);
      orders.set(orderKey(level, p.live.isBid), { level, isBid: p.live.isBid });
    }
    return orders;
  }, [positions.data]);
  const markers = useMemo<PriceMarker[]>(() => {
    const out: PriceMarker[] = [];
    if (market) {
      for (const o of mine.values()) {
        const sells = sellsBase(market, o.isBid);
        out.push({ price: levelPrice(market, o.level), label: sells ? "your sell" : "your buy", kind: sells ? "sell" : "buy", quiet: true });
      }
    }
    if (preview) {
      out.push({ price: preview.sellPrice, label: "sell", kind: "sell" }, { price: preview.buyPrice, label: "buy", kind: "buy" });
    }
    return out;
  }, [market, mine, preview]);
  const mineKeys = useMemo(() => new Set(mine.keys()), [mine]);

  if (!market) {
    return (
      <div className="space-y-4">
        <RpcTrouble show={isError} />
        <p className="text-sm text-muted">Loading the pool…</p>
      </div>
    );
  }

  const changeTone = stats.change === undefined ? "" : stats.change >= 0 ? "text-buy" : "text-sell";
  return (
    <div className="space-y-4">
      <RpcTrouble show={stats.priceError || book.isError} />
      <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {market.base.symbol} <span className="text-muted">/ {market.quote.symbol}</span>
          </h1>
          <p className="num mt-1 text-3xl font-semibold">
            {stats.price === undefined ? "…" : formatPrice(stats.price)}{" "}
            <span className="text-sm font-normal text-muted">{market.quote.symbol}</span>
          </p>
        </div>
        <Stat label="24h change">
          <span className={changeTone}>
            {stats.change === undefined ? "–" : `${stats.change >= 0 ? "+" : ""}${formatPercent(stats.change)}`}
          </span>
        </Stat>
        <Stat label="24h volume">
          {stats.volume === undefined ? "…" : `${formatAmount(stats.volume, market.quote.decimals, 0)} ${market.quote.symbol}`}
        </Stat>
        <Stat label="Pool fee">{formatFee(market.fee)}</Stat>
        <Stat label="Spreads">{market.spreads.map((s) => formatPercent(spreadRatio(s), 1)).join(" · ")}</Stat>
      </div>

      {/* Phones get the chart, then the book, then the activity. Wide screens put the book in a side column. */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <section className="min-w-0 rounded-xl border border-line bg-panel p-3 lg:col-start-1 lg:row-start-1">
          <div className="mb-1 flex items-baseline justify-between px-1">
            <h2 className="text-sm font-semibold">Price, last 24 hours</h2>
            <span className="text-[11px] text-muted">
              {stats.swaps && stats.swaps.items.length === 0
                ? "no trades in the last 24 hours"
                : mine.size > 0
                  ? "dotted lines: your orders"
                  : ""}
            </span>
          </div>
          <Suspense fallback={<div className="h-72" />}>
            <PriceChart points={stats.points} markers={markers} />
          </Suspense>
        </section>
        <div className="space-y-4 self-start lg:col-start-2 lg:row-span-2 lg:row-start-1">
          <StrategyForm market={market} sqrtPriceX96={stats.sqrtPriceX96} onPreview={setPreview} />
          <OrderBook
            market={market}
            levels={book.data}
            sqrtPriceX96={stats.sqrtPriceX96}
            price={stats.price}
            mine={mineKeys}
            loading={book.isPending}
          />
        </div>
        <div className="min-w-0 lg:col-start-1 lg:row-start-2">
          <Activity market={market} swaps={stats.swaps} hookLogs={hookLogs.data} />
        </div>
      </div>
    </div>
  );
}

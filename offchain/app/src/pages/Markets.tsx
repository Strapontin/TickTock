import { RpcTrouble } from "../components/RpcTrouble";
import { deployment } from "../config";
import { useMarket, useOrderBook } from "../data/pool";
import { usePoolStats } from "../data/stats";
import { formatAmount, formatFee, formatPercent, formatPrice } from "../lib/format";
import { spreadRatio } from "../lib/market";
import { Link, navigate } from "../router";

export function Markets() {
  const { market, isError } = useMarket();
  const stats = usePoolStats(market);
  const book = useOrderBook(stats.sqrtPriceX96);
  const to = `/pool/${deployment.pool.id}`;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Markets</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Repeating limit orders on Uniswap v4. Pick a price to sell at and a spread: your order sells there, buys back
          lower, and repeats, compounding the spread and the pool fees.
        </p>
      </div>
      <RpcTrouble show={isError || stats.priceError} />
      <div className="overflow-x-auto rounded-xl border border-line bg-panel">
        <table className="w-full text-sm">
          <thead className="border-b border-line text-left text-xs text-muted">
            <tr>
              <th className="px-4 py-2 font-medium">Pair</th>
              <th className="px-4 py-2 text-right font-medium">Price</th>
              <th className="px-4 py-2 text-right font-medium">24h volume</th>
              <th className="hidden px-4 py-2 text-right font-medium md:table-cell">Levels with orders</th>
              <th className="px-4 py-2 text-right font-medium">Fee</th>
              <th className="hidden px-4 py-2 font-medium lg:table-cell">Spreads</th>
            </tr>
          </thead>
          <tbody>
            <tr className="cursor-pointer hover:bg-panel-2" onClick={() => navigate(to)}>
              <td className="px-4 py-3 font-medium">
                <Link to={to} className="hover:underline">
                  {market ? `${market.base.symbol} / ${market.quote.symbol}` : "…"}
                </Link>
              </td>
              <td className="num px-4 py-3 text-right">
                {stats.price === undefined || !market ? "…" : `${formatPrice(stats.price)} ${market.quote.symbol}`}
              </td>
              <td className="num px-4 py-3 text-right">
                {stats.volume === undefined || !market
                  ? "…"
                  : `${formatAmount(stats.volume, market.quote.decimals, 0)} ${market.quote.symbol}`}
              </td>
              <td className="num hidden px-4 py-3 text-right md:table-cell">{book.data?.length ?? "…"}</td>
              <td className="num px-4 py-3 text-right">{formatFee(deployment.pool.fee)}</td>
              <td className="num hidden px-4 py-3 text-muted lg:table-cell">
                {deployment.spreads.map((s) => formatPercent(spreadRatio(s), 1)).join(" · ")}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

import { useBlockNumber } from "wagmi";
import { deployment } from "../config";
import { usePoolTokens } from "../data/tokens";
import { formatFee, formatPercent } from "../lib/format";
import { Link } from "../router";

export function Markets() {
  const tokens = usePoolTokens();
  const block = useBlockNumber({ watch: { pollingInterval: 4_000 } });
  const sameAddress = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const base = tokens.data?.find((t) => sameAddress(t.address, deployment.tokens.base));
  const quote = tokens.data?.find((t) => sameAddress(t.address, deployment.tokens.quote));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Markets</h1>
        <p className="mt-1 text-sm text-muted">
          Repeating limit orders on Uniswap v4: sell at a high price, buy back at a low one, and repeat.
        </p>
      </div>
      <div className="overflow-hidden rounded-xl border border-line bg-panel">
        <table className="w-full text-sm">
          <thead className="border-b border-line text-left text-xs text-muted">
            <tr>
              <th className="px-4 py-2 font-medium">Pair</th>
              <th className="px-4 py-2 font-medium">Fee</th>
              <th className="hidden px-4 py-2 font-medium sm:table-cell">Spreads</th>
            </tr>
          </thead>
          <tbody>
            <tr className="hover:bg-panel-2">
              <td className="px-4 py-3 font-medium">
                <Link to={`/pool/${deployment.pool.id}`} className="hover:underline">
                  {base && quote ? `${base.symbol} / ${quote.symbol}` : tokens.isError ? "Couldn't load" : "…"}
                </Link>
              </td>
              <td className="num px-4 py-3">{formatFee(deployment.pool.fee)}</td>
              <td className="num hidden px-4 py-3 text-muted sm:table-cell">
                {deployment.spreads.map((s) => formatPercent(1.0001 ** s - 1, 1)).join(" · ")}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="num text-xs text-muted">Block {block.data?.toString() ?? "…"}</p>
    </div>
  );
}

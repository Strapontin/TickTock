import { tickTockHookAbi } from "@ticktock/shared/browser";
import { useState } from "react";
import { useConnection, useSimulateContract, useSwitchChain, useWriteContract } from "wagmi";
import { chain, deployment } from "../config";
import type { Position } from "../data/positions";
import { useTx } from "../data/tx";
import { explainError } from "../lib/errors";
import { formatAmount } from "../lib/format";
import { inBaseAndQuote, type Market } from "../lib/market";
import { TxStatus } from "./TxStatus";

const FAR_DEADLINE = 2n ** 40n;
const DEADLINE_SECONDS = 20 * 60;

/** A share of a position, simulated to show what comes out, then withdrawn. Withdrawals work in or out of range. */
export function WithdrawPanel({ market, position }: { market: Market; position: Position }) {
  const { address, chainId } = useConnection();
  const [percent, setPercent] = useState(100);
  // In the units of the position's own group: the hook converts a merged group's shares itself.
  const shares = percent === 100 ? position.shares : (position.shares * BigInt(percent)) / 100n;
  const wrongChain = chainId !== chain.id;

  const simulation = useSimulateContract({
    address: deployment.hook,
    abi: tickTockHookAbi,
    functionName: "withdraw",
    args: address ? [position.groupId, shares, address, FAR_DEADLINE] : undefined,
    account: address,
    chainId: chain.id,
    query: { enabled: Boolean(address) && shares > 0n, refetchInterval: 12_000 },
  });
  const write = useWriteContract();
  const switchChain = useSwitchChain();
  const tx = useTx();

  const out = simulation.data ? inBaseAndQuote(market, ...simulation.data.result) : undefined;

  async function withdraw() {
    if (!address) return;
    const deadline = BigInt(Math.floor(Date.now() / 1000) + DEADLINE_SECONDS);
    await tx.run(`Withdraw ${percent}%`, () =>
      write.mutateAsync({
        address: deployment.hook,
        abi: tickTockHookAbi,
        functionName: "withdraw",
        args: [position.groupId, shares, address, deadline],
        chainId: chain.id,
      }),
    );
  }

  return (
    <div className="space-y-3 rounded-lg bg-panel-2 p-3">
      <div className="flex items-center gap-3">
        <input
          type="range"
          min={1}
          max={100}
          value={percent}
          onChange={(e) => setPercent(Number(e.target.value))}
          className="w-full accent-[var(--accent)]"
          aria-label="Share to withdraw"
        />
        <span className="num w-12 text-right text-sm font-medium">{percent}%</span>
      </div>
      <div className="flex gap-1">
        {[25, 50, 75, 100].map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => setPercent(p)}
            className={`flex-1 rounded-md px-2 py-1 text-xs ${p === percent ? "bg-panel font-semibold" : "text-muted hover:text-ink"}`}
          >
            {p}%
          </button>
        ))}
      </div>
      <p className="num text-xs text-muted">
        You receive{" "}
        {out ? (
          <span className="text-ink">
            {formatAmount(out.base, market.base.decimals)} {market.base.symbol} and {formatAmount(out.quote, market.quote.decimals)}{" "}
            {market.quote.symbol}
          </span>
        ) : simulation.isError ? (
          "–"
        ) : (
          "…"
        )}
      </p>
      {simulation.isError && <p className="rounded-md bg-warn-soft px-3 py-2 text-xs">{explainError(simulation.error)}</p>}
      {wrongChain ? (
        <button
          type="button"
          onClick={() => switchChain.mutate({ chainId: chain.id })}
          className="w-full rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-accent-ink"
        >
          Switch to {chain.name}
        </button>
      ) : (
        <button
          type="button"
          disabled={!simulation.data || tx.busy}
          onClick={withdraw}
          className="w-full rounded-lg border border-line bg-panel px-4 py-2 text-sm font-semibold hover:bg-bg disabled:cursor-not-allowed disabled:opacity-50"
        >
          {tx.busy ? "Waiting…" : `Withdraw ${percent}%`}
        </button>
      )}
      <TxStatus state={tx.state} />
    </div>
  );
}

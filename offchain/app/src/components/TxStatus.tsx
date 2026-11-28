import { explorerTx } from "../config";
import type { TxState } from "../data/tx";

export function TxStatus({ state }: { state: TxState }) {
  if (state.status === "idle") return null;
  const link =
    "hash" in state && state.hash ? (
      <a className="ml-1 underline" href={explorerTx(state.hash)} target="_blank" rel="noreferrer">
        view ↗
      </a>
    ) : null;
  const tone =
    state.status === "error"
      ? "bg-sell-soft text-sell"
      : state.status === "done"
        ? "bg-buy-soft text-buy"
        : "bg-panel-2 text-muted";
  const text =
    state.status === "signing"
      ? `${state.label}: confirm in your wallet…`
      : state.status === "pending"
        ? `${state.label}: waiting for the block…`
        : state.status === "done"
          ? `${state.label}: done.`
          : `${state.label} failed. ${state.message}`;
  return (
    <p className={`rounded-md px-3 py-2 text-xs ${tone}`} role="status">
      {text}
      {link}
    </p>
  );
}

import { useEffect, useRef, useState } from "react";
import { useConnect, useConnection, useConnectors, useDisconnect } from "wagmi";
import { shortAddress } from "../lib/format";

export function ConnectButton() {
  const { address, status } = useConnection();
  const connectors = useConnectors();
  const connect = useConnect();
  const disconnect = useDisconnect();
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!menu.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  // Wallets that announce themselves (EIP-6963) make the generic "Injected" entry a duplicate.
  const announced = connectors.filter((c) => c.type === "injected" && c.id !== "injected");
  const choices = announced.length > 0 ? announced : connectors;

  if (address) {
    return (
      <div className="relative" ref={menu}>
        <button
          type="button"
          onClick={() => setOpen(!open)}
          className="num rounded-lg border border-line bg-panel px-3 py-1.5 text-sm font-medium hover:bg-panel-2"
        >
          {shortAddress(address)}
        </button>
        {open && (
          <div className="absolute right-0 z-20 mt-2 w-44 rounded-lg border border-line bg-panel p-1 shadow-lg">
            <button
              type="button"
              className="w-full rounded-md px-3 py-2 text-left text-sm hover:bg-panel-2"
              onClick={() => {
                void navigator.clipboard?.writeText(address);
                setOpen(false);
              }}
            >
              Copy address
            </button>
            <button
              type="button"
              className="w-full rounded-md px-3 py-2 text-left text-sm text-sell hover:bg-panel-2"
              onClick={() => {
                disconnect.mutate();
                setOpen(false);
              }}
            >
              Disconnect
            </button>
          </div>
        )}
      </div>
    );
  }

  const busy = status === "connecting" || status === "reconnecting" || connect.isPending;
  return (
    <div className="relative" ref={menu}>
      <button
        type="button"
        disabled={busy}
        onClick={() => setOpen(!open)}
        className="rounded-lg bg-accent px-3 py-1.5 text-sm font-semibold text-accent-ink hover:opacity-90 disabled:opacity-60"
      >
        {busy ? "Connecting…" : "Connect wallet"}
      </button>
      {open && (
        <div className="absolute right-0 z-20 mt-2 w-64 rounded-lg border border-line bg-panel p-1 shadow-lg">
          {choices.length === 0 && (
            <p className="px-3 py-2 text-sm text-muted">
              No wallet found. Install a browser wallet such as MetaMask or Rabby, then reload.
            </p>
          )}
          {choices.map((c) => (
            <button
              key={c.uid}
              type="button"
              className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-panel-2"
              onClick={() => {
                connect.mutate({ connector: c });
                setOpen(false);
              }}
            >
              {c.icon ? <img src={c.icon} alt="" className="h-5 w-5" /> : <span className="h-5 w-5" />}
              {c.id === "injected" ? "Browser wallet" : c.name}
            </button>
          ))}
          {connect.error && <p className="px-3 py-2 text-xs text-sell">{connect.error.message.split("\n")[0]}</p>}
        </div>
      )}
    </div>
  );
}

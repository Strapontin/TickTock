import type { ReactNode } from "react";
import { useConnection, useSwitchChain } from "wagmi";
import { chain, deployment, explorerAddress, isTestnet, REPO_URL } from "../config";
import { Link, usePath } from "../router";
import { ConnectButton } from "./ConnectButton";

const pages = [
  { to: "/", label: "Markets" },
  { to: "/portfolio", label: "Portfolio" },
  ...(isTestnet ? [{ to: "/testnet", label: "Testnet tools" }] : []),
  { to: "/about", label: "How it works" },
];

function isActive(to: string, path: string) {
  return to === "/" ? path === "/" || path.startsWith("/pool/") : path.startsWith(to);
}

function Logo() {
  return (
    <Link to="/" className="flex items-center gap-2 font-semibold tracking-tight">
      <svg viewBox="0 0 32 32" className="h-7 w-7" aria-hidden="true">
        <rect width="32" height="32" rx="8" fill="var(--accent)" />
        <path
          d="M6 20 L11 12 L16 20 L21 12 L26 20"
          fill="none"
          stroke="var(--accent-ink)"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      TickTock
    </Link>
  );
}

function WrongNetwork() {
  const { chainId, isConnected } = useConnection();
  const switchChain = useSwitchChain();
  if (!isConnected || chainId === chain.id) return null;
  return (
    <div className="border-b border-line bg-warn-soft">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm">
        <span>Your wallet is on another network. TickTock runs on {chain.name}.</span>
        <button
          type="button"
          disabled={switchChain.isPending}
          onClick={() => switchChain.mutate({ chainId: chain.id })}
          className="rounded-md bg-warn px-3 py-1 font-semibold text-bg disabled:opacity-60"
        >
          {switchChain.isPending ? "Switching…" : `Switch to ${chain.name}`}
        </button>
      </div>
      {switchChain.error && (
        <p className="mx-auto max-w-6xl px-4 pb-2 text-xs text-sell">{switchChain.error.message.split("\n")[0]}</p>
      )}
    </div>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const path = usePath();
  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-line bg-panel">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <Logo />
          <nav className="order-last flex w-full gap-1 overflow-x-auto text-sm [scrollbar-width:none] sm:order-none sm:w-auto">
            {pages.map((p) => (
              <Link
                key={p.to}
                to={p.to}
                className={`whitespace-nowrap rounded-md px-3 py-1.5 ${
                  isActive(p.to, path) ? "bg-panel-2 font-medium text-ink" : "text-muted hover:text-ink"
                }`}
              >
                {p.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3">
            <span className="hidden items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-xs text-muted sm:flex">
              <span className={`h-1.5 w-1.5 rounded-full ${isTestnet ? "bg-warn" : "bg-buy"}`} />
              {chain.name}
              {isTestnet && " testnet"}
            </span>
            <ConnectButton />
          </div>
        </div>
      </header>
      <WrongNetwork />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">{children}</main>
      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-wrap gap-x-5 gap-y-1 px-4 py-4 text-xs text-muted">
          <span>Unaudited. Testnet only.</span>
          <a className="hover:text-ink" href={explorerAddress(deployment.hook)} target="_blank" rel="noreferrer">
            Hook
          </a>
          <a className="hover:text-ink" href={explorerAddress(deployment.factory)} target="_blank" rel="noreferrer">
            Factory
          </a>
          <a className="hover:text-ink" href={`${REPO_URL}/blob/main/docs/DESIGN.md`} target="_blank" rel="noreferrer">
            Design
          </a>
          <a className="hover:text-ink" href={REPO_URL} target="_blank" rel="noreferrer">
            Source
          </a>
        </div>
      </footer>
    </div>
  );
}

import type { ReactNode } from "react";
import { deployment, REPO_URL } from "../config";
import { formatFee, formatPercent } from "../lib/format";
import { spreadRatio } from "../lib/market";
import { Link } from "../router";

/** The price wandering between a strategy's two levels: it buys where the price falls through the low one, sells where it rises through the high one. */
function StrategyDiagram() {
  const sellY = 60;
  const buyY = 150;
  // A price path, and where it crosses each level.
  const path = "M 20 105 L 70 125 L 110 170 L 160 140 L 210 95 L 260 40 L 300 75 L 340 110 L 380 160 L 430 175 L 470 120 L 520 45 L 560 70 L 620 100";
  const buys = [
    { x: 93, y: buyY },
    { x: 372, y: buyY },
  ];
  const sells = [
    { x: 242, y: sellY },
    { x: 510, y: sellY },
  ];
  return (
    <svg viewBox="0 0 640 210" className="h-auto w-full" role="img" aria-labelledby="diagram-title">
      <title id="diagram-title">The price crossing a strategy's buy and sell levels, filling the order each time</title>
      <line x1="10" x2="630" y1={sellY} y2={sellY} stroke="var(--sell)" strokeWidth="1.5" strokeDasharray="6 5" />
      <line x1="10" x2="630" y1={buyY} y2={buyY} stroke="var(--buy)" strokeWidth="1.5" strokeDasharray="6 5" />
      <text x="14" y={sellY - 8} fontSize="12" fill="var(--sell)">
        sell price
      </text>
      <text x="14" y={buyY + 20} fontSize="12" fill="var(--buy)">
        buy price
      </text>
      <path d={path} fill="none" stroke="var(--muted)" strokeWidth="2" strokeLinejoin="round" />
      {buys.map((p, i) => (
        <g key={`b${i}`}>
          <circle cx={p.x} cy={p.y} r="7" fill="var(--buy)" />
          <text x={p.x} y={p.y + 4} fontSize="9" textAnchor="middle" fill="var(--bg)" fontWeight="700">
            B
          </text>
        </g>
      ))}
      {sells.map((p, i) => (
        <g key={`s${i}`}>
          <circle cx={p.x} cy={p.y} r="7" fill="var(--sell)" />
          <text x={p.x} y={p.y + 4} fontSize="9" textAnchor="middle" fill="var(--bg)" fontWeight="700">
            S
          </text>
        </g>
      ))}
      <text x="630" y="200" fontSize="11" textAnchor="end" fill="var(--muted)">
        time →
      </text>
    </svg>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
      <div className="space-y-2 text-sm leading-relaxed text-ink/90">{children}</div>
    </section>
  );
}

function Term({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 sm:grid-cols-[9rem_1fr]">
      <dt className="font-medium">{name}</dt>
      <dd className="text-muted">{children}</dd>
    </div>
  );
}

export function About() {
  const spreads = deployment.spreads.map((s) => formatPercent(spreadRatio(s), 1));
  return (
    <article className="mx-auto max-w-3xl space-y-8">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">How it works</h1>
        <p className="text-sm leading-relaxed text-muted">
          TickTock runs a repeating limit order on Uniswap v4. You pick a price to sell at and a spread. Your order sells
          at the high price, buys back at the low one, and repeats for as long as the price keeps moving between them.
          Swaps from routers and arbitrage bots fill it; nothing runs on a server.
        </p>
      </header>

      <Section title="A strategy">
        <div className="rounded-xl border border-line bg-panel p-4">
          <StrategyDiagram />
        </div>
        <p>
          Say you start with the quote token, and pick a sell price with a 0.5% spread. Your order waits at the buy price, below
          the market. When the price falls through it (B), the order buys. The hook then moves it up to the sell price.
          When the price rises through that (S), it sells, ending with more of the quote token than it started with, and moves back
          down. Starting with the other token works the same way, selling first.
        </p>
      </Section>

      <Section title="The terms">
        <dl className="space-y-3">
          <Term name="Spread">
            The gap between your two prices, picked from a fixed menu: {spreads.join(", ")} on this pool.
          </Term>
          <Term name="Level">
            Prices come on a grid, one level about every 0.1%. Each order sits in a single tick, 0.01% wide, and fills at its
            middle, so the price you see before signing is the price you get.
          </Term>
          <Term name="Round trip">
            One buy and one sell. Each multiplies your position by about one plus the spread, plus the pool fee on both
            fills.
          </Term>
          <Term name="Flip">
            Once the price has gone all the way through your order, the hook moves it to the other price. Swaps do this as
            part of the trade, up to a budget per swap; a keeper bot flips the rest, and anyone can.
          </Term>
          <Term name="Group">
            Everyone with the same strategy and side shares one order, with shares, and fills pro rata. When two groups meet
            after a flip, the older one takes the other in, and the shares follow.
          </Term>
        </dl>
      </Section>

      <Section title="Fees compound">
        <p>
          Swappers pay the pool fee ({formatFee(deployment.pool.fee)} here) to the orders they fill. It stays in your
          position and goes back on the book with it at every flip, along with the spread you earned. There's no protocol
          fee, and no owner who could add one.
        </p>
      </Section>

      <Section title="Withdrawals always work">
        <p>
          Withdraw any share of a position at any time: in range or out, before or after a flip. You get your part of the
          order at the current price, plus anything waiting to be placed and the fees earned. Nothing is locked, and there
          is no admin who could pause it.
        </p>
      </Section>

      <Section title="Risks">
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            <strong>The contracts aren't audited yet.</strong> This site runs on a testnet, with test tokens worth nothing.
          </li>
          <li>
            <strong>A level can wait for a flip.</strong> If a swap's budget runs out and no keeper flips your level, your
            order misses the next trade until someone does. Your funds stay withdrawable the whole time.
          </li>
          <li>
            <strong>It's still a limit order.</strong> If the price leaves your range and doesn't come back, you keep
            holding whatever you last bought or sold into.
          </li>
          <li>
            <strong>Tokens that charge a fee on transfer don't work</strong> with the hook.
          </li>
        </ul>
      </Section>

      <p className="text-sm text-muted">
        The full design is in the{" "}
        <a className="text-accent hover:underline" href={`${REPO_URL}/blob/main/docs/DESIGN.md`} target="_blank" rel="noreferrer">
          design spec
        </a>
        . Ready to try it?{" "}
        <Link to={`/pool/${deployment.pool.id}`} className="text-accent hover:underline">
          Open the pool
        </Link>
        .
      </p>
    </article>
  );
}

# TickTock off-chain services

This branch adds the off-chain services and the web app to the contracts:

| Package | What it does |
|---|---|
| [indexer/](indexer) | A [Ponder](https://ponder.sh) indexer: hooks, pools, groups, positions, the order book, and the history of every hook event. The data source for the front end. |
| [keeper/](keeper) | The keeper bot. It flips what swaps leave behind: levels over a swap's budget, levels a scan skipped as small, and levels the price stopped inside after 90% sold. |
| [trader/](trader) | A scripted trader for the testnet soak, standing in for the arbitrage bots a testnet doesn't have. |
| [app/](app) | The web app: a static site that reads the chain directly, published on GitHub Pages. See [docs/FRONTEND.md](../docs/FRONTEND.md). |
| [shared/](shared) | The ABIs (generated from the contracts), the deployment file loader, strategy and tick math, the Universal Router encoding, and the test harness. |

Both read a deployment file written by `script/testnet/DeployTestnet.s.sol` (by default `deployments/unichain-sepolia.json`). They work independently: the keeper reads the chain directly.

## Setup

Requires Node 22.12 or later, and [Foundry](https://getfoundry.sh) for the tests.

```sh
forge build              # at the repository root: the ABIs and the testnet scripts
cd offchain
npm ci
npm run abis             # regenerates shared/src/abis.ts after a contract change; CI checks it's current
```

Versions are pinned exactly (`.npmrc`), and only to releases at least two weeks old when added.

## Web app

```sh
cd offchain/app
npm run dev              # http://localhost:5173
npm run build            # static files in dist/
```

It has no server and doesn't use the indexer: it reads the chain directly, from the visitor's browser (docs/FRONTEND.md section 4.5). `.github/workflows/pages.yml` publishes it to GitHub Pages on each push to the `frontend` branch. The same `dist/` works on any static host.

| Variable (build time) | Default |
|---|---|
| `VITE_RPC_URL` | One URL or several, comma-separated, used in order. Default: the chain's public endpoints |
| `VITE_LOGS_RPC_URL` | For `eth_getLogs` only. Default: publicnode, which allows large block ranges |

Both end up in the public site: an endpoint with an API key needs the key restricted to the site's origin.

## Indexer

```sh
cd offchain/indexer
npm run dev              # local development: PGlite in .ponder/, http://localhost:42069
DATABASE_URL=postgres://... npm start -- --schema ticktock   # production
```

| Variable | Default |
|---|---|
| `TICKTOCK_DEPLOYMENT` | `deployments/unichain-sepolia.json` |
| `PONDER_RPC_URL` | One URL or several, comma-separated, load-balanced. Default: the chain's public endpoints |
| `DATABASE_URL` | Unset: PGlite, for development only |

APIs:

- `/graphql`: every table, with relations (GraphiQL in a browser).
- `/sql/*`: read-only SQL for `@ponder/client`.
- `/positions/:owner`: a user's positions, each with its group.
- `/book/:poolId`: every level with liquidity, lowest first.
- `/ready` and `/status`: readiness and the last indexed block.

How state is kept:

- **Slots follow the events.** Which group holds which side of each strategy is updated from the events: a flip moves a strategy's group to its other side, and the survivor of a merge takes the destination.
- **Amounts come from the hook.** Liquidity, pending tokens and shares are read from the hook (`getGroup`, `getLevel`) at the end of each event's block, so they never drift from what the hook stores.
- **Swaps are indexed only for the deployment's pools.** The PoolManager emits swaps for every pool on the chain, so the indexer filters them by pool id.

Ponder 0.18 depends on packages with published advisories: `drizzle-orm`, `vite`, `@hono/node-server` and `graphql-yoga`. Most are in features the indexer doesn't use, like static file serving, the Vite dev server, or SQL identifiers built from user input. Ponder's latest release pins the same versions. Until it updates them, put the API behind a reverse proxy that only forwards the routes above, and don't expose `ponder dev`.

## Keeper

```sh
cd offchain/keeper
KEEPER_DRY_RUN=1 npm start   # simulate only
npm start
```

It loads the repository's `.env`. Settings:

| Variable | Default |
|---|---|
| `TICKTOCK_DEPLOYMENT` | `deployments/unichain-sepolia.json` |
| `KEEPER_RPC_URL` | One URL or several, comma-separated, used in order. Default: the chain's public endpoints |
| `KEEPER_LOGS_RPC_URL` | For `eth_getLogs` only. Default: publicnode, which allows large block ranges |
| `KEEPER_PRIVATE_KEY` | Falls back to `PRIVATE_KEY`, the testnet key |
| `KEEPER_POLL_MS` | 5000 |
| `KEEPER_MAX_OPS` | The factory's `maxOpsPerSwap` (at least 9) |
| `KEEPER_MAX_GAS_PRICE_GWEI` | 1 |
| `KEEPER_START_BLOCK` | The deployment's start block |
| `KEEPER_DRY_RUN` | Unset. `1` simulates only |

Each run:

1. Reads the logs since the last run: new hooks, new pools, activity, and `LevelSkipped`.
2. For each pool with activity, calls `flipCrossed` until nothing crossed is left, then tries `flipLevel` on the level the price is inside.
3. Retries `flipLevel` on every skipped level until it flips or isn't crossed any more.

It only sends what its simulation says will succeed and do work, one transaction at a time. Above the gas price cap it waits, and keeps the work for the next run.

The keeper's state lives in memory, so a restart reads the logs again from `KEEPER_START_BLOCK`.

The protocol pays keepers nothing (DESIGN.md section 5.3), so running one costs gas. On the testnet that's negligible.

## Trader

```sh
cd offchain/trader
npm start
```

Each step swaps a random amount, up to `TRADER_MAX_ORDERS` orders, through the Universal Router.

- **Direction:** random while the price is within `TRADER_RANGE_TICKS` of where the trader found it, and back toward that point once it's outside.
- **Funds:** it mints what it pays with, since the test tokens are their own faucet.
- **Key:** `TRADER_PRIVATE_KEY`, falling back to `PRIVATE_KEY`. It refuses the keeper's key, since two processes sharing a key collide on nonces.

`TRADER_INTERVAL_MS` sets the time between trades (default 30 s).

## RPC endpoints

Unichain's public endpoint limits requests per IP, and load-balances across nodes that lag each other. A node can answer from before a transaction it already confirmed. So:

- **Several endpoints by default.** Without settings, every service uses four public endpoints (`shared/src/rpc.ts`). The indexer load-balances across them. The bots use one at a time and move to the next on errors, which keeps their reads on one node.
- **The bots wait for their own transactions.** After each one, they wait until the endpoint has its block before reading or estimating again.
- **Logs need large block ranges.** Providers' free tiers limit `eth_getLogs` to between 10 blocks (Alchemy) and 1,000 (thirdweb). The keeper reads its logs from `KEEPER_LOGS_RPC_URL`, publicnode by default, which allows 50,000-block ranges. It also shrinks its chunks when an endpoint refuses a range. Ponder adapts on its own.
- **For a soak of several days, use a provider.** Alchemy, QuickNode, dRPC and others serve Unichain Sepolia. Set `PONDER_RPC_URL`, `KEEPER_RPC_URL` and `TRADER_RPC_URL` in the repository's `.env`, which all three services load (see `.env.example`).

## Testnet soak

The soak (docs/PLAN.md step 14) runs three processes, each in its own terminal or under a process manager:

```sh
cd offchain/keeper && npm start     # KEEPER_PRIVATE_KEY, funded with a little Sepolia ETH
cd offchain/trader && npm start     # PRIVATE_KEY
cd offchain/indexer && npm run dev  # optional for the soak; the front end's data source
```

Every so often, check the live pool against the invariant suite's structure checks. Run this from the repository root:

```sh
forge script script/testnet/CheckState.s.sol --rpc-url unichain_sepolia
```

It fails on any broken structure. It also reports how many live groups sit on crossed levels waiting for a flip; that number should stay near 0 while the keeper runs.

## Tests

```sh
cd offchain
npm test
```

The tests use a local chain:

1. Anvil forks Unichain Sepolia at a pinned block. The public RPC is used the first time; anvil caches the state after that.
2. The repository's own scripts deploy and seed TickTock.
3. The tests drive the chain from there.

What they cover:

- **Shared:** the tick math port, against v4-core's source and its known prices.
- **Indexer:** every indexed group, slot, position and level must match the hook's state, after a backfill and in realtime. The activity includes merges and a withdrawal that converts merged shares.
- **Trader:** a seeded walk trades both ways and stays near where it started.
- **Keeper:**
  - Leftovers from a swap's budget.
  - A level a scan skipped.
  - A level 90% sold, and one that isn't.
  - Dry runs, and the gas price cap.

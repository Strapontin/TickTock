# TickTock: front-end plan

A brief for building TickTock's web app. Read [DESIGN.md](DESIGN.md) sections 1 to 8 for the protocol. This page covers what the app does, how it talks to the contracts and the indexer, and which pages to build. Everything here targets Unichain Sepolia first. Mainnet waits for the audit.

## 1. The app in one paragraph

TickTock lets someone run a repeating limit order on Uniswap v4. They pick a pair, a sell price, and a spread from a menu. The hook sells at the high price, buys back at the low price, and repeats forever, compounding the profit and the swap fees. Each round trip multiplies the position by about `1.0001^spread`, plus the pool fee earned on both fills. The app is for these makers: create a strategy, watch it fill and flip, and withdraw at any time. Swaps come from routers and arbitrage bots, not from this app. The exception is a testnet trade page, because a testnet has no arbitrage.

## 2. Where the code goes

- **Branch:** create `frontend` from `offchain`, and merge `offchain` into it to pick up changes. `offchain` already merges `main`, so the contracts and the deployment files come along.
- **Location:** put the app in `offchain/app`, as one more npm workspace next to `shared`, `indexer`, `keeper` and `trader` (add it to `offchain/package.json`).
- **Reuse `@ticktock/shared`:**
  - The ABIs (`abis.ts`, generated from the contracts).
  - Tick math (`tickMath.ts`).
  - Strategy math (`strategy.ts`).
  - The Universal Router encoding (`universalRouter.ts`).
  - The periphery ABIs (`periphery.ts`).
- **One fix first:** `shared/src/index.ts` also exports `loadDeployment`, which imports `node:fs` and breaks a browser bundle. Add `shared/src/browser.ts`, which re-exports everything except `deployment.ts`'s functions (its types are fine), and export it as `@ticktock/shared/browser`. The app imports only from there.
- **Deployment file:** import the JSON from `offchain/app/src` with `import deployment from "../../../deployments/unichain-sepolia.json"`. `script/testnet/DeployTestnet.s.sol` writes it. The `Deployment` type in `shared/src/deployment.ts` describes it.
- **Versions:** follow the repository's rules (`offchain/.npmrc`). Pin exact versions only, and only releases at least two weeks old. Use viem `2.57.17`, the same version as the rest of `offchain/`.

## 3. Stack

| Concern | Choice |
|---|---|
| Framework | React with TypeScript, built with Vite. A static single-page app: no server. |
| Chain access | viem plus wagmi, with TanStack Query (which wagmi uses). |
| Wallets | wagmi's injected connector (MetaMask, Rabby, and so on). WalletConnect only if the owner supplies a project ID. |
| Indexer data | `fetch` against the indexer's REST and GraphQL endpoints, cached with TanStack Query. |
| Styling | Tailwind. |
| Charts | A small candlestick or line chart library, such as TradingView's lightweight-charts. |
| Tests | Vitest for the math and the hooks; Playwright for end-to-end runs (section 9). |

Configuration comes from Vite environment variables:

- `VITE_INDEXER_URL`: default `http://localhost:42069`.
- `VITE_RPC_URL`: default `https://sepolia.unichain.org`.
- `VITE_WALLETCONNECT_PROJECT_ID`: optional.

The chain is viem's `unichainSepolia` (ID 1301). Explorers: `https://sepolia.uniscan.xyz` and `https://unichain-sepolia.blockscout.com`.

## 4. Data sources

Use the indexer to find things and to show history. Use the chain for every number a user acts on, such as a position's value before a withdrawal, and for the current price.

### 4.1 Contracts and addresses

All addresses are in the deployment file:

| Field | What it is |
|---|---|
| `hook` | The TickTock hook for the deployed config. Users call it directly. |
| `factory` | Creates hooks. The app only reads its `HookCreated` events, through the indexer. |
| `pool` | The pool key (`currency0`, `currency1`, `fee`, `tickSpacing` = 1, `hooks`) and its `id`. |
| `tokens.base`, `tokens.quote` | The pair as people say it: tWETH (18 decimals) priced in tUSDC (6 decimals). Which one is `currency0` depends on the addresses, so never assume. |
| `levelSpacing`, `spreads` | The config: levels every 10 ticks (about 0.1%), spreads of 10, 20, 50, 100 and 200 ticks (about 0.1% to 2%). Read them from the file, or from `hook.config()`. |
| `stateView` | Uniswap's `StateView`, for the pool price. |
| `universalRouter`, `permit2`, `quoter` | Uniswap's periphery, for the testnet trade page. |

### 4.2 Hook reads

| Call | Returns | Used for |
|---|---|---|
| `config()` | `(levelSpacing, spreads)` | The price grid and the spread menu |
| `positionOf(user, groupId)` | `(amount0, amount1)` | A position's value now, fees included. It follows merges by itself. |
| `sharesOf(user, groupId)` | shares | What to pass to `withdraw` |
| `getGroup(groupId)` | `liquidity, pending0, pending1, mergedInto, sellLevel, spreadIndex, isBid, poolId, totalShares, ...` | A group's side and level |
| `resolveGroup(groupId)` | group ID | Where an absorbed group's shares went |
| `getLevel(poolId, level)` | `askLiquidity, bidLiquidity, askMask, bidMask, ...` | One level of the order book |
| `getPool(poolId)` | `currency0, currency1, fee, askCursor, bidCursor` | The pool's tokens and fee |
| `slotGroup(poolId, level, isBid, spreadIndex)` | group ID, or 0 | Which group a new deposit would join |

Also read:

- **Price:** `StateView.getSlot0(poolId)` returns `(sqrtPriceX96, tick, protocolFee, lpFee)`.
- **Tokens:** the standard ERC-20 `symbol`, `decimals`, `balanceOf` and `allowance`.

Batch reads with viem's `multicall`.

### 4.3 Hook writes

```solidity
function deposit(
    PoolKey key,          // from the deployment file
    int24 sellLevel,      // S: a multiple of levelSpacing
    uint8 spreadIndex,    // k: an index into spreads
    bool startWithToken0, // true: an ask at S paid in token0; false: a bid at S - spreads[k] paid in token1
    uint128 amount,       // the most the user pays, in raw units of the token paid
    uint256 minShares,    // slippage guard
    address recipient,
    uint256 deadline      // unix seconds
) payable returns (uint64 groupId, uint256 shares);

function withdraw(uint64 groupId, uint256 shares, address recipient, uint256 deadline)
    returns (uint256 amount0, uint256 amount1);
```

How these behave:

- **Approve the hook.** The user approves the **hook** for the token they pay with. The hook pulls it with `transferFrom`. There's no Permit2 here. A pool whose `currency0` is native ETH (address 0) takes ETH as `msg.value` instead. The testnet pool is two ERC-20s.
- **The charge.** The user pays what v4 charges for the liquidity, which is never more than `amount` and usually a few wei less. Approve `amount`, or let the user choose an unlimited approval.
- **Simulate before sending.** Run `deposit` with `simulateContract` to get `(groupId, shares)`. Then send it with `minShares = shares × (1 − slippage)`, with slippage defaulting to 0.5%, and `deadline = now + 20 minutes`.
- **Where an order can go.** Sells go above the price and buys below it. A deposit whose order would sit on the wrong side tries to move the price to the order. That only works through empty space: otherwise it reverts with `OrdersInTheWay`, or `LevelInRange` when the price is inside that level. The form only offers levels on the right side (section 6.3).
- **Withdrawals always work,** in range or out, before or after flips. Simulate them first, to show the amounts the user will get.

Permissionless keeper calls, for the testnet tools page:

- `flipLevel(key, level)` flips a crossed level, or one at least 90% sold. It reverts `NothingToFlip` otherwise.
- `flipCrossed(key, maxOps)` flips what swaps left behind, and returns the operations spent.

### 4.4 Errors to explain

Decode reverts with the hook's ABI (viem does this) and show these messages:

| Error | Message |
|---|---|
| `OrdersInTheWay` | Other orders sit between the price and this order. Pick a level on the other side of the price. |
| `LevelInRange` | The price is inside this level right now. Pick another level, or wait. |
| `InsufficientShares` | The pool moved since the preview. Try again. |
| `DeadlinePassed` | The transaction waited too long. Try again. |
| `ZeroLiquidity` | The amount is too small for one level. |
| `TooMuchLiquidity` | The amount is larger than one level can hold. |
| `LevelNotOnGrid`, `InvalidSpreadIndex`, `StrategyOutOfBounds`, `InvalidPoolKey` | A bug in the app: log it, and show a generic error. |
| `InsufficientValue`, `UnexpectedValue` | The ETH sent doesn't match (native pools only). |
| `NothingToFlip` | Nothing to flip at this level. |

### 4.5 The indexer

The indexer is the Ponder app on the `offchain` branch (`offchain/indexer`, run with `npm run dev`). The owner runs it locally or on a server. Its endpoints:

| Endpoint | Returns |
|---|---|
| `GET /positions/:owner` | `[{ position, group }]`: every position of an address, joined with its group |
| `GET /book/:poolId` | Every level with liquidity, lowest first: `{ poolId, level, askLiquidity, bidLiquidity }` |
| `POST /graphql` | Every table below, with relations. GraphiQL is at `/graphql` in a browser. |
| `GET /status` | `{ unichain: { block: { number } } }`: the last indexed block |
| `GET /ready` | 200 once the indexer has caught up |

Tables (GraphQL plurals in parentheses), all defined in `offchain/indexer/ponder.schema.ts`:

- **State:**
  - `hook` (`hooks`)
  - `pool` (`pools`): includes the price as of the last swap
  - `level` (`levels`)
  - `orderGroup` (`orderGroups`)
  - `strategySlot` (`strategySlots`)
  - `position` (`positions`)
- **History, one row per event:** `deposit`, `withdrawal`, `flip`, `merge`, `skip`, `unplaced`, `swap`. Each row has `block`, `timestamp` and `transaction`.

The data comes back like this:

- **Numbers:** amounts are bigints, returned as decimal strings.
- **Addresses and hashes:** lowercase hex.
- **Group IDs:** they're per hook, so a group is identified by `(hook, id)`.

**Freshness.** The indexer lags the chain by a few seconds. After a transaction, wait until `/status` reaches the receipt's block before refetching indexer data. Refetch chain reads right away.

## 5. The math the app needs

Put all of this in one module with thorough unit tests. Getting the orientation wrong shows users the wrong prices.

### 5.1 Ticks and prices

- **Raw price** (token1 per token0, raw units) at tick `t`: `1.0001^t`. From the pool: `(sqrtPriceX96 / 2^96)^2`.
- **Human price** (token1 per token0, whole tokens): `raw × 10^(decimals0 − decimals1)`.
- **Display price** (quote per base): the human price if `base` is token0, else its inverse. Always show prices as quote per base, such as "3,000 tUSDC per tWETH".
- **Levels.** A level `L` is the one-tick range `[L, L+1)` with `L` a multiple of `levelSpacing`. An order there fills across that one tick, at about `price(L + 0.5)`. Show that as the order's price.
- **Exact math.** Use `getSqrtPriceAtTick` and `levelBounds` from `shared/src/tickMath.ts`. Use floating point only to display prices, never to compute amounts.

### 5.2 Order amounts

For a level with liquidity `liq`, bounds `sqrtL` and `sqrtU`, and pool price `sqrtP` (all Q64.96), with `Q96 = 2^96`:

- **An ask not yet filled** holds `liq × Q96 × (sqrtU − sqrtL) / (sqrtU × sqrtL)` of token0.
- **A bid not yet filled** holds `liq × (sqrtU − sqrtL) / Q96` of token1.
- **With the price inside the level** (`sqrtL < sqrtP < sqrtU`), it holds `liq × Q96 × (sqrtU − sqrtP) / (sqrtU × sqrtP)` of token0 and `liq × (sqrtP − sqrtL) / Q96` of token1. The share sold is the share of the order's token already converted.

These match `OrderMath` in `src/libraries/OrderMath.sol`. Round down for display.

### 5.3 From what the user picks to `deposit` arguments

Users think in base and quote: "buy tWETH at 2,985 and sell at 3,000, starting with tUSDC". The contract thinks in token0 and token1: an ask at `S` sells token0, and a bid at `S − spread` buys token0. How they map depends on which token is token0:

| | `base` is token0 | `base` is token1 |
|---|---|---|
| Sell base at | the ask at `S`: `display(S + 0.5)` | the bid at `S − spread`: `1 / human(S − spread + 0.5)` |
| Buy base at | the bid at `S − spread`: `display(S − spread + 0.5)` | the ask at `S`: `1 / human(S + 0.5)` |
| Start with base | `startWithToken0 = true`, `amount` in base | `startWithToken0 = false`, `amount` in base |
| Start with quote | `startWithToken0 = false`, `amount` in quote | `startWithToken0 = true`, `amount` in quote |

Either way:

- **The strategy:** it buys base at the low price and sells it at the high price.
- **The spread:** the gap between the two prices is `spreads[k]` ticks, about `1.0001^spread`.
- **Starting with base** means the first fill is a sell; starting with quote means it's a buy.

Write one function, `strategyFor(deployment, { sellPrice, spreadIndex, startWith, amount })`. It returns:

- `sellLevel`, `spreadIndex`, `startWithToken0` and the raw `amount`.
- The snapped buy and sell prices, which the form shows before signing.

Snap the sell price to the nearest level on the grid. With base as token0, the sell price sets `S`. With base as token1, it sets the bid's level, and `S` is that level plus the spread. Test it in both orientations, against the contract: deposit on a local chain, then read `getGroup` and the level's liquidity back.

### 5.4 Status of a position

From `getGroup` (its `isBid` and `level`, which is `sellLevel` or `sellLevel − spreads[k]`) and the pool price:

| Status | When |
|---|---|
| Waiting to sell / Waiting to buy | The price hasn't reached the order's level. |
| Filling (n%) | The price is inside the level. |
| Crossed, waiting for a flip | The price is past the level: above an ask's level, or below a bid's. A swap's budget or a keeper will flip it soon. Anyone can, too (section 6.6). |

## 6. Pages

### 6.1 Layout

- **Header:** the logo, the pages, a network badge ("Unichain Sepolia testnet"), and the connect-wallet button.
- **Wrong network:** a banner that asks to switch, with wagmi's `switchChain`.
- **No indexer:** a banner if `/ready` fails, saying that history and discovery are unavailable. Pages still read the chain where they can.
- **Footer:** links to the contracts on the explorer, and to the docs.

### 6.2 Markets (`/`)

The pools from the indexer (`pools`, with their `hookRow`). Each row shows:

- The pair, as base / quote.
- The fee, and the spread menu.
- The price, from `StateView`.
- The number of levels with orders.
- The 24-hour volume, from `swaps`.

Rows link to the pool page. On the testnet there's one pool.

### 6.3 Pool (`/pool/:poolId`)

The main page.

- **Header:** the pair, the price, its 24-hour change, the fee, and the spread menu.
- **Chart:** the price over time, from `swaps`, with the user's order levels drawn as lines.
- **Order book:**
  - The levels from `/book/:poolId`, as base amounts at display prices, using section 5.2.
  - Sells above the price, buys below, and the level the price is inside, with its fill percentage.
  - The user's orders highlighted.
  - Crossed levels waiting for a flip marked.
- **New strategy form:**
  - **Inputs:** start with base or with quote; the sell price (a stepper that moves one level, or typed and snapped); the spread, chosen from the menu ("0.5%: buy 0.5% lower"); and the amount, with the wallet balance and a max button.
  - **Preview:** the buy and sell prices; the starting order and which price it waits for; the profit per round trip (about `1.0001^spread − 1`, plus the pool fee on both fills); and whether the deposit joins an existing group (`slotGroup` returns non-zero) or starts one.
  - **Allowed prices:** only levels on the right side of the price. A first sell goes above it, and a first buy below. Explain why on hover.
  - **Buttons:** approve (only when the allowance is short), then deposit. Show each transaction's state and its explorer link.
- **Activity:** recent `flips` and `swaps` on the pool, newest first.

### 6.4 Portfolio (`/portfolio`)

The connected address's positions, from `/positions/:owner`. For each:

- **Strategy:** the pair, and the buy and sell prices.
- **Status:** as in section 5.4.
- **Value now:** from `positionOf`, in both tokens and in quote at the current price.
- **Round trips:** from the group's `flips`, divided by 2.
- **Deposited:** the sum of the user's `deposits` into that group.
- **Withdraw:** a slider from 1% to 100% of `sharesOf(user, groupId)`, simulated to show the amounts, then `withdraw`.

Merged groups:

- **Showing them:** a position whose group has `mergedInto` set was merged into another group of the same strategy and side. Show it under that strategy, with a short note.
- **Withdrawing:** call `withdraw` with the position's own `groupId`. The hook converts the shares first.

An empty state links to the pool page.

### 6.5 Position history (a drawer, or `/position/:hook/:groupId`)

The group's deposits, withdrawals, flips (with `partialFill`), merges, and `unplaced` events, with dates and transaction links. It also shows the strategy's two levels on a small price ladder.

### 6.6 Testnet tools (`/testnet`)

These exist only on testnets, and should be hidden by a flag on mainnet:

- **Faucet:** mint tWETH and tUSDC with `TestToken.mint(to, amount)`. Anyone can call it.
- **Trade:**
  - A swap form, since a testnet has no arbitrage bots: choose a direction and an exact input amount.
  - Quote with `V4Quoter.quoteExactInputSingle`. It isn't a view function, so call it with `simulateContract`.
  - Swap through the Universal Router with `exactInputSingle` from `shared/src/universalRouter.ts`.
  - Approvals: the token to Permit2, then `Permit2.approve(token, universalRouter, amount, expiration)`. `offchain/trader/src/trader.ts` does the same in code.
- **Keeper status:**
  - Crossed levels waiting for a flip, from the indexer's levels and the price.
  - Recent `skips`.
  - A "Flip" button that calls `flipLevel(key, level)`, or `flipCrossed(key, 24)`.

### 6.7 How it works (`/about`)

A short explainer covering:

- **A strategy:** one diagram of a strategy's two levels, and the order moving between them as the price crosses.
- **The terms:** what a spread, a round trip and a flip are.
- **Fees:** they compound into the position.
- **Withdrawals:** they always work.
- **Risks:** the contracts aren't audited yet; a level can wait for a flip, so the user can miss a trade but not lose funds; and tokens that charge fees on transfer don't work.

## 7. Behaviors that matter

- **Exact prices:** show the snapped prices and the exact amounts before every signature.
- **Values from the chain:** take a position's value from `positionOf`, never from indexer math.
- **Simulate everything:** if a simulation reverts, show its decoded error and don't offer to send.
- **Network check:** check the chain ID before every write.
- **Approvals:** default to the exact amount. Unlimited is an opt-in.
- **Refreshing:** after each transaction, refetch the chain reads, then the indexer data once it reaches that block.
- **Numbers:** keep amounts as `bigint` everywhere and convert only to display. Format with the token's decimals.
- **No keys:** never store or ask for a private key. The testnet keys in `.env` belong to the scripts and bots, not the app.

## 8. Out of scope for the first version

- Creating new hooks or pools from the app. The scripts do that.
- Native ETH pools, beyond not breaking on them.
- Mainnet. It needs the audit, plus a `deployments/unichain.json` and the mainnet addresses already in `script/UniswapAddresses.sol`.
- A swap interface beyond the testnet page. Real users swap through wallets and aggregators.

## 9. Testing

- **Unit tests (Vitest):**
  - Section 5's math, in both token orientations.
  - Price display.
  - Order amounts, against `OrderMath`'s formulas.
  - `strategyFor`'s snapping.
- **End to end (Playwright):**
  - **The chain:** `startLocalChain` from `shared/testing` (anvil forking Unichain Sepolia, deployed and seeded by the repository's scripts).
  - **The data:** the indexer pointed at that chain, as `offchain/indexer/test/e2e.test.ts` does.
  - **The wallet:** wagmi's `mock` connector with anvil's first account.
  - **The flows:**
    - Connect, and see the seeded order book.
    - Create a strategy starting with base, and one starting with quote.
    - Trade through it from the testnet page, and see it flip.
    - See the new status and value in the portfolio.
    - Withdraw half, then the rest.
- **CI:** add the app's typecheck, unit tests and build to `.github/workflows/offchain.yml` on the `frontend` branch.

## 10. Order of work

1. The `@ticktock/shared/browser` entry, the app skeleton, the wallet connection, the network check and the config.
2. Section 5's math module, with its tests.
3. The pool page: the price, the chart, and the order book.
4. The new strategy form: preview, approve and deposit.
5. The portfolio: positions, status, value, and withdrawals.
6. The testnet tools: faucet, trade and keeper status.
7. Position history, the explainer, the end-to-end tests, and CI.

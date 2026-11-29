# TickTock: who it's for, and what makers earn

Research notes, not a promise of returns. The numbers come from a backtest on 12 months of real prices and from a snapshot of Uniswap's pools. Both rest on a model whose assumptions are listed below. The code and the raw results are in [research/](../research). The full tables are in [research/results/summary.md](../research/results/summary.md).

## 1. The question

The idea to test:

1. Some pairs swing a lot. On Uniswap, the LPs of such a pair lose to impermanent loss, so they need a high fee tier to break even.
2. A high fee makes the pool expensive, and swaps go elsewhere.
3. In a TickTock pool, makers earn from their spread: they buy low and sell high. So the pool can charge swappers a fee near 0%, and its makers still earn.

## 2. The short answer

Mostly right, with one correction.

- **High fees do push volume away.** Uniswap pools with a 1% fee trade about 12 times less volume per dollar of liquidity than pools with a 0.05% fee. Their LPs earn a median 2.4% a year in fees (section 3).
- **TickTock makers don't need the pool fee.** In the backtest, raising the pool fee from 0% to 0.05% changed the makers' monthly result by at most 0.04 points on any pair. A TickTock pool can run at a near-zero fee without costing its makers anything (section 4.5).
- **The more a pair swings, the further TickTock pulls ahead of a Uniswap LP.** Over the same prices, a TickTock ladder beat a Uniswap range position in every one of the 336 pair-months tested. Its lead per month ranged from 0.8% on ETH/BTC to 6.9% on PEPE, growing with volatility. A Uniswap LP would need that much in fees just to end level (section 4.2).
- **The correction: against simply holding the tokens, there's no guaranteed profit.** TickTock makers were ahead of holding on average for XRP, DOGE, PEPE and ETH/BTC, and behind for BTC, ETH and SOL, which trended within the month. On a pure random walk, the expected edge over holding is about zero. TickTock turns the volatility that costs Uniswap LPs money into round trips, but it doesn't make money from nothing. Makers gain when the price oscillates and lose to trends, like any limit order (section 4.4).

## 3. Evidence 1: high fee tiers lose the volume

Source: DefiLlama's yields API, 7-day volumes as of 29 Nov 2026. It covers 906 Uniswap v3 and v4 pools with at least $50,000 of liquidity, on every chain DefiLlama tracks. Medians are used because a few pools look wash-traded: one 1% pool shows $1.5B of weekly volume on $46M of liquidity.

| Fee tier | Pools | Median daily volume per $ of liquidity | Median LP fee yield, yearly |
|---|---|---|---|
| 0.01% | 99 | 0.16 | 0.1% |
| 0.05% | 127 | 0.18 | 0.8% |
| 0.3% | 354 | 0.075 | 3.3% |
| 1% | 233 | 0.015 | 2.4% |

- **Same pair, several tiers.** 83 pairs are listed in two or more tiers on the same chain. In 57 of them, the lowest tier gets the most volume, with a median 85% of the pair's volume.
- **ETH/USDC on Ethereum** (Uniswap v3):
  - The 0.05% pool traded $379M in the week, on $67M of liquidity.
  - The 0.3% pool traded $60M, on $45M.
  - The 1% pool traded $0.1M, on $0.7M.
- **What it means.** A 1% pool charges 20 times the fee of a 0.05% pool, but its LPs don't earn 20 times more: their median yield is below the 0.3% tier's, because routers send the volume elsewhere. That's the trap the idea describes. A pair volatile enough to need a high fee can't charge it and keep its volume.

## 4. Evidence 2: a backtest on real prices

### 4.1 Method

- **Prices.** Binance spot 1-minute candles from November 2025 to October 2026, for seven pairs: BTC, ETH, SOL, XRP, DOGE and PEPE against USDT, plus ETH/BTC.
  - The candles stand in for the market price. Arbitrage bots keep an on-chain pool in line with it.
- **The ladder.** At the start of each month, a maker puts $10,000 into a ladder of TickTock strategies, split evenly.
  - There's one strategy per sell level, every 10 ticks (0.1%, the testnet's level spacing).
  - Both of each strategy's levels sit within about ±20% of the month's opening price.
  - Strategies below the price start with the quote token, and those above it with the base token, bought at the opening price.
  - At the end of the month, the maker withdraws. That gives 12 independent months per pair.
- **Fills.**
  - An order fills at its level's price, within 0.01%, once the market has gone past the level by a buffer. The buffer stands for what an arbitrage bot needs to cover its costs: 0.05% in the base case, with 0% and 0.1% tested too.
  - The maker always gets its limit price. The buffer only makes fills later and rarer.
- **Conservative choices.**
  - Each strategy fills at most once per minute, so round trips inside a minute are lost.
  - Every flip happens, which is what keepers are for.
  - The pool fee is 0% in the base case, and 0.05% in a variant.
- **Benchmarks.**
  - *Holding*: keeping the tokens the ladder started with.
  - *Uniswap range position*: the same capital at the same levels, with no spread. It converts back and forth at each level as the price crosses it, which is what a Uniswap range position does. It's given no fees, so its loss against holding is exactly the impermanent loss that its fees must cover.
- **Control.** Each month is replayed 10 times as a random walk: the same candles in the same order, each one going up or down at random. That keeps the real volatility, calm and wild periods included, but removes trends and mean reversion.

### 4.2 Results: a 1% spread at a 0% pool fee

Returns are per month, averaged over the 12 months. "vs Uniswap" is TickTock's lead over the Uniswap range position.

| Pair | Volatility, yearly | Round trips per strategy | Round-trip profit | vs holding | Months ahead of holding | Worst month vs holding | Uniswap range vs holding | **vs Uniswap** | vs Uniswap, per year |
|---|---|---|---|---|---|---|---|---|---|
| ETH/BTC | 32% | 0.8 | +0.8% | +0.3% | 8 of 12 | −0.9% | −0.5% | **+0.8%** | +10% |
| BTC/USDT | 44% | 1.6 | +1.5% | −0.6% | 8 of 12 | −6.7% | −2.1% | **+1.6%** | +19% |
| ETH/USDT | 59% | 2.6 | +2.6% | −1.3% | 4 of 12 | −10.1% | −3.8% | **+2.5%** | +30% |
| XRP/USDT | 65% | 3.2 | +3.3% | +0.5% | 8 of 12 | −8.4% | −2.7% | **+3.2%** | +38% |
| SOL/USDT | 67% | 2.9 | +3.0% | −0.9% | 7 of 12 | −14.5% | −3.7% | **+2.9%** | +35% |
| DOGE/USDT | 71% | 3.8 | +3.9% | +0.3% | 7 of 12 | −8.1% | −3.4% | **+3.7%** | +45% |
| PEPE/USDT | 164% | 6.5 | +7.2% | +2.5% | 9 of 12 | −9.6% | −4.5% | **+6.9%** | +83% |

Spreads of 0.2%, 0.5% and 2% are in [summary.md](../research/results/summary.md). They tell the same story. For every pair except PEPE, wider spreads did a little better against holding.

### 4.3 Against a Uniswap LP: ahead every month, and further ahead the more the pair moves

- **TickTock was ahead in all 336 pair-months:** 7 pairs × 12 months × 4 spreads.
  - This is structural, not luck. On the first crossing, both trade at the same prices. After that, the spread stops a TickTock order from trading back at the same price. The Uniswap position does trade back, at no gain, while every TickTock return trip at the other price is a profit.
- **The lead grows with volatility**: from +0.8% a month on ETH/BTC, at 32% yearly volatility, to +6.9% on PEPE, at 164%.
  - That's the idea's first point, measured: the swings that make Uniswap LPs need a high fee are what TickTock makers trade on.
- **What a Uniswap LP would need in fees just to match TickTock**: about 19% a year on BTC, 30% on ETH, 35 to 45% on SOL, XRP and DOGE, and 83% on PEPE. That's in a ±20% range re-centered monthly, as above.
  - For comparison, Uniswap's ETH/USDC pools paid their LPs 4.7 to 9.1% a year this week (section 3).
  - This isn't a like-for-like comparison. A pool's average includes wide positions, and a concentrated ±20% position earns more than the average. But the gap is large.
- **The random walk shows the same lead**: +1.0% to +4.0% a month, and +15% on PEPE. So the lead comes from the mechanism, not from something special about these 12 months.

### 4.4 Against holding: it depends on the trend

- **Makers did earn on round trips.** At a 1% spread, each strategy completed 0.8 (ETH/BTC) to 6.5 (PEPE) round trips a month. That made +0.8% to +7.2% a month on the capital, at a 0% pool fee.
- **But open orders carry the trend.** When the price falls through a ladder, its bids buy all the way down, and the maker ends up holding the base token at a loss. When the price rises, its asks sell all the way up, and the maker misses the upside. On BTC, ETH and SOL, the trends cost more than the round trips made: −0.6% to −1.3% a month against holding. On XRP, DOGE, PEPE and ETH/BTC, the oscillations won: +0.3% to +2.5% a month.
- **On the random walk, the edge over holding is about zero.**
  - It came out between −0.8% and +0.9% a month at a 1% spread.
  - That's what theory predicts: under a random walk, trading at fixed prices can't beat holding on average, and the arbitrage buffer costs a little.
  - The small positive results, highest on PEPE, most likely come from each candle's wicks, which the control keeps. A wick is a reversal within the minute, and a ladder profits from it.
  - So a maker's result against holding is a bet that the price will oscillate rather than trend. TickTock makes that bet cheap to place and removes the impermanent loss, but it's still a bet.
- **The worst months** for the USDT pairs were −6.7% (BTC) to −14.5% (SOL) against holding. Each came from a one-way move past the edge of the ladder's range.
  - BTC, ETH, SOL and XRP rose 25% to 41% in August 2026. Their ladders sold on the way up and missed the rest of the rally.
  - DOGE and PEPE fell 28% and 32% in June 2026. Their ladders bought on the way down.

### 4.5 The pool fee doesn't matter to makers

| Pair, 1% spread | vs holding at a 0% fee | vs holding at a 0.05% fee |
|---|---|---|
| BTC/USDT | −0.59% | −0.58% |
| ETH/USDT | −1.31% | −1.29% |
| XRP/USDT | +0.49% | +0.52% |
| DOGE/USDT | +0.28% | +0.32% |
| PEPE/USDT | +2.45% | +2.45% |

- With a fee, a bot only fills an order once the price has moved past it by the fee as well. The maker earns the fee on each fill, but gets fewer fills, and the two cancel out.
- So makers lose nothing when the fee is near zero, and swappers and routers get a cheaper pool.
- A fee would only add income from swappers who aren't arbitrage bots, and this model has none.
- The arbitrage buffer matters more. Going from 0% to 0.1% cost makers 0.2 to 0.7 points a month, and 1.7 on PEPE. Cheap gas, as on Unichain, and fast arbitrage help makers directly.

## 5. What this means for TickTock

- **Target pairs.** Pairs that swing a lot but tend to range: memecoins and alts against ETH or a stablecoin, and correlated pairs like ETH/BTC. These are the pairs where Uniswap LPs struggle and fees push volume away.
- **Pool fee.** Set it low (0.01% or 0.05%) or at zero. Makers don't need it, and a low fee is what makes routers send volume to the pool.
- **The pitch.** "TickTock turns volatility into round trips instead of impermanent loss." Over the same prices, it beat a Uniswap LP every month. Don't promise a return over holding: that depends on the market.
- **Product ideas from the data:**
  - A one-click ladder, like the one tested here, around the current price.
  - A reminder to re-center when the price leaves the range.
  - Showing round trips and the result against holding in the portfolio.
  - Defaulting to wider spreads on the majors.

## 6. Limits of this study

- **Arbitrage flow only.** Real pools also get swaps from ordinary users. Those add fee income for Uniswap LPs, and fills for TickTock makers, which this model ignores.
- **Exchange prices.** The market is Binance's 1-minute candles. On-chain arbitrage needs bots active on the TickTock pool, and large orders on thin pairs may not fill all at once.
- **The Uniswap benchmark gets no fees.** It also gets no penalty for the timing of arbitrage between blocks, which favors it. The comparison with real fee yields uses pool averages, not a concentrated position's yield.
- **Gas isn't counted.** Flips are paid by the swappers that cross the orders. But the tested ladder holds about 390 strategies, so it takes about 390 deposits a month (352k gas each on Unichain) and as many withdrawals. That's cheap on an L2, but not on Ethereum mainnet. A contract that deposits a whole ladder in one transaction would help.
- **One year, seven pairs.** One market regime. Past prices don't predict future ones.
- **The contracts aren't audited**, and TickTock runs on a testnet only.

## 7. Reproducing it

Python 3.10 or later, standard library only. The price data is about 140 MB, and git ignores it.

```sh
python3 research/fetch_binance.py      # 84 monthly files, checked against Binance's SHA-256 checksums
python3 research/backtest.py           # about 2 minutes; writes research/results/backtest.json
python3 research/dex_fee_tiers.py      # fresh DefiLlama snapshot; --offline reuses the committed one
python3 research/report.py             # writes research/results/summary.md
```

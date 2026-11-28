/**
 * The math the app needs (docs/FRONTEND.md section 5): prices, order amounts, and the mapping between what a user
 * picks, in base and quote, and what the hook takes, in token0 and token1.
 *
 * - Amounts are exact: bigint ports of v4's `SqrtPriceMath` and the repository's `OrderMath`, rounding the same way.
 * - Prices are floats, for display only: never compute an amount from them.
 * - A level `L` is the one-tick range `[L, L+1)`, with `L` a multiple of the level spacing. Its orders fill at
 *   exactly `price(L + 0.5)`: a full conversion of the range trades at `sqrtPrice(L) * sqrtPrice(L+1)`.
 */
import { type Deployment, levelBounds, orderLevel } from "@ticktock/shared/browser";
import type { Address, Hex } from "viem";

export const Q96 = 1n << 96n;
const BPS = 10_000n;

export type Token = { address: Address; symbol: string; decimals: number };

/** A pool as people say it, base priced in quote, and how that maps onto the pool's token0 and token1. */
export type Market = {
  poolId: Hex;
  token0: Token;
  token1: Token;
  base: Token;
  quote: Token;
  /** Which way prices turn: a pool's price is token1 per token0, but the app always shows quote per base. */
  baseIsToken0: boolean;
  levelSpacing: number;
  spreads: number[];
  /** The pool fee in pips (millionths). */
  fee: number;
};

export function sameAddress(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

export function marketOf(d: Deployment, token0: Token, token1: Token): Market {
  if (!sameAddress(token0.address, d.pool.currency0) || !sameAddress(token1.address, d.pool.currency1)) {
    throw new Error("the tokens aren't the pool's, in pool order");
  }
  const baseIsToken0 = sameAddress(d.tokens.base, token0.address);
  if (!baseIsToken0 && !sameAddress(d.tokens.base, token1.address)) throw new Error("the base token isn't in the pool");
  return {
    poolId: d.pool.id,
    token0,
    token1,
    base: baseIsToken0 ? token0 : token1,
    quote: baseIsToken0 ? token1 : token0,
    baseIsToken0,
    levelSpacing: d.levelSpacing,
    spreads: d.spreads,
    fee: d.pool.fee,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Prices (floats: display only)
// ---------------------------------------------------------------------------------------------------------------

/** token1 per token0 in raw units at a tick, which may be fractional. */
export function rawPriceAtTick(tick: number): number {
  return 1.0001 ** tick;
}

/** token1 per token0 in raw units, from a pool's sqrt price. */
export function rawPriceOfSqrt(sqrtPriceX96: bigint): number {
  const root = Number(sqrtPriceX96) / 2 ** 96;
  return root * root;
}

/** The fractional tick of a sqrt price. */
export function tickOfSqrt(sqrtPriceX96: bigint): number {
  return Math.log(rawPriceOfSqrt(sqrtPriceX96)) / Math.log(1.0001);
}

/** Whole quote tokens per whole base token, from a raw price. */
export function displayPrice(m: Market, rawPrice: number): number {
  const human = rawPrice * 10 ** (m.token0.decimals - m.token1.decimals);
  return m.baseIsToken0 ? human : 1 / human;
}

export function displayPriceAtTick(m: Market, tick: number): number {
  return displayPrice(m, rawPriceAtTick(tick));
}

export function displayPriceOfSqrt(m: Market, sqrtPriceX96: bigint): number {
  return displayPrice(m, rawPriceOfSqrt(sqrtPriceX96));
}

/** The fractional tick where the display price is `price`: the inverse of `displayPriceAtTick`. */
export function tickAtDisplayPrice(m: Market, price: number): number {
  const human = m.baseIsToken0 ? price : 1 / price;
  const raw = human / 10 ** (m.token0.decimals - m.token1.decimals);
  return Math.log(raw) / Math.log(1.0001);
}

/** The price a level's orders fill at, in quote per base. */
export function levelPrice(m: Market, level: number): number {
  return displayPriceAtTick(m, level + 0.5);
}

/** The ticks one level up in display price: up in ticks if base is token0, down if it's token1. */
export function levelStepUp(m: Market): number {
  return m.baseIsToken0 ? m.levelSpacing : -m.levelSpacing;
}

export function isOnGrid(level: number, spacing: number): boolean {
  return Number.isInteger(level) && level % spacing === 0;
}

/** The nearest multiple of `spacing` (never -0). */
function snap(tick: number, spacing: number): number {
  const level = Math.round(tick / spacing) * spacing;
  return level === 0 ? 0 : level;
}

// ---------------------------------------------------------------------------------------------------------------
// Amounts: exact ports of v4's SqrtPriceMath and OrderMath
// ---------------------------------------------------------------------------------------------------------------

function mulDivRoundingUp(a: bigint, b: bigint, denominator: bigint): bigint {
  const product = a * b;
  const result = product / denominator;
  return product % denominator === 0n ? result : result + 1n;
}

/** v4's `SqrtPriceMath.getAmount0Delta`. */
export function getAmount0Delta(sqrtA: bigint, sqrtB: bigint, liquidity: bigint, roundUp: boolean): bigint {
  const [lower, upper] = sqrtA < sqrtB ? [sqrtA, sqrtB] : [sqrtB, sqrtA];
  const numerator1 = liquidity << 96n;
  const numerator2 = upper - lower;
  if (roundUp) {
    const inner = mulDivRoundingUp(numerator1, numerator2, upper);
    return inner % lower === 0n ? inner / lower : inner / lower + 1n;
  }
  return (numerator1 * numerator2) / upper / lower;
}

/** v4's `SqrtPriceMath.getAmount1Delta`. */
export function getAmount1Delta(sqrtA: bigint, sqrtB: bigint, liquidity: bigint, roundUp: boolean): bigint {
  const diff = sqrtA < sqrtB ? sqrtB - sqrtA : sqrtA - sqrtB;
  return roundUp ? mulDivRoundingUp(liquidity, diff, Q96) : (liquidity * diff) / Q96;
}

/** `OrderMath.amountsForLiquidity`: the tokens `liquidity` holds over a level at a price, rounded down. */
export function amountsForLiquidity(
  sqrtLower: bigint,
  sqrtUpper: bigint,
  sqrtPriceX96: bigint,
  liquidity: bigint,
): { amount0: bigint; amount1: bigint } {
  if (sqrtPriceX96 <= sqrtLower) return { amount0: getAmount0Delta(sqrtLower, sqrtUpper, liquidity, false), amount1: 0n };
  if (sqrtPriceX96 >= sqrtUpper) return { amount0: 0n, amount1: getAmount1Delta(sqrtLower, sqrtUpper, liquidity, false) };
  return {
    amount0: getAmount0Delta(sqrtPriceX96, sqrtUpper, liquidity, false),
    amount1: getAmount1Delta(sqrtLower, sqrtPriceX96, liquidity, false),
  };
}

/** `OrderMath.liquidityForAmount0`: the liquidity `amount0` buys over a level, as an ask. */
export function liquidityForAmount0(sqrtLower: bigint, sqrtUpper: bigint, amount0: bigint, roundUp: boolean): bigint {
  if (roundUp) return mulDivRoundingUp(mulDivRoundingUp(amount0, sqrtLower, sqrtUpper - sqrtLower), sqrtUpper, Q96);
  return (((amount0 * sqrtLower) / (sqrtUpper - sqrtLower)) * sqrtUpper) / Q96;
}

/** `OrderMath.liquidityForAmount1`: the liquidity `amount1` buys over a level, as a bid. */
export function liquidityForAmount1(sqrtLower: bigint, sqrtUpper: bigint, amount1: bigint, roundUp: boolean): bigint {
  if (roundUp) return mulDivRoundingUp(amount1, Q96, sqrtUpper - sqrtLower);
  return (amount1 * Q96) / (sqrtUpper - sqrtLower);
}

/**
 * What a deposit of `amount` at `level` places and pays, as the hook computes it: the liquidity `amount` buys
 * (rounded down), then what v4 charges for that liquidity (rounded up). The charge is at most `amount`.
 */
export function depositQuote(level: number, isBid: boolean, amount: bigint): { liquidity: bigint; paid: bigint } {
  const { lower, upper } = levelBounds(level);
  const liquidity = isBid
    ? liquidityForAmount1(lower, upper, amount, false)
    : liquidityForAmount0(lower, upper, amount, false);
  const paid = isBid ? getAmount1Delta(lower, upper, liquidity, true) : getAmount0Delta(lower, upper, liquidity, true);
  return { liquidity, paid };
}

/** `OrderMath.askSoldBps`: the share of an ask's token0 sold with the price inside its level. */
export function askSoldBps(sqrtLower: bigint, sqrtUpper: bigint, sqrtPriceX96: bigint): number {
  const unsold = mulDivRoundingUp(
    mulDivRoundingUp(sqrtUpper - sqrtPriceX96, sqrtLower, sqrtPriceX96),
    BPS,
    sqrtUpper - sqrtLower,
  );
  return unsold >= BPS ? 0 : Number(BPS - unsold);
}

/** `OrderMath.bidSoldBps`: the share of a bid's token1 sold with the price inside its level. */
export function bidSoldBps(sqrtLower: bigint, sqrtUpper: bigint, sqrtPriceX96: bigint): number {
  return Number(((sqrtUpper - sqrtPriceX96) * BPS) / (sqrtUpper - sqrtLower));
}

// ---------------------------------------------------------------------------------------------------------------
// Orders and the price
// ---------------------------------------------------------------------------------------------------------------

/** Asks sell token0 and bids sell token1, so which one sells base depends on the orientation. */
export function sellsBase(m: Market, isBid: boolean): boolean {
  return isBid !== m.baseIsToken0;
}

/**
 * Where an order stands against the price:
 * - `waiting`: the price hasn't reached it (below an ask's level, above a bid's).
 * - `filling`: the price is inside its level.
 * - `crossed`: the price went through it, so it's fully converted and waits for a flip.
 */
export type OrderState = "waiting" | "filling" | "crossed";

export function orderState(level: number, isBid: boolean, sqrtPriceX96: bigint): OrderState {
  const { lower, upper } = levelBounds(level);
  if (sqrtPriceX96 > lower && sqrtPriceX96 < upper) return "filling";
  if (isBid) return sqrtPriceX96 >= upper ? "waiting" : "crossed";
  return sqrtPriceX96 <= lower ? "waiting" : "crossed";
}

/** The share of an order already converted, in basis points. */
export function soldBps(level: number, isBid: boolean, sqrtPriceX96: bigint): number {
  const state = orderState(level, isBid, sqrtPriceX96);
  if (state === "waiting") return 0;
  if (state === "crossed") return 10_000;
  const { lower, upper } = levelBounds(level);
  return isBid ? bidSoldBps(lower, upper, sqrtPriceX96) : askSoldBps(lower, upper, sqrtPriceX96);
}

/**
 * Whether a new order at `level` can go in at the current price (docs/FRONTEND.md section 4.3):
 * - `ok`: it's on its side of the price, so the deposit places it as is.
 * - `inRange`: the price is inside the level (the deposit reverts with `LevelInRange`).
 * - `wrongSide`: the deposit would have to move the price to the order, which only works through empty space.
 */
export type Placement = "ok" | "inRange" | "wrongSide";

export function placement(level: number, isBid: boolean, sqrtPriceX96: bigint): Placement {
  const { lower, upper } = levelBounds(level);
  if (isBid ? sqrtPriceX96 >= upper : sqrtPriceX96 <= lower) return "ok";
  if (sqrtPriceX96 > lower && sqrtPriceX96 < upper) return "inRange";
  return "wrongSide";
}

// ---------------------------------------------------------------------------------------------------------------
// Strategies (section 5.3)
// ---------------------------------------------------------------------------------------------------------------

export type StartWith = "base" | "quote";

export type Strategy = {
  /** The hook's terms: the ask sits at `sellLevel`, the bid at `sellLevel - spread`. */
  sellLevel: number;
  spreadIndex: number;
  spread: number;
  askLevel: number;
  bidLevel: number;
  /** The user's terms: the levels where base is sold and bought back, and their prices in quote per base. */
  sellBaseLevel: number;
  buyBaseLevel: number;
  sellPrice: number;
  buyPrice: number;
  startWith: StartWith;
  startWithToken0: boolean;
  /** The order the deposit places: it pays with the token the user starts with. */
  first: { level: number; isBid: boolean };
};

/** The strategy that sells base at `sellBaseLevel`'s price and buys it back `spreads[spreadIndex]` ticks lower. */
export function strategyAt(m: Market, sellBaseLevel: number, spreadIndex: number, startWith: StartWith): Strategy {
  const spread = m.spreads[spreadIndex];
  if (spread === undefined) throw new RangeError(`no spread at index ${spreadIndex}`);
  if (!isOnGrid(sellBaseLevel, m.levelSpacing)) throw new RangeError(`level ${sellBaseLevel} isn't on the grid`);
  // Base as token0 is sold by the ask at S. Base as token1 is sold by the bid at S - spread.
  const sellLevel = m.baseIsToken0 ? sellBaseLevel : sellBaseLevel + spread;
  const askLevel = orderLevel(sellLevel, spread, false);
  const bidLevel = orderLevel(sellLevel, spread, true);
  const buyBaseLevel = m.baseIsToken0 ? bidLevel : askLevel;
  const startWithToken0 = (startWith === "base") === m.baseIsToken0;
  return {
    sellLevel,
    spreadIndex,
    spread,
    askLevel,
    bidLevel,
    sellBaseLevel,
    buyBaseLevel,
    sellPrice: levelPrice(m, sellBaseLevel),
    buyPrice: levelPrice(m, buyBaseLevel),
    startWith,
    startWithToken0,
    first: startWithToken0 ? { level: askLevel, isBid: false } : { level: bidLevel, isBid: true },
  };
}

/** A strategy as the hook stores it (`sellLevel`, `spreadIndex`), in the user's terms. */
export function strategyOfSlot(m: Market, sellLevel: number, spreadIndex: number): Strategy {
  const spread = m.spreads[spreadIndex];
  if (spread === undefined) throw new RangeError(`no spread at index ${spreadIndex}`);
  return strategyAt(m, m.baseIsToken0 ? sellLevel : sellLevel - spread, spreadIndex, "base");
}

/** Raw token0 and token1 amounts, split into base and quote. */
export function inBaseAndQuote(m: Market, amount0: bigint, amount1: bigint): { base: bigint; quote: bigint } {
  return m.baseIsToken0 ? { base: amount0, quote: amount1 } : { base: amount1, quote: amount0 };
}

/** What raw token0 and token1 amounts are worth in whole quote tokens at `price`. Display only. */
export function valueInQuote(m: Market, amount0: bigint, amount1: bigint, price: number): number {
  const { base, quote } = inBaseAndQuote(m, amount0, amount1);
  return (Number(base) / 10 ** m.base.decimals) * price + Number(quote) / 10 ** m.quote.decimals;
}

/** The level on the grid whose sell price is nearest `sellPrice` (quote per base). */
export function sellBaseLevelFor(m: Market, sellPrice: number): number {
  if (!(sellPrice > 0) || !Number.isFinite(sellPrice)) throw new RangeError(`invalid price ${sellPrice}`);
  return snap(tickAtDisplayPrice(m, sellPrice) - 0.5, m.levelSpacing);
}

/** What the user picks, turned into `deposit`'s arguments and the snapped prices to show before signing. */
export function strategyFor(
  m: Market,
  input: { sellPrice: number; spreadIndex: number; startWith: StartWith; amount: bigint },
): Strategy & { amount: bigint } {
  return { ...strategyAt(m, sellBaseLevelFor(m, input.sellPrice), input.spreadIndex, input.startWith), amount: input.amount };
}

/**
 * The sell level closest to the price whose first order can go in as is: a first sell above the price, a first
 * buy below it.
 */
export function nearestSellBaseLevel(m: Market, spreadIndex: number, startWith: StartWith, sqrtPriceX96: bigint): number {
  const spread = m.spreads[spreadIndex];
  if (spread === undefined) throw new RangeError(`no spread at index ${spreadIndex}`);
  const up = levelStepUp(m);
  const here = snap(tickOfSqrt(sqrtPriceX96), m.levelSpacing);
  // Start on the wrong side of the price and walk toward the allowed side: up for a first sell, down for a first buy.
  const extra = Math.ceil(spread / m.levelSpacing) + 2;
  const step = startWith === "base" ? up : -up;
  let level = here - step * extra;
  for (let i = 0; i < 4 * extra + 8; i++) {
    const { first } = strategyAt(m, level, spreadIndex, startWith);
    if (placement(first.level, first.isBid, sqrtPriceX96) === "ok") return level;
    level += step;
  }
  throw new Error("no allowed level near the price");
}

/** About what one round trip multiplies a position by, minus one: the spread, plus the pool fee on both fills. */
export function roundTripGain(m: Market, spread: number): number {
  const fee = m.fee / 1_000_000;
  return 1.0001 ** spread * (1 + fee) ** 2 - 1;
}

/** The spread as a price gap: 50 ticks is about 0.5%. */
export function spreadRatio(spread: number): number {
  return 1.0001 ** spread - 1;
}

// ---------------------------------------------------------------------------------------------------------------
// Positions and the order book
// ---------------------------------------------------------------------------------------------------------------

export type GroupSlot = { sellLevel: number; spreadIndex: number; isBid: boolean };

export type PositionStatus = {
  level: number;
  isBid: boolean;
  sellsBase: boolean;
  state: OrderState;
  soldBps: number;
  label: string;
};

/** Section 5.4: where a group's order stands, in the user's terms. */
export function positionStatus(m: Market, g: GroupSlot, sqrtPriceX96: bigint): PositionStatus {
  const spread = m.spreads[g.spreadIndex];
  if (spread === undefined) throw new RangeError(`no spread at index ${g.spreadIndex}`);
  const level = orderLevel(g.sellLevel, spread, g.isBid);
  const state = orderState(level, g.isBid, sqrtPriceX96);
  const sold = soldBps(level, g.isBid, sqrtPriceX96);
  const sells = sellsBase(m, g.isBid);
  const label =
    state === "waiting"
      ? sells
        ? "Waiting to sell"
        : "Waiting to buy"
      : state === "filling"
        ? `Filling (${Math.floor(sold / 100)}%)`
        : "Crossed, waiting for a flip";
  return { level, isBid: g.isBid, sellsBase: sells, state, soldBps: sold, label };
}

export type LevelLiquidity = { level: number; askLiquidity: bigint; bidLiquidity: bigint };

export type BookRow = {
  level: number;
  isBid: boolean;
  sellsBase: boolean;
  state: OrderState;
  soldBps: number;
  /** The level's fill price, in quote per base. */
  price: number;
  liquidity: bigint;
  amount0: bigint;
  amount1: bigint;
  /** The order's size in whole base tokens, valuing what it holds at its own fill price. Display only. */
  baseSize: number;
};

/** One row per side of each level with orders, highest price first. */
export function bookRows(m: Market, levels: LevelLiquidity[], sqrtPriceX96: bigint): BookRow[] {
  const rows: BookRow[] = [];
  for (const l of levels) {
    for (const isBid of [false, true]) {
      const liquidity = isBid ? l.bidLiquidity : l.askLiquidity;
      if (liquidity === 0n) continue;
      const { lower, upper } = levelBounds(l.level);
      const { amount0, amount1 } = amountsForLiquidity(lower, upper, sqrtPriceX96, liquidity);
      const price = levelPrice(m, l.level);
      const [baseRaw, quoteRaw] = m.baseIsToken0 ? [amount0, amount1] : [amount1, amount0];
      const baseSize =
        Number(baseRaw) / 10 ** m.base.decimals + Number(quoteRaw) / 10 ** m.quote.decimals / price;
      rows.push({
        level: l.level,
        isBid,
        sellsBase: sellsBase(m, isBid),
        state: orderState(l.level, isBid, sqrtPriceX96),
        soldBps: soldBps(l.level, isBid, sqrtPriceX96),
        price,
        liquidity,
        amount0,
        amount1,
        baseSize,
      });
    }
  }
  return rows.sort((a, b) => b.price - a.price || Number(a.isBid) - Number(b.isBid));
}

/** The level on the grid nearest the price. */
export function levelNear(sqrtPriceX96: bigint, spacing: number): number {
  return snap(tickOfSqrt(sqrtPriceX96), spacing);
}

/** The levels within `radius` levels of `center`, for reading the book (docs/FRONTEND.md section 4.5). */
export function levelsAround(center: number, spacing: number, radius: number): number[] {
  const levels: number[] = [];
  for (let i = -radius; i <= radius; i++) levels.push(center + i * spacing);
  return levels;
}

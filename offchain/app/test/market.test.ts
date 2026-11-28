import { type Deployment, getSqrtPriceAtTick, levelBounds } from "@ticktock/shared/browser";
import { describe, expect, it } from "vitest";
import deploymentFile from "../../../deployments/unichain-sepolia.json";
import {
  amountsForLiquidity,
  bookRows,
  depositQuote,
  displayPriceAtTick,
  displayPriceOfSqrt,
  getAmount0Delta,
  getAmount1Delta,
  levelPrice,
  levelStepUp,
  marketOf,
  type Market,
  nearestSellBaseLevel,
  orderState,
  placement,
  positionStatus,
  Q96,
  rawPriceOfSqrt,
  sellBaseLevelFor,
  sellsBase,
  soldBps,
  strategyAt,
  strategyFor,
  strategyOfSlot,
  tickAtDisplayPrice,
  valueInQuote,
} from "../src/lib/market";

// The testnet deployment: tWETH (18 decimals) priced in tUSDC (6), with tUSDC as token0. Base is token1.
const sepolia = deploymentFile as Deployment;
const tUSDC = { address: sepolia.pool.currency0, symbol: "tUSDC", decimals: 6 };
const tWETH = { address: sepolia.pool.currency1, symbol: "tWETH", decimals: 18 };
const baseToken1 = marketOf(sepolia, tUSDC, tWETH);

// The mirror image: the same pair with base as token0.
const WETH = { address: "0x1111111111111111111111111111111111111111", symbol: "WETH", decimals: 18 } as const;
const USDC = { address: "0x2222222222222222222222222222222222222222", symbol: "USDC", decimals: 6 } as const;
const mirrored: Deployment = {
  ...sepolia,
  tokens: { base: WETH.address, quote: USDC.address },
  pool: { ...sepolia.pool, currency0: WETH.address, currency1: USDC.address },
};
const baseToken0 = marketOf(mirrored, WETH, USDC);

const markets: [string, Market][] = [
  ["base is token1", baseToken1],
  ["base is token0", baseToken0],
];

const relative = (a: number, b: number) => Math.abs(a / b - 1);

describe("marketOf", () => {
  it("reads the orientation from the deployment", () => {
    expect(baseToken1.baseIsToken0).toBe(false);
    expect(baseToken1.base.symbol).toBe("tWETH");
    expect(baseToken1.quote.symbol).toBe("tUSDC");
    expect(baseToken0.baseIsToken0).toBe(true);
    expect(baseToken0.base.symbol).toBe("WETH");
  });

  it("rejects tokens out of pool order", () => {
    expect(() => marketOf(sepolia, tWETH, tUSDC)).toThrow();
  });
});

describe("prices", () => {
  it("turns a tick into quote per base, in both orientations", () => {
    // Base as token1: the pool's price is tWETH per tUSDC in raw units, so the display price is its inverse.
    expect(relative(displayPriceAtTick(baseToken1, 196_300), 1 / (1.0001 ** 196_300 * 1e-12))).toBeLessThan(1e-12);
    expect(displayPriceAtTick(baseToken1, 196_300)).toBeGreaterThan(2_900);
    expect(displayPriceAtTick(baseToken1, 196_300)).toBeLessThan(3_100);
    // Base as token0: the human price as is.
    expect(relative(displayPriceAtTick(baseToken0, -195_000), 1.0001 ** -195_000 * 1e12)).toBeLessThan(1e-12);
  });

  it("goes the right way: up in ticks is up in price only when base is token0", () => {
    expect(displayPriceAtTick(baseToken0, 10)).toBeGreaterThan(displayPriceAtTick(baseToken0, 0));
    expect(displayPriceAtTick(baseToken1, 10)).toBeLessThan(displayPriceAtTick(baseToken1, 0));
    expect(levelStepUp(baseToken0)).toBe(10);
    expect(levelStepUp(baseToken1)).toBe(-10);
  });

  it.each(markets)("inverts the display price (%s)", (_, m) => {
    for (const price of [0.0001, 1, 2_999.5, 3_000, 65_000]) {
      expect(relative(displayPriceAtTick(m, tickAtDisplayPrice(m, price)), price)).toBeLessThan(1e-9);
    }
  });

  it("reads a sqrt price", () => {
    for (const tick of [-200_000, -1, 0, 1, 196_300]) {
      expect(relative(rawPriceOfSqrt(getSqrtPriceAtTick(tick)), 1.0001 ** tick)).toBeLessThan(1e-10);
    }
    expect(relative(displayPriceOfSqrt(baseToken1, getSqrtPriceAtTick(196_300)), displayPriceAtTick(baseToken1, 196_300))).toBeLessThan(1e-10);
  });
});

describe("v4's SqrtPriceMath", () => {
  // Vectors from lib/v4-core/test/libraries/SqrtPriceMath.t.sol.
  const SQRT_PRICE_1_1 = 79228162514264337593543950336n;
  const SQRT_PRICE_121_100 = 87150978765690771352898345369n;
  const ONE = 10n ** 18n;

  it("matches v4's amounts and rounding", () => {
    expect(getAmount0Delta(SQRT_PRICE_1_1, SQRT_PRICE_121_100, ONE, true)).toBe(90909090909090910n);
    expect(getAmount0Delta(SQRT_PRICE_1_1, SQRT_PRICE_121_100, ONE, false)).toBe(90909090909090909n);
    expect(getAmount1Delta(SQRT_PRICE_1_1, SQRT_PRICE_121_100, ONE, true)).toBe(100000000000000000n);
    expect(getAmount1Delta(SQRT_PRICE_1_1, SQRT_PRICE_121_100, ONE, false)).toBe(99999999999999999n);
    // The order of the prices doesn't matter.
    expect(getAmount0Delta(SQRT_PRICE_121_100, SQRT_PRICE_1_1, ONE, true)).toBe(90909090909090910n);
  });

  it("doesn't overflow where Solidity needs 512-bit intermediates", () => {
    const sqrtP1 = 2787593149816327892691964784081045188247552n;
    const sqrtP2 = 22300745198530623141535718272648361505980416n;
    expect(getAmount0Delta(sqrtP1, sqrtP2, ONE, true)).toBe(getAmount0Delta(sqrtP1, sqrtP2, ONE, false) + 1n);
  });
});

describe("order amounts", () => {
  const level = 196_300;
  const { lower, upper } = levelBounds(level);
  const liquidity = 10n ** 18n;

  it("holds token0 below the level and token1 above it", () => {
    const below = amountsForLiquidity(lower, upper, lower, liquidity);
    const above = amountsForLiquidity(lower, upper, upper, liquidity);
    expect(below.amount1).toBe(0n);
    expect(above.amount0).toBe(0n);
    // Section 5.2's formulas.
    expect(below.amount0).toBe((liquidity * Q96 * (upper - lower)) / upper / lower);
    expect(above.amount1).toBe((liquidity * (upper - lower)) / Q96);
  });

  it("converts at the level's middle price", () => {
    const { lower: l0, upper: u0 } = levelBounds(0);
    const big = 10n ** 30n;
    const a0 = amountsForLiquidity(l0, u0, l0, big).amount0;
    const a1 = amountsForLiquidity(l0, u0, u0, big).amount1;
    expect(relative(Number(a1) / Number(a0), 1.0001 ** 0.5)).toBeLessThan(1e-9);
  });

  it("holds both tokens with the price inside", () => {
    const mid = (lower + upper) / 2n;
    const inside = amountsForLiquidity(lower, upper, mid, liquidity);
    expect(inside.amount0).toBeGreaterThan(0n);
    expect(inside.amount1).toBeGreaterThan(0n);
    expect(inside.amount0).toBeLessThan(amountsForLiquidity(lower, upper, lower, liquidity).amount0);
  });

  it("never charges more than the amount, and close to it", () => {
    for (const [lvl, isBid, amount] of [
      [196_300, true, 10n ** 18n],
      [196_300, false, 1_000n * 10n ** 6n],
      [-195_000, false, 10n ** 18n],
      [-195_000, true, 3_000n * 10n ** 6n],
    ] as const) {
      const { liquidity: l, paid } = depositQuote(lvl, isBid, amount);
      expect(l).toBeGreaterThan(0n);
      expect(paid).toBeLessThanOrEqual(amount);
      expect(amount - paid).toBeLessThan(amount / 10_000n + 3n);
    }
  });
});

describe("orders against the price", () => {
  const level = 100;
  const { lower, upper } = levelBounds(level);

  it("tells waiting, filling and crossed apart at the exact edges", () => {
    expect(orderState(level, false, lower)).toBe("waiting");
    expect(orderState(level, false, lower + 1n)).toBe("filling");
    expect(orderState(level, false, upper)).toBe("crossed");
    expect(orderState(level, true, upper)).toBe("waiting");
    expect(orderState(level, true, upper - 1n)).toBe("filling");
    expect(orderState(level, true, lower)).toBe("crossed");
  });

  it("allows new orders only on their side of the price", () => {
    expect(placement(level, false, lower)).toBe("ok");
    expect(placement(level, false, lower + 1n)).toBe("inRange");
    expect(placement(level, false, upper)).toBe("wrongSide");
    expect(placement(level, true, upper)).toBe("ok");
    expect(placement(level, true, upper - 1n)).toBe("inRange");
    expect(placement(level, true, lower)).toBe("wrongSide");
  });

  it("measures how much has sold", () => {
    const mid = (lower + upper) / 2n;
    expect(soldBps(level, false, lower)).toBe(0);
    expect(soldBps(level, false, upper)).toBe(10_000);
    expect(Math.abs(soldBps(level, false, mid) - 5_000)).toBeLessThan(5);
    expect(Math.abs(soldBps(level, true, mid) - 5_000)).toBeLessThan(5);
    expect(soldBps(level, true, upper)).toBe(0);
  });
});

describe("strategies", () => {
  it("maps a strategy with base as token1 (section 5.3's right column)", () => {
    const s = strategyFor(baseToken1, { sellPrice: 3_000, spreadIndex: 2, startWith: "base", amount: 10n ** 18n });
    expect(s.spread).toBe(50);
    // Base is sold by the bid at S - spread, and bought by the ask at S.
    expect(s.bidLevel).toBe(s.sellBaseLevel);
    expect(s.askLevel).toBe(s.sellLevel);
    expect(s.sellLevel).toBe(s.sellBaseLevel + 50);
    expect(s.sellLevel % 10).toBe(0);
    expect(relative(s.sellPrice, 1 / (1.0001 ** (s.sellLevel - 50 + 0.5) * 1e-12))).toBeLessThan(1e-12);
    expect(relative(s.buyPrice, 1 / (1.0001 ** (s.sellLevel + 0.5) * 1e-12))).toBeLessThan(1e-12);
    // Starting with base is a bid paid in token1, which sells base.
    expect(s.startWithToken0).toBe(false);
    expect(s.first).toEqual({ level: s.bidLevel, isBid: true });
    expect(sellsBase(baseToken1, s.first.isBid)).toBe(true);
    expect(s.amount).toBe(10n ** 18n);

    const q = strategyFor(baseToken1, { sellPrice: 3_000, spreadIndex: 2, startWith: "quote", amount: 1n });
    expect(q.startWithToken0).toBe(true);
    expect(q.first).toEqual({ level: q.askLevel, isBid: false });
    expect(sellsBase(baseToken1, q.first.isBid)).toBe(false);
  });

  it("maps a strategy with base as token0 (section 5.3's left column)", () => {
    const s = strategyFor(baseToken0, { sellPrice: 3_000, spreadIndex: 2, startWith: "base", amount: 1n });
    expect(s.askLevel).toBe(s.sellBaseLevel);
    expect(s.sellLevel).toBe(s.sellBaseLevel);
    expect(s.bidLevel).toBe(s.sellLevel - 50);
    expect(relative(s.sellPrice, 1.0001 ** (s.sellLevel + 0.5) * 1e12)).toBeLessThan(1e-12);
    expect(relative(s.buyPrice, 1.0001 ** (s.sellLevel - 50 + 0.5) * 1e12)).toBeLessThan(1e-12);
    expect(s.startWithToken0).toBe(true);
    expect(s.first).toEqual({ level: s.askLevel, isBid: false });
    expect(sellsBase(baseToken0, s.first.isBid)).toBe(true);

    const q = strategyAt(baseToken0, s.sellBaseLevel, 2, "quote");
    expect(q.startWithToken0).toBe(false);
    expect(q.first).toEqual({ level: q.bidLevel, isBid: true });
  });

  it.each(markets)("buys lower than it sells, by the spread (%s)", (_, m) => {
    for (const [k, spread] of m.spreads.entries()) {
      const s = strategyFor(m, { sellPrice: 3_000, spreadIndex: k, startWith: "base", amount: 1n });
      expect(s.buyPrice).toBeLessThan(s.sellPrice);
      expect(relative(s.sellPrice / s.buyPrice, 1.0001 ** spread)).toBeLessThan(1e-9);
      // The snapped price is within half a level of what was typed.
      expect(relative(s.sellPrice, 3_000)).toBeLessThan(1.0001 ** 5 - 1 + 1e-12);
    }
  });

  it.each(markets)("snaps a level's own price back to that level (%s)", (_, m) => {
    for (const level of [-196_300, -200, -10, 0, 10, 200, 196_300]) {
      expect(sellBaseLevelFor(m, levelPrice(m, level))).toBe(level);
      // And to the nearest level from a quarter level away, both ways.
      expect(sellBaseLevelFor(m, displayPriceAtTick(m, level + 0.5 + 2.4))).toBe(level);
      expect(sellBaseLevelFor(m, displayPriceAtTick(m, level + 0.5 - 2.4))).toBe(level);
    }
  });

  it.each(markets)("reads a stored strategy back in the user's terms (%s)", (_, m) => {
    for (const k of m.spreads.keys()) {
      for (const startWith of ["base", "quote"] as const) {
        const s = strategyAt(m, 196_300 - (m.baseIsToken0 ? 391_300 : 0), k, startWith);
        const back = strategyOfSlot(m, s.sellLevel, k);
        expect(back.sellPrice).toBe(s.sellPrice);
        expect(back.buyPrice).toBe(s.buyPrice);
        expect(back.askLevel).toBe(s.askLevel);
        expect(back.bidLevel).toBe(s.bidLevel);
      }
    }
  });

  it("values amounts in quote", () => {
    // Base as token1: 1 tWETH (token1) and 1,000 tUSDC (token0) at 3,000 is 4,000 tUSDC.
    expect(valueInQuote(baseToken1, 1_000n * 10n ** 6n, 10n ** 18n, 3_000)).toBe(4_000);
    expect(valueInQuote(baseToken0, 10n ** 18n, 1_000n * 10n ** 6n, 3_000)).toBe(4_000);
  });

  it("rejects levels off the grid and unknown spreads", () => {
    expect(() => strategyAt(baseToken1, 15, 0, "base")).toThrow();
    expect(() => strategyAt(baseToken1, 10, 9, "base")).toThrow();
    expect(() => sellBaseLevelFor(baseToken1, 0)).toThrow();
  });

  it.each(markets)("finds the nearest price a first order can go at (%s)", (_, m) => {
    const center = m.baseIsToken0 ? -195_000 : 196_300;
    let seed = 7;
    const random = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
    for (let i = 0; i < 200; i++) {
      // Random prices, on and between ticks, including exactly on level edges.
      const tick = center + Math.floor(random() * 400) - 200;
      const exact = getSqrtPriceAtTick(tick);
      const sqrtP = random() < 0.3 ? exact : exact + BigInt(Math.floor(random() * 1e9));
      const price = displayPriceOfSqrt(m, sqrtP);
      for (const k of m.spreads.keys()) {
        for (const startWith of ["base", "quote"] as const) {
          const level = nearestSellBaseLevel(m, k, startWith, sqrtP);
          const s = strategyAt(m, level, k, startWith);
          expect(placement(s.first.level, s.first.isBid, sqrtP)).toBe("ok");
          // One level closer to the price isn't allowed.
          const closer = strategyAt(m, level + (startWith === "base" ? -1 : 1) * levelStepUp(m), k, startWith);
          expect(placement(closer.first.level, closer.first.isBid, sqrtP)).not.toBe("ok");
          // A first sell is above the price, a first buy below.
          if (startWith === "base") expect(s.sellPrice).toBeGreaterThan(price);
          else expect(s.buyPrice).toBeLessThan(price);
        }
      }
    }
  });
});

describe("positions and the book", () => {
  it("labels a position's status", () => {
    const sqrtP = getSqrtPriceAtTick(196_305);
    // An ask above the price, with base as token1, buys base.
    expect(positionStatus(baseToken1, { sellLevel: 196_310, spreadIndex: 0, isBid: false }, sqrtP).label).toBe(
      "Waiting to buy",
    );
    // A bid below the price sells base.
    expect(positionStatus(baseToken1, { sellLevel: 196_310, spreadIndex: 0, isBid: true }, sqrtP).label).toBe(
      "Waiting to sell",
    );
    // An ask below the price has crossed.
    expect(positionStatus(baseToken1, { sellLevel: 196_300, spreadIndex: 0, isBid: false }, sqrtP).label).toBe(
      "Crossed, waiting for a flip",
    );
    const inside = (getSqrtPriceAtTick(196_300) + getSqrtPriceAtTick(196_301)) / 2n;
    expect(positionStatus(baseToken1, { sellLevel: 196_300, spreadIndex: 0, isBid: false }, inside).label).toMatch(
      /^Filling \(\d+%\)$/,
    );
  });

  it.each(markets)("puts waiting sells above the price and waiting buys below (%s)", (_, m) => {
    const tick = m.baseIsToken0 ? -195_005 : 196_305;
    const sqrtP = getSqrtPriceAtTick(tick);
    const price = displayPriceOfSqrt(m, sqrtP);
    const levels = [-30, -20, -10, 10, 20, 30].map((d) => ({
      level: tick - 5 + d + (d > 0 ? 0 : 10),
      // Asks above the price and bids below: all waiting.
      askLiquidity: d > 0 ? 10n ** 15n : 0n,
      bidLiquidity: d > 0 ? 0n : 10n ** 15n,
    }));
    const rows = bookRows(m, levels, sqrtP);
    expect(rows).toHaveLength(6);
    for (const row of rows) {
      expect(row.state).toBe("waiting");
      if (row.sellsBase) expect(row.price).toBeGreaterThan(price);
      else expect(row.price).toBeLessThan(price);
      expect(row.baseSize).toBeGreaterThan(0);
    }
    for (let i = 1; i < rows.length; i++) expect(rows[i]!.price).toBeLessThan(rows[i - 1]!.price);
  });

  it("values a book row in base at the level's price", () => {
    const level = 196_310;
    const sqrtP = getSqrtPriceAtTick(196_305);
    const [row] = bookRows(baseToken1, [{ level, askLiquidity: 10n ** 18n, bidLiquidity: 0n }], sqrtP);
    // A waiting ask with base as token1 holds tUSDC: its size is that much tUSDC divided by the price.
    expect(row!.amount1).toBe(0n);
    expect(relative(row!.baseSize, Number(row!.amount0) / 1e6 / levelPrice(baseToken1, level))).toBeLessThan(1e-12);
  });
});

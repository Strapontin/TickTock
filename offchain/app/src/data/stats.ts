import { useMemo } from "react";
import { displayPriceOfSqrt, type Market } from "../lib/market";
import { blockTime, type SwapLog, useSwaps, type Window } from "./logs";
import { usePoolPrice } from "./pool";

/** The swapper's side of a swap, in base and quote: positive is what they received. */
export function swapInBase(m: Market, s: SwapLog): { base: bigint; quote: bigint } {
  return m.baseIsToken0 ? { base: s.amount0, quote: s.amount1 } : { base: s.amount1, quote: s.amount0 };
}

export type PoolStats = {
  sqrtPriceX96: bigint | undefined;
  price: number | undefined;
  /** The price change since the first swap of the last day, as a ratio. */
  change: number | undefined;
  /** The quote traded over the last day, in raw units. */
  volume: bigint | undefined;
  swaps: Window<SwapLog> | undefined;
  /** Prices over the last day, oldest first, ending with the current one. */
  points: { time: number; price: number }[];
  priceError: boolean;
};

export function usePoolStats(m: Market | undefined): PoolStats {
  const slot0 = usePoolPrice();
  const swaps = useSwaps();
  return useMemo(() => {
    const sqrtPriceX96 = slot0.data?.sqrtPriceX96;
    const price = m && sqrtPriceX96 ? displayPriceOfSqrt(m, sqrtPriceX96) : undefined;
    const w = swaps.data;
    let change: number | undefined;
    let volume: bigint | undefined;
    const points: { time: number; price: number }[] = [];
    if (m && w) {
      volume = 0n;
      for (const s of w.items) {
        const { quote } = swapInBase(m, s);
        volume += quote < 0n ? -quote : quote;
        points.push({ time: blockTime(w, s.blockNumber), price: displayPriceOfSqrt(m, s.sqrtPriceX96) });
      }
      const first = points[0];
      if (first && price !== undefined) change = price / first.price - 1;
      if (price !== undefined) points.push({ time: w.toTimestamp, price });
    }
    return { sqrtPriceX96, price, change, volume, swaps: w, points, priceError: slot0.isError };
  }, [m, slot0.data, slot0.isError, swaps.data]);
}

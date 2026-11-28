import { stateViewAbi, tickTockHookAbi } from "@ticktock/shared/browser";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { usePublicClient } from "wagmi";
import { deployment } from "../config";
import { type LevelLiquidity, levelNear, levelsAround, type Market, marketOf } from "../lib/market";
import { usePoolTokens } from "./tokens";

const poolId = deployment.pool.id;

/** The deployment's pool, with its tokens read from the chain. */
export function useMarket(): { market: Market | undefined; isError: boolean } {
  const tokens = usePoolTokens();
  const market = useMemo(() => (tokens.data ? marketOf(deployment, ...tokens.data) : undefined), [tokens.data]);
  return { market, isError: tokens.isError };
}

/** The pool's price, refreshed every few seconds. */
export function usePoolPrice() {
  const client = usePublicClient();
  return useQuery({
    queryKey: ["slot0", poolId],
    refetchInterval: 4_000,
    queryFn: async () => {
      const [sqrtPriceX96, tick] = await client.readContract({
        address: deployment.stateView,
        abi: stateViewAbi,
        functionName: "getSlot0",
        args: [poolId],
      });
      return { sqrtPriceX96, tick };
    },
  });
}

/** How many levels on each side of the price the book reads: about ±16% at a 10-tick spacing. */
export const BOOK_RADIUS = 150;

export type BookLevel = LevelLiquidity & { askMask: number; bidMask: number };

/**
 * The levels with orders within `BOOK_RADIUS` levels of the price, in one multicall of `getLevel`. The hook keeps no
 * list of its levels that a view exposes, so the app reads a window around the price (docs/FRONTEND.md section 4.5).
 */
export function useOrderBook(sqrtPriceX96: bigint | undefined) {
  const client = usePublicClient();
  const center = sqrtPriceX96 === undefined ? undefined : levelNear(sqrtPriceX96, deployment.levelSpacing);
  return useQuery({
    queryKey: ["book", poolId, center],
    enabled: center !== undefined,
    refetchInterval: 6_000,
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<BookLevel[]> => {
      const levels = levelsAround(center!, deployment.levelSpacing, BOOK_RADIUS);
      const results = await client.multicall({
        allowFailure: false,
        // One request: viem splits calls into 1 KB chunks by default, which would be 20 requests here.
        batchSize: 0,
        contracts: levels.map(
          (level) =>
            ({
              address: deployment.hook,
              abi: tickTockHookAbi,
              functionName: "getLevel",
              args: [poolId, level],
            }) as const,
        ),
      });
      return levels
        .map((level, i) => {
          const l = results[i]!;
          return {
            level,
            askLiquidity: BigInt(l.askLiquidity),
            bidLiquidity: BigInt(l.bidLiquidity),
            askMask: l.askMask,
            bidMask: l.bidMask,
          };
        })
        .filter((l) => l.askLiquidity > 0n || l.bidLiquidity > 0n);
    },
  });
}

import { poolManagerAbi, tickTockHookAbi } from "@ticktock/shared/browser";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getAbiItem, type Hex } from "viem";
import { deployment, LOG_RANGE } from "../config";
import { logsClient } from "../wagmi";

const firstBlock = BigInt(deployment.startBlock);

/** Unichain makes one block a second. */
export const BLOCKS_PER_DAY = 86_400n;

export type Window<T> = {
  /** The last block read: the next refresh starts after it. */
  toBlock: bigint;
  /** That block's time, to date the others (one block a second). */
  toTimestamp: number;
  items: T[];
};

/** A block's time in unix seconds, from the window's last block. Exact on Unichain, which makes a block a second. */
export function blockTime(w: Window<unknown>, block: bigint): number {
  return w.toTimestamp - Number(w.toBlock - block);
}

/**
 * Runs `fetch` over `[from, to]` in ranges the logs endpoint accepts, oldest first. A refused range is halved and
 * retried, down to 1,000 blocks, which every public endpoint but dRPC's free tier allows.
 */
export async function inChunks<T>(
  from: bigint,
  to: bigint,
  fetch: (from: bigint, to: bigint) => Promise<T[]>,
  maxRange = LOG_RANGE,
): Promise<T[]> {
  const out: T[] = [];
  let size = maxRange;
  let start = from;
  while (start <= to) {
    const end = start + size - 1n < to ? start + size - 1n : to;
    try {
      out.push(...(await fetch(start, end)));
      start = end + 1n;
    } catch (error) {
      if (size <= 1_000n) throw error;
      size /= 2n;
    }
  }
  return out;
}

/**
 * Logs over the last `blocks` blocks, refreshed every `refetchMs`. Each refresh only reads the blocks since the
 * previous one, and drops what fell out of the window.
 */
function useRecentLogs<T extends { blockNumber: bigint }>(
  key: readonly unknown[],
  fetch: (from: bigint, to: bigint) => Promise<T[]>,
  blocks: bigint,
  refetchMs: number,
) {
  const queryClient = useQueryClient();
  const queryKey = ["logs", ...key, blocks.toString()];
  return useQuery({
    queryKey,
    refetchInterval: refetchMs,
    queryFn: async (): Promise<Window<T>> => {
      const latest = await logsClient.getBlock({ blockTag: "latest" });
      // Nothing happened before the deployment.
      const start = latest.number - blocks > firstBlock ? latest.number - blocks : firstBlock;
      const previous = queryClient.getQueryData<Window<T>>(queryKey);
      const kept = previous && previous.toBlock >= start ? previous : undefined;
      const from = kept ? kept.toBlock + 1n : start;
      const fresh = from <= latest.number ? await inChunks(from, latest.number, fetch) : [];
      return {
        toBlock: latest.number,
        toTimestamp: Number(latest.timestamp),
        items: [...(kept?.items ?? []), ...fresh].filter((l) => l.blockNumber >= start),
      };
    },
  });
}

export type SwapLog = {
  blockNumber: bigint;
  logIndex: number;
  transactionHash: Hex;
  sender: Hex;
  /** The swapper's deltas: negative is what they paid, positive what they received. */
  amount0: bigint;
  amount1: bigint;
  sqrtPriceX96: bigint;
  tick: number;
};

const swapEvent = getAbiItem({ abi: poolManagerAbi, name: "Swap" });

/** The pool's swaps over the last day. */
export function useSwaps(blocks = BLOCKS_PER_DAY) {
  return useRecentLogs<SwapLog>(
    ["swaps", deployment.pool.id],
    async (fromBlock, toBlock) => {
      const logs = await logsClient.getLogs({
        address: deployment.poolManager,
        event: swapEvent,
        args: { id: deployment.pool.id },
        fromBlock,
        toBlock,
        strict: true,
      });
      return logs.map((l) => ({
        blockNumber: l.blockNumber,
        logIndex: l.logIndex,
        transactionHash: l.transactionHash,
        sender: l.args.sender,
        amount0: l.args.amount0,
        amount1: l.args.amount1,
        sqrtPriceX96: l.args.sqrtPriceX96,
        tick: l.args.tick,
      }));
    },
    blocks,
    15_000,
  );
}

export type HookLog =
  | { kind: "flip"; blockNumber: bigint; logIndex: number; transactionHash: Hex; level: number; bids: boolean; partialFill: boolean }
  | { kind: "skip"; blockNumber: bigint; logIndex: number; transactionHash: Hex; level: number; bids: boolean };

const flipEvent = getAbiItem({ abi: tickTockHookAbi, name: "LevelFlipped" });
const skipEvent = getAbiItem({ abi: tickTockHookAbi, name: "LevelSkipped" });

/** The pool's flips and skipped levels over the last day. */
export function useHookActivity(blocks = BLOCKS_PER_DAY) {
  return useRecentLogs<HookLog>(
    ["hookActivity", deployment.hook, deployment.pool.id],
    async (fromBlock, toBlock) => {
      const logs = await logsClient.getLogs({
        address: deployment.hook,
        events: [flipEvent, skipEvent],
        fromBlock,
        toBlock,
        strict: true,
      });
      const out: HookLog[] = [];
      for (const l of logs) {
        if (l.args.poolId.toLowerCase() !== deployment.pool.id.toLowerCase()) continue;
        const base = { blockNumber: l.blockNumber, logIndex: l.logIndex, transactionHash: l.transactionHash };
        if (l.eventName === "LevelFlipped") {
          out.push({ kind: "flip", ...base, level: l.args.level, bids: l.args.bids, partialFill: l.args.partialFill });
        } else {
          out.push({ kind: "skip", ...base, level: l.args.level, bids: l.args.bids });
        }
      }
      return out;
    },
    blocks,
    15_000,
  );
}

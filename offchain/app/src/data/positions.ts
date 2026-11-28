import { tickTockHookAbi } from "@ticktock/shared/browser";
import { useQuery } from "@tanstack/react-query";
import type { Address, PublicClient } from "viem";
import { usePublicClient } from "wagmi";
import { deployment } from "../config";

/** How many `sharesOf` calls go in one multicall: about 34 KB of calldata. */
const SCAN_CHUNK = 500;

export type GroupState = {
  liquidity: bigint;
  pending0: bigint;
  pending1: bigint;
  mergedInto: bigint;
  sellLevel: number;
  spreadIndex: number;
  isBid: boolean;
  totalShares: bigint;
};

export type Position = {
  /** The group the shares were minted in: what `withdraw` takes. */
  groupId: bigint;
  shares: bigint;
  group: GroupState;
  /** The group holding the order now: the same one, or the one a merge folded it into. */
  liveId: bigint;
  live: GroupState;
  /** What the shares are worth now (`positionOf`): the order at the current price, plus pending tokens and fees. */
  amount0: bigint;
  amount1: bigint;
};

function groupState(g: {
  liquidity: bigint;
  pending0: bigint;
  pending1: bigint;
  mergedInto: bigint;
  sellLevel: number;
  spreadIndex: number;
  isBid: boolean;
  totalShares: bigint;
}): GroupState {
  const { liquidity, pending0, pending1, mergedInto, sellLevel, spreadIndex, isBid, totalShares } = g;
  return { liquidity, pending0, pending1, mergedInto, sellLevel, spreadIndex, isBid, totalShares };
}

/**
 * Every group `owner` holds shares in, merged ones included. The hook doesn't list a user's groups, but group IDs run
 * from 1 to `lastGroupId`, so the app asks `sharesOf` for each (docs/FRONTEND.md section 4.5).
 */
/** What the scan needs from a client: any chain's will do. */
type Reader = Pick<PublicClient, "readContract" | "multicall">;

export async function readPositions(client: Reader, hookAddress: Address, owner: Address): Promise<Position[]> {
  const hook = { address: hookAddress, abi: tickTockHookAbi } as const;
  const last = await client.readContract({ ...hook, functionName: "lastGroupId" });

  const held: { groupId: bigint; shares: bigint }[] = [];
  for (let start = 1n; start <= last; start += BigInt(SCAN_CHUNK)) {
    const ids: bigint[] = [];
    for (let id = start; id <= last && id < start + BigInt(SCAN_CHUNK); id++) ids.push(id);
    const shares = await client.multicall({
      allowFailure: false,
      batchSize: 0,
      contracts: ids.map((id) => ({ ...hook, functionName: "sharesOf", args: [owner, id] }) as const),
    });
    ids.forEach((groupId, i) => {
      if (shares[i]! > 0n) held.push({ groupId, shares: shares[i]! });
    });
  }
  if (held.length === 0) return [];

  const details = await client.multicall({
    allowFailure: false,
    batchSize: 0,
    contracts: held.flatMap(({ groupId }) => [
      { ...hook, functionName: "getGroup", args: [groupId] } as const,
      { ...hook, functionName: "positionOf", args: [owner, groupId] } as const,
    ]),
  });
  const positions = held.map(({ groupId, shares }, i) => {
    const group = groupState(details[2 * i] as Parameters<typeof groupState>[0]);
    const [amount0, amount1] = details[2 * i + 1] as readonly [bigint, bigint];
    return { groupId, shares, group, liveId: groupId, live: group, amount0, amount1 };
  });

  // A merged group's order lives in the survivor, which is never absorbed itself: one hop (DESIGN.md section 6).
  const merged = positions.filter((p) => p.group.mergedInto !== 0n);
  if (merged.length > 0) {
    const survivors = await client.multicall({
      allowFailure: false,
      batchSize: 0,
      contracts: merged.map((p) => ({ ...hook, functionName: "getGroup", args: [p.group.mergedInto] }) as const),
    });
    merged.forEach((p, i) => {
      p.liveId = p.group.mergedInto;
      p.live = groupState(survivors[i] as Parameters<typeof groupState>[0]);
    });
  }
  return positions;
}

export function usePositions(owner: Address | undefined) {
  const client = usePublicClient();
  return useQuery({
    queryKey: ["positions", deployment.hook, owner],
    enabled: Boolean(owner),
    refetchInterval: 10_000,
    queryFn: () => readPositions(client, deployment.hook, owner!),
  });
}

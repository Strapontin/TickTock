import { fallback, http, type PublicClient, type Transport } from "viem";

/**
 * Public endpoints, checked on 2026-11-28. Unichain's own load-balances across nodes that lag each other and limits
 * the request rate per IP, so a long-running service should use a provider's endpoint, or several.
 */
const PUBLIC_RPCS: Record<number, string[]> = {
  130: ["https://mainnet.unichain.org"],
  1301: [
    "https://sepolia.unichain.org",
    "https://unichain-sepolia-rpc.publicnode.com",
    "https://unichain-sepolia.drpc.org",
    "https://1301.rpc.thirdweb.com",
  ],
};

/** Public endpoints that serve `eth_getLogs` over large block ranges. Providers' free tiers allow 10 to 1,000 blocks. */
const LOGS_RPCS: Record<number, string[]> = {
  1301: ["https://unichain-sepolia-rpc.publicnode.com"],
};

/** For reading logs: a comma-separated list of URLs if given, else endpoints that allow large ranges. */
export function logsRpcUrls(value: string | undefined, chainId: number): string[] {
  return value ? rpcUrls(value, chainId) : (LOGS_RPCS[chainId] ?? rpcUrls(undefined, chainId));
}

/** A comma-separated list of URLs if given, else the chain's public endpoints. */
export function rpcUrls(value: string | undefined, chainId: number): string[] {
  const urls = value
    ? value
        .split(",")
        .map((u) => u.trim())
        .filter(Boolean)
    : (PUBLIC_RPCS[chainId] ?? []);
  if (urls.length === 0) throw new Error(`no RPC URL for chain ${chainId}`);
  return urls;
}

/**
 * One endpoint at a time, moving to the next on errors (rate limits included), so consecutive reads come from the
 * same node while it works.
 */
export function transportFor(urls: string[]): Transport {
  const transports = urls.map((url) => http(url, { retryCount: 3, retryDelay: 500 }));
  return transports.length === 1 ? transports[0]! : fallback(transports, { retryCount: 1 });
}

/**
 * Waits until the endpoint has `blockNumber`. A node that lags the one a transaction was confirmed on would
 * otherwise answer from before it: an allowance not set yet, a level not flipped yet.
 */
export async function waitForBlock(client: PublicClient, blockNumber: bigint, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while ((await client.getBlockNumber({ cacheTime: 0 })) < blockNumber) {
    if (Date.now() > deadline) throw new Error(`the RPC hasn't reached block ${blockNumber}`);
    await new Promise((r) => setTimeout(r, 1_000)); // gently: providers meter every request
  }
}

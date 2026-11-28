import { transportFor } from "@ticktock/shared/browser";
import { createPublicClient } from "viem";
import { createConfig, injected } from "wagmi";
import { chain, logRpcUrls, readRpcUrls } from "./config";

/**
 * Wallets: browser extensions only (MetaMask, Rabby, and others). wagmi discovers each installed one through
 * EIP-6963; `injected()` covers older extensions that don't announce themselves.
 */
export const wagmiConfig = createConfig({
  chains: [chain],
  connectors: [injected()],
  transports: { [chain.id]: transportFor(readRpcUrls) },
});

declare module "wagmi" {
  interface Register {
    config: typeof wagmiConfig;
  }
}

/** A client for `eth_getLogs` only, on endpoints that allow large block ranges. */
export const logsClient = createPublicClient({ chain, transport: transportFor(logRpcUrls) });

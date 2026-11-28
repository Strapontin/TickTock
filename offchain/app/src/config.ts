import { type Deployment, logsRpcUrls, rpcUrls } from "@ticktock/shared/browser";
import { unichainSepolia } from "viem/chains";
import sepoliaDeployment from "../../../deployments/unichain-sepolia.json";

/**
 * Everything the app is built for, fixed at build time. The app reads the chain directly: there is no server and no
 * indexer, so the site can be served from any static host (GitHub Pages, Vercel).
 */

export const deployment = sepoliaDeployment as Deployment;
export const chain = unichainSepolia;
if (deployment.chainId !== chain.id) throw new Error(`the deployment is for chain ${deployment.chainId}`);

/** Testnet-only pages (faucet, trading, keeper tools) are shown only here. */
export const isTestnet = chain.testnet === true;

const env = import.meta.env;
/** Reads: the chain's public endpoints unless VITE_RPC_URL lists others. */
export const readRpcUrls = rpcUrls(env.VITE_RPC_URL || undefined, chain.id);
/** `eth_getLogs`: endpoints that allow large block ranges (most public ones stop at 1,000 blocks or fewer). */
export const logRpcUrls = logsRpcUrls(env.VITE_LOGS_RPC_URL || undefined, chain.id);
/** The most blocks one `eth_getLogs` call may span on the default logs endpoint (publicnode). */
export const LOG_RANGE = 50_000n;

export const explorerUrl = chain.blockExplorers.default.url;
export const explorerAddress = (address: string) => `${explorerUrl}/address/${address}`;
export const explorerTx = (hash: string) => `${explorerUrl}/tx/${hash}`;

export const REPO_URL = "https://github.com/Strapontin/TickTock";

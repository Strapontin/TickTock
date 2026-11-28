import { createPublicClient, createWalletClient, defineChain, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { loadDeployment, rpcUrls, transportFor } from "@ticktock/shared";
import { createTrader } from "./trader.js";

/**
 * Trades on the testnet pool until stopped. Settings, from the environment (the repository's .env is loaded):
 *   TICKTOCK_DEPLOYMENT    the deployment file (default: deployments/unichain-sepolia.json)
 *   TRADER_RPC_URL         one URL or several, comma-separated (default: the chain's public endpoints)
 *   TRADER_PRIVATE_KEY     falls back to PRIVATE_KEY (the testnet key); never the keeper's, they'd share nonces
 *   TRADER_INTERVAL_MS     time between trades (default 30000)
 *   TRADER_RANGE_TICKS     how far the price may wander (default 150: 15 levels of 10 ticks)
 *   TRADER_MAX_ORDERS      the largest trade, in orders (default 3)
 */
const deployment = loadDeployment();
const urls = rpcUrls(process.env.TRADER_RPC_URL, deployment.chainId);
const privateKey = (process.env.TRADER_PRIVATE_KEY ?? process.env.PRIVATE_KEY) as Hex | undefined;
if (!privateKey) throw new Error("set TRADER_PRIVATE_KEY or PRIVATE_KEY");
if (privateKey === process.env.KEEPER_PRIVATE_KEY) throw new Error("the trader and the keeper need different keys");

const chain = defineChain({
  id: deployment.chainId,
  name: `chain ${deployment.chainId}`,
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: urls } },
});
const transport = transportFor(urls);
const trader = createTrader({
  publicClient: createPublicClient({ chain, transport, cacheTime: 0 }),
  walletClient: createWalletClient({ chain, transport, account: privateKeyToAccount(privateKey) }),
  deployment,
  rangeTicks: Number(process.env.TRADER_RANGE_TICKS ?? 150),
  maxOrders: Number(process.env.TRADER_MAX_ORDERS ?? 3),
});
const intervalMs = Number(process.env.TRADER_INTERVAL_MS ?? 30_000);

let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => (stopping = true));
while (!stopping) {
  try {
    await trader.step();
  } catch (error) {
    console.log(JSON.stringify({ time: new Date().toISOString(), msg: "trade failed", error: String(error) }));
  }
  await new Promise((r) => setTimeout(r, intervalMs));
}

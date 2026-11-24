import { afterAll, beforeAll, expect, test } from "vitest";
import { createPublicClient, createWalletClient, defineChain, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ANVIL_KEY, type LocalChain, startLocalChain } from "@ticktock/shared/testing";
import { createTrader } from "../src/trader.js";

let chain: LocalChain;

beforeAll(async () => {
  chain = await startLocalChain("e2e-trader", 8845);
}, 600_000);

afterAll(async () => {
  await chain?.stop();
});

/** A seeded generator, so the walk is the same every run. */
function lcg(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

test("trades both ways and stays near where it started", async () => {
  const viemChain = defineChain({
    id: chain.deployment.chainId,
    name: "local",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [chain.rpc] } },
  });
  const transport = http(chain.rpc);
  const trader = createTrader({
    publicClient: createPublicClient({ chain: viemChain, transport, cacheTime: 0 }),
    walletClient: createWalletClient({ chain: viemChain, transport, account: privateKeyToAccount(ANVIL_KEY) }),
    deployment: chain.deployment,
    rangeTicks: 30,
    maxOrders: 1.5,
    random: lcg(7),
    log: () => {},
  });

  const trades = [];
  for (let i = 0; i < 12; ++i) trades.push(await trader.step());

  expect(trades.some((t) => t.zeroForOne)).toBe(true);
  expect(trades.some((t) => !t.zeroForOne)).toBe(true);
  expect(trades.some((t) => t.tickAfter !== t.tickBefore), "the price moved").toBe(true);
  // A trade starts back toward the anchor once outside the range, and one trade crosses at most a couple of levels.
  for (const t of trades) expect(Math.abs(t.tickAfter - trader.anchor()!)).toBeLessThanOrEqual(30 + 30);
});

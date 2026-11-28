import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Deployment } from "./deployment.js";

// Node only: the browser imports deployment files as JSON instead (see browser.ts).

/** The repository's deployments folder, from anywhere under offchain/. */
export const deploymentsDir = resolve(dirname(fileURLToPath(import.meta.url)), "../../../deployments");

/** Reads a deployment file: TICKTOCK_DEPLOYMENT if set, else Unichain Sepolia's. */
export function loadDeployment(path = process.env.TICKTOCK_DEPLOYMENT): Deployment {
  const file = path ?? resolve(deploymentsDir, "unichain-sepolia.json");
  return JSON.parse(readFileSync(file, "utf8")) as Deployment;
}

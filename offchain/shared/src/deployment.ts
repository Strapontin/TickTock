import type { Address, Hex } from "viem";

/** The file `script/testnet/DeployTestnet.s.sol` writes. */
export type Deployment = {
  chainId: number;
  /** The block the deployment started at: indexing starts here. */
  startBlock: number;
  poolManager: Address;
  universalRouter: Address;
  quoter: Address;
  stateView: Address;
  permit2: Address;
  factory: Address;
  implementation: Address;
  engine: Address;
  hook: Address;
  maxOpsPerSwap: number;
  levelSpacing: number;
  spreads: number[];
  /** The starting price, in whole quote tokens per base token. */
  price: number;
  tokens: { base: Address; quote: Address };
  pool: PoolKey & { id: Hex };
};

export type PoolKey = {
  currency0: Address;
  currency1: Address;
  fee: number;
  tickSpacing: number;
  hooks: Address;
};

export function poolKeyOf(d: Deployment): PoolKey {
  const { currency0, currency1, fee, tickSpacing, hooks } = d.pool;
  return { currency0, currency1, fee, tickSpacing, hooks };
}

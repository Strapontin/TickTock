import { type Address, encodeAbiParameters, encodePacked } from "viem";
import type { Deployment } from "./deployment.js";

const poolKeyType = {
  type: "tuple",
  components: [
    { name: "currency0", type: "address" },
    { name: "currency1", type: "address" },
    { name: "fee", type: "uint24" },
    { name: "tickSpacing", type: "int24" },
    { name: "hooks", type: "address" },
  ],
} as const;

/**
 * Arguments for the Universal Router's `execute`, without the deadline: one exact-input swap on the deployment's pool,
 * paid with Permit2, the output sent to the caller. The same encoding as script/UniversalRouterSwap.sol.
 */
export function exactInputSingle(d: Deployment, zeroForOne: boolean, amountIn: bigint, minAmountOut = 0n) {
  const key = {
    currency0: d.pool.currency0,
    currency1: d.pool.currency1,
    fee: d.pool.fee,
    tickSpacing: d.pool.tickSpacing,
    hooks: d.pool.hooks,
  };
  const [input, output]: [Address, Address] = zeroForOne
    ? [d.pool.currency0, d.pool.currency1]
    : [d.pool.currency1, d.pool.currency0];
  const swapParams = encodeAbiParameters(
    [
      {
        type: "tuple",
        components: [
          { name: "poolKey", ...poolKeyType },
          { name: "zeroForOne", type: "bool" },
          { name: "amountIn", type: "uint128" },
          { name: "amountOutMinimum", type: "uint128" },
          { name: "hookData", type: "bytes" },
        ],
      },
    ],
    [{ poolKey: key, zeroForOne, amountIn, amountOutMinimum: minAmountOut, hookData: "0x" }],
  );
  const settle = encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [input, amountIn]);
  const take = encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [output, minAmountOut]);
  // SWAP_EXACT_IN_SINGLE, SETTLE_ALL, TAKE_ALL; then the V4_SWAP command.
  const actions = encodePacked(["uint8", "uint8", "uint8"], [0x06, 0x0c, 0x0f]);
  const v4Input = encodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], [actions, [swapParams, settle, take]]);
  return { commands: encodePacked(["uint8"], [0x10]), inputs: [v4Input] };
}

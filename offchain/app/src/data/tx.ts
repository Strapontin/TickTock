import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import type { Hex, TransactionReceipt } from "viem";
import { usePublicClient } from "wagmi";
import { explainError } from "../lib/errors";

export type TxState =
  | { status: "idle" }
  | { status: "signing"; label: string }
  | { status: "pending"; label: string; hash: Hex }
  | { status: "done"; label: string; hash: Hex }
  | { status: "error"; label: string; message: string; hash?: Hex };

/**
 * Sends one transaction at a time and tracks it: signing, pending, done or failed. Once it's mined, it waits until
 * the read endpoint has its block, then refetches everything: Unichain's public endpoint balances across nodes that
 * lag each other, and one that's behind would answer from before the transaction.
 */
export function useTx() {
  const client = usePublicClient();
  const queryClient = useQueryClient();
  const [state, setState] = useState<TxState>({ status: "idle" });

  const run = useCallback(
    async (label: string, send: () => Promise<Hex>): Promise<TransactionReceipt | undefined> => {
      let hash: Hex | undefined;
      setState({ status: "signing", label });
      try {
        hash = await send();
        setState({ status: "pending", label, hash });
        const receipt = await client.waitForTransactionReceipt({ hash });
        if (receipt.status !== "success") throw new Error("The transaction reverted.");
        const deadline = Date.now() + 30_000;
        while ((await client.getBlockNumber({ cacheTime: 0 })) < receipt.blockNumber && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 1_000));
        }
        await queryClient.invalidateQueries();
        setState({ status: "done", label, hash });
        return receipt;
      } catch (error) {
        setState({ status: "error", label, message: explainError(error), hash });
        return undefined;
      }
    },
    [client, queryClient],
  );

  const reset = useCallback(() => setState({ status: "idle" }), []);
  const busy = state.status === "signing" || state.status === "pending";
  return { state, run, reset, busy };
}

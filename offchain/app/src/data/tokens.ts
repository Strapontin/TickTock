import { useQuery } from "@tanstack/react-query";
import { type Address, erc20Abi } from "viem";
import { usePublicClient } from "wagmi";
import { deployment } from "../config";

export type Token = { address: Address; symbol: string; decimals: number };

/** The pool's two tokens, in pool order (token0 has the lower address). They never change. */
export function usePoolTokens() {
  const client = usePublicClient();
  return useQuery({
    queryKey: ["poolTokens", deployment.pool.id],
    staleTime: Infinity,
    queryFn: async (): Promise<[Token, Token]> => {
      const addresses = [deployment.pool.currency0, deployment.pool.currency1] as const;
      const results = await client.multicall({
        allowFailure: false,
        contracts: addresses.flatMap((address) => [
          { address, abi: erc20Abi, functionName: "symbol" } as const,
          { address, abi: erc20Abi, functionName: "decimals" } as const,
        ]),
      });
      const [symbol0, decimals0, symbol1, decimals1] = results as [string, number, string, number];
      return [
        { address: addresses[0], symbol: symbol0, decimals: decimals0 },
        { address: addresses[1], symbol: symbol1, decimals: decimals1 },
      ];
    },
  });
}

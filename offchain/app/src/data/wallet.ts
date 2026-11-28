import { type Address, erc20Abi } from "viem";
import { useConnection, useReadContracts } from "wagmi";
import { chain, deployment } from "../config";

/** The connected wallet's balance of a token, and what it lets the hook spend. */
export function useTokenAccount(token: Address | undefined) {
  const { address, chainId } = useConnection();
  const enabled = Boolean(address && token);
  const reads = useReadContracts({
    allowFailure: false,
    contracts: [
      { address: token, abi: erc20Abi, functionName: "balanceOf", args: [address!], chainId: chain.id },
      { address: token, abi: erc20Abi, functionName: "allowance", args: [address!, deployment.hook], chainId: chain.id },
    ],
    query: { enabled, refetchInterval: 10_000 },
  });
  return {
    address,
    wrongChain: Boolean(address) && chainId !== chain.id,
    balance: reads.data?.[0],
    allowance: reads.data?.[1],
    isLoading: enabled && reads.isPending,
  };
}

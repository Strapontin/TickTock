/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** RPC endpoints for reads, comma-separated, tried in order. Default: the chain's public endpoints. */
  readonly VITE_RPC_URL?: string;
  /** RPC endpoints for `eth_getLogs`, which need large block ranges. Default: publicnode. */
  readonly VITE_LOGS_RPC_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

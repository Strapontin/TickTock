import { BaseError, ContractFunctionRevertedError, UserRejectedRequestError } from "viem";

/** docs/FRONTEND.md section 4.4: what to tell the user for each of the hook's errors. */
const MESSAGES: Record<string, string> = {
  OrdersInTheWay: "Other orders sit between the price and this order. Pick a level on the other side of the price.",
  LevelInRange: "The price is inside this level right now. Pick another level, or wait.",
  InsufficientShares: "The pool moved since the preview. Try again.",
  DeadlinePassed: "The transaction waited too long. Try again.",
  ZeroLiquidity: "The amount is too small for one level.",
  TooMuchLiquidity: "The amount is larger than one level can hold.",
  InsufficientValue: "The ETH sent doesn't match the amount.",
  UnexpectedValue: "The ETH sent doesn't match the amount.",
  NothingToFlip: "Nothing to flip at this level.",
  ZeroShares: "You have no shares to withdraw there.",
  // Solady's SafeTransferLib, which the hook uses to pull tokens. Its errors aren't in the hook's ABI.
  TransferFromFailed: "The token transfer failed. Check your balance and the approval.",
  // The test tokens (Solady's ERC20).
  InsufficientBalance: "Your balance is too low.",
  InsufficientAllowance: "The approval is too low.",
};

/** Errors that only a bug in the app can cause. */
const APP_BUGS = new Set(["LevelNotOnGrid", "InvalidSpreadIndex", "StrategyOutOfBounds", "InvalidPoolKey"]);

/** Selectors of errors no ABI here declares. */
const SELECTORS: Record<string, string> = { "0x7939f424": "TransferFromFailed" };

/** The revert's error name, if the error is a decoded or known revert. */
export function revertName(error: unknown): string | undefined {
  if (!(error instanceof BaseError)) return undefined;
  const revert = error.walk((e) => e instanceof ContractFunctionRevertedError);
  if (!(revert instanceof ContractFunctionRevertedError)) return undefined;
  return revert.data?.errorName ?? (revert.signature ? SELECTORS[revert.signature] : undefined);
}

/** One sentence for the user. */
export function explainError(error: unknown): string {
  if (error instanceof BaseError) {
    if (error.walk((e) => e instanceof UserRejectedRequestError)) return "You rejected the request in your wallet.";
    const name = revertName(error);
    if (name && MESSAGES[name]) return MESSAGES[name];
    if (name && APP_BUGS.has(name)) {
      console.error(error);
      return `Something went wrong in the app (${name}). Please report it.`;
    }
    const revert = error.walk((e) => e instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError && revert.reason) return revert.reason;
    return error.shortMessage;
  }
  return error instanceof Error ? error.message : String(error);
}

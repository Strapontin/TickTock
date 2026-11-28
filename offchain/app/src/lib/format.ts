import { formatUnits, parseUnits } from "viem";

/** Display only: amounts stay bigints everywhere else. */

export function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function groupThousands(int: string): string {
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/**
 * A raw token amount in whole tokens, rounded down: 2 decimals from 1,000 up, 4 from 1, and 4 significant digits
 * below 1. `maxDecimals` caps the decimals shown.
 */
export function formatAmount(raw: bigint, decimals: number, maxDecimals = 8): string {
  const negative = raw < 0n;
  const [int = "0", frac = ""] = formatUnits(negative ? -raw : raw, decimals).split(".");
  let keep: number;
  if (int.length > 3) keep = 2;
  else if (int !== "0") keep = 4;
  else {
    const firstDigit = frac.search(/[1-9]/);
    keep = firstDigit === -1 ? 0 : firstDigit + 4;
  }
  keep = Math.min(keep, maxDecimals);
  const shown = frac.slice(0, keep).replace(/0+$/, "");
  if (raw !== 0n && int === "0" && shown === "") return `${negative ? "-" : ""}<${keep > 0 ? `0.${"0".repeat(keep - 1)}1` : "1"}`;
  return `${negative ? "-" : ""}${groupThousands(int)}${shown ? `.${shown}` : ""}`;
}

/** A price or other float, to 6 significant digits. */
export function formatPrice(value: number): string {
  if (!Number.isFinite(value)) return "–";
  if (value >= 1e9) return value.toLocaleString("en-US", { maximumFractionDigits: 0 });
  return value.toLocaleString("en-US", { maximumSignificantDigits: 6 });
}

/** A ratio as a percentage: 0.001 is "0.1%". */
export function formatPercent(ratio: number, digits = 2): string {
  if (!Number.isFinite(ratio)) return "–";
  const pct = ratio * 100;
  return `${pct.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: 0 })}%`;
}

/** A pool fee in pips (millionths): 500 is "0.05%". */
export function formatFee(pips: number): string {
  return formatPercent(pips / 1_000_000, 4);
}

/** Parses what a user typed into a raw amount, or null if it isn't a valid amount for the token. */
export function parseAmount(input: string, decimals: number): bigint | null {
  const value = input.trim().replace(/,/g, "");
  if (!/^(\d+\.?\d*|\.\d+)$/.test(value)) return null;
  const frac = value.split(".")[1] ?? "";
  if (frac.length > decimals) return null;
  return parseUnits(value, decimals);
}

/** A unix time in seconds, as "3 min ago". */
export function timeAgo(seconds: number, now = Date.now() / 1000): string {
  const d = Math.max(0, Math.round(now - seconds));
  if (d < 60) return `${d}s ago`;
  if (d < 3600) return `${Math.floor(d / 60)} min ago`;
  if (d < 86_400) return `${Math.floor(d / 3600)} h ago`;
  return `${Math.floor(d / 86_400)} d ago`;
}

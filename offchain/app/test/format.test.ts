import { describe, expect, it } from "vitest";
import { formatAmount, formatFee, formatPercent, formatPrice, parseAmount, timeAgo } from "../src/lib/format";

describe("formatAmount", () => {
  it("rounds down, with fewer decimals for larger amounts", () => {
    expect(formatAmount(1_234_567_890n, 6)).toBe("1,234.56");
    expect(formatAmount(10n ** 18n, 18)).toBe("1");
    expect(formatAmount(1_234_567_890_000_000_000n, 18)).toBe("1.2345");
    expect(formatAmount(19_999n, 6)).toBe("0.01999");
    expect(formatAmount(521_145_700n, 6)).toBe("521.14");
    expect(formatAmount(123_456_789n, 18)).toBe("<0.00000001");
    expect(formatAmount(0n, 18)).toBe("0");
    expect(formatAmount(-1_500_000n, 6)).toBe("-1.5");
  });
});

describe("parseAmount", () => {
  it("accepts what a user types, within the token's decimals", () => {
    expect(parseAmount("1.5", 6)).toBe(1_500_000n);
    expect(parseAmount(".5", 6)).toBe(500_000n);
    expect(parseAmount("1,000", 6)).toBe(1_000_000_000n);
    expect(parseAmount(" 2 ", 18)).toBe(2n * 10n ** 18n);
  });

  it("rejects the rest", () => {
    expect(parseAmount("", 6)).toBeNull();
    expect(parseAmount("abc", 6)).toBeNull();
    expect(parseAmount("1.1234567", 6)).toBeNull();
    expect(parseAmount("-1", 6)).toBeNull();
    expect(parseAmount("1e5", 6)).toBeNull();
  });
});

describe("other formats", () => {
  it("formats prices, percentages, fees and times", () => {
    expect(formatPrice(2_996.4567)).toBe("2,996.46");
    expect(formatPrice(0.000123456789)).toBe("0.000123457");
    expect(formatPrice(Number.NaN)).toBe("–");
    expect(formatPercent(0.001)).toBe("0.1%");
    expect(formatFee(500)).toBe("0.05%");
    expect(timeAgo(1_000, 1_090)).toBe("1 min ago");
  });
});

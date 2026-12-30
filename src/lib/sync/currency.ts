import { roundUsd, toNumber } from "@/lib/sync/http";

const rateCache = new Map<string, number>();

export async function toUsd(
  amount: number,
  currency: string | null | undefined,
  onDate?: string,
): Promise<{ amountUsd: number; originalAmount: number; originalCurrency: string }> {
  const originalCurrency = (currency || "USD").toUpperCase();
  const originalAmount = roundUsd(amount);
  if (originalCurrency === "USD") {
    return { amountUsd: originalAmount, originalAmount, originalCurrency };
  }

  const cacheKey = `${originalCurrency}:${onDate ?? "latest"}`;
  let rate = rateCache.get(cacheKey);
  if (rate === undefined) {
    const datePath = onDate ? `/${onDate}` : "/latest";
    const url = `https://api.frankfurter.app${datePath}?from=${encodeURIComponent(originalCurrency)}&to=USD`;
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(
        `Unable to convert ${originalCurrency} to USD (HTTP ${response.status})`,
      );
    }
    const body = (await response.json()) as { rates?: { USD?: number } };
    const usd = toNumber(body.rates?.USD);
    if (usd === null) {
      throw new Error(`No USD conversion rate for ${originalCurrency}`);
    }
    rate = usd;
    rateCache.set(cacheKey, rate);
  }

  return {
    amountUsd: roundUsd(originalAmount * rate),
    originalAmount,
    originalCurrency,
  };
}

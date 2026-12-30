export function mapProcessor(raw: string | null | undefined): string {
  const value = (raw ?? "").toLowerCase();
  if (!value) return "other";
  if (
    value.includes("shopify_payments") ||
    value.includes("shopify payments") ||
    value === "shopify"
  ) {
    return "shopify_payments";
  }
  if (value.includes("paypal")) return "paypal";
  if (value.includes("convesio")) return "convesio";
  return "other";
}

export function mapShopifyGateways(gateways: string[] | null | undefined): string {
  const names = gateways ?? [];
  for (const name of names) {
    const mapped = mapProcessor(name);
    if (mapped !== "other") return mapped;
  }
  if (names.length === 0) return "shopify_payments";
  return mapProcessor(names[0]);
}

export const REPORTING_TIMEZONE = "America/Los_Angeles";
export const REPORTING_CURRENCY = "USD";
export const RATE_CONVENTION =
  "Event date · America/Los_Angeles · USD · Dollar % primary / Count % secondary";

export const REFUND_RATE_TARGET = 8;
export const DISPUTE_RATE_TARGET = 1;
export const FRT_TARGET_SECONDS = 4 * 60 * 60;

export const PROCESSORS = ["shopify_payments", "paypal", "convesio"] as const;
export type ProcessorId = (typeof PROCESSORS)[number];

export const PROCESSOR_LABELS: Record<ProcessorId, string> = {
  shopify_payments: "Shopify Payments",
  paypal: "PayPal",
  convesio: "Convesio",
};

export const SYNC_SOURCES = [
  "shopify_orders",
  "shopify_payments_disputes",
  "paypal",
  "convesio",
  "commslayer",
  "checkoutchamp",
  "loop",
] as const;
export type SyncSource = (typeof SYNC_SOURCES)[number];

export const SYNC_SOURCE_LABELS: Record<SyncSource, string> = {
  shopify_orders: "Shopify Orders",
  shopify_payments_disputes: "Shopify Payments Disputes",
  paypal: "PayPal",
  convesio: "Convesio",
  commslayer: "Commslayer",
  checkoutchamp: "CheckoutChamp",
  loop: "Loop",
};

export const SUBSCRIPTION_PLATFORMS = [
  "all",
  "checkoutchamp",
  "loop",
  "shopify",
] as const;
export type SubscriptionPlatform = (typeof SUBSCRIPTION_PLATFORMS)[number];

export const WNW_REASONS = [
  "Product Not Received",
  "Delay-Related",
  "Fulfillment Issues",
  "Defective or Damaged",
  "Not Satisfied",
  "Unwanted",
  "Subscription Issues",
  "Tech/System Issues",
  "Order/Support Experience",
  "External Triggers",
  "Fraud / Unrecognized",
  "Duplicate / Processing Error",
  "Uncategorised",
] as const;
export type WnwReason = (typeof WNW_REASONS)[number];

export const STALE_AFTER_HOURS = 36;

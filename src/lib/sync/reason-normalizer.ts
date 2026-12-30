import type { WnwReason } from "@/lib/constants";

const UNCATEGORISED: WnwReason = "Uncategorised";

const EXACT_CODES: Record<string, WnwReason> = {
  // Shopify Payments / card-network style codes
  product_not_received: "Product Not Received",
  merchandise_or_service_not_received: "Product Not Received",
  not_received: "Product Not Received",
  product_unacceptable: "Defective or Damaged",
  merchandise_or_service_not_as_described: "Not Satisfied",
  not_as_described: "Not Satisfied",
  defective: "Defective or Damaged",
  damaged: "Defective or Damaged",
  fraudulent: "Fraud / Unrecognized",
  fraud: "Fraud / Unrecognized",
  unrecognized: "Fraud / Unrecognized",
  unrecognised: "Fraud / Unrecognized",
  unauthorized: "Fraud / Unrecognized",
  unauthorised: "Fraud / Unrecognized",
  duplicate: "Duplicate / Processing Error",
  duplicate_processing: "Duplicate / Processing Error",
  duplicate_transaction: "Duplicate / Processing Error",
  credit_not_processed: "Duplicate / Processing Error",
  incorrect_amount: "Duplicate / Processing Error",
  payment_by_other_means: "Duplicate / Processing Error",
  subscription_canceled: "Subscription Issues",
  subscription_cancelled: "Subscription Issues",
  canceled_recurring_billing: "Subscription Issues",
  cancelled_recurring_billing: "Subscription Issues",
  canceled_recurring_transaction: "Subscription Issues",

  // PayPal dispute reasons
  merchandise_or_service_not_received_paypal: "Product Not Received",
};

const KEYWORD_RULES: Array<{ reason: WnwReason; patterns: RegExp[] }> = [
  {
    reason: "Product Not Received",
    patterns: [
      /\bnot received\b/,
      /\bnever (arrived|received|delivered)\b/,
      /\bitem not received\b/,
      /\bpackage not received\b/,
      /\bdid not (arrive|receive)\b/,
      /\bmissing package\b/,
      /\blost in transit\b/,
    ],
  },
  {
    reason: "Delay-Related",
    patterns: [
      /\bdelay(ed)?\b/,
      /\blate delivery\b/,
      /\bshipping delay\b/,
      /\btook too long\b/,
      /\barrived late\b/,
    ],
  },
  {
    reason: "Fulfillment Issues",
    patterns: [
      /\bwrong (item|product|order)\b/,
      /\bmissing (item|product)\b/,
      /\bincomplete order\b/,
      /\bpartial(ly)? (shipped|fulfilled)\b/,
      /\bfulfillment\b/,
      /\bfulfilment\b/,
    ],
  },
  {
    reason: "Defective or Damaged",
    patterns: [
      /\bdefect/,
      /\bdamaged\b/,
      /\bbroken\b/,
      /\bfaulty\b/,
      /\bdoes not work\b/,
      /\bdoesn't work\b/,
      /\bquality issue\b/,
    ],
  },
  {
    reason: "Not Satisfied",
    patterns: [
      /\bnot satisfied\b/,
      /\bdissatisf/,
      /\bnot as described\b/,
      /\bnot as expected\b/,
      /\bdidn'?t like\b/,
      /\bchanged mind\b/,
      /\bquality\b/,
    ],
  },
  {
    reason: "Unwanted",
    patterns: [
      /\bunwanted\b/,
      /\bno longer (need|want)\b/,
      /\bordered by mistake\b/,
      /\baccidental order\b/,
      /\bdo not want\b/,
      /\bdon'?t want\b/,
    ],
  },
  {
    reason: "Subscription Issues",
    patterns: [
      /\bsubscription\b/,
      /\brecurring\b/,
      /\bcancel(led|ed)? (my )?sub/,
      /\bunsubscribe\b/,
      /\bauto[- ]?renew/,
      /\bbilling cycle\b/,
    ],
  },
  {
    reason: "Tech/System Issues",
    patterns: [
      /\btech(nical)?\b/,
      /\bsystem (error|issue)\b/,
      /\bwebsite\b/,
      /\bapp (crash|bug|issue)\b/,
      /\bcheckout (error|issue)\b/,
      /\blogin\b/,
    ],
  },
  {
    reason: "Order/Support Experience",
    patterns: [
      /\bcustomer service\b/,
      /\bsupport experience\b/,
      /\brude\b/,
      /\bno response\b/,
      /\bpoor service\b/,
      /\border experience\b/,
    ],
  },
  {
    reason: "External Triggers",
    patterns: [
      /\bethoca\b/,
      /\brdr\b/,
      /\bverifi\b/,
      /\bchargeback alert\b/,
      /\bpre[- ]?dispute\b/,
      /\bbank request\b/,
    ],
  },
  {
    reason: "Fraud / Unrecognized",
    patterns: [
      /\bfraud/,
      /\bunauthori[sz]ed\b/,
      /\bunrecogni[sz]ed\b/,
      /\bdidn'?t (make|place) (this|the) (purchase|order)\b/,
      /\bstolen card\b/,
    ],
  },
  {
    reason: "Duplicate / Processing Error",
    patterns: [
      /\bduplicate\b/,
      /\bcharged twice\b/,
      /\bdouble charge\b/,
      /\bincorrect amount\b/,
      /\bprocessing error\b/,
      /\bcredit not processed\b/,
      /\brefund not processed\b/,
    ],
  },
];

function normalizeKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/['"]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export function normalizeReason(
  rawReason: string | null | undefined,
  reasonCode?: string | null,
): WnwReason {
  const code = reasonCode?.trim() ?? "";
  const raw = rawReason?.trim() ?? "";

  if (!code && !raw) {
    return UNCATEGORISED;
  }

  if (code) {
    const mapped = EXACT_CODES[normalizeKey(code)];
    if (mapped) return mapped;
  }

  if (raw) {
    const mapped = EXACT_CODES[normalizeKey(raw)];
    if (mapped) return mapped;
  }

  const haystack = `${code} ${raw}`.toLowerCase();
  if (!haystack.trim()) {
    return UNCATEGORISED;
  }

  for (const rule of KEYWORD_RULES) {
    if (rule.patterns.some((pattern) => pattern.test(haystack))) {
      return rule.reason;
    }
  }

  return UNCATEGORISED;
}

export function preserveRawReason(
  rawReason: string | null | undefined,
): string | null {
  const trimmed = rawReason?.trim();
  return trimmed ? trimmed : null;
}

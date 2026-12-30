import { SYNC_SOURCES, type SyncSource } from "@/lib/constants";
import { hasSupabaseConfig } from "@/lib/supabase/server";
import { syncCheckoutChamp } from "@/lib/sync/checkoutchamp";
import { syncCommslayer } from "@/lib/sync/commslayer";
import { syncConvesio } from "@/lib/sync/convesio";
import { syncLoop } from "@/lib/sync/loop";
import { syncPaypal } from "@/lib/sync/paypal";
import { syncShopifyOrders, syncShopifyPaymentsDisputes } from "@/lib/sync/shopify";
import type { SyncResult } from "@/lib/sync/types";

export async function runSync(source?: string | null): Promise<{
  results: SyncResult[];
}> {
  if (!hasSupabaseConfig()) {
    throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required to sync");
  }

  const requested = normalizeSource(source);
  const jobs = requested ? [requested] : [...SYNC_SOURCES];
  const settled = await Promise.allSettled(jobs.map((job) => runOne(job)));
  const results: SyncResult[] = [];

  settled.forEach((item, index) => {
    const job = jobs[index];
    if (item.status === "fulfilled") {
      results.push(...item.value);
      return;
    }
    results.push({
      source: job,
      accountLabel: "default",
      status: "error",
      recordsUpserted: 0,
      errorDetail:
        item.reason instanceof Error ? item.reason.message : String(item.reason),
    });
  });

  return { results };
}

async function runOne(source: SyncSource): Promise<SyncResult[]> {
  switch (source) {
    case "shopify_orders":
      return [await syncShopifyOrders()];
    case "shopify_payments_disputes":
      return [await syncShopifyPaymentsDisputes()];
    case "paypal":
      return syncPaypal();
    case "convesio":
      return [await syncConvesio()];
    case "commslayer":
      return [await syncCommslayer()];
    case "checkoutchamp":
      return [await syncCheckoutChamp()];
    case "loop":
      return [await syncLoop()];
    default:
      throw new Error(`Unknown sync source: ${source}`);
  }
}

function normalizeSource(source?: string | null): SyncSource | null {
  if (!source) return null;
  if ((SYNC_SOURCES as readonly string[]).includes(source)) {
    return source as SyncSource;
  }
  throw new Error(
    `Unknown source '${source}'. Expected one of: ${SYNC_SOURCES.join(", ")}`,
  );
}

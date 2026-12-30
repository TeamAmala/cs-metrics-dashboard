import { buildDashboard } from "@/lib/metrics/dashboard";
import { hasSupabaseConfig } from "@/lib/supabase/server";

export const maxDuration = 60;

export async function GET(request: Request) {
  if (!hasSupabaseConfig()) {
    return Response.json(
      {
        error:
          "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured on the server.",
      },
      { status: 500 },
    );
  }

  try {
    const url = new URL(request.url);
    const payload = await buildDashboard({
      preset: url.searchParams.get("preset"),
      start: url.searchParams.get("start"),
      end: url.searchParams.get("end"),
      processor: url.searchParams.get("processor"),
      platform: url.searchParams.get("platform"),
    });
    return Response.json(payload);
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Dashboard query failed" },
      { status: 400 },
    );
  }
}

import { assertCronSecret } from "@/lib/auth";
import { runSync } from "@/lib/sync/runner";

export const maxDuration = 300;

export async function POST(request: Request) {
  const unauthorized = assertCronSecret(request);
  if (unauthorized) return unauthorized;
  try {
    const url = new URL(request.url);
    const result = await runSync(url.searchParams.get("source"));
    return Response.json(result);
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Sync failed" },
      { status: 500 },
    );
  }
}

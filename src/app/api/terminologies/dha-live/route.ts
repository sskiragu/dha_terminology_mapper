import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type DhaConcept = { system: string; code: string; display: string };

function failure(error: string, status = 502) {
  return NextResponse.json({ error }, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

// Deliberately read-only. This route never accesses the Care2000 or mapper databases.
// Only the validated Regenstrief / LOINC source is enabled for this first UAT stage.
export async function GET(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) return failure("Unauthorized", 401);
  if (!hasPermission(user, "terminology.search")) return failure("Forbidden", 403);

  if (process.env.DHA_TS_ENABLED !== "true") {
    return failure("DHA live terminology search is disabled.", 404);
  }

  const q = (req.nextUrl.searchParams.get("q") || "").trim();
  if (q.length < 2 || q.length > 100) {
    return failure("Search must contain 2 to 100 characters.", 400);
  }

  const clientId = process.env.DHA_TS_CLIENT_ID;
  const clientSecret = process.env.DHA_TS_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return failure("DHA Terminology Service credentials have not been configured.");
  }

  const base = (process.env.DHA_TS_BASE_URL ||
    "https://ilm-dev.dha.go.ke/uat-middleware/api/v1").replace(/\/+$/, "") + "/";

  try {
    // Prevent an accidental insecure transport for client credentials.
    if (new URL(base).protocol !== "https:") {
      return failure("DHA Terminology Service requires an HTTPS base URL.");
    }

    const tokenRes = await fetch(new URL("tenants/token", base), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret }),
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    if (!tokenRes.ok) {
      return failure(`DHA authentication failed (HTTP ${tokenRes.status}).`);
    }

    const auth = (await tokenRes.json()) as { access_token?: unknown };
    if (typeof auth.access_token !== "string" || !auth.access_token) {
      return failure("DHA did not return an access token.");
    }

    const url = new URL("clinical/concepts", base);
    url.searchParams.set("owner", "Regenstrief");
    url.searchParams.set("source", "LOINC");
    url.searchParams.set("search", q);
    url.searchParams.set("limit", "10");
    url.searchParams.set("offset", "0");

    const conceptsRes = await fetch(url, {
      headers: { Authorization: `Bearer ${auth.access_token}`, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    if (!conceptsRes.ok) {
      return failure(`DHA terminology search failed (HTTP ${conceptsRes.status}).`);
    }

    const data = (await conceptsRes.json()) as { results?: unknown };
    if (!Array.isArray(data?.results)) {
      return failure("DHA returned an unexpected concepts response.");
    }

    const results: DhaConcept[] = data.results
      .filter((v): v is Record<string, unknown> => v !== null && typeof v === "object")
      .filter(v => typeof v.code === "string" && typeof v.display === "string" &&
        typeof v.system === "string")
      .map(v => ({ system: String(v.system), code: String(v.code), display: String(v.display) }));

    return NextResponse.json(
      { results, returned: results.length, readOnly: true, source: "DHA UAT / Regenstrief / LOINC" },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    // Never return credentials, access tokens, or verbose upstream error bodies.
    return failure("Could not complete the DHA terminology request. Check network or service availability.");
  }
}

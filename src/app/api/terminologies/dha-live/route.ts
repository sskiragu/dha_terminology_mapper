import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { lookupOracleTerminologyCodes } from "@/lib/reporting";
import { KPS_RADIOLOGY_CODE_SET } from "@/lib/kpsRadiology";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type DhaConcept = { system: string; code: string; display: string };
type MatchedConcept = DhaConcept & {
  termId: number | null;
  matchStatus: "MATCHED" | "NOT_IN_ORACLE" | "DUPLICATE_LOCAL";
  localDisplay: string | null;
};

function failure(error: string, status = 502) {
  return NextResponse.json({ error }, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

// Deliberately read-only: DHA LOINC/HPT search, with optional KPS imaging code quick-picks.
// No changes to local Oracle terminology, mapping or approval records.
export async function GET(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) return failure("Unauthorized", 401);
  if (!hasPermission(user, "terminology.search")) return failure("Forbidden", 403);

  if (process.env.DHA_TS_ENABLED !== "true") {
    return failure("DHA live terminology search is disabled.", 404);
  }

  const system = (req.nextUrl.searchParams.get("system") || "LOINC").toUpperCase();
  if (system !== "LOINC" && system !== "HPT" && system !== "RADIOLOGY") {
    return failure("Only LOINC, HPT and KPS Radiology live search are supported.", 400);
  }
  const oracleSystem: "LOINC" | "HPT" = system === "HPT" ? "HPT" : "LOINC";
  const source = system === "HPT"
    ? { owner: "MOH-PPB", code: "HPT" }
    : { owner: "Regenstrief", code: "LOINC" };
  const q = (req.nextUrl.searchParams.get("q") || "").trim();
  if (q.length < 2 || q.length > 100) {
    return failure("Search must contain 2 to 100 characters.", 400);
  }
  // Radiology accepts normal read-only LOINC text/code search. If the user
  // selects an official KPS code, require an exact returned code match.
  // Broader DHA results are not automatically asserted to be imaging studies.
  const exactKpsCode = system === "RADIOLOGY" && KPS_RADIOLOGY_CODE_SET.has(q);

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
    url.searchParams.set("owner", source.owner);
    url.searchParams.set("source", source.code);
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
      .map(v => ({ system: String(v.system), code: String(v.code), display: String(v.display) }))
      // Do not represent unrelated upstream sources as LOINC. Exact KPS code
      // lookups must not display loosely matching results as a selected code.
      .filter(v => system !== "RADIOLOGY" || (
        /\/orgs\/Regenstrief\/sources\/LOINC\/?$/.test(v.system) &&
        (!exactKpsCode || v.code === q)
      ));

    // Only an exact code within the same source system can resolve to a local TERM_ID.
    // Do not silently classify results as NOT FOUND if Oracle is unavailable.
    let localMatches: Array<{ code: string; termId: number; display: string }>;
    try {
      const local = results.length
        ? await lookupOracleTerminologyCodes(oracleSystem, [...new Set(results.map(x => x.code))])
        : { matches: [] };
      localMatches = local.matches;
      if (!Array.isArray(localMatches)) throw new Error("Invalid Oracle lookup response");
    } catch {
      return failure(
        "DHA search passed, but local Oracle matching is unavailable. Restart or check the reporting service."
      );
    }

    const byCode = new Map<string, Array<{ termId: number; display: string }>>();
    for (const local of localMatches) {
      if (typeof local.code !== "string" || !Number.isSafeInteger(local.termId)) continue;
      const entries = byCode.get(local.code) || [];
      entries.push({ termId: local.termId, display: local.display });
      byCode.set(local.code, entries);
    }

    const reconciled: MatchedConcept[] = results.map(concept => {
      const matches = byCode.get(concept.code) || [];
      const uniqueTermIds = [...new Set(matches.map(x => x.termId))];
      if (uniqueTermIds.length > 1) {
        return { ...concept, termId: null, matchStatus: "DUPLICATE_LOCAL", localDisplay: null };
      }
      if (uniqueTermIds.length === 1) {
        return {
          ...concept,
          termId: uniqueTermIds[0],
          matchStatus: "MATCHED",
          localDisplay: matches[0].display,
        };
      }
      return { ...concept, termId: null, matchStatus: "NOT_IN_ORACLE", localDisplay: null };
    });

    return NextResponse.json(
      {
        results: reconciled,
        returned: reconciled.length,
        readOnly: true,
        system,
        source: `DHA UAT / ${source.owner} / ${source.code}` +
          (system === "RADIOLOGY" && exactKpsCode ? " / KPS Radiology exact code" : ""),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    // Never return credentials, access tokens, or verbose upstream error bodies.
    return failure("Could not complete the DHA terminology request. Check network or service availability.");
  }
}

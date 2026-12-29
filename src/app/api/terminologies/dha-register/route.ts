import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { audit } from "@/lib/audit";
import { registerOracleLiveConcept } from "@/lib/reporting";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  scope: z.enum(["LOINC", "HPT", "RADIOLOGY"]),
  code: z.string().trim().min(3).max(100),
  attested: z.literal(true),
});

function failure(error: string, status = 400) {
  return NextResponse.json({ error }, {
    status, headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) return failure("Unauthorized.", 401);
  if (!hasPermission(user, "terminology.register")) {
    return failure("Live terminology registration permission required.", 403);
  }
  const origin = req.headers.get("origin");
  if (!origin || origin !== req.nextUrl.origin) {
    return failure("Registration requires a same-origin browser request.", 403);
  }
  if (process.env.DHA_TS_ENABLED !== "true") {
    return failure("DHA live terminology is disabled.", 404);
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return failure("Provide a valid code and confirm source/status review.");
  }
  const { scope, code } = parsed.data;
  const system = scope === "HPT" ? "HPT" : "LOINC";
  if (system === "LOINC" ? !/^\d{1,7}-\d$/.test(code) :
      !/^[A-Z]{2}\d+(?:-\d+)?$/.test(code)) {
    return failure("Only valid LOINC or HPT codes may be registered. LOINC Parts are excluded.");
  }
  const source = system === "HPT"
    ? { owner: "MOH-PPB", code: "HPT", uri: "https://ilm-dev.dha.go.ke/ocl/orgs/MOH-PPB/sources/HPT/" }
    : { owner: "Regenstrief", code: "LOINC", uri: "https://ilm-dev.dha.go.ke/ocl/orgs/Regenstrief/sources/LOINC/" };
  const clientId = process.env.DHA_TS_CLIENT_ID;
  const clientSecret = process.env.DHA_TS_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return failure("DHA credentials not configured.", 503);
  }

  const base = (process.env.DHA_TS_BASE_URL ||
    "https://ilm-dev.dha.go.ke/uat-middleware/api/v1").replace(/\/+$/, "") + "/";

  try {
    if (new URL(base).protocol !== "https:") {
      return failure("DHA terminology credentials require HTTPS.", 503);
    }
    // Re-verify independently at the source; never trust a browser display.
    const tokenResult = await fetch(new URL("tenants/token", base), {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret }),
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    if (!tokenResult.ok) return failure("DHA authentication failed.", 502);
    const tokenData = (await tokenResult.json()) as { access_token?: unknown };
    if (typeof tokenData.access_token !== "string" || !tokenData.access_token) {
      return failure("No DHA access token returned.", 502);
    }
    const url = new URL("clinical/concepts", base);
    url.searchParams.set("owner", source.owner);
    url.searchParams.set("source", source.code);
    url.searchParams.set("search", code);
    url.searchParams.set("limit", "20");
    url.searchParams.set("offset", "0");

    const found = await fetch(url, {
      headers: {
        authorization: "Bearer " + tokenData.access_token,
        accept: "application/json",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    if (!found.ok) return failure("DHA verification request failed.", 502);
    const data = (await found.json()) as { results?: unknown };
    if (!Array.isArray(data?.results)) return failure("Unexpected DHA response.", 502);
    const exact = data.results.filter((v): v is Record<string, unknown> =>
      v !== null && typeof v === "object" &&
      v.code === code && typeof v.system === "string" &&
      v.system.replace(/\/+$/, "") === source.uri.replace(/\/+$/, "") &&
      typeof v.display === "string" && v.display.trim().length > 0
    );
    if (exact.length !== 1) {
      return failure("Exact source/code verification was not unique. No registration.", 409);
    }
    const concept = exact[0];
    const status = typeof concept.status === "string" ? concept.status.toLowerCase() : "";
    if (concept.retired === true || concept.active === false ||
        ["inactive", "retired", "deprecated", "withdrawn"].includes(status)) {
      return failure("DHA marks this concept inactive or retired. No registration.", 409);
    }
    const display = String(concept.display).trim();
    if (display.length > 500) return failure("Description too long for Oracle.", 409);

    const registered = await registerOracleLiveConcept({
      system, code, display, sourceUrl: source.uri, actor: user.username,
    });

    try {
      await audit(
        registered.created ? "DHA_LIVE_CONCEPT_REGISTERED" : "DHA_LIVE_CONCEPT_REUSED",
        user.id,
        {
          system, code, termId: registered.termId,
          display: registered.display, source: source.uri,
          scope, userAttestedActive: true,
        }
      );
    } catch (e) {
      console.error("Secondary registration audit failed; Oracle provenance retained.", e);
    }
    return NextResponse.json(registered, {
      status: registered.created ? 201 : 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("DHA registration failed.", error instanceof Error ? error.message : error);
    return failure(
      "Could not verify/register this concept; search again before retrying.",
      502
    );
  }
}

import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/auth";
import { hasPermission, canDepartment } from "@/lib/permissions";
import { audit } from "@/lib/audit";
import {
  getOracleMapping,
  previewOracleAppliedReset,
  resetOracleAppliedMapping,
} from "@/lib/reporting";

type Ctx = { params: Promise<{ id: string }> };
const resetSchema = z.object({
  reason: z.string().trim().min(10).max(1000),
  confirmation: z.string().trim().min(1).max(150),
});

function errorResponse(e: unknown, fallback: string) {
  const message = e instanceof Error ? e.message : fallback;
  const status = /not found/i.test(message) ? 404 :
    /permission|department/i.test(message) ? 403 :
    /snapshot|reset|changed|APPLIED|conflict|unavailable|ORA-00942/i.test(message) ? 409 : 502;
  return NextResponse.json({ error: message }, { status });
}

export async function GET(_req: Request, ctx: Ctx) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!hasPermission(user, "mapping.reset")) {
    return NextResponse.json({ error: "Reset permission required" }, { status: 403 });
  }

  const { id } = await ctx.params;
  try {
    const mapping = await getOracleMapping(id);
    if (!mapping) return NextResponse.json({ error: "Mapping not found" }, { status: 404 });
    if (!canDepartment(user, mapping.department as any)) {
      return NextResponse.json({ error: "Wrong department" }, { status: 403 });
    }
    return NextResponse.json(await previewOracleAppliedReset(id), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (e) {
    return errorResponse(e, "Could not preview Care reset");
  }
}

export async function POST(req: Request, ctx: Ctx) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!hasPermission(user, "mapping.reset")) {
    return NextResponse.json({ error: "Reset permission required" }, { status: 403 });
  }
  const parsed = resetSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({
      error: "Enter a reason of 10–1000 characters and the exact confirmation phrase."
    }, { status: 400 });
  }
  const { id } = await ctx.params;
  try {
    const mapping = await getOracleMapping(id);
    if (!mapping) return NextResponse.json({ error: "Mapping not found" }, { status: 404 });
    if (!canDepartment(user, mapping.department as any)) {
      return NextResponse.json({ error: "Wrong department" }, { status: 403 });
    }
    if (mapping.status !== "APPLIED") {
      return NextResponse.json({ error: "Only applied mappings can be reset" }, { status: 409 });
    }
    if (parsed.data.confirmation !== `RESET ${mapping.careCode}`) {
      return NextResponse.json({
        error: `Confirmation must be exactly RESET ${mapping.careCode}`
      }, { status: 400 });
    }

    const row = await resetOracleAppliedMapping(id, {
      reason: parsed.data.reason,
      actor: { username: user.username, displayName: user.displayName },
    });

    // Oracle itself retains the authoritative apply/undo history atomically.
    // If the ancillary PostgreSQL UI audit is unavailable, do not report a
    // false failure after Oracle has already committed the reset.
    try {
      await audit("MAPPING_APPLY_RESET", user.id, {
        mappingId: id,
        department: row.department,
        careCode: row.careCode,
        termId: row.termId,
        rowsRestored: row.restoredRows,
        reason: parsed.data.reason,
      });
    } catch (auditError) {
      console.error("Ancillary mapping reset audit failed; Oracle history committed.", auditError);
    }

    return NextResponse.json(row);
  } catch (e) {
    return errorResponse(e, "Care reset failed");
  }
}

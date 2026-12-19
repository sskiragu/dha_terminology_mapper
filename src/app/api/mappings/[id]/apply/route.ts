import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { audit } from "@/lib/audit";
import { applyOracleMapping, getOracleMapping } from "@/lib/reporting";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(_req: Request, ctx: Ctx) {
  const u = await getSessionUser();
  if (!u) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!hasPermission(u, "mapping.apply")) {
    return NextResponse.json({ error: "Care write-back permission required" }, { status: 403 });
  }

  const { id } = await ctx.params;

  try {
    const current = await getOracleMapping(id);
    if (current.status !== "APPROVED") {
      return NextResponse.json({ error: "Only approved mappings can be applied" }, { status: 409 });
    }

    const row = await applyOracleMapping(id, {
      username: u.username,
      displayName: u.displayName,
    });

    await audit("MAPPING_APPLIED", u.id, {
      mappingId: id,
      department: row.department,
      careCode: row.careCode,
      termId: row.termId,
      targetTable: row.targetTable,
      targetKeyColumn: row.targetKeyColumn,
    });

    return NextResponse.json(row);
  } catch (e) {
    const message = e instanceof Error ? e.message : "Apply failed";
    const status =
      message.includes("not found") ? 404 :
      message.includes("permission") ? 403 :
      message.includes("approved") || message.includes("conflict") ||
      message.includes("already has") || message.includes("exactly one") ? 409 : 502;
    return NextResponse.json({ error: message }, { status });
  }
}

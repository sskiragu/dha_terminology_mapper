import { NextResponse } from "next/server";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { getSessionUser } from "@/lib/auth";
import { canDepartment, hasPermission } from "@/lib/permissions";
import { correctOracleMapping, getOracleMapping } from "@/lib/reporting";

type Ctx = { params: Promise<{ id: string }> };

const schema = z.object({
  termId: z.number().int().positive(),
});

export async function POST(req: Request, ctx: Ctx) {
  const u = await getSessionUser();
  if (!u) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!hasPermission(u, "mapping.create")) {
    return NextResponse.json({ error: "Mapping permission required" }, { status: 403 });
  }

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "A valid replacement TERM_ID is required" }, { status: 400 });
  }

  const { id } = await ctx.params;

  try {
    const current = await getOracleMapping(id);
    if (!canDepartment(u, current.department as any)) {
      return NextResponse.json({ error: "Wrong department" }, { status: 403 });
    }
    if (current.status !== "RETURNED") {
      return NextResponse.json({ error: "Only returned mappings can be corrected" }, { status: 409 });
    }

    const row = await correctOracleMapping(id, {
      termId: parsed.data.termId,
      actor: { username: u.username, displayName: u.displayName },
    });

    await audit("MAPPING_CORRECTED", u.id, {
      mappingId: id,
      department: row.department,
      careCode: row.careCode,
      previousTermId: row.previousTermId,
      newTermId: row.termId,
    });

    return NextResponse.json(row);
  } catch (e) {
    const message = e instanceof Error ? e.message : "Mapping correction failed";
    const status =
      message.includes("not found") ? 404 :
      message.includes("department") ? 403 :
      message.includes("must use") ? 400 :
      message.includes("returned") || message.includes("already exists") ||
      message.includes("inactive") || message.includes("state changed") ? 409 : 502;
    return NextResponse.json({ error: message }, { status });
  }
}

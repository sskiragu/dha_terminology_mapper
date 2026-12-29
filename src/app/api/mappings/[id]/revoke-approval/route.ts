import { NextResponse } from "next/server";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { getSessionUser } from "@/lib/auth";
import { canDepartment, hasPermission } from "@/lib/permissions";
import { getOracleMapping, revokeOracleApproval } from "@/lib/reporting";

type Ctx = { params: Promise<{ id: string }> };

const schema = z.object({
  reason: z.string().trim().min(3).max(1000),
});

export async function POST(req: Request, ctx: Ctx) {
  const u = await getSessionUser();
  if (!u) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!hasPermission(u, "mapping.review")) {
    return NextResponse.json({ error: "Department-head approval permission required" }, { status: 403 });
  }

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "A correction reason of at least 3 characters is required" }, { status: 400 });
  }

  const { id } = await ctx.params;

  try {
    const current = await getOracleMapping(id);
    if (!canDepartment(u, current.department as any)) {
      return NextResponse.json({ error: "Wrong department" }, { status: 403 });
    }
    if (current.status !== "APPROVED") {
      return NextResponse.json({ error: "Only approved mappings can be returned for correction" }, { status: 409 });
    }

    const row = await revokeOracleApproval(id, {
      reason: parsed.data.reason,
      actor: { username: u.username, displayName: u.displayName },
    });

    await audit("MAPPING_APPROVAL_REVOKED", u.id, {
      mappingId: id,
      department: row.department,
      careCode: row.careCode,
      termId: row.termId,
      reason: parsed.data.reason,
    });

    return NextResponse.json(row);
  } catch (e) {
    const message = e instanceof Error ? e.message : "Approval revocation failed";
    const status =
      message.includes("not found") ? 404 :
      message.includes("department") ? 403 :
      message.includes("approved") || message.includes("state changed") ? 409 : 502;
    return NextResponse.json({ error: message }, { status });
  }
}

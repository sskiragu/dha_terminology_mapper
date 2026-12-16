import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/auth";
import { canDepartment, hasPermission } from "@/lib/permissions";
import { audit } from "@/lib/audit";
import { getOracleMapping, reviewOracleMapping } from "@/lib/reporting";

type Ctx = { params: Promise<{ id: string }> };
const schema = z.object({
  decision: z.enum(["APPROVE", "RETURN"]),
  comment: z.string().max(1000).optional().default(""),
});

export async function POST(req: Request, ctx: Ctx) {
  const u = await getSessionUser();
  if (!u) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!hasPermission(u, "mapping.review")) {
    return NextResponse.json({ error: "Department-head approval required" }, { status: 403 });
  }

  const { id } = await ctx.params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid review" }, { status: 400 });

  try {
    const current = await getOracleMapping(id);
    if (!canDepartment(u, current.department as any)) {
      return NextResponse.json({ error: "Wrong department" }, { status: 403 });
    }

    const row = await reviewOracleMapping(id, {
      decision: parsed.data.decision,
      comment: parsed.data.comment,
      actor: { username: u.username, displayName: u.displayName },
    });

    await audit(
      parsed.data.decision === "APPROVE" ? "MAPPING_APPROVED" : "MAPPING_RETURNED",
      u.id,
      { mappingId: id, comment: parsed.data.comment, termId: row.termId }
    );
    return NextResponse.json(row);
  } catch (e) {
    const message = e instanceof Error ? e.message : "Review failed";
    const status = message.includes("cannot approve") ? 403 : 409;
    return NextResponse.json({ error: message }, { status });
  }
}

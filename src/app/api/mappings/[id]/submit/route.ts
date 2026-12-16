import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { canDepartment, hasPermission } from "@/lib/permissions";
import { audit } from "@/lib/audit";
import { getOracleMapping, submitOracleMapping } from "@/lib/reporting";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(_req: Request, ctx: Ctx) {
  const u = await getSessionUser();
  if (!u) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!hasPermission(u, "mapping.submit")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await ctx.params;

  try {
    const current = await getOracleMapping(id);
    if (!canDepartment(u, current.department as any)) {
      return NextResponse.json({ error: "Wrong department" }, { status: 403 });
    }

    const row = await submitOracleMapping(id, {
      username: u.username,
      displayName: u.displayName,
    });
    await audit("MAPPING_SUBMITTED", u.id, { mappingId: id });
    return NextResponse.json(row);
  } catch (e) {
    const message = e instanceof Error ? e.message : "Submit failed";
    return NextResponse.json({ error: message }, { status: 409 });
  }
}

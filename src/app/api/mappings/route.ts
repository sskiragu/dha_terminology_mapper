import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { Department } from "@prisma/client";
import { getSessionUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { canDepartment, hasPermission } from "@/lib/permissions";
import { createOracleMapping, listOracleMappings } from "@/lib/reporting";

const createSchema = z.object({
  department: z.nativeEnum(Department),
  careCode: z.string().min(1).max(100),
  termId: z.number().int().positive(),
});

export async function GET(req: NextRequest) {
  const u = await getSessionUser();
  if (!u) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!hasPermission(u, "mapping.view")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const sp = req.nextUrl.searchParams;
  const rawStatus = sp.get("status")?.toUpperCase() || null;
  const allowedStatuses = new Set(["DRAFT", "SUBMITTED", "APPROVED", "RETURNED", "APPLIED", "CANCELLED", "FAILED"]);
  const status = rawStatus && allowedStatuses.has(rawStatus) ? rawStatus : null;

  const rawDep = sp.get("department");
  const requestedDep =
    rawDep && Object.values(Department).includes(rawDep as Department) ? rawDep : null;

  const department = u.role === "ADMIN" ? requestedDep : u.department;

  try {
    return NextResponse.json(
      await listOracleMappings({ department, status, limit: 1000 })
    );
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Mapping query failed" },
      { status: 502 }
    );
  }
}

export async function POST(req: NextRequest) {
  const u = await getSessionUser();
  if (!u) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!hasPermission(u, "mapping.create")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid mapping data", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const d = parsed.data;
  if (!canDepartment(u, d.department)) {
    return NextResponse.json({ error: "Wrong department" }, { status: 403 });
  }

  try {
    const row = await createOracleMapping({
      siteCode: process.env.SITE_CODE || "MOMBASA",
      department: d.department,
      careCode: d.careCode,
      termId: d.termId,
      actor: { username: u.username, displayName: u.displayName },
    });

    await audit("MAPPING_CREATED", u.id, {
      mappingId: row.id,
      careCode: d.careCode,
      termId: d.termId,
      standardSystem: row.standardSystem,
      standardCode: row.standardCode,
    });

    return NextResponse.json(row, { status: 201 });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Mapping failed";
    const status =
      message.includes("already") || message.includes("inactive") ? 409 :
      message.includes("must use") ? 400 :
      message.includes("not found") ? 404 : 502;
    return NextResponse.json({ error: message }, { status });
  }
}

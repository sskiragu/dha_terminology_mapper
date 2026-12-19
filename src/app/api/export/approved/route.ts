import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { listOracleMappings } from "@/lib/reporting";

function csv(v: unknown) {
  const s = String(v ?? "");
  return `"${s.replaceAll('"', '""')}"`;
}

export async function GET() {
  const u = await getSessionUser();
  if (!u) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!hasPermission(u, "mapping.export")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const department = u.role === "ADMIN" ? null : u.department;
  const [approved, applied] = await Promise.all([
    listOracleMappings({ status: "APPROVED", department, limit: 5000 }),
    listOracleMappings({ status: "APPLIED", department, limit: 5000 }),
  ]);
  const rows = [...approved, ...applied].sort((a, b) => Number(b.id) - Number(a.id));

  const header = [
    "site_code",
    "department",
    "care_code",
    "care_description",
    "term_id",
    "standard_system",
    "standard_code",
    "standard_display",
    "workflow_status",
    "approved_by",
    "approved_at",
    "applied_by",
    "applied_at",
  ].join(",");

  const lines = rows.map(r =>
    [
      r.siteCode,
      r.department,
      r.careCode,
      r.careDescription,
      r.termId,
      r.standardSystem,
      r.standardCode,
      r.standardDisplay,
      r.status,
      r.approvedBy?.displayName,
      r.approvedAt,
      r.appliedBy,
      r.appliedAt,
    ].map(csv).join(",")
  );

  return new NextResponse([header, ...lines].join("\n"), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": "attachment; filename=approved_dha_mappings.csv",
    },
  });
}

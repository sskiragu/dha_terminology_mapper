import { NextRequest, NextResponse } from "next/server";
import { verifyApiKey } from "@/lib/apiKey";
import { listOracleMappings } from "@/lib/reporting";

export async function GET(req: NextRequest) {
  const client = await verifyApiKey(req.headers.get("x-api-key"));
  if (!client) return NextResponse.json({ error: "Invalid API key" }, { status: 401 });

  const department = req.nextUrl.searchParams.get("department")?.toUpperCase() || null;
  const [approved, applied] = await Promise.all([
    listOracleMappings({ status: "APPROVED", department, limit: 5000 }),
    listOracleMappings({ status: "APPLIED", department, limit: 5000 }),
  ]);
  const rows = [...approved, ...applied].sort((a, b) => Number(b.id) - Number(a.id));

  return NextResponse.json({
    client: client.name,
    count: rows.length,
    mappings: rows.map(r => ({
      siteCode: r.siteCode,
      department: r.department,
      careCode: r.careCode,
      careDescription: r.careDescription,
      termId: r.termId,
      standardSystem: r.standardSystem,
      standardCode: r.standardCode,
      standardDisplay: r.standardDisplay,
      workflowStatus: r.status,
      approvedAt: r.approvedAt,
      appliedAt: r.appliedAt,
      updatedAt: r.updatedAt,
    })),
  });
}

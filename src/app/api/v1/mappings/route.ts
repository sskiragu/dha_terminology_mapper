import { NextRequest, NextResponse } from "next/server";
import { verifyApiKey } from "@/lib/apiKey";
import { listOracleMappings } from "@/lib/reporting";

export async function GET(req: NextRequest) {
  const client = await verifyApiKey(req.headers.get("x-api-key"));
  if (!client) return NextResponse.json({ error: "Invalid API key" }, { status: 401 });

  const department = req.nextUrl.searchParams.get("department")?.toUpperCase() || null;
  const rows = await listOracleMappings({
    status: "APPROVED",
    department,
    limit: 5000,
  });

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
      approvedAt: r.approvedAt,
      updatedAt: r.updatedAt,
    })),
  });
}

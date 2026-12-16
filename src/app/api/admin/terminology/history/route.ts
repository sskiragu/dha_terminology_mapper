import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { getTerminologyImportHistory, getTerminologySummary } from "@/lib/reporting";

export async function GET() {
  const u = await getSessionUser();
  if (!u) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!hasPermission(u, "terminology.import")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const [summary, history] = await Promise.all([
      getTerminologySummary(),
      getTerminologyImportHistory(20),
    ]);
    return NextResponse.json({ ...summary, ...history });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Unable to load terminology status" },
      { status: 502 }
    );
  }
}

import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { getTerminologyGroups } from "@/lib/reporting";

const systems = new Set(["LOINC", "HPT", "SNOMED_CT", "ICD11", "ICHI"]);

export async function GET(req: NextRequest) {
  const u = await getSessionUser();
  if (!u) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!hasPermission(u, "terminology.search")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const system = (req.nextUrl.searchParams.get("system") || "").toUpperCase();
  if (!systems.has(system)) {
    return NextResponse.json({ error: "Unsupported terminology system" }, { status: 400 });
  }

  try {
    return NextResponse.json(await getTerminologyGroups(system));
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Terminology groups failed" },
      { status: 502 }
    );
  }
}

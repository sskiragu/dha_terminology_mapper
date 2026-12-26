import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { fetchSourceRecords } from "@/lib/reporting";
import type { Department } from "@prisma/client";

const allowed = new Set(["PHARMACY", "LABORATORY", "RADIOLOGY"]);

export async function GET(req: NextRequest) {
  const u = await getSessionUser();
  if (!u) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const s = req.nextUrl.searchParams;
  const department = (s.get("department") || u.department || "").toUpperCase();
  if (!allowed.has(department)) {
    return NextResponse.json({ error: "Invalid department" }, { status: 400 });
  }
  if (u.role !== "ADMIN" && u.department !== (department as Department)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    return NextResponse.json(
      await fetchSourceRecords({
        department,
        q: s.get("q") || "",
        activity: s.get("activity") || "ALL",
        category: s.get("category") || "",
        mappingState: s.get("mappingState") || "",
        page: Math.max(1, Number(s.get("page") || 1)),
        pageSize: [25, 50, 100].includes(Number(s.get("pageSize")))
          ? Number(s.get("pageSize"))
          : 50,
      })
    );
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Reporting service error" },
      { status: 502 }
    );
  }
}

import { NextRequest, NextResponse } from "next/server";
import type { Department } from "@prisma/client";
import { getSessionUser } from "@/lib/auth";
import { fetchSourceCategories } from "@/lib/reporting";

const allowed = new Set(["PHARMACY", "LABORATORY", "RADIOLOGY"]);

export async function GET(req: NextRequest) {
  const u = await getSessionUser();
  if (!u) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const department = (req.nextUrl.searchParams.get("department") || u.department || "").toUpperCase();
  if (!allowed.has(department)) {
    return NextResponse.json({ error: "Invalid department" }, { status: 400 });
  }
  if (u.role !== "ADMIN" && u.department !== (department as Department)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    return NextResponse.json(await fetchSourceCategories(department));
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Reporting service error" },
      { status: 502 }
    );
  }
}

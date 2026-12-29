import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { readUploadMeta, uploadPaths, writeUploadMeta } from "@/lib/terminologyUpload";
import { runTerminologyImport } from "@/lib/reporting";
import { audit } from "@/lib/audit";

const schema = z.object({
  uploadId: z.string().uuid(),
  source: z.enum(["all", "loinc", "hpt", "snomed"]).default("all"),
});

export async function POST(req: NextRequest) {
  const u = await getSessionUser();
  if (!u) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!hasPermission(u, "terminology.import")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });

  try {
    const meta = await readUploadMeta(parsed.data.uploadId);
    if (meta.uploadedBy !== u.username && u.role !== "ADMIN") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { zipPath } = uploadPaths(meta.uploadId);
    const summary = await runTerminologyImport({
      filePath: zipPath,
      source: parsed.data.source,
      dryRun: true,
      fileName: meta.fileName,
      sha256: meta.sha256,
      actor: u.username,
    });

    meta.validatedAt = new Date().toISOString();
    meta.validatedSource = parsed.data.source;
    meta.validationSummary = summary;
    await writeUploadMeta(meta);

    await audit("TERMINOLOGY_IMPORT_VALIDATED", u.id, {
      uploadId: meta.uploadId,
      source: parsed.data.source,
      sha256: meta.sha256,
      loaded: summary.loaded,
      active: summary.active,
      retired: summary.retired,
    });

    return NextResponse.json({ upload: meta, summary });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Validation failed" },
      { status: 400 }
    );
  }
}

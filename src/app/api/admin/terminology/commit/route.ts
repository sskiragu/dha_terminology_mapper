import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { deleteUpload, readUploadMeta, uploadPaths } from "@/lib/terminologyUpload";
import { runTerminologyImport } from "@/lib/reporting";
import { audit } from "@/lib/audit";

const schema = z.object({
  uploadId: z.string().uuid(),
  source: z.enum(["all", "loinc", "hpt", "snomed"]).default("all"),
  confirm: z.literal(true),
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
    if (!meta.validatedAt || meta.validatedSource !== parsed.data.source) {
      return NextResponse.json(
        { error: "Run validation/dry-run for this same package and source selection first." },
        { status: 409 }
      );
    }

    const { zipPath } = uploadPaths(meta.uploadId);
    const summary = await runTerminologyImport({
      filePath: zipPath,
      source: parsed.data.source,
      dryRun: false,
      fileName: meta.fileName,
      sha256: meta.sha256,
      actor: u.username,
    });

    await audit("TERMINOLOGY_IMPORT_COMMITTED", u.id, {
      uploadId: meta.uploadId,
      source: parsed.data.source,
      sha256: meta.sha256,
      batchId: summary.batchId,
      loaded: summary.loaded,
      active: summary.active,
      retired: summary.retired,
      newCount: summary.newCount,
      updatedCount: summary.updatedCount,
    });

    await deleteUpload(meta.uploadId);
    return NextResponse.json({ summary });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Import failed" },
      { status: 400 }
    );
  }
}

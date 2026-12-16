import { NextRequest, NextResponse } from "next/server";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import {
  cleanupOldUploads,
  deleteUpload,
  ensureImportDir,
  uploadPaths,
  writeUploadMeta,
} from "@/lib/terminologyUpload";
import { audit } from "@/lib/audit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function maxBytes() {
  const mb = Math.max(1, Number(process.env.MAX_TERMINOLOGY_ZIP_MB || 300));
  return mb * 1024 * 1024;
}

function sameSite(req: NextRequest) {
  const site = req.headers.get("sec-fetch-site");
  return !site || site === "same-origin" || site === "same-site" || site === "none";
}

function safeFileName(req: NextRequest) {
  const raw = req.headers.get("x-file-name") || "Terminologies.zip";
  let decoded = raw;
  try { decoded = decodeURIComponent(raw); } catch {}
  return path.basename(decoded).slice(0, 255);
}

async function verifyZipSignature(filePath: string) {
  const h = await fsp.open(filePath, "r");
  try {
    const buf = Buffer.alloc(4);
    const { bytesRead } = await h.read(buf, 0, 4, 0);
    if (bytesRead < 4) return false;
    const sig = buf.toString("hex");
    return sig === "504b0304" || sig === "504b0506" || sig === "504b0708";
  } finally {
    await h.close();
  }
}

export async function POST(req: NextRequest) {
  const u = await getSessionUser();
  if (!u) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!hasPermission(u, "terminology.import")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (!sameSite(req)) return NextResponse.json({ error: "Cross-site upload rejected" }, { status: 403 });
  if (!req.body) return NextResponse.json({ error: "ZIP body is required" }, { status: 400 });

  const contentType = (req.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  const allowedContentTypes = new Set([
    "application/zip",
    "application/x-zip-compressed",
    "application/octet-stream",
  ]);
  if (contentType && !allowedContentTypes.has(contentType)) {
    return NextResponse.json({ error: "Only ZIP uploads are accepted" }, { status: 415 });
  }

  const fileName = safeFileName(req);
  if (!fileName.toLowerCase().endsWith(".zip")) {
    return NextResponse.json({ error: "Filename must end in .zip" }, { status: 400 });
  }

  const declared = Number(req.headers.get("content-length") || 0);
  if (declared > maxBytes()) {
    return NextResponse.json({ error: "ZIP exceeds configured upload size limit" }, { status: 413 });
  }

  await ensureImportDir();
  await cleanupOldUploads(Number(process.env.TERMINOLOGY_UPLOAD_TTL_HOURS || 24)).catch(() => {});

  const uploadId = randomUUID();
  const { zipPath } = uploadPaths(uploadId);
  let size = 0;
  const hash = createHash("sha256");

  const counter = new Transform({
    transform(chunk, _encoding, callback) {
      size += chunk.length;
      if (size > maxBytes()) {
        callback(new Error("ZIP exceeds configured upload size limit"));
        return;
      }
      hash.update(chunk);
      callback(null, chunk);
    },
  });

  try {
    await pipeline(
      Readable.fromWeb(req.body as any),
      counter,
      fs.createWriteStream(zipPath, { flags: "wx", mode: 0o600 })
    );

    if (size === 0 || !(await verifyZipSignature(zipPath))) {
      await deleteUpload(uploadId);
      return NextResponse.json({ error: "Uploaded file is not a valid ZIP container" }, { status: 400 });
    }

    const sha256 = hash.digest("hex");
    const meta = {
      uploadId,
      fileName,
      fileSize: size,
      sha256,
      uploadedAt: new Date().toISOString(),
      uploadedBy: u.username,
      uploadedByName: u.displayName,
    };

    await writeUploadMeta(meta);
    await audit("TERMINOLOGY_ZIP_UPLOADED", u.id, {
      uploadId,
      fileName,
      fileSize: size,
      sha256,
    });

    return NextResponse.json(meta);
  } catch (e) {
    await deleteUpload(uploadId).catch(() => {});
    const message = e instanceof Error ? e.message : "Upload failed";
    const status = message.includes("size limit") ? 413 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}

export async function DELETE(req: NextRequest) {
  const u = await getSessionUser();
  if (!u) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!hasPermission(u, "terminology.import")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const uploadId = req.nextUrl.searchParams.get("uploadId") || "";
  try {
    await deleteUpload(uploadId);
    await audit("TERMINOLOGY_ZIP_CANCELLED", u.id, { uploadId });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Invalid upload ID" }, { status: 400 });
  }
}

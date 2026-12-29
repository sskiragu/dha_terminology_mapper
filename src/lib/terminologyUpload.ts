import fs from "node:fs/promises";
import path from "node:path";

export type UploadMeta = {
  uploadId: string;
  fileName: string;
  fileSize: number;
  sha256: string;
  uploadedAt: string;
  uploadedBy: string;
  uploadedByName: string;
  validatedAt?: string;
  validatedSource?: "all" | "loinc" | "hpt" | "snomed";
  validationSummary?: Record<string, unknown>;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function importDir() {
  const configured = process.env.TERMINOLOGY_IMPORT_DIR;
  if (!configured) {
    throw new Error("TERMINOLOGY_IMPORT_DIR is not configured.");
  }
  return path.resolve(configured);
}

export function validateUploadId(id: string) {
  if (!UUID_RE.test(id)) throw new Error("Invalid upload ID.");
  return id;
}

export function uploadPaths(uploadId: string) {
  validateUploadId(uploadId);
  const dir = importDir();
  return {
    dir,
    zipPath: path.join(dir, `${uploadId}.zip`),
    metaPath: path.join(dir, `${uploadId}.json`),
  };
}

export async function ensureImportDir() {
  const dir = importDir();
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

export async function readUploadMeta(uploadId: string): Promise<UploadMeta> {
  const { metaPath } = uploadPaths(uploadId);
  const raw = await fs.readFile(metaPath, "utf8");
  return JSON.parse(raw) as UploadMeta;
}

export async function writeUploadMeta(meta: UploadMeta) {
  const { metaPath } = uploadPaths(meta.uploadId);
  await fs.writeFile(metaPath, JSON.stringify(meta, null, 2), { encoding: "utf8", mode: 0o600 });
}

export async function deleteUpload(uploadId: string) {
  const { zipPath, metaPath } = uploadPaths(uploadId);
  await Promise.all([
    fs.rm(zipPath, { force: true }),
    fs.rm(metaPath, { force: true }),
  ]);
}

export async function cleanupOldUploads(maxAgeHours = 24) {
  const dir = await ensureImportDir();
  const cutoff = Date.now() - maxAgeHours * 60 * 60 * 1000;
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const ids = new Set<string>();

  for (const e of entries) {
    const m = e.name.match(/^([0-9a-f-]{36})\.(zip|json)$/i);
    if (m && UUID_RE.test(m[1])) ids.add(m[1]);
  }

  for (const id of ids) {
    const { zipPath, metaPath } = uploadPaths(id);
    const stats = await Promise.all([
      fs.stat(zipPath).catch(() => null),
      fs.stat(metaPath).catch(() => null),
    ]);
    const newest = Math.max(...stats.filter(Boolean).map(s => s!.mtimeMs), 0);
    if (newest && newest < cutoff) await deleteUpload(id);
  }
}

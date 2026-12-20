"use client";

import { useEffect, useMemo, useState } from "react";

type SourceScope = "all" | "loinc" | "hpt" | "snomed";
type ImportSummary = {
  dryRun: boolean;
  source: SourceScope;
  fileName: string;
  fileSize: number;
  sha256: string;
  batchId?: number | null;
  parsed: number;
  loaded: number;
  skipped: number;
  active: number;
  retired: number;
  newCount?: number | null;
  updatedCount?: number | null;
  entries?: Array<{
    entryName: string;
    expectedSource: string;
    parsed: number;
    loaded: number;
    skipped: number;
    active: number;
    retired: number;
  }>;
};

type UploadMeta = {
  uploadId: string;
  fileName: string;
  fileSize: number;
  sha256: string;
};

type SystemSummary = {
  system: string;
  total: number;
  active: number;
  retired: number;
  minTermId: number;
  maxTermId: number;
  lastUpdated: string | null;
};

type History = {
  batchId: number;
  sourceScope: string;
  fileName: string;
  sha256: string;
  fileSize: number;
  status: string;
  startedAt: string;
  completedAt?: string | null;
  startedBy: string;
  recordsLoaded: number;
  activeCount: number;
  retiredCount: number;
  newCount: number;
  updatedCount: number;
  errorMessage?: string | null;
};

function n(v: number | null | undefined) {
  return v === null || v === undefined ? "—" : Number(v).toLocaleString();
}

function mb(v: number) {
  return `${(v / 1024 / 1024).toFixed(1)} MB`;
}

function date(v?: string | null) {
  if (!v) return "—";
  return new Date(v).toLocaleString();
}

export default function TerminologyImportAdmin() {
  const [file, setFile] = useState<File | null>(null);
  const [source, setSource] = useState<SourceScope>("all");
  const [upload, setUpload] = useState<UploadMeta | null>(null);
  const [dryRun, setDryRun] = useState<ImportSummary | null>(null);
  const [committed, setCommitted] = useState<ImportSummary | null>(null);
  const [systems, setSystems] = useState<SystemSummary[]>([]);
  const [history, setHistory] = useState<History[]>([]);
  const [busy, setBusy] = useState<"upload" | "validate" | "commit" | "status" | null>(null);
  const [message, setMessage] = useState("");

  const validatedForCurrentScope = Boolean(dryRun && upload && dryRun.source === source);
  const canCommit = validatedForCurrentScope && !busy;

  async function refreshStatus() {
    setBusy("status");
    try {
      const r = await fetch("/api/admin/terminology/history", { cache: "no-store" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Failed to load terminology status");
      setSystems(j.systems || []);
      setHistory(j.history || []);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Failed to load terminology status");
    } finally {
      setBusy(null);
    }
  }

  useEffect(() => {
    refreshStatus();
  }, []);

  async function cancelExistingUpload() {
    if (!upload) return;
    await fetch(`/api/admin/terminology/upload?uploadId=${encodeURIComponent(upload.uploadId)}`, {
      method: "DELETE",
    }).catch(() => {});
  }

  async function uploadFile() {
    if (!file) throw new Error("Select Terminologies.zip first.");

    if (upload) await cancelExistingUpload();

    setBusy("upload");
    setMessage("");
    setDryRun(null);
    setCommitted(null);

    try {
      const r = await fetch("/api/admin/terminology/upload", {
        method: "POST",
        headers: {
          "content-type": file.type || "application/zip",
          "x-file-name": encodeURIComponent(file.name),
        },
        body: file,
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Upload failed");
      setUpload(j);
      return j as UploadMeta;
    } finally {
      setBusy(null);
    }
  }

  async function validate() {
    try {
      let currentUpload = upload;
      if (!currentUpload) currentUpload = await uploadFile();

      setBusy("validate");
      setMessage("");
      setDryRun(null);
      setCommitted(null);

      const r = await fetch("/api/admin/terminology/validate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ uploadId: currentUpload.uploadId, source }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Validation failed");
      setDryRun(j.summary);
      setMessage("Validation passed. No terminology rows were changed.");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Validation failed");
    } finally {
      setBusy(null);
    }
  }

  async function commit() {
    if (!upload || !validatedForCurrentScope) return;
    if (!confirm(
      `Import ${upload.fileName} into CARE.DHA_TERM_CONCEPT?\n\n` +
      `Existing SOURCE_SYSTEM + SOURCE_CONCEPT_ID rows will be updated while TERM_ID remains unchanged.`
    )) return;

    setBusy("commit");
    setMessage("");
    try {
      const r = await fetch("/api/admin/terminology/commit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ uploadId: upload.uploadId, source, confirm: true }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Import failed");
      setCommitted(j.summary);
      setUpload(null);
      setDryRun(null);
      setFile(null);
      setMessage("Import completed successfully.");
      await refreshStatus();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Import failed");
    } finally {
      setBusy(null);
    }
  }

  const expected = useMemo(() => {
    if (source === "loinc") return "LOINC only";
    if (source === "hpt") return "MOH/PPB HPT only";
    if (source === "snomed") return "SNOMED CT only";
    return "LOINC + MOH/PPB HPT";
  }, [source]);

  return (
    <div className="space-y-4">
      <section className="bg-white border rounded-xl p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold">Terminology Administration</h1>
            <p className="text-sm text-slate-600 mt-1">
              Authorized administrators load the approved terminology ZIP into Oracle
              <code className="mx-1 bg-slate-100 px-1 rounded">CARE.DHA_TERM_CONCEPT</code>.
            </p>
          </div>
          <button
            onClick={refreshStatus}
            disabled={Boolean(busy)}
            className="border rounded-lg px-3 py-2 text-sm disabled:opacity-50"
          >
            Refresh status
          </button>
        </div>

        <div className="mt-4 rounded-lg bg-blue-50 border border-blue-100 p-4 text-sm text-blue-950">
          <b>Stable-ID rule:</b> new concepts get a new Oracle <b>TERM_ID</b>. Existing
          concepts are matched by <b>SOURCE_SYSTEM + SOURCE_CONCEPT_ID</b> and refreshed
          without changing TERM_ID.
        </div>

        <div className="grid lg:grid-cols-[1fr_240px] gap-3 mt-5">
          <label className="block">
            <span className="text-sm font-medium">Terminology ZIP</span>
            <input
              className="mt-1 block w-full border rounded-lg p-2 bg-white"
              type="file"
              accept=".zip,application/zip"
              disabled={Boolean(busy)}
              onChange={async e => {
                const next = e.currentTarget.files?.[0] || null;
                await cancelExistingUpload();
                setFile(next);
                setUpload(null);
                setDryRun(null);
                setCommitted(null);
                setMessage("");
              }}
            />
          </label>

          <label className="block">
            <span className="text-sm font-medium">Load</span>
            <select
              value={source}
              disabled={Boolean(busy)}
              onChange={e => {
                setSource(e.target.value as SourceScope);
                setDryRun(null);
                setCommitted(null);
              }}
              className="mt-1 w-full border rounded-lg p-2"
            >
              <option value="all">LOINC + HPT</option>
              <option value="loinc">LOINC only</option>
              <option value="hpt">HPT only</option>
              <option value="snomed">SNOMED CT only</option>
            </select>
          </label>
        </div>

        <div className="mt-3 text-xs text-slate-600">
          {expected}. LOINC loads actual LOINC concepts with source status ACTIVE or
          DEPRECATED; Parts, Answer Lists, TRIAL and DISCOURAGED concepts are excluded.
          HPT loads concept_class = Code. SNOMED CT loads concept_class = SNOMED_CT from
          Terminologies/snomed-ct/concepts.jsonl. Retired concepts are retained for history but
          are unavailable for new mappings.
        </div>

        {upload && (
          <div className="mt-4 bg-slate-50 border rounded-lg p-3 text-sm">
            <b>Uploaded:</b> {upload.fileName} · {mb(upload.fileSize)}
            <div className="text-xs text-slate-500 break-all mt-1">
              SHA-256: {upload.sha256}
            </div>
          </div>
        )}

        <div className="flex flex-wrap gap-2 mt-4">
          <button
            onClick={validate}
            disabled={!file || Boolean(busy)}
            className="bg-slate-900 text-white rounded-lg px-4 py-2 disabled:opacity-50"
          >
            {busy === "upload" ? "Uploading…" : busy === "validate" ? "Validating…" : "Upload & validate"}
          </button>
          <button
            onClick={commit}
            disabled={!canCommit}
            className="bg-blue-700 text-white rounded-lg px-4 py-2 disabled:opacity-40"
          >
            {busy === "commit" ? "Importing…" : "Import to Oracle"}
          </button>
        </div>

        {message && (
          <div className="mt-4 border rounded-lg p-3 text-sm bg-amber-50 text-amber-950">
            {message}
          </div>
        )}
      </section>

      {dryRun && (
        <Summary title="Validation / dry-run" summary={dryRun} />
      )}
      {committed && (
        <Summary title="Committed import" summary={committed} />
      )}

      <section className="bg-white border rounded-xl overflow-hidden">
        <div className="p-4 border-b">
          <h2 className="font-bold">Current Oracle terminology</h2>
          <p className="text-sm text-slate-500">Counts from CARE.DHA_TERM_CONCEPT.</p>
        </div>
        <div className="overflow-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-100">
              <tr>
                <th className="text-left p-3">System</th>
                <th className="text-right p-3">Total</th>
                <th className="text-right p-3">Active</th>
                <th className="text-right p-3">Retired</th>
                <th className="text-left p-3">TERM_ID range</th>
                <th className="text-left p-3">Last updated</th>
              </tr>
            </thead>
            <tbody>
              {systems.map(s => (
                <tr key={s.system} className="border-t">
                  <td className="p-3 font-medium">{s.system}</td>
                  <td className="p-3 text-right">{n(s.total)}</td>
                  <td className="p-3 text-right">{n(s.active)}</td>
                  <td className="p-3 text-right">{n(s.retired)}</td>
                  <td className="p-3">{n(s.minTermId)} – {n(s.maxTermId)}</td>
                  <td className="p-3">{date(s.lastUpdated)}</td>
                </tr>
              ))}
              {systems.length === 0 && (
                <tr><td className="p-5 text-slate-500" colSpan={6}>No terminology loaded yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="bg-white border rounded-xl overflow-hidden">
        <div className="p-4 border-b">
          <h2 className="font-bold">Committed import history</h2>
          <p className="text-sm text-slate-500">
            Database-side import audit from CARE.DHA_TERM_IMPORT_BATCH.
          </p>
        </div>
        <div className="overflow-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-100">
              <tr>
                <th className="text-left p-3">Batch</th>
                <th className="text-left p-3">File</th>
                <th className="text-left p-3">Scope</th>
                <th className="text-left p-3">Status</th>
                <th className="text-right p-3">Loaded</th>
                <th className="text-right p-3">New</th>
                <th className="text-right p-3">Updated</th>
                <th className="text-left p-3">Started</th>
              </tr>
            </thead>
            <tbody>
              {history.map(h => (
                <tr key={h.batchId} className="border-t align-top">
                  <td className="p-3">{h.batchId}</td>
                  <td className="p-3">
                    <div>{h.fileName}</div>
                    {h.errorMessage && <div className="text-xs text-red-700 mt-1">{h.errorMessage}</div>}
                  </td>
                  <td className="p-3">{h.sourceScope}</td>
                  <td className="p-3">{h.status}</td>
                  <td className="p-3 text-right">{n(h.recordsLoaded)}</td>
                  <td className="p-3 text-right">{n(h.newCount)}</td>
                  <td className="p-3 text-right">{n(h.updatedCount)}</td>
                  <td className="p-3">{date(h.startedAt)}<br/><span className="text-xs text-slate-500">{h.startedBy}</span></td>
                </tr>
              ))}
              {history.length === 0 && (
                <tr><td className="p-5 text-slate-500" colSpan={8}>No committed imports yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function Summary({ title, summary }: { title: string; summary: ImportSummary }) {
  return (
    <section className="bg-white border rounded-xl p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-bold">{title}</h2>
        <span className="text-xs bg-slate-100 rounded-full px-2 py-1 uppercase">
          {summary.source}
        </span>
      </div>
      <div className="grid sm:grid-cols-2 lg:grid-cols-6 gap-3 mt-4">
        <Metric label="Parsed" value={n(summary.parsed)} />
        <Metric label="Selected" value={n(summary.loaded)} />
        <Metric label="Active" value={n(summary.active)} />
        <Metric label="Retired" value={n(summary.retired)} />
        <Metric label="New" value={n(summary.newCount)} />
        <Metric label="Updated" value={n(summary.updatedCount)} />
      </div>
      {summary.entries?.map(e => (
        <div key={e.entryName} className="mt-3 text-xs text-slate-600 border-t pt-3">
          <b>{e.expectedSource}</b>: {n(e.loaded)} selected · {n(e.active)} active · {n(e.retired)} retired · {n(e.skipped)} skipped
        </div>
      ))}
    </section>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="border rounded-lg p-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="font-bold text-lg mt-1">{value}</div>
    </div>
  );
}

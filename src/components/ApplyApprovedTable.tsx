"use client";

import { useEffect, useState } from "react";

type Mapping = {
  id: string;
  department: string;
  careCode: string;
  careDescription: string;
  termId: number;
  standardSystem: string;
  standardCode: string;
  standardDisplay: string;
  status: string;
  approvedBy?: { displayName: string } | null;
  approvedAt?: string | null;
};

function when(v?: string | null) {
  if (!v) return "—";
  return new Date(v).toLocaleString();
}

export default function ApplyApprovedTable() {
  const [rows, setRows] = useState<Mapping[]>([]);
  const [message, setMessage] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  async function load() {
    setMessage("");
    const r = await fetch("/api/mappings?status=APPROVED", { cache: "no-store" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      setMessage(j.error || "Failed to load approved mappings");
      setRows([]);
      return;
    }
    setRows(j);
  }

  useEffect(() => {
    load();
  }, []);

  async function apply(row: Mapping) {
    if (!confirm(
      `Apply TERM_ID ${row.termId} to Care2000 product ${row.careCode}?\n\n` +
      `This will update QUEST.PR_PRODUCT.TERM_ID and mark workflow ${row.id} as APPLIED.`
    )) return;

    setBusyId(row.id);
    setMessage("");
    try {
      const r = await fetch(`/api/mappings/${row.id}/apply`, { method: "POST" });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        setMessage(j.error || "Apply failed");
        return;
      }
      setMessage(`Applied TERM_ID ${j.termId} to ${j.careCode} successfully.`);
      await load();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4">
      <section className="hero-panel">
        <div>
          <div className="eyebrow">Controlled write-back</div>
          <h1 className="page-title">Apply approved mappings to Care2000</h1>
          <p className="page-subtitle">
            Only department-approved mappings appear here. Pharmacy write-back updates
            <b> QUEST.PR_PRODUCT.TERM_ID</b> and records who applied it and when.
          </p>
        </div>
        <span className="status-pill bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200">
          {rows.length} READY
        </span>
      </section>

      {message && <div className="notice">{message}</div>}

      <section className="card overflow-hidden">
        <div className="card-header">
          <div>
            <h2 className="section-title">Approved and ready to apply</h2>
            <p className="section-copy">
              Existing different TERM_ID values are never overwritten automatically.
            </p>
          </div>
          <button onClick={load} className="btn-secondary">Refresh</button>
        </div>

        <div className="overflow-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th>Care record</th>
                <th>Department</th>
                <th>Approved mapping</th>
                <th>Approved by</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(row => (
                <tr key={row.id}>
                  <td>
                    <div className="font-semibold text-slate-900">{row.careCode}</div>
                    <div className="text-xs text-slate-500 mt-1">{row.careDescription}</div>
                  </td>
                  <td>{row.department}</td>
                  <td>
                    <div className="font-semibold">TERM_ID {row.termId}</div>
                    <div className="text-xs text-slate-500">
                      {row.standardSystem} · {row.standardCode}
                    </div>
                    <div className="text-xs mt-1">{row.standardDisplay}</div>
                  </td>
                  <td>
                    <div>{row.approvedBy?.displayName || "—"}</div>
                    <div className="text-xs text-slate-500 mt-1">{when(row.approvedAt)}</div>
                  </td>
                  <td>
                    <button
                      className="btn-primary"
                      disabled={busyId !== null || row.department !== "PHARMACY"}
                      onClick={() => apply(row)}
                      title={row.department !== "PHARMACY" ? "Automated write-back is currently enabled for Pharmacy only" : ""}
                    >
                      {busyId === row.id ? "Applying…" : "Apply to Care"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {rows.length === 0 && (
            <div className="empty-state">
              <div className="font-semibold text-slate-600">No approved mappings waiting</div>
              <div className="text-xs mt-1">Approved mappings will appear here before they are written to Care2000.</div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

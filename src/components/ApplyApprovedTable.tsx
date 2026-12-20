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

export default function ApplyApprovedTable({
  canApply,
  canReview,
}: {
  canApply: boolean;
  canReview: boolean;
}) {
  const [rows, setRows] = useState<Mapping[]>([]);
  const [message, setMessage] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [returningId, setReturningId] = useState<string | null>(null);
  const [returnReason, setReturnReason] = useState("");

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
    const target =
      row.department === "PHARMACY"
        ? "QUEST.PR_PRODUCT.TERM_ID"
        : "CARE.ORG_INS_PROCEDURE.TERM_ID";

    if (!confirm(
      `Apply TERM_ID ${row.termId} to Care2000 record ${row.careCode}?\n\n` +
      `This will update ${target} and mark workflow ${row.id} as APPLIED.`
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
      setMessage(
        `Applied TERM_ID ${j.termId} to ${j.careCode} successfully` +
        (j.appliedRows ? ` across ${j.appliedRows} Care row(s).` : ".")
      );
      await load();
    } finally {
      setBusyId(null);
    }
  }

  async function returnForCorrection(row: Mapping) {
    const reason = returnReason.trim();
    if (reason.length < 3) {
      setMessage("Enter a clear correction reason before returning the mapping.");
      return;
    }

    setBusyId(row.id);
    setMessage("");
    try {
      const r = await fetch(`/api/mappings/${row.id}/revoke-approval`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        setMessage(j.error || "Return for correction failed");
        return;
      }
      setReturningId(null);
      setReturnReason("");
      setMessage(
        `Returned ${j.careCode} for correction. It can now be corrected and resubmitted for approval.`
      );
      await load();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4">
      <section className="hero-panel">
        <div>
          <div className="eyebrow">Approved mapping control</div>
          <h1 className="page-title">Approved mappings</h1>
          <p className="page-subtitle">
            Department reviewers can return an approved mapping for correction before write-back.
            Authorized integration users can apply verified mappings to the corresponding Care
            <b> TERM_ID</b> field.
          </p>
        </div>
        <span className="status-pill bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200">
          {rows.length} APPROVED
        </span>
      </section>

      {message && <div className="notice">{message}</div>}

      <section className="card overflow-hidden">
        <div className="card-header">
          <div>
            <h2 className="section-title">Approved and awaiting final action</h2>
            <p className="section-copy">
              A different existing Care TERM_ID is never overwritten automatically.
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
                <th>Final action</th>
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
                  <td className="min-w-[250px]">
                    <div className="flex flex-wrap gap-2">
                      {canApply && (
                        <button
                          className="btn-primary"
                          disabled={busyId !== null}
                          onClick={() => apply(row)}
                        >
                          {busyId === row.id ? "Working…" : "Apply to Care"}
                        </button>
                      )}
                      {canReview && (
                        <button
                          className="btn-secondary"
                          disabled={busyId !== null}
                          onClick={() => {
                            setReturningId(returningId === row.id ? null : row.id);
                            setReturnReason("");
                            setMessage("");
                          }}
                        >
                          Return for correction
                        </button>
                      )}
                    </div>

                    {canReview && returningId === row.id && (
                      <div className="mt-3 p-3 rounded-xl border border-amber-200 bg-amber-50/60">
                        <label className="field-label">
                          Correction reason
                          <textarea
                            className="input mt-1 min-h-20"
                            value={returnReason}
                            onChange={e => setReturnReason(e.target.value)}
                            placeholder="Explain what must be corrected before this mapping can be approved again."
                            maxLength={1000}
                            autoFocus
                          />
                        </label>
                        <div className="flex gap-2 mt-2">
                          <button
                            className="btn-secondary"
                            disabled={busyId !== null}
                            onClick={() => returnForCorrection(row)}
                          >
                            {busyId === row.id ? "Returning…" : "Confirm return"}
                          </button>
                          <button
                            className="btn-danger-ghost"
                            disabled={busyId !== null}
                            onClick={() => {
                              setReturningId(null);
                              setReturnReason("");
                            }}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {rows.length === 0 && (
            <div className="empty-state">
              <div className="font-semibold text-slate-600">No approved mappings waiting</div>
              <div className="text-xs mt-1">
                Newly approved mappings will appear here until they are applied or returned for correction.
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

"use client";

import { useEffect, useState } from "react";

type Session = { role: string; department: string | null; permissions: string[] };
type Mapping = {
  id: string;
  careCode: string;
  careDescription: string;
  department: string;
  termId: number;
  standardSystem: string;
  standardCode: string;
  standardDisplay: string;
  status: string;
  mappedBy?: { displayName: string } | null;
};

export default function ApprovalsTable({ session }: { session: Session }) {
  const [rows, setRows] = useState<Mapping[]>([]);
  const [msg, setMsg] = useState("");

  async function load() {
    const r = await fetch("/api/mappings?status=SUBMITTED", { cache: "no-store" });
    const j = await r.json();
    if (!r.ok) {
      setMsg(j.error || "Failed");
      return;
    }
    setRows(j);
  }

  useEffect(() => {
    load();
  }, []);

  async function review(id: string, decision: "APPROVE" | "RETURN") {
    let comment = "";
    if (decision === "RETURN") {
      comment = prompt("Reason for return") || "";
      if (!comment) return;
    }

    const r = await fetch(`/api/mappings/${id}/review`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision, comment }),
    });
    const j = await r.json();
    if (!r.ok) {
      alert(j.error || "Review failed");
      return;
    }
    load();
  }

  return (
    <div className="space-y-4">
      <section className="hero-panel">
        <div>
          <div className="eyebrow">Maker–checker control</div>
          <h1 className="page-title">Department approval queue</h1>
          <p className="page-subtitle">
            Review submitted terminology mappings. The mapper who created a mapping cannot approve it.
            Return incorrect mappings with a reason so they can be corrected and resubmitted.
          </p>
        </div>
        <span className="status-pill bg-blue-50 text-blue-700 ring-1 ring-blue-200">
          {rows.length} PENDING
        </span>
      </section>

      <section className="card overflow-hidden">
        <div className="card-header">
          <div>
            <h2 className="section-title">Submitted mappings</h2>
            <p className="section-copy">Only mappings awaiting an authorized reviewer are shown.</p>
          </div>
          <button onClick={load} className="btn-secondary">Refresh</button>
        </div>
        {msg && <div className="error-notice m-4">{msg}</div>}

        <div className="overflow-auto">
          <table className="data-table">
            <thead>
            <tr>
              <th >Care record</th>
              <th >Department</th>
              <th >Standard mapping</th>
              <th >Mapped by</th>
              <th >Action</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.id}>
                <td >
                  <b>{r.careCode}</b><br />{r.careDescription}
                </td>
                <td >{r.department}</td>
                <td >
                  <b>TERM_ID {r.termId}</b><br />
                  {r.standardSystem} · {r.standardCode}<br />
                  {r.standardDisplay}
                </td>
                <td >{r.mappedBy?.displayName || "—"}</td>
                <td >
                  <div className="flex gap-2">
                    <button
                      onClick={() => review(r.id, "APPROVE")}
                      className="btn-primary"
                    >
                      Approve
                    </button>
                    <button
                      onClick={() => review(r.id, "RETURN")}
                      className="btn-secondary"
                    >
                      Return
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && (
          <div className="empty-state">
            <div className="font-semibold text-slate-600">No submitted mappings</div>
            <div className="text-xs mt-1">The approval queue is currently clear.</div>
          </div>
        )}
        </div>
      </section>
    </div>
  );
}

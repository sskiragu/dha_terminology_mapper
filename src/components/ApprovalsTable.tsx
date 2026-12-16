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
    <div className="bg-white border rounded-xl overflow-hidden">
      <div className="p-4 border-b">
        <h2 className="font-bold text-lg">Department approval queue</h2>
        <p className="text-sm text-slate-500">
          Mapper submits; a different authorized Department Head approves or returns.
        </p>
        {msg && <p className="text-red-600 text-sm">{msg}</p>}
      </div>

      <div className="overflow-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-100">
            <tr>
              <th className="text-left p-3">Care record</th>
              <th className="text-left p-3">Department</th>
              <th className="text-left p-3">Standard mapping</th>
              <th className="text-left p-3">Mapped by</th>
              <th className="text-left p-3">Action</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.id} className="border-t">
                <td className="p-3">
                  <b>{r.careCode}</b><br />{r.careDescription}
                </td>
                <td className="p-3">{r.department}</td>
                <td className="p-3">
                  <b>TERM_ID {r.termId}</b><br />
                  {r.standardSystem} · {r.standardCode}<br />
                  {r.standardDisplay}
                </td>
                <td className="p-3">{r.mappedBy?.displayName || "—"}</td>
                <td className="p-3">
                  <div className="flex gap-2">
                    <button
                      onClick={() => review(r.id, "APPROVE")}
                      className="border rounded px-3 py-2 text-green-700"
                    >
                      Approve
                    </button>
                    <button
                      onClick={() => review(r.id, "RETURN")}
                      className="border rounded px-3 py-2 text-amber-700"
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
          <p className="p-5 text-slate-500">No submitted mappings.</p>
        )}
      </div>
    </div>
  );
}

"use client";

import { useState, type FormEvent } from "react";

type LiveConcept = { system: string; code: string; display: string };

// Live DHA concepts intentionally have no local TERM_ID and cannot be mapped here.
// A separate controlled import/reconciliation will assign or match stable local IDs.
export default function DhaLiveSearch() {
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<LiveConcept[]>([]);
  const [busy, setBusy] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState("");

  async function handleSearch(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const q = query.trim();
    if (q.length < 2) {
      setError("Enter at least two characters.");
      return;
    }
    setBusy(true);
    setError("");
    setSearched(false);
    setRows([]);
    try {
      const res = await fetch(`/api/terminologies/dha-live?q=${encodeURIComponent(q)}`, {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `DHA request failed (HTTP ${res.status})`);
      setRows(Array.isArray(json.results) ? json.results : []);
      setSearched(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to search DHA terminology.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card p-5 mt-5">
      <div className="eyebrow">External catalogue · DHA UAT</div>
      <h2 className="section-title mt-2">DHA Live Search — LOINC</h2>
      <p className="text-sm text-slate-600 mt-2">
        Read-only concepts from DHA Terminology Service (Regenstrief / LOINC).
        These are external API results without a verified local TERM_ID; some codes may already exist in Oracle.
        Mapping and departmental approvals continue to use the Local Terminology catalogue above.
      </p>

      <form className="flex flex-col sm:flex-row gap-2 mt-4" onSubmit={handleSearch}>
        <input
          className="input flex-1"
          aria-label="Search DHA LOINC concepts"
          placeholder="Search DHA code or name (e.g. glucose)"
          maxLength={100}
          value={query}
          onChange={e => setQuery(e.target.value)}
        />
        <button className="btn-primary" type="submit" disabled={busy || query.trim().length < 2}>
          {busy ? "Searching DHA…" : "Search DHA"}
        </button>
      </form>

      {error && <div role="alert" className="notice mt-3">{error}</div>}
      {searched && (
        <p className="text-xs text-slate-500 mt-3">
          {rows.length} results returned (first page, maximum 10). Source: DHA UAT.
        </p>
      )}

      {rows.length > 0 && (
        <div className="overflow-x-auto mt-3">
          <table className="data-table min-w-[600px]">
            <thead>
              <tr><th>LOINC code</th><th>Description</th><th>Source</th></tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={`${r.system}:${r.code}:${i}`}>
                  <td className="font-medium">{r.code}</td>
                  <td>{r.display}</td>
                  <td className="text-xs text-slate-500 break-all">{r.system}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {searched && rows.length === 0 && (
        <p className="text-sm text-slate-500 mt-4">No results for this search.</p>
      )}
      <p className="text-xs text-amber-700 mt-4">
        UAT validation only — no Save, Create Mapping, Approval, or Oracle write-back action is available here.
      </p>
    </section>
  );
}

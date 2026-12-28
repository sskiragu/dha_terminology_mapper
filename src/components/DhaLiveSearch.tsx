"use client";

import { useState, type FormEvent } from "react";
import { KPS_RADIOLOGY_CODES, KPS_RADIOLOGY_CODE_SET, KPS_RADIOLOGY_VALUESET_URL } from "@/lib/kpsRadiology";

type LiveConcept = {
  system: string;
  code: string;
  display: string;
  termId: number | null;
  matchStatus: "MATCHED" | "NOT_IN_ORACLE" | "DUPLICATE_LOCAL";
  localDisplay: string | null;
};

// Live DHA results are reconciled read-only to existing Oracle concept codes.
// This screen does not create mappings, import concepts, or write to Oracle.
export default function DhaLiveSearch() {
  const [system, setSystem] = useState<"LOINC" | "HPT" | "RADIOLOGY">("LOINC");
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
      const res = await fetch(`/api/terminologies/dha-live?system=${system}&q=${encodeURIComponent(q)}`, {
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
      <h2 className="section-title mt-2">
        DHA Live Search — {system === "RADIOLOGY" ? "Radiology (LOINC imaging)" : system}
      </h2>
      <p className="text-sm text-slate-600 mt-2">
        Read-only concepts from DHA Terminology Service
        ({system === "HPT" ? "MOH-PPB / HPT" : "Regenstrief / LOINC"}).
        The existing local TERM_ID is shown only when the exact source code is found under the same terminology system in Oracle.
        Search results are read-only; mappings and departmental approvals continue in the Local Terminology catalogue above.
      </p>
      {system === "RADIOLOGY" && (
        <p className="text-xs text-amber-700 mt-2">
          Search DHA LOINC by imaging examination name or code, or use the quick-pick list of 25
          DHA Kenya Patient Summary v0.1.0 imaging study codes. General search results may
          include concepts outside this imaging value set and must be reviewed for suitability.
          These are clinical terminology lookups, not SHA billing/intervention codes.{" "}
          <a className="underline" href={KPS_RADIOLOGY_VALUESET_URL} target="_blank" rel="noopener noreferrer">
            Official DHA KPS Radiology ValueSet
          </a>
        </p>
      )}

      <form className="flex flex-col sm:flex-row gap-2 mt-4" onSubmit={handleSearch}>
        <select
          className="input sm:w-52"
          aria-label="DHA terminology source"
          value={system}
          disabled={busy}
          onChange={e => {
            setSystem(e.target.value as "LOINC" | "HPT" | "RADIOLOGY");
            setQuery("");
            setRows([]);
            setSearched(false);
            setError("");
          }}
        >
          <option value="LOINC">Laboratory (LOINC)</option>
          <option value="HPT">Pharmacy (HPT)</option>
          <option value="RADIOLOGY">Radiology (LOINC imaging)</option>
        </select>
        <input
          className="input flex-1"
          aria-label={system === "RADIOLOGY" ? "Search DHA radiology LOINC name or code" : `Search DHA ${system} concepts`}
          placeholder={
            system === "HPT" ? "Search HPT (e.g. paracetamol)" :
            system === "RADIOLOGY" ? "Search imaging study name or LOINC code (e.g. CT Head)" :
            "Search LOINC (e.g. glucose)"
          }
          maxLength={100}
          value={query}
          onChange={e => {
            setQuery(e.target.value);
            setRows([]);
            setSearched(false);
            setError("");
          }}
        />
        <button className="btn-primary" type="submit" disabled={busy || query.trim().length < 2}>
          {busy ? "Searching DHA…" : "Search DHA"}
        </button>
      </form>
      {system === "RADIOLOGY" && (
        <div className="mt-2 flex flex-col sm:flex-row sm:items-center gap-2">
          <label className="text-xs text-slate-600" htmlFor="dha-kps-imaging-pick">
            Quick-pick official KPS imaging code (optional):
          </label>
          <select
            id="dha-kps-imaging-pick"
            className="input flex-1"
            aria-label="Optional DHA KPS imaging code quick-pick"
            disabled={busy}
            value={KPS_RADIOLOGY_CODE_SET.has(query.trim()) ? query.trim() : ""}
            onChange={e => {
              setQuery(e.target.value);
              setRows([]);
              setSearched(false);
              setError("");
            }}
          >
            <option value="">Choose a KPS imaging code, or type freely above</option>
            {KPS_RADIOLOGY_CODES.map(item => (
              <option key={item.code} value={item.code}>
                {item.display} ({item.code})
              </option>
            ))}
          </select>
        </div>
      )}

      {error && <div role="alert" className="notice mt-3">{error}</div>}
      {searched && (
        <p className="text-xs text-slate-500 mt-3">
          {rows.length} results returned (first page, maximum 10).{" "}
          <b className="text-emerald-700">{rows.filter(r => r.matchStatus === "MATCHED").length} matched</b>
          {" · "}
          <b>{rows.filter(r => r.matchStatus === "NOT_IN_ORACLE").length} not in Oracle</b>
          {rows.some(r => r.matchStatus === "DUPLICATE_LOCAL") && (
            <>{" · "}<b className="text-amber-700">{rows.filter(r => r.matchStatus === "DUPLICATE_LOCAL").length} duplicate local codes</b></>
          )}
          {" · "}Source: DHA UAT / {system === "HPT" ? "MOH-PPB / HPT" : "Regenstrief / LOINC"}.
        </p>
      )}

      {rows.length > 0 && (
        <div className="overflow-x-auto mt-3">
          <table className="data-table min-w-[850px]">
            <thead>
              <tr><th>{system === "RADIOLOGY" ? "LOINC imaging" : system} code</th><th>Description</th><th>Oracle TERM_ID</th><th>Match status</th><th>Source</th></tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={`${r.system}:${r.code}:${i}`}>
                  <td className="font-medium">
                    {r.code}
                    {system === "RADIOLOGY" && KPS_RADIOLOGY_CODE_SET.has(r.code) && (
                      <div className="text-xs text-emerald-700 mt-1">DHA KPS imaging ValueSet</div>
                    )}
                  </td>
                  <td>
                    {r.display}
                    {r.localDisplay && r.localDisplay !== r.display && (
                      <div className="text-xs text-amber-700 mt-1">
                        Oracle description: {r.localDisplay}
                      </div>
                    )}
                  </td>
                  <td>
                    {r.termId !== null
                      ? <span className="code-chip">{r.termId}</span>
                      : <span className="text-slate-400">—</span>}
                  </td>
                  <td>
                    {r.matchStatus === "MATCHED" ? (
                      <span className="status-pill bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200">
                        MATCHED
                      </span>
                    ) : r.matchStatus === "DUPLICATE_LOCAL" ? (
                      <span className="status-pill bg-amber-50 text-amber-700 ring-1 ring-amber-200">
                        MULTIPLE LOCAL IDs
                      </span>
                    ) : (
                      <>
                        <span className="status-pill bg-slate-100 text-slate-600 ring-1 ring-slate-200">
                          NOT IN ORACLE
                        </span>
                        {r.code.startsWith("LP") && (
                          <div className="text-xs text-amber-700 mt-1">LOINC Part — not an orderable observation code</div>
                        )}
                      </>
                    )}
                  </td>
                  <td className="text-xs text-slate-500 break-all">{r.system}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {searched && rows.length === 0 && (
        <p className="text-sm text-slate-500 mt-4">
          {system === "RADIOLOGY"
            ? "DHA UAT returned no matching LOINC concepts for this search. Try a different code or name; this does not establish that a code is absent from the full catalogue."
            : "No results for this search."}
        </p>
      )}
      <p className="text-xs text-amber-700 mt-4">
        UAT validation only. Matches use exact terminology system and code, not clinical equivalence.
        Broad Radiology text search can include LOINC codes outside DHA's KPS imaging ValueSet.
        Radiology KPS imaging codes are not SHA claim/intervention codes.
        No Save, Create Mapping, Approval, or Oracle write-back action is available here.
      </p>
    </section>
  );
}

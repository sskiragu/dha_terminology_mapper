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

// Live results are read-only. An independently authorized, explicit action
// can register one verified missing concept without creating a Care mapping.
export default function DhaLiveSearch({ canRegister }: { canRegister: boolean }) {
  const [system, setSystem] = useState<"LOINC" | "HPT" | "RADIOLOGY">("LOINC");
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<LiveConcept[]>([]);
  const [busy, setBusy] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState("");
  const [registrationBusy, setRegistrationBusy] = useState<string | null>(null);
  const [registrationMessage, setRegistrationMessage] = useState("");
  const [attest, setAttest] = useState(false);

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
    setRegistrationMessage("");
    setAttest(false);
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


  async function registerMissingConcept(concept: LiveConcept) {
    if (!canRegister || !attest || concept.matchStatus !== "NOT_IN_ORACLE") return;
    if (!window.confirm(
      "Register DHA " + system + " code " + concept.code + " into the local Oracle catalogue?\n\n" +
      "This creates one local TERM_ID but DOES NOT create or approve any departmental mapping."
    )) return;
    setRegistrationBusy(concept.code);
    setRegistrationMessage("");
    setError("");
    try {
      const response = await fetch("/api/terminologies/dha-register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ scope: system, code: concept.code, attested: true }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Registration failed.");
      setRows(prev => prev.map(row =>
        row.system === concept.system && row.code === concept.code
          ? {
              ...row,
              termId: Number(result.termId),
              matchStatus: "MATCHED" as const,
              localDisplay: String(result.display || concept.display),
            }
          : row
      ));
      setRegistrationMessage(
        (result.created ? "Registered new DHA concept" : "Reused existing Oracle concept") +
        " — " + concept.code + " / TERM_ID " + result.termId +
        ". Available for departmental mapping after clinical review; no Care2000 records changed."
      );
      setAttest(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to register the DHA concept.");
    } finally {
      setRegistrationBusy(null);
    }
  }

  function registrationEligible(row: LiveConcept) {
    return system === "HPT"
      ? /^[A-Z]{2}\d+(?:-\d+)?$/.test(row.code)
      : /^\d{1,7}-\d$/.test(row.code);
  }

  return (
    <section className="card p-5 mt-5">
      <div className="eyebrow">External catalogue · DHA UAT</div>
      <h2 className="section-title mt-2">
        DHA Live Search — {system === "RADIOLOGY" ? "Radiology (LOINC imaging)" : system}
      </h2>
      <p className="text-sm text-slate-600 mt-2">
        Live concepts from DHA Terminology Service
        ({system === "HPT" ? "MOH-PPB / HPT" : "Regenstrief / LOINC"}).
        The existing local TERM_ID is shown only when the exact source code is found under the same terminology system in Oracle.
        Searching is read-only. An authorized user may explicitly register a missing genuine code in Oracle; this does not create or approve mappings. Departmental workflows remain separate.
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
          disabled={busy || registrationBusy !== null}
          onChange={e => {
            setSystem(e.target.value as "LOINC" | "HPT" | "RADIOLOGY");
            setQuery("");
            setRows([]);
            setSearched(false);
            setError("");
            setRegistrationMessage("");
            setAttest(false);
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
          disabled={registrationBusy !== null}
          value={query}
          onChange={e => {
            setQuery(e.target.value);
            setRows([]);
            setSearched(false);
            setError("");
            setRegistrationMessage("");
            setAttest(false);
          }}
        />
        <button className="btn-primary" type="submit" disabled={busy || registrationBusy !== null || query.trim().length < 2}>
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
            disabled={busy || registrationBusy !== null}
            value={KPS_RADIOLOGY_CODE_SET.has(query.trim()) ? query.trim() : ""}
            onChange={e => {
              setQuery(e.target.value);
              setRows([]);
              setSearched(false);
              setError("");
              setRegistrationMessage("");
              setAttest(false);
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

      {canRegister && rows.some(row => row.matchStatus === "NOT_IN_ORACLE" && registrationEligible(row)) && (
        <label className="mt-3 flex items-start gap-2 text-xs text-amber-800">
          <input type="checkbox" checked={attest} disabled={registrationBusy !== null}
            onChange={e => setAttest(e.target.checked)} />
          I reviewed the selected DHA concept and its clinical applicability. DHA search results
          do not independently establish active status; I authorize its registration as active in
          the local catalogue, subject to departmental review before any Care2000 mapping.
        </label>
      )}
      {registrationMessage && (
        <div className="notice mt-3" role="status">{registrationMessage}</div>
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
              <tr><th>{system === "RADIOLOGY" ? "LOINC imaging" : system} code</th><th>Description</th><th>Oracle TERM_ID</th><th>Match status</th><th>Source</th>{canRegister && <th>Local catalogue action</th>}</tr>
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
                  {canRegister && (
                    <td>
                      {r.matchStatus === "NOT_IN_ORACLE" && registrationEligible(r) ? (
                        <button
                          className="btn-secondary"
                          disabled={!attest || registrationBusy !== null}
                          onClick={() => registerMissingConcept(r)}
                          type="button"
                        >
                          {registrationBusy === r.code ? "Verifying DHA…" : "Register in Oracle"}
                        </button>
                      ) : (
                        <span className="text-xs text-slate-500">
                          {r.matchStatus === "DUPLICATE_LOCAL" ? "Resolve local duplicates" :
                           r.matchStatus === "MATCHED" ? "Existing TERM_ID" :
                           "Non-registerable LOINC Part/code"}
                        </span>
                      )}
                    </td>
                  )}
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
        Registration is an explicit permission-controlled step only; no mapping,
        approval or Care2000 write-back action is available here.
      </p>
    </section>
  );
}

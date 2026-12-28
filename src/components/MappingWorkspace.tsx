"use client";

import { useEffect, useMemo, useState } from "react";

type Session = {
  id: string;
  username: string;
  displayName: string;
  role: string;
  department: string | null;
  permissions: string[];
};

type Source = {
  careCode: string;
  description: string;
  department?: string;
  activityStatus: string;
  attributes: Record<string, unknown>;
};

type Category = {
  code: string;
  label: string;
  count?: number;
};

type Term = {
  termId: number;
  system: string;
  code: string;
  display: string;
  conceptType?: string | null;
  activeFlag?: string;
  retiredFlag?: string;
  versionNo?: string | null;
};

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
  submittedBy?: { displayName: string } | null;
  approvedBy?: { displayName: string } | null;
  reviewComment?: string | null;
};

function toDept(v: string) {
  return v
    .replace("LABORATORY", "Laboratory")
    .replace("PHARMACY", "Pharmacy")
    .replace("RADIOLOGY", "Radiology");
}

function terminologyFor(department: string) {
  if (department === "PHARMACY") return "HPT";
  // Radiology maps to real LOINC imaging study codes, not TEST-SCT demo concepts.
  if (department === "LABORATORY" || department === "RADIOLOGY") return "LOINC";
  return "";
}

function statusClass(status: string) {
  if (status === "APPROVED" || status === "APPLIED") return "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200";
  if (status === "SUBMITTED") return "bg-blue-50 text-blue-700 ring-1 ring-blue-200";
  if (status === "RETURNED") return "bg-amber-50 text-amber-700 ring-1 ring-amber-200";
  if (status === "FAILED" || status === "CANCELLED") return "bg-rose-50 text-rose-700 ring-1 ring-rose-200";
  return "bg-slate-100 text-slate-700 ring-1 ring-slate-200";
}

export default function MappingWorkspace({ session }: { session: Session }) {
  const [department, setDepartment] = useState(session.department || "PHARMACY");
  const [q, setQ] = useState("");
  const [activity, setActivity] = useState("ALL");
  const [mappingState, setMappingState] = useState("");
  const [category, setCategory] = useState("");
  const [categories, setCategories] = useState<Category[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState<Source[]>([]);
  const [selected, setSelected] = useState<Source | null>(null);
  const [terms, setTerms] = useState<Term[]>([]);
  const [termQ, setTermQ] = useState("");
  const [message, setMessage] = useState("");
  const [mappings, setMappings] = useState<Mapping[]>([]);
  const [busyTermId, setBusyTermId] = useState<number | null>(null);
  const [correctingId, setCorrectingId] = useState<string | null>(null);

  const standard = terminologyFor(department);
  const canMap =
    session.role === "ADMIN" ||
    session.permissions.includes("mapping.create") ||
    session.permissions.includes("*");

  async function load() {
    setLoading(true);
    try {
      const p = new URLSearchParams({
        department,
        q,
        activity,
        category,
        mappingState,
        page: String(page),
        pageSize: String(pageSize),
      });
      const r = await fetch(`/api/source/records?${p}`, { cache: "no-store" });
      const j = await r.json();
      if (!r.ok) {
        setMessage(j.error || "Source error");
        setRows([]);
        setTotal(0);
        setTotalPages(1);
        return;
      }
      setRows(j.records || []);
      setTotal(Number(j.total || 0));
      setTotalPages(Math.max(1, Number(j.totalPages || 1)));
      setMessage(j.configRequired ? j.message || "Source query requires configuration" : "");
    } finally {
      setLoading(false);
    }
  }

  async function loadCategories() {
    const p = new URLSearchParams({ department });
    const r = await fetch(`/api/source/categories?${p}`, { cache: "no-store" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      setCategories([]);
      return;
    }
    setCategories(j.categories || []);
  }

  async function loadMappings() {
    const r = await fetch(`/api/mappings?department=${department}`, { cache: "no-store" });
    const j = await r.json();
    if (!r.ok) {
      setMessage(j.error || "Mapping query failed");
      setMappings([]);
      return;
    }
    setMappings(j);
  }

  useEffect(() => {
    setCategory("");
    setPage(1);
    setSelected(null);
    setTermQ("");
    setTerms([]);
    setCorrectingId(null);
    loadCategories();
    loadMappings();
  }, [department]);

  useEffect(() => {
    const t = setTimeout(load, q.trim() ? 300 : 0);
    return () => clearTimeout(t);
  }, [department, activity, category, mappingState, page, pageSize, q]);

  async function search() {
    if (termQ.trim().length < 2) {
      setTerms([]);
      return;
    }
    const r = await fetch(
      `/api/terminologies/search?${new URLSearchParams({
        system: standard,
        q: termQ,
      })}`,
      { cache: "no-store" }
    );
    const j = await r.json();
    if (!r.ok) {
      setMessage(j.error || "Terminology search failed");
      return;
    }
    setTerms(j.results || []);
    setMessage(j.message || "");
  }

  useEffect(() => {
    const t = setTimeout(search, 250);
    return () => clearTimeout(t);
  }, [termQ, standard]);

  const selectedMappings = useMemo(
    () => (selected ? mappings.filter(m => m.careCode === selected.careCode) : []),
    [selected, mappings]
  );
  const hasReturnedMapping = selectedMappings.some(m => m.status === "RETURNED");

  const mappingStatusByCode = useMemo(() => {
    const out = new Map<string, string>();
    for (const m of mappings) {
      if (!out.has(m.careCode)) out.set(m.careCode, m.status);
    }
    return out;
  }, [mappings]);

  const firstRow = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const lastRow = Math.min(page * pageSize, total);

  async function map(term: Term) {
    if (!selected) return;
    setBusyTermId(term.termId);
    try {
      const url = correctingId
        ? `/api/mappings/${correctingId}/correct`
        : "/api/mappings";
      const body = correctingId
        ? { termId: term.termId }
        : {
            department,
            careCode: selected.careCode,
            termId: term.termId,
          };
      const r = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = await r.json();
      if (!r.ok) {
        alert(j.error || "Mapping failed");
        return;
      }
      await loadMappings();
      if (correctingId) {
        setCorrectingId(null);
        setMessage("Correction saved as DRAFT. Review it, then submit for approval.");
      }
    } finally {
      setBusyTermId(null);
    }
  }

  async function submit(id: string) {
    const r = await fetch(`/api/mappings/${id}/submit`, { method: "POST" });
    const j = await r.json();
    if (!r.ok) {
      alert(j.error || "Submit failed");
      return;
    }
    await loadMappings();
  }

  function suggest() {
    if (!selected) return;
    const cleaned = selected.description
      .replace(/\b\d+(\.\d+)?\s*(MG|MCG|G|ML|IU|%)\b/gi, " ")
      .replace(/[^A-Za-z0-9]+/g, " ")
      .trim();
    const word =
      cleaned
        .split(/\s+/)
        .find(x => x.length >= 4) ||
      cleaned.split(/\s+/)[0] ||
      selected.description;
    setTermQ(word);
  }

  return (
    <div className="space-y-4">
      <section className="hero-panel">
        <div>
          <div className="eyebrow">Terminology mapping</div>
          <h1 className="page-title">Map Care2000 to approved standards</h1>
          <p className="page-subtitle">
            Select a Care2000 record, create a draft against the correct terminology concept,
            then submit it for independent departmental approval.
          </p>
        </div>
        <div className="hidden lg:flex items-center gap-2 text-xs font-bold text-slate-500">
          <span className="status-pill bg-slate-100 text-slate-700 ring-1 ring-slate-200">1 · DRAFT</span>
          <span>→</span>
          <span className="status-pill bg-blue-50 text-blue-700 ring-1 ring-blue-200">2 · SUBMITTED</span>
          <span>→</span>
          <span className="status-pill bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200">3 · APPROVED</span>
          <span>→</span>
          <span className="status-pill bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200">4 · APPLIED</span>
        </div>
      </section>

      <div className="mapping-workspace-grid">
      <section className="card overflow-hidden">
        <div className="p-4 border-b border-slate-100 bg-slate-50/50 space-y-3">
          <div className="mapping-filter-grid">
            <select
              disabled={!!session.department && session.role !== "ADMIN"}
              value={department}
              onChange={e => setDepartment(e.target.value)}
              className="input"
            >
              <option value="PHARMACY">Pharmacy products</option>
              <option value="LABORATORY">Laboratory services</option>
              <option value="RADIOLOGY">Radiology</option>
            </select>

            <select
              value={category}
              onChange={e => {
                setCategory(e.target.value);
                setPage(1);
                setSelected(null);
              }}
              className="input"
            >
              <option value="">All categories ({total || "all"})</option>
              {categories.map(x => (
                <option key={x.code} value={x.code}>
                  {x.label}{x.count !== undefined ? ` (${x.count})` : ""}
                </option>
              ))}
            </select>

            <select
              value={activity}
              onChange={e => {
                setActivity(e.target.value);
                setPage(1);
                setSelected(null);
              }}
              className="input"
            >
              <option value="ALL">All source status</option>
              <option value="ACTIVE">Active</option>
              <option value="INACTIVE">Inactive</option>
              <option value="UNKNOWN">Unknown</option>
            </select>

            <select
              value={mappingState}
              onChange={e => {
                setMappingState(e.target.value);
                setPage(1);
                setSelected(null);
              }}
              className="input"
            >
              <option value="">All mapping states</option>
              <option value="UNMAPPED">Unmapped</option>
              <option value="DRAFT">Draft</option>
              <option value="SUBMITTED">Submitted</option>
              <option value="APPROVED">Approved</option>
              <option value="RETURNED">Returned for correction</option>
              <option value="APPLIED">Applied</option>
            </select>

            <select
              value={pageSize}
              onChange={e => {
                setPageSize(Number(e.target.value));
                setPage(1);
                setSelected(null);
              }}
              className="input"
              aria-label="Rows per page"
            >
              <option value={25}>25 / page</option>
              <option value={50}>50 / page</option>
              <option value={100}>100 / page</option>
            </select>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              value={q}
              onChange={e => {
                setQ(e.target.value);
                setPage(1);
                setSelected(null);
              }}
              className="input"
              placeholder={department === "PHARMACY"
                ? "Quick search: product code, description or category"
                : department === "LABORATORY"
                  ? "Quick search: service code, description or procedure group"
                  : "Quick search: Care code or description"}
            />
            <button onClick={load} className="btn-secondary min-w-[92px]" disabled={loading}>
              {loading ? "Loading…" : "Refresh"}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span>
              Showing <b className="text-slate-700">{firstRow}-{lastRow}</b> of <b className="text-slate-700">{total}</b>
              {category && <> · Category: <b className="text-slate-700">{categories.find(x => x.code === category)?.label || category}</b></>}
            </span>
            <span>Search updates automatically as you type.</span>
          </div>
        </div>

        {message && (
          <div className="m-3 p-3 rounded-lg bg-amber-50 text-sm text-amber-900">
            {message}
          </div>
        )}

        <div className="mapping-list-scroll">
          <table className="mapping-list-table">
            <thead className="sticky top-0 z-10 bg-slate-100">
              <tr>
                <th>Care code</th>
                <th>Description</th>
                <th>Care TERM_ID</th>
                <th>Mapping</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => {
                const rowState = String(
                  r.attributes?.mappingState || mappingStatusByCode.get(r.careCode) || "UNMAPPED"
                );
                const categoryLabel = String(
                  r.attributes?.categoryName || r.attributes?.categoryCode || "Uncategorized"
                );
                return (
                  <tr
                    key={r.careCode}
                    onClick={() => setSelected(r)}
                    onKeyDown={e => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelected(r);
                      }
                    }}
                    tabIndex={0}
                    className={`mapping-list-row ${
                      selected?.careCode === r.careCode ? "mapping-list-row-selected" : ""
                    }`}
                  >
                    <td className="mapping-code-cell">
                      <span className="mapping-code-link">{r.careCode}</span>
                    </td>
                    <td className="mapping-description-cell">
                      <div className="mapping-description">{r.description}</div>
                      <div className="mapping-row-meta">
                        <span>{categoryLabel}</span>
                        {r.activityStatus && r.activityStatus !== "UNKNOWN" && (
                          <>
                            <span className="mapping-meta-dot">•</span>
                            <span>{r.activityStatus}</span>
                          </>
                        )}
                      </div>
                    </td>
                    <td className="mapping-term-cell">
                      {r.attributes?.existingTermId ? (
                        <span className="status-pill bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200">
                          {String(r.attributes.existingTermId)}
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="mapping-state-cell">
                      {rowState !== "UNMAPPED" ? (
                        <span className={`status-pill ${statusClass(rowState)}`}>
                          {rowState}
                        </span>
                      ) : (
                        <span className="text-[10px] font-bold text-slate-400">UNMAPPED</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="p-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 bg-white">
          <div className="text-xs text-slate-500">
            Page <b className="text-slate-700">{page}</b> of <b className="text-slate-700">{totalPages}</b>
          </div>
          <div className="flex items-center gap-2">
            <button
              className="btn-secondary"
              disabled={page <= 1 || loading}
              onClick={() => {
                setPage(p => Math.max(1, p - 1));
                setSelected(null);
              }}
            >
              Previous
            </button>
            <button
              className="btn-secondary"
              disabled={page >= totalPages || loading}
              onClick={() => {
                setPage(p => Math.min(totalPages, p + 1));
                setSelected(null);
              }}
            >
              Next
            </button>
          </div>
        </div>
      </section>

      <aside className="card mapping-detail-panel min-w-0">
        {!selected ? (
          <p className="text-slate-500">Select a Care2000 record.</p>
        ) : (
          <>
            <div className="text-xs uppercase text-slate-500">{toDept(department)}</div>
            <h2 className="mapping-detail-title font-bold mt-1">
              {selected.careCode} · {selected.description}
            </h2>

            {selected.attributes?.existingTermId ? (
              <div className="mt-3 p-3 rounded-xl border border-indigo-200 bg-indigo-50/60">
                <div className="text-[10px] uppercase tracking-wider font-bold text-indigo-600">
                  Care2000 synchronized
                </div>
                <div className="mt-1 font-semibold text-indigo-950">
                  TERM_ID {String(selected.attributes.existingTermId)}
                </div>
                <div className="text-xs text-indigo-700 mt-1">
                  {department === "PHARMACY"
                    ? "This value is currently stored in QUEST.PR_PRODUCT.TERM_ID."
                    : "This value is currently stored in CARE.ORG_INS_PROCEDURE.TERM_ID for this logical service."}
                </div>
              </div>
            ) : (
              <div className="mt-3 p-3 rounded-xl border border-slate-200 bg-slate-50">
                <div className="text-[10px] uppercase tracking-wider font-bold text-slate-500">
                  Care2000 TERM_ID
                </div>
                <div className="mt-1 text-sm text-slate-600">Not yet applied to the Care master record.</div>
              </div>
            )}

            <div className="mt-3 p-3 bg-slate-50 rounded-lg text-xs break-words">
              {Object.entries(selected.attributes || {})
                .filter(([k]) => !["existingTermId", "categoryName"].includes(k))
                .map(([k, v]) => `${k}: ${String(v ?? "")}`)
                .join(" · ") || "No extra source attributes"}
            </div>

            <h3 className="font-semibold mt-4">Existing mappings</h3>
            <div className="space-y-2 mt-2">
              {selectedMappings.length === 0 ? (
                <p className="text-sm text-slate-500">No mappings yet.</p>
              ) : (
                selectedMappings.map(m => (
                  <div key={m.id} className="border border-slate-200 rounded-xl p-3 text-sm bg-slate-50/40">
                    <div className="font-medium">
                      TERM_ID {m.termId} · {m.standardSystem} · {m.standardCode}
                    </div>
                    <div>{m.standardDisplay}</div>
                    <div className="flex flex-wrap items-center gap-2 mt-2">
                      <span className={`status-pill ${statusClass(m.status)}`}>{m.status}</span>
                      {m.mappedBy?.displayName && <span className="text-xs text-slate-500">by {m.mappedBy.displayName}</span>}
                    </div>
                    {m.status === "RETURNED" && m.reviewComment && (
                      <div className="mt-2 p-2 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-900">
                        <b>Correction required:</b> {m.reviewComment}
                      </div>
                    )}
                    {m.status === "RETURNED" && canMap && (
                      <div className="mt-3">
                        <button
                          onClick={() => {
                            setCorrectingId(m.id);
                            setTermQ("");
                            setTerms([]);
                            setMessage("Search for the correct terminology concept below, then choose Use as correction.");
                          }}
                          className="btn-secondary"
                        >
                          Choose replacement TERM_ID
                        </button>
                        {correctingId === m.id && (
                          <div className="mt-2 text-xs font-semibold text-blue-700">
                            Correction mode active for this workflow.
                          </div>
                        )}
                      </div>
                    )}
                    {m.status === "DRAFT" && canMap && (
                      <button
                        onClick={() => submit(m.id)}
                        className="btn-primary mt-3"
                      >
                        Submit for approval
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>

            {canMap && (
              <>
                <div className="flex items-center justify-between mt-5">
                  <h3 className="font-semibold">
                    {correctingId ? "Select replacement" : "Search"} {standard.replaceAll("_", " ")}
                  </h3>
                  <button
                    type="button"
                    onClick={suggest}
                    className="btn-secondary"
                  >
                    Suggest matches
                  </button>
                </div>

                {department === "RADIOLOGY" && (
                  <p className="text-xs text-amber-700 mt-2">
                    Select a real LOINC imaging study for this Care2000 service.
                    Not every LOINC search result represents imaging. Confirm modality,
                    anatomy and contrast with the Radiology reviewer before approval.
                    Synthetic TEST-SCT demo codes are not eligible.
                  </p>
                )}
                <p className="text-xs text-slate-500 mt-1">
                  {correctingId
                    ? "Choose the corrected active terminology concept. This will change the returned workflow back to DRAFT."
                    : hasReturnedMapping
                      ? "This Care record has a returned mapping. Select Choose replacement TERM_ID above before creating another mapping."
                      : "Only active terminology concepts are shown for new mappings."}
                </p>

                <input
                  value={termQ}
                  onChange={e => setTermQ(e.target.value)}
                  className="input mt-2"
                  placeholder="Type code or description (minimum 2 characters)"
                />

                <div className="space-y-2 mt-3 max-h-80 overflow-auto">
                  {terms.map(t => (
                    <div key={t.termId} className="border border-slate-200 rounded-xl p-3 text-sm hover:border-blue-200 hover:bg-blue-50/30 transition">
                      <div className="text-xs text-slate-500">
                        TERM_ID {t.termId} · {t.system} · {t.code}
                        {t.conceptType ? ` · ${t.conceptType}` : ""}
                      </div>
                      <div className="mt-1">{t.display}</div>
                      <button
                        onClick={() => map(t)}
                        disabled={busyTermId !== null || (hasReturnedMapping && !correctingId)}
                        className="btn-secondary mt-3 disabled:opacity-50"
                      >
                        {busyTermId === t.termId
                          ? correctingId ? "Saving correction…" : "Creating draft…"
                          : correctingId ? "Use as correction" : "Create draft"}
                      </button>
                    </div>
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </aside>
      </div>
    </div>
  );
}

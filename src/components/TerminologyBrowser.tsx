"use client";

import { useEffect, useMemo, useState } from "react";

type System = "HPT" | "LOINC" | "SNOMED_CT";
type Group = { code: string; label: string; count: number; active: number };
type Row = {
  termId: number;
  system: string;
  code: string;
  display: string;
  conceptType?: string | null;
  activeFlag?: string;
  retiredFlag?: string;
  versionNo?: string | null;
  groupCode?: string | null;
  groupName?: string | null;
  subgroupCode?: string | null;
  subgroupName?: string | null;
  updatedAt?: string | null;
};

const systems: Array<{ id:System; label:string; purpose:string }> = [
  { id: "HPT", label: "HPT", purpose: "Medicines & pharmaceutical terminology" },
  { id: "LOINC", label: "LOINC", purpose: "Laboratory & observation terminology" },
  { id: "SNOMED_CT", label: "SNOMED CT", purpose: "Clinical procedures & concepts" },
];

function sourceHelp(system:System) {
  if (system === "HPT") {
    return "Browse generic concepts, pharmaceutical products, active components, dosage forms, routes and units.";
  }
  if (system === "LOINC") {
    return "Browse by LOINC Class, then search by LOINC code or clinical display name.";
  }
  return "Browse clinical concepts by the hierarchy or semantic grouping supplied by the terminology source.";
}

export default function TerminologyBrowser() {
  const [system, setSystem] = useState<System>("HPT");
  const [groups, setGroups] = useState<Group[]>([]);
  const [group, setGroup] = useState("");
  const [status, setStatus] = useState<"ALL"|"ACTIVE"|"RETIRED">("ACTIVE");
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [selected, setSelected] = useState<Row|null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");

  async function loadGroups(nextSystem = system) {
    try {
      const r = await fetch(`/api/terminologies/groups?system=${encodeURIComponent(nextSystem)}`, { cache:"no-store" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Failed to load groups");
      setGroups(j.groups || []);
      if (j.message) setMessage(j.message);
    } catch(e) {
      setGroups([]);
      setMessage(e instanceof Error ? e.message : "Failed to load groups");
    }
  }

  async function load() {
    setLoading(true);
    try {
      const p = new URLSearchParams({
        system, q, group, status,
        page: String(page),
        pageSize: String(pageSize),
      });
      const r = await fetch(`/api/terminologies/browse?${p}`, { cache:"no-store" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Terminology browse failed");
      setRows(j.records || []);
      setTotal(Number(j.total || 0));
      setTotalPages(Math.max(1, Number(j.totalPages || 1)));
      if (!j.groupingAvailable && !message) {
        setMessage("Grouping metadata has not been populated yet. Search and pagination still work.");
      }
    } catch(e) {
      setRows([]);
      setTotal(0);
      setTotalPages(1);
      setMessage(e instanceof Error ? e.message : "Terminology browse failed");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setGroup("");
    setQ("");
    setPage(1);
    setSelected(null);
    setMessage("");
    loadGroups(system);
  }, [system]);

  useEffect(() => {
    const t = setTimeout(load, q.trim() ? 250 : 0);
    return () => clearTimeout(t);
  }, [system, group, status, page, pageSize, q]);

  const currentSystem = useMemo(() => systems.find(x => x.id === system)!, [system]);
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, total);

  return (
    <div className="space-y-4">
      <section className="hero-panel terminology-browser-hero">
        <div>
          <div className="eyebrow">Terminology browser</div>
          <h1 className="page-title">Browse approved terminology</h1>
          <p className="page-subtitle">
            Explore the complete terminology catalogue independently of a Care2000 mapping.
            Search by code or name, filter by source grouping and inspect the stable TERM_ID.
          </p>
        </div>
      </section>

      <section className="card overflow-hidden">
        <div className="terminology-source-tabs">
          {systems.map(s => (
            <button
              key={s.id}
              onClick={() => setSystem(s.id)}
              className={`terminology-source-tab ${system === s.id ? "terminology-source-tab-active" : ""}`}
            >
              <b>{s.label}</b>
              <span>{s.purpose}</span>
            </button>
          ))}
        </div>

        <div className="p-4 border-t border-slate-100 bg-slate-50/60">
          <div className="text-sm font-semibold text-slate-800">{currentSystem.label}</div>
          <div className="text-xs text-slate-500 mt-1">{sourceHelp(system)}</div>

          <div className="terminology-filter-grid mt-4">
            <input
              className="input terminology-search"
              value={q}
              onChange={e => { setQ(e.target.value); setPage(1); setSelected(null); }}
              placeholder="Search code or terminology name"
            />

            <select
              className="input"
              value={group}
              onChange={e => { setGroup(e.target.value); setPage(1); setSelected(null); }}
            >
              <option value="">All groups ({groups.reduce((a,g)=>a+Number(g.count||0),0) || total || "all"})</option>
              {groups.map(g => (
                <option key={g.code} value={g.code}>
                  {g.label} ({Number(g.count).toLocaleString()})
                </option>
              ))}
            </select>

            <select
              className="input"
              value={status}
              onChange={e => { setStatus(e.target.value as "ALL"|"ACTIVE"|"RETIRED"); setPage(1); setSelected(null); }}
            >
              <option value="ACTIVE">Active only</option>
              <option value="RETIRED">Retired only</option>
              <option value="ALL">All statuses</option>
            </select>

            <select
              className="input"
              value={pageSize}
              onChange={e => { setPageSize(Number(e.target.value)); setPage(1); setSelected(null); }}
            >
              <option value={25}>25 / page</option>
              <option value={50}>50 / page</option>
              <option value={100}>100 / page</option>
            </select>
          </div>

          <div className="mt-3 flex flex-wrap justify-between gap-2 text-xs text-slate-500">
            <span>Showing <b className="text-slate-700">{first}-{last}</b> of <b className="text-slate-700">{total.toLocaleString()}</b></span>
            <span>{loading ? "Loading…" : "Search updates automatically as you type."}</span>
          </div>
        </div>

        {message && <div className="notice m-4">{message}</div>}

        <div className="hidden md:block overflow-auto max-h-[620px]">
          <table className="data-table min-w-[850px]">
            <thead className="sticky top-0 z-10">
              <tr>
                <th>TERM_ID</th>
                <th>Code</th>
                <th>Display</th>
                <th>Group</th>
                <th>Subgroup</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.termId} onClick={() => setSelected(r)} className="cursor-pointer">
                  <td><span className="code-chip">{r.termId}</span></td>
                  <td className="font-medium text-slate-700">{r.code}</td>
                  <td>{r.display}</td>
                  <td>{r.groupName || r.groupCode || "—"}</td>
                  <td>{r.subgroupName || r.subgroupCode || "—"}</td>
                  <td>
                    <span className={`status-pill ${r.retiredFlag === "Y" ? "bg-amber-50 text-amber-700 ring-1 ring-amber-200" : "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"}`}>
                      {r.retiredFlag === "Y" ? "RETIRED" : "ACTIVE"}
                    </span>
                  </td>
                </tr>
              ))}
              {!loading && rows.length === 0 && (
                <tr><td colSpan={6} className="empty-state">No terminology concepts match these filters.</td></tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="md:hidden divide-y divide-slate-100">
          {rows.map(r => (
            <button key={r.termId} onClick={() => setSelected(r)} className="terminology-mobile-row">
              <div className="flex justify-between gap-3">
                <span className="code-chip">TERM_ID {r.termId}</span>
                <span className="text-[10px] font-bold text-slate-500">{r.code}</span>
              </div>
              <div className="font-semibold text-left text-slate-900 mt-2">{r.display}</div>
              <div className="text-xs text-left text-slate-500 mt-1">
                {r.groupName || r.groupCode || "Ungrouped"}
                {(r.subgroupName || r.subgroupCode) ? ` · ${r.subgroupName || r.subgroupCode}` : ""}
              </div>
            </button>
          ))}
          {!loading && rows.length === 0 && <div className="empty-state">No terminology concepts match these filters.</div>}
        </div>

        <div className="p-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-slate-500">Page <b>{page}</b> of <b>{totalPages}</b></span>
          <div className="flex gap-2">
            <button className="btn-secondary" disabled={page <= 1 || loading} onClick={() => { setPage(p=>Math.max(1,p-1)); setSelected(null); }}>Previous</button>
            <button className="btn-secondary" disabled={page >= totalPages || loading} onClick={() => { setPage(p=>Math.min(totalPages,p+1)); setSelected(null); }}>Next</button>
          </div>
        </div>
      </section>

      {selected && (
        <section className="card p-5">
          <div className="eyebrow">Concept details</div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className="code-chip">TERM_ID {selected.termId}</span>
            <span className="text-sm font-bold text-slate-800">{selected.system}</span>
            <span className="text-sm text-slate-500">{selected.code}</span>
          </div>
          <h2 className="section-title mt-3">{selected.display}</h2>
          <div className="terminology-detail-grid mt-4">
            <div><small>Group</small><b>{selected.groupName || selected.groupCode || "—"}</b></div>
            <div><small>Subgroup</small><b>{selected.subgroupName || selected.subgroupCode || "—"}</b></div>
            <div><small>Version</small><b>{selected.versionNo || "—"}</b></div>
            <div><small>Status</small><b>{selected.retiredFlag === "Y" ? "Retired" : "Active"}</b></div>
          </div>
        </section>
      )}
    </div>
  );
}

import http from "node:http";
import https from "node:https";
export type SourceRecord = {
  careCode: string;
  description: string;
  department?: string;
  activityStatus: "ACTIVE" | "INACTIVE" | "UNKNOWN";
  attributes: Record<string, unknown>;
};

export type SourceCategory = {
  code: string;
  label: string;
  count?: number;
};

export type SourceRecordPage = {
  records: SourceRecord[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  configRequired?: boolean;
  message?: string;
};

export type TerminologyConcept = {
  termId: number;
  system: string;
  code: string;
  display: string;
  conceptType?: string | null;
  activeFlag?: string;
  retiredFlag?: string;
  versionNo?: string | null;
};

export type OracleMapping = {
  id: string;
  siteCode: string;
  department: string;
  targetTable?: string;
  targetKeyColumn?: string;
  careCode: string;
  careDescription: string;
  termId: number;
  standardSystem: string;
  standardCode: string;
  standardDisplay: string;
  status: string;
  mappedBy?: { displayName: string } | null;
  submittedBy?: { displayName: string } | null;
  approvedBy?: { displayName: string } | null;
  mappedAt?: string | null;
  submittedAt?: string | null;
  approvedAt?: string | null;
  reviewComment?: string | null;
  appliedBy?: string | null;
  appliedAt?: string | null;
  updatedAt?: string | null;
};

function config() {
  const base = process.env.REPORTING_SERVICE_URL;
  if (!base) throw new Error("REPORTING_SERVICE_URL is not configured.");
  const token = process.env.REPORTING_SERVICE_TOKEN;
  if (!token) throw new Error("REPORTING_SERVICE_TOKEN is not configured.");
  return { base, token };
}

async function internalFetch<T>(pathname: string, init?: RequestInit): Promise<T> {
  const { base, token } = config();
  const url = new URL(pathname, base);
  const headers = new Headers(init?.headers);
  headers.set("x-internal-token", token);
  if (init?.body && !headers.has("content-type")) headers.set("content-type", "application/json");

  const res = await fetch(url, {
    ...init,
    headers,
    cache: "no-store",
  });

  if (!res.ok) {
    let message = `Reporting service ${res.status}`;
    try {
      const j = await res.json();
      if (j?.error) message = j.error;
    } catch {
      const t = await res.text().catch(() => "");
      if (t) message = t;
    }
    throw new Error(message);
  }

  return (await res.json()) as T;
}

export async function fetchSourceRecords(params: {
  department: string;
  q?: string;
  activity?: string;
  category?: string;
  mappingState?: string;
  page?: number;
  pageSize?: number;
}) {
  const { base } = config();
  const url = new URL("/records", base);
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
  });
  return internalFetch<SourceRecordPage>(url.pathname + url.search);
}

export async function fetchSourceCategories(department: string) {
  const { base } = config();
  const url = new URL("/record-categories", base);
  url.searchParams.set("department", department);
  return internalFetch<{ categories: SourceCategory[] }>(url.pathname + url.search);
}

export async function searchTerminology(params: {
  system: string;
  q: string;
  includeInactive?: boolean;
  limit?: number;
}) {
  const { base } = config();
  const url = new URL("/terminologies/search", base);
  url.searchParams.set("system", params.system);
  url.searchParams.set("q", params.q);
  if (params.includeInactive) url.searchParams.set("includeInactive", "true");
  if (params.limit) url.searchParams.set("limit", String(params.limit));
  return internalFetch<{ results: TerminologyConcept[]; message?: string }>(
    url.pathname + url.search
  );
}


// Exact-match read-only reconciliation for LOINC and HPT source codes.
export async function lookupOracleTerminologyCodes(system: "LOINC" | "HPT", codes: string[]) {
  if (!Array.isArray(codes) || codes.length < 1 || codes.length > 25) {
    throw new Error("A batch of 1 to 25 terminology codes is required.");
  }
  const { base } = config();
  const url = new URL("/terminologies/lookup-codes", base);
  url.searchParams.set("system", system);
  url.searchParams.set("codes", codes.join(","));
  return internalFetch<{ matches: Array<{
    code: string; termId: number; display: string;
    activeFlag?: string; retiredFlag?: string; versionNo?: string;
  }> }>(url.pathname + url.search);
}

// Existing LOINC audit client remains available.
export async function lookupOracleLoincCodes(codes: string[]) {
  if (!Array.isArray(codes) || codes.length < 1 || codes.length > 25) {
    throw new Error("A batch of 1 to 25 LOINC codes is required.");
  }
  const { base } = config();
  const url = new URL("/terminologies/lookup-loinc-codes", base);
  url.searchParams.set("codes", codes.join(","));
  return internalFetch<{ matches: Array<{ code: string; termId: number; display: string }> }>(
    url.pathname + url.search
  );
}

export type TerminologyBrowseRecord = TerminologyConcept & {
  groupCode?: string | null;
  groupName?: string | null;
  subgroupCode?: string | null;
  subgroupName?: string | null;
  updatedAt?: string | null;
};

export type TerminologyBrowseGroup = {
  code: string;
  label: string;
  count: number;
  active: number;
};

export async function browseTerminology(params: {
  system: string;
  q?: string;
  group?: string;
  status?: "ALL" | "ACTIVE" | "RETIRED";
  page?: number;
  pageSize?: number;
}) {
  const { base } = config();
  const url = new URL("/terminologies/browse", base);
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
  });
  return internalFetch<{
    records: TerminologyBrowseRecord[];
    total: number;
    page: number;
    pageSize: number;
    totalPages: number;
    groupingAvailable: boolean;
  }>(url.pathname + url.search);
}

export async function getTerminologyGroups(system: string) {
  const { base } = config();
  const url = new URL("/terminologies/groups", base);
  url.searchParams.set("system", system);
  return internalFetch<{
    groups: TerminologyBrowseGroup[];
    message?: string;
  }>(url.pathname + url.search);
}

export async function getTerminologySummary() {
  return internalFetch<{
    systems: Array<{
      system: string;
      total: number;
      active: number;
      retired: number;
      minTermId: number;
      maxTermId: number;
      lastUpdated: string | null;
    }>;
  }>("/terminologies/summary");
}

export async function getTerminologyImportHistory(limit = 20) {
  return internalFetch<{
    history: Array<Record<string, unknown>>;
  }>(`/terminologies/import-history?limit=${encodeURIComponent(String(limit))}`);
}


function internalLongJsonPost<T>(pathname: string, body: unknown): Promise<T> {
  const { base, token } = config();
  const url = new URL(pathname, base);
  const transport = url.protocol === "https:" ? https : http;
  const payload = JSON.stringify(body);
  const timeoutMs = Math.max(
    60_000,
    Number(process.env.REPORTING_IMPORT_TIMEOUT_MS || 30 * 60 * 1000)
  );

  return new Promise<T>((resolve, reject) => {
    const req = transport.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || undefined,
        path: url.pathname + url.search,
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(payload),
          "x-internal-token": token,
        },
      },
      res => {
        const chunks: Buffer[] = [];
        res.on("data", chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          let parsed: any = null;
          try {
            parsed = raw ? JSON.parse(raw) : null;
          } catch {
            return reject(new Error(raw || `Reporting service ${res.statusCode || 500}`));
          }

          if ((res.statusCode || 500) < 200 || (res.statusCode || 500) >= 300) {
            return reject(new Error(parsed?.error || `Reporting service ${res.statusCode}`));
          }
          resolve(parsed as T);
        });
      }
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(
        `Terminology import exceeded ${Math.round(timeoutMs / 60000)} minutes. Check import history before retrying.`
      ));
    });
    req.on("error", reject);
    req.write(payload);
    req.end();
  });
}

export async function runTerminologyImport(payload: {
  filePath: string;
  source: "all" | "loinc" | "hpt" | "snomed";
  dryRun: boolean;
  fileName: string;
  sha256: string;
  actor: string;
}) {
  return internalLongJsonPost<Record<string, any>>("/terminologies/import", payload);
}

export async function listOracleMappings(params: {
  department?: string | null;
  status?: string | null;
  limit?: number;
}) {
  const { base } = config();
  const url = new URL("/mappings", base);
  if (params.department) url.searchParams.set("department", params.department);
  if (params.status) url.searchParams.set("status", params.status);
  if (params.limit) url.searchParams.set("limit", String(params.limit));
  return internalFetch<OracleMapping[]>(url.pathname + url.search);
}

export async function getOracleMapping(id: string) {
  return internalFetch<OracleMapping>(`/mappings/${encodeURIComponent(id)}`);
}

export async function createOracleMapping(payload: {
  siteCode: string;
  department: string;
  careCode: string;
  termId: number;
  actor: { username: string; displayName: string };
}) {
  return internalFetch<OracleMapping>("/mappings", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function submitOracleMapping(
  id: string,
  actor: { username: string; displayName: string }
) {
  return internalFetch<OracleMapping>(`/mappings/${encodeURIComponent(id)}/submit`, {
    method: "POST",
    body: JSON.stringify({ actor }),
  });
}

export async function reviewOracleMapping(
  id: string,
  payload: {
    decision: "APPROVE" | "RETURN";
    comment: string;
    actor: { username: string; displayName: string };
  }
) {
  return internalFetch<OracleMapping>(`/mappings/${encodeURIComponent(id)}/review`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}


export async function applyOracleMapping(
  id: string,
  actor: { username: string; displayName: string }
) {
  return internalFetch<OracleMapping>(`/mappings/${encodeURIComponent(id)}/apply`, {
    method: "POST",
    body: JSON.stringify({ actor }),
  });
}


export async function revokeOracleApproval(
  id: string,
  payload: {
    reason: string;
    actor: { username: string; displayName: string };
  }
) {
  return internalFetch<OracleMapping>(`/mappings/${encodeURIComponent(id)}/revoke-approval`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}


export async function correctOracleMapping(
  id: string,
  payload: {
    termId: number;
    actor: { username: string; displayName: string };
  }
) {
  return internalFetch<OracleMapping & { previousTermId: number }>(
    `/mappings/${encodeURIComponent(id)}/correct`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

export type ApplyResetPreview = {
  workflowId: string;
  department: string;
  careCode: string;
  termId: number;
  affectedRows: number;
  restoreNullRows: number;
  restoreExistingRows: number;
  eligible: boolean;
};

export async function previewOracleAppliedReset(id: string) {
  return internalFetch<ApplyResetPreview>(
    `/mappings/${encodeURIComponent(id)}/reset`
  );
}

export async function resetOracleAppliedMapping(
  id: string,
  payload: {
    reason: string;
    actor: { username: string; displayName: string };
  }
) {
  return internalFetch<OracleMapping & {
    restoredRows: number;
    previousNullRows: number;
    previousAssignedRows: number;
  }>(`/mappings/${encodeURIComponent(id)}/reset`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function registerOracleLiveConcept(payload: {
  system: "LOINC" | "HPT";
  code: string;
  display: string;
  sourceUrl: string;
  actor: string;
}): Promise<{
  created: boolean;
  system: "LOINC" | "HPT";
  code: string;
  display: string;
  termId: number;
  activeFlag: string;
}> {
  return internalFetch("/terminologies/register-live", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

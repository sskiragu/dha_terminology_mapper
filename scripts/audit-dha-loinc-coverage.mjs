// Bounded, read-only sample audit of DHA UAT LOINC against the existing Oracle catalogue.
// No Oracle DML, imports, or app feature changes. Run with Node 20+ and --env-file.
import { writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

function option(flag, fallback) {
  const i = process.argv.indexOf(flag);
  return i < 0 ? fallback : (process.argv[i + 1] || "");
}

const search = option("--search", "").trim();
const pages = Number(option("--pages", search ? "5" : "1"));
const pageSize = Number(option("--page-size", "20"));
if (!Number.isInteger(pages) || pages < 1 || pages > 5 ||
    !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 20 ||
    search.length > 100) {
  console.error("Usage: --pages 1..5 --page-size 1..20 [--search glucose]");
  process.exit(2);
}
if (!search && pages > 1) {
  console.error("DHA UAT ignored offset for an unfiltered LOINC search in testing.");
  console.error("Unfiltered audit is limited to page 1. Supply --search for multi-page auditing.");
  process.exit(2);
}

const clientId = process.env.DHA_TS_CLIENT_ID;
const clientSecret = process.env.DHA_TS_CLIENT_SECRET;
const internalToken = process.env.REPORTING_SERVICE_TOKEN;
const dhaBase = (process.env.DHA_TS_BASE_URL ||
  "https://ilm-dev.dha.go.ke/uat-middleware/api/v1").replace(/\/+$/, "") + "/";
const reportingBase = (process.env.REPORTING_SERVICE_URL ||
  "http://127.0.0.1:4101").replace(/\/+$/, "") + "/";

if (!clientId || !clientSecret || !internalToken) {
  console.error("Missing DHA_TS_CLIENT_ID, DHA_TS_CLIENT_SECRET or REPORTING_SERVICE_TOKEN.");
  console.error("Use Node --env-file=.env --env-file=.env.local. Never paste credentials into chat.");
  process.exit(2);
}
const reportingUrl = new URL(reportingBase);
if (!["127.0.0.1", "localhost", "[::1]"].includes(reportingUrl.hostname) ||
    !["http:", "https:"].includes(reportingUrl.protocol)) {
  console.error("For this UAT audit, REPORTING_SERVICE_URL must target the local loopback reporting service.");
  process.exit(2);
}
const dhaUrl = new URL(dhaBase);
if (dhaUrl.protocol !== "https:") {
  console.error("DHA_TS_BASE_URL must use HTTPS.");
  process.exit(2);
}

async function request(url, options = {}) {
  const res = await fetch(url, { ...options, cache: "no-store", signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error("HTTP " + res.status + " on " + new URL(url).pathname);
  const data = await res.json();
  if (!data || typeof data !== "object") throw new Error("Unexpected JSON response.");
  return data;
}

function csvCell(value) {
  const raw = String(value ?? "").replace(/\r?\n/g, " ").trim();
  // Prevent spreadsheet formula injection when a CSV is opened in Excel.
  const safe = /^[=+\-@\t]/.test(raw) ? "'" + raw : raw;
  return '"' + safe.replace(/"/g, '""') + '"';
}

async function main() {
  console.log("DHA LOINC read-only sample coverage audit");
  console.log("========================================");
  console.log("Sample cap:", pages * pageSize, "concepts");
  console.log("Search:", search || "(none; first page only, pagination unreliable)");
  console.log("Owner/source: Regenstrief / LOINC");

  const auth = await request(new URL("tenants/token", dhaBase), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret }),
  });
  if (typeof auth.access_token !== "string" || !auth.access_token) {
    throw new Error("DHA token response did not include access_token.");
  }
  console.log("Authentication: PASS");

  const collected = [];
  const seen = new Set();
  let completedPages = 0;
  let reachedEnd = false;
  for (let page = 0; page < pages; page++) {
    const url = new URL("clinical/concepts", dhaBase);
    url.searchParams.set("owner", "Regenstrief");
    url.searchParams.set("source", "LOINC");
    if (search) url.searchParams.set("search", search);
    url.searchParams.set("limit", String(pageSize));
    url.searchParams.set("offset", String(page * pageSize));
    const data = await request(url, {
      headers: { Authorization: "Bearer " + auth.access_token, Accept: "application/json" },
    });
    if (!Array.isArray(data.results)) throw new Error("DHA response had no results array.");
    const pageItems = data.results;
    completedPages++;
    let novel = 0;
    for (const item of pageItems) {
      if (!item || typeof item.code !== "string" ||
          typeof item.system !== "string" || typeof item.display !== "string") {
        continue;
      }
      const key = item.system + ":" + item.code;
      if (seen.has(key)) continue;
      novel++;
      seen.add(key);
      collected.push({ system: item.system, code: item.code, display: item.display });
    }
    console.log("DHA page", page + 1, "received:", pageItems.length, "new:", novel);
    if (page > 0 && pageItems.length && novel !== pageItems.length) {
      throw new Error("DHA pagination returned overlapping concepts. Audit stopped to avoid misleading coverage results.");
    }
    if (pageItems.length < pageSize) {
      reachedEnd = true;
      break;
    }
  }
  if (!collected.length) {
    console.log("No DHA concepts were returned. No CSV generated.");
    return;
  }

  const codes = [...new Set(collected
    .filter(x => x.system.includes("/sources/LOINC/") &&
      /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(x.code))
    .map(x => x.code))];

  const localByCode = new Map();
  for (let start = 0; start < codes.length; start += 25) {
    const url = new URL("terminologies/lookup-loinc-codes", reportingBase);
    url.searchParams.set("codes", codes.slice(start, start + 25).join(","));
    const response = await request(url, {
      headers: { "x-internal-token": internalToken, Accept: "application/json" },
    });
    if (!Array.isArray(response.matches)) throw new Error("Oracle lookup response had no matches.");
    if (response.matches.some(entry => !Object.hasOwn(entry, "activeFlag") ||
        !Object.hasOwn(entry, "retiredFlag") || !Object.hasOwn(entry, "versionNo"))) {
      throw new Error("Reporting service needs restarting to load the updated read-only lookup fields.");
    }
    for (const entry of response.matches) {
      const bucket = localByCode.get(entry.code) || [];
      bucket.push(entry);
      localByCode.set(entry.code, bucket);
    }
  }
  console.log("Oracle lookup: PASS");

  const rows = collected.map(dha => {
    const validSource = dha.system.includes("/sources/LOINC/");
    const matches = localByCode.get(dha.code) || [];
    const ids = [...new Set(matches.map(m => m.termId))];
    let status = "NOT_IN_ORACLE";
    if (!validSource) status = "UNEXPECTED_SOURCE";
    else if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(dha.code)) status = "INVALID_CODE";
    else if (ids.length > 1) status = "MULTIPLE_LOCAL_IDS";
    else if (ids.length === 1) {
      const local = matches[0];
      status = local.retiredFlag === "Y" || local.activeFlag !== "Y"
        ? "MATCHED_INACTIVE_OR_RETIRED" : "MATCHED_ACTIVE";
    }
    const local = ids.length === 1 ? matches[0] : null;
    return {
      code: dha.code,
      display: dha.display,
      type: dha.code.startsWith("LP") ? "LOINC_PART" : "LOINC_CODE",
      termId: local?.termId ?? "",
      localDisplay: local?.display ?? "",
      localActive: local?.activeFlag ?? "",
      localRetired: local?.retiredFlag ?? "",
      localVersion: local?.versionNo ?? "",
      status,
      descriptionDifference: local && local.display.trim() !== dha.display.trim() ? "REVIEW" : "",
    };
  });
  const counts = {};
  for (const row of rows) counts[row.status] = (counts[row.status] || 0) + 1;
  console.log("Unique DHA concepts checked:", rows.length);
  console.log("Results by match status:", JSON.stringify(counts));
  console.log("LOINC Part codes:", rows.filter(r => r.type === "LOINC_PART").length);
  console.log("Description differences for review:", rows.filter(r => r.descriptionDifference).length);
  console.log("Pages checked:", completedPages, "; end of results reached:", reachedEnd ? "yes" : "not confirmed");
  console.log("This is ONLY a bounded sample, not a full source-coverage percentage.");

  const headers = [
    "DHA_CODE", "DHA_DISPLAY", "CODE_TYPE", "ORACLE_TERM_ID", "ORACLE_DISPLAY",
    "LOCAL_ACTIVE", "LOCAL_RETIRED", "LOCAL_VERSION", "MATCH_STATUS", "DESCRIPTION_REVIEW"
  ];
  const keys = [
    "code", "display", "type", "termId", "localDisplay",
    "localActive", "localRetired", "localVersion", "status", "descriptionDifference"
  ];
  const csv = [
    headers.map(csvCell).join(","),
    ...rows.map(row => keys.map(k => csvCell(row[k])).join(",")),
  ].join("\r\n") + "\r\n";
  const fileName = "DHA_LOINC_sample_" + new Date().toISOString().replace(/[:.]/g, "-") + ".csv";
  const filePath = path.join(os.tmpdir(), fileName);
  await writeFile(filePath, csv, { encoding: "utf8", flag: "wx", mode: 0o600 });
  console.log("Excel-ready CSV:", filePath);
  console.log("No Oracle records were inserted, updated or deleted.");
}

main().catch(err => {
  console.error("Audit stopped:", err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});

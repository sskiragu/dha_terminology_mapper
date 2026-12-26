// Read-only DHA terminology lookup probe.
// This script does not load project .env files or access PostgreSQL/Oracle.
const base = (process.env.DHA_TS_BASE_URL ||
  "https://ilm-dev.dha.go.ke/uat-middleware/api/v1").replace(/\/$/, "");
const clientId = process.env.DHA_TS_CLIENT_ID || "";
const clientSecret = process.env.DHA_TS_CLIENT_SECRET || "";

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const owner = arg("owner", process.env.DHA_TS_OWNER || "Regenstrief");
const source = arg("source", process.env.DHA_TS_SOURCE || "LOINC");
const search = arg("search", "glucose");
const limit = 5;

function shortResponse(value, limitChars = 1800) {
  const raw = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return (raw || "").slice(0, limitChars);
}

if (!clientId || !clientSecret) {
  console.error("DHA_TS_CLIENT_ID and DHA_TS_CLIENT_SECRET are required in this PowerShell session.");
  console.error("Do not paste credentials in chat or command-line arguments.");
  process.exit(2);
}

console.log("DHA terminology read-only search");
console.log("================================");
console.log(`Owner: ${owner} | Source: ${source} | Search: ${search}`);
console.log("No local databases or mappings will be changed.");

try {
  const tokenResponse = await fetch(base + "/tenants/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret }),
    signal: AbortSignal.timeout(30000),
  });

  if (!tokenResponse.ok) {
    console.error(`Authentication: FAIL (HTTP ${tokenResponse.status})`);
    process.exit(3);
  }
  const tokenJson = await tokenResponse.json();
  if (typeof tokenJson.access_token !== "string" || !tokenJson.access_token) {
    console.error("Authentication response had no access_token.");
    process.exit(3);
  }
  console.log("Authentication: PASS");

  const url = new URL(base + "/clinical/concepts");
  url.searchParams.set("owner", owner);
  url.searchParams.set("source", source);
  url.searchParams.set("search", search);
  url.searchParams.set("limit", String(limit));
  url.searchParams.set("offset", "0");

  const response = await fetch(url, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${tokenJson.access_token}`,
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(30000),
  });
  console.log(`Terminology HTTP: ${response.status}`);
  const raw = await response.text();
  let data;
  try { data = JSON.parse(raw); } catch { data = null; }

  if (!response.ok) {
    console.log("Response (truncated; review before sharing):");
    console.log(shortResponse(data || raw, 600));
    console.log(
      "401/403: API entitlement/authorization; 400/404: request or owner/source might be wrong."
    );
    process.exitCode = 4;
  } else {
    console.log("Terminology GET: PASS");
    console.log("Response preview (first 1800 characters):");
    console.log(shortResponse(data || raw, 1800));
    console.log("This is read-only. No Oracle records were inserted or updated.");
  }
} catch (error) {
  console.error("Request failed:", error?.message || String(error));
  process.exitCode = 5;
}

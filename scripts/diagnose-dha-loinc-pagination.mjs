// Safe, read-only diagnostic for DHA Clinical Concepts limit/offset behavior.
// No Oracle connections, no database changes, and no credentials printed.
const base = (process.env.DHA_TS_BASE_URL ||
  "https://ilm-dev.dha.go.ke/uat-middleware/api/v1").replace(/\/+$/, "") + "/";
const clientId = process.env.DHA_TS_CLIENT_ID;
const clientSecret = process.env.DHA_TS_CLIENT_SECRET;
if (!clientId || !clientSecret) {
  console.error("Missing DHA_TS_CLIENT_ID or DHA_TS_CLIENT_SECRET in environment.");
  process.exit(2);
}
if (new URL(base).protocol !== "https:") {
  console.error("HTTPS DHA endpoint required.");
  process.exit(2);
}

async function getJson(url, init) {
  const res = await fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error("HTTP " + res.status + " for " + new URL(url).pathname);
  return res.json();
}

try {
  console.log("DHA LOINC pagination diagnostic — READ ONLY");
  const token = await getJson(new URL("tenants/token", base), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret }),
  });
  if (!token || typeof token.access_token !== "string" || !token.access_token) {
    throw new Error("Authentication response missing access token.");
  }
  console.log("Authentication: PASS");

  const cases = [
    { name: "A: all, offset 0", q: "", offset: 0, limit: 20 },
    { name: "B: all, offset 20", q: "", offset: 20, limit: 20 },
    { name: "C: glucose, offset 0", q: "glucose", offset: 0, limit: 10 },
    { name: "D: glucose, offset 10", q: "glucose", offset: 10, limit: 10 },
  ];
  const outputs = [];
  for (const c of cases) {
    const url = new URL("clinical/concepts", base);
    url.searchParams.set("owner", "Regenstrief");
    url.searchParams.set("source", "LOINC");
    if (c.q) url.searchParams.set("search", c.q);
    url.searchParams.set("limit", String(c.limit));
    url.searchParams.set("offset", String(c.offset));
    const data = await getJson(url, {
      headers: { "Authorization": "Bearer " + token.access_token, Accept: "application/json" },
    });
    if (!Array.isArray(data.results)) throw new Error(c.name + " lacks results array.");
    const codes = data.results.map(r => r?.code).filter(c => typeof c === "string");
    outputs.push(codes);
    console.log(c.name);
    console.log("  returned:", codes.length,
      "| first:", codes[0] || "(none)",
      "| last:", codes.at(-1) || "(none)");
    const fields = ["count", "next", "previous", "page", "pageSize", "totalPages", "offset", "limit"];
    const metadata = {};
    for (const field of fields) {
      if (Object.hasOwn(data, field)) {
        const val = data[field];
        // Avoid exposing tokenized next links or other arbitrary strings.
        metadata[field] = val === null || typeof val === "number" || typeof val === "boolean"
          ? val
          : typeof val === "string" ? (val ? "[present]" : "[empty]") : "[object]";
      }
    }
    console.log("  metadata:", JSON.stringify(metadata));
  }
  function overlap(a, b) {
    if (!a.length || !b.length) return "n/a (one page empty)";
    return [...new Set(b)].filter(code => new Set(a).has(code)).length + "/" + [...new Set(b)].length;
  }
  console.log("Overlap A vs B:", overlap(outputs[0], outputs[1]));
  console.log("Overlap C vs D:", overlap(outputs[2], outputs[3]));
  if (outputs[0].length > 0 && outputs[1].length > 0 &&
      overlap(outputs[0], outputs[1]).startsWith(String(new Set(outputs[1]).size) + "/")) {
    console.log("Warning: offset 20 repeated all page-1 codes for unfiltered lookup.");
  }
  console.log("No Oracle access or changes. No token printed.");
} catch (err) {
  console.error("Diagnostic stopped:", err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
}

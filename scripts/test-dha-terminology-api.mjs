const base = (process.env.DHA_TS_BASE_URL ||
  "https://ilm-dev.dha.go.ke/uat-middleware/api/v1").replace(/\/$/, "");

const tokenUrl = base + "/tenants/token";
const clientId = process.env.DHA_TS_CLIENT_ID || "";
const clientSecret = process.env.DHA_TS_CLIENT_SECRET || "";

function line(label, value) {
  console.log(label.padEnd(24), value);
}

console.log("DHA Terminology API probe");
console.log("=========================");
line("Base URL:", base);

try {
  const started = Date.now();
  const connectivity = await fetch(tokenUrl, {
    method: "GET",
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
  });
  line("Network/TLS:", "PASS");
  line("HTTP response:", String(connectivity.status));
  line("Round trip:", `${Date.now() - started} ms`);
  console.log("Note: GET on a POST-only token endpoint may return 404/405; that still proves reachability.");
} catch (e) {
  line("Network/TLS:", "FAIL");
  console.error(e?.message || e);
  process.exitCode = 2;
  process.exit();
}

if (!clientId || !clientSecret) {
  console.log("\nAuthentication not tested because DHA_TS_CLIENT_ID / DHA_TS_CLIENT_SECRET are not set.");
  console.log("Current Care2000 terminology implementation is unchanged.");
  process.exit();
}

try {
  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
  });

  const started = Date.now();
  const response = await fetch(tokenUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(30000),
  });

  const raw = await response.text();
  let parsed;
  try { parsed = JSON.parse(raw); } catch { parsed = null; }

  line("Authentication HTTP:", String(response.status));
  line("Authentication:", response.ok && parsed?.access_token ? "PASS" : "FAIL");
  line("Round trip:", `${Date.now() - started} ms`);

  if (response.ok && parsed?.access_token) {
    line("Token type:", parsed.token_type || "Bearer");
    line("Expires in:", String(parsed.expires_in ?? "unknown"));
    console.log("Access token received successfully (token value intentionally not printed).");
  } else {
    console.log(parsed?.message || parsed?.error || raw || "No response body");
    process.exitCode = 3;
  }
} catch (e) {
  line("Authentication:", "FAIL");
  console.error(e?.message || e);
  process.exitCode = 3;
}

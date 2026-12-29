import "dotenv/config";
import express from "express";
import { initOraclePools, poolState } from "./oracle.js";
import { getSourceRecords, getSourceCategories } from "./source-records.js";
import {
  searchTerminology,
  lookupLoincCodes,
  lookupTerminologyCodes,
  registerVerifiedDhaConcept,
  browseTerminology,
  terminologyGroups,
  terminologySummary,
  importHistory,
  importTerminologyPackage,
} from "./terminology.js";
import {
  listMappings,
  getMapping,
  createMapping,
  submitMapping,
  reviewMapping,
  applyMapping,
  previewAppliedMappingReset,
  resetAppliedMapping,
  revokeApproval,
  correctReturnedMapping,
} from "./mappings.js";

const app = express();
const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number(process.env.PORT || 4101);
const TOKEN = process.env.INTERNAL_TOKEN || "";

app.disable("x-powered-by");
app.use(express.json({ limit: "2mb" }));

function auth(req, res, next) {
  if (!TOKEN || req.get("x-internal-token") !== TOKEN) {
    return res.status(401).json({ error: "Invalid internal token" });
  }
  next();
}
function asyncRoute(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

app.get("/health", (_req, res) => {
  res.json({ ok: true, mode: process.env.SOURCE_MODE || "oracle", pools: poolState() });
});

app.get("/records", auth, asyncRoute(async (req, res) => {
  const department = String(req.query.department || "").toUpperCase();
  const q = String(req.query.q || "");
  const activity = String(req.query.activity || "ALL").toUpperCase();
  const category = String(req.query.category || "");
  const mappingState = String(req.query.mappingState || "").toUpperCase();
  const page = Math.max(1, Number(req.query.page || 1));
  const pageSize = [25, 50, 100].includes(Number(req.query.pageSize))
    ? Number(req.query.pageSize)
    : 50;
  if (!["PHARMACY", "LABORATORY", "RADIOLOGY"].includes(department)) {
    return res.status(400).json({ error: "Invalid department" });
  }
  res.json(await getSourceRecords({ department, q, activity, category, mappingState, page, pageSize }));
}));

app.get("/record-categories", auth, asyncRoute(async (req, res) => {
  const department = String(req.query.department || "").toUpperCase();
  if (!["PHARMACY", "LABORATORY", "RADIOLOGY"].includes(department)) {
    return res.status(400).json({ error: "Invalid department" });
  }
  res.json(await getSourceCategories({ department }));
}));

app.get("/terminologies/search", auth, asyncRoute(async (req, res) => {
  res.json(await searchTerminology({
    system: req.query.system,
    q: req.query.q,
    includeInactive: String(req.query.includeInactive || "false") === "true",
    limit: req.query.limit,
  }));
}));

// Token-protected read-only exact-code lookup, restricted to LOINC and HPT.
app.get("/terminologies/lookup-codes", auth, asyncRoute(async (req, res) => {
  const codes = String(req.query.codes || "").split(",").map(x => x.trim()).filter(Boolean);
  res.json(await lookupTerminologyCodes({ system: req.query.system, codes }));
}));

// Internal-token protected; the Next.js server must reverify exact DHA concept
// and enforce terminology.register before calling this endpoint.
app.post("/terminologies/register-live", auth, asyncRoute(async (req, res) => {
  res.json(await registerVerifiedDhaConcept(req.body || {}));
}));

// Existing endpoint retained for LOINC audit compatibility.
app.get("/terminologies/lookup-loinc-codes", auth, asyncRoute(async (req, res) => {
  const codes = String(req.query.codes || "").split(",").map(x => x.trim()).filter(Boolean);
  res.json(await lookupLoincCodes(codes));
}));

app.get("/terminologies/browse", auth, asyncRoute(async (req, res) => {
  res.json(await browseTerminology({
    system: req.query.system,
    q: req.query.q,
    group: req.query.group,
    status: req.query.status,
    page: req.query.page,
    pageSize: req.query.pageSize,
  }));
}));

app.get("/terminologies/groups", auth, asyncRoute(async (req, res) => {
  res.json(await terminologyGroups({ system: req.query.system }));
}));

app.get("/terminologies/summary", auth, asyncRoute(async (_req, res) => {
  res.json(await terminologySummary());
}));

app.get("/terminologies/import-history", auth, asyncRoute(async (req, res) => {
  res.json(await importHistory(req.query.limit));
}));

app.post("/terminologies/import", auth, asyncRoute(async (req, res) => {
  const { filePath, source = "all", dryRun = true, fileName, sha256, actor } = req.body || {};
  if (!filePath) return res.status(400).json({ error: "filePath is required" });
  res.json(await importTerminologyPackage({
    filePath, source, dryRun: Boolean(dryRun), fileName, sha256, actor
  }));
}));

app.get("/mappings", auth, asyncRoute(async (req, res) => {
  res.json(await listMappings({
    department: req.query.department ? String(req.query.department).toUpperCase() : null,
    status: req.query.status ? String(req.query.status).toUpperCase() : null,
    limit: req.query.limit,
  }));
}));

app.get("/mappings/:id", auth, asyncRoute(async (req, res) => {
  const mapping = await getMapping(req.params.id);
  if (!mapping) return res.status(404).json({ error: "Mapping not found" });
  res.json(mapping);
}));

app.post("/mappings", auth, asyncRoute(async (req, res) => {
  res.status(201).json(await createMapping(req.body));
}));

app.post("/mappings/:id/submit", auth, asyncRoute(async (req, res) => {
  res.json(await submitMapping({ id: req.params.id, actor: req.body.actor }));
}));

app.post("/mappings/:id/review", auth, asyncRoute(async (req, res) => {
  res.json(await reviewMapping({
    id: req.params.id,
    decision: req.body.decision,
    comment: req.body.comment,
    actor: req.body.actor,
  }));
}));

app.post("/mappings/:id/apply", auth, asyncRoute(async (req, res) => {
  res.json(await applyMapping({
    id: req.params.id,
    actor: req.body.actor,
  }));
}));

// Read-only preview and strictly audited reset via internal service token.
app.get("/mappings/:id/reset", auth, asyncRoute(async (req, res) => {
  res.json(await previewAppliedMappingReset(req.params.id));
}));

app.post("/mappings/:id/reset", auth, asyncRoute(async (req, res) => {
  res.json(await resetAppliedMapping({
    id: req.params.id,
    reason: req.body.reason,
    actor: req.body.actor,
  }));
}));

app.post("/mappings/:id/revoke-approval", auth, asyncRoute(async (req, res) => {
  res.json(await revokeApproval({
    id: req.params.id,
    reason: req.body.reason,
    actor: req.body.actor,
  }));
}));

app.post("/mappings/:id/correct", auth, asyncRoute(async (req, res) => {
  res.json(await correctReturnedMapping({
    id: req.params.id,
    termId: req.body.termId,
    actor: req.body.actor,
  }));
}));

app.use((err, _req, res, _next) => {
  console.error(err);
  const status = Number(err?.status) || 500;
  const expose = status < 500 || String(process.env.REPORT_ERROR_DETAILS || "false") === "true";
  res.status(status).json({ error: expose ? String(err?.message || err) : "Reporting service error" });
});

await initOraclePools();
app.listen(PORT, HOST, () => {
  console.log(`Care DHA reporting service http://${HOST}:${PORT}`);
});

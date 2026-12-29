import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import unzipper from "unzipper";
import { withDhaConnection, withImportConnection, oracledb } from "./oracle.js";

const ENTRY_LOINC = "Terminologies/loinc/concepts.jsonl";
const ENTRY_HPT = "Terminologies/ppb-hpt/concepts.jsonl";
const ENTRY_SNOMED = "Terminologies/snomed-ct/concepts.jsonl";
let importRunning = false;

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

function envNumber(name, fallback) {
  const n = Number(process.env[name] ?? fallback);
  return Number.isFinite(n) ? n : fallback;
}

function normalizeSourceScope(source) {
  const v = String(source || "all").toLowerCase();
  if (!["all", "loinc", "hpt", "snomed"].includes(v)) {
    throw httpError(400, "source must be all, loinc, hpt, or snomed");
  }
  return v;
}

function allowedImportRoot() {
  const configured = process.env.TERMINOLOGY_IMPORT_DIR;
  if (!configured) {
    throw httpError(500, "TERMINOLOGY_IMPORT_DIR must be configured in the reporting service.");
  }
  return path.resolve(configured);
}

function validateImportPath(filePath) {
  const root = allowedImportRoot();
  const resolved = path.resolve(filePath);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw httpError(400, "Import file is outside TERMINOLOGY_IMPORT_DIR.");
  }
  if (path.extname(resolved).toLowerCase() !== ".zip") {
    throw httpError(400, "Only .zip terminology packages are accepted.");
  }
  if (!fs.existsSync(resolved)) {
    throw httpError(404, "Uploaded terminology package was not found.");
  }
  const stat = fs.statSync(resolved);
  const maxBytes = envNumber("MAX_TERMINOLOGY_ZIP_MB", 300) * 1024 * 1024;
  if (!stat.isFile() || stat.size <= 0 || stat.size > maxBytes) {
    throw httpError(400, "Terminology ZIP size is invalid or exceeds the configured limit.");
  }
  return { resolved, stat };
}

function keepLoinc(obj) {
  if (obj.concept_class !== "LOINC") return false;
  const status = obj.extras?.STATUS;
  return status === "ACTIVE" || status === "DEPRECATED";
}
function keepHpt(obj) {
  return obj.concept_class === "Code";
}

function keepSnomed(obj) {
  return obj.concept_class === "SNOMED_CT";
}

function validateText(name, value, max, required = false) {
  if (value === null || value === undefined) {
    if (required) throw httpError(400, `${name} is required in terminology JSON.`);
    return null;
  }
  const text = String(value).trim();
  if (required && !text) throw httpError(400, `${name} is required in terminology JSON.`);
  if (text.length > max) throw httpError(400, `${name} exceeds Oracle column length ${max}.`);
  return text || null;
}

function conceptName(obj) {
  if (obj.display_name && String(obj.display_name).trim()) {
    return validateText("display_name", obj.display_name, 500, true);
  }
  if (Array.isArray(obj.names)) {
    const preferred =
      obj.names.find(n => n?.locale_preferred === true && n?.name) ||
      obj.names.find(n => n?.name_type === "Fully Specified" && n?.name) ||
      obj.names.find(n => n?.name);
    if (preferred?.name) return validateText("names[].name", preferred.name, 500, true);
  }
  return validateText("id", obj.id, 100, true);
}

function browseClassification(obj, expectedSource) {
  const extras = obj.extras || {};

  if (expectedSource === "HPT") {
    const prefix = String(obj.id || "").match(/^([A-Za-z]+)/)?.[1]?.toUpperCase() || "OTHER";
    const names = {
      GE: "Generic concepts",
      PH: "Pharmaceutical products",
      AC: "Active components",
      DF: "Dosage forms",
      RT: "Routes of administration",
      UM: "Units of measure",
    };
    return {
      browse_group_code: prefix,
      browse_group_name: names[prefix] || prefix,
      browse_subgroup_code: null,
      browse_subgroup_name: null,
    };
  }

  if (expectedSource === "LOINC") {
    const group = extras.CLASS || extras.Class || "OTHER";
    const subgroup = extras.ORDER_OBS || extras.Order_Obs || null;
    return {
      browse_group_code: validateText("extras.CLASS", group, 100, false),
      browse_group_name: validateText("extras.CLASS", group, 300, false),
      browse_subgroup_code: validateText("extras.ORDER_OBS", subgroup, 100, false),
      browse_subgroup_name: validateText("extras.ORDER_OBS", subgroup, 300, false),
    };
  }

  if (expectedSource === "SNOMED_CT") {
    const group =
      extras.HIERARCHY ||
      extras.SEMANTIC_TAG ||
      extras["Semantic tag"] ||
      extras.DEMO_GROUP ||
      "SNOMED CT concepts";
    const subgroup = extras.MODULE || extras.MODULE_ID || null;
    return {
      browse_group_code: validateText("SNOMED browse group", group, 100, false),
      browse_group_name: validateText("SNOMED browse group", group, 300, false),
      browse_subgroup_code: validateText("SNOMED module", subgroup, 100, false),
      browse_subgroup_name: validateText("SNOMED module", subgroup, 300, false),
    };
  }

  return {
    browse_group_code: null,
    browse_group_name: null,
    browse_subgroup_code: null,
    browse_subgroup_name: null,
  };
}

function toBind(obj, rawJson, expectedSource) {
  const sourceSystem = validateText("source", obj.source, 30, true);
  if (sourceSystem !== expectedSource) {
    throw httpError(400, `Unexpected source '${sourceSystem}' in ${expectedSource} entry.`);
  }
  const retired = obj.retired === true;
  return {
    source_system: sourceSystem,
    source_concept_id: validateText("id", obj.id, 100, true),
    concept_name: conceptName(obj),
    concept_type: validateText("concept_class", obj.concept_class, 100, false),
    active_flag: retired ? "N" : "Y",
    retired_flag: retired ? "Y" : "N",
    version_no: validateText("version", obj.version, 100, false),
    source_json: rawJson,
    ...browseClassification(obj, expectedSource),
  };
}

const MERGE_SQL = `
MERGE INTO CARE.DHA_TERM_CONCEPT t
USING (
  SELECT
    :source_system AS source_system,
    :source_concept_id AS source_concept_id,
    :concept_name AS concept_name,
    :concept_type AS concept_type,
    :active_flag AS active_flag,
    :retired_flag AS retired_flag,
    :version_no AS version_no,
    :source_json AS source_json,
    :browse_group_code AS browse_group_code,
    :browse_group_name AS browse_group_name,
    :browse_subgroup_code AS browse_subgroup_code,
    :browse_subgroup_name AS browse_subgroup_name
  FROM dual
) s
ON (
  t.SOURCE_SYSTEM = s.source_system
  AND t.SOURCE_CONCEPT_ID = s.source_concept_id
)
WHEN MATCHED THEN UPDATE SET
  t.CONCEPT_NAME = s.concept_name,
  t.CONCEPT_TYPE = s.concept_type,
  t.ACTIVE_FLAG = s.active_flag,
  t.RETIRED_FLAG = s.retired_flag,
  t.VERSION_NO = s.version_no,
  t.SOURCE_JSON = s.source_json,
  t.BROWSE_GROUP_CODE = s.browse_group_code,
  t.BROWSE_GROUP_NAME = s.browse_group_name,
  t.BROWSE_SUBGROUP_CODE = s.browse_subgroup_code,
  t.BROWSE_SUBGROUP_NAME = s.browse_subgroup_name,
  t.UPDATED_DATE = SYSDATE
WHEN NOT MATCHED THEN INSERT (
  SOURCE_SYSTEM, SOURCE_CONCEPT_ID, CONCEPT_NAME, CONCEPT_TYPE,
  ACTIVE_FLAG, RETIRED_FLAG, VERSION_NO, SOURCE_JSON,
  BROWSE_GROUP_CODE, BROWSE_GROUP_NAME, BROWSE_SUBGROUP_CODE, BROWSE_SUBGROUP_NAME,
  CREATED_DATE, UPDATED_DATE
) VALUES (
  s.source_system, s.source_concept_id, s.concept_name, s.concept_type,
  s.active_flag, s.retired_flag, s.version_no, s.source_json,
  s.browse_group_code, s.browse_group_name, s.browse_subgroup_code, s.browse_subgroup_name,
  SYSDATE, SYSDATE
)`;

const BIND_DEFS = {
  source_system: { type: oracledb.STRING, maxSize: 30 },
  source_concept_id: { type: oracledb.STRING, maxSize: 100 },
  concept_name: { type: oracledb.STRING, maxSize: 500 },
  concept_type: { type: oracledb.STRING, maxSize: 100 },
  active_flag: { type: oracledb.STRING, maxSize: 1 },
  retired_flag: { type: oracledb.STRING, maxSize: 1 },
  version_no: { type: oracledb.STRING, maxSize: 100 },
  source_json: { type: oracledb.CLOB },
  browse_group_code: { type: oracledb.STRING, maxSize: 100 },
  browse_group_name: { type: oracledb.STRING, maxSize: 300 },
  browse_subgroup_code: { type: oracledb.STRING, maxSize: 100 },
  browse_subgroup_name: { type: oracledb.STRING, maxSize: 300 },
};

async function sourceCount(connection, system) {
  const r = await connection.execute(
    `SELECT COUNT(*) AS CNT FROM CARE.DHA_TERM_CONCEPT WHERE SOURCE_SYSTEM = :system`,
    { system },
    { outFormat: oracledb.OUT_FORMAT_OBJECT }
  );
  return Number(r.rows?.[0]?.CNT || 0);
}

async function startImportBatch(connection, meta, scope) {
  const out = await connection.execute(
    `INSERT INTO CARE.DHA_TERM_IMPORT_BATCH
    (FILE_NAME, FILE_HASH, TERMINOLOGY_SOURCE, IMPORT_STATUS, IMPORTED_BY, START_DATE, CREATED_DATE)
    VALUES
    (:file_name, :file_hash, :terminology_source, 'PROCESSING', :imported_by, SYSDATE, SYSDATE)
    RETURNING IMPORT_ID INTO :import_id`,
    {
      file_name: meta.fileName,
      file_hash: meta.sha256 || null,
      terminology_source: scope.toUpperCase(),
      imported_by: meta.actor || "unknown",
      import_id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
    },
    { autoCommit: true }
  );
  return Number(out.outBinds.import_id[0]);
}

async function finishImportBatch(connection, importId, status, summary, errorMessage = null) {
  const success = status === "SUCCESS";
  await connection.execute(
    `UPDATE CARE.DHA_TERM_IMPORT_BATCH
        SET IMPORT_STATUS = :status,
            END_DATE = SYSDATE,
            TOTAL_READ = :total_read,
            TOTAL_SELECTED = :total_selected,
            TOTAL_INSERTED = :total_inserted,
            TOTAL_UPDATED = :total_updated,
            TOTAL_ACTIVE = :total_active,
            TOTAL_RETIRED = :total_retired,
            TOTAL_SKIPPED = :total_skipped,
            TOTAL_ERRORS = :total_errors,
            ERROR_MESSAGE = :error_message
      WHERE IMPORT_ID = :import_id`,
    {
      status: success ? "SUCCESS" : "FAILED",
      total_read: summary?.parsed || 0,
      total_selected: summary?.loaded || 0,
      total_inserted: summary?.newCount || 0,
      total_updated: summary?.updatedCount || 0,
      total_active: summary?.active || 0,
      total_retired: summary?.retired || 0,
      total_skipped: summary?.skipped || 0,
      total_errors: success ? 0 : 1,
      error_message: errorMessage,
      import_id: importId,
    },
    { autoCommit: true }
  );
}

async function processEntry({
  directory, entryName, keepFn, expectedSource, dryRun, connection, batchSize
}) {
  const entry = directory.files.find(f => f.path === entryName);
  if (!entry) throw httpError(400, `ZIP entry not found: ${entryName}`);

  const maxUncompressedBytes =
    (expectedSource === "LOINC"
      ? envNumber("MAX_LOINC_UNCOMPRESSED_MB", 1600)
      : expectedSource === "SNOMED_CT"
        ? envNumber("MAX_SNOMED_UNCOMPRESSED_MB", 200)
        : envNumber("MAX_HPT_UNCOMPRESSED_MB", 100)) * 1024 * 1024;
  const maxLines =
    expectedSource === "LOINC"
      ? envNumber("MAX_LOINC_LINES", 400000)
      : expectedSource === "SNOMED_CT"
        ? envNumber("MAX_SNOMED_LINES", 200000)
        : envNumber("MAX_HPT_LINES", 100000);

  let lineNo = 0, parsed = 0, loaded = 0, skipped = 0, active = 0, retired = 0, bytesRead = 0;
  const seen = new Set();
  let batch = [];
  let batchLines = [];

  async function flush() {
    if (dryRun || batch.length === 0) {
      batch = [];
      batchLines = [];
      return;
    }
    const result = await connection.executeMany(MERGE_SQL, batch, {
      bindDefs: BIND_DEFS,
      batchErrors: true,
      autoCommit: false,
    });
    if (result.batchErrors?.length) {
      const details = result.batchErrors.slice(0, 10)
        .map(e => `line ${batchLines[e.offset]}: ${e.message}`).join("; ");
      await connection.rollback();
      throw httpError(400, `Oracle rejected ${result.batchErrors.length} record(s): ${details}`);
    }
    await connection.commit();
    batch = [];
    batchLines = [];
  }

  const rl = readline.createInterface({ input: entry.stream(), crlfDelay: Infinity });
  for await (const line of rl) {
    lineNo += 1;
    bytesRead += Buffer.byteLength(line, "utf8") + 1;
    if (lineNo > maxLines) throw httpError(400, `${entryName} exceeds maximum line count.`);
    if (bytesRead > maxUncompressedBytes) {
      throw httpError(400, `${entryName} exceeds uncompressed size limit.`);
    }
    if (!line.trim()) continue;

    let obj;
    try {
      obj = JSON.parse(line);
      parsed += 1;
    } catch (e) {
      throw httpError(400, `${entryName}: invalid JSON at line ${lineNo}: ${e.message}`);
    }

    if (!keepFn(obj)) {
      skipped += 1;
      continue;
    }

    const bind = toBind(obj, line, expectedSource);
    const key = `${bind.source_system}\u0000${bind.source_concept_id}`;
    if (seen.has(key)) {
      throw httpError(400, `${entryName}: duplicate concept '${bind.source_concept_id}'.`);
    }
    seen.add(key);

    loaded += 1;
    if (bind.retired_flag === "Y") retired += 1;
    else active += 1;

    if (!dryRun) {
      batch.push(bind);
      batchLines.push(lineNo);
      if (batch.length >= batchSize) await flush();
    }
  }
  await flush();

  return { entryName, expectedSource, parsed, loaded, skipped, active, retired, bytesRead };
}

function combineResults(results) {
  return results.reduce(
    (a, r) => ({
      parsed: a.parsed + r.parsed,
      loaded: a.loaded + r.loaded,
      skipped: a.skipped + r.skipped,
      active: a.active + r.active,
      retired: a.retired + r.retired,
    }),
    { parsed: 0, loaded: 0, skipped: 0, active: 0, retired: 0 }
  );
}

export async function searchTerminology({ system, q, includeInactive = false, limit = 50 }) {
  const allowed = new Set(["LOINC", "HPT", "SNOMED_CT", "ICD11", "ICHI"]);
  const normalized = String(system || "").toUpperCase();
  if (!allowed.has(normalized)) throw httpError(400, "Unsupported terminology system.");
  if (!q || String(q).trim().length < 2) return { results: [] };

  return withDhaConnection(async connection => {
    const sql = `
      SELECT *
      FROM (
        SELECT
          TERM_ID AS "termId",
          SOURCE_SYSTEM AS "system",
          SOURCE_CONCEPT_ID AS "code",
          CONCEPT_NAME AS "display",
          CONCEPT_TYPE AS "conceptType",
          ACTIVE_FLAG AS "activeFlag",
          RETIRED_FLAG AS "retiredFlag",
          VERSION_NO AS "versionNo",
          CASE
            WHEN UPPER(SOURCE_CONCEPT_ID) = UPPER(:q) THEN 0
            WHEN UPPER(SOURCE_CONCEPT_ID) LIKE UPPER(:q) || '%' THEN 1
            WHEN UPPER(CONCEPT_NAME) LIKE UPPER(:q) || '%' THEN 2
            ELSE 3
          END AS "rankScore"
        FROM CARE.DHA_TERM_CONCEPT
        WHERE SOURCE_SYSTEM = :system
          AND (:include_inactive = 'Y' OR ACTIVE_FLAG = 'Y')
          AND (
            UPPER(SOURCE_CONCEPT_ID) LIKE '%' || UPPER(:q) || '%'
            OR UPPER(CONCEPT_NAME) LIKE '%' || UPPER(:q) || '%'
          )
        ORDER BY "rankScore", CONCEPT_NAME
      )
      WHERE ROWNUM <= :lim`;

    const r = await connection.execute(
      sql,
      {
        q: String(q).trim(),
        system: normalized,
        include_inactive: includeInactive ? "Y" : "N",
        lim: Math.min(100, Math.max(1, Number(limit) || 50)),
      },
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );
    return { results: r.rows };
  });
}


async function browseColumnsAvailable(connection) {
  const r = await connection.execute(
    `SELECT COUNT(*) AS "cnt"
       FROM ALL_TAB_COLUMNS
      WHERE OWNER = 'CARE'
        AND TABLE_NAME = 'DHA_TERM_CONCEPT'
        AND COLUMN_NAME IN (
          'BROWSE_GROUP_CODE','BROWSE_GROUP_NAME',
          'BROWSE_SUBGROUP_CODE','BROWSE_SUBGROUP_NAME'
        )`,
    {},
    { outFormat: oracledb.OUT_FORMAT_OBJECT }
  );
  return Number(r.rows?.[0]?.cnt || 0) === 4;
}

export async function terminologyGroups({ system }) {
  const allowed = new Set(["LOINC", "HPT", "SNOMED_CT", "ICD11", "ICHI"]);
  const normalized = String(system || "").toUpperCase();
  if (!allowed.has(normalized)) throw httpError(400, "Unsupported terminology system.");

  return withDhaConnection(async connection => {
    if (!(await browseColumnsAvailable(connection))) {
      return {
        groups: [],
        message: "Browse grouping columns are not installed yet. Run sql/07_add_terminology_browse_columns.sql.",
      };
    }

    const r = await connection.execute(
      `SELECT
         NVL(BROWSE_GROUP_CODE, 'UNGROUPED') AS "code",
         NVL(MAX(BROWSE_GROUP_NAME), MAX(NVL(BROWSE_GROUP_CODE, 'Ungrouped'))) AS "label",
         COUNT(*) AS "count",
         SUM(CASE WHEN ACTIVE_FLAG = 'Y' THEN 1 ELSE 0 END) AS "active"
       FROM CARE.DHA_TERM_CONCEPT
       WHERE SOURCE_SYSTEM = :system
       GROUP BY NVL(BROWSE_GROUP_CODE, 'UNGROUPED')
       ORDER BY NVL(MAX(BROWSE_GROUP_NAME), MAX(NVL(BROWSE_GROUP_CODE, 'Ungrouped')))`,
      { system: normalized },
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );

    return { groups: r.rows };
  });
}

export async function browseTerminology({
  system, q = "", group = "", status = "ACTIVE", page = 1, pageSize = 50
}) {
  const allowed = new Set(["LOINC", "HPT", "SNOMED_CT", "ICD11", "ICHI"]);
  const normalized = String(system || "").toUpperCase();
  if (!allowed.has(normalized)) throw httpError(400, "Unsupported terminology system.");

  const safePage = Math.max(1, Number(page) || 1);
  const safePageSize = [25, 50, 100].includes(Number(pageSize)) ? Number(pageSize) : 50;
  const startRow = (safePage - 1) * safePageSize;
  const endRow = safePage * safePageSize;
  const normalizedStatus = String(status || "ACTIVE").toUpperCase();
  if (!["ALL", "ACTIVE", "RETIRED"].includes(normalizedStatus)) {
    throw httpError(400, "status must be ALL, ACTIVE, or RETIRED");
  }

  return withDhaConnection(async connection => {
    const hasBrowse = await browseColumnsAvailable(connection);
    const groupPredicate = hasBrowse
      ? "AND (:group_code IS NULL OR NVL(t.BROWSE_GROUP_CODE, 'UNGROUPED') = :group_code)"
      : "";
    const groupSelect = hasBrowse
      ? `t.BROWSE_GROUP_CODE AS "groupCode",
         t.BROWSE_GROUP_NAME AS "groupName",
         t.BROWSE_SUBGROUP_CODE AS "subgroupCode",
         t.BROWSE_SUBGROUP_NAME AS "subgroupName",`
      : `CAST(NULL AS VARCHAR2(100)) AS "groupCode",
         CAST(NULL AS VARCHAR2(300)) AS "groupName",
         CAST(NULL AS VARCHAR2(100)) AS "subgroupCode",
         CAST(NULL AS VARCHAR2(300)) AS "subgroupName",`;

    const statusPredicate =
      normalizedStatus === "ACTIVE"
        ? "AND t.ACTIVE_FLAG = 'Y'"
        : normalizedStatus === "RETIRED"
          ? "AND t.RETIRED_FLAG = 'Y'"
          : "";

    const binds = {
      system: normalized,
      q: String(q || "").trim() || null,
      ...(hasBrowse ? { group_code: group || null } : {}),
    };

    const count = await connection.execute(
      `SELECT COUNT(*) AS "total"
         FROM CARE.DHA_TERM_CONCEPT t
        WHERE t.SOURCE_SYSTEM = :system
          ${statusPredicate}
          ${groupPredicate}
          AND (
            :q IS NULL
            OR UPPER(t.SOURCE_CONCEPT_ID) LIKE '%' || UPPER(:q) || '%'
            OR UPPER(t.CONCEPT_NAME) LIKE '%' || UPPER(:q) || '%'
          )`,
      binds,
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );

    const rows = await connection.execute(
      `SELECT *
         FROM (
           SELECT src.*, ROWNUM AS "rn"
           FROM (
             SELECT
               t.TERM_ID AS "termId",
               t.SOURCE_SYSTEM AS "system",
               t.SOURCE_CONCEPT_ID AS "code",
               t.CONCEPT_NAME AS "display",
               t.CONCEPT_TYPE AS "conceptType",
               t.ACTIVE_FLAG AS "activeFlag",
               t.RETIRED_FLAG AS "retiredFlag",
               t.VERSION_NO AS "versionNo",
               ${groupSelect}
               t.UPDATED_DATE AS "updatedAt"
             FROM CARE.DHA_TERM_CONCEPT t
            WHERE t.SOURCE_SYSTEM = :system
              ${statusPredicate}
              ${groupPredicate}
              AND (
                :q IS NULL
                OR UPPER(t.SOURCE_CONCEPT_ID) LIKE '%' || UPPER(:q) || '%'
                OR UPPER(t.CONCEPT_NAME) LIKE '%' || UPPER(:q) || '%'
              )
            ORDER BY t.CONCEPT_NAME, t.SOURCE_CONCEPT_ID
           ) src
           WHERE ROWNUM <= :end_row
         )
         WHERE "rn" > :start_row`,
      { ...binds, end_row: endRow, start_row: startRow },
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );

    const total = Number(count.rows?.[0]?.total || 0);
    return {
      records: rows.rows,
      total,
      page: safePage,
      pageSize: safePageSize,
      totalPages: Math.max(1, Math.ceil(total / safePageSize)),
      groupingAvailable: hasBrowse,
    };
  });
}

export async function terminologySummary() {
  return withDhaConnection(async connection => {
    const r = await connection.execute(
      `SELECT
         SOURCE_SYSTEM AS "system",
         COUNT(*) AS "total",
         SUM(CASE WHEN ACTIVE_FLAG = 'Y' THEN 1 ELSE 0 END) AS "active",
         SUM(CASE WHEN RETIRED_FLAG = 'Y' THEN 1 ELSE 0 END) AS "retired",
         MIN(TERM_ID) AS "minTermId",
         MAX(TERM_ID) AS "maxTermId",
         MAX(UPDATED_DATE) AS "lastUpdated"
       FROM CARE.DHA_TERM_CONCEPT
       GROUP BY SOURCE_SYSTEM
       ORDER BY SOURCE_SYSTEM`,
      [],
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );
    return { systems: r.rows };
  });
}

export async function importHistory(limit = 20) {
  return withDhaConnection(async connection => {
    const r = await connection.execute(
      `SELECT *
       FROM (
         SELECT
           IMPORT_ID AS "batchId",
           TERMINOLOGY_SOURCE AS "sourceScope",
           FILE_NAME AS "fileName",
           FILE_HASH AS "sha256",
           CAST(NULL AS NUMBER) AS "fileSize",
           IMPORT_STATUS AS "status",
           START_DATE AS "startedAt",
           END_DATE AS "completedAt",
           IMPORTED_BY AS "startedBy",
           TOTAL_READ AS "recordsParsed",
           TOTAL_SELECTED AS "recordsLoaded",
           TOTAL_ACTIVE AS "activeCount",
           TOTAL_RETIRED AS "retiredCount",
           TOTAL_INSERTED AS "newCount",
           TOTAL_UPDATED AS "updatedCount",
           TOTAL_SKIPPED AS "skippedCount",
           TOTAL_ERRORS AS "errorCount",
           ERROR_MESSAGE AS "errorMessage"
         FROM CARE.DHA_TERM_IMPORT_BATCH
         ORDER BY IMPORT_ID DESC
       )
       WHERE ROWNUM <= :lim`,
      { lim: Math.min(100, Math.max(1, Number(limit) || 20)) },
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );
    return { history: r.rows };
  });
}

export async function importTerminologyPackage({
  filePath, source = "all", dryRun = true, fileName, sha256, actor
}) {
  if (importRunning) throw httpError(409, "Another terminology import is already running.");
  importRunning = true;

  try {
    const scope = normalizeSourceScope(source);
    const { resolved, stat } = validateImportPath(filePath);
    const meta = {
      fileName: String(fileName || path.basename(resolved)).slice(0, 255),
      sha256: String(sha256 || "").slice(0, 64),
      fileSize: stat.size,
      actor: String(actor || "unknown").slice(0, 100),
    };

    const directory = await unzipper.Open.file(resolved);
    for (const file of directory.files) {
      if (file.path.includes("..") || path.isAbsolute(file.path)) {
        throw httpError(400, "ZIP contains an unsafe path.");
      }
    }

    const required = [];
    if (scope === "all" || scope === "loinc") required.push(ENTRY_LOINC);
    if (scope === "all" || scope === "hpt") required.push(ENTRY_HPT);
    if (scope === "snomed") required.push(ENTRY_SNOMED);
    for (const entry of required) {
      if (!directory.files.some(f => f.path === entry)) {
        throw httpError(400, `Required terminology file is missing: ${entry}`);
      }
    }

    const batchSize = Math.min(
      500,
      Math.max(10, envNumber("TERMINOLOGY_IMPORT_BATCH_SIZE", 100))
    );

    if (dryRun) {
      const results = [];
      if (scope === "all" || scope === "loinc") {
        results.push(await processEntry({
          directory,
          entryName: ENTRY_LOINC,
          keepFn: keepLoinc,
          expectedSource: "LOINC",
          dryRun: true,
          connection: null,
          batchSize,
        }));
      }
      if (scope === "all" || scope === "hpt") {
        results.push(await processEntry({
          directory,
          entryName: ENTRY_HPT,
          keepFn: keepHpt,
          expectedSource: "HPT",
          dryRun: true,
          connection: null,
          batchSize,
        }));
      }
      if (scope === "snomed") {
        results.push(await processEntry({
          directory,
          entryName: ENTRY_SNOMED,
          keepFn: keepSnomed,
          expectedSource: "SNOMED_CT",
          dryRun: true,
          connection: null,
          batchSize,
        }));
      }

      const summary = combineResults(results);
      return {
        dryRun: true,
        source: scope,
        fileName: meta.fileName,
        fileSize: meta.fileSize,
        sha256: meta.sha256,
        batchId: null,
        ...summary,
        newCount: null,
        updatedCount: null,
        entries: results,
      };
    }

    return await withImportConnection(async connection => {
      let batchId = null;
      const progress = {
        parsed: 0,
        loaded: 0,
        active: 0,
        retired: 0,
        newCount: 0,
        updatedCount: 0,
      };

      try {
        const before = {};
        if (scope === "all" || scope === "loinc") {
          before.LOINC = await sourceCount(connection, "LOINC");
        }
        if (scope === "all" || scope === "hpt") {
          before.HPT = await sourceCount(connection, "HPT");
        }
        if (scope === "snomed") {
          before.SNOMED_CT = await sourceCount(connection, "SNOMED_CT");
        }

        batchId = await startImportBatch(connection, meta, scope);

        const results = [];
        if (scope === "all" || scope === "loinc") {
          const r = await processEntry({
            directory,
            entryName: ENTRY_LOINC,
            keepFn: keepLoinc,
            expectedSource: "LOINC",
            dryRun: false,
            connection,
            batchSize,
          });
          results.push(r);
        }
        if (scope === "all" || scope === "hpt") {
          const r = await processEntry({
            directory,
            entryName: ENTRY_HPT,
            keepFn: keepHpt,
            expectedSource: "HPT",
            dryRun: false,
            connection,
            batchSize,
          });
          results.push(r);
        }
        if (scope === "snomed") {
          const r = await processEntry({
            directory,
            entryName: ENTRY_SNOMED,
            keepFn: keepSnomed,
            expectedSource: "SNOMED_CT",
            dryRun: false,
            connection,
            batchSize,
          });
          results.push(r);
        }

        const summary = combineResults(results);
        Object.assign(progress, summary);

        let newCount = 0;
        if (before.LOINC !== undefined) {
          newCount += Math.max(
            0,
            (await sourceCount(connection, "LOINC")) - before.LOINC
          );
        }
        if (before.HPT !== undefined) {
          newCount += Math.max(
            0,
            (await sourceCount(connection, "HPT")) - before.HPT
          );
        }
        if (before.SNOMED_CT !== undefined) {
          newCount += Math.max(
            0,
            (await sourceCount(connection, "SNOMED_CT")) - before.SNOMED_CT
          );
        }

        const finalSummary = {
          dryRun: false,
          source: scope,
          fileName: meta.fileName,
          fileSize: meta.fileSize,
          sha256: meta.sha256,
          batchId,
          ...summary,
          newCount,
          updatedCount: Math.max(0, summary.loaded - newCount),
          entries: results,
        };

        await finishImportBatch(connection, batchId, "SUCCESS", finalSummary);
        return finalSummary;
      } catch (e) {
        if (batchId) {
          try {
            await finishImportBatch(
              connection,
              batchId,
              "FAILED",
              progress,
              String(e?.message || e).slice(0, 2000)
            );
          } catch {}
        }
        throw e;
      }
    });
  } finally {
    importRunning = false;
  }
}


// Read-only, exact-code lookup for verified DHA LOINC and HPT sources.
// Never writes to Oracle or changes TERM_ID, mappings or approvals.
export async function lookupTerminologyCodes({ system, codes }) {
  const normalized = String(system || "").toUpperCase();
  if (!["LOINC", "HPT"].includes(normalized)) {
    throw httpError(400, "Unsupported live terminology system.");
  }
  if (!Array.isArray(codes)) throw httpError(400, "Codes must be an array.");
  const unique = [...new Set(codes.map(v => String(v).trim()))];
  if (unique.length < 1 || unique.length > 25 ||
      unique.some(code => !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(code))) {
    throw httpError(400, "Provide 1 to 25 valid terminology codes.");
  }

  const binds = { system: normalized };
  const placeholders = unique.map((code, i) => {
    binds[`c${i}`] = code;
    return `:c${i}`;
  });

  return withDhaConnection(async connection => {
    const result = await connection.execute(
      `SELECT SOURCE_CONCEPT_ID AS "code",
              TERM_ID AS "termId",
              CONCEPT_NAME AS "display",
              ACTIVE_FLAG AS "activeFlag",
              RETIRED_FLAG AS "retiredFlag",
              VERSION_NO AS "versionNo"
         FROM CARE.DHA_TERM_CONCEPT
        WHERE SOURCE_SYSTEM = :system
          AND SOURCE_CONCEPT_ID IN (${placeholders.join(", ")})
        ORDER BY SOURCE_CONCEPT_ID, TERM_ID`,
      binds,
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );
    // Return *all* matches so a duplicate local source code cannot be hidden.
    return { matches: result.rows || [] };
  });
}

// Preserve the existing LOINC-only endpoint for compatibility with audit scripts.
export async function lookupLoincCodes(codes) {
  return lookupTerminologyCodes({ system: "LOINC", codes });
}


// Registers exactly one live DHA concept, independently verified by Next.js.
// Existing terminology records, TERM_IDs and mappings are NEVER overwritten.
// Explicit authorized attestation is required: the DHA search response has
// no reliable active/retired flag.
export async function registerVerifiedDhaConcept({
  system, code, display, sourceUrl, actor,
}) {
  const normalized = String(system || "").toUpperCase();
  const validCode = normalized === "LOINC"
    ? /^\d{1,7}-\d$/.test(String(code || ""))
    : normalized === "HPT"
      ? /^[A-Z]{2}\d+(?:-\d+)?$/.test(String(code || ""))
      : false;
  const expectedUrl = normalized === "LOINC"
    ? "https://ilm-dev.dha.go.ke/ocl/orgs/Regenstrief/sources/LOINC/"
    : normalized === "HPT"
      ? "https://ilm-dev.dha.go.ke/ocl/orgs/MOH-PPB/sources/HPT/"
      : "";
  if (!validCode || sourceUrl !== expectedUrl) {
    throw httpError(400, "Unsupported or unverified DHA terminology code/source.");
  }
  const name = String(display || "").trim();
  const username = String(actor || "").trim();
  if (!name || name.length > 500 || !username || username.length > 100) {
    throw httpError(400, "Verified display and registering account are required.");
  }
  const prefix = normalized === "HPT" ? code.match(/^[A-Z]+/)?.[0] || null : null;
  const hptGroups = {
    GE: "Generic concepts", PH: "Pharmaceutical products",
    AC: "Active components", DF: "Dosage forms",
    RT: "Routes of administration", UM: "Units of measure",
  };

  return withDhaConnection(async connection => {
    try {
      // Serialises insert even if the existing catalogue lacks a unique
      // (source, code) constraint. Concurrent imports must not run during UAT.
      await connection.execute(
        "LOCK TABLE CARE.DHA_TERM_CONCEPT IN SHARE ROW EXCLUSIVE MODE WAIT 5"
      );
      const existing = await connection.execute(
        'SELECT TERM_ID AS "termId", CONCEPT_NAME AS "display", ' +
        'ACTIVE_FLAG AS "activeFlag" FROM CARE.DHA_TERM_CONCEPT ' +
        'WHERE SOURCE_SYSTEM = :system AND SOURCE_CONCEPT_ID = :code',
        { system: normalized, code },
        { outFormat: oracledb.OUT_FORMAT_OBJECT }
      );
      if (existing.rows.length > 1) {
        throw httpError(409, "Multiple local TERM_IDs exist for this code. Resolve duplicates first.");
      }
      if (existing.rows.length === 1) {
        await connection.commit();
        return {
          created: false, system: normalized, code,
          termId: Number(existing.rows[0].termId),
          display: existing.rows[0].display,
          activeFlag: existing.rows[0].activeFlag,
        };
      }

      const sourceJson = JSON.stringify({
        method: "DHA_LIVE_EXACT_SEARCH",
        owner: normalized === "HPT" ? "MOH-PPB" : "Regenstrief",
        source: normalized, sourceUrl, code, display: name,
        recordedAt: new Date().toISOString(),
        registeredBy: username,
        activationBasis: "Explicit user attestation; live DHA search does not expose authoritative active state",
      });
      const sql = [
        "INSERT INTO CARE.DHA_TERM_CONCEPT",
        "(SOURCE_SYSTEM, SOURCE_CONCEPT_ID, CONCEPT_NAME, CONCEPT_TYPE,",
        " ACTIVE_FLAG, RETIRED_FLAG, VERSION_NO, SOURCE_JSON,",
        " BROWSE_GROUP_CODE, BROWSE_GROUP_NAME, BROWSE_SUBGROUP_CODE, BROWSE_SUBGROUP_NAME,",
        " CREATED_DATE, UPDATED_DATE)",
        "VALUES (:system, :code, :display, :concept_type,",
        " 'Y', 'N', NULL, :source_json, :group_code, :group_name, NULL, NULL,",
        " SYSDATE, SYSDATE) RETURNING TERM_ID INTO :term_id",
      ].join(" ");
      const added = await connection.execute(sql, {
        system: normalized, code, display: name,
        concept_type: normalized === "LOINC" ? "LOINC" : "Code",
        source_json: { val: sourceJson, type: oracledb.CLOB },
        group_code: prefix,
        group_name: prefix ? hptGroups[prefix] || prefix : "OTHER",
        term_id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
      });
      const termId = Number(added.outBinds.term_id[0]);
      await connection.commit();
      return {
        created: true, system: normalized, code, termId,
        display: name, activeFlag: "Y",
      };
    } catch (error) {
      await connection.rollback();
      throw error;
    }
  });
}

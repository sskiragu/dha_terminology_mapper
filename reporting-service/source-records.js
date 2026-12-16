import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { withReadConnection, oracledb } from "./oracle.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const demo = {
  PHARMACY: [
    {
      careCode: "000123",
      description: "AMOXICILLIN 500MG CAP",
      activityStatus: "ACTIVE",
      attributes: {
        genericCode: "",
        formCode: "",
        formulation: "Capsule",
        packDesc: "",
        baseUnit: "",
        existingDhaCode: "",
        existingDhaDesc: "",
      },
    },
    {
      careCode: "000124",
      description: "PARACETAMOL 500MG TAB",
      activityStatus: "ACTIVE",
      attributes: { formulation: "Tablet" },
    },
  ],
  LABORATORY: [
    {
      careCode: "40323",
      description: "URINE ROUTINE",
      activityStatus: "ACTIVE",
      attributes: { specimen: "Urine" },
    },
    {
      careCode: "40110",
      description: "SERUM CREATININE",
      activityStatus: "ACTIVE",
      attributes: { specimen: "Serum/Plasma" },
    },
  ],
  RADIOLOGY: [
    {
      careCode: "RAD101",
      description: "CHEST X-RAY PA",
      activityStatus: "ACTIVE",
      attributes: { note: "Demo only; confirm Care2000 radiology master." },
    },
  ],
};

function normalizedStatus(raw) {
  if (raw === null || raw === undefined || raw === "") return "UNKNOWN";
  const v = String(raw).trim().toUpperCase();
  const active = (process.env.PHARMACY_ACTIVE_VALUES || "Y,A,1")
    .split(",")
    .map(x => x.trim().toUpperCase());
  const inactive = (process.env.PHARMACY_INACTIVE_VALUES || "N,I,0")
    .split(",")
    .map(x => x.trim().toUpperCase());
  if (active.includes(v)) return "ACTIVE";
  if (inactive.includes(v)) return "INACTIVE";
  return "UNKNOWN";
}

function customSql(file) {
  const p = path.resolve(__dirname, file);
  if (!fs.existsSync(p)) return null;
  return fs.readFileSync(p, "utf8");
}

async function queryOracle(department, q, limit) {
  return withReadConnection(async connection => {
    if (department === "PHARMACY") {
      const activeColumn = process.env.PHARMACY_ACTIVE_COLUMN?.trim();
      if (activeColumn && !/^[A-Z0-9_]+$/i.test(activeColumn)) {
        const e = new Error("Invalid PHARMACY_ACTIVE_COLUMN.");
        e.status = 500;
        throw e;
      }

      const activeSelect = activeColumn
        ? `${activeColumn} AS "activityRaw"`
        : `NULL AS "activityRaw"`;

      const sql = `
        SELECT *
        FROM (
          SELECT
            PR_PROD_CODE AS "careCode",
            PR_PROD_DESC AS "description",
            ${activeSelect},
            PR_GENR_CODE AS "genericCode",
            PR_FORM_CODE AS "formCode",
            ST_FORMU AS "formulation",
            PACKDESC AS "packDesc",
            PR_UNIT_BASE AS "baseUnit",
            DHA_PROD_CODE AS "existingDhaCode",
            DHA_PROD_DESC AS "existingDhaDesc"
          FROM QUEST.PR_PRODUCT
          WHERE ISDRUG = 'Y'
            AND (
              :q IS NULL
              OR UPPER(PR_PROD_CODE) LIKE '%' || UPPER(:q) || '%'
              OR UPPER(PR_PROD_DESC) LIKE '%' || UPPER(:q) || '%'
            )
          ORDER BY PR_PROD_DESC
        )
        WHERE ROWNUM <= :lim`;

      const result = await connection.execute(
        sql,
        { q: q || null, lim: limit },
        { outFormat: oracledb.OUT_FORMAT_OBJECT }
      );

      return result.rows.map(x => ({
        careCode: x.careCode,
        description: x.description,
        activityStatus: normalizedStatus(x.activityRaw),
        attributes: {
          genericCode: x.genericCode,
          formCode: x.formCode,
          formulation: x.formulation,
          packDesc: x.packDesc,
          baseUnit: x.baseUnit,
          existingDhaCode: x.existingDhaCode,
          existingDhaDesc: x.existingDhaDesc,
        },
      }));
    }

    const file =
      department === "LABORATORY"
        ? process.env.LAB_SQL_FILE
        : process.env.RADIOLOGY_SQL_FILE;
    const sql = file && customSql(file);

    if (!sql) {
      return {
        configRequired: true,
        message:
          `${department} Oracle source SQL is not configured yet. ` +
          "Use the supplied SQL template after confirming the Care2000 master table.",
        records: [],
      };
    }

    const result = await connection.execute(
      sql,
      { q: q || null, lim: limit },
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );

    return result.rows.map(x => ({
      careCode: x.careCode,
      description: x.description,
      activityStatus: normalizedStatus(x.activityRaw),
      attributes: x.attributesJson ? JSON.parse(x.attributesJson) : {},
    }));
  });
}

export async function getSourceRecords({ department, q, activity, limit }) {
  const mode = (process.env.SOURCE_MODE || "oracle").toLowerCase();
  let payload;

  if (mode === "oracle") {
    const result = await queryOracle(department, q, limit);
    payload = Array.isArray(result) ? { records: result } : result;
  } else {
    let rows = demo[department] || [];
    if (q) {
      rows = rows.filter(x =>
        `${x.careCode} ${x.description}`.toUpperCase().includes(q.toUpperCase())
      );
    }
    payload = { records: rows.slice(0, limit) };
  }

  if (activity !== "ALL") {
    payload.records = payload.records.filter(x => x.activityStatus === activity);
  }

  return payload;
}

export async function getSourceRecordByCode({ department, careCode }) {
  const code = String(careCode || '').trim();
  if (!code) {
    const e = new Error('Care code is required.');
    e.status = 400;
    throw e;
  }

  // Re-read the source from the trusted Oracle/reporting layer rather than
  // trusting a browser-supplied description or source snapshot.
  const payload = await getSourceRecords({
    department,
    q: code,
    activity: 'ALL',
    limit: 200,
  });

  if (payload.configRequired) {
    const e = new Error(payload.message || `${department} source is not configured.`);
    e.status = 409;
    throw e;
  }

  const record = (payload.records || []).find(
    x => String(x.careCode).trim().toUpperCase() === code.toUpperCase()
  );

  if (!record) {
    const e = new Error(`Care source record '${code}' was not found in ${department}.`);
    e.status = 404;
    throw e;
  }

  return record;
}

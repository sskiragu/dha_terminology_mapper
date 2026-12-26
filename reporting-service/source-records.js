import { withReadConnection, oracledb } from "./oracle.js";

const demo = {
  PHARMACY: [
    { careCode: "000123", description: "AMOXICILLIN 500MG CAP", activityStatus: "ACTIVE", attributes: { categoryCode: "PENICILLIN", categoryName: "ANTIBIOTIC - PENICILLINS" } },
    { careCode: "000124", description: "PARACETAMOL 500MG TAB", activityStatus: "ACTIVE", attributes: { categoryCode: "ANALGESICN", categoryName: "ANALGESICS(NSAID)" } },
  ],
  LABORATORY: [
    { careCode: "40323", description: "URINE ROUTINE", activityStatus: "ACTIVE", attributes: { categoryCode: "UR", categoryName: "URINALYSIS" } },
    { careCode: "40110", description: "SERUM CREATININE", activityStatus: "ACTIVE", attributes: { categoryCode: "PB", categoryName: "BIOCHEMISTRY" } },
  ],
  RADIOLOGY: [
    { careCode: "RAD101", description: "CHEST X-RAY PA", activityStatus: "ACTIVE", attributes: { note: "Demo only; confirm Care2000 radiology master." } },
  ],
};

const columnCache = new Map();

async function hasColumn(connection, owner, tableName, columnName) {
  const key = `${owner}.${tableName}.${columnName}`;
  if (columnCache.has(key)) return columnCache.get(key);

  const r = await connection.execute(
    `SELECT COUNT(*) AS "cnt"
       FROM ALL_TAB_COLUMNS
      WHERE OWNER = :owner
        AND TABLE_NAME = :table_name
        AND COLUMN_NAME = :column_name`,
    {
      owner: owner.toUpperCase(),
      table_name: tableName.toUpperCase(),
      column_name: columnName.toUpperCase(),
    },
    { outFormat: oracledb.OUT_FORMAT_OBJECT }
  );

  const exists = Number(r.rows?.[0]?.cnt || 0) > 0;
  columnCache.set(key, exists);
  return exists;
}

function normalizedStatus(raw, prefix = "PHARMACY") {
  if (raw === null || raw === undefined || raw === "") return "UNKNOWN";
  const v = String(raw).trim().toUpperCase();
  const active = (process.env[`${prefix}_ACTIVE_VALUES`] || "Y,A,1")
    .split(",").map(x => x.trim().toUpperCase()).filter(Boolean);
  const inactive = (process.env[`${prefix}_INACTIVE_VALUES`] || "N,I,0")
    .split(",").map(x => x.trim().toUpperCase()).filter(Boolean);
  if (active.includes(v)) return "ACTIVE";
  if (inactive.includes(v)) return "INACTIVE";
  return "UNKNOWN";
}

function safePage(page, pageSize) {
  const size = [25, 50, 100].includes(Number(pageSize)) ? Number(pageSize) : 50;
  const p = Math.max(1, Number(page) || 1);
  return { page: p, pageSize: size, startRow: (p - 1) * size, endRow: p * size };
}

function literalValues(envName, fallback) {
  return (process.env[envName] || fallback)
    .split(",")
    .map(x => x.trim().toUpperCase())
    .filter(x => /^[A-Z0-9_-]+$/.test(x));
}

function activityPredicate(column, activity, prefix) {
  if (activity === "ALL") return "";
  if (!column) return activity === "UNKNOWN" ? "" : " AND 1 = 0";
  const active = literalValues(`${prefix}_ACTIVE_VALUES`, "Y,A,1").map(x => `'${x}'`).join(",");
  const inactive = literalValues(`${prefix}_INACTIVE_VALUES`, "N,I,0").map(x => `'${x}'`).join(",");
  if (activity === "ACTIVE") return ` AND UPPER(NVL(TO_CHAR(${column}), '')) IN (${active || "''"})`;
  if (activity === "INACTIVE") return ` AND UPPER(NVL(TO_CHAR(${column}), '')) IN (${inactive || "''"})`;
  if (activity === "UNKNOWN") {
    return ` AND UPPER(NVL(TO_CHAR(${column}), '')) NOT IN (${[active, inactive].filter(Boolean).join(",") || "''"})`;
  }
  return "";
}

async function pharmacyRecords(connection, { q, activity, category, mappingState, page, pageSize }) {
  const pg = safePage(page, pageSize);
  const activeColumn = process.env.PHARMACY_ACTIVE_COLUMN?.trim();
  if (activeColumn && !/^[A-Z0-9_]+$/i.test(activeColumn)) {
    const e = new Error("Invalid PHARMACY_ACTIVE_COLUMN.");
    e.status = 500;
    throw e;
  }

  const activeSelect = activeColumn ? `p.${activeColumn} AS "activityRaw"` : `NULL AS "activityRaw"`;
  const activitySql = activityPredicate(activeColumn ? `p.${activeColumn}` : null, activity, "PHARMACY");
  const whereSql = `
    WHERE (:q IS NULL
           OR UPPER(p.PR_PROD_CODE) LIKE '%' || UPPER(:q) || '%'
           OR UPPER(p.PR_PROD_DESC) LIKE '%' || UPPER(:q) || '%'
           OR UPPER(NVL(s.SUB_CAT_DESC, '')) LIKE '%' || UPPER(:q) || '%')
      AND (:category IS NULL OR p.ST_SUB_CATG = :category)
      AND (
        :mapping_state IS NULL
        OR (:mapping_state = 'UNMAPPED' AND mw.MAPPING_STATUS IS NULL)
        OR mw.MAPPING_STATUS = :mapping_state
      )
      ${activitySql}
  `;

  const count = await connection.execute(
    `SELECT COUNT(*) AS "total"
       FROM QUEST.PR_PRODUCT p
       LEFT JOIN (
         SELECT SUB_CAT_CODE, PR_CATG_CODE, MAX(SUB_CAT_DESC) AS SUB_CAT_DESC
         FROM QUEST.PR_SUB_CATEGORY
         GROUP BY SUB_CAT_CODE, PR_CATG_CODE
       ) s
         ON s.SUB_CAT_CODE = p.ST_SUB_CATG
        AND s.PR_CATG_CODE = p.ST_CATG
       LEFT JOIN (
         SELECT
           TARGET_KEY_VALUE,
           MAX(STATUS) KEEP (DENSE_RANK LAST ORDER BY WORKFLOW_ID) AS MAPPING_STATUS
         FROM CARE.DHA_MAPPING_WORKFLOW
         WHERE DEPARTMENT = 'PHARMACY'
           AND TARGET_TABLE = 'PR_PRODUCT'
           AND TARGET_KEY_COLUMN = 'PR_PROD_CODE'
         GROUP BY TARGET_KEY_VALUE
       ) mw
         ON mw.TARGET_KEY_VALUE = p.PR_PROD_CODE
       ${whereSql}`,
    { q: q || null, category: category || null, mapping_state: mappingState || null },
    { outFormat: oracledb.OUT_FORMAT_OBJECT }
  );

  const result = await connection.execute(
    `SELECT *
       FROM (
         SELECT src.*, ROWNUM AS "rn"
         FROM (
           SELECT
             p.PR_PROD_CODE AS "careCode",
             p.PR_PROD_DESC AS "description",
             ${activeSelect},
             p.PR_GENR_CODE AS "genericCode",
             p.PR_FORM_CODE AS "formCode",
             p.ST_FORMU AS "formulation",
             p.PACKDESC AS "packDesc",
             p.PR_UNIT_BASE AS "baseUnit",
             p.TERM_ID AS "existingTermId",
             p.ST_CATG AS "categoryGroup",
             p.ST_SUB_CATG AS "categoryCode",
             s.SUB_CAT_DESC AS "categoryName",
             mw.MAPPING_STATUS AS "mappingState"
           FROM QUEST.PR_PRODUCT p
           LEFT JOIN (
             SELECT SUB_CAT_CODE, PR_CATG_CODE, MAX(SUB_CAT_DESC) AS SUB_CAT_DESC
             FROM QUEST.PR_SUB_CATEGORY
             GROUP BY SUB_CAT_CODE, PR_CATG_CODE
           ) s
             ON s.SUB_CAT_CODE = p.ST_SUB_CATG
            AND s.PR_CATG_CODE = p.ST_CATG
           LEFT JOIN (
             SELECT
               TARGET_KEY_VALUE,
               MAX(STATUS) KEEP (DENSE_RANK LAST ORDER BY WORKFLOW_ID) AS MAPPING_STATUS
             FROM CARE.DHA_MAPPING_WORKFLOW
             WHERE DEPARTMENT = 'PHARMACY'
               AND TARGET_TABLE = 'PR_PRODUCT'
               AND TARGET_KEY_COLUMN = 'PR_PROD_CODE'
             GROUP BY TARGET_KEY_VALUE
           ) mw
             ON mw.TARGET_KEY_VALUE = p.PR_PROD_CODE
           ${whereSql}
           ORDER BY p.PR_PROD_DESC, p.PR_PROD_CODE
         ) src
         WHERE ROWNUM <= :end_row
       )
       WHERE "rn" > :start_row`,
    { q: q || null, category: category || null, mapping_state: mappingState || null, end_row: pg.endRow, start_row: pg.startRow },
    { outFormat: oracledb.OUT_FORMAT_OBJECT }
  );

  return {
    records: result.rows.map(x => ({
      careCode: x.careCode,
      description: x.description,
      activityStatus: normalizedStatus(x.activityRaw, "PHARMACY"),
      attributes: {
        genericCode: x.genericCode,
        formCode: x.formCode,
        formulation: x.formulation,
        packDesc: x.packDesc,
        baseUnit: x.baseUnit,
        existingTermId: x.existingTermId,
        categoryGroup: x.categoryGroup,
        categoryCode: x.categoryCode,
        categoryName: x.categoryName,
        mappingState: x.mappingState || "UNMAPPED",
      },
    })),
    total: Number(count.rows?.[0]?.total || 0),
    ...pg,
  };
}

function procedureScope(department) {
  if (department === "LABORATORY") {
    return {
      sourceFilter: "oi.OI_PROC_DEPT = 'LAB'",
      prefix: "LABORATORY",
    };
  }

  if (department === "RADIOLOGY") {
    return {
      sourceFilter: "oi.OI_PROC_DEPT = 'RAD'",
      prefix: "RADIOLOGY",
    };
  }

  return null;
}

async function procedureRecords(connection, department, { q, activity, category, mappingState, page, pageSize }) {
  const scope = procedureScope(department);
  const pg = safePage(page, pageSize);
  const hasTermId = await hasColumn(connection, "CARE", "ORG_INS_PROCEDURE", "TERM_ID");
  const hasActive = await hasColumn(connection, "CARE", "ORG_INS_PROCEDURE", "OI_PROC_ACTIVE");
  const termIdSelect = hasTermId ? 'MAX(oi.TERM_ID) AS "existingTermId",' : 'CAST(NULL AS NUMBER) AS "existingTermId",';
  const termIdVariantsSelect = hasTermId
    ? 'COUNT(DISTINCT oi.TERM_ID) AS "termIdVariants",'
    : '0 AS "termIdVariants",';
  const activitySelect = hasActive
    ? 'MAX(oi.OI_PROC_ACTIVE) AS "activityRaw",'
    : 'CAST(NULL AS VARCHAR2(30)) AS "activityRaw",';

  if (!scope) {
    return {
      configRequired: true,
      message:
        "Radiology uses CARE.ORG_INS_PROCEDURE, but its Care department/group scope is not confirmed yet. " +
        "Set RADIOLOGY_PROC_DEPT_VALUES and/or RADIOLOGY_GROUP_CODES after running sql/04_discover_org_ins_procedure_scope.sql.",
      records: [],
      total: 0,
      ...pg,
    };
  }

  const activitySql = activityPredicate(hasActive ? "oi.OI_PROC_ACTIVE" : null, activity, scope.prefix);
  const whereSql = `
    WHERE ${scope.sourceFilter}
      AND (:q IS NULL
           OR TO_CHAR(oi.OI_PROC_SEQ_NO) LIKE '%' || :q || '%'
           OR UPPER(oi.OI_PROC_SEQ_DES) LIKE '%' || UPPER(:q) || '%'
           OR UPPER(NVL(oi.OI_PROC_GRP_DES, '')) LIKE '%' || UPPER(:q) || '%')
      AND (:category IS NULL OR oi.OI_PROC_GRP_CD = :category)
      AND (
        :mapping_state IS NULL
        OR (:mapping_state = 'UNMAPPED' AND mw.MAPPING_STATUS IS NULL)
        OR mw.MAPPING_STATUS = :mapping_state
      )
      ${activitySql}
  `;

  const mappingJoin = `
    LEFT JOIN (
      SELECT
        TARGET_KEY_VALUE,
        MAX(STATUS) KEEP (DENSE_RANK LAST ORDER BY WORKFLOW_ID) AS MAPPING_STATUS
      FROM CARE.DHA_MAPPING_WORKFLOW
      WHERE DEPARTMENT = '${department}'
        AND TARGET_TABLE = 'ORG_INS_PROCEDURE'
        AND TARGET_KEY_COLUMN = 'OI_PROC_SEQ_NO'
      GROUP BY TARGET_KEY_VALUE
    ) mw
      ON mw.TARGET_KEY_VALUE = TO_CHAR(oi.OI_PROC_SEQ_NO)
  `;

  const count = await connection.execute(
    `SELECT COUNT(*) AS "total"
       FROM (
         SELECT oi.OI_PROC_SEQ_NO
         FROM CARE.ORG_INS_PROCEDURE oi
         ${mappingJoin}
         ${whereSql}
         GROUP BY oi.OI_PROC_SEQ_NO
       )`,
    { q: q || null, category: category || null, mapping_state: mappingState || null },
    { outFormat: oracledb.OUT_FORMAT_OBJECT }
  );

  const result = await connection.execute(
    `SELECT *
       FROM (
         SELECT src.*, ROWNUM AS "rn"
         FROM (
           SELECT
             oi.OI_PROC_SEQ_NO AS "careCode",
             MAX(oi.OI_PROC_SEQ_DES) AS "description",
             ${activitySelect}
             MAX(oi.OI_PROC_DEPT) AS "procedureDepartment",
             MAX(oi.OI_PROC_GRP_CD) AS "categoryCode",
             MAX(oi.OI_PROC_GRP_DES) AS "categoryName",
             ${termIdSelect}
             ${termIdVariantsSelect}
             COUNT(*) AS "organizationRows",
             COUNT(DISTINCT oi.OI_CD) AS "organizationCount",
             COUNT(DISTINCT oi.OI_PROC_GRP_CD) AS "groupVariants",
             COUNT(DISTINCT oi.OI_PROC_SEQ_DES) AS "descriptionVariants",
             MAX(mw.MAPPING_STATUS) AS "mappingState"
           FROM CARE.ORG_INS_PROCEDURE oi
           ${mappingJoin}
           ${whereSql}
           GROUP BY oi.OI_PROC_SEQ_NO
           ORDER BY MAX(oi.OI_PROC_SEQ_DES), oi.OI_PROC_SEQ_NO
         ) src
         WHERE ROWNUM <= :end_row
       )
       WHERE "rn" > :start_row`,
    {
      q: q || null,
      category: category || null,
      mapping_state: mappingState || null,
      end_row: pg.endRow,
      start_row: pg.startRow,
    },
    { outFormat: oracledb.OUT_FORMAT_OBJECT }
  );

  return {
    records: result.rows.map(x => ({
      careCode: String(x.careCode),
      description: x.description,
      activityStatus: normalizedStatus(x.activityRaw, scope.prefix),
      attributes: {
        procedureDepartment: x.procedureDepartment,
        categoryCode: x.categoryCode,
        categoryName: x.categoryName,
        existingTermId: x.existingTermId,
        termIdVariants: Number(x.termIdVariants || 0),
        organizationRows: Number(x.organizationRows || 0),
        organizationCount: Number(x.organizationCount || 0),
        groupVariants: Number(x.groupVariants || 0),
        descriptionVariants: Number(x.descriptionVariants || 0),
        mappingState: x.mappingState || "UNMAPPED",
      },
    })),
    total: Number(count.rows?.[0]?.total || 0),
    ...pg,
  };
}

async function queryOracle(params) {
  return withReadConnection(async connection => {
    if (params.department === "PHARMACY") return pharmacyRecords(connection, params);
    if (params.department === "LABORATORY" || params.department === "RADIOLOGY") {
      return procedureRecords(connection, params.department, params);
    }
    return { records: [], total: 0, ...safePage(params.page, params.pageSize) };
  });
}

export async function getSourceCategories({ department }) {
  const mode = (process.env.SOURCE_MODE || "oracle").toLowerCase();
  if (mode !== "oracle") {
    const values = new Map();
    for (const row of demo[department] || []) {
      const code = row.attributes?.categoryCode;
      const label = row.attributes?.categoryName;
      if (code) values.set(String(code), String(label || code));
    }
    return { categories: [...values].map(([code, label]) => ({ code, label })).sort((a, b) => a.label.localeCompare(b.label)) };
  }

  return withReadConnection(async connection => {
    if (department === "PHARMACY") {
      const r = await connection.execute(
        `SELECT
            s.SUB_CAT_CODE AS "code",
            MAX(s.SUB_CAT_DESC) AS "label",
            COUNT(DISTINCT p.PR_PROD_CODE) AS "count"
         FROM QUEST.PR_SUB_CATEGORY s
         JOIN QUEST.PR_PRODUCT p
           ON p.ST_SUB_CATG = s.SUB_CAT_CODE
          AND p.ST_CATG = s.PR_CATG_CODE
        GROUP BY s.SUB_CAT_CODE
        ORDER BY MAX(s.SUB_CAT_DESC), s.SUB_CAT_CODE`,
        {},
        { outFormat: oracledb.OUT_FORMAT_OBJECT }
      );
      return { categories: r.rows.map(x => ({ code: x.code, label: x.label || x.code, count: Number(x.count || 0) })) };
    }

    if (department === "LABORATORY" || department === "RADIOLOGY") {
      const scope = procedureScope(department);
      if (!scope) {
        return {
          categories: [],
          configRequired: true,
          message:
            "Radiology CARE.ORG_INS_PROCEDURE scope is not confirmed yet. Run sql/04_discover_org_ins_procedure_scope.sql first.",
        };
      }

      const r = await connection.execute(
        `SELECT
            OI_PROC_GRP_CD AS "code",
            MAX(NVL(OI_PROC_GRP_DES, OI_PROC_GRP_CD)) AS "label",
            COUNT(DISTINCT OI_PROC_SEQ_NO) AS "count"
         FROM CARE.ORG_INS_PROCEDURE oi
        WHERE ${scope.sourceFilter}
          AND OI_PROC_GRP_CD IS NOT NULL
        GROUP BY OI_PROC_GRP_CD
        ORDER BY MAX(NVL(OI_PROC_GRP_DES, OI_PROC_GRP_CD)), OI_PROC_GRP_CD`,
        {},
        { outFormat: oracledb.OUT_FORMAT_OBJECT }
      );
      return {
        categories: r.rows.map(x => ({
          code: x.code,
          label: x.label || x.code,
          count: Number(x.count || 0),
        })),
      };
    }

    return { categories: [] };
  });
}

export async function getSourceRecords({
  department,
  q = "",
  activity = "ALL",
  category = "",
  mappingState = "",
  page = 1,
  pageSize = 50,
}) {
  const mode = (process.env.SOURCE_MODE || "oracle").toLowerCase();
  const pg = safePage(page, pageSize);

  if (mode === "oracle") {
    const payload = await queryOracle({
      department,
      q: String(q || "").trim(),
      activity: String(activity || "ALL").toUpperCase(),
      category: String(category || "").trim(),
      mappingState: String(mappingState || "").trim().toUpperCase(),
      page: pg.page,
      pageSize: pg.pageSize,
    });
    return {
      ...payload,
      totalPages: Math.max(1, Math.ceil(Number(payload.total || 0) / pg.pageSize)),
    };
  }

  let rows = [...(demo[department] || [])];
  if (q) rows = rows.filter(x => `${x.careCode} ${x.description} ${x.attributes?.categoryName || ""}`.toUpperCase().includes(String(q).toUpperCase()));
  if (category) rows = rows.filter(x => String(x.attributes?.categoryCode || "") === String(category));
  if (activity !== "ALL") rows = rows.filter(x => x.activityStatus === activity);
  if (mappingState) rows = rows.filter(x => String(x.attributes?.mappingState || "UNMAPPED") === String(mappingState));
  const total = rows.length;
  rows = rows.slice(pg.startRow, pg.endRow);
  return { records: rows, total, ...pg, totalPages: Math.max(1, Math.ceil(total / pg.pageSize)) };
}

export async function getSourceRecordByCode({ department, careCode }) {
  const code = String(careCode || "").trim();
  if (!code) {
    const e = new Error("Care code is required.");
    e.status = 400;
    throw e;
  }

  const payload = await getSourceRecords({
    department,
    q: code,
    activity: "ALL",
    category: "",
    page: 1,
    pageSize: 100,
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

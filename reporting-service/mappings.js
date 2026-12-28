import { withDhaConnection, oracledb } from "./oracle.js";
import { getSourceRecordByCode } from "./source-records.js";

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

const SYSTEM_BY_DEPARTMENT = {
  PHARMACY: "HPT",
  LABORATORY: "LOINC",
  RADIOLOGY: "LOINC",
};

function targetForDepartment(department) {
  if (department === "PHARMACY") {
    return { table: "PR_PRODUCT", keyColumn: "PR_PROD_CODE" };
  }

  if (department === "LABORATORY" || department === "RADIOLOGY") {
    const prefix = department === "LABORATORY" ? "LAB" : "RADIOLOGY";
    return {
      table: (process.env[`${prefix}_TARGET_TABLE`] || "ORG_INS_PROCEDURE").trim().toUpperCase(),
      keyColumn: (process.env[`${prefix}_TARGET_KEY_COLUMN`] || "OI_PROC_SEQ_NO").trim().toUpperCase(),
    };
  }

  throw httpError(400, "Unsupported mapping department.");
}

function rowToMapping(r) {
  return {
    id: String(r.workflowId),
    siteCode: process.env.SITE_CODE || "MOMBASA",
    department: r.department,
    targetTable: r.targetTable,
    targetKeyColumn: r.targetKeyColumn,
    careCode: r.careCode,
    careDescription: r.careDescription,
    termId: Number(r.termId),
    standardSystem: r.standardSystem,
    standardCode: r.standardCode,
    standardDisplay: r.standardDisplay,
    status: r.status,
    mappedBy: r.mappedBy ? { displayName: r.mappedBy } : null,
    submittedBy: r.submittedBy ? { displayName: r.submittedBy } : null,
    approvedBy: r.approvedBy ? { displayName: r.approvedBy } : null,
    mappedAt: r.mappedAt,
    submittedAt: r.submittedAt,
    approvedAt: r.approvedAt,
    reviewComment: r.reviewComment,
    appliedBy: r.appliedBy,
    appliedAt: r.appliedAt,
    updatedAt: r.updatedAt,
  };
}

const SELECT_COLUMNS = `
  m.WORKFLOW_ID AS "workflowId",
  m.DEPARTMENT AS "department",
  m.TARGET_TABLE AS "targetTable",
  m.TARGET_KEY_COLUMN AS "targetKeyColumn",
  m.TARGET_KEY_VALUE AS "careCode",
  m.CARE_DESCRIPTION AS "careDescription",
  m.TERM_ID AS "termId",
  t.SOURCE_SYSTEM AS "standardSystem",
  t.SOURCE_CONCEPT_ID AS "standardCode",
  t.CONCEPT_NAME AS "standardDisplay",
  m.STATUS AS "status",
  m.MAPPED_BY AS "mappedBy",
  m.MAPPED_DATE AS "mappedAt",
  m.SUBMITTED_BY AS "submittedBy",
  m.SUBMITTED_DATE AS "submittedAt",
  m.APPROVED_BY AS "approvedBy",
  m.APPROVED_DATE AS "approvedAt",
  COALESCE(m.RETURN_REASON, m.COMMENTS) AS "reviewComment",
  m.APPLIED_BY AS "appliedBy",
  m.APPLIED_DATE AS "appliedAt",
  m.UPDATED_DATE AS "updatedAt"
`;

async function getMappingWithConnection(connection, id) {
  const r = await connection.execute(
    `SELECT ${SELECT_COLUMNS}
       FROM CARE.DHA_MAPPING_WORKFLOW m
       JOIN CARE.DHA_TERM_CONCEPT t ON t.TERM_ID = m.TERM_ID
      WHERE m.WORKFLOW_ID = :id`,
    { id: Number(id) },
    { outFormat: oracledb.OUT_FORMAT_OBJECT }
  );
  return r.rows?.[0] ? rowToMapping(r.rows[0]) : null;
}

export async function listMappings({ department, status, limit = 1000 }) {
  return withDhaConnection(async connection => {
    const r = await connection.execute(
      `SELECT *
         FROM (
           SELECT ${SELECT_COLUMNS}
             FROM CARE.DHA_MAPPING_WORKFLOW m
             JOIN CARE.DHA_TERM_CONCEPT t ON t.TERM_ID = m.TERM_ID
            WHERE (:department IS NULL OR m.DEPARTMENT = :department)
              AND (:status IS NULL OR m.STATUS = :status)
            ORDER BY m.UPDATED_DATE DESC, m.WORKFLOW_ID DESC
         )
        WHERE ROWNUM <= :lim`,
      {
        department: department || null,
        status: status || null,
        lim: Math.min(5000, Math.max(1, Number(limit) || 1000)),
      },
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );
    return r.rows.map(rowToMapping);
  });
}

export async function getMapping(id) {
  return withDhaConnection(connection => getMappingWithConnection(connection, id));
}

export async function createMapping({ department, careCode, termId, actor }) {
  const expectedSystem = SYSTEM_BY_DEPARTMENT[department];
  if (!expectedSystem) throw httpError(400, "Unsupported mapping department.");

  const target = targetForDepartment(department);
  const careRecord = await getSourceRecordByCode({ department, careCode });
  if (careRecord.activityStatus === "INACTIVE") {
    throw httpError(409, "Inactive Care records cannot receive a new terminology mapping.");
  }

  return withDhaConnection(async connection => {
    const term = await connection.execute(
      `SELECT
         TERM_ID AS "termId", SOURCE_SYSTEM AS "system",
         SOURCE_CONCEPT_ID AS "code", CONCEPT_NAME AS "display",
         ACTIVE_FLAG AS "activeFlag"
       FROM CARE.DHA_TERM_CONCEPT
       WHERE TERM_ID = :term_id`,
      { term_id: Number(termId) },
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );

    const t = term.rows?.[0];
    if (!t) throw httpError(404, "Terminology concept was not found.");
    if (t.activeFlag !== "Y") {
      throw httpError(409, "Retired/inactive terminology concepts cannot be used for a new mapping.");
    }
    if (t.system !== expectedSystem) {
      throw httpError(400, `${department} mappings must use ${expectedSystem}, not ${t.system}.`);
    }

    const returned = await connection.execute(
      `SELECT WORKFLOW_ID AS "workflowId"
         FROM CARE.DHA_MAPPING_WORKFLOW
        WHERE TARGET_TABLE = :target_table
          AND TARGET_KEY_COLUMN = :target_key_column
          AND TARGET_KEY_VALUE = :target_key_value
          AND STATUS = 'RETURNED'
          AND ROWNUM = 1`,
      {
        target_table: target.table,
        target_key_column: target.keyColumn,
        target_key_value: String(careCode).slice(0, 100),
      },
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );
    if (returned.rows?.length) {
      throw httpError(
        409,
        `This Care record has a returned mapping awaiting correction (workflow ${returned.rows[0].workflowId}). Correct that mapping instead of creating another.`
      );
    }

    const duplicate = await connection.execute(
      `SELECT WORKFLOW_ID AS "workflowId", STATUS AS "status"
         FROM CARE.DHA_MAPPING_WORKFLOW
        WHERE TARGET_TABLE = :target_table
          AND TARGET_KEY_COLUMN = :target_key_column
          AND TARGET_KEY_VALUE = :target_key_value
          AND TERM_ID = :term_id
          AND STATUS NOT IN ('CANCELLED','FAILED')
          AND ROWNUM = 1`,
      {
        target_table: target.table,
        target_key_column: target.keyColumn,
        target_key_value: String(careCode).slice(0, 100),
        term_id: Number(termId),
      },
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );
    if (duplicate.rows?.length) {
      throw httpError(409, `This mapping already exists with status ${duplicate.rows[0].status}.`);
    }

    const out = await connection.execute(
      `INSERT INTO CARE.DHA_MAPPING_WORKFLOW
      (
        DEPARTMENT, TARGET_TABLE, TARGET_KEY_COLUMN, TARGET_KEY_VALUE,
        CARE_DESCRIPTION, TERM_ID, STATUS,
        MAPPED_BY, MAPPED_DATE, CREATED_DATE, UPDATED_DATE
      )
      VALUES
      (
        :department, :target_table, :target_key_column, :target_key_value,
        :care_description, :term_id, 'DRAFT',
        :mapped_by, SYSDATE, SYSDATE, SYSDATE
      )
      RETURNING WORKFLOW_ID INTO :workflow_id`,
      {
        department,
        target_table: target.table,
        target_key_column: target.keyColumn,
        target_key_value: String(careCode).slice(0, 100),
        care_description: String(careRecord.description).slice(0, 500),
        term_id: Number(termId),
        mapped_by: String(actor.username).slice(0, 100),
        workflow_id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
      },
      { autoCommit: true }
    );

    return await getMappingWithConnection(connection, out.outBinds.workflow_id[0]);
  });
}

export async function submitMapping({ id, actor }) {
  return withDhaConnection(async connection => {
    const r = await connection.execute(
      `UPDATE CARE.DHA_MAPPING_WORKFLOW
          SET STATUS = 'SUBMITTED',
              SUBMITTED_BY = :submitted_by,
              SUBMITTED_DATE = SYSDATE,
              RETURNED_BY = NULL,
              RETURNED_DATE = NULL,
              RETURN_REASON = NULL,
              UPDATED_DATE = SYSDATE
        WHERE WORKFLOW_ID = :id
          AND STATUS = 'DRAFT'`,
      {
        submitted_by: String(actor.username).slice(0, 100),
        id: Number(id),
      },
      { autoCommit: true }
    );
    if (r.rowsAffected !== 1) {
      throw httpError(409, "Only draft mappings can be submitted. Returned mappings must be corrected first.");
    }
    return await getMappingWithConnection(connection, id);
  });
}

export async function reviewMapping({ id, decision, comment, actor }) {
  if (!["APPROVE", "RETURN"].includes(decision)) throw httpError(400, "Invalid review decision.");
  if (decision === "RETURN" && !String(comment || "").trim()) {
    throw httpError(400, "A return reason is required.");
  }

  return withDhaConnection(async connection => {
    const current = await connection.execute(
      `SELECT STATUS AS "status", MAPPED_BY AS "mappedBy"
         FROM CARE.DHA_MAPPING_WORKFLOW
        WHERE WORKFLOW_ID = :id
        FOR UPDATE`,
      { id: Number(id) },
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );

    const m = current.rows?.[0];
    if (!m) {
      await connection.rollback();
      throw httpError(404, "Mapping was not found.");
    }
    if (m.status !== "SUBMITTED") {
      await connection.rollback();
      throw httpError(409, "Only submitted mappings can be reviewed.");
    }
    if (m.mappedBy === actor.username) {
      await connection.rollback();
      throw httpError(403, "Separation of duties: you cannot approve your own mapping.");
    }

    if (decision === "APPROVE") {
      await connection.execute(
        `UPDATE CARE.DHA_MAPPING_WORKFLOW
            SET STATUS = 'APPROVED',
                APPROVED_BY = :approved_by,
                APPROVED_DATE = SYSDATE,
                COMMENTS = :comments,
                RETURNED_BY = NULL,
                RETURNED_DATE = NULL,
                RETURN_REASON = NULL,
                UPDATED_DATE = SYSDATE
          WHERE WORKFLOW_ID = :id`,
        {
          approved_by: String(actor.username).slice(0, 100),
          comments: String(comment || "").slice(0, 1000) || null,
          id: Number(id),
        }
      );
    } else {
      await connection.execute(
        `UPDATE CARE.DHA_MAPPING_WORKFLOW
            SET STATUS = 'RETURNED',
                APPROVED_BY = NULL,
                APPROVED_DATE = NULL,
                RETURNED_BY = :returned_by,
                RETURNED_DATE = SYSDATE,
                RETURN_REASON = :return_reason,
                UPDATED_DATE = SYSDATE
          WHERE WORKFLOW_ID = :id`,
        {
          returned_by: String(actor.username).slice(0, 100),
          return_reason: String(comment).slice(0, 1000),
          id: Number(id),
        }
      );
    }

    await connection.commit();
    return await getMappingWithConnection(connection, id);
  });
}


export async function applyMapping({ id, actor }) {
  return withDhaConnection(async connection => {
    const current = await connection.execute(
      `SELECT
          STATUS AS "status",
          DEPARTMENT AS "department",
          TARGET_TABLE AS "targetTable",
          TARGET_KEY_COLUMN AS "targetKeyColumn",
          TARGET_KEY_VALUE AS "careCode",
          TERM_ID AS "termId"
         FROM CARE.DHA_MAPPING_WORKFLOW
        WHERE WORKFLOW_ID = :id
        FOR UPDATE`,
      { id: Number(id) },
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );

    const m = current.rows?.[0];
    if (!m) {
      await connection.rollback();
      throw httpError(404, "Mapping was not found.");
    }
    if (m.status !== "APPROVED") {
      await connection.rollback();
      throw httpError(409, "Only approved mappings can be applied to Care2000.");
    }

    // Reversible Apply requires the Oracle apply-audit migration. Without it,
    // stop BEFORE any Care master DML instead of silently writing an untracked ID.
    const tracking = await connection.execute(
      `SELECT COUNT(*) AS "cnt"
         FROM ALL_TABLES
        WHERE OWNER = 'CARE'
          AND TABLE_NAME IN ('DHA_MAPPING_APPLY_AUDIT','DHA_MAPPING_APPLY_ROW')`,
      {},
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );
    if (Number(tracking.rows?.[0]?.cnt || 0) !== 2) {
      await connection.rollback();
      throw httpError(503,
        "Care2000 Apply is disabled until the Oracle apply-reset audit migration is installed on the terminology database.");
    }

    // Legacy approved TEST-SCT radiology demo mappings must never be applied.
    // New radiology mappings use genuine active LOINC concepts; do not change
    // existing workflow rows or Care master TERM_ID references automatically.
    if (m.department === "RADIOLOGY") {
      const termCheck = await connection.execute(
        `SELECT SOURCE_SYSTEM AS "system",
                SOURCE_CONCEPT_ID AS "code",
                ACTIVE_FLAG AS "activeFlag",
                RETIRED_FLAG AS "retiredFlag"
           FROM CARE.DHA_TERM_CONCEPT
          WHERE TERM_ID = :term_id`,
        { term_id: Number(m.termId) },
        { outFormat: oracledb.OUT_FORMAT_OBJECT }
      );
      const term = termCheck.rows?.[0];
      if (!term || term.system !== "LOINC" ||
          term.activeFlag !== "Y" || term.retiredFlag === "Y" ||
          !/^\d{1,7}-\d$/.test(String(term.code || ""))) {
        await connection.rollback();
        throw httpError(409, "Radiology write-back requires an active, complete LOINC imaging code; legacy synthetic SNOMED demo mappings cannot be applied.");
      }
    }

    let appliedRows = 0;
    let previousRows = [];

    if (
      m.department === "PHARMACY" &&
      m.targetTable === "PR_PRODUCT" &&
      m.targetKeyColumn === "PR_PROD_CODE"
    ) {
      const product = await connection.execute(
        `SELECT ROWIDTOCHAR(ROWID) AS "rowId",
                TERM_ID AS "existingTermId"
           FROM QUEST.PR_PRODUCT
          WHERE PR_PROD_CODE = :care_code
          FOR UPDATE`,
        { care_code: m.careCode },
        { outFormat: oracledb.OUT_FORMAT_OBJECT }
      );

      if (!product.rows?.length) {
        await connection.rollback();
        throw httpError(404, `Care product '${m.careCode}' was not found in QUEST.PR_PRODUCT.`);
      }
      if (product.rows.length !== 1) {
        await connection.rollback();
        throw httpError(409, `Care product '${m.careCode}' is not unique in QUEST.PR_PRODUCT.`);
      }

      const existingTermId = product.rows[0].existingTermId;
      if (
        existingTermId !== null &&
        existingTermId !== undefined &&
        Number(existingTermId) !== Number(m.termId)
      ) {
        await connection.rollback();
        throw httpError(
          409,
          `Care product already has TERM_ID ${existingTermId}; approved mapping requests ${m.termId}. Resolve the conflict before applying.`
        );
      }

      const productUpdate = await connection.execute(
        `UPDATE QUEST.PR_PRODUCT
            SET TERM_ID = :term_id
          WHERE PR_PROD_CODE = :care_code`,
        { term_id: Number(m.termId), care_code: m.careCode }
      );

      if (productUpdate.rowsAffected !== 1) {
        await connection.rollback();
        throw httpError(409, "Write-back did not update exactly one Care product. No changes were committed.");
      }
      appliedRows = productUpdate.rowsAffected;
      previousRows = product.rows.map(row => ({
        rowId: row.rowId,
        previousTermId: row.existingTermId,
      }));
    } else if (
      ["LABORATORY", "RADIOLOGY"].includes(m.department) &&
      m.targetTable === "ORG_INS_PROCEDURE" &&
      m.targetKeyColumn === "OI_PROC_SEQ_NO"
    ) {
      const col = await connection.execute(
        `SELECT COUNT(*) AS "cnt"
           FROM ALL_TAB_COLUMNS
          WHERE OWNER = 'CARE'
            AND TABLE_NAME = 'ORG_INS_PROCEDURE'
            AND COLUMN_NAME = 'TERM_ID'`,
        {},
        { outFormat: oracledb.OUT_FORMAT_OBJECT }
      );

      if (Number(col.rows?.[0]?.cnt || 0) === 0) {
        await connection.rollback();
        throw httpError(
          409,
          "CARE.ORG_INS_PROCEDURE.TERM_ID does not exist. Run sql/05_add_service_term_id_writeback.sql first."
        );
      }

      const departmentCode = m.department === "LABORATORY" ? "LAB" : "RAD";
      const serviceCode = Number(m.careCode);
      if (!Number.isFinite(serviceCode)) {
        await connection.rollback();
        throw httpError(409, `Invalid ORG_INS_PROCEDURE service code '${m.careCode}'.`);
      }

      const serviceRows = await connection.execute(
        `SELECT ROWIDTOCHAR(ROWID) AS "rowId",
                TERM_ID AS "existingTermId"
           FROM CARE.ORG_INS_PROCEDURE
          WHERE OI_PROC_DEPT = :department_code
            AND OI_PROC_SEQ_NO = :care_code
          FOR UPDATE`,
        {
          department_code: departmentCode,
          care_code: serviceCode,
        },
        { outFormat: oracledb.OUT_FORMAT_OBJECT }
      );

      if (!serviceRows.rows?.length) {
        await connection.rollback();
        throw httpError(
          404,
          `Care service '${m.careCode}' was not found in ORG_INS_PROCEDURE department ${departmentCode}.`
        );
      }

      const existingIds = [
        ...new Set(
          serviceRows.rows
            .map(x => x.existingTermId)
            .filter(x => x !== null && x !== undefined)
            .map(Number)
        ),
      ];

      if (existingIds.length > 1) {
        await connection.rollback();
        throw httpError(
          409,
          `Care service has inconsistent existing TERM_ID values across its ${serviceRows.rows.length} physical rows. Resolve them before applying.`
        );
      }

      if (existingIds.length === 1 && existingIds[0] !== Number(m.termId)) {
        await connection.rollback();
        throw httpError(
          409,
          `Care service already has TERM_ID ${existingIds[0]}; approved mapping requests ${m.termId}. Resolve the conflict before applying.`
        );
      }

      const serviceUpdate = await connection.execute(
        `UPDATE CARE.ORG_INS_PROCEDURE
            SET TERM_ID = :term_id
          WHERE OI_PROC_DEPT = :department_code
            AND OI_PROC_SEQ_NO = :care_code`,
        {
          term_id: Number(m.termId),
          department_code: departmentCode,
          care_code: serviceCode,
        }
      );

      if (!serviceUpdate.rowsAffected || serviceUpdate.rowsAffected < 1) {
        await connection.rollback();
        throw httpError(409, "Service write-back updated no Care rows. No changes were committed.");
      }
      appliedRows = serviceUpdate.rowsAffected;
      previousRows = serviceRows.rows.map(row => ({
        rowId: row.rowId,
        previousTermId: row.existingTermId,
      }));
    } else {
      await connection.rollback();
      throw httpError(409, "This approved mapping target is not enabled for automated Care write-back.");
    }

    // Snapshot the exact previous value of each physical Care2000 row
    // in the SAME Oracle transaction. Undo is disabled without this record.
    if (previousRows.length !== appliedRows ||
        previousRows.some(row => typeof row.rowId !== "string" || !row.rowId)) {
      await connection.rollback();
      throw httpError(409, "Could not capture all Care row identities. Nothing was applied.");
    }

    const auditInsert = await connection.execute(
      `INSERT INTO CARE.DHA_MAPPING_APPLY_AUDIT
         (WORKFLOW_ID, APPLIED_TERM_ID, TARGET_ROW_COUNT, APPLIED_BY, APPLIED_AT, STATUS)
       VALUES (:workflow_id, :term_id, :row_count, :actor, SYSDATE, 'ACTIVE')
       RETURNING AUDIT_ID INTO :audit_id`,
      {
        workflow_id: Number(id),
        term_id: Number(m.termId),
        row_count: previousRows.length,
        actor: String(actor.username).slice(0, 100),
        audit_id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
      }
    );
    const auditId = Number(auditInsert.outBinds.audit_id[0]);

    await connection.executeMany(
      `INSERT INTO CARE.DHA_MAPPING_APPLY_ROW
         (AUDIT_ID, TARGET_ROW_ID, PREVIOUS_TERM_ID)
       VALUES (:audit_id, :row_id, :previous_term_id)`,
      previousRows.map(row => ({
        audit_id: auditId,
        row_id: row.rowId,
        previous_term_id: row.previousTermId == null ? null : Number(row.previousTermId),
      })),
      {
        bindDefs: {
          audit_id: { type: oracledb.NUMBER },
          row_id: { type: oracledb.STRING, maxSize: 30 },
          previous_term_id: { type: oracledb.NUMBER },
        },
      }
    );

    const workflowUpdate = await connection.execute(
      `UPDATE CARE.DHA_MAPPING_WORKFLOW
          SET STATUS = 'APPLIED',
              APPLIED_BY = :applied_by,
              APPLIED_DATE = SYSDATE,
              UPDATED_DATE = SYSDATE
        WHERE WORKFLOW_ID = :id
          AND STATUS = 'APPROVED'`,
      {
        applied_by: String(actor.username).slice(0, 100),
        id: Number(id),
      }
    );

    if (workflowUpdate.rowsAffected !== 1) {
      await connection.rollback();
      throw httpError(409, "Workflow state changed before write-back. No changes were committed.");
    }

    await connection.commit();
    const row = await getMappingWithConnection(connection, id);
    return { ...row, appliedRows };
  });
}

export async function revokeApproval({ id, reason, actor }) {
  const cleanReason = String(reason || "").trim();
  if (!cleanReason) throw httpError(400, "A reason is required to return an approved mapping for correction.");

  return withDhaConnection(async connection => {
    const current = await connection.execute(
      `SELECT STATUS AS "status"
         FROM CARE.DHA_MAPPING_WORKFLOW
        WHERE WORKFLOW_ID = :id
        FOR UPDATE`,
      { id: Number(id) },
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );

    const m = current.rows?.[0];
    if (!m) {
      await connection.rollback();
      throw httpError(404, "Mapping was not found.");
    }
    if (m.status !== "APPROVED") {
      await connection.rollback();
      throw httpError(409, "Only approved mappings can be returned for correction.");
    }

    const result = await connection.execute(
      `UPDATE CARE.DHA_MAPPING_WORKFLOW
          SET STATUS = 'RETURNED',
              APPROVED_BY = NULL,
              APPROVED_DATE = NULL,
              RETURNED_BY = :returned_by,
              RETURNED_DATE = SYSDATE,
              RETURN_REASON = :return_reason,
              UPDATED_DATE = SYSDATE
        WHERE WORKFLOW_ID = :id
          AND STATUS = 'APPROVED'`,
      {
        returned_by: String(actor.username).slice(0, 100),
        return_reason: cleanReason.slice(0, 1000),
        id: Number(id),
      }
    );

    if (result.rowsAffected !== 1) {
      await connection.rollback();
      throw httpError(409, "Approval state changed before it could be returned.");
    }

    await connection.commit();
    return await getMappingWithConnection(connection, id);
  });
}


export async function correctReturnedMapping({ id, termId, actor }) {
  return withDhaConnection(async connection => {
    const current = await connection.execute(
      `SELECT
          STATUS AS "status",
          DEPARTMENT AS "department",
          TARGET_TABLE AS "targetTable",
          TARGET_KEY_COLUMN AS "targetKeyColumn",
          TARGET_KEY_VALUE AS "careCode",
          TERM_ID AS "oldTermId"
         FROM CARE.DHA_MAPPING_WORKFLOW
        WHERE WORKFLOW_ID = :id
        FOR UPDATE`,
      { id: Number(id) },
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );

    const m = current.rows?.[0];
    if (!m) {
      await connection.rollback();
      throw httpError(404, "Mapping was not found.");
    }
    if (m.status !== "RETURNED") {
      await connection.rollback();
      throw httpError(409, "Only returned mappings can be corrected.");
    }

    const expectedSystem = SYSTEM_BY_DEPARTMENT[m.department];
    if (!expectedSystem) {
      await connection.rollback();
      throw httpError(400, "Unsupported mapping department.");
    }

    const term = await connection.execute(
      `SELECT
          TERM_ID AS "termId",
          SOURCE_SYSTEM AS "system",
          ACTIVE_FLAG AS "activeFlag"
         FROM CARE.DHA_TERM_CONCEPT
        WHERE TERM_ID = :term_id`,
      { term_id: Number(termId) },
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );

    const t = term.rows?.[0];
    if (!t) {
      await connection.rollback();
      throw httpError(404, "Terminology concept was not found.");
    }
    if (t.activeFlag !== "Y") {
      await connection.rollback();
      throw httpError(409, "Retired/inactive terminology concepts cannot be used for a correction.");
    }
    if (t.system !== expectedSystem) {
      await connection.rollback();
      throw httpError(400, `${m.department} mappings must use ${expectedSystem}, not ${t.system}.`);
    }

    const duplicate = await connection.execute(
      `SELECT WORKFLOW_ID AS "workflowId", STATUS AS "status"
         FROM CARE.DHA_MAPPING_WORKFLOW
        WHERE TARGET_TABLE = :target_table
          AND TARGET_KEY_COLUMN = :target_key_column
          AND TARGET_KEY_VALUE = :target_key_value
          AND TERM_ID = :term_id
          AND WORKFLOW_ID <> :id
          AND STATUS NOT IN ('CANCELLED','FAILED','RETURNED')
          AND ROWNUM = 1`,
      {
        target_table: m.targetTable,
        target_key_column: m.targetKeyColumn,
        target_key_value: m.careCode,
        term_id: Number(termId),
        id: Number(id),
      },
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );
    if (duplicate.rows?.length) {
      await connection.rollback();
      throw httpError(409, `The corrected mapping already exists with status ${duplicate.rows[0].status}.`);
    }

    const result = await connection.execute(
      `UPDATE CARE.DHA_MAPPING_WORKFLOW
          SET TERM_ID = :term_id,
              STATUS = 'DRAFT',
              MAPPED_BY = :mapped_by,
              MAPPED_DATE = SYSDATE,
              SUBMITTED_BY = NULL,
              SUBMITTED_DATE = NULL,
              APPROVED_BY = NULL,
              APPROVED_DATE = NULL,
              RETURNED_BY = NULL,
              RETURNED_DATE = NULL,
              RETURN_REASON = NULL,
              COMMENTS = NULL,
              APPLIED_BY = NULL,
              APPLIED_DATE = NULL,
              UPDATED_DATE = SYSDATE
        WHERE WORKFLOW_ID = :id
          AND STATUS = 'RETURNED'`,
      {
        term_id: Number(termId),
        mapped_by: String(actor.username).slice(0, 100),
        id: Number(id),
      }
    );

    if (result.rowsAffected !== 1) {
      await connection.rollback();
      throw httpError(409, "Returned mapping state changed before correction.");
    }

    await connection.commit();
    const row = await getMappingWithConnection(connection, id);
    return { ...row, previousTermId: Number(m.oldTermId) };
  });
}


function undoError(message) {
  return httpError(409, message);
}

async function getWorkflowForReset(connection, id, lock) {
  const result = await connection.execute(
    `SELECT WORKFLOW_ID AS "id",
            STATUS AS "status",
            DEPARTMENT AS "department",
            TARGET_TABLE AS "targetTable",
            TARGET_KEY_COLUMN AS "targetKeyColumn",
            TARGET_KEY_VALUE AS "careCode",
            TERM_ID AS "termId"
       FROM CARE.DHA_MAPPING_WORKFLOW
      WHERE WORKFLOW_ID = :id${lock ? " FOR UPDATE" : ""}`,
    { id: Number(id) },
    { outFormat: oracledb.OUT_FORMAT_OBJECT }
  );
  return result.rows?.[0] || null;
}

async function getApplyAudit(connection, id, lock) {
  const result = await connection.execute(
    `SELECT AUDIT_ID AS "auditId",
            APPLIED_TERM_ID AS "termId",
            TARGET_ROW_COUNT AS "rowCount"
       FROM CARE.DHA_MAPPING_APPLY_AUDIT
      WHERE WORKFLOW_ID = :id AND STATUS = 'ACTIVE'${lock ? " FOR UPDATE" : ""}`,
    { id: Number(id) },
    { outFormat: oracledb.OUT_FORMAT_OBJECT }
  );
  if (result.rows.length > 1) throw undoError("Multiple active apply snapshots exist. Manual DBA review required.");
  return result.rows[0] || null;
}

async function getTargetRowsForReset(connection, m, lock) {
  let sql, binds;
  if (m.department === "PHARMACY" &&
      m.targetTable === "PR_PRODUCT" &&
      m.targetKeyColumn === "PR_PROD_CODE") {
    sql = `SELECT ROWIDTOCHAR(ROWID) AS "rowId", TERM_ID AS "termId"
             FROM QUEST.PR_PRODUCT
            WHERE PR_PROD_CODE = :code`;
    binds = { code: m.careCode };
  } else if (["LABORATORY", "RADIOLOGY"].includes(m.department) &&
             m.targetTable === "ORG_INS_PROCEDURE" &&
             m.targetKeyColumn === "OI_PROC_SEQ_NO") {
    const dept = m.department === "LABORATORY" ? "LAB" : "RAD";
    sql = `SELECT ROWIDTOCHAR(ROWID) AS "rowId", TERM_ID AS "termId"
             FROM CARE.ORG_INS_PROCEDURE
            WHERE OI_PROC_DEPT = :dept AND OI_PROC_SEQ_NO = :code`;
    binds = { dept, code: Number(m.careCode) };
  } else {
    throw undoError("This legacy/custom mapping target cannot be reset automatically.");
  }
  const result = await connection.execute(
    sql + (lock ? " FOR UPDATE" : ""), binds,
    { outFormat: oracledb.OUT_FORMAT_OBJECT }
  );
  return result.rows || [];
}

async function inspectApplyUndo(connection, id, lock) {
  const workflow = await getWorkflowForReset(connection, id, lock);
  if (!workflow) throw httpError(404, "Mapping not found.");
  if (workflow.status !== "APPLIED") {
    throw undoError("Only APPLIED mappings can be reset.");
  }
  const audit = await getApplyAudit(connection, id, lock);
  if (!audit) {
    throw undoError("No original-value snapshot exists for this application. Do not clear TERM_ID automatically; request DBA review for historical applies.");
  }
  if (Number(audit.termId) !== Number(workflow.termId)) {
    throw undoError("The stored apply snapshot does not match this workflow.");
  }

  const snapshot = await connection.execute(
    `SELECT TARGET_ROW_ID AS "rowId",
            PREVIOUS_TERM_ID AS "previousTermId"
       FROM CARE.DHA_MAPPING_APPLY_ROW WHERE AUDIT_ID = :id`,
    { id: Number(audit.auditId) },
    { outFormat: oracledb.OUT_FORMAT_OBJECT }
  );
  const expected = snapshot.rows || [];
  const current = await getTargetRowsForReset(connection, workflow, lock);
  if (!current.length || current.length !== Number(audit.rowCount) ||
      expected.length !== current.length) {
    throw undoError("Care2000 row count has changed since Apply. Reset blocked.");
  }
  const before = new Map(expected.map(row => [row.rowId, row.previousTermId]));
  if (before.size !== current.length ||
      current.some(row => !before.has(row.rowId) ||
        row.termId == null || Number(row.termId) !== Number(workflow.termId))) {
    throw undoError("Care2000 rows or TERM_ID values changed since Apply. Reset blocked.");
  }

  const concurrent = await connection.execute(
    `SELECT COUNT(*) AS "cnt"
       FROM CARE.DHA_MAPPING_WORKFLOW
      WHERE WORKFLOW_ID <> :id
        AND DEPARTMENT = :dept
        AND TARGET_TABLE = :target_table
        AND TARGET_KEY_COLUMN = :target_col
        AND TARGET_KEY_VALUE = :care_code
        AND STATUS = 'APPLIED'`,
    {
      id: Number(id), dept: workflow.department,
      target_table: workflow.targetTable,
      target_col: workflow.targetKeyColumn,
      care_code: workflow.careCode,
    }, { outFormat: oracledb.OUT_FORMAT_OBJECT }
  );
  if (Number(concurrent.rows?.[0]?.cnt || 0) > 0) {
    throw undoError("Another APPLIED workflow references this Care2000 record. Manual review required.");
  }

  return {
    workflow, audit, current, before,
    preview: {
      workflowId: String(id),
      department: workflow.department,
      careCode: workflow.careCode,
      termId: Number(workflow.termId),
      affectedRows: current.length,
      restoreNullRows: expected.filter(row => row.previousTermId == null).length,
      restoreExistingRows: expected.filter(row => row.previousTermId != null).length,
      eligible: true,
    },
  };
}

// PREVIEW: checks live Care2000 data but never locks or changes it.
// The POST performs the same checks again while holding Oracle row locks.
export async function previewAppliedMappingReset(id) {
  return withDhaConnection(async connection => {
    const data = await inspectApplyUndo(connection, id, false);
    return data.preview;
  });
}

// Reverses only changes tracked by the new per-row apply snapshot.
// Any conflicting or altered Care rows cause a full Oracle rollback.
export async function resetAppliedMapping({ id, reason, actor }) {
  const textReason = String(reason || "").trim();
  if (textReason.length < 10 || textReason.length > 1000) {
    throw httpError(400, "Reset reason must be 10 to 1000 characters.");
  }
  return withDhaConnection(async connection => {
    try {
      const data = await inspectApplyUndo(connection, id, true);
      const { workflow, audit, current, before } = data;
      for (const row of current) {
        const oldTermId = before.get(row.rowId) ?? null;
        let sql, binds;
        if (workflow.department === "PHARMACY") {
          sql = `UPDATE QUEST.PR_PRODUCT SET TERM_ID = :old_term
                  WHERE ROWID = CHARTOROWID(:row_id)
                    AND PR_PROD_CODE = :code AND TERM_ID = :applied_term`;
          binds = {
            old_term: oldTermId, row_id: row.rowId,
            code: workflow.careCode, applied_term: Number(workflow.termId),
          };
        } else {
          sql = `UPDATE CARE.ORG_INS_PROCEDURE SET TERM_ID = :old_term
                  WHERE ROWID = CHARTOROWID(:row_id)
                    AND OI_PROC_DEPT = :dept
                    AND OI_PROC_SEQ_NO = :code AND TERM_ID = :applied_term`;
          binds = {
            old_term: oldTermId, row_id: row.rowId,
            dept: workflow.department === "LABORATORY" ? "LAB" : "RAD",
            code: Number(workflow.careCode),
            applied_term: Number(workflow.termId),
          };
        }
        const reverted = await connection.execute(sql, binds);
        if (reverted.rowsAffected !== 1) {
          throw undoError("Care2000 record changed during reset. No changes committed.");
        }
      }

      const mark = await connection.execute(
        `UPDATE CARE.DHA_MAPPING_WORKFLOW
            SET STATUS = 'RETURNED',
                RETURNED_BY = :actor,
                RETURNED_DATE = SYSDATE,
                RETURN_REASON = :reason,
                APPROVED_BY = NULL,
                APPROVED_DATE = NULL,
                APPLIED_BY = NULL,
                APPLIED_DATE = NULL,
                UPDATED_DATE = SYSDATE
          WHERE WORKFLOW_ID = :id AND STATUS = 'APPLIED'`,
        { id: Number(id), actor: String(actor.username).slice(0, 100), reason: textReason }
      );
      if (mark.rowsAffected !== 1) throw undoError("Workflow state changed. Reset rolled back.");

      const record = await connection.execute(
        `UPDATE CARE.DHA_MAPPING_APPLY_AUDIT
            SET STATUS = 'REVERSED', REVERSED_BY = :actor,
                REVERSED_AT = SYSDATE, REVERSE_REASON = :reason
          WHERE AUDIT_ID = :id AND STATUS = 'ACTIVE'`,
        {
          id: Number(audit.auditId),
          actor: String(actor.username).slice(0, 100),
          reason: textReason,
        }
      );
      if (record.rowsAffected !== 1) throw undoError("Apply audit changed. Reset rolled back.");

      await connection.commit();
      const mapping = await getMappingWithConnection(connection, id);
      return {
        ...mapping, restoredRows: current.length,
        previousNullRows: data.preview.restoreNullRows,
        previousAssignedRows: data.preview.restoreExistingRows,
      };
    } catch (error) {
      await connection.rollback();
      throw error;
    }
  });
}

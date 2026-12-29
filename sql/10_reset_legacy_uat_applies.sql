-- ONE-TIME, MANUAL DBA SCRIPT: Oracle 11g terminology database on .17 ONLY.
-- Purpose: clear precisely FOUR known pre-audit TEST applications and return workflows.
-- Safety: earlier Apply operations did NOT capture original TERM_IDs. Clearing to NULL
-- is a deliberate UAT cleanup decision, NOT restoration of proven prior values.
-- Requires DBA authorization, verified backup, and assurance that FHIR consumers
-- have not relied on these test assignments. No real terminology codes are deleted.
-- Never use as a generic reset utility. Never run against Care2000 production.
WHENEVER SQLERROR EXIT SQL.SQLCODE ROLLBACK
SET SERVEROUTPUT ON SIZE UNLIMITED
SET LINESIZE 200
SET PAGESIZE 100

PROMPT === Connection identity: MUST be the authorized Oracle .17 instance ===
SELECT SYS_CONTEXT('USERENV','DB_NAME') AS DB_NAME,
       SYS_CONTEXT('USERENV','SERVER_HOST') AS SERVER_HOST,
       SYS_CONTEXT('USERENV','INSTANCE_NAME') AS INSTANCE_NAME,
       USER AS CONNECTED_USER
  FROM DUAL;

-- Never run this cleanup using a different schema owner.
BEGIN
  IF USER <> 'CARE' THEN
    RAISE_APPLICATION_ERROR(-20111,
      'Stop: connect to the authorized Oracle .17 CARE owner before proceeding.');
  END IF;
END;
/

PROMPT === Create dedicated permanent evidence for one-time UAT cleanup ===
-- DDL is intentional and commits independently. It creates ONLY an audit table.
DECLARE
  v_existing NUMBER;
BEGIN
  SELECT COUNT(*) INTO v_existing
    FROM ALL_TABLES
   WHERE OWNER='CARE' AND TABLE_NAME='DHA_LEGACY_UAT_RESET_AUDIT';
  IF v_existing = 0 THEN
    EXECUTE IMMEDIATE q'[
      CREATE TABLE CARE.DHA_LEGACY_UAT_RESET_AUDIT
      (
        BATCH_ID RAW(16) NOT NULL,
        WORKFLOW_ID NUMBER NOT NULL,
        DEPARTMENT VARCHAR2(30) NOT NULL,
        CARE_CODE VARCHAR2(100) NOT NULL,
        TARGET_ROW_ID VARCHAR2(30) NOT NULL,
        TERM_ID_BEFORE_CLEAR NUMBER NOT NULL,
        ORIGINAL_APPLIED_BY VARCHAR2(100),
        ORIGINAL_APPLIED_DATE DATE,
        RESET_ACTOR VARCHAR2(100) NOT NULL,
        RESET_DATE DATE DEFAULT SYSDATE NOT NULL,
        RESET_REASON VARCHAR2(1000) NOT NULL,
        CONSTRAINT PK_DHA_LEGACY_UAT_RESET_AUD PRIMARY KEY
          (BATCH_ID,WORKFLOW_ID,TARGET_ROW_ID)
      ) TABLESPACE PHRM_TS
    ]';
    DBMS_OUTPUT.PUT_LINE('Created CARE.DHA_LEGACY_UAT_RESET_AUDIT');
  ELSE
    DBMS_OUTPUT.PUT_LINE('Existing audit table retained; no records deleted.');
  END IF;
END;
/

PROMPT === Guarded transactional cleanup: four exact applied workflows only ===
DECLARE
  TYPE t_expected IS RECORD (
    workflow_id NUMBER,
    department VARCHAR2(30),
    care_code VARCHAR2(100),
    term_id NUMBER,
    target_table VARCHAR2(50),
    target_key VARCHAR2(50),
    row_count NUMBER
  );
  TYPE t_expected_list IS TABLE OF t_expected INDEX BY PLS_INTEGER;
  v_expected t_expected_list;
  v_batch RAW(16) := SYS_GUID();
  v_status VARCHAR2(20);
  v_department VARCHAR2(50);
  v_target_table VARCHAR2(50);
  v_target_key VARCHAR2(50);
  v_care_code VARCHAR2(100);
  v_term_id NUMBER;
  v_applied_by VARCHAR2(100);
  v_applied_date DATE;
  v_other NUMBER;
  v_seen NUMBER;
  v_changed NUMBER;
  v_total NUMBER := 0;
  v_reason VARCHAR2(1000) :=
    'AUTHORIZED UAT LEGACY TEST CLEANUP: exact four pre-snapshot applied mappings; previous TERM_ID values unknown; intentionally cleared test assignments to NULL.';

  PROCEDURE assert_valid(p_ok BOOLEAN, p_error VARCHAR2) IS
  BEGIN
    IF NOT p_ok THEN
      RAISE_APPLICATION_ERROR(-20110, p_error);
    END IF;
  END;

  PROCEDURE log_row(p_workflow NUMBER, p_department VARCHAR2,
                    p_code VARCHAR2, p_rowid VARCHAR2,
                    p_previous NUMBER, p_actor VARCHAR2, p_applied DATE) IS
  BEGIN
    INSERT INTO CARE.DHA_LEGACY_UAT_RESET_AUDIT
      (BATCH_ID, WORKFLOW_ID, DEPARTMENT, CARE_CODE, TARGET_ROW_ID,
       TERM_ID_BEFORE_CLEAR, ORIGINAL_APPLIED_BY, ORIGINAL_APPLIED_DATE,
       RESET_ACTOR, RESET_DATE, RESET_REASON)
    VALUES
      (v_batch, p_workflow, p_department, p_code, p_rowid,
       p_previous, p_actor, p_applied, USER, SYSDATE, v_reason);
  END;
BEGIN
  -- The workflow ID is part of the identity: a same-code replacement must NOT match.
  v_expected(1).workflow_id := 4;
  v_expected(1).department := 'LABORATORY';
  v_expected(1).care_code := '40232';
  v_expected(1).term_id := 111467;
  v_expected(1).target_table := 'ORG_INS_PROCEDURE';
  v_expected(1).target_key := 'OI_PROC_SEQ_NO';
  v_expected(1).row_count := 31;

  v_expected(2).workflow_id := 7;
  v_expected(2).department := 'LABORATORY';
  v_expected(2).care_code := '43623';
  v_expected(2).term_id := 138474;
  v_expected(2).target_table := 'ORG_INS_PROCEDURE';
  v_expected(2).target_key := 'OI_PROC_SEQ_NO';
  v_expected(2).row_count := 31;

  v_expected(3).workflow_id := 5;
  v_expected(3).department := 'PHARMACY';
  v_expected(3).care_code := 'STGRP002004922';
  v_expected(3).term_id := 203998;
  v_expected(3).target_table := 'PR_PRODUCT';
  v_expected(3).target_key := 'PR_PROD_CODE';
  v_expected(3).row_count := 1;

  v_expected(4).workflow_id := 1;
  v_expected(4).department := 'PHARMACY';
  v_expected(4).care_code := 'STGRP002096207';
  v_expected(4).term_id := 213096;
  v_expected(4).target_table := 'PR_PRODUCT';
  v_expected(4).target_key := 'PR_PROD_CODE';
  v_expected(4).row_count := 1;

  FOR i IN 1..v_expected.COUNT LOOP
    -- Lock the precise workflow and verify every identity attribute.
    SELECT STATUS, DEPARTMENT, TARGET_TABLE, TARGET_KEY_COLUMN,
           TARGET_KEY_VALUE, TERM_ID, APPLIED_BY, APPLIED_DATE
      INTO v_status, v_department, v_target_table, v_target_key,
           v_care_code, v_term_id, v_applied_by, v_applied_date
      FROM CARE.DHA_MAPPING_WORKFLOW
     WHERE WORKFLOW_ID = v_expected(i).workflow_id
       FOR UPDATE;

    assert_valid(v_status = 'APPLIED'
      AND v_department = v_expected(i).department
      AND v_target_table = v_expected(i).target_table
      AND v_target_key = v_expected(i).target_key
      AND v_care_code = v_expected(i).care_code
      AND v_term_id = v_expected(i).term_id,
      'Workflow ' || v_expected(i).workflow_id ||
      ' has changed or does not match its approved cleanup target. ROLLBACK.');

    -- Reject any other APPLIED workflow on the same Care2000 logical record.
    SELECT COUNT(*) INTO v_other
      FROM CARE.DHA_MAPPING_WORKFLOW
     WHERE WORKFLOW_ID <> v_expected(i).workflow_id
       AND DEPARTMENT = v_department
       AND TARGET_TABLE = v_target_table
       AND TARGET_KEY_COLUMN = v_target_key
       AND TARGET_KEY_VALUE = v_care_code
       AND STATUS = 'APPLIED';
    assert_valid(v_other = 0,
      'Another APPLIED workflow targets ' || v_care_code || '. ROLLBACK.');

    -- Do not try to make a fabricated previous-value snapshot for these
    -- historical workflows; neither table should contain a tracking entry.
    SELECT COUNT(*) INTO v_other
      FROM CARE.DHA_MAPPING_APPLY_AUDIT
     WHERE WORKFLOW_ID = v_expected(i).workflow_id;
    assert_valid(v_other = 0,
      'A new-style Apply audit already exists for workflow ' ||
      v_expected(i).workflow_id || '. Use the normal Reset feature instead.');

    v_seen := 0;
    IF v_department = 'LABORATORY' THEN
      FOR r IN (
        SELECT ROWIDTOCHAR(ROWID) AS RID, TERM_ID
          FROM CARE.ORG_INS_PROCEDURE
         WHERE OI_PROC_DEPT = 'LAB'
           AND OI_PROC_SEQ_NO = TO_NUMBER(v_care_code)
         FOR UPDATE
      ) LOOP
        assert_valid(r.TERM_ID IS NOT NULL AND r.TERM_ID = v_term_id,
          'Unexpected Care TERM_ID for workflow ' ||
          v_expected(i).workflow_id || '. ROLLBACK.');
        log_row(v_expected(i).workflow_id, v_department, v_care_code,
                r.RID, r.TERM_ID, v_applied_by, v_applied_date);
        v_seen := v_seen + 1;
      END LOOP;

      assert_valid(v_seen = v_expected(i).row_count,
        'Care row count changed for ' || v_care_code || '. ROLLBACK.');
      UPDATE CARE.ORG_INS_PROCEDURE
         SET TERM_ID = NULL
       WHERE OI_PROC_DEPT = 'LAB'
         AND OI_PROC_SEQ_NO = TO_NUMBER(v_care_code)
         AND TERM_ID = v_term_id;
      v_changed := SQL%ROWCOUNT;
    ELSE
      FOR r IN (
        SELECT ROWIDTOCHAR(ROWID) AS RID, TERM_ID
          FROM QUEST.PR_PRODUCT
         WHERE PR_PROD_CODE = v_care_code
         FOR UPDATE
      ) LOOP
        assert_valid(r.TERM_ID IS NOT NULL AND r.TERM_ID = v_term_id,
          'Unexpected Care TERM_ID for workflow ' ||
          v_expected(i).workflow_id || '. ROLLBACK.');
        log_row(v_expected(i).workflow_id, v_department, v_care_code,
                r.RID, r.TERM_ID, v_applied_by, v_applied_date);
        v_seen := v_seen + 1;
      END LOOP;

      assert_valid(v_seen = v_expected(i).row_count,
        'Care row count changed for ' || v_care_code || '. ROLLBACK.');
      UPDATE QUEST.PR_PRODUCT
         SET TERM_ID = NULL
       WHERE PR_PROD_CODE = v_care_code
         AND TERM_ID = v_term_id;
      v_changed := SQL%ROWCOUNT;
    END IF;

    assert_valid(v_changed = v_expected(i).row_count,
      'Care UPDATE affected unexpected rows for ' || v_care_code ||
      '. ROLLBACK.');

    UPDATE CARE.DHA_MAPPING_WORKFLOW
       SET STATUS = 'RETURNED',
           RETURNED_BY = USER,
           RETURNED_DATE = SYSDATE,
           RETURN_REASON = v_reason,
           APPROVED_BY = NULL,
           APPROVED_DATE = NULL,
           APPLIED_BY = NULL,
           APPLIED_DATE = NULL,
           UPDATED_DATE = SYSDATE
     WHERE WORKFLOW_ID = v_expected(i).workflow_id
       AND STATUS = 'APPLIED'
       AND TERM_ID = v_term_id;
    assert_valid(SQL%ROWCOUNT = 1,
      'Workflow update did not affect exactly one row. ROLLBACK.');

    v_total := v_total + v_changed;
    DBMS_OUTPUT.PUT_LINE('Workflow ' || v_expected(i).workflow_id ||
      ', ' || v_care_code || ': cleared ' || v_changed ||
      ' assigned test TERM_ID values; status RETURNED.');
  END LOOP;

  assert_valid(v_total = 64, 'Unexpected total row count; ROLLBACK.');
  COMMIT;
  DBMS_OUTPUT.PUT_LINE('COMMITTED legacy UAT cleanup. Rows cleared: ' || v_total ||
    '. Workflows returned: 4. Batch: ' || RAWTOHEX(v_batch));
EXCEPTION
  WHEN OTHERS THEN
    ROLLBACK;
    DBMS_OUTPUT.PUT_LINE('ABORTED AND ROLLED BACK: ' || SQLERRM);
    RAISE;
END;
/

PROMPT === Post-cleanup verification (expect exactly four RETURNED workflows) ===
SELECT WORKFLOW_ID, DEPARTMENT, TARGET_KEY_VALUE, TERM_ID, STATUS,
       RETURNED_BY, RETURNED_DATE
  FROM CARE.DHA_MAPPING_WORKFLOW
 WHERE WORKFLOW_ID IN (1,4,5,7)
 ORDER BY WORKFLOW_ID;

PROMPT === Permanent audit evidence (expect 64 rows, four workflow IDs) ===
SELECT WORKFLOW_ID, DEPARTMENT, CARE_CODE,
       COUNT(*) AS ROWS_SAVED
  FROM CARE.DHA_LEGACY_UAT_RESET_AUDIT
 WHERE WORKFLOW_ID IN (1,4,5,7)
 GROUP BY WORKFLOW_ID, DEPARTMENT, CARE_CODE
 ORDER BY WORKFLOW_ID;

PROMPT === All matching test assignments must have been cleared ===
SELECT
  (SELECT COUNT(*) FROM CARE.ORG_INS_PROCEDURE
    WHERE OI_PROC_DEPT='LAB' AND OI_PROC_SEQ_NO IN (40232,43623)
      AND TERM_ID IS NOT NULL) AS LAB_ROWS_STILL_MAPPED,
  (SELECT COUNT(*) FROM QUEST.PR_PRODUCT
    WHERE PR_PROD_CODE IN ('STGRP002004922','STGRP002096207')
      AND TERM_ID IS NOT NULL) AS PHARMACY_ROWS_STILL_MAPPED
FROM DUAL;

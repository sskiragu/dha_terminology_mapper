-- Safe, read-only preflight. Abort immediately if the terminology schema
-- is absent or inaccessible: do not infer zero references from ORA-00942.
WHENEVER SQLERROR EXIT SQL.SQLCODE ROLLBACK
SET SERVEROUTPUT ON
SET LINESIZE 180
SET PAGESIZE 100

PROMPT === Connection identity (verify the intended Oracle instance) ===
SELECT SYS_CONTEXT('USERENV','DB_NAME') AS "DB_NAME",
       SYS_CONTEXT('USERENV','INSTANCE_NAME') AS "INSTANCE_NAME",
       USER AS "CONNECTED_USER"
  FROM DUAL;

PROMPT === Required terminology objects must be accessible ===
DECLARE
  v_count NUMBER;
BEGIN
  SELECT COUNT(*) INTO v_count
    FROM ALL_OBJECTS
   WHERE OWNER = 'CARE'
     AND OBJECT_NAME = 'DHA_TERM_CONCEPT'
     AND OBJECT_TYPE IN ('TABLE','VIEW');
  IF v_count = 0 THEN
    RAISE_APPLICATION_ERROR(-20091,
      'STOP: CARE.DHA_TERM_CONCEPT is missing or inaccessible in this Oracle session. Check the instance/schema and SELECT grants.');
  END IF;

  SELECT COUNT(*) INTO v_count
    FROM ALL_OBJECTS
   WHERE OWNER = 'CARE'
     AND OBJECT_NAME = 'DHA_MAPPING_WORKFLOW'
     AND OBJECT_TYPE IN ('TABLE','VIEW');
  IF v_count = 0 THEN
    RAISE_APPLICATION_ERROR(-20092,
      'STOP: CARE.DHA_MAPPING_WORKFLOW is missing or inaccessible. This is not a safe cleanup target.');
  END IF;
  DBMS_OUTPUT.PUT_LINE('Required terminology objects visible: PASS.');
END;
/

PROMPT =============================================================
PROMPT Radiology TEST-SCT reference and real LOINC readiness audit
PROMPT READ ONLY: performs no INSERT, UPDATE, DELETE or COMMIT.
PROMPT =============================================================

PROMPT === 1. Synthetic terminology records by status ===
SELECT t.TERM_ID, t.SOURCE_SYSTEM, t.SOURCE_CONCEPT_ID,
       t.CONCEPT_NAME, t.ACTIVE_FLAG, t.RETIRED_FLAG
  FROM CARE.DHA_TERM_CONCEPT t
 WHERE t.SOURCE_SYSTEM = 'SNOMED_CT'
   AND t.SOURCE_CONCEPT_ID LIKE 'TEST-SCT-%'
 ORDER BY t.TERM_ID;

PROMPT === 2. Workflows referring to synthetic TERM_IDs (all statuses) ===
SELECT w.WORKFLOW_ID, w.DEPARTMENT, w.TARGET_TABLE,
       w.TARGET_KEY_VALUE, w.TERM_ID, w.STATUS
  FROM CARE.DHA_MAPPING_WORKFLOW w
  JOIN CARE.DHA_TERM_CONCEPT t ON t.TERM_ID = w.TERM_ID
 WHERE t.SOURCE_SYSTEM = 'SNOMED_CT'
   AND t.SOURCE_CONCEPT_ID LIKE 'TEST-SCT-%'
 ORDER BY w.WORKFLOW_ID;

PROMPT === 3. Existing TERM_ID columns requiring reference review ===
SELECT OWNER, TABLE_NAME, COLUMN_NAME
  FROM ALL_TAB_COLUMNS
 WHERE OWNER IN ('CARE', 'QUEST')
   AND COLUMN_NAME = 'TERM_ID'
 ORDER BY OWNER, TABLE_NAME;

PROMPT === 4. Direct references from Care2000 radiology master (if TERM_ID exists) ===
DECLARE
  v_column_count NUMBER := 0;
  v_ref_count NUMBER := 0;
BEGIN
  SELECT COUNT(*) INTO v_column_count
    FROM ALL_TAB_COLUMNS
   WHERE OWNER = 'CARE'
     AND TABLE_NAME = 'ORG_INS_PROCEDURE'
     AND COLUMN_NAME = 'TERM_ID';

  IF v_column_count = 0 THEN
    DBMS_OUTPUT.PUT_LINE('CARE.ORG_INS_PROCEDURE.TERM_ID is not present.');
  ELSE
    EXECUTE IMMEDIATE
      'SELECT COUNT(*) FROM CARE.ORG_INS_PROCEDURE p ' ||
      'JOIN CARE.DHA_TERM_CONCEPT t ON t.TERM_ID = p.TERM_ID ' ||
      'WHERE t.SOURCE_SYSTEM = ''SNOMED_CT'' ' ||
      'AND t.SOURCE_CONCEPT_ID LIKE ''TEST-SCT-%'''
    INTO v_ref_count;
    DBMS_OUTPUT.PUT_LINE('Care service rows referring to synthetic TEST-SCT IDs: ' || v_ref_count);
  END IF;
END;
/

PROMPT === 5. Direct references from Care2000 Pharmacy master (if TERM_ID exists) ===
DECLARE
  v_column_count NUMBER := 0;
  v_ref_count NUMBER := 0;
BEGIN
  SELECT COUNT(*) INTO v_column_count
    FROM ALL_TAB_COLUMNS
   WHERE OWNER = 'QUEST'
     AND TABLE_NAME = 'PR_PRODUCT'
     AND COLUMN_NAME = 'TERM_ID';
  IF v_column_count = 0 THEN
    DBMS_OUTPUT.PUT_LINE('QUEST.PR_PRODUCT.TERM_ID is not present.');
  ELSE
    EXECUTE IMMEDIATE
      'SELECT COUNT(*) FROM QUEST.PR_PRODUCT p ' ||
      'JOIN CARE.DHA_TERM_CONCEPT t ON t.TERM_ID = p.TERM_ID ' ||
      'WHERE t.SOURCE_SYSTEM = ''SNOMED_CT'' ' ||
      'AND t.SOURCE_CONCEPT_ID LIKE ''TEST-SCT-%'''
    INTO v_ref_count;
    DBMS_OUTPUT.PUT_LINE('Care pharmacy rows referring to synthetic TEST-SCT IDs: ' || v_ref_count);
  END IF;
END;
/

PROMPT === 6. Real DHA KPS LOINC imaging candidates already in Oracle ===
SELECT t.TERM_ID, t.SOURCE_CONCEPT_ID, t.CONCEPT_NAME,
       t.ACTIVE_FLAG, t.RETIRED_FLAG
  FROM CARE.DHA_TERM_CONCEPT t
 WHERE t.SOURCE_SYSTEM = 'LOINC'
   AND t.SOURCE_CONCEPT_ID IN
       ('24725-4', '36643-5', '24558-9', '30657-1', '24869-0')
 ORDER BY t.SOURCE_CONCEPT_ID;

PROMPT =============================================================
PROMPT Do NOT delete a referenced TEST-SCT ID. Review this output
PROMPT and verified RMAN backup before any separate cleanup.
PROMPT =============================================================

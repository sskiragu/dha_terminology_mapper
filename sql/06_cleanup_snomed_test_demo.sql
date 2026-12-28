WHENEVER SQLERROR EXIT SQL.SQLCODE ROLLBACK
SET SERVEROUTPUT ON

PROMPT ======================================================
PROMPT CLEANUP SYNTHETIC SNOMED DEMO TEST-SCT-* CONCEPTS ONLY
PROMPT PRECONDITIONS:
PROMPT - Run sql/08_audit_radiology_test_refs.sql first.
PROMPT - Confirm a recoverable Oracle backup.
PROMPT - No workflow or Care product/service references to test IDs.
PROMPT - Do not reset TERM_ID sequence or touch real codes.
PROMPT ======================================================

DECLARE
  v_workflows NUMBER := 0;
  v_care NUMBER := 0;
  v_products NUMBER := 0;
  v_has_column NUMBER := 0;
  v_removed NUMBER := 0;
BEGIN
  SELECT COUNT(*) INTO v_workflows
    FROM CARE.DHA_MAPPING_WORKFLOW w
    JOIN CARE.DHA_TERM_CONCEPT t ON t.TERM_ID = w.TERM_ID
   WHERE t.SOURCE_SYSTEM = 'SNOMED_CT'
     AND t.SOURCE_CONCEPT_ID LIKE 'TEST-SCT-%';

  SELECT COUNT(*) INTO v_has_column
    FROM ALL_TAB_COLUMNS
   WHERE OWNER = 'CARE'
     AND TABLE_NAME = 'ORG_INS_PROCEDURE'
     AND COLUMN_NAME = 'TERM_ID';
  IF v_has_column <> 1 THEN
    RAISE_APPLICATION_ERROR(-20082, 'Cannot verify CARE.ORG_INS_PROCEDURE.TERM_ID; cleanup blocked.');
  END IF;
  IF v_has_column > 0 THEN
    EXECUTE IMMEDIATE
      'SELECT COUNT(*) FROM CARE.ORG_INS_PROCEDURE p ' ||
      'JOIN CARE.DHA_TERM_CONCEPT t ON t.TERM_ID = p.TERM_ID ' ||
      'WHERE t.SOURCE_SYSTEM = ''SNOMED_CT'' ' ||
      'AND t.SOURCE_CONCEPT_ID LIKE ''TEST-SCT-%'''
      INTO v_care;
  END IF;

  SELECT COUNT(*) INTO v_has_column
    FROM ALL_TAB_COLUMNS
   WHERE OWNER = 'QUEST'
     AND TABLE_NAME = 'PR_PRODUCT'
     AND COLUMN_NAME = 'TERM_ID';
  IF v_has_column <> 1 THEN
    RAISE_APPLICATION_ERROR(-20083, 'Cannot verify QUEST.PR_PRODUCT.TERM_ID; cleanup blocked.');
  END IF;
  IF v_has_column > 0 THEN
    EXECUTE IMMEDIATE
      'SELECT COUNT(*) FROM QUEST.PR_PRODUCT p ' ||
      'JOIN CARE.DHA_TERM_CONCEPT t ON t.TERM_ID = p.TERM_ID ' ||
      'WHERE t.SOURCE_SYSTEM = ''SNOMED_CT'' ' ||
      'AND t.SOURCE_CONCEPT_ID LIKE ''TEST-SCT-%'''
      INTO v_products;
  END IF;

  DBMS_OUTPUT.PUT_LINE('Workflow references: ' || v_workflows);
  DBMS_OUTPUT.PUT_LINE('CARE.ORG_INS_PROCEDURE references: ' || v_care);
  DBMS_OUTPUT.PUT_LINE('QUEST.PR_PRODUCT references: ' || v_products);

  IF v_workflows <> 0 OR v_care <> 0 OR v_products <> 0 THEN
    RAISE_APPLICATION_ERROR(-20081,
      'STOP: synthetic TERM_ID is referenced. Resolve UAT mappings and Care references before cleanup.');
  END IF;

  DELETE FROM CARE.DHA_TERM_CONCEPT t
   WHERE t.SOURCE_SYSTEM = 'SNOMED_CT'
     AND t.SOURCE_CONCEPT_ID LIKE 'TEST-SCT-%'
     AND NOT EXISTS (
       SELECT 1 FROM CARE.DHA_MAPPING_WORKFLOW w WHERE w.TERM_ID = t.TERM_ID
     );

  v_removed := SQL%ROWCOUNT;
  COMMIT;
  DBMS_OUTPUT.PUT_LINE('Removed unreferenced synthetic TEST-SCT records: ' || v_removed);
END;
/

PROMPT === Verification: remaining synthetic concepts ===
SELECT TERM_ID, SOURCE_CONCEPT_ID, CONCEPT_NAME
  FROM CARE.DHA_TERM_CONCEPT
 WHERE SOURCE_SYSTEM = 'SNOMED_CT'
   AND SOURCE_CONCEPT_ID LIKE 'TEST-SCT-%'
 ORDER BY TERM_ID;

PROMPT Real LOINC/HPT concepts and previously assigned TERM_IDs are untouched.

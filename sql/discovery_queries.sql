-- Read-only discovery queries before configuring Lab/Radiology source SQL.
-- Do not create or alter Care2000 objects based on names alone.
SELECT owner, table_name, column_name
FROM all_tab_columns
WHERE owner IN ('CARE','QUEST','LAB','PHRM','BILLAKHD')
  AND (
    UPPER(table_name) LIKE '%LAB%'
    OR UPPER(table_name) LIKE '%RAD%'
    OR UPPER(table_name) LIKE '%SERVICE%'
    OR UPPER(column_name) LIKE '%LOINC%'
    OR UPPER(column_name) LIKE '%SNOMED%'
  )
ORDER BY owner, table_name, column_id;

-- Pharmacy source columns already identified for Mombasa:
SELECT PR_PROD_CODE, PR_PROD_DESC, PR_GENR_CODE, PR_FORM_CODE, ST_FORMU,
       PACKDESC, PR_UNIT_BASE, DHA_PROD_CODE, DHA_PROD_DESC, ISDRUG
FROM QUEST.PR_PRODUCT
WHERE ISDRUG='Y' AND ROWNUM <= 100
ORDER BY PR_PROD_DESC;

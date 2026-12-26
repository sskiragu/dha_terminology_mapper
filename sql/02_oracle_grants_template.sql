-- FINAL CARE DHA least-privilege grants.
-- Replace account names if your institution uses different names.
-- Create the users separately according to your DBA password/profile standard.

-- 1) Care2000 source read account
GRANT CREATE SESSION TO CARE_SOURCE_READ;
GRANT SELECT ON QUEST.PR_PRODUCT TO CARE_SOURCE_READ;
-- Add Lab/Radiology source-table SELECT grants only after those tables are confirmed.

-- 2) DHA application account: search terminology + workflow + import history
GRANT CREATE SESSION TO CARE_DHA_READ;
GRANT SELECT ON CARE.DHA_TERM_CONCEPT TO CARE_DHA_READ;
GRANT SELECT, INSERT, UPDATE ON CARE.DHA_MAPPING_WORKFLOW TO CARE_DHA_READ;
GRANT SELECT ON CARE.DHA_TERM_IMPORT_BATCH TO CARE_DHA_READ;

-- 3) Dedicated terminology import account
GRANT CREATE SESSION TO CARE_DHA_IMPORT;
GRANT SELECT, INSERT, UPDATE ON CARE.DHA_TERM_CONCEPT TO CARE_DHA_IMPORT;
GRANT SELECT, INSERT, UPDATE ON CARE.DHA_TERM_IMPORT_BATCH TO CARE_DHA_IMPORT;

-- No direct sequence grants are needed because CARE-owned triggers allocate the IDs.
-- Do not grant DBA or UNLIMITED TABLESPACE to dashboard service accounts.



-- After QUEST.PR_PRODUCT.TERM_ID is created, the DHA application account needs
-- column-level write access for approved Pharmacy mappings only.
GRANT UPDATE (TERM_ID) ON QUEST.PR_PRODUCT TO CARE_DHA_READ;

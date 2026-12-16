# START HERE — Care2000 DHA Terminology Mapper v3

This version matches the final Oracle design:

- `CARE.DHA_TERM_CONCEPT` — terminology master and stable `TERM_ID`.
- `CARE.DHA_MAPPING_WORKFLOW` — draft/submitted/approved mapping workflow.
- `CARE.DHA_TERM_IMPORT_BATCH` — terminology import audit history.
- Final approved `TERM_ID` is ultimately stored in existing Care2000 master tables such as `PR_PRODUCT`, `ORG_INS_PROCEDURE`, and confirmed Lab/Radiology master tables. The dashboard does not invent or directly update an unconfirmed vendor column.

## Current Mombasa state

If you already created the three tables and the sequences/triggers are VALID, do **not** recreate them.
Run `sql\00_verify_existing_schema.sql` only.

A `TERM_CONCEPTS = 0` result is expected before the first terminology import.

## Next deployment steps

1. Create/configure least-privilege Oracle service accounts using `sql\02_oracle_grants_template.sql` as the grant reference.
2. Configure PostgreSQL for dashboard users/roles/audit.
3. Copy `.env.example` to `.env` and configure it.
4. Copy `reporting-service\.env.example` to `reporting-service\.env` and configure Oracle connectivity.
5. Run `setup-first-run.bat`.
6. Provision the first administrator.
7. Run `build-production.bat`.
8. Start `run-reporting.bat`, then `run-app.bat`.
9. Log in → **Terminology Import** → upload the original `Terminologies.zip` → **Upload & validate**.
10. Expected selected records for the supplied package:
    - LOINC: 101,198 = 96,241 active + 4,957 deprecated/retired.
    - HPT: 30,039 = 29,654 active + 385 retired.
11. If validation is correct, click **Import to Oracle**.
12. Run `sql\03_verify_after_import.sql`.

## Stable ID rule

The import matches an existing concept by:

`SOURCE_SYSTEM + SOURCE_CONCEPT_ID`

Existing concept → metadata is refreshed and `TERM_ID` is preserved.
New concept → insert and the CARE trigger allocates a new `TERM_ID`.

## Mapping workflow

Example Pharmacy flow:

`QUEST.PR_PRODUCT → HPT concept → TERM_ID → DHA_MAPPING_WORKFLOW (DRAFT) → SUBMITTED → APPROVED`

After approval, Sennight/approved Care2000 logic can store that `TERM_ID` in the appropriate existing Care2000 master field. Direct write-back is intentionally not enabled until the exact vendor-approved target column is confirmed.

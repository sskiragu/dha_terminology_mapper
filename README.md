# Care2000 DHA Terminology Mapper v3

This is the Oracle-backed DHA terminology mapping dashboard for CARE2000.

## Architecture

- **Next.js dashboard**: login, role/permission checks, mapping UI, approvals, terminology administration.
- **PostgreSQL**: dashboard identity, roles, permissions, application audit, API clients.
- **Node reporting/oracle service**: binds to `127.0.0.1:4101`; the browser never connects to it directly.
- **Oracle 11g CARE2000**:
  - `CARE.DHA_TERM_CONCEPT` — terminology source of truth and permanent `TERM_ID`.
  - `CARE.DHA_MAPPING_WORKFLOW` — mapping/approval source of truth.
  - `CARE.DHA_TERM_IMPORT_BATCH` — committed terminology import audit.
  - Care source data such as `QUEST.PR_PRODUCT`.

The application does **not** use PostgreSQL terminology concepts as the current source of truth.

## Permanent TERM_ID rule

`TERM_ID` is internal and stable.

- New `SOURCE_SYSTEM + SOURCE_CONCEPT_ID` → insert → Oracle trigger creates a new `TERM_ID`.
- Existing `SOURCE_SYSTEM + SOURCE_CONCEPT_ID` → update source metadata/JSON → keep the existing `TERM_ID`.
- Retired concepts remain stored for history and existing references, but are not available for new mappings.

This is the ID Sennight can safely retain against Care products/services.

## Terminology upload from the dashboard

Authorized admins see:

`Terminology Import`

Workflow:

1. Choose `Terminologies.zip`.
2. Choose `LOINC + HPT`, `LOINC only`, or `HPT only`.
3. Click **Upload & validate**.
4. The ZIP is streamed to the server; it is not loaded into Next.js memory.
5. Dry-run validates the ZIP/JSON and shows selected/active/retired counts.
6. Only after validation can the admin click **Import to Oracle**.
7. Import performs an Oracle `MERGE` by `SOURCE_SYSTEM + SOURCE_CONCEPT_ID`.
8. The uploaded ZIP is deleted after successful import.
9. Import history remains in `CARE.DHA_TERM_IMPORT_BATCH`.

### Supplied DHA ZIP rules

LOINC entry:

`Terminologies/loinc/concepts.jsonl`

Loaded:
- `concept_class = LOINC`
- source status `ACTIVE` or `DEPRECATED`

Excluded from mapping master:
- LOINC Parts
- Answer Lists / LOINC Answers
- TRIAL
- DISCOURAGED

HPT entry:

`Terminologies/ppb-hpt/concepts.jsonl`

Loaded:
- `concept_class = Code`

For the supplied ZIP used during this project, validation should select approximately:
- LOINC: **101,198** concepts = 96,241 active + 4,957 deprecated/retired.
- HPT: **30,039** Code concepts = 29,654 active + 385 retired.

The importer never extracts the ZIP to a public folder.

## Mapping workflow

### Pharmacy
Care source: `QUEST.PR_PRODUCT`  
Terminology: `HPT`

### Laboratory
Care source: `CARE.ORG_INS_PROCEDURE`  
Logical key: `OI_PROC_SEQ_NO`  
Scope: `OI_PROC_DEPT='LAB'`  
Category: `OI_PROC_GRP_CD / OI_PROC_GRP_DES`

Terminology: `LOINC`

### Radiology
Care source: `CARE.ORG_INS_PROCEDURE`  
Logical key: `OI_PROC_SEQ_NO`  
Category: `OI_PROC_GRP_CD / OI_PROC_GRP_DES`

Radiology scope is confirmed as `OI_PROC_DEPT='RAD'`. Its current Care groups include Radiology Administration, Dental Radiology, CT Scan, Mammography, MRI, Nuclear Medicine, X-Ray, PET CT and Ultrasound.

Terminology for the current DHA Kenya Patient Summary imaging-study mapping workflow: `LOINC` (verified genuine imaging codes; the published 25-code KPS ValueSet is a reference, not the entire LOINC catalogue). Synthetic `TEST-SCT-*` records must not be selected for new mappings or applied to Care2000. The Radiology clinical reviewer must verify that the selected LOINC code represents the actual imaging service.

Workflow:

`Care record → select active TERM_ID → Draft → Submit → different authorized Head approves/returns → Apply to Care → APPLIED`

A reviewer cannot approve their own mapping.

Before write-back, an authorized reviewer can also move an `APPROVED` mapping back to `RETURNED` with a mandatory correction reason. The mapper sees that reason on the Mapping screen. A returned mapping cannot be resubmitted unchanged: the mapper must choose a replacement TERM_ID (or deliberately re-select the reviewed concept), which changes the same workflow row back to `DRAFT`. It can then be submitted again. The revocation and correction events are written to the PostgreSQL application audit log.

Approved mappings are stored in Oracle and can be:
- applied through the permission-gated **Apply approved** queue;
- exported from the dashboard as CSV;
- consumed through `/api/v1/mappings` with an API key.

### Pharmacy Care2000 write-back

Sennight confirmed the Care2000 integration column name is `TERM_ID`.

Current automated write-back scope:
- Department: Pharmacy
- Target: `QUEST.PR_PRODUCT`
- Key: `PR_PROD_CODE`
- Column: `TERM_ID`

Run `sql/03_add_pharmacy_term_id_writeback.sql` as SYSTEM/SYS (or an authorized DBA account) before enabling write-back.

Write-back rules:
1. Mapping must already be `APPROVED`.
2. User must have `mapping.apply`.
3. A user with `mapping.review` can return an approved-but-not-applied mapping for correction with a mandatory reason.
4. If `PR_PRODUCT.TERM_ID` is null, the approved TERM_ID is written.
5. If the same TERM_ID is already present, the operation is idempotent.
6. If a different TERM_ID is already present, the application stops and requires manual resolution.
7. Exactly one `PR_PRODUCT` row must be affected.
8. The Care update and workflow transition to `APPLIED` commit in the same Oracle transaction.

The approved CSV/API continue to include both `APPROVED` and `APPLIED` rows for audit/integration use.

## Oracle setup

Before the first production import, run:

`sql\\00_remove_test_record.sql`

This removes the `H&P.HX` / `TERM_ID 100001` proof-of-concept row. Do **not** reset the sequence.

You already created:

- `CARE.DHA_TERM_CONCEPT`
- `CARE.SEQ_DHA_TERM_CONCEPT`
- `CARE.TRG_DHA_TERM_CONCEPT_BI`

Run:

`sql\01_oracle_dha_extension.sql`

It creates/validates:
- sequence caching for efficient bulk terminology loading (IDs remain stable; gaps are acceptable);
- search index;
- `CARE.DHA_MAPPING_WORKFLOW`;
- mapping sequence/trigger/indexes;
- `CARE.DHA_TERM_IMPORT_BATCH`;
- import sequence/trigger/index.

Then create least-privilege service accounts and adapt:

`sql\02_oracle_grants_template.sql`

Recommended split:
1. `CARE_SOURCE_READ` — read Care2000 source tables only.
2. `CARE_DHA_READ` — search terminology + mapping workflow.
3. `CARE_DHA_IMPORT` — terminology/import-history write privileges only.

The current UAT deployment uses `CARE` as the Oracle application account. For Pharmacy write-back, grant only column-level `UPDATE (TERM_ID)` on `QUEST.PR_PRODUCT`.

Do not use `SYS`, `SYSTEM`, `CARE`, or `QUEST` credentials in application `.env` files.

## First run

1. Copy `.env.example` to `.env`.
2. Copy `reporting-service\.env.example` to `reporting-service\.env`.
3. Use the **same absolute** `TERMINOLOGY_IMPORT_DIR` in both files.
4. Run `setup-first-run.bat`.
5. Provision the first admin. For local/UAT authentication:
   `npm run provision:user -- dhaadmin "DHA Administrator" ADMIN - "<STRONG_12+_CHAR_PASSWORD>"`
   For LDAP-only authentication, pass `-` instead of a password.
6. Run `build-production.bat`.
7. Start `run-reporting.bat`.
8. Start `run-app.bat`.
9. Open the dashboard on port `8100` or through your approved HTTPS reverse proxy.

For development only use `run-app-dev.bat`. Never store a real administrator password in Git or documentation.

## Production security

- `REPORTING_SERVICE_TOKEN` / `INTERNAL_TOKEN` must be the same strong random value.
- Reporting service remains on `127.0.0.1`.
- Publish the Next.js application through institution-approved HTTPS.
- Keep `.env` files out of Git.
- Prefer LDAP/AD authentication after UAT.
- Restrict `terminology.import` to administrators.
- Mapping creation re-reads both the Care source record and `TERM_ID` from Oracle; browser-supplied descriptions/codes are not trusted.
- Treat `TERM_ID` as an internal integration key. FHIR coding must use the actual source terminology system/code, not `TERM_ID` as a clinical code.
- Use separate Oracle accounts for source read, mapping, and terminology import.
- Uploaded ZIPs are limited by `MAX_TERMINOLOGY_ZIP_MB`, stored outside the public web root, given generated names, validated by ZIP signature/expected internal paths, and deleted after success.
- Keep database backups and the normal Care2000 recovery process in place before first production bulk import.

## Sennight API

Generate an API key using the supplied script:

`npm run create:api-key`

Then Sennight calls:

`GET /api/v1/mappings`

Header:

`x-api-key: <key>`

Approved responses include:
- `careCode`
- `termId`
- `standardSystem`
- `standardCode`
- `standardDisplay`
- approval/update timestamps

`termId` is the primary stable integration identifier.


## Care2000 worklist browsing

The Mapping screen uses server-side Oracle pagination so departmental users can browse the complete Care master without loading the full dataset into the browser.

Current source worklists:

- **Pharmacy products** — `QUEST.PR_PRODUCT`
  - logical key: `PR_PROD_CODE`
  - category: `PR_PRODUCT.ST_SUB_CATG -> PR_SUB_CATEGORY.SUB_CAT_CODE`
  - category dimension also matches `ST_CATG -> PR_CATG_CODE`
  - searchable by product code, description and subcategory description
  - displays existing `PR_PRODUCT.TERM_ID`
- **Laboratory services** — `CARE.ORG_INS_PROCEDURE`
  - logical service key: `OI_PROC_SEQ_NO`
  - source filter: `OI_PROC_DEPT='LAB'`
  - category: `OI_PROC_GRP_CD / OI_PROC_GRP_DES`
  - repeated organization rows (`OI_CD`) are collapsed into one logical service in the worklist
  - searchable by procedure sequence, description and procedure group
- **Radiology services** — `CARE.ORG_INS_PROCEDURE`
  - logical service key: `OI_PROC_SEQ_NO`
  - source filter: `OI_PROC_DEPT='RAD'`
  - category: `OI_PROC_GRP_CD / OI_PROC_GRP_DES`
  - repeated organization rows (`OI_CD`) are collapsed into one logical service
  - searchable by procedure sequence, description and procedure group

Worklist controls:
- category filter;
- source active/inactive status;
- mapping-state queue: Unmapped, Draft, Submitted, Approved, Returned, Applied;
- debounced quick search;
- 25 / 50 / 100 rows per page;
- Previous / Next server-side paging.

Laboratory and Radiology imaging-study mappings use LOINC. Radiology clinical terminology must be reviewed against the actual imaging study and applicable DHA FHIR profile; SNOMED CT demo codes are not eligible for new mappings. Both are stored in `CARE.DHA_MAPPING_WORKFLOW` with target `ORG_INS_PROCEDURE / OI_PROC_SEQ_NO`.

Run `sql/05_add_service_term_id_writeback.sql` before enabling service write-back. Unlike Pharmacy, one logical service can have many physical `ORG_INS_PROCEDURE` rows because of `OI_CD`. Apply-to-Care therefore updates every row matching the same `OI_PROC_DEPT + OI_PROC_SEQ_NO`, rejects conflicting existing TERM_ID values, and commits the Care update plus workflow transition to `APPLIED` in one transaction.


## SNOMED CT UAT/demo import

The terminology importer supports a dedicated `SNOMED CT only` scope using:

`Terminologies/snomed-ct/concepts.jsonl`

Expected source fields:
- `source = SNOMED_CT`
- `concept_class = SNOMED_CT`
- `id` = source concept identifier
- `display_name` = display term
- `retired` = lifecycle flag
- `version` = source version

For UAT presentations, use only the synthetic `TEST-SCT-*` package. Those identifiers are intentionally fake and must never be presented as real SNOMED CT codes or used for production clinical coding.

Production SNOMED CT content must come from an approved/licensed source. The DHA standards point implementers to the Kenya National Health Terminology Service (KNHTS), while DHA FHIR implementation guides note that implementers must have the appropriate SNOMED CT licensing rights.

After the demo, first run `sql/08_audit_radiology_test_refs.sql`. Remove `TEST-SCT-*` concepts only after checking both workflow references and Care2000 `TERM_ID` references, with backups verified. Do not delete referenced concept IDs or reset the TERM_ID sequence.

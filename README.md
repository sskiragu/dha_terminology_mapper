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
Care source: configure the confirmed Lab master SQL in:
`reporting-service/sql/laboratory.sql`

Terminology: `LOINC`

### Radiology
Care source: configure the confirmed Radiology master SQL in:
`reporting-service/sql/radiology.sql`

Terminology: `SNOMED_CT` when an approved/licensed source is available.

Workflow:

`Care record → select active TERM_ID → Draft → Submit → different authorized Head approves/returns`

A reviewer cannot approve their own mapping.

Approved mappings are stored in Oracle and can be:
- exported from the dashboard as CSV;
- consumed through `/api/v1/mappings` with an API key;
- used by Sennight to populate the corresponding Care product/service `TERM_ID` field.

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

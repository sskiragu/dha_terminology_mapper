# Windows deployment — Care2000 DHA Terminology Mapper v3

## 1. Prerequisites

- Windows Server approved by ICT.
- Node.js 20 or 22 LTS.
- PostgreSQL 16+.
- Oracle Instant Client 19.x 64-bit for Oracle 11g connectivity.
- Network access from the server to the CAREMSA Oracle listener.
- HTTPS/reverse proxy for production user access.
- `CARE.DHA_TERM_CONCEPT` already created and tested.

## 2. Oracle extension

Before application go-live, run:

`sql\\00_remove_test_record.sql`

Then run:

`sql\\01_oracle_dha_extension.sql`

Verify `VALID`:
- `TRG_DHA_TERM_CONCEPT_BI`
- `TRG_DHA_MAPPING_WORKFLOW_BI`
- `TRG_DHA_TERM_IMPORT_BI`

Verify tables are in `PHRM_TS`:
- `DHA_TERM_CONCEPT`
- `DHA_MAPPING_WORKFLOW`
- `DHA_TERM_IMPORT_BATCH`

## 3. Oracle service accounts

Use three least-privilege identities where possible:

- Source read account: only confirmed CARE/QUEST source tables.
- DHA app account: terminology SELECT plus mapping SELECT/INSERT/UPDATE.
- Import account: terminology SELECT/INSERT/UPDATE plus import-batch SELECT/INSERT/UPDATE.

See `sql\02_oracle_grants_template.sql`.

## 4. Main application

Copy `.env.example` to `.env` and set:

- PostgreSQL `DATABASE_URL`
- strong `JWT_SECRET`
- `SITE_CODE=MOMBASA`
- `REPORTING_SERVICE_URL=http://127.0.0.1:4101`
- strong `REPORTING_SERVICE_TOKEN`
- absolute `TERMINOLOGY_IMPORT_DIR`
- authentication settings

## 5. Reporting service

Copy `reporting-service\.env.example` to `reporting-service\.env`.

Set:
- Oracle connect string
- Instant Client directory
- source-read account
- DHA app account
- separate import account
- `INTERNAL_TOKEN` equal to the main app's `REPORTING_SERVICE_TOKEN`
- exactly the same `TERMINOLOGY_IMPORT_DIR`
- after running `sql\04_discover_org_ins_procedure_scope.sql`, set the verified Radiology scope:
  - `RADIOLOGY_PROC_DEPT_VALUES=<verified Care department value(s)>`
  - optionally `RADIOLOGY_GROUP_CODES=<verified Radiology group codes>` when the department value alone is too broad

Laboratory is fixed to `CARE.ORG_INS_PROCEDURE.OI_PROC_DEPT='LAB'`. Radiology also uses `CARE.ORG_INS_PROCEDURE`, but its scope must be confirmed from the target Care database rather than guessed from group-code names.

Keep `HOST=127.0.0.1`.

## 6. Install and first administrator

Run:

`setup-first-run.bat`

If LDAP is not yet enabled, create a temporary/local UAT administrator:

`npm run provision:user -- dhaadmin "DHA Administrator" ADMIN - "<STRONG_12+_CHAR_PASSWORD>"`

If LDAP is already enabled, provision the AD username and use `-` for the password argument. Do not store real passwords in Git, scripts, tickets, or screenshots.

Then:

`build-production.bat`

## 7. Start

Start reporting service:

`run-reporting.bat`

Then dashboard:

`run-app.bat`

The dashboard runs on port `8100`.

For production, publish it through the approved HTTPS reverse proxy instead of exposing unmanaged HTTP directly.

Because the supplied terminology package is about 207 MB compressed, the reverse proxy must permit a request body at least as large as `MAX_TERMINOLOGY_ZIP_MB`. For IIS, review the request-filtering `maxAllowedContentLength` and applicable request timeout before UAT; keep the application-side limit as the final control.

## 8. First terminology import

Log in with a role that has `terminology.import`.

Open:

`Terminology Import`

Upload the approved `Terminologies.zip`.

Always run **Upload & validate** before **Import to Oracle**.

Check the validation counts and then commit.

After import, verify with:

`sql\03_verify_after_import.sql`

## 9. Production checks

- Unauthorized users cannot see or call terminology import.
- Reporting service is not reachable from user workstations.
- Large ZIP is stored outside the public web root.
- Test account cannot modify terminology directly in SQL.
- Mapping user can map only their department.
- Reviewer cannot approve their own mapping.
- Approved export includes `TERM_ID`.
- Sennight API returns approved mappings only.
- Existing `TERM_ID` remains unchanged when a terminology package is re-imported.
- Restore/backup process is confirmed before bulk import.

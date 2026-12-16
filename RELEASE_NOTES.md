# Care2000 DHA Terminology Mapper v3.0 — Release Notes

## Ready in this package

- Standalone Next.js dashboard on port 8100.
- Node Oracle service on loopback port 4101.
- PostgreSQL used only for identity, RBAC, application audit and API clients.
- Oracle `CARE.DHA_TERM_CONCEPT` used as terminology source of truth.
- Stable internal `TERM_ID` preserved across terminology refreshes.
- Admin-only `Terminology Import` screen for the supplied `Terminologies.zip`.
- Streaming ZIP upload with SHA-256, dry-run validation and import history.
- LOINC and HPT JSONL filters aligned to the supplied package.
- Oracle mapping/approval workflow with mapper/reviewer separation of duties.
- Server-side re-verification of Care source record and `TERM_ID` before mapping.
- Pharmacy source wired to `QUEST.PR_PRODUCT`.
- Approved mapping CSV/API output includes stable `TERM_ID` and actual terminology code/display.
- Least-privilege Oracle grant templates.
- Windows setup/build/run scripts.

## Requires site confirmation before enabling

- Laboratory Care2000 master SQL: template supplied; exact source table/columns were not confirmed in this project.
- Radiology Care2000 master SQL: template supplied; exact source table/columns were not confirmed.
- Pharmacy active/inactive column: leave `PHARMACY_ACTIVE_COLUMN` blank until the actual Care column is verified.
- SNOMED CT: not present in the supplied terminology ZIP. Load only an approved/licensed source and confirm the DHA-required code-system identity.

## Supplied ZIP validation baseline

For the terminology package reviewed during this project:

- LOINC selected for the mapping master: 101,198
  - 96,241 active
  - 4,957 deprecated/retired
- HPT Code concepts: 30,039
  - 29,654 active
  - 385 retired

The dashboard performs the dry-run again on the server before enabling the import button.

## Important interoperability rule

`TERM_ID` is a local stable Care/Sennight integration identifier. It is not a LOINC, SNOMED CT or HPT clinical code. For FHIR exchange, resolve the approved `TERM_ID` to the actual terminology system/code/display required by the DHA implementation guide.

## Validation performed before packaging

- JavaScript/Node syntax checks passed for reporting service, seed and utility scripts.
- Local TypeScript import paths were checked.
- TypeScript parser/static-shape check found no syntax diagnostics.
- Full `next build` was not executed in the artifact environment because npm dependencies could not be installed from the registry there. Run `setup-first-run.bat` and `build-production.bat` on the target/UAT server before deployment.

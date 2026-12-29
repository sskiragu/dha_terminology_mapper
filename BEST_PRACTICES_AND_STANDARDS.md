# Best Practices and Standards Applied

## 1. Kenya DHA / FHIR alignment

The dashboard treats the Oracle `TERM_ID` as an **internal integration key**, not as the external
clinical terminology code.

For interoperability payloads, Sennight should resolve `TERM_ID` and send the actual terminology
coding:

- terminology system
- source concept code
- display text
- applicable terminology/version metadata

Examples:
- LOINC laboratory code → the LOINC code is the FHIR `Coding.code`.
- SNOMED CT procedure → the SNOMED CT concept identifier is the FHIR `Coding.code`.
- Kenya HPT → use the DHA-approved Kenya/OCL code-system identity and the HPT source code.

Do not send `100001`, `100002`, etc. as if those were LOINC/SNOMED/HPT codes. They are local stable
database keys.

The mapping architecture therefore preserves both:
- `TERM_ID` — stable internal Care/Sennight integration key.
- `SOURCE_SYSTEM + SOURCE_CONCEPT_ID + CONCEPT_NAME` — actual standard/national terminology data.

## 2. Terminology lifecycle

`CARE.DHA_TERM_CONCEPT` uses:

- stable surrogate `TERM_ID`;
- unique business key `(SOURCE_SYSTEM, SOURCE_CONCEPT_ID)`;
- active/retired state;
- source version;
- original source JSON for traceability;
- created/updated timestamps.

A source concept is never deleted simply because it becomes retired. Existing mappings remain
resolvable. Retired concepts are excluded from new mapping selection. The importer does not automatically retire a concept merely because it is absent from a later/partial package; retirement must be explicit in the authoritative source package, which avoids accidental deactivation from incomplete imports.

## 3. Terminology package validation

The dashboard requires a dry-run before commit.

The upload implementation:

- restricts access to `terminology.import`;
- accepts ZIP only;
- enforces a size limit;
- validates ZIP signature;
- gives the stored file a generated UUID name;
- stores the upload outside the public web root;
- restricts processing to expected JSONL paths;
- does not extract arbitrary ZIP contents;
- applies uncompressed-size and line-count limits;
- parses one JSON record at a time;
- rejects duplicate source concept IDs within a selected source;
- validates Oracle column lengths rather than silently truncating identifiers;
- deletes the temporary ZIP after successful import.

## 4. Oracle write design

The import matches on:

`SOURCE_SYSTEM + SOURCE_CONCEPT_ID`

`TERM_ID` is omitted from both the match-update and client input for existing concepts.

New rows rely on the CARE-owned trigger/sequence. The production sequence is cached because `TERM_ID` must be unique and stable, not gapless; cached sequences materially reduce sequence overhead during large imports.

Bulk DML uses bind variables and `executeMany()` batches. This avoids SQL text concatenation and
reduces Oracle round trips.

Imports are restart-safe because the MERGE is idempotent for the source business key. The import
audit table records the committed batch status and counts.

## 5. Separation of duties

Recommended Oracle accounts:

1. Source-read account — Care/Quest source tables only.
2. DHA application account — terminology SELECT plus mapping workflow DML.
3. Terminology import account — terminology/import-batch DML only.

The web user workflow also separates mapper and approver. A user cannot approve their own mapping.

## 6. Mapping integrity

The browser submits only the department, Care code and selected `TERM_ID`; it does not supply trusted copies of the Care description/source snapshot or terminology code/display.

Before creating a mapping, the server re-reads the Care record from the trusted CARE/QUEST Oracle source and re-reads `TERM_ID` from `CARE.DHA_TERM_CONCEPT`. It verifies:

- the Care source record exists;
- a known-inactive Care source record cannot receive a new mapping;
- the terminology concept exists;
- the terminology concept is active;
- it belongs to the correct terminology for the department.

The Oracle mapping row then stores the verified `TERM_ID`, source record snapshot and terminology snapshot for audit/readability.

Department rules in this package:

- Pharmacy → HPT
- Laboratory → LOINC
- Radiology imaging studies → genuine LOINC codes, subject to clinical review and the applicable DHA FHIR profile; never synthetic TEST-SCT demo codes

## 7. Source of truth

Oracle is the source of truth for:
- terminology concepts;
- permanent `TERM_ID`;
- mappings and approval state;
- terminology import history.

PostgreSQL is for:
- dashboard users;
- roles and permissions;
- application audit;
- API-client authentication.

This avoids conflicting terminology masters.

## 8. Security baseline

Use the current OWASP Application Security Verification Standard (ASVS) as the web application
security verification baseline.

Operational controls should include:

- HTTPS at the reverse proxy;
- LDAP/AD or institution-approved identity;
- strong session/JWT secret;
- least privilege;
- no database-owner credentials in application configuration;
- reporting service bound to loopback only;
- `.env` excluded from source control;
- audit of imports, mappings, submissions and approvals;
- backup/recovery confirmation before the first bulk production import;
- regular dependency/security patching within the supported Next.js LTS line.

## 9. Future terminology-service evolution

The current input is the supplied DHA/OCL JSONL package.

The design can later evolve to:
- direct DHA/OCL terminology-service synchronization;
- FHIR `CodeSystem` / `ValueSet` imports;
- versioned terminology releases;
- FHIR `ConceptMap` resources for local-to-standard mappings;
- `$lookup`, `$validate-code`, and related terminology validation services where required.

The stable internal `TERM_ID` can remain unchanged while these external synchronization mechanisms
evolve.


## References

- Kenya Digital Health Agency — Kenya Core FHIR Implementation Guide:
  `https://fhir.dha.go.ke/ig/index.html`
- Ministry of Health / DHA — Digital Health Solutions Standards and Guidelines 2025:
  `https://www.dha.go.ke/uploads/Digital_Health_Solutions_Standards_and_Guidelines_1f27d8ac8f.pdf`
- HL7 FHIR R4 CodeSystem:
  `https://hl7.org/fhir/R4/codesystem.html`
- OWASP Application Security Verification Standard:
  `https://asvs.owasp.org/`
- OWASP File Upload Cheat Sheet:
  `https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html`
- node-oracledb batch DML / executeMany:
  `https://node-oracledb.readthedocs.io/en/latest/user_guide/batch_statement.html`

# Live DHA terminology registration — Care2000 Mapper

This is part of the **DHA Terminology Mapper**, not Care2000 SHA claims.

## Purpose

A genuine DHA concept that appears through the live Terminology Service but
was absent from the previously imported JSON catalogue should be registerable
**on demand** in the existing Oracle .17 terminology catalogue.

- Pharmacy: verified MOH-PPB / HPT concepts.
- Laboratory: verified Regenstrief / LOINC observation codes.
- Radiology: verified Regenstrief / LOINC imaging study codes (clinical review
  required; the 25-code KPS ValueSet is only a reference subset).
- LOINC Part codes (LP...) are deliberately excluded from registration.

## Controls

1. Users with `terminology.search` can browse the live read-only results.
2. Only a user with the separate `terminology.register` permission can see
   and use **Register in Oracle** for eligible missing codes. Initially grant
   this only to ADMIN via Administration > Permissions / Roles.
3. The user must check the explicit source/clinical applicability and active
   status attestation before registration. DHA search does not supply a
   guaranteed authoritative active/retired status.
4. On click, Next.js obtains a **fresh DHA UAT token**, repeats an exact source
   and code search, rejects mismatched, duplicate or explicitly retired entries,
   and sends the verified result to the token-protected reporting service.
5. Oracle obtains a brief table lock, rechecks by
   `(SOURCE_SYSTEM, SOURCE_CONCEPT_ID)`, and **inserts one new code only if
   missing**. If already present, it reuses the existing TERM_ID, without
   overwriting the description or activation status.
6. The database trigger assigns the TERM_ID using the **existing** sequence.
   Oracle SOURCE_JSON stores timestamp, actor, DHA source and attestation
   basis. The web application also writes an audit-log event.
7. Registering a terminology code NEVER creates, submits, approves or applies
   a Care2000 mapping. Departmental reviewers still decide the correct
   concept, modality/anatomy/contrast, formulation, etc.

### Security / deploy checklist

- Work on `feature/rbac-admin-ui` directly. No merge or schema changes.
- Review Git changes, test syntax and run `npm run build` on .16 **after
  stopping Next.js**. Restart both Next.js and reporting service.
- The installed UAT reporting user is `ORACLE_DHA_USER=CARE`, which owns
  CARE.DHA_TERM_CONCEPT. Do not grant extra accounts broad Oracle permissions.
- Under Administration > Permissions, create `terminology.register`
  ('Register verified live DHA terminology in Oracle') if missing.
- Under Roles, assign it to ADMIN only initially, preserving other grants.
  Do **not** run the project seed simply to add this permission; it can
  reset customized role assignments.
- Test with a carefully selected genuine UAT code shown as NOT IN ORACLE,
  and check that returning to search shows MATCHED with the new TERM_ID.
- Repeat the same code: it must reuse the same TERM_ID.
- Confirm LP code and duplicate-local cases cannot be registered.
- Oracle data is only changed by pressing Register in Oracle after explicit
  confirmation. Ordinary DHA search remains read-only.
- Do not run bulk imports and on-demand registration concurrently during UAT.

### Limitations

The live `GET /clinical/concepts` search validates source identity, code and
description but does not by itself prove that a concept is currently active
or clinically appropriate. A registered concept is marked active only after
an explicit authorized attestation. Any clinical mapping still requires
the established departmental maker-checker review.

No live integration/build on .16 or .17 is implied by a GitHub commit.

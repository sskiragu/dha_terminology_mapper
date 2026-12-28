# Controlled reset of an APPLIED Care2000 mapping

This feature is for the **Care2000 DHA Terminology Mapper**, not the separate
Care2000 SHA claims application.

## Deployment prerequisites

- Verify you are connected to the intended Oracle **.17** terminology database
  and have a valid RMAN backup.
- As authorized DBA/CARE owner, run `sql/09_add_mapping_apply_undo_audit.sql`.
  This creates Oracle apply history and row-level original-value snapshots; it
  does not change existing Care master TERM_IDs.
- Verify the audit trigger and both tables are valid.
- Grant the existing authorized `ORACLE_DHA_USER` account:
  `SELECT, INSERT, UPDATE` on `CARE.DHA_MAPPING_APPLY_AUDIT`
  and `SELECT, INSERT` on `CARE.DHA_MAPPING_APPLY_ROW`.
  Do not grant DBA permissions.
- Review role permissions, and seed the `mapping.reset` permission only
  after checking that reseeding will not overwrite custom role assignments.
  The default assignment is ADMIN; departmental heads do not receive reset
  permission automatically.
- Pull `feature/rbac-admin-ui` on .16, build, restart **both** Next.js and
  the reporting service, and test with a newly approved UAT mapping.

## Behaviour

On Apply, the same Oracle transaction writes:
1. Care master TERM_ID changes;
2. a durable audit header; and
3. the previous TERM_ID for **each physical Care row**, keyed by its Oracle ROWID.

The Applied mappings section offers **Review reset** to permitted users.
The read-only preview checks the recorded snapshot, mapping status, current
row identities/counts, current TERM_ID values, and conflicting applied mappings.
The user enters a reason and `RESET <CareCode>` and confirms.

The POST checks again while holding Oracle row locks, restores each previous
TERM_ID in a single transaction, marks the snapshot REVERSED, and changes the
workflow from APPLIED to RETURNED. The ordinary maker-checker flow can then
be followed for a corrected mapping.

## Safety boundaries

- Legacy APPLIED records without snapshots CANNOT be reset automatically.
  A DBA must inspect authoritative history/backups and approve an alternative;
  do **not** guess original TERM_IDs or blindly set them to NULL.
- If rows have moved, been added/deleted, or no longer contain the expected
  applied TERM_ID, the reset is blocked.
- Oracle application ROWIDs may change after segment movement/reorganization;
  a mismatch must stop automated undo rather than target the wrong record.
- Reset is local to Care2000 Oracle master fields. It cannot unsend previously
  exchanged FHIR records or reverse any downstream DHA action.
- Do not reset real clinical mappings without identifying downstream impact,
  departmental review and an approved recovery window.
- Missing audit tables/privileges must prevent **new Apply** operations until
  the migration is correctly installed. Do not deploy partial code.

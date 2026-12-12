# Known limitations

Status at 2026-12-12 ~14:50 +05:30 (Phases 0–6 verified; Phase 7 documentation done). Implemented = code exists; verified = automated or
manual evidence recorded in `evidence/verification/VERIFICATION_LOG.md`.

## Not done or not verified

- Exclusive ownership is host-local (OS sockets). It refuses a second process on the same host that shares either the database or the storage root, but not processes on other hosts pointed at the same database (see the single-process assumption).
- **Complete AI history export**: not produced. The local session transcripts exist but contain the author's email in session context and need the author's review and redaction. Earlier planning conversations are not in this project's transcript directory.
- **Demo**: screenshots only (`evidence/demo`), no screen recording.
- **Not exercised in a browser**: expiry occurring *during* content retrieval; browsers other than Chrome 158.
- Destructive confirmations use the native `window.confirm` dialog, not a custom accessible modal.
- Docker bonus, audit log, CSV service and S3 storage were not attempted.
- Walkthrough run 1 left demo documents, a group and grants in the local app database (nothing was reset).
- README.md was stored as UTF-16 in the previous commit; it is now UTF-8.

## Accepted limitations of the implemented parts

- Single API process assumed: upload slots, rate limits, role-change serialization and the purge worker are process-local; exclusive ownership refuses a second process on the same store + database.
- Role changes use an in-process queue; there is no database-level last-admin guard across processes.
- A group or user deleted directly in the database leaves dangling grant entries (shown as "Unknown"); there is no delete API for users or groups.
- Recovery after a real crash was verified with injected abandoned reservations and an in-process purge resume, not by killing a process mid-write.
- Unexplained files in the storage root (not referenced by any record) are not reported or quarantined yet.
- Embedded metadata grows with versions/grants; reservations are refused above 12 MiB per record.
- Filename search is a substring regex (no index prefix); query plans not captured.
- Format screening only: no malware scanning, no deep PDF or CSV validation.
- `fsync` is applied to files, not directories (Windows cannot fsync directories).
- Downloaded bytes can be copied once delivered.
- Expired and revoked link records stay embedded in the document (no pruning yet); bounded only by the 12 MiB reservation guard.
- Examiner deadline D was not supplied formally; the user stated ~30 minutes remaining at ~14:17 +05:30.
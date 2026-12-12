# Known limitations

Status at the Phase 2 gate (2026-12-12). Implemented = code exists; verified = automated or
manual evidence recorded in `evidence/verification/VERIFICATION_LOG.md`.

## Not yet implemented (later phases, mandatory)

- Sharing API (grants), groups and role-change administration, last-admin invariant, serialized role changes — Phase 3.
- Soft delete, trash notices, restore, permanent delete, seven-day automatic purge — Phase 3.
- Exclusive OS-backed process ownership and startup recovery of interrupted reservations/cleanup — Phase 3. Until then, a crash or a 503 with the database unreachable can leave a reservation (and possibly bytes) that only manual inspection or Phase 3 recovery resolves.
- Temporary anonymous links and the public viewer — Phase 4.
- Full workspace UI — Phase 5 (current client is a login/session shell only).
- README demo evidence, browser walkthrough, Docker bonus — Phases 6–7.

## Accepted limitations of the implemented parts

- Single API process assumed (upload slots, rate limits, future role serialization are process-local).
- Embedded metadata grows with versions/grants; reservations are refused above 12 MiB per record.
- Filename search is a substring regex (no index prefix); query plans not yet captured.
- Format screening only: no malware scanning, no deep PDF or CSV validation.
- `fsync` is applied to files, not directories (Windows cannot fsync directories); power loss right after publication could in theory lose a directory entry.
- Downloaded bytes can be copied once delivered.
- Examiner deadline D was not supplied; time-boxing could not be computed against it.

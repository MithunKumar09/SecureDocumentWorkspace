# Decision notes

Updated at the Phase 2 gate (2026-12-12). Evidence: `evidence/verification/VERIFICATION_LOG.md`.

## Key technical decisions

| Decision | Reason |
|---|---|
| Opaque database-backed sessions (SHA-256 digest as key), not JWT | Role and membership changes must apply on the next request; logout must revoke immediately. A refresh-rotation design was rejected in the plan review because of browser retry races. |
| Live identity resolution per request and again before upload publication | No cached role/group claims; tests change records directly and observe the next request. |
| Central `policy.ts` + protected router whose first layer is `requireSession` + router-stack inventory test | Makes a missing check a test failure rather than a code-review hope. |
| One visibility predicate for list, count, search and lookup; identical 404 bodies | Non-disclosure in every channel (assessment §4.2). |
| Bounded raw binary upload (`application/octet-stream` + percent-encoded `X-File-Name`), no Multer | One file per request, exact 5,000,000-byte limit, no multipart parsing surface; body read only after admission. |
| Embedded versions/reservations/grants with revision-guarded conditional writes | Atomic single-document transitions on standalone MongoDB; no transactions required. |
| Durable reservation state machine with writer registration before file creation | No file can be created after cancellation wins; no file is unlinked while a registered writer can still create it; ambiguous commits are reconciled by upload ID. |
| Lifecycle generation captured at admission and required at reserve, register, ready and publish | A delete/restore cycle can never adopt a pre-deletion upload (Phase 3 uses this). |
| Upload slots (4/process) with idempotent release in one `finally` | Bounded memory; exactly-once release on every path, including disconnect. |
| Injected clock and upload hooks instead of test endpoints | Deterministic barriers and failure injection without any production bypass. |

## Deviations from the frozen plan (recorded, not silent)

- Added index `{state, updatedAt:-1, _id:-1}` so the admin listing (no owner predicate) sorts from an index. Additive only.
- Added `server/src/uploads.ts` (file-name/content validation and upload slots) to keep `services/documents.ts` focused. The plan's structure was marked "proposed".
- While a reservation is `cleanupPending`, its `writerId` field holds the single cleanup claimant's ID. This makes the cleanup claim idempotent under a lost acknowledgement and lets Phase 3 recovery recognize abandoned claimants.
- Express must listen on `127.0.0.1:3001`; Vite proxies `/api` there.
- Phase 2 authorization tests insert grants and group memberships directly in MongoDB because the sharing and group APIs are Phase 3 scope. Every access decision in those tests is still made by the HTTP routes.
- Soft delete, restore and purge routes are Phase 3, so the Phase 2 "document CRUD" covers create, read (list, metadata, history, download) and update (append version). `cancelUnpublished` and per-reservation cleanup already exist for Phase 3 to call.

## Phase 3 decisions and deviations

- **Scope cut under time pressure.** With ~30 minutes left (user-stated at ~14:17 +05:30) I implemented a minimal Phase 3 slice and did not start Phase 4 (links), rather than leave both half-done.
- **OS-backed ownership = exclusive local socket** (named pipe on Windows, abstract socket on Linux). The kernel refuses a second listener and frees it on process death, so no lockfile/PID/timestamp is trusted. Acquired after DB connect and before recovery, purge worker and `listen`; released last on shutdown. Since the post-merge fix there are two locks, one for the database and one for the storage root (see correction 10).
- **Sharing and administration logic live in their route modules** (`routes/sharing.ts`, `routes/administration.ts`) instead of separate `services/` files; all decisions still go through `policy.ts`. Recorded deviation from the proposed structure.
- **Grant writes replace the grant arrays under the observed revision** (one conditional write, retried with re-authorization), so one grant per target per kind holds.
- **Role serialization** is an in-process promise queue; inside it the acting session/admin is reloaded, then self-demotion and last-admin checks run before a role-conditioned write.
- **Tombstones** are a separate DTO (`state: 'deleted'`) with only id, filename, deletedAt, deletedBy; owner/admin full trash records come from `scope=trash`.
- **Restore** keeps `updatedAt` and all versions/grants unchanged and never resets generations; soft delete already bumped lifecycle and link generations.
- **Purge** returns 202 while reservations or unlinks are pending; the 60 s single-flight worker resumes `purging` records. Startup recovery cancels all reservations and clears writer/claimant IDs only after ownership is held.

## Phase 4–5 decisions

- Links live embedded on the document; resolve/content look up the token digest with `$elemMatch` and then check that **same** element for revocation, expiry, generation, active parent and bound version. Unknown → 404; revoked, expired, deleted or restored → 410.
- Public endpoints are POST with the token in the JSON body (never in a URL path or query), go through the same Origin/CSRF check, never read the session cookie, and are rate-limited at 120/min so 3 s polling still works.
- The viewer uses `credentials: 'omit'`, a request-generation counter, abort, and revokes the Blob URL when access ends.
- Phase 5 UI is three page modules (Workspace, Administration, PublicViewer) with no router library; the server remains the only authority.

## Phase 6 verification approach

- Browser walkthrough without adding Playwright: the installed Chrome is driven headless over the DevTools protocol by a dependency-free script kept in `evidence/verification/`. Each persona gets an isolated browser context (separate cookies). Native `confirm` dialogs are accepted through the protocol, not by stubbing the app.
- Run 2 used a separate seeded demo database so a rerun could not collide with run 1's data, and nothing existing was reset.

## AI output corrected or rejected, failed attempts and fixes

1. **Dependency install crash.** The plan's single `npm install -D …` failed on npm 10.9.3 (`Cannot read properties of null (reading 'edgesOut')`). The debug log showed vitest 4.1.12's optional peer `@vitejs/devtools-vitest` peers back on `vitest@*`. I rejected `--legacy-peer-deps` and a vitest downgrade. Fix: install the other dev dependencies in batches, then vitest with the already-installed npm 11.15.0 CLI under Node 22. Result: 0 vulnerabilities.
2. **Wrong runtime in a smoke test.** A Git Bash smoke run used Node 20.19.4: the Windows-style `PATH` prefix contains `C:` and the colon split it. The process was stopped and the smoke test repeated from PowerShell, with the Node 22.19.0 executable confirmed.
3. **Test defect, not code defect.** A download test used the filename `naïve "quote".pdf`. The server rejected it with 400 because `"` is Windows-unsafe by design. The test was corrected and `"` added to the unsafe-name cases.
4. **Shared-context leak in my first auth tests.** Secondary app contexts (Secure cookie, throttling) originally dropped the shared test database and re-created the main context without closing it. I replaced that with `resetDatabase: false` secondary contexts before the first run.
10. **Lock scope gap found after merge.** The first lock was keyed on the storage-root + database pair, so a second process with a different `UPLOAD_ROOT` on the same database was allowed to start. Its recovery could have cancelled live uploads and orphaned a file. A clean-checkout smoke test exposed this when it accidentally ran beside the user's dev server; that run's recovery touched 0 reservations, so no data changed. Fix: separate database and storage-root locks, with a regression test checked by mutation and a two-process check.
9. **Invalid evidence caught.** My first blob-revocation check fetched the `blob:` URL after expiry and reported 'revoked', but the app's CSP (`connect-src 'self'`) blocks that fetch either way, so the check could not fail. I replaced it with test-only instrumentation that records `URL.revokeObjectURL` calls, and reran.
8. **Walkthrough script race.** Run 1 clicked a row before the list had reloaded after a restore. The script now waits for the row; the application was unchanged.
7. **Encoding regression I introduced.** Rewriting docs with PowerShell 5.1 `Get-Content -Raw` decoded UTF-8 as ANSI and double-encoded every non-ASCII character in AGENTS, ARCHITECTURE, DECISIONS, THREAT_MODEL and `app.ts` comments. I detected it with a mojibake scan, repaired only valid double-encoded runs (cp1252 → strict UTF-8), confirmed 0 remaining, and switched to explicit UTF-8 reads and writes.
6. **Phase 3 test defect.** My first seven-day boundary test advanced the injected clock by 7 days, which also expired every test session (seven-day lifetime), so 6 tests got 401. Fixed by re-logging in after the clock jump; no code change.
5. **Verification that tests discriminate.** Two deliberate mutations were caught and reverted byte-identical: removing the publication revision guard made the overlap test fail with no conflict observed, and letting view grants append failed the policy and authorization matrices.

## Verification approach

Real MongoDB 8.0.40 (`secure_document_workspace_test`, refused unless the name ends with
`_test` and differs from the app DB). Each suite uses a fresh temporary storage directory.
Tests run serially except the barrier-controlled races. Commands: `npm run typecheck`,
`npm test`, `npm run test:auth`, `npm run build`, plus live smoke tests of the dev and compiled
servers.

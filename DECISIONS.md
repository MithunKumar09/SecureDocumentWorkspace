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

## AI output corrected or rejected, failed attempts and fixes

1. **Dependency install crash.** The plan's single `npm install -D …` failed on npm 10.9.3 (`Cannot read properties of null (reading 'edgesOut')`). The debug log showed vitest 4.1.12's optional peer `@vitejs/devtools-vitest` peers back on `vitest@*`. I rejected `--legacy-peer-deps` and a vitest downgrade. Fix: install the other dev dependencies in batches, then vitest with the already-installed npm 11.15.0 CLI under Node 22. Result: 0 vulnerabilities.
2. **Wrong runtime in a smoke test.** A Git Bash smoke run used Node 20.19.4: the Windows-style `PATH` prefix contains `C:` and the colon split it. The process was stopped and the smoke test repeated from PowerShell, with the Node 22.19.0 executable confirmed.
3. **Test defect, not code defect.** A download test used the filename `naïve "quote".pdf`. The server rejected it with 400 because `"` is Windows-unsafe by design. The test was corrected and `"` added to the unsafe-name cases.
4. **Shared-context leak in my first auth tests.** Secondary app contexts (Secure cookie, throttling) originally dropped the shared test database and re-created the main context without closing it. I replaced that with `resetDatabase: false` secondary contexts before the first run.
5. **Verification that tests discriminate.** Two deliberate mutations were caught and reverted byte-identical: removing the publication revision guard made the overlap test fail with no conflict observed, and letting view grants append failed the policy and authorization matrices.

## Verification approach

Real MongoDB 8.0.40 (`secure_document_workspace_test`, refused unless the name ends with
`_test` and differs from the app DB). Each suite uses a fresh temporary storage directory.
Tests run serially except the barrier-controlled races. Commands: `npm run typecheck`,
`npm test`, `npm run test:auth`, `npm run build`, plus live smoke tests of the dev and compiled
servers.

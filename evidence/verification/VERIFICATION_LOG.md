# Verification log

Actual commands and observed outcomes only. Statuses: PASS, FAIL, BLOCKED, NOT RUN.
Examiner stop time **D was not supplied** in the implementation authorization; the deadline
is therefore unconfirmed and was not inferred from file timestamps.

## Phase 0 — readiness (2026-12-12, +05:30)

| Check | Command / procedure | Observed | Status |
|---|---|---|---|
| Clock | `Get-Date -Format o` | `2026-12-12T13:31:18.5890819+05:30` | PASS |
| Runtime | process-local `PATH` prefix `%APPDATA%\nvm\v22.19.0`; `node --version`, `npm.cmd --version` | v22.19.0 / 10.9.3 | PASS |
| Git | `git status --short --branch` | `main...origin/main`, only the four planning documents untracked | PASS |
| MongoDB container | `docker ps -a` | `sdw-mongodb` `mongo:8.0` `127.0.0.1:27017->27017/tcp` Up; no container changed | PASS |
| Runtime deps | `npm.cmd install express@5 mongodb@7 zod@4 helmet cookie-parser express-rate-limit dotenv react@19 react-dom@19 lucide-react` | 88 packages, 0 vulnerabilities | PASS |
| Dev deps (single command) | `npm.cmd install -D typescript@5 tsx vite@7 … vitest@4 …` | **FAIL**: npm 10.9.3 arborist `Cannot read properties of null (reading 'edgesOut')` in `#loadPeerSet` | FAIL |
| Dev deps (batched) | same packages in two batches without vitest | 66 + 57 packages, 0 vulnerabilities | PASS |
| vitest@4 with npm 10.9.3 | `npm.cmd install -D vitest@4` | Same arborist crash; log shows cyclic optional peer `@vitejs/devtools-vitest@^0.9.2` → `vitest@*` | FAIL |
| vitest@4 with npm 11.15.0 | `node %APPDATA%\nvm\v20.19.4\node_modules\npm\bin\npm-cli.js install -D vitest@4` under Node 22 | vitest 4.1.12, 26 packages, 0 vulnerabilities; optional devtools peer not installed | PASS |
| Resolution review | `npm ls --depth=0`; `npm ls express body-parser mongodb vite`; `npm audit` | express 5.3.0 → body-parser 2.4.0 (patched per plan §14.3), mongodb 7.10.0, vite 7.3.8; 0 vulnerabilities | PASS |
| Driver ping (read-only) | Node driver `buildInfo`, `listDatabases nameOnly`, `ping` on both DBs | Server 8.0.40; existing DBs `admin, config, local`; `secure_document_workspace` ok=1 (0 collections); `secure_document_workspace_test` ok=1 (0 collections) | PASS |

No existing database, container or volume was modified. The application and test databases did not exist before Phase 1.

## Phase 1 — foundation and authentication

| Check | Command / procedure | Observed | Status |
|---|---|---|---|
| Typecheck | `npm.cmd run typecheck` (client/shared/tests + server NodeNext) | exit 0 | PASS |
| Auth suite | `npx.cmd vitest run tests/auth.test.ts` (real MongoDB `secure_document_workspace_test`) | 1 file, **22 passed**, 0 skipped, 6.42 s | PASS |
| Seed idempotency (app DB) | `npm.cmd run db:seed` twice | `usersInserted: 4`, then `usersInserted: 0` | PASS |
| Live server smoke | `node --import tsx server/src/server.ts` (Node 22.19.0 executable confirmed) | `/health/ready` → `databaseOk:true, storageOk:true`; alice login 200; `/auth/me` capabilities `{createDocument:true, administer:true}`; process stopped | PASS |

Note: an earlier smoke attempt from Git Bash resolved Node 20.19.4 because the Windows-style
`PATH` prefix contains a colon; it was stopped and repeated from PowerShell on Node 22.

## Phase 2 — authorization, documents and versions (gate recorded 2026-12-12T14:05:45+05:30)

| Check | Command / procedure | Observed | Status |
|---|---|---|---|
| Policy + authorization (first run) | `npx.cmd vitest run tests/policy.test.ts tests/authorization.test.ts` | 2 files, **172 passed** | PASS |
| Documents + concurrency (first run) | `npx.cmd vitest run tests/documents.test.ts tests/concurrency.test.ts` | **1 failed**, 46 passed: test used filename `naïve "quote".pdf`; server correctly rejected `"` (Windows-unsafe) with 400. Test corrected to `naïve résumé.pdf`; `say "hi".txt` added to the unsafe-name cases | FAIL → fixed (test defect) |
| Security + documents (rerun) | `npx.cmd vitest run tests/security.test.ts tests/documents.test.ts` | 2 files, **39 passed** | PASS |
| Mutation 1 | Removed `revision: document.revision` from the publication filter, ran the forced-overlap test | Test **failed** as intended (`expected [] to deeply equal [1]`: no conflict observed). Source restored byte-identical (`cmp`) | PASS (test discriminates) |
| Mutation 2 | Policy `appendVersion` allowed any grant instead of `edit`, ran policy + authorization | **2 failed** as intended (`editorView cannot appendVersion`, charlie append matrix). Source restored (hash equal) | PASS (test discriminates) |
| Typecheck | `npm.cmd run typecheck` | exit 0 | PASS |
| Full suite | `npm.cmd test` | 6 files, **248 passed**, 0 skipped, 16.5 s | PASS |
| Standalone authorization command | `npm.cmd run test:auth` (auth + policy + authorization) | 3 files, **194 passed** | PASS |
| Build | `npm.cmd run build` (Vite client + server `tsc`) | exit 0; `dist/client` index + 1 JS + 1 CSS; `dist/server/server/src/server.js` present | PASS |
| Built-asset leak scan | `Select-String dist\client\assets\*.js` for `MONGODB`, `AliceDemo`, `passwordHash`, `UPLOAD_ROOT`, `var/private` | 0 matches | PASS |
| Compiled server smoke | `node dist/server/server/src/server.js` (read-only use of app DB) | `/` 200 with `#root` and CSP (`object-src 'none'`, `frame-src blob:`, `script-src 'self'`); hashed asset 200; `/.env` 404; bob login + list total 0; process stopped | PASS |

Phase 2 suite coverage:

- `tests/policy.test.ts` (128): full §6.3 matrix for active and trashed documents across the six columns, seven-day deadline denial, demoted owner, viewer edit-grant cap, hidden initializing/purging states, max(direct, group) grants, group loss, global actions, predicate shapes.
- `tests/authorization.test.ts` (44): route inventory (public allowlist exactly 4 routes; all 7 protected routes inventoried and 401 anonymously), per-user list/count/search/type visibility, pagination and query validation, capabilities, every role × every document for metadata/history/current/earlier downloads, create and append matrix (201/403/404), no residue after denials, guessed/malformed/encoded IDs with identical 404 bodies, cross-parent version IDs, live group removal and role demotion on the next request. Grants and memberships are DB fixtures because sharing/group APIs are Phase 3.
- `tests/documents.test.ts` (33): empty, exact 5,000,000 accepted, 5,000,001 → 413, unsupported extensions → 415 with the clear message, case-insensitive extensions, malformed PDFs, invalid UTF-8, NUL/control bytes, CSV variants and BOM, unsafe names (traversal, separators, reserved device names, `:`, `"`, controls, bidi override, trailing dot, leading space), missing/bad header encoding, decode-once Unicode names, wrong content type, gzip bodies, CSRF on uploads, no residue; metadata, stable display name, immutable history with uploader/time/size, byte-exact current and earlier downloads, download headers (attachment, nosniff, no-store, sandbox CSP, RFC 5987 name), same-type versions, missing bytes → 503, UUID-only storage keys.
- `tests/concurrency.test.ts` (15): forced overlap with two barriers — equal observed revision asserted, exactly one initial conflict, versions 2 and 3, distinct IDs/keys, three byte-exact hashes, no reservations, all slots back; four contending uploads plus 429 at capacity; cancellation before registration (no write call); cancellation of a registered writer preserves its writer ID and a foreign cleanup returns `deferred`; late publication after cancellation; partial write failure; failed first creation leaves no parent; client disconnect; role downgrade (403), grant loss (404), session revocation (401) and generation change (409) before publication; lost acknowledgement after commit returns the published version; timeout before commit cancels conditionally (503); idempotent slot release.
- `tests/security.test.ts` (6): Express compiled-client serving (SPA only on UI routes, JSON API errors, dotfile denial, 18 traversal/encoding/alias probes, sentinel only via authorized download, overlapping storage roots refused) and the real Vite dev server (positive controls plus 19 `/@fs/`, `?raw`, `?import&raw??`, traversal and encoded probes; 403 for private sentinel and `.env`).

Not yet run (later phases): browser walkthrough, startup recovery under exclusive ownership, trash/restore/purge races, links, PDF rendering under CSP.

### Phase 1 auth suite coverage

Auth suite coverage: four seeded logins with live role/capabilities, username normalization,
identical generic error for unknown user and wrong password, strict body validation and malformed
JSON, cookie attributes (HttpOnly, SameSite=Lax, Path=/api/v1, Max-Age 7 days, host-only,
Secure when configured), digest-only session storage, CSRF header/Origin rejection on login and
logout, forged/missing cookies, logout revocation of the exact cookie, seven-day expiry via the
injected clock, live role reads, deleted-user rejection, idempotent non-overwriting seed, login
throttling (429), health endpoints, no-store/nosniff/request-ID error envelope, and unknown API
routes hidden behind authentication.

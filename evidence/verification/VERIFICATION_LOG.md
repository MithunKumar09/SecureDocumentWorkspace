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

## Phase 3 — sharing, administration, trash, recovery (gate recorded 2026-12-12T14:31:21+05:30)

Time constraint: at ~14:17 +05:30 the user stated about 30 minutes remained (D ≈ 14:47 +05:30, user-stated, approximate). Scope was cut to a minimal Phase 3 slice; **Phase 4 (temporary links) was NOT started.**

| Check | Command / procedure | Observed | Status |
|---|---|---|---|
| Typecheck | `npm.cmd run typecheck` | exit 0 | PASS |
| Lifecycle suite (first run) | `npx.cmd vitest run tests/lifecycle.test.ts tests/authorization.test.ts` | **6 failed**, 55 passed: the seven-day test advanced the injected clock 7 days, which also expired every test session (401 instead of 404). Test defect; fixed by re-logging in after the clock jump | FAIL → fixed (test defect) |
| Lifecycle suite (rerun) | `npx.cmd vitest run tests/lifecycle.test.ts` | **17 passed** | PASS |
| Full suite | `npm.cmd test` | 7 files, **265 passed**, 0 skipped | PASS |
| Standalone authorization command | `npm.cmd run test:auth` (auth + policy + authorization + lifecycle) | 4 files, **211 passed** | PASS |
| Build | `npm.cmd run build` | exit 0 | PASS |
| Compiled server ownership smoke | start `node dist/server/server/src/server.js`, GET `/health/ready`, then start a second instance on PORT 3002 | first: `ready`, `ownershipHeld:true`, `startup_recovery_completed`; second: exited with `startup_failed` "Another process already owns this storage and database (EADDRINUSE)"; both stopped | PASS |

`tests/lifecycle.test.ts` (17): direct view grant + revoke (404 after), editor edit-grant escalation 403, admin edit grant enables shared-editor append, viewer direct edit 400, shared editor/viewer cannot manage grants, hidden/unknown IDs 404 on grant routes, share-target directory restricted; group edit + direct view = max, membership removal immediate, independent direct grant survives, viewer in edit group read-only; non-admins denied admin routes, duplicate group names 409; role down/up on existing session; self-demotion 409, simultaneous reciprocal demotions leave exactly one admin (200 + 403); tombstone exact minimal keys, excluded from type filters, no shared metadata/bytes, owner/admin trash content and trash scope; exact restore (versions, grants equal, generations +1); seven-day boundary (−1 ms visible, at deadline 404, restore denied) and automatic purge removes metadata and file; restore vs permanent delete single winner; partial purge (unlink failure → 202, hidden, resumes); pre-delete upload refused after delete+restore (409) and fresh upload works; purge waits for a registered writer (202, writer ID preserved) then completes with no late file; second OS ownership refused, reacquired after release; recovery of abandoned writer and cleanup claimant removes bytes; readiness 503 once ownership released.

Not run / not covered: Phase 4 entirely; browser walkthrough; recovery of an interrupted purge after a real process crash (covered only by the in-process resume test); route-level queued-admin test uses simultaneous reciprocal requests rather than an explicit pre-entry barrier.

## Phase 4 — temporary links (gate recorded 2026-12-12T14:36:34+05:30)

User asked mid-turn to continue Phase 4 in the same chat once Phase 3 passed.

| Check | Command / procedure | Observed | Status |
|---|---|---|---|
| Typecheck | `npm.cmd run typecheck` | exit 0 | PASS |
| Links + inventory (first run) | `npx.cmd vitest run tests/links.test.ts tests/authorization.test.ts` | 2 files, **52 passed** (public allowlist now 6 routes; 3 link routes inventoried, 401 anonymously) | PASS |
| Full suite | `npm.cmd test` | 8 files, **273 passed**, 0 skipped | PASS |
| Standalone authorization command | `npm.cmd run test:auth` (now includes `tests/links.test.ts`) | 5 files, **219 passed** | PASS |
| Build + leak scan | `npm.cmd run build`; `Select-String dist\client\assets\*.js` for `MONGODB`, `AliceDemo`, `passwordHash`, `tokenHash`, `var/private` | exit 0; 0 matches | PASS |
| Browser PDF rendering under CSP, already-open expiry teardown | Chromium walkthrough | not performed | NOT RUN |

`tests/links.test.ts` (8): 1-minute link URL from `APP_ORIGIN` with fragment token, anonymous resolve (type, size, expiresAt, serverTime) and byte-exact content with no-store/nosniff; invalid duration 400, visible viewer 403, hidden editor 404, admin 1440 min; unknown/malformed tokens 404; content at deadline −1 ms 200 and at deadline 410 `LINK_EXPIRED`; active list, early revocation 410 `LINK_REVOKED`, second link on the same document still valid (same-element), double revoke 404; delete → 410 and restore never revives (fresh link works); bound version after a new upload; forged `Host`/`X-Forwarded-*` ignored for URL, forged `Origin` 403; token absent from DB, list response and captured logs, resolve exposes no owner/version/grant/link/storage fields, anonymous caller gets 401 on workspace routes.

Client: `client/src/pages/PublicViewer.tsx` (fragment token, `credentials: 'omit'`, 3 s polling, focus/visibility/pageshow revalidation, request-generation guard, abort, timer cleanup, Blob URL revocation, expired/revoked/invalid/unavailable states). Type-checked and built only; not exercised in a browser.

## Phase 5 — workspace UI (recorded 2026-12-12T14:39:59+05:30) — PARTIAL

User asked mid-turn to continue Phase 5 in the same chat once Phase 4 passed.

| Check | Command / procedure | Observed | Status |
|---|---|---|---|
| Typecheck | `npm.cmd run typecheck` | exit 0 | PASS |
| Build | `npm.cmd run build` | exit 0 (JS 246.85 kB, CSS 3.56 kB) | PASS |
| Compiled serving smoke | `APP_ORIGIN=http://127.0.0.1:3001 node dist/server/server/src/server.js`; GET `/`, `/share`, `/documents`, hashed asset; alice login; `/admin/users` | all 200, `#root` present, CSP contains `frame-src blob:`; login 200; admin users 200 | PASS |
| Server tests | no server code changed after the Phase 4 run (273 passed) | not rerun | NOT RUN (unchanged) |
| Browser walkthrough (§17.4: personas, refresh, mobile width, keyboard, PDF render, link expiry in an open viewer) | — | not performed before the deadline | NOT RUN |

Phase 5 gate ("all mandatory flows usable in a browser") is therefore **not verified**. UI delivered: login; documents list with debounced search, type filter, numbered pagination, skeleton/empty/filtered-empty/error+retry states, tombstone rows; upload with client size pre-check; details panel (metadata, version history with downloads, new version, move to trash, restore, permanent delete with confirmation, focus + Escape); sharing (users/groups, edit disabled when not allowed); temporary links (duration, copy-once URL, active list, end now); trash view; administration (roles, groups, membership); responsive table-to-cards CSS; public viewer.

## Phase 6 — integrated verification (2026-12-12T14:40:44 → 14:41:19 +05:30) — PARTIAL

| Check | Command / procedure | Observed | Status |
|---|---|---|---|
| Integrated gate (run once) | `npm.cmd run verify` (typecheck + build + full suite) | exit 0; build OK; 8 files, **273 passed**, 0 skipped | PASS |
| §17.4 browser walkthrough (Alice/Bob/Charlie/David/anonymous, refresh, mobile, keyboard, PDF under CSP, open-viewer expiry, Blob teardown) | — | not performed before the user-stated deadline (~14:47 +05:30) | NOT RUN |
| Demo evidence capture | — | none captured | NOT RUN |

## Phase 6 — browser walkthrough (2026-12-12 14:45–14:49 +05:30)

Tooling: installed Chrome 158.0.8127.108, headless, throwaway profile, one isolated browser context per persona, driven over the DevTools protocol by `evidence/verification/browser-walkthrough.mjs` (Node 22 built-in WebSocket, no new dependencies). Server: compiled build, `APP_ORIGIN=http://127.0.0.1:3001`.

| Run | Database | Observed | Status |
|---|---|---|---|
| 1 | app DB `secure_document_workspace` | 19 PASS, **1 FAIL**: "Bob sees budget.csv in Trash … restores it" — after restore the script clicked the Documents list before it reloaded (`no button.link with text budget.csv`); the Trash screenshot shows the row was present. Also found my blob-revocation check was **invalid**: `fetch(blob:)` was blocked by the app's own CSP (`connect-src 'self'`), so "revoked" proved nothing. | FAIL (test defects) |
| 2 | fresh demo DB `secure_document_workspace_demo` (seeded, `UPLOAD_ROOT=./var/demo-private`) after fixing the script: wait for the row before clicking; record `URL.revokeObjectURL` calls via test-only instrumentation | **20/20 PASS**, exit 0 | PASS |

Run 2 steps (screenshots `evidence/demo/01…22`, results `evidence/demo/walkthrough-results.json`): login + generic error; Bob empty state, uploads PDF/TXT/CSV/private TXT, `.exe` rejected with the clear message, search and type filter; sharing with edit disabled for an editor; 1-min and 15-min links from APP_ORIGIN; anonymous PDF rendered by Chrome's PDF viewer in a `blob:` frame with **no CSP errors**; text viewer and early revocation ending an open viewer (≤ 3 s poll); Charlie separated (list + guessed ID 404); Alice oversight, group creation/membership, admin edit grant; Charlie's open session denied on the next action after demotion, then version 2 upload after re-promotion; David read-only (no controls; API create/delete 403); trash tombstone for David (not clickable); Bob's Trash, trashed content, exact restore incl. sharing; refresh keeps the session; keyboard (Tab order, Enter opens focused dialog, Escape closes); 390 px mobile cards; open PDF viewer at expiry shows "Link expired", frame removed, Blob URL revoked, reopening shows expired.

Console: only the browser's own logs of intentional 401/403/404/410/415 responses; no JavaScript exceptions; no CSP violations in run 2. Server log (188 lines) contains no `share#`, token, password or cookie strings.

Run 1 left demo data in the app DB (4 documents, group "Reviewers", grants; Charlie's role restored to editor). Nothing was reset or deleted. Run 1 screenshots were overwritten by run 2; run 1's outcomes are recorded above.

Not covered: expiry occurring *during* content retrieval, a screen recording, other browsers.

**Phase 6 gate: PASS** — `npm run verify` (14:40, exit 0, 273 tests) plus the 20-step browser walkthrough; no application code changed after the verify run.

## Phase 7 — submission review (2026-12-12 ~14:50 +05:30)

| Check | Procedure | Observed | Status |
|---|---|---|---|
| Ignored local data | `git check-ignore .env var dist node_modules` | all four ignored | PASS |
| Env template | hash `.env` vs `.env.example` | identical (no secrets) | PASS |
| Secret patterns | `Select-String` over 56 tracked/untracked non-PNG files for personal email domains, `mongodb+srv`, private-key headers, API-key patterns, share URLs with tokens | 0 hits | PASS |
| Screenshots | visual review | demo users and data only. `08-bob-link-created.png` shows a 1-minute demo link token that expired at ~14:48:50; `10`/`11` show no URL | PASS (accepted) |
| AI history export | transcripts located (2 session JSONL files, ~3.2 MB each, under the local Claude Code project directory) | **not exported**: raw transcripts contain the user's email in session context and need user review/redaction; earlier planning conversations are outside this directory | NOT DONE (user action) |
## Final verification after merge (2026-12-12 14:53–14:58 +05:30)

PR #1 merged as `419a720` on `main`; `git diff phase-0-2-implementation origin/main` is empty (identical tree).

| Check | Procedure | Observed | Status |
|---|---|---|---|
| Clean checkout | `git clone --branch main` from GitHub into a temp dir, `Copy-Item .env.example .env`, `npm.cmd ci` (npm 10.9.3, Node 22.19.0) | 0 vulnerabilities, 11 s, no arborist crash with the lockfile | PASS |
| Integrated gate on clean checkout | `npm.cmd run verify` | exit 0; build OK; 8 files, **273 passed** | PASS |
| Authorization command on clean checkout | `npm.cmd run test:auth` | 5 files, **219 passed** | PASS |
| Seed idempotency | `npm.cmd run db:seed` against the existing app DB | `usersInserted: 0` | PASS |
| Smoke attempt 1 (port 3001) | `npm start` from the clone | **Invalid**: port 3001 was already held by a `tsx watch server/src/server.ts` dev server started at 14:53:31 from the original repo (not started by the agent, left running). Requests reached it (`CSRF_REJECTED`, its APP_ORIGIN is localhost:5173). The clone server ran briefly beside it on the same app DB; its recovery reported 0 reservations, so nothing was changed. | INVALID |
| Smoke attempt 2 (isolated) | clone, `PORT=3011`, fresh DB `secure_document_workspace_cleancheck`: seed, start, readiness, UI routes, `/.env`, four logins; listener PID confirmed as the clone server | seed 4 users; ready with `ownershipHeld:true`; `/`, `/share`, `/documents` 200; `/.env` 404; alice admin, bob/charlie editor, david viewer; stopped; scratch DB dropped afterwards | PASS |
| Ownership lock scope | `acquireOwnership` with same root + same DB, then different root + same DB | same/same **refused**; different root/same DB **ACQUIRED** | FINDING |

**Finding (open):** the exclusive ownership lock is keyed on the storage-root **and** database pair, so a second process configured with a different `UPLOAD_ROOT` but the same database is not excluded. Its startup recovery would cancel the first process's live reservations and clear their writer IDs, which could orphan a file that a live writer is still creating. This contradicts the invariant "never discard metadata while a writer can still create bytes". Proposed fix: acquire two locks, one per database and one per storage root. Not fixed yet.
## Fix: ownership lock scope (2026-12-12 15:00–15:03 +05:30, branch `fix/ownership-lock-scope`)

`server/src/lifecycle.ts` now holds two OS locks, one for the database and one for the storage root. A refused attempt releases any lock it already took.

| Check | Procedure | Observed | Status |
|---|---|---|---|
| New test | `npx.cmd vitest run tests/lifecycle.test.ts` | 18 passed; new case: a second owner is refused when it shares only the database or only the storage root, and a refused attempt leaves no partial claim | PASS |
| Mutation | removed the database lock, ran the new case | **failed as intended** ("promise resolved … instead of rejecting"); source restored byte-identical (hash equal) | PASS (test discriminates) |
| Integrated gate | `npm.cmd run verify` | exit 0; 8 files, **274 passed** | PASS |
| Authorization command | `npm.cmd run test:auth` | 5 files, **220 passed** | PASS |
| Two real processes | compiled server on port 3012 with `var/demo-private`, then a second on port 3013 with `var/demo-private-2`, both on `secure_document_workspace_demo` | first ready (`ownershipHeld:true`); second exited with `OwnershipError: Another process already owns this database (EADDRINUSE)` and did **not** run recovery; both stopped; the empty test directory was removed | PASS |
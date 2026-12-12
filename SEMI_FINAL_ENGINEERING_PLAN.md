# SecureDocumentWorkspace
## Semi-final engineering implementation plan

**Assessment:** Datastride Analytics — Full Stack Engineering Assessment  
**Version:** 0.9 | **Status:** PROPOSED — REVIEW ONLY / IMPLEMENTATION NOT AUTHORIZED  
**Source of truth:** `Datastride_Full Stack_Technical_Assessment.md` (§1–10)  
**Timebox:** 150 minutes (official brief), not 180 minutes. Stop at the actual examiner deadline even if incomplete.  
**Target:** Correct, demonstrable, secure product; independently reviewable engineering decisions.  
**Evidence state:** Planning only. No repository inspection, dependency installation, implementation, tests or Docker execution performed.

> Agent instruction: read the original assessment and this document in full. Independently challenge assumptions, security and concurrency design; inspect existing repository read-only if available. Return an independent plan and gaps, including exact proposed files, commands, time cost and trade-offs. Do not scaffold, install, edit, migrate, execute implementation commands or claim success until the user approves the reconciled final plan. Obtain phase approvals per user workflow; do not assume autonomous command permissions. Keep authentic AI history, not a reconstructed transcript.

## 1. Requirements and delivery gates

| ID / source | Mandatory acceptance criterion |
|---|---|
| R01 §2–3 | TypeScript; MongoDB; React + Express or Next.js; server-side access decisions; local private storage; Alice Admin, Bob Editor, Charlie Editor, David Viewer seeded with documented credentials. |
| R02 §4.1 | PDF, CSV, TXT only, <=5 MB per file; metadata persisted; authorized filename search, file type filter and counts; download and authorized delete. |
| R03 §4.2 | Direct grants/revocation; owner/editor grants view only; admin can grant edit to editors; viewer never mutates; unauthorized resources invisible including guessed IDs. |
| R04 §4.3 | Append immutable versions; show uploader, timestamp, size; old-version downloads enforce identical document ACL. |
| R05 §4.4 | Responsive login/workspace/upload/download/sharing; loading, empty, validation, errors; reload persistence. |
| R06 §5.1 | Trash, shared-user deletion tombstone, owner/admin content access, restore preserving versions/grants, permanent purge after seven days. |
| R07 §5.2 | Owner/admin creates expiring anonymous view-only links; creator revokes; active links visible; expiry/revocation enforced server-side and in an already-open viewer. |
| R08 §5.3 | Admin role management; changed role applied on next request even with existing JWT. |
| R09 §5.4 | Admin-created groups and membership; direct + group maximum grant, role-capped; removal takes effect next request. |
| R10 §5.5 | Concurrent successful version uploads both persist with distinct ordered history entries and referenced bytes; no lost update or stranded file. |
| R11 §5.6 | Single-command automated authorization matrix, IDOR, trash, link expiry/revocation, group removal, role changes; concurrent upload integration test. |
| R12 §6–7 | ARCHITECTURE.md written before/while building, all ten questions, diagram; 5–10-line threat model. |
| R13 §9 | Repository, setup, seed, environment template, demo credentials, complete actual AI history, decision notes, demo evidence and honest limitations. |

Evaluation: auth/API 30%; challenges 20%; architecture/threat model 15%; UI 10%; data 10%; AI/verification 10%; code quality 5%. Docker bonus +5 only if clean checkout starts with one documented command. Registration, password reset, SSO and cloud deployment are explicitly excluded. Audit UI, CSV analysis service, local S3 emulator are optional and deferred. No extra features substitute for R01–R13.

## 2. Stack and architecture decisions

**Recommended:** React + Vite + TypeScript; Express 5 + TypeScript; MongoDB official Node driver; Zod; Multer patched release; `jose` (JWT), Node `crypto.scrypt` with random salts and constant-time comparison (passwords), Helmet, cookie-parser, express-rate-limit; Tailwind + Lucide; Vitest + Supertest; Playwright Chromium. Prefer native fetch and React state/context; no Redux, ORM, Redis or queue broker for the assessment. Use a currently supported Node LTS compatible with installed tooling; lock exact resolved dependencies and check advisories before use. Express October 2026 security release identifies Multer 2.5.0 and body-parser 2.4.0/1.20.9 fixes; do not select known-vulnerable versions. Check installed dependency tree rather than assume a version is safe.

React + Express separates UI, routing and business rules with explicit server authorization boundaries. Next.js is valid, but not selected because SSR is unnecessary and a dedicated API is simpler to test with Supertest. MongoDB is required, not interchangeable with installed PostgreSQL/MySQL. Use one modular backend deployment, not a tightly coupled codebase or independent microservices. Service boundaries and a storage interface preserve future extraction options without network overhead. Do not add infrastructure solely for architectural appearance.

```mermaid
flowchart LR
    B[React browser] -->|same-origin API and cookies| R[Express router]
    R --> M[Request ID / CSRF / authentication / validation]
    M --> C[Controllers]
    C --> P[Central authorization policy]
    C --> S[Document / grant / group / session / link services]
    S --> P
    P --> D[(MongoDB: live identity and ACL)]
    S --> Q[Repositories]
    Q --> D
    S --> F[Private storage adapter]
    F --> L[(Local persistent files)]
    W[Startup recovery and scheduled purge] --> S
    S --> C --> B
```

Request lifecycle: parse bounded input -> verify session and load current identity/group membership -> resolve authorized document (or anonymous link scope) -> authorize specific action -> call service -> conditional repository mutation or authorized file response -> sanitized DTO/error. Authentication and role middleware are not substitutes for resource policy. File endpoints never expose storage paths. Public link routes use only their dedicated capability middleware, not a general session bypass. Build `app.ts` independently of the listen process for integration tests.

```text
SecureDocumentWorkspace/
  client/src/
    app/  components/  features/{auth,documents,sharing,trash,admin,public-view}/
    lib/api.ts  styles/  types/
  server/src/
    app.ts  server.ts  config/  db/  middleware/
    modules/{auth,users,groups,documents,links}/
      *.routes.ts  *.controller.ts  *.service.ts  *.repository.ts  *.schema.ts
    policies/document.policy.ts
    storage/{storage.interface.ts,local.storage.ts}
    jobs/{purge.ts,reconcile.ts}  errors/  seed.ts
  server/tests/{unit,integration}/
  e2e/  fixtures/  docs/
  package.json  package-lock.json  compose.yaml  Dockerfile  .dockerignore
  .env.example  .gitignore  README.md  ARCHITECTURE.md
  THREAT_MODEL.md  DECISIONS.md  KNOWN_LIMITATIONS.md
  SEMI_FINAL_ENGINEERING_PLAN.md
```

This is a proposed structure; adapt to existing repository rather than overwrite working files. Use root npm workspaces, root scripts and shared TypeScript contracts only where useful. Do not create empty layers or a controller per trivial operation.

## 3. Business rules: authoritative policy proposal

`effectiveGrant = max(directGrant, all current groupGrants)` with `none < view < edit`. Admin bypasses document grant requirement; ownership grants base access to an editor; viewer ownership after demotion provides read-only visibility (assumption). Every mutation first checks role ceiling. An editor with a shared edit grant can append a version, but cannot delete, restore, permanently purge, manage ACL or create anonymous links on another owner's document.

| Action (active unless noted) | Admin | Editor owner | Editor shared edit | Editor shared view | Viewer with visibility | No access |
|---|---|---|---|---|---|---|
| List/search/count/detail | Yes | Yes | Yes | Yes | Yes | No |
| Download/current/old version; history | Yes | Yes | Yes | Yes | Yes | No |
| Upload new document | Yes | Yes | Yes* | Yes* | No | Editor only* |
| Append version | Yes | Yes | Yes | No | No | No |
| Direct/group grant or revoke | Yes | Yes (view only grant) | No | No | No | No |
| Create/manage public links | Yes | Yes | No | No | No | No |
| Soft-delete | Yes | Yes | No | No | No | No |
| See shared trash tombstone | Yes | Yes | Yes | Yes | Yes | No |
| Read trashed files/history | Yes | Yes | No | No | Owner only after demotion | No |
| Restore/permanent purge | Yes | Yes | No | No | No | No |
| Admin user roles/groups | Yes | No | No | No | No | No |

* Upload is global role-based action creating a new owned document, independent of an existing document grant. Non-admin users without access to an existing document get identical 404 for nonexistent and inaccessible well-formed IDs. An authorized reader attempting a forbidden mutation receives 403. Trash tombstones expose only document ID/name, deletion time and deleter display name (plus state); no file/version/grant metadata or actions except owner/admin privileges. Apply current grants and membership to tombstones too: a removed group member loses visibility immediately. Do not snapshot obsolete group membership.

Assumptions to record in README and approve before build:
- `5 MB` interpreted conservatively as 5,000,000 bytes (document exact boundary; change to 5 MiB only if examiner clarifies). No limit on number of versions specified; impose no arbitrary product cap, but reject before MongoDB BSON size limit; note scaling constraint.
- Owners/admins can upload versions; editor recipients can append with effective edit. Only admin can grant edit, and direct edit to a current viewer is rejected. Mixed-role group edit is allowed from admin, with viewer members receiving view only. Owners can revoke any grant on their own active document, but cannot elevate to edit. Reject owner self-grant as redundant.
- Owner who is demoted retains ownership and read access but never mutates, including trash. Existing edit grants are not erased on role downgrade; effective rights are recalculated. Admin may change other users' roles; prevent self-demotion as a basic guard, but concurrent admins demoting one another is a documented residual risk unless stronger invariant implemented. Seed recovery is manual, not a hidden admin bypass.
- Trash freezes ACL/version mutations; restore keeps the exact stored ACL/version data. Public links are invalidated permanently on trash; restore does not resurrect previously distributed bearer links. Expiry at `deletedAt + 7*24h` in UTC; after deadline hide tombstones and deny restore/read; physical purge retries if filesystem unavailable.
- Anonymous links target the latest version at creation (explicit version ID); document ACL is irrelevant for anonymous access, but link validity, parent state and bound version are required. Owner/admin can create, current creator if still authorized or admin can revoke; owners may also revoke any link on their own document for safety. A demoted creator cannot mutate. No anonymous browsing or normal download action; browser bytes are inherently saveable. Existing bytes/screenshots cannot be recalled. Public content disappears from cooperative UI when expired/revoked; subsequent server requests fail.
- Filename is stable document display name from initial upload; new versions must be same allowed type, may have another source filename internally; latest size/updated date reflects most recent commit. No metadata editing requirement beyond versions; no arbitrary rename endpoint.
- Next-action semantics apply to new server requests, not bytes already sent/in-flight. Recheck after long upload processing before commit; resource revision CAS guards ACL/trash races. Cross-collection identity changes concurrent with an already-in-flight action are not globally serializable; document this boundary.

## 4. Data model and query design

Use UUID v4 strings (`crypto.randomUUID`) for app entity IDs; Mongo `_id` unique, no client-supplied ownership or storage paths. Store UTC BSON Date values. Project explicit public DTOs, never serialize entire stored objects. No passwords, hashes, internal paths or token hashes in API output.

| Collection | Fields / invariants | Indexes |
|---|---|---|
| `users` | `_id, username, displayName, passwordHash, role, createdAt, updatedAt` | unique normalized username |
| `sessions` | `_id (sid), userId, refreshTokenHash, expiresAt, revokedAt, createdAt`; one active refresh hash per session | TTL expiresAt (cleanup only), userId |
| `groups` | `_id, name, nameNormalized, memberIds[], createdAt, updatedAt` | unique nameNormalized; memberIds multikey |
| `documents` | `_id, ownerId, filename, filenameNormalized, type, latestSize, createdAt, updatedAt, state(active/trashed/purging), revision, latestVersionNumber, versions[], userGrants[], groupGrants[], links[], linkGeneration, deletedAt, deletedById, deletedByName, purgeAt` | state + ownerId + updatedAt; state + userGrants.userId + updatedAt; state + groupGrants.groupId + updatedAt; state + type + updatedAt; state + purgeAt; links.tokenHash (sparse multikey) |

Embedded version: `id, number, storageKey, originalFilename, size, mimeType, sha256, uploadedById, uploadedByName, createdAt`. Embedded grants: `{userId|groupId, level, grantedBy, grantedAt}`; one per target enforced via conditional update/revision. Embedded link: `{id, tokenHash, creatorId, versionId, generation, expiresAt, revokedAt, createdAt}`. No plaintext link token persisted. Hash collisions negligible; verify exact matched link element and parent state. Store bytes outside Mongo, never in web/static directories. No TTL index on embedded links, document trash dates or versions: Mongo TTL deletes entire documents and cannot clean files safely.

Use live identity and groups query each protected action (primary read preference). Authorized list filter = active (or visible unexpired trash) AND admin bypass or `ownerId = userId OR userGrants.userId = userId OR groupGrants.groupId IN groupIds`. Combine with escaped, bounded literal filename query + type filter and stable `updatedAt DESC, _id DESC` ordering. Count uses same complete predicate as results; for consistent per-response list/count use `$facet` after `$match` if practical. Pagination default 20, max 100; project summary fields only, never versions/links/grants. Trash projection separate; regular workspace includes tombstones for currently shared users, dedicated Trash for owner/admin. Count only visible rows for selected scope, never global totals. Substring search is bounded and may scan eligible rows; use indexed normalized prefix search or dedicated search index at scale, verify with `explain` rather than claim index coverage. Embed arrays for atomicity and standalone Mongo compatibility; monitor BSON growth, project history paginated and migrate to separate collections + replica-set transactions at scale. No parallel-array compound indexes.

## 5. API contract (proposed `/api/v1`)

JSON success `{data: ...}`; lists `{data: [...], pagination:{page,limit,total}}`; errors `{error:{code,message,fieldErrors?,requestId}}`. File responses are binary, not JSON. Strict schema validation, unknown fields rejected, UUIDs validated, no Mongo operators or client-built filters. Standard 400 invalid input, 401 unauthenticated, 403 forbidden visible action, 404 invisible/missing, 409 state conflict, 410 expired/revoked public link, 413 oversized file, 415 unsupported file, 429 throttled, 503 transient dependency failure. Do not leak stack traces or database errors.

| Method + route | Purpose / input | Gate / success |
|---|---|---|
| POST `/auth/login` | username, password | public + CSRF/origin/rate limit; 200 cookies + user |
| POST `/auth/refresh` | refresh cookie | atomic rotation; 200 cookies |
| POST `/auth/logout` | current session cookie | revoke session + clear cookies; 204 |
| GET `/auth/me` | — | fresh user + capabilities; 200 |
| GET `/documents` | q,type,scope=workspace/trash,page,limit | scoped rows + count, 200 |
| POST `/documents` | multipart `file` | admin/editor; 201 |
| GET `/documents/:id` | — | policy and safe state-specific DTO; 200 |
| GET `/documents/:id/versions` | page,limit | document read + trash rule; 200 |
| POST `/documents/:id/versions` | multipart `file` | append policy; 201 |
| GET `/documents/:id/versions/:vid/download` | — | same document read policy and bound version; 200 |
| DELETE `/documents/:id` | — | owner/admin soft delete; 204 |
| POST `/documents/:id/restore` | — | owner/admin before deadline; 200 |
| DELETE `/documents/:id/permanent` | — | owner/admin trash only; 204 on completed purge, 202 if retry pending |
| GET `/documents/:id/grants` | — | owner/admin active; 200 |
| PUT `/documents/:id/grants/:kind/:targetId` | level=view/edit; kind=user/group | owner/admin plus role ceiling; 200 |
| DELETE same grant URL | — | owner/admin; 204 |
| GET `/share-targets` | bounded q,kind | authenticated admin/editor; minimal displayName/ID/role or group name; 200 |
| GET `/documents/:id/links` | — | owner/admin active; metadata only; 200 |
| POST `/documents/:id/links` | durationMinutes=15/60/1440 (demo options) | owner/admin; 201 includes link URL once |
| DELETE `/documents/:id/links/:linkId` | — | authorized link manager; 204 |
| POST `/public/resolve` | token in JSON | public scoped metadata, expiry/server time; 200/404/410 |
| POST `/public/content` | token in JSON | public scoped content; 200/404/410 |
| GET `/admin/users` | page,limit | admin; sanitized DTO; 200 |
| PATCH `/admin/users/:id/role` | role | admin; 200 |
| GET/POST `/admin/groups` | list / name | admin; 200/201 |
| PUT/DELETE `/admin/groups/:id/members/:userId` | — | admin; atomic addToSet/pull; 204 |
| GET `/health/live`, `/health/ready` | — | no sensitive config; 200/503 |

Keep route registration deny-by-default: explicitly mount public endpoints first; session middleware for remaining business routes, role gates for admin routes, policy service for every document action including historical downloads and ACL endpoints. Server computes UI capabilities from same policy. Route inventory test should fail for unprotected new routes. For sharing directory, do not expose emails/passwords/membership details; non-admin needs only minimal targets. Use `Cache-Control: no-store` for sensitive API/content. Content-Disposition attachment for authenticated downloads, sanitized filename, correct MIME and nosniff. No static route pointing to storage.

## 6. Security and session design

- Seed four demo accounts idempotently, preserving changes on restart; never reset existing roles/passwords automatically. Clearly label demo passwords as public fixtures only; real secrets not committed. Use scrypt with random salt and constant-time verification, reasonable input bound, generic login failure. Limit attempts by IP + normalized username; bound request size and multipart parts; avoid user enumeration. Use Helmet and narrowly configured CSP (allow blob frame only for public PDF viewer); no raw HTML rendering.
- Access JWT (10–15 minutes) contains sub, sid, token type, iss/aud/iat/exp; no authoritative role or groups. Verify signature, allowed alg, issuer/audience and expiry; read live unrevoked session and user, then groups per protected request. Refresh JWT (7 days absolute session lifetime), distinct key/audience/type, random jti; persist SHA-256 token hash only. CAS rotation matches sid + current hash + expiry + not revoked. Issue fresh access token only after successful rotation. Old hash rejected; do not revoke winning refresh on ordinary concurrent stale retry. Document no full stolen-token family replay detection; logout revokes session, making existing access JWT invalid on next action.
- Browser never sees JWT values in JSON or localStorage. Host-only HttpOnly cookies, SameSite=Lax, access path `/api/v1`, refresh path `/api/v1/auth`; clear exact names/paths. Local HTTP loopback only Secure=false; preview/prod HTTPS Secure=true, no wildcard domain. Same-origin UI/API via Vite proxy locally, static production client served by Express or reverse proxy; no broad CORS. Configure trusted proxy hop only when known. Production startup fails if missing keys or unsafe config. Session absolute expiry is checked on every request; Mongo TTL is asynchronous cleanup only.
- CSRF for every cookie-authenticated mutation including login/refresh/logout and multipart: verify exact allowed Origin, reject absent/foreign Origin for browser mutation endpoints, require custom `X-CSRF-Protection: 1` header (not a secret; relies on same-origin/CORS preflight and no permissive CORS). No side effects in GET. Public content POST also accepts only same-origin JSON/header; anonymous capability itself grants no ambient authority. Test cross-origin simple form and preflight. No auth cookies in public token resolution logic.
- Client single-flight refresh on access expiration, retry at most once (only after server auth rejection before processing body); no infinite loops or retrying ambiguous uploads. Cross-tab stale refresh loser must recheck `/auth/me` with current cookie before showing login; losing request never clears winning cookies. Network failures distinguish from auth failure. On role/group denial refetch current capabilities, invalidate stale document state. Server remains authoritative; UI polling not required for immediate next-action auth.
- File validation before commit: authenticate/authorize before parser; one file, bounded parts/fields/size, private staging. Reject traversal, NUL, path separators, Windows colon/ADS, unsupported extension/mismatched MIME, malformed text UTF-8 or obvious binary/NUL. PDF signature `%PDF-` plus plausible EOF marker is basic format screening, not malware proof. CSV/TXT strict UTF-8; CSV content can be one-column and cannot be fully distinguished from TXT by bytes; extension/content rules documented. No parsing untrusted formulas or HTML; render text via React escaping; PDF native viewer sandbox where compatible, document limits. Use UUID keys, safe resolved path under private root, exclusive create, no symlinks/untrusted directories. Stream bounded file reads/downloads; client filename is display-only. Reject 0-byte if documented (recommended). Handle interrupted multipart/ENOSPC and remove abandoned staging safely. Limit concurrent upload requests per process to bound resources (e.g., 4), release on completion/error; no unbounded buffers.
- Request IDs, structured events for errors/denials/purge/commit with duration and safe IDs only. Never log passwords, cookies, auth headers, token values, full anonymous URLs, file content. Rate limit login, refresh, anonymous resolution/content and uploads; in-memory limits acceptable for one process, not globally effective after scaling. Include server timeout and graceful shutdown; stop scheduled jobs, await active operations within deadline, close Mongo.

## 7. Challenge execution details

### 7.1 Concurrent version commit and file lifecycle

Avoid read-modify-save of complete version arrays; it can lose concurrent entries. Avoid filesystem writes after metadata commit (broken reference). Use same-volume private staging + atomic rename, immutable storageKey, then atomic document CAS with `$push`/`$inc` and `$set` (acknowledged journaled write where supported). `revision` increments for all document state/ACL/link/version changes. Never use process mutex as correctness mechanism for version ordering.

1. Authenticate and preliminary authorize. Stage and validate a unique upload ID; hash bytes. Move complete file to final UUID path on same filesystem; close file and sync file contents before rename if practical. Storage key is immutable; process never overwrites existing file.
2. Re-read current session/user/groups/document and policy. Determine next version = `latestVersionNumber + 1`. CAS filter `_id, state=active, revision=observedRevision, versions.id != uploadId`; update atomically appends version, increments revision/latestVersionNumber and sets latestSize/updatedAt. For creation insert a new owned document with version 1. No external reference visible until DB commit.
3. On conflict, reread and reauthorize; retry bounded (e.g., 8) with short jitter, reuse same staged final bytes and uploadId. Both overlapping uploads to unchanged-authority doc must eventually succeed in the two-request acceptance test. On role/ACL/trash change deny appropriately; do not resurrect. Sort history by version number, not wall-clock upload arrival.
4. Definite pre-commit failure: delete only own unpublished file once known unreferenced. Ambiguous Mongo timeout: do not blindly unlink or retry with new ID; query by doc ID/version ID when DB reachable. If outcome cannot be confirmed return 503 with requestId, leave file for reconciliation; no false success. A duplicate client submission is a new version unless a separate idempotency key is implemented; document limitation. Crash after commit before response may leave successful version; reconcile via history.
5. Startup recovery before ready/listen: with one server process only, clean staging and scan final files against all version references including purging docs. Delete only confirmed unreferenced files after successful DB reads; fail closed on DB error. Runtime cleanup only for proven failures; uncertain files remain private until next recovery. Detect missing referenced files, log/report and fail downloads safely; no silent success. No concurrent orphan scanner racing with in-flight uploads. Power-loss atomicity across DB/filesystem is not guaranteed; record this boundary. For production use durable upload intent/outbox, shared object storage and reconciliation leases.

### 7.2 Trash / restore / permanent purge

Soft delete CAS sets `trashed`, deletion actor/time, `purgeAt`, increments revision and `linkGeneration`; retains file bytes, versions and grants. Shared readers see tombstone only. Owner/admin can view trash content, except demoted owner is read-only. Restore CAS requires trashed and `purgeAt > now`; clears deletion fields and sets active, increments revision; no modifications to versions/grants and no public-link resurrection.

Purge job runs at startup and every ~60s, uses single-flight guard. For due or explicitly requested trash, CAS `trashed -> purging` (revision increment) wins against restore; purging documents invisible to all. Persist purging state before removing files. Delete each version file idempotently (ENOENT treated as already removed); remove document metadata only when all removals succeeded; embedded grants/links removed together. Retain failed purge record for retry, do not restore partially purged doc. On Windows open file handle may delay deletion; retry rather than discard metadata. No TTL deletion of document record. Stop/clear timer on shutdown. Expiry enforcement is server time even if worker is delayed. Test injected clock, restore-vs-purge, partial unlink failure and restart retry.

### 7.3 Anonymous temporary links

Generate 32 random bytes base64url; store hash only. URL `/share#<token>` keeps token out of ordinary request paths/referrer; public SPA reads fragment and can keep in memory (refresh can reread fragment); no analytics, no third-party assets. Public `resolve` and `content` check hash, generation, revokedAt, current server time `< expiresAt`, active document and matching bound version every call. Return generic 404 for unknown token, 410 for known invalid/expired links. Link metadata list omits token/hash and shows active status. Copy URL on creation only; generate another if lost. Creator/current owner/admin can revoke by link ID (policy above); increment revision. Avoid token-bearing logs.

Client fetches content as bounded blob, renders PDF via blob frame and text/CSV as escaped text; no public normal download controls. Use server-relative expiry timeout + periodic status check (e.g., 3s), recheck on visibility/focus and on browser back; abort pending fetch, remove viewer, revoke object URL, clear text state at expiry/revocation or definitive invalid status. Fail closed on repeated network/check failure (prefer first failed check); clear timers/fetches on unmount/token changes, prevent stale response restoring expired data. Never rely on client timer to authorize. Native PDF viewer may still expose save/print; bytes delivered cannot be revoked; disclose this view-only limitation. Already-open UI expiry demonstrated with injected server clock in automated test (no production test clock endpoint); for demo use a documented short-duration configuration only in demo environment, or create real 15-minute link early enough. Do not expose a public clock override. Keep normal duration options 15/60/1440.

## 8. Product UI scope

One workspace with sidebar (Documents, Trash, Admin Users/Groups when allowed), search/type controls, responsive table -> mobile cards, file badges, row actions, upload dialog, detail/history drawer, grant editor with user/group selector and permission choices, link manager, admin role/membership controls, anonymous viewer route. Show deletion tombstone clearly without leaking additional metadata. Clean neutral palette with one accent; light/dark/system preference in localStorage (non-sensitive only), accessible contrast, focus, labels, keyboard navigation, clear destructive confirmation. Prefer simple components over a large UI library. Use loading skeletons, empty filtered results vs no docs, inline errors, pending states and success feedback. Disable duplicate submit, avoid optimistic permission changes; refetch after mutation. Debounce search ~250ms, abort stale reads and protect against response ordering. Reset pagination on filter change. Handle expired session and 403/404 by clearing inaccessible cached state; never persist protected file bytes or data in browser storage. Do not add dashboard charts or animations unrelated to required flows.

## 9. Verification strategy (no results yet)

**Release gate:** `npm run test:auth` must run policy + real Mongo integration matrix using isolated test database and temporary storage; never production data. `npm test` runs full unit/integration; `npm run test:e2e` runs Chromium; root `npm run verify` runs typecheck/build/test/E2E as configured. Use injected clock/storage failure seam, not test-only HTTP bypass. Start integration with dedicated Mongo URI, verify DB name test suffix, reset only that DB. Run matrix serially except explicit concurrency scenario. Use Supertest agents with separate cookies per persona and correct CSRF headers. Test actual bytes SHA-256, not only status. Playwright separate browser contexts, avoid fixed sleeps; auto-wait and deterministic fixtures.

| Suite | Required checks |
|---|---|
| Policy unit | Every row/column of §3 matrix, none/view/edit + owner/admin, viewer ceiling, group/direct max, trash state and expiry, link generation, malformed input. |
| Auth/session integration | Four logins; invalid login; tampered/expired/wrong-token-type JWT; rotation/reuse/concurrent refresh; logout invalidates existing access; unauthenticated routes; CSRF, throttling, secure cookie config; no role claims trusted. |
| Document/IDOR integration | Bob vs Charlie private docs; David cannot mutate even if group edit; admin oversight; direct guessed document/version/grant/link IDs; mismatched parent version; list/search/count non-disclosure; file type/size exact boundaries; path traversal, malformed multipart, wrong MIME, unsafe filenames; authorized earlier downloads. |
| Sharing/group integration | Owner edit-grant rejected; admin edit to editor succeeds; viewer direct edit denied; group edit capped for viewer; direct/group max; membership removal with existing session; remove direct grant while group remains and vice versa; downgrade/upgrade with old cookie and owner demotion. |
| Trash/purge integration | Shared tombstone only; owner/admin read and restore; denied shared restore/permanent delete; exact preserved versions/grants; no link resurrection; due cleanup at 7 days; partial delete/retry and restore/purge race. |
| Link integration | Valid token/no login; unknown, expired, revoked, wrong generation, trashed doc; no API privilege escalation; no cached responses; bound-version behavior; creator revoke rights; expiry checked on every request. |
| Upload concurrency | Two authorized editors upload distinct bytes concurrently using a test barrier before CAS; both 201; unique contiguous numbers, exact history, downloadable hashes, no unreferenced files. Test denied CAS after ACL/trash change, simulated write failure and startup reconciliation. |
| Playwright | Login each persona; upload/search/filter/download/history; grant/group and role changes; denied action; trash/restore; link expiry while open; refresh persistence; mobile layout and keyboard access smoke. |
| Infrastructure | Clean build, seed idempotence, restart preserves data/files; one-command Compose readiness; inspect no tracked secrets, `npm audit` results triaged, no public storage exposure. |

Record exact commands, exit codes, counts, failing/skipped tests, screenshots and observed behavior. Separate PASS / FAIL / NOT RUN / BLOCKED; no invented coverage or runtime claims. If browser install or Docker fails, record exact blocker and retain API evidence. Authorization tests are mandatory, Playwright is additional verification; don't spend all time on browser setup at expense of matrix.

## 10. Deadline-driven execution (150 minutes maximum)

Clock starts per examiner. Recalculate remaining minutes before each phase; all approvals consume wall-clock time. If actual remaining is less, shrink scope/polish, not server authorization or truthful evidence. Review gates can be short; no implementation without approval.

| Elapsed | Minutes | Work / owner approval gate |
|---|---:|---|
| 0–8 | 8 | Read brief, independent agent critique, reconcile final plan, inspect toolchain; user approves. Draft ARCHITECTURE and threat model before code. |
| 8–25 | 17 | Scaffold, config, Mongo indexes, private storage setup, seed, auth/session/CSRF/error middleware, initial auth tests. Gate: four logins, viewer role denial, no secrets. |
| 25–51 | 26 | Central policy, ACL-scoped list/count, uploads/downloads, version CAS, safe storage cleanup, core policy/IDOR tests. Gate: concurrent append and private reads verified. |
| 51–75 | 24 | Grants/groups/admin roles, immediate checks, trash tombstones/restore/purge job and integration tests. Gate: group removal, role downgrade, restore/purge behavior. |
| 75–93 | 18 | Temporary links, active list/revoke, server expiry + public UI timer, tests. Gate: anonymous access constrained and expires while open. |
| 93–116 | 23 | Finish functional workspace/login/admin/share/trash UI, loading/empty/error, responsive/theme. Gate: end-to-end required workflows manually usable. |
| 116–135 | 19 | Full authorization suite, concurrency/failure regressions, Playwright Chromium smoke, fix P0/P1 only. Docker bonus if core green (prepare minimal Dockerfiles earlier if no cost). |
| 135–150 | 15 | Final typecheck/build, Compose clean-start smoke if attempted, README/architecture/threat/decision/limitations completion, capture demo and complete AI history, commit/push/submit manually per rules. Hard stop. |

Timebox is aggressive, particularly for complete challenge tests plus refresh rotation and E2E. Generate coherent vertical slices with tests during each phase; do not postpone all testing to minute 116. If coding agent can safely work on independent UI and API files in parallel, use a stable agreed contract and avoid concurrent edits to policy/shared files. Only after explicit permission. At minute 116 stop extras. Reserve final 15 minutes for delivery; never trade them for cosmetic work. Docker, optional UI audit log, CSV service, S3 emulator, production cloud and broad cross-browser coverage are first to defer. If mandatory feature fails, prioritize fixes by auth leak > data loss > broken core flow; honestly submit missing features instead of hiding them.

## 11. Manual setup and operational contract (planned commands, not executed)

Run from project root in PowerShell after approval. Inspect existing files first; do not overwrite unrelated work. These are proposed root scripts the implementation must actually create, not existing commands assumed to work.

```powershell
node --version
npm --version
git --version
git status --short
docker version
docker compose version
# After approved scaffold + lockfile exist:
npm ci
Copy-Item .env.example .env
# Fill local-only keys and Mongo URI in .env; do not print/share secrets.
# Option A: local Mongo already running; use loopback URI.
# Option B: implement compose.dev.yaml with loopback-only Mongo host mapping:
docker compose -f compose.dev.yaml up -d mongo
npm run db:seed
npm run dev
# Planned local URLs: http://localhost:5173 (UI), :3001 (API via proxy)
npm run typecheck
npm run build
npm run test:auth
npm test
npx playwright install chromium
npm run test:e2e
npm run verify
```

Use one hostname consistently (`localhost`, not mixing `127.0.0.1` browser origins). Proposed env template: `APP_ENV=local`, `PORT=3001`, `APP_ORIGIN=http://localhost:5173`, `MONGODB_URI=mongodb://127.0.0.1:27017/secure_document_workspace`, `MONGODB_TEST_URI` pointing to isolated DB, `UPLOAD_ROOT=./var/private`, blank `JWT_ACCESS_SECRET`, blank `JWT_REFRESH_SECRET`, `COOKIE_SECURE=false`, `TRUST_PROXY=0`, `DEMO_SEED=true` local only. Generate two independent cryptographically random >=32-byte secrets locally, store in ignored .env; no output in shared AI history. Ensure Mongo local is loopback-only with no publicly exposed port. Preview/prod require HTTPS, actual app origin, secure cookies, secret injection, restricted DB credentials and demo seed disabled unless isolated demo. Use `.gitignore` for env, files, logs, test artifacts with sensitive content, node_modules; preserve `.env.example`.

**Docker bonus contract:** `docker compose up --build` from clean checkout, no preceding manual seed/env copy. Multi-stage build installs lockfile, compiles both apps, serves client+API same-origin; private Mongo internal network, health check, dependency readiness and retry; expose app loopback (e.g. `127.0.0.1:8080:3001`), no Mongo host port. Named volumes for Mongo and private storage; non-root app where volume permissions permit; initialize ownership safely, no broad chmod. Entry point validates config, idempotent seed before ready, recovery/purge before traffic. For standalone local demo only, generate strong random JWT keys at runtime if absent (restart invalidates old sessions; docs disclose); no embedded secrets or key literals. Demo login fixture passwords in README are intentionally public, not real secrets. Production requires external secrets. Verify `docker compose config`, clean checkout startup, health, all four logins, upload, restart persistence; avoid `down -v` on real data. Docker files are not proof until actual execution passes.

## 12. Architecture submission and production reasoning

Create `ARCHITECTURE.md` before/while building, 2–3 pages target, diagram + own explanation covering all ten questions in brief: (1) diagram/request lifecycle (§2), (2) data model/index/query scale (§4), (3) centralized policy/route coverage (§3/5/6), (4) public link lifecycle and limits (§7.3), (5) deletion/restore/purge (§7.2), (6) live session/role/group checks (§6), (7) failure handling and concurrent uploads (§7.1), (8) AWS approach, (9) multi-instance changes, (10) deliberate omissions. Update it to actual implementation, not aspirational plan.

AWS design only: ALB/HTTPS + ECS/Fargate private tasks, private S3 objects with SSE-KMS and least-privilege IAM; managed MongoDB Atlas in appropriate private connectivity (not assume DocumentDB feature parity), Secrets Manager for credentials, CI build immutable image/ECR, health-based rolling deploy, CloudWatch metrics/logs/alarms, backup/restore verification. Authorize each private download server-side; proxy sensitive/temporary content to preserve per-request revocation, or use very short-lived presigned URLs for normal downloads with documented revocation lag. Private object storage does not enforce per-user application ACL by itself. Keep malware quarantine/scanning and lifecycle/outbox reconciliation as next steps.

Multi-instance limits: local filesystem differs per instance -> shared object storage; startup orphan scan unsafe alongside another writer -> durable upload-intent state and lease/reconciliation worker; purge scheduler duplicate -> distributed job claim with lease/fencing and idempotency; in-memory rate limits -> shared atomic rate limiter (Redis/gateway); ephemeral keys -> shared managed keys; live sessions/groups -> primary/shared consistent storage, no stale ACL cache; atomic CAS remains valid across instances, but cross-collection strict revocation-at-commit may require transactions/version fences. Session cookies stay same-origin, no sticky sessions required with shared keys/data. Embedded document growth -> migrate to normalized versions/grants and transactions. Observability: denied rates, p95 latency, upload/CAS conflicts, orphan counts, storage utilization, purge lag and error rates.

Suggested threat note (adapt to actual verified work; 8 lines):
1. Guessed UUID/IDOR: server resource policy and scoped lists/counts; no reliance on unguessable IDs.
2. Privilege escalation/stale JWT: live role/group reads, role ceiling, guarded mutations.
3. Token theft/session fixation/CSRF: signed short-lived tokens, hashed rotation, HttpOnly cookies, origin/header checks.
4. Traversal/malformed uploads/DoS: generated paths, bounded validation, rate/concurrency limits.
5. Link leakage/replay: high-entropy hashed capability, no token logs, revocation/expiry, no anonymous browsing.
6. Concurrent writes/partial failures: CAS and immutable files; retryable purge/reconciliation.
7. XSS/content risk: escaped text/CSP/nosniff; PDF signatures are not malware scans; no AV in timebox.
8. Residual: delivered bytes can be copied, no DLP, distributed enforcement/disaster recovery not built locally.

## 13. Submission evidence and independent review gate

README: actual setup/seed commands, four demo credentials, role matrix summary, all assumptions, environment template, test commands, Docker command if verified, demo flow. DECISIONS: actual key choices, alternatives rejected, agent suggestions corrected/rejected with reason, verification commands/outcomes. KNOWN_LIMITATIONS: actual missing features, bugs, unrun tests, residual risks; distinguish designed vs implemented vs verified. Demo: record four user roles or screenshots of private list/search restriction, upload/history, sharing/group change, trash tombstone and restore, temporary link before and after expiry; capture actual browser output. Use safe fixture content only. Submit repository and genuine complete relevant AI conversation history (every relevant prompt, response, correction/debug exchange; redact secrets/unrelated content as instructed). Do not fabricate a shorter conversation or hide unsuccessful tests. Review public repo and shared links for secrets before submission. Do not auto-push or submit unless explicitly authorized.

**Independent agent response required before approval:**
1. Confirm or challenge R01–R13 and §3 assumptions with source references. Identify every contradictory requirement or unimplemented path.
2. Evaluate CAS + file lifecycle, purge/restore race, immediate role/group changes, public link lifecycle and cookie/CSRF safety; propose simpler equivalent changes if needed.
3. Confirm existing repo/tool versions and remaining wall-clock time without changes. Report exact phase/file/test mapping, proposed commands and dependency risks. Do not claim installed or tested until verified.
4. Identify must-fix P0 (security/data loss), P1 (mandatory workflow), P2 (quality/bonus) and estimate realistic scope. Produce final plan for user approval; do not implement yet.

**Current gate: AWAITING INDEPENDENT REVIEW AND USER APPROVAL.** All requirements and checks are proposed, not completed. No actual implementation/test evidence exists in this planning session.

## 14. Technical references (research, not proof of implementation)

- MongoDB atomicity: https://www.mongodb.com/docs/manual/core/write-operations-atomicity/ — atomic single-document conditional updates.
- MongoDB embedding: https://www.mongodb.com/docs/v8.0/data-modeling/embedding/ — embedding trade-offs and BSON size limit.
- Express security: https://expressjs.com/en/advanced/best-practice-security/ — middleware and deployment security.
- Express October 2026 security release: https://expressjs.com/en/blog/2026-10-31-security-releases/ — multipart/body parser advisory; check newer releases at install time.
- OWASP uploads: https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html — defense in depth for private storage and untrusted files.
- OWASP sessions: https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html — cookie/session controls.
- OWASP CSRF: https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html — origin/custom header and CSRF controls.
- Playwright API testing: https://playwright.dev/docs/api-testing — browser/API verification patterns.

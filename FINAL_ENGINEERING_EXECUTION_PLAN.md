# FINAL_ENGINEERING_EXECUTION_PLAN.md

**Project** — Secure Document Workspace  
**Assessment** — Datastride Analytics Full Stack Technical Assessment  
**Version** — 1.1 · Frozen  
**Status** — PHASES 0–6 COMPLETE AND VERIFIED · PHASE 7 DOCS DONE (AI history export pending)  
**Implementation** — Phases 0–2 implemented (2026-12-12)  
**Application verification** — Phase 0–2 gates PASS; see `evidence/verification/VERIFICATION_LOG.md`

## 1. Executive assessment

The authoritative requirements are in `Datastride_Full Stack_Technical_Assessment.md` §§1–10. Both it and `SEMI_FINAL_ENGINEERING_PLAN.md` were reviewed in full. Preserve both source documents unchanged. This approved plan incorporates the independent engineering review and all ten targeted corrections. It controls execution wherever the earlier proposal differs. Record approved changes separately. The assessment takes precedence.

Use React, Express, TypeScript, MongoDB and private local files. Prioritize server-side authorization, immutable versions, recoverable storage operations, live role and group decisions, and demonstrable challenge features. Write the architecture during development and preserve genuine evidence throughout.

Approval freezes the design. Application work requires separate authorization. No source, dependencies, database records or infrastructure were created or changed to prepare this plan.

## 2. Verified environment and feasibility

### 2.1 Workspace inspection

| Component | Finding at review |
|---|---|
| Project root | `D:\implemented projects\assessment\SecureDocumentWorkspace` |
| Assessment / semi-final plan | Present, 10,881 / 45,697 bytes, both untracked |
| Git | 2.55.0.windows.5, `main` tracking `origin/main`, commit `863613c` |
| Existing README | Project title only |
| Environment before documentation | No application source, package manifest, lockfile, application schema, env configuration, tests or project agent instructions |
| OS | 64-bit Windows |
| Default Node.js | 20.19.4, npm launcher failed with EPERM |
| Alternative Node.js / npm | 22.19.0 / 10.9.3, version commands succeeded |
| Docker CLI / Compose | 29.8.2 / v5.5.1, sandbox denied engine access |
| MongoDB | Host reports Docker MongoDB 8.0 in `sdw-mongodb` with volume `sdw_mongodb_data`. Agent verified TCP and driver pings on loopback port 27017. |
| Browser tooling | Chromium, Firefox and WebKit cache directories observed, compatibility untested |

### 2.2 Immediate environment blockers

**Node and npm.** The default installation resolves through an NVM symbolic link and encountered a user-directory permission error. The process-local PATH change in §14.1 worked. Check package compatibility before accepting the lockfile. Prefer a patched LTS runtime for production. [Node release schedule](https://nodejs.org/en/about/previous-releases)

**MongoDB.** Host verification is complete. Both §14.4 endpoints are reachable from the sandbox. Docker management access remains restricted. No MongoDB recovery or reinstall is needed. Reuse an operational Docker MongoDB instance if suitable, then an existing native instance, then an isolated Community Server installation. Preserve all existing files, containers and volumes. Require a real MongoDB ping from the intended runtime. No substitute database.

**Dependencies.** Registry access, resolution, build compatibility and browser operation remain unverified. Installation requires implementation authorization.

### 2.3 Timebox

The official duration is **150 minutes**. The examiner's actual start and stop times have not been supplied. Record the official stop with date and time zone before implementation. If only an official start is supplied, add 150 minutes. Never infer the deadline from filesystem timestamps or restart the clock after approval. Apply §§15–16 at each phase.

## 3. Independent review of the semi-final plan

### 3.1 Findings and required corrections

| Priority | Failure path | Approved decision |
|---|---|---|
| P0 | Refresh rotation adds conflicting browser retries despite live identity reads | Opaque database-backed sessions |
| P0 | An uncertain write or late writer can race orphan deletion | Durable reservations, atomic writer registration and cancellation, exclusive recovery, conditional publication |
| P0 | A restored document can accept a pre-deletion upload | Bind admission and publication to the original lifecycle generation |
| P0 | A private document leaks through search, counts or nested resources | Shared visibility predicates and central action policy |
| P0 | Permission changes while bytes arrive | Reload session, user, groups and document before publication |
| P0 | Demoted owner bypasses viewer restrictions | Ownership grants visibility, current role caps mutations |
| P0 | Late public content restores an expired viewer | Abort, invalidate request generations and destroy rendered content |
| P0 | Development or production static serving exposes private material | Explicit client roots, private-path exclusions and direct URL tests |
| P1 | Sequential uploads appear to prove concurrency | Force identical initial publication revisions and observe conflict recovery |
| P1 | Embedded metadata grows without bound | Enforce BSON headroom and document future normalization |
| P1 | Reciprocal demotions leave no admin | Serialize changes and reauthorize the acting admin inside the operation |
| P1 | Browser CSP or Blob lifetime breaks PDF rendering | Verify actual Chromium rendering and teardown |
| P1 | Platform-dependent CSV MIME values reject valid input | Validate decoded extension and bytes using the binary request contract |
| P1 | Excess boilerplate consumes the timebox | Compact feature modules with central policy and storage boundaries |
| P2 | Themes, extensive browser automation or Docker delay required behavior | Responsive CSS, API coverage first, optional work only after mandatory gates |

### 3.2 Retained decisions

Keep the official MongoDB driver, private immutable files, conditional revisions, live permissions, recoverable purge, version-bound hashed links, server expiry with browser cleanup, authorization matrix and honest submission evidence.

### 3.3 Requirements coverage

| Assessment | Required implementation and acceptance gate |
|---|---|
| §2 | TypeScript, React, Express, real MongoDB and local storage start successfully |
| §3 | Four seeded users authenticate and obey current roles |
| §4.1 | PDF, CSV and TXT validation, metadata, download, deletion, search and type filtering pass |
| §4.2 | Direct and group sharing, revocation and non-disclosure pass |
| §4.3 | Immutable history, uploader, date, size and earlier downloads verified |
| §4.4 | Responsive workspace, feedback and refresh persistence verified |
| §5.1 | Tombstones, exact restoration, permanent and automatic deletion tested |
| §5.2 | Anonymous link creation, use, listing, revocation and already-open expiry demonstrated |
| §5.3 | Existing-session role change applies on next action |
| §5.4 | Combined grants and immediate membership removal verified |
| §5.5 | Both overlapping versions retained with correct bytes and no abandoned files |
| §5.6 | `npm run test:auth` runs the authorization matrix in one command |
| §6 | Architecture with diagram and all ten answers written before or during development |
| §7 | Five to ten threat-model lines match actual safeguards |
| §9 | Repository, setup, credentials, decisions, complete AI history, demo and limitations reviewed |
| §§8, 10 | Optional Docker bonus only after mandatory gates and a clean-checkout proof |

Evaluation weights are authorization/API 30%, challenges 20%, architecture/threat model 15%, usability 10%, data design 10%, AI/verification 10%, quality/error handling 5%. Docker can earn up to five additional points. Registration, password reset, SSO and cloud deployment are outside scope.

## 4. Final architecture

### 4.1 Technology selection

| Concern | Selection |
|---|---|
| Frontend | React + Vite + TypeScript, native fetch and React state |
| Backend | Express 5 + TypeScript |
| Database | Standalone MongoDB Community, official Node driver |
| Validation | Zod |
| Authentication | Opaque cookie sessions in MongoDB, Node `crypto.scrypt` passwords |
| File handling | Node filesystem APIs, bounded binary request bodies |
| Security | Helmet, cookie-parser, express-rate-limit |
| Presentation | Responsive CSS, Lucide React |
| Testing | Vitest + Supertest, targeted Playwright when available, mandatory manual evidence |
| Packaging | Single root npm project and lockfile |

Exclude JWT rotation, Redux, ORM layers, Redis, external storage, independent microservices and UI frameworks from the initial implementation.

### 4.2 System diagram

```mermaid
flowchart TD
    B[React workspace] --> API[Express API]
    V[Anonymous viewer] --> PUBLIC[Public link endpoints]
    API --> SEC[Session and request security]
    SEC --> ID[Live identity and groups]
    ID --> POLICY[Central authorization policy]
    POLICY --> DOC[Document service]
    POLICY --> ADMIN[Administration service]
    POLICY --> SHARE[Sharing service]
    PUBLIC --> LINK[Link validation service]
    DOC --> DB[(MongoDB)]
    ADMIN --> DB
    SHARE --> DB
    LINK --> DB
    DOC --> STORAGE[Private file storage]
    LINK --> STORAGE
    STORAGE --> FS[(Local filesystem)]
    JOB[Recovery and purge worker] --> DB
    JOB --> STORAGE
```

### 4.3 Deployment model and static isolation

Use one API process, one MongoDB server and one private filesystem. Acquire exclusive process ownership as specified in §9.4. Vite proxies `/api` to Express in development. Express serves the compiled React client in the production-style local build. Protected bytes travel only through authorized file handlers.

- Set Vite root to `client/`, disable `publicDir`, enable strict filesystem access and explicitly allow only the client, shared contracts and required dependency paths. Never allow the entire workspace. Preserve default sensitive-file denials when adding exclusions for `var/`, configured private storage, env files, transcripts, evidence, server sources and Git metadata. Never import or copy them into the client or expose secrets through client env variables.
- Serve only the resolved built client directory through Express. Deny dotfiles, restrict SPA fallbacks to UI routes and keep API errors outside the fallback. Never mount repository, private or transcript directories. Keep exports outside served roots. Reject overlapping resolved paths and symlink/junction aliases into protected locations.
- Test both servers for direct, encoded, absolute, traversal, alias and Vite `/@fs/` requests with harmless sentinel files. Check built assets for leaks. Fail the gate if private bytes are returned. [Vite filesystem controls](https://vite.dev/config/server-options.html#server-fs-deny)

Multi-instance operation requires the production changes in §18.

## 5. Proposed project structure

```text
SecureDocumentWorkspace/
├── AGENTS.md
├── Datastride_Full Stack_Technical_Assessment.md
├── SEMI_FINAL_ENGINEERING_PLAN.md
├── FINAL_ENGINEERING_EXECUTION_PLAN.md
├── README.md
├── ARCHITECTURE.md
├── THREAT_MODEL.md
├── DECISIONS.md
├── KNOWN_LIMITATIONS.md
├── .env.example
├── .gitignore
├── package.json
├── package-lock.json
├── tsconfig.json
├── tsconfig.server.json
├── vite.config.ts
├── vitest.config.ts
├── client/
│   ├── index.html
│   └── src/
│       ├── main.tsx
│       ├── App.tsx
│       ├── api.ts
│       ├── styles.css
│       ├── components/
│       │   ├── DocumentList.tsx
│       │   ├── UploadDialog.tsx
│       │   ├── DocumentDetails.tsx
│       │   ├── SharingDialog.tsx
│       │   └── ConfirmDialog.tsx
│       └── pages/
│           ├── Login.tsx
│           ├── Workspace.tsx
│           ├── Administration.tsx
│           └── PublicViewer.tsx
├── shared/
│   └── contracts.ts
├── server/
│   └── src/
│       ├── app.ts
│       ├── server.ts
│       ├── config.ts
│       ├── db.ts
│       ├── models.ts
│       ├── seed.ts
│       ├── security.ts
│       ├── policy.ts
│       ├── storage.ts
│       ├── lifecycle.ts
│       ├── errors.ts
│       ├── services/
│       │   ├── documents.ts
│       │   ├── sharing.ts
│       │   ├── links.ts
│       │   └── administration.ts
│       └── routes/
│           ├── auth.ts
│           ├── documents.ts
│           ├── sharing.ts
│           ├── links.ts
│           └── administration.ts
├── tests/
│   ├── helpers.ts
│   ├── policy.test.ts
│   ├── authorization.test.ts
│   ├── documents.test.ts
│   ├── concurrency.test.ts
│   ├── lifecycle.test.ts
│   ├── links.test.ts
│   └── administration.test.ts
├── evidence/
│   ├── demo/
│   └── verification/
└── var/                       # Ignored local runtime data
    ├── private/
    └── mongodb/
```

Create only files needed for implemented features. Extend the existing README and preserve its project title. Docker and browser automation configuration are conditional.

## 6. Authorization specification

### 6.1 Central policy

`server/src/policy.ts` owns current identity resolution, authorized MongoDB predicates, effective grants, action decisions, state-specific projections and UI capabilities. Explicitly mount public routes, then require sessions by default for business routes. Gate every nested resource through its parent. The browser uses capabilities for presentation. The server independently authorizes every action.

### 6.2 Permission calculation

`effectiveGrant = max(direct grant, grants from all current groups)` with `none < view < edit`. Apply the current account role after combining grants. Ownership cannot override the viewer restriction.

### 6.3 Mandatory permission matrix

| Action | Admin | Editor owner | Editor shared edit | Editor shared view | Visible viewer | Unrelated account |
|---|---|---|---|---|---|---|
| See active document | Yes | Yes | Yes | Yes | Yes | No |
| Download current version | Yes | Yes | Yes | Yes | Yes | No |
| Read version history | Yes | Yes | Yes | Yes | Yes | No |
| Download older versions | Yes | Yes | Yes | Yes | Yes | No |
| Append version | Yes | Yes | Yes | No | No | No |
| Grant view | Yes | Yes | No | No | No | No |
| Grant edit to editor | Yes | No | No | No | No | No |
| Revoke grants | Yes | Yes | No | No | No | No |
| Manage temporary links | Yes | Yes | No | No | No | No |
| Soft delete | Yes | Yes | No | No | No | No |
| See deletion notice | Yes | Yes | Yes | Yes | Yes | No |
| Read trashed content | Yes | Yes | No | No | Owner only | No |
| Restore | Yes | Yes | No | No | No | No |
| Permanently delete | Yes | Yes | No | No | No | No |
| Change roles | Yes | No | No | No | No | No |
| Manage groups | Yes | No | No | No | No | No |

New document creation is a global action for admins and editors independent of access to another document.

### 6.4 Assessment ambiguities resolved

Record these assumptions in the README.

- Editors manage sharing only on owned documents and may grant view only. Shared editors with effective edit may append versions. They cannot delete, change ownership, administer sharing or manage links. Ownership transfer is excluded.
- Only admins issue edit grants. Reject direct edit grants to viewers. An admin-issued group edit grant leaves viewer members read-only. Existing grants survive role changes. Demoted owners retain read-only visibility, including trash.
- Preserve grants and versions through trash. Recalculate current membership for tombstones. Public links never revive after deletion. A demoted creator loses management privileges until eligible again. An admin can revoke the link.
- Reject admin self-demotion. Serialize all role writes in the single API process. **Inside the serialized operation**, reload the acting session and current administrator, deny stale authority, reload the target and check the last-admin invariant before changing the role. Wait for the write outcome before admitting the next role change. A queued former administrator must fail.

### 6.5 Non-disclosure rules

| Situation | HTTP status |
|---|---|
| Missing or invalid session | 401 |
| Unknown or inaccessible document, inaccessible version, mismatched parent | 404 |
| Visible document with forbidden mutation | 403 |
| Conflicting lifecycle state | 409 |
| Invalid request | 400 |
| Oversized / unsupported file | 413 / 415 |
| Rate limit | 429 |
| Confirmed expired or revoked public link / unknown token | 410 / 404 |
| Unavailable database or storage | 503 |

Return equivalent bodies for missing and inaccessible resources. Authorize before resource-specific validation, metadata, version existence or file information can leak.

## 7. MongoDB data design

### 7.1 Collections

Use application-generated UUIDs and BSON UTC dates, with a token digest as the session key. Project safe DTOs explicitly.

| Collection | Fields | Indexes |
|---|---|---|
| `users` | `_id, username, displayName, passwordHash, role, createdAt, updatedAt` | Unique normalized username |
| `sessions` | `_id` (SHA-256 session token digest), `userId, createdAt, expiresAt` | Unique ID, userId, TTL on expiresAt for cleanup only |
| `groups` | `_id, name, nameNormalized, memberIds[], createdAt, updatedAt` | Unique nameNormalized, multikey memberIds |
| `documents` | `_id, ownerId, filename, filenameNormalized, type, latestSize, latestVersionNumber, createdAt, updatedAt, state, revision, lifecycleGeneration, versions[], pendingUploads[], userGrants[], groupGrants[], links[], linkGeneration, deletedAt, deletedById, deletedByName, purgeAt` | §7.2 |

Document states are `initializing`, `active`, `trashed` and `purging`. Hide initializing and purging records from clients. Initialize lifecycle and link generations at zero. Never decrease or reset them on restore.

| Embedded data | Fields |
|---|---|
| Version | `id, number, storageKey, originalFilename, size, mimeType, sha256, uploadedById, uploadedByName, createdAt` |
| Pending upload | `id, storageKey, uploadedById, createdAt, lifecycleGeneration, state, writerId`. The nullable writer ID uniquely identifies the process instance and operation. |
| User or group grant | `targetId, level, grantedBy, grantedAt`. Keep separate arrays, one grant per target per kind. |
| Link | `id, tokenHash, creatorId, versionId, generation, createdAt, expiresAt, revokedAt`. Never persist plaintext tokens. |

### 7.2 Document indexes

```text
{ state, ownerId, updatedAt, _id }
{ state, userGrants.targetId, updatedAt, _id }
{ state, groupGrants.targetId, updatedAt, _id }
{ state, type, updatedAt, _id }
{ state, purgeAt }
{ links.tokenHash }
```

Use descending `updatedAt` and `_id` for listing indexes. Avoid compound indexes across independent arrays. No TTL on document, version, trash or embedded link dates.

### 7.3 Architecture justification

Embedded metadata supports atomic single-document lifecycle transitions on standalone MongoDB. Use expected revision filters and increment revision for every document mutation, including reservation changes. Match all conditions for a given array element together. [Atomic updates](https://www.mongodb.com/docs/manual/core/write-operations-atomicity/) and [same-element matching](https://www.mongodb.com/docs/manual/reference/operator/query/elemMatch/).

Keep bytes on disk. Bound metadata and reject growth before the [16 MiB BSON limit](https://www.mongodb.com/docs/manual/reference/limits/), reserving headroom for lifecycle and cleanup. Avoid arbitrary version caps. Normalize growing metadata in a future scaled deployment. No existing application schema requires migration. Index and seed initialization must be idempotent.

### 7.4 Authorized queries

Combine the requested state, live identity, administrator access or ownership/direct/current-group grants, escaped bounded literal filename search, type, trash expiry, stable descending order and pagination. Use a common filtered aggregation for page and count. Default 20, maximum 100. Document substring search scaling limits and verify query plans before claiming index coverage.

Project only ID, filename, deletion timestamp, deleter display name and deleted state for shared tombstones. Exclude tombstones from type-filtered results to prevent type inference. No hidden version, link, grant, file or ownership metadata in shared deletion notices.

## 8. Authentication and application security

### 8.1 Session design

Normalize the username, verify a randomly salted asynchronous scrypt hash using constant-time comparison, generate 32 cryptographically random bytes, persist only the SHA-256 digest and send the raw token exclusively in an HttpOnly cookie. Use a seven-day absolute lifetime.

Hash the cookie, verify session existence and expiry explicitly, reload user and groups and authorize on every protected request. Delete the session and clear the matching cookie on logout. Never rely on TTL timing or cached role claims. [OWASP session guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)

### 8.2 Cookie and CSRF controls

Host-only HttpOnly cookie, SameSite=Lax, Secure under HTTPS, path `/api/v1`. Require exact allowed Origin and `X-CSRF-Protection: 1` on mutations including login, logout and binary uploads. No wildcard CORS, no GET side effects. Use same-origin browser routing. Anonymous endpoints ignore ambient session authority and accept only their dedicated token contract. [OWASP CSRF guidance](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html)

### 8.3 Other controls

- Strict Zod inputs and rejected unknown fields. Never build database filters from client objects. Use request IDs, sanitized errors, safe structured events and explicit timeouts.
- Rate-limit authentication, uploads and public requests without disrupting the viewer polling interval. Bound concurrent uploads. Never log passwords, cookies, tokens, full share URLs or file contents.
- Helmet and CSP on the viewer HTML as well as appropriate API headers. Restrict scripts to trusted app assets, use `object-src 'none'` and permit `blob:` only for the PDF frame via `frame-src blob:`. Keep unrelated directives restrictive. Test both development and compiled delivery.
- Escape rendered text. Use `Cache-Control: no-store` for protected and anonymous metadata/content, `nosniff` and sanitized attachment names for authorized downloads.
- Enforce §4.3 at startup, build and serving time. Keep storage, secrets, transcripts and evidence outside static roots. Never commit environment secrets.

### 8.4 Seed accounts

| Username | Display name | Role | Public demo password |
|---|---|---|---|
| `alice` | Alice | Admin | `AliceDemo!42` |
| `bob` | Bob | Editor | `BobDemo!42` |
| `charlie` | Charlie | Editor | `CharlieDemo!42` |
| `david` | David | Viewer | `DavidDemo!42` |

These intentionally public fixtures are for the assessment. Insert missing users only. Never overwrite changed roles or passwords on startup.

## 9. File upload and version lifecycle

### 9.1 Upload protocol

```http
POST /api/v1/documents
Content-Type: application/octet-stream
X-File-Name: <percent-encoded filename>
X-CSRF-Protection: 1
```

Use the same binary protocol on the versions endpoint. Send one selected File as the request body. Mount the bounded raw parser only after admission on authorized upload routes. Set its numerical limit to 5,000,000 bytes and disable compressed request bodies. [Express API](https://expressjs.com/en/5x/api/express/)

### 9.2 Validation and upload slots

| Rule | Decision |
|---|---|
| Size | 1–5,000,000 bytes inclusive, explicitly document decimal MB |
| Extensions | Case-insensitive PDF, CSV and TXT only |
| PDF | Signature and plausible EOF marker |
| TXT | Strict UTF-8, reject NUL and obvious binary content |
| CSV | Strict UTF-8 text, ordinary delimited and single-column content supported |
| Filename | Decode once, normalize and bound display name, reject traversal, separators, unsafe Windows syntax, invalid encoding and controls |
| Storage | Server UUID, private resolved root, exclusive create, no symlinks or client paths |
| Later versions | Same type, stable initial display name, retain individual source names |
| Concurrent buffered uploads | Four per API process |

Do not trust extensions alone. Format screening cannot prove PDF safety or CSV semantics. [OWASP upload guidance](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)

Acquire one slot after preliminary authentication and authorization and before body buffering. Enclose parsing, validation, reservation, storage and publication in one operation-scoped finalizer. Release exactly once on success, rejection, parser failure, timeout, disconnect or exception. Abort and response-close handlers signal cancellation only. Await outstanding callbacks, writes, flushes, closes and any request-owned cleanup before release. An uncertain database outcome may pass to durable recovery only when no local file operation can still run. A request that never acquired a slot cannot release one.

### 9.3 Concurrent version upload algorithm

**Atomic invariant.** Writer admission, cancellation, publication and cleanup claims contend on the same MongoDB document. Use a single conditional write per transition with the expected revision, document state, reservation ID, expected reservation state and writer ownership in the same matching element. For writer admission, readiness and publication also require the original lifecycle generation on the parent and reservation. Never split a check and subsequent unconditional update. A missed condition requires rereading the result. No local flag or timer grants cleanup authority.

```text
reserved -> writing -> ready -> published (version replaces pending entry)
reserved / writing / ready -> cancelRequested -> cleanupPending -> removed
```

1. **Admit.** Resolve current append rights and capture the parent lifecycle generation before receiving bytes. Preserve that value across all retries. Acquire a slot, validate the bounded body and compute SHA-256 and size.
2. **Reserve.** Generate immutable upload and storage IDs. Conditionally add a `reserved` entry with no writer to the active parent at the captured generation. For creation insert an invisible `initializing` document with its first reservation. Require acknowledgment. Never upsert an existing parent during a retry.
3. **Register before creating.** Atomically transition `reserved` with no writer to `writing` with a unique writer ID. Start filesystem work only after confirmed ownership. If cancellation wins, registration fails and no file can be created. If registration wins, cancellation must retain that writer ID. An uncertain registration never authorizes a write without confirmation.
4. **Write and settle.** Exclusively create the reserved file, write, flush and close. Keep writer ownership until all operations settle and no later create or retry can execute. Atomically move `writing` to `ready` and clear the matching writer ID on success. If cancellation won, acknowledge writer termination by clearing only that writer's ID on `cancelRequested`. A failed write follows cancellation. Never re-enter the writer from `ready`.
5. **Reauthorize and publish.** Reload live session, user, groups and parent. Require append or creation rights, required parent state, captured generation, observed revision, matching `ready` reservation with no writer and absence of the version ID. Atomically append the version with `latestVersionNumber + 1`, remove that reservation, increment latest number and revision, update latest size and timestamp and activate a first version. Only published versions are downloadable.
6. **Resolve contention.** On an ordinary revision conflict reload and reauthorize, recompute the number and retry with the same ID and bytes, up to eight retries with short jitter. Never adopt a new generation. On exhausted contention report a recoverable conflict and cancel unpublished work safely. Order history by committed version number.
7. **Cancel and clean.** Conditionally mark unpublished reservations `cancelRequested` while preserving any writer ID. This immediately bars publication and new writer registration. Only a conditional transition from `cancelRequested` with no writer to `cleanupPending` authorizes unlink. A single cleanup owner processes each key. Confirm unlink or verified absence, then conditionally remove only that cleanup entry. Retain it on failure. Cleanup of stale generations must remain possible after restore. Remove an abandoned initializing parent only after its records and files settle.

| Failure | Handling |
|---|---|
| Invalid body or rejected reservation | No filesystem creation |
| Write failure, permission loss or cancellation | Block publication, wait for writer settlement and follow durable cleanup |
| Ambiguous publication | Reconcile by the same upload ID. If published, return its existing result. Otherwise cancellation must win conditionally before any unlink. A read showing no version alone is insufficient. |
| Database unreachable or unresolved write | Return 503 with request ID, preserve durable evidence and bytes for reconciliation, never silently resubmit as a new version |
| Disconnect | Signal cancellation, settle operations, reconcile possible commit and release slot exactly once |
| Crash | Recover under exclusive ownership before serving |

**Release gate.** Two overlapping authorized uploads to version 1 must both succeed as versions 2 and 3 in either order. Distinct immutable IDs and keys, exact downloadable hashes and no abandoned files or reservations are required.

### 9.4 Exclusive ownership and recovery

Acquire an exclusive OS-backed process lock for the canonical private storage root paired with its database **before recovery, scheduling workers or listening**. Every process using that store must participate. Hold ownership for the entire process lifetime, including shutdown until all writers, handles and workers settle. Reject a second instance or an unconfirmed lock. A stale timestamp, PID, lockfile existence or elapsed timeout alone never proves termination. If exclusive ownership cannot be established, fail readiness and do not reclaim anything.

Only after exclusive acquisition may startup conclude that predecessor writers have stopped. Reconcile published IDs first. Conditionally cancel unpublished reservations and clear abandoned predecessor writer ownership, then claim cleanup as in §9.3. Resume interrupted cleanup and purge, detect missing published bytes and report storage errors. Refuse destructive recovery when database state is uncertain. Report or quarantine unexplained files for review, never unlink from a single reference scan. During normal operation only the registered writer may relinquish its own live ownership after settlement.

Document residual catastrophic disk failure, power loss, cross-collection in-flight authorization changes and multi-instance limitations.

## 10. Trash and restoration

### 10.1 State transitions

```mermaid
stateDiagram-v2
    [*] --> Initializing
    Initializing --> Active
    Initializing --> Purging: Abandoned creation
    Active --> Trashed
    Trashed --> Active: Restore before deadline
    Trashed --> Purging: Permanent delete or seven days elapsed
    Purging --> [*]: All cleanup completed
```

### 10.2 Soft delete

One authorized conditional active-state write records actor and UTC deletion time, sets trash state and `purgeAt` exactly seven 24-hour periods later, increments revision, `lifecycleGeneration` and `linkGeneration`, and cancels outstanding publishable reservations without clearing live writer IDs. Preserve published versions and stored grants. Freeze sharing and version publication. Pending cleanup continues under §9 even if restored immediately.

### 10.3 Visibility

Owners and admins receive permitted trash content and history. Current shared recipients see the §7.4 notice in their ordinary document list with no bytes, history, sharing or link metadata. Losing the only granting group removes the notice on the next request.

### 10.4 Restoration

Require trashed state, `purgeAt > serverNow`, an authorized editor owner or admin and matching revision. Restore active state, increment revision and clear deletion metadata. Preserve versions and grants exactly. Current roles and groups determine effective access. Never reset generations, revive links, reinstate cancelled uploads or accept pre-deletion publication retries.

### 10.5 Permanent deletion

Conditionally claim `trashed -> purging` against restore. Hide the record, bar new writers and cancel outstanding reservations while retaining ownership. Wait for all writers and pending cleanup under §9. A missing path counts as removed only when no writer can create it. Remove published files idempotently. Delete parent metadata conditionally only after every file is confirmed removed, no reservation or writer remains and the purging revision still matches. Keep interrupted work for retry.

Run at startup under exclusive ownership, every 60 seconds and on authorized permanent-delete requests. Use single-flight cleanup and stop timers during shutdown. At the seven-day deadline deny visibility, content and restore even if physical removal is delayed. Exactly one of restore or purge may win.

## 11. Temporary anonymous links

### 11.1 Creation

Allow an authorized owner or admin to choose 1, 15, 60 or 1,440 minutes. Use one minute for live expiry demonstration. Generate 32 random bytes encoded as base64url, persist only the digest with metadata and return the full link once. Bind the current published version and link generation at creation. Later versions never change the shared content.

Validate `APP_ORIGIN` at startup as an absolute origin without credentials, extra path, query or fragment. Allow HTTP only for loopback development and require HTTPS elsewhere. Construct `/share#<random-token>` against that configured origin. Never use request Host, Origin or forwarded headers to generate URLs.

### 11.2 Anonymous access

Resolve and content endpoints each verify the same embedded link's digest, generation, absence of revocation, server time strictly before expiry, active parent and bound published version. Never combine conditions from different link elements. Expose minimal viewer metadata and no workspace authority. List active link metadata without secrets. Eligible creators, authorized owner and admins can revoke by ID.

### 11.3 Already-open viewer

Resolve without login, obtain expiry and server time, retrieve content and render escaped text or a verified PDF Blob in an isolated frame. Use server-relative remaining time adjusted conservatively for request elapsed time. Poll every three seconds and revalidate on visibility, focus and browser history restoration. Fail closed on uncertain continued access.

On expiry, revocation, unavailable access, token change or unmount, invalidate request generations, abort pending requests, clear timers and text, detach the PDF frame and revoke its Blob URL. Dispose of stale responses without rendering. Do not revoke a Blob URL while its valid frame needs it. Show clear expired, revoked or temporarily unavailable feedback. Verify actual PDF pages under §8.3 CSP in Chromium, including expiry during retrieval, successful teardown and an accessible unsupported-browser state. [Blob URL lifecycle](https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Schemes/blob)

### 11.4 View-only limitations

No anonymous editing, sharing, browsing or normal authenticated download controls. Delivered bytes may be saved, printed or captured, including through native PDF controls. Expiry prevents subsequent access and clears the cooperative viewer. Disclose that already delivered bytes cannot be recalled.

## 12. API contract

Base path `/api/v1`.

### 12.1 Authentication

| Method | Route | Purpose |
|---|---|---|
| POST | `/auth/login` | Authenticate and create session |
| POST | `/auth/logout` | Revoke session |
| GET | `/auth/me` | Current identity and capabilities |

### 12.2 Documents

| Method | Route | Purpose |
|---|---|---|
| GET | `/documents` | Authorized listing and counts with q, type, scope, page and limit |
| POST | `/documents` | Create document and first version |
| GET | `/documents/:id` | Authorized metadata |
| GET | `/documents/:id/versions` | Version history |
| POST | `/documents/:id/versions` | Append version |
| GET | `/documents/:id/versions/:vid/download` | Authorized file download |
| DELETE | `/documents/:id` | Soft delete |
| POST | `/documents/:id/restore` | Restore |
| DELETE | `/documents/:id/permanent` | Permanent removal |

Current downloads use the latest authorized version ID.

### 12.3 Sharing

| Method | Route | Purpose |
|---|---|---|
| GET | `/share-targets` | Minimal eligible user and group directory |
| GET | `/documents/:id/grants` | Current grants |
| PUT | `/documents/:id/grants/:kind/:targetId` | Create or update user/group view/edit permission |
| DELETE | `/documents/:id/grants/:kind/:targetId` | Revoke permission |

### 12.4 Links

| Method | Route | Purpose |
|---|---|---|
| GET | `/documents/:id/links` | Active link metadata |
| POST | `/documents/:id/links` | Generate link for chosen duration |
| DELETE | `/documents/:id/links/:linkId` | Revoke link |
| POST | `/public/resolve` | Resolve anonymous capability |
| POST | `/public/content` | Authorized anonymous bytes |

### 12.5 Administration

| Method | Route | Purpose |
|---|---|---|
| GET | `/admin/users` | List seeded users |
| PATCH | `/admin/users/:id/role` | Change role |
| GET | `/admin/groups` | List groups and membership |
| POST | `/admin/groups` | Create group |
| PUT | `/admin/groups/:id/members/:userId` | Add member |
| DELETE | `/admin/groups/:id/members/:userId` | Remove member |

### 12.6 Operations

| Method | Route | Purpose |
|---|---|---|
| GET | `/health/live` | Process availability |
| GET | `/health/ready` | Database, storage ownership and recovery readiness |

### 12.7 Response conventions

Successful JSON, paginated JSON and error examples, respectively.

```json
{ "data": {} }
```

```json
{ "data": [], "pagination": { "page": 1, "limit": 20, "total": 0 } }
```

```json
{ "error": { "code": "DOCUMENT_NOT_FOUND", "message": "Document not found.", "requestId": "server-generated-request-id" } }
```

Files use binary responses with approved headers. Permanent removal returns 204 after cleanup or 202 while durable cleanup is pending.

## 13. UI and UX execution

### 13.1 Design direction

Build a restrained, responsive enterprise workspace with neutral background, readable dark typography, blue primary accent, consistent type badges, clear destructive styling, accessible modals and server-confirmed feedback. Use responsive tables and mobile cards. Defer theme support and extra animation whenever mandatory delivery is at risk. Exclude decorative charts and unrelated settings.

### 13.2 Screens

| Screen | Mandatory behavior |
|---|---|
| Login | Username, password, pending state, generic authentication error |
| Documents | Search, type filter, traditional numbered pagination with previous/next, upload, download and authorized actions |
| Document details | Metadata, version history, previous downloads and new version upload |
| Sharing | User and group targets, permission selection and revocation |
| Temporary links | Duration, copy-once URL, active list and revoke |
| Trash | Deleted records, permitted downloads, restore and permanent delete |
| Administration | Current roles, role changes, group creation and membership |
| Public viewer | Anonymous content, expiry indication, expired and revoked states |

### 13.3 State handling

- Restore identity with `/auth/me` after refresh. Keep authenticated data in memory. Debounce filename search about 250 ms, abort stale requests, ignore outdated results and reset pagination on filter changes.
- Use loading skeletons where useful, inline validation messages, distinct empty and filtered-empty states, retryable network feedback and explicit authorization errors.
- Disable duplicate submissions, refetch after confirmed mutations, invalidate sensitive state after denials and close inaccessible panels. Stale controls cannot authorize actions.
- Provide keyboard navigation, visible focus, accessible names, dialog focus management, announced feedback, clear disabled/pending states and explicit permanent-delete confirmation.

## 14. Dependencies and manual setup

Commands below describe future work. Only read-only environment inspection has taken place. Do not install, start services, create runtime directories or initialize data under documentation approval.

### 14.1 Environment preflight

From the project root in regular Windows PowerShell, use the installed alternate Node only where needed. Check existing Docker MongoDB first.

```powershell
Get-Date -Format o
$env:Path = "$env:APPDATA\nvm\v22.19.0;$env:Path"
node --version
npm.cmd --version
git status --short --branch
docker ps -a --format "table {{.Names}}\t{{.Image}}\t{{.Ports}}\t{{.Status}}"
```

If the host engine is unavailable, open Docker Desktop and retry once. Reuse an appropriate running MongoDB with a reachable loopback mapping. If the intended existing container is stopped, start it through Docker Desktop after runtime authorization. Use its actual published port. Never recreate containers, reset data or delete volumes. An inaccessible sandbox pipe says nothing conclusive about host availability.

### 14.2 Local MongoDB setup

If no suitable Docker instance is accessible, check native service availability. Use the confirmed port in the connectivity check, defaulting to 27017.

```powershell
Get-Service -Name '*Mongo*' -ErrorAction SilentlyContinue
Get-Command mongod,mongosh -ErrorAction SilentlyContinue
Test-NetConnection 127.0.0.1 -Port 27017
```

If available, use the existing authorized native service. Verify the intended MongoDB endpoint with a read-only ping. For a default unauthenticated loopback demo with mongosh installed use:

```powershell
mongosh 'mongodb://127.0.0.1:27017/secure_document_workspace' --quiet --eval 'db.runCommand({ping:1})'
```

Require `ok: 1` or an equivalent successful driver ping from the intended runtime. A TCP listener alone is insufficient. If mongosh is unavailable and implementation is authorized, bring forward only the manifest and dependency setup needed for the driver ping using §14.3 into phase 0. Do not repeat that setup in phase 1. Require the ping before initialization or seeding. No separate shell installation is required.

Only if neither existing option works, after authorization obtain the Windows x64 [MongoDB Community 8.0 ZIP](https://www.mongodb.com/docs/v8.0/tutorial/install-mongodb-on-windows-zip/). Extract to a dedicated location such as `C:\Tools\MongoDB\8.0`. Confirm the executable and a fresh unused project data path. Leave existing data directories untouched. In a separate terminal run:

```powershell
New-Item -ItemType Directory -Path '.\var\mongodb'
& 'C:\Tools\MongoDB\8.0\bin\mongod.exe' `
  --dbpath "$PWD\var\mongodb" `
  --bind_ip 127.0.0.1 `
  --port 27017
```

Adjust the extracted path and available port as required, then ping. Set matching application and isolated test URIs privately.

### 14.3 Initial application setup

After implementation authorization only, create the manifest and proposed source structure. On a fresh initial implementation run:

```powershell
npm.cmd init -y
npm.cmd install express@5 mongodb@7 zod@4 `
  helmet cookie-parser express-rate-limit `
  dotenv react@19 react-dom@19 lucide-react
npm.cmd install -D typescript@5 tsx `
  vite@7 @vitejs/plugin-react@5 `
  vitest@4 supertest concurrently `
  @types/node@22 @types/express@5 `
  @types/cookie-parser @types/supertest `
  @types/react@19 @types/react-dom@19
```

If time permits and browser automation is being implemented:

```powershell
npm.cmd install -D @playwright/test
npx.cmd playwright install chromium
```

Use an already compatible installed browser when available. Validate actual package engines, dependency resolution and patches before accepting the lockfile.

```powershell
npm.cmd ls --depth=0
npm.cmd ls express body-parser mongodb vite
npm.cmd audit
```

Review resolved body-parser and subsequent advisories. The [Express October 2026 advisory](https://expressjs.com/en/blog/2026-10-31-security-releases/) identifies body-parser fixes in 2.4.0 and 1.20.9 and Multer fixes in 2.5.0. The approved binary upload design does not require Multer. Avoid automatic force upgrades.

### 14.4 Environment template

Proposed `.env.example` for local development:

```dotenv
PORT=3001
APP_ORIGIN=http://localhost:5173
MONGODB_URI=mongodb://127.0.0.1:27017/secure_document_workspace
MONGODB_TEST_URI=mongodb://127.0.0.1:27017/secure_document_workspace_test
UPLOAD_ROOT=./var/private
COOKIE_SECURE=false
```

```powershell
if (-not (Test-Path -LiteralPath '.env')) {
  Copy-Item -LiteralPath '.env.example' -Destination '.env'
}
```

Set the actual browser origin for compiled serving. Keep secrets out of the template and transcript.

### 14.5 Required root scripts

| Script | Responsibility |
|---|---|
| `npm run dev` | Start Vite and Express development processes |
| `npm run dev:client` | Start Vite |
| `npm run dev:server` | Start Express through TSX |
| `npm run db:seed` | Initialize indexes and seed missing accounts after preflight |
| `npm run typecheck` | Check client, shared and server TypeScript |
| `npm run build` | Build client and compile server |
| `npm start` | Start compiled application |
| `npm run test:auth` | Run policy and authorization integration suites in one command |
| `npm test` | All automated backend tests including authorization once |
| `npm run verify` | Typecheck, build and run the full mandatory test set once |
| `npm run test:e2e` | Optional Chromium automation when implemented |

Add a lint script only if ESLint configuration and dependencies are present. Document and run actual checks. Keep the standalone authorization command runnable without invoking both it and the same suite again in the aggregate.

### 14.6 Developer startup

On a clean checkout with lockfile use `npm.cmd ci` instead of §14.3. Configure the local environment once, verify database connectivity and run:

```powershell
npm.cmd run db:seed
npm.cmd run dev
```

Workspace `http://localhost:5173`, API `http://localhost:3001/api/v1`. Keep browser origins consistent through the Vite proxy.

### 14.7 Git exclusions

```gitignore
node_modules/
dist/
var/
.env
.env.*
!.env.example
coverage/
playwright-report/
test-results/
*.log
```

Keep raw conversation exports outside the served workspace. Review screenshots and sanitized exports for secrets and bearer URLs before submission. Git exclusions do not enforce HTTP isolation.

## 15. Phased execution schedule

Use examiner stop time **D**. Reserve the final 15 minutes for submission and the preceding 15 minutes for integrated verification. The full-window reference allocations below include all elapsed planning and approvals. Never restart elapsed phases or repeat completed setup. Apply §16 to calculate actual cutoffs. Develop tests alongside each slice.

| Phase | Full-window minutes / cumulative | Implementation steps and affected modules | Validation gate |
|---|---|---|---|
| 0 · Approval and readiness | 8 / 8 | Plan and AGENTS approved and recorded. Confirm authorization, deadline, Git state, Node/npm and MongoDB per §14. Begin ARCHITECTURE and threat model before feature work. | Verified runtime connection, no writes to existing data, instructions preserved |
| 1 · Foundation and authentication | 17 / 25 | Root manifests, TypeScript/Vite config, env, ignore rules, shared contracts, config, db, models, security, app/server, seed, auth routes and initial tests. Separate app construction from listening. | Four logins, generic invalid login, session revocation, unauthenticated rejection, idempotent seed |
| 2 · Authorization, documents and versions | 30 / 55 | Policy, private storage, document service/routes and policy, document and concurrency tests. Implement predicates, validation, reservations, publication, history and protected downloads. | Private separation, viewer denial, admin access, valid boundaries, overlapping hashes and references, no private static access |
| 3 · Sharing, administration and trash | 25 / 80 | Sharing and administration services/routes, lifecycle worker, authorization, administration and lifecycle tests. Implement grants, membership, role serialization, trash, restoration, purge and recovery. | Effective grants, next-action changes, queued admin denial, tombstones, exact restoration, seven-day clock, race and retry tests |
| 4 · Temporary links | 17 / 97 | Link service/routes, PublicViewer and link tests. Implement issue, list, revoke, validate, render and expire. | Anonymous isolation, real PDF/CSV/TXT viewing, open expiry, revocation and no link revival |
| 5 · Responsive workspace | 23 / 120 | Finish client shell, login, table/cards, search, numbered pages, upload, history, sharing, link management, trash, admin, feedback and stale-state handling. | All mandatory flows usable in browser without direct database manipulation |
| 6 · Integrated verification | 15 / 135 | Run `npm.cmd run verify` once, record output, perform §17 browser walkthrough, check isolation and capture evidence. Fix authorization, data-loss and broken core flows first. | Every required behavior receives a recorded outcome. Rerun affected checks after changes. |
| 7 · Submission | 15 / 150 | Finish README, architecture, threat model, decisions, limitations, evidence, authentic export and Git/sensitive-data review. | Submission checklist complete or incomplete items disclosed. Stop at D. |

No automatic push, publication or external submission without explicit authorization.

## 16. Reduced-time execution strategy

At each gate record current time with zone, D and remaining whole minutes. Actual clock cutoffs cannot be populated until the examiner supplies D. For more than 30 minutes remaining, use the time up to D minus 30 minutes for unfinished phases 0–5. Allocate it in proportion to their remaining reference budgets, rounding intermediate cutoffs down to minutes. Preserve mandatory authorization tests inside the phases. Do not stretch work beyond the official 150-minute window. Approvals, setup and troubleshooting consume wall-clock time.

| Remaining time | Execution rule |
|---|---|
| 120–150 minutes | Full mandatory plan with compact UI and integrated tests |
| 90–119 minutes | Omit optional browser setup, Docker, visual extras and secondary polish |
| 60–89 minutes | Prioritize authorization, core APIs, concurrency, required challenges and functional UI |
| 31–59 minutes | Deliver verified vertical slices and record gaps |
| 16–30 minutes | Stabilize and verify existing work until D minus 15 minutes |
| 1–15 minutes | Protect submission, evidence and honest limitations |
| At or past D | Stop immediately and submit what exists per examiner instructions |

Emergency triage order is authentication and authorization, private visibility and safe file access, concurrent versions, sharing/groups/roles, trash, temporary links and functional responsive UI. Keep automated authorization evidence, design documentation and submission records current throughout. All challenge features remain mandatory.

Defer Docker, audit dashboard, CSV inspection service, S3-compatible storage, themes, advanced animation, extensive browser automation, cloud deployment and distributed infrastructure. Attempt bonuses only after all mandatory functionality and evidence work.

## 17. Automated verification specification

### 17.1 Test isolation

Use a separate real MongoDB test database, fresh temporary filesystem per suite, separate Supertest agents, valid CSRF headers, injectable clock, storage failure seam and deterministic barriers. Verify the dedicated test name and isolation from application data before any destructive initialization. No test-only authentication bypass or public clock-control endpoint. Run serially except explicit race scenarios.

### 17.2 Mandatory test inventory

| Suite | Required scenarios |
|---|---|
| Policy and route coverage | Every role, action, grant, ownership relationship and state. Inventory protected routes, require authentication and matching action tests. |
| Authentication | Four accounts, invalid credentials, missing, expired and revoked sessions, cookie settings, logout, origin/CSRF and throttling |
| Document isolation | Guessed IDs, hidden list/search/count/history, inaccessible grant/link IDs, mismatched parent versions, no tombstone type inference |
| Validation | Empty, exact 5,000,000 and one byte over, unsupported extensions, malformed PDF, invalid UTF-8, binary content, unsafe filenames |
| Documents | Metadata, stable name, current and historical byte downloads, uploader, timestamp and size |
| Sharing | Direct view and revoke, editor escalation rejection, admin edit and viewer direct edit rejection |
| Groups | Direct/group maximum, mixed roles, membership removal and retained independent grants |
| Roles | Existing-session downgrade/upgrade, former owner restrictions, reciprocal admin demotion, queued actor loses authority |
| Trash | Shared notices only, no shared bytes, owner/admin visibility, exact restore, expiration boundary, permanent removal and retries |
| Links | Valid, unknown, expired, revoked, deleted and restored, bound version, same-element checks, configured origin despite forged headers, no browsing, no token leaks or cached content |
| Concurrency | Synchronized overlapping writes, distinct hashes, contiguous numbers, no abandoned files, deterministic conflict and retry |
| Recovery | Failed write, cancellation, ambiguous commit on both sides, exclusive startup, interrupted cleanup, missing bytes and partial purge |
| Races | Restore versus purge, upload versus deletion, restore, grant removal or role change, registration versus cancellation, abort before and during file creation |
| Security | No static or built-asset disclosure through §4.3 paths, safe responses, no stored token disclosure, no unexpected content access |

### 17.3 Critical concurrency and failure tests

1. Bob creates version one. Alice grants Charlie edit. Begin two independent uploads with distinct bytes as Bob and Charlie.
2. Pause both after all reservation, writer and readiness updates have completed. Let each read the same parent revision and compute its first publication attempt. Assert equal observed revisions before releasing a second barrier immediately before the conditional writes. Do not synchronize retries.
3. Assert exactly one initial publication conflict under controlled conditions, successful reauthorization and retry, two successful responses, versions 2 and 3 in either order and unique immutable IDs and keys.
4. Download all three and compare independent SHA-256 hashes. Verify exact file references, no pending reservations and all slots returned. Concurrent request submission alone does not prove overlap.

Additional deterministic cases:

- Cancel before writer registration. Assert registration fails and no file can be created. Pause a registered writer before create and again during write, trigger permanent purge through trash and assert ownership, slot and metadata remain until settlement. Resume and confirm eventual cleanup with no late file.
- Pause before reservation and before publication in separate runs, delete and restore, then resume. Both pre-delete operations must fail generation checks. Fresh post-restore uploads must work.
- Inject lost acknowledgment after commit and a timeout before commit. Preserve published bytes, conditionally cancel only unpublished work and test late publication after cancellation. Restart under exclusive ownership. A second process must fail before recovery, with no changes to the live writer.
- Abort during parsing and filesystem operations. Check no premature release, double release or slot leak on rejection, timeout, disconnect, exception and success. Verify restore versus purge has one winner and partial unlink resumes safely.
- Queue a role change, demote its actor before entry and verify denial. Simultaneous reciprocal demotions must leave an administrator.

### 17.4 Mandatory browser walkthrough

| Persona | Demonstration |
|---|---|
| Alice | Admin oversight, role changes and group management |
| Bob | Upload, share, generate temporary link, delete and restore |
| Charlie | Separation from Bob's private documents, authorized version upload |
| David | Read-only access and enforced mutation denial |
| Anonymous visitor | Temporary viewing, visible expiry and early revocation |

Use independent sessions or contexts. Check refresh persistence, mobile-width layout, keyboard and focus, skeletons, pagination, failed requests and destructive confirmations. Verify actual PDF rendering under CSP, expiry during content retrieval, frame removal, Blob revocation and rejection of stale responses. Capture safe evidence for §9 of the brief.

### 17.5 Verification reporting

For each check record command or manual procedure, environment, expected and observed results, exit code where applicable, counts including skips, outcome and evidence location. Use PASS, FAIL, BLOCKED or NOT RUN. Never promote a proposed or unexecuted check to passing.

## 18. Architecture and submission documents

### 18.1 ARCHITECTURE.md

Begin before or during development. Target two to three pages with at least one Mermaid diagram and explanations in the candidate's own words. Cover all ten assessment questions.

1. Browser-to-file request and return flow.
2. MongoDB model, authorized queries, indexes and scaling limits.
3. Central decisions and route coverage preventing missed checks.
4. Anonymous link lifecycle, restrictions and accepted risks.
5. Trash, versions, sharing, links, restoration and physical cleanup.
6. Existing-session role and membership changes.
7. Partial failures, concurrent uploads, conditional cancellation and exclusive recovery.
8. AWS production architecture, private downloads, secrets and deployment.
9. Multi-instance failure modes and remedies.
10. Deliberate omissions and next improvements.

| Local limitation | Production direction |
|---|---|
| Private local files | Private encrypted S3, least-privilege IAM and server-authorized downloads, proxy sensitive content to preserve revocation |
| Single application process | Multiple ECS/Fargate tasks behind an HTTPS load balancer, immutable images and health-based rollout |
| Local MongoDB | Managed MongoDB with private connectivity, consistent identity reads and transactional admin safeguards |
| Process-local workers and ownership | Durable upload intents, distributed job claims, fencing, leases and idempotent reconciliation |
| Process-local rate limits | Shared rate-limit service or gateway |
| Local configuration | Managed secrets |
| Embedded growth | Separate collections and transaction-aware persistence |
| Local operational visibility | Central logs, metrics, alarms and backup verification |

These are written recommendations only. No AWS deployment is required.

### 18.2 THREAT_MODEL.md

Write eight concise lines covering unauthorized discovery, stale authorization and privilege escalation, session theft and CSRF, malicious or oversized uploads, token disclosure, concurrent writes and partial failures, unsafe rendering, and residual malware, copying and distributed-system limits. State actual defenses and accepted risks with reasons. Stay within five to ten lines.

### 18.3 DECISIONS.md

Record actual reasoning for opaque sessions, bounded raw uploads, conditional publication, durable reservation ownership, embedded metadata, version-bound links, permanent invalidation and live role/group resolution. Identify genuine AI suggestions corrected or rejected and why, failed attempts, fixes and verification outcomes.

### 18.4 KNOWN_LIMITATIONS.md

Verify and disclose single-process assumptions, BSON growth, absent malware scanning, delivered byte copying, in-flight cross-collection changes, disk/database failure boundaries, PDF compatibility, unfinished features and skipped, failed or blocked checks. Distinguish proposed, implemented and verified behavior.

### 18.5 Authentic AI history

Preserve every relevant original prompt, response, follow-up, correction and debugging exchange, including earlier planning, the semi-final proposal, independent review, approvals, rejected suggestions and unsuccessful attempts. Supply a genuine platform export, complete transcript or shared conversation link. Remove only secrets and unrelated conversations. Never reconstruct missing exchanges, invent responses or replace the original history with summaries or plan documents. Identify unavailable history honestly. Keep raw exports outside static roots and review shared material before disclosure.

## 19. Rollout and rollback

### Initial rollout

1. Confirm authorized isolated MongoDB use and storage ownership.
2. Install dependencies from the lockfile on clean checkout, validate configuration and ping before initialization.
3. Initialize indexes and seed demonstration accounts idempotently.
4. Start recovery and purge under exclusive ownership, then confirm readiness.
5. Run the verification gate, browser walkthrough and submission evidence review.

### Rollback

Stop accepting requests, clear timers, settle writers and workers, close MongoDB and release ownership last. Preserve database directories and private files. Restore the last verified source revision if necessary. Never reset existing databases automatically or remove uploaded files because a build fails. Isolate destructive integration tests. No schema migration rollback is currently needed.

## 20. AGENTS.md and execution boundary

The approved root `AGENTS.md` records the assessment authority, engineering standards, implementation boundary, deadline controls, role ceilings, private storage and writer invariants, lifecycle and link rules, real MongoDB tests, authentic evidence and phase gates.

Plan approval authorizes these two documents only. Await separate implementation authorization. After authorization use the validation gates and report results, risks and remaining requirements at each phase. Respect any explicit instruction to pause for phase approval. Do not push or submit without authorization.

## 21. Final release checklist

### Mandatory application behavior

- [ ] Four seeded accounts authenticate and current roles govern every server action.
- [ ] Unauthorized documents remain invisible in lists, search, counts and direct requests.
- [ ] PDF, CSV and TXT validation and exact size boundary pass.
- [ ] Direct and group sharing work. Viewers cannot mutate.
- [ ] Existing sessions reflect role changes and membership removal on the next action.
- [ ] Historical versions remain downloadable when authorized.
- [ ] Simultaneous uploads preserve both files and exact hashes.
- [ ] Registration, cancellation, cleanup, slot release and exclusive recovery tests pass.
- [ ] Deletion and restore cannot revive pre-deletion uploads or public links.
- [ ] Trash notices disclose only permitted information.
- [ ] Restoration preserves versions and grants. Seven-day expiration is enforced.
- [ ] Permanent deletion recovers after partial failure.
- [ ] Temporary links expire and revoke correctly, including already-open viewers.
- [ ] Private files, env data and transcripts resist direct static access.
- [ ] Responsive browser flows, validation, pagination and accessibility are usable.

### Mandatory engineering evidence

- [ ] Single-command authorization suite and mandatory integration tests pass.
- [ ] TypeScript validation and production build pass. Dependency findings reviewed.
- [ ] Clean setup and seed instructions verified.
- [ ] Architecture covers all ten questions with diagram.
- [ ] Threat model contains five to ten lines.
- [ ] README includes actual setup, environment template, credentials, assumptions, test commands and demo flow.
- [ ] Decision notes include genuine corrections and outcomes.
- [ ] Complete authentic AI history is available and reviewed for sensitive material.
- [ ] Screenshots or recording demonstrate core flows, expiry, trash, restore and restriction.
- [ ] Limitations are honest and submission contains no accidental secrets.
- [ ] If Docker bonus is claimed, a clean checkout starts all services and seeded users with one documented command and no embedded secrets.

## 22. Current status and approval boundary

**PHASES 0–6 COMPLETE AND VERIFIED · PHASE 7 DOCS DONE (AI history export pending)** — details in `evidence/verification/VERIFICATION_LOG.md`

Status update 2026-12-12 (design unchanged; deviations recorded in `DECISIONS.md`):

| Deliverable | Status after Phase 2 |
|---|---|
| Node driver preflight | PASS — MongoDB 8.0.40, ping ok on app and test DBs, both empty beforehand |
| Dependencies | Installed with lockfile, 0 audit findings; vitest needed npm 11.15.0 (npm 10.9.3 arborist crash) |
| Phase 1 gate | PASS — 22 auth tests, idempotent seed (4 then 0 inserts), live server smoke on Node 22 |
| Phase 2 gate | PASS — 248 tests total (`npm test`), 194 in `npm run test:auth`, typecheck and build pass, two mutation checks caught |
| Phases 3–7 | Not started. Examiner deadline still unconfirmed |

Original pre-implementation status table (historical):

| Deliverable | Current status |
|---|---|
| Assessment, semi-final plan and independent review | Read and reviewed |
| Final execution plan and project instructions | Approved documentation baseline, version 1.1 |
| Alternative Node/npm version checks | Verified in the agent environment |
| Host Docker and MongoDB availability | Host Docker operational per user. On 2026-12-12 the agent verified TCP connectivity and PyMongo 4.10.1 `ping` returned `ok: 1.0` for both `secure_document_workspace` and `secure_document_workspace_test` at `127.0.0.1:27017`. Docker API access remains denied in the sandbox. |
| Actual examiner deadline | Unconfirmed. Record the official time before implementation. |
| Registry, installation and runtime compatibility | Node 22.19.0 and npm 10.9.3 run. Project dependencies are absent. Node MongoDB driver ping and package compatibility remain unverified. |
| Scaffolding, application implementation and database initialization | Not started. User paused execution of authorized phases 0–1. Phase 2 requires separate approval. |
| Application checks, builds and tests | Not run |
| AI conversation export | Completeness unverified. Preserve original history per §18.5. |

All implementation steps and acceptance gates remain prospective. Neither architecture approval nor document verification establishes application readiness.

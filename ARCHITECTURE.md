# ARCHITECTURE

Written during development (started Phase 0, updated at the Phase 2 gate). Each answer marks
what is **implemented and tested** versus **planned** for later phases. Design authority:
`FINAL_ENGINEERING_EXECUTION_PLAN.md` v1.1.

## 1. Main parts and request flow

```mermaid
flowchart LR
    B[React workspace<br/>Vite dev / compiled SPA] -->|same-origin fetch<br/>cookie + X-CSRF-Protection| API[Express 5 /api/v1]
    V[Anonymous link viewer<br/>planned Phase 4] -.-> PUB[Public link routes]
    API --> SEC[Request ID · Helmet/CSP · Origin+CSRF · JSON limit]
    SEC --> SES[requireSession<br/>hash cookie → session → user → groups]
    SES --> POL[policy.ts<br/>visibilityFilter · canDocument · canGlobal]
    POL --> SVC[services/documents.ts]
    SVC --> DB[(MongoDB 8<br/>users · sessions · groups · documents)]
    SVC --> ST[storage.ts<br/>private UUID files]
    ST --> FS[(var/private)]
```

Download flow (implemented): browser `GET /api/v1/documents/:id/versions/:vid/download` →
Origin/CSRF middleware (no-op for GET) → `requireSession` reloads the session, the user's
**current** role and **current** groups from MongoDB → `loadAuthorizedDocument` queries
`{_id, ...visibilityFilter(identity)}`; a miss is a 404 identical to "does not exist" →
`canDocument(identity, doc, 'download')` → the version is looked up **inside that parent** →
`storage.open(storageKey)` streams the file through `stream.pipeline` with `attachment`,
`nosniff`, `no-store` and a sandbox CSP. Bytes never travel through a static route.

Upload flow (implemented): admission (authorize, capture lifecycle generation) → upload slot →
bounded raw body (≤ 5,000,000 bytes, no compression) → name/type/content validation → durable
reservation → writer registration → exclusive file create + fsync → `ready` → reauthorization
against the live session/role/groups/parent → one conditional publication write.

## 2. Data model

Four collections (`server/src/models.ts`, indexes in `server/src/db.ts`):

- `users` — UUID `_id`, unique normalized `username`, `displayName`, scrypt `passwordHash`, `role`.
- `sessions` — `_id` is the **SHA-256 of the opaque token** (the raw token exists only in the
  HttpOnly cookie), `userId`, `expiresAt` (TTL index is cleanup only; expiry is checked in code).
- `groups` — `name`, unique `nameNormalized`, multikey `memberIds` (APIs in Phase 3).
- `documents` — one record per document embedding `versions[]`, `pendingUploads[]`,
  `userGrants[]`, `groupGrants[]`, `links[]`, plus `state`, `revision`, `lifecycleGeneration`,
  `linkGeneration`, deletion fields and `purgeAt`.

Why embedded: MongoDB here is a standalone server (no multi-document transactions). Keeping
versions, reservations and grants in the parent makes every lifecycle transition a **single
atomic conditional write** guarded by `revision`. Bytes stay on disk; metadata growth is bounded
(new version reservations are refused once a record exceeds 12 MiB, well under the 16 MiB BSON
limit). A scaled deployment
would normalize versions and grants into their own collections.

Finding visible documents: one predicate, used for lists, counts, search and direct lookups:
admins → `{state}`; everyone else → `{state, $or: [{ownerId}, {'userGrants.targetId'},
{'groupGrants.targetId': {$in: currentGroupIds}}]}`. Indexes `{state, ownerId, updatedAt, _id}`,
`{state, userGrants.targetId, …}`, `{state, groupGrants.targetId, …}`, `{state, type, …}` and
`{state, updatedAt, _id}` let MongoDB answer each `$or` branch from an index and sort by
recency. Page and total come from one `$facet` over the same `$match`. Filename search is an
escaped, length-bounded substring regex on `filenameNormalized`; substring regexes cannot use an
index prefix, so large tenants would need a text/search index (documented limitation; query
plans not yet captured).

## 3. Authorization on every request

All decisions live in `server/src/policy.ts`: `resolveIdentity`, `effectiveGrant` (max of
direct and current-group grants, `none < view < edit`), `canDocument` (the §6.3 matrix, with the
current role capping mutations after grants are combined), `canGlobal`, `visibilityFilter` and
`loadAuthorizedDocument`. Routes never inspect roles themselves.

Why no route can forget it: the API router mounts an explicit public allowlist (login, logout,
health) and then a `protected` router whose **first layer is `requireSession`**; every business
router is mounted on it. Document routes can only load records through
`loadAuthorizedDocument`, and nested resources (versions) are resolved inside the authorized
parent. `tests/authorization.test.ts` walks the Express router stack and fails if any route is
added that is not in the inventory, if the public set changes, or if any protected route answers
anonymously with anything but 401. Viewers fail `canDocument` for every mutation regardless of
grants; ownership grants visibility only.

## 4. Temporary links — implemented, API-tested and verified in Chrome

Design: owner/admin picks 1, 15, 60 or 1,440 minutes; 32 random bytes base64url; only the
digest is stored with `versionId`, `generation`, `expiresAt`, `revokedAt`; the URL
`APP_ORIGIN/share#token` is built from validated config, never request headers. Resolve and
content endpoints re-check digest, generation, revocation, `now < expiresAt`, active parent and
bound version on every call. The viewer polls every 3 s, aborts requests, revokes Blob URLs and
shows "link expired". Accepted risk: delivered bytes can be saved or captured.

## 5. Life of a deleted document — implemented and tested (Phase 3)

Soft delete: one conditional write sets `trashed`, deletion actor/time, `purgeAt = +7×24 h`,
increments `revision`, `lifecycleGeneration` and `linkGeneration`, and marks unpublished
reservations `cancelRequested` (writer IDs preserved). Versions and grants are untouched, so
restore is exact; links never revive because their generation is stale. Shared recipients see
only ID, filename, deleter and time. Purge claims `trashed → purging`, waits for writers and
cleanup, removes files idempotently and deletes metadata only when nothing remains (202 while
pending). A 60 s single-flight worker purges expired trash and resumes interrupted purges. Restore
and purge both require the observed revision, so exactly one wins (tested).

## 6. Role and group changes for signed-in users — implemented and tested

Nothing about authority is cached: every request re-hashes the cookie and reloads the session,
the user's role and group memberships. A role change or membership removal written to MongoDB
is felt on the very next request (tested by editing the records directly). Uploads also reload
identity **immediately before publication**, so a demotion, grant loss or logout during an
upload blocks it (tested: 403, 404, 401). Admin APIs (implemented): role changes run through an in-process queue that reloads the acting
admin inside the operation, rejects self-demotion and keeps at least one admin; group membership
changes are plain updates that the next request's identity reload picks up.

## 7. Partial failures — implemented and tested (uploads, purge, recovery)

Reservation state machine per upload: `reserved → writing(writerId) → ready → published`, or
`→ cancelRequested → cleanupPending(claimant) → removed`. Every transition is one conditional
write on the parent (expected `revision`, parent state, generation, and the matching element's
state and writer). Rules: a file is created only after a confirmed writer registration;
cancellation keeps a live writer's ID, so nobody may unlink until that writer settles and
clears it; only the `cancelRequested(no writer) → cleanupPending` claim authorizes unlink;
metadata is removed only after unlink or verified absence. Publication appends the version and
removes the reservation in one write; on a revision conflict it reloads, reauthorizes and
retries with the same ID and bytes (≤ 8). An ambiguous publication is reconciled by upload ID:
if published, the existing result is returned; otherwise cancellation must win conditionally
before unlink. Database unreachable → 503 with request ID, reservation and bytes preserved.
Slots are released exactly once in a `finally` after every awaited step settles. Tested:
overlap, cancellation before/during write, write failure, disconnect, lost ack, timeout.
Implemented (Phase 3): exclusive OS-backed ownership (named pipes / abstract sockets the kernel
holds for the process lifetime: one lock for the database and one for the storage root) acquired before recovery, workers and listening; startup recovery
cancels abandoned reservations, clears dead writer/claimant IDs, cleans their bytes and resumes purges.

## 8. Running on AWS

Files in a private, encrypted S3 bucket (block public access, least-privilege task role); the
API authorizes and streams or proxies downloads so revocation and expiry stay enforceable.
Metadata in MongoDB Atlas (or DocumentDB with care) over private networking; sessions there or
in ElastiCache. API in ECS Fargate behind an HTTPS ALB with WAF and rate limiting; secrets in
Secrets Manager; immutable images from CI with health-checked rolling deploys; CloudWatch logs,
metrics and alarms; backups with restore drills.

## 9. Several copies behind a load balancer

Process-local upload slots and rate limits → shared limiter (gateway/Redis). Process-local
exclusive ownership and recovery → durable job claims with leases and fencing tokens.
Single-process role-change serialization → database-level guard (transaction or
compare-and-set on an admin-count document). Local disk → S3. In-process timers (purge worker)
→ one scheduled job with a distributed claim. Cookie sessions already work across instances
because they live in MongoDB.

## 10. Deliberately left out, and next

Left out: registration/SSO (out of scope), malware scanning, ownership transfer, text-search
index, distributed workers, Docker (bonus, after mandatory gates). Next: Phase 3 sharing,
groups, roles, trash and recovery; Phase 4 links; Phase 5 UI; then audit log and CSV service.

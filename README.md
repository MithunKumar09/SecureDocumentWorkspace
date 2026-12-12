# SecureDocumentWorkspace

Secure Document Workspace — Datastride full-stack assessment. React + Vite + TypeScript client,
Express 5 + TypeScript API, MongoDB (official driver), private local file storage.

**Status:** Phases 0–3 complete and verified (authentication, central authorization, documents,
versions, concurrent uploads, sharing, groups, role changes, trash/restore/purge, exclusive
process ownership and startup recovery), temporary view-only links with a public viewer, and the
responsive workspace UI. `npm run verify` passes (274 tests) and a 20-step Chrome walkthrough
passes. Still open: AI history export (needs the author's review) and the optional Docker bonus —
see `KNOWN_LIMITATIONS.md`.

## Prerequisites

- Node.js ≥ 22.12 (verified with 22.19.0; on this machine prefix `PATH` with `%APPDATA%\nvm\v22.19.0`)
- MongoDB 8 reachable at `127.0.0.1:27017` (verified with the existing Docker container `sdw-mongodb`)

## Setup

```powershell
npm.cmd ci                       # clean checkout with lockfile
Copy-Item .env.example .env      # local settings; contains no secrets
npm.cmd run db:seed              # indexes + four demo users (idempotent, never overwrites)
npm.cmd run dev                  # API http://127.0.0.1:3001, workspace http://localhost:5173
```

`.env.example` keys: `PORT`, `APP_ORIGIN` (exact browser origin; HTTP only for loopback),
`MONGODB_URI`, `MONGODB_TEST_URI` (must end in `_test`), `UPLOAD_ROOT` (private, must not
overlap served directories), `COOKIE_SECURE`.

Compiled build: `npm.cmd run build` then `npm.cmd start` (Express serves `dist/client`; set
`APP_ORIGIN` to the origin you browse, e.g. `http://127.0.0.1:3001`).

## Demo credentials (intentionally public fixtures)

| User | Role | Password |
|---|---|---|
| alice | Admin | `AliceDemo!42` |
| bob | Editor | `BobDemo!42` |
| charlie | Editor | `CharlieDemo!42` |
| david | Viewer | `DavidDemo!42` |

## Scripts and tests

| Command | Purpose |
|---|---|
| `npm run typecheck` | Client/shared/tests and server (NodeNext) type checks |
| `npm run build` | Vite client build + server compile |
| `npm run test:auth` | Single-command authorization proof: auth + policy matrix + route matrix (220 tests) |
| `npm test` | All automated tests against real MongoDB (274 tests) |
| `npm run verify` | typecheck + build + full test suite |

Tests need MongoDB at `MONGODB_TEST_URI` (default `secure_document_workspace_test`); they drop
and recreate only that database and use temporary storage directories.

## API (implemented so far, base `/api/v1`)

`POST /auth/login`, `POST /auth/logout`, `GET /auth/me`, `GET /health/live`, `GET /health/ready`,
`GET /documents?q&type&page&limit`, `POST /documents`, `GET /documents/:id`,
`GET /documents/:id/versions`, `POST /documents/:id/versions`,
`GET /documents/:id/versions/:vid/download`, `DELETE /documents/:id` (trash),
`POST /documents/:id/restore`, `DELETE /documents/:id/permanent`, `GET /documents?scope=trash`,
`GET /share-targets`, `GET|PUT|DELETE /documents/:id/grants[/:kind/:targetId]`,
`GET /admin/users`, `PATCH /admin/users/:id/role`, `GET|POST /admin/groups`,
`PUT|DELETE /admin/groups/:id/members/:userId`, `GET|POST /documents/:id/links`,
`DELETE /documents/:id/links/:linkId`, `POST /public/resolve`, `POST /public/content` (anonymous, token in body).

View-only links: the viewer cannot edit, share or browse, and access ends at expiry or revocation
even for an open viewer. Delivered bytes can still be saved, printed or screenshotted (native PDF
controls included); expiry cannot recall them.

Uploads: `Content-Type: application/octet-stream`, `X-File-Name: <percent-encoded name>`,
`X-CSRF-Protection: 1`, exact `Origin`, raw file bytes as the body. All mutations require the
`Origin` and `X-CSRF-Protection` headers.

## Assumptions

- 5 MB means 5,000,000 bytes inclusive (decimal).
- Editors manage sharing only on documents they own and may grant only view; only admins grant edit; viewers can never receive direct edit access, and a group edit grant leaves viewer members read-only.
- Users with an effective edit grant (editors/admins) may upload new versions but cannot delete, share or manage links.
- Ownership grants visibility; the current role caps mutations (a demoted owner is read-only).
- New versions must keep the original file type; the document keeps its first display name while each version keeps its own source name.
- Missing, malformed and inaccessible document IDs return the same 404.
- Admin self-demotion is rejected and at least one admin must remain.
- Shared recipients see a trashed document in their normal list as a minimal notice (name, deleter, time) only; tombstones are omitted from type-filtered results.
- The owner of a document cannot be added as a grant target.

## Demo walkthrough

Screenshots in `evidence/demo/` (Chrome 158, run 2 of the walkthrough, 20/20 steps passed):

| Files | Flow |
|---|---|
| 01–06 | Login, generic login error, Bob's uploads, unsupported file rejected, search/type filter |
| 07–08 | Sharing (edit disabled for editors), creating temporary links |
| 09–11 | Anonymous PDF viewer, text viewer, early revocation ending an open viewer |
| 12–17 | Charlie separated from Bob's private file, Alice admin and groups, role change denied on Charlie's next action, Charlie's version 2, David read-only |
| 18–20 | Deletion notice for David, Bob's trash, exact restore |
| 21–22 | Mobile layout, link expired in an already-open viewer |

Reproduce: `npm run build`; set `APP_ORIGIN=http://127.0.0.1:3001` and a fresh seeded database; start `npm start`;
then `node evidence/verification/browser-walkthrough.mjs <path-to-chrome.exe> <screenshot-dir> <temp-dir>`.

## Documents

`ARCHITECTURE.md`, `THREAT_MODEL.md`, `DECISIONS.md`, `KNOWN_LIMITATIONS.md`,
`evidence/verification/VERIFICATION_LOG.md`. Planning sources: the assessment brief,
`FINAL_ENGINEERING_EXECUTION_PLAN.md` (frozen v1.1), `AGENTS.md`.

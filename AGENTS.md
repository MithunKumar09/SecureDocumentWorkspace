# Secure Document Workspace — agent instructions

**PHASES 0–6 COMPLETE AND VERIFIED · PHASE 7 DOCS DONE, AI HISTORY EXPORT PENDING USER REVIEW** · Frozen plan v1.1 · Evidence: `evidence/verification/VERIFICATION_LOG.md`

Runtime notes: use Node 22.19.0 via process-local `PATH` prefix `%APPDATA%\nvm\v22.19.0` from PowerShell (a Git Bash prefix breaks on the drive colon). npm 10.9.3 crashes installing vitest 4.1.12; if reinstalling dev dependencies use `node %APPDATA%\nvm\v20.19.4\node_modules\npm\bin\npm-cli.js` (npm 11.15.0) under Node 22. Examiner deadline D has not been supplied.

## Authority and boundaries

- Read `Datastride_Full Stack_Technical_Assessment.md` and `FINAL_ENGINEERING_EXECUTION_PLAN.md` completely before work. The assessment governs requirements. The frozen plan governs implementation. Preserve both original Markdown sources, including `SEMI_FINAL_ENGINEERING_PLAN.md`, which is historical.
- Documentation approval does not authorize scaffolding, installs, database changes or feature work. Wait for explicit implementation authorization. Respect read-only review requests and any explicit phase pauses. Never reset existing databases or volumes, publish, push or submit without authorization.
- Inspect the current tree and diff first. Preserve unrelated work. Make the smallest scoped change. Explain failure paths, assumptions and evidence. Keep proposed, implemented and verified work distinct.

## Deadline and gates

Use the examiner's actual stop time with time zone, or official start plus 150 minutes. Never infer it from file dates. Recalculate remaining time before each phase under plan §§15–16. Reserve the final 15 minutes for submission and the preceding 15 for verification. Stop at the deadline, disclose gaps and defer bonuses until mandatory gates pass.

| Phase | Required evidence |
|---|---|
| 0 | Authorization, clock, working Node/npm, confirmed isolated MongoDB ping and unchanged existing data. Prefer suitable existing Docker MongoDB. Sandbox denial does not establish host status. Start architecture and threat notes. |
| 1 | Four logins, idempotent seed, session revocation, CSRF and denial tests |
| 2 | Role matrix, visibility, upload boundaries, byte hashes, deterministic overlapping versions and static isolation |
| 3 | Grants, immediate group and role changes, tombstones, exact restore, purge races and exclusive recovery |
| 4 | Anonymous isolation, configured-origin links, PDF rendering, open expiry and early revocation |
| 5 | Responsive accessible workflows, numbered pagination, loading, validation, errors and refresh |
| 6 | Run `npm.cmd run verify` once when implemented, including typecheck, build and tests. Record browser evidence. Rerun affected checks after fixes. |
| 7 | README, architecture with diagram and ten answers, 5–10 threat lines, decisions, limitations, genuine history, demo and sensitive-data review |

## Engineering invariants

- Use strict TypeScript, React/Vite, Express 5, official MongoDB driver and private local files. Preserve plan §12 contracts. Keep server policy central and deny by default. Enforce current opaque session, role, ownership and maximum direct/group grant on every action. Viewers never mutate. Scope counts, lists and child resources. Reauthorize administrators inside serialized role changes.
- Apply §§9–10 exactly. Capture lifecycle generation before receiving bytes. Coordinate writer registration, cancellation, publication and cleanup atomically on the parent and matching reservation. Never unlink or discard metadata while a writer can still create bytes. Wait for settled I/O, release each slot once and reconcile uncertain commits. Acquire exclusive process ownership before recovery and hold it through shutdown. Restore never resets generations.
- Isolate storage, environment files and transcripts from Vite and Express. Never log credentials, tokens or content. Validate link expiry on every access and clear stale viewers, timers, requests and Blob URLs.
- Test each slice against isolated real MongoDB and temporary files. Keep `npm run test:auth` independently runnable. Force both first publication attempts to observe one revision. Include cancellation, purge, trash/restore and ambiguous-commit regressions.
- Report actual commands, outcomes, failures, skips and remaining risks at each gate. Preserve complete authentic exchanges, including corrections and debugging. Redact secrets and unrelated material only. Never invent evidence or reconstruct missing history.

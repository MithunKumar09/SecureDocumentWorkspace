import { Router, type Request } from 'express';
import { z } from 'zod';
import type { GrantSummary } from '../../../shared/contracts.js';
import type { Clock } from '../config.js';
import type { Database } from '../db.js';
import { AppError, badRequest, conflict, forbidden } from '../errors.js';
import type { DocumentRecord, GrantRecord } from '../models.js';
import { canDocument, canGlobal, isUuid, loadAuthorizedDocument, type Identity } from '../policy.js';
import { getIdentity } from '../security.js';

// Sharing API (plan §§6.4, 12.3). Every decision goes through policy.ts; grants are
// changed with one revision-guarded write on the active parent.

const levelSchema = z.strictObject({ level: z.enum(['view', 'edit']) });
const kindSchema = z.enum(['user', 'group']);
const ATTEMPTS = 10;

function param(req: Request, name: string): string {
  const value = req.params[name];
  return typeof value === 'string' ? value : '';
}

const targetNotFound = () => badRequest('SHARE_TARGET_NOT_FOUND', 'The selected user or group does not exist.');

export function createSharingRouter(deps: { database: Database; clock: Clock }): Router {
  const router = Router();
  const { database, clock } = deps;

  async function grantSummaries(document: DocumentRecord): Promise<GrantSummary[]> {
    const users = await database.users.find({ _id: { $in: document.userGrants.map((g) => g.targetId) } }, { projection: { displayName: 1 } }).toArray();
    const groups = await database.groups.find({ _id: { $in: document.groupGrants.map((g) => g.targetId) } }, { projection: { name: 1 } }).toArray();
    const userNames = new Map(users.map((u) => [u._id, u.displayName]));
    const groupNames = new Map(groups.map((g) => [g._id, g.name]));
    const toSummary = (kind: 'user' | 'group', grant: GrantRecord): GrantSummary => ({
      kind,
      targetId: grant.targetId,
      name: (kind === 'user' ? userNames : groupNames).get(grant.targetId) ?? 'Unknown',
      level: grant.level,
      grantedAt: grant.grantedAt.toISOString(),
    });
    return [...document.userGrants.map((g) => toSummary('user', g)), ...document.groupGrants.map((g) => toSummary('group', g))];
  }

  /** Revision-guarded grant array replacement on the active parent, re-checked per attempt. */
  async function updateGrants(identity: Identity, documentId: string, action: 'grantView' | 'revokeGrant', mutate: (document: DocumentRecord) => void) {
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      const document = await loadAuthorizedDocument(database, identity, documentId, action, clock.now());
      mutate(document);
      const result = await database.documents.updateOne(
        { _id: document._id, state: 'active', revision: document.revision },
        { $set: { userGrants: document.userGrants, groupGrants: document.groupGrants }, $inc: { revision: 1 } },
      );
      if (result.modifiedCount === 1) return;
    }
    throw conflict('DOCUMENT_BUSY', 'The document is busy. Please retry.');
  }

  router.get('/share-targets', async (req, res) => {
    if (!canGlobal(getIdentity(req), 'createDocument')) throw forbidden();
    const users = await database.users.find({}, { projection: { displayName: 1, role: 1 } }).sort({ displayName: 1 }).toArray();
    const groups = await database.groups.find({}, { projection: { name: 1 } }).sort({ nameNormalized: 1 }).toArray();
    res.json({
      data: {
        users: users.map((u) => ({ id: u._id, displayName: u.displayName, role: u.role })),
        groups: groups.map((g) => ({ id: g._id, name: g.name })),
      },
    });
  });

  router.get('/documents/:id/grants', async (req, res) => {
    const document = await loadAuthorizedDocument(database, getIdentity(req), param(req, 'id'), 'revokeGrant', clock.now());
    res.json({ data: await grantSummaries(document) });
  });

  router.put('/documents/:id/grants/:kind/:targetId', async (req, res) => {
    const identity = getIdentity(req);
    const documentId = param(req, 'id');
    // Authorize against the document before any target validation can leak information.
    const visible = await loadAuthorizedDocument(database, identity, documentId, 'grantView', clock.now());
    const kind = kindSchema.safeParse(param(req, 'kind'));
    const body = levelSchema.safeParse(req.body);
    const targetId = param(req, 'targetId');
    if (!kind.success || !body.success || !isUuid(targetId)) throw badRequest('INVALID_REQUEST', 'Choose a user or group and a view or edit permission.');
    const level = body.data.level;
    if (level === 'edit' && !canDocument(identity, visible, 'grantEdit', clock.now())) {
      throw forbidden('Editors can only give view access.');
    }
    if (kind.data === 'user') {
      const target = await database.users.findOne({ _id: targetId });
      if (!target) throw targetNotFound();
      if (target._id === visible.ownerId) throw badRequest('OWNER_GRANT', 'The owner already has access.');
      if (target.role === 'viewer' && level === 'edit') throw badRequest('VIEWER_EDIT_GRANT', 'Viewers can never be given edit access.');
    } else if (!(await database.groups.findOne({ _id: targetId }))) {
      throw targetNotFound();
    }
    const field = kind.data === 'user' ? 'userGrants' : 'groupGrants';
    await updateGrants(identity, documentId, 'grantView', (document) => {
      if (level === 'edit' && !canDocument(identity, document, 'grantEdit', clock.now())) throw forbidden('Editors can only give view access.');
      const grant: GrantRecord = { targetId, level, grantedBy: identity.user.id, grantedAt: clock.now() };
      document[field] = [...document[field].filter((g) => g.targetId !== targetId), grant];
    });
    const updated = await loadAuthorizedDocument(database, identity, documentId, 'grantView', clock.now());
    res.json({ data: await grantSummaries(updated) });
  });

  router.delete('/documents/:id/grants/:kind/:targetId', async (req, res) => {
    const identity = getIdentity(req);
    const documentId = param(req, 'id');
    await loadAuthorizedDocument(database, identity, documentId, 'revokeGrant', clock.now());
    const kind = kindSchema.safeParse(param(req, 'kind'));
    if (!kind.success) throw badRequest('INVALID_REQUEST', 'Unknown grant kind.');
    const field = kind.data === 'user' ? 'userGrants' : 'groupGrants';
    const targetId = param(req, 'targetId');
    let found = false;
    await updateGrants(identity, documentId, 'revokeGrant', (document) => {
      found = document[field].some((g) => g.targetId === targetId);
      document[field] = document[field].filter((g) => g.targetId !== targetId);
    });
    if (!found) throw new AppError(404, 'GRANT_NOT_FOUND', 'Permission not found.');
    res.status(204).end();
  });

  return router;
}

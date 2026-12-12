import { Router, type Request } from 'express';
import { z } from 'zod';
import { USER_ROLES, type GroupSummary } from '../../../shared/contracts.js';
import type { Clock } from '../config.js';
import type { Database } from '../db.js';
import { AppError, badRequest, conflict, forbidden, unauthenticated } from '../errors.js';
import type { GroupRecord } from '../models.js';
import { canGlobal, isUuid, resolveIdentity, toPublicUser } from '../policy.js';
import { getIdentity } from '../security.js';
import { randomUUID } from 'node:crypto';

// Administration API (plan §§6.4, 12.5). Role writes are serialized in-process and the
// acting admin is reauthorized inside the serialized operation.

const roleSchema = z.strictObject({ role: z.enum(USER_ROLES) });
const groupSchema = z.strictObject({ name: z.string().trim().min(1).max(64) });

const userNotFound = () => new AppError(404, 'USER_NOT_FOUND', 'User not found.');
const groupNotFound = () => new AppError(404, 'GROUP_NOT_FOUND', 'Group not found.');

function param(req: Request, name: string): string {
  const value = req.params[name];
  return typeof value === 'string' ? value : '';
}

export function createAdministrationRouter(deps: { database: Database; clock: Clock }): Router {
  const router = Router();
  const { database, clock } = deps;

  // Single-process serialization: each role change waits for the previous write outcome.
  let roleQueue: Promise<unknown> = Promise.resolve();
  function serialize<T>(operation: () => Promise<T>): Promise<T> {
    const run = roleQueue.then(operation, operation);
    roleQueue = run.catch(() => undefined);
    return run;
  }

  router.use('/admin', (req, _res, next) => {
    if (!canGlobal(getIdentity(req), 'changeRoles')) throw forbidden();
    next();
  });

  async function groupSummary(group: GroupRecord): Promise<GroupSummary> {
    const members = await database.users.find({ _id: { $in: group.memberIds } }, { projection: { displayName: 1 } }).sort({ displayName: 1 }).toArray();
    return { id: group._id, name: group.name, members: members.map((m) => ({ id: m._id, displayName: m.displayName })) };
  }

  router.get('/admin/users', async (_req, res) => {
    const users = await database.users.find().sort({ username: 1 }).toArray();
    res.json({ data: users.map(toPublicUser) });
  });

  router.patch('/admin/users/:id/role', async (req, res) => {
    const body = roleSchema.safeParse(req.body);
    if (!body.success) throw badRequest('INVALID_ROLE', 'Choose admin, editor or viewer.');
    const sessionId = getIdentity(req).sessionId;
    const targetId = param(req, 'id');
    const updated = await serialize(async () => {
      // Reload the acting session and administrator inside the serialized operation.
      const now = clock.now();
      const actor = await resolveIdentity(database, sessionId, now);
      if (!actor) throw unauthenticated();
      if (!canGlobal(actor, 'changeRoles')) throw forbidden();
      if (!isUuid(targetId)) throw userNotFound();
      const target = await database.users.findOne({ _id: targetId });
      if (!target) throw userNotFound();
      if (target._id === actor.user.id && body.data.role !== 'admin') {
        throw conflict('SELF_DEMOTION', 'Administrators cannot remove their own admin role.');
      }
      if (target.role === 'admin' && body.data.role !== 'admin' && (await database.users.countDocuments({ role: 'admin' })) <= 1) {
        throw conflict('LAST_ADMIN', 'At least one administrator must remain.');
      }
      const result = await database.users.updateOne({ _id: target._id, role: target.role }, { $set: { role: body.data.role, updatedAt: now } });
      if (result.matchedCount !== 1) throw conflict('USER_CHANGED', 'The user changed. Please retry.');
      return toPublicUser({ ...target, role: body.data.role });
    });
    res.json({ data: updated });
  });

  router.get('/admin/groups', async (_req, res) => {
    const groups = await database.groups.find().sort({ nameNormalized: 1 }).toArray();
    res.json({ data: await Promise.all(groups.map(groupSummary)) });
  });

  router.post('/admin/groups', async (req, res) => {
    const body = groupSchema.safeParse(req.body);
    if (!body.success) throw badRequest('INVALID_GROUP', 'Group names must be 1-64 characters.');
    const now = clock.now();
    const group: GroupRecord = {
      _id: randomUUID(),
      name: body.data.name,
      nameNormalized: body.data.name.normalize('NFKC').toLowerCase(),
      memberIds: [],
      createdAt: now,
      updatedAt: now,
    };
    try {
      await database.groups.insertOne(group);
    } catch (error) {
      if ((error as { code?: number }).code === 11000) throw conflict('GROUP_EXISTS', 'A group with this name already exists.');
      throw error;
    }
    res.status(201).json({ data: await groupSummary(group) });
  });

  async function changeMembership(req: Request, add: boolean): Promise<GroupSummary> {
    const groupId = param(req, 'id');
    const memberId = param(req, 'userId');
    if (!isUuid(groupId) || !(await database.groups.findOne({ _id: groupId }))) throw groupNotFound();
    if (!isUuid(memberId) || !(await database.users.findOne({ _id: memberId }))) throw userNotFound();
    const update = add ? { $addToSet: { memberIds: memberId } } : { $pull: { memberIds: memberId } };
    const group = await database.groups.findOneAndUpdate({ _id: groupId }, { ...update, $set: { updatedAt: clock.now() } }, { returnDocument: 'after' });
    if (!group) throw groupNotFound();
    return groupSummary(group);
  }

  router.put('/admin/groups/:id/members/:userId', async (req, res) => {
    res.json({ data: await changeMembership(req, true) });
  });

  router.delete('/admin/groups/:id/members/:userId', async (req, res) => {
    res.json({ data: await changeMembership(req, false) });
  });

  return router;
}

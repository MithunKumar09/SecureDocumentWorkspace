import { describe, expect, it } from 'vitest';
import type { UserRole } from '../shared/contracts.js';
import type { DocumentState, GrantLevel } from '../server/src/models.js';
import {
  canDocument,
  canGlobal,
  effectiveGrant,
  visibilityFilter,
  type DocumentAction,
  type Identity,
  type PolicyDocument,
} from '../server/src/policy.js';

// Pure decision tests for the plan §6.3 matrix. Integration tests prove routes use them.

const NOW = new Date('2026-12-12T08:00:00Z');
const OWNER = 'owner-id';

function identity(id: string, role: UserRole, groupIds: string[] = []): Identity {
  return { sessionId: 's', user: { id, username: id, displayName: id, role }, groupIds };
}

function doc(state: DocumentState, grants: { users?: [string, GrantLevel][]; groups?: [string, GrantLevel][] } = {}, purgeAt: Date | null = null): PolicyDocument {
  const at = NOW;
  return {
    ownerId: OWNER,
    state,
    purgeAt,
    userGrants: (grants.users ?? []).map(([targetId, level]) => ({ targetId, level, grantedBy: 'x', grantedAt: at })),
    groupGrants: (grants.groups ?? []).map(([targetId, level]) => ({ targetId, level, grantedBy: 'x', grantedAt: at })),
  };
}

type Column = 'admin' | 'editorOwner' | 'editorEdit' | 'editorView' | 'visibleViewer' | 'unrelated';
const COLUMNS: Column[] = ['admin', 'editorOwner', 'editorEdit', 'editorView', 'visibleViewer', 'unrelated'];

function subject(column: Column, state: DocumentState, purgeAt: Date | null = null): { who: Identity; document: PolicyDocument } {
  switch (column) {
    case 'admin':
      return { who: identity('admin-id', 'admin'), document: doc(state, {}, purgeAt) };
    case 'editorOwner':
      return { who: identity(OWNER, 'editor'), document: doc(state, {}, purgeAt) };
    case 'editorEdit':
      return { who: identity('ed', 'editor'), document: doc(state, { users: [['ed', 'edit']] }, purgeAt) };
    case 'editorView':
      return { who: identity('ed', 'editor'), document: doc(state, { users: [['ed', 'view']] }, purgeAt) };
    case 'visibleViewer':
      return { who: identity('vw', 'viewer'), document: doc(state, { users: [['vw', 'view']] }, purgeAt) };
    case 'unrelated':
      return { who: identity('nobody', 'editor'), document: doc(state, {}, purgeAt) };
  }
}

// Rows from plan §6.3 for active documents: [admin, editorOwner, editorEdit, editorView, visibleViewer, unrelated]
const ACTIVE_MATRIX: [DocumentAction, boolean[]][] = [
  ['view', [true, true, true, true, true, false]],
  ['download', [true, true, true, true, true, false]],
  ['readVersions', [true, true, true, true, true, false]],
  ['appendVersion', [true, true, true, false, false, false]],
  ['grantView', [true, true, false, false, false, false]],
  ['grantEdit', [true, false, false, false, false, false]],
  ['revokeGrant', [true, true, false, false, false, false]],
  ['manageLinks', [true, true, false, false, false, false]],
  ['softDelete', [true, true, false, false, false, false]],
  ['restore', [false, false, false, false, false, false]],
  ['purge', [false, false, false, false, false, false]],
];

const TRASH_MATRIX: [DocumentAction, boolean[]][] = [
  ['seeDeletionNotice', [true, true, true, true, true, false]],
  ['readTrashedContent', [true, true, false, false, false, false]],
  ['download', [true, true, false, false, false, false]],
  ['restore', [true, true, false, false, false, false]],
  ['purge', [true, true, false, false, false, false]],
  ['appendVersion', [false, false, false, false, false, false]],
  ['softDelete', [false, false, false, false, false, false]],
  ['grantView', [false, false, false, false, false, false]],
  ['manageLinks', [false, false, false, false, false, false]],
];

describe('active document matrix (plan §6.3)', () => {
  for (const [action, expected] of ACTIVE_MATRIX) {
    COLUMNS.forEach((column, index) => {
      it(`${column} ${expected[index] ? 'can' : 'cannot'} ${action}`, () => {
        const { who, document } = subject(column, 'active');
        expect(canDocument(who, document, action, NOW)).toBe(expected[index]);
      });
    });
  }
});

describe('trashed document matrix', () => {
  const purgeAt = new Date(NOW.getTime() + 60_000);
  for (const [action, expected] of TRASH_MATRIX) {
    COLUMNS.forEach((column, index) => {
      it(`${column} ${expected[index] ? 'can' : 'cannot'} ${action} in trash`, () => {
        const { who, document } = subject(column, 'trashed', purgeAt);
        expect(canDocument(who, document, action, NOW)).toBe(expected[index]);
      });
    });
  }

  it('denies everything at the seven-day deadline even before physical removal', () => {
    for (const column of COLUMNS) {
      const { who, document } = subject(column, 'trashed', NOW);
      for (const action of ['seeDeletionNotice', 'readTrashedContent', 'restore', 'purge', 'download'] as DocumentAction[]) {
        expect(canDocument(who, document, action, NOW)).toBe(false);
      }
    }
  });
});

describe('ownership, role caps and hidden states', () => {
  it('a demoted (viewer) owner keeps read-only visibility including trash content', () => {
    const owner = identity(OWNER, 'viewer');
    expect(canDocument(owner, doc('active'), 'view', NOW)).toBe(true);
    expect(canDocument(owner, doc('active'), 'appendVersion', NOW)).toBe(false);
    expect(canDocument(owner, doc('active'), 'softDelete', NOW)).toBe(false);
    expect(canDocument(owner, doc('active'), 'grantView', NOW)).toBe(false);
    const trashed = doc('trashed', {}, new Date(NOW.getTime() + 1000));
    expect(canDocument(owner, trashed, 'readTrashedContent', NOW)).toBe(true);
    expect(canDocument(owner, trashed, 'restore', NOW)).toBe(false);
  });

  it('a viewer with an edit grant (direct or group) can never mutate', () => {
    const viewer = identity('vw', 'viewer', ['g1']);
    expect(canDocument(viewer, doc('active', { users: [['vw', 'edit']] }), 'appendVersion', NOW)).toBe(false);
    expect(canDocument(viewer, doc('active', { groups: [['g1', 'edit']] }), 'appendVersion', NOW)).toBe(false);
    expect(canDocument(viewer, doc('active', { groups: [['g1', 'edit']] }), 'download', NOW)).toBe(true);
  });

  it('initializing and purging records are invisible to everyone, including admins', () => {
    for (const state of ['initializing', 'purging'] as DocumentState[]) {
      for (const column of COLUMNS) {
        const { who, document } = subject(column, state);
        expect(canDocument(who, document, 'view', NOW)).toBe(false);
        expect(canDocument(who, document, 'download', NOW)).toBe(false);
      }
    }
  });
});

describe('effective grant = max(direct, current groups)', () => {
  it('combines direct and group grants generously', () => {
    const editor = identity('ed', 'editor', ['g1', 'g2']);
    expect(effectiveGrant(editor, doc('active', { users: [['ed', 'view']], groups: [['g2', 'edit']] }))).toBe('edit');
    expect(effectiveGrant(editor, doc('active', { users: [['ed', 'edit']], groups: [['g1', 'view']] }))).toBe('edit');
    expect(effectiveGrant(editor, doc('active', { groups: [['g1', 'view']] }))).toBe('view');
    expect(effectiveGrant(editor, doc('active', { groups: [['other', 'edit']] }))).toBe('none');
  });

  it('group access disappears when the membership is gone', () => {
    const document = doc('active', { groups: [['g1', 'edit']] });
    expect(canDocument(identity('ed', 'editor', ['g1']), document, 'appendVersion', NOW)).toBe(true);
    expect(canDocument(identity('ed', 'editor', []), document, 'view', NOW)).toBe(false);
  });
});

describe('global actions and predicates', () => {
  it('only admins and editors create; only admins administer', () => {
    expect(canGlobal(identity('a', 'admin'), 'createDocument')).toBe(true);
    expect(canGlobal(identity('e', 'editor'), 'createDocument')).toBe(true);
    expect(canGlobal(identity('v', 'viewer'), 'createDocument')).toBe(false);
    for (const action of ['changeRoles', 'manageGroups'] as const) {
      expect(canGlobal(identity('a', 'admin'), action)).toBe(true);
      expect(canGlobal(identity('e', 'editor'), action)).toBe(false);
      expect(canGlobal(identity('v', 'viewer'), action)).toBe(false);
    }
  });

  it('builds a default-deny visibility predicate for non-admins', () => {
    expect(visibilityFilter(identity('a', 'admin'), ['active'])).toEqual({ state: 'active' });
    expect(visibilityFilter(identity('e', 'editor', ['g1']), ['active'])).toEqual({
      state: 'active',
      $or: [{ ownerId: 'e' }, { 'userGrants.targetId': 'e' }, { 'groupGrants.targetId': { $in: ['g1'] } }],
    });
    expect(visibilityFilter(identity('v', 'viewer'), ['active', 'trashed'])).toEqual({
      state: { $in: ['active', 'trashed'] },
      $or: [{ ownerId: 'v' }, { 'userGrants.targetId': 'v' }],
    });
  });
});

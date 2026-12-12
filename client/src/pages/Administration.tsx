import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { USER_ROLES, type GroupSummary, type PublicUser, type UserRole } from '../../../shared/contracts';
import { ApiError, apiRequest } from '../api';

// Admin screen: role changes and group membership. The server re-checks admin rights.

export function Administration({ onUnauthorized, onSelfChanged }: { onUnauthorized: () => void; onSelfChanged: () => void }) {
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [groups, setGroups] = useState<GroupSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [groupName, setGroupName] = useState('');

  const load = useCallback(async () => {
    try {
      const [u, g] = await Promise.all([apiRequest<{ data: PublicUser[] }>('/admin/users'), apiRequest<{ data: GroupSummary[] }>('/admin/groups')]);
      setUsers(u.data);
      setGroups(g.data);
      setError(null);
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401) return onUnauthorized();
      if (caught instanceof ApiError && caught.status === 403) return onSelfChanged();
      setError(caught instanceof ApiError ? caught.message : 'Unable to load administration data.');
    } finally {
      setLoading(false);
    }
  }, [onUnauthorized, onSelfChanged]);
  useEffect(() => void load(), [load]);

  async function run(action: () => Promise<unknown>, success: string) {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      await action();
      setNotice(success);
      await load();
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401) return onUnauthorized();
      setError(caught instanceof ApiError ? caught.message : 'The change could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  function submitGroup(event: FormEvent) {
    event.preventDefault();
    if (!groupName.trim()) return setError('Enter a group name.');
    void run(() => apiRequest('/admin/groups', { method: 'POST', body: JSON.stringify({ name: groupName.trim() }) }), 'Group created.').then(() => setGroupName(''));
  }

  if (loading) return <p role="status">Loading administration…</p>;
  return (
    <section aria-labelledby="admin-title">
      <h2 id="admin-title">Administration</h2>
      <div aria-live="polite">
        {error && <p className="error" role="alert">{error}</p>}
        {notice && <p className="notice">{notice}</p>}
      </div>
      <h3>Users and roles</h3>
      <div className="table-wrap">
        <table>
          <thead><tr><th>User</th><th>Username</th><th>Role</th></tr></thead>
          <tbody>
            {users.map((user) => (
              <tr key={user.id}>
                <td data-label="User">{user.displayName}</td>
                <td data-label="Username">{user.username}</td>
                <td data-label="Role">
                  <label className="sr-only" htmlFor={`role-${user.id}`}>Role for {user.displayName}</label>
                  <select id={`role-${user.id}`} value={user.role} disabled={busy} onChange={(e) =>
                    void run(() => apiRequest(`/admin/users/${user.id}/role`, { method: 'PATCH', body: JSON.stringify({ role: e.target.value as UserRole }) }), `${user.displayName} is now ${e.target.value}.`)
                  }>
                    {USER_ROLES.map((role) => <option key={role} value={role}>{role}</option>)}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h3>Groups</h3>
      <form className="inline-form" onSubmit={submitGroup}>
        <label htmlFor="group-name">New group</label>
        <input id="group-name" value={groupName} maxLength={64} onChange={(e) => setGroupName(e.target.value)} />
        <button className="primary" disabled={busy}>Create group</button>
      </form>
      {groups.length === 0 && <p className="empty">No groups yet.</p>}
      {groups.map((group) => {
        const outside = users.filter((user) => !group.members.some((member) => member.id === user.id));
        return (
          <div key={group.id} className="card">
            <h4>{group.name}</h4>
            <ul>
              {group.members.length === 0 && <li className="empty">No members.</li>}
              {group.members.map((member) => (
                <li key={member.id}>
                  {member.displayName}{' '}
                  <button disabled={busy} onClick={() => void run(() => apiRequest(`/admin/groups/${group.id}/members/${member.id}`, { method: 'DELETE' }), `${member.displayName} removed.`)}>Remove</button>
                </li>
              ))}
            </ul>
            {outside.length > 0 && (
              <>
                <label className="sr-only" htmlFor={`add-${group.id}`}>Add member to {group.name}</label>
                <select id={`add-${group.id}`} value="" disabled={busy} onChange={(e) => e.target.value &&
                  void run(() => apiRequest(`/admin/groups/${group.id}/members/${e.target.value}`, { method: 'PUT' }), 'Member added.')}>
                  <option value="">Add member…</option>
                  {outside.map((user) => <option key={user.id} value={user.id}>{user.displayName}</option>)}
                </select>
              </>
            )}
          </div>
        );
      })}
    </section>
  );
}

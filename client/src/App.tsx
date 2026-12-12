import { useEffect, useState } from 'react';
import type { SessionInfo } from '../../shared/contracts';
import { ApiError, apiRequest } from './api';
import { Login } from './pages/Login';

type SessionState = { status: 'loading' } | { status: 'anonymous' } | { status: 'signedIn'; session: SessionInfo } | { status: 'error'; message: string };

// Foundation shell (Phase 1). The full workspace UI is delivered in Phase 5.
export function App() {
  const [state, setState] = useState<SessionState>({ status: 'loading' });

  async function restore(signal?: AbortSignal) {
    setState({ status: 'loading' });
    try {
      const result = await apiRequest<{ data: SessionInfo }>('/auth/me', signal ? { signal } : {});
      setState({ status: 'signedIn', session: result.data });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      if (error instanceof ApiError && error.status === 401) setState({ status: 'anonymous' });
      else setState({ status: 'error', message: error instanceof Error ? error.message : 'Unable to load session.' });
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void restore(controller.signal);
    return () => controller.abort();
  }, []);

  async function signOut() {
    try {
      await apiRequest<void>('/auth/logout', { method: 'POST' });
    } finally {
      setState({ status: 'anonymous' });
    }
  }

  if (state.status === 'loading') return <p className="status" role="status">Loading…</p>;
  if (state.status === 'error')
    return (
      <main className="status">
        <p role="alert">{state.message}</p>
        <button onClick={() => void restore()}>Retry</button>
      </main>
    );
  if (state.status === 'anonymous') return <Login onSignedIn={(session) => setState({ status: 'signedIn', session })} />;

  const { user } = state.session;
  return (
    <main className="shell">
      <header className="topbar">
        <strong>Secure Document Workspace</strong>
        <span>
          {user.displayName} · {user.role}
        </span>
        <button onClick={() => void signOut()}>Sign out</button>
      </header>
      <p className="status">Workspace interface is delivered in a later phase.</p>
    </main>
  );
}

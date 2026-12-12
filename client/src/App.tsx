import { useCallback, useEffect, useState } from 'react';
import type { SessionInfo } from '../../shared/contracts';
import { ApiError, apiRequest } from './api';
import { Login } from './pages/Login';
import { PublicViewer } from './pages/PublicViewer';
import { Administration } from './pages/Administration';
import { DocumentsView } from './pages/Workspace';

type SessionState = { status: 'loading' } | { status: 'anonymous' } | { status: 'signedIn'; session: SessionInfo } | { status: 'error'; message: string };

export function App() {
  // Anonymous share links never restore or use a session.
  if (window.location.pathname === '/share') return <PublicViewer />;
  return <Workspace />;
}

function Workspace() {
  const [state, setState] = useState<SessionState>({ status: 'loading' });
  const [view, setView] = useState<'documents' | 'trash' | 'admin'>('documents');
  // Any 401 drops back to login; role changes are re-read from /auth/me.
  const onUnauthorized = useCallback(() => setState({ status: 'anonymous' }), []);
  const refreshSession = useCallback(() => {
    void restore();
    setView('documents');
  }, []);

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
        <nav aria-label="Main">
          <button aria-current={view === 'documents' ? 'page' : undefined} onClick={() => setView('documents')}>Documents</button>
          <button aria-current={view === 'trash' ? 'page' : undefined} onClick={() => setView('trash')}>Trash</button>
          {state.session.capabilities.administer && (
            <button aria-current={view === 'admin' ? 'page' : undefined} onClick={() => setView('admin')}>Administration</button>
          )}
        </nav>
        <span>
          {user.displayName} · {user.role}
        </span>
        <button onClick={() => void signOut()}>Sign out</button>
      </header>
      {view === 'admin' ? (
        <Administration onUnauthorized={onUnauthorized} onSelfChanged={refreshSession} />
      ) : (
        <DocumentsView key={view} session={state.session} scope={view} onUnauthorized={onUnauthorized} />
      )}
    </main>
  );
}

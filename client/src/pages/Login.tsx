import { useState, type FormEvent } from 'react';
import type { SessionInfo } from '../../../shared/contracts';
import { ApiError, apiRequest } from '../api';

export function Login({ onSignedIn }: { onSignedIn: (session: SessionInfo) => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    if (!username.trim() || !password) {
      setError('Enter your username and password.');
      return;
    }
    setPending(true);
    setError(null);
    try {
      const result = await apiRequest<{ data: SessionInfo }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      onSignedIn(result.data);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Sign-in failed. Please retry.');
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="login">
      <form className="card login-card" onSubmit={submit} noValidate aria-describedby={error ? 'login-error' : undefined}>
        <h1>Secure Document Workspace</h1>
        <label htmlFor="username">Username</label>
        <input id="username" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} />
        <label htmlFor="password">Password</label>
        <input
          id="password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {error && (
          <p id="login-error" className="error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="primary" disabled={pending}>
          {pending ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </main>
  );
}

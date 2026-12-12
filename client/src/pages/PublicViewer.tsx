import { useEffect, useRef, useState } from 'react';
import { API_BASE, CSRF_HEADER, type ApiErrorBody, type PublicLinkInfo } from '../../../shared/contracts';

// Anonymous view-only viewer (plan §11.3). The fragment token is the only authority; no
// session cookie is sent. Polls every 3 s and tears everything down on expiry or revocation.

type ViewState =
  | { status: 'loading' }
  | { status: 'viewing'; info: PublicLinkInfo; text: string | null; blobUrl: string | null; remainingMs: number }
  | { status: 'ended'; reason: 'expired' | 'revoked' | 'invalid' }
  | { status: 'unavailable' };

class LinkError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
  }
}

async function post(path: string, token: string, signal: AbortSignal): Promise<Response> {
  const response = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', [CSRF_HEADER]: '1' },
    body: JSON.stringify({ token }),
    credentials: 'omit',
    cache: 'no-store',
    signal,
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as ApiErrorBody | null;
    throw new LinkError(response.status, body?.error.code ?? 'UNAVAILABLE');
  }
  return response;
}

function endReason(error: unknown): 'expired' | 'revoked' | 'invalid' | null {
  if (!(error instanceof LinkError)) return null;
  if (error.code === 'LINK_EXPIRED') return 'expired';
  if (error.code === 'LINK_REVOKED') return 'revoked';
  if (error.status === 404) return 'invalid';
  return null;
}

export function PublicViewer() {
  const [state, setState] = useState<ViewState>({ status: 'loading' });
  const blobUrl = useRef<string | null>(null);

  useEffect(() => {
    const token = window.location.hash.slice(1);
    const controller = new AbortController();
    let generation = 0; // invalidates stale responses after teardown
    let poll: number | undefined;
    let expiryTimer: number | undefined;
    let ended = false;

    const teardown = (next: ViewState) => {
      if (ended) return;
      ended = true;
      generation += 1;
      controller.abort();
      window.clearInterval(poll);
      window.clearTimeout(expiryTimer);
      if (blobUrl.current) URL.revokeObjectURL(blobUrl.current); // frame is detached by the state change
      blobUrl.current = null;
      setState(next);
    };

    const check = async () => {
      const mine = generation;
      try {
        const started = Date.now();
        const info = (await (await post('/public/resolve', token, controller.signal)).json()).data as PublicLinkInfo;
        if (mine !== generation) return;
        const elapsed = Date.now() - started;
        // Server-relative remaining time, reduced by request time to stay conservative.
        const remainingMs = new Date(info.expiresAt).getTime() - new Date(info.serverTime).getTime() - elapsed;
        if (remainingMs <= 0) return teardown({ status: 'ended', reason: 'expired' });
        window.clearTimeout(expiryTimer);
        expiryTimer = window.setTimeout(() => teardown({ status: 'ended', reason: 'expired' }), remainingMs);
        setState((current) => (current.status === 'viewing' ? { ...current, info, remainingMs } : current));
        return { info, remainingMs };
      } catch (error) {
        if (mine !== generation) return;
        const reason = endReason(error);
        // Fail closed: any uncertain answer ends access.
        teardown(reason ? { status: 'ended', reason } : { status: 'unavailable' });
        return undefined;
      }
    };

    const start = async () => {
      if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return teardown({ status: 'ended', reason: 'invalid' });
      const resolved = await check();
      if (!resolved || ended) return;
      const mine = generation;
      try {
        const response = await post('/public/content', token, controller.signal);
        const blob = await response.blob();
        if (mine !== generation) return;
        if (resolved.info.type === 'pdf') {
          const url = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
          blobUrl.current = url;
          setState({ status: 'viewing', info: resolved.info, text: null, blobUrl: url, remainingMs: resolved.remainingMs });
        } else {
          setState({ status: 'viewing', info: resolved.info, text: await blob.text(), blobUrl: null, remainingMs: resolved.remainingMs });
        }
        poll = window.setInterval(() => void check(), 3000);
      } catch (error) {
        if (mine !== generation) return;
        const reason = endReason(error);
        teardown(reason ? { status: 'ended', reason } : { status: 'unavailable' });
      }
    };

    const revalidate = () => {
      if (!ended && document.visibilityState === 'visible') void check();
    };
    document.addEventListener('visibilitychange', revalidate);
    window.addEventListener('focus', revalidate);
    window.addEventListener('pageshow', revalidate);
    void start();
    return () => {
      document.removeEventListener('visibilitychange', revalidate);
      window.removeEventListener('focus', revalidate);
      window.removeEventListener('pageshow', revalidate);
      teardown({ status: 'loading' });
    };
  }, []);

  if (state.status === 'loading') return <p className="status" role="status">Opening shared document…</p>;
  if (state.status === 'unavailable')
    return <main className="status"><p role="alert">The shared document is temporarily unavailable. Reload to try again.</p></main>;
  if (state.status === 'ended') {
    const message = state.reason === 'expired' ? 'This link has expired.' : state.reason === 'revoked' ? 'This link is no longer available.' : 'This link is not valid.';
    return <main className="status"><h1>Link expired</h1><p role="alert">{message}</p></main>;
  }
  return (
    <main className="shell">
      <header className="topbar">
        <strong>{state.info.filename}</strong>
        <span role="timer">View only · access ends {new Date(state.info.expiresAt).toLocaleTimeString()}</span>
      </header>
      {state.blobUrl ? (
        <iframe title={state.info.filename} src={state.blobUrl} style={{ width: '100%', height: '80vh', border: 0 }}>
          Your browser cannot display PDF documents.
        </iframe>
      ) : (
        <pre style={{ whiteSpace: 'pre-wrap', padding: '1rem' }}>{state.text}</pre>
      )}
    </main>
  );
}

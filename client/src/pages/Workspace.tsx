import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  API_BASE,
  CSRF_HEADER,
  DOCUMENT_TYPES,
  FILE_NAME_HEADER,
  LINK_DURATIONS_MINUTES,
  MAX_FILE_BYTES,
  type ApiPage,
  type DocumentDetail,
  type DocumentListItem,
  type DocumentSummary,
  type GrantSummary,
  type LinkSummary,
  type SessionInfo,
  type VersionSummary,
} from '../../../shared/contracts';
import { ApiError, apiRequest } from '../api';

// Workspace UI (plan §13). Capabilities only shape the UI; the server authorizes everything.

const PAGE_SIZE = 20;

export function formatSize(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${(bytes / 1000).toFixed(1)} kB`;
  return `${(bytes / 1_000_000).toFixed(2)} MB`;
}

const formatDate = (iso: string) => new Date(iso).toLocaleString();
const message = (error: unknown) => (error instanceof ApiError ? error.message : 'Something went wrong. Please retry.');

export async function uploadFile(path: string, file: File): Promise<void> {
  if (file.size > MAX_FILE_BYTES) throw new ApiError(413, 'FILE_TOO_LARGE', 'Only PDF, CSV and TXT files up to 5 MB are accepted.');
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { [CSRF_HEADER]: '1', 'Content-Type': 'application/octet-stream', [FILE_NAME_HEADER]: encodeURIComponent(file.name) },
      body: file,
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'The server could not be reached. Please retry.');
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: { code: string; message: string } } | null;
    throw new ApiError(response.status, body?.error?.code ?? 'UPLOAD_FAILED', body?.error?.message ?? 'Upload failed.');
  }
}

function Pagination({ page, total, onPage }: { page: number; total: number; onPage: (page: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (pages <= 1) return null;
  return (
    <nav className="pagination" aria-label="Pagination">
      <button disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
      {Array.from({ length: pages }, (_, index) => index + 1).map((n) => (
        <button key={n} aria-current={n === page ? 'page' : undefined} className={n === page ? 'current' : ''} onClick={() => onPage(n)}>
          {n}
        </button>
      ))}
      <button disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</button>
    </nav>
  );
}

function useDocumentList(scope: 'documents' | 'trash', onUnauthorized: () => void) {
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [type, setType] = useState('');
  const [page, setPage] = useState(1);
  const [state, setState] = useState<{ loading: boolean; error: string | null; items: DocumentListItem[]; total: number }>({ loading: true, error: null, items: [], total: 0 });
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [query]);
  useEffect(() => setPage(1), [debounced, type]);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
    if (scope === 'trash') params.set('scope', 'trash');
    if (debounced) params.set('q', debounced);
    if (type) params.set('type', type);
    setState((current) => ({ ...current, loading: true, error: null }));
    apiRequest<ApiPage<DocumentListItem>>(`/documents?${params}`, { signal: controller.signal })
      .then((result) => setState({ loading: false, error: null, items: result.data, total: result.pagination.total }))
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        if (error instanceof ApiError && error.status === 401) return onUnauthorized();
        setState((current) => ({ ...current, loading: false, error: message(error) }));
      });
    return () => controller.abort(); // stale responses are discarded
  }, [scope, debounced, type, page, reload, onUnauthorized]);

  return { query, setQuery, type, setType, page, setPage, ...state, refresh: () => setReload((n) => n + 1), filtered: !!(debounced || type) };
}

export function DocumentsView({ session, scope, onUnauthorized }: { session: SessionInfo; scope: 'documents' | 'trash'; onUnauthorized: () => void }) {
  const list = useDocumentList(scope, onUnauthorized);
  const [selected, setSelected] = useState<string | null>(null);
  const [uploadState, setUploadState] = useState<{ pending: boolean; error: string | null; notice: string | null }>({ pending: false, error: null, notice: null });
  const fileInput = useRef<HTMLInputElement>(null);

  async function onUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || uploadState.pending) return;
    setUploadState({ pending: true, error: null, notice: null });
    try {
      await uploadFile('/documents', file);
      setUploadState({ pending: false, error: null, notice: `Uploaded ${file.name}.` });
      list.refresh();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return onUnauthorized();
      setUploadState({ pending: false, error: message(error), notice: null });
    }
  }

  return (
    <section aria-labelledby="list-title">
      <div className="toolbar">
        <h2 id="list-title">{scope === 'trash' ? 'Trash' : 'Documents'}</h2>
        <label className="sr-only" htmlFor="search">Search by filename</label>
        <input id="search" type="search" placeholder="Search by filename" value={list.query} maxLength={100} onChange={(e) => list.setQuery(e.target.value)} />
        <label className="sr-only" htmlFor="type">File type</label>
        <select id="type" value={list.type} onChange={(e) => list.setType(e.target.value)}>
          <option value="">All types</option>
          {DOCUMENT_TYPES.map((t) => <option key={t} value={t}>{t.toUpperCase()}</option>)}
        </select>
        {scope === 'documents' && session.capabilities.createDocument && (
          <>
            <input ref={fileInput} type="file" accept=".pdf,.csv,.txt" hidden onChange={onUpload} />
            <button className="primary" disabled={uploadState.pending} onClick={() => fileInput.current?.click()}>
              {uploadState.pending ? 'Uploading…' : 'Upload document'}
            </button>
          </>
        )}
      </div>
      <div aria-live="polite">
        {uploadState.error && <p className="error" role="alert">{uploadState.error}</p>}
        {uploadState.notice && <p className="notice">{uploadState.notice}</p>}
      </div>
      {list.error ? (
        <div className="error" role="alert">{list.error} <button onClick={list.refresh}>Retry</button></div>
      ) : list.loading && list.items.length === 0 ? (
        <div className="skeleton" role="status" aria-label="Loading documents"><div /><div /><div /></div>
      ) : list.items.length === 0 ? (
        <p className="empty">{list.filtered ? 'No documents match your search.' : scope === 'trash' ? 'Trash is empty.' : 'No documents yet.'}</p>
      ) : (
        <div className="table-wrap" aria-busy={list.loading}>
          <table>
            <thead>
              <tr><th>Name</th><th>Type</th><th>Size</th><th>Owner</th><th>{scope === 'trash' ? 'Deleted' : 'Updated'}</th><th><span className="sr-only">Actions</span></th></tr>
            </thead>
            <tbody>
              {list.items.map((item) =>
                item.state === 'deleted' ? (
                  <tr key={item.id} className="tombstone">
                    <td data-label="Name">{item.filename}</td>
                    <td colSpan={5}>Deleted by {item.deletedBy.displayName} on {formatDate(item.deletedAt)}</td>
                  </tr>
                ) : (
                  <tr key={item.id}>
                    <td data-label="Name"><button className="link" onClick={() => setSelected(item.id)}>{item.filename}</button></td>
                    <td data-label="Type"><span className={`badge ${item.type}`}>{item.type.toUpperCase()}</span></td>
                    <td data-label="Size">{formatSize(item.size)}</td>
                    <td data-label="Owner">{item.owner.displayName}</td>
                    <td data-label={scope === 'trash' ? 'Deleted' : 'Updated'}>{formatDate(scope === 'trash' && item.deletedAt ? item.deletedAt : item.updatedAt)}</td>
                    <td>
                      {item.capabilities.download && item.latestVersion.id && (
                        <a href={`${API_BASE}/documents/${item.id}/versions/${item.latestVersion.id}/download`}>Download</a>
                      )}
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      )}
      <Pagination page={list.page} total={list.total} onPage={list.setPage} />
      {selected && (
        <DocumentPanel
          documentId={selected}
          onClose={() => setSelected(null)}
          onChanged={list.refresh}
          onUnauthorized={onUnauthorized}
        />
      )}
    </section>
  );
}

function DocumentPanel({ documentId, onClose, onChanged, onUnauthorized }: { documentId: string; onClose: () => void; onChanged: () => void; onUnauthorized: () => void }) {
  const [detail, setDetail] = useState<DocumentDetail | null>(null);
  const [versions, setVersions] = useState<VersionSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const dialog = useRef<HTMLDivElement>(null);

  const handle = useCallback(
    (caught: unknown) => {
      if (caught instanceof ApiError && caught.status === 401) return onUnauthorized();
      if (caught instanceof ApiError && caught.status === 404) {
        onChanged();
        return onClose(); // access is gone: close the inaccessible panel
      }
      setError(message(caught));
    },
    [onUnauthorized, onChanged, onClose],
  );

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      apiRequest<{ data: DocumentDetail }>(`/documents/${documentId}`, { signal: controller.signal }),
      apiRequest<{ data: VersionSummary[] }>(`/documents/${documentId}/versions`, { signal: controller.signal }),
    ])
      .then(([d, v]) => {
        setDetail(d.data);
        setVersions(v.data);
      })
      .catch((caught: unknown) => {
        if (!(caught instanceof DOMException && caught.name === 'AbortError')) handle(caught);
      });
    return () => controller.abort();
  }, [documentId, reload, handle]);

  useEffect(() => {
    dialog.current?.focus();
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function act(run: () => Promise<unknown>, after: 'reload' | 'close') {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await run();
      onChanged();
      if (after === 'close') onClose();
      else setReload((n) => n + 1);
    } catch (caught) {
      handle(caught);
    } finally {
      setBusy(false);
    }
  }

  const caps = detail?.capabilities;
  return (
    <div className="overlay" onClick={onClose}>
      <div className="panel" role="dialog" aria-modal="true" aria-labelledby="panel-title" tabIndex={-1} ref={dialog} onClick={(e) => e.stopPropagation()}>
        <button className="close" onClick={onClose} aria-label="Close">×</button>
        {!detail ? (
          error ? <p className="error" role="alert">{error}</p> : <p role="status">Loading…</p>
        ) : (
          <>
            <h2 id="panel-title">{detail.filename}</h2>
            <p className="meta">
              {detail.type.toUpperCase()} · {formatSize(detail.size)} · owner {detail.owner.displayName} · created {formatDate(detail.createdAt)} · updated {formatDate(detail.updatedAt)}
              {detail.state === 'trashed' && detail.purgeAt && <> · <strong>in trash, removed permanently {formatDate(detail.purgeAt)}</strong></>}
            </p>
            {error && <p className="error" role="alert">{error}</p>}
            <div className="actions">
              {caps?.appendVersion && (
                <label className="button">
                  {busy ? 'Working…' : 'Upload new version'}
                  <input type="file" accept={`.${detail.type}`} hidden disabled={busy} onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) void act(() => uploadFile(`/documents/${documentId}/versions`, file), 'reload');
                  }} />
                </label>
              )}
              {caps?.softDelete && (
                <button className="danger" disabled={busy} onClick={() => window.confirm(`Move "${detail.filename}" to trash?`) && void act(() => apiRequest(`/documents/${documentId}`, { method: 'DELETE' }), 'close')}>
                  Move to trash
                </button>
              )}
              {caps?.restore && (
                <button className="primary" disabled={busy} onClick={() => void act(() => apiRequest(`/documents/${documentId}/restore`, { method: 'POST' }), 'close')}>Restore</button>
              )}
              {caps?.purge && (
                <button className="danger" disabled={busy} onClick={() => window.confirm(`Permanently delete "${detail.filename}" and all versions? This cannot be undone.`) && void act(() => apiRequest(`/documents/${documentId}/permanent`, { method: 'DELETE' }), 'close')}>
                  Delete permanently
                </button>
              )}
            </div>
            <h3>Version history</h3>
            <ul className="versions">
              {versions.map((version) => (
                <li key={version.id}>
                  v{version.number} · {version.originalFilename} · {formatSize(version.size)} · {version.uploadedBy.displayName} · {formatDate(version.createdAt)}{' '}
                  {caps?.download && <a href={`${API_BASE}/documents/${documentId}/versions/${version.id}/download`}>Download</a>}
                </li>
              ))}
            </ul>
            {detail.state === 'active' && caps?.grantView && <SharingSection documentId={documentId} canGrantEdit={!!caps.grantEdit} onError={handle} />}
            {detail.state === 'active' && caps?.manageLinks && <LinksSection documentId={documentId} onError={handle} />}
          </>
        )}
      </div>
    </div>
  );
}

interface ShareTargets {
  users: { id: string; displayName: string; role: string }[];
  groups: { id: string; name: string }[];
}

function SharingSection({ documentId, canGrantEdit, onError }: { documentId: string; canGrantEdit: boolean; onError: (error: unknown) => void }) {
  const [grants, setGrants] = useState<GrantSummary[]>([]);
  const [targets, setTargets] = useState<ShareTargets>({ users: [], groups: [] });
  const [target, setTarget] = useState('');
  const [level, setLevel] = useState<'view' | 'edit'>('view');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [g, t] = await Promise.all([
        apiRequest<{ data: GrantSummary[] }>(`/documents/${documentId}/grants`),
        apiRequest<{ data: ShareTargets }>('/share-targets'),
      ]);
      setGrants(g.data);
      setTargets(t.data);
    } catch (error) {
      onError(error);
    }
  }, [documentId, onError]);
  useEffect(() => void load(), [load]);

  const [kind, targetId] = target.split(':') as ['user' | 'group' | '', string | undefined];
  const targetIsViewer = kind === 'user' && targets.users.find((u) => u.id === targetId)?.role === 'viewer';
  const editAllowed = canGrantEdit && !targetIsViewer;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!kind || !targetId || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      await apiRequest(`/documents/${documentId}/grants/${kind}/${targetId}`, { method: 'PUT', body: JSON.stringify({ level: editAllowed ? level : 'view' }) });
      setNotice('Access updated.');
      await load();
    } catch (error) {
      if (error instanceof ApiError && (error.status === 400 || error.status === 403)) setNotice(error.message);
      else onError(error);
    } finally {
      setBusy(false);
    }
  }

  async function revoke(grant: GrantSummary) {
    setBusy(true);
    try {
      await apiRequest(`/documents/${documentId}/grants/${grant.kind}/${grant.targetId}`, { method: 'DELETE' });
      await load();
    } catch (error) {
      onError(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <h3>Sharing</h3>
      <ul>
        {grants.length === 0 && <li className="empty">Not shared with anyone.</li>}
        {grants.map((grant) => (
          <li key={`${grant.kind}:${grant.targetId}`}>
            {grant.kind === 'group' ? 'Group ' : ''}{grant.name} · can {grant.level}{' '}
            <button disabled={busy} onClick={() => void revoke(grant)}>Remove</button>
          </li>
        ))}
      </ul>
      <form className="inline-form" onSubmit={submit}>
        <label htmlFor="share-target">Share with</label>
        <select id="share-target" value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="">Choose a user or group</option>
          <optgroup label="Users">{targets.users.map((u) => <option key={u.id} value={`user:${u.id}`}>{u.displayName} ({u.role})</option>)}</optgroup>
          <optgroup label="Groups">{targets.groups.map((g) => <option key={g.id} value={`group:${g.id}`}>{g.name}</option>)}</optgroup>
        </select>
        <label htmlFor="share-level">Permission</label>
        <select id="share-level" value={editAllowed ? level : 'view'} onChange={(e) => setLevel(e.target.value as 'view' | 'edit')}>
          <option value="view">Can view</option>
          <option value="edit" disabled={!editAllowed}>Can edit{editAllowed ? '' : ' (not allowed)'}</option>
        </select>
        <button className="primary" disabled={!target || busy}>Share</button>
      </form>
      {notice && <p className="notice" role="status">{notice}</p>}
    </section>
  );
}

function LinksSection({ documentId, onError }: { documentId: string; onError: (error: unknown) => void }) {
  const [links, setLinks] = useState<LinkSummary[]>([]);
  const [minutes, setMinutes] = useState<number>(15);
  const [created, setCreated] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setLinks((await apiRequest<{ data: LinkSummary[] }>(`/documents/${documentId}/links`)).data);
    } catch (error) {
      onError(error);
    }
  }, [documentId, onError]);
  useEffect(() => void load(), [load]);

  async function create() {
    setBusy(true);
    try {
      const result = await apiRequest<{ data: { url: string } }>(`/documents/${documentId}/links`, { method: 'POST', body: JSON.stringify({ minutes }) });
      setCreated(result.data.url); // shown once; never stored
      await load();
    } catch (error) {
      onError(error);
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    setBusy(true);
    try {
      await apiRequest(`/documents/${documentId}/links/${id}`, { method: 'DELETE' });
      await load();
    } catch (error) {
      onError(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <h3>Temporary view-only links</h3>
      <div className="inline-form">
        <label htmlFor="link-duration">Valid for</label>
        <select id="link-duration" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
          {LINK_DURATIONS_MINUTES.map((m) => <option key={m} value={m}>{m === 1440 ? '24 hours' : m === 60 ? '1 hour' : `${m} minute${m === 1 ? '' : 's'}`}</option>)}
        </select>
        <button className="primary" disabled={busy} onClick={() => void create()}>Create link</button>
      </div>
      {created && (
        <p className="notice" role="status">
          Copy this link now; it will not be shown again: <input readOnly value={created} aria-label="New link" onFocus={(e) => e.target.select()} />{' '}
          <button onClick={() => void navigator.clipboard?.writeText(created)}>Copy</button>
        </p>
      )}
      <ul>
        {links.length === 0 && <li className="empty">No active links.</li>}
        {links.map((link) => (
          <li key={link.id}>
            Version {link.versionNumber} · expires {formatDate(link.expiresAt)} <button disabled={busy} onClick={() => void revoke(link.id)}>End now</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export type { DocumentSummary };

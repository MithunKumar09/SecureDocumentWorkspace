// Browser walkthrough (plan §17.4) driven over the Chrome DevTools Protocol with Node 22's
// built-in WebSocket. Usage: node walkthrough.mjs <chromePath> <outDir> <workDir>
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const [chromePath, outDir, workDir] = process.argv.slice(2);
const BASE = 'http://127.0.0.1:3001';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
mkdirSync(outDir, { recursive: true });
mkdirSync(path.join(workDir, 'files'), { recursive: true });

function record(step, ok, detail = '') {
  results.push({ step, outcome: ok ? 'PASS' : 'FAIL', detail, at: new Date().toISOString() });
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${step}${detail ? ' | ' + detail : ''}`);
}
async function step(name, fn) {
  try {
    const detail = await fn();
    record(name, true, typeof detail === 'string' ? detail : '');
  } catch (error) {
    record(name, false, error instanceof Error ? error.message : String(error));
  }
}

// ---------------------------------------------------------------- sample files
function makePdf(text) {
  const content = `BT /F1 28 Tf 72 700 Td (${text}) Tj ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
const files = {
  pdf: ['quarterly-report.pdf', makePdf('Quarterly report - demo PDF')],
  txt: ['team-notes.txt', Buffer.from('Team notes\nVersion 1 written by Bob.\n')],
  txt2: ['team-notes-v2.txt', Buffer.from('Team notes\nVersion 2 uploaded by Charlie.\n')],
  csv: ['budget.csv', Buffer.from('item,amount\nlaptops,1200\nlicences,300\n')],
  priv: ['bob-private.txt', Buffer.from('Bob private draft - nobody else should see this.\n')],
  bad: ['installer.exe', Buffer.from('MZ not allowed')],
};
const filePath = {};
for (const [key, [name, data]] of Object.entries(files)) {
  filePath[key] = path.join(workDir, 'files', name);
  writeFileSync(filePath[key], data);
}

// ---------------------------------------------------------------- CDP client
const chrome = spawn(
  chromePath,
  ['--headless=new', '--remote-debugging-port=9333', `--user-data-dir=${path.join(workDir, 'profile')}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', 'about:blank'],
  { stdio: 'ignore' },
);
let version;
for (let i = 0; i < 60 && !version; i += 1) {
  try {
    version = await (await fetch('http://127.0.0.1:9333/json/version')).json();
  } catch {
    await sleep(250);
  }
}
if (!version) throw new Error('Chrome did not start');
console.log(`Browser: ${version.Browser}`);
const ws = new WebSocket(version.webSocketDebuggerUrl);
await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }));
let nextId = 0;
const pending = new Map();
const listeners = [];
ws.addEventListener('message', (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(msg.error.message));
    else resolve(msg.result);
  } else if (msg.method) {
    for (const listener of listeners) listener(msg);
  }
});
function send(method, params = {}, sessionId) {
  const id = ++nextId;
  ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}

async function newPage(label, { width = 1280, height = 900, mobile = false } = {}) {
  const { browserContextId } = await send('Target.createBrowserContext', { disposeOnDetach: true });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const s = (method, params) => send(method, params, sessionId);
  const page = {
    label,
    dialogs: [],
    errors: [],
    s,
    async metrics(w, h, m) {
      await s('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: m });
    },
    async goto(url) {
      await s('Page.navigate', { url });
      await sleep(300);
      await this.waitFor('document.readyState === "complete"');
    },
    async reload() {
      await s('Page.reload', {});
      await sleep(300);
      await this.waitFor('document.readyState === "complete"');
    },
    async eval(expression) {
      const r = await s('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(`${label}: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
      return r.result.value;
    },
    async waitFor(expression, timeout = 10_000) {
      const end = Date.now() + timeout;
      let last = '';
      while (Date.now() < end) {
        try {
          if (await this.eval(`!!(${expression})`)) return true;
        } catch (error) {
          last = error.message;
        }
        await sleep(100);
      }
      throw new Error(`${label}: timed out waiting for ${expression} ${last}`);
    },
    waitText(text, timeout) {
      return this.waitFor(`document.body && document.body.innerText.includes(${JSON.stringify(text)})`, timeout);
    },
    hasText(text) {
      return this.eval(`document.body.innerText.includes(${JSON.stringify(text)})`);
    },
    async fill(selector, value) {
      await this.eval(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) throw new Error('missing ${selector}');
        el.focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
    },
    async click(selector) {
      await this.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error('missing ${selector}'); el.click(); })()`);
    },
    async clickText(selector, text) {
      await this.eval(`(() => {
        const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.trim() === ${JSON.stringify(text)});
        if (!el) throw new Error('no ${selector} with text ${text}');
        el.click();
      })()`);
    },
    async select(selector, value) {
      await this.eval(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) throw new Error('missing ${selector}');
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
    },
    async selectByText(selector, text) {
      const value = await this.eval(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        const option = [...el.options].find((o) => o.textContent.includes(${JSON.stringify(text)}));
        if (!option) throw new Error('no option ${text}');
        return option.value;
      })()`);
      await this.select(selector, value);
    },
    async setFile(selector, file) {
      const { root } = await s('DOM.getDocument', { depth: -1, pierce: true });
      const { nodeId } = await s('DOM.querySelector', { nodeId: root.nodeId, selector });
      if (!nodeId) throw new Error(`missing ${selector}`);
      await s('DOM.setFileInputFiles', { nodeId, files: [file] });
    },
    async key(key, code, keyCode, text) {
      await s('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode, ...(text ? { text } : {}) });
      await s('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode });
    },
    async shot(name) {
      await sleep(250);
      const { data } = await s('Page.captureScreenshot', { format: 'png' });
      writeFileSync(path.join(outDir, name), Buffer.from(data, 'base64'));
    },
    async login(username, password) {
      await this.goto(`${BASE}/`);
      await this.waitFor('document.querySelector("#username")');
      await this.fill('#username', username);
      await this.fill('#password', password);
      await this.click('button[type=submit]');
      await this.waitText('Sign out');
    },
    async openPanel(filename) {
      await this.waitFor(`[...document.querySelectorAll('button.link')].some((e) => e.textContent.trim() === ${JSON.stringify(filename)})`);
      await this.clickText('button.link', filename);
      await this.waitFor(`document.querySelector('[role=dialog] h2')?.textContent === ${JSON.stringify(filename)}`);
      await this.waitText('Version history');
      await sleep(300);
    },
    async closePanel() {
      await this.click('[role=dialog] button.close');
      await this.waitFor('!document.querySelector("[role=dialog]")');
    },
    api(method, url, body) {
      return this.eval(`fetch(${JSON.stringify(url)}, { method: ${JSON.stringify(method)}, credentials: 'same-origin', headers: { 'X-CSRF-Protection': '1', 'Content-Type': 'application/octet-stream', 'X-File-Name': 'x.txt' }, body: ${body ? JSON.stringify(body) : 'undefined'} }).then((r) => r.status)`);
    },
  };
  listeners.push((msg) => {
    if (msg.sessionId !== sessionId) return;
    if (msg.method === 'Page.javascriptDialogOpening') {
      page.dialogs.push(msg.params.message);
      void s('Page.handleJavaScriptDialog', { accept: true });
    }
    if (msg.method === 'Runtime.exceptionThrown') page.errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
    if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') page.errors.push(`${msg.params.entry.source}: ${msg.params.entry.text}`);
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') page.errors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
  });
  await s('Page.enable');
  await s('Runtime.enable');
  await s('Log.enable');
  await s('DOM.enable');
  await page.metrics(width, height, mobile);
  return page;
}

// ---------------------------------------------------------------- walkthrough
const bob = await newPage('bob');
const ids = {};
let pdfLink = '';
let txtLink = '';
let pdfLinkCreatedAt = 0;

await step('Login page renders; wrong password shows the generic error', async () => {
  await bob.goto(`${BASE}/`);
  await bob.waitFor('document.querySelector("#username")');
  await bob.shot('01-login.png');
  await bob.fill('#username', 'bob');
  await bob.fill('#password', 'wrong-password');
  await bob.click('button[type=submit]');
  await bob.waitText('Invalid username or password.');
  await bob.shot('02-login-error.png');
});

await step('Bob signs in and sees the empty state', async () => {
  await bob.login('bob', 'BobDemo!42');
  await bob.waitFor('document.body.innerText.includes("No documents yet.") || document.querySelector("table")');
  await bob.shot('03-bob-signed-in.png');
});

await step('Bob uploads PDF, TXT, CSV and a private TXT', async () => {
  for (const key of ['pdf', 'txt', 'csv', 'priv']) {
    await bob.setFile('.toolbar input[type=file]', filePath[key]);
    await bob.waitText(`Uploaded ${files[key][0]}.`);
    await sleep(300);
  }
  await bob.waitText('bob-private.txt');
  await bob.shot('04-bob-documents.png');
  const list = await bob.eval(`fetch('/api/v1/documents?limit=100').then((r) => r.json())`);
  for (const item of list.data) ids[item.filename] = item.id;
  return `${list.pagination.total} documents`;
});

await step('Unsupported file type is rejected with a clear message', async () => {
  await bob.setFile('.toolbar input[type=file]', filePath.bad);
  await bob.waitText('Only PDF, CSV and TXT files up to 5 MB are accepted.');
  await bob.shot('05-upload-rejected.png');
});

await step('Search and type filter narrow the list', async () => {
  await bob.fill('#search', 'budget');
  await bob.waitFor('document.querySelectorAll("tbody tr").length === 1 && document.body.innerText.includes("budget.csv")');
  await bob.shot('06-search.png');
  await bob.fill('#search', '');
  await bob.select('#type', 'pdf');
  await bob.waitFor('document.querySelectorAll("tbody tr").length === 1 && document.body.innerText.includes("quarterly-report.pdf")');
  await bob.select('#type', '');
  await bob.waitFor('document.querySelectorAll("tbody tr").length === 4');
});

await step('Bob shares team-notes.txt and budget.csv with David (view); edit is disabled for an editor', async () => {
  await bob.openPanel('team-notes.txt');
  await bob.selectByText('#share-target', 'David');
  const editDisabled = await bob.eval('document.querySelector("#share-level option[value=edit]").disabled');
  if (!editDisabled) throw new Error('edit option enabled for editor');
  await bob.clickText('button', 'Share');
  await bob.waitText('Access updated.');
  await bob.waitText('David · can view');
  await bob.shot('07-bob-sharing.png');
  await bob.closePanel();
  await bob.openPanel('budget.csv');
  await bob.selectByText('#share-target', 'David');
  await bob.clickText('button', 'Share');
  await bob.waitText('David · can view');
  await bob.closePanel();
});

await step('Bob creates a 1-minute link (PDF) and a 15-minute link (TXT)', async () => {
  await bob.openPanel('quarterly-report.pdf');
  await bob.select('#link-duration', '1');
  await bob.clickText('button', 'Create link');
  await bob.waitFor('document.querySelector("input[aria-label=\'New link\']")');
  pdfLinkCreatedAt = Date.now();
  pdfLink = await bob.eval('document.querySelector("input[aria-label=\'New link\']").value');
  await bob.waitText('Version 1 · expires'); // active list shows the new link
  await bob.shot('08-bob-link-created.png');
  await bob.closePanel();
  await bob.openPanel('team-notes.txt');
  await bob.select('#link-duration', '15');
  await bob.clickText('button', 'Create link');
  await bob.waitFor('document.querySelector("input[aria-label=\'New link\']")');
  txtLink = await bob.eval('document.querySelector("input[aria-label=\'New link\']").value');
  if (!pdfLink.startsWith(`${BASE}/share#`) || !txtLink.startsWith(`${BASE}/share#`)) throw new Error('unexpected link origin');
  return 'links built from APP_ORIGIN';
});

const anon = await newPage('anonymous');
// Test instrumentation only: record Blob URL revocations (fetching blob: is blocked by the app CSP).
await anon.s('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__revoked = []; const original = URL.revokeObjectURL.bind(URL); URL.revokeObjectURL = (u) => { window.__revoked.push(u); original(u); };' });
const anonText = await newPage('anonymous-text');
let blobUrl = '';
await step('Anonymous viewer renders the PDF in a blob: frame with no CSP errors', async () => {
  await anon.goto(pdfLink);
  await anon.waitFor('document.querySelector("iframe")');
  blobUrl = await anon.eval('document.querySelector("iframe").src');
  if (!blobUrl.startsWith('blob:')) throw new Error(`frame src ${blobUrl}`);
  await sleep(2500); // let the PDF viewer paint
  await anon.shot('09-viewer-pdf.png');
  const csp = anon.errors.filter((e) => /Content Security Policy|Refused/i.test(e));
  if (csp.length) throw new Error(`CSP errors: ${csp.join(' | ')}`);
  return `no CSP errors; workspace controls absent: ${!(await anon.hasText('Sign out'))}`;
});

await step('Anonymous text viewer shows escaped text; early revocation ends an open viewer', async () => {
  await anonText.goto(txtLink);
  await anonText.waitText('Version 1 written by Bob.');
  await anonText.shot('10-viewer-text.png');
  await bob.clickText('button', 'End now');
  await bob.waitText('No active links.');
  await anonText.waitText('This link is no longer available.', 8000);
  const gone = await anonText.eval('!document.body.innerText.includes("Version 1 written by Bob.")');
  if (!gone) throw new Error('text still visible after revocation');
  await anonText.shot('11-viewer-revoked.png');
  await bob.closePanel();
});

const charlie = await newPage('charlie');
await step('Charlie is separated from Bob\'s private documents (list and guessed ID)', async () => {
  await charlie.login('charlie', 'CharlieDemo!42');
  await charlie.waitFor('document.body.innerText.includes("No documents yet.") || document.querySelector("table")');
  if (await charlie.hasText('bob-private.txt')) throw new Error('private document visible');
  const status = await charlie.eval(`fetch('/api/v1/documents/${ids['bob-private.txt']}').then((r) => r.status)`);
  if (status !== 404) throw new Error(`guessed ID returned ${status}`);
  await charlie.shot('12-charlie-separated.png');
  return `guessed ID → ${status}`;
});

const alice = await newPage('alice');
await step('Alice creates a group, adds members and grants Charlie edit on team-notes.txt', async () => {
  await alice.login('alice', 'AliceDemo!42');
  await alice.waitText('bob-private.txt'); // admin oversight
  await alice.shot('13-alice-oversight.png');
  await alice.openPanel('team-notes.txt');
  await alice.selectByText('#share-target', 'Charlie');
  await alice.select('#share-level', 'edit');
  await alice.clickText('button', 'Share');
  await alice.waitText('Charlie · can edit');
  await alice.closePanel();
  await alice.clickText('nav button', 'Administration');
  await alice.waitText('Users and roles');
  await alice.fill('#group-name', 'Reviewers');
  await alice.clickText('button', 'Create group');
  await alice.waitText('Group created.');
  await alice.selectByText('select[id^="add-"]', 'David');
  await alice.waitText('Member added.');
  await alice.shot('14-alice-admin.png');
});

await step('Role change applies to Charlie\'s open session on the next action', async () => {
  await charlie.reload();
  await charlie.waitText('team-notes.txt');
  await charlie.openPanel('team-notes.txt');
  await charlie.waitText('Upload new version');
  const roleSelect = await alice.eval(`[...document.querySelectorAll('label')].find((l) => l.textContent === 'Role for Charlie').htmlFor`);
  await alice.select(`#${roleSelect}`, 'viewer');
  await alice.waitText('Charlie is now viewer.');
  await charlie.setFile('[role=dialog] label.button input[type=file]', filePath.txt2); // stale control, live server check
  await charlie.waitFor('document.querySelector("[role=dialog] .error")');
  const message = await charlie.eval('document.querySelector("[role=dialog] .error").textContent');
  await charlie.shot('15-charlie-demoted-denied.png');
  await alice.select(`#${roleSelect}`, 'editor');
  await alice.waitText('Charlie is now editor.');
  await charlie.closePanel();
  return `denied with: ${message}`;
});

await step('Charlie (editor again, shared edit) uploads version 2 of team-notes.txt', async () => {
  await charlie.openPanel('team-notes.txt');
  await charlie.setFile('[role=dialog] label.button input[type=file]', filePath.txt2);
  await charlie.waitText('v2 · team-notes-v2.txt');
  await charlie.shot('16-charlie-version2.png');
  await charlie.closePanel();
});

const david = await newPage('david');
await step('David is read-only: no upload/delete/share controls and server denies mutations', async () => {
  await david.login('david', 'DavidDemo!42');
  await david.waitText('team-notes.txt');
  if (await david.eval('[...document.querySelectorAll("button")].some((b) => b.textContent.includes("Upload document"))')) throw new Error('upload button shown');
  await david.openPanel('team-notes.txt');
  for (const text of ['Upload new version', 'Move to trash', 'Sharing', 'Temporary view-only links']) {
    if (await david.hasText(text)) throw new Error(`viewer sees ${text}`);
  }
  await david.shot('17-david-readonly.png');
  await david.closePanel();
  const create = await david.api('POST', '/api/v1/documents', 'x');
  const remove = await david.api('DELETE', `/api/v1/documents/${ids['team-notes.txt']}`);
  if (create !== 403 || remove !== 403) throw new Error(`create ${create}, delete ${remove}`);
  return `create → ${create}, delete → ${remove}`;
});

await step('Bob moves budget.csv to trash; David sees only the deletion notice', async () => {
  await bob.openPanel('budget.csv');
  await bob.clickText('button', 'Move to trash');
  await bob.waitFor('!document.querySelector("[role=dialog]")');
  if (!bob.dialogs.some((d) => d.includes('Move "budget.csv" to trash?'))) throw new Error('no confirmation dialog');
  await david.reload();
  await david.waitText('Deleted by Bob on');
  if (await david.eval('!!document.querySelector("tr.tombstone button")')) throw new Error('tombstone is clickable');
  await david.shot('18-david-tombstone.png');
});

await step('Bob sees budget.csv in Trash, can open it and restores it exactly', async () => {
  await bob.clickText('nav button', 'Trash');
  await bob.waitText('budget.csv');
  await bob.shot('19-bob-trash.png');
  await bob.openPanel('budget.csv');
  await bob.waitText('in trash, removed permanently');
  await bob.clickText('button', 'Restore');
  await bob.waitText('Trash is empty.');
  await bob.clickText('nav button', 'Documents');
  await bob.openPanel('budget.csv');
  await bob.waitText('David · can view'); // sharing restored exactly
  await bob.shot('20-bob-restored.png');
  await bob.closePanel();
});

await step('Refresh keeps the session and data', async () => {
  await bob.reload();
  await bob.waitText('Sign out');
  await bob.waitText('quarterly-report.pdf');
});

await step('Keyboard: Tab moves focus, Enter opens the details panel with focus, Escape closes it', async () => {
  await bob.eval('document.querySelector("#search").focus()');
  await bob.key('Tab', 'Tab', 9);
  const afterTab = await bob.eval('document.activeElement.id');
  if (afterTab !== 'type') throw new Error(`focus went to ${afterTab}`);
  await bob.eval('document.querySelector("button.link").focus()');
  await bob.key('Enter', 'Enter', 13, '\r');
  await bob.waitFor('document.querySelector("[role=dialog]")');
  await bob.waitFor('document.activeElement === document.querySelector("[role=dialog]")');
  await bob.key('Escape', 'Escape', 27);
  await bob.waitFor('!document.querySelector("[role=dialog]")');
  return 'search → type filter; Enter opened panel; Escape closed it';
});

await step('Mobile width (390 px) switches the table to cards', async () => {
  await david.metrics(390, 844, true);
  await david.reload();
  await david.waitText('team-notes.txt');
  const hidden = await david.eval('getComputedStyle(document.querySelector("thead")).display');
  if (hidden !== 'none') throw new Error(`thead display ${hidden}`);
  await david.shot('21-david-mobile.png');
});

await step('Open PDF viewer loses access at expiry: expired message, frame removed, Blob URL revoked', async () => {
  const wait = pdfLinkCreatedAt + 60_000 + 4_000 - Date.now();
  if (wait > 0) await sleep(wait);
  await anon.waitText('This link has expired.', 10_000);
  const frameGone = await anon.eval('!document.querySelector("iframe")');
  const blobState = (await anon.eval('window.__revoked')).includes(blobUrl) ? 'revoked' : 'not-revoked';
  await anon.shot('22-viewer-expired.png');
  if (!frameGone || blobState !== 'revoked') throw new Error(`frameGone=${frameGone} blob=${blobState}`);
  const reopened = await newPage('anonymous-late');
  await reopened.goto(pdfLink);
  await reopened.waitText('This link has expired.');
  return 'frame removed, blob revoked; reopening shows expired';
});

const errorSummary = Object.fromEntries([bob, alice, charlie, david, anon, anonText].map((p) => [p.label, p.errors]));
writeFileSync(path.join(outDir, 'walkthrough-results.json'), JSON.stringify({ browser: version.Browser, results, consoleErrors: errorSummary }, null, 2));
console.log(JSON.stringify(errorSummary));
ws.close();
chrome.kill();
process.exit(results.some((r) => r.outcome === 'FAIL') ? 1 : 0);

#!/usr/bin/env node
// AppForShare MCP server over stdio. Every tool of the hosted server (https://appforshare.io/api/mcp) is passed
// through with the same API token, plus `upload_build`, which reads a file from this computer and uploads it
// with the same resumable API as the CLI, and `check_local_build`, which checks a file here without uploading it
// (the code in ./local and ./inspect is generated from the CLI by scripts/sync-readiness.mjs), and the builder backend
// tools in ./builder-backend.ts, and builder_start_from_document (./builder-intake.ts), which uploads a local document to start
// a builder app. resources/list and resources/read (the chat card pages, MCP Apps) are passed through too. Only JSON-RPC
// goes to stdout; anything else goes to stderr.
// Sign in (rival 14 item 2): APPFORSHARE_TOKEN wins; without it the token saved by browser sign in is used (the
// sign_in tool here, `npx appforshare-mcp login` in a terminal, or `appforshare login` of the CLI: one shared file).
import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import SNAPSHOT from './tools-snapshot.json';
import { checkFile, InspectError } from './local/check';
import { BACKEND_TOOL_NAMES, BACKEND_TOOLS, BackendToolError, runBackendTool } from './builder-backend';
import { INTAKE_TOOL_NAMES, INTAKE_TOOLS, IntakeToolError, runIntakeTool } from './builder-intake';
import { DEFAULT_API, DeviceLoginError, openBrowser, pollDeviceLogin, readCreds, saveCreds, signOut, startDeviceLogin, type DeviceApproved, type DeviceStart } from './local/device-login';

const VERSION = '1.0.20';
/** MCP Apps (SEP-1865): extension id and the mime type of its pages. */
const UI_EXTENSION = 'io.modelcontextprotocol/ui';
const APP_MIME = 'text/html;profile=mcp-app';
const ENV_TOKEN = process.env.APPFORSHARE_TOKEN ?? '';
const ENV_API = process.env.APPFORSHARE_API ? process.env.APPFORSHARE_API.replace(/\/$/, '') : undefined;
let TOKEN = ENV_TOKEN;
let API = ENV_API ?? DEFAULT_API;
/** Re-read on every message, so a sign in from the CLI or the sign_in tool counts at once. A saved api goes only with the saved token. */
function refreshAuth() {
  if (ENV_TOKEN) return;
  const saved = readCreds();
  TOKEN = saved.token ?? '';
  API = ENV_API ?? (saved.api ? saved.api.replace(/\/$/, '') : DEFAULT_API);
}
const NO_TOKEN = 'Not signed in to AppForShare. Call the sign_in tool (the person approves a code in the browser), or run npx appforshare-mcp login in a terminal, or set APPFORSHARE_TOKEN to an API token from https://appforshare.io/dashboard/settings.';
const UA = `appforshare-mcp/${VERSION}`;

type Id = string | number | null;
type Rpc = { jsonrpc: '2.0'; id?: Id; method?: string; params?: Record<string, unknown>; result?: unknown; error?: unknown };

class ToolError extends Error {}
/** Tool names on the hosted list (last tools/list): a hosted tool wins over a local one of the same name. */
let hosted = new Set<string>();
const localBackend = (name: unknown) => typeof name === 'string' && BACKEND_TOOL_NAMES.has(name) && !hosted.has(name);
const localIntake = (name: unknown) => typeof name === 'string' && INTAKE_TOOL_NAMES.has(name) && !hosted.has(name);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const send = (m: object): void => void process.stdout.write(`${JSON.stringify(m)}\n`);
const log = (s: string) => process.stderr.write(`appforshare-mcp: ${s}\n`);

const UPLOAD_TOOL = {
  name: 'upload_build',
  title: 'Upload a build',
  description:
    'Upload an .ipa, .apk or .aab from this computer to AppForShare and return its install link and store readiness result. An .aab is turned into one APK for testers. Pro and Team also share desktop builds (.dmg, .pkg, zipped .app, .msix, .msixbundle, .appx, .appxbundle, .msi), which testers download from the install page. Optional release notes and a channel (such as beta) whose stable link then opens this build.',
  inputSchema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Path to the build file (.ipa, .apk, .aab, or a desktop build on Pro and Team)' },
      notes: { type: 'string', description: 'Release notes shown to testers (Pro and Team)' },
      channel: { type: 'string', description: 'Put the build into this channel when it is ready (Pro and Team)' },
    },
    required: ['path'],
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
};

const CHECK_TOOL = {
  name: 'check_local_build',
  title: 'Check a local build before sharing',
  description:
    'Check an .ipa, .apk or .aab on this computer without uploading it: the store readiness check (App Store and Google Play rules, each finding with a fix), why a phone would refuse to install it (signing, provisioning profile, bundle ID, test only, v1 only signature), and the Security scan counts. The file never leaves this computer. With a Pro or Team token the Security scan findings (masked secrets, MASVS category, fix) are included too. Guidance only, not a promise of store approval. Read only.',
  inputSchema: {
    type: 'object',
    properties: { path: { type: 'string', description: 'Path to the .ipa, .apk or .aab file' } },
    required: ['path'],
  },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
};

const SIGN_IN_TOOL = {
  name: 'sign_in',
  title: 'Sign in to AppForShare',
  description:
    'Sign this MCP server in to AppForShare without a token: returns a link and a short code. The person opens the link (a browser tab may open by itself), checks the code and the computer name, picks a workspace and approves. Call sign_in again to finish; it waits up to 45 seconds for the approval. The upload token (90 days) is saved on this computer, shared with the appforshare CLI. Every plan can sign in; uploads and most tools need Pro or Team.',
  inputSchema: {
    type: 'object',
    properties: { restart: { type: 'boolean', description: 'Drop a sign in that is waiting and start a new one (new code)' } },
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
};

const SIGN_OUT_TOOL = {
  name: 'sign_out',
  title: 'Sign out of AppForShare',
  description:
    'Sign out: the token saved on this computer by sign_in or appforshare login is revoked on AppForShare and removed from this computer. Ask the person first and pass confirm: true. A token set in APPFORSHARE_TOKEN is not touched.',
  inputSchema: {
    type: 'object',
    properties: { confirm: { type: 'boolean', description: 'Must be true: the person agreed to sign out' } },
    required: ['confirm'],
  },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
};

/** The sign in this server started and is waiting on (one at a time). */
type Pending = { start: DeviceStart; done: boolean; result?: DeviceApproved & { file: string }; error?: string; promise: Promise<void> };
let pending: Pending | null = null;

async function signIn(args: Record<string, unknown>) {
  if (ENV_TOKEN) return { status: 'signed_in', via: 'APPFORSHARE_TOKEN', note: 'APPFORSHARE_TOKEN is set in this MCP server\'s env, so it is used and browser sign in is not needed. Remove it from the env to use browser sign in.' };
  if (args.restart === true) pending = null;
  if (pending && !pending.done) {
    await Promise.race([pending.promise, sleep(45_000)]);
  }
  if (pending?.done) {
    const p = pending;
    pending = null;
    if (p.error) throw new ToolError(p.error);
    const r = p.result!;
    return { status: 'signed_in', email: r.email, account: r.account, plan: r.plan, scope: r.scope, expiresAt: r.expiresAt, apiAccess: r.apiAccess, file: r.file, ...(r.note ? { note: r.note } : {}) };
  }
  if (pending) {
    return { status: 'waiting', url: pending.start.verificationUriComplete, code: pending.start.userCode, message: `Still waiting. Ask the person to open ${pending.start.verificationUriComplete} and approve the code ${pending.start.userCode}, then call sign_in again.` };
  }
  let start: DeviceStart;
  try {
    start = await startDeviceLogin(API, 'mcp', VERSION, UA);
  } catch (err) {
    throw new ToolError(err instanceof DeviceLoginError ? err.message : String(err));
  }
  const api = API;
  const entry: Pending = { start, done: false, promise: Promise.resolve() };
  entry.promise = pollDeviceLogin(api, start, UA)
    .then((ok) => {
      entry.result = { ...ok, file: saveCreds(ok.token, api) };
    })
    .catch((err: unknown) => {
      entry.error = err instanceof DeviceLoginError ? err.message : String(err);
    })
    .finally(() => {
      entry.done = true;
    });
  pending = entry;
  const opened = !process.env.APPFORSHARE_NO_BROWSER && openBrowser(start.verificationUriComplete);
  return {
    status: 'waiting',
    url: start.verificationUriComplete,
    code: start.userCode,
    expiresInMinutes: Math.round(start.expiresIn / 60),
    browserOpened: opened,
    message: `Show the person this link and code: ${start.verificationUriComplete} (code ${start.userCode}). They sign in to AppForShare there, check the code and the computer name, pick a workspace and approve. Then call sign_in again to finish. The code works for ${Math.round(start.expiresIn / 60)} minutes.`,
  };
}

async function signOutTool(args: Record<string, unknown>) {
  if (args.confirm !== true) throw new ToolError('Ask the person first, then call sign_out with confirm: true.');
  pending = null;
  const r = await signOut(UA, ENV_API);
  return {
    ...r,
    ...(r.removed && !r.revoked ? { note: 'The token could not be revoked from here; if it still works, revoke it in Settings, API tokens.' } : {}),
    ...(ENV_TOKEN ? { envToken: 'APPFORSHARE_TOKEN is still set in this MCP server\'s env and keeps being used.' } : {}),
  };
}

/** check_local_build: the same local check as `appforshare check` (generated copy in ./local and ./inspect). */
async function checkLocal(args: Record<string, unknown>) {
  if (typeof args.path !== 'string' || !args.path.trim()) throw new ToolError('path is required');
  const file = resolve(args.path);
  if (!/\.(ipa|apk|aab)$/i.test(file)) throw new ToolError('check_local_build reads an .ipa, .apk or .aab.');
  try {
    if (!statSync(file).isFile()) throw new Error('not a file');
  } catch {
    throw new ToolError(`File not found: ${file}`);
  }
  let findings = false;
  if (TOKEN) {
    try {
      const res = await fetch(`${API}/api/ci/whoami`, { headers: { Authorization: `Bearer ${TOKEN}`, 'User-Agent': UA }, signal: AbortSignal.timeout(8000) });
      findings = res.ok && !!((await res.json().catch(() => ({}))) as { localCheck?: boolean }).localCheck;
    } catch {
      // Offline: counts only.
    }
  }
  let r: Awaited<ReturnType<typeof checkFile>>;
  try {
    r = await checkFile(file);
  } catch (err) {
    throw new ToolError(err instanceof InspectError ? err.message : `Could not read ${basename(file)}: ${(err as Error).message}`);
  }
  const security = findings
    ? { ...r.security, access: 'findings' }
    : { ...r.security, findings: [], passed: [], groups: [], access: 'counts', note: 'The Security scan findings with how to fix them are part of Pro and Team: sign in (sign_in) to a Pro or Team workspace to see them.' };
  return { ...r, security };
}

/** One call to the hosted MCP endpoint. */
async function remote(msg: Rpc): Promise<Rpc> {
  if (!TOKEN) throw new ToolError(NO_TOKEN);
  const res = await fetch(`${API}/api/mcp`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'User-Agent': UA },
    body: JSON.stringify(msg),
  });
  const data = (await res.json().catch(() => null)) as Rpc | { message?: string } | null;
  if (data && 'jsonrpc' in data) return data;
  throw new ToolError((data as { message?: string } | null)?.message ?? `AppForShare answered ${res.status}`);
}

async function rest<T>(method: string, path: string, opts: { json?: unknown; body?: Buffer; headers?: Record<string, string> } = {}): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(`${API}/api${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${TOKEN}`,
          'User-Agent': UA,
          ...(opts.json !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(opts.body ? { 'Content-Type': 'application/octet-stream' } : {}),
          ...opts.headers,
        },
        body: opts.json !== undefined ? JSON.stringify(opts.json) : opts.body ? new Uint8Array(opts.body) : undefined,
      });
    } catch (err) {
      if (attempt >= 6) throw new ToolError(`Network error: ${(err as Error).message}`);
      await sleep(Math.min(30_000, 1000 * 2 ** attempt));
      continue;
    }
    const data = (await res.json().catch(() => ({}))) as T & { message?: string | string[]; offset?: number };
    if (res.status >= 500 && attempt < 6) {
      await sleep(Math.min(30_000, 1000 * 2 ** attempt));
      continue;
    }
    if (!res.ok && res.status !== 409 && !(res.status === 400 && typeof data.offset === 'number')) {
      const msg = Array.isArray(data.message) ? data.message[0] : data.message;
      throw new ToolError(msg || `Request failed with ${res.status}`);
    }
    return data;
  }
}

function readChunk(fd: number, offset: number, length: number): Buffer {
  const buf = Buffer.alloc(length);
  let read = 0;
  while (read < length) {
    const n = readSync(fd, buf, read, length - read, offset + read);
    if (!n) break;
    read += n;
  }
  return buf.subarray(0, read);
}

type Status = { status: string; error: string | null; url: string | null; slug: string | null; expiresAt: string | null; channel: { name: string; url: string } | null; build: { name: string; version: string | null } | null };

async function upload(args: Record<string, unknown>) {
  if (!TOKEN) throw new ToolError(NO_TOKEN);
  if (typeof args.path !== 'string' || !args.path.trim()) throw new ToolError('path is required');
  const file = resolve(args.path);
  if (!/\.(ipa|apk|aab|zip|dmg|pkg|msix|msixbundle|appx|appxbundle|msi)$/i.test(file)) {
    throw new ToolError('Only .ipa, .apk and .aab files (on Pro and Team also .dmg, .pkg, zipped .app, .msix, .msixbundle, .appx, .appxbundle and .msi) can be shared. An .aab is turned into an APK for testers.');
  }
  let size: number;
  try {
    size = statSync(file).size;
  } catch {
    throw new ToolError(`File not found: ${file}`);
  }
  const notes = typeof args.notes === 'string' && args.notes.trim() ? args.notes.slice(0, 5000) : undefined;
  const channel = typeof args.channel === 'string' && args.channel.trim() ? args.channel.trim() : undefined;
  const created = await rest<{ id: string; token: string; chunkBytes: number; offset: number }>('POST', '/uploads', {
    json: { fileName: basename(file), size, ...(notes ? { releaseNotes: notes } : {}), ...(channel ? { channel } : {}) },
  });
  const fd = openSync(file, 'r');
  let offset = created.offset;
  try {
    while (offset < size) {
      const chunk = readChunk(fd, offset, Math.min(created.chunkBytes, size - offset));
      const d = await rest<{ offset: number }>('PUT', `/uploads/${created.id}?offset=${offset}`, { body: chunk, headers: { 'X-Upload-Token': created.token } });
      offset = typeof d.offset === 'number' ? d.offset : offset + chunk.length;
    }
  } finally {
    closeSync(fd);
  }
  const h = { headers: { 'X-Upload-Token': created.token } };
  await rest('POST', `/uploads/${created.id}/complete`, h);
  const deadline = Date.now() + 20 * 60 * 1000;
  let s: Status;
  for (;;) {
    s = await rest<Status>('GET', `/uploads/${created.id}`, h);
    if (s.status === 'READY' || s.status === 'FAILED') break;
    if (Date.now() > deadline) throw new ToolError('Processing is taking too long. Check the AppForShare dashboard.');
    await sleep(2000);
  }
  if (s.status === 'FAILED') throw new ToolError(s.error ?? 'The build could not be processed.');
  for (let i = 0; channel && !s.channel && i < 5; i++) {
    await sleep(1000);
    s = await rest<Status>('GET', `/uploads/${created.id}`, h);
  }
  let readiness: unknown = null;
  try {
    readiness = (await rest<{ readinessReport: unknown }>('GET', `/ci/builds/${encodeURIComponent(s.slug ?? '')}`)).readinessReport;
  } catch {
    // Readiness is extra; the upload worked.
  }
  const store = /\.(apk|aab)$/i.test(file) && s.slug ? await storeNext(s.slug) : null;
  return { url: s.url, slug: s.slug, name: s.build?.name, version: s.build?.version, expiresAt: s.expiresAt, channel: s.channel, readiness, ...(store ? { store } : {}) };
}

type StoreNudge = { show: boolean; kind: 'publish' | 'update' | 'upgrade' | null; text?: string; upgrade?: { plan: 'PRO' | 'TEAM'; message: string } | null; url: string; command: string };

/**
 * Android upload: when this exact APK could go in the AppForShare Android store (the API's nudge on the publish view,
 * apps/api/src/android-store/upload-nudge.ts), say how: the android_store_publish_upload tool (check first), the
 * dashboard address, or the plan that allows it. Extra, short timeout, no retries; any error means nothing is added.
 */
async function storeNext(slug: string): Promise<Record<string, unknown> | null> {
  const headers = { Authorization: `Bearer ${TOKEN}`, 'User-Agent': UA };
  try {
    const res = await fetch(`${API}/api/ci/android-store/uploads/${encodeURIComponent(slug)}`, { headers, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const n = ((await res.json()) as { nudge?: StoreNudge }).nudge;
    if (!n?.show || !n.kind) return null;
    void fetch(`${API}/api/ci/android-store/uploads/${encodeURIComponent(slug)}/nudge`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'shown', source: 'mcp', kind: n.kind }),
      signal: AbortSignal.timeout(5000),
    }).catch(() => undefined);
    const [path, hash] = n.url.split('#');
    const url = `${path}${path.includes('?') ? '&' : '?'}from=mcp${hash ? `#${hash}` : ''}`;
    if (n.kind === 'upgrade') {
      return { canPublish: false, note: `This APK could be published on the AppForShare Android store on the ${n.upgrade?.plan === 'TEAM' ? 'Team' : 'Pro'} plan. ${n.upgrade?.message ?? ''}`.trim(), plansUrl: `${new URL(n.url).origin}/dashboard/billing` };
    }
    return {
      canPublish: true,
      note: n.kind === 'update' ? 'This version can go out as an update of its AppForShare Android store listing.' : 'This APK can be published on the AppForShare Android store (keeps the developer signature, automatic review first).',
      tool: 'android_store_publish_upload',
      ref: slug,
      cli: n.command,
      url,
    };
  } catch {
    return null;
  }
}

async function handle(m: Rpc): Promise<void> {
  refreshAuth();
  const reply = (result: unknown) => send({ jsonrpc: '2.0', id: m.id, result });
  const fail = (code: number, message: string) => send({ jsonrpc: '2.0', id: m.id ?? null, error: { code, message } });
  if (m.id === undefined) return; // notifications need no answer
  try {
    switch (m.method) {
      case 'initialize': {
        if (!TOKEN) log('Not signed in: call the sign_in tool, run npx appforshare-mcp login, or set APPFORSHARE_TOKEN.');
        const asked = typeof m.params?.protocolVersion === 'string' ? m.params.protocolVersion : '2025-06-18';
        return reply({
          protocolVersion: asked,
          // resources + the MCP Apps extension: the chat card pages of show_needs_you, show_today and show_release_card
          // come from the hosted server (resources/list and resources/read are passed through).
          capabilities: { tools: { listChanged: false }, resources: { listChanged: false }, extensions: { [UI_EXTENSION]: { mimeTypes: [APP_MIME] } } },
          serverInfo: { name: 'appforshare', title: 'AppForShare', version: VERSION, websiteUrl: 'https://appforshare.io/docs/mcp' },
          instructions:
            'AppForShare shares iOS and Android test builds by install link and tracks App Store and Google Play releases. Not signed in yet: call sign_in and show the person the link and code to approve in the browser, then call sign_in again. upload_build uploads a local .ipa or .apk. ' +
            'check_local_build checks a local .ipa, .apk or .aab (store readiness, install problems, Security scan) without uploading it. ' +
            'builder_start_from_idea (an idea) or builder_start_from_document (a local PDF, DOCX, TXT or MD document) start a builder app with up to 3 questions; builder_answer_questions answers them and starts the design (credits: ask first). ' +
            'builder_backend_status, request_builder_backend_change, apply_builder_backend and export_builder_backend work on the managed backend of a builder app (export saves the file on this computer). ' +
            'show_needs_you answers "what needs me", show_today the last 24 hours and show_release_card how one release is doing; hosts with MCP Apps show them as a card, elsewhere use the text answer. ' +
            'promote_build, delete_build, request_builder_backend_change and apply_builder_backend change things: ask the person first and pass confirm: true.',
        });
      }
      case 'ping':
        return reply({});
      case 'tools/list': {
        let tools: unknown[] = [];
        try {
          const r = await remote({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
          tools = ((r.result as { tools?: unknown[] } | undefined)?.tools ?? []) as unknown[];
        } catch (err) {
          log((err as Error).message);
        }
        // No token yet (or offline): show the tool list shipped with this version, so the person and directories
        // can see every tool. Calls still need a sign in (sign_in) or APPFORSHARE_TOKEN.
        if (!tools.length) tools = SNAPSHOT;
        hosted = new Set(tools.map((t) => (t as { name?: string }).name ?? ''));
        return reply({ tools: [SIGN_IN_TOOL, SIGN_OUT_TOOL, UPLOAD_TOOL, CHECK_TOOL, ...tools, ...BACKEND_TOOLS.filter((t) => !hosted.has(t.name)), ...INTAKE_TOOLS.filter((t) => !hosted.has(t.name))] });
      }
      case 'resources/list':
      case 'resources/templates/list':
      case 'resources/read': {
        // The card pages live on the hosted server; without a token or offline there are none.
        try {
          const r = await remote({ jsonrpc: '2.0', id: m.id ?? 1, method: m.method, ...(m.params ? { params: m.params } : {}) });
          return r.error ? send({ ...r, id: m.id }) : reply(r.result);
        } catch (err) {
          if (m.method === 'resources/list') return reply({ resources: [] });
          if (m.method === 'resources/templates/list') return reply({ resourceTemplates: [] });
          return fail(-32002, (err as Error).message);
        }
      }
      case 'tools/call': {
        const LOCAL: Record<string, (a: Record<string, unknown>) => unknown> = { [UPLOAD_TOOL.name]: upload, [CHECK_TOOL.name]: checkLocal, [SIGN_IN_TOOL.name]: signIn, [SIGN_OUT_TOOL.name]: signOutTool };
        const local = typeof m.params?.name === 'string' ? LOCAL[m.params.name] : undefined;
        if (local) {
          try {
            const a = (m.params!.arguments ?? {}) as Record<string, unknown>;
            const data = await local(a);
            return reply({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], structuredContent: data, isError: false });
          } catch (err) {
            return reply({ content: [{ type: 'text', text: err instanceof ToolError ? err.message : String(err) }], isError: true });
          }
        }
        if (localIntake(m.params?.name)) {
          try {
            const data = await runIntakeTool({ api: API, token: TOKEN, ua: UA }, m.params!.name as string, (m.params!.arguments ?? {}) as Record<string, unknown>);
            return reply({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], structuredContent: data, isError: false });
          } catch (err) {
            return reply({ content: [{ type: 'text', text: err instanceof IntakeToolError ? err.message : String(err) }], isError: true });
          }
        }
        if (localBackend(m.params?.name)) {
          try {
            const data = await runBackendTool({ api: API, token: TOKEN, ua: UA }, m.params!.name as string, (m.params!.arguments ?? {}) as Record<string, unknown>);
            return reply({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], structuredContent: data, isError: false });
          } catch (err) {
            return reply({ content: [{ type: 'text', text: err instanceof BackendToolError ? err.message : String(err) }], isError: true });
          }
        }
        try {
          const r = await remote({ jsonrpc: '2.0', id: m.id ?? 1, method: 'tools/call', params: m.params });
          return r.error ? send({ ...r, id: m.id }) : reply(r.result);
        } catch (err) {
          return reply({ content: [{ type: 'text', text: (err as Error).message }], isError: true });
        }
      }
      default:
        return fail(-32601, `Method not found: ${m.method}`);
    }
  } catch (err) {
    fail(-32603, (err as Error).message);
  }
}

if (process.argv.includes('--version') || process.argv.includes('-v')) {
  process.stdout.write(`${VERSION}\n`);
  process.exit(0);
}

/** `npx appforshare-mcp login` / `logout` in a terminal: the same browser sign in, then exit (no MCP session). */
async function terminal(cmd: 'login' | 'logout') {
  if (cmd === 'logout') {
    const r = await signOut(UA, ENV_API);
    process.stdout.write(!r.removed ? 'No saved token.\n' : r.revoked ? `Signed out: the token was revoked and removed from ${r.file}.\n` : `Removed the saved token (${r.file}). If it still works, revoke it in Settings, API tokens.\n`);
    return;
  }
  const api = ENV_API ?? DEFAULT_API;
  const start = await startDeviceLogin(api, 'mcp', VERSION, UA);
  process.stdout.write(`To sign in, open ${start.verificationUri} and enter the code ${start.userCode}\nOr open: ${start.verificationUriComplete}\n`);
  const opened = !process.argv.includes('--no-browser') && !process.env.CI && openBrowser(start.verificationUriComplete);
  process.stdout.write(`${opened ? 'Opened your browser. ' : ''}Waiting for approval (the code works for ${Math.round(start.expiresIn / 60)} minutes)...\n`);
  const ok = await pollDeviceLogin(api, start, UA);
  const file = saveCreds(ok.token, api);
  process.stdout.write(`Signed in as ${ok.email} (${ok.account}, plan ${ok.plan}). Token saved in ${file}${ok.expiresAt ? `, valid until ${ok.expiresAt.slice(0, 10)}` : ''}.\n${ok.note ? `${ok.note}\n` : ''}`);
}

const sub = process.argv[2];
if (sub === 'login' || sub === 'logout') {
  terminal(sub).then(
    () => process.exit(0),
    (err: unknown) => {
      process.stderr.write(`appforshare-mcp: ${(err as Error).message}\n`);
      process.exit(1);
    },
  );
} else {

  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let m: Rpc;
    try {
      m = JSON.parse(line) as Rpc;
    } catch {
      return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    }
    void handle(m);
  });
}

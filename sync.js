// Optional Google Sheets sync through the user's own Apps Script web app (see Code.gs).
//
// - localStorage stays the source of truth: the app always loads instantly from it.
// - Changes are pushed in the background ~2s after you stop editing.
// - On load (and when the tab comes back into view) newer data is pulled from the Sheet.
// - Merging is per day: whichever device edited a day last wins.
import { state, persist, onChange, normalizeLog, DEFAULT_SETTINGS } from './state.js';

const CFG_KEY = 'cut90_sync_v1';
const PUSH_DELAY_MS = 2000;
const URL_RE = /^https:\/\/script\.google\.com\/(?:a\/macros\/[^/]+|macros)\/s\/[\w-]+\/exec$/;

let cfg = loadCfg();
const dirty = {
  days: new Set(cfg.dirtyDays || []),
  settings: Boolean(cfg.settingsDirty),
  templates: Boolean(cfg.templatesDirty)
};
let pushTimer = null;
let retryTimer = null;
let retryDelay = 0;
let busy = false;
let again = false;
let lastPullAt = 0;
let status = { state: cfg.url ? 'idle' : 'off', at: cfg.lastSyncAt || null, message: '' };
let hooks = { onStatus() {}, onRemoteApplied() {} };

function loadCfg() {
  try { return JSON.parse(localStorage.getItem(CFG_KEY)) || {}; } catch { return {}; }
}

function saveCfg() {
  if (!cfg.url) return;
  cfg.dirtyDays = [...dirty.days];
  cfg.settingsDirty = dirty.settings;
  cfg.templatesDirty = dirty.templates;
  try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch { /* ignore */ }
}

function setStatus(st, message = '') {
  status = { state: st, at: st === 'synced' ? Date.now() : status.at, message };
  if (st === 'synced') { cfg.lastSyncAt = status.at; saveCfg(); }
  hooks.onStatus(status);
}

export const isConnected = () => Boolean(cfg.url);
export const getStatus = () => status;
export const getSyncUrl = () => cfg.url || '';

function hasDirty() {
  return dirty.days.size > 0 || dirty.settings || dirty.templates;
}

async function request(url, method, payload) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30000);
  let res;
  try {
    if (method === 'GET') {
      const u = new URL(url);
      Object.entries(payload).forEach(([k, v]) => u.searchParams.set(k, v));
      u.searchParams.set('_', Date.now()); // avoid cached responses
      res = await fetch(u.toString(), { signal: ctrl.signal });
    } else {
      // text/plain keeps this a "simple" request: Apps Script can't answer CORS preflights.
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload),
        signal: ctrl.signal
      });
    }
  } catch (err) {
    if (!navigator.onLine) throw Object.assign(new Error('You are offline'), { offline: true });
    throw new Error('Could not reach your Google script. Check the URL, and that the deployment\'s "Who has access" is set to "Anyone".');
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('Google returned a web page instead of data. Make sure the deployment is a "Web app" with access set to "Anyone".');
  }
  if (!json.ok) throw new Error(json.error || 'Sync failed');
  return json;
}

function hasContent(log) {
  return log && (
    (log.meals && log.meals.length) || (log.workouts && log.workouts.length) ||
    log.steps > 0 || log.water > 0 || (log.weight !== null && log.weight !== undefined) ||
    (log.sleepHours !== null && log.sleepHours !== undefined) ||
    (log.habits && Object.values(log.habits).some(Boolean))
  );
}

function stripMeta(log) {
  const { updatedAt, ...rest } = log;
  return rest;
}

async function pullAndMerge() {
  const json = await request(cfg.url, 'GET', { action: 'pull', key: cfg.key || '' });
  lastPullAt = Date.now();
  let changed = false;
  const remoteDays = json.days || {};

  Object.entries(remoteDays).forEach(([d, r]) => {
    const local = state.logs[d];
    const lu = (local && local.updatedAt) || 0;
    const ru = Number(r.updatedAt) || 0;
    if (!local || lu < ru) {
      if (local || hasContent(r.log)) {
        state.logs[d] = { ...normalizeLog(r.log), updatedAt: ru };
        changed = true;
      }
      dirty.days.delete(d);
    } else if (lu > ru) {
      dirty.days.add(d);
    } else {
      dirty.days.delete(d);
    }
  });
  Object.keys(state.logs).forEach(d => {
    if (!(d in remoteDays)) {
      const l = state.logs[d];
      if (l.updatedAt || hasContent(l)) dirty.days.add(d);
    }
  });

  const mergeBlob = (remote, localAt, apply, flag) => {
    const ru = remote ? Number(remote.updatedAt) || 0 : -1;
    if (remote && ru > localAt) {
      apply(remote.data);
      dirty[flag] = false;
      changed = true;
    } else if (!remote || localAt > ru) {
      dirty[flag] = true;
    } else {
      dirty[flag] = false;
    }
  };
  mergeBlob(json.settings, state.settingsUpdatedAt || 0, data => {
    state.settings = { ...DEFAULT_SETTINGS, ...(data || {}) };
    state.settingsUpdatedAt = Number(json.settings.updatedAt);
  }, 'settings');
  mergeBlob(json.templates, state.templatesUpdatedAt || 0, data => {
    state.templates = Array.isArray(data) ? data : [];
    state.templatesUpdatedAt = Number(json.templates.updatedAt);
  }, 'templates');

  if (changed) {
    persist();
    hooks.onRemoteApplied();
  }
  saveCfg();
}

function buildPushPayload({ stamp }) {
  const days = {};
  dirty.days.forEach(d => {
    const l = state.logs[d];
    if (!l) { dirty.days.delete(d); return; }
    if (!l.updatedAt && stamp) l.updatedAt = Date.now();
    days[d] = { updatedAt: l.updatedAt || 1, log: stripMeta(l) };
  });
  const payload = { action: 'push', key: cfg.key || '', days };
  if (dirty.settings) payload.settings = { updatedAt: state.settingsUpdatedAt || 1, data: state.settings };
  if (dirty.templates) payload.templates = { updatedAt: state.templatesUpdatedAt || 1, data: state.templates };
  return payload;
}

async function push() {
  if (!hasDirty()) { setStatus('synced'); return; }
  const payload = buildPushPayload({ stamp: true });
  const res = await request(cfg.url, 'POST', payload);
  Object.entries(payload.days).forEach(([d, v]) => {
    if (((state.logs[d] && state.logs[d].updatedAt) || 1) === v.updatedAt) dirty.days.delete(d);
  });
  if (payload.settings && (state.settingsUpdatedAt || 1) === payload.settings.updatedAt) dirty.settings = false;
  if (payload.templates && (state.templatesUpdatedAt || 1) === payload.templates.updatedAt) dirty.templates = false;
  saveCfg();
  // Another device saved something newer in the meantime: fetch it.
  if (res.stale && res.stale.length) await pullAndMerge();
}

async function run(withPull) {
  if (!cfg.url) return;
  if (busy) { again = true; return; }
  busy = true;
  clearTimeout(retryTimer);
  setStatus('syncing');
  try {
    if (withPull) await pullAndMerge();
    await push();
    retryDelay = 0;
    setStatus('synced');
  } catch (err) {
    if (err.offline) {
      setStatus('offline', 'Offline — changes will sync when you reconnect.');
    } else {
      setStatus('error', err.message);
      retryDelay = Math.min(300000, retryDelay ? retryDelay * 2 : 30000);
      retryTimer = setTimeout(() => run(true), retryDelay);
    }
  } finally {
    busy = false;
    if (again && cfg.url) {
      again = false;
      schedulePush(500);
    }
  }
}

function schedulePush(delay = PUSH_DELAY_MS) {
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => run(false), delay);
}

export function syncNow() {
  return run(true);
}

/** Best-effort send when the page is being hidden/closed. */
function flushBeacon() {
  if (!cfg.url || !hasDirty() || !navigator.sendBeacon) return;
  try {
    const blob = new Blob([JSON.stringify(buildPushPayload({ stamp: true }))], { type: 'text/plain;charset=utf-8' });
    navigator.sendBeacon(cfg.url, blob);
  } catch { /* the next sync will catch up */ }
}

export function initSync(h) {
  hooks = { ...hooks, ...h };
  onChange(change => {
    if (!cfg.url) return;
    (change.dates || []).forEach(d => dirty.days.add(d));
    if (change.type === 'settings' || change.type === 'all') dirty.settings = true;
    if (change.type === 'templates' || change.type === 'all') dirty.templates = true;
    saveCfg();
    schedulePush();
  });
  document.addEventListener('visibilitychange', () => {
    if (!cfg.url) return;
    if (document.visibilityState === 'hidden') {
      if (pushTimer) { clearTimeout(pushTimer); pushTimer = null; flushBeacon(); }
    } else if (Date.now() - lastPullAt > 60000) {
      run(true);
    }
  });
  window.addEventListener('online', () => { if (cfg.url) run(true); });
  hooks.onStatus(status);
  if (cfg.url) run(true);
}

export async function connect(rawUrl, key) {
  const url = String(rawUrl || '').trim().split('?')[0].split('#')[0];
  if (!URL_RE.test(url)) {
    throw new Error('That doesn\'t look like a Web app URL. It should start with https://script.google.com/macros/s/ and end with /exec.');
  }
  const ping = await request(url, 'GET', { action: 'ping', key: key || '' });
  if (ping.app !== 'cut90') throw new Error('That script answered, but it isn\'t the Cut90 sync script. Paste the script from the "Copy script" button.');
  cfg = { url, key: key || '', lastSyncAt: null };
  dirty.days.clear();
  dirty.settings = false;
  dirty.templates = false;
  saveCfg();
  await run(true);
  if (status.state === 'error') throw new Error(status.message);
  return ping;
}

export function disconnect() {
  clearTimeout(pushTimer);
  clearTimeout(retryTimer);
  cfg = {};
  dirty.days.clear();
  dirty.settings = false;
  dirty.templates = false;
  try { localStorage.removeItem(CFG_KEY); } catch { /* ignore */ }
  setStatus('off');
}

/**
 * Cut90 Tracker – Google Sheets sync script
 * ------------------------------------------
 * 1. Open a new Google Sheet, then Extensions → Apps Script.
 * 2. Delete everything in the editor and paste this whole file. Click Save.
 * 3. Deploy → New deployment → type "Web app"
 *      Execute as: Me        Who has access: Anyone
 *    Click Deploy and allow access (for your own script, Google may say
 *    "unverified app": click Advanced → Go to project).
 * 4. Copy the Web app URL (ends in /exec) into the tracker's settings.
 *
 * Your data is written to this spreadsheet only. Tabs created:
 *   Daily, Meals, Activities  – readable copies you can use in Sheets
 *   _sync (hidden)            – raw data used for syncing; don't edit it
 */

// Optional extra protection: put any secret text here, and the same text in
// the tracker's "Sync key" field. Leave empty to rely on the private URL only.
const SYNC_KEY = '';

const DATA_SHEET = '_sync';

function doGet(e) {
  return respond_(handle_((e && e.parameter) || {}));
}

function doPost(e) {
  let body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return respond_({ ok: false, error: 'Invalid request body' });
  }
  return respond_(handle_(body));
}

function handle_(p) {
  try {
    if (SYNC_KEY && p.key !== SYNC_KEY) return { ok: false, error: 'Wrong sync key' };
    switch (p.action) {
      case 'ping':
        return { ok: true, app: 'cut90', version: 1, sheet: SpreadsheetApp.getActiveSpreadsheet().getName() };
      case 'pull':
        return pull_();
      case 'push':
        return push_(p);
      default:
        return { ok: false, error: 'Unknown action' };
    }
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

function respond_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ---------- storage (_sync sheet: key | updatedAt | json) ----------

function dataSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(DATA_SHEET);
  if (!sh) {
    sh = ss.insertSheet(DATA_SHEET);
    sh.getRange('A:A').setNumberFormat('@');
    sh.getRange(1, 1, 1, 3).setValues([['key', 'updatedAt', 'json']]);
    if (ss.getSheets().length > 1) sh.hideSheet();
  }
  return sh;
}

function readStore_(sh) {
  const store = {};
  const last = sh.getLastRow();
  if (last < 2) return store;
  sh.getRange(2, 1, last - 1, 3).getValues().forEach(function (r) {
    if (r[0]) store[String(r[0])] = { updatedAt: Number(r[1]) || 0, json: String(r[2] || '') };
  });
  return store;
}

function writeStore_(sh, store) {
  const keys = Object.keys(store).sort();
  const last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, 3).clearContent();
  if (!keys.length) return;
  const rows = keys.map(function (k) { return [k, store[k].updatedAt, store[k].json]; });
  sh.getRange(2, 1, rows.length, 3).setValues(rows);
}

function parse_(json, fallback) {
  try { return JSON.parse(json); } catch (err) { return fallback; }
}

// ---------- actions ----------

function pull_() {
  const store = readStore_(dataSheet_());
  const out = { ok: true, days: {} };
  Object.keys(store).forEach(function (k) {
    const item = store[k];
    if (k.indexOf('day:') === 0) {
      out.days[k.slice(4)] = { updatedAt: item.updatedAt, log: parse_(item.json, {}) };
    } else if (k === 'settings' || k === 'templates') {
      out[k] = { updatedAt: item.updatedAt, data: parse_(item.json, k === 'templates' ? [] : {}) };
    }
  });
  return out;
}

function push_(p) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = dataSheet_();
    const store = readStore_(sh);
    const stale = [];
    let changed = false;

    function put(key, updatedAt, data) {
      const cur = store[key];
      if (cur && cur.updatedAt > updatedAt) { stale.push(key); return; } // a newer version is already saved
      const json = JSON.stringify(data);
      if (json.length > 49000) throw new Error('Entry too large to store: ' + key);
      if (cur && cur.updatedAt === updatedAt && cur.json === json) return;
      store[key] = { updatedAt: updatedAt, json: json };
      changed = true;
    }

    const days = p.days || {};
    Object.keys(days).forEach(function (d) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
      put('day:' + d, Number(days[d].updatedAt) || 0, days[d].log || {});
    });
    if (p.settings) put('settings', Number(p.settings.updatedAt) || 0, p.settings.data || {});
    if (p.templates) put('templates', Number(p.templates.updatedAt) || 0, p.templates.data || []);

    if (changed) {
      writeStore_(sh, store);
      rebuildViews_(store);
    }
    return { ok: true, stale: stale };
  } finally {
    lock.releaseLock();
  }
}

// ---------- readable tabs ----------

function rebuildViews_(store) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const settings = store.settings ? parse_(store.settings.json, {}) : {};
  const dates = Object.keys(store).filter(function (k) { return k.indexOf('day:') === 0; }).map(function (k) { return k.slice(4); }).sort();

  const daily = [];
  const meals = [];
  const acts = [];
  dates.forEach(function (d) {
    const log = parse_(store['day:' + d].json, {});
    const m = log.meals || [];
    const w = log.workouts || [];
    const sum = function (arr, f) { return arr.reduce(function (a, x) { return a + (Number(x[f]) || 0); }, 0); };
    const habits = log.habits || {};
    const habitCount = Object.keys(habits).filter(function (k) { return habits[k]; }).length;
    const empty = !m.length && !w.length && !log.steps && !log.water && log.weight == null && log.sleepHours == null && !habitCount;
    if (empty) return;
    daily.push([
      d,
      settings.startDate ? dayNumber_(settings.startDate, d) : '',
      log.weight == null ? '' : log.weight,
      sum(m, 'calories'), round1_(sum(m, 'protein')), round1_(sum(m, 'carbs')), round1_(sum(m, 'fats')),
      sum(w, 'kcal'),
      log.steps || 0,
      log.water || 0,
      log.sleepHours == null ? '' : log.sleepHours,
      habitCount,
      new Date(store['day:' + d].updatedAt)
    ]);
    m.forEach(function (x) { meals.push([d, x.window || '', x.name || '', Number(x.calories) || 0, Number(x.protein) || 0, Number(x.carbs) || 0, Number(x.fats) || 0]); });
    w.forEach(function (x) { acts.push([d, x.name || '', x.type || '', Number(x.mins) || 0, Number(x.kcal) || 0]); });
  });

  writeView_(ss, 'Daily', ['Date', 'Day #', 'Weight (kg)', 'Calories', 'Protein (g)', 'Carbs (g)', 'Fats (g)', 'Exercise (kcal)', 'Steps', 'Water (ml)', 'Sleep (h)', 'Habits (of 3)', 'Last updated'], daily);
  writeView_(ss, 'Meals', ['Date', 'Meal', 'Food', 'Calories', 'Protein (g)', 'Carbs (g)', 'Fats (g)'], meals);
  writeView_(ss, 'Activities', ['Date', 'Activity', 'Type', 'Minutes', 'kcal'], acts);

  // Remove the blank default tab once real tabs exist.
  ['Sheet1', 'Feuille 1', 'Hoja 1', 'Tabelle1'].forEach(function (n) {
    const s = ss.getSheetByName(n);
    if (s && s.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(s);
  });
}

function writeView_(ss, name, header, rows) {
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  sh.clearContents();
  const values = [header].concat(rows);
  sh.getRange(1, 1, values.length, header.length).setValues(values);
  sh.getRange(1, 1, 1, header.length).setFontWeight('bold');
  sh.setFrozenRows(1);
}

function dayNumber_(startStr, dStr) {
  const a = startStr.split('-').map(Number);
  const b = dStr.split('-').map(Number);
  return Math.round((Date.UTC(b[0], b[1] - 1, b[2]) - Date.UTC(a[0], a[1] - 1, a[2])) / 86400000) + 1;
}

function round1_(v) {
  return Math.round(v * 10) / 10;
}

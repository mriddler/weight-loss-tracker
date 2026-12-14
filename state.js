// App state, persistence (localStorage) and change notifications.
import { addDays } from './dates.js';

export const STORAGE_KEY = 'cut90_planb_v1';

export const DEFAULT_SETTINGS = {
  startDate: '2026-12-14',
  totalDays: 90,
  startWeight: 101.0,
  targetWeight: 85.0,
  calories: 1700,
  protein: 175,
  carbs: 135,
  fats: 55,
  steps: 10000,
  water: 3200,
  sleepTarget: 7.5
};

function freshState() {
  return {
    version: 2,
    settings: { ...DEFAULT_SETTINGS },
    settingsUpdatedAt: 0,
    logs: {},            // keyed by 'YYYY-MM-DD'; each log has updatedAt (ms) once edited
    templates: [],       // user-saved meal templates
    templatesUpdatedAt: 0,
    milestonesSeen: null // ids of milestones already announced (local only)
  };
}

export const state = freshState();

export function emptyLog() {
  return {
    meals: [],
    workouts: [],
    steps: 0,
    water: 0,
    weight: null,
    sleepHours: null,
    habits: { workCutoff: false, sleep11: false, noNapCaffeine: false }
  };
}

export function normalizeLog(log) {
  const base = emptyLog();
  const src = log && typeof log === 'object' ? log : {};
  return {
    ...base,
    ...src,
    meals: Array.isArray(src.meals) ? src.meals : [],
    workouts: Array.isArray(src.workouts) ? src.workouts : [],
    habits: { ...base.habits, ...(src.habits || {}) }
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    const logs = {};
    Object.entries(parsed.logs || {}).forEach(([d, l]) => { logs[d] = normalizeLog(l); });
    Object.assign(state, freshState(), {
      settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) },
      settingsUpdatedAt: parsed.settingsUpdatedAt || 0,
      logs,
      templates: Array.isArray(parsed.templates) ? parsed.templates : [],
      templatesUpdatedAt: parsed.templatesUpdatedAt || 0,
      milestonesSeen: Array.isArray(parsed.milestonesSeen) ? parsed.milestonesSeen : null
    });
  } catch (err) {
    console.error('Failed to read localStorage:', err);
  }
}

/** Write state to localStorage. Returns false if storage is full/blocked. */
export function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch (err) {
    return false;
  }
}

const listeners = new Set();
export function onChange(fn) { listeners.add(fn); }
function emit(change) {
  change.saved = persist();
  listeners.forEach(fn => fn(change));
}

export function getDayLog(dateStr) {
  if (!state.logs[dateStr]) state.logs[dateStr] = emptyLog();
  return state.logs[dateStr];
}

/** Call after mutating a day's log. */
export function commitDay(dateStr) {
  getDayLog(dateStr).updatedAt = Date.now();
  emit({ type: 'day', dates: [dateStr] });
}

export function commitDays(dates) {
  const now = Date.now();
  dates.forEach(d => { getDayLog(d).updatedAt = now; });
  emit({ type: 'day', dates });
}

export function commitSettings() {
  state.settingsUpdatedAt = Date.now();
  emit({ type: 'settings' });
}

export function commitTemplates() {
  state.templatesUpdatedAt = Date.now();
  emit({ type: 'templates' });
}

/**
 * Replace everything (import / reset). Days that existed before but not in
 * `next` are kept as empty days with a fresh timestamp, so the deletion also
 * syncs to Google Sheets instead of being re-downloaded.
 */
export function replaceAll(next) {
  const now = Date.now();
  const dates = new Set([...Object.keys(state.logs), ...Object.keys(next.logs || {})]);
  const logs = {};
  dates.forEach(d => {
    logs[d] = { ...normalizeLog(next.logs && next.logs[d]), updatedAt: now };
  });
  state.logs = logs;
  state.settings = { ...DEFAULT_SETTINGS, ...(next.settings || {}) };
  state.settingsUpdatedAt = now;
  state.templates = Array.isArray(next.templates) ? next.templates : [];
  state.templatesUpdatedAt = now;
  emit({ type: 'all', dates: [...dates] });
}

export function getEndDateStr() {
  return addDays(state.settings.startDate, state.settings.totalDays - 1);
}

export function mealTotals(log) {
  return ((log && log.meals) || []).reduce((acc, m) => {
    acc.calories += Number(m.calories) || 0;
    acc.protein += Number(m.protein) || 0;
    acc.carbs += Number(m.carbs) || 0;
    acc.fats += Number(m.fats) || 0;
    return acc;
  }, { calories: 0, protein: 0, carbs: 0, fats: 0 });
}

/** True when a day has anything meaningful logged. */
export function hasActivity(log) {
  if (!log) return false;
  return mealTotals(log).calories > 0
    || (log.workouts && log.workouts.length > 0)
    || (log.weight !== null && log.weight !== undefined)
    || log.steps > 0;
}

export function newId() {
  return Date.now() + Math.random();
}

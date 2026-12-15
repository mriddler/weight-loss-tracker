/**
 * Cut90 • 90-Day Fitness & Nutrition Tracker (Plan B)
 * Entry point: wires up events and renders the dashboard.
 * Data lives in localStorage ('cut90_planb_v1'); Google Sheets sync is optional.
 */
import { addDays, diffDays, formatHumanDate, formatShortDate, getTodayLocalStr } from './dates.js';
import {
  state, loadState, persist, onChange, getDayLog, commitDay, commitDays, commitSettings,
  commitTemplates, replaceAll, getEndDateStr, mealTotals, hasActivity, newId, DEFAULT_SETTINGS
} from './state.js';
import { buildPlannedCurve, getWeighIns, computeTrend, computeForecast } from './plan.js';
import { evaluateMilestones, currentStreak } from './milestones.js';
import { searchFoods, scaleFood } from './food.js';
import { renderWeightChart, renderTrendChart, renderHeatmap } from './charts.js';
import * as sync from './sync.js';
import { generateInsights } from './insights.js';
import { AI_PRESETS, AI_PROVIDERS, buildPrompt, buildPromptForUrl, openInAI, copyText } from './ai.js';

const $ = id => document.getElementById(id);
const THEME_KEY = 'cut90_theme';

let selectedDateStr = DEFAULT_SETTINGS.startDate;
let activeTrendMetric = 'calories';
let foodResults = [];
let openFoodIdx = -1;
let foodSearchSeq = 0;
let lastMilestones = [];
let scriptText = null;
let insightsExpanded = false;
let lastInsights = [];
let lastAiCtx = null;
let aiPreset = 'weekly';
const INSIGHTS_COLLAPSED = 4;

// ---------- helpers ----------

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const fmt1 = v => (Math.round(Number(v) * 10) / 10).toString();

function showToast(message, type = 'success') {
  const container = $('toastContainer');
  const el = document.createElement('div');
  const colors = type === 'error' ? 'bg-rose-600 text-white' : 'bg-slate-900 text-white';
  el.className = `toast-enter px-4 py-2.5 rounded-xl shadow-lg text-xs font-semibold ${colors}`;
  el.textContent = message;
  container.appendChild(el);
  while (container.children.length > 3) container.firstElementChild.remove();
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.2s';
    setTimeout(() => el.remove(), 220);
  }, 2600);
}

function isDark() {
  return document.documentElement.classList.contains('dark');
}

// ---------- theme ----------

function applyThemeUI() {
  const dark = isDark();
  document.querySelectorAll('.theme-icon-dark').forEach(el => el.classList.toggle('hidden', dark));
  document.querySelectorAll('.theme-icon-light').forEach(el => el.classList.toggle('hidden', !dark));
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? '#020617' : '#F8FAFC');
}

function toggleTheme() {
  const dark = !isDark();
  document.documentElement.classList.toggle('dark', dark);
  try { localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light'); } catch { /* ignore */ }
  applyThemeUI();
  renderAll();
}

function watchSystemTheme() {
  if (!window.matchMedia) return;
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const onChangeTheme = () => {
    let mode = 'system';
    try { mode = localStorage.getItem(THEME_KEY) || 'system'; } catch { /* ignore */ }
    if (mode !== 'system') return;
    document.documentElement.classList.toggle('dark', mq.matches);
    applyThemeUI();
    renderAll();
  };
  if (mq.addEventListener) mq.addEventListener('change', onChangeTheme);
}

// ---------- date navigation ----------

function clampToPlan(dateStr) {
  const end = getEndDateStr();
  if (dateStr < state.settings.startDate) return state.settings.startDate;
  if (dateStr > end) return end;
  return dateStr;
}

function initDateSelection() {
  const today = getTodayLocalStr();
  const end = getEndDateStr();
  selectedDateStr = today >= state.settings.startDate && today <= end ? today : state.settings.startDate;
  const picker = $('datePicker');
  picker.min = state.settings.startDate;
  picker.max = end;
  picker.value = selectedDateStr;
  $('planRangeLabel').textContent = `${formatShortDate(state.settings.startDate, true)} – ${formatShortDate(end, true)}`;
}

function selectDate(dateStr) {
  if (!dateStr) return;
  selectedDateStr = clampToPlan(dateStr);
  $('datePicker').value = selectedDateStr;
  renderAll();
}

function shiftDate(delta) {
  const candidate = addDays(selectedDateStr, delta);
  if (candidate >= state.settings.startDate && candidate <= getEndDateStr()) selectDate(candidate);
}

function jumpToToday() {
  const today = getTodayLocalStr();
  if (today < state.settings.startDate || today > getEndDateStr()) {
    showToast(`Today is outside the plan. Showing Day 1 (${formatShortDate(state.settings.startDate, true)})`);
  }
  selectDate(today >= state.settings.startDate && today <= getEndDateStr() ? today : state.settings.startDate);
}

// ---------- meals & templates ----------

function addMeal(meal, { toast = true } = {}) {
  const log = getDayLog(selectedDateStr);
  log.meals.push({ id: newId(), ...meal });
  commitDay(selectedDateStr);
  if (toast) showToast(`Added ${meal.name} (${meal.calories} kcal)`);
}

function sameAsTemplate(t, m) {
  return t.name === m.name && Number(t.calories) === Number(m.calories) && Number(t.protein) === Number(m.protein)
    && Number(t.carbs) === Number(m.carbs) && Number(t.fats) === Number(m.fats);
}

function findTemplateFor(meal) {
  return state.templates.find(t => sameAsTemplate(t, meal));
}

function saveTemplate(meal) {
  if (findTemplateFor(meal)) return false;
  state.templates.push({
    id: String(newId()),
    window: meal.window,
    name: meal.name,
    calories: Number(meal.calories),
    protein: Number(meal.protein),
    carbs: Number(meal.carbs),
    fats: Number(meal.fats)
  });
  commitTemplates();
  return true;
}

function toggleTemplateFromMeal(mealId) {
  const meal = getDayLog(selectedDateStr).meals.find(m => String(m.id) === String(mealId));
  if (!meal) return;
  const existing = findTemplateFor(meal);
  if (existing) {
    state.templates = state.templates.filter(t => t !== existing);
    commitTemplates();
    showToast('Removed from templates');
  } else {
    saveTemplate(meal);
    showToast(`Saved “${meal.name}” as a template`);
  }
}

function useTemplate(id) {
  const t = state.templates.find(x => String(x.id) === String(id));
  if (!t) return;
  addMeal({ window: t.window, name: t.name, calories: t.calories, protein: t.protein, carbs: t.carbs, fats: t.fats });
}

function deleteTemplate(id) {
  const t = state.templates.find(x => String(x.id) === String(id));
  if (!t) return;
  if (!confirm(`Delete the template “${t.name}”? Logged entries are not affected.`)) return;
  state.templates = state.templates.filter(x => x !== t);
  commitTemplates();
}

function handleAddMeal(e) {
  e.preventDefault();
  const meal = {
    window: $('mealWindow').value,
    name: $('mealName').value.trim(),
    calories: Number($('mealCalories').value),
    protein: Number($('mealProtein').value),
    carbs: Number($('mealCarbs').value),
    fats: Number($('mealFats').value)
  };
  if (!meal.name) return;
  const alsoTemplate = $('mealSaveTemplate').checked;
  addMeal(meal, { toast: false });
  if (alsoTemplate) saveTemplate(meal);
  ['mealName', 'mealCalories', 'mealProtein', 'mealCarbs', 'mealFats'].forEach(id => { $(id).value = ''; });
  $('mealSaveTemplate').checked = false;
  showToast(alsoTemplate ? `Logged ${meal.name} and saved it as a template` : `Logged ${meal.name}`);
}

function deleteMeal(mealId) {
  const log = getDayLog(selectedDateStr);
  log.meals = log.meals.filter(m => String(m.id) !== String(mealId));
  commitDay(selectedDateStr);
}

function clearDayMeals() {
  const log = getDayLog(selectedDateStr);
  if (log.meals.length === 0) return;
  if (!confirm(`Remove all ${log.meals.length} entries for ${formatShortDate(selectedDateStr)}?`)) return;
  log.meals = [];
  commitDay(selectedDateStr);
  showToast('Cleared meals for this day');
}

function copyYesterday() {
  const prev = addDays(selectedDateStr, -1);
  if (prev < state.settings.startDate) {
    showToast('There is no previous day in this plan', 'error');
    return;
  }
  const prevLog = state.logs[prev];
  if (!prevLog || !prevLog.meals || prevLog.meals.length === 0) {
    showToast(`Nothing logged on ${formatShortDate(prev)} to copy`, 'error');
    return;
  }
  const log = getDayLog(selectedDateStr);
  if (log.meals.length > 0 && !confirm(`This day already has ${log.meals.length} entries. Add ${prevLog.meals.length} more from ${formatShortDate(prev)}?`)) return;
  prevLog.meals.forEach(m => log.meals.push({ ...m, id: newId() }));
  commitDay(selectedDateStr);
  showToast(`Copied ${prevLog.meals.length} entries from ${formatShortDate(prev)}`);
}

// ---------- food search ----------

async function handleFoodSearch(e) {
  e.preventDefault();
  const q = $('foodSearchInput').value.trim();
  const box = $('foodResults');
  if (!q) { box.innerHTML = ''; foodResults = []; return; }
  const seq = ++foodSearchSeq;
  openFoodIdx = -1;
  box.innerHTML = `<div class="p-4 text-center text-xs text-slate-500 border border-slate-200 rounded-xl">Searching Open Food Facts…</div>`;
  try {
    const results = await searchFoods(q);
    if (seq !== foodSearchSeq) return;
    foodResults = results;
    renderFoodResults();
  } catch (err) {
    if (seq !== foodSearchSeq) return;
    foodResults = [];
    box.innerHTML = `<div class="p-4 text-center text-xs text-rose-600 border border-slate-200 rounded-xl">Food search is unavailable right now. Check your connection and try again.</div>`;
  }
}

function renderFoodResults() {
  const box = $('foodResults');
  if (!foodResults.length) {
    box.innerHTML = `<div class="p-4 text-center text-xs text-slate-500 border border-slate-200 rounded-xl">No foods found. Try simpler words, or add it manually below.</div>`;
    return;
  }
  const windowLabel = $('mealWindow').value;
  const rows = foodResults.map((f, i) => {
    const p = f.per100;
    const open = i === openFoodIdx;
    let detail = '';
    if (open) {
      const grams = f.servingG || 100;
      const v = scaleFood(f, grams);
      detail = `
        <div class="px-3 pb-3 pt-1 flex flex-wrap items-end gap-2 bg-blue-50/40">
          <div>
            <label class="block text-[11px] font-semibold text-slate-500 mb-1" for="foodGrams">Amount (g)</label>
            <input type="number" id="foodGrams" data-idx="${i}" min="1" max="3000" step="1" value="${grams}" class="w-24 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-900 focus:border-blue-500 focus:outline-none" />
          </div>
          <div id="foodPreview" class="flex-1 min-w-[150px] text-[11px] text-slate-600 pb-1.5">${previewHtml(v)}</div>
          <button type="button" data-action="food-add" data-idx="${i}" class="px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold">+ Add to ${escapeHtml(windowLabel)}</button>
          ${f.servingG ? `<p class="w-full text-[10px] text-slate-400">1 serving = ${escapeHtml(f.servingLabel || f.servingG + ' g')}</p>` : ''}
        </div>`;
    }
    return `
      <div class="${open ? 'bg-blue-50/40' : 'bg-white'}">
        <button type="button" data-action="food-toggle" data-idx="${i}" class="w-full text-left px-3 py-2 hover:bg-slate-50 transition">
          <div class="flex justify-between gap-2">
            <span class="text-xs font-semibold text-slate-800 truncate">${escapeHtml(f.name)}${f.brand ? ` <span class="font-normal text-slate-500">· ${escapeHtml(f.brand)}</span>` : ''}</span>
            <span class="text-xs font-semibold text-slate-500 whitespace-nowrap">${Math.round(p.calories)} kcal</span>
          </div>
          <p class="text-[11px] text-slate-500">per 100 g · ${fmt1(p.protein)}g P • ${fmt1(p.carbs)}g C • ${fmt1(p.fats)}g F</p>
        </button>
        ${detail}
      </div>`;
  }).join('');
  box.innerHTML = `
    <div class="border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-100 max-h-80 overflow-y-auto">${rows}</div>
    <div class="mt-1 flex justify-between text-[10px] text-slate-400">
      <span>Data: Open Food Facts (ODbL) — values may vary by brand</span>
      <button type="button" data-action="clear-food" class="hover:text-slate-700">Close results</button>
    </div>`;
}

function previewHtml(v) {
  return `<span class="font-bold text-slate-800">${v.calories} kcal</span> · <span class="text-blue-600">${v.protein}g P</span> · <span class="text-amber-600">${v.carbs}g C</span> · <span class="text-rose-600">${v.fats}g F</span>`;
}

function addFood(idx) {
  const f = foodResults[idx];
  if (!f) return;
  const grams = Number(($('foodGrams') && $('foodGrams').value) || f.servingG || 100);
  if (!(grams > 0)) { showToast('Enter an amount in grams', 'error'); return; }
  const v = scaleFood(f, grams);
  const name = `${f.name}${f.brand ? ` (${f.brand})` : ''} – ${Math.round(grams)} g`;
  addMeal({ window: $('mealWindow').value, name, ...v });
}

// ---------- weight, workouts, steps, water, sleep, habits ----------

function saveWeight(e) {
  if (e) e.preventDefault();
  const val = parseFloat($('weightInput').value);
  if (isNaN(val) || val < 40 || val > 250) {
    showToast('Enter a valid weight between 40 and 250 kg', 'error');
    return;
  }
  const log = getDayLog(selectedDateStr);
  log.weight = Number(val.toFixed(1));
  commitDay(selectedDateStr);
  showToast(`Saved ${log.weight.toFixed(1)} kg for ${formatShortDate(selectedDateStr)}`);
}

function clearWeight() {
  getDayLog(selectedDateStr).weight = null;
  commitDay(selectedDateStr);
}

function addWorkout(name, type, mins, kcal) {
  getDayLog(selectedDateStr).workouts.push({ id: newId(), name, type, mins: Number(mins), kcal: Number(kcal) });
  commitDay(selectedDateStr);
  showToast(`Logged ${name} (${mins} min)`);
}

function handleAddWorkout(e) {
  e.preventDefault();
  const name = $('workoutName').value.trim();
  if (!name) return;
  addWorkout(name, $('workoutType').value, $('workoutMins').value, $('workoutKcal').value);
  ['workoutName', 'workoutMins', 'workoutKcal'].forEach(id => { $(id).value = ''; });
}

function deleteWorkout(id) {
  const log = getDayLog(selectedDateStr);
  log.workouts = log.workouts.filter(w => String(w.id) !== String(id));
  commitDay(selectedDateStr);
}

function setSteps(val) {
  getDayLog(selectedDateStr).steps = Math.max(0, Math.round(Number(val) || 0));
  commitDay(selectedDateStr);
}

function incrementSteps(delta) {
  const log = getDayLog(selectedDateStr);
  log.steps = (log.steps || 0) + delta;
  commitDay(selectedDateStr);
}

function incrementWater(ml) {
  const log = getDayLog(selectedDateStr);
  log.water = (log.water || 0) + ml;
  commitDay(selectedDateStr);
}

function resetWater() {
  getDayLog(selectedDateStr).water = 0;
  commitDay(selectedDateStr);
}

function saveSleepHours(val) {
  const parsed = parseFloat(val);
  getDayLog(selectedDateStr).sleepHours = isNaN(parsed) ? null : Math.max(0, Math.min(20, parsed));
  commitDay(selectedDateStr);
}

function toggleHabit(key, checked) {
  getDayLog(selectedDateStr).habits[key] = checked;
  commitDay(selectedDateStr);
}

function getWeeklyWorkoutCounts(dateStr) {
  const weekIdx = Math.floor(diffDays(state.settings.startDate, dateStr) / 7);
  const weekStart = addDays(state.settings.startDate, weekIdx * 7);
  let strength = 0;
  let cardio = 0;
  for (let i = 0; i < 7; i++) {
    const log = state.logs[addDays(weekStart, i)];
    (log && log.workouts ? log.workouts : []).forEach(w => {
      if (w.type === 'Strength') strength++;
      else cardio++;
    });
  }
  return { strength, cardio, total: strength + cardio };
}

// ---------- rendering ----------

function renderAll() {
  const s = state.settings;
  const curve = buildPlannedCurve(s);
  const dayIndex = diffDays(s.startDate, selectedDateStr);
  const plannedObj = curve[dayIndex] || curve[0];
  const log = state.logs[selectedDateStr] || getDayLog(selectedDateStr);

  $('dayBadge').textContent = `Day ${dayIndex + 1} of ${s.totalDays}`;
  $('prevDayBtn').disabled = dayIndex <= 0;
  $('nextDayBtn').disabled = dayIndex >= s.totalDays - 1;
  $('nutritionDateLabel').textContent = formatHumanDate(selectedDateStr, true);
  $('nutritionTargetInline').textContent = `${s.calories.toLocaleString()} kcal (${s.protein}P / ${s.carbs}C / ${s.fats}F)`;

  // Calories & macros
  const totals = mealTotals(log);
  const exerciseBurned = log.workouts.reduce((sum, w) => sum + (Number(w.kcal) || 0), 0);
  const calRemaining = Math.round(s.calories - totals.calories);
  const calRemEl = $('kpiCalRemaining');
  const calBarEl = $('kpiCalBar');
  const calBadgeEl = $('kpiCalBadge');
  if (calRemaining >= 0) {
    calRemEl.textContent = calRemaining.toLocaleString();
    calRemEl.className = 'text-2xl font-extrabold text-slate-900';
    calBarEl.className = 'h-full bg-emerald-500 rounded-full progress-bar-fill';
    calBadgeEl.className = 'px-2 py-1 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700';
  } else {
    calRemEl.textContent = `+${Math.abs(calRemaining).toLocaleString()}`;
    calRemEl.className = 'text-2xl font-extrabold text-rose-600';
    calBarEl.className = 'h-full bg-rose-500 rounded-full progress-bar-fill';
    calBadgeEl.className = 'px-2 py-1 rounded-lg text-xs font-semibold bg-rose-50 text-rose-700';
  }
  calBarEl.style.width = `${Math.min(100, Math.round((totals.calories / s.calories) * 100))}%`;
  calBadgeEl.textContent = `${Math.round(totals.calories).toLocaleString()} / ${s.calories.toLocaleString()}`;
  $('kpiCalEaten').textContent = `Eaten: ${Math.round(totals.calories).toLocaleString()} kcal`;
  $('kpiCalBurned').textContent = `Exercise: +${exerciseBurned.toLocaleString()} kcal`;

  $('kpiProteinText').textContent = `${Math.round(totals.protein)} / ${s.protein}g`;
  $('kpiProteinBar').style.width = `${Math.min(100, (totals.protein / s.protein) * 100)}%`;
  $('kpiCarbsText').textContent = `${Math.round(totals.carbs)} / ${s.carbs}g`;
  $('kpiCarbsBar').style.width = `${Math.min(100, (totals.carbs / s.carbs) * 100)}%`;
  $('kpiFatsText').textContent = `${Math.round(totals.fats)} / ${s.fats}g`;
  $('kpiFatsBar').style.width = `${Math.min(100, (totals.fats / s.fats) * 100)}%`;

  // Weight: trend + forecast
  const weighIns = getWeighIns(state.logs);
  const trendPts = computeTrend(weighIns);
  const upToSel = trendPts.filter(p => p.dateStr <= selectedDateStr);
  const trendAtSel = upToSel.length ? upToSel[upToSel.length - 1] : (trendPts[0] || null);
  const plannedW = plannedObj.plannedWeight;
  const goalLoss = Number(s.startWeight) - Number(s.targetWeight);

  if (trendAtSel) {
    const diffFromPlan = Number((trendAtSel.trend - plannedW).toFixed(1));
    const lost = Math.max(0, Number(s.startWeight) - trendAtSel.trend);
    $('kpiTrendWeight').textContent = trendAtSel.trend.toFixed(1);
    $('kpiCurrentWeight').textContent = `${trendAtSel.weight.toFixed(1)} kg (${formatShortDate(trendAtSel.dateStr)})`;
    $('kpiTotalLost').textContent = `${lost.toFixed(1)} kg / ${goalLoss.toFixed(1)} kg`;
    const badge = $('kpiWeightDeltaBadge');
    if (diffFromPlan <= 0) {
      badge.textContent = `${Math.abs(diffFromPlan).toFixed(1)} kg ahead`;
      badge.className = 'px-2 py-1 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700';
    } else {
      badge.textContent = `+${diffFromPlan.toFixed(1)} kg vs plan`;
      badge.className = 'px-2 py-1 rounded-lg text-xs font-semibold bg-amber-50 text-amber-700';
    }
  } else {
    $('kpiTrendWeight').textContent = Number(s.startWeight).toFixed(1);
    $('kpiCurrentWeight').textContent = 'No weigh-ins yet';
    $('kpiTotalLost').textContent = `0.0 kg / ${goalLoss.toFixed(1)} kg`;
    const badge = $('kpiWeightDeltaBadge');
    badge.textContent = 'Start Baseline';
    badge.className = 'px-2 py-1 rounded-lg text-xs font-semibold bg-slate-100 text-slate-600';
  }
  $('kpiSelectedDateShort').textContent = formatShortDate(selectedDateStr);
  $('kpiPlannedWeight').textContent = `${plannedW.toFixed(1)} kg`;

  const forecast = computeForecast(weighIns, trendPts, s, getEndDateStr());
  renderForecast(forecast);

  const todayStr = getTodayLocalStr();
  lastInsights = generateInsights({ state, refDate: selectedDateStr, todayStr, curve, weighIns, trendPts, hour: new Date().getHours() });
  lastAiCtx = { state, refDate: selectedDateStr, todayStr, trendPts, forecast };
  renderInsights();

  // Adherence, streak & workouts
  const wk = getWeeklyWorkoutCounts(selectedDateStr);
  $('kpiWeeklyWorkoutsBadge').textContent = `${wk.total}/5 Workouts`;
  $('weeklyWorkoutSummary').textContent = `${wk.strength} Strength • ${wk.cardio} Cardio`;
  const habitsDone = Object.values(log.habits || {}).filter(Boolean).length;
  $('kpiTodayHabits').textContent = `${habitsDone} / 3 habits`;

  let logged = 0;
  let onTarget = 0;
  for (let i = 0; i < s.totalDays; i++) {
    const dLog = state.logs[addDays(s.startDate, i)];
    if (!hasActivity(dLog)) continue;
    logged++;
    const k = mealTotals(dLog).calories;
    if (k > 0 && k <= s.calories + 100) onTarget++;
  }
  $('kpiAdherencePct').textContent = `${logged ? Math.round((onTarget / logged) * 100) : 0}%`;
  $('kpiDaysLogged').textContent = `${logged} / ${s.totalDays} days`;
  const streakFrom = clampToPlan(getTodayLocalStr());
  const streak = currentStreak(state, streakFrom);
  $('kpiStreak').textContent = `${streak} day${streak === 1 ? '' : 's'}${streak >= 3 ? ' 🔥' : ''}`;

  renderTemplates();
  renderMealsList(log.meals);

  // Weight input
  $('plannedWeightPill').textContent = `Plan: ${plannedW.toFixed(1)} kg`;
  const hasWeight = log.weight !== null && log.weight !== undefined;
  if (document.activeElement !== $('weightInput')) $('weightInput').value = hasWeight ? log.weight : '';
  $('clearWeightBtn').classList.toggle('hidden', !hasWeight);

  renderWorkoutsList(log.workouts);

  if (document.activeElement !== $('stepsInput')) $('stepsInput').value = log.steps || '';
  $('stepsLabel').textContent = `${(log.steps || 0).toLocaleString()} / ${s.steps.toLocaleString()}`;
  $('stepsBar').style.width = `${Math.min(100, ((log.steps || 0) / s.steps) * 100)}%`;
  $('waterLabel').textContent = `${(log.water || 0).toLocaleString()} / ${s.water.toLocaleString()} ml`;
  $('waterBar').style.width = `${Math.min(100, ((log.water || 0) / s.water) * 100)}%`;

  if (document.activeElement !== $('sleepHoursInput')) {
    $('sleepHoursInput').value = log.sleepHours !== null && log.sleepHours !== undefined ? log.sleepHours : '';
  }
  document.querySelectorAll('[data-habit]').forEach(cb => { cb.checked = Boolean(log.habits && log.habits[cb.dataset.habit]); });

  const dark = isDark();
  renderWeightChart($('weightChartWrapper'), { curve, logs: state.logs, trendPts, selectedDateStr, startDate: s.startDate, dark });
  renderTrendChart($('trendChartWrapper'), { state, selectedDateStr, metric: activeTrendMetric, dark });
  renderHeatmap($('heatmapGrid'), { state, selectedDateStr });
  renderWeeklySummaryTable(curve);
  renderMilestones();
}

function renderForecast(fc) {
  const rateEl = $('fcRate');
  const goalEl = $('fcGoal');
  const subEl = $('fcGoalSub');
  $('fcTrend').textContent = fc.trendNow !== undefined ? `${fc.trendNow.toFixed(1)} kg` : '—';
  rateEl.className = 'text-sm sm:text-base font-extrabold text-slate-900';
  if (fc.weeklyRate !== undefined) {
    const r = fc.weeklyRate;
    rateEl.textContent = `${r <= 0 ? '−' : '+'}${Math.abs(r).toFixed(2)} kg/wk`;
    rateEl.className = `text-sm sm:text-base font-extrabold ${r < 0 ? 'text-emerald-600' : 'text-amber-600'}`;
  } else {
    rateEl.textContent = '—';
  }
  goalEl.className = 'text-sm sm:text-base font-extrabold text-slate-900';
  switch (fc.status) {
    case 'need-data':
      goalEl.textContent = '—';
      subEl.textContent = fc.needSpan ? 'Needs weigh-ins spread over 5+ days' : `Log ${fc.needed} more weigh-in${fc.needed === 1 ? '' : 's'}`;
      break;
    case 'reached':
      goalEl.textContent = 'Goal reached 🏆';
      subEl.textContent = 'Trend is at or below target';
      break;
    case 'flat':
      goalEl.textContent = 'Not trending down';
      subEl.textContent = 'Based on your last 3 weeks';
      goalEl.className = 'text-sm sm:text-base font-extrabold text-amber-600';
      break;
    case 'far':
      goalEl.textContent = '3+ years away';
      subEl.textContent = 'At your current rate';
      goalEl.className = 'text-sm sm:text-base font-extrabold text-amber-600';
      break;
    case 'ok': {
      goalEl.textContent = formatShortDate(fc.goalDate, true);
      const d = fc.daysVsPlan;
      if (d > 0) subEl.textContent = `${d} day${d === 1 ? '' : 's'} ahead of plan`;
      else if (d < 0) subEl.textContent = `${-d} day${d === -1 ? '' : 's'} behind plan`;
      else subEl.textContent = 'Right on plan';
      goalEl.className = `text-sm sm:text-base font-extrabold ${d >= 0 ? 'text-emerald-600' : 'text-amber-600'}`;
      break;
    }
    default:
      goalEl.textContent = '—';
      subEl.textContent = '';
  }
}

function renderTemplates() {
  const list = $('templateList');
  const tpls = state.templates;
  $('templateCount').textContent = tpls.length ? `${tpls.length} saved` : '';
  if (!tpls.length) {
    list.innerHTML = `
      <div class="sm:col-span-2 p-3 rounded-xl border border-dashed border-slate-300 text-[11px] text-slate-500">
        No templates yet. Tap <b>☆</b> on any logged entry, or tick “Also save as a template” when adding one, to log it again with one tap.
      </div>`;
    return;
  }
  list.innerHTML = tpls.map(t => `
    <div class="relative group">
      <button type="button" data-action="use-template" data-id="${escapeHtml(t.id)}" class="w-full text-left p-2.5 pr-8 rounded-xl border border-slate-200 hover:border-blue-400 hover:bg-blue-50/40 transition">
        <div class="flex justify-between items-center gap-2">
          <span class="text-xs font-bold text-slate-800 group-hover:text-blue-700 truncate">+ ${escapeHtml(t.name)}</span>
          <span class="text-xs font-semibold text-slate-500 whitespace-nowrap">${Math.round(t.calories)} kcal</span>
        </div>
        <p class="text-[11px] text-slate-500 mt-0.5">${fmt1(t.protein)}g P • ${fmt1(t.carbs)}g C • ${fmt1(t.fats)}g F (${escapeHtml(t.window)})</p>
      </button>
      <button type="button" data-action="delete-template" data-id="${escapeHtml(t.id)}" class="absolute top-1.5 right-1.5 w-6 h-6 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 text-xs" title="Delete template">✕</button>
    </div>`).join('');
}

function renderMealsList(meals) {
  const container = $('mealListContainer');
  $('mealCountLabel').textContent = `${meals.length} item${meals.length === 1 ? '' : 's'}`;
  if (meals.length === 0) {
    container.innerHTML = `<div class="p-6 text-center text-xs text-slate-400">No meals logged for ${formatShortDate(selectedDateStr)} yet. Use a template, search for a food, or add a custom entry.</div>`;
    return;
  }
  container.innerHTML = meals.map(m => {
    const isTpl = Boolean(findTemplateFor(m));
    return `
      <div class="flex items-center justify-between px-3.5 py-2.5 bg-white hover:bg-slate-50 transition">
        <div class="min-w-0 pr-2">
          <div class="flex items-center gap-2">
            <span class="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-600 whitespace-nowrap">${escapeHtml(m.window)}</span>
            <span class="text-xs font-semibold text-slate-800 truncate">${escapeHtml(m.name)}</span>
          </div>
          <div class="mt-0.5 flex items-center gap-2.5 text-[11px] text-slate-500">
            <span class="font-bold text-slate-700">${Math.round(m.calories)} kcal</span>
            <span class="text-blue-600 font-medium">${fmt1(m.protein)}g P</span>
            <span class="text-amber-600 font-medium">${fmt1(m.carbs)}g C</span>
            <span class="text-rose-600 font-medium">${fmt1(m.fats)}g F</span>
          </div>
        </div>
        <div class="flex items-center gap-0.5 shrink-0">
          <button type="button" data-action="save-template" data-id="${m.id}" class="p-1.5 rounded-lg text-base leading-none ${isTpl ? 'text-amber-500' : 'text-slate-400 hover:text-amber-500'} hover:bg-amber-50 transition" title="${isTpl ? 'Saved as template (tap to remove)' : 'Save as template'}">${isTpl ? '★' : '☆'}</button>
          <button type="button" data-action="delete-meal" data-id="${m.id}" class="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition" title="Remove item">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
          </button>
        </div>
      </div>`;
  }).join('');
}

function renderWorkoutsList(workouts) {
  const container = $('workoutListContainer');
  if (!workouts || workouts.length === 0) {
    container.innerHTML = `<p class="text-[11px] text-slate-400 text-center py-2">No workouts logged for this day.</p>`;
    return;
  }
  container.innerHTML = workouts.map(w => {
    const badge = w.type === 'Strength' ? 'bg-blue-50 text-blue-700' : 'bg-emerald-50 text-emerald-700';
    return `
      <div class="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 border border-slate-200/70">
        <div class="flex items-center gap-2 min-w-0">
          <span class="px-1.5 py-0.5 rounded text-[10px] font-semibold ${badge}">${escapeHtml(w.type)}</span>
          <span class="text-xs font-semibold text-slate-800 truncate">${escapeHtml(w.name)}</span>
          <span class="text-[11px] text-slate-500">• ${Number(w.mins)}m (${Number(w.kcal)} kcal)</span>
        </div>
        <button type="button" data-action="delete-workout" data-id="${w.id}" class="text-slate-400 hover:text-rose-600 text-xs px-1.5">✕</button>
      </div>`;
  }).join('');
}

function renderWeeklySummaryTable(curve) {
  const totalWeeks = Math.ceil(curve.length / 7);
  let rows = '';
  for (let w = 0; w < totalWeeks; w++) {
    const startIdx = w * 7;
    const endIdx = Math.min(curve.length - 1, startIdx + 6);
    const startStr = curve[startIdx].dateStr;
    const endStr = curve[endIdx].dateStr;
    const plannedEnd = curve[endIdx].plannedWeight;
    const weights = [];
    for (let i = startIdx; i <= endIdx; i++) {
      const l = state.logs[curve[i].dateStr];
      if (l && l.weight !== null && l.weight !== undefined) weights.push(Number(l.weight));
    }
    const avg = weights.length ? weights.reduce((a, b) => a + b, 0) / weights.length : null;
    let variance = '<span class="text-slate-300">—</span>';
    if (avg !== null) {
      const diff = Number((avg - plannedEnd).toFixed(1));
      variance = diff <= 0
        ? `<span class="text-emerald-600 font-semibold">${diff.toFixed(1)} kg</span>`
        : `<span class="text-amber-600 font-semibold">+${diff.toFixed(1)} kg</span>`;
    }
    rows += `
      <tr class="hover:bg-slate-50 cursor-pointer" data-action="select-date" data-date="${startStr}">
        <td class="px-3 py-2 font-bold text-slate-800">Wk ${w + 1}</td>
        <td class="px-3 py-2 text-slate-500">${formatShortDate(startStr)} – ${formatShortDate(endStr)}</td>
        <td class="px-3 py-2 text-right font-medium text-slate-700">${plannedEnd.toFixed(1)} kg</td>
        <td class="px-3 py-2 text-right font-bold text-slate-900">${avg !== null ? avg.toFixed(1) + ' kg' : '<span class="text-slate-300 font-normal">No log</span>'}</td>
        <td class="px-3 py-2 text-right">${variance}</td>
      </tr>`;
  }
  $('weeklySummaryBody').innerHTML = rows;
}

function milestoneProgressText(m) {
  const { cur, goal } = m.progress;
  if (m.metric === 'under') return cur === null ? 'No weigh-ins yet' : `Best: ${cur.toFixed(1)} kg`;
  if (m.metric === 'lost') return `${(cur || 0).toFixed(1)} / ${goal.toFixed(1)} kg`;
  return `${cur || 0} / ${goal}`;
}

function renderMilestones() {
  const list = evaluateMilestones(state);
  lastMilestones = list;
  const unlocked = list.filter(m => m.achievedOn);
  $('milestoneCount').textContent = `${unlocked.length} of ${list.length} unlocked`;
  // Unlocked first (most recent first), then locked in definition order.
  const ordered = [
    ...unlocked.slice().sort((a, b) => (a.achievedOn < b.achievedOn ? 1 : a.achievedOn > b.achievedOn ? -1 : 0)),
    ...list.filter(m => !m.achievedOn)
  ];
  $('milestoneGrid').innerHTML = ordered.map(m => {
    const done = Boolean(m.achievedOn);
    return `
      <div class="p-3 rounded-xl border ${done ? 'border-amber-200 bg-amber-50' : 'border-slate-200 bg-slate-50'}" title="${escapeHtml(m.desc)}">
        <div class="text-xl leading-none ${done ? '' : 'milestone-locked'}">${m.icon}</div>
        <p class="mt-1.5 text-xs font-bold ${done ? 'text-slate-900' : 'text-slate-500'}">${escapeHtml(m.title)}</p>
        <p class="text-[10px] ${done ? 'text-amber-700' : 'text-slate-400'}">${done ? `Unlocked ${formatShortDate(m.achievedOn)}` : escapeHtml(milestoneProgressText(m))}</p>
      </div>`;
  }).join('');
}

/** Toast newly unlocked milestones (or just mark them seen when silent). */
function announceMilestones({ silent = false } = {}) {
  const ids = lastMilestones.filter(m => m.achievedOn).map(m => m.id);
  const seen = new Set(state.milestonesSeen || []);
  const fresh = lastMilestones.filter(m => m.achievedOn && !seen.has(m.id));
  const firstRun = state.milestonesSeen === null;
  const changed = firstRun || fresh.length > 0 || ids.length !== seen.size;
  state.milestonesSeen = ids;
  if (changed) persist();
  if (silent || firstRun || !fresh.length) return;
  if (fresh.length <= 2) fresh.forEach(m => showToast(`🏅 Milestone unlocked: ${m.title}`));
  else showToast(`🏅 ${fresh.length} milestones unlocked!`);
}

// ---------- insights ----------

const SEVERITY_STYLE = {
  alert: { box: 'border-rose-200 bg-rose-50', chip: 'bg-rose-100 text-rose-700', label: 'Fix now' },
  warn: { box: 'border-amber-200 bg-amber-50', chip: 'bg-amber-100 text-amber-800', label: 'Improve' },
  tip: { box: 'border-blue-200 bg-blue-50', chip: 'bg-blue-100 text-blue-700', label: 'Tip' },
  win: { box: 'border-emerald-200 bg-emerald-50', chip: 'bg-emerald-100 text-emerald-700', label: 'Win' }
};

function visibleInsights() {
  if (insightsExpanded || lastInsights.length <= INSIGHTS_COLLAPSED) return lastInsights;
  const top = lastInsights.slice(0, INSIGHTS_COLLAPSED);
  // Always show at least one win when there is one: progress matters too.
  if (!top.some(i => i.severity === 'win')) {
    const win = lastInsights.find(i => i.severity === 'win');
    if (win) top[top.length - 1] = win;
  }
  return top;
}

function renderInsights() {
  const list = $('insightsList');
  $('insightsAsOf').textContent = selectedDateStr === getTodayLocalStr() ? 'today' : formatShortDate(selectedDateStr, true);

  const counts = { alert: 0, warn: 0, tip: 0, win: 0 };
  lastInsights.forEach(i => { counts[i.severity]++; });
  $('insightsSummary').innerHTML = ['alert', 'warn', 'tip', 'win']
    .filter(k => counts[k])
    .map(k => `<span class="px-2 py-0.5 rounded-lg ${SEVERITY_STYLE[k].chip}">${counts[k]} ${SEVERITY_STYLE[k].label.toLowerCase()}</span>`)
    .join('');

  if (!lastInsights.length) {
    list.innerHTML = `<div class="p-4 rounded-xl border border-dashed border-slate-300 text-xs text-slate-500 text-center">All clear: nothing needs attention right now. Keep logging and new insights will appear here.</div>`;
  } else {
    list.innerHTML = visibleInsights().map(i => {
      const st = SEVERITY_STYLE[i.severity];
      return `
        <div class="flex gap-3 p-3 rounded-xl border ${st.box}">
          <div class="text-xl leading-none pt-0.5 shrink-0" aria-hidden="true">${i.icon}</div>
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
              <p class="text-xs font-bold text-slate-900">${escapeHtml(i.title)}</p>
              <span class="px-1.5 py-0.5 rounded text-[10px] font-semibold ${st.chip}">${st.label} · ${escapeHtml(i.category)}</span>
            </div>
            <p class="mt-1 text-[11px] leading-relaxed text-slate-600">${escapeHtml(i.detail)}</p>
            <p class="mt-1.5 text-[11px] leading-relaxed font-semibold text-slate-800"><span class="text-slate-400">What to do →</span> ${escapeHtml(i.action)}</p>
            ${i.cta ? `<button type="button" data-action="insight-cta" data-target="${escapeHtml(i.cta.target)}" class="mt-2 px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-[11px] font-semibold text-slate-700">${escapeHtml(i.cta.label)} →</button>` : ''}
          </div>
        </div>`;
    }).join('');
  }

  const toggle = $('insightsToggle');
  const hiddenCount = lastInsights.length - INSIGHTS_COLLAPSED;
  toggle.classList.toggle('hidden', hiddenCount <= 0);
  toggle.textContent = insightsExpanded ? 'Show fewer' : `Show all ${lastInsights.length} insights`;

  renderAiPresets();
  if ($('aiPreview').open) renderAiPreview();
}

function runInsightCta(target) {
  if (target.startsWith('focus:')) {
    const el = $(target.slice(6));
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => el.focus({ preventScroll: true }), 350);
  } else if (target.startsWith('ai:')) {
    setAiPreset(target.slice(3));
    $('aiPanel').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

// ---------- Ask AI ----------

function renderAiPresets() {
  $('aiPresets').innerHTML = Object.entries(AI_PRESETS).map(([key, p]) => `
    <button type="button" data-action="ai-preset" data-preset="${key}"
      class="px-2.5 py-1.5 rounded-lg text-xs font-semibold transition ${key === aiPreset ? 'tab-active' : 'bg-slate-100 text-slate-700 hover:bg-blue-50 hover:text-blue-700'}">${escapeHtml(p.label)}</button>`).join('');
  $('aiCustom').classList.toggle('hidden', aiPreset !== 'custom');
}

function setAiPreset(key) {
  if (!AI_PRESETS[key]) return;
  aiPreset = key;
  renderAiPresets();
  if (key === 'custom') $('aiCustom').focus();
  if ($('aiPreview').open) renderAiPreview();
}

function aiQuestion() {
  if (aiPreset === 'custom') return $('aiCustom').value.trim();
  return AI_PRESETS[aiPreset].question;
}

function aiContext() {
  return { ...lastAiCtx, insights: lastInsights, question: aiQuestion() };
}

function renderAiPreview() {
  $('aiPreviewText').textContent = buildPrompt(aiContext());
}

function askAI(provider) {
  if (aiPreset === 'custom' && !aiQuestion()) {
    showToast('Type your question first', 'error');
    $('aiCustom').focus();
    return;
  }
  const ctx = aiContext();
  const full = buildPrompt(ctx);
  const { text, fits } = buildPromptForUrl(ctx, provider);
  const p = AI_PROVIDERS[provider];
  const copied = openInAI(provider, full, text, fits);
  if (p.prefill && fits) {
    showToast(`Opened ${p.label} with your summary. Review it and press send.`);
  } else if (copied) {
    showToast(`Summary copied. Paste it into ${p.label} (Ctrl/⌘+V) and send.`);
  } else {
    showToast('Couldn’t copy automatically. Use “Preview what will be shared” to copy it.', 'error');
  }
}

function copyForAI() {
  if (aiPreset === 'custom' && !aiQuestion()) {
    showToast('Type your question first', 'error');
    return;
  }
  if (copyText(buildPrompt(aiContext()))) showToast('Summary copied. Paste it into any AI chat.');
  else showToast('Couldn’t copy automatically. Use “Preview what will be shared”.', 'error');
}

// ---------- settings, import/export, demo ----------

function openSettingsModal() {
  const s = state.settings;
  $('setStartWeight').value = s.startWeight;
  $('setTargetWeight').value = s.targetWeight;
  $('setCalories').value = s.calories;
  $('setProtein').value = s.protein;
  $('setCarbs').value = s.carbs;
  $('setFats').value = s.fats;
  $('setSteps').value = s.steps;
  $('setWater').value = s.water;
  renderSyncSection();
  $('settingsModal').classList.remove('hidden');
  prefetchScript();
}

function closeSettingsModal() {
  $('settingsModal').classList.add('hidden');
}

function saveSettings(e) {
  e.preventDefault();
  const s = state.settings;
  s.startWeight = parseFloat($('setStartWeight').value) || DEFAULT_SETTINGS.startWeight;
  s.targetWeight = parseFloat($('setTargetWeight').value) || DEFAULT_SETTINGS.targetWeight;
  s.calories = parseInt($('setCalories').value, 10) || DEFAULT_SETTINGS.calories;
  s.protein = parseInt($('setProtein').value, 10) || DEFAULT_SETTINGS.protein;
  s.carbs = parseInt($('setCarbs').value, 10) || DEFAULT_SETTINGS.carbs;
  s.fats = parseInt($('setFats').value, 10) || DEFAULT_SETTINGS.fats;
  s.steps = parseInt($('setSteps').value, 10) || DEFAULT_SETTINGS.steps;
  s.water = parseInt($('setWater').value, 10) || DEFAULT_SETTINGS.water;
  commitSettings();
  closeSettingsModal();
  showToast('Updated Plan B targets');
}

function exportJSON() {
  const payload = { exportedAt: new Date().toISOString(), app: 'Cut90_PlanB', data: state };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `cut90-planb-backup-${getTodayLocalStr()}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast('Downloaded JSON backup');
}

function importJSON(event) {
  const input = event.target;
  const file = input.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = e => {
    try {
      const parsed = JSON.parse(e.target.result);
      const imported = parsed.data ? parsed.data : parsed;
      if (!imported.settings || !imported.logs) throw new Error('Invalid backup structure');
      if (!confirm('Replace all current data with this backup?')) return;
      replaceAll(imported);
      initDateSelection();
      closeSettingsModal();
      renderAll();
      showToast('Backup restored successfully');
    } catch (err) {
      showToast('Invalid JSON backup file', 'error');
    } finally {
      input.value = '';
    }
  };
  reader.readAsText(file);
}

function loadSampleDemoData() {
  if (!confirm('Load 14 days of demo data? This overwrites the first 14 days of your log.')) return;
  const curve = buildPlannedCurve(state.settings);
  const dates = [];
  for (let i = 0; i < 14; i++) {
    const d = curve[i].dateStr;
    const jitter = ((i % 3) - 1) * 0.35;
    state.logs[d] = {
      meals: [
        { id: newId(), window: 'Breakfast', name: 'Eggs & Sourdough Breakfast', calories: 450, protein: 45, carbs: 30, fats: 16 },
        { id: newId(), window: 'Lunch', name: 'Chicken, Rice & Salad', calories: 550, protein: 50, carbs: 48, fats: 14 },
        { id: newId(), window: 'Afternoon Anchor', name: 'Whey Shake & Apple', calories: 210, protein: 26, carbs: 22, fats: 2 },
        { id: newId(), window: 'Dinner', name: 'Grilled Fish & Veggies', calories: i === 5 ? 680 : 485, protein: 54, carbs: 32, fats: 15 }
      ],
      workouts: i % 2 === 0
        ? [{ id: newId(), name: i % 4 === 0 ? 'Upper Body Strength' : 'Lower Body Strength', type: 'Strength', mins: 45, kcal: 260 }]
        : (i % 3 === 0 ? [{ id: newId(), name: 'Zone 2 Cardio', type: 'Cardio', mins: 30, kcal: 240 }] : []),
      steps: 8800 + (i % 4) * 750,
      water: 3000 + (i % 3) * 250,
      weight: i % 2 === 0 || i === 13 ? Number((curve[i].plannedWeight + jitter).toFixed(1)) : null,
      sleepHours: 7.0 + (i % 3) * 0.5,
      habits: { workCutoff: i !== 5, sleep11: i !== 5 && i !== 10, noNapCaffeine: true }
    };
    dates.push(d);
  }
  closeSettingsModal();
  commitDays(dates);
  showToast('Loaded 14 days of Plan B sample logs');
}

function resetAllData() {
  if (!confirm('Delete ALL logs, templates and targets? This cannot be undone (export a backup first).')) return;
  replaceAll({ settings: { ...DEFAULT_SETTINGS }, logs: {}, templates: [] });
  state.milestonesSeen = [];
  persist();
  initDateSelection();
  closeSettingsModal();
  renderAll();
  showToast('All logs cleared. Ready for Day 1!');
}

// ---------- sync UI ----------

function prefetchScript() {
  if (scriptText !== null) return;
  fetch('Code.gs', { cache: 'no-cache' })
    .then(r => (r.ok ? r.text() : Promise.reject(new Error('not found'))))
    .then(t => { scriptText = t; })
    .catch(() => { scriptText = null; });
}

async function copyScript() {
  try {
    if (scriptText === null) {
      const r = await fetch('Code.gs', { cache: 'no-cache' });
      if (!r.ok) throw new Error('not found');
      scriptText = await r.text();
    }
    await navigator.clipboard.writeText(scriptText);
    showToast('Script copied. Paste it into Apps Script.');
  } catch (err) {
    window.open('Code.gs', '_blank', 'noopener');
    showToast('Couldn’t copy automatically. Select all and copy it from the opened page.', 'error');
  }
}

function syncStatusLabel(st) {
  switch (st.state) {
    case 'syncing': return { text: 'Syncing…', dot: 'bg-blue-500', cls: 'text-blue-600' };
    case 'synced': return { text: `Synced ${st.at ? new Date(st.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}`, dot: 'bg-emerald-500', cls: 'text-emerald-600' };
    case 'offline': return { text: 'Offline – will sync later', dot: 'bg-amber-500', cls: 'text-amber-600' };
    case 'error': return { text: 'Sync problem', dot: 'bg-rose-500', cls: 'text-rose-600' };
    case 'idle': return { text: 'Sheets connected', dot: 'bg-slate-400', cls: 'text-slate-500' };
    default: return { text: 'Not connected', dot: 'bg-slate-300', cls: 'text-slate-400' };
  }
}

function renderSyncStatus(st) {
  const connected = sync.isConnected();
  const label = syncStatusLabel(st);
  const pill = $('syncPill');
  pill.classList.toggle('hidden', !connected);
  pill.className = `${connected ? '' : 'hidden '}font-medium inline-flex items-center gap-1 hover:underline ${label.cls}`;
  $('syncDot').className = `w-1.5 h-1.5 rounded-full ${label.dot}`;
  $('syncPillText').textContent = label.text;
  pill.title = st.message || 'Google Sheets sync';
  $('syncStatusText').textContent = connected ? label.text : '';
  $('syncStatusText').className = `text-[11px] font-semibold ${label.cls}`;
  const errEl = $('syncConnectedError');
  errEl.textContent = st.state === 'error' ? st.message : '';
  errEl.classList.toggle('hidden', st.state !== 'error');
}

function renderSyncSection() {
  const connected = sync.isConnected();
  $('syncConnected').classList.toggle('hidden', !connected);
  $('syncSetup').classList.toggle('hidden', connected);
  $('syncError').classList.add('hidden');
  renderSyncStatus(sync.getStatus());
}

async function handleSyncConnect(e) {
  e.preventDefault();
  const btn = $('syncConnectBtn');
  const errEl = $('syncError');
  errEl.classList.add('hidden');
  btn.disabled = true;
  btn.textContent = 'Connecting…';
  try {
    const info = await sync.connect($('syncUrlInput').value, $('syncKeyInput').value.trim());
    $('syncUrlInput').value = '';
    renderSyncSection();
    showToast(`Connected to “${info.sheet || 'your Google Sheet'}”`);
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Connect Google Sheet';
  }
}

function disconnectSync() {
  if (!confirm('Stop syncing with Google Sheets? Your data stays in this browser and in the sheet.')) return;
  sync.disconnect();
  renderSyncSection();
  showToast('Google Sheets sync turned off');
}

// ---------- trend metric ----------

function switchTrendMetric(metric) {
  activeTrendMetric = metric;
  document.querySelectorAll('.trend-btn').forEach(btn => {
    btn.className = btn.dataset.metric === metric
      ? 'trend-btn px-2.5 py-1 rounded-lg tab-active transition'
      : 'trend-btn px-2.5 py-1 rounded-lg text-slate-600 hover:text-slate-900 transition';
  });
  const s = state.settings;
  const subtitles = {
    calories: `Daily logged calories vs. ${s.calories} kcal target`,
    protein: `Daily protein intake vs. ${s.protein}g target`,
    steps: `Daily steps vs. ${s.steps.toLocaleString()} target`,
    sleep: `Nightly sleep hours vs. ${s.sleepTarget}h target`
  };
  $('trendChartSubtitle').textContent = subtitles[metric];
  renderAll();
}

// ---------- event wiring ----------

const actions = {
  'prev-day': () => shiftDate(-1),
  'next-day': () => shiftDate(1),
  today: jumpToToday,
  export: exportJSON,
  'open-settings': openSettingsModal,
  'open-sync': () => { openSettingsModal(); $('syncSection').scrollIntoView({ block: 'start' }); },
  'close-settings': closeSettingsModal,
  'toggle-theme': toggleTheme,
  'clear-day': clearDayMeals,
  'copy-yesterday': copyYesterday,
  'use-template': el => useTemplate(el.dataset.id),
  'delete-template': el => deleteTemplate(el.dataset.id),
  'save-template': el => toggleTemplateFromMeal(el.dataset.id),
  'delete-meal': el => deleteMeal(el.dataset.id),
  'clear-weight': clearWeight,
  'quick-workout': el => addWorkout(el.dataset.name, el.dataset.type, el.dataset.mins, el.dataset.kcal),
  'delete-workout': el => deleteWorkout(el.dataset.id),
  'add-steps': el => incrementSteps(Number(el.dataset.amount)),
  'add-water': el => incrementWater(Number(el.dataset.amount)),
  'reset-water': resetWater,
  'trend-metric': el => switchTrendMetric(el.dataset.metric),
  'select-date': el => selectDate(el.dataset.date),
  'food-toggle': el => { const i = Number(el.dataset.idx); openFoodIdx = openFoodIdx === i ? -1 : i; renderFoodResults(); },
  'food-add': el => addFood(Number(el.dataset.idx)),
  'clear-food': () => { foodResults = []; openFoodIdx = -1; $('foodResults').innerHTML = ''; $('foodSearchInput').value = ''; },
  'insights-toggle': () => { insightsExpanded = !insightsExpanded; renderInsights(); },
  'insight-cta': el => runInsightCta(el.dataset.target),
  'ai-preset': el => setAiPreset(el.dataset.preset),
  'ai-open': el => askAI(el.dataset.provider),
  'ai-copy': copyForAI,
  demo: loadSampleDemoData,
  reset: resetAllData,
  'copy-script': copyScript,
  'sync-now': () => sync.syncNow(),
  'sync-disconnect': disconnectSync
};

function wireEvents() {
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const fn = actions[el.dataset.action];
    if (fn) fn(el, e);
  });

  $('settingsModal').addEventListener('click', e => { if (e.target === $('settingsModal')) closeSettingsModal(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSettingsModal(); });

  $('datePicker').addEventListener('change', e => selectDate(e.target.value));
  $('mealForm').addEventListener('submit', handleAddMeal);
  $('foodSearchForm').addEventListener('submit', handleFoodSearch);
  $('weightForm').addEventListener('submit', saveWeight);
  $('workoutForm').addEventListener('submit', handleAddWorkout);
  $('settingsForm').addEventListener('submit', saveSettings);
  $('syncForm').addEventListener('submit', handleSyncConnect);
  $('stepsInput').addEventListener('change', e => setSteps(e.target.value));
  $('sleepHoursInput').addEventListener('change', e => saveSleepHours(e.target.value));
  document.querySelectorAll('[data-habit]').forEach(cb => cb.addEventListener('change', () => toggleHabit(cb.dataset.habit, cb.checked)));
  document.querySelectorAll('.import-input').forEach(inp => inp.addEventListener('change', importJSON));

  // Live preview for the food amount
  $('foodResults').addEventListener('input', e => {
    if (e.target.id !== 'foodGrams') return;
    const f = foodResults[Number(e.target.dataset.idx)];
    if (f) $('foodPreview').innerHTML = previewHtml(scaleFood(f, e.target.value));
  });
  $('foodResults').addEventListener('keydown', e => {
    if (e.target.id === 'foodGrams' && e.key === 'Enter') {
      e.preventDefault();
      addFood(Number(e.target.dataset.idx));
    }
  });
  $('aiPreview').addEventListener('toggle', () => { if ($('aiPreview').open) renderAiPreview(); });
  $('aiCustom').addEventListener('input', () => { if ($('aiPreview').open) renderAiPreview(); });
  // Keep the "+ Add to <window>" label in sync with the meal window picker
  $('mealWindow').addEventListener('change', () => { if (foodResults.length) renderFoodResults(); });
}

// Every local change: re-render, report save status, announce milestones.
onChange(change => {
  const statusEl = $('saveStatus');
  if (change.saved) {
    statusEl.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-emerald-500"></span> Saved ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  } else {
    showToast('Browser storage full or blocked. Export a JSON backup!', 'error');
  }
  if (change.type === 'settings' || change.type === 'all') {
    const picker = $('datePicker');
    picker.min = state.settings.startDate;
    picker.max = getEndDateStr();
  }
  renderAll();
  announceMilestones();
});

// ---------- boot ----------

function boot() {
  loadState();
  applyThemeUI();
  watchSystemTheme();
  initDateSelection();
  wireEvents();
  renderAll();
  announceMilestones({ silent: true });
  sync.initSync({
    onStatus: renderSyncStatus,
    onRemoteApplied: () => {
      selectedDateStr = clampToPlan(selectedDateStr);
      renderAll();
      announceMilestones({ silent: true });
    }
  });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();

/**
 * Cut90 • 90-Day Fitness & Nutrition Dashboard (Plan B)
 * Persistence: localStorage under key 'cut90_planb_v1'
 * Cross-device sync: see js/sync.js (Google Sheets via Apps Script)
 */
const STORAGE_KEY = 'cut90_planb_v1';
const START_DATE_STR = '2026-12-14'; // Day 1: Monday, Dec 14, 2026
const TOTAL_DAYS = 90;

// Default Plan B Baseline Settings
const DEFAULT_SETTINGS = {
  startDate: START_DATE_STR,
  totalDays: TOTAL_DAYS,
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

// Application State
let appState = {
  settings: { ...DEFAULT_SETTINGS },
  logs: {} // keyed by 'YYYY-MM-DD'
};

let selectedDateStr = START_DATE_STR;
let activeTrendMetric = 'calories';

// ---------- Date Utilities (timezone-safe YYYY-MM-DD arithmetic) ----------
function parseDateUTC(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function formatDateUTC(dateObj) {
  const y = dateObj.getUTCFullYear();
  const m = String(dateObj.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDays(dateStr, offset) {
  const dt = parseDateUTC(dateStr);
  dt.setUTCDate(dt.getUTCDate() + offset);
  return formatDateUTC(dt);
}

function diffDays(startStr, endStr) {
  const msPerDay = 24 * 60 * 60 * 1000;
  return Math.round((parseDateUTC(endStr) - parseDateUTC(startStr)) / msPerDay);
}

function formatHumanDate(dateStr, includeYear = false) {
  const dt = parseDateUTC(dateStr);
  const opts = { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' };
  if (includeYear) opts.year = 'numeric';
  return dt.toLocaleDateString('en-US', opts);
}

function formatShortDate(dateStr) {
  const dt = parseDateUTC(dateStr);
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function getEndDateStr() {
  return addDays(appState.settings.startDate, appState.settings.totalDays - 1);
}

function getTodayLocalStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// ---------- Planned Weight Curve ----------
// Faster drop in Weeks 1-2 (~23% of total loss), then a gently decelerating curve to targetWeight.
function buildPlannedCurve() {
  const startW = Number(appState.settings.startWeight);
  const targetW = Number(appState.settings.targetWeight);
  const totalLoss = startW - targetW;
  const days = appState.settings.totalDays;
  const curve = [];

  const phase1Loss = totalLoss * 0.23125;
  const phase2Loss = totalLoss - phase1Loss;

  for (let i = 0; i < days; i++) {
    const dayNum = i + 1;
    const dateStr = addDays(appState.settings.startDate, i);
    let plannedW = startW;

    if (i === 0) {
      plannedW = startW;
    } else if (dayNum <= 14) {
      const t = i / 13;
      const eased = 1 - Math.pow(1 - t, 1.35);
      plannedW = startW - phase1Loss * eased;
    } else {
      const remDays = days - 14;
      const t2 = (dayNum - 14) / remDays;
      const eased2 = 1 - Math.pow(1 - t2, 1.12);
      plannedW = (startW - phase1Loss) - phase2Loss * eased2;
    }

    curve.push({ dayNum, dateStr, plannedWeight: Number(plannedW.toFixed(2)) });
  }
  return curve;
}

// Ensure a day log object exists with clean defaults
function getDayLog(dateStr) {
  if (!appState.logs[dateStr]) {
    appState.logs[dateStr] = {
      meals: [],
      workouts: [],
      steps: 0,
      water: 0,
      weight: null,
      sleepHours: null,
      habits: { workCutoff: false, sleep11: false, noNapCaffeine: false }
    };
  }
  return appState.logs[dateStr];
}

// ---------- Persistence ----------
function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      appState.settings = { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) };
      appState.logs = parsed.logs || {};
    }
  } catch (err) {
    console.error('Failed to read localStorage:', err);
  }
}

// Write to localStorage without touching sync bookkeeping (used when applying remote data)
function writeLocalState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(appState));
}

function saveState() {
  try {
    // Stamp changed days/settings with updatedAt and queue them for Google Sheet sync
    if (typeof stampChanges === 'function') stampChanges();
    writeLocalState();
    const statusEl = document.getElementById('saveStatus');
    statusEl.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-emerald-500"></span> Saved ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    showToast('Browser storage full or blocked. Export a JSON backup!', 'error');
  }
}

// ---------- Toast ----------
function showToast(message, type = 'success') {
  const container = document.getElementById('toastContainer');
  const el = document.createElement('div');
  const colors = type === 'error' ? 'bg-rose-600 text-white' : 'bg-slate-900 text-white';
  el.className = `toast-enter px-4 py-2.5 rounded-xl shadow-lg text-xs font-semibold ${colors}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.2s';
    setTimeout(() => el.remove(), 220);
  }, 2400);
}

// ---------- Date Navigation ----------
function initDateSelection() {
  const todayStr = getTodayLocalStr();
  const endStr = getEndDateStr();
  if (todayStr >= appState.settings.startDate && todayStr <= endStr) {
    selectedDateStr = todayStr;
  } else {
    selectedDateStr = appState.settings.startDate;
  }
  const picker = document.getElementById('datePicker');
  picker.min = appState.settings.startDate;
  picker.max = endStr;
  picker.value = selectedDateStr;
}

function shiftDate(delta) {
  const candidate = addDays(selectedDateStr, delta);
  const endStr = getEndDateStr();
  if (candidate >= appState.settings.startDate && candidate <= endStr) {
    selectedDateStr = candidate;
    document.getElementById('datePicker').value = selectedDateStr;
    renderAll();
  }
}

function selectDateFromPicker(val) {
  const endStr = getEndDateStr();
  if (!val) return;
  if (val < appState.settings.startDate) selectedDateStr = appState.settings.startDate;
  else if (val > endStr) selectedDateStr = endStr;
  else selectedDateStr = val;
  document.getElementById('datePicker').value = selectedDateStr;
  renderAll();
}

function jumpToToday() {
  const todayStr = getTodayLocalStr();
  const endStr = getEndDateStr();
  if (todayStr >= appState.settings.startDate && todayStr <= endStr) {
    selectedDateStr = todayStr;
  } else {
    selectedDateStr = appState.settings.startDate;
    showToast('Showing Day 1 (Dec 14, 2026)');
  }
  document.getElementById('datePicker').value = selectedDateStr;
  renderAll();
}

// ---------- Meals ----------
function addPresetMeal(windowName, name, calories, protein, carbs, fats) {
  const log = getDayLog(selectedDateStr);
  log.meals.push({
    id: Date.now() + Math.random(),
    window: windowName,
    name,
    calories: Number(calories),
    protein: Number(protein),
    carbs: Number(carbs),
    fats: Number(fats)
  });
  saveState();
  renderAll();
  showToast(`Added ${name} (${calories} kcal)`);
}

function handleAddMeal(e) {
  e.preventDefault();
  const windowName = document.getElementById('mealWindow').value;
  const name = document.getElementById('mealName').value.trim();
  const calories = Number(document.getElementById('mealCalories').value);
  const protein = Number(document.getElementById('mealProtein').value);
  const carbs = Number(document.getElementById('mealCarbs').value);
  const fats = Number(document.getElementById('mealFats').value);

  if (!name) return;

  const log = getDayLog(selectedDateStr);
  log.meals.push({ id: Date.now() + Math.random(), window: windowName, name, calories, protein, carbs, fats });

  ['mealName', 'mealCalories', 'mealProtein', 'mealCarbs', 'mealFats'].forEach(id => {
    document.getElementById(id).value = '';
  });

  saveState();
  renderAll();
  showToast(`Logged ${name}`);
}

function deleteMeal(mealId) {
  const log = getDayLog(selectedDateStr);
  log.meals = log.meals.filter(m => m.id !== mealId);
  saveState();
  renderAll();
}

function clearDayMeals() {
  const log = getDayLog(selectedDateStr);
  if (log.meals.length === 0) return;
  log.meals = [];
  saveState();
  renderAll();
  showToast('Cleared meals for this day');
}

// ---------- Weight ----------
function saveWeightForSelectedDate() {
  const val = parseFloat(document.getElementById('weightInput').value);
  if (isNaN(val) || val < 40 || val > 250) {
    showToast('Enter a valid weight between 40 and 250 kg', 'error');
    return;
  }
  const log = getDayLog(selectedDateStr);
  log.weight = Number(val.toFixed(1));
  saveState();
  renderAll();
  showToast(`Saved ${log.weight.toFixed(1)} kg for ${formatShortDate(selectedDateStr)}`);
}

function clearWeightForSelectedDate() {
  const log = getDayLog(selectedDateStr);
  log.weight = null;
  saveState();
  renderAll();
}

// ---------- Workouts ----------
function quickFillWorkout(name, type, mins, kcal) {
  const log = getDayLog(selectedDateStr);
  log.workouts.push({ id: Date.now() + Math.random(), name, type, mins, kcal });
  saveState();
  renderAll();
  showToast(`Logged ${name} (${mins} min)`);
}

function handleAddWorkout(e) {
  e.preventDefault();
  const name = document.getElementById('workoutName').value.trim();
  const type = document.getElementById('workoutType').value;
  const mins = Number(document.getElementById('workoutMins').value);
  const kcal = Number(document.getElementById('workoutKcal').value);
  if (!name) return;

  const log = getDayLog(selectedDateStr);
  log.workouts.push({ id: Date.now() + Math.random(), name, type, mins, kcal });

  document.getElementById('workoutName').value = '';
  document.getElementById('workoutMins').value = '';
  document.getElementById('workoutKcal').value = '';
  saveState();
  renderAll();
  showToast(`Logged ${name}`);
}

function deleteWorkout(id) {
  const log = getDayLog(selectedDateStr);
  log.workouts = log.workouts.filter(w => w.id !== id);
  saveState();
  renderAll();
}

// ---------- Steps, Hydration, Sleep & Habits ----------
function setSteps(val) {
  const log = getDayLog(selectedDateStr);
  log.steps = Math.max(0, Math.round(Number(val) || 0));
  saveState();
  renderAll();
}

function incrementSteps(delta) {
  const log = getDayLog(selectedDateStr);
  log.steps = (log.steps || 0) + delta;
  saveState();
  renderAll();
}

function incrementWater(ml) {
  const log = getDayLog(selectedDateStr);
  log.water = (log.water || 0) + ml;
  saveState();
  renderAll();
}

function resetWater() {
  const log = getDayLog(selectedDateStr);
  log.water = 0;
  saveState();
  renderAll();
}

function saveSleepHours(val) {
  const log = getDayLog(selectedDateStr);
  const parsed = parseFloat(val);
  log.sleepHours = isNaN(parsed) ? null : Math.max(0, Math.min(20, parsed));
  saveState();
  renderAll();
}

function toggleHabit(key, checked) {
  const log = getDayLog(selectedDateStr);
  if (!log.habits) log.habits = { workCutoff: false, sleep11: false, noNapCaffeine: false };
  log.habits[key] = checked;
  saveState();
  renderAll();
}

// ---------- Helpers ----------
function getLatestLoggedWeight(upToDateStr = null) {
  const dates = Object.keys(appState.logs)
    .filter(d => appState.logs[d].weight !== null && appState.logs[d].weight !== undefined)
    .filter(d => !upToDateStr || d <= upToDateStr)
    .sort();
  if (dates.length === 0) return null;
  const lastDate = dates[dates.length - 1];
  return { dateStr: lastDate, weight: appState.logs[lastDate].weight };
}

function getWeeklyWorkoutCounts(dateStr) {
  const dayIdx = diffDays(appState.settings.startDate, dateStr);
  const weekIdx = Math.floor(dayIdx / 7);
  const weekStart = addDays(appState.settings.startDate, weekIdx * 7);
  let strength = 0;
  let cardio = 0;
  for (let i = 0; i < 7; i++) {
    const log = appState.logs[addDays(weekStart, i)];
    if (log && log.workouts) {
      log.workouts.forEach(w => {
        if (w.type === 'Strength') strength++;
        else cardio++;
      });
    }
  }
  return { strength, cardio, total: strength + cardio };
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ---------- Master Render ----------
function renderAll() {
  const curve = buildPlannedCurve();
  const dayIndex = diffDays(appState.settings.startDate, selectedDateStr);
  const dayNum = dayIndex + 1;
  const plannedObj = curve[dayIndex] || curve[0];
  const log = getDayLog(selectedDateStr);
  const s = appState.settings;

  document.getElementById('dayBadge').textContent = `Day ${dayNum} of ${s.totalDays}`;
  document.getElementById('prevDayBtn').disabled = dayIndex <= 0;
  document.getElementById('nextDayBtn').disabled = dayIndex >= s.totalDays - 1;
  document.getElementById('nutritionDateLabel').textContent = formatHumanDate(selectedDateStr, true);
  document.getElementById('nutritionTargetInline').textContent = `${s.calories.toLocaleString()} kcal (${s.protein}P / ${s.carbs}C / ${s.fats}F)`;

  const totals = log.meals.reduce((acc, m) => {
    acc.calories += m.calories;
    acc.protein += m.protein;
    acc.carbs += m.carbs;
    acc.fats += m.fats;
    return acc;
  }, { calories: 0, protein: 0, carbs: 0, fats: 0 });

  const exerciseBurned = log.workouts.reduce((sum, w) => sum + (w.kcal || 0), 0);

  // KPI 1: Calories
  const calRemaining = s.calories - totals.calories;
  const calPct = Math.min(100, Math.round((totals.calories / s.calories) * 100));
  const calRemEl = document.getElementById('kpiCalRemaining');
  const calBarEl = document.getElementById('kpiCalBar');
  const calBadgeEl = document.getElementById('kpiCalBadge');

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
  calBarEl.style.width = `${calPct}%`;
  calBadgeEl.textContent = `${Math.round(totals.calories).toLocaleString()} / ${s.calories.toLocaleString()}`;
  document.getElementById('kpiCalEaten').textContent = `Eaten: ${Math.round(totals.calories).toLocaleString()} kcal`;
  document.getElementById('kpiCalBurned').textContent = `Exercise: +${exerciseBurned.toLocaleString()} kcal`;

  // KPI 2: Macros
  document.getElementById('kpiProteinText').textContent = `${Math.round(totals.protein)} / ${s.protein}g`;
  document.getElementById('kpiProteinBar').style.width = `${Math.min(100, (totals.protein / s.protein) * 100)}%`;
  document.getElementById('kpiCarbsText').textContent = `${Math.round(totals.carbs)} / ${s.carbs}g`;
  document.getElementById('kpiCarbsBar').style.width = `${Math.min(100, (totals.carbs / s.carbs) * 100)}%`;
  document.getElementById('kpiFatsText').textContent = `${Math.round(totals.fats)} / ${s.fats}g`;
  document.getElementById('kpiFatsBar').style.width = `${Math.min(100, (totals.fats / s.fats) * 100)}%`;

  // KPI 3: Weight vs Plan
  const latestW = getLatestLoggedWeight(selectedDateStr) || getLatestLoggedWeight();
  const currentW = latestW ? latestW.weight : s.startWeight;
  const plannedW = plannedObj.plannedWeight;
  const diffFromPlan = Number((currentW - plannedW).toFixed(1));
  const totalLost = Number((s.startWeight - currentW).toFixed(1));
  const goalLoss = Number((s.startWeight - s.targetWeight).toFixed(1));

  document.getElementById('kpiCurrentWeight').textContent = currentW.toFixed(1);
  document.getElementById('kpiSelectedDateShort').textContent = formatShortDate(selectedDateStr);
  document.getElementById('kpiPlannedWeight').textContent = `${plannedW.toFixed(1)} kg`;
  document.getElementById('kpiTotalLost').textContent = `${totalLost >= 0 ? totalLost.toFixed(1) : '0.0'} kg / ${goalLoss.toFixed(1)} kg`;

  const deltaBadge = document.getElementById('kpiWeightDeltaBadge');
  if (!latestW) {
    deltaBadge.textContent = 'Start Baseline';
    deltaBadge.className = 'px-2 py-1 rounded-lg text-xs font-semibold bg-slate-100 text-slate-600';
  } else if (diffFromPlan <= 0) {
    deltaBadge.textContent = `${Math.abs(diffFromPlan).toFixed(1)} kg ahead`;
    deltaBadge.className = 'px-2 py-1 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700';
  } else {
    deltaBadge.textContent = `+${diffFromPlan.toFixed(1)} kg vs plan`;
    deltaBadge.className = 'px-2 py-1 rounded-lg text-xs font-semibold bg-amber-50 text-amber-700';
  }

  // KPI 4: Adherence & Weekly Workouts
  const wkCounts = getWeeklyWorkoutCounts(selectedDateStr);
  document.getElementById('kpiWeeklyWorkoutsBadge').textContent = `${wkCounts.total}/5 Workouts`;
  document.getElementById('weeklyWorkoutSummary').textContent = `${wkCounts.strength} Strength • ${wkCounts.cardio} Cardio`;

  const habitsDone = [log.habits?.workCutoff, log.habits?.sleep11, log.habits?.noNapCaffeine].filter(Boolean).length;
  document.getElementById('kpiTodayHabits').textContent = `${habitsDone} / 3 habits`;

  let loggedDaysCount = 0;
  let onTargetDaysCount = 0;
  for (let i = 0; i < s.totalDays; i++) {
    const dLog = appState.logs[addDays(s.startDate, i)];
    if (!dLog) continue;
    const dKcal = (dLog.meals || []).reduce((sum, m) => sum + m.calories, 0);
    const hasActivity = dKcal > 0 || (dLog.workouts && dLog.workouts.length > 0) || dLog.weight !== null || dLog.steps > 0;
    if (hasActivity) {
      loggedDaysCount++;
      if (dKcal > 0 && dKcal <= s.calories + 100) onTargetDaysCount++;
    }
  }
  const adherencePct = loggedDaysCount > 0 ? Math.round((onTargetDaysCount / loggedDaysCount) * 100) : 0;
  document.getElementById('kpiAdherencePct').textContent = `${adherencePct}%`;
  document.getElementById('kpiDaysLogged').textContent = `${loggedDaysCount} / ${s.totalDays} days`;

  renderMealsList(log.meals);

  // Weight input
  document.getElementById('plannedWeightPill').textContent = `Plan: ${plannedW.toFixed(1)} kg`;
  const weightInput = document.getElementById('weightInput');
  const clearWeightBtn = document.getElementById('clearWeightBtn');
  if (log.weight !== null && log.weight !== undefined) {
    weightInput.value = log.weight;
    clearWeightBtn.classList.remove('hidden');
  } else {
    weightInput.value = '';
    clearWeightBtn.classList.add('hidden');
  }

  renderWorkoutsList(log.workouts);

  // Steps & Water
  document.getElementById('stepsInput').value = log.steps || '';
  document.getElementById('stepsLabel').textContent = `${(log.steps || 0).toLocaleString()} / ${s.steps.toLocaleString()}`;
  document.getElementById('stepsBar').style.width = `${Math.min(100, ((log.steps || 0) / s.steps) * 100)}%`;
  document.getElementById('waterLabel').textContent = `${(log.water || 0).toLocaleString()} / ${s.water.toLocaleString()} ml`;
  document.getElementById('waterBar').style.width = `${Math.min(100, ((log.water || 0) / s.water) * 100)}%`;

  // Sleep & Habits
  document.getElementById('sleepHoursInput').value = log.sleepHours !== null && log.sleepHours !== undefined ? log.sleepHours : '';
  document.getElementById('habitWorkCutoff').checked = Boolean(log.habits?.workCutoff);
  document.getElementById('habitSleep11').checked = Boolean(log.habits?.sleep11);
  document.getElementById('habitNoNapCaffeine').checked = Boolean(log.habits?.noNapCaffeine);

  renderWeightChart(curve);
  renderTrendChart();
  renderHeatmap();
  renderWeeklySummaryTable(curve);
}

function renderMealsList(meals) {
  const container = document.getElementById('mealListContainer');
  document.getElementById('mealCountLabel').textContent = `${meals.length} item${meals.length === 1 ? '' : 's'}`;

  if (meals.length === 0) {
    container.innerHTML = `
      <div class="p-6 text-center text-xs text-slate-400">
        No meals logged for ${formatShortDate(selectedDateStr)} yet. Use a 1-tap preset above or add a custom meal.
      </div>`;
    return;
  }

  container.innerHTML = meals.map(m => `
    <div class="flex items-center justify-between px-3.5 py-2.5 bg-white hover:bg-slate-50 transition">
      <div class="min-w-0 pr-2">
        <div class="flex items-center gap-2">
          <span class="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-600">${escapeHtml(m.window)}</span>
          <span class="text-xs font-semibold text-slate-800 truncate">${escapeHtml(m.name)}</span>
        </div>
        <div class="mt-0.5 flex items-center gap-2.5 text-[11px] text-slate-500">
          <span class="font-bold text-slate-700">${m.calories} kcal</span>
          <span class="text-blue-600 font-medium">${m.protein}g P</span>
          <span class="text-amber-600 font-medium">${m.carbs}g C</span>
          <span class="text-rose-600 font-medium">${m.fats}g F</span>
        </div>
      </div>
      <button onclick="deleteMeal(${m.id})" class="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition" title="Remove item">
        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
      </button>
    </div>
  `).join('');
}

function renderWorkoutsList(workouts) {
  const container = document.getElementById('workoutListContainer');
  if (!workouts || workouts.length === 0) {
    container.innerHTML = `<p class="text-[11px] text-slate-400 text-center py-2">No workouts logged today.</p>`;
    return;
  }
  container.innerHTML = workouts.map(w => {
    const badgeColor = w.type === 'Strength' ? 'bg-blue-50 text-blue-700' : 'bg-emerald-50 text-emerald-700';
    return `
      <div class="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 border border-slate-200/70">
        <div class="flex items-center gap-2 min-w-0">
          <span class="px-1.5 py-0.5 rounded text-[10px] font-semibold ${badgeColor}">${escapeHtml(w.type)}</span>
          <span class="text-xs font-semibold text-slate-800 truncate">${escapeHtml(w.name)}</span>
          <span class="text-[11px] text-slate-500">• ${w.mins}m (${w.kcal} kcal)</span>
        </div>
        <button onclick="deleteWorkout(${w.id})" class="text-slate-400 hover:text-rose-600 text-xs px-1.5">✕</button>
      </div>`;
  }).join('');
}

// ---------- Chart 1: 90-Day Weight Trajectory ----------
function renderWeightChart(curve) {
  const wrapper = document.getElementById('weightChartWrapper');
  const W = 680, H = 240, padL = 44, padR = 16, padT = 16, padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const actualPoints = [];
  curve.forEach((pt, idx) => {
    const log = appState.logs[pt.dateStr];
    if (log && log.weight !== null && log.weight !== undefined) {
      actualPoints.push({ idx, dateStr: pt.dateStr, weight: log.weight, planned: pt.plannedWeight });
    }
  });

  const allWeights = [...curve.map(c => c.plannedWeight), ...actualPoints.map(a => a.weight)];
  const minW = Math.floor(Math.min(...allWeights) - 1);
  const maxW = Math.ceil(Math.max(...allWeights) + 1);
  const rangeW = Math.max(1, maxW - minW);

  const getX = idx => padL + (idx / (curve.length - 1)) * plotW;
  const getY = val => padT + ((maxW - val) / rangeW) * plotH;

  const plannedPath = curve.map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${getX(idx).toFixed(1)} ${getY(pt.plannedWeight).toFixed(1)}`).join(' ');
  const actualPath = actualPoints.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${getX(pt.idx).toFixed(1)} ${getY(pt.weight).toFixed(1)}`).join(' ');

  let gridSvg = '';
  for (let t = 0; t <= 4; t++) {
    const val = minW + (rangeW * t) / 4;
    const y = getY(val);
    gridSvg += `
      <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#E2E8F0" stroke-width="1" />
      <text x="${padL - 8}" y="${y + 3.5}" text-anchor="end" fill="#64748B" font-size="10" font-weight="500">${val.toFixed(0)}kg</text>`;
  }

  let xAxisSvg = '';
  [0, 29, 59, curve.length - 1].forEach(idx => {
    if (!curve[idx]) return;
    xAxisSvg += `<text x="${getX(idx)}" y="${H - 6}" text-anchor="middle" fill="#64748B" font-size="10" font-weight="500">${formatShortDate(curve[idx].dateStr)}</text>`;
  });

  const selIdx = Math.max(0, Math.min(curve.length - 1, diffDays(appState.settings.startDate, selectedDateStr)));
  const selX = getX(selIdx);

  const dotsSvg = actualPoints.map(pt => `
    <circle cx="${getX(pt.idx)}" cy="${getY(pt.weight)}" r="3.8" fill="#10B981" stroke="#FFFFFF" stroke-width="1.5">
      <title>${formatShortDate(pt.dateStr)}: ${pt.weight.toFixed(1)} kg (Plan: ${pt.planned.toFixed(1)} kg)</title>
    </circle>`).join('');

  wrapper.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" class="w-full h-full overflow-visible">
      ${gridSvg}
      ${xAxisSvg}
      <line x1="${selX}" y1="${padT}" x2="${selX}" y2="${H - padB}" stroke="#CBD5E1" stroke-width="1.5" stroke-dasharray="3 3" />
      <path d="${plannedPath}" fill="none" stroke="#94A3B8" stroke-width="2" stroke-dasharray="5 4" />
      ${actualPoints.length > 1 ? `<path d="${actualPath}" fill="none" stroke="#10B981" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />` : ''}
      ${dotsSvg}
    </svg>`;
}

// ---------- Chart 2: 14-Day Rolling Metric ----------
function switchTrendMetric(metric) {
  activeTrendMetric = metric;
  ['calories', 'protein', 'steps', 'sleep'].forEach(m => {
    const btn = document.getElementById(`trendBtn${m.charAt(0).toUpperCase() + m.slice(1)}`);
    btn.className = m === metric
      ? 'px-2.5 py-1 rounded-lg tab-active transition'
      : 'px-2.5 py-1 rounded-lg text-slate-600 hover:text-slate-900 transition';
  });

  const subtitles = {
    calories: `Daily logged calories vs. ${appState.settings.calories} kcal target`,
    protein: `Daily protein intake vs. ${appState.settings.protein}g target`,
    steps: `Daily steps vs. ${appState.settings.steps.toLocaleString()} target`,
    sleep: `Nightly sleep hours vs. ${appState.settings.sleepTarget}h target`
  };
  document.getElementById('trendChartSubtitle').textContent = subtitles[metric];
  renderTrendChart();
}

function renderTrendChart() {
  const wrapper = document.getElementById('trendChartWrapper');
  const s = appState.settings;

  const selIdx = diffDays(s.startDate, selectedDateStr);
  const endIdx = Math.max(13, selIdx);
  const startIdx = Math.max(0, endIdx - 13);

  const daysData = [];
  for (let i = startIdx; i <= endIdx; i++) {
    const dStr = addDays(s.startDate, i);
    const log = appState.logs[dStr] || {};
    let val = 0;
    if (activeTrendMetric === 'calories') val = (log.meals || []).reduce((sum, m) => sum + m.calories, 0);
    else if (activeTrendMetric === 'protein') val = (log.meals || []).reduce((sum, m) => sum + m.protein, 0);
    else if (activeTrendMetric === 'steps') val = log.steps || 0;
    else if (activeTrendMetric === 'sleep') val = log.sleepHours || 0;
    daysData.push({ dateStr: dStr, val, isSelected: dStr === selectedDateStr });
  }

  const targetVal = { calories: s.calories, protein: s.protein, steps: s.steps, sleep: s.sleepTarget }[activeTrendMetric];
  const maxVal = Math.max(targetVal * 1.25, ...daysData.map(d => d.val * 1.1), 10);

  const W = 460, H = 240, padL = 42, padR = 12, padT = 16, padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const getY = v => padT + ((maxVal - v) / maxVal) * plotH;
  const barSlot = plotW / daysData.length;
  const barW = Math.max(8, barSlot * 0.62);
  const targetY = getY(targetVal);

  const barsSvg = daysData.map((d, idx) => {
    const x = padL + idx * barSlot + (barSlot - barW) / 2;
    const y = getY(d.val);
    const h = Math.max(0, (H - padB) - y);

    let fill = '#CBD5E1';
    if (d.val > 0) {
      if (activeTrendMetric === 'calories') fill = d.val <= targetVal + 80 ? '#10B981' : '#F59E0B';
      else fill = d.val >= targetVal * 0.9 ? '#2563EB' : '#60A5FA';
    }
    const strokeAttr = d.isSelected ? 'stroke="#0F172A" stroke-width="1.5"' : '';
    const showLabel = idx % 2 === 0 || idx === daysData.length - 1;

    return `
      <g class="cursor-pointer" onclick="selectDateFromPicker('${d.dateStr}')">
        <rect x="${x}" y="${y}" width="${barW}" height="${h}" rx="3" fill="${fill}" ${strokeAttr}>
          <title>${formatShortDate(d.dateStr)}: ${d.val.toLocaleString()}</title>
        </rect>
        ${showLabel ? `<text x="${x + barW / 2}" y="${H - 6}" text-anchor="middle" fill="#64748B" font-size="9" font-weight="500">${formatShortDate(d.dateStr).replace(' ', '')}</text>` : ''}
      </g>`;
  }).join('');

  wrapper.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" class="w-full h-full overflow-visible">
      <line x1="${padL}" y1="${padT}" x2="${W - padR}" y2="${padT}" stroke="#F1F5F9" stroke-width="1" />
      <line x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" stroke="#CBD5E1" stroke-width="1" />
      <line x1="${padL}" y1="${targetY}" x2="${W - padR}" y2="${targetY}" stroke="#E11D48" stroke-width="1.5" stroke-dasharray="4 3" />
      <text x="${padL - 6}" y="${targetY + 3}" text-anchor="end" fill="#E11D48" font-size="9" font-weight="700">${targetVal >= 1000 ? (targetVal / 1000).toFixed(1) + 'k' : targetVal}</text>
      ${barsSvg}
    </svg>`;
}

// ---------- 90-Day Heatmap ----------
function renderHeatmap() {
  const container = document.getElementById('heatmapGrid');
  const s = appState.settings;
  let html = '';

  for (let i = 0; i < s.totalDays; i++) {
    const dStr = addDays(s.startDate, i);
    const log = appState.logs[dStr];
    const isSelected = dStr === selectedDateStr;
    let bgClass = 'bg-slate-100 text-slate-400 border border-slate-200/80 hover:border-slate-400';

    if (log) {
      const kcal = (log.meals || []).reduce((sum, m) => sum + m.calories, 0);
      const hasWorkout = log.workouts && log.workouts.length > 0;
      if (kcal > 0 && kcal <= s.calories + 100) bgClass = 'bg-emerald-500 text-white font-bold shadow-2xs';
      else if (kcal > s.calories + 100) bgClass = 'bg-amber-400 text-slate-900 font-bold';
      else if (hasWorkout || log.weight !== null || log.steps > 0) bgClass = 'bg-blue-400 text-white font-semibold';
    }

    const ringClass = isSelected ? 'ring-2 ring-offset-1 ring-slate-900 scale-105' : '';
    html += `
      <button type="button" onclick="selectDateFromPicker('${dStr}')" title="Day ${i + 1} (${formatHumanDate(dStr)})"
        class="aspect-square rounded-md text-[10px] flex items-center justify-center transition ${bgClass} ${ringClass}">
        ${i + 1}
      </button>`;
  }
  container.innerHTML = html;
}

// ---------- Weekly Weight Summary Table ----------
function renderWeeklySummaryTable(curve) {
  const tbody = document.getElementById('weeklySummaryBody');
  const totalWeeks = Math.ceil(curve.length / 7);
  let rows = '';

  for (let w = 0; w < totalWeeks; w++) {
    const startIdx = w * 7;
    const endIdx = Math.min(curve.length - 1, startIdx + 6);
    const startStr = curve[startIdx].dateStr;
    const endStr = curve[endIdx].dateStr;
    const plannedEndWeight = curve[endIdx].plannedWeight;

    const weights = [];
    for (let i = startIdx; i <= endIdx; i++) {
      const dLog = appState.logs[curve[i].dateStr];
      if (dLog && dLog.weight !== null && dLog.weight !== undefined) weights.push(dLog.weight);
    }

    const avgWeight = weights.length > 0 ? weights.reduce((a, b) => a + b, 0) / weights.length : null;

    let varianceHtml = '<span class="text-slate-300">—</span>';
    if (avgWeight !== null) {
      const diff = Number((avgWeight - plannedEndWeight).toFixed(1));
      varianceHtml = diff <= 0
        ? `<span class="text-emerald-600 font-semibold">${diff.toFixed(1)} kg</span>`
        : `<span class="text-amber-600 font-semibold">+${diff.toFixed(1)} kg</span>`;
    }

    rows += `
      <tr class="hover:bg-slate-50 cursor-pointer" onclick="selectDateFromPicker('${startStr}')">
        <td class="px-3 py-2 font-bold text-slate-800">Wk ${w + 1}</td>
        <td class="px-3 py-2 text-slate-500">${formatShortDate(startStr)} – ${formatShortDate(endStr)}</td>
        <td class="px-3 py-2 text-right font-medium text-slate-700">${plannedEndWeight.toFixed(1)} kg</td>
        <td class="px-3 py-2 text-right font-bold text-slate-900">${avgWeight !== null ? avgWeight.toFixed(1) + ' kg' : '<span class="text-slate-300 font-normal">No log</span>'}</td>
        <td class="px-3 py-2 text-right">${varianceHtml}</td>
      </tr>`;
  }
  tbody.innerHTML = rows;
}

// ---------- Settings Modal & Backup ----------
function openSettingsModal() {
  const s = appState.settings;
  document.getElementById('setStartWeight').value = s.startWeight;
  document.getElementById('setTargetWeight').value = s.targetWeight;
  document.getElementById('setCalories').value = s.calories;
  document.getElementById('setProtein').value = s.protein;
  document.getElementById('setCarbs').value = s.carbs;
  document.getElementById('setFats').value = s.fats;
  document.getElementById('setSteps').value = s.steps;
  document.getElementById('setWater').value = s.water;
  if (typeof fillSyncForm === 'function') fillSyncForm();
  document.getElementById('settingsModal').classList.remove('hidden');
}

function closeSettingsModal() {
  document.getElementById('settingsModal').classList.add('hidden');
}

function saveSettings(e) {
  e.preventDefault();
  appState.settings.startWeight = parseFloat(document.getElementById('setStartWeight').value) || 101.0;
  appState.settings.targetWeight = parseFloat(document.getElementById('setTargetWeight').value) || 85.0;
  appState.settings.calories = parseInt(document.getElementById('setCalories').value, 10) || 1700;
  appState.settings.protein = parseInt(document.getElementById('setProtein').value, 10) || 175;
  appState.settings.carbs = parseInt(document.getElementById('setCarbs').value, 10) || 135;
  appState.settings.fats = parseInt(document.getElementById('setFats').value, 10) || 55;
  appState.settings.steps = parseInt(document.getElementById('setSteps').value, 10) || 10000;
  appState.settings.water = parseInt(document.getElementById('setWater').value, 10) || 3200;

  saveState();
  closeSettingsModal();
  renderAll();
  showToast('Updated Plan B targets');
}

function exportJSON() {
  const payload = { exportedAt: new Date().toISOString(), app: 'Cut90_PlanB', data: appState };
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
  const file = event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function (e) {
    try {
      const parsed = JSON.parse(e.target.result);
      const importedState = parsed.data ? parsed.data : parsed;
      if (!importedState.settings || !importedState.logs) throw new Error('Invalid backup structure');
      appState.settings = { ...DEFAULT_SETTINGS, ...importedState.settings };
      appState.logs = importedState.logs;
      saveState();
      initDateSelection();
      closeSettingsModal();
      renderAll();
      showToast('Backup restored successfully');
    } catch (err) {
      showToast('Invalid JSON backup file', 'error');
    }
    event.target.value = '';
  };
  reader.readAsText(file);
}

function loadSampleDemoData() {
  const curve = buildPlannedCurve();
  for (let i = 0; i < 14; i++) {
    const dStr = curve[i].dateStr;
    const plannedW = curve[i].plannedWeight;
    const jitter = ((i % 3) - 1) * 0.15;
    appState.logs[dStr] = {
      meals: [
        { id: i * 10 + 1, window: 'Breakfast', name: 'Eggs & Sourdough Breakfast', calories: 450, protein: 45, carbs: 30, fats: 16 },
        { id: i * 10 + 2, window: 'Lunch', name: 'Chicken, Rice & Salad', calories: 550, protein: 50, carbs: 48, fats: 14 },
        { id: i * 10 + 3, window: 'Afternoon Anchor', name: 'Whey Shake & Apple', calories: 210, protein: 26, carbs: 22, fats: 2 },
        { id: i * 10 + 4, window: 'Dinner', name: 'Grilled Fish & Veggies', calories: i === 5 ? 680 : 485, protein: 54, carbs: 32, fats: 15 }
      ],
      workouts: i % 2 === 0
        ? [{ id: i * 100 + 1, name: i % 4 === 0 ? 'Upper Body Strength' : 'Lower Body Strength', type: 'Strength', mins: 45, kcal: 260 }]
        : (i % 3 === 0 ? [{ id: i * 100 + 2, name: 'Zone 2 Cardio', type: 'Cardio', mins: 30, kcal: 240 }] : []),
      steps: 8800 + (i % 4) * 750,
      water: 3000 + (i % 3) * 250,
      weight: i % 2 === 0 ? Number((plannedW + jitter).toFixed(1)) : null,
      sleepHours: 7.0 + (i % 3) * 0.5,
      habits: { workCutoff: i !== 5, sleep11: i !== 5 && i !== 10, noNapCaffeine: true }
    };
  }
  saveState();
  closeSettingsModal();
  renderAll();
  showToast('Loaded 14 days of Plan B sample logs');
}

function resetAllData() {
  const syncing = typeof isSyncActive === 'function' && isSyncActive();
  const msg = syncing
    ? 'Erase ALL logs? This also clears them in your Google Sheet and on your other devices.'
    : 'Erase ALL logs on this device?';
  if (!confirm(msg)) return;

  appState = { settings: { ...DEFAULT_SETTINGS }, logs: {} };
  saveState();
  initDateSelection();
  closeSettingsModal();
  renderAll();
  showToast('All logs cleared. Ready for Day 1!');
}

// ---------- Boot ----------
window.addEventListener('DOMContentLoaded', () => {
  loadState();
  if (typeof initSnapshots === 'function') initSnapshots();
  initDateSelection();
  renderAll();
  if (typeof initSync === 'function') initSync();
});

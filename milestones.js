// Milestones / achievements, computed from the logs in a single chronological pass.
import { addDays } from './dates.js';
import { mealTotals, hasActivity } from './state.js';

function buildDefinitions(settings) {
  const start = Number(settings.startWeight);
  const target = Number(settings.targetWeight);
  const goalLoss = Math.max(0, start - target);
  const defs = [];
  const add = (id, icon, title, desc, metric, goal) => defs.push({ id, icon, title, desc, metric, goal });

  add('first-log', '✍️', 'First Entry', 'Logged your first day', 'logged', 1);
  add('first-weigh', '⚖️', 'First Weigh-in', 'Logged a morning weight', 'weighIns', 1);

  [1, 2, 5, 10].filter(n => n < goalLoss).forEach(n => {
    add(`lost-${n}`, '📉', `${n} kg Down`, `Lost ${n} kg from your start weight`, 'lost', n);
  });
  [25, 50, 75].forEach(p => {
    if (goalLoss > 0) {
      add(`goal-${p}`, '🧭', `${p}% to Goal`, `Lost ${p}% of your ${goalLoss.toFixed(1)} kg goal`, 'lost', Number((goalLoss * p / 100).toFixed(2)));
    }
  });
  // Crossing each multiple of 5 kg between start and target ("Under 100 kg", "Under 95 kg"...)
  for (let m = Math.floor((start - 0.001) / 5) * 5; m > target; m -= 5) {
    add(`under-${m}`, '🎯', `Under ${m} kg`, `Weighed in below ${m} kg`, 'under', m);
  }
  if (goalLoss > 0) add('goal', '🏆', 'Goal Weight!', `Reached ${target.toFixed(1)} kg`, 'under', target + 0.0001);

  [3, 7, 14, 30, 60, 90].forEach(n => add(`streak-${n}`, '🔥', `${n}-Day Streak`, `Logged meals ${n} days in a row`, 'maxStreak', n));
  [30, 60, 90].forEach(n => add(`logged-${n}`, '📅', `${n} Days Logged`, `Logged ${n} days in total`, 'logged', n));
  [7, 30].forEach(n => add(`protein-${n}`, '🥩', `Protein × ${n}`, `Hit your protein target on ${n} days`, 'proteinDays', n));
  [7, 30, 60].forEach(n => add(`ontarget-${n}`, '✅', `On Target × ${n}`, `Stayed within your calories on ${n} days`, 'onTargetDays', n));
  return defs;
}

function reached(def, c) {
  if (def.metric === 'under') return c.minWeight !== null && c.minWeight < def.goal;
  return c[def.metric] >= def.goal;
}

/**
 * Returns [{ id, icon, title, desc, achievedOn (date|null), progress: {cur, goal} }]
 */
export function evaluateMilestones(state) {
  const s = state.settings;
  const defs = buildDefinitions(s);
  const c = { logged: 0, weighIns: 0, streak: 0, maxStreak: 0, proteinDays: 0, onTargetDays: 0, minWeight: null, lost: 0 };
  const achievedOn = {};

  for (let i = 0; i < s.totalDays; i++) {
    const d = addDays(s.startDate, i);
    const log = state.logs[d];
    const t = mealTotals(log);
    if (hasActivity(log)) c.logged++;
    if (t.calories > 0) {
      c.streak++;
      c.maxStreak = Math.max(c.maxStreak, c.streak);
      if (t.calories <= s.calories + 100) c.onTargetDays++;
      if (t.protein >= s.protein * 0.95) c.proteinDays++;
    } else {
      c.streak = 0;
    }
    if (log && log.weight !== null && log.weight !== undefined) {
      c.weighIns++;
      c.minWeight = c.minWeight === null ? Number(log.weight) : Math.min(c.minWeight, Number(log.weight));
      c.lost = Math.max(0, Number(s.startWeight) - c.minWeight);
    }
    defs.forEach(def => {
      if (!achievedOn[def.id] && reached(def, c)) achievedOn[def.id] = d;
    });
  }

  return defs.map(def => {
    let cur;
    if (def.metric === 'under') {
      cur = c.minWeight;
    } else {
      cur = c[def.metric];
    }
    return {
      id: def.id,
      icon: def.icon,
      title: def.title,
      desc: def.desc,
      metric: def.metric,
      achievedOn: achievedOn[def.id] || null,
      progress: { cur, goal: def.goal }
    };
  });
}

/** Current logging streak, counting back from `fromDateStr` (today isn't required yet). */
export function currentStreak(state, fromDateStr) {
  const s = state.settings;
  let d = fromDateStr;
  if (mealTotals(state.logs[d]).calories <= 0) d = addDays(d, -1);
  let n = 0;
  while (d >= s.startDate && mealTotals(state.logs[d]).calories > 0) {
    n++;
    d = addDays(d, -1);
  }
  return n;
}

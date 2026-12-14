// Planned weight curve, trend weight and goal-date forecast.
import { addDays, diffDays } from './dates.js';

// Faster drop in weeks 1-2 (~23% of total loss: glycogen/water + steep deficit),
// then a smooth, slightly decelerating curve over days 15-90 down to the target.
export function buildPlannedCurve(settings) {
  const startW = Number(settings.startWeight);
  const targetW = Number(settings.targetWeight);
  const totalLoss = startW - targetW;
  const days = settings.totalDays;
  const phase1Loss = totalLoss * 0.23125;
  const phase2Loss = totalLoss - phase1Loss;
  const curve = [];

  for (let i = 0; i < days; i++) {
    const dayNum = i + 1;
    let plannedW = startW;
    if (i === 0) {
      plannedW = startW;
    } else if (dayNum <= 14) {
      const t = i / 13;
      plannedW = startW - phase1Loss * (1 - Math.pow(1 - t, 1.35));
    } else {
      const t2 = (dayNum - 14) / (days - 14);
      plannedW = (startW - phase1Loss) - phase2Loss * (1 - Math.pow(1 - t2, 1.12));
    }
    curve.push({ dayNum, dateStr: addDays(settings.startDate, i), plannedWeight: Number(plannedW.toFixed(2)) });
  }
  return curve;
}

/** All logged weigh-ins, sorted by date. */
export function getWeighIns(logs) {
  return Object.keys(logs)
    .filter(d => logs[d] && logs[d].weight !== null && logs[d].weight !== undefined)
    .sort()
    .map(d => ({ dateStr: d, weight: Number(logs[d].weight) }));
}

/**
 * Trend weight: exponentially smoothed moving average (like Happy Scale / Libra).
 * Missing days are linearly interpolated so gaps don't distort the smoothing.
 * Returns one point per weigh-in date: { dateStr, weight, trend }.
 */
export const TREND_ALPHA = 0.2;
export function computeTrend(weighIns, alpha = TREND_ALPHA) {
  if (!weighIns.length) return [];
  let trend = weighIns[0].weight;
  const out = [{ ...weighIns[0], trend }];
  for (let i = 1; i < weighIns.length; i++) {
    const prev = weighIns[i - 1];
    const cur = weighIns[i];
    const gap = Math.max(1, diffDays(prev.dateStr, cur.dateStr));
    for (let k = 1; k <= gap; k++) {
      const w = prev.weight + (cur.weight - prev.weight) * (k / gap);
      trend += alpha * (w - trend);
    }
    out.push({ ...cur, trend });
  }
  return out;
}

/**
 * Forecast the goal date from the recent rate of loss
 * (least-squares slope over the last 21 days of weigh-ins).
 */
export function computeForecast(weighIns, trendPts, settings, planEndStr) {
  const target = Number(settings.targetWeight);
  if (weighIns.length < 3) {
    return { status: 'need-data', needed: 3 - weighIns.length };
  }
  const last = weighIns[weighIns.length - 1];
  const trendNow = trendPts[trendPts.length - 1].trend;

  let pts = weighIns.filter(p => p.dateStr >= addDays(last.dateStr, -20));
  if (pts.length < 3 || diffDays(pts[0].dateStr, last.dateStr) < 4) pts = weighIns;
  const span = diffDays(pts[0].dateStr, last.dateStr);
  if (span < 4) return { status: 'need-data', needed: 0, needSpan: true, trendNow };

  const xs = pts.map(p => diffDays(pts[0].dateStr, p.dateStr));
  const ys = pts.map(p => p.weight);
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    den += (xs[i] - mx) ** 2;
  }
  const slopePerDay = den === 0 ? 0 : num / den;
  const weeklyRate = slopePerDay * 7;

  if (trendNow <= target) {
    return { status: 'reached', trendNow, weeklyRate };
  }
  if (slopePerDay > -0.01) {
    return { status: 'flat', trendNow, weeklyRate };
  }
  const daysLeft = Math.ceil((trendNow - target) / -slopePerDay);
  if (daysLeft > 3 * 365) {
    return { status: 'far', trendNow, weeklyRate };
  }
  const goalDate = addDays(last.dateStr, daysLeft);
  return {
    status: 'ok',
    trendNow,
    weeklyRate,
    goalDate,
    daysVsPlan: diffDays(goalDate, planEndStr) // > 0 means ahead of plan
  };
}

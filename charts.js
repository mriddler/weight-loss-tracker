// SVG charts: 90-day weight trajectory, 14-day trend bars, consistency heatmap.
import { addDays, diffDays, formatShortDate, formatHumanDate } from './dates.js';
import { mealTotals } from './state.js';

const PALETTES = {
  light: { grid: '#E2E8F0', axis: '#64748B', plan: '#94A3B8', marker: '#CBD5E1', dotStroke: '#FFFFFF', emptyBar: '#CBD5E1', baseline: '#CBD5E1', selected: '#0F172A', top: '#F1F5F9' },
  dark: { grid: '#1E293B', axis: '#94A3B8', plan: '#64748B', marker: '#475569', dotStroke: '#0F172A', emptyBar: '#334155', baseline: '#334155', selected: '#F8FAFC', top: '#1E293B' }
};

export function renderWeightChart(wrapper, { curve, logs, trendPts, selectedDateStr, startDate, dark }) {
  const P = dark ? PALETTES.dark : PALETTES.light;
  const W = 680, H = 240, padL = 44, padR = 16, padT = 16, padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const idxOf = d => diffDays(startDate, d);
  const inRange = i => i >= 0 && i < curve.length;

  const actual = [];
  curve.forEach((pt, idx) => {
    const log = logs[pt.dateStr];
    if (log && log.weight !== null && log.weight !== undefined) {
      actual.push({ idx, dateStr: pt.dateStr, weight: Number(log.weight), planned: pt.plannedWeight });
    }
  });
  const trend = trendPts.map(t => ({ ...t, idx: idxOf(t.dateStr) })).filter(t => inRange(t.idx));

  const all = [...curve.map(c => c.plannedWeight), ...actual.map(a => a.weight), ...trend.map(t => t.trend)];
  const minW = Math.floor(Math.min(...all) - 1);
  const maxW = Math.ceil(Math.max(...all) + 1);
  const rangeW = Math.max(1, maxW - minW);
  const getX = idx => padL + (idx / (curve.length - 1)) * plotW;
  const getY = v => padT + ((maxW - v) / rangeW) * plotH;

  const plannedPath = curve.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${getX(i).toFixed(1)} ${getY(pt.plannedWeight).toFixed(1)}`).join(' ');
  const trendPath = trend.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${getX(pt.idx).toFixed(1)} ${getY(pt.trend).toFixed(1)}`).join(' ');

  let grid = '';
  for (let t = 0; t <= 4; t++) {
    const val = minW + (rangeW * t) / 4;
    const y = getY(val);
    grid += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="${P.grid}" stroke-width="1" />
      <text x="${padL - 8}" y="${y + 3.5}" text-anchor="end" fill="${P.axis}" font-size="10" font-weight="500">${val.toFixed(0)}kg</text>`;
  }
  let xAxis = '';
  [0, 29, 59, curve.length - 1].forEach(idx => {
    if (!curve[idx]) return;
    xAxis += `<text x="${getX(idx)}" y="${H - 6}" text-anchor="middle" fill="${P.axis}" font-size="10" font-weight="500">${formatShortDate(curve[idx].dateStr)}</text>`;
  });

  const selIdx = Math.max(0, Math.min(curve.length - 1, idxOf(selectedDateStr)));
  const selX = getX(selIdx);
  const trendByDate = Object.fromEntries(trend.map(t => [t.dateStr, t.trend]));

  const dots = actual.map(pt => `
    <circle cx="${getX(pt.idx)}" cy="${getY(pt.weight)}" r="3.4" fill="#10B981" fill-opacity="0.45" stroke="${P.dotStroke}" stroke-width="1"
      data-action="select-date" data-date="${pt.dateStr}" style="cursor:pointer">
      <title>${formatShortDate(pt.dateStr)}: ${pt.weight.toFixed(1)} kg · Trend ${trendByDate[pt.dateStr] !== undefined ? trendByDate[pt.dateStr].toFixed(1) : '—'} kg · Plan ${pt.planned.toFixed(1)} kg</title>
    </circle>`).join('');

  const lastTrend = trend[trend.length - 1];

  wrapper.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" class="w-full h-full overflow-visible" role="img" aria-label="Weight chart">
      ${grid}${xAxis}
      <line x1="${selX}" y1="${padT}" x2="${selX}" y2="${H - padB}" stroke="${P.marker}" stroke-width="1.5" stroke-dasharray="3 3" />
      <path d="${plannedPath}" fill="none" stroke="${P.plan}" stroke-width="2" stroke-dasharray="5 4" />
      ${dots}
      ${trend.length > 1 ? `<path d="${trendPath}" fill="none" stroke="#059669" stroke-width="2.75" stroke-linecap="round" stroke-linejoin="round" />` : ''}
      ${lastTrend ? `<circle cx="${getX(lastTrend.idx)}" cy="${getY(lastTrend.trend)}" r="4.5" fill="#059669" stroke="${P.dotStroke}" stroke-width="2"><title>Trend: ${lastTrend.trend.toFixed(1)} kg</title></circle>` : ''}
    </svg>`;
}

export function renderTrendChart(wrapper, { state, selectedDateStr, metric, dark }) {
  const P = dark ? PALETTES.dark : PALETTES.light;
  const s = state.settings;
  const selIdx = diffDays(s.startDate, selectedDateStr);
  const endIdx = Math.max(13, selIdx);
  const startIdx = Math.max(0, endIdx - 13);

  const days = [];
  for (let i = startIdx; i <= endIdx; i++) {
    const d = addDays(s.startDate, i);
    const log = state.logs[d] || {};
    let val = 0;
    if (metric === 'calories') val = mealTotals(log).calories;
    else if (metric === 'protein') val = mealTotals(log).protein;
    else if (metric === 'steps') val = log.steps || 0;
    else if (metric === 'sleep') val = log.sleepHours || 0;
    days.push({ dateStr: d, val, isSelected: d === selectedDateStr });
  }

  const targetVal = { calories: s.calories, protein: s.protein, steps: s.steps, sleep: s.sleepTarget }[metric];
  const maxVal = Math.max(targetVal * 1.25, ...days.map(d => d.val * 1.1), 10);
  const W = 460, H = 240, padL = 42, padR = 12, padT = 16, padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const getY = v => padT + ((maxVal - v) / maxVal) * plotH;
  const slot = plotW / days.length;
  const barW = Math.max(8, slot * 0.62);
  const targetY = getY(targetVal);

  const bars = days.map((d, idx) => {
    const x = padL + idx * slot + (slot - barW) / 2;
    const y = getY(d.val);
    const h = Math.max(0, (H - padB) - y);
    let fill = P.emptyBar;
    if (d.val > 0) {
      if (metric === 'calories') fill = d.val <= targetVal + 80 ? '#10B981' : '#F59E0B';
      else fill = d.val >= targetVal * 0.9 ? '#2563EB' : '#60A5FA';
    }
    const stroke = d.isSelected ? `stroke="${P.selected}" stroke-width="1.5"` : '';
    const showLabel = idx % 2 === 0 || idx === days.length - 1;
    const shown = metric === 'protein' ? Math.round(d.val) : d.val;
    return `
      <g style="cursor:pointer" data-action="select-date" data-date="${d.dateStr}">
        <rect x="${x}" y="${y}" width="${barW}" height="${h}" rx="3" fill="${fill}" ${stroke}>
          <title>${formatShortDate(d.dateStr)}: ${shown.toLocaleString()}</title>
        </rect>
        ${showLabel ? `<text x="${x + barW / 2}" y="${H - 6}" text-anchor="middle" fill="${P.axis}" font-size="9" font-weight="500">${formatShortDate(d.dateStr).replace(' ', '')}</text>` : ''}
      </g>`;
  }).join('');

  wrapper.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" class="w-full h-full overflow-visible" role="img" aria-label="14-day trend chart">
      <line x1="${padL}" y1="${padT}" x2="${W - padR}" y2="${padT}" stroke="${P.top}" stroke-width="1" />
      <line x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" stroke="${P.baseline}" stroke-width="1" />
      <line x1="${padL}" y1="${targetY}" x2="${W - padR}" y2="${targetY}" stroke="#E11D48" stroke-width="1.5" stroke-dasharray="4 3" />
      <text x="${padL - 6}" y="${targetY + 3}" text-anchor="end" fill="#E11D48" font-size="9" font-weight="700">${targetVal >= 1000 ? (targetVal / 1000).toFixed(1) + 'k' : targetVal}</text>
      ${bars}
    </svg>`;
}

export function renderHeatmap(container, { state, selectedDateStr }) {
  const s = state.settings;
  let html = '';
  for (let i = 0; i < s.totalDays; i++) {
    const d = addDays(s.startDate, i);
    const log = state.logs[d];
    let cls = 'bg-slate-100 text-slate-400 border border-slate-200 hover:border-slate-400';
    if (log) {
      const kcal = mealTotals(log).calories;
      const hasWorkout = log.workouts && log.workouts.length > 0;
      if (kcal > 0 && kcal <= s.calories + 100) cls = 'bg-emerald-500 text-white font-bold shadow-sm';
      else if (kcal > s.calories + 100) cls = 'bg-amber-400 text-slate-900 heat-amber font-bold';
      else if (hasWorkout || (log.weight !== null && log.weight !== undefined) || log.steps > 0) cls = 'bg-blue-400 text-white font-semibold';
    }
    const sel = d === selectedDateStr ? 'sel-ring scale-105' : '';
    html += `<button type="button" data-action="select-date" data-date="${d}" title="Day ${i + 1} (${formatHumanDate(d)})"
      class="aspect-square rounded-md text-[10px] flex items-center justify-center transition ${cls} ${sel}">${i + 1}</button>`;
  }
  container.innerHTML = html;
}

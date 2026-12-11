import { computeStats, computeTrends } from "../ledger/statistics.js";
import { ledgerState } from "../state.js";
import { escapeHtml } from "./dom.js";

const dayLabel = date => new Date(date + 'T00:00:00').toLocaleDateString('en-US', { month:'short', day:'numeric' });

export function renderStats(ledger){
  const el = document.getElementById('statsGrid');
  const s = computeStats(ledger);

  if(s.daysTracked === 0){
    el.innerHTML = `<div class="stat-tile wide"><div class="stat-value">—</div><div class="stat-label">Log activity or mark a day complete to start stats</div></div>`;
    document.getElementById('topContributors').innerHTML = '';
    return;
  }

  const sinceLabel = new Date(s.startDate + 'T00:00:00').toLocaleDateString('en-US', { month:'long', day:'numeric', year:'numeric' });
  const tile = ([value, label, note]) => `
    <div class="stat-tile">
      <div class="stat-value">${value}</div>
      <div class="stat-label">${label}</div>
      ${note ? `<div class="stat-label">${note}</div>` : ''}
    </div>`;

  // The streak comes first because milestones are awarded from it, with the
  // countdown right under it. Success days are counts, not a percentage, so the
  // denominator is visible. How the days scored follows as one compact row.
  const streakTiles = [
    // An unfinished day below the threshold holds the streak instead of ending it.
    [(s.currentStreak > 0 ? '🔥 ' : '') + s.currentStreak, `Success streak · best ${s.bestStreak}`,
      s.todayAtRisk ? `Today below ${ledgerState.successThreshold} so far` : ''],
    [`${s.successDays} / ${s.daysTracked}`, 'Success / tracked days'],
  ];
  const scoreTiles = [
    [Math.round(s.medianScore), 'Median day'],
    [s.bestDay.score, `Best · ${dayLabel(s.bestDay.date)}`],
    [s.worstDay.score, `Worst · ${dayLabel(s.worstDay.date)}`],
  ];

  const note = `<div class="stats-note">Started: <span class="stats-date">${sinceLabel}</span></div>`;
  el.innerHTML = note + streakTiles.map(tile).join('') + milestoneTile(s) +
    `<div class="stats-trio">${scoreTiles.map(tile).join('')}</div>`;

  document.getElementById('topContributors').innerHTML =
    renderRankBlock('Biggest gains', s.biggestGains, 'gain', s.daysTracked) +
    renderRewardsBlock(s.rewards) +
    renderRankBlock('Biggest drains', s.biggestDrains, 'loss', s.daysTracked);
}

// How close the current success streak is to the next streak reward. Hidden when
// no milestones are set up; a check mark once the streak has earned them all.
function milestoneTile(s){
  const next = s.nextMilestone;
  if(!next){
    return s.milestoneCount > 0
      ? `<div class="stat-tile wide"><div class="stat-value">✓</div><div class="stat-label">Every milestone reached on this streak</div></div>`
      : '';
  }
  const name = escapeHtml(next.names.join(', '));
  const rewards = next.names.length > 1 ? ` · ${next.names.length} rewards` : '';
  const done = next.remaining === 0;
  const percent = Math.max(0, Math.min(100, Math.round(next.current / next.days * 100)));
  const trip = s.pause && (s.pause.end
    ? `Travel mode through ${dayLabel(s.pause.end)} · progress is held`
    : 'Travel mode · progress is held until you resume');
  const atRisk = !trip && s.todayAtRisk && `Held until today reaches ${ledgerState.successThreshold} or closes`;
  const held = trip || atRisk ? `<div class="stat-label">${trip || atRisk}</div>` : '';
  return `
    <div class="stat-tile wide">
      <div class="stat-value">${done ? 'Today' : `${next.remaining} to go`}</div>
      <div class="stat-label">Day ${next.days} (+${next.points}${rewards})${done ? ' · earned when today closes' : ''}</div>
      ${held}
      <div class="stat-progress" role="progressbar" aria-label="Success streak toward ${name}" aria-valuemin="0" aria-valuemax="${next.days}" aria-valuenow="${next.current}"><span style="width:${percent}%"></span></div>
    </div>`;
}

// Everything that is not a habit credit, one line per kind with a total under
// them. Unranked, so a rule that pays out daily cannot crowd out the habits.
// Hidden when there are no such points; a single kind needs no total line.
function renderRewardsBlock(rewards){
  if(!rewards) return '';
  const signed = points => `${points > 0 ? '+' : ''}${points}`;
  const line = (label, points, className = '') => `
    <div class="rank-row ${className}">
      <span class="rank-rank"></span>
      <span class="rank-name">${label}</span>
      <span class="rank-figures mono"><span class="rank-total">${signed(points)}</span></span>
    </div>`;
  return `
    <div class="rank-block rewards-block">
      <div class="rank-head"><span class="rank-title neutral-tone">Bonuses &amp; rewards</span></div>
      ${rewards.sources.map(source => line(escapeHtml(source.label), source.points)).join('')}
      ${rewards.sources.length > 1 ? line('Total', rewards.points, 'rewards-total') : ''}
    </div>`;
}

// Renders a top-3 ranked list for either gains or drains. Each row shows the plain
// instance count (no "×") and the total points that habit/bonus is responsible for.
function renderRankBlock(title, list, tone, daysTracked){
  if(!list || list.length === 0) return '';
  const rows = list.map((item, i) => `
    <div class="rank-row">
      <span class="rank-rank">${i + 1}</span>
      <span class="rank-name">
        <span class="rank-label">${escapeHtml(item.name)}</span>
        <span class="rank-days">${item.days} of ${daysTracked} day${daysTracked === 1 ? '' : 's'}</span>
      </span>
      <span class="rank-figures mono">
        <span class="rank-count">${item.count}</span>
        <span class="rank-total ${tone}-tone">${item.points > 0 ? '+' : ''}${item.points}</span>
      </span>
    </div>`).join('');
  return `
    <div class="rank-block">
      <div class="rank-head">
        <span class="rank-title ${tone}-tone">${title}</span>
        <span class="rank-collabels">Logged&nbsp;&nbsp;&nbsp;Total</span>
      </div>
      ${rows}
    </div>`;
}

export function renderTrends(ledger){
  const el = document.getElementById('trendsBody');
  const t = computeTrends(ledger);

  if(!t.ready){
    el.innerHTML = `<div class="empty">Log activity or mark a day complete and trends will begin immediately.</div>`;
    return;
  }

  const dayNamesFull = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  const daysWithData = t.dowAverages.filter(a => a !== null).length;

  let summary = '';
  if(daysWithData === 1){
    const only = t.dowAverages.findIndex(a => a !== null);
    summary = `<div class="dow-summary">Only enough history for ${dayNamesFull[only]} so far — log a few more weeks for a full comparison.</div>`;
  } else if(t.bestDow === t.worstDow){
    // Multiple weekdays tracked, but they all average out the same — a real tie,
    // not a data-sparsity issue, so it gets its own message rather than picking
    // an arbitrary "best."
    summary = `<div class="dow-summary">Every day performs about the same so far (avg ${Math.round(t.dowAverages[t.bestDow])}).</div>`;
  } else {
    summary = `<div class="dow-summary">Best day: <span class="gain-tone">${dayNamesFull[t.bestDow]}</span> (avg ${Math.round(t.dowAverages[t.bestDow])}) &nbsp;·&nbsp; Worst day: <span class="loss-tone">${dayNamesFull[t.worstDow]}</span> (avg ${Math.round(t.dowAverages[t.worstDow])})</div>`;
  }

  const maxAbsNet = Math.max(1, ...t.dowAverages.map(a => a === null ? 0 : Math.abs(a - ledgerState.dailyBase)));
  const rows = [0,1,2,3,4,5,6].map(i => {
    const avg = t.dowAverages[i];
    if(avg === null){
      return `
        <div class="dow-row">
          <div class="dow-label">${t.dowNames[i]}</div>
          <div class="dow-track"></div>
          <div class="dow-empty">—</div>
        </div>`;
    }
    const net = avg - ledgerState.dailyBase;
    const tone = net > 0 ? 'gain' : net < 0 ? 'loss' : 'even';
    const widthPct = Math.min(50, Math.abs(net) / maxAbsNet * 50);
    const rowClass = i === t.bestDow ? 'best' : (i === t.worstDow ? 'worst' : '');
    return `
      <div class="dow-row ${rowClass}">
        <div class="dow-label">${t.dowNames[i]}</div>
        <div class="dow-track"><div class="dow-bar ${tone}" style="width:${widthPct}%"></div></div>
        <div class="dow-value mono">${Math.round(avg)}</div>
      </div>`;
  }).join('');

  el.innerHTML = `
    ${t.early ? `<div class="trend-note">Early trend · based on ${t.daysTracked} tracked day${t.daysTracked === 1 ? '' : 's'} across a ${t.observationSpanDays}-day calendar span since your start date. Unknown days are excluded. This will settle as more activity is recorded.</div>` : ''}
    ${summary}
    <div class="dow-list">${rows}</div>`;
}

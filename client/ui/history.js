import { addDaysToKey, calendarDaysInclusive, laterDateKey } from "../ledger/calendar.js";
import { isValidDateKey } from "../../shared/ledger-contract.ts";
import { pauseIntervals, pauseOn, statsStartKey, todayKey } from "../ledger/days.js";
import { historyStartKey, summarizeEarlier, summarizeLedger } from "../ledger/scoring.js";
import { averageScoreWindow, settledLastTrackedDate, successStreaks } from "../ledger/statistics.js";
import { ledgerState, viewState } from "../state.js";
import { persistSettings } from "../storage/persistence.js";
import { openDayActivity } from "./day.js";

const PAGED_RANGES = [7, 14, 30, 90];
// A touch held this long reads scores. A quicker sideways move changes period.
const HOLD_MS = 250;
const SWIPE_PX = 48;

// Opening a past streak borrows a range without changing the saved setting.
function shownRange(){
  return viewState.historyRange || ledgerState.historyRangeDays;
}

// Pages are counted back from today. The oldest one stops at the first record,
// so it stays as wide as the others.
function historyWindow(){
  const today = todayKey();
  const first = historyStartKey();
  if(shownRange() === 'all') return { start:first, end:today, olderEnd:null, newerEnd:null };
  const size = Number(shownRange());
  const firstPageEnd = addDaysToKey(first, size - 1);
  const oldestEnd = firstPageEnd < today ? firstPageEnd : today;
  let end = viewState.historyEnd || today;
  if(end > today) end = today;
  if(end < oldestEnd) end = oldestEnd;
  const back = calendarDaysInclusive(end, today) - 1;
  const pageEnd = page => addDaysToKey(today, -page * size);
  return {
    start:laterDateKey(first, addDaysToKey(end, -(size - 1))),
    end,
    olderEnd:end > oldestEnd ? laterDateKey(oldestEnd, pageEnd(Math.floor(back / size) + 1)) : null,
    newerEnd:back > 0 ? pageEnd(Math.ceil(back / size) - 1) : null
  };
}

function setHistoryEnd(end){
  viewState.historyEnd = end < todayKey() ? end : null;
}
export function pageHistory(offset){
  const direction = Number(offset) < 0 ? -1 : 1;
  const view = historyWindow();
  const end = direction < 0 ? view.olderEnd : view.newerEnd;
  if(!end) return;
  setHistoryEnd(end);
  viewState.historyStreak = null;
  viewState.selectedHistoryDate = null;
  renderHistory();
  document.querySelector('#historyChart .line-chart')?.classList.add(direction < 0 ? 'from-older' : 'from-newer');
}
export function showLatestHistory(){
  viewState.historyEnd = viewState.historyRange = viewState.historyStreak = viewState.selectedHistoryDate = null;
  renderHistory();
}
export function showStreak(start, end){
  if(!isValidDateKey(start) || !isValidDateKey(end) || start > end) return;
  const length = calendarDaysInclusive(start, end);
  const range = PAGED_RANGES.find(days => days >= length) || 'all';
  viewState.historyRange = range;
  viewState.historyStreak = { start, end };
  viewState.selectedHistoryDate = end;
  // Center the streak where there is room on both sides.
  if(range !== 'all') setHistoryEnd(addDaysToKey(end, Math.floor((range - length) / 2)));
  renderHistory();
  document.getElementById('historyNav').scrollIntoView?.({ block:'center' });
}

function shortDate(date, withYear){
  return new Date(date + 'T12:00:00').toLocaleDateString('en-US',
    withYear ? { month:'short', day:'numeric', year:'numeric' } : { month:'short', day:'numeric' });
}
function dateSpan(start, end){
  const thisYear = todayKey().slice(0, 4);
  const withYear = start.slice(0, 4) !== thisYear || end.slice(0, 4) !== thisYear;
  return start === end ? shortDate(start, withYear) : `${shortDate(start, withYear)} – ${shortDate(end, withYear)}`;
}

function renderHistoryNav(view, scores){
  const tracked = scores.filter(score => score !== null);
  const average = tracked.length ? Math.round(tracked.reduce((sum, score) => sum + score, 0) / tracked.length) : null;
  document.getElementById('historyPeriodLabel').textContent = dateSpan(view.start, view.end);
  const statsStart = statsStartKey();
  document.getElementById('historyPeriodSummary').textContent =
    average === null ? 'No tracked days'
      : `Average ${average} · ${view.end < statsStart ? `before ${dateSpan(statsStart, statsStart)}` : `${tracked.length} tracked`}`;
  document.getElementById('historyOlderBtn').disabled = !view.olderEnd;
  document.getElementById('historyNewerBtn').disabled = !view.newerEnd;
  document.getElementById('historyLatestBtn').disabled = !view.newerEnd && !viewState.historyRange;
}

function renderStreaks(ledger, earlier){
  // Counted apart, so the start date never lengthens or shortens a current streak.
  const current = successStreaks(ledger);
  const streaks = [...successStreaks(earlier), ...current].filter(streak => streak.length >= 2);
  const statsStart = statsStartKey();
  const lastTracked = settledLastTrackedDate(ledger);
  // Best matches the Stats tab, which counts only streaks since the start date.
  const best = Math.max(0, ...current.map(streak => streak.length));
  document.getElementById('streakCount').textContent = streaks.length || '';
  document.getElementById('streakList').innerHTML = streaks.reverse().map(streak => {
    const tags = [
      streak.end === lastTracked ? 'Current' : '',
      streak.end >= statsStart && streak.length === best ? 'Best' : '',
      streak.end < statsStart ? 'Before start date' : ''
    ].filter(Boolean).join(' · ');
    const shown = viewState.historyStreak?.start === streak.start && viewState.historyStreak?.end === streak.end;
    return `<button type="button" class="streak-row${shown ? ' active' : ''}" data-action="show-streak" data-start="${streak.start}" data-end="${streak.end}">
      <span class="streak-length mono">${streak.length} days</span>
      <span class="streak-copy"><span>${dateSpan(streak.start, streak.end)}</span><span class="streak-sub">Average ${Math.round(streak.total / streak.length)}${tags ? ` · ${tags}` : ''}</span></span>
    </button>`;
  }).join('') || '<div class="empty">Two or more successful days in a row will show up here.</div>';
}

function renderRangeButtons(){
  const wrap = document.getElementById('rangeSelect');
  const opts = [7, 14, 30, 90, 'all'];
  wrap.innerHTML = opts.map(value =>
    `<button type="button" class="${value === shownRange() ? 'active' : ''}" data-action="set-range" data-days="${value}">${value === 'all' ? 'ALL' : `${value}D`}</button>`
  ).join('');
}

function renderDateJump(){
  const input = document.getElementById('historyDateInput');
  if(!input) return;
  input.min = historyStartKey();
  input.max = todayKey();
  if(!isValidDateKey(input.value) || input.value < input.min || input.value > input.max){
    input.value = todayKey();
  }
}
export function jumpToExactDate(){
  const input = document.getElementById('historyDateInput');
  const status = document.getElementById('dateJumpStatus');
  const date = input.value;
  status.textContent = '';
  if(!isValidDateKey(date) || date < historyStartKey() || date > todayKey()){
    status.textContent = `Choose a date from ${historyStartKey()} through ${todayKey()}.`;
    input.focus();
    return;
  }
  openDayActivity(date);
}
export function setHistoryRange(value){
  const range = value === 'all' ? 'all' : Number(value);
  if(![7,14,30,90,'all'].includes(range)) return;
  viewState.historyRange = viewState.historyStreak = null;
  ledgerState.historyRangeDays = range;
  persistSettings();
  renderHistory();
}

function daysInWindow({ start, end }){
  return Array.from({ length:calendarDaysInclusive(start, end) }, (_, i) => addDaysToKey(start, i));
}

function renderHistoryAverages(ledger){
  const el = document.getElementById('historyAverages');
  const { byDate, end, dates } = ledger;
  const allDays = calendarDaysInclusive(statsStartKey(), end);
  const values = [
    [averageScoreWindow(7, byDate, end, dates), '7-day average'],
    [averageScoreWindow(30, byDate, end, dates), '30-day average'],
    [averageScoreWindow(allDays, byDate, end, dates), 'Since-start average']
  ];
  el.innerHTML = `<div class="metric-group-label">Current averages</div><div class="average-grid">${values.map(([window,label]) =>
    `<div class="average-tile"><div class="average-value mono">${window.average === null ? '—' : Math.round(window.average)}</div><div class="average-label">${label}</div><div class="average-coverage">${window.tracked}/${window.calendarDays} tracked</div></div>`
  ).join('')}</div><div class="average-note">Unknown days are excluded. Each average uses only tracked days inside its window of counting days, which skips travel pauses and starts no earlier than ${new Date(statsStartKey() + 'T12:00:00').toLocaleDateString('en-US', { month:'short', day:'numeric', year:'numeric' })}.</div>`;
}

function chartStepForDeviation(maxDeviation){
  const target = Math.max(5, maxDeviation / 2);
  const magnitude = Math.pow(10, Math.floor(Math.log10(target)));
  const normalized = target / magnitude;
  const factor = [1,2,2.5,3,5,10].find(x => x >= normalized) || 10;
  return factor * magnitude;
}

// edgeShare widens the hover area by half a bar on each side of the bar graph.
function bindChartPreview(svg, days, showDay, selectDay, restoreSelection, view, edgeShare = 0){
  const plot = svg.querySelector('.chart-plot');
  let press = null;
  let suppressClick = false;

  function dayAt(event, dragging = false){
    // The SVG can be letterboxed. Measure the plot itself in screen coordinates.
    const bounds = plot.getBoundingClientRect();
    if(!bounds.width) return null;
    const edge = bounds.width * edgeShare;
    if(!dragging && (event.clientX < bounds.left - edge || event.clientX > bounds.right + edge ||
       event.clientY < bounds.top || event.clientY > bounds.bottom)) return null;
    const fraction = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
    return Math.round(fraction * (days.length - 1));
  }
  const canPage = !!(view.olderEnd || view.newerEnd);
  const held = event => canPage && event.timeStamp - press.startedAt >= HOLD_MS;
  // Dragging right pulls earlier days into view.
  const pageEndFor = distance => distance > 0 ? view.olderEnd : view.newerEnd;

  svg.addEventListener('pointerdown', event => {
    if(event.isPrimary === false || event.button !== 0) return;
    suppressClick = false;
    if(event.pointerType === 'mouse') return;
    const hitDate = event.target.closest('[data-action="open-day"]')?.dataset.date;
    const index = hitDate ? days.indexOf(hitDate) : dayAt(event);
    if(index === null || index < 0) return;
    press = { id:event.pointerId, x:event.clientX, y:event.clientY, startedAt:event.timeStamp, index, mode:null };
    event.target.setPointerCapture?.(event.pointerId);
    showDay(index);
  });
  svg.addEventListener('pointermove', event => {
    if(event.isPrimary === false) return;
    if(event.pointerType === 'mouse'){
      const index = dayAt(event);
      if(index === null) restoreSelection();
      else showDay(index);
      return;
    }
    if(!press || press.id !== event.pointerId) return;
    const distance = event.clientX - press.x;
    if(!press.mode){
      const horizontal = Math.abs(distance);
      const vertical = Math.abs(event.clientY - press.y);
      if(Math.max(horizontal, vertical) <= 8) return;
      suppressClick = true;
      if(held(event)) press.mode = 'read';
      else if(horizontal < vertical) return;
      else press.mode = canPage ? 'swipe' : 'read';
      if(press.mode === 'swipe') restoreSelection();
    }
    if(press.mode === 'swipe'){
      // The graph follows the finger, and resists where there is nothing more to show.
      svg.style.transform = `translateX(${pageEndFor(distance) ? distance : distance / 5}px)`;
      return;
    }
    const index = dayAt(event, true);
    if(index !== null){
      press.index = index;
      showDay(index);
    }
  });
  svg.addEventListener('pointerup', event => {
    if(!press || press.id !== event.pointerId) return;
    const { mode, index, startedAt } = press;
    const distance = event.clientX - press.x;
    press = null;
    svg.style.transform = '';
    if(mode === 'swipe'){
      if(Math.abs(distance) >= SWIPE_PX && pageEndFor(distance)) pageHistory(distance > 0 ? -1 : 1);
      return;
    }
    if(event.timeStamp - startedAt >= 350) suppressClick = true;
    selectDay(index);
  });
  function cancelPress(event){
    if(!press || press.id !== event.pointerId) return;
    press = null;
    svg.style.transform = '';
    restoreSelection();
  }
  // Stop the page from scrolling while a held finger reads scores.
  svg.addEventListener('touchmove', event => {
    if(press && (press.mode === 'read' || (!press.mode && held(event)))) event.preventDefault();
  }, { passive:false });
  svg.addEventListener('pointercancel', cancelPress);
  svg.addEventListener('lostpointercapture', cancelPress);
  svg.addEventListener('pointerleave', event => {
    if(event.pointerType === 'mouse') restoreSelection();
  });
  svg.addEventListener('contextmenu', event => {
    if(press) event.preventDefault();
  });
  svg.addEventListener('click', event => {
    if(suppressClick && event.detail !== 0){
      event.preventDefault();
      event.stopPropagation();
    }
  });
}

export function renderHistory(ledger = summarizeLedger()){
  renderRangeButtons();
  renderDateJump();
  const el = document.getElementById('historyChart');
  const earlier = summarizeEarlier();
  const manualByDate = Object.assign(Object.create(null), earlier.manualByDate, ledger.manualByDate);
  const byDate = Object.assign(Object.create(null), earlier.byDate, ledger.byDate);
  renderHistoryAverages(ledger);

  const view = historyWindow();
  const range = shownRange();
  const days = daysInWindow(view);
  if(!viewState.selectedHistoryDate || !days.includes(viewState.selectedHistoryDate)){
    viewState.selectedHistoryDate = days[days.length - 1];
  }
  const trackedDates = new Set([...earlier.dates, ...ledger.dates]);
  const tracked = days.map(date => trackedDates.has(date));
  const scores = days.map((d, index) => tracked[index] ? ledgerState.dailyBase + (byDate[d] || 0) : null);
  // Single sliding-window pass over the tracked sequence. Calling
  // averageForLastTrackedDays() once per rendered day re-scanned every entry each
  // time, which made renderAll() O(days x entries) and froze the UI on wide ranges.
  const rollingByDate = Object.create(null);
  // The average starts over at the statistics start date.
  for(const sequence of [earlier.dates, ledger.dates]){
    let rollSum = 0;
    for(let i = 0; i < sequence.length; i++){
      rollSum += ledgerState.dailyBase + (byDate[sequence[i]] || 0);
      if(i >= 7) rollSum -= ledgerState.dailyBase + (byDate[sequence[i - 7]] || 0);
      rollingByDate[sequence[i]] = rollSum / Math.min(i + 1, 7);
    }
  }
  const rolling = days.map((d, index) =>
    tracked[index] && rollingByDate[d] !== undefined ? rollingByDate[d] : null);
  const showAverage = range === 'all' || range >= 14;
  renderHistoryNav(view, scores);
  renderStreaks(ledger, earlier);
  let maxDeviation = 10;
  for(const series of showAverage ? [scores, rolling] : [scores]){
    for(const value of series){
      if(value !== null) maxDeviation = Math.max(maxDeviation, Math.abs(value - ledgerState.dailyBase));
    }
  }
  const step = chartStepForDeviation(maxDeviation);
  const yMin = ledgerState.dailyBase - step * 2;
  const yMax = ledgerState.dailyBase + step * 2;

  const W = 360, H = 210, gridLeft = 38, right = 8, top = 9, bottom = 25;
  const gridRight = W - right;
  // Short ranges draw one bar per day. Points move in by half a bar so the end bars fit.
  const showBars = range !== 'all' && range <= 30;
  const slot = (gridRight - gridLeft) / days.length;
  const inset = showBars && days.length > 1 ? slot / 2 : 0;
  const left = gridLeft + inset;
  const plotW = gridRight - inset - left;
  const plotH = H - top - bottom;
  const xFor = i => days.length === 1 ? left + plotW / 2 : left + (i / (days.length - 1)) * plotW;
  const yFor = value => top + ((yMax - value) / (yMax - yMin)) * plotH;
  const pathForObserved = values => {
    let started = false;
    return values.map((value, i) => {
      if(value === null){
        started = false;
        return '';
      }
      const command = started ? 'L' : 'M';
      started = true;
      return `${command}${xFor(i).toFixed(2)},${yFor(value).toFixed(2)}`;
    }).filter(Boolean).join(' ');
  };
  const pathAcrossUnknownGaps = values => {
    const segments = [];
    let previousObservedIndex = null;
    let crossedUnknown = false;
    values.forEach((value, i) => {
      if(value === null){
        if(pauseOn(days[i])) previousObservedIndex = null;
        else if(previousObservedIndex !== null) crossedUnknown = true;
        return;
      }
      if(previousObservedIndex !== null && crossedUnknown){
        segments.push(
          `M${xFor(previousObservedIndex).toFixed(2)},${yFor(values[previousObservedIndex]).toFixed(2)}` +
          ` L${xFor(i).toFixed(2)},${yFor(value).toFixed(2)}`
        );
      }
      previousObservedIndex = i;
      crossedUnknown = false;
    });
    return segments.join(' ');
  };
  const firstDay = days[0], lastDay = days[days.length - 1];
  const halfDayWidth = plotW / Math.max(1, days.length - 1) / 2;
  const bandsFor = (ranges, className) => ranges.filter(range => range.start <= lastDay && range.end >= firstDay).map(range => {
    const start = laterDateKey(range.start, firstDay);
    const end = range.end < lastDay ? range.end : lastDay;
    const x = Math.max(gridLeft, xFor(calendarDaysInclusive(firstDay, start) - 1) - halfDayWidth);
    const edge = Math.min(gridRight, xFor(calendarDaysInclusive(firstDay, end) - 1) + halfDayWidth);
    return `<rect class="${className}" x="${x}" y="${top}" width="${edge - x}" height="${plotH}"></rect>`;
  }).join('');
  const pauseBands = bandsFor(pauseIntervals, 'chart-paused');
  const streakBand = viewState.historyStreak ? bandsFor([viewState.historyStreak], 'chart-streak') : '';
  const statsStart = statsStartKey();
  const startX = firstDay < statsStart && statsStart <= lastDay
    ? xFor(calendarDaysInclusive(firstDay, statsStart) - 1) - halfDayWidth : null;
  const startLine = startX === null ? ''
    : `<line class="chart-stats-start" x1="${startX}" y1="${top}" x2="${startX}" y2="${top + plotH}"></line>`;
  const scoreGapPath = pathAcrossUnknownGaps(scores);
  const averageGapPath = showAverage ? pathAcrossUnknownGaps(rolling) : '';

  const yTicks = [yMin, ledgerState.dailyBase - step, ledgerState.dailyBase, ledgerState.dailyBase + step, yMax];
  const yGrid = yTicks.map(value => {
    const y = yFor(value);
    const baseline = value === ledgerState.dailyBase;
    return `<line class="${baseline ? 'chart-baseline' : 'chart-grid'}" x1="${gridLeft}" y1="${y}" x2="${gridRight}" y2="${y}"></line>
      <text class="chart-axis-label${baseline ? ' baseline' : ''}" x="${gridLeft - 5}" y="${y + 3}" text-anchor="end">${Math.round(value)}</text>`;
  }).join('');

  const xLabelCount = Math.min(5, days.length);
  const labelIndexes = [...new Set(Array.from({ length:xLabelCount }, (_, i) => Math.round(i * (days.length - 1) / Math.max(1, xLabelCount - 1))))];
  const xLabels = labelIndexes.map(i => {
    const date = new Date(days[i] + 'T12:00:00');
    const label = days.length > 180
      ? date.toLocaleDateString('en-US', { month:'short', year:'2-digit' })
      : date.toLocaleDateString('en-US', { month:'numeric', day:'numeric' });
    // A date centered under the last bar would run off the right edge.
    const x = showBars ? Math.min(xFor(i), W - 16) : xFor(i);
    return `<text class="chart-axis-label" x="${x}" y="${H - 7}" text-anchor="${showBars ? 'middle' : i === 0 ? 'start' : i === days.length - 1 ? 'end' : 'middle'}">${label}</text>`;
  }).join('');

  const markerIndexes = [];
  let lastMarkerColumn = -1;
  // Adjacent dates can share a pixel on long ranges. Keep the graph paths and
  // date lookup at full resolution while limiting the number of SVG controls.
  days.forEach((date, i) => {
    const column = Math.floor(xFor(i));
    if(column === lastMarkerColumn || (!tracked[i] && !pauseOn(date))) return;
    markerIndexes.push(i);
    lastMarkerColumn = column;
  });
  const halfHitWidth = Math.max(12, halfDayWidth);
  const markers = markerIndexes.map((i, index) => {
    const d = days[i];
    const score = scores[i];
    const success = ledgerState.dailyBase + (manualByDate[d] || 0) >= ledgerState.successThreshold;
    const dateLabel = new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday:'short', month:'short', day:'numeric' });
    const x = xFor(i);
    const leftBoundary = index > 0 ? (x + xFor(markerIndexes[index - 1])) / 2 : gridLeft;
    const rightBoundary = index < markerIndexes.length - 1 ? (x + xFor(markerIndexes[index + 1])) / 2 : gridRight;
    const hitStart = Math.max(x - halfHitWidth, leftBoundary);
    const hitEnd = Math.min(x + halfHitWidth, rightBoundary);
    const dayAction = `data-action="open-day" data-date="${d}"`;
    return {
      hit:`<rect class="chart-hit" x="${hitStart}" y="${top}" width="${hitEnd - hitStart}" height="${plotH}" ${dayAction} role="button" tabindex="0" aria-label="${dateLabel}: ${tracked[i] ? 'score ' + Math.round(score) : 'paused'}. Open activity."></rect>`,
      dot:tracked[i] ? `<circle class="chart-dot${success ? ' success' : ''}" cx="${x}" cy="${yFor(score)}" r="${days.length > 90 ? 2.2 : 3.2}" ${dayAction} aria-hidden="true"></circle>` : ''
    };
  });
  const barWidth = Math.min(28, slot * .64);
  const baseY = yFor(ledgerState.dailyBase);
  const bars = !showBars ? '' : days.map((d, i) => {
    if(!tracked[i]) return '';
    const success = ledgerState.dailyBase + (manualByDate[d] || 0) >= ledgerState.successThreshold;
    const y = yFor(scores[i]);
    const height = Math.max(2, Math.abs(y - baseY));
    const barTop = y === baseY ? baseY - 1 : Math.min(y, baseY);
    return `<rect class="chart-bar${success ? ' success' : ''}" data-day="${i}" x="${xFor(i) - barWidth / 2}" y="${barTop}" width="${barWidth}" height="${height}" rx="${Math.min(3, barWidth / 3)}" aria-hidden="true"></rect>`;
  }).join('');
  // Bars cannot carry the dashed connector, so unknown days get a dashed mark on the baseline.
  const firstTracked = tracked.indexOf(true), lastTracked = tracked.lastIndexOf(true);
  const gapMarks = !showBars || !scoreGapPath ? '' : days.map((d, i) =>
    tracked[i] || pauseOn(d) || i < firstTracked || i > lastTracked ? '' :
      `<line class="chart-bar-gap" x1="${xFor(i) - barWidth / 2}" y1="${baseY}" x2="${xFor(i) + barWidth / 2}" y2="${baseY}"></line>`
  ).join('');
  let selectedIndex = Math.max(0, days.indexOf(viewState.selectedHistoryDate));
  el.innerHTML = `<div class="chart-selection-readout" role="status" aria-live="polite">
    <span></span><strong class="mono"></strong>
  </div>
  <svg class="line-chart${showBars ? ' bars' : ''}" viewBox="0 0 ${W} ${H}" role="group" aria-label="Tracked daily score history since ${historyStartKey()}. Unknown days are omitted.">
    <rect class="chart-plot" x="${left}" y="${top}" width="${plotW}" height="${plotH}" fill="transparent"></rect>
    ${streakBand}
    ${pauseBands}
    ${yGrid}
    ${startLine}
    ${xLabels}
    ${bars}
    ${gapMarks}
    <path class="chart-score-line" d="${pathForObserved(scores)}"></path>
    ${scoreGapPath ? `<path class="chart-score-gap" d="${scoreGapPath}"></path>` : ''}
    ${showAverage ? `<path class="chart-average-line" d="${pathForObserved(rolling)}"></path>` : ''}
    ${averageGapPath ? `<path class="chart-average-gap" d="${averageGapPath}"></path>` : ''}
    <line class="chart-selected-guide" y1="${top}" y2="${top + plotH}" pointer-events="none"></line>
    ${markers.map(marker => marker.hit).join('')}
    <circle class="chart-selected-dot" r="4.2" data-action="open-day" aria-hidden="true"></circle>
    ${markers.map(marker => marker.dot).join('')}
  </svg>
  <div class="chart-legend">
    <span class="legend-item"><span class="legend-swatch${showBars ? ' bar' : ''}"></span>Daily score</span>
    ${showAverage ? `<span class="legend-item"><span class="legend-swatch average"></span>7 tracked-day moving average</span>` : ''}
    ${pauseBands ? '<span class="legend-item"><span class="legend-swatch paused"></span>Travel pause</span>' : ''}
    ${streakBand ? '<span class="legend-item"><span class="legend-swatch streak"></span>Selected streak</span>' : ''}
    ${scoreGapPath ? `<span class="legend-item"><span class="legend-swatch gap"></span>Unknown gap</span>` : ''}
    <span class="legend-item"><span class="legend-swatch baseline"></span>Baseline</span>
    ${startLine ? '<span class="legend-item"><span class="legend-swatch stats-start"></span>Statistics start</span>' : ''}
  </div>
  <div class="chart-hint">${view.olderEnd || view.newerEnd
    ? 'Swipe or use ‹ › for other periods. Hover, or hold then drag, to see scores. Tap a point for details.'
    : 'Hover or drag across the graph to see scores. Tap a point for details.'}</div>`;

  const svg = el.querySelector('svg');
  const guide = svg.querySelector('.chart-selected-guide');
  const dot = svg.querySelector('.chart-selected-dot');
  const label = el.querySelector('.chart-selection-readout span');
  const value = el.querySelector('.chart-selection-readout strong');
  let shownIndex = null;
  function showDay(i){
    if(i === shownIndex) return;
    shownIndex = i;
    const x = xFor(i);
    svg.querySelector('.chart-bar.selected')?.classList.remove('selected');
    svg.querySelector(`.chart-bar[data-day="${i}"]`)?.classList.add('selected');
    guide.setAttribute('x1', x);
    guide.setAttribute('x2', x);
    dot.setAttribute('visibility', tracked[i] ? 'visible' : 'hidden');
    if(tracked[i]){
      dot.dataset.date = days[i];
      dot.setAttribute('cx', x);
      dot.setAttribute('cy', yFor(scores[i]));
    }
    const date = new Date(days[i] + 'T12:00:00');
    label.textContent = date.toLocaleDateString('en-US', { weekday:'short', month:'short', day:'numeric', year:'numeric' }) +
      (tracked[i] ? '' : pauseOn(days[i]) ? ' · Paused' : ' · Untracked');
    value.textContent = tracked[i] ? Math.round(scores[i]) : '—';
  }
  showDay(selectedIndex);
  bindChartPreview(svg, days, showDay, index => {
    selectedIndex = index;
    viewState.selectedHistoryDate = days[index];
  }, () => showDay(selectedIndex), view, inset && inset / plotW);

  let successCount = 0, trackedCount = 0;
  days.forEach((d, i) => {
    if(!tracked[i]) return;
    trackedCount++;
    if(ledgerState.dailyBase + (manualByDate[d] || 0) >= ledgerState.successThreshold) successCount++;
  });
  document.getElementById('historyRateEl').textContent =
    trackedCount > 0 ? `${successCount}/${trackedCount} success` : '';
}

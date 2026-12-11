import { calendarDaysInclusive } from "./calendar.js";
import { countingDaysBetween, countingWindowStart, OPEN_PAUSE_END, pauseOn, statsStartKey, todayKey } from "./days.js";
import { summarizeLedger, trackedDateKeys } from "./scoring.js";
import { ledgerState } from "../state.js";

// Averages the tracked days among the last `dayCount` counting days. Paused
// days do not count, so a trip never empties the window: a 7-day average during
// a two-week pause still covers the 7 days before it.
export function averageScoreWindow(dayCount, byDate, end = todayKey(), dates = trackedDateKeys(end)){
  const start = countingWindowStart(dayCount, end, statsStartKey());
  const calendarDays = countingDaysBetween(start, end);
  const tracked = dates.filter(date => date >= start);
  if(tracked.length === 0) return { average:null, tracked:0, calendarDays };
  const total = tracked.reduce((sum, date) => sum + ledgerState.dailyBase + (byDate[date] || 0), 0);
  return { average:total / tracked.length, tracked:tracked.length, calendarDays };
}
function averageScoreForDays(dayCount, byDate, end = todayKey()){
  return averageScoreWindow(dayCount, byDate, end).average;
}
function averageForLastTrackedDays(dayCount, byDate, end = todayKey()){
  const tracked = trackedDateKeys(end).slice(-dayCount);
  if(tracked.length === 0) return null;
  return tracked.reduce((sum, date) => sum + ledgerState.dailyBase + (byDate[date] || 0), 0) / tracked.length;
}

function dailyTotalsByDate(end = todayKey()){
  return summarizeLedger(end).byDate;
}

// Runs of successful tracked days. Unknown and paused days are absent from
// `dates`, so they neither extend nor break a run, matching milestone awards.
export function successStreaks({ manualByDate, byDate, dates }){
  const streaks = [];
  let run = null;
  for(const date of dates){
    if(ledgerState.dailyBase + (manualByDate[date] || 0) < ledgerState.successThreshold){
      run = null;
      continue;
    }
    if(!run) streaks.push(run = { start:date, end:date, length:0, total:0 });
    run.end = date;
    run.length++;
    run.total += ledgerState.dailyBase + (byDate[date] || 0);
  }
  return streaks;
}

// Today is still in progress. While it is below the success threshold it is
// pending, not failed: it holds the streak through the last settled day until
// it either reaches the threshold or closes below it.
export function todayIsPending({ manualByDate, dates, end }){
  return end === todayKey() && dates[dates.length - 1] === end &&
    ledgerState.dailyBase + (manualByDate[end] || 0) < ledgerState.successThreshold;
}
// The latest tracked day that counts toward the current streak.
export function settledLastTrackedDate(ledger){
  const { dates } = ledger;
  return dates[dates.length - (todayIsPending(ledger) ? 2 : 1)];
}

export function computeStats(ledger = summarizeLedger()){
  const { byDate, dates, end, bonusDates, milestoneAwards } = ledger;
  const daysTracked = dates.length;

  if(daysTracked === 0){
    return { daysTracked: 0 };
  }

  const streaks = successStreaks(ledger);
  const successCount = streaks.reduce((sum, streak) => sum + streak.length, 0);
  const bestStreak = Math.max(0, ...streaks.map(streak => streak.length));
  // Unknown days pause the streak until another tracked day advances or resets
  // it, so the run through the most recent settled tracked day is the current one.
  const latest = streaks[streaks.length - 1];
  const todayAtRisk = todayIsPending(ledger);
  const currentStreak = latest && latest.end === settledLastTrackedDate(ledger) ? latest.length : 0;
  const successRate = Math.round((successCount / daysTracked) * 100);

  // A milestone pays out when a streak reaches its day count, and the award posts
  // once that day closes. A streak that reached one today is therefore still
  // waiting on it: it stays the next milestone, with nothing left to do but finish
  // the day. Milestones the streak already earned on a closed day are done.
  const streakEndsToday = currentStreak > 0 && latest.end === end;
  // Every milestone set for the same day count pays out together, so the
  // countdown names all of them and shows their combined points.
  const pending = ledgerState.milestones
    .filter(milestone => milestone.days > currentStreak || (milestone.days === currentStreak && streakEndsToday))
    .sort((a, b) => a.days - b.days || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const upcoming = pending.filter(milestone => milestone.days === pending[0]?.days);
  const nextMilestone = upcoming.length
    ? {
      name:upcoming[0].name, names:upcoming.map(milestone => milestone.name), days:upcoming[0].days,
      points:upcoming.reduce((sum, milestone) => sum + milestone.points, 0),
      current:currentStreak, remaining:upcoming[0].days - currentStreak
    }
    : null;
  // Travel mode holds the streak: paused days are absent from `dates`, so they add
  // no progress toward a milestone and cannot break the run.
  const activePause = pauseOn(end);

  let bestDayScore = -Infinity, bestDayDate = dates[0];
  let worstDayScore = Infinity, worstDayDate = dates[0];
  const scores = [];
  for(const d of dates){
    const score = ledgerState.dailyBase + (byDate[d] || 0);
    scores.push(score);
    if(score > bestDayScore){ bestDayScore = score; bestDayDate = d; }
    if(score < worstDayScore){ worstDayScore = score; worstDayDate = d; }
  }
  // The median shrugs off one huge day, so it reads as a typical day where the
  // average above the History graph is pulled toward the best ones.
  scores.sort((a, b) => a - b);
  const mid = scores.length >> 1;
  const medianScore = scores.length % 2 ? scores[mid] : (scores[mid - 1] + scores[mid]) / 2;

  // Biggest gains ranks the habits you log. Bonus entries, automatic daily bonuses
  // and milestone rewards pay out by rule or in bulk and would crowd the habits
  // out, so they are totalled apart as "Bonuses & rewards" instead of ranked.
  const gains = new Map();
  const drains = new Map();
  // `dates` collects the distinct days a name contributed on, so something logged
  // three times in one day still counts as one day.
  function addContribution(totals, name, points){
    if(!totals.has(name)) totals.set(name, { name, points:0, count:0, dates:new Set() });
    const total = totals.get(name);
    total.points += points;
    total.count += 1;
    return total;
  }
  const rewardTotals = { 'Bonus entries':0, 'Daily bonuses':0, 'Milestones':0 };
  const start = statsStartKey();
  for(const entry of ledgerState.entries){
    if(entry.date < start || entry.date > end || pauseOn(entry.date)) continue;
    const points = Number(entry.points) || 0;
    if(entry.type === 'bonus') rewardTotals['Bonus entries'] += points;
    else addContribution(entry.type === 'bad' ? drains : gains, entry.name, points).dates.add(entry.date);
  }
  if(bonusDates.size){
    rewardTotals['Daily bonuses'] = ledgerState.dailyBonuses.reduce((sum, bonus) => sum + bonus.points, 0) * bonusDates.size;
  }
  for(const earned of milestoneAwards.values()){
    for(const milestone of earned) rewardTotals['Milestones'] += milestone.points;
  }
  const rewardSources = Object.entries(rewardTotals)
    .filter(([, points]) => points !== 0)
    .map(([label, points]) => ({ label, points }))
    .sort((a, b) => b.points - a.points);
  const rewards = rewardSources.length
    ? { points:rewardSources.reduce((sum, source) => sum + source.points, 0), sources:rewardSources }
    : null;
  const withDays = ({ name, points, count, dates }) => ({ name, points, count, days:dates.size });
  const biggestGains = [...gains.values()].sort((a, b) => b.points - a.points).slice(0, 3).map(withDays);
  const biggestDrains = [...drains.values()].sort((a, b) => a.points - b.points).slice(0, 3).map(withDays);

  return {
    daysTracked, successRate, successDays: successCount, startDate: statsStartKey(), currentStreak, bestStreak,
    bestDay: { date: bestDayDate, score: bestDayScore },
    worstDay: { date: worstDayDate, score: worstDayScore },
    medianScore,
    rewards,
    nextMilestone, milestoneCount: ledgerState.milestones.length, todayAtRisk,
    pause: activePause ? { end: activePause.end === OPEN_PAUSE_END ? null : activePause.end } : null,
    biggestGains, biggestDrains
  };
}

const TREND_EARLY_DAYS = 7;

export function computeTrends(ledger = summarizeLedger()){
  const { byDate, dates, end:today } = ledger;
  const daysTracked = dates.length;
  if(daysTracked === 0) return { ready: false, daysTracked };

  // Weekday averages use only known, tracked days. Unknown dates do not imply
  // baseline performance and therefore neither help nor hurt a weekday.
  const dowNames = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  const dowTotals = Array(7).fill(0);
  const dowCounts = Array(7).fill(0);
  const observationSpanDays = calendarDaysInclusive(statsStartKey(), today);
  for(const date of dates){
    const dow = new Date(date + 'T12:00:00').getDay();
    dowTotals[dow] += ledgerState.dailyBase + (byDate[date] || 0);
    dowCounts[dow] += 1;
  }
  const dowAverages = dowTotals.map((t, i) => dowCounts[i] > 0 ? t / dowCounts[i] : null);

  let bestDow = null, worstDow = null;
  for(let i = 0; i < 7; i++){
    if(dowAverages[i] === null) continue;
    if(bestDow === null || dowAverages[i] > dowAverages[bestDow]) bestDow = i;
    if(worstDow === null || dowAverages[i] < dowAverages[worstDow]) worstDow = i;
  }

  return {
    ready: true, early: daysTracked < TREND_EARLY_DAYS, daysTracked, observationSpanDays,
    dowNames, dowAverages, bestDow, worstDow
  };
}

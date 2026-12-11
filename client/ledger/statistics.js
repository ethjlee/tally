import { addDaysToKey, calendarDaysInclusive } from "./calendar.js";
import { countingDaysBetween, countingWindowStart, pauseOn, statsStartKey, todayKey } from "./days.js";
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
  // it, so the run through the most recent tracked day is the current one.
  const latest = streaks[streaks.length - 1];
  const currentStreak = latest?.end === dates[dates.length - 1] ? latest.length : 0;
  const successRate = Math.round((successCount / daysTracked) * 100);

  let bestDayScore = -Infinity, bestDayDate = dates[0];
  for(const d of dates){
    const score = ledgerState.dailyBase + (byDate[d] || 0);
    if(score > bestDayScore){ bestDayScore = score; bestDayDate = d; }
  }

  const gains = new Map();
  const drains = new Map();
  function addContribution(totals, name, points, count = 1){
    if(!totals.has(name)) totals.set(name, { name, points:0, count:0 });
    const total = totals.get(name);
    total.points += points;
    total.count += count;
  }
  const start = statsStartKey();
  for(const entry of ledgerState.entries){
    if(entry.date < start || entry.date > end || pauseOn(entry.date)) continue;
    addContribution(entry.type === 'bad' ? drains : gains, entry.name, Number(entry.points) || 0);
  }
  if(bonusDates.size){
    for(const bonus of ledgerState.dailyBonuses){
      addContribution(gains, bonus.name, bonus.points * bonusDates.size, bonusDates.size);
    }
  }
  for(const earned of milestoneAwards.values()){
    for(const milestone of earned){
      addContribution(gains, milestone.name, milestone.points);
    }
  }
  const biggestGains = [...gains.values()].sort((a, b) => b.points - a.points).slice(0, 3);
  const biggestDrains = [...drains.values()].sort((a, b) => a.points - b.points).slice(0, 3);

  return {
    daysTracked, successRate, currentStreak, bestStreak,
    bestDay: { date: bestDayDate, score: bestDayScore },
    biggestGains, biggestDrains
  };
}

const TREND_EARLY_DAYS = 7;
const PACE_WINDOW_DAYS = 14; // "current pace" = average net over the latest N tracked days

export function computeTrends(ledger = summarizeLedger()){
  const { byDate, dates, end:today } = ledger;
  const daysTracked = dates.length;
  if(daysTracked === 0) return { ready: false, daysTracked };

  // Weekday averages use only known, tracked days. Unknown dates do not imply
  // baseline performance and therefore neither help nor hurt a weekday.
  const dowNames = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  const dowTotals = Array(7).fill(0);
  const dowCounts = Array(7).fill(0);
  const observationDays = daysTracked;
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

  // Pace uses the latest tracked observations so forgotten/unknown dates pause it.
  const paceDates = dates.slice(-PACE_WINDOW_DAYS);
  const paceDays = paceDates.length;
  const paceSum = paceDates.reduce((sum, date) => sum + (byDate[date] || 0), 0);
  const avgDailyNet = paceDays > 0 ? paceSum / paceDays : 0;

  const allTimeNet = dates.reduce((sum, date) => sum + (byDate[date] || 0), 0);
  const endOfYearKey = `${today.slice(0, 4)}-12-31`;
  const daysUntilEndOfYear = Math.max(0, calendarDaysInclusive(today, endOfYearKey) - 1);
  const observedScoreTotal = dates.reduce((sum, date) => sum + ledgerState.dailyBase + (byDate[date] || 0), 0);
  const recentPaceScore = ledgerState.dailyBase + avgDailyNet;
  const futureCountingDays = days => countingDaysBetween(addDaysToKey(today, 1), addDaysToKey(today, days));
  const monthDays = futureCountingDays(30);
  const quarterDays = futureCountingDays(90);
  const yearDays = futureCountingDays(daysUntilEndOfYear);
  const projectedAverage = futureDays => {
    const projectedDays = Math.max(0, Number(futureDays) || 0);
    return (observedScoreTotal + recentPaceScore * projectedDays) / (observationDays + projectedDays);
  };

  return {
    ready: true, early: daysTracked < TREND_EARLY_DAYS, daysTracked, observationDays, observationSpanDays,
    dowNames, dowAverages, bestDow, worstDow,
    avgDailyNet, recentPaceScore, paceDays,
    projections: {
      d30: projectedAverage(monthDays),
      d90: projectedAverage(quarterDays),
      eoy: projectedAverage(yearDays),
      d30Net: allTimeNet + avgDailyNet * monthDays,
      d90Net: allTimeNet + avgDailyNet * quarterDays,
      eoyNet: allTimeNet + avgDailyNet * yearDays,
      daysUntilEndOfYear
    }
  };
}

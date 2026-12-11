import { latestIsoTimestamp } from "./snapshot.js";
import { CLIENT_ID, DEFAULT_BACKUP_REMINDER_DAYS, LEDGER_COLLECTIONS, LEDGER_SETTINGS } from "../state.js";
import { SCHEMA_VERSION } from "../../shared/ledger-contract.ts";

export function cloneJson(value){
  return JSON.parse(JSON.stringify(value));
}
export function valuesEqual(a, b){
  return JSON.stringify(a) === JSON.stringify(b);
}
// Three-way choice for one value: keep whichever copy changed it. When both
// changed it differently, report a conflict and keep the local value.
function resolveThreeWay(base, local, remote, equal = valuesEqual){
  if(equal(local, base)) return { value:remote, conflict:false };
  if(equal(remote, base) || equal(local, remote)) return { value:local, conflict:false };
  return { value:local, conflict:true };
}
function mergeEntitiesById(baseItems, localItems, remoteItems, equal = valuesEqual, mergeEdits = null){
  const base = new Map(baseItems.map(item => [item.id, item]));
  const local = new Map(localItems.map(item => [item.id, item]));
  const remote = new Map(remoteItems.map(item => [item.id, item]));
  const ids = new Set([...base.keys(), ...local.keys(), ...remote.keys()]);
  const merged = [];
  let hadDirectConflict = false;

  for(const id of ids){
    const b = base.get(id);
    const l = local.get(id);
    const r = remote.get(id);
    let { value:chosen, conflict } = resolveThreeWay(b, l, r, equal);
    if(conflict){
      const combined = mergeEdits && b && l && r && mergeEdits(b, l, r);
      if(combined){
        merged.push(combined);
        continue;
      }
      hadDirectConflict = true;
      // If one copy deleted an item while the other edited it, preserve the edit.
      // If both edited the same item, keep the local edit; the complete remote
      // state remains in IndexedDB's rotating previous snapshot.
      chosen = l == null ? r : l;
    }
    if(chosen != null) merged.push({ ...chosen });
  }
  return { items:merged, hadDirectConflict };
}
export function mergeTravelPauseDates(base, local, remote){
  const startConflict = local.start !== base.start && remote.start !== base.start && local.start !== remote.start;
  const endConflict = local.end !== base.end && remote.end !== base.end && local.end !== remote.end;
  const start = local.start === base.start ? remote.start : local.start;
  const end = local.end === base.end ? remote.end : local.end;
  if(startConflict || endConflict || (end && end < start)) return null;
  return { id:base.id, start, end };
}
export function mergeChangedFields(base, local, remote){
  const merged = {};
  for(const key of Object.keys(local)){
    if(local[key] === base[key]) merged[key] = remote[key];
    else if(remote[key] === base[key] || local[key] === remote[key]) merged[key] = local[key];
    else return null;
  }
  return merged;
}
export function editableEntryFields(entry){
  return { date:entry.date, name:entry.name, type:entry.type, magnitude:Math.abs(entry.points) };
}
function mergeEntryEdits(base, local, remote){
  const fields = entry => ({ ...editableEntryFields(entry), ts:entry.ts, habitId:entry.habitId, bonusId:entry.bonusId });
  const merged = mergeChangedFields(fields(base), fields(local), fields(remote));
  if(!merged) return null;
  const { date, name, type, magnitude, ts, habitId, bonusId } = merged;
  const entry = { id:base.id, date, name, type, points:type === 'bad' ? -magnitude : magnitude, ts };
  if(type === 'bonus' && bonusId) entry.bonusId = bonusId;
  if(type !== 'bonus' && habitId) entry.habitId = habitId;
  return entry;
}
function habitDefinition(habit){
  if(!habit) return habit;
  const { streak, lastDate, ...definition } = habit;
  return definition;
}
function mergeHabitEdits(base, local, remote){
  const merged = mergeChangedFields(habitDefinition(base), habitDefinition(local), habitDefinition(remote));
  return merged && { ...local, ...merged };
}
function habitDefinitionsEqual(a, b){
  return valuesEqual(habitDefinition(a), habitDefinition(b));
}
// How to compare and combine each collection's records. Records with no
// combine function conflict whenever both copies changed them.
const COLLECTION_MERGERS = {
  taskSections:{ equal:valuesEqual, combine:null },
  habits:{ equal:habitDefinitionsEqual, combine:mergeHabitEdits },
  bonusTasks:{ equal:valuesEqual, combine:mergeChangedFields },
  dailyBonuses:{ equal:valuesEqual, combine:mergeChangedFields },
  milestones:{ equal:valuesEqual, combine:mergeChangedFields },
  travelPauses:{ equal:valuesEqual, combine:mergeTravelPauseDates },
  completedDays:{ equal:valuesEqual, combine:null },
  entries:{ equal:valuesEqual, combine:mergeEntryEdits }
};
function mergeSettings(base, local, remote){
  const settings = {};
  let hadDirectConflict = false;
  const choose = (b, l, r) => {
    const { value, conflict } = resolveThreeWay(b, l, r);
    if(conflict) hadDirectConflict = true;
    return value;
  };
  for(const key of LEDGER_SETTINGS){
    const b = base[key];
    const l = local[key];
    const r = remote[key];
    if(key === 'lastBackupAt'){
      settings[key] = latestIsoTimestamp(l, r);
    }else if(key === 'taskSortModes'){
      settings[key] = {};
      for(const kind of ['habit','bonus']) settings[key][kind] = choose(b[kind], l[kind], r[kind]);
    }else{
      settings[key] = choose(b, l, r);
    }
  }
  return { settings, hadDirectConflict };
}
export function mergeConcurrentSnapshots(baseSnapshot, localSnapshot, remoteSnapshot){
  const base = baseSnapshot || remoteSnapshot;
  const data = {};
  let hadDirectConflict = false;
  for(const key of LEDGER_COLLECTIONS){
    const { equal, combine } = COLLECTION_MERGERS[key];
    const merge = mergeEntitiesById(base.data[key] || [], localSnapshot.data[key] || [], remoteSnapshot.data[key] || [], equal, combine);
    data[key] = merge.items;
    if(merge.hadDirectConflict) hadDirectConflict = true;
  }
  // A record can only stay in a section that survived the merge with its kind.
  const sectionKinds = new Map(data.taskSections.map(section => [section.id, section.kind]));
  for(const [kind, items] of [['habit', data.habits], ['bonus', data.bonusTasks]]){
    for(const item of items){
      if(item.sectionId && sectionKinds.get(item.sectionId) !== kind){
        item.sectionId = null;
        hadDirectConflict = true;
      }
    }
  }
  // Two copies can complete the same date under different IDs; keep the first.
  const completedDates = new Set();
  data.completedDays = data.completedDays.filter(item => {
    if(completedDates.has(item.date)){
      hadDirectConflict = true;
      return false;
    }
    completedDates.add(item.date);
    return true;
  });
  const settingsMerge = mergeSettings(base.settings, localSnapshot.settings, remoteSnapshot.settings);
  return {
    snapshot:{
      app:'Tally',
      schemaVersion:SCHEMA_VERSION,
      revision:Math.max(localSnapshot.revision || 0, remoteSnapshot.revision || 0),
      writerId:CLIENT_ID,
      data,
      settings:settingsMerge.settings
    },
    hadDirectConflict:hadDirectConflict || settingsMerge.hadDirectConflict
  };
}
function snapshotContent(snapshot){
  const habits = snapshot.data.habits.map(habitDefinition);
  return { data:{ ...snapshot.data, habits }, settings:snapshot.settings };
}

export function snapshotContentEqual(a, b){
  return !!a && !!b && valuesEqual(snapshotContent(a), snapshotContent(b));
}

export function snapshotWithReminderCadence(snapshot, days){
  return { ...snapshot, settings:{ ...snapshot.settings, backupReminderDays:days } };
}

export function cloudSnapshotContentEqual(a, b){
  return !!a && !!b && snapshotContentEqual(
    snapshotWithReminderCadence(a, DEFAULT_BACKUP_REMINDER_DAYS),
    snapshotWithReminderCadence(b, DEFAULT_BACKUP_REMINDER_DAYS)
  );
}

export function cloudMergeBase(reference){
  return {
    app:'Tally',
    schemaVersion:SCHEMA_VERSION,
    revision:0,
    writerId:null,
    data:Object.fromEntries(LEDGER_COLLECTIONS.map(key => [key, []])),
    settings:cloneJson(reference.settings)
  };
}

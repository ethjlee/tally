import { backupContentsLabel, closeBackup, setBackupStatus, setPendingCsvBackup } from "./controls.js";
import { parseFullCsvBackup } from "./csv.js";
import { mergeConcurrentSnapshots } from "../ledger/merge.js";
import {
  buildSnapshot,
  latestIsoTimestamp,
  snapshotFromClean,
  snapshotSettings,
  validateBackupObject
} from "../ledger/snapshot.js";
import { CLIENT_ID, LEDGER_COLLECTIONS, deviceState, isDeviceClearing, ledgerState, viewState } from "../state.js";
import { applyValidatedState } from "../storage/apply-state.js";
import { saveRecoverySnapshot } from "../storage/database.js";
import { SCHEMA_VERSION } from "../../shared/ledger-contract.ts";
import {
  finishDurableWrite,
  refreshDurableState,
  schedulePersist,
  startPersistence,
  withPersistenceLock,
  writeDurableSnapshot
} from "../storage/persistence.js";
import { showConfirm } from "../ui/dialog.js";
import { pluralCount } from "../ui/dom.js";
import { renderAll } from "../ui/render.js";

async function commitBackupImport(clean, action){
  while(deviceState.persistInFlight) await deviceState.persistInFlight;
  const changedMessage = 'The ledger changed during the import. Review the latest ledger and try again.';
  const status = await startPersistence(async () => {
    const previous = buildSnapshot();
    const snapshot = action === 'merge' ? mergeImportedState(clean) : snapshotFromClean(clean);
    snapshot.revision = previous.revision + 1;
    snapshot.writerId = CLIENT_ID;
    snapshot.savedAt = new Date().toISOString();
    let validated;
    try{
      validated = validateBackupObject(snapshot, false);
    }catch(error){
      return `Could not ${action} this backup. ${error.message}`;
    }
    if(!await saveRecoverySnapshot(`before-${action}`, previous)){
      return `The ${action} stopped because Tally could not save a recovery copy.`;
    }
    let result;
    try{
      result = await withPersistenceLock(() => {
        if(ledgerState.stateRevision !== previous.revision || isDeviceClearing()) return null;
        return writeDurableSnapshot(snapshot);
      });
    }catch(error){
      console.warn(`Tally: backup ${action} could not be saved`, error);
      return `Tally could not save the ${action === 'merge' ? 'merged' : 'restored'} ledger on this device. Free some browser storage and try again.`;
    }
    if(result?.status !== 'written') return changedMessage;

    const concurrent = ledgerState.stateRevision === previous.revision ? null : buildSnapshot();
    finishDurableWrite(snapshot);
    if(concurrent){
      const merged = mergeConcurrentSnapshots(previous, concurrent, snapshot);
      applyValidatedState(validateBackupObject(merged.snapshot, false));
      schedulePersist();
    }else applyValidatedState(validated);
    renderAll();
    return '';
  });
  if(status === changedMessage) await refreshDurableState().catch(() => {});
  if(status) setBackupStatus(status, 'error');
  return !status;
}
// The pasted or chosen JSON backup, validated; null (with the reason shown) if unusable.
function readJsonBackupInput(failurePrefix){
  const raw = document.getElementById('restoreText').value.trim();
  setBackupStatus('');
  if(!raw){
    setBackupStatus('Choose a backup file or paste backup JSON first.', 'error');
    return null;
  }
  try{
    return validateBackupObject(JSON.parse(raw), false);
  }catch(e){
    setBackupStatus(`${failurePrefix}: ${e.message}`, 'error');
    return null;
  }
}
// The waiting CSV backup, parsed; null (with the reason shown) if unusable. Restore
// also discards a CSV that no longer parses; merge leaves it in place.
function readCsvBackupInput(failurePrefix, discardOnError){
  if(!viewState.pendingCsvBackupText){
    setBackupStatus('Choose a complete Tally CSV backup first.', 'error');
    return null;
  }
  try{
    return parseFullCsvBackup(viewState.pendingCsvBackupText);
  }catch(e){
    if(discardOnError) setPendingCsvBackup(null);
    setBackupStatus(`${failurePrefix}: ${e.message}`, 'error');
    return null;
  }
}
async function restoreValidatedBackup(clean, formatLabel){
  const label = formatLabel || 'backup';
  const ok = await showConfirm(
    `Replace the current ledger with this ${label} (${backupContentsLabel(clean)})? A recovery snapshot will be kept.`,
    'Restore'
  );
  if(ok && await commitBackupImport(clean, 'restore')) closeBackup();
}
export async function doRestore(){
  const clean = readJsonBackupInput('Backup not restored');
  if(clean) return restoreValidatedBackup(clean, 'JSON backup');
}
export async function doCsvRestore(){
  const clean = readCsvBackupInput('CSV backup not restored', true);
  if(clean) return restoreValidatedBackup(clean, 'CSV backup');
}
// Merge, rather than replace: union every collection by id. On an id collision the
// current copy wins, matching the concurrent-merge policy elsewhere — a merge never
// silently overwrites an item you already have, it only ADDS ones you don't.
function unionById(currentItems, importedItems){
  const map = new Map();
  for(const item of importedItems) map.set(item.id, { ...item });
  for(const item of currentItems) map.set(item.id, { ...item });
  return [...map.values()];
}
function countNewById(currentItems, importedItems){
  const ids = new Set(currentItems.map(item => item.id));
  return importedItems.reduce((sum, item) => sum + (ids.has(item.id) ? 0 : 1), 0);
}
function newImportedCompletedDays(importedDays){
  const ids = new Set(ledgerState.completedDays.map(day => day.id));
  const dates = new Set(ledgerState.completedDays.map(day => day.date));
  return importedDays.filter(day => !ids.has(day.id) && !dates.has(day.date));
}
// Completed days are matched by date as well as id: a day can only be marked once.
function mergeAddCounts(clean){
  return Object.fromEntries(LEDGER_COLLECTIONS.map(key => [key, key === 'completedDays'
    ? newImportedCompletedDays(clean.completedDays).length
    : countNewById(ledgerState[key], clean[key])]));
}
function mergeImportedState(clean){
  return {
    app:'Tally',
    schemaVersion:SCHEMA_VERSION,
    writerId:CLIENT_ID,
    data:Object.fromEntries(LEDGER_COLLECTIONS.map(key => [key, key === 'completedDays'
      ? [...newImportedCompletedDays(clean.completedDays), ...ledgerState.completedDays]
      : unionById(ledgerState[key], clean[key])])),
    // Keep current settings and carry forward the newest backup timestamp.
    settings:{
      ...snapshotSettings(ledgerState),
      lastBackupAt:latestIsoTimestamp(ledgerState.lastBackupAt, clean.lastBackupAt)
    }
  };
}
async function mergeValidatedBackup(clean, formatLabel){
  if(deviceState.unreadableLocalState){
    setBackupStatus('The current ledger could not be read. Use Restore to replace it with a known-good backup.', 'error');
    return;
  }
  const label = formatLabel || 'backup';
  const adds = mergeAddCounts(clean);
  if(Object.values(adds).every(count => count === 0)){
    setBackupStatus(`Nothing to merge — every item in that ${label} is already in your ledger.`, 'success');
    return;
  }
  const parts = [
    pluralCount(adds.travelPauses, 'travel pause'),
    pluralCount(adds.entries, 'logged entry', 'logged entries'),
    pluralCount(adds.taskSections, 'topic/bonus section'),
    pluralCount(adds.habits, 'habit'),
    pluralCount(adds.bonusTasks, 'bonus entry', 'bonus entries'),
    pluralCount(adds.dailyBonuses, 'automatic daily bonus', 'automatic daily bonuses'),
    pluralCount(adds.milestones, 'milestone'),
    pluralCount(adds.completedDays, 'completed day')
  ];
  const ok = await showConfirm(
    `Merge this ${label} into your current ledger? Adds ${parts.join(', ')}. Existing items and your current settings stay as they are, and a recovery snapshot is kept.`,
    'Merge'
  );
  if(ok && await commitBackupImport(clean, 'merge')){
    closeBackup();
    setBackupStatus('Merge complete.', 'success');
  }
}
export async function doMergeJson(){
  const clean = readJsonBackupInput('Backup not merged');
  if(clean) return mergeValidatedBackup(clean, 'JSON backup');
}
export async function doMergeCsv(){
  const clean = readCsvBackupInput('CSV backup not merged', false);
  if(clean) return mergeValidatedBackup(clean, 'CSV backup');
}

import {
  manualTaskItems,
  renumberManualOrder,
  sectionIdValue,
  sectionsForKind,
  taskItems,
  taskSectionFor,
  unsectionedLabel
} from "../ledger/tasks.js";
import { ledgerState } from "../state.js";
import { persistData } from "../storage/persistence.js";
import { renderAll } from "./render.js";
import { setReorderStatus } from "./tasks.js";

// Inserts item in front of the one with beforeId (at the end when beforeId is empty
// or not in the list) and returns the index it landed at.
function insertBeforeId(list, item, beforeId){
  let index = beforeId ? list.findIndex(other => other.id === beforeId) : list.length;
  if(index < 0) index = list.length;
  list.splice(index, 0, item);
  return index;
}
// Where an arrow, Home or End key moves list[index] within its list: { beforeId }
// names the item it goes in front of (null for the end), or null means no move.
function keyboardMoveTarget(list, index, key){
  const last = list.length - 1;
  if(key === 'ArrowUp' && index > 0) return { beforeId:list[index - 1].id };
  if(key === 'ArrowDown' && index < last) return { beforeId:list[index + 2]?.id || null };
  if(key === 'Home' && index > 0) return { beforeId:list[0].id };
  if(key === 'End' && index < last) return { beforeId:null };
  return null;
}

export function moveTaskSectionToPosition(kind, id, beforeId){
  if(!['habit','bonus'].includes(kind)) return false;
  const section = taskSectionFor(kind, id);
  if(!section) return false;
  const remaining = sectionsForKind(kind).filter(item => item.id !== id);
  const insertionIndex = insertBeforeId(remaining, section, beforeId);
  renumberManualOrder(remaining);
  persistData();
  renderAll();
  setReorderStatus(`${section.name} section moved to position ${insertionIndex + 1}.`);
  return true;
}
export function moveTaskSectionByKeyboard(kind, id, key){
  const list = sectionsForKind(kind);
  const index = list.findIndex(section => section.id === id);
  if(index < 0) return false;
  const target = keyboardMoveTarget(list, index, key);
  return target ? moveTaskSectionToPosition(kind, id, target.beforeId) : false;
}
export function moveTaskToPosition(kind, id, rawSectionId, beforeId){
  if(!['habit','bonus'].includes(kind) || ledgerState.taskSortModes[kind] !== 'manual') return false;
  const task = taskItems(kind).find(item => item.id === id);
  if(!task) return false;
  const targetSectionId = sectionIdValue(rawSectionId);
  if(targetSectionId && !taskSectionFor(kind, targetSectionId)) return false;
  const sourceSectionId = sectionIdValue(task.sectionId);
  const sourceRemaining = manualTaskItems(kind, sourceSectionId).filter(item => item.id !== id);
  const targetRemaining = sourceSectionId === targetSectionId
    ? sourceRemaining
    : manualTaskItems(kind, targetSectionId).filter(item => item.id !== id);
  const insertionIndex = insertBeforeId(targetRemaining, task, beforeId);
  task.sectionId = targetSectionId;
  renumberManualOrder(sourceRemaining);
  renumberManualOrder(targetRemaining);
  persistData();
  renderAll();
  const sectionName = taskSectionFor(kind, targetSectionId)?.name || unsectionedLabel(kind);
  setReorderStatus(`${task.name} moved to ${sectionName}, position ${insertionIndex + 1}.`);
  return true;
}
export function moveTaskByKeyboard(kind, id, key){
  const task = taskItems(kind).find(item => item.id === id);
  if(!task || ledgerState.taskSortModes[kind] !== 'manual') return false;
  const sectionId = sectionIdValue(task.sectionId);
  const list = manualTaskItems(kind, sectionId);
  const index = list.findIndex(item => item.id === id);
  if(index < 0) return false;
  if(key === 'ArrowLeft' || key === 'ArrowRight'){
    // Left/Right move the task to the end of the neighbouring section.
    const sectionIds = [null, ...sectionsForKind(kind).map(section => section.id)];
    const currentSectionIndex = sectionIds.findIndex(value => value === sectionId);
    const targetIndex = currentSectionIndex + (key === 'ArrowLeft' ? -1 : 1);
    if(targetIndex < 0 || targetIndex >= sectionIds.length) return false;
    return moveTaskToPosition(kind, id, sectionIds[targetIndex], null);
  }
  const target = keyboardMoveTarget(list, index, key);
  return target ? moveTaskToPosition(kind, id, sectionId, target.beforeId) : false;
}

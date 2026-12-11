import { moveTaskSectionToPosition, moveTaskToPosition } from "./task-order.js";
import { sectionIdValue, taskItems, taskSectionFor } from "../ledger/tasks.js";
import { ledgerState } from "../state.js";
import { persistSettings } from "../storage/persistence.js";
import { renderAll } from "./render.js";
import { taskKindLabel } from "./task-editor.js";
import { setReorderStatus } from "./tasks.js";

let taskDragState = null;
let taskSectionDragState = null;
function clearTaskDropIndicators(){
  document.querySelectorAll('.drop-before,.drop-after,.drop-target').forEach(element => {
    element.classList.remove('drop-before','drop-after','drop-target');
  });
}

// Pointer bookkeeping shared by task and section drags, which start on a handle.
function startPointerDrag(event, handle, fields){
  event.preventDefault();
  try{ handle.setPointerCapture(event.pointerId); }catch(e){}
  return {
    pointerId:event.pointerId,
    startX:event.clientX,
    startY:event.clientY,
    active:false,
    hasTarget:false,
    ghost:null,
    ...fields
  };
}
// Follows the pointer. Returns false until it has moved far enough to count as a
// drag; from then on keeps a floating label under it and clears the last drop marker.
function advancePointerDrag(state, event, source, ghostLabel){
  const distance = Math.hypot(event.clientX - state.startX, event.clientY - state.startY);
  if(!state.active && distance < 4) return false;
  if(!state.active){
    state.active = true;
    source.classList.add('drag-source');
    document.body.classList.add('task-dragging');
    const ghost = document.createElement('div');
    ghost.className = 'task-drag-ghost';
    ghost.textContent = ghostLabel();
    document.body.appendChild(ghost);
    state.ghost = ghost;
  }
  event.preventDefault();
  state.ghost.style.left = `${event.clientX}px`;
  state.ghost.style.top = `${event.clientY}px`;
  clearTaskDropIndicators();
  state.hasTarget = false;
  return true;
}
// Marks where a drop at clientY lands among candidates (top to bottom) and returns
// the id of the one it goes in front of, or null for after the last.
function markDropPosition(candidates, clientY, idOf){
  for(const candidate of candidates){
    const rect = candidate.getBoundingClientRect();
    if(clientY < rect.top + rect.height / 2){
      candidate.classList.add('drop-before');
      return idOf(candidate);
    }
  }
  if(candidates.length) candidates[candidates.length - 1].classList.add('drop-after');
  return null;
}
function autoScrollNearEdge(clientY){
  if(typeof window.scrollBy !== 'function') return;
  if(clientY < 72) window.scrollBy({ top:-10, behavior:'auto' });
  else if(clientY > window.innerHeight - 88) window.scrollBy({ top:10, behavior:'auto' });
}
function clearDragVisuals(state, source){
  source?.classList.remove('drag-source');
  state.ghost?.remove();
  clearTaskDropIndicators();
  document.body.classList.remove('task-dragging');
}
function elementUnderPointer(event){
  return document.elementFromPoint ? document.elementFromPoint(event.clientX, event.clientY) : null;
}

export function cleanupTaskDrag(){
  if(!taskDragState) return;
  clearDragVisuals(taskDragState, taskDragState.row);
  taskDragState = null;
}
export function beginTaskDrag(event, handle){
  const kind = handle.dataset.kind;
  const id = handle.dataset.id;
  if(!['habit','bonus'].includes(kind) || !id) return;
  if(ledgerState.taskSortModes[kind] !== 'manual'){
    event.preventDefault();
    ledgerState.taskSortModes[kind] = 'manual';
    persistSettings();
    renderAll();
    setReorderStatus(`${taskKindLabel(kind)} switched to Manual sorting. Drag the handle again to move this entry.`);
    return;
  }
  const row = handle.closest('[data-task-row]');
  if(!row) return;
  taskDragState = startPointerDrag(event, handle, { kind, id, row, targetSectionId:null, beforeId:null });
}
export function updateTaskDrag(event){
  const state = taskDragState;
  if(!state || event.pointerId !== state.pointerId) return;
  const ghostLabel = () => taskItems(state.kind).find(item => item.id === state.id)?.name || 'Move entry';
  if(!advancePointerDrag(state, event, state.row, ghostLabel)) return;

  const zone = elementUnderPointer(event)?.closest?.(`[data-task-drop-zone][data-kind="${state.kind}"]`);
  if(zone){
    const rows = [...zone.querySelectorAll(`[data-task-row][data-kind="${state.kind}"]`)]
      .filter(row => row.dataset.id !== state.id);
    const beforeId = markDropPosition(rows, event.clientY, row => row.dataset.id);
    if(!rows.length) zone.classList.add('drop-target');
    state.targetSectionId = sectionIdValue(zone.dataset.sectionId);
    state.beforeId = beforeId;
    state.hasTarget = true;
  }
  autoScrollNearEdge(event.clientY);
}
export function finishTaskDrag(event){
  const state = taskDragState;
  if(!state || event.pointerId !== state.pointerId) return;
  const shouldMove = state.active && state.hasTarget;
  const { kind, id, targetSectionId, beforeId } = state;
  cleanupTaskDrag();
  if(shouldMove) moveTaskToPosition(kind, id, targetSectionId, beforeId);
}
export function cleanupTaskSectionDrag(){
  if(!taskSectionDragState) return;
  clearDragVisuals(taskSectionDragState, taskSectionDragState.group);
  taskSectionDragState = null;
}
export function beginTaskSectionDrag(event, handle){
  const kind = handle.dataset.kind;
  const id = handle.dataset.id;
  const section = taskSectionFor(kind, id);
  const group = handle.closest('[data-task-group]');
  if(!section || !group) return;
  taskSectionDragState = startPointerDrag(event, handle, { kind, id, group, beforeId:null });
}
export function updateTaskSectionDrag(event){
  const state = taskSectionDragState;
  if(!state || event.pointerId !== state.pointerId) return;
  const ghostLabel = () => taskSectionFor(state.kind, state.id)?.name || 'Move section';
  if(!advancePointerDrag(state, event, state.group, ghostLabel)) return;

  const underPointer = elementUnderPointer(event);
  const listRoot = document.getElementById(state.kind === 'habit' ? 'habitList' : 'bonusList');
  if(underPointer && listRoot?.contains(underPointer)){
    const groups = [...listRoot.querySelectorAll(`[data-task-group][data-kind="${state.kind}"][data-custom-section="true"]`)]
      .filter(group => group.dataset.sectionId !== state.id);
    state.beforeId = markDropPosition(groups, event.clientY, group => group.dataset.sectionId);
    state.hasTarget = true;
  }
  autoScrollNearEdge(event.clientY);
}
export function finishTaskSectionDrag(event){
  const state = taskSectionDragState;
  if(!state || event.pointerId !== state.pointerId) return;
  const shouldMove = state.active && state.hasTarget;
  const { kind, id, beforeId } = state;
  cleanupTaskSectionDrag();
  if(shouldMove) moveTaskSectionToPosition(kind, id, beforeId);
}

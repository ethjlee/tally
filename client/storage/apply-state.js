import { setTravelPauses } from "../ledger/days.js";
import { recomputeAllHabitStreaks } from "../ledger/streaks.js";
import { updateLedgerDay } from "../lifecycle.js";
import { LEDGER_COLLECTIONS, LEDGER_SETTINGS, ledgerState } from "../state.js";

// Travel pauses also rebuild the merged index that date lookups use.
export function setLedgerCollection(key, items){
  if(key === 'travelPauses') setTravelPauses(items);
  else ledgerState[key] = items;
}

export function applyValidatedState(clean){
  for(const key of LEDGER_COLLECTIONS) setLedgerCollection(key, clean[key]);
  for(const key of LEDGER_SETTINGS) ledgerState[key] = clean[key];
  ledgerState.taskSortModes = { ...clean.taskSortModes };
  ledgerState.stateRevision = clean.revision || 0;
  updateLedgerDay();
  recomputeAllHabitStreaks();
}

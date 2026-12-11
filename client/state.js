import { ledgerDateKeyForHour } from "./ledger/calendar.js";
import { uid } from "./ledger/id.js";

export const DEFAULT_DAILY_BASE = 100;
export const DEFAULT_SUCCESS_THRESHOLD = 80;
export const DEFAULT_DAY_START_HOUR = 7;
export const DEFAULT_HISTORY_RANGE_DAYS = 14;
// History chart ranges: a number of days, or the whole history.
export const HISTORY_RANGES = [7, 14, 30, 90, 'all'];
export const DEFAULT_BACKUP_REMINDER_DAYS = 7;
export function defaultTaskSortModes(){
  return { habit:'manual', bonus:'manual' };
}
export const CLIENT_ID = uid();

// Nothing may change the ledger while this device signs out, here or in another tab.
export function isDeviceClearing(){
  return deviceState.clearingDevice || deviceState.peerClearingDevice;
}

// Snapshot order of ledgerState's record lists and settings. Comparisons
// serialize snapshots, so code that builds one keeps this key order.
export const LEDGER_COLLECTIONS = [
  'taskSections', 'habits', 'bonusTasks', 'dailyBonuses',
  'milestones', 'travelPauses', 'completedDays', 'entries'
];
export const LEDGER_SETTINGS = [
  'dailyBase', 'successThreshold', 'dayStartHour', 'trackingStartDate',
  'lastBackupAt', 'historyRangeDays', 'backupReminderDays', 'taskSortModes'
];

export const ledgerState = {
  habits: [],
  bonusTasks: [],
  dailyBonuses: [],
  taskSections: [],
  entries: [],
  milestones: [],
  travelPauses: [],
  completedDays: [],
  dailyBase: DEFAULT_DAILY_BASE,
  successThreshold: DEFAULT_SUCCESS_THRESHOLD,
  dayStartHour: DEFAULT_DAY_START_HOUR,
  trackingStartDate: ledgerDateKeyForHour(DEFAULT_DAY_START_HOUR),
  historyRangeDays: DEFAULT_HISTORY_RANGE_DAYS,
  lastBackupAt: null,
  backupReminderDays: DEFAULT_BACKUP_REMINDER_DAYS,
  taskSortModes: defaultTaskSortModes(),
  stateRevision: 0,
};

export const deviceState = {
  storageAvailable: true,
  storageMode: 'memory',
  tallyDb: null,
  durableRevision: 0,
  durableBaseSnapshot: null,
  clearingDevice: false,
  peerClearingDevice: false,
  unreadableLocalState: false,
  startupBlocked: false,
  startupNeedsConnection: false,
  startupInFlight: null,
  appReady: false,
  canUseLocalStorage: false,
  migratedV7Revision: null,
  pendingV7MigrationBase: null,
  persistInFlight: null,
  persistDirty: false,
  persistFailed: false,
  syncChannel: null,
  stickyStorageWarning: false,
};

export const cloudState = {
  cloudEnabled: false,
  cloudBaseSnapshot: null,
  cloudSyncInFlight: null,
  cloudRefreshRequested: false,
  cloudRollback: null,
  cloudRollbackResolving: false,
  cloudSyncTimer: null,
  cloudUsername: '',
  cloudLastSyncedAt: null,
  cloudStatusMode: 'checking',
  cloudStatusMessage: 'Checking your private account…',
  lastCloudRefreshAt: 0,
};

export const viewState = {
  activeView: 'today',
  todayViewDate: null,
  selectedDayKey: null,
  selectedHistoryDate: null,
  historyEnd: null,
  historyRange: null,
  historyStreak: null,
  pendingCsvBackupText: null,
  editingPause: null,
  reminderDismissedThisSession: false,
};

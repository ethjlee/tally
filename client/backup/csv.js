import { isInStatsWindow, pauseOn } from "../ledger/days.js";
import { allActivityEntries } from "../ledger/scoring.js";
import { SAFE_ID, buildExport, validIsoTimestamp, validateBackupObject } from "../ledger/snapshot.js";
import { MAX_MANUAL_ORDER } from "../../shared/ledger-contract.ts";
import { HISTORY_RANGES } from "../state.js";
import { MAX_BACKUP_BYTES } from "../storage/keys.js";

function csvCell(value, protectFormula){
  let text = String(value == null ? '' : value);
  if(protectFormula && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

const FULL_CSV_BACKUP_VERSION = '8';
const FULL_CSV_V1_HEADERS = [
  'format_version','record_type','revision','writer_id','id','name_json','type',
  'points','streak','last_date','ledger_date','timestamp_ms','habit_id','bonus_id',
  'daily_base','success_threshold','day_start_hour','tracking_start_date',
  'history_range_days','last_backup_at','exported_at'
];
const FULL_CSV_V2_HEADERS = [...FULL_CSV_V1_HEADERS, 'threshold_days', 'description_json'];
const FULL_CSV_V3_HEADERS = [...FULL_CSV_V2_HEADERS, 'backup_reminder_days'];
const FULL_CSV_V4_HEADERS = [
  ...FULL_CSV_V3_HEADERS,
  'good_sort_mode','bad_sort_mode','bonus_sort_mode','manual_order'
];
const FULL_CSV_V5_HEADERS = [...FULL_CSV_V4_HEADERS, 'section_id'];
const FULL_CSV_HEADERS = [...FULL_CSV_V5_HEADERS, 'habit_sort_mode'];
// Each header layout and the format version that introduced it. Versions 6–8
// share the current layout, so their meta row names the exact version.
const FULL_CSV_LAYOUTS = [
  [FULL_CSV_HEADERS, 6],
  [FULL_CSV_V5_HEADERS, 5],
  [FULL_CSV_V4_HEADERS, 4],
  [FULL_CSV_V3_HEADERS, 3],
  [FULL_CSV_V2_HEADERS, 2],
  [FULL_CSV_V1_HEADERS, 1]
];
function fullCsvRow(values){
  return FULL_CSV_HEADERS.map(header => values[header] == null ? '' : values[header]);
}
export function buildFullCsvBackup(){
  const snapshot = buildExport();
  const rows = [
    fullCsvRow({
      format_version:FULL_CSV_BACKUP_VERSION,
      record_type:'meta',
      revision:snapshot.revision,
      writer_id:snapshot.writerId,
      exported_at:snapshot.exportedAt
    }),
    fullCsvRow({
      record_type:'settings',
      daily_base:snapshot.settings.dailyBase,
      success_threshold:snapshot.settings.successThreshold,
      day_start_hour:snapshot.settings.dayStartHour,
      tracking_start_date:snapshot.settings.trackingStartDate,
      history_range_days:snapshot.settings.historyRangeDays,
      last_backup_at:snapshot.settings.lastBackupAt || '',
      backup_reminder_days:snapshot.settings.backupReminderDays,
      good_sort_mode:snapshot.settings.taskSortModes.habit,
      bad_sort_mode:snapshot.settings.taskSortModes.habit,
      bonus_sort_mode:snapshot.settings.taskSortModes.bonus,
      habit_sort_mode:snapshot.settings.taskSortModes.habit
    }),
    ...snapshot.data.taskSections.map(section => fullCsvRow({
      record_type:'task_section',
      id:section.id,
      name_json:JSON.stringify(section.name),
      type:section.kind,
      manual_order:section.order
    })),
    ...snapshot.data.habits.map(habit => fullCsvRow({
      record_type:'habit',
      id:habit.id,
      name_json:JSON.stringify(habit.name),
      type:habit.type,
      points:habit.points,
      streak:habit.streak,
      last_date:habit.lastDate || '',
      manual_order:habit.order,
      section_id:habit.sectionId || ''
    })),
    ...snapshot.data.bonusTasks.map(bonus => fullCsvRow({
      record_type:'bonus',
      id:bonus.id,
      name_json:JSON.stringify(bonus.name),
      points:bonus.points,
      manual_order:bonus.order,
      section_id:bonus.sectionId || ''
    })),
    ...snapshot.data.dailyBonuses.map(bonus => fullCsvRow({
      record_type:'daily_bonus',
      id:bonus.id,
      name_json:JSON.stringify(bonus.name),
      points:bonus.points,
      description_json:JSON.stringify(bonus.description || '')
    })),
    ...snapshot.data.milestones.map(milestone => fullCsvRow({
      record_type:'milestone',
      id:milestone.id,
      name_json:JSON.stringify(milestone.name),
      points:milestone.points,
      threshold_days:milestone.days,
      description_json:JSON.stringify(milestone.description || '')
    })),
    ...snapshot.data.travelPauses.map(pause => fullCsvRow({
      record_type:'travel_pause', id:pause.id, ledger_date:pause.start, last_date:pause.end
    })),
    ...snapshot.data.completedDays.map(day => fullCsvRow({
      record_type:'completed_day',
      id:day.id,
      ledger_date:day.date,
      timestamp_ms:day.ts
    })),
    ...snapshot.data.entries.map(entry => fullCsvRow({
      record_type:'entry',
      id:entry.id,
      name_json:JSON.stringify(entry.name),
      type:entry.type,
      points:entry.points,
      ledger_date:entry.date,
      timestamp_ms:entry.ts,
      habit_id:entry.habitId || '',
      bonus_id:entry.bonusId || ''
    }))
  ];
  const text = '\uFEFF' + [FULL_CSV_HEADERS, ...rows]
    .map(row => row.map(value => csvCell(value, false)).join(','))
    .join('\r\n') + '\r\n';
  return { text, exportedAt:snapshot.exportedAt };
}
function parseCsvRows(raw){
  if(typeof raw !== 'string') throw new Error('The CSV backup must be text.');
  if(raw.length > MAX_BACKUP_BYTES) throw new Error('The CSV backup is too large.');
  const text = raw.charCodeAt(0) === 0xFEFF ? raw.slice(1) : raw;
  if(!text) throw new Error('The CSV backup is empty.');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let quoteClosed = false;
  const finishField = () => {
    row.push(field);
    field = '';
    quoteClosed = false;
  };
  const finishRow = () => {
    finishField();
    rows.push(row);
    row = [];
  };
  for(let i = 0; i < text.length; i++){
    const char = text[i];
    if(inQuotes){
      if(char === '"'){
        if(text[i + 1] === '"'){
          field += '"';
          i++;
        }else{
          inQuotes = false;
          quoteClosed = true;
        }
      }else{
        field += char;
      }
      continue;
    }
    if(quoteClosed){
      if(char === ','){
        finishField();
      }else if(char === '\n'){
        finishRow();
      }else if(char === '\r'){
        if(text[i + 1] === '\n') i++;
        finishRow();
      }else{
        throw new Error('The CSV backup has characters after a closing quote.');
      }
      continue;
    }
    if(char === '"'){
      if(field) throw new Error('The CSV backup has a quote inside an unquoted field.');
      inQuotes = true;
    }else if(char === ','){
      finishField();
    }else if(char === '\n'){
      finishRow();
    }else if(char === '\r'){
      if(text[i + 1] === '\n') i++;
      finishRow();
    }else{
      field += char;
    }
  }
  if(inQuotes) throw new Error('The CSV backup has an unclosed quoted field.');
  if(quoteClosed || field || row.length) finishRow();
  // Editors often leave extra newlines at the end of a file. Those read as
  // empty rows, which carry nothing, so they are dropped here.
  while(rows.length && rows[rows.length - 1].length === 1 && rows[rows.length - 1][0] === '') rows.pop();
  return rows;
}
function csvBackupInteger(value, label, min, max){
  if(!/^-?(0|[1-9]\d*)$/.test(value)) throw new Error(`${label} must be a whole number.`);
  const number = Number(value);
  if(!Number.isSafeInteger(number) || number < min || number > max) throw new Error(`${label} is out of range.`);
  return number;
}
function csvBackupName(value, rowNumber){
  let name;
  try{ name = JSON.parse(value); }
  catch(e){ throw new Error(`Row ${rowNumber} has an invalid encoded name.`); }
  if(typeof name !== 'string') throw new Error(`Row ${rowNumber} has an invalid encoded name.`);
  return name;
}
function assertCsvFields(record, allowed, rowNumber, headers = FULL_CSV_HEADERS){
  for(const header of headers){
    if(!allowed.includes(header) && record[header] !== ''){
      throw new Error(`Row ${rowNumber} has unexpected data in ${header}.`);
    }
  }
}
export function parseFullCsvBackup(raw){
  const rows = parseCsvRows(raw);
  if(rows.length < 3) throw new Error('The CSV backup is missing required rows.');
  const matchesHeaders = headers =>
    rows[0].length === headers.length && headers.every((header, index) => rows[0][index] === header);
  const layout = FULL_CSV_LAYOUTS.find(([headers]) => matchesHeaders(headers));
  if(!layout){
    throw new Error('This is not a recognized Tally CSV backup.');
  }
  const [headers, layoutVersion] = layout;
  const records = rows.slice(1).map((values, index) => {
    const rowNumber = index + 2;
    if(values.every(value => value === '')) throw new Error(`Row ${rowNumber} is blank.`);
    if(values.length !== headers.length) throw new Error(`Row ${rowNumber} has the wrong number of columns.`);
    return {
      rowNumber,
      values:Object.fromEntries(headers.map((header, column) => [header, values[column]]))
    };
  });
  const metaRows = records.filter(record => record.values.record_type === 'meta');
  const settingsRows = records.filter(record => record.values.record_type === 'settings');
  if(metaRows.length !== 1) throw new Error('The CSV backup must contain exactly one meta row.');
  if(settingsRows.length !== 1) throw new Error('The CSV backup must contain exactly one settings row.');

  const meta = metaRows[0];
  assertCsvFields(meta.values, ['format_version','record_type','revision','writer_id','exported_at'], meta.rowNumber, headers);
  const expectedVersion = headers === FULL_CSV_HEADERS
    ? (['6','7'].includes(meta.values.format_version) ? meta.values.format_version : FULL_CSV_BACKUP_VERSION)
    : String(layoutVersion);
  if(meta.values.format_version !== expectedVersion){
    throw new Error(`CSV backup version ${meta.values.format_version || '(missing)'} is not supported.`);
  }
  const formatVersion = Number(expectedVersion);
  const exportedAt = validIsoTimestamp(meta.values.exported_at);
  if(!exportedAt) throw new Error('The CSV backup has an invalid export date.');
  if(meta.values.writer_id && !SAFE_ID.test(meta.values.writer_id)) throw new Error('The CSV backup has an invalid writer ID.');
  const revision = csvBackupInteger(meta.values.revision, 'CSV revision', 0, Number.MAX_SAFE_INTEGER);

  const settingsRow = settingsRows[0];
  const settings = settingsRow.values;
  assertCsvFields(settings, [
    'record_type','daily_base','success_threshold','day_start_hour',
    'tracking_start_date','history_range_days','last_backup_at',
    'backup_reminder_days','good_sort_mode','bad_sort_mode','bonus_sort_mode','habit_sort_mode'
  ], settingsRow.rowNumber, headers);
  if(settings.last_backup_at && !validIsoTimestamp(settings.last_backup_at)){
    throw new Error('The CSV backup has an invalid previous backup date.');
  }
  const historyRange = settings.history_range_days === 'all'
    ? 'all'
    : csvBackupInteger(settings.history_range_days, 'History range', 1, 100000);
  if(!HISTORY_RANGES.includes(historyRange)) throw new Error('The CSV backup has an unsupported history range.');

  const habits = [];
  const bonusTasks = [];
  const restoredDailyBonuses = [];
  const restoredTaskSections = [];
  const restoredMilestones = [];
  const restoredPauses = [];
  const restoredCompletedDays = [];
  const restoredEntries = [];
  for(const record of records){
    const value = record.values;
    const row = record.rowNumber;
    const name = (field = 'name_json') => csvBackupName(value[field], row);
    const integer = (field, label, min, max) => csvBackupInteger(value[field], `Row ${row} ${label}`, min, max);
    const unsupported = () => new Error(`Row ${row} has an unsupported record type.`);
    const allowFields = allowed => assertCsvFields(value, ['record_type', ...allowed], row, headers);
    if(value.record_type === 'meta' || value.record_type === 'settings') continue;
    if(value.record_type === 'task_section'){
      if(formatVersion < 5) throw unsupported();
      allowFields(['id','name_json','type','manual_order']);
      restoredTaskSections.push({
        id:value.id,
        name:name(),
        kind:value.type,
        order:integer('manual_order', 'manual order', 0, MAX_MANUAL_ORDER)
      });
    }else if(value.record_type === 'habit'){
      allowFields(['id','name_json','type','points','streak','last_date','manual_order','section_id']);
      const habit = {
        id:value.id,
        name:name(),
        type:value.type,
        points:integer('points', 'points', 1, 999),
        streak:integer('streak', 'streak', 0, 100000),
        lastDate:value.last_date || null
      };
      if(formatVersion >= 4) habit.order = integer('manual_order', 'manual order', 0, MAX_MANUAL_ORDER);
      if(formatVersion >= 5) habit.sectionId = value.section_id || null;
      habits.push(habit);
    }else if(value.record_type === 'bonus'){
      allowFields(['id','name_json','points','manual_order','section_id']);
      const bonus = {
        id:value.id,
        name:name(),
        points:integer('points', 'points', 1, 999)
      };
      if(formatVersion >= 4) bonus.order = integer('manual_order', 'manual order', 0, MAX_MANUAL_ORDER);
      if(formatVersion >= 5) bonus.sectionId = value.section_id || null;
      bonusTasks.push(bonus);
    }else if(value.record_type === 'entry'){
      allowFields(['id','name_json','type','points','ledger_date','timestamp_ms','habit_id','bonus_id']);
      const entry = {
        id:value.id,
        name:name(),
        type:value.type,
        points:integer('points', 'points', -9999, 9999),
        date:value.ledger_date,
        ts:integer('timestamp_ms', 'timestamp', 0, 8640000000000000)
      };
      if(value.habit_id) entry.habitId = value.habit_id;
      if(value.bonus_id) entry.bonusId = value.bonus_id;
      restoredEntries.push(entry);
    }else if(value.record_type === 'travel_pause' && formatVersion >= 8){
      allowFields(['id','ledger_date','last_date']);
      restoredPauses.push({ id:value.id, start:value.ledger_date, end:value.last_date || null });
    }else if(value.record_type === 'daily_bonus'){
      if(formatVersion < 7) throw unsupported();
      allowFields(['id','name_json','points','description_json']);
      restoredDailyBonuses.push({
        id:value.id,
        name:name(),
        points:integer('points', 'points', 1, 9999),
        description:name('description_json')
      });
    }else if(value.record_type === 'milestone'){
      if(formatVersion < 2) throw unsupported();
      allowFields(['id','name_json','points','threshold_days','description_json']);
      restoredMilestones.push({
        id:value.id,
        name:name(),
        days:integer('threshold_days', 'successful day', 1, 100000),
        points:integer('points', 'points', 1, 9999),
        description:name('description_json')
      });
    }else if(value.record_type === 'completed_day'){
      if(formatVersion < 2) throw unsupported();
      allowFields(['id','ledger_date','timestamp_ms']);
      restoredCompletedDays.push({
        id:value.id,
        date:value.ledger_date,
        ts:integer('timestamp_ms', 'timestamp', 0, 8640000000000000)
      });
    }else{
      throw unsupported();
    }
  }
  return validateBackupObject({
    app:'Tally',
    schemaVersion:formatVersion,
    revision,
    writerId:meta.values.writer_id || null,
    exportedAt,
    data:{
      taskSections:restoredTaskSections,
      habits,
      bonusTasks,
      dailyBonuses:restoredDailyBonuses,
      milestones:restoredMilestones,
      travelPauses:restoredPauses,
      completedDays:restoredCompletedDays,
      entries:restoredEntries
    },
    settings:{
      dailyBase:csvBackupInteger(settings.daily_base, 'Daily base', 0, 9999),
      successThreshold:csvBackupInteger(settings.success_threshold, 'Success threshold', 0, 9999),
      dayStartHour:csvBackupInteger(settings.day_start_hour, 'Day start hour', 0, 23),
      trackingStartDate:settings.tracking_start_date,
      historyRangeDays:historyRange,
      lastBackupAt:settings.last_backup_at || null,
      // Version 1/2 CSV files predate this column. Default legacy imports to Off
      // rather than unexpectedly enabling reminders that the file could not express.
      backupReminderDays:formatVersion >= 3
        ? csvBackupInteger(settings.backup_reminder_days, 'Backup reminder cadence', 0, 366)
        : 0,
      taskSortModes:formatVersion >= 6
        ? {
            habit:settings.habit_sort_mode,
            bonus:settings.bonus_sort_mode
          }
        : (formatVersion >= 4
          ? {
            good:settings.good_sort_mode,
            bad:settings.bad_sort_mode,
            bonus:settings.bonus_sort_mode
          }
          : { good:'manual', bad:'manual', bonus:'manual' })
    }
  }, false);
}
export function buildActivityCsv(){
  const headers = ['ledger_date','logged_at','name','type','points','included_in_statistics','source','entry_id','habit_id','bonus_id','milestone_id','daily_bonus_id'];
  const rows = allActivityEntries()
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date) || a.ts - b.ts || a.id.localeCompare(b.id))
    .map(entry => [
      entry.date,
      new Date(entry.ts).toISOString(),
      entry.name,
      entry.type,
      Number(entry.points) || 0,
      isInStatsWindow(entry.date) && !pauseOn(entry.date) ? 'true' : 'false',
      entry.dailyBonusId ? 'automatic_daily_bonus' : (entry.derived ? 'automatic_milestone' : 'manual'),
      entry.id,
      entry.habitId || '',
      entry.bonusId || '',
      entry.milestoneId || '',
      entry.dailyBonusId || ''
    ]);
  return '\uFEFF' + [headers, ...rows]
    .map(row => row.map((value, index) => csvCell(value, index === 2)).join(','))
    .join('\r\n') + '\r\n';
}

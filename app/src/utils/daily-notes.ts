import Taro from '@tarojs/taro';

export interface DailyNote {
  tags: string[];
  note: string;
}

export const DAILY_NOTE_TAGS = ['聚餐偏咸', '生理期', '熬夜', '饮酒', '状态不错'] as const;

const NOTES_KEY = 'bodyos.daily.notes.v1';
const METRICS_KEY = 'bodyos.record.body.metrics.v1';

export interface RecordBodyPrefs {
  showBodyFat: boolean;
}

const DEFAULT_PREFS: RecordBodyPrefs = { showBodyFat: false };

function readAllNotes(): Record<string, DailyNote> {
  try {
    const raw = Taro.getStorageSync(NOTES_KEY);
    return raw && typeof raw === 'object' ? (raw as Record<string, DailyNote>) : {};
  } catch {
    return {};
  }
}

export function loadDailyNote(date: string): DailyNote {
  const hit = readAllNotes()[date];
  if (!hit) return { tags: [], note: '' };
  return {
    tags: Array.isArray(hit.tags) ? hit.tags : [],
    note: typeof hit.note === 'string' ? hit.note : ''
  };
}

export function loadAllDailyNotes(): Record<string, DailyNote> {
  return readAllNotes();
}

export function saveDailyNote(date: string, next: DailyNote): void {
  const all = readAllNotes();
  if (!next.tags.length && !next.note.trim()) {
    delete all[date];
  } else {
    all[date] = { tags: next.tags, note: next.note.trim().slice(0, 80) };
  }
  try {
    Taro.setStorageSync(NOTES_KEY, all);
  } catch {
    /* 容错不阻断主流程 */
  }
}

export function loadRecordBodyPrefs(): RecordBodyPrefs {
  try {
    const raw = Taro.getStorageSync(METRICS_KEY);
    if (raw && typeof raw === 'object') {
      return { showBodyFat: Boolean((raw as Partial<RecordBodyPrefs>).showBodyFat) };
    }
  } catch { /* ignore */ }
  return DEFAULT_PREFS;
}

export function saveRecordBodyPrefs(prefs: RecordBodyPrefs): void {
  try {
    Taro.setStorageSync(METRICS_KEY, prefs);
  } catch { /* ignore */ }
}

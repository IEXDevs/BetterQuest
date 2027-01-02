import { featurePreferences, type AssignmentProgress, type AssignmentSnapshot, type Bookmark, type EmailReminderMode, type FeatureName, type LocalState, type StudyRecord, type SyncedPreferences, type ThemePreference } from '../shared/models';
import { emailAddress, emailReminderMode, isAssignmentProgress, isBookmark, isSnapshot, isStudyRecord, isSyncedPreferences, object, themePreference, timestamp } from '../shared/validation';

/** Keep in sync with `COURSE_EFFECTS` in features/courses/effects.ts — listed
 *  here so the background worker never imports the CSS-heavy effects module. */
const COURSE_EFFECT_NAMES = new Set([
  'ether', 'pixel', 'micro-slats', 'ghost-fibres', 'crt-warp',
  'scanner', 'light-fall', 'ferrofluid', 'line-waves', 'radar', 'magic-rings',
  'floating-lines', 'grid-scan', 'gradient-blinds', 'iridescence', 'letter-glitch', 'strands',
]);

import { localDateString, reconcileStreak, updateStreakData, type StreakContext } from '../features/streak/streak-service';
import { completedProgressIds } from '../features/assignments/progress';

export type Command =
  | { kind: 'state:read' }
  | { kind: 'assignments:cache'; snapshot: AssignmentSnapshot }
  | { kind: 'assignments:refresh'; requestedAt: string }
  | { kind: 'assignment:completion:set'; assignmentId: string; completed: boolean }
  | { kind: 'assignment:progress:set'; progress: AssignmentProgress }
  | { kind: 'email-reminders:set'; email: string; mode: EmailReminderMode }
  | { kind: 'email-reminders:skip' }
  | { kind: 'preferences:apply-synced'; preferences: SyncedPreferences }
  | { kind: 'bookmarks:put'; bookmark: Bookmark }
  | { kind: 'bookmarks:remove'; questionId: string }
  | { kind: 'theme:set'; preference: ThemePreference }
  | { kind: 'feature:set'; feature: FeatureName; enabled: boolean }
  | { kind: 'course-effect:set'; artKey: string; effect: string }
  | { kind: 'study:save'; record: StudyRecord }
  | { kind: 'streak:record'; date?: string };

export function isCommand(value: unknown): value is Command {
  if (!object(value)) return false;
  try {
  switch (value.kind) {
    case 'state:read': return true;
    case 'assignments:cache': return isSnapshot(value.snapshot);
    case 'assignments:refresh': return timestamp(value.requestedAt);
    case 'assignment:completion:set': return typeof value.assignmentId === 'string' && value.assignmentId.length > 0 && value.assignmentId.length <= 6000 && typeof value.completed === 'boolean';
    case 'assignment:progress:set': return isAssignmentProgress(value.progress);
    case 'email-reminders:set': return (value.email === '' || emailAddress(value.email)) && emailReminderMode(value.mode);
    case 'email-reminders:skip': return true;
    case 'preferences:apply-synced': return isSyncedPreferences(value.preferences);
    case 'bookmarks:put': return isBookmark(value.bookmark);
    case 'bookmarks:remove': return typeof value.questionId === 'string' && value.questionId.length <= 8000;
    case 'theme:set': return themePreference(value.preference);
    case 'feature:set': return (value.feature === 'assignments' || value.feature === 'bookmarks' || value.feature === 'animations' || value.feature === 'celebrations' || value.feature === 'whimsy') && typeof value.enabled === 'boolean';
    case 'course-effect:set': return typeof value.artKey === 'string' && value.artKey.length > 0 && value.artKey.length <= 200 && typeof value.effect === 'string' && COURSE_EFFECT_NAMES.has(value.effect);
    case 'study:save': return isStudyRecord(value.record);
    case 'streak:record': return value.date === undefined || (typeof value.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.date));
    default: return false;
  }
  } catch { return false; }
}

function merge<T extends { id: string }>(existing: T[], incoming: T[]): T[] {
  const result = new Map(existing.map(item => [item.id, item]));
  incoming.forEach(item => result.set(item.id, item));
  return [...result.values()];
}

function streakContext(state: LocalState): StreakContext {
  return {
    assignments: state.cache.assignments,
    completionOverrides: { ...completedProgressIds(state.progress), ...state.completionOverrides },
  };
}

function newReminderToken(): string {
  const cryptoObject = (globalThis as { crypto?: Crypto }).crypto;
  if (cryptoObject?.randomUUID) return cryptoObject.randomUUID();
  const bytes = new Uint8Array(16);
  cryptoObject?.getRandomValues?.(bytes);
  return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export function applyCommand(state: LocalState, command: Command): LocalState {
  if (!isCommand(command)) throw new Error('Invalid BetterQuest command.');
  const next = structuredClone(state);
  switch (command.kind) {
    case 'state:read': break;
    case 'streak:record': {
      next.streak = updateStreakData(next.streak, command.date, streakContext(next));
      break;
    }
    case 'assignments:cache': {
      const snapshot = command.snapshot;
      const previous = next.cache.pages.find(page => page.sourceUrl === snapshot.sourceUrl);
      // A late asynchronous response must not regress a newer page snapshot.
      if (previous && Date.parse(previous.observedAt) > Date.parse(snapshot.observedAt)) break;
      const newer = next.cache.pages.filter(page => Date.parse(page.observedAt) > Date.parse(snapshot.observedAt));
      next.cache.courses = merge(next.cache.courses, snapshot.courses.filter(course => !newer.some(page => page.courseIds.includes(course.id))));
      next.cache.assignments = merge(next.cache.assignments, snapshot.assignments.filter(assignment => !newer.some(page => page.assignmentIds.includes(assignment.id))));
      next.cache.pages = [...next.cache.pages.filter(page => page.sourceUrl !== snapshot.sourceUrl), {
        sourceUrl: snapshot.sourceUrl, observedAt: snapshot.observedAt,
        courseIds: snapshot.courses.map(c => c.id), assignmentIds: snapshot.assignments.map(a => a.id),
        ...(snapshot.scannedCourseIds === undefined ? {} : { scannedCourseIds: snapshot.scannedCourseIds }),
      }];
      const hasActiveProgress = snapshot.assignments.some(a => {
        const prev = state.cache.assignments.find(p => p.id === a.id);
        if (!prev) return false;
        if (a.completion === 'completed' && prev.completion !== 'completed') return true;
        if (a.grade?.percent !== null && a.grade?.percent !== undefined && a.grade.percent > (prev.grade?.percent ?? 0)) return true;
        return false;
      });
      if (hasActiveProgress) {
        next.streak = updateStreakData(next.streak, localDateString(), streakContext(next));
      }
      next.streak = reconcileStreak(next.streak, localDateString(), streakContext(next));
      break;
    }
    case 'assignments:refresh': next.cache.refreshRequestedAt = command.requestedAt; break;
    case 'assignment:completion:set': {
      const overrides = { ...(next.completionOverrides || {}) };
      if (command.completed) overrides[command.assignmentId] = true;
      else delete overrides[command.assignmentId];
      next.completionOverrides = overrides;
      next.streak = reconcileStreak(next.streak, localDateString(), streakContext(next));
      break;
    }
    case 'assignment:progress:set': {
      const progress = command.progress;
      const previous = next.progress?.[progress.assignmentId];
      // A late read must not regress a newer snapshot, mirroring assignments:cache.
      if (previous && Date.parse(previous.observedAt) > Date.parse(progress.observedAt)) break;
      next.progress = { ...(next.progress || {}), [progress.assignmentId]: progress };
      next.streak = reconcileStreak(next.streak, localDateString(), streakContext(next));
      break;
    }
    case 'email-reminders:set': {
      if (!command.email) {
        // Turning reminders off is a decision: the setup prompt stops asking.
        next.preferences = { ...next.preferences, emailRemindersSkipped: true };
        delete next.preferences.emailReminders;
      } else {
        const existing = next.preferences.emailReminders;
        // Keep the same credential while the address is unchanged, so changing
        // the schedule choice does not invalidate a confirmed subscription.
        const token = existing && existing.email === command.email ? existing.token : newReminderToken();
        const preferences = { ...next.preferences, emailReminders: { email: command.email, mode: command.mode, token } };
        delete preferences.emailRemindersSkipped;
        next.preferences = preferences;
      }
      break;
    }
    case 'email-reminders:skip': {
      next.preferences = { ...next.preferences, emailRemindersSkipped: true };
      delete next.preferences.emailReminders;
      break;
    }
    case 'preferences:apply-synced': {
      // Server copy wins field by field for the fields it carries; anything
      // absent stays as this device has it. Tokens and markers move verbatim
      // so every device shares one reminder subscription.
      const synced = command.preferences;
      const preferences = { ...next.preferences };
      if (synced.theme !== undefined) preferences.theme = synced.theme;
      if (synced.features !== undefined) preferences.features = { ...featurePreferences(next.preferences), ...synced.features };
      if ('emailReminders' in synced) {
        if (synced.emailReminders) preferences.emailReminders = synced.emailReminders;
        else delete preferences.emailReminders;
      }
      if ('emailRemindersSkipped' in synced) {
        if (synced.emailRemindersSkipped) preferences.emailRemindersSkipped = true;
        else delete preferences.emailRemindersSkipped;
      }
      next.preferences = preferences;
      break;
    }
    case 'bookmarks:put': {
      const old = next.bookmarks.find(bookmark => bookmark.id === command.bookmark.id);
      next.bookmarks = merge(next.bookmarks, [{ ...command.bookmark, createdAt: old?.createdAt || command.bookmark.createdAt }]);
      break;
    }
    case 'bookmarks:remove': next.bookmarks = next.bookmarks.filter(bookmark => bookmark.id !== command.questionId); break;
    case 'theme:set': next.preferences.theme = command.preference; break;
    case 'feature:set': next.preferences.features = { ...featurePreferences(next.preferences), [command.feature]: command.enabled }; break;
    case 'course-effect:set': {
      const effects = { ...(next.preferences.courseEffects || {}) };
      effects[command.artKey] = command.effect;
      // Cap growth so a long-lived install cannot unbounded-grow this map.
      const keys = Object.keys(effects);
      if (keys.length > 200) {
        for (const key of keys.slice(0, keys.length - 200)) delete effects[key];
      }
      next.preferences.courseEffects = effects;
      break;
    }
    case 'study:save': next.study = [...next.study.filter(record => record.assignment.id !== command.record.assignment.id), command.record]; break;
  }
  return next;
}

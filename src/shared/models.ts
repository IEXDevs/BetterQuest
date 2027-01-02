export type CourseId = string;
export type AssignmentId = string;
export type QuestionId = string;
export type ThemePreference = 'light' | 'dark' | 'system';
export type FeatureName = 'assignments' | 'bookmarks' | 'animations' | 'celebrations' | 'whimsy';
export interface FeaturePreferences { assignments?: boolean; bookmarks?: boolean; animations?: boolean; celebrations?: boolean; whimsy?: boolean }
/** Per-course backdrop picks keyed by course art key (code#unique). */
export type CourseEffectPreferences = Record<string, string>;
export type EmailReminderMode = 'due-soon' | 'daily';

export interface EmailReminderPreferences {
  email: string;
  /** 'due-soon' (default) emails once when homework is due within 24 hours;
   *  'daily' emails a digest of all pending homework once a day. */
  mode: EmailReminderMode;
  /** Opaque per-install credential for syncing the pending list and unsubscribing. */
  token: string;
}

export interface Preferences { theme: ThemePreference; features?: FeaturePreferences; courseEffects?: CourseEffectPreferences; emailReminders?: EmailReminderPreferences; /** The setup prompt was answered with "no email reminders". */
  emailRemindersSkipped?: boolean }

/** True once the reminder setup has been decided one way or the other, so the
 *  per-load setup prompt stops asking. */
export function emailReminderSetupComplete(preferences?: Preferences | null): boolean {
  return Boolean(preferences?.emailReminders || preferences?.emailRemindersSkipped);
}

/** The slice of preferences synced to the signed-in EasyAccess account.
 *  Session tokens are never part of this — they stay on the device. */
export interface SyncedPreferences {
  theme?: ThemePreference;
  features?: FeaturePreferences;
  emailReminders?: EmailReminderPreferences | null;
  emailRemindersSkipped?: boolean;
}

export function syncedPreferencesFrom(preferences: Preferences): SyncedPreferences {
  return {
    theme: preferences.theme,
    ...(preferences.features ? { features: { ...preferences.features } } : {}),
    ...(preferences.emailReminders ? { emailReminders: { ...preferences.emailReminders } } : {}),
    ...(preferences.emailRemindersSkipped ? { emailRemindersSkipped: true } : {}),
  };
}

/** One response row remembered from a full read: stable ID and attempts only, never an answer value. */
export interface AssignmentProgressQuestion {
  id: string;
  number: number;
  answered: boolean;
  attempts: number;
}

export interface AssignmentProgress {
  assignmentId: AssignmentId;
  questions: AssignmentProgressQuestion[];
  observedAt: string;
}
export function featurePreferences(preferences?: Preferences | null): { assignments: boolean; bookmarks: boolean; animations: boolean; celebrations: boolean; whimsy: boolean } {
  const current = preferences?.features;
  return { assignments: current?.assignments ?? true, bookmarks: current?.bookmarks ?? true, animations: current?.animations ?? true, celebrations: current?.celebrations ?? true, whimsy: current?.whimsy ?? false };
}
export type CompletionStatus = 'unknown' | 'not-started' | 'not-completed' | 'in-progress' | 'completed';

export interface Course {
  id: CourseId;
  sourceId: string;
  title: string;
  url: string;
}

export interface Deadline {
  /** ISO timestamp only when actually determined; original label is retained. */
  iso: string | null;
  label: string | null;
  timeZone: string | null;
}

export interface Assignment {
  id: AssignmentId;
  sourceId: string;
  courseId: CourseId;
  title: string;
  url: string;
  deadline: Deadline;
  completion: CompletionStatus;
  kind: 'homework' | 'assessment' | 'unknown';
  /** Explicit adapter evidence of historical homework, not guessed from a score. */
  historical: boolean | null;
  /** Optional additions preserve compatibility with existing cached records. */
  grade?: { percent: number | null; label: string | null };
  start?: Deadline;
  group?: { id: string; label: string | null };
  completionLabel?: string | null;
}

export interface AvailableMaterial {
  availability: 'unknown' | 'available' | 'unavailable';
  url: string | null;
}

export interface Question {
  id: QuestionId;
  sourceId: string;
  courseId: CourseId;
  assignmentId: AssignmentId;
  number: string | null;
  url: string;
  /** A verified native anchor; null means navigate to the assignment only. */
  anchor: string | null;
  prompt: {
    status: 'not-extracted' | 'extracted' | 'unavailable';
    text: string | null;
    format: 'plain-text';
    reason: string | null;
  };
  /** Availability/source metadata only. No submitted responses or solution text. */
  answer: AvailableMaterial;
  solution: AvailableMaterial;
}

export interface AssignmentSnapshot {
  sourceUrl: string;
  observedAt: string;
  courses: Course[];
  assignments: Assignment[];
  /** Evidence of recognized table observations, not an account-wide sync claim. */
  scannedCourseIds?: CourseId[];
}

export interface CachedPage {
  sourceUrl: string;
  observedAt: string;
  courseIds: CourseId[];
  assignmentIds: AssignmentId[];
  scannedCourseIds?: CourseId[];
}

export interface Bookmark {
  id: QuestionId;
  course: Course;
  assignment: Assignment;
  question: Question;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface StudyRecord {
  course: Course;
  assignment: Assignment;
  questions: Question[];
  sourceUrl: string;
  collectedAt: string;
}

export interface StreakData {
  current: number;
  longest: number;
  lastActiveDate: string | null;
  activeDates: string[];
  freezesAvailable?: number;
  frozenDates?: string[];
  startDate?: string | null;
  brokenDates?: string[];
  /** How many 5-day rewards have already been granted for this streak. */
  freezeMilestonesAwarded?: number;
}

export interface LocalState {
  schemaVersion: 1;
  cache: { courses: Course[]; assignments: Assignment[]; pages: CachedPage[]; refreshRequestedAt: string | null };
  /** User-owned corrections; observed Quest status remains unchanged in the cache. */
  completionOverrides?: Partial<Record<AssignmentId, true>>;
  /** Last trustworthy per-question answered read per assignment. Lets later loads
   *  (and the tracker/email list) know when every question is answered without
   *  re-reading the whole homework page. */
  progress?: Partial<Record<AssignmentId, AssignmentProgress>>;
  bookmarks: Bookmark[];
  study: StudyRecord[];
  preferences: Preferences;
  streak?: StreakData;
}

export interface StudyExport {
  schema: 'betterquest.study.v1';
  exportedAt: string;
  courses: Course[];
  assignments: Assignment[];
  questions: Question[];
  sources: { courseId: CourseId; assignmentId: AssignmentId; url: string; collectedAt: string }[];
  collection: { records: number; extractedPrompts: number; unextractedPrompts: number };
}

export type Extraction<T> =
  | { status: 'ready'; value: T }
  | { status: 'unsupported' | 'unavailable'; reason: string };

export function emptyState(): LocalState {
  return {
    schemaVersion: 1,
    cache: { courses: [], assignments: [], pages: [], refreshRequestedAt: null },
    completionOverrides: {}, bookmarks: [], study: [], preferences: { theme: 'system' },
    streak: { current: 0, longest: 0, lastActiveDate: null, activeDates: [], freezesAvailable: 0, frozenDates: [], startDate: null },
  };
}

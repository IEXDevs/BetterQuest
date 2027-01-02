import type { AssignmentProgress } from '../../shared/models';

export interface ProgressRow {
  id: string;
  number: number;
  answered: boolean;
  attempts: number;
}

/** Build the stored snapshot from one trustworthy full read of a homework table.
 *  Keeps stable row IDs, question numbers, answered flags, and attempt counts —
 *  never answer values. Duplicate row IDs keep their first occurrence. */
export function progressFromRows(assignmentId: string, rows: ProgressRow[], observedAt: string): AssignmentProgress {
  const seen = new Set<string>();
  const questions: AssignmentProgress['questions'] = [];
  for (const row of rows) {
    if (!row.id || seen.has(row.id)) continue;
    seen.add(row.id);
    questions.push({ id: row.id, number: row.number, answered: row.answered, attempts: row.attempts });
  }
  return { assignmentId, questions, observedAt };
}

export function progressIsComplete(progress?: AssignmentProgress | null): boolean {
  return Boolean(progress && progress.questions.length > 0 && progress.questions.every(q => q.answered));
}

export function progressAnsweredNumbers(progress?: AssignmentProgress | null): number[] {
  if (!progress) return [];
  return progress.questions.filter(q => q.answered).map(q => q.number);
}

/**
 * Cheap-load trust check. Quest's virtualized table only renders a window of
 * rows on a fresh load, so the rows that *are* rendered must agree exactly
 * with the stored snapshot: every rendered ID is known, and its answered flag
 * and attempt count still match. Any disagreement (or no rendered rows to
 * check against) means the snapshot cannot be trusted and a full read is due.
 */
export function liveRowsMatchStored(progress: AssignmentProgress | null | undefined, live: ProgressRow[]): boolean {
  if (!progress || !live.length) return false;
  const stored = new Map(progress.questions.map(q => [q.id, q]));
  for (const row of live) {
    const known = stored.get(row.id);
    if (!known) return false;
    if (known.answered !== row.answered || known.attempts !== row.attempts) return false;
  }
  return true;
}

/** IDs whose stored snapshot shows every question answered. */
export function completedProgressIds(progress?: Partial<Record<string, AssignmentProgress>> | null): Record<string, true> {
  const result: Record<string, true> = {};
  for (const [id, snapshot] of Object.entries(progress ?? {})) {
    if (progressIsComplete(snapshot)) result[id] = true;
  }
  return result;
}

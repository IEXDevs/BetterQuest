import type { LocalState } from '../../shared/models';
import { BETTERQUEST_SITE_ORIGIN } from '../../shared/site';
import type { CalendarSyncItem } from '../../../worker/calendar';
import { assignmentIsCompleted } from '../assignments/view-model';

/** Every cached assignment becomes a calendar item. Completed work (Quest
 *  status, manual marks, and fully answered stored progress) is marked done
 *  worker-side so the calendar shows the whole picture. */
export function calendarItemsFromState(state: LocalState): CalendarSyncItem[] {
  const courses = new Map(state.cache.courses.map(course => [course.id, course.title]));
  return state.cache.assignments.map(assignment => ({
    id: assignment.id,
    title: assignment.title,
    courseTitle: courses.get(assignment.courseId) || '',
    deadlineIso: assignment.deadline.iso,
    timeZone: assignment.deadline.timeZone,
    completed: assignmentIsCompleted(assignment, state.completionOverrides, state.progress),
    url: assignment.url,
  }));
}

export interface CalendarSyncResult {
  ok: boolean;
  notConnected?: boolean;
  reconnectRequired?: boolean;
}

let chain: Promise<unknown> = Promise.resolve();

/** Push the full desired event set; the Worker diffs against what it created. */
export function pushGoogleCalendar(state: LocalState, accessToken: string | null, fetchFn: typeof fetch = fetch): Promise<CalendarSyncResult> {
  const run = async (): Promise<CalendarSyncResult> => {
    if (!accessToken) return { ok: false };
    try {
      const response = await fetchFn(`${BETTERQUEST_SITE_ORIGIN}/__calendar/sync`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ items: calendarItemsFromState(state) }),
        signal: AbortSignal.timeout(30_000),
      });
      const payload = await response.json().catch(() => ({})) as { ok?: unknown; error?: unknown };
      if (response.ok && payload.ok === true) return { ok: true };
      if (payload.error === 'not_connected') return { ok: false, notConnected: true };
      if (payload.error === 'reconnect_required') return { ok: false, reconnectRequired: true };
      return { ok: false };
    } catch {
      return { ok: false };
    }
  };
  const job = chain.then(run, run);
  chain = job.then(() => undefined, () => undefined);
  return job.catch(() => ({ ok: false }));
}

import type { LocalState } from '../../shared/models';
import { assignmentIsCompleted } from '../assignments/view-model';

export interface PendingEmailItem {
  id: string;
  title: string;
  courseTitle: string;
  deadlineIso: string | null;
  deadlineLabel: string | null;
  url: string;
}

export const MAX_PENDING_EMAIL_ITEMS = 100;

/** Pending homework for an email reminder: known-incomplete work only, soonest
 *  deadline first. Completed-by-Quest, manually completed, and fully answered
 *  (stored progress) assignments are excluded; unknown status is not evidence
 *  of pending work and never produces an email. */
export function pendingEmailItems(state: LocalState): PendingEmailItem[] {
  const courses = new Map(state.cache.courses.map(course => [course.id, course.title]));
  return state.cache.assignments
    .filter(assignment => assignment.completion !== 'unknown' && !assignmentIsCompleted(assignment, state.completionOverrides, state.progress))
    .map(assignment => ({
      id: assignment.id,
      title: assignment.title,
      courseTitle: courses.get(assignment.courseId) || '',
      deadlineIso: assignment.deadline.iso,
      deadlineLabel: assignment.deadline.label,
      url: assignment.url,
    }))
    .sort((a, b) => {
      const aTime = a.deadlineIso ? Date.parse(a.deadlineIso) : Infinity;
      const bTime = b.deadlineIso ? Date.parse(b.deadlineIso) : Infinity;
      return (Number.isNaN(aTime - bTime) ? 0 : aTime - bTime) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
    })
    .slice(0, MAX_PENDING_EMAIL_ITEMS);
}

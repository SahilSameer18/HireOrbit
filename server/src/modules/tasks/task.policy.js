import { localDateAt } from '../../utils/timezone.js';

/** Classify actual deadlines independently of snoozed reminder times. */
export function taskBucket(task, now) {
  const today = localDateAt(now, task.timezone);

  if (task.dueDate) {
    const day = new Date(task.dueDate).toISOString().slice(0, 10);

    if (day < today) {
      return 'overdue';
    }

    return day === today ? 'due' : 'upcoming';
  }

  const instant = task.dueAt || task.remindAt;

  if (!instant) {
    return 'unscheduled';
  }

  if (new Date(instant) < now) {
    return 'overdue';
  }

  return localDateAt(instant, task.timezone) === today ? 'due' : 'upcoming';
}

/** Warn when snoozing would move a reminder beyond the known deadline, preserving date precision. */
export function snoozesPastDue(task, remindAt) {
  if (task.dueAt) {
    return new Date(remindAt) > new Date(task.dueAt);
  }

  if (task.dueDate) {
    return localDateAt(remindAt, task.timezone) > new Date(task.dueDate).toISOString().slice(0, 10);
  }

  return false;
}

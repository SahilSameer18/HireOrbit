import assert from 'node:assert/strict';
import test from 'node:test';

import { cursorCondition, pageResult } from '../src/shared/pagination.js';
import { taskBucket, snoozesPastDue } from '../src/modules/tasks/task.policy.js';

test('Today uses local calendar days for date-only deadlines, including across UTC midnight', () => {
  const now = new Date('2026-12-13T20:00:00Z'); // December 14 in Kolkata; still December 13 in Los Angeles.
  const task = { dueDate: new Date('2026-12-14T00:00:00Z'), timezone: 'Asia/Kolkata' };

  assert.equal(taskBucket(task, now), 'due');
  assert.equal(taskBucket({ ...task, timezone: 'America/Los_Angeles' }, now), 'upcoming');
  assert.equal(taskBucket({ ...task, dueDate: new Date('2026-12-13T00:00:00Z') }, now), 'overdue');
});

test('snoozed reminders never hide an overdue actual deadline and warnings preserve date precision', () => {
  const now = new Date('2026-12-13T12:00:00Z');
  const task = {
    dueAt: new Date('2026-12-13T11:00:00Z'),
    remindAt: new Date('2026-12-20T12:00:00Z'),
    timezone: 'Asia/Kolkata',
  };

  assert.equal(taskBucket(task, now), 'overdue');
  assert.equal(snoozesPastDue(task, task.remindAt), true);
  assert.equal(snoozesPastDue({ dueDate: '2026-12-14', timezone: 'Asia/Kolkata' }, '2026-12-14T15:00:00Z'), false);
  assert.equal(snoozesPastDue({ dueDate: '2026-12-14', timezone: 'Asia/Kolkata' }, '2026-12-14T20:00:00Z'), true);
  assert.equal(taskBucket({ timezone: 'UTC' }, now), 'unscheduled');
});

test('pagination cursors encode immutable positions and reject malformed input', () => {
  const rows = [
    { id: 'b', createdAt: new Date('2026-12-13T12:00:00Z') },
    { id: 'a', createdAt: new Date('2026-12-13T12:00:00Z') },
  ];
  const page = pageResult(rows, 1);

  assert.equal(page.items.length, 1);
  assert.deepEqual(cursorCondition(page.nextCursor), {
    OR: [
      { createdAt: { lt: rows[0].createdAt } },
      { createdAt: rows[0].createdAt, id: { lt: 'b' } },
    ],
  });
  assert.throws(() => cursorCondition('not valid!'), { code: 'VALIDATION_ERROR' });
  assert.throws(() => cursorCondition(Buffer.from('{"userId":"other"}').toString('base64url')), { code: 'VALIDATION_ERROR' });
});

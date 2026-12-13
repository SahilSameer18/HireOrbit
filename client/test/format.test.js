import assert from 'node:assert/strict';
import test from 'node:test';
import { dateLabel, localDateTime, safeUrl, taskTimeLabel } from '../src/features/shared/format.js';

test('date-only deadlines retain their calendar day across timezone extremes', () => {
  assert.equal(dateLabel('2026-12-14', 'America/Los_Angeles', true), 'Dec 14, 2026');
  assert.equal(dateLabel('2026-12-14', 'Pacific/Kiritimati', true), 'Dec 14, 2026');
  assert.equal(dateLabel(null), 'Not scheduled');
});

test('datetime fields retain seconds and round-trip to the original instant', () => {
  const instant = new Date('2026-12-14T10:34:47Z');
  const local = localDateTime(instant);
  assert.equal(local.length, 19);
  assert.equal(new Date(local).getTime(), instant.getTime());
});

test('agenda time rails respect the task timezone and keep date-only deadlines untimed', () => {
  assert.equal(taskTimeLabel({ dueAt: '2026-12-14T10:00:00Z', timezone: 'Asia/Kolkata' }), '15:30');
  assert.equal(
    taskTimeLabel({ dueAt: '2026-12-14T10:00:00Z', timezone: 'America/Los_Angeles' }),
    '02:00',
  );
  assert.equal(taskTimeLabel({ dueDate: '2026-12-14', timezone: 'Pacific/Kiritimati' }), 'All day');
  assert.equal(taskTimeLabel({ remindAt: '2026-12-14T10:00:00Z' }), '—');
  assert.equal(taskTimeLabel({}), '—');
});

test('job links reject scripts and embedded credentials', () => {
  assert.equal(safeUrl('javascript:alert(1)'), null);
  assert.equal(safeUrl('https://user:pass@example.com'), null);
  assert.equal(safeUrl('/relative'), null);
  assert.equal(safeUrl('https://example.com/jobs/42'), 'https://example.com/jobs/42');
});

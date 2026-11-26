import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  atTimeOnDay,
  dayOptions,
  formatHm,
  formatPlanWhen,
  isPlanPast,
  newTripPlan,
  parseHm,
  planBrief,
  planReturnBy,
  planShareText,
  sortTripPlans,
  startOfDay,
} from './tripPlanModel.ts';

// Thursday 26 November 2026, 10:00 local time.
const NOW = new Date(2026, 10, 26, 10, 0).getTime();
const at = (day: number, h: number, m = 0) => new Date(2026, 10, day, h, m).getTime();

describe('trip plan', () => {
  it('reads the ways people type a time', () => {
    assert.deepEqual(parseHm('9'), { h: 9, m: 0 });
    assert.deepEqual(parseHm('9:30'), { h: 9, m: 30 });
    assert.deepEqual(parseHm('09.30'), { h: 9, m: 30 });
    assert.deepEqual(parseHm('0930'), { h: 9, m: 30 });
    assert.deepEqual(parseHm(' 16 45 '), { h: 16, m: 45 });
    assert.equal(parseHm('25:00'), null);
    assert.equal(parseHm('9:75'), null);
    assert.equal(parseHm('soon'), null);
    assert.equal(parseHm(''), null);
  });

  it('puts a clock time on a day', () => {
    assert.equal(atTimeOnDay(at(28, 15), '09:00'), at(28, 9));
    assert.equal(formatHm(at(28, 9, 5)), '09:05');
    assert.equal(atTimeOnDay(at(28, 15), 'nope'), null);
  });

  it('offers the next days by name', () => {
    const days = dayOptions(NOW, 4);
    assert.deepEqual(
      days.map((d) => d.label),
      ['Today', 'Tomorrow', 'Sat 28 Nov', 'Sun 29 Nov']
    );
    assert.equal(days[0].day, startOfDay(NOW));
    // Crosses a month end without skipping or repeating a day.
    const later = dayOptions(NOW, 7).map((d) => d.label);
    assert.deepEqual(later.slice(4), ['Mon 30 Nov', 'Tue 1 Dec', 'Wed 2 Dec']);
  });

  it('describes when a plan is', () => {
    assert.equal(formatPlanWhen(null, NOW), 'No date yet');
    assert.equal(formatPlanWhen(at(26, 14), NOW), 'Today, 14:00');
    assert.equal(formatPlanWhen(at(28, 9), NOW), 'Sat 28 Nov, 09:00');
  });

  it('works out the return time, rolling past midnight when needed', () => {
    const plan = newTripPlan(NOW, { startAt: at(28, 9), returnByHm: '16:30' });
    assert.equal(planReturnBy(plan, NOW), at(28, 16, 30));
    const late = newTripPlan(NOW, { startAt: at(28, 18), returnByHm: '01:00' });
    assert.equal(planReturnBy(late, NOW), at(29, 1));
    assert.equal(planReturnBy(newTripPlan(NOW), NOW), null);
  });

  it('sorts upcoming first, then undated, then past', () => {
    const sat = newTripPlan(NOW, { id: 'sat', startAt: at(28, 9) });
    const today = newTripPlan(NOW, { id: 'today', startAt: at(26, 14) });
    const undated = newTripPlan(NOW, { id: 'undated' });
    const lastWeek = newTripPlan(NOW, { id: 'old', startAt: at(19, 9) });
    const older = newTripPlan(NOW, { id: 'older', startAt: at(12, 9) });
    assert.deepEqual(
      sortTripPlans([older, undated, sat, lastWeek, today], NOW).map((p) => p.id),
      ['today', 'sat', 'undated', 'old', 'older']
    );
    assert.equal(isPlanPast(lastWeek, NOW), true);
    // Earlier today is not "past": the group may still be setting off.
    assert.equal(isPlanPast(newTripPlan(NOW, { startAt: at(26, 8) }), NOW), false);
  });

  it('turns a plan into the live trip brief', () => {
    const plan = newTripPlan(NOW, {
      startAt: at(28, 9),
      meetPlace: 'Wasdale Head car park',
      notes: 'Turn back if cloud is below Lingmell.',
      returnByHm: '16:30',
      emergencyContactName: ' Sam ',
      emergencyContactPhone: '07700 900123',
    });
    assert.deepEqual(planBrief(plan, NOW), {
      briefNotes: 'Meet: Wasdale Head car park\nTurn back if cloud is below Lingmell.',
      meetAt: at(28, 9),
      returnBy: at(28, 16, 30),
      emergencyContactName: 'Sam',
      emergencyContactPhone: '07700 900123',
    });
    assert.deepEqual(planBrief(newTripPlan(NOW), NOW), {
      briefNotes: null,
      meetAt: null,
      returnBy: null,
      emergencyContactName: null,
      emergencyContactPhone: null,
    });
    // The server rejects notes over 500 characters.
    const long = newTripPlan(NOW, { notes: 'x'.repeat(900) });
    assert.equal(planBrief(long, NOW).briefNotes?.length, 500);
  });

  it('writes a message for the group', () => {
    const plan = newTripPlan(NOW, {
      name: 'Scafell Pike',
      startAt: at(28, 9),
      meetPlace: 'Wasdale Head car park',
      returnByHm: '16:30',
      notes: 'Bring a head torch.',
    });
    const text = planShareText(
      plan,
      { name: 'Brown Tongue', distanceM: 14200, ascentM: 950, minutes: 331 },
      NOW,
      'Trailmates'
    );
    assert.equal(
      text,
      [
        'Scafell Pike — Sat 28 Nov',
        'Meet 09:00 at Wasdale Head car park',
        'Route: Brown Tongue — 14.2 km, 950 m of ascent, about 5 h 30 min walking',
        'Back by 16:30',
        '',
        'Bring a head torch.',
        '',
        "We'll use Trailmates to keep track of each other on the hill. Install it beforehand and I'll send the join code when we set off.",
      ].join('\n')
    );
    // Bare plan: still a usable message.
    const bare = planShareText(newTripPlan(NOW), null, NOW, 'Trailmates');
    assert.ok(bare.startsWith('Walk\n'));
  });
});

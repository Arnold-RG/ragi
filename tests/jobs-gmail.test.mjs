import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, matchReplies, mergeOverlays, normCompany } from '../scripts/jobs-gmail-lib.mjs';

// Synthetic rows and messages only.
const apps = [
  { company: 'Example Company A', role: 'Cloud Support Engineer', applied: '2026-11-01', status: 'applied', updated: '2026-11-01' },
  { company: 'Example Company B Sp. z o.o.', role: 'Linux Administrator', applied: '2026-11-02', status: 'applied', updated: '2026-11-02' },
  { company: 'Example Company B Sp. z o.o.', role: 'DevOps Engineer', applied: '2026-11-03', status: 'applied', updated: '2026-11-03' },
  { company: 'Example Company C', role: 'IT Support', applied: '2026-11-04', status: 'rejected', updated: '2026-11-20' },
  { company: 'Example Company D', role: 'SRE', applied: '2026-11-05', status: 'interview', updated: '2026-11-10' },
];
const msg = (id, from, subject, snippet, date = '2026-11-25T10:00:00Z') => ({ id, account: 'job', from, subject, snippet, date });

test('classify recognises each reply type and ignores acknowledgements', () => {
  assert.equal(classify('Unfortunately we will not be moving forward'), 'rejected');
  assert.equal(classify('We would like to invite you to an interview'), 'interview');
  assert.equal(classify('Please complete the online assessment on HackerRank'), 'assessment');
  assert.equal(classify('We are pleased to offer you the position. Offer letter attached'), 'offer');
  assert.equal(classify('The position has been filled'), 'closed');
  assert.equal(classify('Pracodawca wyświetlił Twoją aplikację'), 'in_review');
  assert.equal(classify('Niestety tym razem nie zdecydowaliśmy się'), 'rejected');
  assert.equal(classify('Thank you for applying to Example Company A'), 'ack');
  assert.equal(classify('Weekly digest'), null);
  assert.equal(normCompany('Example Company B Sp. z o.o.'), 'example company b');
});

test('a rejection updates the right row, with a generic label and no e-mail text', () => {
  const o = matchReplies([msg('1', 'Example Company A Talent <jobs@example-a.test>', 'Your application', 'Unfortunately, we decided to move forward with other candidates. Contact jane@example-a.test')], apps);
  assert.equal(o.updates.length, 1);
  assert.deepEqual(o.updates[0], { match: { company: 'Example Company A', role: 'Cloud Support Engineer' }, status: 'rejected', updated: '2026-11-25', source: 'email' });
  assert.equal(o.events[0].text, 'Rejection email');
  assert.doesNotMatch(JSON.stringify(o), /jane@|other candidates|example-a\.test/);
});

test('role words pick between two rows at one company; a tie goes to review', () => {
  const pick = matchReplies([msg('2', 'Example Company B <hr@b.test>', 'Linux Administrator: interview invitation', 'We would like to schedule an interview')], apps);
  assert.equal(pick.updates[0].match.role, 'Linux Administrator');
  assert.equal(pick.updates[0].status, 'interview');
  assert.equal(pick.stages[0].stage, 'interview');
  const tie = matchReplies([msg('3', 'Example Company B <hr@b.test>', 'Your application', 'Unfortunately we will not proceed')], apps);
  assert.equal(tie.updates.length, 0);
  assert.equal(tie.review.length, 1);
});

test('never downgrades, ignores replies older than the tracker, skips alerts and replies before applying', () => {
  const o = matchReplies([
    msg('4', 'Example Company D <hr@d.test>', 'Application viewed', 'Recruiter reviewed your application', '2026-11-12T00:00:00Z'),
    msg('5', 'Example Company C <hr@c.test>', 'Invitation', 'We invite you to an interview', '2026-11-15T00:00:00Z'),
    msg('6', 'Job alert <alerts@board.test>', 'Job alert: Example Company A', 'Unfortunately this job is gone'),
    msg('7', 'Example Company A <hr@a.test>', 'Update', 'Unfortunately not', '2026-10-01T00:00:00Z'),
  ], apps);
  assert.equal(o.updates.length, 0);
});

test('the same message twice and merged overlays stay de-duplicated', () => {
  const m = msg('8', 'Example Company A <hr@a.test>', 'Next steps', 'Please complete the coding challenge on Codility');
  const o = matchReplies([m, m], apps);
  assert.equal(o.events.length, 1);
  assert.equal(o.updates[0].status, 'assessment');
  const merged = mergeOverlays([o, o]);
  assert.equal(merged.events.length, 1);
});

test('a short company name in the text matches only when it is unambiguous', () => {
  const rows = [...apps, { company: 'Sample Trans Holding', role: 'IT Support Specialist', applied: '2026-11-02', status: 'applied', updated: '2026-11-02' }];
  const o = matchReplies([msg('9', 'Board status <noreply@board.test>', 'IT Support Specialist: status', 'Pracodawca Sample zmienił status. Niestety zdecydował, że nie podejmie współpracy')], rows);
  assert.equal(o.updates[0]?.match.company, 'Sample Trans Holding');
  const amb = matchReplies([msg('10', 'x <x@x.test>', 'Example news', 'Unfortunately')], apps);
  assert.equal(amb.updates.length, 0);
});

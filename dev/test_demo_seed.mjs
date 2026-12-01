// Demo-mode data: the bundled rubric copy and the seeded example study.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { missingRequired } from '../web/js/rubric.js';
import { RUBRIC_DRAFT } from '../web/js/demo/rubric_draft.js';
import { FakeSupabase } from '../web/js/demo/fake_supabase.js';
import { seedDemo, DEMO_REPORTS } from '../web/js/demo/seed.js';

const root = new URL('..', import.meta.url);

test('demo rubric copy matches examples/rubric_draft.json', () => {
  const example = JSON.parse(readFileSync(new URL('examples/rubric_draft.json', root), 'utf8'));
  assert.deepEqual(RUBRIC_DRAFT, example);
});

test('demo seed is consistent', () => {
  const sb = new FakeSupabase();
  seedDemo(sb);
  const { db } = sb;
  assert.equal(db.reports.length, DEMO_REPORTS.length);
  for (const r of db.reports) {
    assert.equal(db.assignments.filter((a) => a.report_id === r.id).length, 2, `${r.external_id} has 2 reviewers`);
  }
  for (const a of db.assignments) {
    const src = db.report_sources.find((s) => s.report_id === a.report_id);
    const p = db.profiles.find((x) => x.id === a.reviewer_id);
    assert.notEqual(p.email, src.author_email, 'author never reviews own report');
    assert.equal(p.role, 'reviewer');
  }
  const def = db.rubrics[0].definition;
  const sub = db.assignments.filter((a) => a.status === 'submitted');
  assert.ok(sub.length >= 3, 'some submitted reviews');
  for (const a of sub) assert.deepEqual(missingRequired(def, a.answers), [], 'submitted demo answers are complete');
  assert.ok(db.assignments.some((a) => a.status === 'in_progress'));
  assert.ok(db.assignments.some((a) => a.status === 'assigned'));
  for (const c of db.comments) {
    const a = db.assignments.find((x) => x.id === c.assignment_id);
    const rep = db.reports.find((r) => r.id === a.report_id);
    assert.ok(rep.body_md.includes(c.quote), 'comment quotes real report text');
  }
  assert.equal(sb.session, null);
});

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

test('demo seed has real cases, writing tasks, and a working writing flow', () => {
  const sb = new FakeSupabase();
  seedDemo(sb);
  const { db } = sb;
  assert.equal(db.writing_cases.length, 3);
  assert.equal(db.writing_tasks.length, 2);
  assert.ok(db.reports.every((r) => /^nhanes_\d+_[0-9a-f]{6}$/.test(r.external_id)));
  assert.ok(db.comments.length >= 2, 'reviewers flagged real problems');
  const titles = [...db.reports, ...db.writing_cases].map((x) => x.title);
  assert.equal(new Set(titles).size, titles.length, 'one neutral title per case');

  const task = db.writing_tasks[0];
  const writer = db.profiles.find((p) => p.id === task.writer_id);
  sb.session = { user: { id: writer.id, email: writer.email } };
  const c = db.writing_cases.find((x) => x.id === task.case_id);
  assert.throws(() => sb.rpc_submit_writing({ p_task: task.id }), /too short|template/);
  sb.rpc_save_writing({ p_task: task.id, p_body: c.template_md, p_add_seconds: 5 });
  assert.throws(() => sb.rpc_submit_writing({ p_task: task.id }), /empty template/);
  sb.rpc_save_writing({ p_task: task.id, p_body: `${c.template_md}\nCut back on salted crackers and canned soup; keep the fruit you eat now. `.repeat(3), p_add_seconds: 60 });
  const rid = sb.rpc_submit_writing({ p_task: task.id });
  const rep = db.reports.find((r) => r.id === rid);
  const src = db.report_sources.find((s) => s.report_id === rid);
  assert.equal(rep.title, c.title);
  assert.equal(rep.case_md, c.case_md);
  assert.match(rep.external_id, /^nhanes_\d+_[0-9a-f]{6}$/);
  assert.equal(src.source_type, 'dietitian');
  assert.equal(src.author_email, writer.email);
  sb.rpc_auto_assign({ p_rubric_id: db.rubrics[0].id, p_per_report: 2, p_batch: null });
  const revs = db.assignments.filter((a) => a.report_id === rid).map((a) => a.reviewer_id);
  assert.equal(revs.length, 2);
  assert.ok(!revs.includes(writer.id), 'writer never reviews own report');
  sb.rpc_reopen_writing({ p_task: task.id });
  assert.equal(task.status, 'in_progress');
  assert.ok(!db.reports.some((r) => r.id === rid), 'reopen withdraws the report');
  assert.ok(!db.assignments.some((a) => a.report_id === rid), 'and its unstarted reviews');
});

test('writing assignment: a patient stays with one writer, only chosen writers get tasks', () => {
  const sb = new FakeSupabase();
  const w = ['a', 'b', 'c', 'd'].map((x) => sb.addUser(`${x}@t.org`, 'pw').id);
  for (let p = 1; p <= 6; p += 1) {
    for (const d of [1, 2]) sb.insertRow('writing_cases', { external_id: `NO-${p}_d${d}`, title: 't', case_md: 'c', case_group: `NO-${p}`, batch: 'pilot' });
  }
  const n = sb.rpc_auto_assign_writing({ p_per_case: 1, p_batch: 'pilot', p_writers: w.slice(0, 3) });
  assert.equal(n, 12);
  const { db } = sb;
  const writerOf = (ext) => db.writing_tasks.find((t) => t.case_id === db.writing_cases.find((c) => c.external_id === ext).id).writer_id;
  for (let p = 1; p <= 6; p += 1) assert.equal(writerOf(`NO-${p}_d1`), writerOf(`NO-${p}_d2`), `patient ${p} has one writer`);
  const loads = w.map((id) => db.writing_tasks.filter((t) => t.writer_id === id).length);
  assert.deepEqual(loads, [4, 4, 4, 0]);
});

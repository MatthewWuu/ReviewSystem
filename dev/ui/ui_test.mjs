// Drives the real page code in jsdom against FakeSupabase: sign-in, my reviews,
// a full review (answer, comment on a passage, save, submit), and every admin tab.
// Run via dev/run_js_tests.sh, which first copies web/js into dev/ui/build/js
// with lib.js swapped for local copies of the libraries.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { FakeSupabase } from './build/js/demo/fake_supabase.js';

const ROOT = new URL('../../', import.meta.url);
const html = readFileSync(new URL('web/index.html', ROOT), 'utf8').replace(/<script[^>]*><\/script>/g, '');
const dom = new JSDOM(html, { url: 'https://example.org/nutrireview/', pretendToBeVisual: true });
const { window } = dom;

// Globals the page modules expect from a browser.
const toasts = [];
const downloads = [];
Object.assign(globalThis, {
  window, document: window.document, location: window.location, navigator: window.navigator,
  Node: window.Node, NodeFilter: window.NodeFilter, HTMLElement: window.HTMLElement,
  HashChangeEvent: window.HashChangeEvent, Event: window.Event,
  confirm: () => { throw new Error('window.confirm must not be used'); },
  prompt: () => { throw new Error('window.prompt must not be used'); },
  alert: () => {},
});
window.HTMLElement.prototype.scrollIntoView = function scrollIntoView() {};
window.Range.prototype.getBoundingClientRect = () => ({ top: 0, bottom: 10, left: 0, right: 10 });
URL.createObjectURL = (blob) => { downloads.push(blob); return 'blob:fake'; };
URL.revokeObjectURL = () => {};
const vc = dom.virtualConsole;
vc.removeAllListeners('jsdomError');
vc.on('jsdomError', (e) => { if (!/navigation/i.test(e.message)) console.error('jsdom:', e.message); });
window.NUTRIREVIEW_CONFIG = { supabaseUrl: 'https://test.supabase.co', supabaseAnonKey: 'anon', studyName: 'Test Study' };

// ------------------------------------------------------------------ fixtures
const sb = new FakeSupabase();
globalThis.__nutrireviewClient = sb;
const admin = sb.addUser('admin@x.org', 'pw-admin-1', 'admin', 'Admin');
const r1 = sb.addUser('r1@x.org', 'pw-r1-1234', 'reviewer', 'Dietitian One');
const r2 = sb.addUser('r2@x.org', 'pw-r2-1234', 'reviewer', 'Dietitian Two');
const rubricDef = JSON.parse(readFileSync(new URL('examples/rubric_draft.json', ROOT), 'utf8'));
const rubric = sb.insertRow('rubrics', { name: 'draft', version: '1', definition: rubricDef, is_default: true });
const reps = readFileSync(new URL('examples/reports_sample.jsonl', ROOT), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
for (const it of reps) {
  const rep = sb.insertRow('reports', { external_id: it.external_id, title: it.title, case_md: it.case_md || null, body_md: it.body_md, batch: it.batch });
  sb.insertRow('report_sources', { report_id: rep.id, source_type: it.source.type, source_label: it.source.label });
}
const [rep1, rep2] = sb.db.reports;
const a1 = sb.insertRow('assignments', { report_id: rep1.id, reviewer_id: r1.id, rubric_id: rubric.id });
const a2 = sb.insertRow('assignments', { report_id: rep2.id, reviewer_id: r1.id, rubric_id: rubric.id });

// ------------------------------------------------------------------ helpers
const $ = (sel) => window.document.querySelector(sel);
const $$ = (sel) => [...window.document.querySelectorAll(sel)];
const text = () => window.document.body.textContent.replace(/\s+/g, ' ');
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function settle() { for (let i = 0; i < 8; i += 1) await tick(5); }
async function go(hash) { window.location.hash = hash; await tick(20); await settle(); }
function button(label) {
  const b = $$('button, a.button').find((x) => x.textContent.trim() === label);
  assert.ok(b, `button "${label}" not found. Buttons: ${$$('button').map((x) => x.textContent.trim()).join(' | ')}`);
  return b;
}
// Answer the in-page dialog that is open: OK (default) or Cancel, optionally
// filling its text field or select first.
async function dialog(ok = true, value = null) {
  await settle();
  const m = $('.modal');
  assert.ok(m, 'expected an open dialog');
  if (value != null) {
    const f = m.querySelector('input, select');
    f.value = value;
  }
  if (ok) m.querySelector('button[type=submit]').click();
  else m.querySelector('[data-role=cancel]').click();
  await settle();
  assert.equal($('.modal'), null, 'dialog closed');
}
function setValue(el, v) { el.value = v; el.dispatchEvent(new window.Event('input', { bubbles: true })); }
function choose(qid, value) {
  const input = $(`[data-qid="${qid}"] input[value="${value}"]`);
  assert.ok(input, `option ${qid}=${value} not found`);
  input.checked = !(input.type === 'checkbox' && input.checked);
  input.dispatchEvent(new window.Event('change', { bubbles: true }));
}
// Capture toasts for assertions.
const origAppend = window.HTMLElement.prototype.append;
window.HTMLElement.prototype.append = function append(...nodes) {
  if (this.id === 'toasts') nodes.forEach((n) => toasts.push(n.textContent));
  return origAppend.apply(this, nodes);
};
let passed = 0;
async function step(name, fn) {
  try { await fn(); passed += 1; console.log(`ok - ${name}`); } catch (e) { console.error(`FAIL - ${name}\n`, e); process.exit(1); }
}

// ------------------------------------------------------------------ tests
await import('./build/js/app.js');
await settle();

await step('signed-out visitor sees the sign-in form', async () => {
  assert.match(text(), /Sign in/);
  assert.ok($('input[type=email]') && $('input[type=password]'));
  assert.equal(window.document.title, 'Test Study');
});

await step('wrong password shows an error, right one signs in', async () => {
  setValue($('input[type=email]'), 'r1@x.org');
  setValue($('input[type=password]'), 'nope');
  $('form').dispatchEvent(new window.Event('submit', { cancelable: true }));
  await settle();
  assert.ok(toasts.some((t) => /Invalid login/.test(t)), toasts.join('|'));
  setValue($('input[type=password]'), 'pw-r1-1234');
  $('form').dispatchEvent(new window.Event('submit', { cancelable: true }));
  await settle();
  assert.match(text(), /My reviews/);
  assert.match(text(), /0 of 2 submitted/);
  assert.match(text(), /Case 001/);
  assert.doesNotMatch(text(), /Admin/, 'reviewer must not see the admin link');
});

await step('reviewer cannot open the admin console', async () => {
  await go('#admin-overview');
  assert.equal(window.location.hash, '#home');
});

await step('review page shows report, case, rubric', async () => {
  await go(`#review-${a1.id}`);
  assert.match(text(), /Case information/);
  assert.match(text(), /3-day meal plan/);
  assert.ok($('.report-body table'), 'markdown table rendered');
  assert.equal($$('.rubric .q').length, 9);
  assert.ok($('[data-qid="safety_detail"]').hidden, 'follow-up hidden at first');
  assert.doesNotMatch(text(), /demo-model-a/, 'source must not appear on the review page');
});

await step('conditional question appears; submit blocked while incomplete', async () => {
  choose('safety_issue', 'minor');
  assert.equal($('[data-qid="safety_detail"]').hidden, false);
  choose('accuracy', '4');
  button('Submit review').click();
  await settle();
  assert.ok($$('.q.missing').length >= 1);
  assert.ok(toasts.some((t) => /required question/.test(t)));
  assert.ok(!sb.calls.some((c) => c.rpc === 'submit_review'));
});

await step('save draft sends pruned answers', async () => {
  choose('safety_issue', 'none'); // hides safety_detail again
  setValue($('[data-qid="safety_detail"] textarea'), 'should be dropped');
  button('Save draft').click();
  await settle();
  const save = sb.calls.filter((c) => c.rpc === 'save_review').pop();
  assert.ok(save, 'save_review called');
  assert.deepEqual(save.args.p_answers, { safety_issue: 'none', accuracy: 4 });
  assert.equal(sb.db.assignments.find((a) => a.id === a1.id).status, 'in_progress');
  assert.match($('.save-state').textContent, /Saved/);
});

await step('comment on a selected passage, then edit and delete it', async () => {
  const p = [...$('.report-body').querySelectorAll('p')].find((x) => /Keep potassium/.test(x.textContent));
  const node = p.firstChild;
  const range = window.document.createRange();
  range.setStart(node, 0);
  range.setEnd(node, 'Keep potassium-rich foods moderate'.length);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  window.document.dispatchEvent(new window.Event('selectionchange'));
  const selBtn = $('.sel-comment');
  assert.equal(selBtn.hidden, false, 'comment button shown');
  selBtn.click();
  await settle();
  const ta = $('.comment-editor textarea');
  assert.ok(ta);
  setValue(ta, 'Potassium is fine here; lisinopril raises it but intake is low.');
  button('Save comment').click();
  await settle();
  assert.equal(sb.db.comments.length, 1);
  assert.equal(sb.db.comments[0].quote, 'Keep potassium-rich foods moderate');
  assert.equal(typeof sb.db.comments[0].anchor.block, 'number');
  const mark = $('.report-body mark[data-cid]');
  assert.ok(mark && mark.textContent === 'Keep potassium-rich foods moderate', 'passage highlighted');
  button('Edit').click();
  setValue($('.comment-editor textarea'), 'Edited');
  button('Save comment').click();
  await settle();
  assert.equal(sb.db.comments[0].body, 'Edited');
  // add a second one and delete it
  sel.removeAllRanges();
  const r2range = window.document.createRange();
  const h1 = $('.report-body h1').firstChild;
  r2range.setStart(h1, 0); r2range.setEnd(h1, 5);
  sel.addRange(r2range);
  window.document.dispatchEvent(new window.Event('selectionchange'));
  $('.sel-comment').click();
  await settle();
  setValue($('.comment-editor textarea'), 'temp');
  button('Save comment').click();
  await settle();
  assert.equal(sb.db.comments.length, 2);
  $$('.comment-actions .danger')[1].click();
  await dialog(false); // cancel keeps it
  assert.equal(sb.db.comments.length, 2);
  $$('.comment-actions .danger')[1].click();
  await dialog(true);
  assert.equal(sb.db.comments.length, 1);
  assert.equal($$('.report-body mark[data-cid]').length, 1);
});

await step('complete and submit; moves on to the next report', async () => {
  for (const [q, v] of [['personalization', '3'], ['actionability', 'NA'], ['overall_quality', '4'], ['would_use', 'minor_edits']]) choose(q, v);
  choose('problems', 'other');
  assert.equal($('[data-qid="problems_other"]').hidden, false);
  setValue($('[data-qid="problems_other"] input'), 'Portions too large');
  setValue($$('.rubric-pane textarea').pop(), 'Solid plan.');
  button('Submit review').click();
  await dialog(true);
  await settle(); await settle();
  const a = sb.db.assignments.find((x) => x.id === a1.id);
  assert.equal(a.status, 'submitted');
  assert.deepEqual(a.answers, {
    safety_issue: 'none', accuracy: 4, personalization: 3, actionability: 'NA', overall_quality: 4,
    would_use: 'minor_edits', problems: ['other'], problems_other: 'Portions too large',
  });
  assert.equal(a.overall_comment, 'Solid plan.');
  assert.equal(window.location.hash, `#review-${a2.id}`);
});

await step('submitted review is read-only', async () => {
  await go(`#review-${a1.id}`);
  assert.match(text(), /This review is locked/);
  assert.ok($$('.rubric input').every((i) => i.disabled));
  assert.ok(!$$('button').some((b) => b.textContent.trim() === 'Submit review' && !b.hidden));
  assert.equal($$('.comment-actions').length, 0);
  await go('#home');
  assert.match(text(), /1 of 2 submitted/);
});

await step('sign out', async () => {
  button('Sign out').click();
  await settle();
  assert.match(text(), /Sign in/);
});

await step('create account with invite code', async () => {
  sb.insertRow('allowed_users', { email: 'new@x.org', role: 'reviewer', display_name: 'Newcomer', invite_code: 'abc123' });
  button('First time? Create your account').click();
  setValue($('input[type=email]'), 'new@x.org');
  setValue($('input[type=password]'), 'long-enough-pw');
  setValue($('input[placeholder="From your invitation"]'), 'wrong');
  $('form').dispatchEvent(new window.Event('submit', { cancelable: true }));
  await settle();
  assert.ok(toasts.some((t) => /do not match an invitation/.test(t)));
  setValue($('input[placeholder="From your invitation"]'), 'abc123');
  $('form').dispatchEvent(new window.Event('submit', { cancelable: true }));
  await settle();
  assert.match(text(), /No reports are assigned to you yet/);
  button('Sign out').click();
  await settle();
});

await step('admin: progress tab', async () => {
  setValue($('input[type=email]'), 'admin@x.org');
  setValue($('input[type=password]'), 'pw-admin-1');
  $('form').dispatchEvent(new window.Event('submit', { cancelable: true }));
  await settle();
  await go('#admin-overview');
  assert.match(text(), /Reviews submitted/);
  assert.match(text(), /1 \/ 2/);
  assert.match(text(), /Dietitian One/);
});

await step('admin: reports tab lists sources and previews', async () => {
  await go('#admin-reports');
  assert.match(text(), /demo-model-a/);
  assert.match(text(), /dietitian · RD-demo/);
  $$('button').find((b) => b.textContent === 'Preview').click();
  await settle();
  assert.ok($('.report-preview'));
});

await step('admin: import reports skips existing ids', async () => {
  const { importReports } = await import('./build/js/api.js');
  const res = await importReports([
    ...reps,
    { external_id: 'new_1', title: 'Case 101', body_md: 'x', batch: 'b2', source: { type: 'dietitian', label: 'RD-2', author_email: 'R2@x.org' } },
  ]);
  assert.deepEqual(res, { inserted: 1, skipped: 3 });
  const src = sb.db.report_sources.find((s) => s.report_id === sb.db.reports.find((r) => r.external_id === 'new_1').id);
  assert.equal(src.author_email, 'r2@x.org');
});

await step('admin: invite someone', async () => {
  await go('#admin-people');
  setValue($('input[placeholder="dietitian@example.org"]'), 'Third@X.org');
  setValue($('input[placeholder="Display name"]'), 'Dietitian Three');
  $('form.form-inline').dispatchEvent(new window.Event('submit', { cancelable: true }));
  await settle();
  assert.ok(sb.db.allowed_users.some((u) => u.email === 'third@x.org'));
  assert.match(text(), /third@x.org/);
  button('Show invitation').click();
  await settle();
  const inv = sb.db.allowed_users.find((u) => u.email === 'third@x.org');
  assert.ok($('.modal textarea').value.includes(inv.invite_code), 'invitation shows the code');
  await dialog(true);
});

await step('admin: auto-assign, filter, remove, reopen', async () => {
  await go('#admin-assign');
  button('Assign').click();
  await settle();
  const call = sb.calls.filter((c) => c.rpc === 'auto_assign').pop();
  assert.equal(call.args.p_per_report, 2);
  assert.equal(call.args.p_rubric_id, rubric.id);
  assert.ok(sb.db.assignments.length > 2);
  const before = sb.db.assignments.length;
  $$('button').find((b) => b.textContent === 'Remove').click();
  await dialog(true);
  await settle();
  assert.equal(sb.db.assignments.length, before - 1);
  $$('button').find((b) => b.textContent === 'Reopen').click();
  await dialog(true);
  await settle();
  assert.equal(sb.db.assignments.find((a) => a.id === a1.id).status, 'in_progress');
});

await step('admin: new rubric version, preview, default, move unstarted', async () => {
  await go('#admin-rubrics');
  const ta = $('textarea.mono');
  setValue(ta, '{"sections": []}');
  button('Check and preview').click();
  assert.match(text(), /non-empty array/);
  const v2 = structuredClone(rubricDef);
  v2.sections[0].questions[0].label = 'Changed wording';
  setValue(ta, JSON.stringify(v2));
  button('Check and preview').click();
  assert.match(text(), /Changed wording/);
  setValue($('input[placeholder="nutriorion-review"]'), 'draft');
  setValue($('input[placeholder="1"]'), '2');
  button('Save rubric').click();
  await settle();
  assert.equal(sb.db.rubrics.length, 2);
  $$('button').find((b) => b.textContent === 'Make default').click();
  await settle();
  assert.equal(sb.db.rubrics.find((r) => r.is_default).version, '2');
  const v2id = sb.db.rubrics.find((r) => r.version === '2').id;
  $$('button').find((b) => b.textContent === 'Move unstarted…').click();
  await dialog(true, v2id);
  assert.ok(sb.db.assignments.filter((a) => a.status === 'assigned').every((a) => a.rubric_id === v2id));
  assert.ok(sb.db.assignments.filter((a) => a.status !== 'assigned').every((a) => a.rubric_id === rubric.id));
});

await step('admin: exports', async () => {
  await go('#admin-export');
  // the reopened review is not submitted any more; submit it again as data
  Object.assign(sb.db.assignments.find((a) => a.id === a1.id), { status: 'submitted' });
  button('Reviews (wide CSV)').click();
  await settle();
  const wide = await downloads.pop().text();
  const [header, row1] = wide.replace(/^﻿/, '').split('\r\n');
  assert.match(header, /^assignment_id,report_external_id/);
  assert.match(header, /q_safety_issue/);
  assert.match(row1, /demo_001/);
  assert.match(row1, /demo-model-a/);
  button('Reviews (long CSV)').click();
  await settle();
  assert.match(await downloads.pop().text(), /question_id,value/);
  button('Comments (CSV)').click();
  await settle();
  assert.match(await downloads.pop().text(), /Keep potassium-rich foods moderate/);
  button('Everything (JSON)').click();
  await settle();
  const full = JSON.parse(await downloads.pop().text());
  assert.equal(full.rubrics.length, 2);
  assert.ok(full.submission_history.length >= 1);
});

// ------------------------------------------------------------------ dietitian writing
const casesIn = readFileSync(new URL('examples/nhanes_demo/writing_cases.jsonl', ROOT), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
async function signInAs(userId) {
  if ($$('button').some((b) => b.textContent === 'Sign out')) { button('Sign out').click(); await settle(); }
  const u = sb.users.find((x) => x.id === userId);
  setValue($('input[type=email]'), u.email);
  setValue($('input[type=password]'), u.password);
  $('form').dispatchEvent(new window.Event('submit', { cancelable: true }));
  await settle();
}

await step('admin: writing tab auto-assigns cases to dietitians', async () => {
  for (const c of casesIn.slice(0, 2)) sb.insertRow('writing_cases', { ...c });
  await go('#admin-writing');
  assert.match(text(), /Import cases/);
  assert.match(text(), /2 case\(s\) have no writer yet/);
  const boxes = $$('.writer-pick input[type=checkbox]');
  assert.ok(boxes.length >= 2 && boxes.every((b) => b.checked), 'every dietitian ticked by default');
  boxes.forEach((b) => { b.checked = false; });
  button('Assign').click();
  await settle();
  assert.equal(sb.calls.filter((c) => c.rpc === 'auto_assign_writing').length, 0, 'nobody ticked: no call');
  boxes.forEach((b) => { b.checked = true; });
  button('Assign').click();
  await settle();
  const call = sb.calls.filter((c) => c.rpc === 'auto_assign_writing').pop();
  assert.equal(call.args.p_per_case, 1);
  assert.equal(call.args.p_writers, null, 'all ticked: no writer filter');
  assert.equal(sb.db.writing_tasks.length, 2);
  assert.match(text(), /Writing tasks \(2\)/);
  assert.match(text(), /0 \/ 1 submitted/);
  $$('button').find((b) => b.textContent === 'Preview').click();
  await settle();
  assert.match(text(), /Food intake yesterday/);
});

const wt = () => sb.db.writing_tasks[0];
await step('dietitian sees the case and the template, and cannot submit the empty template', async () => {
  await signInAs(wt().writer_id);
  assert.match(text(), /Reports to write/);
  assert.match(text(), /0 of 1 submitted/);
  button('Start next report').click();
  await settle();
  assert.equal(window.location.hash, `#write-${wt().id}`);
  assert.match(text(), /Measurements/);
  assert.match(text(), /Food intake yesterday/);
  const ta = $('textarea.writer-editor');
  assert.ok(ta.value.startsWith('## Priorities'), 'editor starts from the template');
  button('Submit report').click();
  await settle();
  assert.ok(toasts.some((t) => /empty template/.test(t)), toasts.join('|'));
  assert.equal($('.modal'), null, 'no confirmation for an invalid report');
});

const WRITTEN = `## Priorities

1. Blood pressure: sodium from soup, crackers and deli meat.

## Recommendations

### Replace

| Current food | Swap with | Priority | Why |
|---|---|---|---|
| Canned soup | Low-sodium soup | High | About half the day's sodium. |

## Summary for the patient

Keep the fruit and milk you have now. Choose low-sodium soup and unsalted crackers, and cook with herbs.
`;

await step('dietitian writes, previews, saves and submits; the report enters review blind', async () => {
  const ta = $('textarea.writer-editor');
  setValue(ta, WRITTEN);
  assert.match(text(), /Unsaved changes/);
  button('Save draft').click();
  await settle();
  assert.equal(wt().body_md, WRITTEN);
  assert.equal(wt().status, 'in_progress');
  button('Preview').click();
  assert.ok($('.writer-preview table'), 'preview renders the table');
  assert.equal($('textarea.writer-editor').hidden, true);
  button('Write').click();
  button('Submit report').click();
  await dialog(true);
  await settle();
  assert.equal(wt().status, 'submitted');
  const rep = sb.db.reports.find((r) => r.id === wt().report_id);
  const src = sb.db.report_sources.find((s) => s.report_id === rep.id);
  const writer = sb.db.profiles.find((p) => p.id === wt().writer_id);
  assert.equal(src.source_type, 'dietitian');
  assert.equal(src.author_email, writer.email);
  assert.equal(rep.title, sb.db.writing_cases.find((c) => c.id === wt().case_id).title);
  assert.equal(window.location.hash, '#home');
  assert.match(text(), /1 of 1 submitted/);
  await go(`#write-${wt().id}`);
  assert.match(text(), /This report is locked/);
  assert.ok($('.writer-preview') && !$('.writer-preview').hidden, 'submitted report shown as preview');
  assert.ok(!$$('button').some((b) => b.textContent === 'Submit report' && !b.hidden));
});

await step('admin: written report is listed as dietitian; reopen withdraws it', async () => {
  await signInAs(admin.id);
  await go('#admin-reports');
  assert.match(text(), /dietitian · /);
  await go('#admin-overview');
  assert.match(text(), /Reports written by dietitians/);
  await go('#admin-writing');
  assert.match(text(), /1 \/ 1 submitted/);
  const rid = wt().report_id;
  $$('button').find((b) => b.textContent === 'Reopen').click();
  await dialog(true);
  await settle();
  assert.equal(wt().status, 'in_progress');
  assert.ok(!sb.db.reports.some((r) => r.id === rid));
  await go(`#write-${wt().id}`);
  assert.match(text(), /Read-only view of/);
});

console.log(`\n${passed} UI steps passed`);
process.exit(0);

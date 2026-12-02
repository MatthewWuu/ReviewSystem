// Demo mode in jsdom: one-click sign-in, seeded data, persistence, exports shown
// in a dialog, and reset. Uses the real demo client (no injected fake).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const ROOT = new URL('../../', import.meta.url);
const html = readFileSync(new URL('web/demo.html', ROOT), 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
const dom = new JSDOM(html, { url: 'https://example.org/nutrireview/demo.html', pretendToBeVisual: true });
const { window } = dom;
Object.assign(globalThis, {
  window, document: window.document, location: window.location, navigator: window.navigator,
  Node: window.Node, NodeFilter: window.NodeFilter, HTMLElement: window.HTMLElement,
  HashChangeEvent: window.HashChangeEvent, Event: window.Event, localStorage: window.localStorage,
  confirm: () => { throw new Error('window.confirm must not be used'); },
  prompt: () => { throw new Error('window.prompt must not be used'); },
});
window.HTMLElement.prototype.scrollIntoView = function scrollIntoView() {};
dom.virtualConsole.removeAllListeners('jsdomError');
dom.virtualConsole.on('jsdomError', (e) => { if (!/navigation|reload/i.test(e.message)) console.error('jsdom:', e.message); });
window.NUTRIREVIEW_CONFIG = { demo: true, studyName: 'NutriReview Demo' };

const $ = (s) => window.document.querySelector(s);
const $$ = (s) => [...window.document.querySelectorAll(s)];
const text = () => window.document.body.textContent.replace(/\s+/g, ' ');
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function settle() { for (let i = 0; i < 8; i += 1) await tick(5); }
async function go(hash) { window.location.hash = hash; await tick(20); await settle(); }
const btn = (label) => {
  const b = $$('button, a.button').find((x) => x.textContent.trim().startsWith(label));
  assert.ok(b, `button "${label}" not found`);
  return b;
};
let passed = 0;
async function step(name, fn) {
  try { await fn(); passed += 1; console.log(`ok - ${name}`); } catch (e) { console.error(`FAIL - ${name}\n`, e); process.exit(1); }
}
const stored = () => JSON.parse(window.localStorage.getItem('nutrireview-demo-v2'));

await import('./build/js/app.js');
await settle();

await step('demo sign-in card lists the example accounts', async () => {
  assert.match(text(), /Try the review site/);
  assert.equal($$('.demo-account').length, 6);
  assert.match($('.demo-pill').textContent, /Demo/);
  assert.equal(stored().db.reports.length, 8, 'seed saved to localStorage');
});

await step('Dietitian A sees a half-done list', async () => {
  btn('Dietitian A').click();
  await settle();
  assert.match(text(), /My reviews/);
  assert.match(text(), /1 of \d submitted/);
  assert.match(text(), /Continue review/);
});

await step('in-progress review opens with saved answers', async () => {
  btn('Continue review').click();
  await tick(20);
  await settle();
  assert.ok($('.report-body'));
  assert.ok($$('.rubric input:checked').length >= 2, 'draft answers restored');
  assert.doesNotMatch(text(), /NutriOrion|dietitian ·/, 'no source labels on the review page');
});

await step('state survives a reload of the client', async () => {
  const before = stored();
  assert.ok(before.session && before.session.user.email.startsWith('rd.a'), 'session persisted');
  const { createDemoClient } = await import('./build/js/demo/client.js');
  const again = createDemoClient();
  assert.equal(again.client.db.assignments.length, before.db.assignments.length);
  assert.equal(again.client.session.user.email, before.session.user.email);
});

await step('Dietitian D writes a report from a real case', async () => {
  btn('Sign out').click();
  await settle();
  btn('Dietitian D').click();
  await settle();
  assert.match(text(), /Reports to write/);
  assert.match(text(), /My reviews/);
  btn('Start next report').click();
  await settle();
  assert.match(text(), /Food intake yesterday/);
  const ta = $('textarea.writer-editor');
  ta.value = `${ta.value}\nLimit salted crackers, canned soup and processed meat; keep the fruit and milk already eaten. Choose unsalted nuts for snacks.`;
  ta.dispatchEvent(new window.Event('input', { bubbles: true }));
  btn('Submit report').click();
  await settle();
  $('.modal button[type=submit]').click();
  await settle();
  const db = stored().db;
  assert.equal(db.reports.length, 9, 'written report added');
  const src = db.report_sources.find((s) => s.source_type === 'dietitian');
  assert.equal(src.author_email, 'rd.d@demo.nutrireview');
  assert.equal(db.writing_tasks.find((t) => t.report_id).status, 'submitted');
});

await step('admin sees progress and sources; export shows in a dialog', async () => {
  btn('Sign out').click();
  await settle();
  btn('Study Admin').click();
  await settle();
  await go('#admin-overview');
  assert.match(text(), /Reviews submitted/);
  await go('#admin-writing');
  assert.match(text(), /Writing tasks \(2\)/);
  assert.match(text(), /1 case\(s\) have no writer yet/);
  await go('#admin-reports');
  assert.match(text(), /ai · NutriOrion/);
  assert.match(text(), /dietitian · Dietitian D/);
  await go('#admin-export');
  btn('Reviews (wide CSV)').click();
  await settle();
  const ta = $('.modal textarea');
  assert.ok(ta && /^assignment_id,report_external_id/.test(ta.value), 'CSV shown in dialog');
  assert.match(ta.value, /nhanes_\d+_[0-9a-f]{6}/);
  $('.modal button[type=submit]').click();
  await settle();
});

await step('reset demo clears stored state after confirming', async () => {
  btn('Reset demo').click();
  await settle();
  $('.modal [data-role=cancel]').click();
  await settle();
  assert.ok(stored(), 'cancel keeps data');
  btn('Reset demo').click();
  await settle();
  $('.modal button[type=submit]').click();
  await settle();
  assert.equal(window.localStorage.getItem('nutrireview-demo-v2'), null);
});

console.log(`\n${passed} demo steps passed`);
process.exit(0);

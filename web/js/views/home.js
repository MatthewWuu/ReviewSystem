// Dashboard: the reports I am asked to write, and the reports assigned to me to review.
import * as api from '../api.js';
import { h, fmtDate, statusBadge } from '../util.js';

// Each reviewer sees their list in a different but stable order, so reports are
// not always read in the same sequence (reduces order effects).
function orderKey(id, userId) {
  let x = 2166136261;
  for (const ch of id + userId) { x ^= ch.charCodeAt(0); x = Math.imul(x, 16777619) >>> 0; }
  return x;
}

const RANK = { in_progress: 0, assigned: 1, submitted: 2 };
const sortTasks = (rows, userId) => rows.sort((a, b) => (RANK[a.status] - RANK[b.status]) || (orderKey(a.id, userId) - orderKey(b.id, userId)));

function progress(rows) {
  const done = rows.filter((r) => r.status === 'submitted').length;
  const pct = rows.length ? Math.round((100 * done) / rows.length) : 0;
  return h('div', { class: 'progress-line' },
    h('div', { class: 'progress' }, h('div', { class: 'progress-bar', style: { width: `${pct}%` } })),
    h('span', {}, `${done} of ${rows.length} submitted`));
}

function taskTable(rows, firstCol, titleOf, hrefOf) {
  return h('table', { class: 'table' },
    h('thead', {}, h('tr', {}, h('th', {}, firstCol), h('th', {}, 'Status'), h('th', {}, 'Last saved'), h('th', {}, ''))),
    h('tbody', {}, rows.map((r) => h('tr', {},
      h('td', {}, titleOf(r)),
      h('td', {}, statusBadge(r.status)),
      h('td', { class: 'muted' }, r.status === 'assigned' ? '' : fmtDate(r.submitted_at || r.updated_at)),
      h('td', { class: 'right' }, h('a', { href: hrefOf(r) }, r.status === 'submitted' ? 'View' : 'Open'))))));
}

export async function homeView(main, ctx) {
  const [reviews, writing] = await Promise.all([api.myAssignments(ctx.user.id), api.myWritingTasks(ctx.user.id)]);
  sortTasks(reviews, ctx.user.id);
  sortTasks(writing, ctx.user.id);
  const nextReview = reviews.find((r) => r.status !== 'submitted');
  const nextWrite = writing.find((r) => r.status !== 'submitted');

  if (writing.length) {
    main.append(
      h('div', { class: 'page-head' },
        h('h1', {}, 'Reports to write'),
        nextWrite ? h('a', { class: 'button primary', href: `#write-${nextWrite.id}` }, nextWrite.status === 'in_progress' ? 'Continue writing' : 'Start next report') : null),
      h('p', { class: 'muted' }, 'Write a nutrition report for each case from the case information. Other dietitians will review it without your name.'),
      progress(writing),
      taskTable(writing, 'Case', (r) => r.case?.title || '(case)', (r) => `#write-${r.id}`));
  }

  const Head = writing.length ? 'h2' : 'h1';
  main.append(
    h('div', { class: 'page-head' },
      h(Head, {}, 'My reviews'),
      nextReview ? h('a', { class: writing.length ? 'button' : 'button primary', href: `#review-${nextReview.id}` }, nextReview.status === 'in_progress' ? 'Continue review' : 'Start next review') : null),
    progress(reviews),
    reviews.length === 0
      ? h('p', { class: 'muted' }, 'No reports are assigned to you yet.')
      : taskTable(reviews, 'Report', (r) => r.report?.title || '(report)', (r) => `#review-${r.id}`));
}

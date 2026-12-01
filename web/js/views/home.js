// Reviewer dashboard: the reports assigned to me.
import * as api from '../api.js';
import { h, fmtDate, statusBadge } from '../util.js';

// Each reviewer sees their list in a different but stable order, so reports are
// not always read in the same sequence (reduces order effects).
function orderKey(id, userId) {
  let x = 2166136261;
  for (const ch of id + userId) { x ^= ch.charCodeAt(0); x = Math.imul(x, 16777619) >>> 0; }
  return x;
}

export async function homeView(main, ctx) {
  const rows = await api.myAssignments(ctx.user.id);
  rows.sort((a, b) => {
    const rank = { in_progress: 0, assigned: 1, submitted: 2 };
    return (rank[a.status] - rank[b.status]) || (orderKey(a.id, ctx.user.id) - orderKey(b.id, ctx.user.id));
  });
  const done = rows.filter((r) => r.status === 'submitted').length;
  const pct = rows.length ? Math.round((100 * done) / rows.length) : 0;
  const next = rows.find((r) => r.status !== 'submitted');

  main.append(
    h('div', { class: 'page-head' },
      h('h1', {}, 'My reviews'),
      next ? h('a', { class: 'button primary', href: `#review-${next.id}` }, next.status === 'in_progress' ? 'Continue review' : 'Start next review') : null),
    h('div', { class: 'progress-line' },
      h('div', { class: 'progress' }, h('div', { class: 'progress-bar', style: { width: `${pct}%` } })),
      h('span', {}, `${done} of ${rows.length} submitted`)),
    rows.length === 0
      ? h('p', { class: 'muted' }, 'No reports are assigned to you yet.')
      : h('table', { class: 'table' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Report'), h('th', {}, 'Status'), h('th', {}, 'Last saved'), h('th', {}, ''))),
        h('tbody', {}, rows.map((r) => h('tr', {},
          h('td', {}, r.report?.title || '(report)'),
          h('td', {}, statusBadge(r.status)),
          h('td', { class: 'muted' }, r.status === 'assigned' ? '' : fmtDate(r.submitted_at || r.updated_at)),
          h('td', { class: 'right' }, h('a', { href: `#review-${r.id}` }, r.status === 'submitted' ? 'View' : 'Open')))))));
}

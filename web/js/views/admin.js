// Admin console: progress, reports, people, assignments, rubrics, export.
import * as api from '../api.js';
import {
  h, toast, errText, fmtDate, fmtMinutes, median, download, statusBadge, renderMarkdown,
  ask, askText, askChoice, showText,
} from '../util.js';
import { renderForm } from '../form.js';
import { validateDefinition } from '../rubric.js';
import { parseReportFile, parseCaseFile } from '../reports.js';
import { reviewsWide, reviewsLong, toCSV, COMMENT_COLS } from '../export.js';

const TABS = [
  ['overview', 'Progress'], ['reports', 'Reports'], ['people', 'People'],
  ['assign', 'Assignments'], ['writing', 'Writing'], ['rubrics', 'Rubrics'], ['export', 'Export'],
];

export async function adminView(main, ctx, tab) {
  if (!TABS.some(([k]) => k === tab)) tab = 'overview';
  const body = h('div', { class: 'admin-body' });
  main.append(
    h('div', { class: 'page-head' }, h('h1', {}, 'Admin')),
    h('nav', { class: 'tabs' }, TABS.map(([k, label]) => h('a', { href: `#admin-${k}`, class: k === tab ? 'active' : '' }, label))),
    body);
  const views = { overview, reports, people, assign, writing, rubrics, exportTab };
  await views[tab === 'export' ? 'exportTab' : tab](body, ctx);
}

const rerender = () => window.dispatchEvent(new HashChangeEvent('hashchange'));

async function loadAll() {
  const [profiles, reportsList, assignments, rubricList] = await Promise.all([
    api.listProfiles(), api.listReports(), api.listAssignments(), api.listRubrics(),
  ]);
  return { profiles, reports: reportsList, assignments, rubrics: rubricList };
}

function stat(label, value, sub) {
  return h('div', { class: 'stat' }, h('div', { class: 'stat-value' }, value), h('div', { class: 'stat-label' }, label), sub ? h('div', { class: 'stat-sub muted' }, sub) : null);
}

function table(headers, rows) {
  return h('table', { class: 'table' },
    h('thead', {}, h('tr', {}, headers.map((x) => h('th', {}, x)))),
    h('tbody', {}, rows));
}

// ------------------------------------------------------------------ progress
async function overview(body) {
  const [{ profiles, reports: reps, assignments }, wtasks] = await Promise.all([loadAll(), api.listWritingTasks()]);
  const sub = assignments.filter((a) => a.status === 'submitted');
  const wsub = wtasks.filter((t) => t.status === 'submitted').length;
  const perReport = new Map(reps.map((r) => [r.id, { assigned: 0, submitted: 0 }]));
  for (const a of assignments) {
    const c = perReport.get(a.report_id);
    if (c) { c.assigned += 1; if (a.status === 'submitted') c.submitted += 1; }
  }
  const counts = [...perReport.values()];
  const fully = counts.filter((c) => c.assigned > 0 && c.submitted === c.assigned).length;
  const unassigned = counts.filter((c) => c.assigned === 0).length;
  const medSec = median(sub.map((a) => a.active_seconds));

  body.append(
    h('div', { class: 'stats' },
      stat('Reports', reps.length, unassigned ? `${unassigned} not assigned yet` : 'all assigned'),
      stat('Reviews submitted', `${sub.length} / ${assignments.length}`,
        assignments.length ? `${Math.round((100 * sub.length) / assignments.length)}%` : ''),
      stat('Reports fully reviewed', `${fully} / ${reps.length}`),
      stat('Median active time per review', medSec == null ? '—' : fmtMinutes(medSec)),
      wtasks.length ? stat('Reports written by dietitians', `${wsub} / ${wtasks.length}`, 'see the Writing tab') : null),
    h('h2', {}, 'Reviewers'),
    table(['Reviewer', 'Role', 'Assigned', 'Not started', 'In progress', 'Submitted', 'Median time', 'Last activity'],
      profiles.map((p) => {
        const mine = assignments.filter((a) => a.reviewer_id === p.id);
        const by = (s) => mine.filter((a) => a.status === s).length;
        const last = mine.map((a) => a.updated_at).filter(Boolean).sort().pop();
        return h('tr', { class: p.active ? '' : 'inactive' },
          h('td', {}, p.display_name || p.email, h('div', { class: 'muted small' }, p.email)),
          h('td', {}, p.role + (p.active ? '' : ' (inactive)')),
          h('td', {}, mine.length), h('td', {}, by('assigned')), h('td', {}, by('in_progress')),
          h('td', {}, h('strong', {}, by('submitted'))),
          h('td', {}, fmtMinutes(median(mine.filter((a) => a.status === 'submitted').map((a) => a.active_seconds)))),
          h('td', { class: 'muted' }, last && mine.some((a) => a.status !== 'assigned') ? fmtDate(last) : ''));
      })));
}

// ------------------------------------------------------------------ reports
const REPORT_FORMAT = `[
  {
    "external_id": "nhanes_83732_week_v1",      // unique, stable id from your pipeline
    "title": "Case 017",                        // shown to reviewers: keep it neutral (no model / author)
    "case_md": "**Age** 62 · type 2 diabetes …",  // optional: patient context, Markdown
    "body_md": "# 7-day plan\\n…",               // the report, Markdown
    "batch": "pilot1",                          // optional: group for assignment
    "source": {                                 // admins only; hidden from reviewers
      "type": "ai",                             // ai | dietitian | other
      "label": "nutriorion-v5e",                // model name or author code
      "author_email": null,                     // dietitian author: never assigned their own report
      "meta": {}                                // anything else you want to keep
    }
  }
]`;

async function reports(body) {
  const { reports: reps, assignments } = await loadAll();
  const fileIn = h('input', { type: 'file', accept: '.json,.jsonl,application/json' });
  const status = h('div', {});
  const importBtn = h('button', { class: 'primary', type: 'button', disabled: true }, 'Import');
  let parsed = null;

  fileIn.addEventListener('change', async () => {
    parsed = null; importBtn.disabled = true; status.replaceChildren();
    const f = fileIn.files[0];
    if (!f) return;
    try {
      const { items, errs } = parseReportFile(await f.text());
      if (errs.length) {
        status.append(h('div', { class: 'error-box' }, h('strong', {}, `${errs.length} problem(s):`), h('ul', {}, errs.slice(0, 30).map((e) => h('li', {}, e)))));
        return;
      }
      const existing = new Set(reps.map((r) => r.external_id));
      const nNew = items.filter((it) => !existing.has(it.external_id)).length;
      parsed = items;
      importBtn.disabled = nNew === 0;
      status.append(h('p', {}, `${items.length} reports in file: ${nNew} new, ${items.length - nNew} already imported (will be skipped).`));
    } catch (e) {
      status.append(h('div', { class: 'error-box' }, `Could not read file: ${e.message}`));
    }
  });
  importBtn.addEventListener('click', async () => {
    importBtn.disabled = true;
    try {
      const r = await api.importReports(parsed);
      toast(`Imported ${r.inserted} reports (${r.skipped} skipped).`, 'ok');
      rerender();
    } catch (e) { toast(errText(e), 'error', 8000); importBtn.disabled = false; }
  });

  const counts = new Map();
  for (const a of assignments) {
    const c = counts.get(a.report_id) || { n: 0, s: 0 };
    c.n += 1; if (a.status === 'submitted') c.s += 1;
    counts.set(a.report_id, c);
  }
  const preview = h('div', {});

  body.append(
    h('div', { class: 'card' },
      h('h2', {}, 'Import reports'),
      h('p', { class: 'muted' }, 'A JSON array or JSON Lines file. Reports whose external_id already exists are skipped, so a re-upload never changes a report under review.'),
      h('details', {}, h('summary', {}, 'File format'), h('pre', { class: 'code' }, REPORT_FORMAT)),
      h('div', { class: 'row' }, fileIn, importBtn), status),
    h('h2', {}, `Reports (${reps.length})`),
    preview,
    table(['External id', 'Title (reviewers see this)', 'Batch', 'Source', 'Reviews', ''],
      reps.map((r) => {
        const c = counts.get(r.id) || { n: 0, s: 0 };
        return h('tr', {},
          h('td', { class: 'mono small' }, r.external_id),
          h('td', {}, r.title),
          h('td', {}, r.batch || ''),
          h('td', {}, r.source ? `${r.source.source_type}${r.source.source_label ? ` · ${r.source.source_label}` : ''}` : h('span', { class: 'muted' }, '—')),
          h('td', {}, `${c.s} / ${c.n}`),
          h('td', { class: 'right' }, h('button', {
            class: 'link', type: 'button',
            onclick: async () => {
              const full = await api.getReport(r.id);
              preview.replaceChildren(h('div', { class: 'card report-preview' },
                h('div', { class: 'row spread' }, h('h3', {}, full.title), h('button', { class: 'link', type: 'button', onclick: () => preview.replaceChildren() }, 'Close')),
                full.case_md ? h('details', { class: 'case', open: true }, h('summary', {}, 'Case information'), renderMarkdown(full.case_md)) : null,
                renderMarkdown(full.body_md)));
              preview.scrollIntoView({ behavior: 'smooth' });
            },
          }, 'Preview')));
      })));
}

// ------------------------------------------------------------------ people
async function people(body) {
  const [profiles, invites] = await Promise.all([api.listProfiles(), api.listInvites()]);
  const email = h('input', { type: 'email', required: true, placeholder: 'dietitian@example.org' });
  const name = h('input', { type: 'text', placeholder: 'Display name' });
  const role = h('select', {}, h('option', { value: 'reviewer' }, 'Reviewer'), h('option', { value: 'admin' }, 'Admin'));
  const siteUrl = window.location.href.split('#')[0];

  const inviteText = (inv) => `You are invited to review reports for our nutrition study.\n\n1. Open ${siteUrl}\n2. Click "First time? Create your account"\n3. Use this email address: ${inv.email}\n   and this invite code: ${inv.invite_code}\n4. Choose a password.\n`;

  body.append(
    h('form', {
      class: 'card form-inline',
      onsubmit: async (e) => {
        e.preventDefault();
        try {
          const inv = await api.addInvite(email.value, name.value, role.value);
          toast(`Invited ${inv.email}. Send them the invitation text below.`, 'ok', 6000);
          rerender();
        } catch (err) { toast(errText(err), 'error', 8000); }
      },
    }, h('h2', {}, 'Invite someone'), h('div', { class: 'row' }, email, name, role, h('button', { class: 'primary', type: 'submit' }, 'Invite'))),
    h('h2', {}, 'Invitations'),
    table(['Email', 'Name', 'Role', 'Invite code', 'Status', ''],
      invites.map((inv) => h('tr', {},
        h('td', {}, inv.email), h('td', {}, inv.display_name || ''), h('td', {}, inv.role),
        h('td', { class: 'mono' }, inv.invite_code),
        h('td', {}, inv.claimed_at ? `Account created ${fmtDate(inv.claimed_at)}` : h('span', { class: 'muted' }, 'Not yet')),
        h('td', { class: 'right' },
          inv.claimed_at ? null : h('button', {
            class: 'link', type: 'button',
            onclick: () => showText(`Invitation for ${inv.email}`, inviteText(inv), 'Send this text to the invitee, for example by email.'),
          }, 'Show invitation'),
          inv.claimed_at ? null : h('button', {
            class: 'link danger', type: 'button',
            onclick: async () => {
              if (!(await ask(`Withdraw the invitation for ${inv.email}?`, { okLabel: 'Withdraw', danger: true }))) return;
              try { await api.deleteInvite(inv.email); rerender(); } catch (e) { toast(errText(e), 'error'); }
            },
          }, 'Withdraw'))))),
    h('h2', {}, 'Accounts'),
    table(['Name', 'Email', 'Role', 'Active', ''],
      profiles.map((p) => h('tr', { class: p.active ? '' : 'inactive' },
        h('td', {}, p.display_name || ''), h('td', {}, p.email), h('td', {}, p.role),
        h('td', {}, p.active ? 'yes' : 'no'),
        h('td', { class: 'right' },
          h('button', {
            class: 'link', type: 'button',
            onclick: async () => {
              const n = await askText('Display name', p.display_name || '', { title: 'Rename' });
              if (n == null) return;
              try { await api.updateProfile(p.id, { display_name: n.trim() || null }); rerender(); } catch (e) { toast(errText(e), 'error'); }
            },
          }, 'Rename'),
          h('button', {
            class: 'link', type: 'button',
            onclick: async () => {
              const msg = p.active ? `Pause ${p.email}? They will not get new assignments and cannot open the site.` : `Reactivate ${p.email}?`;
              if (!(await ask(msg, { okLabel: p.active ? 'Pause' : 'Reactivate', danger: p.active }))) return;
              try { await api.updateProfile(p.id, { active: !p.active }); rerender(); } catch (e) { toast(errText(e), 'error'); }
            },
          }, p.active ? 'Pause' : 'Reactivate'))))),
    h('p', { class: 'muted small' }, 'Password resets: the person uses "Forgot password" on the sign-in page (needs email set up in Supabase, see README).'));
}

// ------------------------------------------------------------------ assignments
async function assign(body, ctx) {
  const { profiles, reports: reps, assignments, rubrics: rubs } = await loadAll();
  if (!rubs.length) { body.append(h('p', {}, 'Create a rubric first (Rubrics tab).')); return; }
  const def = rubs.find((r) => r.is_default) || rubs[rubs.length - 1];
  const rubricSelect = () => h('select', {}, rubs.map((r) => h('option', { value: r.id, selected: r.id === def.id }, `${r.name} v${r.version}${r.is_default ? ' (default)' : ''}`)));
  const batches = [...new Set(reps.map((r) => r.batch).filter(Boolean))].sort();
  const reviewers = profiles.filter((p) => p.active);
  const byId = (xs) => new Map(xs.map((x) => [x.id, x]));
  const repById = byId(reps); const profById = byId(profiles); const rubById = byId(rubs);

  // auto
  const autoRubric = rubricSelect();
  const perReport = h('input', { type: 'number', min: 1, max: 5, value: 2, style: { width: '4em' } });
  const batchSel = h('select', {}, h('option', { value: '' }, 'All reports'), batches.map((b) => h('option', { value: b }, `Batch ${b}`)));
  const autoBtn = h('button', {
    class: 'primary', type: 'button',
    onclick: async () => {
      autoBtn.disabled = true;
      try {
        const n = await api.autoAssign(autoRubric.value, Number(perReport.value), batchSel.value);
        toast(`Created ${n} new assignments.`, 'ok');
        rerender();
      } catch (e) { toast(errText(e), 'error', 8000); autoBtn.disabled = false; }
    },
  }, 'Assign');

  // manual
  const repSel = h('select', {}, reps.map((r) => h('option', { value: r.id }, `${r.external_id} — ${r.title}`)));
  const revSel = h('select', {}, reviewers.map((p) => h('option', { value: p.id }, p.display_name || p.email)));
  const manRubric = rubricSelect();

  // filter
  const fRev = h('select', {}, h('option', { value: '' }, 'All reviewers'), profiles.map((p) => h('option', { value: p.id }, p.display_name || p.email)));
  const fStatus = h('select', {}, h('option', { value: '' }, 'All statuses'), ['assigned', 'in_progress', 'submitted'].map((s) => h('option', { value: s }, s.replace('_', ' '))));
  const tbody = h('tbody', {});
  const drawRows = () => {
    const rows = assignments
      .filter((a) => (!fRev.value || a.reviewer_id === fRev.value) && (!fStatus.value || a.status === fStatus.value))
      .sort((x, y) => (repById.get(x.report_id)?.external_id || '').localeCompare(repById.get(y.report_id)?.external_id || ''));
    tbody.replaceChildren(...rows.map((a) => {
      const rep = repById.get(a.report_id); const p = profById.get(a.reviewer_id); const rub = rubById.get(a.rubric_id);
      return h('tr', {},
        h('td', {}, rep?.title, h('div', { class: 'muted small mono' }, rep?.external_id)),
        h('td', {}, p?.display_name || p?.email),
        h('td', { class: 'small' }, rub ? `${rub.name} v${rub.version}` : ''),
        h('td', {}, statusBadge(a.status)),
        h('td', { class: 'muted small' }, fmtDate(a.submitted_at || (a.status !== 'assigned' ? a.updated_at : a.assigned_at))),
        h('td', { class: 'right' },
          h('a', { href: `#review-${a.id}` }, 'View'), ' ',
          a.status === 'submitted' ? h('button', {
            class: 'link', type: 'button',
            onclick: async () => {
              if (!(await ask('Reopen this submitted review so the reviewer can change it? The submitted version is kept in the history.', { okLabel: 'Reopen' }))) return;
              try { await api.reopenReview(a.id); rerender(); } catch (e) { toast(errText(e), 'error'); }
            },
          }, 'Reopen') : h('button', {
            class: 'link danger', type: 'button',
            onclick: async () => {
              const warn = a.status === 'in_progress' ? ' The reviewer has started it; their draft answers and comments will be deleted.' : '';
              if (!(await ask(`Remove this assignment?${warn}`, { okLabel: 'Remove', danger: true }))) return;
              try { await api.deleteAssignment(a.id); rerender(); } catch (e) { toast(errText(e), 'error'); }
            },
          }, 'Remove')));
    }));
  };
  fRev.addEventListener('change', drawRows);
  fStatus.addEventListener('change', drawRows);
  drawRows();

  const unassigned = reps.filter((r) => !assignments.some((a) => a.report_id === r.id)).length;
  body.append(
    h('div', { class: 'card' },
      h('h2', {}, 'Automatic assignment'),
      h('p', { class: 'muted' },
        `Tops up every report to the chosen number of reviewers. It balances workload, spreads reviewer pairs evenly, mixes AI and dietitian-written reports, never gives dietitians their own report, and skips paused accounts. Existing assignments are kept. ${unassigned} report(s) have no reviewer yet; ${reviewers.filter((p) => p.role === 'reviewer').length} active reviewers.`),
      h('div', { class: 'row' }, h('label', {}, 'Rubric ', autoRubric), h('label', {}, 'Reviewers per report ', perReport), h('label', {}, 'Reports ', batchSel), autoBtn)),
    h('div', { class: 'card' },
      h('h2', {}, 'Assign one report by hand'),
      h('div', { class: 'row' }, repSel, revSel, manRubric, h('button', {
        type: 'button',
        onclick: async () => {
          try { await api.assign(repSel.value, revSel.value, manRubric.value, ctx.user.id); toast('Assigned.', 'ok'); rerender(); } catch (e) { toast(/duplicate/.test(e.message) ? 'That reviewer already has this report.' : errText(e), 'error'); }
        },
      }, 'Assign'))),
    h('div', { class: 'row spread' }, h('h2', {}, `Assignments (${assignments.length})`), h('div', { class: 'row' }, fRev, fStatus)),
    h('table', { class: 'table' },
      h('thead', {}, h('tr', {}, ['Report', 'Reviewer', 'Rubric', 'Status', 'Updated', ''].map((x) => h('th', {}, x)))),
      tbody));
}

// ------------------------------------------------------------------ writing
const CASE_FORMAT = `[
  {
    "external_id": "nhanes_62019",          // unique, stable id
    "title": "Case 012",                    // shown to the writer, and later to reviewers of the report
    "case_md": "### Patient\\n…",            // the case information the dietitian writes from, Markdown
    "template_md": "## Priorities\\n…",      // optional: the editor's starting text; use the same
                                            // template as the AI reports so reviewers cannot tell them apart
    "batch": "pilot1",                      // optional
    "case_group": "NO-P001",                // optional: cases of one patient (Day 1, Day 2) go to one writer
    "meta": {}                              // optional notes for the study team
  }
]`;

async function writing(body, ctx) {
  const [cases, tasks, profiles] = await Promise.all([api.listWritingCases(), api.listWritingTasks(), api.listProfiles()]);
  const caseById = new Map(cases.map((c) => [c.id, c]));
  const profById = new Map(profiles.map((p) => [p.id, p]));
  const writers = profiles.filter((p) => p.active && p.role === 'reviewer');
  const batches = [...new Set(cases.map((c) => c.batch).filter(Boolean))].sort();

  // import
  const fileIn = h('input', { type: 'file', accept: '.json,.jsonl,application/json' });
  const status = h('div', {});
  const importBtn = h('button', { class: 'primary', type: 'button', disabled: true }, 'Import');
  let parsed = null;
  fileIn.addEventListener('change', async () => {
    parsed = null; importBtn.disabled = true; status.replaceChildren();
    const f = fileIn.files[0];
    if (!f) return;
    try {
      const { items, errs } = parseCaseFile(await f.text());
      if (errs.length) {
        status.append(h('div', { class: 'error-box' }, h('strong', {}, `${errs.length} problem(s):`), h('ul', {}, errs.slice(0, 30).map((e) => h('li', {}, e)))));
        return;
      }
      const existing = new Set(cases.map((c) => c.external_id));
      const nNew = items.filter((it) => !existing.has(it.external_id)).length;
      parsed = items;
      importBtn.disabled = nNew === 0;
      status.append(h('p', {}, `${items.length} cases in file: ${nNew} new, ${items.length - nNew} already imported (will be skipped).`));
    } catch (e) {
      status.append(h('div', { class: 'error-box' }, `Could not read file: ${e.message}`));
    }
  });
  importBtn.addEventListener('click', async () => {
    importBtn.disabled = true;
    try {
      const r = await api.importWritingCases(parsed);
      toast(`Imported ${r.inserted} cases (${r.skipped} skipped).`, 'ok');
      rerender();
    } catch (e) { toast(errText(e), 'error', 8000); importBtn.disabled = false; }
  });

  // auto
  const perCase = h('input', { type: 'number', min: 1, max: 5, value: 1, style: { width: '4em' } });
  const batchSel = h('select', {}, h('option', { value: '' }, 'All cases'), batches.map((b) => h('option', { value: b }, `Batch ${b}`)));
  // Only the chosen dietitians write: keeps writers and assessors apart.
  const writerBoxes = writers.map((p) => ({ p, box: h('input', { type: 'checkbox', checked: true, value: p.id }) }));
  const writerPick = h('div', { class: 'row writer-pick' }, h('span', {}, 'Writers:'),
    writerBoxes.map(({ p, box }) => h('label', { class: 'choice' }, box, h('span', {}, p.display_name || p.email))));
  const autoBtn = h('button', {
    class: 'primary', type: 'button',
    onclick: async () => {
      const chosen = writerBoxes.filter((x) => x.box.checked).map((x) => x.p.id);
      if (!chosen.length) { toast('Tick at least one writer.', 'error'); return; }
      autoBtn.disabled = true;
      try {
        const n = await api.autoAssignWriting(Number(perCase.value), batchSel.value, chosen.length === writers.length ? null : chosen);
        toast(`Created ${n} new writing tasks.`, 'ok');
        rerender();
      } catch (e) { toast(errText(e), 'error', 8000); autoBtn.disabled = false; }
    },
  }, 'Assign');

  // manual
  const caseSel = h('select', {}, cases.map((c) => h('option', { value: c.id }, `${c.external_id} — ${c.title}`)));
  const writerSel = h('select', {}, writers.map((p) => h('option', { value: p.id }, p.display_name || p.email)));

  const preview = h('div', {});
  const showCase = async (c) => {
    const full = await api.getWritingCase(c.id);
    preview.replaceChildren(h('div', { class: 'card report-preview' },
      h('div', { class: 'row spread' }, h('h3', {}, full.title), h('button', { class: 'link', type: 'button', onclick: () => preview.replaceChildren() }, 'Close')),
      h('div', { class: 'case case-static' }, renderMarkdown(full.case_md)),
      full.template_md ? h('details', {}, h('summary', {}, 'Template'), h('pre', { class: 'code' }, full.template_md)) : null));
    preview.scrollIntoView({ behavior: 'smooth' });
  };

  const unassigned = cases.filter((c) => !tasks.some((t) => t.case_id === c.id)).length;
  const sorted = [...tasks].sort((x, y) => (caseById.get(x.case_id)?.external_id || '').localeCompare(caseById.get(y.case_id)?.external_id || ''));
  body.append(
    h('p', { class: 'muted' }, 'Dietitians write reports from case information. A submitted report becomes a report of type "dietitian" (author = the writer) in the Reports tab, and goes to blind review through Assignments like any other report; its writer is never assigned to review it.'),
    h('div', { class: 'card' },
      h('h2', {}, 'Import cases'),
      h('p', { class: 'muted' }, 'A JSON array or JSON Lines file. Cases whose external_id already exists are skipped. tools/nutriorion_to_reports.py writes this file (writing_cases.jsonl).'),
      h('details', {}, h('summary', {}, 'File format'), h('pre', { class: 'code' }, CASE_FORMAT)),
      h('div', { class: 'row' }, fileIn, importBtn), status),
    h('div', { class: 'card' },
      h('h2', {}, 'Automatic assignment'),
      h('p', { class: 'muted' }, `Tops up every case to the chosen number of writers. All cases of one patient (same group, e.g. Day 1 and Day 2) go to the same writer; otherwise fewest tasks first. Only the ticked dietitians get tasks, so assessors can be left out. ${unassigned} case(s) have no writer yet; ${writers.length} active dietitians.`),
      writerPick,
      h('div', { class: 'row' }, h('label', {}, 'Writers per case ', perCase), h('label', {}, 'Cases ', batchSel), autoBtn)),
    h('div', { class: 'card' },
      h('h2', {}, 'Assign one case by hand'),
      h('div', { class: 'row' }, caseSel, writerSel, h('button', {
        type: 'button',
        onclick: async () => {
          try { await api.assignWriting(caseSel.value, writerSel.value, ctx.user.id); toast('Assigned.', 'ok'); rerender(); } catch (e) { toast(/duplicate/.test(e.message) ? 'That dietitian already has this case.' : errText(e), 'error'); }
        },
      }, 'Assign'))),
    preview,
    h('h2', {}, `Writing tasks (${tasks.length})`),
    table(['Case', 'Writer', 'Status', 'Updated', 'Active time', ''],
      sorted.map((t) => {
        const c = caseById.get(t.case_id); const p = profById.get(t.writer_id);
        return h('tr', {},
          h('td', {}, c?.title, h('div', { class: 'muted small mono' }, c?.external_id)),
          h('td', {}, p?.display_name || p?.email),
          h('td', {}, statusBadge(t.status)),
          h('td', { class: 'muted small' }, fmtDate(t.submitted_at || (t.status !== 'assigned' ? t.updated_at : t.assigned_at))),
          h('td', { class: 'small' }, t.status === 'assigned' ? '' : fmtMinutes(t.active_seconds)),
          h('td', { class: 'right' },
            h('a', { href: `#write-${t.id}` }, 'View'), ' ',
            t.status === 'submitted' ? h('button', {
              class: 'link', type: 'button',
              onclick: async () => {
                if (!(await ask('Reopen this report so the dietitian can change it? The report made from it is withdrawn from review (only possible while no review of it has started). The submitted text is kept in the history.', { okLabel: 'Reopen' }))) return;
                try { await api.reopenWriting(t.id); rerender(); } catch (e) { toast(errText(e), 'error', 8000); }
              },
            }, 'Reopen') : h('button', {
              class: 'link danger', type: 'button',
              onclick: async () => {
                const warn = t.status === 'in_progress' ? ' The dietitian has started writing; the draft will be deleted.' : '';
                if (!(await ask(`Remove this writing task?${warn}`, { okLabel: 'Remove', danger: true }))) return;
                try { await api.deleteWritingTask(t.id); rerender(); } catch (e) { toast(errText(e), 'error'); }
              },
            }, 'Remove')));
      })),
    h('h2', {}, `Cases (${cases.length})`),
    table(['External id', 'Title', 'Patient', 'Batch', 'Writers', ''],
      cases.map((c) => {
        const mine = tasks.filter((t) => t.case_id === c.id);
        return h('tr', {},
          h('td', { class: 'mono small' }, c.external_id),
          h('td', {}, c.title),
          h('td', { class: 'mono small' }, c.case_group || ''),
          h('td', {}, c.batch || ''),
          h('td', {}, `${mine.filter((t) => t.status === 'submitted').length} / ${mine.length} submitted`),
          h('td', { class: 'right' }, h('button', { class: 'link', type: 'button', onclick: () => showCase(c) }, 'Preview')));
      })));
}

// ------------------------------------------------------------------ rubrics
async function rubrics(body) {
  const [rubs, assignments] = await Promise.all([api.listRubrics(), api.listAssignments()]);
  const name = h('input', { type: 'text', placeholder: 'nutriorion-review' });
  const version = h('input', { type: 'text', placeholder: '1', style: { width: '6em' } });
  const json = h('textarea', { rows: 14, class: 'mono text-in', placeholder: '{ "title": "...", "sections": [ ... ] }' });
  const msgs = h('div', {});
  const previewBox = h('div', {});

  const parse = () => {
    msgs.replaceChildren();
    let def;
    try { def = JSON.parse(json.value); } catch (e) { msgs.append(h('div', { class: 'error-box' }, `Not valid JSON: ${e.message}`)); return null; }
    const errs = validateDefinition(def);
    if (errs.length) { msgs.append(h('div', { class: 'error-box' }, h('ul', {}, errs.map((e) => h('li', {}, e))))); return null; }
    return def;
  };

  const showPreview = (def) => previewBox.replaceChildren(h('div', { class: 'card' },
    h('div', { class: 'row spread' }, h('h3', {}, `Preview: ${def.title || ''}`), h('button', { class: 'link', type: 'button', onclick: () => previewBox.replaceChildren() }, 'Close')),
    renderForm(def, {}, {})));

  body.append(
    h('h2', {}, 'Rubrics'),
    table(['Name', 'Version', 'Questions', 'Used by', ''],
      rubs.map((r) => {
        const used = assignments.filter((a) => a.rubric_id === r.id);
        const started = used.filter((a) => a.status !== 'assigned').length;
        const nq = (r.definition.sections || []).reduce((n, s) => n + (s.questions || []).length, 0);
        return h('tr', {},
          h('td', {}, r.name, r.is_default ? h('span', { class: 'badge' }, 'default') : null),
          h('td', {}, r.version), h('td', {}, nq),
          h('td', {}, `${used.length} assignments (${started} started)`),
          h('td', { class: 'right' },
            h('button', { class: 'link', type: 'button', onclick: () => showPreview(r.definition) }, 'Preview'),
            h('button', { class: 'link', type: 'button', onclick: () => { json.value = JSON.stringify(r.definition, null, 2); name.value = r.name; version.value = ''; json.scrollIntoView({ behavior: 'smooth' }); } }, 'Copy as new version'),
            r.is_default ? null : h('button', {
              class: 'link', type: 'button',
              onclick: async () => { try { await api.setDefaultRubric(r.id); rerender(); } catch (e) { toast(errText(e), 'error'); } },
            }, 'Make default'),
            h('button', {
              class: 'link', type: 'button',
              onclick: async () => {
                const others = rubs.filter((x) => x.id !== r.id);
                if (!others.length) { toast('No other rubric to move to.', 'error'); return; }
                const target = await askChoice(`Move every not-started assignment from "${r.name} v${r.version}" to:`,
                  others.map((x) => ({ value: x.id, label: `${x.name} v${x.version}` })), { okLabel: 'Move' });
                const to = others.find((x) => x.id === target);
                if (!to) return;
                try { const moved = await api.switchUnstarted(r.id, to.id); toast(`Moved ${moved.length} assignments to ${to.name} v${to.version}.`, 'ok'); rerender(); } catch (e) { toast(errText(e), 'error'); }
              },
            }, 'Move unstarted…')));
      })),
    h('p', { class: 'muted small' }, 'A rubric that already has answers cannot be edited; save a new version and move the not-started assignments to it.'),
    previewBox,
    h('div', { class: 'card' },
      h('h2', {}, 'New rubric version'),
      h('p', { class: 'muted' }, 'Paste the rubric JSON. Question types: scale, single, multi, text. See examples/rubric_draft.json.'),
      h('div', { class: 'row' }, h('label', {}, 'Name ', name), h('label', {}, 'Version ', version)),
      json, msgs,
      h('div', { class: 'row' },
        h('button', { type: 'button', onclick: () => { const d = parse(); if (d) showPreview(d); } }, 'Check and preview'),
        h('button', {
          class: 'primary', type: 'button',
          onclick: async () => {
            const d = parse();
            if (!d) return;
            if (!name.value.trim() || !version.value.trim()) { toast('Give the rubric a name and a version.', 'error'); return; }
            try { await api.createRubric(name.value.trim(), version.value.trim(), d); toast('Rubric saved.', 'ok'); rerender(); } catch (e) { toast(/duplicate/.test(e.message) ? 'That name and version already exist.' : errText(e), 'error'); }
          },
        }, 'Save rubric'))));
}

// ------------------------------------------------------------------ export
async function exportTab(body) {
  const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const onlySubmitted = h('input', { type: 'checkbox', checked: true });
  const getRows = async () => {
    const rows = await api.exportRows();
    return onlySubmitted.checked ? rows.filter((r) => r.status === 'submitted') : rows;
  };
  const btn = (label, fn) => h('button', {
    type: 'button',
    onclick: async (e) => { e.target.disabled = true; try { await fn(); } catch (err) { toast(errText(err), 'error', 8000); } finally { e.target.disabled = false; } },
  }, label);

  body.append(h('div', { class: 'card' },
    h('h2', {}, 'Download'),
    h('label', { class: 'choice' }, onlySubmitted, h('span', {}, 'Submitted reviews only')),
    h('div', { class: 'stack' },
      h('div', {}, btn('Reviews (wide CSV)', async () => {
        const [rows, rubs] = await Promise.all([getRows(), api.listRubrics()]);
        const { header, rows: out } = reviewsWide(rows, rubs);
        download(`reviews_wide_${stamp()}.csv`, toCSV(header, out));
      }), h('span', { class: 'muted small' }, ' One row per review, one column per question. Includes report source.')),
      h('div', {}, btn('Reviews (long CSV)', async () => {
        const { header, rows: out } = reviewsLong(await getRows());
        download(`reviews_long_${stamp()}.csv`, toCSV(header, out));
      }), h('span', { class: 'muted small' }, ' One row per answer; easiest for R / pandas.')),
      h('div', {}, btn('Comments (CSV)', async () => {
        const [rows, comments] = await Promise.all([api.exportRows(), api.allComments()]);
        const byA = new Map(rows.map((r) => [r.assignment_id, r]));
        const keep = onlySubmitted.checked ? new Set(rows.filter((r) => r.status === 'submitted').map((r) => r.assignment_id)) : null;
        const out = comments.filter((c) => !keep || keep.has(c.assignment_id)).map((c) => ({
          comment_id: c.id, assignment_id: c.assignment_id,
          report_external_id: byA.get(c.assignment_id)?.report_external_id,
          reviewer_email: byA.get(c.assignment_id)?.reviewer_email,
          quote: c.quote, body: c.body, created_at: c.created_at, updated_at: c.updated_at,
        }));
        download(`comments_${stamp()}.csv`, toCSV(COMMENT_COLS, out));
      }), h('span', { class: 'muted small' }, ' Passage comments with the quoted text.')),
      h('div', {}, btn('Everything (JSON)', async () => {
        const [rows, comments, rubs, history] = await Promise.all([api.exportRows(), api.allComments(), api.listRubrics(), api.reviewHistory()]);
        download(`nutrireview_full_${stamp()}.json`, JSON.stringify({ exported_at: new Date().toISOString(), rubrics: rubs, reviews: rows, comments, submission_history: history }, null, 2), 'application/json');
      }), h('span', { class: 'muted small' }, ' Full dump including rubric definitions and every submitted version (for archiving).')))));
}

// A dietitian writes a report: the case information on the left, a Markdown
// editor (with preview) on the right. Autosaves; submitting turns the text into a
// report that goes into blind review, and locks it.
import * as api from '../api.js';
import { h, renderMarkdown, toast, errText, fmtDate, statusBadge, ask } from '../util.js';
import { cleanReportText } from '../reports.js';

const AUTOSAVE_MS = 15000;
const IDLE_MS = 120000;
export const MIN_CHARS = 200; // same limit as submit_writing() in schema.sql

export async function writeView(main, ctx, id) {
  const t = await api.getWritingTask(id);
  if (!t) {
    main.append(h('div', { class: 'error-box' }, 'Writing task not found, or it is not assigned to you.'), h('a', { href: '#home' }, 'Back to my tasks'));
    return null;
  }
  const isOwner = t.writer_id === ctx.user.id;
  const submitted = t.status === 'submitted';
  const readOnly = submitted || !isOwner;
  const template = t.case.template_md || '';
  let text = t.body_md ?? template;

  // ------------------------------------------------ save state
  let dirty = false;
  let saving = null;
  let pendingSeconds = 0;
  let lastActivity = Date.now();
  const saveState = h('span', { class: 'save-state muted' }, readOnly ? '' : (t.body_md == null ? 'Not started' : 'All changes saved'));
  const counter = h('span', { class: 'muted small' });
  const updateCounter = () => { counter.textContent = `${cleanReportText(text).length.toLocaleString()} characters`; };

  const markDirty = () => {
    if (readOnly) return;
    dirty = true;
    saveState.textContent = 'Unsaved changes';
    saveState.className = 'save-state warn';
  };

  async function save({ quiet = true } = {}) {
    if (readOnly) return true;
    if (saving) await saving;
    if (!dirty && pendingSeconds < 30 && quiet) return true;
    if (!dirty && t.body_md == null) return true; // only time passed on an untouched template: nothing to keep yet
    const secs = pendingSeconds;
    const snapshot = text;
    dirty = false;
    saveState.textContent = 'Saving…';
    saveState.className = 'save-state muted';
    saving = (async () => {
      try {
        await api.saveWriting(id, snapshot, secs);
        t.body_md = snapshot;
        pendingSeconds -= secs;
        saveState.textContent = `Saved ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
        return true;
      } catch (e) {
        dirty = true;
        saveState.textContent = 'Not saved — check your connection';
        saveState.className = 'save-state error';
        if (!quiet) toast(errText(e), 'error', 8000);
        return false;
      } finally {
        saving = null;
      }
    })();
    return saving;
  }

  // ------------------------------------------------ case pane
  const casePane = h('section', { class: 'report-pane', 'aria-label': 'Case information' },
    h('h1', {}, t.case.title),
    h('p', { class: 'muted small' }, 'Write your report from the information below. It will be reviewed by other dietitians without your name.'),
    h('div', { class: 'case case-static' }, renderMarkdown(t.case.case_md)));

  // ------------------------------------------------ editor pane
  const ta = h('textarea', {
    class: 'text-in mono writer-editor', rows: 28, value: text, disabled: readOnly, spellcheck: 'true',
    'aria-label': 'Report text (Markdown)',
    oninput: (e) => { text = e.target.value; updateCounter(); markDirty(); },
  });
  const preview = h('div', { class: 'writer-preview report-body', hidden: true });
  const tabEdit = h('button', { type: 'button', class: 'tab-btn active', onclick: () => showTab('edit') }, 'Write');
  const tabPrev = h('button', { type: 'button', class: 'tab-btn', onclick: () => showTab('preview') }, 'Preview');
  function showTab(which) {
    const prev = which === 'preview';
    if (prev) preview.replaceChildren(renderMarkdown(cleanReportText(text)));
    preview.hidden = !prev;
    ta.hidden = prev;
    tabEdit.classList.toggle('active', !prev);
    tabPrev.classList.toggle('active', prev);
  }

  const help = h('details', { class: 'small muted writer-help' },
    h('summary', {}, 'Formatting help'),
    h('ul', {},
      h('li', {}, 'Keep the headings of the template (lines starting with ##), so all reports look alike to reviewers.'),
      h('li', {}, 'Notes between <!-- and --> are guidance only. They are removed when you submit, so you can leave them in.'),
      h('li', {}, 'Write from your own clinical judgment. Do not use ChatGPT or other AI tools for this report.'),
      h('li', {}, 'Tables: one row per line, cells separated by | . Add rows by copying a line.'),
      h('li', {}, 'Numbered list: "1. ", bullet list: "- ". Bold: **text**.'),
      h('li', {}, 'Do not sign the report or mention your name, credentials or workplace.')));

  const submitBtn = h('button', {
    class: 'primary', type: 'button', hidden: readOnly,
    onclick: async () => {
      const body = cleanReportText(text);
      if (template && body === cleanReportText(template)) { toast('The report is still the empty template.', 'error'); return; }
      if (body.length < MIN_CHARS) { toast(`The report is too short (at least ${MIN_CHARS} characters).`, 'error'); return; }
      if (!(await ask('Submit this report? It will go to other dietitians for review, and you will not be able to change it afterwards.', { okLabel: 'Submit report' }))) return;
      submitBtn.disabled = true;
      dirty = true;
      const ok = await save({ quiet: false });
      if (!ok) { submitBtn.disabled = false; return; }
      try {
        await api.submitWriting(id);
        toast('Report submitted. Thank you!', 'ok');
        const mine = await api.myWritingTasks(ctx.user.id);
        const next = mine.find((x) => x.status !== 'submitted');
        location.hash = next ? `#write-${next.id}` : '#home';
      } catch (e) {
        submitBtn.disabled = false;
        toast(errText(e), 'error', 8000);
      }
    },
  }, 'Submit report');

  const banner = submitted
    ? h('div', { class: 'banner ok' }, `Submitted ${fmtDate(t.submitted_at)}. This report is locked; contact the study team if you need to change it.`)
    : !isOwner ? h('div', { class: 'banner' }, `Read-only view of ${t.writer?.display_name || t.writer?.email || 'a writer'}'s report.`) : null;

  const editorPane = h('section', { class: 'rubric-pane', 'aria-label': 'Your report' },
    h('div', { class: 'rubric-head' }, h('a', { href: '#home' }, '← My tasks'), statusBadge(t.status), saveState),
    banner,
    h('div', { class: 'row spread' }, h('div', { class: 'tab-row' }, tabEdit, tabPrev), counter),
    ta, preview, readOnly ? null : help,
    h('div', { class: 'row submit-row' },
      readOnly ? null : h('button', { type: 'button', onclick: () => { dirty = true; save({ quiet: false }); } }, 'Save draft'),
      submitBtn));

  main.classList.add('review-layout');
  main.append(casePane, editorPane);
  updateCounter();
  if (readOnly) showTab('preview');

  // ------------------------------------------------ timers and lifecycle
  const activity = () => { lastActivity = Date.now(); };
  const evts = ['mousemove', 'keydown', 'scroll', 'click', 'touchstart'];
  evts.forEach((e) => window.addEventListener(e, activity, { passive: true }));
  const tick = setInterval(() => {
    if (!readOnly && document.visibilityState === 'visible' && Date.now() - lastActivity < IDLE_MS) pendingSeconds += 1;
  }, 1000);
  const autosave = setInterval(() => save(), AUTOSAVE_MS);
  const onHide = () => { if (document.visibilityState === 'hidden') save(); };
  document.addEventListener('visibilitychange', onHide);
  const onUnload = (e) => { if (dirty && !readOnly) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', onUnload);

  return () => {
    save();
    clearInterval(tick);
    clearInterval(autosave);
    evts.forEach((e) => window.removeEventListener(e, activity));
    document.removeEventListener('visibilitychange', onHide);
    window.removeEventListener('beforeunload', onUnload);
  };
}

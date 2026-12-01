// One review: the report on the left, the rubric and comments on the right.
// Autosaves while the reviewer works; submit locks the review.
import * as api from '../api.js';
import { h, renderMarkdown, toast, errText, fmtDate, statusBadge, ask } from '../util.js';
import { renderForm, flagMissing } from '../form.js';
import { missingRequired, pruneAnswers } from '../rubric.js';

const AUTOSAVE_MS = 15000;
const IDLE_MS = 120000; // time counts only while the reviewer was active in the last 2 min

export async function reviewView(main, ctx, id) {
  const a = await api.getAssignment(id);
  if (!a) {
    main.append(h('div', { class: 'error-box' }, 'Review not found, or it is not assigned to you.'), h('a', { href: '#home' }, 'Back to my reviews'));
    return null;
  }
  const isOwner = a.reviewer_id === ctx.user.id;
  let submitted = a.status === 'submitted';
  const readOnly = () => submitted || !isOwner;
  const def = a.rubric.definition;
  const answers = { ...(a.answers || {}) };
  let overall = a.overall_comment || '';
  let comments = await api.listComments(id);

  // ------------------------------------------------ save state
  let dirty = false;
  let saving = null;
  let pendingSeconds = 0;
  let lastActivity = Date.now();
  const saveState = h('span', { class: 'save-state muted' }, submitted ? '' : 'All changes saved');

  const markDirty = () => {
    if (readOnly()) return;
    dirty = true;
    saveState.textContent = 'Unsaved changes';
    saveState.className = 'save-state warn';
  };

  async function save({ quiet = true } = {}) {
    if (readOnly()) return true;
    if (saving) await saving;
    if (!dirty && pendingSeconds < 30 && quiet) return true;
    const secs = pendingSeconds;
    const snapshot = pruneAnswers(def, answers);
    dirty = false;
    saveState.textContent = 'Saving…';
    saveState.className = 'save-state muted';
    saving = (async () => {
      try {
        await api.saveReview(id, snapshot, overall, secs);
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

  // ------------------------------------------------ report pane
  const reportBody = renderMarkdown(a.report.body_md);
  reportBody.classList.add('report-body');
  const reportPane = h('section', { class: 'report-pane', 'aria-label': 'Report' },
    h('h1', {}, a.report.title),
    a.report.case_md ? h('details', { class: 'case', open: true },
      h('summary', {}, 'Case information'), renderMarkdown(a.report.case_md)) : null,
    reportBody);

  // Selecting text in the report offers a comment on that passage.
  const selBtn = h('button', { class: 'sel-comment primary', hidden: true, type: 'button' }, 'Comment on selection');
  let pendingQuote = null;
  const onSelect = () => {
    if (readOnly()) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) { selBtn.hidden = true; return; }
    const range = sel.getRangeAt(0);
    if (!reportBody.contains(range.commonAncestorContainer)) { selBtn.hidden = true; return; }
    const quote = range.toString().trim();
    if (!quote) { selBtn.hidden = true; return; }
    const block = topBlock(reportBody, range.startContainer);
    pendingQuote = { quote: quote.slice(0, 2000), anchor: { block: block == null ? null : block } };
    const rect = range.getBoundingClientRect();
    selBtn.style.top = `${window.scrollY + rect.bottom + 6}px`;
    selBtn.style.left = `${window.scrollX + rect.left}px`;
    selBtn.hidden = false;
  };
  document.addEventListener('selectionchange', onSelect);
  selBtn.addEventListener('mousedown', (e) => e.preventDefault()); // keep the selection
  selBtn.addEventListener('click', () => {
    selBtn.hidden = true;
    if (pendingQuote) openCommentEditor(pendingQuote);
  });

  // ------------------------------------------------ comments
  const commentList = h('div', { class: 'comment-list' });
  const editorSlot = h('div', {});

  function drawHighlights() {
    reportBody.querySelectorAll('mark[data-cid]').forEach((m) => m.replaceWith(...m.childNodes));
    reportBody.normalize();
    for (const c of comments) {
      if (!c.quote) continue;
      const scope = c.anchor?.block != null ? reportBody.children[c.anchor.block] : null;
      if (!(scope && highlight(scope, c.quote, c.id))) highlight(reportBody, c.quote, c.id);
    }
  }

  function drawComments() {
    commentList.replaceChildren(...(comments.length ? comments.map((c) => h('div', { class: 'comment', 'data-cid': c.id },
      c.quote ? h('blockquote', {
        onclick: () => reportBody.querySelector(`mark[data-cid="${c.id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
      }, c.quote.length > 240 ? `${c.quote.slice(0, 240)}…` : c.quote) : null,
      h('div', { class: 'comment-body' }, c.body),
      readOnly() ? null : h('div', { class: 'comment-actions' },
        h('button', { class: 'link', type: 'button', onclick: () => openCommentEditor(c) }, 'Edit'),
        h('button', {
          class: 'link danger', type: 'button',
          onclick: async () => {
            if (!(await ask('Delete this comment?', { okLabel: 'Delete', danger: true }))) return;
            try { await api.deleteComment(c.id); comments = comments.filter((x) => x.id !== c.id); drawComments(); drawHighlights(); } catch (e) { toast(errText(e), 'error'); }
          },
        }, 'Delete'))))
      : [h('p', { class: 'muted small' }, readOnly() ? 'No comments.' : 'Select text in the report to comment on a specific passage.')]));
  }

  function openCommentEditor(target) {
    const existing = target.id ? target : null;
    const ta = h('textarea', { rows: 3, class: 'text-in', value: existing ? existing.body : '' });
    const box = h('div', { class: 'comment-editor' },
      target.quote ? h('blockquote', {}, target.quote.length > 240 ? `${target.quote.slice(0, 240)}…` : target.quote) : null,
      ta,
      h('div', { class: 'row' },
        h('button', {
          class: 'primary', type: 'button',
          onclick: async () => {
            const body = ta.value.trim();
            if (!body) { toast('Write a comment first.', 'error'); return; }
            try {
              if (existing) {
                const upd = await api.updateComment(existing.id, body);
                comments = comments.map((x) => (x.id === upd.id ? upd : x));
              } else {
                comments.push(await api.addComment(id, target.quote, target.anchor, body));
              }
              editorSlot.replaceChildren();
              drawComments(); drawHighlights();
            } catch (e) { toast(errText(e), 'error'); }
          },
        }, 'Save comment'),
        h('button', { class: 'link', type: 'button', onclick: () => editorSlot.replaceChildren() }, 'Cancel')));
    editorSlot.replaceChildren(box);
    box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    ta.focus();
  }

  // ------------------------------------------------ rubric pane
  const formEl = renderForm(def, answers, { readOnly: readOnly(), onChange: markDirty });
  const overallTa = h('textarea', {
    rows: 4, class: 'text-in', value: overall, disabled: readOnly(),
    oninput: (e) => { overall = e.target.value; markDirty(); },
  });

  const submitBtn = h('button', {
    class: 'primary', type: 'button', hidden: readOnly(),
    onclick: async () => {
      const missing = missingRequired(def, answers);
      if (missing.length) {
        flagMissing(formEl, missing);
        toast(`Please answer the ${missing.length} required question${missing.length > 1 ? 's' : ''} marked in red.`, 'error');
        return;
      }
      if (!(await ask('Submit this review? You will not be able to change it afterwards.', { okLabel: 'Submit review' }))) return;
      submitBtn.disabled = true;
      dirty = true;
      const ok = await save({ quiet: false });
      if (!ok) { submitBtn.disabled = false; return; }
      try {
        await api.submitReview(id);
        submitted = true;
        toast('Review submitted. Thank you!', 'ok');
        const mine = await api.myAssignments(ctx.user.id);
        const next = mine.find((r) => r.status !== 'submitted');
        location.hash = next ? `#review-${next.id}` : '#home';
      } catch (e) {
        submitBtn.disabled = false;
        toast(errText(e), 'error', 8000);
      }
    },
  }, 'Submit review');

  const banner = submitted
    ? h('div', { class: 'banner ok' }, `Submitted ${fmtDate(a.submitted_at)}. This review is locked; contact the study team if you need to change it.`)
    : !isOwner ? h('div', { class: 'banner' }, `Read-only view of ${a.reviewer?.display_name || a.reviewer?.email || 'a reviewer'}'s review.`) : null;

  const rubricPane = h('section', { class: 'rubric-pane', 'aria-label': 'Review form' },
    h('div', { class: 'rubric-head' }, h('a', { href: '#home' }, '← My reviews'), statusBadge(a.status), saveState),
    banner,
    def.title ? h('h2', {}, def.title) : null,
    formEl,
    h('fieldset', { class: 'rubric-section' }, h('legend', {}, 'Comments on specific passages'), commentList, editorSlot),
    h('fieldset', { class: 'rubric-section' }, h('legend', {}, 'Overall comments (optional)'), overallTa),
    h('div', { class: 'row submit-row' },
      readOnly() ? null : h('button', { type: 'button', onclick: () => { dirty = true; save({ quiet: false }); } }, 'Save draft'),
      submitBtn));

  main.classList.add('review-layout');
  main.append(reportPane, rubricPane);
  document.body.append(selBtn);
  drawComments();
  drawHighlights();

  // ------------------------------------------------ timers and lifecycle
  const activity = () => { lastActivity = Date.now(); };
  const evts = ['mousemove', 'keydown', 'scroll', 'click', 'touchstart'];
  evts.forEach((e) => window.addEventListener(e, activity, { passive: true }));
  const tick = setInterval(() => {
    if (!readOnly() && document.visibilityState === 'visible' && Date.now() - lastActivity < IDLE_MS) pendingSeconds += 1;
  }, 1000);
  const autosave = setInterval(() => save(), AUTOSAVE_MS);
  const onHide = () => { if (document.visibilityState === 'hidden') save(); };
  document.addEventListener('visibilitychange', onHide);
  const onUnload = (e) => { if (dirty && !readOnly()) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', onUnload);

  return () => {
    save();
    clearInterval(tick);
    clearInterval(autosave);
    evts.forEach((e) => window.removeEventListener(e, activity));
    document.removeEventListener('visibilitychange', onHide);
    document.removeEventListener('selectionchange', onSelect);
    window.removeEventListener('beforeunload', onUnload);
    selBtn.remove();
  };
}

// Index of the top-level block of the report that contains node.
function topBlock(container, node) {
  let n = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
  while (n && n.parentElement !== container) n = n.parentElement;
  return n ? Array.prototype.indexOf.call(container.children, n) : null;
}

// Wrap the first occurrence of quote inside root with <mark> elements (one per
// text node it spans). Returns false if the quote is not found.
function highlight(root, quote, cid) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  let text = '';
  while (walker.nextNode()) {
    nodes.push({ node: walker.currentNode, start: text.length });
    text += walker.currentNode.nodeValue;
  }
  const idx = text.indexOf(quote);
  if (idx < 0) return false;
  const end = idx + quote.length;
  for (const { node, start } of nodes) {
    const nEnd = start + node.nodeValue.length;
    if (nEnd <= idx || start >= end) continue;
    const s = Math.max(idx, start) - start;
    const e = Math.min(end, nEnd) - start;
    if (e <= s) continue;
    const r = document.createRange();
    r.setStart(node, s);
    r.setEnd(node, e);
    const mark = document.createElement('mark');
    mark.dataset.cid = cid;
    r.surroundContents(mark);
  }
  return true;
}

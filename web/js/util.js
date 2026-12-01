// Small DOM helpers.
import { marked, DOMPurify } from './lib.js';

export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'html') el.innerHTML = v; // callers pass sanitized HTML only
    else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected') el[k] = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function renderMarkdown(md) {
  const div = h('div', { class: 'md' });
  div.innerHTML = DOMPurify.sanitize(marked.parse(md || '', { gfm: true, breaks: false }));
  // Links in reports open in a new tab and never navigate away from the review.
  div.querySelectorAll('a').forEach((a) => { a.target = '_blank'; a.rel = 'noopener noreferrer'; });
  return div;
}

export function toast(msg, kind = 'info', ms = 4000) {
  let box = document.getElementById('toasts');
  if (!box) { box = h('div', { id: 'toasts' }); document.body.append(box); }
  const t = h('div', { class: `toast toast-${kind}`, role: 'status' }, msg);
  box.append(t);
  setTimeout(() => t.remove(), ms);
}

export function fmtDate(s) {
  if (!s) return '';
  const d = new Date(s);
  return d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function fmtMinutes(sec) {
  if (sec == null) return '';
  return `${Math.round(sec / 6) / 10} min`;
}

export function median(xs) {
  const a = xs.filter((x) => x != null).sort((p, q) => p - q);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

export function download(filename, text, type = 'text/csv;charset=utf-8') {
  if (window.NUTRIREVIEW_CONFIG?.demo) {
    const max = 20000;
    showText(filename, text.length > max ? `${text.slice(0, max)}\n… (truncated)` : text,
      'Demo mode: this page cannot save files, so the file content is shown here instead. The real site downloads it.');
    return;
  }
  const blob = new Blob([type.startsWith('text/csv') ? '﻿' + text : text], { type });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Errors raised by our SQL functions start with "NUTRIREVIEW: "; show the rest.
export function errText(e) {
  const m = e?.message || String(e);
  return m.replace(/^.*?NUTRIREVIEW:\s*/, '');
}

export const STATUS_LABEL = { assigned: 'Not started', in_progress: 'In progress', submitted: 'Submitted' };

export function statusBadge(status) {
  return h('span', { class: `badge badge-${status}` }, STATUS_LABEL[status] || status);
}

// ------------------------------------------------------------ in-page dialogs
// Used instead of window.confirm/prompt, which embedded viewers suppress.
function openDialog({ title, body, okLabel = 'OK', cancelLabel = 'Cancel', danger = false, getValue = () => true, focus = null }) {
  return new Promise((resolve) => {
    const prev = document.activeElement;
    let backdrop;
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); close(null); } };
    function close(val) {
      backdrop.remove();
      document.removeEventListener('keydown', onKey, true);
      if (prev && typeof prev.focus === 'function') prev.focus();
      resolve(val);
    }
    const ok = h('button', { type: 'submit', class: danger ? 'danger-fill' : 'primary' }, okLabel);
    const form = h('form', {
      class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title || okLabel,
      onsubmit: (e) => { e.preventDefault(); close(getValue()); },
    },
    title ? h('h2', {}, title) : null,
    body,
    h('div', { class: 'modal-actions' },
      cancelLabel ? h('button', { type: 'button', 'data-role': 'cancel', onclick: () => close(null) }, cancelLabel) : null,
      ok));
    backdrop = h('div', { class: 'modal-backdrop', onclick: (e) => { if (e.target === backdrop) close(null); } }, form);
    document.addEventListener('keydown', onKey, true);
    document.body.append(backdrop);
    (focus || ok).focus();
  });
}

// Resolves true when confirmed.
export async function ask(message, { title, okLabel = 'OK', danger = false } = {}) {
  return (await openDialog({ title, body: h('p', {}, message), okLabel, danger })) === true;
}

// Resolves the entered text, or null when cancelled.
export function askText(message, initial = '', { title, okLabel = 'Save' } = {}) {
  const input = h('input', { type: 'text', class: 'text-in', value: initial });
  return openDialog({ title, body: h('label', { class: 'modal-field' }, message, input), okLabel, getValue: () => input.value, focus: input });
}

// Resolves the chosen option value, or null when cancelled.
export function askChoice(message, options, { title, okLabel = 'OK' } = {}) {
  const select = h('select', {}, options.map((o) => h('option', { value: o.value }, o.label)));
  return openDialog({ title, body: h('label', { class: 'modal-field' }, message, select), okLabel, getValue: () => select.value, focus: select });
}

// Shows text the reader can copy.
export function showText(title, text, note) {
  const ta = h('textarea', { class: 'text-in mono', rows: 12, readonly: true, value: text });
  const copy = h('button', {
    type: 'button',
    onclick: async () => {
      try { await navigator.clipboard.writeText(text); copy.textContent = 'Copied'; } catch { ta.focus(); ta.select(); copy.textContent = 'Press Ctrl/⌘+C to copy'; }
    },
  }, 'Copy');
  return openDialog({
    title, okLabel: 'Close', cancelLabel: null,
    body: h('div', { class: 'modal-field' }, note ? h('p', { class: 'muted small' }, note) : null, ta, h('div', {}, copy)),
  });
}

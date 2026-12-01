// Renders a rubric definition as a form. The questionnaire is data, so a new
// rubric version needs no code change.
import { h, renderMarkdown } from './util.js';
import { allQuestions, isVisible, scaleValues, NA } from './rubric.js';

// answers: object mutated in place. onChange(): called after every edit.
export function renderForm(def, answers, { readOnly = false, onChange = () => {} } = {}) {
  const blocks = new Map();
  const refresh = () => {
    for (const q of allQuestions(def)) {
      const el = blocks.get(q.id);
      if (el) el.hidden = !isVisible(q, answers);
    }
  };
  const changed = () => { refresh(); onChange(); };

  const form = h('form', { class: 'rubric', onsubmit: (e) => e.preventDefault() });
  if (def.instructions_md) form.append(h('div', { class: 'rubric-instructions' }, renderMarkdown(def.instructions_md)));

  for (const s of def.sections || []) {
    const sec = h('fieldset', { class: 'rubric-section' }, h('legend', {}, s.title));
    if (s.description_md) sec.append(renderMarkdown(s.description_md));
    for (const q of s.questions || []) {
      const block = h('div', { class: 'q', id: `q-${q.id}`, 'data-qid': q.id },
        h('div', { class: 'q-label' }, q.label, q.required ? h('span', { class: 'req', title: 'Required' }, ' *') : null),
        q.help ? h('div', { class: 'q-help' }, q.help) : null,
        renderInput(q, answers, readOnly, changed));
      blocks.set(q.id, block);
      sec.append(block);
    }
    form.append(sec);
  }
  refresh();
  return form;
}

function renderInput(q, answers, readOnly, changed) {
  const name = `q_${q.id}`;
  if (q.type === 'scale') {
    const opts = scaleValues(q).map((v) => ({ value: v, label: String(q.labels?.[v] ?? v) }));
    if (q.allow_na) opts.push({ value: NA, label: q.na_label || 'N/A' });
    const row = h('div', { class: 'scale', role: 'radiogroup' },
      q.min_label ? h('span', { class: 'scale-end' }, q.min_label) : null,
      opts.map((o) => h('label', { class: `scale-pt${o.value === NA ? ' scale-na' : ''}` },
        h('input', {
          type: 'radio', name, value: String(o.value), checked: answers[q.id] === o.value, disabled: readOnly,
          onchange: () => { answers[q.id] = o.value; changed(); },
        }),
        h('span', {}, o.label))),
      q.max_label ? h('span', { class: 'scale-end' }, q.max_label) : null);
    return row;
  }
  if (q.type === 'single') {
    return h('div', { class: 'choices', role: 'radiogroup' }, q.options.map((o) => h('label', { class: 'choice' },
      h('input', {
        type: 'radio', name, value: o.value, checked: answers[q.id] === o.value, disabled: readOnly,
        onchange: () => { answers[q.id] = o.value; changed(); },
      }),
      h('span', {}, o.label))));
  }
  if (q.type === 'multi') {
    return h('div', { class: 'choices' }, q.options.map((o) => h('label', { class: 'choice' },
      h('input', {
        type: 'checkbox', name, value: o.value, checked: (answers[q.id] || []).includes(o.value), disabled: readOnly,
        onchange: (e) => {
          const cur = new Set(answers[q.id] || []);
          if (e.target.checked) cur.add(o.value); else cur.delete(o.value);
          // keep option order stable
          answers[q.id] = q.options.map((x) => x.value).filter((v) => cur.has(v));
          changed();
        },
      }),
      h('span', {}, o.label))));
  }
  // text
  const attrs = {
    name, disabled: readOnly, placeholder: q.placeholder || '',
    oninput: (e) => { answers[q.id] = e.target.value; changed(); },
  };
  if (q.multiline === false) return h('input', { ...attrs, type: 'text', class: 'text-in', value: answers[q.id] || '' });
  return h('textarea', { ...attrs, class: 'text-in', rows: q.rows || 3, value: answers[q.id] || '' });
}

// Mark unanswered required questions and scroll to the first one.
export function flagMissing(formEl, missingIds) {
  formEl.querySelectorAll('.q.missing').forEach((el) => el.classList.remove('missing'));
  for (const id of missingIds) formEl.querySelector(`[data-qid="${id}"]`)?.classList.add('missing');
  formEl.querySelector('.q.missing')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

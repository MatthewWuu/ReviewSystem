// Rubric (questionnaire) definitions: pure logic, no DOM. Mirrors the SQL helpers
// question_visible() and missing_required() in supabase/schema.sql.
//
// A rubric definition looks like:
// {
//   "title": "...", "instructions_md": "...",
//   "sections": [
//     { "id": "safety", "title": "Safety", "description_md": "...",
//       "questions": [
//         { "id": "safety_issue", "type": "single", "label": "...", "help": "...",
//           "required": true, "options": [{"value": "none", "label": "No"}, ...] },
//         { "id": "safety_detail", "type": "text", "label": "...", "required": true,
//           "show_if": {"question": "safety_issue", "in": ["minor", "serious"]} },
//         { "id": "accuracy", "type": "scale", "min": 1, "max": 5,
//           "min_label": "Many errors", "max_label": "Fully accurate", "allow_na": false }
//       ] } ] }
//
// Question types: scale (integer min..max, optional "NA"), single (one option),
// multi (array of options), text (free text; "multiline": false for one line).

export const QUESTION_TYPES = ['scale', 'single', 'multi', 'text'];
export const NA = 'NA';

export function allQuestions(def) {
  return (def?.sections || []).flatMap((s) => s.questions || []);
}

export function isEmpty(v) {
  return v == null || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0);
}

export function isVisible(q, answers) {
  const cond = q.show_if;
  if (!cond) return true;
  const v = answers?.[cond.question];
  if (v == null) return false;
  if (Array.isArray(v)) return v.some((x) => cond.in.includes(x));
  return cond.in.includes(v);
}

export function missingRequired(def, answers) {
  return allQuestions(def)
    .filter((q) => q.required && isVisible(q, answers) && isEmpty(answers?.[q.id]))
    .map((q) => q.id);
}

// Drop answers to questions that are hidden or no longer exist, so the stored
// record matches what the reviewer saw.
// Repeats until stable, because dropping one answer can hide a follow-up question.
export function pruneAnswers(def, answers) {
  let cur = { ...(answers || {}) };
  for (let i = 0; i < 20; i += 1) {
    const next = {};
    for (const q of allQuestions(def)) {
      if (isVisible(q, cur) && !isEmpty(cur[q.id])) next[q.id] = cur[q.id];
    }
    if (Object.keys(next).length === Object.keys(cur).length) return next;
    cur = next;
  }
  return cur;
}

export function scaleValues(q) {
  const vals = [];
  for (let v = q.min ?? 1; v <= (q.max ?? 5); v += 1) vals.push(v);
  return vals;
}

// Check a definition before saving it. Returns a list of human-readable errors.
export function validateDefinition(def) {
  const errs = [];
  if (!def || typeof def !== 'object' || Array.isArray(def)) return ['Definition must be a JSON object.'];
  if (!Array.isArray(def.sections) || def.sections.length === 0) errs.push('"sections" must be a non-empty array.');
  const seen = new Map();
  const idRe = /^[a-z][a-z0-9_]*$/;
  (def.sections || []).forEach((s, si) => {
    const where = `section ${si + 1}${s?.title ? ` ("${s.title}")` : ''}`;
    if (!s || typeof s !== 'object') { errs.push(`${where} is not an object.`); return; }
    if (!s.title) errs.push(`${where} needs a "title".`);
    if (!Array.isArray(s.questions) || s.questions.length === 0) errs.push(`${where} needs a non-empty "questions" array.`);
    (s.questions || []).forEach((q, qi) => {
      const qw = `${where}, question ${qi + 1}${q?.id ? ` ("${q.id}")` : ''}`;
      if (!q || typeof q !== 'object') { errs.push(`${qw} is not an object.`); return; }
      if (!idRe.test(q.id || '')) errs.push(`${qw}: "id" must be lower_snake_case.`);
      else if (seen.has(q.id)) errs.push(`${qw}: duplicate id "${q.id}".`);
      if (!q.label) errs.push(`${qw}: needs a "label".`);
      if (!QUESTION_TYPES.includes(q.type)) errs.push(`${qw}: "type" must be one of ${QUESTION_TYPES.join(', ')}.`);
      if (q.type === 'scale') {
        const min = q.min ?? 1; const max = q.max ?? 5;
        if (!Number.isInteger(min) || !Number.isInteger(max) || min >= max || max - min > 10) {
          errs.push(`${qw}: scale needs integer "min" < "max" (at most 11 points).`);
        }
      }
      if (q.type === 'single' || q.type === 'multi') {
        if (!Array.isArray(q.options) || q.options.length < 2) errs.push(`${qw}: needs at least 2 "options".`);
        const vals = (q.options || []).map((o) => o?.value);
        if (vals.some((v) => typeof v !== 'string' || !v)) errs.push(`${qw}: every option needs a string "value".`);
        if (new Set(vals).size !== vals.length) errs.push(`${qw}: option values must be unique.`);
      }
      if (q.show_if) {
        const parent = seen.get(q.show_if.question);
        if (!parent) errs.push(`${qw}: show_if must refer to an earlier question.`);
        else if (!Array.isArray(q.show_if.in) || q.show_if.in.length === 0) errs.push(`${qw}: show_if.in must be a non-empty array.`);
        else if (parent.options) {
          const pv = parent.options.map((o) => o.value);
          const bad = q.show_if.in.filter((v) => !pv.includes(v));
          if (bad.length) errs.push(`${qw}: show_if values not options of "${parent.id}": ${bad.join(', ')}.`);
        }
      }
      if (q.id && !seen.has(q.id)) seen.set(q.id, q);
    });
  });
  return errs;
}

// Human-readable answer for tables and exports.
export function formatAnswer(q, v) {
  if (isEmpty(v)) return '';
  if (q?.type === 'single') return (q.options || []).find((o) => o.value === v)?.label ?? String(v);
  if (q?.type === 'multi' && Array.isArray(v)) {
    return v.map((x) => (q.options || []).find((o) => o.value === x)?.label ?? x).join('; ');
  }
  return Array.isArray(v) ? v.join('; ') : String(v);
}

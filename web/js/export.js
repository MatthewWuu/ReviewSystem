// Turning review rows into CSV files. Pure logic, no DOM.
import { allQuestions } from './rubric.js';

export function csvCell(v) {
  if (v == null) return '';
  let s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  // Spreadsheet formula injection guard for text cells.
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCSV(header, rows) {
  const lines = [header.map(csvCell).join(',')];
  for (const r of rows) lines.push(header.map((h) => csvCell(r[h])).join(','));
  return `${lines.join('\r\n')}\r\n`;
}

const BASE_COLS = [
  'assignment_id', 'report_external_id', 'report_title', 'batch', 'source_type', 'source_label',
  'reviewer_email', 'reviewer_name', 'rubric_name', 'rubric_version', 'status',
  'assigned_at', 'started_at', 'submitted_at', 'active_seconds',
];

// One row per review; one column per question (raw stored values: scale numbers,
// option values, multi-select joined with ";"). Question columns follow rubric
// order; questions from several rubric versions are all included.
export function reviewsWide(exportRows, rubrics) {
  const qcols = [];
  const seen = new Set();
  for (const rub of rubrics) {
    for (const q of allQuestions(rub.definition)) {
      if (!seen.has(q.id)) { seen.add(q.id); qcols.push(q.id); }
    }
  }
  for (const r of exportRows) {
    for (const k of Object.keys(r.answers || {})) {
      if (!seen.has(k)) { seen.add(k); qcols.push(k); }
    }
  }
  const header = [...BASE_COLS, ...qcols.map((q) => `q_${q}`), 'overall_comment', 'n_comments'];
  const rows = exportRows.map((r) => {
    const row = {};
    for (const c of BASE_COLS) row[c] = r[c];
    for (const q of qcols) {
      const v = r.answers?.[q];
      row[`q_${q}`] = Array.isArray(v) ? v.join(';') : v;
    }
    row.overall_comment = r.overall_comment;
    row.n_comments = r.n_comments;
    return row;
  });
  return { header, rows };
}

// One row per (review, question): convenient for R / pandas analysis.
export function reviewsLong(exportRows) {
  const header = ['assignment_id', 'report_external_id', 'source_type', 'source_label', 'reviewer_email',
    'rubric_version', 'status', 'question_id', 'value'];
  const rows = [];
  for (const r of exportRows) {
    for (const [k, v] of Object.entries(r.answers || {})) {
      const vals = Array.isArray(v) ? v : [v];
      for (const x of vals) {
        rows.push({
          assignment_id: r.assignment_id, report_external_id: r.report_external_id,
          source_type: r.source_type, source_label: r.source_label, reviewer_email: r.reviewer_email,
          rubric_version: `${r.rubric_name} v${r.rubric_version}`, status: r.status,
          question_id: k, value: x,
        });
      }
    }
  }
  return { header, rows };
}

export const COMMENT_COLS = ['comment_id', 'assignment_id', 'report_external_id', 'reviewer_email',
  'quote', 'body', 'created_at', 'updated_at'];

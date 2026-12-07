// Unit tests for the DOM-free modules: rubric logic, CSV export, upload parsing.
// The rubric cases match the SQL ones in dev/test_schema.sql, so the browser and
// the database agree on which questions are required.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  missingRequired, isVisible, pruneAnswers, validateDefinition, formatAnswer, scaleValues,
} from '../web/js/rubric.js';
import { csvCell, toCSV, reviewsWide, reviewsLong } from '../web/js/export.js';
import { parseReportFile, parseCaseFile, cleanReportText } from '../web/js/reports.js';

const root = new URL('..', import.meta.url);
const def = {
  sections: [{
    id: 's', title: 'S', questions: [
      { id: 'safety', type: 'single', label: 'L', required: true, options: [{ value: 'none', label: 'None' }, { value: 'serious', label: 'Serious' }] },
      { id: 'safety_detail', type: 'text', label: 'L', required: true, show_if: { question: 'safety', in: ['serious'] } },
      { id: 'accuracy', type: 'scale', label: 'L', min: 1, max: 5, required: true },
      { id: 'issues', type: 'multi', label: 'L', options: [{ value: 'a', label: 'A' }, { value: 'other', label: 'Other' }] },
      { id: 'issues_other', type: 'text', label: 'L', required: true, show_if: { question: 'issues', in: ['other'] } },
    ],
  }],
};

test('missingRequired matches the SQL cases', () => {
  assert.deepEqual(missingRequired(def, {}), ['safety', 'accuracy']);
  assert.deepEqual(missingRequired(def, { safety: 'serious', accuracy: 3 }), ['safety_detail']);
  assert.deepEqual(missingRequired(def, { safety: 'none', accuracy: 3, issues: ['other'] }), ['issues_other']);
  assert.deepEqual(missingRequired(def, { safety: 'none', accuracy: '  ', issues: ['a'] }), ['accuracy']);
  assert.deepEqual(missingRequired(def, { safety: 'none', accuracy: 3, issues: [] }), []);
});

test('NA counts as an answer', () => {
  const d = { sections: [{ title: 'x', questions: [{ id: 'q', type: 'scale', label: 'q', required: true, allow_na: true }] }] };
  assert.deepEqual(missingRequired(d, { q: 'NA' }), []);
});

test('isVisible and pruneAnswers drop hidden follow-ups', () => {
  const q = def.sections[0].questions[1];
  assert.equal(isVisible(q, { safety: 'none' }), false);
  assert.equal(isVisible(q, { safety: 'serious' }), true);
  assert.deepEqual(
    pruneAnswers(def, { safety: 'none', safety_detail: 'old text', accuracy: 4, issues: [], stale: 1 }),
    { safety: 'none', accuracy: 4 });
  // chain: removing a parent answer hides its child
  const chain = {
    sections: [{ title: 't', questions: [
      { id: 'a', type: 'single', label: 'a', options: [{ value: 'y', label: 'y' }, { value: 'n', label: 'n' }] },
      { id: 'b', type: 'single', label: 'b', show_if: { question: 'a', in: ['y'] }, options: [{ value: 'y', label: 'y' }, { value: 'n', label: 'n' }] },
      { id: 'c', type: 'text', label: 'c', show_if: { question: 'b', in: ['y'] } },
    ] }],
  };
  assert.deepEqual(pruneAnswers(chain, { a: 'n', b: 'y', c: 'x' }), { a: 'n' });
});

test('validateDefinition accepts the example rubric and rejects bad ones', () => {
  const example = JSON.parse(readFileSync(new URL('examples/rubric_draft.json', root), 'utf8'));
  assert.deepEqual(validateDefinition(example), []);
  assert.deepEqual(validateDefinition(def), []);
  const errs = validateDefinition({
    sections: [{ title: 'x', questions: [
      { id: 'Bad Id', type: 'scale', label: 'x', min: 5, max: 1 },
      { id: 'dup', type: 'single', label: 'x', options: [{ value: 'a', label: 'a' }] },
      { id: 'dup', type: 'text', label: 'x' },
      { id: 'later', type: 'text', label: 'x', show_if: { question: 'nope', in: ['a'] } },
      { id: 'wrongval', type: 'text', label: 'x', show_if: { question: 'dup', in: ['zzz'] } },
      { id: 'weird', type: 'slider', label: 'x' },
    ] }],
  });
  for (const pat of [/lower_snake_case/, /min.*max/, /at least 2/, /duplicate id/, /earlier question/, /not options/, /"type" must be/]) {
    assert.ok(errs.some((e) => pat.test(e)), `expected an error matching ${pat}: ${errs.join(' | ')}`);
  }
  assert.ok(validateDefinition([]).length > 0);
  assert.ok(validateDefinition({ sections: [] }).length > 0);
});

test('formatAnswer and scaleValues', () => {
  const q = def.sections[0].questions[0];
  assert.equal(formatAnswer(q, 'serious'), 'Serious');
  assert.equal(formatAnswer(def.sections[0].questions[3], ['a', 'other']), 'A; Other');
  assert.deepEqual(scaleValues({ min: 0, max: 3 }), [0, 1, 2, 3]);
});

test('CSV escaping and formula guard', () => {
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('line\nbreak'), '"line\nbreak"');
  assert.equal(csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  assert.equal(csvCell(-3), '-3');
  assert.equal(csvCell(null), '');
  assert.equal(toCSV(['a', 'b'], [{ a: 1, b: 'x' }]), 'a,b\r\n1,x\r\n');
});

test('wide and long exports', () => {
  const rubrics = [{ definition: def }];
  const rows = [{
    assignment_id: 'A1', report_external_id: 'r1', source_type: 'ai', source_label: 'm', reviewer_email: 'x@y',
    rubric_name: 'n', rubric_version: '1', status: 'submitted',
    answers: { safety: 'none', accuracy: 4, issues: ['a', 'other'], issues_other: 'z', extra_old: 1 },
    overall_comment: 'ok', n_comments: 2,
  }];
  const w = reviewsWide(rows, rubrics);
  assert.deepEqual(w.header.filter((c) => c.startsWith('q_')),
    ['q_safety', 'q_safety_detail', 'q_accuracy', 'q_issues', 'q_issues_other', 'q_extra_old']);
  assert.equal(w.rows[0].q_issues, 'a;other');
  assert.equal(w.rows[0].q_safety_detail, undefined);
  assert.equal(w.rows[0].source_type, 'ai');
  const l = reviewsLong(rows);
  assert.equal(l.rows.length, 6); // issues splits into 2 rows
  assert.ok(l.rows.every((r) => r.reviewer_email === 'x@y'));
});

test('report upload parsing', () => {
  const sample = readFileSync(new URL('examples/reports_sample.jsonl', root), 'utf8');
  const ok = parseReportFile(sample);
  assert.equal(ok.items.length, 3);
  assert.deepEqual(ok.errs, []);
  const arr = parseReportFile('﻿[{"external_id":"a","title":"t","body_md":"b"}]');
  assert.deepEqual(arr.errs, []);
  const bad = parseReportFile(JSON.stringify([
    { external_id: 'a', title: 't', body_md: 'b' },
    { external_id: 'a', title: 't', body_md: 'b' },
    { title: 't' },
    { external_id: 'c', title: 't', body_md: 'b', source: { type: 'robot' } },
  ]));
  for (const pat of [/duplicate/, /missing "external_id"/, /missing "body_md"/, /source.type/]) {
    assert.ok(bad.errs.some((e) => pat.test(e)), `expected ${pat}: ${bad.errs.join(' | ')}`);
  }
  assert.throws(() => parseReportFile('{"external_id":"a"}\nnot json'), /Line 2/);
});

test('case files for dietitian writing: generated file parses, problems reported', () => {
  const real = readFileSync(new URL('../examples/nhanes_demo/writing_cases.jsonl', import.meta.url), 'utf8');
  const ok = parseCaseFile(real);
  assert.deepEqual(ok.errs, []);
  assert.equal(ok.items.length, 3);
  assert.ok(ok.items.every((c) => c.template_md.startsWith('## Priorities')));
  const bad = parseCaseFile(JSON.stringify([
    { external_id: 'a', title: 't' },
    { external_id: 'a', title: 't', case_md: 'c', template_md: 3 },
    { external_id: 'b', title: 't', case_md: 'c', body_md: 'x' },
    { external_id: 'g', title: 't', case_md: 'c', case_group: 7 },
  ]));
  assert.equal(bad.errs.length, 5, bad.errs.join('\n'));
  assert.match(bad.errs.join('\n'), /missing "case_md"/);
  assert.match(bad.errs.join('\n'), /duplicate external_id/);
  assert.match(bad.errs.join('\n'), /template_md/);
  assert.match(bad.errs.join('\n'), /looks like a report file/);
  assert.match(bad.errs.join('\n'), /case_group/);
});

test('study case files (pilot and formal) parse, one patient per group, both days', () => {
  for (const [dir, n] of [['pilot', 8], ['formal', 240]]) {
    let raw;
    try { raw = readFileSync(new URL(`../out/${dir}/writing_cases.jsonl`, import.meta.url), 'utf8'); } catch { continue; } // not in the public repo
    const { items, errs } = parseCaseFile(raw);
    assert.deepEqual(errs, []);
    assert.equal(items.length, n);
    const groups = new Map();
    for (const c of items) groups.set(c.case_group, [...(groups.get(c.case_group) || []), c.external_id]);
    for (const [g, ids] of groups) assert.deepEqual(ids.sort(), [`${g}_d1`, `${g}_d2`]);
    for (const c of items) {
      assert.doesNotMatch(c.case_md + c.title, /SEQN|NutriOrion|Ã|â€/, `${c.external_id}: no ids, no mojibake`);
      assert.ok(cleanReportText(c.template_md).length < c.template_md.length, 'template has guidance comments');
    }
  }
});

test('cleanReportText drops template guidance comments and extra blank lines', () => {
  assert.equal(cleanReportText('## A\n<!-- say what -->\n\n\n\ntext <!-- multi\nline --> end\n'), '## A\n\ntext  end');
  assert.equal(cleanReportText(null), '');
});

test('real NutriOrion reports file parses and hides its source in ids and titles', () => {
  const real = readFileSync(new URL('../examples/nhanes_demo/reports.jsonl', import.meta.url), 'utf8');
  const { items, errs } = parseReportFile(real);
  assert.deepEqual(errs, []);
  assert.equal(items.length, 8);
  for (const it of items) {
    assert.match(it.title, /^Case \d{3}$/);
    assert.match(it.external_id, /^nhanes_\d+_[0-9a-f]{6}$/);
    assert.doesNotMatch(it.body_md + it.case_md, /NutriOrion|generated|language model/i);
    assert.match(it.body_md, /^## Priorities/);
  }
});

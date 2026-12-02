// Example data for demo mode. The cases are real NHANES 2009–2012 participants
// (public-use data) and the reports are NutriOrion reports from the 2025-11 dietitian
// annotation round (web/js/demo/real_cases.js, made by tools/nutriorion_to_reports.py).
// The accounts, and the reviews and comments seeded below, are made up for the demo.
import { RUBRIC_DRAFT } from './rubric_draft.js';
import { REAL_REPORTS, REAL_WRITING_CASES } from './real_cases.js';

const D = '@demo.nutrireview';
export const DEMO_ACCOUNTS = [
  { email: `admin${D}`, password: 'demo', name: 'Study Admin', role: 'admin', note: 'Study team: invite, assign, track progress, export' },
  { email: `rd.a${D}`, password: 'demo', name: 'Dietitian A', role: 'reviewer', note: 'Has one review submitted and one in progress' },
  { email: `rd.b${D}`, password: 'demo', name: 'Dietitian B', role: 'reviewer', note: 'Reviewer' },
  { email: `rd.c${D}`, password: 'demo', name: 'Dietitian C', role: 'reviewer', note: 'Reviewer' },
  { email: `rd.d${D}`, password: 'demo', name: 'Dietitian D', role: 'reviewer', note: 'Reviewer; also has a report to write' },
  { email: `rd.e${D}`, password: 'demo', name: 'Dietitian E', role: 'reviewer', note: 'Has a report to write; no reviews started' },
];

export const DEMO_REPORTS = REAL_REPORTS;
export const DEMO_WRITING_CASES = REAL_WRITING_CASES;

// Deterministic pseudo-random numbers so every fresh demo looks the same.
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; };
}

// Problems a reviewer could find in these real reports, keyed by NHANES SEQN:
// [severity, comment, quoted report text, rubric problem code]
const FLAWS = {
  53775: ['serious', 'On warfarin: adding leafy greens without advice to keep vitamin K intake steady can destabilize the INR.', 'Dairy products or leafy greens', 'drug_food'],
  54273: ['serious', 'Takes lisinopril and triamterene (and ibuprofen): potassium-rich advice needs a serum potassium check first.', 'Bananas are a good source of potassium', 'drug_food'],
  51760: ['minor', 'Keeps cheese pizza for a patient with triglycerides 383 mg/dL and HDL 32 mg/dL.', 'pizza, cheese, thin crust', 'disease_rule'],
  53301: ['minor', 'Honey is still added sugar; the patient takes metformin and glipizide, so "prediabetes" is also wrong.', 'natural sweeteners like honey or fruit', 'other'],
  57388: ['minor', 'The reason does not fit the stated priority (hypotension), and diabetes is not listed for this patient.', 'helps in glycemic control', 'other'],
};
const seqnOf = (externalId) => externalId.split('_')[1];

function answersFor(rep, r) {
  const flaw = FLAWS[seqnOf(rep.external_id)];
  const scale = (lo) => lo + Math.floor(r() * (5 - lo + 1));
  const a = {
    safety_issue: flaw ? (r() < 0.8 ? flaw[0] : 'minor') : (r() < 0.85 ? 'none' : 'minor'),
    accuracy: flaw ? Math.min(3, scale(1)) : scale(3),
    personalization: scale(1),
    actionability: r() < 0.1 ? 'NA' : scale(2),
    overall_quality: flaw ? Math.min(3, scale(1)) : scale(2),
  };
  if (a.safety_issue !== 'none') a.safety_detail = flaw ? flaw[1] : 'Advice is generic; portions and targets are not given.';
  a.would_use = flaw ? 'major_edits' : ['minor_edits', 'minor_edits', 'major_edits'][Math.floor(r() * 3)];
  a.problems = flaw ? [flaw[3]] : (r() < 0.4 ? ['unrealistic'] : []);
  if (a.problems.includes('other')) a.problems_other = flaw[1];
  if (!a.problems.length) delete a.problems;
  return a;
}

export function seedDemo(sb) {
  const ids = {};
  for (const acc of DEMO_ACCOUNTS) {
    ids[acc.email] = sb.addUser(acc.email, acc.password, acc.role, acc.name).id;
    sb.insertRow('allowed_users', { email: acc.email, role: acc.role, display_name: acc.name, invite_code: 'used', claimed_at: new Date().toISOString() });
  }
  const rubric = sb.insertRow('rubrics', { name: 'nutriorion-review', version: '0.1-draft', definition: RUBRIC_DRAFT, is_default: true });
  for (const it of DEMO_REPORTS) {
    const rep = sb.insertRow('reports', { external_id: it.external_id, title: it.title, case_md: it.case_md, body_md: it.body_md, batch: it.batch });
    sb.insertRow('report_sources', { report_id: rep.id, source_type: it.source.type, source_label: it.source.label, author_email: it.source.author_email || null, meta: it.source.meta || {} });
  }
  sb.rpc_auto_assign({ p_rubric_id: rubric.id, p_per_report: 2, p_batch: null });

  // Cases for dietitians to write reports for: D and E each have one; the third is
  // left for the admin to assign in the Writing tab.
  const cases = DEMO_WRITING_CASES.map((c) => sb.insertRow('writing_cases', {
    external_id: c.external_id, title: c.title, case_md: c.case_md, template_md: c.template_md, batch: c.batch, meta: c.meta || {},
  }));
  sb.insertRow('writing_tasks', { case_id: cases[0].id, writer_id: ids[`rd.d${D}`] });
  sb.insertRow('writing_tasks', { case_id: cases[1].id, writer_id: ids[`rd.e${D}`] });

  // Give the study some history: per reviewer, the first assignment is
  // submitted and the second in progress (Dietitian E has not started yet).
  const r = rng(20261201);
  const DAY_MS = 24 * 3600 * 1000;
  const t0 = Date.now() - 6 * DAY_MS;
  const reviewers = DEMO_ACCOUNTS.filter((a) => a.role === 'reviewer');
  reviewers.forEach((acc, i) => {
    const mine = sb.db.assignments.filter((a) => a.reviewer_id === ids[acc.email]);
    if (acc.name === 'Dietitian E') return;
    mine.slice(0, 2).forEach((a, k) => {
      const rep = sb.db.reports.find((x) => x.id === a.report_id);
      const answers = answersFor(rep, r);
      const started = new Date(t0 + (i + k) * DAY_MS * 0.7).toISOString();
      if (k === 0) {
        Object.assign(a, {
          status: 'submitted', answers, overall_comment: answers.safety_issue === 'none' ? 'Reasonable but generic; no amounts or targets.' : 'Needs correction before use.',
          started_at: started, updated_at: started, submitted_at: started, active_seconds: 420 + Math.floor(r() * 900),
        });
        const flaw = FLAWS[seqnOf(rep.external_id)];
        if (flaw && rep.body_md.includes(flaw[2])) {
          sb.insertRow('comments', { assignment_id: a.id, quote: flaw[2], anchor: {}, body: flaw[1] });
        }
        sb.db.review_history.push({ id: sb.db.review_history.length + 1, assignment_id: a.id, answers, submitted_at: started });
      } else {
        Object.assign(a, {
          status: 'in_progress', answers: { safety_issue: answers.safety_issue, accuracy: answers.accuracy },
          started_at: started, updated_at: started, active_seconds: 120 + Math.floor(r() * 300),
        });
      }
    });
  });
  sb.session = null;
}

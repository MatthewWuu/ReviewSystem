// All database access goes through here. Row-level security in
// supabase/schema.sql decides what each signed-in user may read or write.
//
// Demo mode (config `demo: true`, see web/demo.html) swaps Supabase for an
// in-browser fake with example data; nothing leaves the browser.

const SUPABASE_JS = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';
const cfg = window.NUTRIREVIEW_CONFIG || {};
export const demo = Boolean(cfg.demo);
export const configured = demo
  || Boolean(cfg.supabaseUrl && cfg.supabaseAnonKey && !cfg.supabaseUrl.includes('YOUR-PROJECT'));

let demoStore = null;
async function makeClient() {
  if (globalThis.__nutrireviewClient) return globalThis.__nutrireviewClient; // tests inject a fake
  if (demo) {
    const { createDemoClient } = await import('./demo/client.js');
    const made = createDemoClient();
    demoStore = made;
    return made.client;
  }
  if (!configured) return null;
  const { createClient } = await import(SUPABASE_JS);
  return createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
}
export const sb = await makeClient();

export async function resetDemo() {
  if (demoStore) demoStore.reset();
}

// Demo sign-in shortcuts: [{email, password, name, role}]
export function demoAccounts() {
  return demoStore ? demoStore.accounts : [];
}

function unwrap({ data, error }) {
  if (error) throw error;
  return data;
}

// ------------------------------------------------------------ auth
export async function signIn(email, password) {
  return unwrap(await sb.auth.signInWithPassword({ email: email.trim().toLowerCase(), password }));
}

export async function signUp(email, password, inviteCode) {
  const res = await sb.auth.signUp({
    email: email.trim().toLowerCase(),
    password,
    options: { data: { invite_code: inviteCode.trim() } },
  });
  if (res.error && /database error/i.test(res.error.message)) {
    throw new Error('This email and invite code do not match an invitation. Check both, or contact the study team.');
  }
  return unwrap(res);
}

export async function sendPasswordReset(email) {
  const redirectTo = window.location.href.split('#')[0];
  return unwrap(await sb.auth.resetPasswordForEmail(email.trim().toLowerCase(), { redirectTo }));
}

export async function setPassword(password) {
  return unwrap(await sb.auth.updateUser({ password }));
}

export async function signOut() {
  await sb.auth.signOut();
}

export async function myProfile(userId) {
  return unwrap(await sb.from('profiles').select('*').eq('id', userId).maybeSingle());
}

// ------------------------------------------------------------ reviewer
export async function myAssignments(userId) {
  return unwrap(await sb.from('assignments')
    .select('id, status, assigned_at, updated_at, submitted_at, report:reports(id, title, batch)')
    .eq('reviewer_id', userId));
}

export async function getAssignment(id) {
  return unwrap(await sb.from('assignments')
    .select('*, report:reports(*), rubric:rubrics(*), reviewer:profiles!assignments_reviewer_id_fkey(id, email, display_name)')
    .eq('id', id).maybeSingle());
}

export async function saveReview(id, answers, overallComment, addSeconds) {
  return unwrap(await sb.rpc('save_review', {
    p_assignment: id, p_answers: answers, p_overall_comment: overallComment || null, p_add_seconds: addSeconds,
  }));
}

export async function submitReview(id) {
  return unwrap(await sb.rpc('submit_review', { p_assignment: id }));
}

export async function listComments(assignmentId) {
  return unwrap(await sb.from('comments').select('*').eq('assignment_id', assignmentId).order('created_at'));
}

export async function addComment(assignmentId, quote, anchor, body) {
  return unwrap(await sb.from('comments')
    .insert({ assignment_id: assignmentId, quote: quote || null, anchor: anchor || {}, body })
    .select().single());
}

export async function updateComment(id, body) {
  return unwrap(await sb.from('comments').update({ body, updated_at: new Date().toISOString() })
    .eq('id', id).select().single());
}

export async function deleteComment(id) {
  return unwrap(await sb.from('comments').delete().eq('id', id));
}

// ------------------------------------------------------------ writer
export async function myWritingTasks(userId) {
  return unwrap(await sb.from('writing_tasks')
    .select('id, status, assigned_at, updated_at, submitted_at, case:writing_cases(id, title, batch)')
    .eq('writer_id', userId));
}

export async function getWritingTask(id) {
  return unwrap(await sb.from('writing_tasks')
    .select('*, case:writing_cases(*), writer:profiles!writing_tasks_writer_id_fkey(id, email, display_name)')
    .eq('id', id).maybeSingle());
}

export async function saveWriting(id, body, addSeconds) {
  return unwrap(await sb.rpc('save_writing', { p_task: id, p_body: body, p_add_seconds: addSeconds }));
}

export async function submitWriting(id) {
  return unwrap(await sb.rpc('submit_writing', { p_task: id }));
}

// ------------------------------------------------------------ admin
export async function listWritingCases() {
  return unwrap(await sb.from('writing_cases').select('id, external_id, title, batch, case_group, created_at').order('external_id'));
}

export async function getWritingCase(id) {
  return unwrap(await sb.from('writing_cases').select('*').eq('id', id).single());
}

// Like importReports: cases whose external_id already exists are skipped.
export async function importWritingCases(items) {
  const existing = new Set((unwrap(await sb.from('writing_cases').select('external_id'))).map((r) => r.external_id));
  const fresh = items.filter((it) => !existing.has(it.external_id));
  const skipped = items.length - fresh.length;
  if (!fresh.length) return { inserted: 0, skipped };
  const rows = unwrap(await sb.from('writing_cases').insert(fresh.map((it) => ({
    external_id: it.external_id, title: it.title, case_md: it.case_md, template_md: it.template_md ?? null,
    batch: it.batch || null, case_group: it.case_group || null, meta: it.meta || {},
  }))).select('id'));
  return { inserted: rows.length, skipped };
}

export async function listWritingTasks() {
  return unwrap(await sb.from('writing_tasks')
    .select('id, case_id, writer_id, status, assigned_at, started_at, updated_at, submitted_at, active_seconds, report_id')
    .order('assigned_at'));
}

export async function assignWriting(caseId, writerId, adminId) {
  return unwrap(await sb.from('writing_tasks').insert({ case_id: caseId, writer_id: writerId, assigned_by: adminId }));
}

export async function autoAssignWriting(perCase, batch, writerIds = null) {
  return unwrap(await sb.rpc('auto_assign_writing', { p_per_case: perCase, p_batch: batch || null, p_writers: writerIds }));
}

export async function deleteWritingTask(id) {
  return unwrap(await sb.from('writing_tasks').delete().eq('id', id).select('id'));
}

export async function reopenWriting(id) {
  return unwrap(await sb.rpc('reopen_writing', { p_task: id }));
}

export async function listProfiles() {
  return unwrap(await sb.from('profiles').select('*').order('created_at'));
}

export async function updateProfile(id, patch) {
  return unwrap(await sb.from('profiles').update(patch).eq('id', id));
}

export async function listInvites() {
  return unwrap(await sb.from('allowed_users').select('*').order('added_at'));
}

export async function addInvite(email, displayName, role) {
  return unwrap(await sb.from('allowed_users')
    .insert({ email: email.trim().toLowerCase(), display_name: displayName || null, role })
    .select().single());
}

export async function deleteInvite(email) {
  return unwrap(await sb.from('allowed_users').delete().eq('email', email));
}

export async function listReports() {
  return unwrap(await sb.from('reports')
    .select('id, external_id, title, batch, created_at, source:report_sources(source_type, source_label, author_email)')
    .order('external_id'));
}

export async function getReport(id) {
  return unwrap(await sb.from('reports').select('*, source:report_sources(*)').eq('id', id).single());
}

// Inserts reports whose external_id is new; existing ones are left untouched so
// a re-upload can never change a report that is already under review.
export async function importReports(items) {
  const existing = new Set((unwrap(await sb.from('reports').select('external_id'))).map((r) => r.external_id));
  const fresh = items.filter((it) => !existing.has(it.external_id));
  const skipped = items.length - fresh.length;
  if (!fresh.length) return { inserted: 0, skipped };
  const rows = unwrap(await sb.from('reports').insert(fresh.map((it) => ({
    external_id: it.external_id, title: it.title, case_md: it.case_md || null, body_md: it.body_md, batch: it.batch || null,
  }))).select('id, external_id'));
  const idOf = new Map(rows.map((r) => [r.external_id, r.id]));
  const sources = fresh.filter((it) => it.source).map((it) => ({
    report_id: idOf.get(it.external_id),
    source_type: it.source.type,
    source_label: it.source.label || null,
    author_email: it.source.author_email ? it.source.author_email.toLowerCase() : null,
    meta: it.source.meta || {},
  }));
  if (sources.length) unwrap(await sb.from('report_sources').insert(sources));
  return { inserted: rows.length, skipped };
}

export async function listAssignments() {
  return unwrap(await sb.from('assignments')
    .select('id, report_id, reviewer_id, rubric_id, status, assigned_at, started_at, updated_at, submitted_at, active_seconds')
    .order('assigned_at'));
}

export async function assign(reportId, reviewerId, rubricId, adminId) {
  return unwrap(await sb.from('assignments')
    .insert({ report_id: reportId, reviewer_id: reviewerId, rubric_id: rubricId, assigned_by: adminId }));
}

export async function autoAssign(rubricId, perReport, batch) {
  return unwrap(await sb.rpc('auto_assign', { p_rubric_id: rubricId, p_per_report: perReport, p_batch: batch || null }));
}

export async function deleteAssignment(id) {
  return unwrap(await sb.from('assignments').delete().eq('id', id).select('id'));
}

export async function reopenReview(id) {
  return unwrap(await sb.rpc('reopen_review', { p_assignment: id }));
}

export async function listRubrics() {
  return unwrap(await sb.from('rubrics').select('*').order('created_at'));
}

export async function createRubric(name, version, definition) {
  return unwrap(await sb.from('rubrics').insert({ name, version, definition }).select().single());
}

export async function setDefaultRubric(id) {
  unwrap(await sb.from('rubrics').update({ is_default: false }).eq('is_default', true));
  return unwrap(await sb.from('rubrics').update({ is_default: true }).eq('id', id));
}

// Moves only assignments nobody has started, so no answers ever change rubric.
export async function switchUnstarted(fromId, toId) {
  return unwrap(await sb.from('assignments').update({ rubric_id: toId })
    .eq('rubric_id', fromId).eq('status', 'assigned').select('id'));
}

export async function exportRows() {
  return unwrap(await sb.from('review_export').select('*').order('report_external_id'));
}

export async function allComments() {
  return unwrap(await sb.from('comments').select('*').order('created_at'));
}

export async function reviewHistory() {
  return unwrap(await sb.from('review_history').select('*').order('submitted_at'));
}

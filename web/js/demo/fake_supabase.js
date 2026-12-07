// In-memory stand-in for the parts of supabase-js the web app uses. Powers demo
// mode (web/demo.html) and the jsdom page tests. It does NOT model row-level
// security; the pages only ever ask for the signed-in user's own rows, and the
// real access rules are tested in dev/test_schema.sql against Postgres.
import { missingRequired } from '../rubric.js';
import { cleanReportText } from '../reports.js';

let seq = 0;
const uid = () => {
  seq += 1;
  return `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`;
};
const now = () => new Date().toISOString();

// Persisted state includes the id counter so new ids never collide after a reload.
export function getSeq() { return seq; }
export function setSeq(n) { seq = Math.max(seq, n); }

// table -> alias target table -> [local column, remote column, one|many]
const RELS = {
  assignments: {
    reports: ['report_id', 'id', 'one'],
    rubrics: ['rubric_id', 'id', 'one'],
    profiles: ['reviewer_id', 'id', 'one'],
  },
  reports: { report_sources: ['id', 'report_id', 'one'] },
  writing_tasks: {
    writing_cases: ['case_id', 'id', 'one'],
    profiles: ['writer_id', 'id', 'one'],
  },
};
const TABLES = ['profiles', 'allowed_users', 'rubrics', 'reports', 'report_sources', 'assignments', 'comments',
  'review_history', 'writing_cases', 'writing_tasks', 'writing_history'];
const MIN_WRITING_CHARS = 200; // as in submit_writing() in schema.sql

export class FakeSupabase {
  constructor() {
    this.db = Object.fromEntries(TABLES.map((t) => [t, []]));
    this.users = []; // {id, email, password}
    this.session = null;
    this.listeners = [];
    this.calls = []; // rpc and write log for assertions
    this.onWrite = null; // called after every change (demo persistence)
    const self = this;
    this.auth = {
      async getSession() { return { data: { session: self.session }, error: null }; },
      onAuthStateChange(cb) { self.listeners.push(cb); return { data: { subscription: { unsubscribe() {} } } }; },
      async signInWithPassword({ email, password }) {
        const u = self.users.find((x) => x.email === email && x.password === password);
        if (!u) return { data: null, error: { message: 'Invalid login credentials' } };
        self.session = { user: { id: u.id, email: u.email } };
        self.emit('SIGNED_IN');
        return { data: { session: self.session, user: self.session.user }, error: null };
      },
      async signUp({ email, password, options }) {
        const inv = self.db.allowed_users.find((x) => x.email === email);
        if (!inv || inv.invite_code !== options?.data?.invite_code) {
          return { data: null, error: { message: 'Database error saving new user' } };
        }
        const u = self.addUser(email, password, inv.role, inv.display_name);
        inv.claimed_at = now();
        self.session = { user: { id: u.id, email } };
        self.emit('SIGNED_IN');
        return { data: { session: self.session, user: self.session.user }, error: null };
      },
      async signOut() { self.session = null; self.emit('SIGNED_OUT'); return { error: null }; },
      async resetPasswordForEmail() { return { data: {}, error: null }; },
      async updateUser() { return { data: {}, error: null }; },
    };
  }

  emit(event) {
    this.changed();
    for (const cb of this.listeners) cb(event, this.session);
  }

  changed() { if (this.onWrite) this.onWrite(); }

  snapshot() { return { db: this.db, users: this.users, session: this.session, seq: getSeq() }; }

  restore(s) {
    this.db = { ...Object.fromEntries(TABLES.map((t) => [t, []])), ...s.db };
    this.users = s.users; this.session = s.session; setSeq(s.seq || 0);
  }

  addUser(email, password, role = 'reviewer', name = null) {
    const id = uid();
    this.users.push({ id, email, password });
    this.db.profiles.push({ id, email, display_name: name || email, role, active: true, created_at: now() });
    return { id, email };
  }

  me() { return this.session?.user?.id; }

  from(table) { return new Query(this, table); }

  async rpc(fn, args) {
    this.calls.push({ rpc: fn, args });
    try { const data = this[`rpc_${fn}`](args); this.changed(); return { data, error: null }; } catch (e) { return { data: null, error: { message: e.message } }; }
  }

  rpc_save_review({ p_assignment, p_answers, p_overall_comment, p_add_seconds }) {
    const a = this.db.assignments.find((x) => x.id === p_assignment);
    if (!a || a.reviewer_id !== this.me()) throw new Error('NUTRIREVIEW: not your assignment');
    if (a.status === 'submitted') throw new Error('NUTRIREVIEW: this review has already been submitted');
    Object.assign(a, {
      answers: p_answers, overall_comment: p_overall_comment, status: 'in_progress',
      active_seconds: a.active_seconds + Math.max(0, Math.min(p_add_seconds || 0, 3600)),
      started_at: a.started_at || now(), updated_at: now(),
    });
    return now();
  }

  rpc_submit_review({ p_assignment }) {
    const a = this.db.assignments.find((x) => x.id === p_assignment);
    if (!a || a.reviewer_id !== this.me()) throw new Error('NUTRIREVIEW: not your assignment');
    if (a.status === 'submitted') throw new Error('NUTRIREVIEW: this review has already been submitted');
    const rub = this.db.rubrics.find((r) => r.id === a.rubric_id);
    const missing = missingRequired(rub.definition, a.answers);
    if (missing.length) throw new Error(`NUTRIREVIEW: required questions unanswered: ${missing.join(', ')}`);
    Object.assign(a, { status: 'submitted', submitted_at: now(), updated_at: now() });
    this.db.review_history.push({ id: this.db.review_history.length + 1, assignment_id: a.id, answers: a.answers, submitted_at: now() });
    return now();
  }

  rpc_reopen_review({ p_assignment }) {
    const a = this.db.assignments.find((x) => x.id === p_assignment);
    Object.assign(a, { status: 'in_progress', submitted_at: null });
    return null;
  }

  // Least-loaded reviewer first, never the report's own author. A simplified
  // version of auto_assign() in schema.sql, whose balancing is tested in SQL.
  rpc_auto_assign({ p_rubric_id, p_per_report, p_batch }) {
    const revs = this.db.profiles.filter((p) => p.role === 'reviewer' && p.active);
    const load = (id) => this.db.assignments.filter((a) => a.reviewer_id === id).length;
    let n = 0;
    for (const r of this.db.reports.filter((x) => !p_batch || x.batch === p_batch)) {
      const author = this.db.report_sources.find((s) => s.report_id === r.id)?.author_email;
      while (this.db.assignments.filter((a) => a.report_id === r.id).length < p_per_report) {
        const cand = revs
          .filter((p) => p.email !== author && !this.db.assignments.some((a) => a.report_id === r.id && a.reviewer_id === p.id))
          .sort((x, y) => load(x.id) - load(y.id))[0];
        if (!cand) break;
        this.insertRow('assignments', { report_id: r.id, reviewer_id: cand.id, rubric_id: p_rubric_id });
        n += 1;
      }
    }
    return n;
  }

  rpc_save_writing({ p_task, p_body, p_add_seconds }) {
    const t = this.db.writing_tasks.find((x) => x.id === p_task);
    if (!t || t.writer_id !== this.me()) throw new Error('NUTRIREVIEW: not your writing task');
    if (t.status === 'submitted') throw new Error('NUTRIREVIEW: this report has already been submitted');
    if ((p_body || '').length > 100000) throw new Error('NUTRIREVIEW: the report is too long (100,000 characters at most)');
    Object.assign(t, {
      body_md: p_body, status: 'in_progress',
      active_seconds: t.active_seconds + Math.max(0, Math.min(p_add_seconds || 0, 3600)),
      started_at: t.started_at || now(), updated_at: now(),
    });
    return now();
  }

  // Mirrors submit_writing(): the text becomes a dietitian-written report.
  rpc_submit_writing({ p_task }) {
    const t = this.db.writing_tasks.find((x) => x.id === p_task);
    if (!t || t.writer_id !== this.me()) throw new Error('NUTRIREVIEW: not your writing task');
    if (t.status === 'submitted') throw new Error('NUTRIREVIEW: this report has already been submitted');
    const c = this.db.writing_cases.find((x) => x.id === t.case_id);
    const w = this.db.profiles.find((x) => x.id === t.writer_id);
    const body = cleanReportText(t.body_md);
    if (c.template_md != null && body === cleanReportText(c.template_md)) throw new Error('NUTRIREVIEW: the report is still the empty template');
    if (body.length < MIN_WRITING_CHARS) throw new Error(`NUTRIREVIEW: the report is too short (at least ${MIN_WRITING_CHARS} characters)`);
    const suffix = (seq * 2654435761 >>> 0).toString(16).padStart(8, '0').slice(0, 6);
    const rep = this.insertRow('reports', { external_id: `${c.external_id}_${suffix}`, title: c.title, case_md: c.case_md, body_md: body, batch: c.batch });
    this.insertRow('report_sources', {
      report_id: rep.id, source_type: 'dietitian', source_label: w.display_name || w.email, author_email: w.email,
      meta: { writing_task_id: t.id, case_external_id: c.external_id, active_seconds: t.active_seconds },
    });
    Object.assign(t, { status: 'submitted', submitted_at: now(), updated_at: now(), started_at: t.started_at || now(), body_md: body, report_id: rep.id });
    this.db.writing_history.push({ id: this.db.writing_history.length + 1, task_id: t.id, body_md: body, active_seconds: t.active_seconds, report_id: rep.id, submitted_at: now() });
    return rep.id;
  }

  rpc_reopen_writing({ p_task }) {
    const t = this.db.writing_tasks.find((x) => x.id === p_task);
    if (!t || t.status !== 'submitted') throw new Error('NUTRIREVIEW: writing task is not submitted');
    if (t.report_id) {
      if (this.db.assignments.some((a) => a.report_id === t.report_id && a.status !== 'assigned')) {
        throw new Error('NUTRIREVIEW: the report from this task is already being reviewed; it cannot be withdrawn');
      }
      const rid = t.report_id;
      this.db.assignments = this.db.assignments.filter((a) => a.report_id !== rid);
      this.db.report_sources = this.db.report_sources.filter((s) => s.report_id !== rid);
      this.db.reports = this.db.reports.filter((r) => r.id !== rid);
    }
    Object.assign(t, { status: 'in_progress', submitted_at: null, updated_at: now(), report_id: null });
    return null;
  }

  // Mirrors auto_assign_writing(): chosen writers only; a patient's cases (same
  // case_group) stay with one writer; then fewest tasks.
  rpc_auto_assign_writing({ p_per_case, p_batch, p_writers }) {
    const writers = this.db.profiles.filter((p) => p.role === 'reviewer' && p.active && (!p_writers || p_writers.includes(p.id)));
    const load = (id) => this.db.writing_tasks.filter((t) => t.writer_id === id).length;
    const groupOf = (caseId) => this.db.writing_cases.find((x) => x.id === caseId)?.case_group;
    const hasGroup = (pid, g) => g != null && this.db.writing_tasks.some((t) => t.writer_id === pid && groupOf(t.case_id) === g);
    const key = (c) => `${c.case_group ?? c.id}\u0000${c.external_id}`;
    let n = 0;
    const cases = this.db.writing_cases.filter((x) => !p_batch || x.batch === p_batch).sort((a, b) => key(a).localeCompare(key(b)));
    for (const c of cases) {
      while (this.db.writing_tasks.filter((t) => t.case_id === c.id).length < p_per_case) {
        const cand = writers
          .filter((p) => !this.db.writing_tasks.some((t) => t.case_id === c.id && t.writer_id === p.id))
          .sort((x, y) => (hasGroup(y.id, c.case_group) - hasGroup(x.id, c.case_group)) || (load(x.id) - load(y.id)))[0];
        if (!cand) break;
        this.insertRow('writing_tasks', { case_id: c.id, writer_id: cand.id });
        n += 1;
      }
    }
    return n;
  }

  insertRow(table, row) {
    const defaults = {
      allowed_users: () => ({ invite_code: `code${seq}`, added_at: now(), claimed_at: null, role: 'reviewer' }),
      rubrics: () => ({ id: uid(), is_default: false, created_at: now() }),
      reports: () => ({ id: uid(), created_at: now() }),
      report_sources: () => ({ meta: {} }),
      assignments: () => ({
        id: uid(), status: 'assigned', answers: {}, overall_comment: null, active_seconds: 0,
        assigned_at: now(), started_at: null, updated_at: now(), submitted_at: null,
      }),
      comments: () => ({ id: uid(), anchor: {}, created_at: now(), updated_at: now() }),
      writing_cases: () => ({ id: uid(), template_md: null, batch: null, case_group: null, meta: {}, created_at: now() }),
      writing_tasks: () => ({
        id: uid(), status: 'assigned', body_md: null, active_seconds: 0, assigned_by: null,
        assigned_at: now(), started_at: null, updated_at: now(), submitted_at: null, report_id: null,
      }),
    };
    const full = { ...(defaults[table]?.() || {}), ...row };
    if (table === 'writing_tasks' && this.db.writing_tasks.some((t) => t.case_id === full.case_id && t.writer_id === full.writer_id)) {
      throw new Error('duplicate key value violates unique constraint "writing_tasks_case_id_writer_id_key"');
    }
    if (table === 'assignments' && this.db.assignments.some((a) => a.report_id === full.report_id && a.reviewer_id === full.reviewer_id)) {
      throw new Error('duplicate key value violates unique constraint "assignments_report_id_reviewer_id_key"');
    }
    if (table === 'rubrics' && this.db.rubrics.some((r) => r.name === full.name && r.version === full.version)) {
      throw new Error('duplicate key value violates unique constraint "rubrics_name_version_key"');
    }
    this.db[table].push(full);
    return full;
  }

  view(table) {
    if (table !== 'review_export') return this.db[table];
    return this.db.assignments.map((a) => {
      const rep = this.db.reports.find((r) => r.id === a.report_id);
      const src = this.db.report_sources.find((s) => s.report_id === a.report_id) || {};
      const p = this.db.profiles.find((x) => x.id === a.reviewer_id);
      const rub = this.db.rubrics.find((x) => x.id === a.rubric_id);
      return {
        assignment_id: a.id, report_external_id: rep.external_id, report_title: rep.title, batch: rep.batch,
        source_type: src.source_type ?? null, source_label: src.source_label ?? null,
        reviewer_email: p.email, reviewer_name: p.display_name, rubric_name: rub.name, rubric_version: rub.version,
        status: a.status, assigned_at: a.assigned_at, started_at: a.started_at, submitted_at: a.submitted_at,
        active_seconds: a.active_seconds, answers: a.answers, overall_comment: a.overall_comment,
        n_comments: this.db.comments.filter((c) => c.assignment_id === a.id).length,
      };
    });
  }
}

class Query {
  constructor(sb, table) {
    Object.assign(this, { sb, table, op: 'select', filters: [], cols: '*', returning: false, mode: 'many', payload: null, orderCol: null });
  }

  select(cols = '*') { if (this.op === 'select') this.cols = cols; else { this.returning = true; this.cols = cols; } return this; }
  insert(rows) { this.op = 'insert'; this.payload = rows; return this; }
  update(patch) { this.op = 'update'; this.payload = patch; return this; }
  delete() { this.op = 'delete'; return this; }
  eq(col, val) { this.filters.push([col, val]); return this; }
  order(col) { this.orderCol = col; return this; }
  single() { this.mode = 'single'; return this; }
  maybeSingle() { this.mode = 'maybe'; return this; }

  match(row) { return this.filters.every(([c, v]) => row[c] === v); }

  embed(row) {
    const out = { ...row };
    const re = /(\w+):(\w+)(?:!\w+)?\(([^)]*)\)/g;
    let m;
    while ((m = re.exec(this.cols))) {
      const [, alias, target] = m;
      const rel = RELS[this.table]?.[target];
      if (!rel) throw new Error(`fake: unknown relation ${this.table} -> ${target}`);
      const [local, remote] = rel;
      out[alias] = this.sb.db[target].find((x) => x[remote] === row[local]) || null;
    }
    return out;
  }

  run() {
    const { sb, table } = this;
    let rows;
    if (this.op === 'select') {
      rows = sb.view(table).filter((r) => this.match(r)).map((r) => this.embed(r));
      if (this.orderCol) rows.sort((a, b) => String(a[this.orderCol] ?? '').localeCompare(String(b[this.orderCol] ?? '')));
    } else if (this.op === 'insert') {
      const list = Array.isArray(this.payload) ? this.payload : [this.payload];
      rows = list.map((r) => sb.insertRow(table, r));
      sb.calls.push({ insert: table, rows });
    } else if (this.op === 'update') {
      rows = sb.db[table].filter((r) => this.match(r));
      rows.forEach((r) => Object.assign(r, this.payload));
      sb.calls.push({ update: table, patch: this.payload, n: rows.length });
    } else {
      rows = sb.db[table].filter((r) => this.match(r));
      sb.db[table] = sb.db[table].filter((r) => !this.match(r));
      sb.calls.push({ delete: table, n: rows.length });
    }
    if (this.op !== 'select') sb.changed();
    if (this.op !== 'select' && !this.returning) return null;
    if (this.mode === 'single') { if (rows.length !== 1) throw new Error(`fake: expected 1 row, got ${rows.length}`); return rows[0]; }
    if (this.mode === 'maybe') return rows[0] ?? null;
    return rows;
  }

  then(resolve, reject) {
    let res;
    try { res = { data: this.run(), error: null }; } catch (e) { res = { data: null, error: { message: e.message } }; }
    return Promise.resolve(res).then(resolve, reject);
  }
}

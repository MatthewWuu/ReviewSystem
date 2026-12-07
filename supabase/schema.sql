-- NutriReview: expert review of nutrition reports
-- Run once in the Supabase SQL editor (or `psql -f`) on a fresh project.
--
-- Data model
--   allowed_users   who may create an account (email + invite code + role)
--   profiles        one row per signed-up user (created by a trigger on auth.users)
--   rubrics         versioned questionnaire definitions (JSON), rendered by the web page
--   reports         the reports reviewers read (no source information here)
--   report_sources  who/what wrote each report; admins only, so reviewers stay blind
--   assignments     one row per (report, reviewer): status, answers, timing
--   comments        reviewer comments anchored to quoted text in a report
--   review_history  snapshot of every submission (kept when a review is reopened)
--   writing_cases   cases (patient information) that dietitians write reports for
--   writing_tasks   one row per (case, dietitian writer): draft, status, timing; a
--                   submitted task becomes a report (source dietitian) for blind review
--   writing_history snapshot of every submitted report text
--
-- Access is enforced by row-level security: reviewers see only their own
-- assignments and the reports assigned to them; admins see everything.

-- ---------------------------------------------------------------- types
do $$ begin
  create type public.user_role as enum ('admin', 'reviewer');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.assignment_status as enum ('assigned', 'in_progress', 'submitted');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------- tables
create table if not exists public.allowed_users (
  email        text primary key check (email = lower(btrim(email)) and email like '%@%'),
  role         public.user_role not null default 'reviewer',
  display_name text,
  invite_code  text not null default replace(substr(gen_random_uuid()::text, 1, 13), '-', ''),
  added_at     timestamptz not null default now(),
  claimed_at   timestamptz
);

create table if not exists public.profiles (
  id           uuid primary key references auth.users(id) on delete cascade,
  email        text not null unique,
  display_name text,
  role         public.user_role not null default 'reviewer',
  active       boolean not null default true,
  created_at   timestamptz not null default now()
);

create table if not exists public.rubrics (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  version     text not null,
  definition  jsonb not null check (jsonb_typeof(definition -> 'sections') = 'array'),
  is_default  boolean not null default false,
  created_at  timestamptz not null default now(),
  unique (name, version)
);
create unique index if not exists rubrics_one_default on public.rubrics (is_default) where is_default;

create table if not exists public.reports (
  id          uuid primary key default gen_random_uuid(),
  external_id text not null unique,
  title       text not null,
  case_md     text,
  body_md     text not null,
  batch       text,
  created_at  timestamptz not null default now()
);

create table if not exists public.report_sources (
  report_id    uuid primary key references public.reports(id) on delete cascade,
  source_type  text not null check (source_type in ('ai', 'dietitian', 'other')),
  source_label text,
  author_email text,          -- a dietitian author is never assigned their own report
  meta         jsonb not null default '{}'::jsonb
);

create table if not exists public.assignments (
  id              uuid primary key default gen_random_uuid(),
  report_id       uuid not null references public.reports(id) on delete cascade,
  reviewer_id     uuid not null references public.profiles(id) on delete restrict,
  rubric_id       uuid not null references public.rubrics(id) on delete restrict,
  status          public.assignment_status not null default 'assigned',
  answers         jsonb not null default '{}'::jsonb,
  overall_comment text,
  active_seconds  integer not null default 0,
  assigned_by     uuid references public.profiles(id),
  assigned_at     timestamptz not null default now(),
  started_at      timestamptz,
  updated_at      timestamptz not null default now(),
  submitted_at    timestamptz,
  unique (report_id, reviewer_id)
);
create index if not exists assignments_reviewer on public.assignments (reviewer_id);

create table if not exists public.comments (
  id            uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments(id) on delete cascade,
  quote         text check (char_length(quote) <= 2000),
  anchor        jsonb not null default '{}'::jsonb,
  body          text not null check (char_length(btrim(body)) > 0),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists comments_assignment on public.comments (assignment_id);

create table if not exists public.review_history (
  id              bigint generated always as identity primary key,
  assignment_id   uuid not null references public.assignments(id) on delete cascade,
  answers         jsonb not null,
  overall_comment text,
  comments        jsonb not null default '[]'::jsonb,
  active_seconds  integer,
  submitted_at    timestamptz not null default now()
);

create table if not exists public.writing_cases (
  id          uuid primary key default gen_random_uuid(),
  external_id text not null unique,
  title       text not null,
  case_md     text not null,
  template_md text,           -- starting text of the writer's editor (the shared report template)
  batch       text,
  meta        jsonb not null default '{}'::jsonb,   -- notes for the study team (writers of the case can read it)
  created_at  timestamptz not null default now()
);
-- Cases of one patient (e.g. recall Day 1 and Day 2) share a group; automatic
-- assignment gives a whole group to the same writer.
alter table public.writing_cases add column if not exists case_group text;

create table if not exists public.writing_tasks (
  id             uuid primary key default gen_random_uuid(),
  case_id        uuid not null references public.writing_cases(id) on delete cascade,
  writer_id      uuid not null references public.profiles(id) on delete restrict,
  status         public.assignment_status not null default 'assigned',
  body_md        text check (char_length(body_md) <= 100000),
  active_seconds integer not null default 0,
  assigned_by    uuid references public.profiles(id),
  assigned_at    timestamptz not null default now(),
  started_at     timestamptz,
  updated_at     timestamptz not null default now(),
  submitted_at   timestamptz,
  report_id      uuid references public.reports(id) on delete set null,  -- the report made at submission
  unique (case_id, writer_id)
);
create index if not exists writing_tasks_writer on public.writing_tasks (writer_id);

create table if not exists public.writing_history (
  id             bigint generated always as identity primary key,
  task_id        uuid not null references public.writing_tasks(id) on delete cascade,
  body_md        text not null,
  active_seconds integer,
  report_id      uuid,
  submitted_at   timestamptz not null default now()
);

-- ---------------------------------------------------------------- helpers
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin' and active
  );
$$;

-- Answer of question q in answers a counts as empty?
create or replace function public.answer_is_empty(v jsonb) returns boolean
language sql immutable as $$
  select v is null
      or jsonb_typeof(v) = 'null'
      or (jsonb_typeof(v) = 'string' and btrim(v #>> '{}') = '')
      or (jsonb_typeof(v) = 'array' and jsonb_array_length(v) = 0);
$$;

-- Is question q shown, given answers a? Mirrors isVisible() in web/js/rubric.js.
create or replace function public.question_visible(q jsonb, a jsonb) returns boolean
language sql immutable as $$
  select case
    when q -> 'show_if' is null then true
    else (
      with v as (select a -> (q -> 'show_if' ->> 'question') as val)
      select coalesce(
        case when jsonb_typeof(v.val) = 'array'
             then exists (select 1 from jsonb_array_elements(v.val) e
                          where (q -> 'show_if' -> 'in') @> jsonb_build_array(e))
             else v.val is not null and (q -> 'show_if' -> 'in') @> jsonb_build_array(v.val)
        end, false)
      from v)
  end;
$$;

-- Required, visible questions that have no answer.
create or replace function public.missing_required(def jsonb, a jsonb) returns text[]
language sql immutable as $$
  select coalesce(array_agg(q ->> 'id'), '{}')
  from jsonb_array_elements(def -> 'sections') s,
       jsonb_array_elements(coalesce(s -> 'questions', '[]'::jsonb)) q
  where coalesce((q ->> 'required')::boolean, false)
    and public.question_visible(q, a)
    and public.answer_is_empty(a -> (q ->> 'id'));
$$;

-- ---------------------------------------------------------------- sign-up gate
-- Every new auth user must be on allowed_users and present the matching invite
-- code (sent as user metadata at sign-up). Otherwise the sign-up is rejected.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  inv public.allowed_users%rowtype;
begin
  select * into inv from public.allowed_users where email = lower(new.email);
  if not found then
    raise exception 'NUTRIREVIEW: this email has not been invited';
  end if;
  if coalesce(new.raw_user_meta_data ->> 'invite_code', '') <> inv.invite_code then
    raise exception 'NUTRIREVIEW: invite code does not match';
  end if;
  insert into public.profiles (id, email, display_name, role)
  values (new.id, lower(new.email), coalesce(inv.display_name, lower(new.email)), inv.role);
  update public.allowed_users set claimed_at = now() where email = inv.email;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------- integrity triggers
-- A rubric that already has answers cannot change; publish a new version instead.
create or replace function public.protect_used_rubric() returns trigger
language plpgsql as $$
begin
  if new.definition is distinct from old.definition and exists (
       select 1 from public.assignments where rubric_id = old.id and status <> 'assigned') then
    raise exception 'NUTRIREVIEW: rubric % v% already has answers; create a new version instead',
      old.name, old.version;
  end if;
  return new;
end;
$$;
drop trigger if exists rubrics_protect on public.rubrics;
create trigger rubrics_protect before update on public.rubrics
  for each row execute function public.protect_used_rubric();

-- A report that already has answers cannot change its text.
create or replace function public.protect_used_report() returns trigger
language plpgsql as $$
begin
  if (new.body_md is distinct from old.body_md or new.case_md is distinct from old.case_md)
     and exists (select 1 from public.assignments where report_id = old.id and status <> 'assigned') then
    raise exception 'NUTRIREVIEW: report % already has answers; import it under a new external_id',
      old.external_id;
  end if;
  return new;
end;
$$;
drop trigger if exists reports_protect on public.reports;
create trigger reports_protect before update on public.reports
  for each row execute function public.protect_used_report();

-- The rubric of a started review cannot be swapped.
create or replace function public.protect_assignment() returns trigger
language plpgsql as $$
begin
  if new.rubric_id is distinct from old.rubric_id and old.status <> 'assigned' then
    raise exception 'NUTRIREVIEW: cannot change the rubric of a review that has started';
  end if;
  if new.report_id is distinct from old.report_id or new.reviewer_id is distinct from old.reviewer_id then
    raise exception 'NUTRIREVIEW: report and reviewer of an assignment are fixed; delete and reassign';
  end if;
  return new;
end;
$$;
drop trigger if exists assignments_protect on public.assignments;
create trigger assignments_protect before update on public.assignments
  for each row execute function public.protect_assignment();

-- A case that a writer has started cannot change its text.
create or replace function public.protect_used_case() returns trigger
language plpgsql as $$
begin
  if (new.case_md is distinct from old.case_md or new.template_md is distinct from old.template_md)
     and exists (select 1 from public.writing_tasks where case_id = old.id and status <> 'assigned') then
    raise exception 'NUTRIREVIEW: case % already has a report being written; import it under a new external_id',
      old.external_id;
  end if;
  return new;
end;
$$;
drop trigger if exists writing_cases_protect on public.writing_cases;
create trigger writing_cases_protect before update on public.writing_cases
  for each row execute function public.protect_used_case();

create or replace function public.protect_writing_task() returns trigger
language plpgsql as $$
begin
  if new.case_id is distinct from old.case_id or new.writer_id is distinct from old.writer_id then
    raise exception 'NUTRIREVIEW: case and writer of a writing task are fixed; delete and reassign';
  end if;
  return new;
end;
$$;
drop trigger if exists writing_tasks_protect on public.writing_tasks;
create trigger writing_tasks_protect before update on public.writing_tasks
  for each row execute function public.protect_writing_task();

-- ---------------------------------------------------------------- reviewer actions
create or replace function public.save_review(
  p_assignment uuid, p_answers jsonb, p_overall_comment text, p_add_seconds integer default 0)
returns timestamptz
language plpgsql security definer set search_path = public as $$
declare
  a public.assignments%rowtype;
begin
  select * into a from public.assignments where id = p_assignment for update;
  if not found or a.reviewer_id is distinct from auth.uid() then
    raise exception 'NUTRIREVIEW: not your assignment';
  end if;
  if a.status = 'submitted' then
    raise exception 'NUTRIREVIEW: this review has already been submitted';
  end if;
  if p_answers is null or jsonb_typeof(p_answers) <> 'object' then
    raise exception 'NUTRIREVIEW: answers must be a JSON object';
  end if;
  update public.assignments set
    answers         = p_answers,
    overall_comment = p_overall_comment,
    active_seconds  = active_seconds + greatest(0, least(coalesce(p_add_seconds, 0), 3600)),
    status          = 'in_progress',
    started_at      = coalesce(started_at, now()),
    updated_at      = now()
  where id = p_assignment;
  return now();
end;
$$;

create or replace function public.submit_review(p_assignment uuid)
returns timestamptz
language plpgsql security definer set search_path = public as $$
declare
  a public.assignments%rowtype;
  def jsonb;
  missing text[];
begin
  select * into a from public.assignments where id = p_assignment for update;
  if not found or a.reviewer_id is distinct from auth.uid() then
    raise exception 'NUTRIREVIEW: not your assignment';
  end if;
  if a.status = 'submitted' then
    raise exception 'NUTRIREVIEW: this review has already been submitted';
  end if;
  select definition into def from public.rubrics where id = a.rubric_id;
  missing := public.missing_required(def, a.answers);
  if cardinality(missing) > 0 then
    raise exception 'NUTRIREVIEW: required questions unanswered: %', array_to_string(missing, ', ');
  end if;
  update public.assignments
     set status = 'submitted', submitted_at = now(), updated_at = now(),
         started_at = coalesce(started_at, now())
   where id = p_assignment;
  insert into public.review_history (assignment_id, answers, overall_comment, comments, active_seconds)
  values (a.id, a.answers, a.overall_comment,
          coalesce((select jsonb_agg(to_jsonb(c) - 'assignment_id' order by c.created_at)
                    from public.comments c where c.assignment_id = a.id), '[]'::jsonb),
          a.active_seconds);
  return now();
end;
$$;

-- ---------------------------------------------------------------- writer actions
-- A dietitian writes a report for a case. Saving keeps a draft; submitting turns
-- the text into a report (source dietitian, author = writer) that enters blind
-- review like any other report, and locks the task.
create or replace function public.save_writing(p_task uuid, p_body text, p_add_seconds integer default 0)
returns timestamptz
language plpgsql security definer set search_path = public as $$
declare
  t public.writing_tasks%rowtype;
begin
  select * into t from public.writing_tasks where id = p_task for update;
  if not found or t.writer_id is distinct from auth.uid() then
    raise exception 'NUTRIREVIEW: not your writing task';
  end if;
  if t.status = 'submitted' then
    raise exception 'NUTRIREVIEW: this report has already been submitted';
  end if;
  if char_length(coalesce(p_body, '')) > 100000 then
    raise exception 'NUTRIREVIEW: the report is too long (100,000 characters at most)';
  end if;
  update public.writing_tasks set
    body_md        = p_body,
    active_seconds = active_seconds + greatest(0, least(coalesce(p_add_seconds, 0), 3600)),
    status         = 'in_progress',
    started_at     = coalesce(started_at, now()),
    updated_at     = now()
  where id = p_task;
  return now();
end;
$$;

create or replace function public.submit_writing(p_task uuid)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  t public.writing_tasks%rowtype;
  c public.writing_cases%rowtype;
  w public.profiles%rowtype;
  body text;
  rid uuid;
begin
  select * into t from public.writing_tasks where id = p_task for update;
  if not found or t.writer_id is distinct from auth.uid() then
    raise exception 'NUTRIREVIEW: not your writing task';
  end if;
  if t.status = 'submitted' then
    raise exception 'NUTRIREVIEW: this report has already been submitted';
  end if;
  select * into c from public.writing_cases where id = t.case_id;
  select * into w from public.profiles where id = t.writer_id;
  -- guidance in the template is written as <!-- comments -->; it never reaches the report
  body := btrim(regexp_replace(regexp_replace(coalesce(t.body_md, ''), '<!--.*?-->', '', 'g'), '\n{3,}', E'\n\n', 'g'));
  if c.template_md is not null and body = btrim(regexp_replace(regexp_replace(c.template_md, '<!--.*?-->', '', 'g'), '\n{3,}', E'\n\n', 'g')) then
    raise exception 'NUTRIREVIEW: the report is still the empty template';
  end if;
  if char_length(body) < 200 then
    raise exception 'NUTRIREVIEW: the report is too short (at least 200 characters)';
  end if;
  -- the external id looks like those of imported reports, so it says nothing about the source
  insert into public.reports (external_id, title, case_md, body_md, batch)
  values (c.external_id || '_' || substr(md5(t.id::text || clock_timestamp()::text), 1, 6),
          c.title, c.case_md, body, c.batch)
  returning id into rid;
  insert into public.report_sources (report_id, source_type, source_label, author_email, meta)
  values (rid, 'dietitian', coalesce(w.display_name, w.email), w.email,
          jsonb_build_object('writing_task_id', t.id, 'case_external_id', c.external_id,
                             'active_seconds', t.active_seconds));
  update public.writing_tasks
     set status = 'submitted', submitted_at = now(), updated_at = now(),
         started_at = coalesce(started_at, now()), body_md = body, report_id = rid
   where id = p_task;
  insert into public.writing_history (task_id, body_md, active_seconds, report_id)
  values (t.id, body, t.active_seconds, rid);
  return rid;
end;
$$;

-- ---------------------------------------------------------------- admin actions
-- Reopen a submitted writing task. The report made from it is withdrawn (with any
-- review assignments nobody has started); refused once a review of it has started.
create or replace function public.reopen_writing(p_task uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  t public.writing_tasks%rowtype;
begin
  if not public.is_admin() then raise exception 'NUTRIREVIEW: admins only'; end if;
  select * into t from public.writing_tasks where id = p_task for update;
  if not found or t.status <> 'submitted' then
    raise exception 'NUTRIREVIEW: writing task is not submitted';
  end if;
  if t.report_id is not null then
    if exists (select 1 from public.assignments where report_id = t.report_id and status <> 'assigned') then
      raise exception 'NUTRIREVIEW: the report from this task is already being reviewed; it cannot be withdrawn';
    end if;
    update public.writing_tasks set report_id = null where id = p_task;
    delete from public.reports where id = t.report_id;
  end if;
  update public.writing_tasks
     set status = 'in_progress', submitted_at = null, updated_at = now()
   where id = p_task;
end;
$$;

-- Give every case (optionally one batch) p_per_case writers, chosen from p_writers
-- (default: every active dietitian). A writer who already has a case of the same
-- group (same patient) gets the rest of it; otherwise fewest writing tasks first,
-- then random. Returns the number of new tasks.
drop function if exists public.auto_assign_writing(integer, text);
create or replace function public.auto_assign_writing(
  p_per_case integer default 1, p_batch text default null, p_writers uuid[] default null)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  c record;
  w uuid;
  need integer;
  n integer := 0;
begin
  if not public.is_admin() then raise exception 'NUTRIREVIEW: admins only'; end if;
  if p_per_case < 1 or p_per_case > 10 then raise exception 'NUTRIREVIEW: p_per_case out of range'; end if;
  for c in
    select id, case_group from public.writing_cases
    where p_batch is null or batch = p_batch
    order by coalesce(case_group, id::text), external_id
  loop
    need := p_per_case - (select count(*) from public.writing_tasks where case_id = c.id);
    while need > 0 loop
      select p.id into w
      from public.profiles p
      where p.role = 'reviewer' and p.active
        and (p_writers is null or p.id = any(p_writers))
        and not exists (select 1 from public.writing_tasks x where x.case_id = c.id and x.writer_id = p.id)
      order by
        (c.case_group is not null and exists (
           select 1 from public.writing_tasks x join public.writing_cases y on y.id = x.case_id
           where x.writer_id = p.id and y.case_group = c.case_group)) desc,
        (select count(*) from public.writing_tasks x where x.writer_id = p.id),
        random()
      limit 1;
      exit when w is null;
      insert into public.writing_tasks (case_id, writer_id, assigned_by) values (c.id, w, auth.uid());
      n := n + 1;
      need := need - 1;
    end loop;
  end loop;
  return n;
end;
$$;

create or replace function public.reopen_review(p_assignment uuid)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'NUTRIREVIEW: admins only'; end if;
  update public.assignments
     set status = 'in_progress', submitted_at = null, updated_at = now()
   where id = p_assignment and status = 'submitted';
  if not found then raise exception 'NUTRIREVIEW: assignment is not submitted'; end if;
end;
$$;

-- Give every report (optionally only one batch) p_per_report reviewers.
-- Reviewer choice, in order: fewest reports overall; fewest reports shared with
-- the reviewers already on this report (spreads pairs evenly for agreement
-- statistics); fewest reports of this source type (AI vs dietitian mix); random.
-- A dietitian never gets a report they wrote. Returns the number of new assignments.
create or replace function public.auto_assign(
  p_rubric_id uuid, p_per_report integer default 2, p_batch text default null)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  r record;
  rev uuid;
  need integer;
  n integer := 0;
begin
  if not public.is_admin() then raise exception 'NUTRIREVIEW: admins only'; end if;
  if p_per_report < 1 or p_per_report > 10 then raise exception 'NUTRIREVIEW: p_per_report out of range'; end if;
  if not exists (select 1 from public.rubrics where id = p_rubric_id) then
    raise exception 'NUTRIREVIEW: unknown rubric';
  end if;

  for r in
    select rep.id, rs.author_email, coalesce(rs.source_type, 'other') as source_type
    from public.reports rep
    left join public.report_sources rs on rs.report_id = rep.id
    where p_batch is null or rep.batch = p_batch
    order by (rs.author_email is null), random()   -- constrained reports first
  loop
    need := p_per_report - (select count(*) from public.assignments where report_id = r.id);
    while need > 0 loop
      select p.id into rev
      from public.profiles p
      where p.role = 'reviewer' and p.active
        and not exists (select 1 from public.assignments x where x.report_id = r.id and x.reviewer_id = p.id)
        and (r.author_email is null or p.email <> lower(r.author_email))
      order by
        (select count(*) from public.assignments x where x.reviewer_id = p.id),
        (select count(*) from public.assignments x
           join public.assignments y on y.report_id = x.report_id
          where x.reviewer_id = p.id
            and y.reviewer_id in (select reviewer_id from public.assignments where report_id = r.id)),
        (select count(*) from public.assignments x
           join public.report_sources s on s.report_id = x.report_id
          where x.reviewer_id = p.id and s.source_type = r.source_type),
        random()
      limit 1;
      exit when rev is null;
      insert into public.assignments (report_id, reviewer_id, rubric_id, assigned_by)
      values (r.id, rev, p_rubric_id, auth.uid());
      n := n + 1;
      need := need - 1;
    end loop;
  end loop;
  return n;
end;
$$;

-- ---------------------------------------------------------------- export view
create or replace view public.review_export with (security_invoker = true) as
select
  a.id               as assignment_id,
  rep.external_id    as report_external_id,
  rep.title          as report_title,
  rep.batch,
  src.source_type,
  src.source_label,
  p.email            as reviewer_email,
  p.display_name     as reviewer_name,
  rub.name           as rubric_name,
  rub.version        as rubric_version,
  a.status,
  a.assigned_at,
  a.started_at,
  a.submitted_at,
  a.active_seconds,
  a.answers,
  a.overall_comment,
  (select count(*) from public.comments c where c.assignment_id = a.id) as n_comments
from public.assignments a
join public.reports rep  on rep.id = a.report_id
join public.profiles p   on p.id = a.reviewer_id
join public.rubrics rub  on rub.id = a.rubric_id
left join public.report_sources src on src.report_id = a.report_id;

-- ---------------------------------------------------------------- row-level security
alter table public.allowed_users  enable row level security;
alter table public.profiles       enable row level security;
alter table public.rubrics        enable row level security;
alter table public.reports        enable row level security;
alter table public.report_sources enable row level security;
alter table public.assignments    enable row level security;
alter table public.comments       enable row level security;
alter table public.review_history enable row level security;

drop policy if exists admin_all on public.allowed_users;
create policy admin_all on public.allowed_users for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists self_or_admin_read on public.profiles;
create policy self_or_admin_read on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_admin());
drop policy if exists admin_write on public.profiles;
create policy admin_write on public.profiles for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists read_all on public.rubrics;
create policy read_all on public.rubrics for select to authenticated using (true);
drop policy if exists admin_insert on public.rubrics;
create policy admin_insert on public.rubrics for insert to authenticated with check (public.is_admin());
drop policy if exists admin_update on public.rubrics;
create policy admin_update on public.rubrics for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists admin_delete on public.rubrics;
create policy admin_delete on public.rubrics for delete to authenticated using (public.is_admin());

drop policy if exists assigned_or_admin_read on public.reports;
create policy assigned_or_admin_read on public.reports for select to authenticated
  using (public.is_admin() or exists (
    select 1 from public.assignments a where a.report_id = reports.id and a.reviewer_id = auth.uid()));
drop policy if exists admin_insert on public.reports;
create policy admin_insert on public.reports for insert to authenticated with check (public.is_admin());
drop policy if exists admin_update on public.reports;
create policy admin_update on public.reports for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists admin_delete on public.reports;
create policy admin_delete on public.reports for delete to authenticated using (public.is_admin());

drop policy if exists admin_all on public.report_sources;
create policy admin_all on public.report_sources for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Reviewers read their own assignments; they write only through save_review / submit_review.
drop policy if exists own_or_admin_read on public.assignments;
create policy own_or_admin_read on public.assignments for select to authenticated
  using (reviewer_id = auth.uid() or public.is_admin());
drop policy if exists admin_insert on public.assignments;
create policy admin_insert on public.assignments for insert to authenticated with check (public.is_admin());
drop policy if exists admin_update on public.assignments;
create policy admin_update on public.assignments for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists admin_delete on public.assignments;
create policy admin_delete on public.assignments for delete to authenticated
  using (public.is_admin() and status <> 'submitted');

drop policy if exists own_or_admin_read on public.comments;
create policy own_or_admin_read on public.comments for select to authenticated
  using (public.is_admin() or exists (
    select 1 from public.assignments a where a.id = comments.assignment_id and a.reviewer_id = auth.uid()));
drop policy if exists own_open_insert on public.comments;
create policy own_open_insert on public.comments for insert to authenticated
  with check (exists (
    select 1 from public.assignments a
    where a.id = comments.assignment_id and a.reviewer_id = auth.uid() and a.status <> 'submitted'));
drop policy if exists own_open_update on public.comments;
create policy own_open_update on public.comments for update to authenticated
  using (exists (
    select 1 from public.assignments a
    where a.id = comments.assignment_id and a.reviewer_id = auth.uid() and a.status <> 'submitted'))
  with check (exists (
    select 1 from public.assignments a
    where a.id = comments.assignment_id and a.reviewer_id = auth.uid() and a.status <> 'submitted'));
drop policy if exists own_open_delete on public.comments;
create policy own_open_delete on public.comments for delete to authenticated
  using (exists (
    select 1 from public.assignments a
    where a.id = comments.assignment_id and a.reviewer_id = auth.uid() and a.status <> 'submitted'));

drop policy if exists admin_read on public.review_history;
create policy admin_read on public.review_history for select to authenticated using (public.is_admin());

-- Writers read the cases they are writing for and their own tasks; they write only
-- through save_writing / submit_writing.
alter table public.writing_cases   enable row level security;
alter table public.writing_tasks   enable row level security;
alter table public.writing_history enable row level security;

drop policy if exists writer_or_admin_read on public.writing_cases;
create policy writer_or_admin_read on public.writing_cases for select to authenticated
  using (public.is_admin() or exists (
    select 1 from public.writing_tasks t where t.case_id = writing_cases.id and t.writer_id = auth.uid()));
drop policy if exists admin_insert on public.writing_cases;
create policy admin_insert on public.writing_cases for insert to authenticated with check (public.is_admin());
drop policy if exists admin_update on public.writing_cases;
create policy admin_update on public.writing_cases for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists admin_delete on public.writing_cases;
create policy admin_delete on public.writing_cases for delete to authenticated
  using (public.is_admin() and not exists (
    select 1 from public.writing_tasks t where t.case_id = writing_cases.id and t.status = 'submitted'));

drop policy if exists own_or_admin_read on public.writing_tasks;
create policy own_or_admin_read on public.writing_tasks for select to authenticated
  using (writer_id = auth.uid() or public.is_admin());
drop policy if exists admin_insert on public.writing_tasks;
create policy admin_insert on public.writing_tasks for insert to authenticated with check (public.is_admin());
drop policy if exists admin_update on public.writing_tasks;
create policy admin_update on public.writing_tasks for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists admin_delete on public.writing_tasks;
create policy admin_delete on public.writing_tasks for delete to authenticated
  using (public.is_admin() and status <> 'submitted');

drop policy if exists admin_read on public.writing_history;
create policy admin_read on public.writing_history for select to authenticated using (public.is_admin());

-- ---------------------------------------------------------------- privileges
-- RLS above is the gatekeeper; these grants only expose the tables to signed-in users.
revoke all on all tables in schema public from anon;
revoke execute on all functions in schema public from anon, public;
grant usage on schema public to authenticated;
grant select, insert, update, delete on
  public.allowed_users, public.profiles, public.rubrics, public.reports,
  public.report_sources, public.assignments, public.comments,
  public.writing_cases, public.writing_tasks
  to authenticated;
grant select on public.review_history, public.review_export, public.writing_history to authenticated;
revoke insert, update, delete on public.review_history, public.writing_history from authenticated;
grant execute on function
  public.is_admin(), public.answer_is_empty(jsonb), public.question_visible(jsonb, jsonb),
  public.missing_required(jsonb, jsonb),
  public.save_review(uuid, jsonb, text, integer), public.submit_review(uuid),
  public.reopen_review(uuid), public.auto_assign(uuid, integer, text),
  public.save_writing(uuid, text, integer), public.submit_writing(uuid),
  public.reopen_writing(uuid), public.auto_assign_writing(integer, text, uuid[])
  to authenticated;
-- the auth service inserts into auth.users as supabase_auth_admin; the trigger is security definer.

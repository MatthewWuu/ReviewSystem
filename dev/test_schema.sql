-- Tests for supabase/schema.sql: sign-up gate, row-level security, review
-- lifecycle, auto-assignment balance and integrity triggers.
\set ON_ERROR_STOP on
\pset pager off

create schema t;
grant usage on schema t to authenticated, anon;

-- Act as the auth user with this email (as Supabase does from the JWT).
create function t.as_user(p_email text) returns text
language plpgsql security definer as $$
begin
  perform set_config('request.jwt.claim.sub',
    coalesce((select id::text from auth.users where email = p_email), ''), false);
  return 'now acting as ' || p_email;
end $$;

create function t.expect_error(p_sql text, p_pattern text) returns text
language plpgsql as $$
declare msg text;
begin
  begin execute p_sql; exception when others then msg := sqlerrm; end;
  if msg is null then raise exception 'FAIL expected an error but it succeeded: %', p_sql; end if;
  if msg !~* p_pattern then raise exception 'FAIL wrong error for %: %', p_sql, msg; end if;
  return 'ok (error as expected): ' || msg;
end $$;

create function t.check(p_cond boolean, p_label text) returns text
language plpgsql as $$
begin
  if p_cond is distinct from true then raise exception 'FAIL %', p_label; end if;
  return 'ok: ' || p_label;
end $$;

create function t.rows(p_sql text) returns bigint
language plpgsql as $$
declare n bigint;
begin
  execute 'with q as (' || p_sql || ') select count(*) from q' into n;
  return n;
end $$;

grant execute on all functions in schema t to authenticated, anon;

-- ================================================================ sign-up gate
insert into public.allowed_users (email, role, display_name) values
  ('admin@x.org', 'admin', 'Admin'),
  ('r1@x.org', 'reviewer', 'R1'), ('r2@x.org', 'reviewer', 'R2'), ('r3@x.org', 'reviewer', 'R3'),
  ('r4@x.org', 'reviewer', 'R4'), ('r5@x.org', 'reviewer', 'R5'),
  ('late@x.org', 'reviewer', 'Not signed up');

select t.expect_error($$insert into auth.users (email) values ('stranger@x.org')$$, 'not been invited');
select t.expect_error($$insert into auth.users (email, raw_user_meta_data) values ('r1@x.org', '{"invite_code":"wrong"}')$$, 'invite code');
select t.expect_error($$insert into auth.users (email) values ('r1@x.org')$$, 'invite code');
insert into auth.users (email, raw_user_meta_data)
  select email, jsonb_build_object('invite_code', invite_code) from public.allowed_users where email <> 'late@x.org';
select t.check((select count(*) from public.profiles) = 6, 'six profiles created');
select t.check((select role from public.profiles where email = 'admin@x.org') = 'admin', 'admin role copied from invite');
select t.check((select count(*) from public.allowed_users where claimed_at is not null) = 6, 'invites marked claimed');

-- ================================================================ pure helpers
\set def '{"sections":[{"id":"s","title":"S","questions":[{"id":"safety","type":"single","required":true,"options":[{"value":"none","label":"None"},{"value":"serious","label":"Serious"}]},{"id":"safety_detail","type":"text","required":true,"show_if":{"question":"safety","in":["serious"]}},{"id":"accuracy","type":"scale","min":1,"max":5,"required":true},{"id":"issues","type":"multi","options":[{"value":"a","label":"A"},{"value":"other","label":"Other"}]},{"id":"issues_other","type":"text","required":true,"show_if":{"question":"issues","in":["other"]}}]}]}'
select t.check(public.missing_required(:'def', '{}') = '{safety,accuracy}', 'missing: nothing answered');
select t.check(public.missing_required(:'def', '{"safety":"serious","accuracy":3}') = '{safety_detail}', 'missing: shown follow-up');
select t.check(public.missing_required(:'def', '{"safety":"none","accuracy":3,"issues":["other"]}') = '{issues_other}', 'missing: multi-select follow-up');
select t.check(public.missing_required(:'def', '{"safety":"none","accuracy":"  ","issues":["a"]}') = '{accuracy}', 'missing: blank string');
select t.check(public.missing_required(:'def', '{"safety":"none","accuracy":3,"issues":[]}') = '{}', 'missing: complete');

-- ================================================================ admin sets up a study
set role authenticated;
select t.as_user('admin@x.org');
insert into public.rubrics (name, version, definition, is_default) values ('test', '1', :'def', true);
insert into public.reports (external_id, title, body_md, batch)
  select 'rep' || g, 'Case ' || g, '# Plan ' || g || E'\n\nEat vegetables.', case when g <= 6 then 'b1' else 'b2' end
  from generate_series(1, 10) g;
insert into public.report_sources (report_id, source_type, source_label, author_email)
  select id,
         case when external_id in ('rep9', 'rep10') then 'dietitian' else 'ai' end,
         case when external_id in ('rep9', 'rep10') then 'RD-1' else 'model-x' end,
         case when external_id in ('rep9', 'rep10') then 'R1@x.org' end
  from public.reports;

select t.check(public.auto_assign((select id from public.rubrics), 2, 'b1') = 12, 'batch b1: 6 reports x 2');
select t.check(public.auto_assign((select id from public.rubrics), 2) = 8, 'remaining 4 reports x 2');
select t.check(public.auto_assign((select id from public.rubrics), 2) = 0, 'second run adds nothing');
select t.check((select bool_and(n = 2) from (select count(*) n from public.assignments group by report_id) x), 'every report has 2 reviewers');
select t.check((select max(n) - min(n) <= 1 from (select count(*) n from public.assignments group by reviewer_id) x)
               and (select count(distinct reviewer_id) from public.assignments) = 5, 'reviewer load balanced');
select t.check(not exists (select 1 from public.assignments a join public.reports r on r.id = a.report_id
                           join public.profiles p on p.id = a.reviewer_id
                           where r.external_id in ('rep9', 'rep10') and p.email = 'r1@x.org'),
               'dietitian author never reviews own report');
select t.check((select count(distinct a.reviewer_id) from public.assignments a join public.reports r on r.id = a.report_id
                where r.external_id in ('rep9', 'rep10')) >= 3, 'dietitian reports spread over at least 3 reviewers');
select reviewer, count(*) total, count(*) filter (where src = 'dietitian') dietitian
from (select p.email reviewer, s.source_type src from public.assignments a
      join public.profiles p on p.id = a.reviewer_id join public.report_sources s on s.report_id = a.report_id) x
group by 1 order by 1;

-- ================================================================ reviewer view
select t.as_user('r2@x.org');
select t.check(t.rows('select 1 from public.assignments') = 4, 'r2 sees only own 4 assignments');
select t.check(t.rows('select 1 from public.reports') = 4, 'r2 sees only assigned reports');
select t.check(t.rows('select 1 from public.report_sources') = 0, 'r2 cannot see report sources (blinding)');
select t.check(t.rows('select 1 from public.allowed_users') = 0, 'r2 cannot see invites');
select t.check(t.rows('select 1 from public.profiles') = 1, 'r2 sees only own profile');
select t.check(t.rows('select 1 from public.review_export where source_type is null') = 4, 'export view: own rows, no source');
select t.check(t.rows('select 1 from public.review_history') = 0, 'r2 cannot read history');
select t.check(t.rows($$update public.assignments set status = 'submitted' returning 1$$) = 0, 'r2 cannot update assignments directly');
select t.check(t.rows($$update public.profiles set role = 'admin' returning 1$$) = 0, 'r2 cannot promote self');
select t.expect_error($$insert into public.reports (external_id, title, body_md) values ('x', 'x', 'x')$$, 'row-level security');
select t.expect_error($$select public.auto_assign((select id from public.rubrics), 2)$$, 'admins only');
select t.expect_error($$select public.reopen_review(gen_random_uuid())$$, 'admins only');

reset role;
create temp table ids as
  select (select a.id from public.assignments a join public.profiles p on p.id = a.reviewer_id
          where p.email = 'r2@x.org' order by a.id limit 1) as mine,
         (select a.id from public.assignments a join public.profiles p on p.id = a.reviewer_id
          where p.email = 'r3@x.org' order by a.id limit 1) as other,
         (select a.report_id from public.assignments a join public.profiles p on p.id = a.reviewer_id
          where p.email = 'r3@x.org' and a.report_id not in (select report_id from public.assignments x join public.profiles q on q.id = x.reviewer_id where q.email = 'r2@x.org')
          order by a.id limit 1) as other_report;
grant select on ids to authenticated;
set role authenticated;

select t.expect_error($$insert into public.assignments (report_id, reviewer_id, rubric_id) values ((select other_report from ids), auth.uid(), (select id from public.rubrics))$$, 'row-level security');
select t.expect_error($$select public.save_review((select other from ids), '{}', null, 0)$$, 'not your assignment');
select t.expect_error($$select public.submit_review((select other from ids))$$, 'not your assignment');
select t.expect_error($$insert into public.comments (assignment_id, quote, body) values ((select other from ids), 'q', 'b')$$, 'row-level security');
select public.save_review((select mine from ids), '{"safety":"serious"}', null, 30);
select t.check((select status from public.assignments where id = (select mine from ids)) = 'in_progress', 'save sets in_progress');
select t.expect_error($$select public.save_review((select mine from ids), '[1]', null, 0)$$, 'JSON object');
select t.expect_error($$select public.submit_review((select mine from ids))$$, 'safety_detail, accuracy');
insert into public.comments (assignment_id, quote, body) values ((select mine from ids), 'Eat vegetables.', 'Too vague');
select public.save_review((select mine from ids), '{"safety":"serious","safety_detail":"Too little protein","accuracy":4}', 'Fine overall', 99999);
select t.check((select active_seconds from public.assignments where id = (select mine from ids)) = 30 + 3600, 'time increment capped at 1 h per save');
select public.submit_review((select mine from ids));
select t.check((select status from public.assignments where id = (select mine from ids)) = 'submitted', 'submitted');
select t.expect_error($$select public.save_review((select mine from ids), '{}', null, 0)$$, 'already been submitted');
select t.expect_error($$select public.submit_review((select mine from ids))$$, 'already been submitted');
select t.expect_error($$insert into public.comments (assignment_id, body) values ((select mine from ids), 'late')$$, 'row-level security');
select t.check(t.rows('delete from public.comments returning 1') = 0, 'cannot delete comments after submit');

-- ================================================================ anonymous visitor
reset role;
select set_config('request.jwt.claim.sub', '', false);
set role anon;
select t.expect_error('select * from public.reports', 'permission denied');
select t.expect_error('select * from public.assignments', 'permission denied');
select t.expect_error($$select public.save_review(gen_random_uuid(), '{}', null, 0)$$, 'permission denied');

-- ================================================================ admin integrity
reset role;
set role authenticated;
select t.as_user('admin@x.org');
select t.check(t.rows('select 1 from public.review_history') = 1, 'history snapshot written');
select t.check((select jsonb_array_length(comments) from public.review_history) = 1, 'history keeps comments');
select t.expect_error($$update public.rubrics set definition = '{"sections":[]}'$$, 'already has answers');
select t.check(t.rows($$update public.rubrics set is_default = true returning 1$$) = 1, 'non-definition rubric edits allowed');
select t.expect_error($$update public.reports set body_md = 'changed' where id = (select report_id from public.assignments where id = (select mine from ids))$$, 'already has answers');
select t.expect_error($$update public.assignments set reviewer_id = (select id from public.profiles where email = 'r5@x.org') where id = (select other from ids)$$, 'fixed|duplicate');
select t.check(t.rows($$delete from public.assignments where id = (select mine from ids) returning 1$$) = 0, 'submitted assignment cannot be deleted');
select public.reopen_review((select mine from ids));
select t.check((select status from public.assignments where id = (select mine from ids)) = 'in_progress', 'reopen works');
select t.check(t.rows($$delete from public.assignments where id = (select other from ids) returning 1$$) = 1, 'open assignment can be deleted');
select t.check(t.rows('select 1 from public.review_export where source_type is not null') = 19, 'admin export sees all rows with sources');
select t.check(t.rows('select 1 from public.allowed_users') = 7, 'admin sees invites');

-- after reopening, reviewer can edit again, and resubmission adds a second snapshot
select t.as_user('r2@x.org');
select public.save_review((select mine from ids), '{"safety":"none","accuracy":5}', 'Changed my mind', 10);
select public.submit_review((select mine from ids));
select t.as_user('admin@x.org');
select t.check(t.rows('select 1 from public.review_history') = 2, 'resubmission keeps both snapshots');

-- deactivated reviewer is skipped by auto_assign
update public.profiles set active = false where email = 'r5@x.org';
insert into public.reports (external_id, title, body_md) values ('rep11', 'Case 11', 'x');
select public.auto_assign((select id from public.rubrics), 2);
select t.check(not exists (select 1 from public.assignments a join public.reports r on r.id = a.report_id
                           join public.profiles p on p.id = a.reviewer_id
                           where r.external_id = 'rep11' and p.email = 'r5@x.org'), 'inactive reviewer skipped');

reset role;
select 'ALL SQL TESTS PASSED' as result;

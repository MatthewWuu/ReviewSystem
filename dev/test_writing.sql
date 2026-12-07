-- Tests for dietitian report writing (writing_cases, writing_tasks, save/submit/
-- reopen_writing, auto_assign_writing). Runs after test_schema.sql and reuses its
-- users (admin@x.org, r1..r5 with r5 paused) and helper functions in schema t.
\set ON_ERROR_STOP on
\pset pager off

set role authenticated;
select t.as_user('admin@x.org');
update public.profiles set active = (email <> 'r5@x.org');
insert into public.writing_cases (external_id, title, case_md, template_md, batch)
  select 'case' || g, 'Case 1' || g, '### Patient' || E'\n\n' || 'Person ' || g, E'## Priorities\n\n1. \n\n## Summary for the patient\n',
         case when g <= 3 then 'w1' else 'w2' end
  from generate_series(1, 5) g;

select t.check(public.auto_assign_writing(1, 'w1') = 3, 'batch w1: 3 cases x 1 writer');
select t.check(public.auto_assign_writing(1) = 2, 'remaining 2 cases');
select t.check(public.auto_assign_writing(1) = 0, 'second run adds nothing');
select t.check((select count(distinct writer_id) from public.writing_tasks) = 4, 'five cases spread over the 4 active writers');
select t.check(not exists (select 1 from public.writing_tasks w join public.profiles p on p.id = w.writer_id where p.email = 'r5@x.org'),
               'paused account gets no writing task');
select t.check(public.auto_assign_writing(2, 'w1') = 3, 'second writer for each w1 case');
select t.check((select bool_and(n = 2) from (select count(*) n from public.writing_tasks w join public.writing_cases c on c.id = w.case_id
                where c.batch = 'w1' group by w.case_id) x), 'w1 cases have 2 writers each');
select t.expect_error($$select public.auto_assign_writing(0)$$, 'out of range');

reset role;
create temp table w as
  select (select w.id from public.writing_tasks w join public.profiles p on p.id = w.writer_id
          where p.email = 'r2@x.org' order by w.assigned_at, w.id limit 1) as mine,
         (select w.id from public.writing_tasks w join public.profiles p on p.id = w.writer_id
          where p.email = 'r3@x.org' order by w.assigned_at, w.id limit 1) as other;
grant select on w to authenticated;
set role authenticated;

-- ================================================================ writer view
select t.as_user('r2@x.org');
select t.check(t.rows('select 1 from public.writing_tasks') = (select count(*) from public.writing_tasks w2
                 join public.profiles p on p.id = w2.writer_id where p.email = 'r2@x.org'), 'r2 sees only own writing tasks');
select t.check(t.rows('select 1 from public.writing_cases') = t.rows('select 1 from public.writing_tasks'), 'r2 sees only cases assigned to them');
select t.check(t.rows('select 1 from public.writing_history') = 0, 'r2 cannot read writing history');
select t.check(t.rows($$update public.writing_tasks set status = 'submitted' returning 1$$) = 0, 'r2 cannot update tasks directly');
select t.check(t.rows($$update public.writing_cases set case_md = 'x' returning 1$$) = 0, 'r2 cannot edit cases');
select t.expect_error($$insert into public.writing_cases (external_id, title, case_md) values ('x', 'x', 'x')$$, 'row-level security');
select t.expect_error($$select public.save_writing((select other from w), 'text', 0)$$, 'not your writing task');
select t.expect_error($$select public.submit_writing((select other from w))$$, 'not your writing task');
select t.expect_error($$select public.auto_assign_writing(1)$$, 'admins only');
select t.expect_error($$select public.reopen_writing((select mine from w))$$, 'admins only');

select public.save_writing((select mine from w), E'## Priorities\n\n1. \n\n## Summary for the patient\n', 20);
select t.check((select status from public.writing_tasks where id = (select mine from w)) = 'in_progress', 'save sets in_progress');
select t.expect_error($$select public.submit_writing((select mine from w))$$, 'empty template');
select public.save_writing((select mine from w), E'## Priorities\n\n1. Sodium\n\nShort.', 99999);
select t.check((select active_seconds from public.writing_tasks where id = (select mine from w)) = 20 + 3600, 'time increment capped at 1 h per save');
select t.expect_error($$select public.submit_writing((select mine from w))$$, 'too short');
select t.expect_error($$select public.save_writing((select mine from w), repeat('x', 100001), 0)$$, 'too long');
select public.save_writing((select mine from w),
  E'## Priorities\n\n1. Blood pressure: sodium intake is about 3,400 mg a day.\n\n## Summary for the patient\n\n'
  || 'Cut back on canned soup and deli meat, cook with herbs instead of salt, and keep eating the fruit you already like. '
  || 'Choose low-fat milk.', 30);
select t.check(public.submit_writing((select mine from w)) is not null, 'submit returns the new report id');
select t.check((select status from public.writing_tasks where id = (select mine from w)) = 'submitted', 'task submitted');
select t.expect_error($$select public.save_writing((select mine from w), 'more', 0)$$, 'already been submitted');
select t.expect_error($$select public.submit_writing((select mine from w))$$, 'already been submitted');
select t.check(t.rows('select 1 from public.report_sources') = 0, 'writer still cannot read report sources');

-- ================================================================ the written report enters review
select t.as_user('admin@x.org');
select t.check((select count(*) from public.writing_history) = 1, 'history snapshot written');
create temp table made as
  select r.*, s.source_type, s.source_label, s.author_email, s.meta
  from public.reports r join public.report_sources s on s.report_id = r.id
  where r.id = (select report_id from public.writing_tasks where id = (select mine from w));
select t.check((select source_type from made) = 'dietitian', 'report source is dietitian');
select t.check((select author_email from made) = 'r2@x.org', 'author is the writer');
select t.check((select title from made) = (select c.title from public.writing_cases c join public.writing_tasks wt on wt.case_id = c.id where wt.id = (select mine from w)),
               'report title is the case title');
select t.check((select case_md from made) like '### Patient%', 'report carries the case information');
select t.check((select body_md from made) like '## Priorities%sodium%', 'report body is the written text');
select t.check((select external_id from made) ~ '^case[0-9]+_[0-9a-f]{6}$', 'external id looks like any other report id');
select t.check((select meta ->> 'writing_task_id' from made) = (select mine::text from w), 'source meta links the writing task');
select public.auto_assign((select id from public.rubrics where is_default), 2);
select t.check((select count(*) from public.assignments where report_id = (select id from made)) = 2, 'written report gets 2 reviewers');
select t.check(not exists (select 1 from public.assignments a join public.profiles p on p.id = a.reviewer_id
                           where a.report_id = (select id from made) and p.email = 'r2@x.org'), 'writer never reviews own report');

-- reopen withdraws the report while no review has started
select t.check(t.rows($$delete from public.writing_tasks where id = (select mine from w) returning 1$$) = 0, 'submitted task cannot be deleted');
select public.reopen_writing((select mine from w));
select t.check((select status from public.writing_tasks where id = (select mine from w)) = 'in_progress', 'reopen sets in_progress');
select t.check(not exists (select 1 from public.reports where id = (select id from made)), 'reopen withdraws the report');
select t.check(not exists (select 1 from public.assignments where report_id = (select id from made)), 'and its unstarted assignments');
select t.expect_error($$select public.reopen_writing((select mine from w))$$, 'not submitted');
select t.expect_error($$update public.writing_cases set case_md = 'changed' where id = (select case_id from public.writing_tasks where id = (select mine from w))$$, 'already has a report being written');
select t.check(t.rows($$update public.writing_cases set title = 'Case 99' where id = (select case_id from public.writing_tasks where id = (select mine from w)) returning 1$$) = 1, 'case title can still change');

-- resubmit, start a review of it, then reopening is refused
select t.as_user('r2@x.org');
select public.submit_writing((select mine from w));
select t.as_user('admin@x.org');
select t.check((select count(*) from public.writing_history) = 2, 'resubmission keeps both snapshots');
select public.auto_assign((select id from public.rubrics where is_default), 2);
reset role;
create temp table rev as
  select a.id, p.email from public.assignments a join public.profiles p on p.id = a.reviewer_id
  where a.report_id = (select report_id from public.writing_tasks where id = (select mine from w)) order by a.id limit 1;
grant select on rev to authenticated;
set role authenticated;
select t.as_user((select email from rev));
select public.save_review((select id from rev), '{"accuracy":3}', null, 5);
select t.as_user('admin@x.org');
select t.expect_error($$select public.reopen_writing((select mine from w))$$, 'already being reviewed');
select t.check((select report_id from public.writing_tasks where id = (select mine from w)) is not null, 'report kept after refused reopen');

-- an open task can be deleted; anonymous visitors see nothing
select t.check(t.rows($$delete from public.writing_tasks where id = (select other from w) returning 1$$) = 1, 'open task can be deleted');
reset role;
select set_config('request.jwt.claim.sub', '', false);
set role anon;
select t.expect_error('select * from public.writing_cases', 'permission denied');
select t.expect_error($$select public.save_writing(gen_random_uuid(), 'x', 0)$$, 'permission denied');

reset role;

-- ================================================================ patient groups, chosen writers, template guidance
set role authenticated;
select t.as_user('admin@x.org');
insert into public.writing_cases (external_id, title, case_md, template_md, batch, case_group)
  select 'NO-E' || lpad(p::text, 3, '0') || '_d' || d, 'NO-E' || lpad(p::text, 3, '0') || ' Day ' || d, 'case', 
         E'## Dietary assessment\n<!-- describe the day -->\n\n## Follow-up\n<!-- when to check -->\n', 'formal',
         'NO-E' || lpad(p::text, 3, '0')
  from generate_series(1, 12) p, generate_series(1, 2) d;
select t.check(public.auto_assign_writing(1, 'formal',
  array(select id from public.profiles where email in ('r1@x.org', 'r2@x.org', 'r3@x.org'))) = 24, '12 patients x 2 days assigned');
select t.check((select bool_and(n = 1) from (select count(distinct w.writer_id) n from public.writing_tasks w
                join public.writing_cases c on c.id = w.case_id where c.batch = 'formal' group by c.case_group) x),
               'both days of a patient go to the same writer');
select t.check((select array_agg(n order by n) = '{8,8,8}' from (select count(*) n from public.writing_tasks w
                join public.writing_cases c on c.id = w.case_id where c.batch = 'formal' group by w.writer_id) x),
               'only the 3 chosen writers, 4 patients (8 days) each');
select t.check(not exists (select 1 from public.writing_tasks w join public.writing_cases c on c.id = w.case_id
                           join public.profiles p on p.id = w.writer_id where c.batch = 'formal' and p.email = 'r4@x.org'),
               'a dietitian who is not chosen writes nothing (assessor firewall)');

reset role;
create temp table g as
  select w.id, p.email from public.writing_tasks w join public.writing_cases c on c.id = w.case_id
  join public.profiles p on p.id = w.writer_id where c.external_id = 'NO-E001_d1';
grant select on g to authenticated;
set role authenticated;
select t.as_user((select email from g));
select public.save_writing((select id from g), E'## Dietary assessment\n<!-- describe the day -->\n\n## Follow-up\n<!-- when to check -->\n', 0);
select t.expect_error($$select public.submit_writing((select id from g))$$, 'empty template');
select public.save_writing((select id from g), E'## Dietary assessment\n<!-- describe the day -->\nEnergy about 1,500 kcal; sodium 3,900 mg mostly from deli meat and canned soup; fiber 9 g.\n\n\n\n## Follow-up\n<!-- when to check -->\nRecheck a 24-hour recall in 4 weeks; review blood pressure log and weight; repeat potassium if diuretic dose changes.', 0);
select public.submit_writing((select id from g));
select t.as_user('admin@x.org');
select t.check((select r.body_md from public.reports r join public.writing_tasks w on w.report_id = r.id where w.id = (select id from g)) !~ '<!--',
               'template guidance comments are removed from the report');
select t.check((select r.body_md from public.reports r join public.writing_tasks w on w.report_id = r.id where w.id = (select id from g)) !~ E'\n\n\n',
               'blank-line runs collapsed');
reset role;
select 'ALL WRITING TESTS PASSED' as result;

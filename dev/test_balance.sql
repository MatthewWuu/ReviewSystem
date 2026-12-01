-- Realistic-scale assignment check: 150 reports (30 written by dietitians who are
-- also reviewers), 5 reviewers, 2 reviewers per report.
\set ON_ERROR_STOP on
\pset pager off
set role authenticated;
select t.as_user('admin@x.org');
update public.profiles set active = true;
insert into public.reports (external_id, title, body_md, batch)
  select 'big' || g, 'Case B' || g, 'text ' || g, 'big' from generate_series(1, 150) g;
insert into public.report_sources (report_id, source_type, author_email)
  select id, case when n <= 30 then 'dietitian' else 'ai' end,
         case when n <= 30 then 'r' || (1 + n % 3) || '@x.org' end
  from (select id, row_number() over (order by external_id) n from public.reports where batch = 'big') x;
select t.check(public.auto_assign((select id from public.rubrics), 2, 'big') = 300, 'big batch: 300 assignments');
select t.check((select max(n) - min(n) <= 1 from (select count(*) n from public.assignments group by reviewer_id) x),
               'cumulative load within 1 report');
select t.check((select max(n) - min(n) <= 6 from (select count(*) n from public.assignments a
                join public.assignments b on a.report_id = b.report_id and a.reviewer_id < b.reviewer_id
                join public.reports r on r.id = a.report_id where r.batch = 'big'
                group by a.reviewer_id, b.reviewer_id) x)
               and (select count(*) from (select distinct a.reviewer_id, b.reviewer_id from public.assignments a
                join public.assignments b on a.report_id = b.report_id and a.reviewer_id < b.reviewer_id
                join public.reports r on r.id = a.report_id where r.batch = 'big') y) = 10,
               'all 10 reviewer pairs used, within 6 reports of each other');
select t.check((select max(n) - min(n) <= 4 from (select count(*) n from public.assignments a
                join public.report_sources s on s.report_id = a.report_id
                join public.reports r on r.id = a.report_id
                where r.batch = 'big' and s.source_type = 'dietitian' group by a.reviewer_id) x),
               'dietitian-written reports spread within 4 per reviewer');
select t.check(not exists (select 1 from public.assignments a join public.report_sources s on s.report_id = a.report_id
                           join public.profiles p on p.id = a.reviewer_id where p.email = s.author_email),
               'big batch: no one reviews own report');
select p.email, count(*) total, count(*) filter (where s.source_type = 'dietitian') dietitian
from public.assignments a join public.reports r on r.id = a.report_id
join public.report_sources s on s.report_id = a.report_id join public.profiles p on p.id = a.reviewer_id
where r.batch = 'big' group by 1 order by 1;
select x.p1, x.p2, count(*) shared_reports from (
  select least(pa.email, pb.email) p1, greatest(pa.email, pb.email) p2, a.report_id
  from public.assignments a join public.assignments b on a.report_id = b.report_id and a.reviewer_id < b.reviewer_id
  join public.profiles pa on pa.id = a.reviewer_id join public.profiles pb on pb.id = b.reviewer_id
  join public.reports r on r.id = a.report_id where r.batch = 'big') x group by 1, 2 order by 1, 2;
reset role;
select 'BALANCE TEST PASSED' as result;

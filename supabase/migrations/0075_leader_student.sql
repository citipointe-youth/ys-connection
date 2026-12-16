-- 0075 (Dec 2026, Student leader login): the student a Leader record was made for. Additive, nullable.
-- Set only when an admin binds a Student leader account to a student; an account for an adult leader never sets it.
alter table leaders add column if not exists student_id text;

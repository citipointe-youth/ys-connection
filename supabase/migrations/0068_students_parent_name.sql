-- 0068 (rev 31): the parent's full name on each student, copied from the Elvanto roster push. Plain text (only the phones are encrypted). Null = not known.
alter table students add column if not exists parent_name text;

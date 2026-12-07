-- 0067 (rev 30): the Elvanto People Category title on each roster row. Null = none or not known.
alter table link_roster add column if not exists category text;

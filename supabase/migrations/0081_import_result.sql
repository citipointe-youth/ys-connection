-- 0081 (Jan 2027, direct attendance send): what an import answered, so a lost reply can be read again.
-- Numbers only (counts, skipped rows, shared names), never a name. Additive, nullable. Rollback leaves the column unused.
alter table import_records add column if not exists result jsonb;

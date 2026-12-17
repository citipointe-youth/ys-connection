-- 0077 (Dec 2026): the name of the quad leader who holds the PIN. Set by the admin next to the PIN; goes when the PIN is cleared.
alter table quad_pins add column if not exists leader_name text;

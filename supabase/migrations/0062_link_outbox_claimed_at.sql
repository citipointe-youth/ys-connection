-- Migration 0062: link_outbox.claimed_at, stamped when a pending row is leased (2026-12-05, W0 / I-1 fix 8). Additive.
-- SQL only (the app never reads it): splits queue wait (claimed_at - created_at) from run time. null = never claimed, or a row from before 0062.
alter table link_outbox add column if not exists claimed_at timestamptz;

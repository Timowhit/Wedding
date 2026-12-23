-- CLD-051: each person can turn off, reword or re-time the checklist tasks added when a vendor is
-- booked. An empty object means the standard three tasks (BOOKED_VENDOR_TASKS), unchanged.
ALTER TABLE users ADD COLUMN IF NOT EXISTS vendor_task_prefs JSONB NOT NULL DEFAULT '{}'::jsonb;

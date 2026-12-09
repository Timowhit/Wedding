-- ============================================================
--  051: checklist task dependencies (CLD-072)
--  "B waits for A": a task cannot be ticked while a task it waits for is still open.
--  One row per link. Both tasks belong to the same wedding, which the database enforces with
--  composite foreign keys (task, wedding) against a UNIQUE (id, wedding_id) key on
--  checklist_tasks, the pattern of migration 048. A task never waits for itself. Deleting either
--  task, or the wedding, deletes the link. Cycles (A waits for B waits for A) are refused by the
--  model, which locks the wedding's tasks while it checks (models/checklist.js).
--  Only adds things. Safe to run more than once.
-- ============================================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'checklist_tasks_id_wedding_key') THEN
    ALTER TABLE checklist_tasks ADD CONSTRAINT checklist_tasks_id_wedding_key UNIQUE (id, wedding_id);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS checklist_task_dependencies (
  task_id        UUID        NOT NULL,
  depends_on_id  UUID        NOT NULL,
  wedding_id     UUID        NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (task_id, depends_on_id),
  CONSTRAINT checklist_task_dependencies_not_self CHECK (task_id <> depends_on_id),
  CONSTRAINT checklist_task_dependencies_task_fkey
    FOREIGN KEY (task_id, wedding_id) REFERENCES checklist_tasks (id, wedding_id) ON DELETE CASCADE,
  CONSTRAINT checklist_task_dependencies_depends_on_fkey
    FOREIGN KEY (depends_on_id, wedding_id) REFERENCES checklist_tasks (id, wedding_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS checklist_task_dependencies_depends_on_idx
  ON checklist_task_dependencies (depends_on_id);

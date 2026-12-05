-- A planner's default whole-wedding template: preselected (and used when none is picked) when a
-- lead is booked or a client wedding is added. Deleting the template clears it.
ALTER TABLE users ADD COLUMN IF NOT EXISTS default_template_id UUID REFERENCES templates(id) ON DELETE SET NULL;

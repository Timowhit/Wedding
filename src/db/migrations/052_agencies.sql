-- ============================================================
--  052: planning companies (Agency plan, CLD-018 release 1)
--  agencies: a planning company. agency_members: who is in it, as its administrator (the one who
--  pays for the Agency plan, exactly one) or a planner. A person is in at most one company, so
--  whose plan covers them and who sees their totals is never ambiguous.
--  agency_invites: single-use email invites for a planner to join, by an unguessable token.
--  Joining a company gives no access to anyone's weddings: wedding access stays membership-based.
--  Only adds things. Safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS agencies (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT        NOT NULL,
  created_by  UUID        REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS agency_members (
  agency_id  UUID        NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
  user_id    UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       TEXT        NOT NULL,
  joined_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (agency_id, user_id)
);

CREATE TABLE IF NOT EXISTS agency_invites (
  id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id      UUID        NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
  invited_by     UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invited_email  TEXT        NOT NULL,
  token          TEXT        NOT NULL,
  expires_at     TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '7 days',
  accepted_at    TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS agency_invites_agency_idx ON agency_invites (agency_id, created_at DESC);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'agencies_name_check') THEN
    -- AGENCY_NAME_MAX in constants.js.
    ALTER TABLE agencies ADD CONSTRAINT agencies_name_check CHECK (char_length(name) BETWEEN 1 AND 120);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'agency_members_role_check') THEN
    ALTER TABLE agency_members ADD CONSTRAINT agency_members_role_check CHECK (role IN ('admin', 'planner'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'agency_members_user_key') THEN
    -- One company per person.
    ALTER TABLE agency_members ADD CONSTRAINT agency_members_user_key UNIQUE (user_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'agency_invites_token_key') THEN
    ALTER TABLE agency_invites ADD CONSTRAINT agency_invites_token_key UNIQUE (token);
  END IF;
END $$;

-- Exactly one administrator per company: the database refuses a second.
CREATE UNIQUE INDEX IF NOT EXISTS agency_members_one_admin ON agency_members (agency_id) WHERE role = 'admin';

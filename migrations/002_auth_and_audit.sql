-- Phase 1. Sign in, and the audit log.
--
-- The audit log is here rather than bolted on at the end, because adding it
-- later means walking back through every read path and hoping none were
-- missed, and because the first months of real use would have no trail.

-- Administrators pre-create users. There is no open signup and no
-- just-in-time provisioning on first SSO login: signing in with a Lindentech
-- account proves who you are, it does not decide you should have an account.
CREATE TABLE users (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants (id),
  email              text NOT NULL,
  name               text NOT NULL,
  role               text NOT NULL DEFAULT 'member',
  status             text NOT NULL DEFAULT 'active',
  -- Set on first successful SSO sign in, matched on email before that.
  entra_oid          text,
  -- Break-glass password login. Null means this user cannot use it.
  password_hash      text,
  -- Encrypted through secretbox. Mandatory for any password login.
  totp_secret        text,
  totp_confirmed_at  timestamptz,
  last_login_at      timestamptz,
  last_login_method  text,
  version            integer NOT NULL DEFAULT 1,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  deleted_at         timestamptz,
  CONSTRAINT users_role_check CHECK (role IN ('admin', 'member')),
  CONSTRAINT users_status_check CHECK (status IN ('active', 'suspended'))
);

CREATE UNIQUE INDEX users_tenant_email_key
  ON users (tenant_id, lower(email))
  WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX users_entra_oid_key
  ON users (entra_oid)
  WHERE deleted_at IS NULL AND entra_oid IS NOT NULL;

-- Server side sessions. The cookie carries a signed session id and nothing
-- else, so revoking a session here ends it everywhere immediately.
CREATE TABLE sessions (
  id            text PRIMARY KEY,
  tenant_id     uuid NOT NULL REFERENCES tenants (id),
  user_id       uuid NOT NULL REFERENCES users (id),
  auth_method   text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  revoked_at    timestamptz,
  revoked_reason text,
  ip            text,
  user_agent    text,
  CONSTRAINT sessions_auth_method_check CHECK (auth_method IN ('entra', 'password'))
);

CREATE INDEX sessions_user_idx ON sessions (user_id, created_at DESC);
CREATE INDEX sessions_expiry_idx ON sessions (expires_at) WHERE revoked_at IS NULL;

-- The OIDC round trip. state, nonce and the PKCE verifier live in the
-- database rather than a cookie, so a callback cannot be replayed and the
-- App Service instance that finishes the flow need not be the one that
-- started it.
CREATE TABLE auth_flows (
  state          text PRIMARY KEY,
  tenant_id      uuid NOT NULL REFERENCES tenants (id),
  nonce          text NOT NULL,
  code_verifier  text NOT NULL,
  redirect_to    text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL,
  consumed_at    timestamptz,
  ip             text
);

CREATE INDEX auth_flows_expiry_idx ON auth_flows (expires_at);

-- A password login that has passed the password and is waiting on TOTP. It
-- is not a session, and it cannot read anything.
CREATE TABLE login_challenges (
  id          text PRIMARY KEY,
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  user_id     uuid NOT NULL REFERENCES users (id),
  attempts    integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  consumed_at timestamptz,
  ip          text
);

CREATE INDEX login_challenges_expiry_idx ON login_challenges (expires_at);

-- For most systems the interesting events are writes. Here the interesting
-- event is somebody opening a client's documentation, so reads are recorded
-- too. An MSP replacing ITGlue without a read trail has gone backwards on
-- its own compliance.
CREATE TABLE audit_log (
  id            bigserial PRIMARY KEY,
  tenant_id     uuid REFERENCES tenants (id),
  at            timestamptz NOT NULL DEFAULT now(),
  action        text NOT NULL,
  outcome       text NOT NULL,
  -- Null when the actor is not a user we know, which is itself the point of
  -- the row. actor_label then carries what they presented.
  actor_user_id uuid REFERENCES users (id),
  actor_label   text,
  object_type   text,
  object_id     text,
  client_id     uuid,
  -- Never a vendor response wholesale. What was fetched and how many, not
  -- what came back.
  detail        jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip            text,
  user_agent    text,
  request_id    text,
  CONSTRAINT audit_log_outcome_check CHECK (outcome IN ('ok', 'denied', 'error'))
);

CREATE INDEX audit_log_tenant_at_idx ON audit_log (tenant_id, at DESC);
CREATE INDEX audit_log_actor_at_idx ON audit_log (actor_user_id, at DESC);
CREATE INDEX audit_log_action_at_idx ON audit_log (action, at DESC);
CREATE INDEX audit_log_object_idx ON audit_log (object_type, object_id, at DESC);

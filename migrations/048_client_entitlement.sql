-- Who is allowed to see which clients.
--
-- Glyn, 03/12/2026: "I want to have the ability to say grant access to
-- all clients, grant access to all clients except XYZ or Only XYZ
-- clients. So, if you add a new client and someone is set to only xyz
-- they will not be able to see that client. But if someone is allow
-- all except xyz they will see the new client."
--
-- Until now every signed in person could see every client. That was
-- true of the code and not true of the comments, which said
-- entitlement was checked. It is checked from here.
--
-- Three modes, and the whole difference between them is what happens
-- to a client that does not exist yet:
--
--   all     every client, including the ones imported tomorrow
--   except  every client but the named ones. A new client IS seen
--   only    the named ones and nothing else. A new client is NOT seen
--
-- That is the point of having two list modes rather than one. "Except"
-- is a standing permission with holes cut in it, and it keeps up with
-- the client list on its own. "Only" is a fixed list, and it stays
-- fixed on purpose: somebody given three clients to look after does
-- not silently acquire the fourth because an import ran overnight.
--
-- The default is 'all', because that is what every existing account
-- already had and a migration must not quietly take access away from
-- people who are using the system this morning.

ALTER TABLE users
  ADD COLUMN client_access text NOT NULL DEFAULT 'all'
    CHECK (client_access IN ('all', 'except', 'only'));

-- The named clients. One table for both list modes, because the list
-- is the same question in each: which clients did somebody point at.
-- What pointing at them does is `client_access` above, and that is
-- deliberately not repeated per row. Two places to say the same thing
-- is two places to disagree.
CREATE TABLE user_client_access (
  tenant_id  uuid NOT NULL REFERENCES tenants (id),
  user_id    uuid NOT NULL REFERENCES users (id),
  client_id  uuid NOT NULL REFERENCES clients (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, client_id)
);

-- Read on every request made by somebody who is not on 'all', so it is
-- read far more often than it is written.
CREATE INDEX user_client_access_user_idx
  ON user_client_access (tenant_id, user_id);

-- And the other direction: removing a client has to find the people
-- who named it.
CREATE INDEX user_client_access_client_idx
  ON user_client_access (tenant_id, client_id);

-- Our own company is not in any of this.
--
-- The self row is a clients row so that documents, assets and networks
-- work on it, and `clients.is_self` is why it is kept out of every
-- client list, count and picker. Entitlement is about which of our
-- CLIENTS somebody may see, so the self row sits outside it and is
-- visible to anybody with an account.
--
-- That holds for exactly as long as an account means a member of
-- staff. The day somebody gives a client their own login to read their
-- own documentation, this is the line that is wrong, and it will need
-- a role that cannot reach the self row at all rather than a longer
-- exception list. Written down here so that day starts with a known
-- decision rather than a discovery.

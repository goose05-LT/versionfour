-- Two different things were both called a role.
--
-- Glyn, 09/12/2026: "there are roles that relate to what people hold versus
-- the versionfour role, which might need to be a different name. Right now
-- it is member or Administrator."
--
-- He is right, and the ambiguity was already in the schema. `roles` and
-- `user_roles` hold what a person is in the business: Documentation
-- Reviewer, Security Lead. Those are the ones named on the RACI and they
-- travel with the person. `users.role` held something else entirely: what
-- the account may do in this application. One of them changes when
-- somebody is promoted, the other when an administrator decides to trust
-- them with the delete button, and reading `user.role` next to `user.roles`
-- gave no clue which was which.
--
-- So the platform one becomes `access_level`, and `role` keeps the meaning
-- the business already gives it.
--
-- The values are deliberately unchanged. 'admin' and 'member' are what the
-- levels are today, and renaming them before the levels themselves are
-- redesigned (add, edit, view and delete per area, assigned from the Entra
-- enterprise app) would mean naming them twice. This migration is a rename
-- and nothing else: nobody's access changes by a single row.

ALTER TABLE users RENAME COLUMN role TO access_level;

ALTER TABLE users RENAME CONSTRAINT users_role_check TO users_access_level_check;

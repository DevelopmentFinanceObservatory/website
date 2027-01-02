-- Altering "user" waits for every open reader of it, and each session check queues behind that wait, so a wait over 10 s fails the migration and the deploy can run it again.
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
CREATE TABLE "component_accounts_served" (
	"id" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"first_served_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "component_accounts_served_one_row" CHECK ("component_accounts_served"."id")
);
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "components_deleted_at" timestamp with time zone;--> statement-breakpoint
-- Migration 0000's default privileges give the runtime role full read and
-- write on every new table. A row here is permanent, so the role keeps
-- SELECT and INSERT alone.
REVOKE UPDATE, DELETE ON "component_accounts_served" FROM "{{RUNTIME_DB_USER}}";--> statement-breakpoint
-- Once the row above exists, an account's components can be public in
-- dfo-apis, which only the account's deletion there withdraws. The trigger
-- keeps a user row until that deletion is confirmed, whichever release or
-- person deletes the row. The migrator owns the function and the table, so
-- the runtime role cannot drop, replace or disable the trigger. The function
-- runs with the deleting role's rights, which must cover SELECT on
-- component_accounts_served. A confirmation stays true for the life of the
-- row, because dfo-apis lets a deleted account own no new component. With no
-- row in component_accounts_served, as in every database at this migration,
-- each delete passes.
CREATE FUNCTION "user_components_deleted"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  -- Named with its schema, so a temporary table cannot stand in for it.
  IF EXISTS (SELECT 1 FROM public."component_accounts_served") THEN
    RAISE EXCEPTION 'the components of user % are not confirmed deleted', OLD."id"
      USING ERRCODE = 'restrict_violation',
        HINT = 'Delete the account through the website, which asks dfo-apis first and then sets components_deleted_at.';
  END IF;
  RETURN OLD;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "user_components_deleted"
BEFORE DELETE ON "user"
FOR EACH ROW WHEN (OLD."components_deleted_at" IS NULL)
EXECUTE FUNCTION "user_components_deleted"();

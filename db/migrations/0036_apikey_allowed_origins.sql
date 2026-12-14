-- The web origins a publishable (dfo_p_) key is honoured from. Apply before
-- the release that reads it: the proxy's key lookup selects this column, and
-- while it is missing every lookup fails and keyed calls run as anonymous.
ALTER TABLE "apikey" ADD COLUMN "allowed_origins" text[] DEFAULT '{}'::text[] NOT NULL;

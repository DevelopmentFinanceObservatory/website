-- The foreign key waits for every open writer of "user", and sign-ins queue behind that wait, so a wait over 10 s fails the migration and the deploy can run it again. "user" is locked before "studio_session_owner", the order an account deletion takes them.
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
CREATE TABLE "deleted_conversation" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"deleted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "deleted_conversation" ADD CONSTRAINT "deleted_conversation_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deleted_conversation_user_idx" ON "deleted_conversation" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "studio_session_owner" ADD COLUMN "unsaved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "studio_session_owner" ADD COLUMN "queued_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "studio_session_owner" ADD COLUMN "erased_at" timestamp with time zone;--> statement-breakpoint
-- The erasure finds a conversation by its owner row, so a save made while 0027 deployed, which has none, gets one by 0027's rule.
INSERT INTO "studio_session_owner" ("agent_session_id", "user_id")
SELECT DISTINCT ON ("agent_session_id") "agent_session_id", "user_id"
FROM "conversation"
WHERE "agent_session_id" IS NOT NULL
ORDER BY "agent_session_id", "created_at", "id"
ON CONFLICT DO NOTHING;

-- The foreign key waits for every open writer of "user", and sign-ins queue behind that wait, so a wait over 10 s fails the migration and the deploy can run it again.
SET LOCAL lock_timeout = '10s';--> statement-breakpoint
CREATE TABLE "guest_move" (
	"guest" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "guest_move" ADD CONSTRAINT "guest_move_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "guest_move_user_idx" ON "guest_move" USING btree ("user_id");

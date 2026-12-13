CREATE TABLE "receipts" (
	"attempt_id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"digest" text NOT NULL,
	"signature" text NOT NULL,
	"answered" integer NOT NULL,
	"total" integer NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "receipts_code_unique" UNIQUE("code")
);
--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_attempt_id_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."attempts"("id") ON DELETE no action ON UPDATE no action;
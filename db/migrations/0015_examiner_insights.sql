-- Idempotent: a preview database may already hold these tables from before this migration was renumbered.
CREATE TABLE IF NOT EXISTS "insight_recaps" (
	"exam_id" uuid NOT NULL,
	"finding_key" text NOT NULL,
	"count" integer NOT NULL,
	"total" integer NOT NULL,
	"recap" text NOT NULL,
	"exercise" jsonb NOT NULL,
	"source" text NOT NULL,
	"model" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"edited_by" uuid,
	"edited_at" timestamp with time zone,
	CONSTRAINT "insight_recaps_exam_id_finding_key_pk" PRIMARY KEY("exam_id","finding_key")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "integrity_briefings" (
	"attempt_id" uuid PRIMARY KEY NOT NULL,
	"claims" jsonb NOT NULL,
	"event_count" integer NOT NULL,
	"source" text NOT NULL,
	"model" text,
	"note" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone
);
--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "insight_recaps" ADD CONSTRAINT "insight_recaps_exam_id_exams_id_fk" FOREIGN KEY ("exam_id") REFERENCES "public"."exams"("id") ON DELETE no action ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "insight_recaps" ADD CONSTRAINT "insight_recaps_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "insight_recaps" ADD CONSTRAINT "insight_recaps_edited_by_users_id_fk" FOREIGN KEY ("edited_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "integrity_briefings" ADD CONSTRAINT "integrity_briefings_attempt_id_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."attempts"("id") ON DELETE no action ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "integrity_briefings" ADD CONSTRAINT "integrity_briefings_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "integrity_briefings" ADD CONSTRAINT "integrity_briefings_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN null; END $$;
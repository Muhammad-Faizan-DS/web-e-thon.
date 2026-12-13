-- Idempotent: a preview database may already hold these tables from before this migration was renumbered.
CREATE TABLE IF NOT EXISTS "coach_explanations" (
	"attempt_id" uuid NOT NULL,
	"question_id" uuid NOT NULL,
	"criterion_key" text DEFAULT '' NOT NULL,
	"text" text NOT NULL,
	"key_idea" text DEFAULT '' NOT NULL,
	"steps" jsonb NOT NULL,
	"source" text NOT NULL,
	"model" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "coach_explanations_attempt_id_question_id_criterion_key_pk" PRIMARY KEY("attempt_id","question_id","criterion_key")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "coach_practice" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"attempt_id" uuid NOT NULL,
	"question_id" uuid NOT NULL,
	"criterion_key" text DEFAULT '' NOT NULL,
	"question" text NOT NULL,
	"options" jsonb NOT NULL,
	"source" text NOT NULL,
	"model" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"choice" text,
	"answered_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "coach_settings" (
	"exam_id" uuid PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "coach_explanations" ADD CONSTRAINT "coach_explanations_attempt_id_question_id_attempt_questions_attempt_id_question_id_fk" FOREIGN KEY ("attempt_id","question_id") REFERENCES "public"."attempt_questions"("attempt_id","question_id") ON DELETE no action ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "coach_practice" ADD CONSTRAINT "coach_practice_attempt_id_question_id_attempt_questions_attempt_id_question_id_fk" FOREIGN KEY ("attempt_id","question_id") REFERENCES "public"."attempt_questions"("attempt_id","question_id") ON DELETE no action ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "coach_settings" ADD CONSTRAINT "coach_settings_exam_id_exams_id_fk" FOREIGN KEY ("exam_id") REFERENCES "public"."exams"("id") ON DELETE no action ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "coach_settings" ADD CONSTRAINT "coach_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "coach_practice_question_idx" ON "coach_practice" USING btree ("attempt_id","question_id","created_at");
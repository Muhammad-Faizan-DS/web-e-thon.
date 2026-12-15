CREATE TABLE "ai_examiner_rounds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"candidate_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"topic" text NOT NULL,
	"level" integer NOT NULL,
	"question" text NOT NULL,
	"options" jsonb NOT NULL,
	"source" text NOT NULL,
	"model" text,
	"choice" text,
	"answered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_examiner_level" CHECK ("ai_examiner_rounds"."level" between 1 and 5)
);
--> statement-breakpoint
ALTER TABLE "ai_examiner_rounds" ADD CONSTRAINT "ai_examiner_rounds_candidate_id_users_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_examiner_rounds" ADD CONSTRAINT "ai_examiner_rounds_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_examiner_rounds_session_idx" ON "ai_examiner_rounds" USING btree ("candidate_id","course_id","topic","created_at");
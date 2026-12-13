ALTER TABLE "viva_sessions" DROP CONSTRAINT "viva_sessions_attempt_id_unique";--> statement-breakpoint
ALTER TABLE "viva_sessions" ADD COLUMN "incident_id" uuid;--> statement-breakpoint
ALTER TABLE "viva_sessions" ADD COLUMN "requested_by" uuid;--> statement-breakpoint
ALTER TABLE "viva_sessions" ADD CONSTRAINT "viva_sessions_incident_id_incidents_id_fk" FOREIGN KEY ("incident_id") REFERENCES "public"."incidents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "viva_sessions" ADD CONSTRAINT "viva_sessions_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "viva_sessions_exam_viva_unique" ON "viva_sessions" USING btree ("attempt_id") WHERE "viva_sessions"."incident_id" is null;--> statement-breakpoint
ALTER TABLE "viva_sessions" ADD CONSTRAINT "viva_sessions_incident_id_unique" UNIQUE("incident_id");
ALTER TABLE "users" ADD COLUMN "class_section" text;--> statement-breakpoint
CREATE INDEX "users_class_section_idx" ON "users" USING btree ("class_section");
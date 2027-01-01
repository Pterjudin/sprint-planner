ALTER TABLE "notes" ADD COLUMN "color" smallint;--> statement-breakpoint
ALTER TABLE "notes" ADD CONSTRAINT "notes_color" CHECK ("notes"."color" between 1 and 6);
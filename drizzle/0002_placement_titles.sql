ALTER TABLE "sprint_notes" ADD COLUMN "title" text;--> statement-breakpoint
ALTER TABLE "sprint_notes" DISABLE TRIGGER "sprint_notes_closed";--> statement-breakpoint
UPDATE "sprint_notes" SET "title" = "notes"."title" FROM "notes" WHERE "notes"."id" = "sprint_notes"."note_id";--> statement-breakpoint
ALTER TABLE "sprint_notes" ENABLE TRIGGER "sprint_notes_closed";--> statement-breakpoint
ALTER TABLE "sprint_notes" ALTER COLUMN "title" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "sprint_notes" ADD CONSTRAINT "sprint_notes_title" CHECK (btrim("sprint_notes"."title") <> '');

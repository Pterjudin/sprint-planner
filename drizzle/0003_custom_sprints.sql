ALTER TABLE "sprint_goals" DROP CONSTRAINT "sprint_goals_three_per_sprint";--> statement-breakpoint
ALTER TABLE "sprint_goals" DROP CONSTRAINT "sprint_goals_slot";--> statement-breakpoint
ALTER TABLE "sprint_notes" DROP CONSTRAINT "sprint_notes_doing_slot";--> statement-breakpoint
ALTER TABLE "sprints" DROP CONSTRAINT "sprints_monday";--> statement-breakpoint
ALTER TABLE "sprints" DROP CONSTRAINT "sprints_available";--> statement-breakpoint
DROP INDEX "sprint_notes_doing_limit";--> statement-breakpoint
ALTER TABLE "sprints" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "sprints" ADD COLUMN "weeks" smallint DEFAULT 2 NOT NULL;--> statement-breakpoint
ALTER TABLE "sprints" ALTER COLUMN "ends_on" SET EXPRESSION AS (starts_on + weeks * 7 - 1);--> statement-breakpoint
ALTER TABLE "sprints" ADD COLUMN "planned_percent" smallint DEFAULT 80 NOT NULL;--> statement-breakpoint
ALTER TABLE "sprints" ADD COLUMN "goal_limit" smallint DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "sprints" ADD COLUMN "doing_limit" smallint DEFAULT 3 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "sprint_notes_one_per_doing_slot" ON "sprint_notes" USING btree ("sprint_id","doing_slot") WHERE "sprint_notes"."outcome" is null;--> statement-breakpoint
ALTER TABLE "sprint_goals" ADD CONSTRAINT "sprint_goals_one_per_slot" UNIQUE("sprint_id","slot");--> statement-breakpoint
ALTER TABLE "sprint_goals" ADD CONSTRAINT "sprint_goals_slot" CHECK ("sprint_goals"."slot" between 1 and 6);--> statement-breakpoint
ALTER TABLE "sprint_notes" ADD CONSTRAINT "sprint_notes_doing_slot" CHECK ("sprint_notes"."doing_slot" between 1 and 6);--> statement-breakpoint
ALTER TABLE "sprints" ADD CONSTRAINT "sprints_name" CHECK ("sprints"."name" is null or (btrim("sprints"."name") <> '' and char_length("sprints"."name") <= 60));--> statement-breakpoint
ALTER TABLE "sprints" ADD CONSTRAINT "sprints_weeks" CHECK ("sprints"."weeks" between 1 and 4);--> statement-breakpoint
ALTER TABLE "sprints" ADD CONSTRAINT "sprints_limits" CHECK ("sprints"."goal_limit" between 1 and 6 and "sprints"."doing_limit" between 1 and 6
        and "sprints"."planned_percent" between 50 and 100 and "sprints"."planned_percent" % 10 = 0);--> statement-breakpoint
ALTER TABLE "sprints" ADD CONSTRAINT "sprints_available" CHECK ("sprints"."available_minutes" between 0 and "sprints"."weeks" * 7 * 1440);--> statement-breakpoint
ALTER TABLE sprints DROP CONSTRAINT sprints_no_overlap;
--> statement-breakpoint
ALTER TABLE sprints ADD CONSTRAINT sprints_no_overlap
  EXCLUDE USING gist (daterange(starts_on, starts_on + weeks * 7 - 1, '[]') WITH &&);
--> statement-breakpoint
DROP TRIGGER sprint_notes_capacity ON sprint_notes;
--> statement-breakpoint
DROP TRIGGER sprints_capacity ON sprints;
--> statement-breakpoint
DROP FUNCTION check_capacity_from_note();
--> statement-breakpoint
DROP FUNCTION check_capacity_from_sprint();
--> statement-breakpoint
DROP FUNCTION assert_sprint_capacity(uuid);
--> statement-breakpoint
CREATE FUNCTION assert_sprint_limits(target uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  sprint sprints%ROWTYPE;
  planned integer;
  doing integer;
  goals integer;
BEGIN
  -- The lock makes concurrent writers queue, so each one counts the other's rows.
  -- FOR UPDATE would deadlock with the key-share lock that the foreign key already holds.
  SELECT * INTO sprint FROM sprints WHERE id = target FOR NO KEY UPDATE;
  SELECT coalesce(sum(estimate_minutes), 0), count(doing_slot) INTO planned, doing
    FROM sprint_notes WHERE sprint_id = target AND outcome IS NULL;
  SELECT count(*) INTO goals FROM sprint_goals WHERE sprint_id = target;
  IF planned * 100
     > (sprint.available_minutes - sprint.life_admin_minutes) * sprint.planned_percent THEN
    RAISE EXCEPTION 'sprint is over capacity'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sprint_capacity';
  END IF;
  IF doing > sprint.doing_limit THEN
    RAISE EXCEPTION 'too many notes in Doing'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sprint_doing_limit';
  END IF;
  IF goals > sprint.goal_limit THEN
    RAISE EXCEPTION 'too many sprint goals'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sprint_goal_limit';
  END IF;
END $$;
--> statement-breakpoint
CREATE FUNCTION check_limits_from_child() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM assert_sprint_limits(NEW.sprint_id);
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE FUNCTION check_limits_from_sprint() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM assert_sprint_limits(NEW.id);
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER sprint_notes_limits
  AFTER INSERT OR UPDATE OF sprint_id, estimate_minutes, outcome, doing_slot ON sprint_notes
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_limits_from_child();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER sprint_goals_limits
  AFTER INSERT OR UPDATE OF sprint_id ON sprint_goals
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_limits_from_child();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER sprints_limits_kept
  AFTER UPDATE OF available_minutes, life_admin_minutes, planned_percent, goal_limit, doing_limit
  ON sprints
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_limits_from_sprint();

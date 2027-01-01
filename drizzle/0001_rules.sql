ALTER TABLE sprints ADD CONSTRAINT sprints_no_overlap
  EXCLUDE USING gist (daterange(starts_on, starts_on + 13, '[]') WITH &&);
--> statement-breakpoint
CREATE FUNCTION assert_sprint_capacity(target uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  allowed integer;
  planned integer;
BEGIN
  -- The lock makes concurrent writers queue, so each one sums the other's rows.
  -- FOR UPDATE would deadlock with the key-share lock that the foreign key already holds.
  SELECT (available_minutes - life_admin_minutes) * 80 INTO allowed
    FROM sprints WHERE id = target FOR NO KEY UPDATE;
  SELECT coalesce(sum(estimate_minutes), 0) * 100 INTO planned
    FROM sprint_notes WHERE sprint_id = target AND outcome IS NULL;
  IF planned > allowed THEN
    RAISE EXCEPTION 'sprint is over capacity'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sprint_capacity';
  END IF;
END $$;
--> statement-breakpoint
CREATE FUNCTION check_capacity_from_note() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM assert_sprint_capacity(NEW.sprint_id);
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE FUNCTION check_capacity_from_sprint() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM assert_sprint_capacity(NEW.id);
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER sprint_notes_capacity
  AFTER INSERT OR UPDATE OF sprint_id, estimate_minutes, outcome ON sprint_notes
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_capacity_from_note();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER sprints_capacity
  AFTER UPDATE OF available_minutes, life_admin_minutes ON sprints
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_capacity_from_sprint();
--> statement-breakpoint
CREATE FUNCTION check_sprint_status() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'planned' THEN
      RAISE EXCEPTION 'a sprint starts as planned'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'sprint_transition';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'closed' THEN
    RAISE EXCEPTION 'a closed sprint cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sprint_closed';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF NEW.status <> OLD.status
     AND (OLD.status, NEW.status) NOT IN (('planned', 'active'), ('active', 'closed')) THEN
    RAISE EXCEPTION 'invalid sprint transition'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sprint_transition';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER sprints_status_guard BEFORE INSERT OR UPDATE OR DELETE ON sprints
  FOR EACH ROW EXECUTE FUNCTION check_sprint_status();
--> statement-breakpoint
CREATE FUNCTION reject_closed_sprint_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM sprints
    WHERE status = 'closed'
      AND ((TG_OP <> 'INSERT' AND id = OLD.sprint_id) OR (TG_OP <> 'DELETE' AND id = NEW.sprint_id))
  ) THEN
    RAISE EXCEPTION 'a closed sprint cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sprint_closed';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER sprint_goals_closed BEFORE INSERT OR UPDATE OR DELETE ON sprint_goals
  FOR EACH ROW EXECUTE FUNCTION reject_closed_sprint_change();
--> statement-breakpoint
CREATE TRIGGER sprint_notes_closed BEFORE INSERT OR UPDATE OR DELETE ON sprint_notes
  FOR EACH ROW EXECUTE FUNCTION reject_closed_sprint_change();
--> statement-breakpoint
CREATE TRIGGER sprint_reviews_closed BEFORE INSERT OR UPDATE OR DELETE ON sprint_reviews
  FOR EACH ROW EXECUTE FUNCTION reject_closed_sprint_change();
--> statement-breakpoint
CREATE FUNCTION reject_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END $$;
--> statement-breakpoint
CREATE TRIGGER audit_events_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
--> statement-breakpoint
CREATE TRIGGER draft_versions_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON draft_versions
  FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
--> statement-breakpoint
CREATE TRIGGER sprint_commits_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON sprint_commits
  FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
--> statement-breakpoint
INSERT INTO planner (id) VALUES (1);
--> statement-breakpoint
INSERT INTO board_columns (kind, name, position) VALUES
  ('this_sprint', 'This Sprint', 0), ('doing', 'Doing', 1000), ('done', 'Done', 1000000);

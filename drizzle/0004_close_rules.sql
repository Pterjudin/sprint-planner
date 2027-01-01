CREATE OR REPLACE FUNCTION check_sprint_status() RETURNS trigger LANGUAGE plpgsql AS $$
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
  IF NEW.status = 'closed' AND (
    NEW.closed_at IS NULL
    OR NOT EXISTS (SELECT 1 FROM sprint_reviews WHERE sprint_id = NEW.id)
    OR EXISTS (SELECT 1 FROM sprint_goals WHERE sprint_id = NEW.id AND met IS NULL)
    OR EXISTS (SELECT 1 FROM sprint_notes WHERE sprint_id = NEW.id AND outcome IS NULL)
  ) THEN
    RAISE EXCEPTION 'a sprint cannot close with anything undecided'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sprint_close_incomplete';
  END IF;
  RETURN NEW;
END $$;

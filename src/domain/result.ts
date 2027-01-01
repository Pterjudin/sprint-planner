export type DomainErrorCode =
  | 'invalid_date'
  | 'invalid_timezone'
  | 'invalid_settings'
  | 'sprint_overlap'
  | 'sprint_not_planned'
  | 'sprint_not_active'
  | 'another_sprint_active'
  | 'outside_sprint_dates'
  | 'carry_unresolved'
  | 'over_capacity'
  | 'invalid_minutes'
  | 'goal_limit'
  | 'goal_undecided'
  | 'note_not_ready'
  | 'goal_not_in_sprint'
  | 'doing_full'
  | 'done_locked'
  | 'note_undecided'
  | 'close_early'
  | 'review_incomplete'
  | 'decision_invalid'
  | 'reason_required'
  | 'column_name_invalid'
  | 'column_fixed'
  | 'column_not_empty'
  | 'move_invalid'
  | 'note_unavailable'
  | 'draft_empty'
  | 'draft_undecided'
  | 'draft_parent'
  | 'outcome_quarter'
  | 'proposal_invalid';

export type DomainError = {
  code: DomainErrorCode;
  message: string;
  details?: Record<string, number | string | string[]>;
};

export type Result<T> = { ok: true; value: T } | { ok: false; error: DomainError };

export const ok = <T>(value: T): Result<T> => ({ ok: true, value });

export const fail = (
  code: DomainErrorCode,
  message: string,
  details?: DomainError['details'],
): Result<never> => ({
  ok: false,
  error: details ? { code, message, details } : { code, message },
});

export const MAX_QUESTIONS = 5;
export const NUDGE_AFTER_MS = 15 * 60_000;

/** How a turn ended. Only `answered` can change the draft. */
export type TurnOutcome =
  | 'answered'
  | 'refused'
  | 'truncated'
  | 'invalid'
  | 'timeout'
  | 'rate_limited'
  | 'overloaded'
  | 'no_access'
  | 'rejected'
  | 'unreachable'
  | 'plan_closed';

const SAFE = 'Your draft has not changed.';
export const OUTCOME_MESSAGES: Record<Exclude<TurnOutcome, 'answered'>, string> = {
  refused: `Claude declined to answer that. ${SAFE} Say it another way, or carry on by hand.`,
  truncated: `Claude's answer was cut off, so none of it was used. ${SAFE} Ask for less at once.`,
  invalid: `Claude's answer broke the planner's rules, so none of it was used. ${SAFE} Try again.`,
  timeout: `Claude took longer than two minutes, so the planner stopped waiting. ${SAFE} Try again.`,
  rate_limited: `Anthropic's limit for your account was reached. ${SAFE} Wait a few minutes, or check your spend limit in the Claude Console.`,
  overloaded: `Claude is overloaded right now. ${SAFE} Try again in a few minutes.`,
  no_access: `Anthropic did not accept your API key or billing. ${SAFE} Check both in the Claude Console.`,
  rejected: `Anthropic could not process the request. ${SAFE} Check that ANTHROPIC_MODEL names a current model.`,
  unreachable: `The connection to Claude failed. ${SAFE} Try again in a moment.`,
  plan_closed: 'This plan was closed before Claude answered, so the answer was not used.',
};

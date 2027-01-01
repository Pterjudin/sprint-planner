# Talking to Claude

Status: accepted, January 2027

## Context

Claude may suggest a plan but never change one. A call takes up to two minutes, costs money, and can fail at any point. Claude Sonnet 5.6 does not allow a forced tool call.

## Decision

- **Structured output, not a tool.** Every answer is JSON with `message`, `questions` and `changes`. It has no field for a status, so it cannot claim that something is accepted.
- **Two transactions.** The first saves the message, the key and the worst-case cost. The second saves the cost and the answer. The lock is never held during the call. Repeating a key never makes a second call.
- **Worst case from bytes.** A token is at least one byte, so the request's size in bytes, plus the output limit, cannot be too low.
- **All or nothing.** An answer that fails any check is dropped whole. Its cost still counts.
- **No automatic retries or fallback models.** Each one costs money, so the owner decides.
- **A route, not a Server Action.** Next.js runs Server Actions one at a time, which would lock the draft while Claude answers.
- **History is text.** Each request sends the chat as plain text and the current draft once. Claude's private thinking is not stored.

## Consequences

If the process dies during a call, the reservation stays and the owner can ask again after three minutes. Repeated unknown costs can use up a cap that was not really spent. A new model needs its price added in code.

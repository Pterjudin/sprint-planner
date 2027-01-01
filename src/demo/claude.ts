import 'server-only';
import { setTimeout as sleep } from 'node:timers/promises';
import type { z } from 'zod';
import type { AskClaude, ClaudeReply } from '@/server/claude';
import type { claudeAnswer, Turn } from '@/server/claude-prompt';

type Answer = z.input<typeof claudeAnswer>;

const USAGE = { inputTokens: 3000, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 1500 };
const FREE = { ...USAGE, inputTokens: 0, outputTokens: 0 };
const FAILURES: Record<string, ClaudeReply> = {
  '[refused]': { outcome: 'refused', text: '', usage: USAGE },
  '[truncated]': { outcome: 'truncated', text: '{"message":"Here is', usage: USAGE },
  '[invalid]': { outcome: 'answered', text: '{"message":"No changes field"}', usage: USAGE },
  '[timeout]': { outcome: 'timeout', text: '', usage: null },
  '[rate_limited]': { outcome: 'rate_limited', text: '', usage: FREE },
  '[overloaded]': { outcome: 'overloaded', text: '', usage: FREE },
  '[unreachable]': { outcome: 'unreachable', text: '', usage: null },
};

const hostile: Answer = {
  message: '<img src=x onerror="document.title=\'hacked\'"> **Plain text only**',
  questions: [],
  changes: [
    {
      kind: 'year_goal',
      ref: 'year-1',
      title: '<script>document.title="hacked"</script>',
      why: '<b>bold</b>',
      year: 2027,
    },
  ],
};

function answer({ state, history, text }: Turn): Answer {
  if (text.includes('[hostile]')) return hostile;
  const draftYear = state.draft.findLast(
    (item) => item.kind === 'year_goal' && item.status === 'accepted',
  );
  const goal = draftYear ?? state.saved.yearGoals[0];
  const title = goal?.title ?? 'your goal';
  if (!history.some(({ role }) => role === 'claude')) {
    return {
      message: `"${title}" does not say how you will know you got there, so I cannot size it yet. A few questions first.`,
      questions: [
        'When does this need to be done?',
        'What have you already done towards it?',
        'What would "done" look like to someone else?',
      ],
      changes: [],
    };
  }
  const note = state.draft.find((item) => item.kind === 'note' && item.status !== 'rejected');
  if (note?.kind === 'note') {
    return {
      message: `"${note.title}" looks too short to me. I suggest a longer estimate.`,
      questions: [],
      changes: [
        {
          kind: 'note',
          ref: note.id,
          parent: note.goalId,
          title: note.title,
          estimateMinutes: 90,
          doneTest: note.doneTest,
        },
      ],
    };
  }
  const [year, month] = state.sprint.startsOn.split('-').map(Number);
  const step = (name: string, estimateMinutes: 30 | 60, doneTest: string) =>
    ({
      kind: 'note',
      ref: name,
      parent: 'goal-1',
      title: name,
      estimateMinutes,
      doneTest,
    }) as const;
  return {
    message:
      'Start smaller than the year goal. Here is one outcome for the quarter, one sprint goal and three steps. I assumed you are starting from nothing, so change what does not fit.',
    questions: [],
    changes: [
      {
        kind: 'outcome',
        ref: 'outcome-1',
        parent: goal?.id ?? '',
        title: `First proof of progress: ${title}`.slice(0, 200),
        year: year ?? 2027,
        quarter: Math.ceil((month ?? 1) / 3) as 1 | 2 | 3 | 4,
      },
      {
        kind: 'goal',
        ref: 'goal-1',
        parent: 'outcome-1',
        title: 'Finish one small, complete attempt',
        doneStatement: 'One attempt is finished and written down',
      },
      step('Write down where you are today', 30, 'Half a page of notes'),
      step('Do the first attempt', 60, 'It is finished, however rough'),
      step('Decide what to change next time', 30, 'One change is written down'),
    ],
  };
}

/** A scripted stand-in, so the demo and the tests need no key and cost nothing. */
export const askDemo: AskClaude = async (turn, onText) => {
  const failure = Object.entries(FAILURES).find(([word]) => turn.text.includes(word))?.[1];
  const text = JSON.stringify(answer(turn));
  const written = failure ? Math.floor(text.length / 8) : text.length;
  for (let end = 0; end < written; end += 40) {
    onText(text.slice(0, end));
    await sleep(turn.text.includes('[slow]') ? 250 : 15);
  }
  return failure ?? { outcome: 'answered', text, usage: USAGE };
};

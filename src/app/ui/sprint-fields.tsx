'use client';

import { WEEK_MINUTES } from '@/domain/capacity';
import type { IsoDate } from '@/domain/dates';
import { formatWeeks } from '@/domain/format';
import {
  MAX_LIMIT,
  MAX_SPRINT_NAME,
  MAX_WEEKS,
  PLANNED_PERCENTS,
  type SprintSettings,
} from '@/domain/sprint';
import { Field } from './dialog';

/** What is in the boxes. Hours are typed as decimals and stored as whole minutes. */
export type TypedSettings = Record<keyof SprintSettings, string>;

export const toTyped = (settings: SprintSettings): TypedSettings => ({
  name: settings.name ?? '',
  startsOn: settings.startsOn,
  weeks: String(settings.weeks),
  availableMinutes: String(settings.availableMinutes / 60),
  lifeAdminMinutes: String(settings.lifeAdminMinutes / 60),
  plannedPercent: String(settings.plannedPercent),
  goalLimit: String(settings.goalLimit),
  doingLimit: String(settings.doingLimit),
});

export const fromTyped = (typed: TypedSettings): SprintSettings => ({
  name: typed.name.trim() || null,
  startsOn: typed.startsOn as IsoDate,
  weeks: Number(typed.weeks),
  availableMinutes: Math.round(Number(typed.availableMinutes) * 60),
  lifeAdminMinutes: Math.round(Number(typed.lifeAdminMinutes) * 60),
  plannedPercent: Number(typed.plannedPercent),
  goalLimit: Number(typed.goalLimit),
  doingLimit: Number(typed.doingLimit),
});

const upTo = (max: number) => Array.from({ length: max }, (_, index) => index + 1);

export function SprintFields({
  typed,
  onChange,
  started = false,
}: {
  typed: TypedSettings;
  onChange: (typed: TypedSettings) => void;
  started?: boolean;
}) {
  const bind = (key: keyof SprintSettings) => ({
    value: typed[key],
    onChange: (event: { target: { value: string } }) =>
      onChange({ ...typed, [key]: event.target.value }),
  });
  const hours = {
    type: 'number',
    inputMode: 'decimal',
    min: 0,
    max: (Number(typed.weeks) * WEEK_MINUTES) / 60,
    step: 'any',
    required: true,
  } as const;
  const choose = (
    key: keyof SprintSettings,
    label: string,
    options: number[],
    show: (option: number) => string = String,
  ) => (
    <Field label={label}>
      {(field) => (
        <select {...field} {...bind(key)}>
          {options.map((option) => (
            <option key={option} value={option}>
              {show(option)}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
  return (
    <>
      <Field label="Sprint name, if you want one">
        {(field) => <input {...field} {...bind('name')} maxLength={MAX_SPRINT_NAME} />}
      </Field>
      {started ? (
        <p className="text-sm">A sprint keeps its dates once it starts.</p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Start on" hint="Any day of the week.">
            {(field) => <input {...field} {...bind('startsOn')} type="date" required />}
          </Field>
          {choose('weeks', 'Length', upTo(MAX_WEEKS), formatWeeks)}
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Hours available" hint="Over the whole sprint.">
          {(field) => <input {...field} {...hours} {...bind('availableMinutes')} />}
        </Field>
        <Field
          label="Hours for life admin"
          hint={`Set aside before the ${typed.plannedPercent}% limit.`}
        >
          {(field) => <input {...field} {...hours} {...bind('lifeAdminMinutes')} />}
        </Field>
      </div>
      <details>
        <summary className="flex min-h-11 cursor-pointer items-center font-semibold underline underline-offset-3">
          Limits: {typed.goalLimit} goals, {typed.doingLimit} in Doing, {typed.plannedPercent}%
          planned
        </summary>
        <div className="flex flex-col gap-4 pt-2">
          <p className="text-sm">
            A sprint starts with 3 goals, 3 notes in Doing and 80% planned. Higher limits leave less
            room for surprises.
          </p>
          <div className="grid gap-4 sm:grid-cols-3">
            {choose('goalLimit', 'Goals at most', upTo(MAX_LIMIT))}
            {choose('doingLimit', 'Notes in Doing', upTo(MAX_LIMIT))}
            {choose('plannedPercent', 'Time to plan', PLANNED_PERCENTS, (option) => `${option}%`)}
          </div>
        </div>
      </details>
    </>
  );
}

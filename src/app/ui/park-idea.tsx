'use client';

import { useState } from 'react';
import { parkIdea } from '../actions';
import { useChanges } from './changes';
import { Dialog, Field, text } from './dialog';

export function ParkIdea() {
  const { run, busy } = useChanges();
  const [open, setOpen] = useState(false);
  const [parked, setParked] = useState(false);
  return (
    <>
      <span role="status" className="text-sm">
        {parked && 'Parked'}
      </span>
      <button
        className="btn bg-white text-ink"
        onClick={() => {
          setParked(false);
          setOpen(true);
        }}
      >
        Park an idea
      </button>
      {open && (
        <Dialog title="Park an idea" onClose={() => setOpen(false)}>
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              void run(
                parkIdea,
                { body: text(form, 'body') },
                {
                  done: () => {
                    setOpen(false);
                    setParked(true);
                  },
                },
              );
            }}
          >
            <Field label="What is it?" hint="You decide what to do with it when you next plan.">
              {(field) => (
                <textarea {...field} name="body" required maxLength={200} rows={3} autoFocus />
              )}
            </Field>
            <button className="btn-main" disabled={busy}>
              Park it
            </button>
          </form>
        </Dialog>
      )}
    </>
  );
}

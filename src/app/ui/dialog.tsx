'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';

export function Dialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog ref={ref} aria-labelledby={heading} className="sheet" onCancel={onClose}>
      <div className="flex items-start justify-between gap-4">
        <h2 id={heading} className="text-xl font-bold">
          {title}
        </h2>
        <button type="button" className="btn-quiet -my-2" onClick={onClose}>
          Close
        </button>
      </div>
      {children}
    </dialog>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: (props: { id: string; 'aria-describedby'?: string }) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="font-bold">
        {label}
      </label>
      {children(hint ? { id, 'aria-describedby': `${id}-hint` } : { id })}
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-ink-soft">
          {hint}
        </p>
      )}
    </div>
  );
}

export const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === 'string' ? value.trim() : '';
};
export const whole = (form: FormData, name: string) => Math.round(Number(text(form, name)));
/** Hours are typed as decimals and stored as whole minutes. */
export const hoursToMinutes = (form: FormData, name: string) =>
  Math.round(Number(text(form, name)) * 60);

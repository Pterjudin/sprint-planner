'use client';

import { useRouter } from 'next/navigation';
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
  useTransition,
  type ReactNode,
} from 'react';
import type { MutationError, MutationResult } from '@/server/mutate';

type Action<I, T> = (key: string, input: I) => Promise<MutationResult<T>>;
type Handlers<T> = {
  done?: (value: T) => void;
  /** Return true when the caller shows the error itself. */
  failed?: (error: MutationError) => boolean | undefined;
};
type Run = <I, T>(
  action: Action<I, T>,
  input: NoInfer<I>,
  handlers?: Handlers<T>,
) => Promise<boolean>;
type Notice = { text: string; retry?: () => void };

const Changes = createContext<{ run: Run; busy: boolean; online: boolean } | null>(null);

export function useChanges() {
  const value = useContext(Changes);
  if (!value) throw new Error('useChanges needs ChangesProvider.');
  return value;
}

function watchConnection(notify: () => void) {
  window.addEventListener('online', notify);
  window.addEventListener('offline', notify);
  return () => {
    window.removeEventListener('online', notify);
    window.removeEventListener('offline', notify);
  };
}

export function ChangesProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [pending, setPending] = useState(0);
  const [refreshing, startRefresh] = useTransition();
  const [notice, setNotice] = useState<Notice | null>(null);
  const online = useSyncExternalStore(
    watchConnection,
    () => navigator.onLine,
    () => true,
  );

  const run: Run = useCallback(
    (action, input, handlers) => {
      // A retry reuses the key, so a change whose reply was lost is never saved twice.
      const key = crypto.randomUUID();
      const refresh = () => startRefresh(() => router.refresh());
      const attempt = async (): Promise<boolean> => {
        if (!navigator.onLine) {
          setNotice({ text: 'You are offline, so nothing was saved.' });
          return false;
        }
        setNotice(null);
        setPending((count) => count + 1);
        const retry = () => void attempt();
        try {
          const result = await action(key, input);
          if (result.ok) {
            handlers?.done?.(result.value);
            refresh();
            return true;
          }
          const { error } = result;
          if (error.code === 'conflict') refresh();
          if (!handlers?.failed?.(error)) {
            setNotice(
              error.code === 'conflict'
                ? { text: `${error.message} The latest version is showing now.` }
                : { text: error.message, ...(error.code === 'unavailable' && { retry }) },
            );
          }
          return false;
        } catch {
          setNotice({
            text: 'The planner could not be reached, so this may not be saved.',
            retry,
          });
          return false;
        } finally {
          setPending((count) => count - 1);
        }
      };
      return attempt();
    },
    [router],
  );

  // Busy lasts until the new version is on screen. A change made sooner would conflict with this one.
  const busy = pending > 0 || refreshing;
  const value = useMemo(() => ({ run, busy, online }), [run, busy, online]);
  return (
    <Changes value={value}>
      {!online && (
        <p role="status" className="bg-white px-4 py-3 text-center font-bold text-ink">
          You are offline. This is the last version loaded, and it is read-only.
        </p>
      )}
      {children}
      <div
        role="alert"
        // A modal dialog makes the rest of the page inert, so this must join the top layer too.
        popover="manual"
        ref={(element) => {
          if (notice) element?.showPopover();
          else if (element?.matches(':popover-open')) element.hidePopover();
        }}
        className="notice"
      >
        {notice && (
          <>
            <span>{notice.text}</span>
            {notice.retry && (
              <button className="btn-quiet" onClick={notice.retry}>
                Try again
              </button>
            )}
            <button className="btn-quiet" onClick={() => setNotice(null)}>
              Dismiss
            </button>
          </>
        )}
      </div>
    </Changes>
  );
}

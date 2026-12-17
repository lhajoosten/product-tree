import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { signOutSessions, type Devices, type SignOutTarget } from "@/api/accounts";
import { Monitor } from "@/core/icons";
import { Button } from "@/core/ui/Button";
import { actionButton } from "@/core/ui/controls";
import { ActionFeedback } from "@/features/identity/components/controls";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { shouldRefreshAfterFailure } from "@/features/identity/lib/feedback";

const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function ConfirmSignOut({
  devices,
  target,
  close,
}: {
  devices: Devices;
  target: SignOutTarget;
  close: () => void;
}) {
  const router = useRouter();
  const { busy, feedback, run, verify } = useIdentityAction();
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => cancel.current?.focus(), []);
  const all = target === "others";
  function confirm() {
    return run(
      async () => {
        try {
          await signOutSessions(devices, target);
        } catch (error) {
          if (shouldRefreshAfterFailure(error)) await router.invalidate({ sync: true });
          throw error;
        }
        await router.invalidate({ sync: true });
        close();
      },
      "Could not sign out. Refresh the list and try again.",
      { success: all ? "Other devices signed out." : "Session signed out." },
    );
  }
  return (
    <div className="space-y-3 rounded-lg border border-divider bg-inset p-4">
      <div className="space-y-1">
        <h3 className="font-semibold">
          {all ? "Sign out all other devices?" : "Sign out this session?"}
        </h3>
        <p className="text-sm text-muted">
          You’ll stay signed in here. {all ? "Other browsers will" : "That browser will"} need to
          sign in again.
        </p>
      </div>
      {feedback && <ActionFeedback feedback={feedback} busy={busy} verify={() => void verify()} />}
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          ref={cancel}
          disabled={busy}
          className={actionButton({ tone: "secondary" })}
          onClick={close}
        >
          Cancel
        </Button>
        <Button
          type="button"
          loading={busy}
          className={actionButton({ tone: "danger" })}
          onClick={() => void confirm()}
        >
          Confirm sign out
        </Button>
      </div>
    </div>
  );
}

export function Sessions({ devices }: { devices: Devices }) {
  const { current, others } = devices;
  const [target, setTarget] = useState<SignOutTarget | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const previous = useRef<HTMLButtonElement | null>(null);
  function open(id: SignOutTarget, button: HTMLButtonElement) {
    previous.current = button;
    setTarget(id);
  }
  function close() {
    setTarget(null);
    requestAnimationFrame(() =>
      (previous.current?.isConnected ? previous.current : heading.current)?.focus(),
    );
  }
  // Focus refresh may have removed a session while its confirmation was open.
  if (
    target &&
    (target === "others" ? !others.length : !others.some((item) => item.id === target.id))
  )
    setTarget(null);
  const confirmation = target && <ConfirmSignOut devices={devices} target={target} close={close} />;
  return (
    <section aria-labelledby="sessions-title" className="space-y-4">
      <h2 id="sessions-title" ref={heading} tabIndex={-1} className="text-lg font-semibold">
        Active sessions
      </h2>
      <ul className="divide-y divide-divider border-y border-divider">
        {[current, ...others].map((item) => (
          <li key={item.id} className="space-y-3 py-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className="shrink-0 rounded-full bg-selection p-2 text-selection-ink">
                  <Monitor aria-hidden="true" size={18} />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <h3 className="font-semibold wrap-anywhere">{item.device}</h3>
                    {item.current && (
                      <span className="rounded-full bg-selection px-2 py-0.5 text-xs font-medium text-selection-ink">
                        This session
                      </span>
                    )}
                  </div>
                  <p className="text-sm text-muted">
                    {item.current ? "Signed in" : "Last active"}{" "}
                    <time dateTime={item.current ? item.created_at : item.last_seen_at}>
                      {date.format(new Date(item.current ? item.created_at : item.last_seen_at))}
                    </time>
                  </p>
                </div>
              </div>
              {!item.current && (
                <Button
                  type="button"
                  aria-label={`Sign out ${item.device}`}
                  className={actionButton({ tone: "secondary" })}
                  disabled={!!target}
                  onClick={(event) => open({ id: item.id }, event.currentTarget)}
                >
                  Sign out
                </Button>
              )}
            </div>
            {target !== "others" && target?.id === item.id && confirmation}
          </li>
        ))}
      </ul>
      {others.length > 0 ? (
        <Button
          type="button"
          className={actionButton({ tone: "secondary", className: "text-error" })}
          disabled={!!target}
          onClick={(event) => open("others", event.currentTarget)}
        >
          Sign out other devices
        </Button>
      ) : (
        <p className="text-sm text-muted">You’re only signed in here.</p>
      )}
      {target === "others" && confirmation}
    </section>
  );
}

import { RecoveryCodes } from "./RecoveryCodes";
import { PasswordMethod } from "./PasswordMethod";
import { Sessions } from "./Sessions";
import type { Devices } from "@/api/accounts";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { addPasskey, renamePasskey, revokePasskey } from "@/api/accounts";
import type {
  CodeStatus,
  PasswordStatus,
  PasskeyList,
  PasskeySummary,
} from "@/api/generated/types.gen";
import { PageHeading } from "@/core/components/PageHeading";
import { PasskeyIcon, Plus } from "@/core/icons";
import { Button } from "@/core/ui/Button";
import { FormTextField } from "@/core/form/fields";
import { useAppForm, useStore } from "@/core/form/use-app-form";
import { actionButton } from "@/core/ui/controls";
import { ActionFeedback } from "@/features/identity/components/controls";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import { shouldRefreshAfterFailure } from "@/features/identity/lib/feedback";

type Edit = { kind: "add" } | { kind: "rename" | "revoke"; key: PasskeySummary };

const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

function Dates({ item }: { item: PasskeySummary }) {
  const created = item.created_at && "Added " + date.format(new Date(item.created_at));
  const last = item.last_used_at
    ? "Last used " + date.format(new Date(item.last_used_at))
    : item.created_at
      ? "Not used yet"
      : "No usage date available";
  return (
    <p className="flex flex-wrap gap-x-3 text-sm text-muted">
      {created && <span>{created}</span>}
      <span>{last}</span>
    </p>
  );
}

function PasskeyEdit({
  edit,
  accountId,
  close,
}: {
  edit: Edit;
  accountId: string;
  close: () => void;
}) {
  const router = useRouter();
  const { busy, feedback, run, verify } = useIdentityAction();
  const entry = useAppForm({
    defaultValues: { label: edit.kind === "rename" ? edit.key.label : "" },
    onSubmit: ({ value }) => submit(value.label.trim()),
  });
  const label = useStore(entry.store, (state) => state.values.label);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    form.current?.querySelector<HTMLElement>("input,button")?.focus();
  }, []);
  const removing = edit.kind === "revoke";
  const title = removing ? "Revoke passkey" : edit.kind === "add" ? "Create passkey" : "Save name";

  function submit(name: string) {
    return run(
      async () => {
        try {
          if (edit.kind === "add") await addPasskey(accountId, name);
          else if (edit.kind === "rename") await renamePasskey(accountId, edit.key.id, name);
          else await revokePasskey(accountId, edit.key.id);
        } catch (error) {
          if (shouldRefreshAfterFailure(error)) await router.invalidate({ sync: true });
          throw error;
        }
        await router.invalidate({ sync: true });
        close();
      },
      "Could not update your passkeys. Check the list and try again.",
      {
        success: removing
          ? "Passkey revoked."
          : edit.kind === "add"
            ? "Passkey added."
            : "Passkey renamed.",
      },
    );
  }
  return (
    <form
      ref={form}
      className="w-full space-y-4 rounded-lg border border-divider bg-inset p-4"
      onSubmit={(event) => {
        event.preventDefault();
        void entry.handleSubmit();
      }}
    >
      {edit.kind === "revoke" ? (
        <div className="space-y-1">
          <h3 className="font-semibold wrap-anywhere">Revoke “{edit.key.label}”?</h3>
          <p className="text-sm text-muted">
            You won’t be able to sign in with this passkey again. Existing sessions will stay signed
            in.
          </p>
        </div>
      ) : (
        <entry.Field name="label">
          {(field) => (
            <FormTextField
              field={field}
              label="Passkey name"
              maxLength={120}
              required
              disabled={busy}
              description={
                edit.kind === "add"
                  ? "Choose a name you’ll recognize, such as “Work laptop” or “Personal phone”."
                  : undefined
              }
            />
          )}
        </entry.Field>
      )}
      {feedback && <ActionFeedback feedback={feedback} busy={busy} verify={verify} />}
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          className={actionButton({ tone: "secondary" })}
          disabled={busy}
          onClick={close}
        >
          Cancel
        </Button>
        <Button
          type="submit"
          className={actionButton({ tone: removing ? "danger" : "primary" })}
          loading={busy}
          disabled={!removing && !label.trim()}
        >
          {title}
        </Button>
      </div>
    </form>
  );
}

function onlyMethod(keys: PasskeyList, password: PasswordStatus) {
  return keys.passkeys.length === 1 && !(password.available && password.version);
}

function staleEdit(edit: Edit, keys: PasskeyList, last: boolean) {
  if (edit.kind === "add") return false;
  if (edit.kind === "revoke" && last) return true;
  return !keys.passkeys.some((item) => item.id === edit.key.id && item.label === edit.key.label);
}

export function Security({
  keys,
  devices,
  codes,
  password,
  onClose,
}: {
  keys: PasskeyList;
  devices: Devices;
  codes: CodeStatus;
  password: PasswordStatus;
  onClose: () => void;
}) {
  const [edit, setEdit] = useState<Edit | null>(null);
  const add = useRef<HTMLButtonElement>(null);
  const previous = useRef<HTMLButtonElement | null>(null);
  function open(next: Edit, button: HTMLButtonElement) {
    previous.current = button;
    setEdit(next);
  }
  function close() {
    setEdit(null);
    requestAnimationFrame(() =>
      (previous.current?.isConnected ? previous.current : add.current)?.focus(),
    );
  }
  const last = onlyMethod(keys, password);
  if (edit && staleEdit(edit, keys, last)) setEdit(null);
  const editor = edit && <PasskeyEdit edit={edit} accountId={keys.account_id} close={close} />;
  return (
    <div data-view="security" className="mx-auto mt-7 max-w-[640px] space-y-6 sm:mt-10">
      <div className="flex items-center justify-between gap-4">
        <PageHeading focus>Security</PageHeading>
        <Button
          type="button"
          className={actionButton({ tone: "secondary" })}
          disabled={!!edit}
          onClick={onClose}
        >
          Done
        </Button>
      </div>
      <section aria-labelledby="passkeys-title" className="space-y-4">
        <div className="space-y-1">
          <h2 id="passkeys-title" className="text-lg font-semibold">
            Passkeys
          </h2>
          <p className="text-sm text-muted">
            Save a backup passkey on another device or in a different password manager.
          </p>
        </div>
        <ul className="divide-y divide-divider border-y border-divider">
          {keys.passkeys.map((item) => (
            <li key={item.id} className="space-y-3 py-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="shrink-0 rounded-full bg-selection p-2 text-selection-ink">
                    <PasskeyIcon />
                  </span>
                  <div className="min-w-0">
                    <h3 className="font-semibold wrap-anywhere">{item.label}</h3>
                    <Dates item={item} />
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    disabled={!!edit}
                    aria-label={`Rename ${item.label}`}
                    className={actionButton({ tone: "secondary" })}
                    onClick={(event) => open({ kind: "rename", key: item }, event.currentTarget)}
                  >
                    Rename
                  </Button>
                  {!last && (
                    <Button
                      type="button"
                      disabled={!!edit}
                      aria-label={`Revoke ${item.label}`}
                      className={actionButton({ tone: "secondary", className: "text-error" })}
                      onClick={(event) => open({ kind: "revoke", key: item }, event.currentTarget)}
                    >
                      Revoke
                    </Button>
                  )}
                </div>
              </div>
              {edit && edit.kind !== "add" && edit.key.id === item.id && editor}
            </li>
          ))}
        </ul>
        {last && (
          <p className="text-sm text-muted">
            {password.version
              ? "Keep this passkey while password setup is unavailable, or add another passkey before revoking it."
              : "Add another passkey before revoking your only sign-in method."}
          </p>
        )}
        <Button
          type="button"
          ref={add}
          className={actionButton({ className: "gap-2" })}
          disabled={!!edit}
          onClick={(event) => open({ kind: "add" }, event.currentTarget)}
        >
          <Plus aria-hidden="true" size={16} />
          Add passkey
        </Button>
        {edit?.kind === "add" && editor}
      </section>
      {(password.available || password.version) && (
        <PasswordMethod
          key={JSON.stringify([
            password.email,
            password.version,
            password.available,
            keys.passkeys.length > 0,
          ])}
          status={password}
          hasPasskey={keys.passkeys.length > 0}
        />
      )}
      <RecoveryCodes status={codes} />
      <Sessions devices={devices} />
    </div>
  );
}

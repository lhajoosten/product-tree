import { useEffect, useState } from "react";
import { actionButton } from "@/core/ui/controls";
import { ApiRequestError } from "@/api/failure";
import { Button } from "@/core/ui/Button";
import { defineQuery, productKey, useAppQuery } from "@/core/query/query";
import { ActionFeedback } from "@/features/identity/components/controls";
import { useIdentityAction } from "@/features/identity/hooks/use-identity-action";
import {
  confirmGitHub,
  discardGitHub,
  disconnectGitHub,
  readGitHub,
  startGitHub,
  type GitHubPath,
  type GitHubDisconnectTarget,
} from "@/api/github-connection";
import type {
  GitHubAuthorizationStatus,
  GitHubConnectionStatus,
  GitHubConsentFlow,
  GitHubStatus,
  PendingConsent,
  RepositoryCandidate,
} from "@/api/generated/types.gen";
import {
  githubAuthorizationUrl,
  rememberGitHubReturn,
  hasGitHubReturned,
  clearGitHubReturned,
} from "@/features/products/lib/github-return";

type Props = { accountId: string; path: GitHubPath; owner: boolean };

function authorizationLabel(authorization: GitHubAuthorizationStatus | null) {
  if (!authorization) return "You have not authorized your GitHub account.";
  if (!Number.isSafeInteger(authorization.github_user_id)) {
    return "A local authorization exists, but its GitHub account ID cannot be displayed safely.";
  }
  return `Local authorization: GitHub account ID ${authorization.github_user_id}`;
}

export function GitHubConnectionPanel({ accountId, path, owner }: Props) {
  const action = useIdentityAction();
  const [disconnecting, setDisconnecting] = useState<GitHubDisconnectTarget>();
  const [notice, setNotice] = useState(() =>
    hasGitHubReturned(accountId, path)
      ? "GitHub authorization was started. If no request appears, it may have been declined, expired, or not completed."
      : "",
  );
  useEffect(() => {
    clearGitHubReturned();
  }, []);
  const query = useAppQuery(
    defineQuery(
      [...productKey(accountId, path.workspace_id, path.product_id), "github-connection"],
      (signal) => readGitHub(path, signal),
    ),
  );
  const data = query.data;

  function start(flow: GitHubConsentFlow) {
    void action.run(async () => {
      const started = await startGitHub(path, flow);
      const target = githubAuthorizationUrl(started.authorization_url);
      rememberGitHubReturn(accountId, path);
      window.location.assign(target);
    }, "Could not start GitHub authorization. Check access and try again.");
  }

  function refreshStatus() {
    void action.run(async () => {
      await query.refetch({ throwOnError: true });
      setNotice("GitHub status refreshed.");
    }, "Could not refresh GitHub status.");
  }

  function remove(revision: string, target: GitHubDisconnectTarget) {
    void action.run(async () => {
      try {
        await disconnectGitHub(path, revision, target);
      } catch (error) {
        setNotice("The removal result is unknown. Refresh GitHub status before trying again.");
        throw error;
      }
      setDisconnecting(undefined);
      setNotice("Product Tree access removed. GitHub access was not revoked.");
      await query.refetch({ throwOnError: true });
    }, "Could not verify whether access was removed. Refresh the current settings before trying again.");
  }

  return (
    <section
      aria-labelledby="github-settings-title"
      className="mt-6 space-y-4 rounded-xl border border-divider p-4"
    >
      <h2 id="github-settings-title" className="section-title">
        GitHub connection
      </h2>
      <SettingsMessages
        notice={notice}
        loading={query.isPending}
        failed={query.isError}
        pendingUnavailable={data?.pendingUnavailable ?? false}
        unavailable={data ? !data.connection.available : false}
        retry={() => void query.refetch()}
      />
      {action.feedback && (
        <ActionFeedback feedback={action.feedback} busy={action.busy} verify={action.verify} />
      )}
      {data && (
        <>
          <Button
            disabled={action.busy}
            className={actionButton({ tone: "secondary" })}
            onClick={refreshStatus}
          >
            Refresh GitHub status
          </Button>
          <ConnectionControls
            status={data.connection}
            owner={owner}
            busy={action.busy}
            start={start}
            selectRemoval={setDisconnecting}
          />
          {disconnecting && (
            <DisconnectReview
              status={data.connection}
              target={disconnecting}
              busy={action.busy}
              remove={remove}
              cancel={() => setDisconnecting(undefined)}
            />
          )}
          {data.pending.map((item) => (
            <PendingReview
              key={item.id}
              item={item}
              path={path}
              available={data.connection.available}
              connection={data.connection.connection}
              completed={(message) => setNotice(message)}
              refresh={() => query.refetch({ throwOnError: true })}
            />
          ))}
        </>
      )}
    </section>
  );
}

function SettingsMessages({
  notice,
  loading,
  failed,
  pendingUnavailable,
  unavailable,
  retry,
}: {
  notice: string;
  loading: boolean;
  failed: boolean;
  pendingUnavailable: boolean;
  unavailable: boolean;
  retry: () => void;
}) {
  return (
    <>
      <output className="block space-y-1" aria-live="polite">
        {notice && <span className="block">{notice}</span>}
        {loading && <span className="block">Loading GitHub settings…</span>}
        {failed && <span className="block">Could not load GitHub settings. Try again.</span>}
        {pendingUnavailable && (
          <span className="block">Pending GitHub requests could not be loaded.</span>
        )}
        {unavailable && (
          <span className="block">GitHub authorization is currently unavailable.</span>
        )}
      </output>
      {pendingUnavailable && (
        <Button className={actionButton({ tone: "secondary" })} onClick={retry}>
          Retry pending requests
        </Button>
      )}
      {failed && (
        <Button className={actionButton({ tone: "secondary" })} onClick={retry}>
          Retry
        </Button>
      )}
    </>
  );
}

function ConnectionControls({
  status,
  owner,
  busy,
  start,
  selectRemoval,
}: {
  status: GitHubStatus;
  owner: boolean;
  busy: boolean;
  start: (flow: GitHubConsentFlow) => void;
  selectRemoval: (target: GitHubDisconnectTarget) => void;
}) {
  const connection = status.connection;
  return (
    <>
      <p>
        {connection ? (
          <>
            Repository:{" "}
            <strong>
              {connection.owner}/{connection.repository}
            </strong>
          </>
        ) : (
          "No repository selected."
        )}
      </p>
      <p>{authorizationLabel(status.authorization)}</p>
      <div className="flex flex-wrap gap-2">
        {owner && (
          <Button
            disabled={!status.available || busy}
            className={actionButton({ tone: "secondary" })}
            onClick={() => start("select_repository")}
          >
            {connection ? "Change repository" : "Select repository"}
          </Button>
        )}
        <Button
          disabled={!status.available || !connection || busy}
          className={actionButton({ tone: "secondary" })}
          onClick={() => start("authorize_user")}
        >
          Authorize my GitHub account
        </Button>
        {status.authorization && (
          <Button
            disabled={busy}
            className={actionButton({ tone: "secondary" })}
            onClick={() => selectRemoval("authorization")}
          >
            Remove my authorization
          </Button>
        )}
        {owner && connection && (
          <Button
            disabled={busy}
            className={actionButton({ tone: "secondary" })}
            onClick={() => selectRemoval("repository")}
          >
            Disconnect repository
          </Button>
        )}
      </div>
    </>
  );
}

function DisconnectReview({
  status,
  target,
  busy,
  remove,
  cancel,
}: {
  status: GitHubStatus;
  target: GitHubDisconnectTarget;
  busy: boolean;
  remove: (revision: string, target: GitHubDisconnectTarget) => void;
  cancel: () => void;
}) {
  const revision =
    target === "repository" ? status.connection?.revision : status.authorization?.revision;
  return (
    <fieldset className="space-y-2">
      <legend>Confirm disconnection</legend>
      <p>
        This removes access in Product Tree. It does not revoke access on GitHub
        {target === "repository" ? " and will invalidate members’ Product Tree authorizations" : ""}
        .
      </p>
      <Button
        disabled={busy || !revision}
        className={actionButton({ tone: "secondary" })}
        onClick={() => {
          if (revision) remove(revision, target);
        }}
      >
        Confirm removal
      </Button>{" "}
      <Button disabled={busy} className={actionButton({ tone: "secondary" })} onClick={cancel}>
        Cancel
      </Button>
    </fieldset>
  );
}

function usableCandidate(
  repo: RepositoryCandidate,
  action: GitHubConsentFlow,
  connection: GitHubConnectionStatus | null,
) {
  if (!Number.isSafeInteger(repo.installation_id) || !Number.isSafeInteger(repo.repository_id))
    return false;
  if (action === "select_repository") return true;
  if (
    !connection ||
    !Number.isSafeInteger(connection.repository_id) ||
    !Number.isSafeInteger(connection.installation_id)
  )
    return false;
  return (
    repo.repository_id === connection.repository_id &&
    repo.installation_id === connection.installation_id
  );
}

function PendingReview({
  item,
  path,
  available,
  connection,
  completed,
  refresh,
}: {
  item: PendingConsent;
  path: GitHubPath;
  available: boolean;
  connection: GitHubConnectionStatus | null;
  completed: (message: string) => void;
  refresh: () => Promise<unknown>;
}) {
  const action = useIdentityAction();
  const [selected, setSelected] = useState<number>();
  const identitySafe =
    item.user_id !== null && Number.isSafeInteger(item.user_id) && item.login !== null;
  const choices = item.candidates
    .map((repo, index) => ({ repo, index }))
    .filter(({ repo }) => usableCandidate(repo, item.action, connection));
  const candidate = choices.find((choice) => choice.index === selected)?.repo;
  const [expired, setExpired] = useState(false);
  const stale = item.state === "stale" || expired;
  function discard() {
    void action.run(async () => {
      try {
        await discardGitHub(path, item.id);
      } catch (error) {
        completed("The discard result is unknown. Refresh GitHub status before trying again.");
        throw error;
      }
      completed("GitHub request discarded.");
      await refresh();
    }, "Could not verify whether this request was discarded. Refresh before trying again.");
  }
  function confirm() {
    if (!candidate || !identitySafe || item.user_id === null || item.login === null || stale)
      return;
    if (Date.parse(item.expires_at) <= Date.now()) {
      setExpired(true);
      return;
    }
    const user_id = item.user_id;
    const login = item.login;
    void action.run(async () => {
      try {
        await confirmGitHub(path, item.id, {
          user_id,
          login,
          candidate,
          connection_revision: item.connection_revision,
          authorization_revision: item.authorization_revision,
        });
      } catch (error) {
        if (error instanceof ApiRequestError && error.status === 409) {
          completed("This request expired or changed. Refresh GitHub status before trying again.");
        } else {
          completed(
            "The confirmation result is unknown. Refresh GitHub status before trying again.",
          );
        }
        throw error;
      }
      completed("GitHub access saved in Product Tree.");
      await refresh();
    }, "The result could not be verified. Refresh GitHub settings before trying again; the request may have changed or access may already have been saved.");
  }
  return (
    <div className="space-y-2 border-t border-divider pt-4">
      <h3 className="font-semibold">Review GitHub authorization</h3>
      {stale ? (
        <output className="block">
          This request expired or changed. Discard it and start again.
        </output>
      ) : (
        <ReviewFields
          item={item}
          choices={choices}
          selected={selected}
          select={setSelected}
          candidate={candidate}
          identitySafe={identitySafe}
          available={available}
          busy={action.busy}
          confirm={confirm}
        />
      )}
      {action.feedback && (
        <ActionFeedback feedback={action.feedback} busy={action.busy} verify={action.verify} />
      )}
      <p>
        Discarding removes this request from Product Tree. It does not revoke any authorization
        already granted on GitHub.
      </p>
      <Button
        disabled={action.busy}
        className={actionButton({ tone: "secondary" })}
        onClick={discard}
      >
        Discard request
      </Button>
    </div>
  );
}

function ReviewFields({
  item,
  choices,
  selected,
  select,
  candidate,
  identitySafe,
  available,
  busy,
  confirm,
}: {
  item: PendingConsent;
  choices: { repo: RepositoryCandidate; index: number }[];
  selected: number | undefined;
  select: (index: number) => void;
  candidate: RepositoryCandidate | undefined;
  identitySafe: boolean;
  available: boolean;
  busy: boolean;
  confirm: () => void;
}) {
  return (
    <>
      <p>
        GitHub identity: <strong>{item.login}</strong> (ID {item.user_id})
      </p>
      {!identitySafe && <p>The GitHub identity cannot be verified safely in this browser.</p>}
      {choices.length === 0 ? (
        <p>No accessible repositories were found.</p>
      ) : (
        <fieldset>
          <legend>Choose the repository to confirm</legend>
          {choices.map(({ repo, index }) => (
            <label key={`${repo.installation_id}-${repo.repository_id}`} className="block">
              <input
                type="radio"
                name={`github-candidate-${item.id}`}
                checked={selected === index}
                onChange={() => select(index)}
              />{" "}
              {repo.owner}/{repo.repository} (repository ID {repo.repository_id}, installation{" "}
              {repo.installation_id})
            </label>
          ))}
        </fieldset>
      )}
      {!item.confirmation_available && <p>Confirmation is unavailable right now.</p>}
      <Button
        disabled={!candidate || !identitySafe || !available || !item.confirmation_available || busy}
        className={actionButton({ tone: "secondary" })}
        onClick={confirm}
      >
        Confirm identity and repository
      </Button>
    </>
  );
}

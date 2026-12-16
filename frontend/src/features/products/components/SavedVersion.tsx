import type { DraftPath } from "@/api/specification";
import { actionButton } from "@/core/ui/controls";
import { useSavedVersion } from "../hooks/use-saved-version";
import { SpecificationSummary } from "./SpecificationSummary";

export function SavedVersion({
  accountId,
  path,
  taskId,
  finish,
}: {
  accountId: string;
  path: DraftPath;
  taskId?: string;
  finish: () => void;
}) {
  const { review, accept } = useSavedVersion(accountId, path);
  const saved = review.data;
  const task = saved?.tasks.find((t) => t.id === taskId);
  return (
    <section
      className="mt-4 space-y-4 rounded-lg border border-divider p-4"
      aria-label="Saved version"
    >
      <button
        className={actionButton({ tone: "secondary" })}
        disabled={review.isFetching}
        onClick={() => void review.refetch()}
      >
        Review saved version
      </button>
      {review.isFetching && <output>Loading saved version…</output>}
      {review.isError && <p role="alert">Could not load the saved version.</p>}
      {saved && review.isSuccess && !review.isFetching && (
        <>
          <h3 className="section-title">Saved revision {saved.revision}</h3>
          {task && <p>{task.name}</p>}
          {taskId && !task ? (
            <p>This task is no longer available.</p>
          ) : (
            <SpecificationSummary draft={saved} task={task} />
          )}
          <button
            className={actionButton({ tone: "secondary" })}
            onClick={() => {
              accept();
              finish();
            }}
          >
            Discard edits and use saved version
          </button>
        </>
      )}
    </section>
  );
}

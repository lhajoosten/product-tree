import { Button } from "@/core/ui/Button";
import { PageHeading } from "./PageHeading";

type PageStateProps = { heading: string; message: string } & (
  | { kind: "loading" | "empty" }
  | { kind: "error"; onRetry?: () => void; retrying?: boolean }
);

export function PageState(props: PageStateProps) {
  const { heading, kind, message } = props;
  const onRetry = kind === "error" ? props.onRetry : undefined;

  return (
    <>
      <PageHeading>{heading}</PageHeading>
      <div className="mt-3 text-muted">
        <output className="block">{kind === "loading" && message}</output>
        {kind !== "loading" && <p>{message}</p>}
      </div>
      {onRetry && (
        <Button
          loading={kind === "error" && props.retrying}
          type="button"
          onClick={onRetry}
          className="mt-4 min-h-10 rounded-md bg-action px-4 text-sm font-medium text-on-action hover:bg-action-hover"
        >
          Try again
        </Button>
      )}
    </>
  );
}

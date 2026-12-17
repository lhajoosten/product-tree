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
      <PageHeading focus={kind === "error"}>{heading}</PageHeading>
      <div className="mt-3 text-muted">
        <output className="block">{kind === "loading" && message}</output>
        {kind !== "loading" && <p>{message}</p>}
      </div>
      {onRetry && (
        <Button
          loading={kind === "error" && props.retrying}
          type="button"
          onClick={onRetry}
          className="mt-5 min-h-11 w-full rounded-lg bg-brand px-4 text-sm font-semibold text-on-action hover:bg-brand-hover"
        >
          Try again
        </Button>
      )}
    </>
  );
}

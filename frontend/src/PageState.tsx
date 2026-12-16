import { Button } from "./components/Button";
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
      <div className="mt-3 text-stone-700">
        <output className="block">{kind === "loading" && message}</output>
        {kind !== "loading" && <p>{message}</p>}
      </div>
      {onRetry && (
        <Button
          loading={kind === "error" && props.retrying}
          type="button"
          onClick={onRetry}
          className="mt-4 min-h-10 rounded-md bg-teal-800 px-4 text-sm font-medium text-white hover:bg-teal-900"
        >
          Try again
        </Button>
      )}
    </>
  );
}

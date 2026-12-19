import {
  matchQuery,
  useIsMutating,
  useMutation,
  useQueryClient,
  type MutationFunctionContext,
  type Query,
  type QueryFilters,
  type QueryKey,
  type UseMutationOptions,
} from "@tanstack/react-query";
import { notifyError, notifyRefreshFailure, notifySuccess } from "@/core/notifications";
import { reserveWrites, type OptimisticWrite } from "./optimistic-cache";

export const skipped = Symbol("skipped");

export type InferMutationOptions<Factory> = Factory extends (
  ...args: infer _Args
) => UseMutationOptions<infer Data, infer Failure, infer Variables, infer Context>
  ? UseMutationOptions<Data, Failure, Variables, Context>
  : never;

type ToastMessage<Value, Variables> =
  | string
  | ((value: Value, variables: Variables) => string | undefined);

export type MutationMeta<Result, Variables> = {
  toast?: {
    success?: ToastMessage<Result, Variables>;
    error?: ToastMessage<unknown, Variables>;
  };
};

type Options<Result, Variables, Context> = Pick<
  UseMutationOptions<Result, unknown, Variables, Context | undefined>,
  "onSuccess" | "onError" | "onSettled"
> & {
  mutationKey: QueryKey;
  mutationFn: (variables: Variables, context: MutationFunctionContext) => Promise<Result>;
  meta?: MutationMeta<Result, Variables>;
  optimistic?: (variables: Variables) => OptimisticWrite[];
  onMutate?: (variables: Variables, context: MutationFunctionContext) => Context | Promise<Context>;
  invalidate?: QueryFilters[];
  refresh?: () => Promise<void>;
  refreshKey?: QueryKey;
  // Access failures may need recovery before another protected read.
  refreshOnError?: (error: unknown) => boolean;
};

type Batch = NonNullable<ReturnType<typeof reserveWrites>>;

function message<T, V>(format: ToastMessage<T, V> | undefined, value: T, variables: V) {
  return typeof format === "function" ? format(value, variables) : format;
}

// A union predicate visits a query once even when exact and prefix filters overlap.
function reconciliation(
  { client }: MutationFunctionContext,
  {
    invalidate = [],
    refresh,
    refreshKey,
  }: Pick<Options<unknown, unknown, unknown>, "invalidate" | "refresh" | "refreshKey">,
  batch: Batch,
) {
  const matches = (query: Query) => invalidate.some((filter) => matchQuery(filter, query));
  const affected = (query: Query) =>
    batch.entries.has(query) ||
    matches(query) ||
    (refreshKey !== undefined && matchQuery({ queryKey: refreshKey, exact: true }, query));
  async function read() {
    try {
      if (invalidate.length)
        await client.invalidateQueries({ predicate: matches }, { throwOnError: true });
    } finally {
      // A failed secondary read (e.g. execution) must not hide a changed route snapshot.
      await refresh?.();
    }
  }
  async function reconcile(confirmed: boolean): Promise<boolean> {
    try {
      await read();
      return true;
    } catch {
      await client.invalidateQueries({ predicate: affected, refetchType: "none" });
      if (confirmed) notifyRefreshFailure(() => reconcile(true));
      return false;
    }
  }
  return reconcile;
}

// Keep the write and post-commit work in separate failure boundaries. A rejected
// native onSettled would re-enter onError and could roll back a committed write.
async function execute<R, V, C>(
  options: Options<R, V, C>,
  variables: V,
  ctx: MutationFunctionContext,
) {
  const batch = reserveWrites(ctx.client, options.optimistic?.(variables) ?? []);
  if (!batch) return skipped;
  const reconcile = reconciliation(ctx, options, batch);
  let context: C | undefined;
  let prepared = false;
  try {
    let result: R;
    try {
      await batch.cancel();
      context = await options.onMutate?.(variables, ctx);
      batch.apply();
      prepared = true;
      result = await options.mutationFn(variables, ctx);
    } catch (error) {
      batch.rollback();
      if (!prepared) await batch.recover();
      await afterFailure(options, variables, ctx, context, error);
      if (prepared && (options.refreshOnError?.(error) ?? true)) await reconcile(false);
      throw error;
    }

    if (result === false) batch.rollback();
    await afterWrite(options, { variables, ctx, context, result }, reconcile);
    return result;
  } finally {
    batch.release();
  }
}

async function afterWrite<R, V, C>(
  options: Options<R, V, C>,
  {
    variables,
    ctx,
    context,
    result,
  }: { variables: V; ctx: MutationFunctionContext; context: C | undefined; result: R },
  reconcile: ReturnType<typeof reconciliation>,
) {
  const confirmed = result !== false;
  const callbacks = await runCallbacks(
    () => confirmed && options.onSuccess?.(result, variables, context, ctx),
    () => options.onSettled?.(result, null, variables, context, ctx),
  );
  const refreshed = await reconcile(confirmed);
  if (confirmed && refreshed && callbacks) {
    await runCallbacks(() =>
      notifySuccess(message(options.meta?.toast?.success, result, variables)),
    );
  }
}

async function afterFailure<R, V, C>(
  options: Options<R, V, C>,
  variables: V,
  ctx: MutationFunctionContext,
  context: C | undefined,
  error: unknown,
) {
  await runCallbacks(
    () => options.onError?.(error, variables, context, ctx),
    () => options.onSettled?.(undefined, error, variables, context, ctx),
    () => notifyError(message(options.meta?.toast?.error, error, variables)),
  );
}

// Callback failures must neither replace the original API failure nor invoke
// a second settlement. Report them separately to the browser.
async function runCallbacks(...callbacks: Array<() => unknown>) {
  let ok = true;
  for (const callback of callbacks) {
    try {
      await callback();
    } catch (error) {
      console.error(
        "Mutation callback failed",
        error instanceof Error ? error.name : "Unknown error",
      );
      ok = false;
    }
  }
  return ok;
}

export function useAppMutation<R, V = void, C = void>(options: Options<R, V, C>) {
  const client = useQueryClient();
  const filter = { mutationKey: options.mutationKey, exact: true };
  const busy = useIsMutating(filter) > 0;
  const mutation = useMutation({
    mutationKey: options.mutationKey,
    meta: options.meta,
    mutationFn: (variables: V, ctx) => execute(options, variables, ctx),
    retry: false,
    networkMode: "always",
  });
  async function run(variables: V): Promise<R | typeof skipped> {
    if (client.isMutating(filter)) return skipped;
    return mutation.mutateAsync(variables);
  }
  return { run, busy };
}

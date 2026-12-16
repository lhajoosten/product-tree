import { execFile } from "node:child_process";
import { relative } from "node:path";
import { promisify } from "node:util";
import { normalizePath, type Plugin, type ViteDevServer } from "vite";

const execute = promisify(execFile);

// Never overlap writers. Edits arriving during a capture go into the next batch.
export function captureQueue(
  capture: (files: string[]) => Promise<void>,
  report: (error: unknown) => void,
) {
  const files = new Set<string>();
  let timer: NodeJS.Timeout | undefined;
  let running = false;
  let retryAll = false;

  function schedule() {
    if (running) return;
    clearTimeout(timer);
    timer = setTimeout(() => void flush(), 500);
  }

  async function flush() {
    running = true;
    const batch = retryAll ? [] : [...files];
    files.clear();
    try {
      await capture(batch);
      retryAll = false;
    } catch (error) {
      // A broken intermediate edit must not leave the failed batch stale.
      retryAll = true;
      report(error);
    } finally {
      running = false;
      if (files.size) schedule();
    }
  }

  return {
    add(file: string) {
      files.add(file);
      schedule();
    },
    close() {
      files.clear();
      clearTimeout(timer);
    },
  };
}

function watch(server: ViteDevServer) {
  const logger = server.config.logger;
  const controller = new AbortController();
  const queue = captureQueue(
    async (files) => {
      const url = server.resolvedUrls?.local[0];
      if (!url) throw new Error("Missing local Vite URL");
      const { stdout } = await execute(
        process.execPath,
        ["e2e/capture.ts", "--dev", url, ...files],
        { cwd: server.config.root, signal: controller.signal },
      );
      logger.info("[boneyard] " + stdout.trim());
    },
    (error) => {
      if (!controller.signal.aborted)
        logger.error("[boneyard] Capture failed. Fix the error and save again.\n" + String(error));
    },
  );

  function changed(filename: string) {
    const path = normalizePath(relative(server.config.root, filename));
    if (
      path === "src/layouts.bones.json" ||
      path === "src/routeTree.gen.ts" ||
      path.includes(".test.")
    )
      return;
    if (/^src\/.*\.(tsx?|css|svg|json)$/.test(path)) queue.add(path.slice(4));
    if (/^(public\/|index\.html$|e2e\/(capture|layouts|identity|boneyard)\.ts$)/.test(path))
      queue.add("*");
  }

  server.httpServer?.once("listening", () => queue.add("*"));
  server.watcher.on("change", changed).on("add", changed).on("unlink", changed);
  server.httpServer?.once("close", () => {
    queue.close();
    controller.abort();
  });
}

export function watchBones(): Plugin {
  return {
    name: "product-tree-boneyard",
    apply: (_config, env) =>
      env.command === "serve" && env.mode === "development" && !env.isPreview,
    configureServer: watch,
  };
}

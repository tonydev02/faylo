// `npm run test:db`: pgTAP suite. Refuses any target that is not disposable before running anything.
import { spawnSync } from "node:child_process";
import { requireDisposableTarget, resolveWorkdir, SUPABASE_CLI, supabaseCliArgs } from "./target-guard.mjs";

const workdir = resolveWorkdir();
await requireDisposableTarget({ workdir });
const testPaths = process.argv.slice(2);
if (testPaths.some((testPath) => !testPath.startsWith("supabase/tests/") || !testPath.endsWith(".sql") || testPath.includes(".."))) {
  throw new Error("Database test paths must name SQL files inside supabase/tests.");
}

const result = spawnSync("npx", supabaseCliArgs([...SUPABASE_CLI, "test", "db", "--local", ...testPaths], workdir), {
  cwd: process.cwd(),
  stdio: "inherit",
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;

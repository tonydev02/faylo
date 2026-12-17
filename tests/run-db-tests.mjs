// `npm run test:db`: pgTAP suite. Refuses any target that is not disposable before running anything.
import { spawnSync } from "node:child_process";
import { requireDisposableTarget, resolveWorkdir, SUPABASE_CLI, supabaseCliArgs } from "./target-guard.mjs";

const workdir = resolveWorkdir();
await requireDisposableTarget({ workdir });

const result = spawnSync("npx", supabaseCliArgs([...SUPABASE_CLI, "test", "db", "--local"], workdir), {
  cwd: process.cwd(),
  stdio: "inherit",
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;

import { resolveWorkdir } from "../target-guard.mjs";
import { restoreOwnerAllowlist } from "./owner-allowlist.mjs";

// Runs after the suite whether tests pass or fail: puts back the owner allowlist saved before the run.
export default async function globalTeardown() {
  await restoreOwnerAllowlist(resolveWorkdir());
}

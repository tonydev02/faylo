// Which machine is this? Used by the scripts that connect to a database (#264) and by the test guard, tests/target-guard.mjs (#262).
import path from "node:path";
import { fileURLToPath } from "node:url";

// The database container of the default local stack. On the owner's PC it holds the real data.
export const DEFAULT_CONTAINER = "supabase_db_faylo";
const CHECKOUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// A machine that GitHub makes for one job and throws away. Only there may the default stack be used.
// The place of the checkout counts too: variables can be copied to a PC, this folder cannot.
export const claimsGitHub = (env) => env.GITHUB_ACTIONS === "true" && env.RUNNER_ENVIRONMENT === "github-hosted";
export const isThrowawayMachine = (env, checkout = CHECKOUT) => claimsGitHub(env) && !env.ACT && checkout.startsWith("/home/runner/work/");

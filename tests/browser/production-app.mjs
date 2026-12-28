// Builds the app once and puts HTTPS in front of it and of the local Supabase (#253). playwright.config.mjs starts the
// built app for each spec file, as it starts the dev server in a normal run.
import { spawnSync } from "node:child_process";
import { APP_ORIGIN, PRODUCTION_SERVER_ORIGIN, PRODUCTION_SUPABASE_ORIGIN } from "./constants.mjs";
import { createCertificate, startTlsFront } from "./tls-front.mjs";

export async function prepareProductionApp({ supabaseUrl, publishableKey }) {
  // Next writes NEXT_PUBLIC_* values into the build, so it gets the addresses that the run uses. The owner id is read at run time.
  const build = spawnSync(process.execPath, ["node_modules/next/dist/bin/next", "build"], {
    stdio: "inherit",
    env: {
      ...process.env,
      NODE_ENV: "production",
      FAYLO_BROWSER_TEST: "1",
      NEXT_PUBLIC_SUPABASE_URL: PRODUCTION_SUPABASE_ORIGIN,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publishableKey,
      SUPABASE_OWNER_USER_ID: "",
      APP_URL: "",
    },
  });
  if (build.status !== 0) throw new Error("The production build for the browser run failed.");

  const certificate = createCertificate();
  process.once("exit", certificate.remove);
  const fronts = [];
  const close = async () => {
    await Promise.all(fronts.map((front) => front.close()));
    certificate.remove();
  };
  try {
    fronts.push(await startTlsFront({ port: Number(new URL(APP_ORIGIN).port), target: PRODUCTION_SERVER_ORIGIN, certificate }));
    fronts.push(await startTlsFront({ port: Number(new URL(PRODUCTION_SUPABASE_ORIGIN).port), target: supabaseUrl, certificate }));
  } catch (error) {
    await close();
    throw error;
  }
  // The app's server calls Supabase over HTTPS and must know the throwaway certificate. Node reads this name at start.
  return { env: { NEXT_PUBLIC_SUPABASE_URL: PRODUCTION_SUPABASE_ORIGIN, NODE_EXTRA_CA_CERTS: certificate.certPath }, close };
}

import { redirect } from "next/navigation";
import { Icon } from "@/components/app-shell";
import { BrandMark } from "@/components/shell/brand-mark";
import { signInWithGoogle, signOut } from "@/lib/auth/actions";
import { safeReturnPath } from "@/lib/auth/access-policy";
import { getAppOrigin, getConfiguredOwnerUserId, getSupabaseEnvironment, isOAuthConfigured } from "@/lib/auth/config";
import { loginNotice, setupLogLine } from "@/lib/auth/login-message";
import { getOwnerAccess } from "@/lib/auth/server";

export const dynamic = "force-dynamic";

type LoginPageProps = {
  searchParams: Promise<{ error?: string | string[]; next?: string | string[]; "signed-out"?: string }>;
};

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  const returnPath = safeReturnPath(typeof params.next === "string" ? params.next : null);
  const access = await getOwnerAccess();
  const oauthConfigured = isOAuthConfigured();

  if (access.status === "allowed") redirect(returnPath);

  const production = process.env.NODE_ENV === "production";
  const setup = {
    supabase: getSupabaseEnvironment() !== null,
    appUrl: getAppOrigin() !== null,
    owner: getConfiguredOwnerUserId() !== null,
  };
  const { alert: error, hint } = loginNotice({
    requestedError: typeof params.error === "string" ? params.error : "",
    accessStatus: access.status,
    setup,
    production,
  });
  const setupProblem = setupLogLine(setup);
  if (production && setupProblem) console.error(setupProblem);
  const signedOut = params["signed-out"] === "1";

  return (
    <main className="grid min-h-screen place-items-center bg-canvas px-5 py-10 sm:px-8">
      <section aria-labelledby="login-title" className="w-full max-w-[440px] rounded-[28px] border border-border bg-surface p-6 shadow-2xl shadow-black/20 sm:p-9">
        <div className="inline-flex items-center gap-[7px]">
          <BrandMark />
          <span className="text-[20px] font-semibold tracking-[-0.05em] text-ink">Faylo</span>
        </div>

        <p className="mt-10 text-[12px] font-medium uppercase tracking-[0.12em] text-mint">Private workspace</p>
        <h1 id="login-title" className="mt-3 text-[32px] font-medium leading-tight tracking-[-0.05em] text-ink sm:text-[36px]">
          Sign in to Faylo
        </h1>
        <p className="mt-3 text-[14px] leading-6 text-muted">
          Only the owner&apos;s Google account can sign in.
        </p>

        {error && (
          <div aria-live="polite" className="mt-6 rounded-2xl border border-border bg-raised p-4" role="alert">
            <p className="text-[13px] font-medium text-ink">{error.title}</p>
            {error.message && <p className="mt-1.5 text-[12px] leading-5 text-muted">{error.message}</p>}
          </div>
        )}

        {signedOut && !error && (
          <p aria-live="polite" className="mt-6 rounded-2xl border border-border bg-raised p-4 text-[13px] text-muted" role="status">
            You have signed out of this browser.
          </p>
        )}

        {access.status === "forbidden" ? (
          <form action={signOut} className="mt-7">
            <button className="inline-flex min-h-12 w-full items-center justify-center rounded-2xl border border-border bg-raised px-5 text-[14px] font-medium text-ink transition-colors hover:bg-raised-hover" type="submit">
              Sign out to switch accounts
            </button>
          </form>
        ) : (
          <form action={signInWithGoogle} className="mt-7">
            <input name="next" type="hidden" value={returnPath} />
            <button
              className="inline-flex min-h-12 w-full items-center justify-center gap-3 rounded-2xl bg-forest px-5 text-[14px] font-medium text-ink transition-colors hover:bg-forest-hover disabled:cursor-not-allowed disabled:opacity-50"
              disabled={!oauthConfigured}
              type="submit"
            >
              Continue with Google
              <Icon className="size-4 text-mint" name="arrow" />
            </button>
          </form>
        )}

        {hint?.kind === "settings" && (
          <p className="mt-4 text-[12px] leading-5 text-muted">{hint.text}</p>
        )}

        {hint?.kind === "owner" && (
          <p className="mt-4 rounded-xl border border-forest/50 bg-forest/15 p-3 text-[12px] leading-5 text-muted">{hint.text}</p>
        )}
      </section>
    </main>
  );
}

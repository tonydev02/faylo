import type { OwnerAccessStatus } from "./access-policy.ts";

// What the login page says. In a production build a setup problem gives one neutral sentence, so a stranger learns nothing
// about the server; the names of the missing settings go to the server log only (#255). Development keeps the hints.

export type SignInSetup = { supabase: boolean; appUrl: boolean; owner: boolean };
type LoginAlert = { title: string; message?: string };
type LoginHint = { kind: "settings" | "owner"; text: string };

const SIGN_IN_UNAVAILABLE = "Sign-in isn't available right now";

// The reasons whose texts describe the setup.
const SETUP_REASONS = ["configuration", "owner-not-configured", "oauth"];

const errorMessages: Record<string, LoginAlert> = {
  callback: {
    title: "Sign-in did not finish",
    message: "Google sign-in could not be completed. Try again; no Faylo session was accepted.",
  },
  configuration: {
    title: "Sign-in is not configured",
    message: "The owner must finish the private Supabase and application configuration before access is available.",
  },
  "owner-not-configured": {
    title: "Owner approval is required",
    message: "Your Google sign-in created an Auth user, but no Supabase user ID is approved yet. The owner must configure the approved ID before anyone can enter Faylo.",
  },
  "not-authorized": {
    title: "This account is not approved",
    message: "This Google account is not the approved Faylo owner account. No private page or API access was granted.",
  },
  "auth-unavailable": {
    title: "Authentication is temporarily unavailable",
    message: "Faylo could not verify your session. Try again in a moment.",
  },
  oauth: {
    title: "Google sign-in could not start",
    message: "Faylo could not create a secure Google sign-in request. Check the setup and try again.",
  },
  session: {
    title: "Sign in again",
    message: "Your session is missing, expired, or could not be verified. No private content was returned.",
  },
};

const settingsHint: LoginHint = {
  kind: "settings",
  text: "Google sign-in is unavailable until the owner configures the Supabase URL, publishable key, and canonical app URL.",
};
const ownerHint: LoginHint = {
  kind: "owner",
  text: "No valid owner ID is approved yet. Sign-in is denied until the owner configures the approved Supabase user UUID.",
};

export function loginNotice({ requestedError, accessStatus, setup, production }: {
  requestedError: string;
  accessStatus: OwnerAccessStatus;
  setup: SignInSetup;
  production: boolean;
}): { alert: LoginAlert | null; hint: LoginHint | null } {
  const oauthConfigured = setup.supabase && setup.appUrl;
  if (production && (!oauthConfigured || !setup.owner || SETUP_REASONS.includes(requestedError))) {
    return { alert: { title: SIGN_IN_UNAVAILABLE }, hint: null };
  }

  const alert = errorMessages[requestedError] ??
    (accessStatus === "forbidden" ? errorMessages["not-authorized"] : null) ??
    (accessStatus === "unavailable" ? errorMessages["auth-unavailable"] : null) ??
    (accessStatus === "misconfigured" && !oauthConfigured ? errorMessages.configuration : null);
  return { alert, hint: !oauthConfigured ? settingsHint : !setup.owner ? ownerHint : null };
}

// Names only, never a value. Null when nothing is missing.
export function setupLogLine(setup: SignInSetup): string | null {
  const missing = [
    setup.supabase ? null : "NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    setup.appUrl ? null : "APP_URL",
    setup.owner ? null : "SUPABASE_OWNER_USER_ID",
  ].filter((name) => name !== null);
  return missing.length === 0 ? null : `[auth] Sign-in is not available. Missing or not valid: ${missing.join(", ")}.`;
}

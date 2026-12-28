import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getAuthCookieOptions, getSupabaseEnvironment } from "@/lib/auth/config";
import { contentSecurityPolicy } from "@/lib/security/headers";

export async function proxy(request: NextRequest) {
  const environment = getSupabaseEnvironment();
  const policy = contentSecurityPolicy({
    nonce: Buffer.from(crypto.randomUUID()).toString("base64"),
    supabaseOrigin: environment?.url ?? null,
    development: process.env.NODE_ENV === "development",
  });
  // The headers are read again on each call, so refreshed cookies reach the page together with the policy.
  const forward = () => {
    const headers = new Headers(request.headers);
    headers.set("Content-Security-Policy", policy);
    return NextResponse.next({ request: { headers } });
  };
  let response = forward();

  if (environment) {
    const supabase = createServerClient(environment.url, environment.publishableKey, {
      cookieOptions: getAuthCookieOptions(),
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
          response = forward();
          for (const { name, value, options } of cookiesToSet) {
            response.cookies.set(name, value, options);
          }
          for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
        },
      },
    });

    try {
      // Refresh the cookie session; protected pages and APIs independently verify with auth.getUser().
      await supabase.auth.getClaims();
    } catch {
      // Unavailable or invalid sessions never grant access in the server-side owner guard.
    }
  }

  response.headers.set("Content-Security-Policy", policy);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export const config = {
  matcher: ["/((?!_next/static/|icons/icon-(?:192|512|maskable-512)\\.png$|icon\\.svg$|apple-icon\\.png$).*)"],
};

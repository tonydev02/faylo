// Security headers (#246). Pure: no I/O and no imports, so next.config.ts, the proxy and the unit tests share it.
type Header = { key: string; value: string };

// The same for every response, static files included (next.config.ts).
export function securityHeaders(production: boolean): Header[] {
  return [
    ...(production ? [{ key: "Strict-Transport-Security", value: "max-age=63072000" }] : []),
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    // Not "no-referrer": it can make the Origin of a plain form post "null", which Next's server-action check refuses.
    { key: "Referrer-Policy", value: "same-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
    { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
  ];
}

// One policy per request (src/proxy.ts). Next reads the nonce from the request's policy and puts it on its own scripts.
export function contentSecurityPolicy(input: { nonce: string; supabaseOrigin: string | null; development: boolean }): string {
  const { nonce, supabaseOrigin, development } = input;
  return [
    "default-src 'self'",
    // React and the dev server need eval in development only.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ""}`,
    // The app uses style attributes. A nonce here would switch 'unsafe-inline' off.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    // The browser never calls Supabase: every call runs on the server.
    "connect-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    // A sign-in form sent before scripts load is redirected to Supabase, then to Google.
    `form-action 'self'${supabaseOrigin ? ` ${supabaseOrigin}` : ""} https://accounts.google.com`,
    "frame-src 'none'",
    "frame-ancestors 'none'",
    ...(development ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

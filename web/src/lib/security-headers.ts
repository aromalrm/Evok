// Security headers for every response (M12: Google's CASA review scans for these).
// Email HTML renders in a sandboxed srcdoc iframe that inherits this policy, so inline styles
// in emails must stay allowed. The frame adds its own, stricter policy: pictures only from Evok
// itself (D70: the picture proxy and attachments), nothing else remote.

export function contentSecurityPolicy(dev = false): string {
  return [
    "default-src 'self'",
    // Next.js inlines bootstrap scripts; dev also needs eval for fast refresh.
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https: http:",
    "font-src 'self' data: https:",
    "media-src 'self' blob:",
    "connect-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
    "frame-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(dev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

export function securityHeaders(dev = false): { key: string; value: string }[] {
  return [
    { key: "Content-Security-Policy", value: contentSecurityPolicy(dev) },
    { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    // The microphone is for hold-to-talk replies; nothing else is needed.
    { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=(), payment=(), usb=(), interest-cohort=()" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ];
}

/**
 * D68: sender logos (`/api/logo`) can be SVGs from other companies' servers. Opened on their own,
 * they must not run script on Evok, so that path gets a locked-down policy with a sandbox.
 */
export const LOGO_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox";

/** Rules for next.config `headers()`. When two rules set the same header, the later one wins. */
export function headerRules(dev = false) {
  return [
    { source: "/(.*)", headers: securityHeaders(dev) },
    { source: "/api/logo", headers: [{ key: "Content-Security-Policy", value: LOGO_CSP }] },
    // D70: email pictures and attachments come from other people too: same locked-down policy.
    { source: "/api/img", headers: [{ key: "Content-Security-Policy", value: LOGO_CSP }] },
    { source: "/api/attachment", headers: [{ key: "Content-Security-Policy", value: LOGO_CSP }] },
  ];
}

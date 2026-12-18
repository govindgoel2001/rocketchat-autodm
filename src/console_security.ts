// Console authentication hardening: constant-time password verification, edge + isolate rate limiting for password
// logins (form + Basic Auth), optional RFC 6238 TOTP 2FA, and strict no-cache / clickjacking headers for admin routes.

export interface ConsoleSecurityEnv {
  CONSOLE_REVIEW_DISABLED?: string;
  CONSOLE_LOGIN_LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> };
  CONSOLE_TOTP_SECRET?: string;
}

const FAILURE_LIMIT = 5;
const WINDOW_SECONDS = 60;
const WINDOW_MS = WINDOW_SECONDS * 1000;
const MAX_CLIENTS = 4096;
const failures = new Map<string, { count: number; until: number }>();

const ipOf = (req: Request) => req.headers.get("CF-Connecting-IP") || "unknown";
const clientKey = (req: Request) => `console:${ipOf(req)}`;

export function resetConsoleFailures(): void {
  failures.clear();
}

export function consoleLoginBlocked(req: Request, now = Date.now()): boolean {
  const key = clientKey(req);
  const record = failures.get(key);
  if (!record) return false;
  if (record.until <= now) {
    failures.delete(key);
    return false;
  }
  return record.count >= FAILURE_LIMIT;
}

// Form login (/login POST): enforce both the isolate failure window and the Cloudflare edge Rate Limiting binding
// before verifying credentials, so brute force across isolates in the same POP is stopped at the edge.
export async function consumeFormLoginAttempt(req: Request, env: ConsoleSecurityEnv, now = Date.now()): Promise<boolean> {
  if (consoleLoginBlocked(req, now)) return true;
  if (env.CONSOLE_LOGIN_LIMITER) {
    try {
      const { success } = await env.CONSOLE_LOGIN_LIMITER.limit({ key: `form:${ipOf(req)}` });
      if (!success) return true;
    } catch {
      // Fall back to the isolate window if the binding is unavailable.
    }
  }
  return false;
}

// Record a failed password or 2FA attempt (both /login POST and HTTP Basic Auth). Valid Basic Auth never calls this,
// so automated owner CLI requests (scripts/fc.mjs) are never throttled.
export async function recordConsoleFailure(req: Request, env: ConsoleSecurityEnv, now = Date.now()): Promise<boolean> {
  const key = clientKey(req);
  let record = failures.get(key);
  if (!record || record.until <= now) {
    failures.delete(key);
    if (failures.size >= MAX_CLIENTS) {
      const oldest = failures.keys().next();
      if (!oldest.done) failures.delete(oldest.value);
    }
    record = { count: 0, until: now + WINDOW_MS };
    failures.set(key, record);
  }
  record.count++;
  if (env.CONSOLE_LOGIN_LIMITER) {
    try {
      const { success } = await env.CONSOLE_LOGIN_LIMITER.limit({ key: `fail:${ipOf(req)}` });
      if (!success) {
        record.count = Math.max(record.count, FAILURE_LIMIT);
        return true;
      }
    } catch {
      // The local window still applies during binding outages and in local tests.
    }
  }
  return record.count >= FAILURE_LIMIT;
}

export function consoleLoginLimitResponse(): Response {
  return hardenConsoleResponse(
    new Response("Too many login attempts. Try again in a minute.", {
      status: 429,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Retry-After": String(WINDOW_SECONDS) },
    }),
  );
}

export function matchesPassword(supplied: string, expected: string): boolean {
  if (!expected) return false;
  let diff = supplied.length ^ expected.length;
  for (let i = 0; i < expected.length; i++) diff |= (supplied.charCodeAt(i) || 0) ^ expected.charCodeAt(i);
  return diff === 0;
}

export function hardenConsoleResponse(res: Response): Response {
  if (res.status === 101) return res;
  const headers = new Headers(res.headers);
  if (!/^private\b/i.test(headers.get("Cache-Control") ?? "")) headers.set("Cache-Control", "no-store");
  headers.set("X-Frame-Options", "DENY");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function decodeBase32(input: string): Uint8Array | null {
  const clean = input.toUpperCase().replace(/[\s=-]+/g, "");
  if (!clean) return null;
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = B32.indexOf(clean[i]);
    if (idx < 0) return null;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >>> bits) & 0xff);
    }
  }
  return out.length ? new Uint8Array(out) : null;
}

async function totpAt(secretBytes: Uint8Array, step: number): Promise<string> {
  const buf = new ArrayBuffer(8);
  const view = new DataView(buf);
  view.setUint32(0, Math.floor(step / 0x1_0000_0000), false);
  view.setUint32(4, step >>> 0, false);
  const key = await crypto.subtle.importKey("raw", secretBytes, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, buf));
  const offset = sig[sig.length - 1] & 0x0f;
  const code = ((sig[offset] & 0x7f) << 24) | ((sig[offset + 1] & 0xff) << 16) | ((sig[offset + 2] & 0xff) << 8) | (sig[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, "0");
}

// RFC 6238 SHA-1 6-digit TOTP with ±1 step (30s) clock-skew tolerance.
export async function verifyTotp(code: string, base32Secret: string, now = Date.now()): Promise<boolean> {
  const clean = code.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(clean)) return false;
  const secretBytes = decodeBase32(base32Secret);
  if (!secretBytes) return false;
  const currentStep = Math.floor(now / 30_000);
  let matched = false;
  for (const delta of [-1, 0, 1]) {
    const expected = await totpAt(secretBytes, currentStep + delta);
    if (matchesPassword(clean, expected)) matched = true;
  }
  return matched;
}

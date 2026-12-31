// Shared helpers for the 2027 letter API.
//
// Pages Functions does not route files whose name starts with an underscore,
// so nothing in here is reachable over HTTP.

/**
 * Opening moment: 2027-01-01T00:00:00+09:00 (Asia/Seoul) === 2026-12-31T15:00:00Z.
 * The KST offset is fixed at +09:00 with no DST, so a UTC instant is exact.
 */
export const OPEN_AT_MS = Date.UTC(2026, 11, 31, 15, 0, 0);

/** A whole letter can be long; the answer never should be. */
export const MAX_BODY_BYTES = 1024;
export const MAX_ANSWER_LENGTH = 80;

/** How long an unlock stays valid in the browser before the answer is asked again. */
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** Sliding-window brute-force guard, per isolate. */
const WINDOW_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 8;
const MAX_TRACKED = 4096;

/** @type {Map<string, { count: number, first: number }>} */
const attempts = new Map();

const SESSION_PREFIX = '2027letter-session-v1:';

/** True once the Seoul new year has arrived. Pure, so it is easy to test. */
export function isOpen(nowMs = Date.now()) {
  return nowMs >= OPEN_AT_MS;
}

/**
 * The one canonical form of an answer: NFC, single spaces, no surrounding space.
 * The digest in LETTER_ANSWER_DIGEST was produced with exactly this function.
 */
export function normalizeAnswer(input) {
  return String(input ?? '')
    .normalize('NFC')
    .replace(/\s+/gu, ' ')
    .trim();
}

function baseHeaders(extra = {}) {
  return {
    'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
    Pragma: 'no-cache',
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    ...extra,
  };
}

export function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), { status, headers: baseHeaders(extra) });
}

/**
 * Same-origin only. A request without an Origin header (a plain same-origin GET)
 * is allowed; a request that names a different origin is not.
 */
export function originAllowed(request) {
  const origin = request.headers.get('Origin');
  if (!origin) return true;
  try {
    const allowed = new Set([new URL(request.url).origin, 'https://x1zz.com', 'https://www.x1zz.com']);
    return allowed.has(origin);
  } catch {
    return false;
  }
}

export function methodNotAllowed(allowed) {
  return json({ ok: false, error: 'method_not_allowed' }, 405, { Allow: allowed });
}

export async function readJsonBody(request) {
  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) {
    return { ok: false, error: 'too_large' };
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'bad_request' };
    }
    return { ok: true, value: parsed };
  } catch {
    return { ok: false, error: 'bad_request' };
  }
}

/** Raw HMAC-SHA-256 over a UTF-8 message. */
async function hmac(key, message) {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(message)));
}

const toHex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

function toBase64Url(bytes) {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value) {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function hmacHex(key, message) {
  return toHex(await hmac(key, message));
}

/** Length-independent comparison, so a wrong answer cannot be timed character by character. */
export function constantTimeEqual(a, b) {
  const left = new TextEncoder().encode(String(a));
  const right = new TextEncoder().encode(String(b));
  let diff = left.length ^ right.length;
  const size = Math.max(left.length, right.length);
  for (let i = 0; i < size; i += 1) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }
  return diff === 0;
}

/** A signed, dated proof that the answer was given. It carries no answer and no letter. */
export async function issueSession(key, nowMs = Date.now()) {
  const payload = toBase64Url(new TextEncoder().encode(JSON.stringify({ v: 1, exp: nowMs + SESSION_TTL_MS })));
  const signature = toBase64Url(await hmac(key, SESSION_PREFIX + payload));
  return `${payload}.${signature}`;
}

export async function verifySession(key, token, nowMs = Date.now()) {
  if (typeof token !== 'string' || token.length > 512) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, signature] = parts;
  let expected;
  try {
    expected = toBase64Url(await hmac(key, SESSION_PREFIX + payload));
  } catch {
    return false;
  }
  if (!constantTimeEqual(signature, expected)) return false;
  try {
    const claims = JSON.parse(new TextDecoder().decode(fromBase64Url(payload)));
    return claims?.v === 1 && typeof claims.exp === 'number' && nowMs < claims.exp;
  } catch {
    return false;
  }
}

export function rateLimit(ip) {
  const now = Date.now();
  const record = attempts.get(ip);
  if (!record || now - record.first > WINDOW_MS) {
    if (attempts.size > MAX_TRACKED) attempts.clear();
    attempts.set(ip, { count: 1, first: now });
    return { allowed: true };
  }
  record.count += 1;
  if (record.count > MAX_ATTEMPTS) {
    return { allowed: false, retryAfter: Math.max(1, Math.ceil((record.first + WINDOW_MS - now) / 1000)) };
  }
  return { allowed: true };
}

export function clientIp(request) {
  return request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || 'unknown';
}

/** A small, deliberate pause on a wrong answer. It raises the cost of guessing without punishing a typo. */
export function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

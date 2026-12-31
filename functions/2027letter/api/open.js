// POST /2027letter/api/open
//
// The letter leaves the server only when both locks turn:
//   1. the server clock is past 2027-01-01T00:00:00+09:00, and
//   2. the caller knows the answer, or holds a signed proof that it once did.
//
// Body: { "answer": "..." }  or  { "token": "..." }

import {
  MAX_ANSWER_LENGTH,
  clientIp,
  constantTimeEqual,
  delay,
  hmacHex,
  isOpen,
  issueSession,
  json,
  methodNotAllowed,
  normalizeAnswer,
  originAllowed,
  rateLimit,
  readJsonBody,
  verifySession,
} from './_lib.js';

const WRONG_ANSWER_PAUSE_MS = 500;

function locked(now) {
  return json({ ok: false, error: 'locked' }, 403);
}

export async function onRequestPost({ request, env }) {
  if (!originAllowed(request)) {
    return json({ ok: false, error: 'forbidden' }, 403);
  }

  const now = Date.now();

  // The date gate comes first: before the new year this endpoint does not even
  // look at the answer, so it cannot be used to probe the digest early.
  if (!isOpen(now)) return locked(now);

  const hmacKey = env.LETTER_HMAC_KEY;
  const digest = env.LETTER_ANSWER_DIGEST;
  const content = env.LETTER_CONTENT;
  if (!hmacKey || !digest || !content) {
    // Misconfigured deployment. Say nothing about which piece is missing.
    return json({ ok: false, error: 'unavailable' }, 503);
  }

  const body = await readJsonBody(request);
  if (!body.ok) return json({ ok: false, error: body.error }, 400);

  const { answer, token } = body.value;

  // ── Path A: a signed session issued earlier, so a reload does not re-ask. ──
  if (typeof token === 'string') {
    if (await verifySession(hmacKey, token, now)) {
      return json({ ok: true, content });
    }
    return json({ ok: false, error: 'expired' }, 401);
  }

  // ── Path B: the answer itself. ──
  if (typeof answer !== 'string') {
    return json({ ok: false, error: 'bad_request' }, 400);
  }
  if (answer.length > MAX_ANSWER_LENGTH) {
    return json({ ok: false, error: 'incorrect' }, 401);
  }

  const limit = rateLimit(clientIp(request));
  if (!limit.allowed) {
    return json({ ok: false, error: 'rate_limited' }, 429, { 'Retry-After': String(limit.retryAfter) });
  }

  const candidate = await hmacHex(hmacKey, normalizeAnswer(answer));

  if (!constantTimeEqual(candidate, digest)) {
    await delay(WRONG_ANSWER_PAUSE_MS);
    return json({ ok: false, error: 'incorrect' }, 401);
  }

  return json({ ok: true, content, session: await issueSession(hmacKey, now) });
}

export function onRequest({ request, env }) {
  if (request.method === 'POST') return onRequestPost({ request, env });
  return methodNotAllowed('POST');
}

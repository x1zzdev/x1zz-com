// GET /2027letter/api/state
//
// The only thing the page may ask for before the new year: what time the server
// thinks it is, and whether the envelope may be opened. Never the letter.

import { OPEN_AT_MS, isOpen, json, methodNotAllowed, originAllowed } from './_lib.js';

export function onRequestGet({ request }) {
  if (!originAllowed(request)) {
    return json({ ok: false, error: 'forbidden' }, 403);
  }
  const now = Date.now();
  return json({
    ok: true,
    open: isOpen(now),
    now,
    opensAt: OPEN_AT_MS,
  });
}

export function onRequest({ request }) {
  if (request.method === 'GET') return onRequestGet({ request });
  return methodNotAllowed('GET');
}

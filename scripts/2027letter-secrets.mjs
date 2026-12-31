#!/usr/bin/env node
/**
 * Derive the two secrets the 2027 letter API needs.
 *
 *   node scripts/2027letter-secrets.mjs                 # new key + digest for a new answer
 *   node scripts/2027letter-secrets.mjs --key <hex>     # reuse an existing key
 *
 * The answer is read from the terminal, never from a file in this repository,
 * and is never written anywhere. Only the HMAC digest is printed.
 *
 * This script imports the exact normalisation and HMAC code the Pages Function
 * runs, so the digest can never drift from the runtime.
 */

import { createInterface } from 'node:readline/promises';
import { randomBytes } from 'node:crypto';
import { stdin, stdout } from 'node:process';

import { hmacHex, normalizeAnswer } from '../functions/2027letter/api/_lib.js';

function parseArgs(argv) {
  const args = { key: null, answer: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--key') args.key = argv[++i] ?? null;
    else if (argv[i] === '--answer') args.answer = argv[++i] ?? null;
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));

if (args.key && !/^[0-9a-f]{64}$/i.test(args.key)) {
  console.error('--key must be 64 hex characters (32 bytes).');
  process.exit(1);
}

let answer = args.answer;
if (!answer) {
  const rl = createInterface({ input: stdin, output: stdout });
  answer = await rl.question('정답 (화면에 표시되지 않습니다): ');
  rl.close();
}

const normalized = normalizeAnswer(answer);
if (!normalized) {
  console.error('The answer was empty after normalisation.');
  process.exit(1);
}

const key = args.key ?? randomBytes(32).toString('hex');
const digest = await hmacHex(key, normalized);

console.log('');
console.log('  normalized answer : ' + JSON.stringify(normalized));
console.log('  LETTER_HMAC_KEY   : ' + key);
console.log('  LETTER_ANSWER_DIGEST : ' + digest);
console.log('');
console.log('Set them on the Pages project (this is the only place they should live):');
console.log('');
console.log('  npx wrangler pages secret put LETTER_HMAC_KEY       --project-name x1zz');
console.log('  npx wrangler pages secret put LETTER_ANSWER_DIGEST  --project-name x1zz');
console.log('  npx wrangler pages secret put LETTER_CONTENT        --project-name x1zz < .2027letter/letter.txt');
console.log('');
console.log('For local development put the same three values in .dev.vars (git-ignored).');
console.log('');

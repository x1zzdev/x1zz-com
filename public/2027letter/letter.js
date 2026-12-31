/* ─────────────────────────────────────────────────────────────────────────────
   2027 letter — client
   The page never decides whether the letter may be read. It only draws whatever
   the server is willing to give it.
   ───────────────────────────────────────────────────────────────────────────── */

const API = new URL('./api/', document.baseURI);
const STORAGE_KEY = 'letter2027';
const RESYNC_MS = 5 * 60 * 1000;

const els = {
  stage: document.getElementById('stage'),
  envelope: document.getElementById('envelope'),
  panelSeal: document.getElementById('panel-seal'),
  panelAsk: document.getElementById('panel-ask'),
  sealLabel: document.getElementById('seal-label'),
  sealLine: document.getElementById('seal-line'),
  sealHint: document.getElementById('seal-hint'),
  sealMsg: document.getElementById('seal-msg'),
  clock: document.getElementById('clock'),
  cd: {
    d: document.getElementById('cd-d'),
    h: document.getElementById('cd-h'),
    m: document.getElementById('cd-m'),
    s: document.getElementById('cd-s'),
  },
  form: document.getElementById('ask-form'),
  answer: document.getElementById('answer'),
  askBtn: document.getElementById('ask-btn'),
  askMsg: document.getElementById('ask-msg'),
  reader: document.getElementById('reader'),
  sheetInner: document.getElementById('sheet-inner'),
  progress: document.querySelector('.progress'),
  progressBar: document.getElementById('progress-bar'),
};

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

/** locked → ready → verifying → incorrect → unlocked, plus error. */
let state = 'loading';
let opensAt = Date.parse('2027-01-01T00:00:00+09:00');
let serverOffset = 0;
let ticker = null;
let resyncTimer = null;
let countdownDone = false;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, reduceMotion.matches ? 0 : ms));
const serverNow = () => Date.now() + serverOffset;

/* ── small storage helpers (private mode must not break the page) ─────────── */

function readToken() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}').token || null;
  } catch {
    return null;
  }
}

function writeToken(token) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ token }));
  } catch {
    /* nothing to do — the letter is still readable for this visit */
  }
}

function clearToken() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

/* ── the two API calls ────────────────────────────────────────────────────── */

async function fetchState() {
  const response = await fetch(new URL('state', API), {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  });
  if (!response.ok) throw new Error('state_unavailable');
  return response.json();
}

async function requestOpen(payload) {
  const response = await fetch(new URL('open', API), {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    cache: 'no-store',
    body: JSON.stringify(payload),
  });
  let data = {};
  try {
    data = await response.json();
  } catch {
    /* an unparseable body is treated as a server error below */
  }
  return { status: response.status, data };
}

/* ── drawing the letter ───────────────────────────────────────────────────── */

/**
 * The letter arrives as plain text, paragraphs separated by a blank line.
 * Three leading markers carry the layout: "# " greeting, "> " postscript,
 * "~ " closing line. Everything else is body copy.
 */
function renderLetter(raw) {
  const blocks = String(raw ?? '')
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);

  const fragment = document.createDocumentFragment();

  for (const block of blocks) {
    const paragraph = document.createElement('p');
    let kind = 'l-block';
    let text = block;

    if (block.startsWith('# ')) {
      kind += ' l-greeting';
      text = block.slice(2).trim();
    } else if (block.startsWith('> ')) {
      kind += ' l-ps';
      text = block.slice(2).trim();
    } else if (block.startsWith('~ ')) {
      kind += ' l-closing';
      text = block.slice(2).trim();
    }

    paragraph.className = kind;
    paragraph.textContent = text;
    fragment.append(paragraph);
  }

  const signature = document.createElement('div');
  signature.className = 'l-sign';

  const date = document.createElement('span');
  date.className = 'l-sign__date';
  date.textContent = '2027. 1. 1.';

  const name = document.createElement('span');
  name.className = 'l-sign__name';
  name.textContent = '장서우';

  signature.append(date, name);
  fragment.append(signature);

  els.sheetInner.replaceChildren(fragment);
}

function showReader(content) {
  renderLetter(content);
  els.reader.hidden = false;
  els.progress.classList.add('is-on');
  document.body.dataset.state = 'letter';
  state = 'unlocked';
  window.scrollTo({ top: 0, behavior: 'auto' });
  observeProgress();
}

/* ── states ───────────────────────────────────────────────────────────────── */

function setMessage(node, text) {
  node.textContent = text;
  node.classList.toggle('is-shown', Boolean(text));
}

/** Each row is its own line, so the headline never breaks somewhere silly. */
function setSealLine(rows) {
  const fragment = document.createDocumentFragment();
  for (const row of rows) {
    const span = document.createElement('span');
    span.className = row.nowrap ? 'seal-line__row nowrap' : 'seal-line__row';
    span.textContent = row.text;
    fragment.append(span);
  }
  els.sealLine.replaceChildren(fragment);
}

const SEAL_LINE_LOCKED = [
  { text: '장서우가 보낸 편지' },
  { text: '2027년 1월 1일 0시에 열립니다.' },
];

const SEAL_LINE_READY = [{ text: '새해가 밝았습니다! 🎉' }, { text: '봉투를 열어 보세요.' }];

function showLocked() {
  state = 'locked';
  document.body.dataset.state = 'locked';
  els.envelope.classList.remove('is-ready');
  els.envelope.setAttribute('aria-label', '봉인된 편지. 2027년 1월 1일 0시에 열립니다.');
  els.sealLabel.textContent = '봉인 상태ㅋㅋ';
  setSealLine(SEAL_LINE_LOCKED);
  els.sealHint.textContent = '봉투는 그때까지 열리지 않습니다.';
  els.clock.hidden = false;
  els.clock.classList.remove('is-out');
  startTicker();
}

function showReady() {
  state = 'ready';
  document.body.dataset.state = 'ready';
  els.envelope.classList.add('is-ready');
  els.envelope.setAttribute('aria-label', '봉투 열기');
  els.sealLabel.textContent = '이제 개봉할 수 있어!!';
  setSealLine(SEAL_LINE_READY);
  els.sealHint.textContent = '봉투를 누르면 열립니다.';
  els.clock.classList.add('is-out');
  stopTicker();
  window.setTimeout(() => {
    if (state === 'ready') els.clock.hidden = true;
  }, reduceMotion.matches ? 0 : 520);
}

function showError(message) {
  state = 'error';
  document.body.dataset.state = 'error';
  els.envelope.classList.remove('is-ready');
  els.envelope.setAttribute('aria-label', '편지를 불러오지 못했습니다.');
  setMessage(els.sealMsg, message);
  els.clock.hidden = true;
  stopTicker();
}

function showAsking() {
  state = 'asking';
  document.body.dataset.state = 'asking';
  els.stage.classList.add('is-asking');
  els.panelSeal.hidden = true;
  els.panelAsk.hidden = false;
  setMessage(els.sealMsg, '');
  setMessage(els.askMsg, '');
  window.setTimeout(() => els.answer.focus({ preventScroll: true }), reduceMotion.matches ? 0 : 260);
}

/* ── countdown ────────────────────────────────────────────────────────────── */

const pad = (value) => String(Math.max(0, value)).padStart(2, '0');

function paintClock(remaining) {
  const total = Math.max(0, Math.floor(remaining / 1000));
  const days = Math.floor(total / 86400);
  els.cd.d.textContent = pad(days);
  els.cd.h.textContent = pad(Math.floor(total / 3600) % 24);
  els.cd.m.textContent = pad(Math.floor(total / 60) % 60);
  els.cd.s.textContent = pad(total % 60);
  els.clock.classList.toggle('is-short', days === 0);
}

function startTicker() {
  stopTicker();
  paintClock(opensAt - serverNow());
  ticker = window.setInterval(() => {
    const remaining = opensAt - serverNow();
    paintClock(remaining);
    if (remaining <= 0) void onCountdownEnd();
  }, 1000);
}

function stopTicker() {
  if (ticker !== null) {
    window.clearInterval(ticker);
    ticker = null;
  }
}

/** The clock on the wall is not the authority; ask the server once more. */
async function onCountdownEnd() {
  if (countdownDone) return;
  countdownDone = true;
  paintClock(0);
  try {
    const data = await fetchState();
    serverOffset = data.now - Date.now();
    if (data.open) {
      showReady();
      return;
    }
    countdownDone = false;
    paintClock(opensAt - serverNow());
  } catch {
    countdownDone = false;
  }
}

/* ── opening the envelope ─────────────────────────────────────────────────── */

function openEnvelope() {
  if (state === 'locked' || state === 'error') {
    els.envelope.classList.remove('is-hushed');
    void els.envelope.offsetWidth;
    els.envelope.classList.add('is-hushed');
    setMessage(els.sealMsg, '아직 봉인이 그대로예요. 조금만 더 기다려 주세요.');
    window.setTimeout(() => setMessage(els.sealMsg, ''), 4200);
    return;
  }
  if (state === 'ready') showAsking();
}

/* ── checking the answer ──────────────────────────────────────────────────── */

function setVerifying(on) {
  els.askBtn.disabled = on;
  els.answer.disabled = on;
  els.askBtn.textContent = on ? '확인하는 중' : '봉인 풀기';
  els.form.setAttribute('aria-busy', on ? 'true' : 'false');
}

async function submitAnswer(event) {
  event.preventDefault();
  if (state !== 'asking' && state !== 'incorrect') return;

  const answer = els.answer.value;
  if (!answer.trim()) {
    els.form.classList.add('is-wrong');
    setMessage(els.askMsg, '정답을 적어 주세요.');
    return;
  }

  state = 'verifying';
  setVerifying(true);
  setMessage(els.askMsg, '');
  els.form.classList.remove('is-wrong');

  let result;
  try {
    result = await requestOpen({ answer });
  } catch {
    state = 'asking';
    setVerifying(false);
    setMessage(els.askMsg, '지금은 확인할 수 없어요. 잠시 후 다시 시도해 주세요.');
    return;
  }

  setVerifying(false);

  if (result.data.ok && typeof result.data.content === 'string') {
    if (typeof result.data.session === 'string') writeToken(result.data.session);
    await unlock(result.data.content);
    return;
  }

  state = 'incorrect';
  els.form.classList.add('is-wrong');
  els.answer.select();

  if (result.status === 403) {
    // The new year arrived between the click and the check, or has not arrived yet.
    setMessage(els.askMsg, '지금은 봉인을 풀 수 없어요.');
    window.setTimeout(() => window.location.reload(), 1600);
    return;
  }
  if (result.status === 429) {
    setMessage(els.askMsg, '조금 이따 다시 시도해 주세요.');
  } else if (result.status >= 500) {
    setMessage(els.askMsg, '지금은 확인할 수 없어요. 잠시 후 다시 시도해 주세요.');
  } else {
    els.panelAsk.classList.remove('is-shaken');
    void els.panelAsk.offsetWidth;
    els.panelAsk.classList.add('is-shaken');
    setMessage(els.askMsg, '봉인이 풀리지 않았어요. 다시 한 번 생각해 볼까요.');
  }

  window.setTimeout(() => {
    if (state === 'incorrect') state = 'asking';
  }, 900);
}

/** The moment the envelope gives. */
async function unlock(content) {
  state = 'unlocking';
  document.body.dataset.state = 'unlocking';

  if (reduceMotion.matches) {
    els.stage.hidden = true;
    showReader(content);
    return;
  }

  els.envelope.classList.add('is-broken');
  await wait(300);
  els.stage.classList.add('is-opening');
  await wait(1250);
  els.stage.classList.add('is-leaving');
  await wait(540);
  els.stage.hidden = true;
  showReader(content);
}

/* ── reading progress ─────────────────────────────────────────────────────── */

function observeProgress() {
  let queued = false;

  const update = () => {
    queued = false;
    const scrollable = document.documentElement.scrollHeight - window.innerHeight;
    const ratio = scrollable > 0 ? Math.min(1, window.scrollY / scrollable) : 1;
    els.progressBar.style.width = `${(ratio * 100).toFixed(2)}%`;
    const visible = window.scrollY > 90 && ratio < 0.995;
    els.progress.classList.toggle('is-on', visible);
  };

  const onScroll = () => {
    if (queued) return;
    queued = true;
    window.requestAnimationFrame(update);
  };

  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll, { passive: true });
  update();
}

/* ── boot ─────────────────────────────────────────────────────────────────── */

async function sync() {
  const data = await fetchState();
  serverOffset = data.now - Date.now();
  if (typeof data.opensAt === 'number') opensAt = data.opensAt;
  return data;
}

async function attemptSession(token) {
  try {
    const result = await requestOpen({ token });
    if (result.data.ok && typeof result.data.content === 'string') return result.data.content;
    if (result.status === 401) clearToken();
  } catch {
    /* fall through to the normal path */
  }
  return null;
}

async function boot() {
  els.envelope.addEventListener('click', openEnvelope);
  els.envelope.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openEnvelope();
    }
  });
  els.form.addEventListener('submit', submitAnswer);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (state === 'locked' || state === 'ready') void resync();
  });

  await resync();
}

async function resync() {
  window.clearTimeout(resyncTimer);

  let data;
  try {
    data = await sync();
  } catch {
    if (state === 'loading') showError('편지를 불러오지 못했어요. 잠시 후 다시 열어 주세요.');
    resyncTimer = window.setTimeout(() => void resync(), 15000);
    return;
  }

  resyncTimer = window.setTimeout(() => void resync(), RESYNC_MS);

  // A background sync must never pull the reader out of a scene they are in.
  if (state !== 'loading' && state !== 'locked' && state !== 'ready' && state !== 'error') return;

  setMessage(els.sealMsg, '');

  if (!data.open) {
    showLocked();
    return;
  }

  // The new year has arrived. A signed proof from an earlier visit is enough.
  if (state === 'loading') {
    const token = readToken();
    if (token) {
      const content = await attemptSession(token);
      if (content) {
        els.stage.hidden = true;
        showReader(content);
        return;
      }
    }
  }

  if (state !== 'ready') showReady();
}

void boot();

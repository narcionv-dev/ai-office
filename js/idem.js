/**
 * AI OFFICE — idempotent run keys + uncertain(전송 확인 필요) state (v1.7.0)
 * -----------------------------------------------------------------------------
 * Every execution request (▶ API 실행 · 같은 키로 재시도 · 비교 실행) gets one
 * `Idempotency-Key`. The key lives in the step state (`step.idem`) so that
 *
 *   · a second click while the request is in flight is blocked instead of
 *     sending the card twice, and
 *   · a timeout / dropped connection does not silently re-send the same work:
 *     the run is parked as `UNCERTAIN` (전송 확인 필요) until the user confirms
 *     that nothing reached the provider, or retries with the same key.
 *
 * The key is a plain string. Nothing secret goes in it: no API key, no prompt.
 */

export const KEY_HEADER = 'Idempotency-Key';

/** A run that has been SENDING for longer than this is read as interrupted. */
export const STALE_MS = 90 * 1000;

export const IDEM_STATE = {
  SENDING: 'SENDING',
  DONE: 'DONE',
  UNCERTAIN: 'UNCERTAIN',
  FAILED: 'FAILED',
  ABSENT: 'ABSENT', // 사용자가 "전송되지 않음"을 확인한 상태
};

export const IDEM_LABEL = {
  SENDING: { label: '전송 중', tone: 'work' },
  DONE: { label: '응답 기록됨', tone: 'ok' },
  UNCERTAIN: { label: '전송 확인 필요', tone: 'warn' },
  FAILED: { label: '실패(전송됨)', tone: 'fail' },
  ABSENT: { label: '전송 안 됨 확인', tone: 'skip' },
};

/**
 * Error codes that mean “we do not know whether the provider ran the request”.
 * A 4xx/5xx HTTP answer is a real answer (the request arrived), so it is not here.
 */
export const UNCERTAIN_CODES = ['TIMEOUT', 'NETWORK', 'RELAY_NETWORK'];

export const isUncertainCode = (code) => UNCERTAIN_CODES.includes(String(code || ''));

function randomHex(bytes = 8) {
  const out = [];
  const cryptoObj = typeof crypto !== 'undefined' ? crypto : null;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const buf = new Uint8Array(bytes);
    cryptoObj.getRandomValues(buf);
    for (let i = 0; i < buf.length; i += 1) out.push(buf[i].toString(16).padStart(2, '0'));
    return out.join('');
  }
  for (let i = 0; i < bytes; i += 1) out.push(Math.floor(Math.random() * 256).toString(16).padStart(2, '0'));
  return out.join('');
}

/**
 * A new run key: `aioffice-<scope>-<time>-<random>`.
 * Same shape for every provider so it can be pasted into a support thread or a
 * Worker log without exposing anything.
 */
export function newRunKey(scope = 'run') {
  const cryptoObj = typeof crypto !== 'undefined' ? crypto : null;
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    return `aioffice-${scope}-${cryptoObj.randomUUID()}`;
  }
  return `aioffice-${scope}-${Date.now().toString(36)}-${randomHex(8)}`;
}

/** Start a fresh run: new key, SENDING, attempt 1. Mutates the step. */
export function beginRun(step, meta = {}) {
  const at = new Date().toISOString();
  step.idem = {
    key: meta.key || newRunKey(meta.scope || 'step'),
    state: IDEM_STATE.SENDING,
    at,
    scope: meta.scope || 'step',
    memberId: meta.memberId || '',
    memberName: meta.memberName || '',
    providerId: meta.providerId || '',
    providerLabel: meta.providerLabel || '',
    model: meta.model || '',
    headerSent: Boolean(meta.headerSent),
    attempts: Number(meta.attempts) || 1,
    retriedFrom: meta.retriedFrom || '',
  };
  return step.idem;
}

/** Retry the same logical request — the key does not change. */
export function retryRun(step, meta = {}) {
  const prev = step.idem || {};
  const key = prev.key || newRunKey(meta.scope || 'step');
  return beginRun(step, {
    ...meta,
    key,
    scope: prev.scope || meta.scope || 'step',
    attempts: (Number(prev.attempts) || 1) + 1,
    retriedFrom: prev.uncertainAt || prev.at || '',
  });
}

/** The provider answered (success or a real HTTP error) — the run is settled. */
export function finishRun(step, state = IDEM_STATE.DONE, extra = {}) {
  if (!step.idem) return null;
  step.idem = {
    ...step.idem,
    state,
    settledAt: new Date().toISOString(),
    ...extra,
  };
  return step.idem;
}

/**
 * Park the run: the request may or may not have reached the provider.
 * No result is written and the step is not retried until the user decides.
 */
export function markUncertain(step, meta = {}) {
  if (!step.idem) {
    beginRun(step, { scope: 'step', ...meta });
  }
  step.idem = {
    ...step.idem,
    state: IDEM_STATE.UNCERTAIN,
    uncertainAt: new Date().toISOString(),
    code: meta.code || step.idem.code || 'NETWORK',
    status: meta.status || null,
    message: meta.message || step.idem.message || '',
    headerSent: meta.headerSent === undefined ? step.idem.headerSent : Boolean(meta.headerSent),
  };
  return step.idem;
}

/** The user confirmed nothing left the browser — the key can be reused safely. */
export function markAbsent(step, note = '') {
  if (!step.idem) return null;
  step.idem = {
    ...step.idem,
    state: IDEM_STATE.ABSENT,
    absentAt: new Date().toISOString(),
    absentNote: String(note || ''),
  };
  return step.idem;
}

export function idemOf(step) {
  return (step && step.idem) || null;
}

export function idemKey(step) {
  return (step && step.idem && step.idem.key) || '';
}

export function atMs(step) {
  const at = step && step.idem && step.idem.at;
  const ms = at ? Date.parse(at) : NaN;
  return Number.isFinite(ms) ? ms : 0;
}

/** True while this run is still SENDING and not past the stale window. */
export function isSending(step, now = Date.now()) {
  const idem = idemOf(step);
  if (!idem || idem.state !== IDEM_STATE.SENDING) return false;
  const ms = atMs(step);
  if (!ms) return true;
  return now - ms < STALE_MS;
}

/**
 * SENDING but older than STALE_MS — the tab was reloaded or closed mid-flight,
 * so the answer was lost and the send cannot be confirmed.
 */
export function isStaleSending(step, now = Date.now()) {
  const idem = idemOf(step);
  if (!idem || idem.state !== IDEM_STATE.SENDING) return false;
  const ms = atMs(step);
  return Boolean(ms) && now - ms >= STALE_MS;
}

export function isUncertain(step) {
  const idem = idemOf(step);
  return Boolean(idem && idem.state === IDEM_STATE.UNCERTAIN);
}

/** A retry is allowed once the previous attempt is not still in flight. */
export function retryAllowed(step, now = Date.now()) {
  return !isSending(step, now);
}

/** What the UI prints next to the key. */
export function headerLine(step) {
  const idem = idemOf(step);
  if (!idem) return '';
  return idem.headerSent
    ? `${KEY_HEADER} 헤더로 함께 보냈습니다`
    : `${KEY_HEADER} 헤더는 보내지 않았습니다 — 이 프로바이더의 CORS 허용 목록에 없을 수 있어, 키는 이 앱에만 기록했습니다`;
}

/**
 * 확인 안내 — 고정 문구. 어떤 확인이 가능한지는 사용자의 서버·프로바이더에 달려
 * 있으므로, 앱이 대신 확인했다고 말하지 않는다.
 */
export const UNCERTAIN_GUIDE = [
  '이 요청이 상대에 도착했는지 이 앱은 확인할 수 없습니다. 그래서 자동으로 다시 보내지 않았습니다.',
  '① 브리지·프로바이더의 로그나 사용량에서 방금 시각(위 시각)의 요청이 있었는지 확인합니다.',
  '② 응답을 이미 받았다면 [PASTE RESULT]로 그대로 붙여넣어 이 단계 결과로 저장합니다.',
  '③ 요청이 없었다고 확인되면 [같은 키로 재시도]를 누릅니다. Idempotency-Key를 지원하는 서버는 같은 키를 중복 실행하지 않습니다.',
  '④ 이 앱 밖에서 요청이 나가지 않았다고 확신하면 [전송 안 됨으로 표시]로 보류를 해제합니다.',
];

/** Short human line for a step (used in the task card footer and the notice). */
export function summary(step) {
  const idem = idemOf(step);
  if (!idem) return '';
  const label = (IDEM_LABEL[idem.state] || {}).label || idem.state;
  const parts = [label, idem.key, idem.attempts > 1 ? `${idem.attempts}회차` : ''];
  return parts.filter(Boolean).join(' · ');
}

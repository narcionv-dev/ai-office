/**
 * AI OFFICE — PIN key bundle (WebCrypto AES-GCM + PBKDF2)
 * -----------------------------------------------------------------------------
 * v1.6.0 — 팀 키 공유.
 *
 * sessionStorage에 있는 API 키들을 PIN으로 암호화해 1줄 문자열로 내보내고,
 * 다른 기기·팀원이 같은 1줄 문자열 + PIN으로 불러온다. 복호화된 키는 부르는 쪽
 * (app.js)이 sessionStorage에만 넣는다. 이 파일은 localStorage·백업 JSON·
 * 네트워크를 건드리지 않으며 키를 로그로 남기지 않는다.
 *
 * 형식: AIOFFICE-KEY:1:<salt(b64url)>.<iv(b64url)>.<cipher(b64url)>
 *   · PBKDF2-SHA256 (210,000회) → AES-GCM 256
 *   · AAD = 'AIOFFICE-KEY:1' — 형식 버전을 암호문에 묶는다
 *   · 평문 = { app, v, at, keys: [{ memberId, name, provider, key }] }
 *
 * PIN을 모르면 복호화할 수 없고, PIN이 틀린 것과 문자열이 깨진 것은 AES-GCM에서
 * 구분되지 않으므로 둘 다 같은 오류로 안내한다(가짜 성공을 만들지 않는다).
 */

export const BUNDLE_PREFIX = 'AIOFFICE-KEY:1:';
export const PIN_MIN_LENGTH = 4;
export const PBKDF2_ITERATIONS = 210000;
const AAD = new TextEncoder().encode('AIOFFICE-KEY:1');

export class BundleError extends Error {
  constructor(message, code = 'BUNDLE_ERROR') {
    super(message);
    this.name = 'BundleError';
    this.code = code;
  }
}

/* ── base64url ───────────────────────────────────────────────────────────── */

function toB64u(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < arr.length; i += 1) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64u(text) {
  const raw = String(text || '').replace(/-/g, '+').replace(/_/g, '/');
  if (!raw) throw new BundleError('암호문 일부가 비어 있습니다.', 'BAD_FORMAT');
  const pad = raw.length % 4 ? '='.repeat(4 - (raw.length % 4)) : '';
  let bin;
  try {
    bin = atob(raw + pad);
  } catch (err) {
    throw new BundleError('1줄 문자열이 손상됐습니다(base64 해석 실패).', 'BAD_FORMAT');
  }
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

/* ── helpers ─────────────────────────────────────────────────────────────── */

function subtle() {
  const c = typeof crypto !== 'undefined' ? crypto : null;
  if (!c || !c.subtle || typeof c.getRandomValues !== 'function') return null;
  return c.subtle;
}

export function normalizePin(pin) {
  return String(pin == null ? '' : pin).trim();
}

/** Why this PIN cannot be used ('' when it is fine). */
export function pinProblem(pin) {
  const p = normalizePin(pin);
  if (!p) return 'PIN을 입력하세요.';
  if (p.length < PIN_MIN_LENGTH) return `PIN은 ${PIN_MIN_LENGTH}자리 이상이어야 합니다.`;
  if (p.length > 64) return 'PIN은 64자 이하여야 합니다.';
  return '';
}

async function deriveKey(pin, salt) {
  const sub = subtle();
  if (!sub) {
    throw new BundleError(
      '이 브라우저에서는 WebCrypto를 쓸 수 없습니다 — https 또는 localhost(127.0.0.1)에서 열어야 합니다.',
      'CRYPTO_UNAVAILABLE',
    );
  }
  const base = await sub.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveKey']);
  return sub.deriveKey(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Does this text look like an AI OFFICE key bundle line? */
export function looksLikeBundle(text) {
  return String(text || '').trim().startsWith(BUNDLE_PREFIX);
}

/* ── Export ──────────────────────────────────────────────────────────────── */

/**
 * Encrypt the given API keys into one line.
 * @param {{pin:string, entries:Array<{memberId:string,name?:string,provider?:string,key:string}>}} args
 * @returns {Promise<string>} `AIOFFICE-KEY:1:…`
 * @throws {BundleError} NO_KEYS · BAD_PIN_INPUT · CRYPTO_UNAVAILABLE
 */
export async function exportKeyBundle({ pin, entries } = {}) {
  const p = normalizePin(pin);
  const problem = pinProblem(p);
  if (problem) throw new BundleError(problem, 'BAD_PIN_INPUT');

  const list = (entries || [])
    .map((e) => ({
      memberId: String((e && e.memberId) || '').trim(),
      name: String((e && e.name) || '').trim(),
      provider: String((e && e.provider) || '').trim(),
      key: String((e && e.key) || '').trim(),
    }))
    .filter((e) => e.memberId && e.key);
  if (!list.length) {
    throw new BundleError('내보낼 API 키가 없습니다. 설정에서 키를 먼저 넣어 주세요.', 'NO_KEYS');
  }

  const sub = subtle();
  if (!sub) {
    throw new BundleError(
      '이 브라우저에서는 WebCrypto를 쓸 수 없습니다 — https 또는 localhost(127.0.0.1)에서 열어야 합니다.',
      'CRYPTO_UNAVAILABLE',
    );
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(p, salt);
  const plain = new TextEncoder().encode(
    JSON.stringify({ app: 'AI OFFICE', v: 1, at: new Date().toISOString(), keys: list }),
  );
  const cipher = await sub.encrypt({ name: 'AES-GCM', iv, additionalData: AAD }, key, plain);
  return `${BUNDLE_PREFIX}${toB64u(salt)}.${toB64u(iv)}.${toB64u(cipher)}`;
}

/* ── Import ──────────────────────────────────────────────────────────────── */

/**
 * Decrypt a bundle line with the PIN.
 * @param {{text:string, pin:string}} args
 * @returns {Promise<{at:string, keys:Array<{memberId:string,name:string,provider:string,key:string}>}>}
 * @throws {BundleError} BAD_FORMAT · BAD_PIN (wrong PIN or damaged line) · NO_KEYS
 */
export async function importKeyBundle({ text, pin } = {}) {
  const raw = String(text || '').trim();
  const p = normalizePin(pin);
  const problem = pinProblem(p);
  if (problem) throw new BundleError(problem, 'BAD_PIN_INPUT');
  if (!raw) throw new BundleError('불러올 1줄 문자열을 붙여넣으세요.', 'BAD_FORMAT');
  if (!looksLikeBundle(raw)) {
    throw new BundleError(`AI OFFICE 키 번들이 아닙니다 — ${BUNDLE_PREFIX} 로 시작하는 1줄을 붙여넣으세요.`, 'BAD_FORMAT');
  }
  const body = raw.slice(BUNDLE_PREFIX.length).trim();
  const parts = body.split('.');
  if (parts.length !== 3) throw new BundleError('1줄 문자열 형식이 올바르지 않습니다(부분이 잘렸을 수 있습니다).', 'BAD_FORMAT');
  const salt = fromB64u(parts[0]);
  const iv = fromB64u(parts[1]);
  const cipher = fromB64u(parts[2]);

  const key = await deriveKey(p, salt);
  let plainBuf;
  try {
    plainBuf = await subtle().decrypt({ name: 'AES-GCM', iv, additionalData: AAD }, key, cipher);
  } catch (err) {
    throw new BundleError(
      'PIN이 다르거나 1줄 문자열이 손상됐습니다. PIN을 다시 확인하고, 문자열을 처음부터 끝까지 한 번에 붙여넣으세요.',
      'BAD_PIN',
    );
  }

  let data = null;
  try {
    data = JSON.parse(new TextDecoder().decode(plainBuf));
  } catch (err) {
    throw new BundleError('복호화된 내용이 JSON이 아닙니다. PIN·문자열을 확인하세요.', 'BAD_FORMAT');
  }
  const keys = (data && Array.isArray(data.keys) ? data.keys : [])
    .map((e) => ({
      memberId: String((e && e.memberId) || '').trim(),
      name: String((e && e.name) || '').trim(),
      provider: String((e && e.provider) || '').trim(),
      key: String((e && e.key) || '').trim(),
    }))
    .filter((e) => e.memberId && e.key);
  if (!keys.length) throw new BundleError('이 번들에는 API 키가 들어 있지 않습니다.', 'NO_KEYS');
  return { at: String((data && data.at) || ''), keys };
}

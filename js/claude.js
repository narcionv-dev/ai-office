/**
 * AI OFFICE — Anthropic Claude API connector
 * -----------------------------------------------------------------------------
 * Calls the real Messages API (https://api.anthropic.com/v1/messages) straight
 * from the browser. Nothing here is simulated: when the call fails, the caller
 * gets the actual HTTP status and Anthropic error message.
 *
 * The key never lives in this file or in localStorage. It is read from
 * sessionStorage under `ai_office_key_<memberId>` — the slot the UI writes.
 *
 * Browser access note: Anthropic requires the
 * `anthropic-dangerous-direct-browser-access: true` header for CORS. That header
 * means the key is present in the browser tab; AI OFFICE therefore keeps it in
 * sessionStorage only (gone when the tab closes).
 *
 * v1.6.0 — 설정에 Cloudflare Workers 릴레이가 있으면 같은 요청을 릴레이로 보낸다
 * (방화벽·프록시 환경에서 브라우저 직접 호출이 막힐 때). 없으면 기존 직접 호출.
 */

import { relayConfigured, relayFetch } from './relay.js?v=1.11.0';

export const ANTHROPIC_ENDPOINT = 'https://api.anthropic.com/v1/messages';
export const ANTHROPIC_VERSION = '2023-06-01';
export const DEFAULT_CLAUDE_MODEL = 'claude-sonnet-4-20250514';
export const CLAUDE_MAX_TOKENS = 4096;

/** Model IDs offered as suggestions (free text is still accepted). */
export const CLAUDE_MODELS = [
  { id: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4 — 균형(기본)' },
  { id: 'claude-opus-4-20250514', label: 'Claude Opus 4 — 가장 깊은 추론' },
  { id: 'claude-3-7-sonnet-latest', label: 'Claude 3.7 Sonnet — 긴 코드 작업' },
  { id: 'claude-3-5-sonnet-latest', label: 'Claude 3.5 Sonnet — 빠른 검토' },
  { id: 'claude-3-5-haiku-latest', label: 'Claude 3.5 Haiku — 가장 빠름/저렴' },
];

/** Display names people type in a Model field → real API model IDs. */
const MODEL_LABEL_MAP = {
  'claude sonnet 4': 'claude-sonnet-4-20250514',
  'claude 4 sonnet': 'claude-sonnet-4-20250514',
  'claude opus 4': 'claude-opus-4-20250514',
  'claude 3.5 haiku': 'claude-3-5-haiku-latest',
  'claude 3.5 sonnet': 'claude-3-5-sonnet-latest',
  'claude 3.7 sonnet': 'claude-3-7-sonnet-latest',
};

/* ── Key slots (sessionStorage only) ─────────────────────────────────────── */

export const memberKeyName = (memberId) => `ai_office_key_${memberId}`;

export function getMemberKey(memberId) {
  try {
    return String(sessionStorage.getItem(memberKeyName(memberId)) || '').trim();
  } catch (err) {
    return '';
  }
}

export function setMemberKey(memberId, value) {
  const key = String(value || '').trim();
  if (!key) return clearMemberKey(memberId);
  try {
    sessionStorage.setItem(memberKeyName(memberId), key);
    return true;
  } catch (err) {
    return false;
  }
}

export function clearMemberKey(memberId) {
  try {
    sessionStorage.removeItem(memberKeyName(memberId));
    return true;
  } catch (err) {
    return false;
  }
}

/* ── Member helpers ──────────────────────────────────────────────────────── */

export function isAnthropicEndpoint(endpoint) {
  try {
    const u = new URL(String(endpoint || '').trim());
    return /^https?:$/.test(u.protocol) && u.hostname.toLowerCase() === 'api.anthropic.com';
  } catch (err) {
    return false;
  }
}

/** An API-connected member whose endpoint is the Anthropic Messages API. */
export function isClaudeMember(member) {
  return Boolean(member) && member.connectionType === 'API' && isAnthropicEndpoint(member.endpoint);
}

/** Use the member's model setting, mapping a human label to the real model ID. */
export function resolveModel(member, override) {
  const raw = String((override || (member && member.model) || '')).trim();
  if (!raw) return DEFAULT_CLAUDE_MODEL;
  const mapped = MODEL_LABEL_MAP[raw.toLowerCase()];
  return mapped || raw;
}

/* ── Errors ──────────────────────────────────────────────────────────────── */

export class ClaudeError extends Error {
  constructor(message, meta = {}) {
    super(message);
    this.name = 'ClaudeError';
    this.code = meta.code || 'API_ERROR';
    this.status = meta.status || null;
    this.type = meta.type || '';
    this.requestId = meta.requestId || '';
    this.retryable = Boolean(meta.retryable);
  }
}

function snippet(text, max = 180) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

/** Turn an HTTP status + Anthropic error body into a message a person can act on. */
export function describeHttpError(status, data, rawText = '') {
  const type = (data && data.error && data.error.type) || '';
  const apiMsg = (data && data.error && data.error.message) || '';
  const requestId = (data && data.request_id) || '';
  const tail = apiMsg ? ` (${snippet(apiMsg)})` : '';
  const meta = { status, type, requestId };

  if (status === 401) {
    return new ClaudeError(
      `인증 오류(401) — API 키가 유효하지 않거나 만료됐습니다.${tail} 설정에서 키를 다시 넣으세요.`,
      { ...meta, code: 'AUTH' },
    );
  }
  if (status === 403) {
    return new ClaudeError(`권한 오류(403) — 이 키로 Messages API를 호출할 수 없습니다.${tail}`, {
      ...meta,
      code: 'FORBIDDEN',
    });
  }
  if (status === 429) {
    return new ClaudeError(
      `크레딧·한도 오류(429) — Anthropic 크레딧이 부족하거나 요청 한도를 넘었습니다.${tail} console.anthropic.com에서 잔액·한도를 확인하세요.`,
      { ...meta, code: 'RATE_LIMIT', retryable: true },
    );
  }
  if (status === 400) {
    const hint =
      type === 'invalid_request_error'
        ? ' 모델 ID·max_tokens·메시지 형식을 확인하세요.'
        : '';
    return new ClaudeError(`요청 오류(400) —${hint}${tail}`, { ...meta, code: 'BAD_REQUEST' });
  }
  if (status === 413) {
    return new ClaudeError(`요청이 너무 큽니다(413).${tail} 단계 결과·요구사항 길이를 줄여 보세요.`, {
      ...meta,
      code: 'TOO_LARGE',
    });
  }
  if (status === 529 || status === 503 || status === 502) {
    return new ClaudeError(`Anthropic 서버가 혼잡합니다(${status}).${tail} 잠시 후 다시 시도하세요.`, {
      ...meta,
      code: 'OVERLOADED',
      retryable: true,
    });
  }
  if (status === 500) {
    return new ClaudeError(`Anthropic 서버 오류(500).${tail} 잠시 후 다시 시도하세요.`, {
      ...meta,
      code: 'SERVER',
      retryable: true,
    });
  }
  return new ClaudeError(`Anthropic API 오류(${status}).${tail || (rawText ? ` ${snippet(rawText)}` : '')}`, {
    ...meta,
    code: 'HTTP',
  });
}

/* ── The call ────────────────────────────────────────────────────────────── */

/**
 * POST a prompt to Anthropic Messages API.
 * @returns {Promise<{text:string, model:string, stopReason:string, usage:object, latencyMs:number}>}
 * @throws {ClaudeError} with the real status / message on any failure.
 */
export async function callClaude({
  apiKey,
  model,
  prompt,
  system = '',
  maxTokens = CLAUDE_MAX_TOKENS,
  timeoutMs = 120000,
  idempotencyKey = '',
} = {}) {
  const key = String(apiKey || '').trim();
  if (!key) {
    throw new ClaudeError('API 키가 없습니다. 설정에서 Claude API 키를 먼저 넣어 주세요.', { code: 'NO_KEY' });
  }
  const body = String(prompt || '').trim();
  if (!body) {
    throw new ClaudeError('보낼 프롬프트가 비어 있습니다.', { code: 'EMPTY_PROMPT' });
  }
  const payload = {
    model: model || DEFAULT_CLAUDE_MODEL,
    max_tokens: Math.max(1, Number(maxTokens) || CLAUDE_MAX_TOKENS),
    messages: [{ role: 'user', content: body }],
  };
  const sys = String(system || '').trim();
  if (sys) payload.system = sys;

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), Math.max(1000, timeoutMs)) : null;
  const started = Date.now();
  const requestHeaders = {
    'content-type': 'application/json',
    'x-api-key': key,
    'anthropic-version': ANTHROPIC_VERSION,
    'anthropic-dangerous-direct-browser-access': 'true',
  };
  // v1.7.0 — Idempotency-Key는 릴레이를 거칠 때만 붙인다(브라우저 직접 호출의
  // CORS 허용 헤더 목록을 깨뜨리지 않기 위해).
  if (String(idempotencyKey || '').trim()) requestHeaders['Idempotency-Key'] = String(idempotencyKey).trim();

  let res;
  try {
    res = relayConfigured()
      ? await relayFetch({
          target: ANTHROPIC_ENDPOINT,
          headers: requestHeaders,
          body: JSON.stringify(payload),
          signal: controller ? controller.signal : undefined,
        })
      : await fetch(ANTHROPIC_ENDPOINT, {
          method: 'POST',
          headers: requestHeaders,
          body: JSON.stringify(payload),
          signal: controller ? controller.signal : undefined,
        });
  } catch (err) {
    if (timer) clearTimeout(timer);
    if (err && err.name === 'AbortError') {
      throw new ClaudeError(`시간 초과 — ${Math.round(timeoutMs / 1000)}초 안에 응답이 없었습니다. 다시 시도하세요.`, {
        code: 'TIMEOUT',
        retryable: true,
      });
    }
    if (err && err.relay) {
      throw new ClaudeError(err.message, { code: 'RELAY_NETWORK', retryable: true });
    }
    throw new ClaudeError(
      '네트워크 오류 — api.anthropic.com에 연결하지 못했습니다. 인터넷 연결·방화벽·광고 차단 확장을 확인하세요.',
      { code: 'NETWORK', retryable: true },
    );
  }
  if (timer) clearTimeout(timer);

  const rawText = await res.text().catch(() => '');
  let data = null;
  try {
    data = rawText ? JSON.parse(rawText) : null;
  } catch (err) {
    data = null;
  }

  if (!res.ok) {
    throw describeHttpError(res.status, data, rawText);
  }

  const blocks = (data && Array.isArray(data.content) ? data.content : []).filter(
    (b) => b && b.type === 'text' && typeof b.text === 'string',
  );
  const text = blocks
    .map((b) => b.text)
    .join('\n')
    .trim();
  if (!text) {
    throw new ClaudeError(
      '응답에 텍스트가 없습니다. 모델·max_tokens 설정을 확인하고 다시 시도하세요.',
      { code: 'EMPTY_RESPONSE', status: res.status, retryable: true },
    );
  }

  return {
    text,
    model: (data && data.model) || payload.model,
    stopReason: (data && data.stop_reason) || '',
    usage: (data && data.usage) || {},
    latencyMs: Date.now() - started,
  };
}

/**
 * Connection test: a real (tiny) API call — "Reply with OK".
 * @returns {Promise<{status:'CONNECTED'|'ERROR', model:string, latencyMs:number, message:string, code:string, status_code:number|null}>}
 */
export async function testClaudeConnection({ apiKey, model, timeoutMs = 30000 } = {}) {
  const started = Date.now();
  try {
    const out = await callClaude({
      apiKey,
      model: model || DEFAULT_CLAUDE_MODEL,
      prompt: 'Reply with OK',
      maxTokens: 32,
      timeoutMs,
    });
    return {
      status: 'CONNECTED',
      model: out.model,
      latencyMs: out.latencyMs,
      message: `연결됨 — ${out.model} 응답 "${snippet(out.text, 60)}"`,
      code: 'OK',
      status_code: 200,
    };
  } catch (err) {
    return {
      status: 'ERROR',
      model: model || DEFAULT_CLAUDE_MODEL,
      latencyMs: Date.now() - started,
      message: err && err.message ? err.message : '알 수 없는 오류',
      code: (err && err.code) || 'ERROR',
      status_code: (err && err.status) || null,
    };
  }
}

/** A short human line for a stored apiRun record. */
export function apiRunSummary(step) {
  const run = step && step.apiRun;
  if (!run) return '';
  const tokens = [
    run.inputTokens ? `in ${run.inputTokens}` : '',
    run.outputTokens ? `out ${run.outputTokens}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return [run.model, run.latencyMs ? `${(run.latencyMs / 1000).toFixed(1)}s` : '', tokens]
    .filter(Boolean)
    .join(' · ');
}

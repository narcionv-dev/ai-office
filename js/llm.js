/**
 * AI OFFICE — multi-provider LLM connectors
 * -----------------------------------------------------------------------------
 * One browser-side caller for the real APIs of:
 *   · Anthropic (Claude)            api.anthropic.com/v1/messages
 *   · Google Gemini                 generativelanguage.googleapis.com/v1beta
 *   · Groq                          api.groq.com/openai/v1/chat/completions
 *   · OpenRouter                    openrouter.ai/api/v1/chat/completions
 *   · OpenAI                        api.openai.com/v1/chat/completions
 *   · xAI (Grok)                    api.x.ai/v1/chat/completions
 *
 * Nothing is simulated: a failure carries the provider's real status and
 * message. Keys live only in sessionStorage (`ai_office_key_<memberId>`), never
 * in this file, localStorage or the backup JSON.
 *
 * Anthropic keeps its own adapter in claude.js (headers, CORS mode, error map);
 * this module dispatches to it and implements the others.
 */

import * as ANTHROPIC from './claude.js?v=1.3.0';

export const MAX_TOKENS = 4096;

/* ── Key slots (sessionStorage only) ─────────────────────────────────────── */

export const memberKeyName = ANTHROPIC.memberKeyName;
export const getMemberKey = ANTHROPIC.getMemberKey;
export const setMemberKey = ANTHROPIC.setMemberKey;
export const clearMemberKey = ANTHROPIC.clearMemberKey;

/* ── Providers ───────────────────────────────────────────────────────────── */

const M = (id, label) => ({ id, label });

export const PROVIDERS = [
  {
    id: 'anthropic',
    label: 'Anthropic (Claude)',
    short: 'Claude',
    host: 'api.anthropic.com',
    endpoint: 'https://api.anthropic.com/v1/messages',
    defaultModel: 'claude-sonnet-4-20250514',
    models: ANTHROPIC.CLAUDE_MODELS,
    keysUrl: 'https://console.anthropic.com/settings/keys',
    freeTier: false,
    note: '브라우저 직접 호출 — anthropic-dangerous-direct-browser-access 헤더를 보냅니다.',
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    short: 'Gemini',
    host: 'generativelanguage.googleapis.com',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    models: [
      M('gemini-2.5-flash', 'Gemini 2.5 Flash — 무료 티어, 기본'),
      M('gemini-2.5-flash-lite', 'Gemini 2.5 Flash Lite — 가장 빠름'),
      M('gemini-2.5-pro', 'Gemini 2.5 Pro — 깊은 추론'),
      M('gemini-2.0-flash', 'Gemini 2.0 Flash'),
    ],
    keysUrl: 'https://aistudio.google.com/apikey',
    freeTier: true,
    note: '모델별 generateContent 엔드포인트를 만들고 키는 x-goog-api-key 헤더로 보냅니다.',
  },
  {
    id: 'groq',
    label: 'Groq',
    short: 'Groq',
    host: 'api.groq.com',
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    defaultModel: 'openai/gpt-oss-120b',
    models: [
      M('openai/gpt-oss-120b', 'GPT-OSS 120B — 무료 티어'),
      M('llama-3.3-70b-versatile', 'Llama 3.3 70B — 무료 티어'),
      M('llama-3.1-8b-instant', 'Llama 3.1 8B Instant — 가장 빠름'),
    ],
    keysUrl: 'https://console.groq.com/keys',
    freeTier: true,
    note: 'OpenAI Chat Completions 호환 (Authorization: Bearer).',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    short: 'OpenRouter',
    host: 'openrouter.ai',
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    defaultModel: 'openrouter/free',
    models: [
      M('openrouter/free', 'OpenRouter Free — 무료 라우팅'),
      M('meta-llama/llama-3.3-70b-instruct:free', 'Llama 3.3 70B (:free)'),
      M('google/gemma-3-27b-it:free', 'Gemma 3 27B (:free)'),
      M('deepseek/deepseek-r1:free', 'DeepSeek R1 (:free)'),
    ],
    keysUrl: 'https://openrouter.ai/keys',
    freeTier: true,
    note: 'OpenAI 호환 + HTTP-Referer / X-Title: AI OFFICE 헤더.',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    short: 'OpenAI',
    host: 'api.openai.com',
    endpoint: 'https://api.openai.com/v1/chat/completions',
    defaultModel: 'gpt-4o-mini',
    models: [
      M('gpt-4o-mini', 'GPT-4o mini — 저렴/빠름, 기본'),
      M('gpt-4o', 'GPT-4o'),
      M('gpt-4.1-mini', 'GPT-4.1 mini'),
    ],
    keysUrl: 'https://platform.openai.com/api-keys',
    freeTier: false,
    note: 'OpenAI 호환. 브라우저에서 부르면 인증 오류 응답이 CORS 헤더 없이 올 수 있어, 실패 시 키를 먼저 확인하세요.',
  },
  {
    id: 'xai',
    label: 'xAI (Grok)',
    short: 'Grok',
    host: 'api.x.ai',
    endpoint: 'https://api.x.ai/v1/chat/completions',
    defaultModel: 'grok-3-mini',
    models: [
      M('grok-3-mini', 'Grok 3 mini — 기본'),
      M('grok-3', 'Grok 3'),
      M('grok-4', 'Grok 4'),
    ],
    keysUrl: 'https://console.x.ai',
    freeTier: false,
    note: 'xAI OpenAI 호환 엔드포인트 (Authorization: Bearer).',
  },
];

export const providerById = (id) => PROVIDERS.find((p) => p.id === id) || null;

function hostOf(endpoint) {
  try {
    return new URL(String(endpoint || '').trim()).hostname.toLowerCase();
  } catch (err) {
    return '';
  }
}

/** Which provider an endpoint belongs to (null when it is not a known API). */
export function providerForEndpoint(endpoint) {
  const host = hostOf(endpoint);
  if (!host) return null;
  return (
    PROVIDERS.find((p) => host === p.host || host.endsWith(`.${p.host}`)) || null
  );
}

/** True for a member connected through one of the supported APIs. */
export function isApiMember(member) {
  return Boolean(member) && member.connectionType === 'API' && Boolean(providerForEndpoint(member.endpoint));
}

export function providerOf(member) {
  return member ? providerForEndpoint(member.endpoint) : null;
}

export function providerLabel(member) {
  const p = providerOf(member);
  return p ? p.label : 'API';
}

export function providerShort(member) {
  const p = providerOf(member);
  return p ? p.short : 'API';
}

/* ── Models ──────────────────────────────────────────────────────────────── */

const MODEL_LABEL_MAP = {
  'claude sonnet 4': 'claude-sonnet-4-20250514',
  'claude 4 sonnet': 'claude-sonnet-4-20250514',
  'claude opus 4': 'claude-opus-4-20250514',
  'claude 3.5 haiku': 'claude-3-5-haiku-latest',
  'claude 3.5 sonnet': 'claude-3-5-sonnet-latest',
  'claude 3.7 sonnet': 'claude-3-7-sonnet-latest',
  'gemini 2.5 flash': 'gemini-2.5-flash',
  'gemini 2.5 pro': 'gemini-2.5-pro',
  'grok 3 mini': 'grok-3-mini',
};

export function modelOptions(member) {
  const p = providerOf(member);
  return p ? p.models : PROVIDERS.flatMap((x) => x.models.map((m) => ({ ...m, label: `${x.short} · ${m.label}` })));
}

export function defaultModelFor(member) {
  const p = providerOf(member);
  return p ? p.defaultModel : ANTHROPIC.DEFAULT_CLAUDE_MODEL;
}

export function resolveModel(member, override) {
  const raw = String((override || (member && member.model) || '')).trim();
  if (!raw) return defaultModelFor(member);
  return MODEL_LABEL_MAP[raw.toLowerCase()] || raw;
}

/* ── Errors ──────────────────────────────────────────────────────────────── */

export class LLMError extends Error {
  constructor(message, meta = {}) {
    super(message);
    this.name = 'LLMError';
    this.code = meta.code || 'API_ERROR';
    this.status = meta.status || null;
    this.type = meta.type || '';
    this.provider = meta.provider || '';
    this.requestId = meta.requestId || '';
    this.retryable = Boolean(meta.retryable);
  }
}

function snippet(text, max = 180) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

/** Pull {message, type, code} out of either provider error shape. */
function errorFields(data) {
  if (!data || typeof data !== 'object') return { message: '', type: '', code: '' };
  if (data.error && typeof data.error === 'object') {
    return {
      message: data.error.message || '',
      type: data.error.type || data.error.status || '',
      code: data.error.code || '',
    };
  }
  if (typeof data.error === 'string') return { message: data.error, type: '', code: data.code || '' };
  return { message: data.message || '', type: data.type || data.status || '', code: data.code || '' };
}

export function describeError(provider, status, data, rawText = '') {
  const label = (provider && provider.label) || 'API';
  const fields = errorFields(data);
  const tail = fields.message ? ` (${snippet(fields.message)})` : rawText ? ` (${snippet(rawText)})` : '';
  const meta = {
    status,
    provider: (provider && provider.id) || '',
    type: fields.type,
    requestId: (data && data.request_id) || '',
  };

  if (status === 401) {
    return new LLMError(`인증 오류(401) — ${label} API 키가 유효하지 않거나 만료됐습니다.${tail} 설정에서 키를 다시 넣으세요.`, {
      ...meta,
      code: 'AUTH',
    });
  }
  if (status === 403) {
    return new LLMError(`권한 오류(403) — 이 키로 ${label} API를 호출할 수 없습니다.${tail}`, {
      ...meta,
      code: 'FORBIDDEN',
    });
  }
  if (status === 429) {
    return new LLMError(
      `크레딧·한도 오류(429) — ${label} 크레딧이 부족하거나 요청 한도를 넘었습니다.${tail} 사용량·잔액을 확인하세요.`,
      { ...meta, code: 'RATE_LIMIT', retryable: true },
    );
  }
  // Gemini and xAI report an invalid key as 400, not 401 — say what it is.
  const keyIssue = /api[ _-]?key|unauthenticated|authentication|incorrect api key/i.test(fields.message || '');
  if ((status === 400 || status === 422) && keyIssue) {
    return new LLMError(`인증 오류(${status}) — ${label} API 키가 올바르지 않습니다.${tail} 설정에서 키를 다시 넣으세요.`, {
      ...meta,
      code: 'AUTH',
    });
  }
  if (status === 400 || status === 422) {
    return new LLMError(`요청 오류(${status}) — 모델 ID·토큰 한도·메시지 형식을 확인하세요.${tail}`, {
      ...meta,
      code: 'BAD_REQUEST',
    });
  }
  if (status === 404) {
    return new LLMError(`없는 모델 또는 엔드포인트(404) — 모델 ID를 확인하세요.${tail}`, {
      ...meta,
      code: 'NOT_FOUND',
    });
  }
  if (status === 413) {
    return new LLMError(`요청이 너무 큽니다(413).${tail} 단계 결과·요구사항 길이를 줄여 보세요.`, {
      ...meta,
      code: 'TOO_LARGE',
    });
  }
  if (status === 502 || status === 503 || status === 529) {
    return new LLMError(`${label} 서버가 혼잡합니다(${status}).${tail} 잠시 후 다시 시도하세요.`, {
      ...meta,
      code: 'OVERLOADED',
      retryable: true,
    });
  }
  if (status >= 500) {
    return new LLMError(`${label} 서버 오류(${status}).${tail} 잠시 후 다시 시도하세요.`, {
      ...meta,
      code: 'SERVER',
      retryable: true,
    });
  }
  return new LLMError(`${label} API 오류(${status}).${tail}`, { ...meta, code: 'HTTP' });
}

/* ── HTTP core ───────────────────────────────────────────────────────────── */

async function postJson(url, headers, payload, { provider, timeoutMs = 120000 } = {}) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), Math.max(1000, timeoutMs)) : null;
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers,
      body: typeof payload === 'string' ? payload : JSON.stringify(payload),
      signal: controller ? controller.signal : undefined,
    });
  } catch (err) {
    if (timer) clearTimeout(timer);
    if (err && err.name === 'AbortError') {
      throw new LLMError(`시간 초과 — ${Math.round(timeoutMs / 1000)}초 안에 응답이 없었습니다. 다시 시도하세요.`, {
        code: 'TIMEOUT',
        provider: provider && provider.id,
        retryable: true,
      });
    }
    const corsHint =
      provider && provider.id === 'openai'
        ? ' OpenAI는 키가 틀렸을 때 CORS 헤더 없이 401을 돌려주므로 브라우저가 내용을 읽지 못합니다. 키가 맞는지 먼저 확인하세요.'
        : ' 인터넷 연결·방화벽·광고 차단 확장을 확인하고, 이 API가 브라우저 호출(CORS)을 허용하는지도 확인하세요.';
    throw new LLMError(`네트워크 오류 또는 CORS 차단 — ${(provider && provider.label) || 'API'}에 연결하지 못했습니다.${corsHint}`, {
      code: 'NETWORK',
      provider: provider && provider.id,
      retryable: true,
    });
  }
  if (timer) clearTimeout(timer);

  const rawText = await res.text().catch(() => '');
  let data = null;
  try {
    data = rawText ? JSON.parse(rawText) : null;
  } catch (err) {
    data = null;
  }
  if (!res.ok) throw describeError(provider, res.status, data, rawText);
  return data || {};
}

function joinTexts(parts) {
  return (parts || [])
    .filter((p) => p && typeof p.text === 'string' && p.text.trim())
    .map((p) => p.text)
    .join('\n')
    .trim();
}

/* ── Adapters ────────────────────────────────────────────────────────────── */

function geminiUrl(endpoint, model) {
  let base = String(endpoint || '').trim().replace(/\/+$/, '');
  const withModel = base.match(/^(.*\/models)\/[^/]+:generateContent$/);
  if (withModel) base = withModel[1];
  if (/\/models$/.test(base)) return `${base}/${encodeURIComponent(model)}:generateContent`;
  if (/\/v1(?:beta|alpha)?$/.test(base)) return `${base}/models/${encodeURIComponent(model)}:generateContent`;
  if (/^https?:\/\/[^/]+$/.test(base)) return `${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  return `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
}

async function callGemini({ provider, endpoint, apiKey, model, prompt, system, maxTokens, timeoutMs }) {
  const url = geminiUrl(endpoint || provider.endpoint, model);
  const payload = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { maxOutputTokens: Math.max(1, Number(maxTokens) || MAX_TOKENS) },
  };
  const sys = String(system || '').trim();
  if (sys) payload.systemInstruction = { parts: [{ text: sys }] };

  const data = await postJson(
    url,
    { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
    payload,
    { provider, timeoutMs },
  );

  const candidate = (data.candidates || [])[0] || null;
  const text = joinTexts(candidate && candidate.content && candidate.content.parts);
  if (!text) {
    const block = data.promptFeedback && data.promptFeedback.blockReason;
    if (block) throw new LLMError(`Gemini가 안전 정책으로 응답을 차단했습니다 (${block}).`, { code: 'BLOCKED', provider: provider.id });
    const finish = candidate && candidate.finishReason;
    throw new LLMError(
      `Gemini 응답에 텍스트가 없습니다${finish ? ` (finishReason: ${finish})` : ''}. 모델·maxOutputTokens를 확인하세요.`,
      { code: 'EMPTY_RESPONSE', provider: provider.id, retryable: true },
    );
  }
  const usage = data.usageMetadata || {};
  return {
    text,
    model: model,
    provider: provider.id,
    stopReason: (candidate && candidate.finishReason) || '',
    usage: {
      inputTokens: usage.promptTokenCount || 0,
      outputTokens: usage.candidatesTokenCount || 0,
    },
  };
}

async function callOpenAICompatible({ provider, endpoint, apiKey, model, prompt, system, maxTokens, timeoutMs }) {
  const headers = {
    'content-type': 'application/json',
    authorization: `Bearer ${apiKey}`,
  };
  if (provider.id === 'openrouter') {
    if (typeof location !== 'undefined' && /^https?:$/.test(location.protocol)) headers['HTTP-Referer'] = location.origin;
    headers['X-Title'] = 'AI OFFICE';
  }
  const messages = [];
  const sys = String(system || '').trim();
  if (sys) messages.push({ role: 'system', content: sys });
  messages.push({ role: 'user', content: prompt });

  const data = await postJson(
    String(endpoint || provider.endpoint).trim(),
    headers,
    {
      model,
      max_tokens: Math.max(1, Number(maxTokens) || MAX_TOKENS),
      messages,
    },
    { provider, timeoutMs },
  );

  const choice = (data.choices || [])[0] || null;
  const msg = (choice && choice.message) || {};
  const text =
    typeof msg.content === 'string'
      ? msg.content.trim()
      : Array.isArray(msg.content)
        ? joinTexts(msg.content.map((c) => ({ text: c && (c.text || '') })))
        : '';
  if (!text) {
    const refusal = msg.refusal || (choice && choice.finish_reason === 'content_filter' ? 'content_filter' : '');
    throw new LLMError(
      `${provider.label} 응답에 텍스트가 없습니다${refusal ? ` (${snippet(refusal, 80)})` : ''}. 모델·max_tokens를 확인하세요.`,
      { code: 'EMPTY_RESPONSE', provider: provider.id, retryable: true },
    );
  }
  const usage = data.usage || {};
  return {
    text,
    model: data.model || model,
    provider: provider.id,
    stopReason: (choice && choice.finish_reason) || '',
    usage: {
      inputTokens: usage.prompt_tokens || 0,
      outputTokens: usage.completion_tokens || 0,
    },
  };
}

/* ── The public call ─────────────────────────────────────────────────────── */

/**
 * POST a prompt to the provider that owns `endpoint` (or the one given).
 * @returns {Promise<{text:string, model:string, provider:string, stopReason:string,
 *                    usage:{inputTokens:number, outputTokens:number}, latencyMs:number}>}
 * @throws {LLMError} with the provider's real status and message.
 */
export async function callLLM({
  provider,
  endpoint,
  apiKey,
  model,
  prompt,
  system = '',
  maxTokens = MAX_TOKENS,
  timeoutMs = 120000,
} = {}) {
  const p = provider || providerForEndpoint(endpoint);
  if (!p) {
    throw new LLMError('지원하지 않는 엔드포인트입니다. Anthropic·Gemini·Groq·OpenRouter·OpenAI·xAI 엔드포인트를 넣어 주세요.', {
      code: 'UNKNOWN_PROVIDER',
    });
  }
  const key = String(apiKey || '').trim();
  if (!key) {
    throw new LLMError(`${p.label} API 키가 없습니다. 설정에서 키를 먼저 넣어 주세요.`, { code: 'NO_KEY', provider: p.id });
  }
  const body = String(prompt || '').trim();
  if (!body) throw new LLMError('보낼 프롬프트가 비어 있습니다.', { code: 'EMPTY_PROMPT', provider: p.id });
  const chosen = model || p.defaultModel;
  const started = Date.now();

  if (p.id === 'anthropic') {
    const out = await ANTHROPIC.callClaude({
      apiKey: key,
      model: chosen,
      prompt: body,
      system,
      maxTokens,
      timeoutMs,
    });
    return {
      text: out.text,
      model: out.model,
      provider: p.id,
      stopReason: out.stopReason,
      usage: {
        inputTokens: (out.usage && out.usage.input_tokens) || 0,
        outputTokens: (out.usage && out.usage.output_tokens) || 0,
      },
      latencyMs: out.latencyMs,
    };
  }

  const raw =
    p.id === 'gemini'
      ? await callGemini({ provider: p, endpoint, apiKey: key, model: chosen, prompt: body, system, maxTokens, timeoutMs })
      : await callOpenAICompatible({ provider: p, endpoint, apiKey: key, model: chosen, prompt: body, system, maxTokens, timeoutMs });

  return { ...raw, latencyMs: Date.now() - started };
}

/**
 * Connection test — a real (tiny) call: "Reply with OK".
 * @returns {Promise<{status:'CONNECTED'|'ERROR', provider:string, providerLabel:string,
 *                    model:string, latencyMs:number, message:string, code:string, status_code:number|null}>}
 */
export async function testLLMConnection({ member, provider, endpoint, apiKey, model, timeoutMs = 30000 } = {}) {
  const p = provider || (member && providerOf(member)) || providerForEndpoint(endpoint);
  const label = p ? p.label : 'API';
  const chosen = model || (member && resolveModel(member)) || (p && p.defaultModel) || '';
  const started = Date.now();
  try {
    const out = await callLLM({
      provider: p,
      endpoint: endpoint || (member && member.endpoint),
      apiKey,
      model: chosen,
      prompt: 'Reply with OK',
      maxTokens: 32,
      timeoutMs,
    });
    return {
      status: 'CONNECTED',
      provider: out.provider,
      providerLabel: label,
      model: out.model,
      latencyMs: out.latencyMs,
      message: `${label} 연결됨 — ${out.model} 응답 "${snippet(out.text, 60)}"`,
      code: 'OK',
      status_code: 200,
    };
  } catch (err) {
    return {
      status: 'ERROR',
      provider: p ? p.id : '',
      providerLabel: label,
      model: chosen,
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
  return [run.providerLabel || run.provider || '', run.model, run.latencyMs ? `${(run.latencyMs / 1000).toFixed(1)}s` : '', tokens]
    .filter(Boolean)
    .join(' · ');
}

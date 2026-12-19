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
 *   · Z.ai (GLM Flash)              api.z.ai/api/paas/v4/chat/completions
 *   · Cohere (Trial)                api.cohere.com/v2/chat
 *
 * Nothing is simulated: a failure carries the provider's real status and
 * message. Keys live only in sessionStorage (`ai_office_key_<memberId>`), never
 * in this file, localStorage or the backup JSON.
 *
 * Anthropic keeps its own adapter in claude.js (headers, CORS mode, error map);
 * this module dispatches to it and implements the others.
 */

import * as ANTHROPIC from './claude.js?v=1.11.0';
import { relayConfigured, relayFetch, getRelayConfig } from './relay.js?v=1.11.0';
import { LOCAL_BRIDGES, localBridgeOfEndpoint, isLoopbackEndpoint } from './data.js?v=1.11.0';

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
    cors: 'ok',
    note: '모델별 generateContent 엔드포인트를 만들고 키는 x-goog-api-key 헤더로 보냅니다. 무료 티어(gemini-2.5-flash·flash-lite) 사용 가능 — 한도를 넘기면 429.',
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
    cors: 'ok',
    note: 'OpenAI Chat Completions 호환 (Authorization: Bearer). 무료 티어 — gpt-oss-120b·llama-3.3-70b, 분당 토큰 한도가 있습니다.',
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
    cors: 'ok',
    note: 'OpenAI 호환 + HTTP-Referer / X-Title: AI OFFICE 헤더. `:free` 모델은 카드 없이 무료지만 공용 대기열이라 429가 잦습니다.',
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
  {
    id: 'zai',
    label: 'Z.ai (GLM Flash)',
    short: 'Z.ai',
    host: 'api.z.ai',
    endpoint: 'https://api.z.ai/api/paas/v4/chat/completions',
    defaultModel: 'glm-4.7-flash',
    models: [
      M('glm-4.7-flash', 'GLM-4.7 Flash — 무료, 기본'),
      M('glm-4.5-flash', 'GLM-4.5 Flash — 무료'),
      M('glm-4.6v-flash', 'GLM-4.6V Flash — 무료, 이미지 입력'),
    ],
    keysUrl: 'https://z.ai/manage-apikey/apikey-list',
    freeTier: true,
    cors: 'ok',
    note: 'OpenAI 호환(Bearer). Flash 3종만 무료입니다. 브라우저 CORS는 HTTP/2에서 통과하며(2026-12-14 Chromium 측정), HTTP/1.1로 강제하는 프록시·방화벽에서는 preflight가 막힙니다.',
  },
  {
    id: 'cohere',
    label: 'Cohere (Trial)',
    short: 'Cohere',
    host: 'api.cohere.com',
    endpoint: 'https://api.cohere.com/v2/chat',
    defaultModel: 'command-a-03-2025',
    models: [
      M('command-a-03-2025', 'Command A — Trial 무료, 기본'),
      M('command-a-plus-05-2026', 'Command A+ — Trial 무료'),
      M('command-r-plus-08-2024', 'Command R+ (08-2024)'),
      M('command-r7b-12-2024', 'Command R7B — 가장 작음'),
    ],
    keysUrl: 'https://dashboard.cohere.com/api-keys',
    freeTier: true,
    cors: 'ok',
    note: 'Cohere v2 Chat(Bearer). Trial 키는 카드 없이 무료 — 20회/분·월 1,000회. 요청 본문이 OpenAI 형식이 아니어서 이 앱이 v2 형식으로 바꿔 보냅니다.',
  },
];

/**
 * Free APIs that a static browser app cannot call directly (measured 2026-12-14).
 * They are shown as guidance cards instead of buttons that would always fail.
 */
export const CONSTRAINED_PROVIDERS = [
  {
    id: 'nvidia',
    label: 'NVIDIA NIM',
    short: 'NVIDIA',
    host: 'integrate.api.nvidia.com',
    endpoint: 'https://integrate.api.nvidia.com/v1/chat/completions',
    models: ['nvidia/nemotron-3.5-lightning-30b-a3b', 'nvidia/nemotron-3-ultra-550b-a55b', 'google/gemma-3-12b-it'],
    keysUrl: 'https://build.nvidia.com',
    freeInfo: 'build.nvidia.com 무료 크레딧(NIM)',
    cors: 'blocked',
    reason:
      '2026-12-14 확인: POST preflight 응답에 Access-Control-Allow-Origin이 없어 브라우저 fetch가 차단됩니다. /v1/models는 키 없이 읽히지만 chat 호출은 막힙니다.',
    proxy: '서버·Cloudflare Worker 프록시를 두고 그 주소를 Endpoint로 넣으면 연결할 수 있습니다.',
  },
  {
    id: 'hasa',
    label: 'HASA Open AI Service Hub (경북IT융합산업기술원)',
    short: 'HASA',
    host: 'open.hasa.re.kr',
    endpoint: 'https://open.hasa.re.kr/v1/chat/completions',
    models: ['qwen3-coder', 'llama-3.3-70b', 'exaone-4.0-32b'],
    keysUrl: 'https://open.hasa.re.kr/account/dev-keys',
    freeInfo: '무료 개발키 sk-dev-* · RPM 10 · 동시 1 · 일 토큰 2천만 · 일 성공 300건',
    cors: 'blocked',
    reason:
      '2026-12-14 확인: OPTIONS /v1/chat/completions가 405(Allow: POST)이고 응답에 CORS 헤더가 없습니다. 포털 로그인·키는 되지만 브라우저 직접 호출은 불가합니다.',
    proxy: '프록시를 두면 OpenAI 호환(/v1) 그대로 연결할 수 있습니다.',
  },
  {
    id: 'cloudflare',
    label: 'Cloudflare Workers AI',
    short: 'Cloudflare',
    host: 'api.cloudflare.com',
    endpoint: 'https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/run/@cf/meta/llama-3.1-8b-instruct',
    models: ['@cf/meta/llama-3.1-8b-instruct', '@cf/qwen/qwen2.5-coder-32b-instruct'],
    keysUrl: 'https://dash.cloudflare.com/profile/api-tokens',
    freeInfo: '계정별 무료 neurons 한도(요금제 문서 기준)',
    cors: 'blocked',
    reason:
      '2026-12-14 확인: 브라우저 preflight가 차단됩니다. 게다가 주소에 계정 ID가 들어가고 모델마다 경로가 달라, 정적 앱에서는 프록시 없이 쓸 수 없습니다.',
    proxy: 'Worker에서 /accounts/{id}/ai/run 을 감싸면 됩니다.',
  },
  {
    id: 'sambanova',
    label: 'SambaNova Cloud',
    short: 'SambaNova',
    host: 'api.sambanova.ai',
    endpoint: 'https://api.sambanova.ai/v1/chat/completions',
    models: ['Meta-Llama-3.3-70B-Instruct', 'gpt-oss-120b'],
    keysUrl: 'https://cloud.sambanova.ai/plans',
    freeInfo: '무료 크레딧 없음 — 결제 수단·크레딧 등록 전 첫 호출부터 402',
    cors: 'blocked',
    reason:
      '2026-12-14 확인: 브라우저 CORS 차단. 또 무료 플랜도 결제 수단·크레딧을 넣기 전에는 모든 chat 호출이 402 PAYMENT_METHOD_REQUIRED로 실패합니다.',
    proxy: '프록시 + 유료 크레딧이 필요합니다. 무료 대안은 Groq·Gemini·OpenRouter입니다.',
  },
];

export const constrainedById = (id) => CONSTRAINED_PROVIDERS.find((p) => p.id === id) || null;

/**
 * A CORS-blocked provider shaped like a normal PROVIDER, so a member whose
 * endpoint is one of these hosts can be shown honestly and called once a
 * Cloudflare Worker relay is configured (relayOnly: true).
 */
export function relayProvider(constrained) {
  if (!constrained) return null;
  if (relayProvider._cache[constrained.id]) return relayProvider._cache[constrained.id];
  const p = {
    id: constrained.id,
    label: constrained.label,
    short: constrained.short,
    host: constrained.host,
    endpoint: constrained.endpoint,
    defaultModel: constrained.models[0],
    models: constrained.models.map((id) => ({ id, label: id })),
    keysUrl: constrained.keysUrl,
    freeTier: true,
    cors: 'blocked',
    relayOnly: true,
    reason: constrained.reason,
    proxy: constrained.proxy,
    note: `${constrained.reason} ${constrained.proxy}`,
  };
  relayProvider._cache[constrained.id] = p;
  return p;
}
relayProvider._cache = {};

/** True when this provider can only be reached through the user's Worker relay. */
export const isRelayOnly = (provider) => Boolean(provider && provider.relayOnly);

/** Preferred order when a free tier runs out (429) and the run falls back. */
export const FALLBACK_ORDER = ['gemini', 'groq', 'openrouter', 'zai', 'cohere'];

export const providerById = (id) => PROVIDERS.find((p) => p.id === id) || null;

/* ── Local AI bridges (v1.7.0) ───────────────────────────────────────────── */

/**
 * Picklimation(127.0.0.1:8085) · Modutomation(127.0.0.1:8790) 같은
 * 내 PC의 OpenAI 호환 브리지, 그리고 커스텀 로컬 엔드포인트를 일반
 * 프로바이더와 같은 모양으로 다룬다.
 *
 * 모델 ID는 브리지마다 달라 이 앱이 알 수 없으므로 비워 둔다(NULL을 만들지 않음).
 * 비어 있으면 callLLM이 NO_MODEL로 알려 주고 결과를 만들지 않는다.
 */
export function localProviderFor(endpoint) {
  if (!isLoopbackEndpoint(endpoint)) return null;
  const bridge = localBridgeOfEndpoint(endpoint);
  const id = bridge ? bridge.id : 'local-bridge';
  if (localProviderFor._cache[id]) return localProviderFor._cache[id];
  let host = '127.0.0.1';
  let port = '';
  try {
    const url = new URL(String(endpoint).trim());
    host = url.hostname;
    port = url.port;
  } catch (err) {
    /* endpoint는 이미 isLoopbackEndpoint로 확인됨 */
  }
  const p = bridge
    ? {
        id: bridge.id,
        label: bridge.label,
        short: bridge.provider,
        host: bridge.host,
        endpoint: bridge.endpoint,
        defaultModel: '',
        models: [],
        keysUrl: '',
        freeTier: true,
        cors: 'local',
        localBridge: true,
        bridgeId: bridge.id,
        keyName: bridge.keyName,
        note: bridge.note,
      }
    : {
        id: 'local-bridge',
        label: '로컬 브리지 (커스텀 OpenAI 호환)',
        short: '로컬',
        host,
        endpoint: String(endpoint || '').trim(),
        defaultModel: '',
        models: [],
        keysUrl: '',
        freeTier: true,
        cors: 'local',
        localBridge: true,
        bridgeId: 'custom',
        keyName: '',
        note: `${host}${port ? `:${port}` : ''} · 브리지가 요구하는 키와 모델 ID를 직접 넣습니다.`,
      };
  localProviderFor._cache[id] = p;
  return p;
}
localProviderFor._cache = {};

export const isLocalProvider = (p) => Boolean(p && p.localBridge);

/**
 * LobeHub·Picklimation·Modutomation처럼 다른 Pickle 비서가 띄워 둔 로컬 브리지의
 * 실제 제약. 이 앱은 이것을 우회하지 않고 화면에 그대로 적는다.
 * @returns {{level:'ok'|'warn', title:string, detail:string, options:string[]}}
 */
export function localBridgeRisk() {
  const proto = typeof location !== 'undefined' ? location.protocol : '';
  const host = typeof location !== 'undefined' ? String(location.hostname || '') : '';
  const loopbackHost = /^(localhost|127\.0\.0\.1|\[::1\]|::1)$/.test(host);
  const options = [
    '이 앱을 내 PC에서 실행하면 같은 PC의 브리지를 그대로 부를 수 있습니다 — 저장소 폴더에서 `python3 -m http.server 8080` → http://localhost:8080 (같은 LAN이면 http://<PC IP>:8080).',
    '브리지를 HTTPS 터널로 노출하고(예: Cloudflare Tunnel · ngrok) 그 https 주소를 이 멤버의 Endpoint에 넣습니다. 터널 주소는 외부에 열리므로 접근 제어를 함께 거세요.',
    '브리지가 CORS·Private Network Access 응답 헤더(Access-Control-Allow-Origin, Access-Control-Allow-Private-Network: true)를 보내도록 설정하면 HTTPS 페이지에서도 호출될 수 있습니다 — 브리지 설정은 사용자 몫입니다.',
  ];
  if (loopbackHost || proto === 'file:') {
    return {
      level: 'ok',
      title: '로컬 페이지에서 실행 중 — 로컬 브리지를 부를 수 있는 환경입니다',
      detail: '이 페이지와 브리지가 같은 PC에 있습니다. 브리지가 실행 중이고 모델 ID·키가 맞으면 [▶ API 실행]이 실제로 호출합니다.',
      options,
    };
  }
  return {
    level: 'warn',
    title: `이 페이지는 ${proto === 'https:' ? 'HTTPS' : '외부'} 주소입니다 — 로컬 브리지 호출이 차단될 수 있습니다`,
    detail:
      '브라우저 보안상 HTTPS 페이지(예: https://narcionv-dev.github.io/ai-office/)에서 http://127.0.0.1 로 보내는 요청은 혼합 콘텐츠·Private Network Access로 막힐 수 있습니다(CORS 차단). 이 앱은 그것을 우회하지 않습니다 — 호출이 막히면 실제 네트워크 오류로 표시됩니다.',
    options,
  };
}

/**
 * Idempotency-Key를 HTTP 헤더로 보내도 안전한 경로인가.
 * 공개 프로바이더의 CORS 허용 목록에 없는 헤더를 붙이면 preflight가 실패해
 * 호출 자체가 막히므로, 릴레이(서버 홉)·로컬 브리지에만 기본으로 보낸다.
 */
export function idempotencyHeaderAllowed(provider, endpoint) {
  if (relayConfigured()) return true;
  if (isLocalProvider(provider)) return true;
  if (isLoopbackEndpoint(endpoint)) return true;
  return false;
}

function hostOf(endpoint) {
  try {
    return new URL(String(endpoint || '').trim()).hostname.toLowerCase();
  } catch (err) {
    return '';
  }
}

/** Which provider an endpoint belongs to (null when it is not a known API). */
export function providerForEndpoint(endpoint) {
  // 로컬 브리지(127.0.0.1 · localhost)는 포트로 구분하므로 host 비교보다 먼저 본다.
  const local = localProviderFor(endpoint);
  if (local) return local;
  const host = hostOf(endpoint);
  if (!host) return null;
  const direct = PROVIDERS.find((p) => host === p.host || host.endsWith(`.${p.host}`));
  if (direct) return direct;
  const constrained = CONSTRAINED_PROVIDERS.find((p) => host === p.host || host.endsWith(`.${p.host}`));
  return constrained ? relayProvider(constrained) : null;
}

/** True for a member connected through one of the supported APIs. */
export function isApiMember(member) {
  if (!member || member.connectionType !== 'API') return false;
  const p = providerForEndpoint(member.endpoint);
  if (!p) return false;
  // CORS-blocked providers (NVIDIA NIM · HASA · Cloudflare Workers AI · SambaNova)
  // only become callable once the user's Worker relay is configured — until then
  // they stay non-API so no broken call button appears (v1.4 contract kept).
  if (p.relayOnly && !relayConfigured()) return false;
  return true;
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
  if (status === 402) {
    return new LLMError(
      `결제 필요(402) — ${label} 계정에 API 사용량·크레딧이 없어 호출이 막혔습니다.${tail} 무료 키를 받아도 Mistral 무료(Free) 모드는 API 사용량이 0(코드 2314)이고, SambaNova는 결제 수단·크레딧을 넣기 전 모든 호출이 402(PAYMENT_METHOD_REQUIRED)입니다. 카드 등록 없이 쓰려면 Gemini·Groq·OpenRouter·Z.ai·Cohere로 바꾸세요.`,
      { ...meta, code: 'PAYMENT' },
    );
  }
  if (status === 403) {
    return new LLMError(`권한 오류(403) — 이 키로 ${label} API를 호출할 수 없습니다.${tail}`, {
      ...meta,
      code: 'FORBIDDEN',
    });
  }
  if (status === 429) {
    return new LLMError(
      `요청 한도 초과(429) — ${label} 무료 티어 한도에 닿았습니다.${tail} 잠시 뒤 다시 시도하거나, 팀의 다른 무료 API로 자동 폴백하세요(설정에서 끌 수 있음).`,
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
  const relayed = relayConfigured();
  try {
    res = relayed
      ? await relayFetch({
          target: url,
          headers,
          body: typeof payload === 'string' ? payload : JSON.stringify(payload),
          signal: controller ? controller.signal : undefined,
        })
      : await fetch(url, {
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
    if (err && err.relay) {
      throw new LLMError(err.message, { code: 'RELAY_NETWORK', provider: provider && provider.id, retryable: true });
    }
    const corsHint =
      provider && provider.localBridge
        ? ' 로컬 브리지가 실행 중인지(주소·포트), 이 페이지에서 http://127.0.0.1 호출이 허용되는지(HTTPS 페이지는 혼합 콘텐츠·Private Network Access로 막힐 수 있음) 확인하세요. 로컬 실행(http://localhost) 또는 HTTPS 터널로 해결됩니다.'
        : provider && provider.id === 'openai'
        ? ' OpenAI는 키가 틀렸을 때 CORS 헤더 없이 401을 돌려주므로 브라우저가 내용을 읽지 못합니다. 키가 맞는지 먼저 확인하세요.'
        : provider && provider.id === 'zai'
          ? ' Z.ai는 HTTP/2에서만 CORS preflight를 통과합니다. HTTP/1.1을 강제하는 프록시·보안 프로그램을 끄고 다시 시도하세요.'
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
  if (!res.ok) {
    // The Worker's own answers (passcode / allowlist) are not provider errors.
    if (relayed && data && typeof data.error === 'string' && /passcode|TEAM_PASSCODE|target host not allowed|invalid JSON envelope/i.test(data.error)) {
      throw new LLMError(
        `릴레이 워커 오류 — ${snippet(data.error, 120)}. 설정의 팀 패스코드가 Worker의 TEAM_PASSCODE와 같은지, 대상 호스트가 Worker 허용 목록에 있는지 확인하세요.`,
        { code: 'RELAY_AUTH', provider: provider && provider.id, status: res.status },
      );
    }
    throw describeError(provider, res.status, data, rawText);
  }
  return data || {};
}

function joinTexts(parts) {
  return (parts || [])
    .filter((p) => p && typeof p.text === 'string' && p.text.trim())
    .map((p) => p.text)
    .join('\n')
    .trim();
}

/**
 * 중복 실행 방지 키를 헤더에 넣는다 — 보내도 안전한 경로일 때만.
 * (공개 프로바이더의 CORS 허용 목록에 없는 헤더는 preflight를 깨뜨린다)
 */
function withIdempotency(headers, idempotencyKey, sendIdemHeader) {
  const key = String(idempotencyKey || '').trim();
  if (!key || !sendIdemHeader) return headers;
  return { ...headers, 'Idempotency-Key': key };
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

async function callGemini({ provider, endpoint, apiKey, model, prompt, system, maxTokens, timeoutMs, idempotencyKey, sendIdemHeader }) {
  const url = geminiUrl(endpoint || provider.endpoint, model);
  const payload = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { maxOutputTokens: Math.max(1, Number(maxTokens) || MAX_TOKENS) },
  };
  const sys = String(system || '').trim();
  if (sys) payload.systemInstruction = { parts: [{ text: sys }] };

  const data = await postJson(
    url,
    withIdempotency({ 'content-type': 'application/json', 'x-goog-api-key': apiKey }, idempotencyKey, sendIdemHeader),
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

async function callOpenAICompatible({ provider, endpoint, apiKey, model, prompt, system, maxTokens, timeoutMs, idempotencyKey, sendIdemHeader }) {
  const headers = withIdempotency(
    {
      'content-type': 'application/json',
      authorization: `Bearer ${apiKey}`,
    },
    idempotencyKey,
    sendIdemHeader,
  );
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
  // Cloudflare Workers AI answers { result: { response } } rather than OpenAI's
  // { choices: [...] }, so the same adapter reads that shape too (relay path).
  const alt =
    data && data.result && typeof data.result.response === 'string'
      ? data.result.response
      : data && data.result && typeof data.result.text === 'string'
        ? data.result.text
        : '';
  const text =
    (typeof msg.content === 'string'
      ? msg.content.trim()
      : Array.isArray(msg.content)
        ? joinTexts(msg.content.map((c) => ({ text: c && (c.text || '') })))
        : '') || alt.trim();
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
 * Cohere v2 Chat is not OpenAI-shaped: messages in, `message.content[].text` out.
 * Trial keys are free (20 req/min, 1,000 calls/month) and the API answers
 * browser CORS for `Authorization` + `Content-Type` only, so no extra headers.
 */
async function callCohere({ provider, endpoint, apiKey, model, prompt, system, maxTokens, timeoutMs, idempotencyKey, sendIdemHeader }) {
  const messages = [];
  const sys = String(system || '').trim();
  if (sys) messages.push({ role: 'system', content: sys });
  messages.push({ role: 'user', content: prompt });

  const data = await postJson(
    String(endpoint || provider.endpoint).trim(),
    withIdempotency({ 'content-type': 'application/json', authorization: `Bearer ${apiKey}` }, idempotencyKey, sendIdemHeader),
    {
      model,
      messages,
      max_tokens: Math.max(1, Number(maxTokens) || MAX_TOKENS),
      stream: false,
    },
    { provider, timeoutMs },
  );

  const parts = (data.message && data.message.content) || [];
  const text = (Array.isArray(parts) ? parts : [])
    .filter((c) => c && typeof c.text === 'string' && c.text.trim())
    .map((c) => c.text)
    .join('\n')
    .trim();
  if (!text) {
    throw new LLMError(
      `${provider.label} 응답에 텍스트가 없습니다${data.finish_reason ? ` (finish_reason: ${data.finish_reason})` : ''}. 모델·max_tokens를 확인하세요.`,
      { code: 'EMPTY_RESPONSE', provider: provider.id, retryable: true },
    );
  }
  const usage = data.usage || {};
  const tokens = usage.tokens || usage.billed_units || {};
  return {
    text,
    model: data.model || model,
    provider: provider.id,
    stopReason: data.finish_reason || '',
    usage: {
      inputTokens: tokens.input_tokens || 0,
      outputTokens: tokens.output_tokens || 0,
    },
  };
}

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
  idempotencyKey = '',
  forceIdempotencyHeader = false,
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
  if (p.relayOnly && !relayConfigured()) {
    throw new LLMError(
      `${p.label}은(는) 브라우저에서 직접 호출하면 CORS로 막힙니다. ${p.reason || ''} 설정 → 무료 릴레이(Cloudflare Workers)에 Worker URL과 팀 패스코드를 넣으면 이 호출이 릴레이를 거쳐 나갑니다.`,
      { code: 'RELAY_REQUIRED', provider: p.id },
    );
  }
  const body = String(prompt || '').trim();
  if (!body) throw new LLMError('보낼 프롬프트가 비어 있습니다.', { code: 'EMPTY_PROMPT', provider: p.id });
  const chosen = model || p.defaultModel;
  // 로컬 브리지의 모델 ID는 브리지마다 달라 이 앱이 만들지 않는다.
  if (isLocalProvider(p) && !String(chosen || '').trim()) {
    throw new LLMError(
      `${p.label}의 모델 ID가 비어 있습니다. 브리지의 /v1/models 응답이나 브리지 설정에서 모델 ID를 확인해 설정 → 멤버 모델에 넣어 주세요. (추측한 모델명을 대신 보내지 않았습니다) ${p.note || ''}`,
      { code: 'NO_MODEL', provider: p.id },
    );
  }
  const idemKey = String(idempotencyKey || '').trim();
  const sendIdem = Boolean(idemKey) && (forceIdempotencyHeader || idempotencyHeaderAllowed(p, endpoint || p.endpoint));
  const idempotency = { key: idemKey, headerSent: sendIdem };
  const started = Date.now();

  if (p.id === 'anthropic') {
    const out = await ANTHROPIC.callClaude({
      apiKey: key,
      model: chosen,
      prompt: body,
      system,
      maxTokens,
      timeoutMs,
      idempotencyKey: sendIdem ? idemKey : '',
    }).catch((err) => {
      if (err) err.message = redactKey(err.message, key);
      throw err;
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
      idempotency,
    };
  }

  try {
    const raw =
      p.id === 'gemini'
        ? await callGemini({
            provider: p,
            endpoint,
            apiKey: key,
            model: chosen,
            prompt: body,
            system,
            maxTokens,
            timeoutMs,
            idempotencyKey: idemKey,
            sendIdemHeader: sendIdem,
          })
        : p.id === 'cohere'
          ? await callCohere({
              provider: p,
              endpoint,
              apiKey: key,
              model: chosen,
              prompt: body,
              system,
              maxTokens,
              timeoutMs,
              idempotencyKey: idemKey,
              sendIdemHeader: sendIdem,
            })
          : await callOpenAICompatible({
              provider: p,
              endpoint,
              apiKey: key,
              model: chosen,
              prompt: body,
              system,
              maxTokens,
              timeoutMs,
              idempotencyKey: idemKey,
              sendIdemHeader: sendIdem,
            });
    return { ...raw, latencyMs: Date.now() - started, idempotency };
  } catch (err) {
    // A provider may echo part of the key it rejected — never keep that.
    if (err && typeof err.message === 'string') err.message = redactKey(err.message, key);
    if (err && idemKey) err.idempotency = idempotency;
    throw err;
  }
}

/**
 * v1.10.0 (Phase 6) — "이 파일 AI에게 수정 요청" 전용 호출.
 * 일반 callLLM과 같은 프로바이더·키·429 응답을 쓰고, 코드 수정 결과 형식([코드 작업 결과])을
 * 시스템 지시문에 붙여 실제 응답만 돌려준다. 키가 없으면 호출하지 않고 실제 오류를 던진다.
 */
export const CODE_EDIT_SYSTEM_RULE =
  '코드 수정 요청을 받는다. 현재 파일 원문과 프로젝트 기억·요구사항을 지키고, 기존 기능을 깨지 않는 최소 수정만 하세요. 응답은 반드시 [코드 작업 결과] 템플릿(요약·수정 파일·변경 이유·전체 수정 코드 또는 패치·테스트/검증 포인트)으로 작성하고, 전체 수정 코드는 파일 전체를 코드 블록에 빠짐없이 넣으세요. 확인하지 못한 것을 지어내지 마세요.';

export async function callCodeEditRequest({
  member,
  prompt,
  maxTokens = MAX_TOKENS,
  idempotencyKey = '',
  forceIdempotencyHeader = false,
} = {}) {
  const provider = providerOf(member);
  if (!provider) {
    throw new LLMError('지원하지 않는 엔드포인트입니다. 코드 수정 요청을 보낼 수 있는 API 멤버가 아닙니다.', {
      code: 'UNKNOWN_PROVIDER',
    });
  }
  const key = getMemberKey(member && member.id);
  if (!key) {
    throw new LLMError(`${provider.label} API 키가 없습니다. 설정에서 키를 먼저 넣어 주세요.`, {
      code: 'NO_KEY',
      provider: provider.id,
    });
  }
  const out = await callLLM({
    provider,
    endpoint: member.endpoint,
    apiKey: key,
    model: resolveModel(member),
    prompt,
    system: [member.instructions || '', CODE_EDIT_SYSTEM_RULE].filter(Boolean).join('\n\n'),
    maxTokens,
    idempotencyKey,
    forceIdempotencyHeader,
  });
  return {
    text: out.text,
    model: out.model || resolveModel(member),
    providerId: provider.id,
    providerLabel: provider.label,
    latencyMs: out.latencyMs || 0,
    usage: out.usage || { inputTokens: 0, outputTokens: 0 },
    stopReason: out.stopReason || '',
    idempotency: out.idempotency || { key: idempotencyKey, headerSent: false },
  };
}

/**
 * v1.11.0 (Phase 9) — AI 자동 검수 전용 호출.
 * canReview 가드·키 확인은 호출한 쪽(app.js)이 먼저 하고, 여기서는 실제 요청만 보낸다.
 * 키가 없으면 호출하지 않고 실제 오류를 던진다(가짜 판정 금지).
 */
export const REVIEW_SYSTEM_RULE =
  '코드 검수 요청을 받는다. 요구사항·수용 기준·scopeFiles·보안 경계(키·토큰 노출 금지, 자동 merge 금지)를 기준으로 검수하고, 응답은 반드시 [검수 결과] 템플릿([판정] review_passed 또는 review_failed, 1)~5) 항목 PASS/FAIL, [요약])으로 작성하세요. 확인하지 못한 것은 지어내지 말고 FAIL 또는 확인 불가로 적으세요.';

export async function callReviewRequest({
  member,
  prompt,
  maxTokens = MAX_TOKENS,
  idempotencyKey = '',
  forceIdempotencyHeader = false,
} = {}) {
  const provider = providerOf(member);
  if (!provider) {
    throw new LLMError('지원하지 않는 엔드포인트입니다. 검수 요청을 보낼 수 있는 API 멤버가 아닙니다.', {
      code: 'UNKNOWN_PROVIDER',
    });
  }
  const key = getMemberKey(member && member.id);
  if (!key) {
    throw new LLMError(`${provider.label} API 키가 없습니다. 설정에서 키를 먼저 넣어 주세요.`, {
      code: 'NO_KEY',
      provider: provider.id,
    });
  }
  const out = await callLLM({
    provider,
    endpoint: member.endpoint,
    apiKey: key,
    model: resolveModel(member),
    prompt,
    system: [member.instructions || '', REVIEW_SYSTEM_RULE].filter(Boolean).join('\n\n'),
    maxTokens,
    idempotencyKey,
    forceIdempotencyHeader,
  });
  return {
    text: out.text,
    model: out.model || resolveModel(member),
    providerId: provider.id,
    providerLabel: provider.label,
    latencyMs: out.latencyMs || 0,
    usage: out.usage || { inputTokens: 0, outputTokens: 0 },
    stopReason: out.stopReason || '',
    idempotency: out.idempotency || { key: idempotencyKey, headerSent: false },
  };
}

/** Remove the caller's own key value from any text we keep or show. */
export function redactKey(text, key) {
  const s = String(text || '');
  const k = String(key || '').trim();
  if (!k || k.length < 6) return s;
  return s.split(k).join('***');
}

/**
 * Which other free members can take over when this one is rate limited (429).
 * Only enabled API members whose key is in sessionStorage are candidates.
 * @returns {Array<object>} members in fallback order (never the current one)
 */export function fallbackCandidates({ member, team, hasKey }) {
  const current = member ? providerOf(member) : null;
  const relayed = relayConfigured();
  const usable = (team || []).filter(
    (m) =>
      m &&
      m.id !== (member && member.id) &&
      m.enabled !== false &&
      isApiMember(m) &&
      providerOf(m).id !== (current && current.id) &&
      (relayed || !providerOf(m).relayOnly) &&
      (typeof hasKey === 'function' ? hasKey(m.id) : true),
  );
  const rank = (m) => {
    const i = FALLBACK_ORDER.indexOf(providerOf(m).id);
    return i === -1 ? FALLBACK_ORDER.length : i;
  };
  return usable.sort((a, b) => rank(a) - rank(b));
}

/**
 * Members offered by 병렬 모드 / 토론 모드.
 * Every enabled API member is listed (so the user can see why one is grayed out),
 * but the ones with a key in sessionStorage come first — free tier before paid.
 * @returns {Array<{member: object, hasKey: boolean, free: boolean, provider: object|null}>}
 */
export function parallelCandidates({ team, hasKey } = {}) {
  const relayed = relayConfigured();
  const rank = (m) => {
    const i = FALLBACK_ORDER.indexOf(providerOf(m).id);
    return i === -1 ? FALLBACK_ORDER.length : i;
  };
  return (team || [])
    .filter((m) => m && m.enabled !== false && isApiMember(m))
    .filter((m) => relayed || !providerOf(m).relayOnly)
    .map((m) => {
      const p = providerOf(m);
      return {
        member: m,
        provider: p,
        hasKey: typeof hasKey === 'function' ? Boolean(hasKey(m.id)) : true,
        free: Boolean(p && p.freeTier),
      };
    })
    .sort(
      (a, b) =>
        Number(b.hasKey) - Number(a.hasKey) || Number(b.free) - Number(a.free) || rank(a.member) - rank(b.member),
    );
}

/**
 * The badge a connection test shows.
 * 200 OK / 401 키 / 402 결제 / 429 한도 / CORS 차단 — 그 밖에는 실제 상태 코드.
 */
export function connectionBadge({ status, code, statusCode }) {
  if (status === 'CONNECTED') return { badge: '200', label: '200 OK (연결 정상)', short: '연결 정상', tone: 'ok' };
  if (code === 'AUTH' || statusCode === 401) {
    return {
      badge: '401',
      label: statusCode && statusCode !== 401 ? `401 (API 키 오류/만료 · 응답 ${statusCode})` : '401 (API 키 오류/만료)',
      short: 'API 키 오류/만료',
      tone: 'err',
    };
  }
  if (code === 'PAYMENT' || statusCode === 402) {
    return { badge: '402', label: '402 (결제/크레딧 필요 — 무료 키 결제 함정)', short: '결제/크레딧 필요', tone: 'warn' };
  }
  if (code === 'RATE_LIMIT' || statusCode === 429) {
    return { badge: '429', label: '429 (요청 한도 초과 — 무료 티어 일시 제한)', short: '요청 한도 초과', tone: 'warn' };
  }
  if (code === 'NETWORK' || code === 'TIMEOUT') {
    return { badge: 'CORS', label: 'CORS/네트워크 차단 (브라우저 직접 호출 불가)', short: '브라우저 직접 호출 불가', tone: 'skip' };
  }
  return { badge: statusCode ? String(statusCode) : 'ERR', label: '', short: '', tone: 'err' };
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
    const badge = connectionBadge({ status: 'CONNECTED', code: 'OK', statusCode: 200 });
    return {
      status: 'CONNECTED',
      provider: out.provider,
      providerLabel: label,
      model: out.model,
      latencyMs: out.latencyMs,
      message: `${label} 연결됨 — ${out.model} 응답 "${snippet(out.text, 60)}"`,
      code: 'OK',
      status_code: 200,
      badge: badge.badge,
      badgeLabel: badge.label,
      badgeShort: badge.short,
      tone: badge.tone,
    };
  } catch (err) {
    const code = (err && err.code) || 'ERROR';
    const statusCode = (err && err.status) || null;
    const badge = connectionBadge({ status: 'ERROR', code, statusCode });
    return {
      status: 'ERROR',
      provider: p ? p.id : '',
      providerLabel: label,
      model: chosen,
      latencyMs: Date.now() - started,
      message: redactKey(err && err.message ? err.message : '알 수 없는 오류', apiKey),
      code,
      status_code: statusCode,
      badge: badge.badge,
      badgeLabel: badge.label,
      badgeShort: badge.short,
      tone: badge.tone,
    };
  }
}

/* ── Free API status board (v1.6.0 · #/dashboard) ───────────────────────── */

/** 상태 이름 — 화면과 검증이 같은 값을 쓴다. */
export const FREE_STATUS = {
  CONNECTED: { label: '연결됨', tone: 'ok' },
  KEYED: { label: '키 있음 · 확인 전', tone: 'api' },
  LIMITED: { label: '429 제한', tone: 'work' },
  FALLBACK: { label: '폴백 가능', tone: 'ready' },
  EMPTY: { label: '키 없음', tone: 'skip' },
  NO_MEMBER: { label: '멤버 없음', tone: 'skip' },
};

/**
 * 오늘의 무료 API 상태 — 무료 프로바이더별로 키·마지막 연결 확인(200/429)을 읽어
 * 연결됨 / 429 제한 / 폴백 가능을 사실대로 정리한다. 확인되지 않은 것은 '확인 전'이다.
 * @returns {Array<object>} one row per free provider (PROVIDERS freeTier)
 */
export function freeApiStatuses({ team, getKey, autoFallback = true } = {}) {
  const members = (team || []).filter((m) => m && m.enabled !== false && isApiMember(m));
  const has = (m) => (typeof getKey === 'function' ? Boolean(getKey(m.id)) : false);
  const keyed = members.filter(has).length;
  return PROVIDERS.filter((p) => p.freeTier).map((p) => {
    // 한 프로바이더에 멤버가 둘 이상(시드·프리셋·직접 추가)일 수 있으므로
    // 키가 있는 멤버를 먼저 고른다 — 화면이 실제로 쓸 수 있는 쪽을 보여 준다.
    const same = members.filter((m) => providerOf(m) && providerOf(m).id === p.id);
    const member = same.find(has) || same[0] || null;
    const key = member ? has(member) : false;
    const check = member && member.apiCheck ? member.apiCheck : null;
    const limited = Boolean(check && (check.badge === '429' || check.code === 'RATE_LIMIT' || check.status === 429));
    const verified = Boolean(check && check.badge === '200');
    let state = 'NO_MEMBER';
    if (member && key && limited) state = 'LIMITED';
    else if (member && key && verified) state = 'CONNECTED';
    else if (member && key) state = 'KEYED';
    else if (member && !key && autoFallback && keyed > 0) state = 'FALLBACK';
    else if (member) state = 'EMPTY';
    return {
      id: p.id,
      label: p.label,
      short: p.short,
      state,
      statusLabel: FREE_STATUS[state].label,
      tone: FREE_STATUS[state].tone,
      memberId: member ? member.id : '',
      memberName: member ? member.name : '',
      model: member ? resolveModel(member) : p.defaultModel,
      hasKey: key,
      checkAt: check ? check.at || '' : '',
      checkBadge: check ? check.badge || '' : '',
    };
  });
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
  return [run.providerLabel || run.provider || '', run.model, run.latencyMs ? `${(run.latencyMs / 1000).toFixed(1)}s` : '', tokens, run.fallbacks && run.fallbacks.length ? `429 폴백 ${run.fallbacks.length}회` : '']
    .filter(Boolean)
    .join(' · ');
}

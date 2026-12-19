/**
 * AI OFFICE — 예상 비용·요금제 관리 (v1.11.0 · Phase 10)
 * -----------------------------------------------------------------------------
 * API 호출 **전** 예상 토큰·예상 비용 미리보기와, 실행 뒤 **Task/세션 누적 예상 비용**을
 * 기록하는 순수 함수 모음. 모든 숫자는 이 브라우저에서 계산한 **로컬 추정치**이며
 * 실제 청구·한도는 각 프로바이더 콘솔이 기준이다(가짜 청구액을 만들지 않는다).
 *
 * - 무료 티어 / 구독·수동(MANUAL) / API 키(유료) / 로컬 브리지 / 단가 미등록을 구분한다.
 * - 단가표는 공개 목록가 기준 **근사치**다. 표에 없으면 "단가 미등록 — 확인 필요"로 정직하게 표시한다.
 * - 기록은 `state.cost.records[]`에만 쌓이고 API 키는 들어가지 않는다.
 */

import { uid, nowIso } from './data.js?v=1.11.0';

export const COST_NOTICE = '로컬 추정치 — 실제 청구·한도는 각 프로바이더 콘솔에서 확인하세요.';
export const COST_BASIS_NOTE =
  '문자수 ÷ 4로 입력 토큰을, 입력의 약 40%(최소 256, 최대 max_tokens)로 출력 토큰을 어림한 값입니다.';

/** 요금제 구분 — 무료/구독/API/로컬/미등록. */
export const COST_KIND = Object.freeze({
  FREE: 'free',
  SUBSCRIPTION: 'subscription',
  API: 'api',
  LOCAL: 'local',
  UNKNOWN: 'unknown',
});

export const COST_KIND_LABEL = Object.freeze({
  free: '무료 티어',
  subscription: '구독/수동',
  api: 'API 키(유료)',
  local: '로컬 브리지',
  unknown: '단가 미등록',
});

/** 단가표 — USD / 1M tokens (공개 목록가 기준 근사, 바뀔 수 있음). */
export const MODEL_PRICING = Object.freeze({
  anthropic: {
    'claude-sonnet-4-20250514': { input: 3, output: 15 },
  },
  openai: {
    'gpt-4o-mini': { input: 0.15, output: 0.6 },
    'gpt-4o': { input: 2.5, output: 10 },
    'gpt-4.1-mini': { input: 0.4, output: 1.6 },
  },
  xai: {
    'grok-3-mini': { input: 0.3, output: 0.5 },
    'grok-3': { input: 3, output: 15 },
  },
  gemini: {
    'gemini-2.5-pro': { input: 1.25, output: 10 },
  },
});

export const DEFAULT_BUDGET_WARN_USD = 1;
export const COST_RECORD_LIMIT = 500;
export const TOKEN_CHARS_PER_TOKEN = 4;

/** 문자수 기반 거친 토큰 어림(정확한 토크나이저 아님). */
export function estimateTokens(text) {
  const s = String(text === null || text === undefined ? '' : text);
  if (!s) return 0;
  return Math.max(1, Math.ceil(s.length / TOKEN_CHARS_PER_TOKEN));
}

export function estimateTokensFromChars(chars) {
  const n = Number(chars) || 0;
  if (n <= 0) return 0;
  return Math.max(1, Math.ceil(n / TOKEN_CHARS_PER_TOKEN));
}

/** 이 프로바이더·모델의 단가(없으면 null). */
export function pricingFor({ providerId = '', model = '' } = {}) {
  const table = MODEL_PRICING[String(providerId || '')];
  if (!table) return null;
  const p = table[String(model || '')];
  return p ? { input: p.input, output: p.output } : null;
}

/**
 * 요금제 구분을 판정한다.
 * - local 브리지 → 로컬(비용 0, 전력·하드웨어 별도)
 * - 단가표에 있는 모델 → API 키(유료)
 * - 프로바이더가 무료 티어(freeTier) → 무료 티어(한도 있음)
 * - providerId 자체가 없음(MANUAL/구독형 AI) → 구독/수동
 * - 그 외 → 단가 미등록
 */
export function billingOf({ providerId = '', model = '', provider = null } = {}) {
  if (provider && provider.localBridge) {
    return { kind: COST_KIND.LOCAL, kindLabel: COST_KIND_LABEL.local, freeTier: true };
  }
  if (pricingFor({ providerId, model })) {
    return { kind: COST_KIND.API, kindLabel: COST_KIND_LABEL.api, freeTier: false };
  }
  if (provider && provider.freeTier) {
    return { kind: COST_KIND.FREE, kindLabel: COST_KIND_LABEL.free, freeTier: true };
  }
  if (!providerId) {
    return { kind: COST_KIND.SUBSCRIPTION, kindLabel: COST_KIND_LABEL.subscription, freeTier: true };
  }
  return { kind: COST_KIND.UNKNOWN, kindLabel: COST_KIND_LABEL.unknown, freeTier: false };
}

/**
 * 실행 전 예상 비용.
 * @param {{providerId?:string, model?:string, provider?:object, promptText?:string, promptChars?:number, maxTokens?:number}} opts
 */
export function estimateCallCost({
  providerId = '',
  model = '',
  provider = null,
  promptText = '',
  promptChars = null,
  maxTokens = 4096,
} = {}) {
  const inputTokens = promptChars !== null && promptChars !== undefined ? estimateTokensFromChars(promptChars) : estimateTokens(promptText);
  const cap = Math.max(1, Number(maxTokens) || 4096);
  const outputTokens = Math.min(cap, Math.max(256, Math.round(inputTokens * 0.4)));
  const bill = billingOf({ providerId, model, provider });
  const price = pricingFor({ providerId, model });
  let costUsd = 0;
  if (bill.kind === COST_KIND.API) {
    costUsd = price ? (inputTokens * price.input + outputTokens * price.output) / 1_000_000 : null;
  } else if (bill.kind === COST_KIND.UNKNOWN) {
    costUsd = null;
  }
  return {
    providerId,
    model: model || '(모델 미지정)',
    kind: bill.kind,
    kindLabel: bill.kindLabel,
    inputTokens,
    outputTokens,
    maxTokens: cap,
    priced: Boolean(price),
    costUsd,
    note: COST_NOTICE,
  };
}

/** 실제 응답의 토큰 수(usage)로 계산한 추정 비용. */
export function costFromTokens({
  providerId = '',
  model = '',
  provider = null,
  inputTokens = 0,
  outputTokens = 0,
} = {}) {
  const bill = billingOf({ providerId, model, provider });
  const price = pricingFor({ providerId, model });
  const inTok = Math.max(0, Number(inputTokens) || 0);
  const outTok = Math.max(0, Number(outputTokens) || 0);
  let costUsd = 0;
  if (bill.kind === COST_KIND.API) {
    costUsd = price ? (inTok * price.input + outTok * price.output) / 1_000_000 : null;
  } else if (bill.kind === COST_KIND.UNKNOWN) {
    costUsd = null;
  }
  return {
    providerId,
    model: model || '(모델 미지정)',
    kind: bill.kind,
    kindLabel: bill.kindLabel,
    inputTokens: inTok,
    outputTokens: outTok,
    priced: Boolean(price),
    costUsd,
  };
}

export function formatUsd(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '확인 필요';
  const n = Number(value);
  if (n === 0) return '$0.00';
  if (n < 0.0001) return `$${n.toFixed(6)}`;
  if (n < 0.01) return `$${n.toFixed(5)}`;
  return `$${n.toFixed(4)}`;
}

export function formatTokens(n) {
  return Number(n || 0).toLocaleString();
}

/* ── 상태 기록 (`state.cost.records[]`) ─────────────────────────────────── */

export function costRoot(state) {
  if (!state) return { records: [] };
  if (!state.cost || typeof state.cost !== 'object' || Array.isArray(state.cost)) state.cost = { records: [] };
  if (!Array.isArray(state.cost.records)) state.cost.records = [];
  return state.cost;
}

/**
 * 실행 결과(실제 usage 토큰)를 기록한다. 비밀값은 넣지 않는다.
 * @param {object} state
 * @param {{taskId?:string, stepIndex?:number, memberId?:string, memberName?:string, providerId?:string,
 *   providerLabel?:string, model?:string, provider?:object, inputTokens?:number, outputTokens?:number,
 *   costUsd?:number|null, source?:string, note?:string}} entry
 */
export function recordUsage(state, entry = {}) {
  const root = costRoot(state);
  const calc = costFromTokens({
    providerId: entry.providerId || '',
    model: entry.model || '',
    provider: entry.provider || null,
    inputTokens: entry.inputTokens || 0,
    outputTokens: entry.outputTokens || 0,
  });
  const costUsd = entry.costUsd === undefined ? calc.costUsd : entry.costUsd;
  const record = {
    id: uid('cost'),
    at: entry.at || nowIso(),
    taskId: entry.taskId || '',
    stepIndex: entry.stepIndex === undefined ? null : entry.stepIndex,
    memberId: entry.memberId || '',
    memberName: entry.memberName || '',
    providerId: entry.providerId || '',
    providerLabel: entry.providerLabel || '',
    model: entry.model || calc.model,
    kind: entry.kind || calc.kind,
    kindLabel: entry.kindLabel || calc.kindLabel,
    inputTokens: calc.inputTokens,
    outputTokens: calc.outputTokens,
    costUsd: costUsd === undefined ? null : costUsd,
    estimated: true,
    source: entry.source || 'step',
    note: entry.note || '',
  };
  root.records.push(record);
  if (root.records.length > COST_RECORD_LIMIT) root.records = root.records.slice(-COST_RECORD_LIMIT);
  return record;
}

/**
 * 누적 추정 비용. `taskId`를 주면 그 작업만, `since`(ISO)를 주면 그 시각 이후(세션)만 센다.
 * @returns {{count:number, usd:number, unknownCalls:number, byKind:Object}}
 */
export function costTotals(state, { taskId = '', since = '' } = {}) {
  const records = costRoot(state).records || [];
  const byKind = {};
  Object.keys(COST_KIND).forEach((k) => {
    const kind = COST_KIND[k];
    byKind[kind] = { count: 0, usd: 0 };
  });
  let count = 0;
  let usd = 0;
  let unknownCalls = 0;
  records.forEach((r) => {
    if (!r) return;
    if (taskId && r.taskId !== taskId) return;
    if (since && String(r.at || '') < String(since)) return;
    count += 1;
    const kind = byKind[r.kind] ? r.kind : COST_KIND.UNKNOWN;
    byKind[kind].count += 1;
    if (r.costUsd === null || r.costUsd === undefined) {
      unknownCalls += 1;
    } else {
      const v = Number(r.costUsd) || 0;
      usd += v;
      byKind[kind].usd += v;
    }
  });
  return { count, usd, unknownCalls, byKind };
}

export function budgetWarnUsd(state) {
  const raw = state && state.settings ? state.settings.budgetWarnUsd : undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return DEFAULT_BUDGET_WARN_USD;
  return n;
}

/**
 * 예산 상한(경고 임계값) 검사 — 지금까지 누적(세션) + 이번 예상 비용이 임계값 이상이면 확인이 필요하다.
 * @returns {{enabled:boolean, warnUsd:number, soFarUsd:number, estimateUsd:number|null, projectedUsd:number|null, exceeded:boolean, unknownEstimate:boolean}}
 */
export function budgetCheck(state, estimate, { taskId = '', since = '' } = {}) {
  const warnUsd = budgetWarnUsd(state);
  const enabled = warnUsd > 0;
  const totals = costTotals(state, { taskId, since });
  const estimateUsd = estimate && typeof estimate.costUsd === 'number' ? estimate.costUsd : null;
  const unknownEstimate = Boolean(estimate) && estimateUsd === null;
  const projectedUsd = estimateUsd === null ? null : totals.usd + estimateUsd;
  let exceeded = false;
  if (enabled) {
    // 추정 단가가 없으면 금액으로 비교하지 않고, 이미 누적이 임계값을 넘었을 때만 확인한다.
    if (projectedUsd !== null) exceeded = projectedUsd >= warnUsd;
    else exceeded = totals.usd >= warnUsd;
  }
  return {
    enabled,
    warnUsd,
    soFarUsd: totals.usd,
    estimateUsd,
    projectedUsd,
    exceeded,
    unknownEstimate,
  };
}

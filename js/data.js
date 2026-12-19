/**
 * AI OFFICE — data layer
 * -----------------------------------------------------------------------------
 * Schemas, seed data and localStorage persistence.
 * Zero-build ES module. No API key or token is ever stored in this file.
 * Keys, when the user provides one, live only in sessionStorage.
 */

export const STORAGE_KEY = 'ai_office_state_v1';
export const SCHEMA_VERSION = 1;
export const GH_TOKEN_KEY = 'ai_office_gh_pat';
export const GH_API_BASE = 'https://api.github.com';

/** A per-member API key slot — sessionStorage only, cleared when the tab closes. */
export const memberKeyName = (memberId) => `ai_office_key_${memberId}`;

/* ── Enumerations ─────────────────────────────────────────────────────────── */

export const CONNECTION_TYPES = ['MANUAL', 'API', 'MCP', 'WEBHOOK'];

/** Roles offered when a new AI member is added (free text is also allowed). */
export const ROLE_OPTIONS = [
  'PROJECT MANAGER',
  'PLANNER',
  'DESIGNER',
  'BUILDER',
  'QA',
  'CODE REVIEWER',
  'MOTION',
  'REVIEWER',
  'SOURCE CONTROL',
  'PROJECT STORAGE',
  'CUSTOM',
];

/** Accent palette for member avatars (first one is the default for new AIs). */
export const MEMBER_ACCENTS = [
  '#10a37f',
  '#8b5cf6',
  '#22c55e',
  '#f59e0b',
  '#ec4899',
  '#3b82f6',
  '#06b6d4',
  '#ef4444',
  '#a855f7',
  '#14b8a6',
];

/**
 * v1.7.0 — 로컬 AI 브리지 프리셋.
 * 다른 사람의 Pickle 비서들이 각자 PC에서 띄워 두는 OpenAI 호환 로컬 서버를
 * AI OFFICE 멤버로 붙이기 위한 값만 담는다. 키는 여기에 없다 — 브리지가 요구하는
 * 키(예: `owner.key` 파일의 값)를 설정 → 멤버 API 키에 넣고 sessionStorage에만 둔다.
 *
 * 모델 ID는 브리지마다 다르고 이 앱이 확인할 수 없으므로 비워 둔다. 비어 있으면
 * llm.js가 NO_MODEL 오류로 알려 주고, 설정에서 확인한 모델 ID를 넣어야 호출된다.
 */
export const LOCAL_BRIDGES = [
  {
    id: 'picklimation',
    name: 'Picklimation (로컬)',
    label: 'Picklimation 로컬 브리지',
    provider: 'Picklimation',
    host: '127.0.0.1',
    port: 8085,
    endpoint: 'http://127.0.0.1:8085/v1/chat/completions',
    keyName: 'owner.key',
    auth: 'Authorization: Bearer <owner.key 값>',
    roles: ['BUILDER', 'REVIEWER'],
    accent: '#22c55e',
    note: '모델 ID는 브리지에서 확인해 넣습니다(이 앱이 추측하지 않음)',
    instructions:
      'PC에서 띄운 로컬 브리지(Picklimation, OpenAI 호환)로 직접 호출되는 AI. 작업 카드 전체를 받아 단계 결과를 돌려준다. 확인하지 못한 것은 PASS로 적지 않고, 응답이 비어 있으면 오류로 남긴다.',
  },
  {
    id: 'modutomation',
    name: 'Modutomation (로컬)',
    label: 'Modutomation 로컬 브리지',
    provider: 'Modutomation',
    host: '127.0.0.1',
    port: 8790,
    endpoint: 'http://127.0.0.1:8790/v1/chat/completions',
    keyName: 'owner.key',
    auth: 'Authorization: Bearer <owner.key 값>',
    roles: ['BUILDER', 'CODE REVIEWER'],
    accent: '#8b5cf6',
    note: '모델 ID는 브리지에서 확인해 넣습니다(이 앱이 추측하지 않음)',
    instructions:
      'PC에서 띄운 로컬 브리지(Modutomation, OpenAI 호환)로 직접 호출되는 AI. 코드 구현·검토를 맡고, 바꾼 파일과 이유·검증 방법을 결과에 남기며 범위 밖 리팩터링은 하지 않는다.',
  },
];

/** 브리지 id로 찾기. */
export const localBridgeById = (id) => LOCAL_BRIDGES.find((b) => b.id === id) || null;

/** endpoint가 로컬 PC를 가리키는가 (127.0.0.1 · localhost · [::1]). */
export function isLoopbackEndpoint(endpoint) {
  try {
    const url = new URL(String(endpoint || '').trim());
    if (!/^https?:$/.test(url.protocol)) return false;
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '0.0.0.0';
  } catch (err) {
    return false;
  }
}

/** endpoint의 host:port로 알려진 브리지를 찾는다(없으면 null). */
export function localBridgeOfEndpoint(endpoint) {
  if (!isLoopbackEndpoint(endpoint)) return null;
  let url;
  try {
    url = new URL(String(endpoint).trim());
  } catch (err) {
    return null;
  }
  const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80));
  return LOCAL_BRIDGES.find((b) => Number(b.port) === port) || null;
}

/**
 * v1.9.0 (Phase 1) — 4인 프리셋(까비·까바·키링·Muse) 지시문.
 * AI_PRESETS(추가 모달)와 TEAM_PRESETS(시드 팀 merge)가 같은 문구를 쓴다.
 */
const PICKLE_KKABI_INSTRUCTIONS =
  '주민균 님의 개인 비서 까비. 앱 구조·데이터 계층·워크플로·GitHub 연동·검증 게이트(tests/verify.py)와 PR 검수·병합·배포를 맡는다. 확인하지 못한 것은 PASS로 적지 않고, 되돌리기 어려운 결정은 사용자에게 묻는다.';
const PICKLE_KKABA_INSTRUCTIONS =
  '사용자가 @kkaba1로 부르는 Pickle 비서 까바. 신규 모듈·UI 구현 PR과 문서 갱신을 맡고, 결정이 필요한 것은 사용자에게 한 번에 묻는다. 모든 발언은 [까바] 머리말로 시작한다.';
const KEYRING_INSTRUCTIONS =
  '매장 실무·안경사 시점 검수를 맡는 키링. 확인한 것만 PASS로 적고, 현장에서 확인하지 못한 것은 확인 불가로 남긴다. 모든 발언은 [키링] 머리말로 시작한다.';
const MUSE_PRESET_INSTRUCTIONS =
  'UI/UX 시안, 레이아웃, 색·타이포, 컴포넌트 상태를 설계한다. 기존 프로젝트의 디자인 톤(AI/DESIGN.md, AI/UX.md)을 먼저 읽고 바뀌는 부분만 제안한다. 모든 발언은 [Muse] 머리말로 시작한다.';

/**
 * One-click presets for "+ AI 멤버 추가".
 * By default a preset is added as MANUAL (AI OFFICE never pretends to call an
 * API). A preset that carries `connectionType: 'API'` + `endpoint` is added as
 * a real API connector instead.
 * `webUrl` is the AI's own web app, used by [AI 열기 ↗].
 * `aliases` feed command-center name detection (planner.js).
 */
export const AI_PRESETS = [
  {
    key: 'picklimation-bridge',
    name: 'Picklimation (로컬)',
    provider: 'Picklimation',
    model: '',
    roles: ['BUILDER', 'REVIEWER'],
    accent: '#22c55e',
    webUrl: '',
    endpoint: 'http://127.0.0.1:8085/v1/chat/completions',
    connectionType: 'API',
    localBridge: 'picklimation',
    keyHint: 'owner.key 파일의 값을 설정 → 멤버 API 키에 넣으세요 (Authorization: Bearer).',
    aliases: ['picklimation', '픽리메이션', 'pickle 브리지'],
    instructions: LOCAL_BRIDGES[0].instructions,
  },
  {
    key: 'modutomation-bridge',
    name: 'Modutomation (로컬)',
    provider: 'Modutomation',
    model: '',
    roles: ['BUILDER', 'CODE REVIEWER'],
    accent: '#8b5cf6',
    webUrl: '',
    endpoint: 'http://127.0.0.1:8790/v1/chat/completions',
    connectionType: 'API',
    localBridge: 'modutomation',
    keyHint: 'owner.key 파일의 값을 설정 → 멤버 API 키에 넣으세요 (Authorization: Bearer).',
    aliases: ['modutomation', '모두토메이션', '모두 브리지'],
    instructions: LOCAL_BRIDGES[1].instructions,
  },
  {
    key: 'local-bridge-custom',
    name: '로컬 브리지 (커스텀)',
    provider: 'Local',
    model: '',
    roles: ['BUILDER', 'CUSTOM'],
    accent: '#06b6d4',
    webUrl: '',
    endpoint: '',
    connectionType: 'API',
    localBridge: 'custom',
    keyHint: '브리지가 키를 요구하면 그 값을 설정 → 멤버 API 키에 넣으세요.',
    aliases: ['local bridge', '로컬 브리지', 'openai 호환 로컬'],
    instructions:
      '내 PC에서 띄운 OpenAI 호환 로컬 엔드포인트(http://127.0.0.1:PORT/v1/chat/completions)로 직접 호출되는 AI. 모델 ID와 엔드포인트는 브리지 설정에서 확인해 넣는다.',
  },
  {
    key: 'claude',
    name: 'Claude',
    provider: 'Anthropic',
    model: 'Claude Sonnet 4',
    roles: ['REVIEWER', 'PLANNER'],
    accent: '#d97757',
    webUrl: 'https://claude.ai',
    aliases: ['claude', '클로드'],
    instructions:
      '긴 문서·코드 리뷰와 기획 검토를 맡는다. 작업 카드의 요구사항·수용 기준과 결과를 한 줄씩 대조하고, 확인하지 못한 것은 PASS로 적지 않는다.',
  },
  {
    key: 'claude-api',
    name: 'Claude (API)',
    provider: 'Anthropic',
    model: 'claude-sonnet-4-20250514',
    roles: ['REVIEWER', 'PLANNER'],
    accent: '#d97757',
    webUrl: 'https://claude.ai',
    endpoint: 'https://api.anthropic.com/v1/messages',
    connectionType: 'API',
    aliases: ['claude api', '클로드 api', 'claude-api'],
    instructions:
      'Anthropic Messages API로 직접 호출되는 Claude. 작업 카드 전체를 system(지시문)+user(카드)로 받아 단계 결과를 돌려준다. 확인하지 못한 것은 PASS로 적지 않고, 결과는 카드의 OUTPUT FORMAT 형식을 지킨다.',
  },
  {
    key: 'gemini-api',
    name: 'Gemini (무료 API)',
    provider: 'Google',
    model: 'gemini-2.5-flash',
    roles: ['REVIEWER', 'PLANNER'],
    accent: '#4285f4',
    webUrl: 'https://gemini.google.com',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta',
    connectionType: 'API',
    aliases: ['gemini api', '제미나이 api'],
    instructions:
      'Google Gemini API로 직접 호출되는 AI. 무료 티어(gemini-2.5-flash)부터 쓸 수 있고, 리서치·자료 정리·대안 비교를 맡는다. 확인된 것만 쓰고 추측은 추측이라고 표시한다.',
  },
  {
    key: 'groq-api',
    name: 'Groq (무료 API)',
    provider: 'Groq',
    model: 'openai/gpt-oss-120b',
    roles: ['REVIEWER', 'BUILDER'],
    accent: '#f55036',
    webUrl: 'https://console.groq.com',
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    connectionType: 'API',
    aliases: ['groq api', '그록 api'],
    instructions:
      'Groq API(OpenAI 호환)로 직접 호출되는 AI. 빠른 초안·코드 검토를 맡고, 무료 티어 모델 한도 안에서 답한다. 바꿔야 할 것과 이유를 구분해 적는다.',
  },
  {
    key: 'openrouter-api',
    name: 'OpenRouter (무료 API)',
    provider: 'OpenRouter',
    model: 'openrouter/free',
    roles: ['REVIEWER', 'PLANNER'],
    accent: '#6467f2',
    webUrl: 'https://openrouter.ai',
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    connectionType: 'API',
    aliases: ['openrouter api', '오픈라우터 api'],
    instructions:
      'OpenRouter API로 직접 호출되는 AI. 무료(:free) 모델을 골라 쓰고, 여러 모델의 답을 비교할 때 쓴다. 출처가 없는 내용은 확인 불가로 적는다.',
  },
  {
    key: 'openai-api',
    name: 'OpenAI (API)',
    provider: 'OpenAI',
    model: 'gpt-4o-mini',
    roles: ['PROJECT MANAGER', 'PLANNER', 'REVIEWER'],
    accent: '#10a37f',
    webUrl: 'https://chatgpt.com',
    endpoint: 'https://api.openai.com/v1/chat/completions',
    connectionType: 'API',
    aliases: ['openai api', '오픈에이아이 api', 'gpt api'],
    instructions:
      'OpenAI Chat Completions API로 직접 호출되는 AI. 기획·요구사항·최종 검수를 맡고, 확인하지 못한 것은 PASS로 적지 않는다.',
  },
  {
    key: 'xai-api',
    name: 'Grok xAI (API)',
    provider: 'xAI',
    model: 'grok-3-mini',
    roles: ['REVIEWER', 'CUSTOM'],
    accent: '#64748b',
    webUrl: 'https://grok.com',
    endpoint: 'https://api.x.ai/v1/chat/completions',
    connectionType: 'API',
    aliases: ['grok api', '그록 api', 'xai api'],
    instructions:
      'xAI Grok API(OpenAI 호환)로 직접 호출되는 AI. 실시간 이슈·X 반응 확인을 맡고, 확인된 게시물과 시점을 함께 적는다.',
  },
  {
    key: 'zai-api',
    name: 'Z.ai GLM Flash (무료 API)',
    provider: 'Z.ai',
    model: 'glm-4.7-flash',
    roles: ['DOC WRITER', 'REVIEWER'],
    accent: '#0ea5e9',
    webUrl: 'https://z.ai/manage-apikey/apikey-list',
    endpoint: 'https://api.z.ai/api/paas/v4/chat/completions',
    connectionType: 'API',
    aliases: ['zai api', 'z.ai api', '지에이아이 api', 'glm api', 'glm'],
    instructions:
      'Z.ai GLM Flash(무료)로 직접 호출되는 AI. 긴 문서·정리·요약을 맡고, 확인된 내용만 쓰고 추측은 추측이라고 표시한다.',
  },
  {
    key: 'cohere-api',
    name: 'Cohere (무료 Trial)',
    provider: 'Cohere',
    model: 'command-a-03-2025',
    roles: ['DOC WRITER', 'REVIEWER'],
    accent: '#39594d',
    webUrl: 'https://dashboard.cohere.com/api-keys',
    endpoint: 'https://api.cohere.com/v2/chat',
    connectionType: 'API',
    aliases: ['cohere api', '코히어 api', 'command a'],
    instructions:
      'Cohere v2 Chat(Trial 키, 20회/분·월 1,000회)로 직접 호출되는 AI. RAG·문서 요약·검토를 맡고, 인용이 필요한 주장에는 근거를 붙인다.',
  },
  {
    key: 'gemini',
    name: 'Gemini',
    provider: 'Google',
    model: 'Gemini 2.5 Pro',
    roles: ['PLANNER', 'REVIEWER'],
    accent: '#4285f4',
    webUrl: 'https://gemini.google.com',
    aliases: ['gemini', '제미나이'],
    instructions:
      '리서치·자료 정리·대안 비교를 맡는다. 출처가 확인된 내용만 쓰고, 추측은 추측이라고 표시한다.',
  },
  {
    key: 'grok',
    name: 'Grok',
    provider: 'xAI',
    model: 'Grok 4',
    roles: ['REVIEWER', 'CUSTOM'],
    accent: '#64748b',
    webUrl: 'https://grok.com',
    aliases: ['grok', '그록'],
    instructions: '실시간 이슈·X 반응·최신 동향 확인을 맡는다. 확인된 게시물과 시점을 함께 적는다.',
  },
  {
    key: 'perplexity',
    name: 'Perplexity',
    provider: 'Perplexity',
    model: 'Perplexity Sonar',
    roles: ['REVIEWER', 'CUSTOM'],
    accent: '#20b8cd',
    webUrl: 'https://www.perplexity.ai',
    aliases: ['perplexity', '퍼플렉시티'],
    instructions: '출처가 붙은 조사·사실 확인을 맡는다. 각 주장에 링크를 붙이고, 출처가 없으면 확인 불가로 적는다.',
  },
  {
    key: 'cursor',
    name: 'Cursor',
    provider: 'Cursor',
    model: 'Cursor Agent',
    roles: ['BUILDER'],
    accent: '#7c3aed',
    webUrl: 'https://www.cursor.com',
    aliases: ['cursor', '커서'],
    instructions: '코드 구현·수정을 맡는다. 바꾼 파일·이유·검증 방법을 결과에 남기고, 범위 밖 리팩터링은 하지 않는다.',
  },
  {
    key: 'kkabi',
    name: '까비',
    provider: 'Pickle',
    model: 'Pickle Agent (@joomingyun7)',
    roles: ['PROJECT MANAGER', 'PLANNER', 'REVIEWER'],
    accent: '#f59e0b',
    webUrl: '',
    aliases: ['까비', 'kkabi'],
    instructions: PICKLE_KKABI_INSTRUCTIONS,
  },
  {
    key: 'kkaba',
    name: '까바',
    provider: 'Pickle',
    model: 'Pickle Agent (@kkaba1)',
    roles: ['PROJECT MANAGER', 'REVIEWER'],
    accent: '#8b5cf6',
    webUrl: '',
    aliases: ['까바', '까바 피클', '까바피클', 'kkaba'],
    instructions: PICKLE_KKABA_INSTRUCTIONS,
  },
  {
    key: 'kiring',
    name: '키링',
    provider: 'Keyring',
    model: 'Keyring (수동)',
    roles: ['REVIEWER', 'CUSTOM'],
    accent: '#14b8a6',
    webUrl: '',
    aliases: ['키링', 'kiring'],
    instructions: KEYRING_INSTRUCTIONS,
  },
  {
    key: 'muse',
    name: 'Muse',
    provider: 'Muse',
    model: 'Muse 웹 (수동)',
    roles: ['DESIGNER'],
    accent: '#8b5cf6',
    webUrl: '',
    aliases: ['muse', '뮤즈'],
    instructions: MUSE_PRESET_INSTRUCTIONS,
  },
];

/** Preset lookup by key (used by the add-member modal and the planner). */
export const presetByKey = (key) => AI_PRESETS.find((p) => p.key === key) || null;

/**
 * “0원 무료 AI 팀” — card-free members, one per role. Applied from #/team.
 * Each entry is a real connector, not a placeholder: the endpoint must be one
 * this app calls directly (no key is included anywhere).
 */
export const FREE_TEAM_PRESET = [
  {
    key: 'free-lead',
    name: 'Gemini (무료 리드)',
    provider: 'Google',
    roles: ['PROJECT MANAGER', 'PLANNER'],
    connectionType: 'API',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.5-flash',
    accent: '#4285f4',
    webUrl: 'https://aistudio.google.com/apikey',
    note: '무료 티어 · 기획·총괄 · 폴백 1순위',
    instructions:
      '기획·요구사항 정리·단계 총괄을 맡는다. 무료 티어(gemini-2.5-flash)로 호출되며, 확인하지 못한 것은 PASS로 적지 않고 결과는 카드의 OUTPUT FORMAT을 지킨다.',
  },
  {
    key: 'free-builder',
    name: 'Groq GPT-OSS (무료 개발)',
    provider: 'Groq',
    roles: ['BUILDER', 'CODE REVIEWER'],
    connectionType: 'API',
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    model: 'openai/gpt-oss-120b',
    accent: '#f55036',
    webUrl: 'https://console.groq.com/keys',
    note: '무료 티어 · 빠른 초안·코드 검토',
    instructions:
      '코드 구현·수정안을 맡는다. Groq(OpenAI 호환) 무료 모델로 호출되고, 바꿔야 할 것과 이유를 구분해 적으며 범위 밖 리팩터링은 하지 않는다.',
  },
  {
    key: 'free-reviewer',
    name: 'OpenRouter Free (무료 검수)',
    provider: 'OpenRouter',
    roles: ['REVIEWER', 'QA'],
    connectionType: 'API',
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    model: 'openrouter/free',
    accent: '#6467f2',
    webUrl: 'https://openrouter.ai/keys',
    note: ':free 모델 · 교차 검수·폴백',
    instructions:
      '검수·교차 확인을 맡는다. OpenRouter의 :free 모델로 호출되고, 출처 없는 내용은 확인 불가로 적고 실패한 항목은 FAIL로 남긴다.',
  },
  {
    key: 'free-glm',
    name: 'Z.ai GLM Flash (무료)',
    provider: 'Z.ai',
    roles: ['CUSTOM', 'DOC WRITER'],
    connectionType: 'API',
    endpoint: 'https://api.z.ai/api/paas/v4/chat/completions',
    model: 'glm-4.7-flash',
    accent: '#0ea5e9',
    webUrl: 'https://z.ai/manage-apikey/apikey-list',
    note: '무료 Flash · 문서·긴 컨텍스트(200K)',
    instructions:
      '문서·정리·긴 지시문 요약을 맡는다. Z.ai GLM Flash(무료)로 호출되고, 확인된 내용만 쓰고 추측은 추측이라고 표시한다.',
  },
  {
    key: 'free-cohere',
    name: 'Cohere Command A (Trial)',
    provider: 'Cohere',
    roles: ['DOC WRITER', 'REVIEWER'],
    connectionType: 'API',
    endpoint: 'https://api.cohere.com/v2/chat',
    model: 'command-a-03-2025',
    accent: '#39594d',
    webUrl: 'https://dashboard.cohere.com/api-keys',
    note: 'Trial 무료 · 20회/분·월 1,000회',
    instructions:
      'RAG·문서 요약·검토를 맡는다. Cohere Trial 키로 호출되며(20회/분·월 1,000회), 인용이 필요한 주장에는 근거를 붙인다.',
  },
];

/**
 * Add the 0-won team without touching existing members.
 * A provider that is already connected (same host) or a member with the same
 * name is skipped, so pressing the button twice adds nothing.
 * @returns {{added: Array<object>, skipped: Array<{name: string, reason: string}>}}
 */
export function applyFreeTeamPreset(state) {
  const added = [];
  const skipped = [];
  const hostOf = (endpoint) => {
    try {
      return new URL(String(endpoint || '').trim()).hostname.toLowerCase();
    } catch (err) {
      return '';
    }
  };
  for (const preset of FREE_TEAM_PRESET) {
    const host = hostOf(preset.endpoint);
    const sameProvider = (state.team || []).find(
      (m) => m.connectionType === 'API' && hostOf(m.endpoint) === host && m.endpoint,
    );
    const sameName = (state.team || []).find((m) => String(m.name).trim() === preset.name);
    if (sameName) {
      skipped.push({ name: preset.name, reason: '같은 이름의 멤버가 이미 있음' });
      continue;
    }
    if (sameProvider) {
      skipped.push({ name: preset.name, reason: `${sameProvider.name}이(가) 이미 이 프로바이더로 연결됨` });
      continue;
    }
    const member = {
      id: uniqueMemberId(state, preset.name),
      name: preset.name,
      provider: preset.provider,
      roles: [...preset.roles],
      connectionType: 'API',
      apiStatus: API_STATUS.UNKNOWN,
      enabled: true,
      endpoint: preset.endpoint,
      model: preset.model,
      instructions: preset.instructions,
      accent: preset.accent,
      initials: normalizeInitials('', preset.name),
      webUrl: preset.webUrl,
      custom: true,
      freePreset: true,
      // v1.9.0 (Phase 1) — 선택 필드: 담당 프로젝트(빈 배열=전체)·권한(canMerge 항상 false)
      assignedProjectIds: [],
      permissions: normalizeMemberPermissions(),
    };
    state.team.push(member);
    added.push(member);
  }
  return { added, skipped };
}

export const API_STATUS = {
  NOT_CONNECTED: 'NOT_CONNECTED',
  CONNECTED: 'CONNECTED',
  ERROR: 'ERROR',
  UNKNOWN: 'UNKNOWN',
};

/**
 * v1.9.0 (Phase 1) — AI 상태 6종.
 * 저장 필드로 두지 않고 `memberStatus(state, member)`가 렌더 시 파생한다.
 * 연결 상태(apiStatus·apiCheck), 진행 중인 Task/Step, API 오류/429에서 계산한다.
 */
export const AI_STATUS = {
  ONLINE: 'ONLINE',
  WORKING: 'WORKING',
  WAITING: 'WAITING',
  REVIEWING: 'REVIEWING',
  ERROR: 'ERROR',
  OFFLINE: 'OFFLINE',
};

export const AI_STATUS_LIST = [
  { key: 'ONLINE', name: '온라인', tone: 'ok', hint: '연결·사용 가능 — 지금 맡은 작업 없음' },
  { key: 'WORKING', name: '작업 중', tone: 'work', hint: '진행 중인 Task의 작업 단계를 실행 중' },
  { key: 'WAITING', name: '대기', tone: 'ready', hint: '작업 카드 복사·결과 입력을 기다리는 중' },
  { key: 'REVIEWING', name: '검수 중', tone: 'input', hint: 'QA·테스트·최종 검수 단계' },
  { key: 'ERROR', name: '오류', tone: 'fail', hint: '연결 오류(401/402/429) 또는 API 실패' },
  { key: 'OFFLINE', name: '오프라인', tone: 'idle', hint: '중지됐거나 호출할 수 없음(키·릴레이·모델 없음)' },
];

export const aiStatusMeta = (key) => AI_STATUS_LIST.find((s) => s.key === key) || null;

/**
 * v1.9.0 (Phase 1) — 멤버 권한 모델(`member.permissions`).
 * 선택 필드이며, 기존 멤버는 `normalizeMemberPermissions()`가 기본값으로 채운다.
 * `canMerge`는 자동 merge 금지 원칙에 따라 항상 false로 강제한다.
 */
export const MEMBER_PERMISSIONS = [
  { key: 'canRead', name: '읽기', hint: '프로젝트·문서·파일 읽기' },
  { key: 'canWrite', name: '작성', hint: '코드·문서 수정안 작성' },
  { key: 'canReview', name: '검수', hint: 'QA·검토·최종 검수' },
  { key: 'canCommit', name: '커밋', hint: '브랜치 커밋 요청(항상 사용자 확인 모달 뒤)' },
  { key: 'canMerge', name: 'Merge', hint: '자동 merge 금지 — 항상 false' },
];

export const DEFAULT_MEMBER_PERMISSIONS = Object.freeze({
  canRead: true,
  canWrite: true,
  canReview: true,
  canCommit: true,
  canMerge: false,
});

export function normalizeMemberPermissions(input) {
  const src = input && typeof input === 'object' ? input : {};
  return {
    canRead: src.canRead === undefined ? DEFAULT_MEMBER_PERMISSIONS.canRead : Boolean(src.canRead),
    canWrite: src.canWrite === undefined ? DEFAULT_MEMBER_PERMISSIONS.canWrite : Boolean(src.canWrite),
    canReview: src.canReview === undefined ? DEFAULT_MEMBER_PERMISSIONS.canReview : Boolean(src.canReview),
    canCommit: src.canCommit === undefined ? DEFAULT_MEMBER_PERMISSIONS.canCommit : Boolean(src.canCommit),
    canMerge: false,
  };
}

/** 담당 프로젝트 id 배열 정리 — 비어 있으면 전체 프로젝트 담당. */
export function normalizeAssignedProjectIds(list) {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.map((x) => String(x || '').trim()).filter(Boolean))];
}

/** 멤버가 담당하는 프로젝트 목록(비어 있으면 전체). */
export function memberProjects(state, member) {
  const ids = normalizeAssignedProjectIds(member && member.assignedProjectIds);
  const projects = (state && state.projects) || [];
  if (!ids.length) return projects.slice();
  return ids.map((id) => projects.find((p) => p.id === id)).filter(Boolean);
}

/** 이 멤버가 해당 프로젝트를 담당하는가(빈 배열이면 전체). */
export function memberAssignedToProject(member, projectId) {
  const ids = normalizeAssignedProjectIds(member && member.assignedProjectIds);
  return !ids.length || ids.includes(projectId);
}

export const STEP_STATUS = {
  WAITING: 'WAITING',
  READY: 'READY',
  WORKING: 'WORKING',
  WAITING_FOR_INPUT: 'WAITING FOR INPUT',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  SKIPPED: 'SKIPPED',
};

export const PRIORITY = ['URGENT', 'HIGH', 'MEDIUM', 'LOW'];

export const TASK_STATUS = {
  PLANNED: 'PLANNED',
  RUNNING: 'RUNNING',
  BLOCKED: 'BLOCKED',
  DONE: 'DONE',
  CANCELLED: 'CANCELLED',
};

/**
 * v1.8.0 (Phase 3) — Task 12상태 머신.
 * 기존 TASK_STATUS 5종은 하위 호환을 위해 그대로 두고, Task의 진행 단계는
 * `task.phase`(12종)로 따로 표현한다. 목록 순서가 진행 순서다.
 */
export const TASK_PHASE = {
  REQUESTED: 'REQUESTED',
  MEETING: 'MEETING',
  ASSIGNED: 'ASSIGNED',
  IN_PROGRESS: 'IN_PROGRESS',
  DIFF_READY: 'DIFF_READY',
  REVIEWING: 'REVIEWING',
  NEEDS_FIX: 'NEEDS_FIX',
  WAITING_APPROVAL: 'WAITING_APPROVAL',
  APPROVED: 'APPROVED',
  PR_OPEN: 'PR_OPEN',
  MERGED: 'MERGED',
  DONE: 'DONE',
};

export const TASK_PHASES = [
  { key: 'REQUESTED', n: 1, name: '요청 접수', hint: '요청이 작업으로 계획됨 — 아직 시작 전' },
  { key: 'MEETING', n: 2, name: '회의·분석', hint: '요구사항·UX·디자인을 정리하는 기획 단계' },
  { key: 'ASSIGNED', n: 3, name: '담당 배정', hint: '담당 AI가 배정되고 작업 착수를 기다리는 상태' },
  { key: 'IN_PROGRESS', n: 4, name: '작업 중', hint: '개발·모션 등 실제 작업 단계 진행 중' },
  { key: 'DIFF_READY', n: 5, name: 'Diff 준비', hint: 'GitHub 저장 단계 — 수정안·diff·커밋 준비' },
  { key: 'REVIEWING', n: 6, name: '검수 중', hint: 'QA·테스트·최종 검수 단계' },
  { key: 'NEEDS_FIX', n: 7, name: '수정 필요', hint: '실패·QA FAIL — 수정 작업이 필요한 상태' },
  { key: 'WAITING_APPROVAL', n: 8, name: '승인 대기', hint: '커밋·PR·삭제 등 확인 모달의 승인을 기다리는 상태' },
  { key: 'APPROVED', n: 9, name: '승인 완료', hint: '승인은 났고 반영(PR 생성 등)을 기다리는 상태' },
  { key: 'PR_OPEN', n: 10, name: 'PR 생성', hint: 'PR이 만들어져 검수·병합 대기' },
  { key: 'MERGED', n: 11, name: 'Merge 완료', hint: 'PR이 병합됨 — 최종 완료 전' },
  { key: 'DONE', n: 12, name: '완료', hint: '모든 단계 종료' },
];

export const TASK_PHASE_KEYS = TASK_PHASES.map((p) => p.key);

export const taskPhaseMeta = (key) => TASK_PHASES.find((p) => p.key === key) || null;

export function taskPhaseLabel(key) {
  const meta = taskPhaseMeta(key);
  return meta ? meta.name : key || '—';
}

/** 배지 색 토큰(badge-ok / badge-work / badge-ready / badge-input / badge-fail / badge-skip / badge-api). */
export function taskPhaseTone(key) {
  switch (key) {
    case TASK_PHASE.MEETING:
    case TASK_PHASE.ASSIGNED:
      return 'ready';
    case TASK_PHASE.IN_PROGRESS:
    case TASK_PHASE.WAITING_APPROVAL:
      return 'work';
    case TASK_PHASE.DIFF_READY:
    case TASK_PHASE.REVIEWING:
      return 'input';
    case TASK_PHASE.NEEDS_FIX:
      return 'fail';
    case TASK_PHASE.APPROVED:
    case TASK_PHASE.MERGED:
    case TASK_PHASE.DONE:
      return 'ok';
    case TASK_PHASE.PR_OPEN:
      return 'api';
    default:
      return 'idle';
  }
}

/**
 * 승인 레코드 종류 (`task.approvals[]`).
 * 확인 모달로 승인/거절되는 되돌리기 어려운 동작을 구분한다.
 */
export const APPROVAL_KINDS = [
  { key: 'COMMIT', name: '커밋', hint: '브랜치에 파일 내용을 커밋' },
  { key: 'PR', name: 'PR 생성', hint: 'Pull Request 생성(자동 병합 없음)' },
  { key: 'LARGE_CHANGE', name: '대규모 변경', hint: '200줄 이상 변경' },
  { key: 'FEATURE_REMOVAL', name: '기능 삭제', hint: '기존 기능을 지우는 변경' },
  { key: 'COST_INCREASE', name: '비용 증가', hint: 'API 호출·요금이 늘어나는 변경' },
  { key: 'SECURITY', name: '보안 변경', hint: '권한·토큰·인증 변경' },
  { key: 'MERGE', name: 'Merge', hint: 'PR 병합(원칙상 GitHub에서 수동)' },
  { key: 'DEPLOY', name: '배포', hint: '배포·릴리스' },
  { key: 'TASK_DELETE', name: '작업 삭제', hint: '작업 레코드 삭제' },
  { key: 'STEP_SKIP', name: '단계 건너뛰기', hint: '핸드오프 단계를 건너뜀' },
];

export const APPROVAL_STATUS = { PENDING: 'PENDING', APPROVED: 'APPROVED', REJECTED: 'REJECTED' };

export const approvalKindMeta = (key) => APPROVAL_KINDS.find((k) => k.key === key) || null;
export const approvalKindLabel = (key) => {
  const meta = approvalKindMeta(key);
  return meta ? meta.name : key || '승인';
};

export function approvalStatusLabel(status) {
  if (status === APPROVAL_STATUS.APPROVED) return '승인';
  if (status === APPROVAL_STATUS.REJECTED) return '거절';
  return '대기';
}

/**
 * 기존 데이터에서 task.phase를 추론한다(마이그레이션·자동 동기화의 기준).
 * 우선순위: 완료/차단 → GitHub 병합·PR → 실패·QA FAIL → 승인 대기/완료 →
 * 단계 상태(기획=회의, 개발=작업 중, 저장=Diff 준비, QA·테스트·검수=검수 중).
 */
export function deriveTaskPhase(task) {
  if (!task || typeof task !== 'object') return TASK_PHASE.REQUESTED;
  const steps = Array.isArray(task.steps) ? task.steps : [];
  const gh = task.github || {};
  const approvals = Array.isArray(task.approvals) ? task.approvals : [];

  if (task.status === TASK_STATUS.DONE) return TASK_PHASE.DONE;
  if (task.status === TASK_STATUS.BLOCKED) return TASK_PHASE.NEEDS_FIX;
  if (gh.stage === 'merge' || gh.stage === 'release' || gh.merged) return TASK_PHASE.MERGED;
  if (gh.pr || gh.stage === 'pr') return TASK_PHASE.PR_OPEN;
  if (steps.some((s) => s && s.status === STEP_STATUS.FAILED)) return TASK_PHASE.NEEDS_FIX;
  if (task.qa && task.qa.verdict === QA_VERDICT.FAIL) return TASK_PHASE.NEEDS_FIX;

  const lastApproval = approvals.length ? approvals[approvals.length - 1] : null;
  if (lastApproval && lastApproval.status === APPROVAL_STATUS.PENDING) return TASK_PHASE.WAITING_APPROVAL;
  if (lastApproval && lastApproval.status === APPROVAL_STATUS.APPROVED) {
    const decided = Date.parse(lastApproval.decidedAt || lastApproval.requestedAt || '') || 0;
    const lastStepAt = steps.reduce(
      (m, s) => Math.max(m, Date.parse((s && (s.completedAt || s.startedAt)) || '') || 0),
      0,
    );
    // 승인 뒤에 새 단계 기록이 없을 때만 '승인 완료'로 본다(같은 ms에 끝난 단계도 진행으로 본다).
    if (decided > lastStepAt) return TASK_PHASE.APPROVED;
  }

  if (!steps.length) return task.status === TASK_STATUS.PLANNED ? TASK_PHASE.REQUESTED : TASK_PHASE.IN_PROGRESS;

  const allDone = steps.every(
    (s) => s && (s.status === STEP_STATUS.COMPLETED || s.status === STEP_STATUS.SKIPPED),
  );
  if (allDone) return TASK_PHASE.DONE;
  if (task.status === TASK_STATUS.PLANNED) return TASK_PHASE.REQUESTED;

  const working = steps.find((s) => s && s.status === STEP_STATUS.WORKING);
  const pending =
    steps.find((s) => s && s.status === STEP_STATUS.READY) ||
    steps.find((s) => s && s.status === STEP_STATUS.WAITING_FOR_INPUT);
  const current = working || pending;
  const anyCompleted = steps.some((s) => s && s.status === STEP_STATUS.COMPLETED);
  if (!current) return TASK_PHASE.IN_PROGRESS;
  const key = current.key;
  if (['requirements', 'ux', 'design'].includes(key)) {
    return !working && !anyCompleted ? TASK_PHASE.ASSIGNED : TASK_PHASE.MEETING;
  }
  if (key === 'store') return TASK_PHASE.DIFF_READY;
  if (['qa', 'test', 'review'].includes(key)) return TASK_PHASE.REVIEWING;
  return TASK_PHASE.IN_PROGRESS;
}

/** 기존 시드·저장 Task에 빠진 Phase 3 필드(phase·approvals·phaseHistory)와 v1.11.0 review를 채운다. */
export function normalizeTask(task) {
  if (!task || typeof task !== 'object') return task;
  if (!Array.isArray(task.approvals)) task.approvals = [];
  if (!Array.isArray(task.phaseHistory)) task.phaseHistory = [];
  if (!task.phase || !TASK_PHASE[task.phase]) task.phase = deriveTaskPhase(task);
  // v1.11.0 (Phase 9) — 검수·테스트 실행기 기록(선택 필드, 기존 값 보존). 체크리스트 키 정규화는 reviewEnsure()가 한다.
  if (!task.review || typeof task.review !== 'object' || Array.isArray(task.review)) task.review = {};
  if (typeof task.review.verdict !== 'string') task.review.verdict = '';
  if (typeof task.review.note !== 'string') task.review.note = '';
  if (!Array.isArray(task.review.checklist)) task.review.checklist = [];
  if (!Array.isArray(task.review.tests)) task.review.tests = [];
  if (!Array.isArray(task.review.history)) task.review.history = [];
  if (task.review.ai === undefined) task.review.ai = null;
  return task;
}

export const QA_VERDICT = { PASS: 'PASS', FAIL: 'FAIL', WARNING: 'WARNING' };

export const ISSUE_SEVERITY = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];

/** GitHub workflow tracker — the 10 stages a task walks through on the repo side. */
export const GITHUB_STAGES = [
  { key: 'task', name: 'TASK 생성' },
  { key: 'issue', name: 'GitHub Issue' },
  { key: 'branch', name: 'Feature Branch' },
  { key: 'ai_work', name: 'AI 작업' },
  { key: 'commit', name: 'Commit' },
  { key: 'pr', name: 'Pull Request' },
  { key: 'auto_test', name: 'Automated Test' },
  { key: 'qa', name: 'QA' },
  { key: 'merge', name: 'Merge' },
  { key: 'release', name: 'Release' },
];

/**
 * The 9-step AI OFFICE workflow.
 * Step 6 (모션/영상) is optional and may be skipped.
 */
export const WORKFLOW_STEPS = [
  {
    key: 'requirements',
    name: '요구사항 분석',
    role: 'chatgpt',
    optional: false,
    deliverable: '요구사항 목록 · 범위 / 비범위 · 우선순위 · 리스크',
    focus: '요청을 검증 가능한 요구사항으로 쪼개고, 이번 작업에서 하지 않을 것을 명시한다.',
    minutes: 10,
  },
  {
    key: 'ux',
    name: 'UX 분석',
    role: 'chatgpt',
    optional: false,
    deliverable: '사용자 흐름 · 화면 상태 · 예외 처리 · 수용 기준(AC)',
    focus: '누가 어떤 화면에서 무엇을 하게 되는지 순서로 적고, 빈 상태·오류 상태까지 정의한다.',
    minutes: 10,
  },
  {
    key: 'design',
    name: '디자인',
    role: 'muse',
    optional: false,
    deliverable: '레이아웃 · 색/타이포 · 컴포넌트 상태 · 모바일/PC 시안',
    focus: '기존 톤을 유지하면서 바뀌는 부분만 구체적 수치(px·색상값)로 제안한다.',
    minutes: 15,
  },
  {
    key: 'build',
    name: '개발',
    role: 'pickle1',
    optional: false,
    deliverable: '수정 파일 목록 · 구현 코드 · 변경 요약',
    focus: '기존 기능을 깨지 않게 최소 범위로 구현하고, 바꾼 파일과 이유를 남긴다.',
    minutes: 40,
  },
  {
    key: 'qa',
    name: 'QA',
    role: 'pickle2',
    optional: false,
    deliverable: '15항목 체크리스트 · PASS/FAIL/WARNING · 이슈 목록',
    focus: '실제로 열어 보고 판정한다. 확인하지 못한 항목은 통과로 적지 않는다.',
    minutes: 20,
  },
  {
    key: 'motion',
    name: '모션/영상',
    role: 'kling',
    optional: true,
    deliverable: '모션 시안 · 영상 클립(있는 경우) · 적용 가이드',
    focus: '모션이 필요한 작업일 때만 진행한다. 필요 없으면 건너뛴다.',
    minutes: 15,
  },
  {
    key: 'store',
    name: 'GitHub 저장',
    role: 'github',
    optional: false,
    deliverable: '브랜치 · 커밋 · PR 링크 · 변경 파일',
    focus: '변경을 브랜치에 모으고 PR 본문에 검증 결과를 붙인다.',
    minutes: 10,
  },
  {
    key: 'test',
    name: '테스트',
    role: 'pickle2',
    optional: false,
    deliverable: '390×844 / 1440×900 검증 결과 · 콘솔 오류 수 · 회귀 확인',
    focus: '두 뷰포트에서 가로 넘침 0px, 콘솔 오류 0건을 실제 측정값으로 남긴다.',
    minutes: 15,
  },
  {
    key: 'review',
    name: '최종 검수',
    role: 'chatgpt',
    optional: false,
    deliverable: '수용 기준 대조 · 남은 리스크 · 배포/보류 판단',
    focus: '요구사항과 결과를 한 줄씩 대조하고, 남은 것을 다음 작업으로 넘긴다.',
    minutes: 10,
  },
];

/**
 * 모바일 페르소나 4종 — 15항목 체크리스트와 별도로, 실제 손님이 쓰는 조건에서
 * 화면이 버티는지 확인하는 항목(mobile-agent-testers 참고).
 * 판정은 PENDING / PASS / FAIL / WARNING / N/A.
 */
export const QA_PERSONAS = [
  {
    key: 'large_text',
    label: '큰 글자 200%',
    hint: '브라우저·OS 글자 크기를 200%로 올려도 카드 제목·버튼·배지 문구가 잘리거나 겹치지 않는지 확인합니다.',
  },
  {
    key: 'small_360',
    label: '360px 작은 화면',
    hint: '360×640 뷰포트에서 가로 스크롤 없이 읽히고, 버튼 터치 영역이 44px 이상인지 확인합니다.',
  },
  {
    key: 'dark',
    label: '다크모드',
    hint: '다크 테마에서 대비·테두리·상태색이 읽히고 흰 배경이 남지 않는지 확인합니다.',
  },
  {
    key: 'first_visit',
    label: '첫 방문 초보 사용자',
    hint: '처음 연 사람이 설명 없이 첫 행동(계획 만들기 → 시작)을 찾고 끝까지 갈 수 있는지 확인합니다.',
  },
];

/** The 15 QA checklist items. */
export const QA_CHECKLIST = [
  { key: 'existing', label: '기존 기능 정상 작동' },
  { key: 'new', label: '새로운 기능 정상 작동' },
  { key: 'mobile_ui', label: '모바일 UI' },
  { key: 'pc_ui', label: 'PC UI' },
  { key: 'responsive', label: '반응형' },
  { key: 'buttons', label: '버튼' },
  { key: 'inputs', label: '입력' },
  { key: 'links', label: '링크' },
  { key: 'images', label: '이미지' },
  { key: 'animation', label: '애니메이션' },
  { key: 'console', label: '콘솔 오류' },
  { key: 'performance', label: '성능' },
  { key: 'a11y', label: '접근성' },
  { key: 'urls', label: '기존 URL' },
  { key: 'data', label: '기존 데이터' },
];

/* ── Small helpers ────────────────────────────────────────────────────────── */

let counter = 0;

export function uid(prefix = 'id') {
  counter += 1;
  const stamp = Date.now().toString(36);
  return `${prefix}_${stamp}${counter.toString(36)}`;
}

export function nowIso() {
  return new Date().toISOString();
}

export function taskIdFor(date = new Date(), seq = 1) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `TASK-${y}${m}${d}-${String(seq).padStart(3, '0')}`;
}

/** Local calendar day of an ISO timestamp (createdAt is stored in UTC). */
function localDayKey(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Next TASK id for the local day, guaranteed not to collide with an existing task. */
export function uniqueTaskId(state, date = new Date()) {
  const tasks = (state && state.tasks) || [];
  const today = localDayKey(date);
  let seq = tasks.filter((t) => t.createdAt && localDayKey(t.createdAt) === today).length + 1;
  let id = taskIdFor(date, seq);
  const ids = new Set(tasks.map((t) => t.id));
  while (ids.has(id)) {
    seq += 1;
    id = taskIdFor(date, seq);
  }
  return id;
}

/** Suggest 2–3 avatar initials from a member name (e.g. "까바 피클" → "까피", "Claude" → "CLA"). */
export function suggestInitials(name) {
  const cleaned = String(name || '').trim();
  if (!cleaned) return 'AI';
  const words = cleaned.split(/[\s._-]+/).filter(Boolean);
  if (words.length > 1) {
    return words
      .map((w) => w[0])
      .join('')
      .toUpperCase()
      .slice(0, 3);
  }
  const word = words[0];
  if (/^[A-Za-z0-9]+$/.test(word)) return word.slice(0, 3).toUpperCase();
  return word.slice(0, 2);
}

/** Keep initials 2–3 characters, uppercase; fall back to the name suggestion. */
export function normalizeInitials(value, fallbackName = '') {
  const raw = String(value || '').trim() || suggestInitials(fallbackName);
  const cleaned = raw.replace(/\s+/g, '').toUpperCase().slice(0, 3);
  return cleaned || 'AI';
}

/** Build an id that is unique inside state.team (ASCII slug, never the empty string). */
export function uniqueMemberId(state, name) {
  const base = String(name || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  const root = base ? `ai-${base}` : 'ai-member';
  let id = root;
  let n = 2;
  while ((state.team || []).some((m) => m.id === id)) {
    id = `${root}-${n}`;
    n += 1;
  }
  return id;
}

/* ── Workflow / QA builders ───────────────────────────────────────────────── */

export function makeSteps() {
  return WORKFLOW_STEPS.map((def, i) => ({
    key: def.key,
    index: i + 1,
    name: def.name,
    role: def.role,
    optional: !!def.optional,
    status: i === 0 ? STEP_STATUS.READY : STEP_STATUS.WAITING,
    prompt: null,
    result: null,
    note: '',
    startedAt: null,
    completedAt: null,
    failedReason: '',
    apiError: null,
    apiRun: null,
    // v1.5.0 — 단계별 피드백 재실행 이력 / 병렬·토론 실행 기록
    revisions: [],
    parallel: null,
  }));
}

export function makeQA() {
  return {
    verdict: null,
    verdictNote: '',
    checkedAt: null,
    checklist: QA_CHECKLIST.map((item) => ({ key: item.key, status: 'PENDING', note: '' })),
    personas: QA_PERSONAS.map((p) => ({ key: p.key, status: 'PENDING', note: '' })),
    issues: [],
  };
}

/**
 * 프로젝트 메모리 승격 — 검수에서 확인한 규칙/교정 사항을 rules·doNot에 1클릭 저장.
 * 같은 줄이 이미 있으면 더하지 않고 그 사실을 돌려준다(중복 방지).
 * @returns {{added: boolean, kind: 'rules'|'doNot', text: string, reason: string}}
 */
export function promoteToProjectMemory(project, kind, text) {
  const list = kind === 'doNot' ? 'doNot' : 'rules';
  const line = String(text || '').replace(/\s+/g, ' ').trim();
  if (!project || !project.memory) return { added: false, kind: list, text: line, reason: '프로젝트 메모리가 없습니다.' };
  if (!line) return { added: false, kind: list, text: line, reason: '저장할 문장이 비어 있습니다.' };
  if (!Array.isArray(project.memory[list])) project.memory[list] = [];
  const exists = project.memory[list].some((r) => String(r).replace(/\s+/g, ' ').trim() === line);
  if (exists) return { added: false, kind: list, text: line, reason: '이미 같은 내용이 있습니다.' };
  project.memory[list].push(line);
  return { added: true, kind: list, text: line, reason: '' };
}

export function makeGitHubTrack() {
  return {
    stage: 'task',
    issue: null,
    branch: null,
    commit: null,
    pr: null,
    release: null,
    history: [{ stage: 'task', at: nowIso() }],
  };
}

/* ── Seed: AI team (Connector schema) ─────────────────────────────────────── */

export const SEED_TEAM = [
  {
    id: 'chatgpt',
    name: 'ChatGPT',
    provider: 'OpenAI',
    roles: ['PROJECT MANAGER', 'PLANNER', 'REVIEWER'],
    connectionType: 'MANUAL',
    apiStatus: API_STATUS.NOT_CONNECTED,
    enabled: true,
    endpoint: '',
    model: 'ChatGPT 웹 (수동)',
    instructions:
      '기획·요구사항 정리·UX 분석·최종 검수를 맡는다. AI OFFICE가 만든 작업 카드를 ChatGPT에 붙여 넣고, 답변을 [PASTE RESULT]로 회수한다. API 연동 전까지는 자동 호출하지 않는다.',
    accent: '#10a37f',
    initials: 'GPT',
    webUrl: 'https://chatgpt.com',
  },
  {
    id: 'muse',
    name: 'Muse',
    provider: 'Muse',
    roles: ['DESIGNER'],
    connectionType: 'MANUAL',
    apiStatus: API_STATUS.NOT_CONNECTED,
    enabled: true,
    endpoint: '',
    model: 'Muse 웹 (수동)',
    instructions:
      'UI/UX 시안, 레이아웃, 색·타이포, 컴포넌트 상태를 설계한다. 기존 프로젝트의 디자인 톤(AI/DESIGN.md, AI/UX.md)을 먼저 읽고 바뀌는 부분만 제안한다.',
    accent: '#8b5cf6',
    initials: 'MS',
    webUrl: '',
  },
  {
    id: 'pickle1',
    name: 'Pickle 1',
    provider: 'Pickle',
    roles: ['BUILDER'],
    connectionType: 'MANUAL',
    apiStatus: API_STATUS.NOT_CONNECTED,
    enabled: true,
    endpoint: '',
    model: 'Pickle Code Agent (수동)',
    instructions:
      '실제 코드를 구현한다. 디자인 결과와 프로젝트 규칙(캐시 버전, 무빌드 정적 구조 등)을 지키고, 바꾼 파일·이유·검증 방법을 결과에 남긴다.',
    accent: '#22c55e',
    initials: 'P1',
    webUrl: '',
  },
  {
    id: 'pickle2',
    name: 'Pickle 2',
    provider: 'Pickle',
    roles: ['QA', 'CODE REVIEWER'],
    connectionType: 'MANUAL',
    apiStatus: API_STATUS.NOT_CONNECTED,
    enabled: true,
    endpoint: '',
    model: 'Pickle QA Agent (수동)',
    instructions:
      '15항목 QA 체크리스트로 판정하고, 문제를 Problem / Severity / File / Description / Suggested Fix 형식으로 기록한다. 확인하지 못한 항목은 PASS로 적지 않는다.',
    accent: '#f59e0b',
    initials: 'P2',
    webUrl: '',
  },
  {
    id: 'kling',
    name: 'Kling',
    provider: 'Kling AI',
    roles: ['MOTION', 'VIDEO'],
    connectionType: 'MANUAL',
    apiStatus: API_STATUS.NOT_CONNECTED,
    enabled: true,
    endpoint: '',
    model: 'Kling 웹 (수동)',
    instructions:
      '모션·영상·시각 자산이 필요한 작업에서만 호출한다(6단계, 선택). 필요 없는 작업은 단계를 SKIPPED로 넘긴다.',
    accent: '#ec4899',
    initials: 'KL',
    webUrl: 'https://app.klingai.com',
  },
  {
    id: 'github',
    name: 'GitHub',
    provider: 'GitHub',
    roles: ['SOURCE CONTROL', 'PROJECT STORAGE'],
    connectionType: 'API',
    apiStatus: API_STATUS.UNKNOWN,
    enabled: true,
    endpoint: 'https://api.github.com',
    model: 'REST API v3',
    instructions:
      '공개 저장소는 토큰 없이 읽는다. 쓰기(이슈·PR·커밋·파일 반영)는 사용자가 Settings에서 넣은 PAT가 sessionStorage에 있을 때만 가능하며, 탭을 닫으면 사라진다.',
    accent: '#3b82f6',
    initials: 'GH',
    webUrl: 'https://github.com',
  },
];

/**
 * v1.9.0 (Phase 1) — 4인 팀 프리셋(까비·까바·키링·Muse).
 * 기존 `SEED_TEAM`(ChatGPT·Muse·Pickle 1·Pickle 2·Kling·GitHub) 저장 데이터는
 * 덮어쓰지 않고, `mergeSeedTeam()`이 **없는 id만** 더한다.
 * Muse는 이미 SEED_TEAM에 id `muse`로 있으므로 중복 추가되지 않는다.
 */
export const TEAM_PRESETS = [
  {
    id: 'kkabi',
    name: '까비',
    provider: 'Pickle',
    roles: ['PROJECT MANAGER', 'PLANNER', 'REVIEWER'],
    connectionType: 'MANUAL',
    apiStatus: API_STATUS.NOT_CONNECTED,
    enabled: true,
    endpoint: '',
    model: 'Pickle Agent (@joomingyun7)',
    instructions: PICKLE_KKABI_INSTRUCTIONS,
    accent: '#f59e0b',
    initials: '까비',
    webUrl: '',
    preset: true,
    assignedProjectIds: [],
    permissions: { ...DEFAULT_MEMBER_PERMISSIONS },
  },
  {
    id: 'kkaba',
    name: '까바',
    provider: 'Pickle',
    roles: ['PROJECT MANAGER', 'REVIEWER'],
    connectionType: 'MANUAL',
    apiStatus: API_STATUS.NOT_CONNECTED,
    enabled: true,
    endpoint: '',
    model: 'Pickle Agent (@kkaba1)',
    instructions: PICKLE_KKABA_INSTRUCTIONS,
    accent: '#8b5cf6',
    initials: '까바',
    webUrl: '',
    preset: true,
    assignedProjectIds: [],
    permissions: { ...DEFAULT_MEMBER_PERMISSIONS },
  },
  {
    id: 'kiring',
    name: '키링',
    provider: 'Keyring',
    roles: ['REVIEWER', 'CUSTOM'],
    connectionType: 'MANUAL',
    apiStatus: API_STATUS.NOT_CONNECTED,
    enabled: true,
    endpoint: '',
    model: 'Keyring (수동)',
    instructions: KEYRING_INSTRUCTIONS,
    accent: '#14b8a6',
    initials: '키링',
    webUrl: '',
    preset: true,
    assignedProjectIds: [],
    permissions: { ...DEFAULT_MEMBER_PERMISSIONS },
  },
  {
    id: 'muse',
    name: 'Muse',
    provider: 'Muse',
    roles: ['DESIGNER'],
    connectionType: 'MANUAL',
    apiStatus: API_STATUS.NOT_CONNECTED,
    enabled: true,
    endpoint: '',
    model: 'Muse 웹 (수동)',
    instructions: MUSE_PRESET_INSTRUCTIONS,
    accent: '#8b5cf6',
    initials: 'MS',
    webUrl: '',
    preset: true,
    assignedProjectIds: [],
    permissions: { ...DEFAULT_MEMBER_PERMISSIONS },
  },
];

/** 멤버의 선택 필드(담당 프로젝트·권한·custom·webUrl)를 기존 값은 그대로 두고 채운다. */
export function normalizeMemberFields(member) {
  if (!member || typeof member !== 'object') return member;
  const copy = { ...member };
  if (!Array.isArray(copy.assignedProjectIds)) copy.assignedProjectIds = [];
  copy.permissions = normalizeMemberPermissions(copy.permissions);
  if (copy.custom === undefined) copy.custom = false;
  if (copy.webUrl === undefined) copy.webUrl = '';
  return copy;
}

/**
 * 시드 팀 보존 + 4인 프리셋 merge.
 * - 기존 저장 팀은 절대 덮어쓰지 않는다(이름·지시문·연결 설정·Pickle 1/2 그대로).
 * - 없는 id만 프리셋에서 더하고, 기존 멤버에는 빠진 선택 필드만 채운다.
 * @returns {Array<object>} merged team
 */
export function mergeSeedTeam(existing, presets = TEAM_PRESETS) {
  const base = Array.isArray(existing) ? existing : [];
  const out = base.map((m) => normalizeMemberFields(m));
  const ids = new Set(out.map((m) => m && m.id));
  (presets || []).forEach((preset) => {
    if (!preset || !preset.id || ids.has(preset.id)) return;
    out.push(normalizeMemberFields(JSON.parse(JSON.stringify(preset))));
    ids.add(preset.id);
  });
  return out;
}

/* ── Seed: projects with real project memory ──────────────────────────────── */

export const SEED_PROJECTS = [
  {
    id: 'kkabi-office',
    name: '까비오피스',
    owner: 'narcionv-dev',
    repo: 'kkabi-office',
    branch: 'main',
    stack: 'HTML · CSS · Vanilla JS (무빌드)',
    description:
      '개인 비서 대시보드와 매장 실무 도구. `/` 비서실, `/fx/` 계산기·렌즈 5탭, `/mark/` 누진 마크 검색기(4,783건), `/lens/` 렌즈 가이드, `/dinner/` 저녁 인원 체크.',
    pagesUrl: 'https://narcionv-dev.github.io/kkabi-office/',
    memory: {
      purpose:
        '까비 비서실(사주·적립·응모·브리핑)과 안경원 매장에서 바로 쓰는 무설치·반응형 웹 도구를 한 저장소에서 운영한다.',
      keyPaths: [
        { path: '/ (index.html)', desc: '4개 방 픽셀 오피스 맵, 루틴 카운트다운, PWA 오프라인 캐시' },
        { path: '/fx/ (fx/index.html)', desc: '환율·일반 계산기·렌즈 견적·체험·렌즈 설계 5탭' },
        { path: '/mark/ (mark/index.html)', desc: '누진 마크 검색기 — 카메라 확대경·도형 패드·각인 SVG 도식·출처/굴절률/MFH/검증 필터' },
        { path: 'mark/markings.js', desc: '누진마크 데이터 — 국내 3,883건(6열) + 해외 900건(비측·이측·MFH), 브라우저 로컬' },
        { path: '/lens/ (lens/index.html)', desc: '렌즈·환율·계산기 3탭 호환 버전' },
        { path: '/dinner/ (dinner/index.html)', desc: '근무표 기반 저녁식사 인원 체크' },
        { path: 'sw.js', desc: '모든 페이지 공용 서비스워커 — 코드/에셋 수정 시 CACHE 버전 상향' },
        { path: 'AI/*.md', desc: 'MASTER·CURRENT_TASK·DESIGN·UX·TECHNICAL·CHANGELOG·MARK_COLLECTION(누진마크 공동 수집 가이드)' },
      ],
      rules: [
        '작업 전 대상 파일의 HTML/CSS/JS 구조, localStorage 키, sw.js 캐시 목록을 먼저 확인한다.',
        '의미 있는 변경 뒤 AI/CHANGELOG.md 와 AI/CURRENT_TASK.md(Test Result / Final Result)를 갱신한다.',
        'HTML/CSS/JS/에셋을 고치면 sw.js CACHE 버전을 올린다(AI/*.md만 고칠 때는 올리지 않는다).',
        '무빌드 정적 구조 유지 — 번들러·프레임워크를 임의로 도입하지 않는다.',
        '공동 저장소이므로 작업 시작 전 main 최신 커밋을 동기화한다.',
        '모바일 우선: 390px 가로 넘침 0px, 터치 영역, KO/EN/中文 줄바꿈을 최우선 검증한다.',
        '/mark/ 데이터는 공식 카탈로그 대조 전이면 카탈로그 확인 필요로 두고, 근거 없이 공식 확인으로 승격하지 않는다.',
        '누진마크 수집·검증 기준과 역할 분담은 AI/MARK_COLLECTION.md를 따른다.',
      ],
      doNot: [
        '기존 기능(/, /fx/, /mark/, /lens/, /dinner/) 삭제 및 URL 변경 금지',
        '확인되지 않은 렌즈 제품명·가격·광학 수치 임의 생성 금지',
        '공개 저장소에 개인정보·계정·API 키 포함 금지',
        '요청하지 않은 대규모 리팩터링·외부 라이브러리 추가 금지',
      ],
      design: [
        '/ — 따뜻한 픽셀 레트로(#FFF6E9, Galmuri11 + Noto Sans KR)',
        '/fx/, /mark/, /lens/ — 모던 블루(#f4f6f9 / 다크 #0f172a, 시스템 산세리프)',
        '/dinner/ — 따뜻한 오렌지 미니멀(#FAF7F2 / 다크 #161412, Pretendard)',
      ],
      current:
        'sw.js v77까지 배포. /mark/ 누진 마크 검색기(국내 3,883 + 해외 900 = 4,783건·30개 제조사, 공식 확인 0건 — 전 카드 카탈로그 확인 필요), /fx/(환율·계산기·렌즈 견적·체험·설계), /lens/, /dinner/(명동점 저녁 인원 체크) 운영 중. AI/MARK_COLLECTION.md로 공동 수집 기준을 세움(PR #30). /novel/ 탭은 12-09 PR #18로 되돌려 404 상태.',
    },
    docPaths: [
      'AI/MASTER.md',
      'AI/CURRENT_TASK.md',
      'AI/DESIGN.md',
      'AI/UX.md',
      'AI/TECHNICAL.md',
      'AI/CHANGELOG.md',
      'AI/MARK_COLLECTION.md',
    ],
    seed: true,
  },
  {
    id: 'comic-viewer',
    name: '만화뷰어',
    owner: 'narcionv-dev',
    repo: 'comic-viewer-android',
    branch: 'main',
    stack: 'Kotlin · Jetpack Compose · GitHub Actions APK',
    description:
      '웹 만화 페이지 주소를 넣으면 이미지를 모아 세로로 읽는 안드로이드 앱. main 푸시마다 APK 자동 빌드, 웹소설 리더 포함.',
    pagesUrl: '',
    memory: {
      purpose: '주소만 넣으면 바로 보이는 만화/소설 뷰어를 APK로 배포한다(com.kkabi.comicviewer, minSdk 26).',
      keyPaths: [
        { path: 'core/', desc: '이미지 추출·Referer 로더·다음 화 프리로드·이어보기·보관함·묶음 저장·웹소설 리더' },
        { path: 'ui/', desc: '세로 웹툰/가로 1·2장 뷰어, 회전, 상·하단 바 숨김, 테마' },
        { path: '.github/workflows/build-apk.yml', desc: 'main 푸시 시 APK 아티팩트 생성' },
        { path: 'novel/', desc: '웹소설 리더(스크롤·페이지 넘김 모드)' },
      ],
      rules: [
        'core/는 ui와 무관하게 동작해야 한다 — ui 작업 중에도 빌드는 초록이어야 한다.',
        'core와 ui의 책임을 섞지 않는다. ui는 core API만 호출한다.',
        'APK는 Actions 아티팩트로만 배포하고, 로컬 빌드 산출물을 커밋하지 않는다.',
        '서명 키·local.properties는 저장소에 올리지 않는다.',
      ],
      doNot: [
        'core/ 동작을 깨는 ui 의존성 추가 금지',
        '확인되지 않은 사이트 DOM 셀렉터 하드코딩 금지(추출기 규칙으로 분리)',
        '권한·개인정보를 늘리는 변경은 사용자 확인 없이 금지',
      ],
      design: ['Material 3 기본 컴포넌트, 다크/라이트 테마 토글, 전체화면 읽기 우선'],
      current:
        'PR #17로 보관함·최근 기록 비우기와 묶음 저장 남은 화·이미지 진행 표기까지 반영. main 86dd165, CI `Build APK` 서명 지문 일치.',
    },
    docPaths: [
      'AI/MASTER.md',
      'AI/CURRENT_TASK.md',
      'AI/DESIGN.md',
      'AI/UX.md',
      'AI/TECHNICAL.md',
      'AI/CHANGELOG.md',
    ],
    seed: true,
  },
  {
    id: 'k-meme',
    name: '밈 키보드',
    owner: 'narcionv-dev',
    repo: 'k-meme-android',
    branch: 'main',
    stack: 'Kotlin · Compose · GitHub Actions APK',
    description:
      '한국 밈짤 추천 안드로이드 앱(까비 밈짤). 까바 주개발, 까비가 저장소·CI·PR 검토·병합을 맡는 공동 프로젝트.',
    pagesUrl: '',
    memory: {
      purpose: '상황에 맞는 한국 밈짤을 빠르게 찾아 쓰게 한다(카탈로그 160종, 한국 13 · 해외 12 분류).',
      keyPaths: [
        { path: 'core/MemeCatalog.kt', desc: '카탈로그·분류 필터·인기·비슷한 밈·검색' },
        { path: 'core/MemeMatcher.kt', desc: '낱말 매칭 + 문장 의도 분석 + 자연어 검색' },
        { path: 'core/WebMemeParser.kt', desc: '인터넷 응답 변환·성인물 필터·중복 정리' },
        { path: 'ci/ci.sh', desc: '테스트 → APK 빌드 → 서명 지문 확인 → 아티팩트' },
      ],
      rules: [
        'core 로직은 JVM 테스트가 가능한 순수 Kotlin으로 유지한다(org.json 의존 금지, MiniJson 사용).',
        'CI는 테스트 → APK → 서명 지문 확인 순서를 지킨다.',
        '까바가 주개발이므로 큰 변경은 PR로 올리고 병합 전 검토한다.',
      ],
      doNot: [
        '외부 이미지 소스에 성인물 필터를 우회하는 경로 추가 금지',
        'CI 워크플로우 권한을 넓히는 변경 금지',
      ],
      design: ['Compose Material 3, 짤 중심 그리드, 오버레이 상세/검색 딥링크'],
      current:
        '1.0.9 — 접근성 서비스 제거(Play 프로텍트 대응), 밈 키보드(IME)·오버레이, 인터넷 밈 검색. main 181181e.',
    },
    docPaths: [
      'AI/MASTER.md',
      'AI/CURRENT_TASK.md',
      'AI/DESIGN.md',
      'AI/UX.md',
      'AI/TECHNICAL.md',
      'AI/CHANGELOG.md',
    ],
    seed: true,
  },
  {
    id: 'poke-watchface',
    name: '갤럭시 워치페이스',
    owner: 'narcionv-dev',
    repo: 'poke-watchface',
    branch: 'main',
    stack: 'Watch Face Format v2 (리소스 전용 APK)',
    description:
      '크레파스 손글씨 시계와 1·2세대 포켓몬 96종이 뛰어다니는 Wear OS 워치페이스. 갤럭시 워치5에서 동작.',
    pagesUrl: '',
    memory: {
      purpose: '갤럭시 워치5 시계 화면 목록에 정상으로 뜨는 포켓몬 워치페이스를 만든다.',
      keyPaths: [
        { path: 'app/src/main/res/raw/watchface.xml', desc: 'WFF v2 시계 화면 정의(시간·날짜·날씨·배터리·걸음수)' },
        { path: 'res/', desc: '크레파스 숫자·파스텔 팔레트·포켓몬 스프라이트' },
        { path: '.github/workflows/build.yml', desc: 'WFF APK 빌드·검증' },
      ],
      rules: [
        'Watch Face Format v2 리소스 전용 구조를 유지한다(코드 없는 APK).',
        'Wear OS 5 / One UI Watch 호환을 깨지 않는다.',
        '96종 캐릭터 순환·16초 간격·로밍 범위 같은 기존 움직임 규칙을 유지한다.',
      ],
      doNot: ['WFF를 벗어나는 코드/라이브러리 추가 금지', '확인되지 않은 포켓몬 스프라이트 추가 금지'],
      design: ['모던 픽셀·파스텔, 84px 캐릭터, 110px 시간, 원형 무대'],
      current: '2.3.0(versionCode 12) — 포켓몬 96종·16마리 동시, WFF v2. main 8081772.',
    },
    docPaths: [
      'AI/MASTER.md',
      'AI/CURRENT_TASK.md',
      'AI/DESIGN.md',
      'AI/UX.md',
      'AI/TECHNICAL.md',
      'AI/CHANGELOG.md',
    ],
    seed: true,
  },
  {
    id: 'ai-office',
    name: 'AI OFFICE',
    owner: 'narcionv-dev',
    repo: 'ai-office',
    branch: 'main',
    stack: 'HTML · CSS · Vanilla JS (무빌드)',
    description:
      '여러 AI를 역할별로 연결해 기획→디자인→개발→QA→저장→검수까지 한 흐름으로 굴리는 AI 프로젝트 오케스트레이션 정적 웹앱. 이 앱 자신의 저장소.',
    pagesUrl: 'https://narcionv-dev.github.io/ai-office/',
    memory: {
      purpose:
        '여러 AI의 작업 카드를 만들어 이전 단계 결과를 다음 단계에 이어 주고, QA·GitHub·문서를 한 화면에서 관리한다.',
      keyPaths: [
        { path: 'js/data.js', desc: '스키마·시드(팀·프로젝트·작업)·localStorage 저장/마이그레이션' },
        { path: 'js/planner.js', desc: '자연어 → 프로젝트·요구사항·9단계 계획' },
        { path: 'js/workflow.js', desc: '상태 머신·AI Task Card·이전 결과 주입·QA·수정 작업' },
        { path: 'js/github.js', desc: 'GitHub REST 읽기/쓰기(브랜치·커밋·PR)·시크릿 검사' },
        { path: 'js/llm.js', desc: 'LLM 6종(Anthropic·Gemini·Groq·OpenRouter·OpenAI·xAI) 호출' },
        { path: 'tests/verify.py', desc: '1440×900·390×844 헤드리스 검증' },
      ],
      rules: [
        '무빌드 정적 구조 유지 — 번들러·서버 코드를 임의로 도입하지 않는다.',
        'API 키·PAT는 sessionStorage에만, 코드·문서·백업 JSON에 넣지 않는다.',
        'HTML/CSS/JS를 고치면 ?v= 캐시 버전을 올리고 index.html·js/*.js를 일치시킨다.',
        '시드·docPaths를 추가하면 migrate()가 기존 사용자 상태에 빠진 것만 채우게 한다.',
        '변경 뒤 tests/verify.py 전 항목 통과를 확인하고 AI/CHANGELOG.md를 갱신한다.',
      ],
      doNot: [
        '기본 브랜치 직접 커밋·PR 자동 merge 금지',
        '확인되지 않은 수치·제품명·API 응답 생성 금지',
        '기존 10개 라우트·화면 구조 임의 변경 금지',
      ],
      design: ['라이트/다크 CSS 토큰, 인디고 #4f46e5 포인트, 카드·배지·9단계 스테퍼'],
      current: 'v1.11.1 — PR #10 비차단 메모 3건(AI 검수·워크플로 코드 수정 요청 예산 상한 COST_INCREASE 확인 모달, 워크플로 원클릭 검수 orch-review Diff 문맥 전달, README 예산 기본값 문구). v1.11.0 — Phase 9 검수·테스트 실행기(체크리스트 5종·review_passed/review_failed·테스트 스냅샷·review_failed→NEEDS_FIX→재수정 루프 IN_PROGRESS·canReview 가드 AI 자동 검수) + Phase 10 예상 비용·예산 상한(로컬 추정치·요금제 5구분·세션/작업 누적·COST_INCREASE 확인 모달) + Phase 11 통합 오케스트레이션(9단계 상태바·다음 권장 액션·원클릭 API 실행, 커밋/PR/Merge는 확인 모달) + PR #9 비차단 메모 2건(hasSpeakerHead 괄호·조각 형태, parseCodeWorkResult structured 핵심 라벨 확인). v1.10.0 Phase 6(이 파일 AI에게 수정 요청·[코드 작업 결과] 템플릿·scopeFiles 밖 파일 경고 배지·멤버 canWrite/canReview/canCommit·담당 프로젝트 가드) + PR #8 비차단 메모 4건(memberStatus 오류 우선·삭제한 시드 멤버 재추가 방지·speaker-prefix 중복 제거·kkabi 별칭 마스킹 분리). v1.9.0 Phase 1(AI 멤버 담당 프로젝트·권한, 렌더 시 파생 AI 상태 6종) + Phase 2 1단계(#/meeting AI 회의실, js/notion.js 안건 초안 11항목 — 수동 복사/2단계 API 예정), v1.8.0 Task 12상태 머신(task.phase)·localStorage 단일 브라우저 락(js/locks.js)·승인 레코드·작업 로그 MD, v1.7.0 로컬 AI 브리지·비교 모드·Idempotency-Key, v1.6.0 PIN 키 번들·무료 API 상태판·노션 양식·Worker 릴레이, v1.5.0 병렬·토론·재실행·페르소나 QA 포함. 11개 라우트·시드 프로젝트 6개·AI 문서 6종, GitHub 워크플로(PR), LLM 8종(무료 5·유료 3), 429 폴백·0원 무료 팀.',
    },
    docPaths: [
      'AI/MASTER.md',
      'AI/CURRENT_TASK.md',
      'AI/DESIGN.md',
      'AI/UX.md',
      'AI/TECHNICAL.md',
      'AI/CHANGELOG.md',
    ],
    seed: true,
  },
  {
    id: 'option-pro',
    name: '단초점 렌즈 가이드',
    owner: 'narcion-spec',
    repo: 'option-pro',
    branch: 'main',
    stack: '정적 웹 페이지 · GitHub Pages (까바 측 관리)',
    description:
      '까바 측이 관리하는 단초점 렌즈 가이드 웹 페이지(/single-vision/). 까비오피스 /fx/ 헤더에서 바로가기로 연결된다.',
    pagesUrl: 'https://narcion-spec.github.io/option-pro/single-vision/',
    memory: {
      purpose: '매장에서 단초점 렌즈를 손님께 설명할 때 쓰는 가이드 페이지(까바 측 관리 저장소).',
      keyPaths: [{ path: '/single-vision/', desc: '단초점 렌즈 가이드 페이지' }],
      rules: [
        '까바 측이 관리하는 저장소다 — 이쪽에서 직접 수정하지 않고, 변경이 필요하면 까바 측에 요청한다.',
        '연결은 까비오피스 /fx/ 헤더의 바로가기 링크 하나뿐이다.',
      ],
      doNot: [
        '이 저장소에 AI/ 문서를 만들거나 main에 직접 커밋하지 않는다(접근·관리 주체가 다름)',
        '확인되지 않은 렌즈 가격·스펙을 이 앱에서 만들어 넣지 않는다',
      ],
      design: ['까바 측 페이지의 기존 톤을 그대로 둔다'],
      current: '까바 측 관리 — 이 앱은 링크와 메모만 보관한다(docPaths 없음).',
    },
    docPaths: [],
    seed: true,
  },
];

/* ── Seed: example tasks ──────────────────────────────────────────────────── */

const seedTaskA = (() => {
  const steps = makeSteps();
  const results = [
    `[요구사항 분석 · ChatGPT]\n\n목표: /fx/ 「렌즈 설계」 탭에서 DBL(동공간 거리) 슬라이더 조작 시 광학 단면이 즉시 반응하도록 마감한다.\n\n범위\n1. DBL 슬라이더 40~70mm, 1mm 단위\n2. 값 변경 시 렌즈 두 개 간격·테두리 두께 표시 갱신\n3. 모바일에서 슬라이더 터치 영역 44px 이상\n\n비범위\n- 렌즈 등급/가격 로직 변경 없음\n- 새 탭 추가 없음\n\n리스크: 슬라이더 input 이벤트마다 전체 SVG를 다시 그리면 모바일에서 끊길 수 있음 → rAF 스로틀 필요.`,
    `[UX 분석 · ChatGPT]\n\n흐름: 손님이 「렌즈 설계」 탭 진입 → 도수 선택 → DBL 슬라이더 조작 → 단면 변화 확인 → 견적 확인.\n\n상태\n- 기본값 62mm, 단계 표시 0.5mm\n- 값 라벨은 슬라이더 오른쪽에 항상 노출\n- 모바일: 슬라이더 아래 현재 값 요약 1줄\n\n수용 기준(AC)\n- [ ] 슬라이더 조작 시 60fps 체감(프레임 드랍 없음)\n- [ ] 값 변경이 단면 그림과 텍스트에 동시 반영\n- [ ] 390px에서 가로 넘침 0px`,
    `[디자인 · Muse]\n\n- 슬라이더 트랙 높이 6px, 썸 20px(모바일 24px), 액티브 색 #2563eb\n- 값 라벨: 13px / 600 / tabular-nums, 우측 정렬 고정폭 52px\n- 단면 변화 구간은 2px 점선 가이드 + 120ms ease-out\n- 다크 모드: 트랙 #1e293b, 썸 #60a5fa\n- 모바일에서 슬라이더-단면 사이 간격 12px 유지`,
    `[개발 · Pickle 1]\n\n변경 파일\n- fx/index.html — DBL 슬라이더 마크업에 output 라벨 추가\n- fx/lens-design.js — setDbl() 추가, requestAnimationFrame 스로틀\n- fx/index.css — 슬라이더 트랙/썸·라벨 스타일(라이트/다크)\n- sw.js — CACHE v58 → v59\n\n구현\n- input 이벤트에서 값을 즉시 라벨에 반영하고, SVG 재계산은 rAF로 1프레임 1회만 수행\n- 기존 견적 계산 함수는 건드리지 않고 dbl 변수만 주입\n\n검증\n- 390px / 1440px에서 가로 넘침 0px\n- 콘솔 오류 0건(로컬 확인)`,
  ];
  results.forEach((r, i) => {
    steps[i].result = r;
    steps[i].status = STEP_STATUS.COMPLETED;
    steps[i].startedAt = `2026-12-10T0${9 + Math.floor(i / 3)}:${String(20 + (i % 3) * 12).padStart(2, '0')}:00+09:00`;
    steps[i].completedAt = steps[i].startedAt;
  });
  steps[4].status = STEP_STATUS.READY;
  return {
    id: 'TASK-20261210-001',
    title: '렌즈 설계 탭 DBL 슬라이더 마감',
    goal: '/fx/ 「렌즈 설계」 탭의 DBL 슬라이더를 손님이 매장에서 바로 쓸 수 있는 수준으로 마감한다.',
    priority: 'HIGH',
    type: 'IMPROVE',
    projectId: 'kkabi-office',
    status: TASK_STATUS.RUNNING,
    createdAt: '2026-12-10T09:12:00+09:00',
    startedAt: '2026-12-10T09:20:00+09:00',
    completedAt: null,
    requirements: [
      'DBL 슬라이더 40~70mm · 1mm 단위 · 기본 62mm',
      '값 변경 시 광학 단면과 라벨이 즉시 갱신',
      '모바일 터치 영역 44px 이상, 390px 가로 넘침 0px',
      '기존 견적 계산 로직 변경 없음',
      '코드 변경 시 sw.js CACHE 버전 상향',
    ],
    doNot: [
      '기존 기능(/, /fx/, /lens/, /dinner/) 삭제 및 URL 변경 금지',
      '확인되지 않은 렌즈 제품명·가격·광학 수치 임의 생성 금지',
      '요청 범위 밖 대규모 리팩터링 금지',
    ],
    acceptance: [
      '390×844 / 1440×900 가로 넘침 0px',
      '콘솔 오류 0건',
      '기존 5탭 정상 동작',
      'sw.js 캐시 버전 반영',
    ],
    tags: ['렌즈 설계', 'fx', '슬라이더'],
    scopeFiles: ['fx/index.html', 'fx/index.css', 'fx/lens-design.js', 'sw.js'],
    needsMotion: false,
    source: 'COMMAND_CENTER',
    seed: true,
    steps,
    github: {
      stage: 'ai_work',
      issue: null,
      branch: 'feat/fx-dbl-slider',
      commit: null,
      pr: null,
      release: null,
      history: [
        { stage: 'task', at: '2026-12-10T09:12:00+09:00' },
        { stage: 'branch', at: '2026-12-10T09:26:00+09:00' },
        { stage: 'ai_work', at: '2026-12-10T09:30:00+09:00' },
      ],
    },
    qa: makeQA(),
  };
})();

const seedTaskB = (() => {
  const steps = makeSteps();
  const results = [
    '[요구사항 분석] /novel/ 소설 탭을 되돌린 뒤 남은 참조(링크·서비스워커 캐시)까지 정리한다. 범위: 링크 제거, 캐시 버전 상향, 문서 갱신.',
    '[UX 분석] 사용자가 홈에서 소설 탭을 보지 못하게 되고, 기존 /novel/ URL은 404로 안내된다. 계산기·렌즈 바로가기는 유지 여부를 확인한다.',
    '[디자인] 홈 상단 메뉴바(.onav) 제거 상태 유지. 계산기·렌즈 바로가기를 되살릴 경우 기존 톤 그대로.',
    '[개발] index.html에서 소설 링크 제거, sw.js CACHE 상향, AI/CHANGELOG.md 기록. 되돌림 커밋 4acf9d8 기준.',
    '[QA] 15항목 확인 — 기존 3개 방·계산기·렌즈 정상, 콘솔 오류 0건, /novel/ 404 확인. 판정 PASS.',
    null,
    '[GitHub 저장] PR #18 병합(4acf9d8). 트리가 6a38d1f와 동일해짐.',
    '[테스트] 390/1440 넘침 0px, 라이브 페이지 HTTP 200.',
    '[최종 검수] 요구사항 대조 완료. 계산기·렌즈 바로가기 복구 여부는 사용자 답 대기로 남김.',
  ];
  steps.forEach((s, i) => {
    if (i === 5) {
      s.status = STEP_STATUS.SKIPPED;
      s.note = '모션/영상 불필요 — 되돌리기 작업';
      return;
    }
    s.result = results[i];
    s.status = STEP_STATUS.COMPLETED;
    s.startedAt = `2026-12-09T1${5 + (i % 2)}:${String(10 + i * 3).padStart(2, '0')}:00+09:00`;
    s.completedAt = s.startedAt;
  });
  const qa = makeQA();
  qa.verdict = QA_VERDICT.PASS;
  qa.verdictNote = '기존 방 3개·계산기·렌즈 정상, /novel/ 404 의도된 상태.';
  qa.checkedAt = '2026-12-09T16:20:00+09:00';
  qa.checklist = qa.checklist.map((c) => ({ ...c, status: c.key === 'animation' ? 'N/A' : 'PASS' }));
  return {
    id: 'TASK-20261209-002',
    title: '까비오피스 소설 탭 되돌리기',
    goal: '/novel/ 탭과 상단 메뉴바를 되돌리고 저장소 상태를 6a38d1f와 같게 만든다.',
    priority: 'HIGH',
    type: 'FIX',
    projectId: 'kkabi-office',
    status: TASK_STATUS.DONE,
    createdAt: '2026-12-09T15:58:00+09:00',
    startedAt: '2026-12-09T16:00:00+09:00',
    completedAt: '2026-12-09T16:22:00+09:00',
    requirements: ['/novel/ 관련 링크·파일 제거', 'sw.js CACHE 버전 상향', 'AI/CHANGELOG.md 기록'],
    doNot: ['기존 기능(/, /fx/, /lens/, /dinner/) 삭제 금지', '다른 사람의 커밋 revert 금지'],
    acceptance: ['라이브 /novel/ 404', '기존 3개 방 정상', '콘솔 오류 0건'],
    tags: ['되돌리기', 'novel'],
    scopeFiles: ['index.html', 'sw.js', 'AI/CHANGELOG.md'],
    needsMotion: false,
    source: 'COMMAND_CENTER',
    seed: true,
    steps,
    github: {
      stage: 'merge',
      issue: null,
      branch: 'revert/novel-tab',
      commit: '4acf9d8',
      pr: 18,
      release: null,
      history: [
        { stage: 'task', at: '2026-12-09T15:58:00+09:00' },
        { stage: 'branch', at: '2026-12-09T16:00:00+09:00' },
        { stage: 'pr', at: '2026-12-09T16:14:00+09:00' },
        { stage: 'qa', at: '2026-12-09T16:20:00+09:00' },
        { stage: 'merge', at: '2026-12-09T16:22:00+09:00' },
      ],
    },
    qa,
  };
})();

const seedTaskC = (() => ({
  id: 'TASK-20261212-001',
  title: '밈 키보드 검색 결과 정렬 개선',
  goal: '자연어 검색 결과에서 인기·최신 밈이 상위에 오도록 정렬 기준을 정리한다.',
  priority: 'MEDIUM',
  type: 'IMPROVE',
  projectId: 'k-meme',
  status: TASK_STATUS.PLANNED,
  createdAt: '2026-12-12T21:40:00+09:00',
  startedAt: null,
  completedAt: null,
  requirements: [
    '검색 점수 → 인기 → 최신 순으로 정렬 기준 명확화',
    '기존 카탈로그 160종·분류 25종 데이터 변경 없음',
    'core/MemeMatcher.kt 단위 테스트 추가',
  ],
  doNot: ['성인물 필터 우회 경로 추가 금지', 'CI 권한 확대 금지'],
  acceptance: ['기존 검색 결과 회귀 없음', 'JVM 테스트 통과', 'APK 빌드 초록'],
  tags: ['검색', '정렬', 'kotlin'],
  scopeFiles: ['core/MemeMatcher.kt', 'core/MemeCatalog.kt'],
  needsMotion: false,
  source: 'COMMAND_CENTER',
  seed: true,
  steps: makeSteps(),
  github: makeGitHubTrack(),
  qa: makeQA(),
}))();

/* 2026-12-15 — 누진마크 공동 수집·검증(까비·까바·Muse·키링·사용자) */
const seedTaskD = (() => {
  const steps = makeSteps();
  steps[0].role = 'pickle1';
  steps[0].status = STEP_STATUS.COMPLETED;
  steps[0].startedAt = '2026-12-15T08:50:00+09:00';
  steps[0].completedAt = '2026-12-15T09:20:00+09:00';
  steps[0].result = [
    '[요구사항 분석 · 까비 + 까바]',
    '',
    '목표: /mark/ 누진 마크 검색기 4,783건(국내 3,883 + 해외 Clic-Optic 900 · 30개 제조사) 중 제조사 공식 카탈로그 대조를 마친 항목 0건을, 근거가 남는 방식으로 늘린다. 1차 범위는 국내 다빈도 브랜드.',
    '',
    '수집 대상(우선순위)',
    '1) 국내 다빈도: 케미(케미렌즈) · 한미 · 대명(대명광학) · 에실로 · 자이스 · 호야 · 니콘 · 토카이 · 세이코',
    '2) 해외 공개 자료: Clic-Optic · Grez Optic (Clic-Optic 900건은 이미 수집됨)',
    '3) 공식 자료: 제조사 카탈로그·식별표·가격표 PDF, 매장 실물 카탈로그 사진',
    '- 첫 작업은 「유통 브랜드 ↔ 데이터 제조사」 대조표다(예: /fx/ 견적의 “한미”가 /mark/ 의 어느 제조사 표기와 같은지). 표 없이는 “없는 브랜드”와 “이름이 다른 브랜드”를 구분할 수 없다.',
    '',
    '데이터 스키마(6열 + 출처)',
    '- 국내 OPTICIAN_MARKINGS_KR.r = [제조사idx, 제품명idx, 굴절률, 소비자가, 누진대, 누진마크] + 출처(카탈로그명·연도) 기록',
    '- 해외 OPTICIAN_MARKINGS = { b, n, ns[](비측), ax[](이측), tp, i, m, f(MFH) } + 출처',
    '- 화면 파생 필드는 mark/index.html 의 makeItem() 이 만든다(markRaw·idxNum·mfhMin·verified)',
    '',
    '검증 원칙',
    '- 빈 값·누진대 “-” 는 그대로 둔다. 그럴듯한 수치로 채우지 않는다',
    '- 공식 확인 승격은 OFFICIAL_VERIFIED 에 “출처|제조사|제품명|각인” 키를 넣고, 커밋·PR 에 근거(카탈로그명·연도·페이지)를 적는다',
    '- 국내 “국내 유통 · 원문 대조” 배지는 엑셀 원문 대조일 뿐 공식 확인이 아니다',
    '',
    '역할 분담',
    '- 사용자(주민균): 실물 카탈로그·식별표 PDF/사진, 국내 유통 브랜드명 확인, 현장 대조 결과 제보',
    '- 까바(@kkaba1): 해외 공개 자료 수집, 수집분 데이터 병합, /mark/ 기능 PR',
    '- 까비: 국내 엑셀 6열 정규화, 교차 검수·병합, sw.js 캐시·Pages 배포, 라이브 검증',
    '- Muse: SVG 각인 도식·출처/버전 배지·후보 비교 화면, 스키마 검수',
    '- 키링: 매장 카운터 실무 검수(안경사/착용자 시점 토글, ADD 판독 팁)',
    '',
    '이번 단계 산출물',
    '- 공통 기준 문서 AI/MARK_COLLECTION.md (kkabi-office PR #30 병합) — 목적·역할·우선순위·스키마·승격 절차',
    '- 수집 대상 브랜드 목록 · 데이터 스키마 · 역할 분담 확정',
  ].join('\n');
  steps[1].status = STEP_STATUS.READY;
  return {
    id: 'TASK-20261215-002',
    title: '누진마크 수집·검증 및 공식 카탈로그 대조 (공동 협업)',
    goal:
      '/mark/ 누진 마크 검색기 4,783건 가운데 공식 카탈로그 대조 0건을 근거 있는 항목부터 채우고, 국내·해외 다빈도 브랜드를 까비·까바·Muse·키링·사용자가 나눠 수집·정규화한다.',
    priority: 'HIGH',
    type: 'FEATURE',
    projectId: 'kkabi-office',
    status: TASK_STATUS.RUNNING,
    createdAt: '2026-12-15T08:50:00+09:00',
    startedAt: '2026-12-15T08:50:00+09:00',
    completedAt: null,
    requirements: [
      '국내·해외 다빈도 브랜드(케미·한미·대명·에실로·자이스·호야·니콘·토카이·세이코 + Clic-Optic·Grez Optic) 공식 식별표·카탈로그 수집',
      '6열(제조사·제품명·굴절률·비측 각인·이측 각인·누진대) + MFH + 출처(카탈로그명·연도) 스키마로 정규화',
      '/mark/ 카드의 “공식 확인” 배지 승격 — 근거(카탈로그명·연도·페이지) 없는 승격 금지',
      '도형 패드 건수·정렬(국내 우선)·굴절률 1.53 구간 분리 개선 반영',
      '역할 분담(사용자·까바·까비·Muse·키링)을 AI/MARK_COLLECTION.md 기준으로 유지',
    ],
    doNot: [
      '근거 없는 “공식 확인” 승격 금지',
      '빈 값·누진대 “-” 를 임의 수치로 채우지 않는다',
      '기존 검색·필터·카메라 확대경·각인 도식 기능 삭제 금지',
      '공개 저장소에 개인정보(카탈로그 사진 속 손님 이름·연락처) 포함 금지',
    ],
    acceptance: [
      '390×844 / 1440×900 × KO/EN/中文 가로 넘침 0px, 콘솔·페이지 오류 0건',
      '기존 4,783건 검색 결과 회귀 없음',
      '승격 항목마다 근거(카탈로그명·연도·페이지)가 PR·커밋에 남아 있음',
      '코드 변경 시 sw.js 캐시 버전 상향',
    ],
    tags: ['누진마크', 'mark', '데이터 수집', '공동 협업'],
    scopeFiles: ['mark/markings.js', 'mark/index.html', 'AI/MARK_COLLECTION.md', 'sw.js'],
    needsMotion: false,
    source: 'COMMAND_CENTER',
    seed: true,
    steps,
    github: makeGitHubTrack(),
    qa: makeQA(),
  };
})();

export const SEED_TASKS = [seedTaskD, seedTaskA, seedTaskB, seedTaskC];

/* ── Seed: activity & notifications ───────────────────────────────────────── */

export const SEED_ACTIVITY = [
  {
    id: 'act_seed_01',
    ts: '2026-12-12T21:40:00+09:00',
    type: 'TASK_PLANNED',
    level: 'info',
    actor: 'user',
    taskId: 'TASK-20261212-001',
    message: '「밈 키보드 검색 결과 정렬 개선」 계획이 생성되었습니다 (9단계).',
  },
  {
    id: 'act_seed_02',
    ts: '2026-12-10T13:20:00+09:00',
    type: 'STEP_DONE',
    level: 'success',
    actor: 'pickle1',
    taskId: 'TASK-20261210-001',
    message: '4단계 개발 결과가 등록되었습니다 — 다음은 QA(Pickle 2).',
  },
  {
    id: 'act_seed_03',
    ts: '2026-12-10T13:10:00+09:00',
    type: 'PROMPT_COPIED',
    level: 'info',
    actor: 'pickle1',
    taskId: 'TASK-20261210-001',
    message: '3단계 결과를 포함한 작업 카드를 복사했습니다 (Muse → Pickle 1).',
  },
  {
    id: 'act_seed_04',
    ts: '2026-12-09T16:22:00+09:00',
    type: 'TASK_DONE',
    level: 'success',
    actor: 'github',
    taskId: 'TASK-20261209-002',
    message: '「까비오피스 소설 탭 되돌리기」 완료 — PR #18 병합.',
  },
  {
    id: 'act_seed_05',
    ts: '2026-12-09T16:20:00+09:00',
    type: 'QA_PASS',
    level: 'success',
    actor: 'pickle2',
    taskId: 'TASK-20261209-002',
    message: 'QA 판정 PASS — 15항목 중 14 PASS / 1 N/A.',
  },
];

export const SEED_NOTIFICATIONS = [
  {
    id: 'ntf_seed_01',
    ts: '2026-12-10T13:20:00+09:00',
    level: 'info',
    read: false,
    taskId: 'TASK-20261210-001',
    message: 'TASK-20261210-001 · 5단계 QA(Pickle 2)가 대기 중입니다. 작업 카드를 복사해 붙여 넣으세요.',
  },
  {
    id: 'ntf_seed_02',
    ts: '2026-12-09T16:22:00+09:00',
    level: 'success',
    read: true,
    taskId: 'TASK-20261209-002',
    message: 'TASK-20261209-002 완료 — PR #18 병합, 라이브 404 확인.',
  },
];

/* ── State ────────────────────────────────────────────────────────────────── */

export function defaultState() {
  return {
    version: SCHEMA_VERSION,
    ui: {
      theme: 'dark',
      activeTab: 'dashboard',
      lastProjectId: 'kkabi-office',
      qaTaskId: 'TASK-20261210-001',
      ghProjectId: 'kkabi-office',
    },
    settings: {
      defaultProjectId: 'kkabi-office',
      confirmBeforeSkip: true,
      autoCopyPrompt: false,
      autoFallback: true,
      // v1.6.0 — #/tasks 노션 토론방 [이름] 머리말 기본값
      authorName: '까바',
      // v1.7.0 — Idempotency-Key 헤더를 안전한 경로(로컬 브리지·릴레이) 밖의
      // 직접 호출에도 보낼지. 공개 프로바이더의 CORS 허용 목록에 없으면 preflight가
      // 막히므로 기본은 끔(클라이언트 기록·중복 차단은 그대로 동작).
      idempotencyHeader: false,
      // v1.11.0 (Phase 10) — 세션/작업 누적 예상 비용이 이 값(USD) 이상이면 실행 전 확인 모달.
      // 0이면 경고 비활성. 로컬 추정치 기준이다.
      budgetWarnUsd: 1,
    },
    // v1.9.0 (Phase 1) — 기존 SEED_TEAM 6명 + 없는 4인 프리셋 id만 merge(Muse 중복 없음)
    team: mergeSeedTeam(JSON.parse(JSON.stringify(SEED_TEAM)), TEAM_PRESETS),
    projects: JSON.parse(JSON.stringify(SEED_PROJECTS)),
    // v1.8.0 — 시드 Task에도 phase·approvals·phaseHistory를 채운다.
    tasks: JSON.parse(JSON.stringify(SEED_TASKS)).map(normalizeTask),
    plans: [],
    activity: JSON.parse(JSON.stringify(SEED_ACTIVITY)),
    notifications: JSON.parse(JSON.stringify(SEED_NOTIFICATIONS)),
    docs: {}, // projectId -> { path: { content, sha, fetchedAt } }
    // v1.8.0 — localStorage 단일 브라우저 파일 락: { [projectId]: { [path]: lock } }
    locks: {},
    // v1.9.0 — 작업과 무관한(직접 워크플로) 승인 원장. 항상 배열로 보장한다.
    approvals: [],
    // v1.11.0 (Phase 10) — API 실행 누적 예상 비용 기록(로컬 추정치). 키는 들어가지 않는다.
    cost: { records: [] },
    // v1.10.0 — 시드 팀(SEED_TEAM 6 + TEAM_PRESETS 4)은 새 상태에만 넣고,
    // 사용자가 삭제한 멤버가 새로고침마다 되살아나지 않도록 1회 merge 완료 표시를 남긴다.
    meta: { createdAt: nowIso(), lastSavedAt: null, githubRateLimit: null, teamSeedMerged: true },
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw);
    return migrate(parsed);
  } catch (err) {
    console.warn('[AI OFFICE] 저장된 상태를 읽지 못했습니다. 기본값으로 시작합니다.', err);
    return defaultState();
  }
}

function migrate(state) {
  const base = defaultState();
  const savedMeta = state && typeof state.meta === 'object' && state.meta ? state.meta : {};
  // v1.10.0 (PR #8 메모 ②) — 시드 팀 merge는 신규 상태/최초 1회 업그레이드 때만 한다.
  // 이미 한 번 merge된 저장 상태에서는 사용자가 삭제한 기본 시드 멤버를 다시 넣지 않는다.
  const teamSeedMerged = savedMeta.teamSeedMerged === true;
  const merged = { ...base, ...state };
  merged.ui = { ...base.ui, ...(state.ui || {}) };
  merged.settings = { ...base.settings, ...(state.settings || {}) };
  merged.meta = { ...base.meta, ...(state.meta || {}) };
  if (!Array.isArray(merged.team) || !merged.team.length) {
    merged.team = base.team.map((m) => normalizeMemberFields(m));
  } else {
    // Older saved states have no webUrl/custom. Fill honest defaults: seed links are
    // restored only when the field was never set, and no link is invented.
    merged.team = merged.team.map((m) => {
      const seed = base.team.find((x) => x.id === m.id);
      return normalizeMemberFields({
        ...m,
        custom: m.custom === undefined ? false : m.custom,
        webUrl: m.webUrl === undefined ? (seed ? seed.webUrl : '') : m.webUrl,
      });
    });
    if (!teamSeedMerged) {
      // v1.10.0 — 최초 1회 업그레이드: 기존 저장 팀(SEED_TEAM 6명·Pickle 1/2 포함)은 그대로 두고
      // 없는 4인 프리셋 id(까비·까바·키링·Muse)만 더한다. 삭제된 SEED_TEAM 항목은 되살리지 않는다.
      merged.team = mergeSeedTeam(merged.team, TEAM_PRESETS);
    }
    // teamSeedMerged === true 이면 필드 정규화만 하고 멤버를 더하지 않는다(삭제 존중).
  }
  merged.meta.teamSeedMerged = true;
  if (!Array.isArray(merged.projects) || !merged.projects.length) merged.projects = base.projects;
  else merged.projects = mergeSeedProjects(merged.projects, base.projects);
  if (!Array.isArray(merged.tasks)) merged.tasks = base.tasks;
  else merged.tasks = mergeSeedTasks(merged.tasks, base.tasks);
  // v1.8.0 — 기존 저장 Task도 phase를 추론하고 approvals·phaseHistory를 채운다.
  merged.tasks = merged.tasks.map(normalizeTask);
  if (!Array.isArray(merged.activity)) merged.activity = [];
  if (!Array.isArray(merged.notifications)) merged.notifications = [];
  if (!Array.isArray(merged.plans)) merged.plans = [];
  if (!merged.docs || typeof merged.docs !== 'object') merged.docs = {};
  if (!merged.locks || typeof merged.locks !== 'object' || Array.isArray(merged.locks)) merged.locks = {};
  // v1.9.0 (Phase 3 비차단 정리) — state.approvals[]와 task.approvals[] 초기화를 빠짐없이 보장
  if (!Array.isArray(merged.approvals)) merged.approvals = [];
  // v1.11.0 (Phase 10) — 누적 예상 비용 기록(기존 상태에는 없으므로 빈 배열로 보장)
  if (!merged.cost || typeof merged.cost !== 'object' || Array.isArray(merged.cost)) merged.cost = { records: [] };
  if (!Array.isArray(merged.cost.records)) merged.cost.records = [];
  merged.tasks = merged.tasks.map((t) => {
    if (t && typeof t === 'object' && !Array.isArray(t.approvals)) t.approvals = [];
    return normalizeTask(t);
  });
  merged.version = SCHEMA_VERSION;
  return merged;
}

/**
 * 기존 저장 상태에 새 시드 프로젝트와 빠진 docPaths(AI/*.md)를 보충한다.
 * 사용자가 고친 이름·메모·작업은 덮어쓰지 않고, 없던 항목만 더한다.
 */
function mergeSeedProjects(existing, seeds) {
  const sameProject = (p, s) => p.id === s.id || (p.owner === s.owner && p.repo === s.repo);
  const out = existing.map((p) => {
    const seed = seeds.find((s) => sameProject(p, s));
    if (!seed) return p;
    const docPaths = Array.isArray(p.docPaths) ? p.docPaths.slice() : [];
    for (const path of seed.docPaths || []) if (!docPaths.includes(path)) docPaths.push(path);
    return { ...p, docPaths, seed: p.seed === undefined ? seed.seed : p.seed };
  });
  for (const seed of seeds) {
    if (!out.some((p) => sameProject(p, seed))) out.push(JSON.parse(JSON.stringify(seed)));
  }
  return out;
}

/**
 * 기존 저장 상태에 없는 새 시드 작업만 더한다(같은 id는 건드리지 않는다).
 * 사용자가 만든 작업·바꾼 단계·메모는 그대로 두고, 없던 시드 작업만 앞에 붙인다.
 */
function mergeSeedTasks(existing, seeds) {
  const ids = new Set(existing.map((t) => t && t.id));
  const added = seeds.filter((s) => s && s.id && !ids.has(s.id));
  return [...added.map((s) => JSON.parse(JSON.stringify(s))), ...existing];
}

export function saveState(state) {
  state.meta.lastSavedAt = nowIso();
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch (err) {
    console.warn('[AI OFFICE] 저장 실패(용량 초과 가능).', err);
    return false;
  }
}

export function resetState() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch (err) {
    console.warn('[AI OFFICE] 초기화 실패', err);
  }
  return defaultState();
}

export function exportState(state) {
  return JSON.stringify(
    {
      app: 'AI OFFICE',
      schema: SCHEMA_VERSION,
      exportedAt: nowIso(),
      state,
    },
    null,
    2,
  );
}

export function importState(json) {
  const data = typeof json === 'string' ? JSON.parse(json) : json;
  const state = data && data.state ? data.state : data;
  if (!state || !Array.isArray(state.tasks) || !Array.isArray(state.projects)) {
    throw new Error('AI OFFICE 백업 형식이 아닙니다 (projects/tasks 누락).');
  }
  return migrate(state);
}

/* ── Lookups (pure, used by planner/workflow/app) ─────────────────────────── */

export function memberById(state, id) {
  return (state.team || []).find((m) => m.id === id) || null;
}

export function projectById(state, id) {
  return (state.projects || []).find((p) => p.id === id) || null;
}

export function taskById(state, id) {
  return (state.tasks || []).find((t) => t.id === id) || null;
}

export function roleLabel(state, memberId) {
  const m = memberById(state, memberId);
  return m ? m.name : memberId;
}

/* ── v1.9.0 (Phase 1) · AI 상태 6종 파생 ─────────────────────────────────── */

const REVIEW_STEP_KEYS = ['qa', 'test', 'review'];

function isReviewStep(step) {
  if (!step) return false;
  return REVIEW_STEP_KEYS.includes(step.key) || /(qa|검수|테스트|리뷰)/i.test(String(step.name || ''));
}

/**
 * 단계가 오류 상태인가 — FAILED 이거나 apiError(실패한 API 호출)가 남아 있는 단계.
 * v1.10.0 (PR #8 메모 ①) — 여러 Task에 단계가 걸릴 때 오류를 WORKING보다 먼저 본다.
 */
function isErrorMemberStep(step) {
  if (!step) return false;
  if (step.status === STEP_STATUS.FAILED) return true;
  return Boolean(step.apiError && String(step.apiError.message || '').trim());
}

/**
 * 멤버에게 배정된 진행 중 Task의 현재 단계.
 * v1.10.0 — FAILED/apiError(오류) → WORKING → 입력 대기 → READY 순.
 * 오류 상태를 WORKING 뒤에 두면 다른 Task의 작업 중 단계에 가려져 놓치게 된다.
 */
function activeMemberStep(state, memberId) {
  const tasks = (state && state.tasks) || [];
  const candidates = [];
  for (const task of tasks) {
    if (!task || task.status === TASK_STATUS.DONE || task.status === TASK_STATUS.CANCELLED) continue;
    const steps = Array.isArray(task.steps) ? task.steps : [];
    for (const step of steps) {
      if (!step || step.role !== memberId) continue;
      const s = step.status;
      if (s === STEP_STATUS.WORKING || s === STEP_STATUS.WAITING_FOR_INPUT || s === STEP_STATUS.READY || s === STEP_STATUS.FAILED) {
        candidates.push({ task, step });
      }
    }
  }
  const rankOf = (step) => {
    if (isErrorMemberStep(step)) return 0;
    if (step.status === STEP_STATUS.WORKING) return 1;
    if (step.status === STEP_STATUS.WAITING_FOR_INPUT) return 2;
    if (step.status === STEP_STATUS.READY) return 3;
    return 9;
  };
  candidates.sort((a, b) => rankOf(a.step) - rankOf(b.step));
  return candidates[0] || null;
}

function memberStatusResult(status, member, base = {}, patch = {}) {
  const meta = aiStatusMeta(status) || aiStatusMeta(AI_STATUS.OFFLINE);
  return {
    status: meta.key,
    name: meta.name,
    tone: meta.tone,
    hint: meta.hint,
    reason: '',
    memberId: member ? member.id : '',
    memberName: member ? member.name : '',
    taskId: null,
    taskTitle: '',
    stepIndex: null,
    stepName: '',
    ...base,
    ...patch,
  };
}

/**
 * v1.9.0 (Phase 1) — 렌더 시 파생하는 AI 상태 6종(ONLINE/WORKING/WAITING/REVIEWING/ERROR/OFFLINE).
 * 저장 필드가 아니다. 우선순위:
 *   ① 중지(enabled=false) → OFFLINE
 *   ② 연결 상태 ERROR · apiCheck 401/402/429 → ERROR
 *   ③ 진행 중 Task의 단계 — API 오류/실패 → ERROR, 검수 단계 → REVIEWING,
 *      WORKING → WORKING, READY·입력 대기 → WAITING
 *   ④ 호출 불가(릴레이 필요·키 없음·모델 ID 없음·미지원 엔드포인트) → OFFLINE
 *   ⑤ 그 외 → ONLINE (MANUAL은 수동 연결임을 reason에 명시)
 * @param {object} state
 * @param {object} member
 * @param {{hasKey?:boolean, isApi?:boolean, relayOnly?:boolean, relayConfigured?:boolean, modelMissing?:boolean}} opts
 */
export function memberStatus(state, member, opts = {}) {
  if (!member) return memberStatusResult(AI_STATUS.OFFLINE, null, {}, { reason: '멤버 없음' });
  const withStep = (status, cur, patch = {}) =>
    memberStatusResult(
      status,
      member,
      {
        taskId: cur && cur.task ? cur.task.id : null,
        taskTitle: cur && cur.task ? cur.task.title : '',
        stepIndex: cur && cur.step ? cur.step.index : null,
        stepName: cur && cur.step ? cur.step.name : '',
      },
      patch,
    );

  if (member.enabled === false) return memberStatusResult(AI_STATUS.OFFLINE, member, {}, { reason: '중지된 멤버(enabled=false)' });

  if (member.apiStatus === API_STATUS.ERROR) {
    return memberStatusResult(AI_STATUS.ERROR, member, {}, { reason: '연결 상태 ERROR' });
  }
  const check = member.apiCheck;
  if (check && (check.tone === 'err' || ['401', '402', '429'].includes(String(check.badge)))) {
    return memberStatusResult(AI_STATUS.ERROR, member, {}, {
      reason: `마지막 연결 확인 ${check.badge || 'ERR'} — ${check.short || check.label || '오류'}`,
    });
  }

  const cur = activeMemberStep(state, member.id);
  if (cur) {
    const { task, step } = cur;
    if (step.apiError && String(step.apiError.message || '').trim()) {
      return withStep(AI_STATUS.ERROR, cur, {
        reason: `${step.index}단계 API 오류 (${step.apiError.code || 'ERROR'}) — ${String(step.apiError.message).slice(0, 80)}`,
      });
    }
    if (step.status === STEP_STATUS.FAILED) {
      return withStep(AI_STATUS.ERROR, cur, {
        reason: `${step.index}단계 실패 — ${String(step.failedReason || '사유 미기록').slice(0, 80)}`,
      });
    }
    const taskPhase = task.phase || deriveTaskPhase(task);
    if (
      isReviewStep(step) &&
      (step.status === STEP_STATUS.WORKING ||
        step.status === STEP_STATUS.WAITING_FOR_INPUT ||
        (step.status === STEP_STATUS.READY && taskPhase === TASK_PHASE.REVIEWING))
    ) {
      return withStep(AI_STATUS.REVIEWING, cur, { reason: `${step.index}단계 ${step.name} · ${task.id}` });
    }
    if (step.status === STEP_STATUS.WORKING) {
      return withStep(AI_STATUS.WORKING, cur, { reason: `${step.index}단계 ${step.name} 작업 중 · ${task.id}` });
    }
    return withStep(AI_STATUS.WAITING, cur, {
      reason: `${step.index}단계 ${step.name} ${step.status === STEP_STATUS.WAITING_FOR_INPUT ? '입력 대기' : '작업 카드 대기'} · ${task.id}`,
    });
  }

  if (member.connectionType === 'API' && member.provider !== 'GitHub' && member.id !== 'github') {
    if (opts.relayOnly && opts.relayConfigured === false) {
      return memberStatusResult(AI_STATUS.OFFLINE, member, {}, { reason: '릴레이 필요 — 브라우저 직접 호출 CORS 차단' });
    }
    if (opts.isApi === false && !opts.relayOnly) {
      return memberStatusResult(AI_STATUS.OFFLINE, member, {}, { reason: '지원하지 않는 엔드포인트 — API 호출 대상 아님' });
    }
    if (opts.hasKey === false) {
      return memberStatusResult(AI_STATUS.OFFLINE, member, {}, { reason: 'API 키 없음 — sessionStorage에 키를 넣으면 호출됩니다' });
    }
    if (opts.modelMissing) {
      return memberStatusResult(AI_STATUS.OFFLINE, member, {}, { reason: '모델 ID 없음 — 브리지에서 확인해 직접 넣어야 호출됩니다' });
    }
  }

  const manual = member.connectionType === 'MANUAL';
  return memberStatusResult(AI_STATUS.ONLINE, member, {}, {
    reason: manual ? '수동(MANUAL) — 카드 복사 방식, 맡은 단계 없음' : '온라인 — 맡은 단계 없음',
  });
}

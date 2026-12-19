/**
 * AI OFFICE — planner
 * -----------------------------------------------------------------------------
 * Natural-language → structured Task Plan.
 * Deterministic, rule-based, no network. The plan is editable before START.
 */

import { WORKFLOW_STEPS, PRIORITY, uid, nowIso, uniqueTaskId, AI_PRESETS } from './data.js?v=1.11.0';

/* ── Keyword tables ───────────────────────────────────────────────────────── */

const PROJECT_HINTS = {
  'kkabi-office': ['까비오피스', '까비 오피스', 'kkabi', '비서실', '렌즈', 'lens', 'fx', '계산기', '환율', '누진', 'dinner', '저녁식사', '소설'],
  'comic-viewer': ['만화', '뷰어', 'comic', '웹툰', '웹소설', 'novel', 'apk', '코틀린', 'kotlin'],
  'k-meme': ['밈', '짤', '키보드', 'meme', 'kmeme'],
  'poke-watchface': ['워치', 'watch', '워치페이스', 'watchface', '포켓몬', '갤럭시워치'],
};

const ASPECTS = [
  { re: /(다크|dark)/i, req: '다크 모드에서도 색 대비·가독성 유지', tag: '다크모드' },
  { re: /(모바일|390|폰|핸드폰|터치)/, req: '390px 모바일에서 가로 넘침 0px, 터치 영역 44px 이상', tag: '모바일' },
  { re: /(pc|데스크톱|1440)/i, req: '1440px PC 레이아웃에서 카드·표 정렬 유지', tag: 'PC' },
  { re: /(성능|속도|느리|버벅|렌더|fps|로딩)/i, req: '성능 확인 — 입력·스크롤 지연 체감 없음(rAF/스로틀 필요 여부 판단)', tag: '성능' },
  { re: /(접근성|a11y|키보드|스크린리더|aria)/i, req: '키보드 탐색·포커스 링·aria 라벨 확인', tag: '접근성' },
  { re: /(애니메이션|모션|영상|움직|전환)/, req: '애니메이션 120~200ms, prefers-reduced-motion 대응', tag: '모션' },
  { re: /(버튼|클릭)/, req: '버튼 상태(hover/active/disabled/loading) 정의', tag: '버튼' },
  { re: /(글자|폰트|가독|텍스트|문구)/, req: '텍스트 대비·줄바꿈 확인(KO/EN/中文)', tag: '가독성' },
  { re: /(이미지|사진|아이콘|썸네일)/, req: '이미지 로딩 실패 시 대체 표시·alt 제공', tag: '이미지' },
  { re: /(저장|localStorage|데이터|기록)/, req: '기존 localStorage 키·저장 데이터 보존', tag: '데이터' },
  { re: /(링크|url|주소|바로가기)/i, req: '기존 URL 유지, 새 경로는 문서에 기록', tag: 'URL' },
  { re: /(정렬|필터|검색)/, req: '정렬·필터·검색 결과가 비어 있을 때 상태 표시', tag: '검색' },
];

const SCOPE_HINTS = {
  'kkabi-office': [
    { re: /(렌즈|lens|누진|견적)/i, files: ['fx/index.html', 'fx/index.css', 'fx/index.js', 'sw.js'] },
    { re: /(계산기|환율|fx)/i, files: ['fx/index.html', 'fx/index.css', 'sw.js'] },
    { re: /(소설|novel)/i, files: ['novel/index.html', 'index.html', 'sw.js'] },
    { re: /(저녁|dinner|식사)/i, files: ['dinner/index.html', 'sw.js'] },
    { re: /(홈|비서실|방|대시보드|브리핑)/, files: ['index.html', 'sw.js'] },
  ],
  'comic-viewer': [
    { re: /(소설|novel)/i, files: ['app/src/main/java/com/kkabi/comicviewer/novel/'] },
    { re: /(ui|화면|뷰어|테마)/i, files: ['app/src/main/java/com/kkabi/comicviewer/ui/'] },
    { re: /(추출|이미지|저장|core)/i, files: ['app/src/main/java/com/kkabi/comicviewer/core/'] },
  ],
  'k-meme': [
    { re: /(검색|정렬|매칭|자연어)/, files: ['core/MemeMatcher.kt', 'core/MemeCatalog.kt'] },
    { re: /(카탈로그|분류|밈)/, files: ['core/MemeCatalog.kt', 'core/MemeCategory.kt'] },
    { re: /(ci|빌드|apk)/i, files: ['.github/workflows/build-apk.yml', 'ci/ci.sh'] },
  ],
  'poke-watchface': [
    { re: /(시계|시간|날짜|폰트)/, files: ['app/src/main/res/raw/watchface.xml', 'res/'] },
    { re: /(포켓몬|캐릭터|애니메이션|모션)/, files: ['app/src/main/res/raw/watchface.xml', 'res/anim/'] },
    { re: /(날씨|배터리|걸음)/, files: ['app/src/main/res/raw/watchface.xml'] },
  ],
};

const DEFAULT_SCOPE = {
  'kkabi-office': ['index.html', 'sw.js'],
  'comic-viewer': ['core/', 'ui/'],
  'k-meme': ['core/'],
  'poke-watchface': ['app/src/main/res/raw/watchface.xml'],
};

const INTENTS = [
  {
    type: 'FIX',
    label: '버그 수정',
    re: /(버그|오류|에러|안\s*됨|안됨|깨짐|깨져|실패|먹통|튕|crash|error|fix)/i,
    reason: '오류·깨짐 표현이 있어 버그 수정으로 분류했습니다.',
  },
  {
    type: 'FEATURE',
    label: '기능 추가',
    re: /(추가|넣어|넣자|만들|생성|신규|새로|도입|붙여)/,
    reason: '추가·신규 표현이 있어 기능 추가로 분류했습니다.',
  },
  {
    type: 'REFACTOR',
    label: '구조 정리',
    re: /(리팩터|리팩토링|정리|구조|모듈|분리|이관)/,
    reason: '정리·구조 표현이 있어 리팩터링으로 분류했습니다.',
  },
  {
    type: 'IMPROVE',
    label: '개선',
    re: /(개선|수정|바꿔|바꾸|다듬|늘려|줄여|크게|작게|빠르게|보기 좋게|정돈)/,
    reason: '개선·수정 표현이 있어 개선 작업으로 분류했습니다.',
  },
];

/* ── AI name detection (command center → team) ────────────────────────────── */

/** Words that point a mentioned AI at a workflow step. Order matters only for ties. */
const STEP_KEYWORDS = {
  requirements: ['요구사항', '기획', '범위', '정리', '분석'],
  ux: ['ux', '사용자', '흐름', '화면', '인터랙션'],
  design: ['디자인', '시안', '레이아웃', '색', '폰트', '타이포', 'ui', '카피', '문구'],
  build: ['개발', '구현', '코드', '버그', '수정', '빌드', '고쳐', '만들'],
  qa: ['qa', '품질', '체크리스트', '검증'],
  motion: ['모션', '영상', '애니메이션', '클립'],
  store: ['저장', '커밋', 'pr', '푸시', '브랜치', '깃허브', 'github'],
  test: ['테스트', '실측', '넘침', '오류 0'],
  review: ['최종', '검수', '릴리스', '리뷰', '검토', '확인', '확인해'],
};

const ROLE_TO_STEP = {
  'PROJECT MANAGER': 'requirements',
  PLANNER: 'requirements',
  DESIGNER: 'design',
  BUILDER: 'build',
  QA: 'qa',
  'CODE REVIEWER': 'qa',
  MOTION: 'motion',
  VIDEO: 'motion',
  REVIEWER: 'review',
  'SOURCE CONTROL': 'store',
  'PROJECT STORAGE': 'store',
};

/** Split a request into clauses so "Claude로 UX 검토하고 Gemini로 ..." lands on two steps. */
function splitClauses(text) {
  return tidy(text)
    .split(/(?:[,，。!?\n]|그리고|하고\s|한\s*뒤|다음\s*으로)/)
    .map(tidy)
    .filter(Boolean);
}

/** Pick the workflow step a clause points at (keyword, then the AI's own role). */
function pickStep(clause, candidate) {
  const p = clause.toLowerCase();
  let best = null;
  WORKFLOW_STEPS.forEach((def, i) => {
    let score = 0;
    let pos = -1;
    (STEP_KEYWORDS[def.key] || []).forEach((k) => {
      const at = p.indexOf(k.toLowerCase());
      if (at !== -1) {
        score += 1;
        if (pos === -1 || at < pos) pos = at;
      }
    });
    if (p.includes(def.name.toLowerCase())) score += 2;
    if (score > 0) {
      const cand = { index: i + 1, name: def.name, score, pos };
      if (!best || cand.score > best.score || (cand.score === best.score && cand.pos < best.pos)) best = cand;
    }
  });
  if (best) return best;
  const roleKey = (candidate.roles && candidate.roles[0]) || 'CUSTOM';
  const key = ROLE_TO_STEP[roleKey];
  const idx = WORKFLOW_STEPS.findIndex((w) => w.key === key);
  const def = WORKFLOW_STEPS[idx === -1 ? 0 : idx];
  const index = idx === -1 ? 1 : idx + 1;
  return { index, name: def.name, score: 0, pos: -1, fallback: true };
}

/**
 * Find AI names the user called by name. Team members are matched too, so an
 * existing AI is re-assigned rather than duplicated.
 *
 * @returns {Array} [{key,name,provider,roles,model,instructions,accent,webUrl,existingId,stepIndex,stepName,clause}]
 */
/**
 * 프로젝트 이름·힌트를 지운 문장을 만든다(이름 충돌 방지).
 * 예: 팀 멤버 "까비"가 프로젝트 이름 "까비오피스" 안의 글자와 매칭되어
 * 잘못 감지되지 않도록 프로젝트 이름/힌트를 공백으로 바꿔 둔다.
 */
/**
 * v1.10.0 (PR #8 메모 ③) — 프로젝트 힌트 `kkabi`는 팀 멤버 까비의 영문 별칭 `kkabi`와
 * 같다. 프로젝트 이름·저장소(`까비오피스`·`kkabi-office`)는 그대로 지우되,
 * AI 이름/별칭과 겹치는 단어는 마스킹에서 빼서 `kkabi`·`까비` 호칭을 감지할 수 있게 한다.
 */
function maskProjectWords(text, projects = [], keepWords = []) {
  let out = String(text || '').toLowerCase();
  const keep = new Set((keepWords || []).map((w) => String(w || '').toLowerCase()).filter(Boolean));
  const masks = new Set();
  (projects || []).forEach((p) => {
    if (!p) return;
    if (p.name) masks.add(String(p.name).toLowerCase());
    if (p.repo) masks.add(String(p.repo).toLowerCase());
    const hints = PROJECT_HINTS[p.id];
    if (Array.isArray(hints)) hints.forEach((h) => masks.add(String(h || '').toLowerCase()));
  });
  [...masks]
    .filter((w) => w && w.length >= 2 && !keep.has(w))
    .sort((a, b) => b.length - a.length)
    .forEach((w) => {
      out = out.split(w).join(' ');
    });
  return out;
}

export function detectAiMentions(input, team = [], projects = []) {
  const raw = tidy(input);
  if (!raw) return [];
  const candidates = [];
  (team || []).forEach((m) => {
    if (!m || !m.name) return;
    const preset = AI_PRESETS.find((p) => p.key === m.id || String(p.name).toLowerCase() === String(m.name).toLowerCase());
    candidates.push({
      key: m.id,
      name: m.name,
      provider: m.provider || '',
      roles: m.roles || [],
      model: m.model || '',
      instructions: m.instructions || '',
      accent: m.accent || '',
      webUrl: m.webUrl || '',
      existingId: m.id,
      aliases: [...new Set([...(m.id === 'chatgpt' ? ['chatgpt', 'gpt'] : []), ...((preset && preset.aliases) || [])])],
    });
  });
  AI_PRESETS.forEach((p) => {
    if (candidates.some((c) => c.name.toLowerCase() === p.name.toLowerCase())) return;
    candidates.push({ ...p, existingId: null });
  });

  const aiAliasWords = [];
  candidates.forEach((c) => {
    [c.name, c.key, ...(c.aliases || [])].forEach((w) => {
      if (w) aiAliasWords.push(String(w));
    });
  });

  const found = [];
  splitClauses(raw).forEach((clause) => {
    // v1.10.0 — 프로젝트 이름(예: 까비오피스)은 지우되, AI 이름/별칭(kkabi 포함)과 겹치는 단어는 남긴다.
    const lower = maskProjectWords(clause, projects, aiAliasWords);
    candidates
      .slice()
      .sort((a, b) => b.name.length - a.name.length)
      .forEach((c) => {
        if (found.some((f) => f.key === c.key)) return;
        const aliases = [c.name, ...(c.aliases || [])].filter(Boolean).map((a) => a.toLowerCase());
        const alias = aliases.find((a) => a && lower.includes(a));
        if (!alias) return;
        const target = pickStep(clause, c);
        found.push({
          key: c.key,
          name: c.name,
          provider: c.provider || '',
          roles: c.roles || [],
          model: c.model || '',
          instructions: c.instructions || '',
          accent: c.accent || '',
          webUrl: c.webUrl || '',
          existingId: c.existingId || null,
          stepIndex: target.index,
          stepName: target.name,
          clause,
        });
      });
  });

  // Two AIs pointed at the same step → move the later one to its role's default step.
  const used = new Set();
  found.forEach((f) => {
    if (!used.has(f.stepIndex)) {
      used.add(f.stepIndex);
      return;
    }
    const roleKey = (f.roles && f.roles[0]) || 'CUSTOM';
    const key = ROLE_TO_STEP[roleKey];
    const idx = WORKFLOW_STEPS.findIndex((w) => w.key === key);
    if (idx !== -1 && !used.has(idx + 1)) {
      f.stepIndex = idx + 1;
      f.stepName = WORKFLOW_STEPS[idx].name;
      used.add(f.stepIndex);
    }
  });

  return found.slice(0, 6);
}

/* ── Text helpers ─────────────────────────────────────────────────────────── */

const POLITE = /(해\s*줘|해\s*주세요|해주세요|해\s*주라|해라|해|줘|주세요|주라|하자|하면 좋겠어|부탁해)[\s.!?]*$/;

function tidy(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function escapeRe(text) {
  return String(text || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripPoliteness(text) {
  let out = tidy(text);
  for (let i = 0; i < 3; i += 1) out = out.replace(POLITE, '').trim();
  return out;
}

function stripProjectName(text, project) {
  if (!project) return text;
  const names = [project.name, project.repo, ...((PROJECT_HINTS[project.id] || []).slice(0, 3))];
  let out = text;
  names.filter(Boolean).forEach((n) => {
    const re = new RegExp(`^\\s*${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*`, 'i');
    out = out.replace(re, '');
  });
  return out.trim();
}

function endParticleFix(text) {
  // "화면을 개선" → "화면 개선" (keep it readable in a title)
  return text
    .replace(/(을|를)\s+(개선|수정|추가|정리|변경|보완|교체|제거|확인)$/, ' $2')
    .replace(/\s+/g, ' ')
    .trim();
}

function firstSentence(text) {
  const m = tidy(text).split(/(?<=[.!?。])\s/)[0];
  return m || tidy(text);
}

function cut(text, max) {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trim()}…`;
}

/* ── Planning ─────────────────────────────────────────────────────────────── */

/**
 * @param {string} input  natural-language request
 * @param {{projects:Array, team:Array, defaultProjectId?:string, tasks?:Array}} ctx
 * @returns {object} plan
 */
export function planTask(input, ctx = {}) {
  const raw = tidy(input);
  const projects = ctx.projects || [];
  const tasks = ctx.tasks || [];

  if (!raw) {
    throw new Error('요청 내용이 비어 있습니다.');
  }

  // AI names the user called by name (Claude, Gemini, 까비, 까바 …) — used for the
  // title and for assigning steps before the task starts.
  const aiMentions = detectAiMentions(raw, ctx.team || [], projects);

  /* 1. Which project? */
  const scored = projects.map((p) => {
    const hints = PROJECT_HINTS[p.id] || [p.name, p.repo];
    const hits = [];
    hints.forEach((h) => {
      if (!h) return;
      const re = new RegExp(h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      if (re.test(raw)) hits.push(h);
    });
    return { project: p, hits, score: hits.length };
  });
  scored.sort((a, b) => b.score - a.score);

  let project = scored[0] && scored[0].score > 0 ? scored[0].project : null;
  let projectReason = '';
  if (project) {
    projectReason = `요청에서 「${scored[0].hits.join(', ')}」 키워드를 찾아 ${project.name}(${project.owner}/${project.repo})로 연결했습니다.`;
  } else {
    const fallbackId =
      ctx.defaultProjectId ||
      (tasks.length ? tasks[0].projectId : null) ||
      (projects[0] && projects[0].id);
    project = projects.find((p) => p.id === fallbackId) || projects[0] || null;
    projectReason = project
      ? `프로젝트 키워드를 찾지 못해 기본 프로젝트 ${project.name}으로 잡았습니다. 필요하면 계획에서 바꾸세요.`
      : '프로젝트를 찾지 못했습니다. 프로젝트를 먼저 추가하세요.';
  }

  /* 2. What kind of work? */
  let intent = INTENTS.find((i) => i.re.test(raw)) || {
    type: 'IMPROVE',
    label: '개선',
    reason: '명확한 동사가 없어 개선 작업으로 기본 설정했습니다.',
  };

  /* 3. Priority */
  let priority = 'MEDIUM';
  let priorityReason = '일반 개선 요청으로 보아 MEDIUM으로 두었습니다.';
  if (/(급|빨리|바로|지금|오늘|내일|당장|최우선)/.test(raw)) {
    priority = 'URGENT';
    priorityReason = '시간 압박 표현(급함·오늘·바로)이 있어 URGENT로 올렸습니다.';
  } else if (intent.type === 'FIX') {
    priority = 'HIGH';
    priorityReason = '오류 수정은 사용자 화면에 바로 영향을 주므로 HIGH로 두었습니다.';
  } else if (/(나중|천천히|여유|급하지)/.test(raw)) {
    priority = 'LOW';
    priorityReason = '급하지 않다는 표현이 있어 LOW로 두었습니다.';
  }

  /* 4. Title — drop the AI names so "Claude로 UX 검토" becomes "UX 검토" */
  let titleBase = endParticleFix(stripPoliteness(stripProjectName(raw, project)));
  aiMentions.forEach((d) => {
    const preset = AI_PRESETS.find((p) => p.key === d.key);
    const names = [d.name, ...((preset && preset.aliases) || [])].filter(Boolean);
    names.forEach((n) => {
      const re = new RegExp(`\\s*${escapeRe(n)}\\s*(?:로|으로|에게|한테|가|는|이|께|한테서)?\\s*`, 'gi');
      titleBase = titleBase.replace(re, ' ');
    });
  });
  titleBase = tidy(titleBase);
  const cleaned = titleBase || endParticleFix(stripPoliteness(stripProjectName(raw, project)));
  let title = cut(cleaned || `${project ? project.name : ''} ${intent.label}`.trim(), 52);
  if (!title) title = '새 작업';

  /* 5. Aspects & tags */
  const aspects = ASPECTS.filter((a) => a.re.test(raw));
  const tags = [...new Set([intent.label, ...aspects.map((a) => a.tag)])];
  const needsMotion = /(영상|모션|애니메이션|인트로|광고|kling|움직)/i.test(raw);

  /* 6. Requirements */
  const requirements = [];
  requirements.push(`요청 원문: “${cut(raw, 160)}”`);
  aspects.forEach((a) => requirements.push(a.req));

  if (project && project.memory) {
    (project.memory.rules || []).slice(0, 3).forEach((r) => requirements.push(`프로젝트 규칙: ${r}`));
  }
  requirements.push('수정 전 현재 동작을 기록하고, 기존 기능 회귀가 없는지 확인');
  requirements.push('390×844 / 1440×900 실측 — 가로 넘침 0px');
  requirements.push('브라우저 콘솔·페이지 오류 0건');
  requirements.push('변경 파일·이유·검증 방법을 결과에 기록');

  /* 7. Do not */
  const doNot = [];
  if (project && project.memory) (project.memory.doNot || []).forEach((d) => doNot.push(d));
  doNot.push('요청 범위 밖 리팩터링·기능 이동 금지');
  doNot.push('확인되지 않은 수치·제품명·가격을 만들어 넣지 않는다');
  doNot.push('API 키·토큰·개인정보를 코드나 로그에 남기지 않는다');

  /* 8. Acceptance */
  const acceptance = [
    '요구사항 항목을 모두 만족',
    '390×844 / 1440×900 가로 넘침 0px',
    '콘솔·페이지 오류 0건',
    '기존 기능 회귀 없음',
  ];
  if (project && project.id === 'kkabi-office') {
    acceptance.push('코드/에셋 변경 시 sw.js CACHE 버전 상향');
    acceptance.push('AI/CHANGELOG.md · AI/CURRENT_TASK.md 갱신');
  }
  if (project && ['comic-viewer', 'k-meme', 'poke-watchface'].includes(project.id)) {
    acceptance.push('GitHub Actions 빌드 초록(APK 아티팩트 생성)');
  }

  /* 9. Scope files */
  let scopeFiles = (DEFAULT_SCOPE[project && project.id]) || [];
  const rules = (SCOPE_HINTS[project && project.id]) || [];
  const matched = rules.filter((r) => r.re.test(raw));
  if (matched.length) scopeFiles = [...new Set(matched.flatMap((m) => m.files))];

  /* 10. Steps */
  const sentence = cut(firstSentence(raw), 140);
  const goal =
    project && !sentence.includes(project.name) ? `${project.name} — ${sentence}` : sentence || title;
  const steps = WORKFLOW_STEPS.map((def, idx) => ({
    key: def.key,
    index: idx + 1,
    name: def.name,
    role: def.role,
    optional: def.optional,
    deliverable: def.deliverable,
    minutes: def.minutes,
    focus: stepFocus(def, { title, intent, aspects, scopeFiles, needsMotion, project }),
  }));

  const analysis = {
    projectReason,
    intentReason: intent.reason,
    priorityReason,
    projectConfidence: scored[0] ? Math.min(1, scored[0].score / 2) : 0.2,
    keywords: [...new Set([...(scored[0] ? scored[0].hits : []), ...tags])],
    matchedAspects: aspects.map((a) => a.tag),
  };

  /* 11. AI names are already detected above (plan.aiMentions) */

  return {
    id: uid('plan'),
    taskId: uniqueTaskId({ tasks }, new Date()),
    createdAt: nowIso(),
    input: raw,
    title,
    goal,
    priority,
    type: intent.type,
    projectId: project ? project.id : null,
    projectName: project ? project.name : '',
    needsMotion,
    tags,
    requirements,
    doNot,
    acceptance,
    scopeFiles,
    steps,
    analysis,
    aiMentions,
  };
}

function stepFocus(def, { title, intent, aspects, scopeFiles, needsMotion, project }) {
  const scope = scopeFiles && scopeFiles.length ? scopeFiles.join(', ') : '대상 파일 미정';
  switch (def.key) {
    case 'requirements':
      return `“${title}” 요청을 검증 가능한 요구사항으로 쪼갠다. 범위/비범위를 나누고, 예상 수정 파일(${scope})을 확정한다.`;
    case 'ux':
      return `사용자가 이 화면에서 하는 일을 순서로 적는다. 기본·빈·오류 상태와 수용 기준(AC)을 함께 남긴다.` +
        (aspects.length ? ` 특히 ${aspects.map((a) => a.tag).join('·')} 조건을 확인한다.` : '');
    case 'design':
      return `${project ? project.name : '프로젝트'}의 기존 톤을 유지하면서 바뀌는 부분만 px·색상값으로 제안한다. 모바일(390)과 PC(1440) 시안을 함께 준다.`;
    case 'build':
      return `최소 범위로 구현한다. 대상 파일: ${scope}. ${intent.type === 'FIX' ? '원인을 먼저 한 줄로 적고 고친다.' : '기존 동작을 깨지 않게 덧붙인다.'}`;
    case 'qa':
      return `구현 결과를 실제로 열어 15항목 체크리스트로 판정한다. 실패 항목은 Problem/Severity/File/Description/Suggested Fix로 남긴다.`;
    case 'motion':
      return needsMotion
        ? '모션·영상이 필요한 작업이다. 변화가 자연스럽게 읽히는 6~10초 클립 또는 모션 가이드를 만든다.'
        : '이 작업은 모션/영상이 필요하지 않다. 단계를 건너뛴다(SKIPPED).';
    case 'store':
      return `브랜치를 만들고 변경을 커밋한 뒤 PR 본문에 검증 결과를 붙인다. 대상: ${project ? `${project.owner}/${project.repo}` : '저장소 미정'}.`;
    case 'test':
      return '390×844 / 1440×900에서 가로 넘침 0px, 콘솔 오류 0건을 실측한다. 기존 탭·URL·저장 데이터를 다시 확인한다.';
    case 'review':
      return '요구사항·수용 기준과 결과를 한 줄씩 대조한다. 남은 리스크와 다음 작업을 정리하고 배포/보류를 판단한다.';
    default:
      return def.focus;
  }
}

/* ── Samples for the Command Center ───────────────────────────────────────── */

export const PLAN_SAMPLES = [
  '까비오피스 렌즈 비교 화면을 개선해줘',
  '까비오피스 /fx/ 계산기 히스토리 모바일에서 잘리지 않게 고쳐줘',
  '만화뷰어 소설 페이지 넘김 모드를 다듬어줘',
  '밈 키보드 검색 결과 정렬을 인기순으로 바꿔줘',
];

export function planSummary(plan) {
  return `${plan.title} · ${plan.projectName} · ${plan.priority} · ${plan.steps.length}단계`;
}

export { PRIORITY };

/**
 * AI OFFICE — workflow
 * -----------------------------------------------------------------------------
 * Pipeline & handoff state machine.
 *   WAITING → READY → WORKING → COMPLETED | FAILED | SKIPPED
 * Builds role-specific AI Task Cards and injects the previous AI's result.
 */

import {
  STEP_STATUS,
  TASK_STATUS,
  QA_VERDICT,
  GITHUB_STAGES,
  WORKFLOW_STEPS,
  QA_PERSONAS,
  makeSteps,
  makeQA,
  makeGitHubTrack,
  uid,
  nowIso,
  uniqueTaskId,
  memberById,
  projectById,
} from './data.js?v=1.7.0';

export { STEP_STATUS, TASK_STATUS, QA_VERDICT };

export const CARD_VERSION = '1.0';

/**
 * v1.5.0 — 병렬 모드 / 토론 모드 (LobeHub 참고)
 * 같은 작업 카드를 여러 API 멤버에게 동시에 보내 결과를 나란히 비교하고,
 * 토론 모드는 1차 답변 → 상호 비평 → 최종 합의안 순서로 진행한다.
 */
export const PARALLEL_MODES = [
  {
    key: 'PARALLEL',
    label: '병렬 모드',
    short: '병렬',
    hint: '같은 작업 카드를 선택한 API 멤버들에게 동시에 보내고 결과를 나란히 비교합니다.',
  },
  {
    key: 'DEBATE',
    label: '토론 모드',
    short: '토론',
    hint: '1차 답변을 모두 받은 뒤 서로의 결과를 지적·보완하고, 마지막에 합의안 1개를 정리합니다.',
  },
];

/**
 * v1.7.0 — 비교(Compare) 모드. 병렬 패널과 별도 패널(#compare-panel)로 동작한다.
 * 2~4명을 골라 같은 카드를 동시에 보내고(Promise.allSettled), 지연·길이·오류를
 * 나란히 놓고 하나를 채택한다.
 */
export const COMPARE_MODE = {
  key: 'COMPARE',
  label: '비교(Compare) 모드',
  short: '비교',
  hint: '2~4명을 골라 같은 카드를 동시에 보내고, 응답을 지연·길이·오류까지 나란히 놓고 하나를 채택합니다.',
};

/** 비교 모드는 2~4명만 받는다(그 이상은 화면에서 읽기 어렵고 호출만 늘어난다). */
export const COMPARE_LIMITS = { min: 2, max: 4 };

/** 비교 모드에 쓸 수 있는 선택인가 — 안 되면 이유를 문자열로 돌려준다. */
export function compareSelectionProblem(count) {
  const n = Number(count) || 0;
  if (n < COMPARE_LIMITS.min) return `비교 모드는 키가 있는 API 멤버를 ${COMPARE_LIMITS.min}명 이상 골라야 합니다 (지금 ${n}명).`;
  if (n > COMPARE_LIMITS.max) return `비교 모드는 한 번에 ${COMPARE_LIMITS.max}명까지만 보냅니다 (지금 ${n}명).`;
  return '';
}

/* ── Activity / notification helpers (mutate state; caller saves) ──────────── */

export function activityPush(state, entry) {
  const item = {
    id: uid('act'),
    ts: nowIso(),
    level: 'info',
    actor: 'user',
    taskId: null,
    ...entry,
  };
  state.activity.unshift(item);
  if (state.activity.length > 300) state.activity.length = 300;
  return item;
}

export function notify(state, entry) {
  const item = {
    id: uid('ntf'),
    ts: nowIso(),
    level: 'info',
    read: false,
    taskId: null,
    ...entry,
  };
  state.notifications.unshift(item);
  if (state.notifications.length > 200) state.notifications.length = 200;
  return item;
}

/* ── Lookups ─────────────────────────────────────────────────────────────── */

export function stepsOf(task) {
  return (task && task.steps) || [];
}

export function stepAt(task, index) {
  return stepsOf(task).find((s) => s.index === index) || null;
}

export function currentStep(task) {
  const steps = stepsOf(task);
  return (
    steps.find((s) => s.status === STEP_STATUS.WORKING) ||
    steps.find((s) => s.status === STEP_STATUS.READY) ||
    steps.find((s) => s.status === STEP_STATUS.WAITING_FOR_INPUT) ||
    null
  );
}

export function completedSteps(task) {
  return stepsOf(task).filter((s) => s.status === STEP_STATUS.COMPLETED).length;
}

export function progress(task) {
  const total = stepsOf(task).length || 1;
  const done = stepsOf(task).filter(
    (s) => s.status === STEP_STATUS.COMPLETED || s.status === STEP_STATUS.SKIPPED,
  ).length;
  return { done, total, pct: Math.round((done / total) * 100) };
}

export function previousCompletedStep(task, step) {
  const steps = stepsOf(task);
  for (let i = step.index - 2; i >= 0; i -= 1) {
    if (steps[i] && steps[i].status === STEP_STATUS.COMPLETED && steps[i].result) return steps[i];
  }
  return null;
}

/** Completed steps before the previous one — kept as short context, not full text. */
export function earlierCompletedSteps(task, step) {
  return stepsOf(task).filter(
    (s) => s.index < step.index - 1 && s.status === STEP_STATUS.COMPLETED && s.result,
  );
}

/** The next actionable steps across all tasks (dashboard "지금 할 일"). */
export function actionableSteps(state) {
  const out = [];
  (state.tasks || []).forEach((task) => {
    if (task.status === TASK_STATUS.DONE || task.status === TASK_STATUS.CANCELLED) return;
    const step = currentStep(task);
    if (!step) return;
    if (step.status === STEP_STATUS.WORKING || step.status === STEP_STATUS.READY || step.status === STEP_STATUS.WAITING_FOR_INPUT) {
      out.push({ task, step });
    }
  });
  return out;
}

/* ── Task creation ───────────────────────────────────────────────────────── */

export function createTaskFromPlan(plan, state, opts = {}) {
  const task = {
    id:
      plan.taskId && !state.tasks.some((t) => t.id === plan.taskId)
        ? plan.taskId
        : uniqueTaskId(state),
    title: plan.title,
    goal: plan.goal,
    priority: plan.priority || 'MEDIUM',
    type: plan.type || 'IMPROVE',
    projectId: plan.projectId,
    status: TASK_STATUS.PLANNED,
    createdAt: nowIso(),
    startedAt: null,
    completedAt: null,
    requirements: [...(plan.requirements || [])],
    doNot: [...(plan.doNot || [])],
    acceptance: [...(plan.acceptance || [])],
    tags: [...(plan.tags || [])],
    scopeFiles: [...(plan.scopeFiles || [])],
    needsMotion: !!plan.needsMotion,
    source: opts.source || 'COMMAND_CENTER',
    steps: makeSteps(),
    github: makeGitHubTrack(),
    qa: makeQA(),
  };
  // A generated plan may drop/keep the optional motion step.
  if (!task.needsMotion) {
    const motion = task.steps.find((s) => s.key === 'motion');
    if (motion) motion.note = '모션 불필요 시 자동 건너뜀';
  }
  state.tasks.unshift(task);
  activityPush(state, {
    type: 'TASK_PLANNED',
    level: 'info',
    taskId: task.id,
    message: `「${task.title}」 계획이 생성되었습니다 (${task.steps.length}단계).`,
  });
  return task;
}

export function startTask(task, state) {
  if (task.status === TASK_STATUS.RUNNING) return task;
  task.status = TASK_STATUS.RUNNING;
  task.startedAt = task.startedAt || nowIso();
  const first = stepsOf(task)[0];
  if (first && first.status === STEP_STATUS.WAITING) first.status = STEP_STATUS.READY;
  activityPush(state, {
    type: 'TASK_STARTED',
    level: 'info',
    taskId: task.id,
    message: `「${task.title}」 작업을 시작했습니다. 1단계 ${first ? first.name : ''} 준비됨.`,
  });
  notify(state, {
    taskId: task.id,
    level: 'info',
    message: `${task.id} · 1단계 ${first ? first.name : ''} 작업 카드를 복사하세요.`,
  });
  return task;
}

/* ── Card generation ─────────────────────────────────────────────────────── */

function roleLine(member) {
  if (!member) return 'MANUAL';
  return `${member.name} · ${member.roles.join(' / ')} · ${member.connectionType}${
    member.connectionType === 'MANUAL' ? ' (복사·붙여넣기)' : ''
  }`;
}

function bullet(list, empty = '- (없음)') {
  if (!list || !list.length) return empty;
  return list.map((x) => `- ${x}`).join('\n');
}

function numbered(list, empty = '1. (없음)') {
  if (!list || !list.length) return empty;
  return list.map((x, i) => `${i + 1}. ${x}`).join('\n');
}

/** Fallback issue list for fix tasks created before `issueDigest` existed. */
function issueDigestFallback(issues) {
  return (issues || [])
    .map(
      (i, n) =>
        `${n + 1}. [${i.severity || 'MEDIUM'}] ${i.problem || '(제목 없음)'} — 파일: ${i.file || '미지정'}\n   재현 경로(Steps to Reproduce): ${String(i.steps || '').trim() || '미기재'}`,
    )
    .join('\n');
}

function fmtTime(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  } catch (err) {
    return iso;
  }
}

/**
 * Build the full structured prompt for one step of a task.
 * The previous step's result is injected in full; earlier completed steps are
 * kept as short context so the next AI still sees the whole handoff chain.
 */
export function buildTaskCard(task, step, state, opts = {}) {
  if (!task || !step) return '';
  const project = projectById(state, task.projectId);
  const member = memberById(state, step.role);
  const prev = previousCompletedStep(task, step);
  const earlier = earlierCompletedSteps(task, step);
  const memory = (project && project.memory) || {};
  const total = stepsOf(task).length;
  const rev = opts && opts.revision ? opts.revision : null;
  const revComment = rev ? String(rev.comment || '').trim() : '';
  const revAttempt = rev ? Math.max(1, Number(rev.attempt) || 1) : 0;

  const sections = [];

  sections.push(['GOAL', task.goal || task.title]);

  if (member) {
    sections.push([
      `AI INSTRUCTIONS — ${member.roles.join(' / ')}`,
      member.instructions || '- (등록된 지시문 없음)',
    ]);
  }

  const mem = [];
  if (memory.purpose) mem.push(`- 목적: ${memory.purpose}`);
  if (memory.current) mem.push(`- 현재 상태: ${memory.current}`);
  if (memory.keyPaths && memory.keyPaths.length) {
    mem.push('- 핵심 경로:');
    memory.keyPaths.slice(0, 6).forEach((k) => mem.push(`  · ${k.path} — ${k.desc}`));
  }
  if (memory.rules && memory.rules.length) {
    mem.push('- 작업 규칙:');
    memory.rules.slice(0, 6).forEach((r) => mem.push(`  · ${r}`));
  }
  if (memory.doNot && memory.doNot.length) {
    mem.push('- 하지 말 것:');
    memory.doNot.slice(0, 6).forEach((d) => mem.push(`  · ${d}`));
  }
  if (memory.design && memory.design.length) {
    mem.push('- 디자인 톤:');
    memory.design.slice(0, 4).forEach((d) => mem.push(`  · ${d}`));
  }
  sections.push(['PROJECT MEMORY (저장소 AI/*.md 기준)', mem.length ? mem.join('\n') : '- (등록된 프로젝트 메모리 없음)']);

  sections.push(['REQUIREMENTS', numbered(task.requirements)]);
  sections.push(['DO NOT', bullet(task.doNot)]);

  /*
   * QA에서 만든 수정 작업은 이슈의 재현 경로와 테스트 기준을 카드에 그대로 넣는다
   * (이슈 요약이 카드에 없으면 다음 AI가 재현 없이 추측하게 된다).
   */
  if (task.fixIssues && task.fixIssues.length) {
    sections.push([
      'FIX ISSUES (원본 QA 이슈 · 재현 경로)',
      [
        task.issueDigest || issueDigestFallback(task.fixIssues),
        '',
        '테스트 기준(수용 기준):',
        bullet(task.testCriteria && task.testCriteria.length ? task.testCriteria : task.acceptance),
      ].join('\n'),
    ]);
  }

  if (task.scopeFiles && task.scopeFiles.length) {
    sections.push(['SCOPE FILES (예상)', bullet(task.scopeFiles)]);
  }

  if (earlier.length) {
    const body = earlier
      .map((s) => {
        const who = (memberById(state, s.role) || {}).name || s.role;
        const text = s.result.trim();
        const cutText = text.length > 400 ? `${text.slice(0, 400).trim()}… (전문은 AI OFFICE에 저장됨)` : text;
        return `- 단계 ${s.index} ${s.name} (${who}) · ${fmtTime(s.completedAt)}\n  <<<\n  ${cutText.replace(/\n/g, '\n  ')}\n  >>>`;
      })
      .join('\n');
    sections.push(['EARLIER HANDOFFS (요약)', body]);
  }

  const prevTitle = prev
    ? `단계 ${prev.index} ${prev.name} (${(memberById(state, prev.role) || {}).name || prev.role}) · ${fmtTime(prev.completedAt)}`
    : '없음 (첫 단계)';
  let prevBody;
  if (prev && prev.result) {
    prevBody = ['<<<', prev.result.trim(), '>>>', '', '위 결과를 이어받아 작업하세요. 위 결과와 충돌하는 지시가 있으면 이번 단계의 요구사항을 우선하고, 충돌 내용을 결과에 적어 주세요.'].join('\n');
  } else {
    prevBody = '(이 단계가 첫 단계이므로 이전 결과가 없습니다.)';
  }
  sections.push([`PREVIOUS AI RESULT — ${prevTitle}`, prevBody]);

  /*
   * 단계별 피드백 재실행: 직전 단계 결과 + 사용자의 한 줄 수정 지시를 프롬프트에
   * 그대로 넣고, 이 단계의 직전 결과를 "고칠 대상"으로 함께 준다.
   */
  if (revComment) {
    sections.push([
      'REVISION REQUEST — 사용자가 이번 재실행에 준 수정 지시',
      [
        `- 지시: ${revComment}`,
        `- 이번이 ${revAttempt}번째 재실행입니다. 위 지시를 반영해 이 단계 결과를 다시 냅니다.`,
        '- 지시와 상관없는 부분은 그대로 두고, 바꾼 곳과 이유를 결과에 적으세요.',
        '- 지시가 모호하면 추측해서 범위를 넓히지 말고, 확인이 필요한 점을 결과에 적으세요.',
      ].join('\n'),
    ]);
    const prevAttempt = String((rev && rev.previousResult) || step.result || '').trim();
    if (prevAttempt) {
      sections.push([
        'PREVIOUS ATTEMPT (이번 재실행 전의 이 단계 결과)',
        ['<<<', prevAttempt, '>>>', '', '위 결과를 지시에 맞게 고친 전체 결과를 다시 내세요.'].join('\n'),
      ]);
    }
  }

  sections.push([
    '이번 단계에서 할 일',
    step.focus || (WORKFLOW_STEPS.find((w) => w.key === step.key) || {}).focus || '',
  ]);

  sections.push([
    'EXPECTED OUTPUT',
    `- ${(WORKFLOW_STEPS.find((w) => w.key === step.key) || {}).deliverable || '단계 산출물'}`,
  ]);

  sections.push(['ACCEPTANCE CRITERIA', bullet(task.acceptance)]);

  sections.push([
    'OUTPUT FORMAT',
    [
      revComment ? '한국어로 답하세요. 이번에는 재실행이므로 수정본 전체를 아래 형식으로 내세요.' : '한국어로 답하세요. 아래 형식을 지켜 주세요.',
      '1) 요약 — 3줄 이내',
      '2) 작업 내용 — 항목별로 무엇을 왜 했는지',
      revComment ? '2-1) 이번에 고친 곳 — 직전 결과에서 무엇을 왜 바꿨는지' : '',
      '3) 검증 — 실제로 확인한 것과 확인하지 못한 것을 구분',
      '4) NEXT HANDOFF — 다음 AI가 바로 이어받을 수 있도록 3~5줄 요약',
    ]
      .filter(Boolean)
      .join('\n'),
  ]);

  const lines = [];
  lines.push(`# AI OFFICE · TASK CARD (v${CARD_VERSION})`);
  lines.push(`> 단계 ${step.index}/${total} — ${step.name}${revComment ? ` · 재실행 ${revAttempt}회차` : ''}`);
  lines.push('');
  lines.push(`ROLE: ${roleLine(member)}`);
  if (member && member.model) lines.push(`MODEL: ${member.model}`);
  if (member && /^https?:\/\//i.test(String(member.webUrl || '').trim())) lines.push(`WEB: ${String(member.webUrl).trim()}`);
  lines.push(`TASK ID: ${task.id}`);
  lines.push(
    `PROJECT: ${project ? `${project.name} (${project.owner}/${project.repo})` : task.projectId || '(미지정)'}${
      project ? ` · branch ${project.branch}` : ''
    }`,
  );
  lines.push(
    `PRIORITY: ${task.priority} · TYPE: ${task.type} · SOURCE: ${task.source}${
      step.optional ? ' · OPTIONAL STEP' : ''
    }`,
  );
  lines.push('');
  sections.forEach(([title, body], i) => {
    lines.push(`## ${i + 1}. ${title}`);
    lines.push(body || '-');
    lines.push('');
  });
  lines.push('---');
  lines.push('이 결과는 AI OFFICE에 [PASTE RESULT]로 등록되고, 다음 AI의 작업 카드에 자동으로 주입됩니다.');
  return lines.join('\n');
}

/* ── 병렬 모드 / 토론 모드 프롬프트 ──────────────────────────────────────── */

/** Shared header for every prompt sent in a parallel/debate run. */
function parallelBrief(task, step) {
  const total = stepsOf(task).length;
  return [
    `# AI OFFICE · PARALLEL RUN — 단계 ${step.index}/${total} ${step.name}`,
    `TASK ID: ${task.id}`,
    `GOAL: ${task.goal || task.title}`,
    '',
    '## REQUIREMENTS',
    numbered(task.requirements),
    '',
    '## DO NOT',
    bullet(task.doNot),
    '',
    '## ACCEPTANCE CRITERIA',
    bullet(task.acceptance),
  ].join('\n');
}

/**
 * Round 2 of the debate: one AI reads the others' answers and critiques them.
 * @param {{member: object, answers: Array<{name: string, providerLabel: string, text: string}>}} args
 */
export function buildParallelCritiqueCard(task, step, state, { member, answers } = {}) {
  const others = (answers || []).filter((a) => a && a.name !== (member && member.name) && String(a.text || '').trim());
  return [
    parallelBrief(task, step),
    '',
    `## YOUR ROLE (토론 라운드 2 · 상호 비평) — ${(member && member.name) || 'AI'}`,
    '아래는 같은 요청에 대해 다른 AI들이 낸 답변입니다. 당신은 그 답변들을 지적·보완하는 비평을 씁니다.',
    '',
    '## OTHER ANSWERS',
    others.length
      ? others
          .map((a, i) => `### ${i + 1}. ${a.name} (${a.providerLabel || 'API'})\n<<<\n${String(a.text).trim()}\n>>>`)
          .join('\n\n')
      : '(다른 AI 답변이 없습니다 — 혼자 검토합니다.)',
    '',
    '## 이번 라운드에서 할 일',
    [
      '1) 다른 답변에서 틀렸거나 빠진 곳을 지적한다 (근거와 함께).',
      '2) 내 답변에서 고쳐야 할 점을 스스로 밝힌다.',
      '3) 합의안에 반드시 들어가야 할 항목을 3~6개로 정리한다.',
    ].join('\n'),
    '',
    '한국어로 답하세요. 지적·보완·합의 항목을 구분해 적고, 확인하지 못한 것은 확인 불가로 적으세요.',
  ].join('\n');
}

/**
 * Round 3 of the debate: one AI writes the final agreed answer from all
 * answers + critiques. It must never present unverified claims as settled.
 */
export function buildParallelConsensusCard(task, step, state, { answers, critiques } = {}) {
  const answersBlock = (answers || [])
    .filter((a) => a && String(a.text || '').trim())
    .map((a) => `### ${a.name} (${a.providerLabel || 'API'}) 답변\n<<<\n${String(a.text).trim()}\n>>>`)
    .join('\n\n');
  const critiqueBlock = (critiques || [])
    .filter((c) => c && String(c.text || '').trim())
    .map((c) => `### ${c.name} (${c.providerLabel || 'API'}) 비평\n<<<\n${String(c.text).trim()}\n>>>`)
    .join('\n\n');
  return [
    parallelBrief(task, step),
    '',
    '## ROLE — 토론 라운드 3 · 최종 합의안 정리',
    '아래 1차 답변과 상호 비평을 모두 읽고, 실제로 채택할 **최종 합의안 1개**를 씁니다.',
    '',
    '## ROUND 1 — 1차 답변',
    answersBlock || '(1차 답변이 없습니다.)',
    '',
    '## ROUND 2 — 상호 비평',
    critiqueBlock || '(비평이 없습니다.)',
    '',
    '## 이번 라운드에서 할 일',
    [
      '1) 채택한 내용과 버린 내용을 구분해 적는다 (버린 이유도 함께).',
      '2) 비평에서 지적된 오류는 고쳐서 반영한다.',
      '3) 합의되지 않은 쟁점은 “합의 안 됨”으로 따로 적는다.',
      '4) 확인하지 못한 것은 확인 불가로 적는다.',
    ].join('\n'),
    '',
    '## OUTPUT FORMAT',
    [
      '한국어로 답하세요.',
      '1) 합의 요약 — 3줄 이내',
      '2) 최종 작업 내용 — 항목별로',
      '3) 채택/보류한 의견 — 각각 이유',
      '4) 합의 안 된 쟁점 — 확인이 필요한 것',
      '5) NEXT HANDOFF — 다음 AI가 이어받을 3~5줄',
    ].join('\n'),
  ].join('\n');
}

/* ── 단계별 피드백 재실행 ────────────────────────────────────────────────── */

/**
 * Record a revised result for an already-run step WITHOUT moving the pipeline
 * pointer (the next step must not be skipped by a revision).
 */
export function applyRevisedResult(task, step, text, state, meta = {}) {
  const body = String(text || '').trim();
  if (!body) throw new Error('재실행 결과가 비어 있습니다.');
  if (!Array.isArray(step.revisions)) step.revisions = [];
  const attempt = step.revisions.length + 1;
  step.revisions.push({
    attempt,
    at: nowIso(),
    comment: String(meta.comment || '').trim(),
    source: meta.source || 'MANUAL',
    providerLabel: meta.providerLabel || '',
    model: meta.model || '',
    previousLength: String(step.result || '').length,
    length: body.length,
  });
  step.result = body;
  step.status = STEP_STATUS.COMPLETED;
  step.completedAt = nowIso();
  step.failedReason = '';
  step.apiError = null;
  if (task.status === TASK_STATUS.PLANNED) {
    task.status = TASK_STATUS.RUNNING;
    task.startedAt = task.startedAt || nowIso();
  }
  activityPush(state, {
    type: 'STEP_REVISED',
    level: 'success',
    actor: meta.memberId || step.role,
    taskId: task.id,
    message: `${step.index}단계 ${step.name} 재실행 ${attempt}회차 — 결과 ${body.length.toLocaleString()}자로 갱신${
      meta.comment ? ` (지시: ${String(meta.comment).slice(0, 60)})` : ''
    }.`,
  });
  touchTask(task);
  return attempt;
}

/**
 * 병렬/토론 결과를 이 단계 결과로 반영한다.
 * 처음 결과를 넣는 단계면 applyResult(다음 단계 활성화), 이미 결과가 있으면
 * applyRevisedResult(단계 순서 유지)를 쓴다.
 */
export function applyParallelResult(task, step, text, state, meta = {}) {
  const body = String(text || '').trim();
  if (!body) throw new Error('반영할 답변이 비어 있습니다.');
  const hasResult = Boolean(String(step.result || '').trim()) || step.status === STEP_STATUS.COMPLETED;
  if (hasResult) {
    return { applied: 'REVISION', attempt: applyRevisedResult(task, step, body, state, meta) };
  }
  const next = applyResult(task, step, body, state);
  if (Array.isArray(step.revisions) && meta.comment) {
    step.revisions.push({
      attempt: 1,
      at: nowIso(),
      comment: String(meta.comment),
      source: meta.source || 'PARALLEL',
      providerLabel: meta.providerLabel || '',
      model: meta.model || '',
      previousLength: 0,
      length: body.length,
    });
  }
  activityPush(state, {
    type: 'PARALLEL_APPLIED',
    level: 'info',
    actor: meta.memberId || step.role,
    taskId: task.id,
    message: `${step.index}단계 ${step.name} — ${meta.source || '병렬 모드'} 결과를 단계 결과로 반영했습니다${next ? ` (다음: ${next.index}단계 ${next.name})` : ''}.`,
  });
  return { applied: 'RESULT', next };
}

/**
 * 비교(Compare) 모드 — 채택한 답변을 단계 결과로 반영하고,
 * 어느 멤버의 답을 채택했는지 step.compare.applied에 남긴다.
 * (단계 결과 쓰기·다음 단계 열기는 applyParallelResult와 같은 규칙)
 */
export function applyCompareResult(task, step, text, state, meta = {}) {
  const out = applyParallelResult(task, step, text, state, { ...meta, source: 'COMPARE' });
  if (step.compare) {
    step.compare.applied = {
      memberId: meta.memberId || '',
      name: meta.memberName || meta.memberId || '',
      at: nowIso(),
      applied: out.applied,
      key: meta.idempotencyKey || '',
    };
  }
  return out;
}

/* ── Status transitions ──────────────────────────────────────────────────── */

function touchTask(task) {
  task.updatedAt = nowIso();
}

/** Skip optional motion automatically when the task does not need it. */
function autoSkipIfUnneeded(task, step) {
  if (!step) return false;
  if (step.optional && !task.needsMotion && step.status === STEP_STATUS.WAITING) {
    step.status = STEP_STATUS.SKIPPED;
    step.note = step.note || '모션 불필요 — 자동 건너뜀';
    step.completedAt = nowIso();
    return true;
  }
  return false;
}

/** Move the pointer to the next step (skipping unneeded optional steps). */
export function activateNext(task) {
  const steps = stepsOf(task);
  const idx = steps.findIndex((s) => s.status === STEP_STATUS.READY || s.status === STEP_STATUS.WORKING);
  let from = idx === -1 ? steps.findIndex((s) => s.status === STEP_STATUS.WAITING) : idx + 1;
  for (let i = from; i < steps.length; i += 1) {
    const s = steps[i];
    if (s.status === STEP_STATUS.WAITING || s.status === STEP_STATUS.WAITING_FOR_INPUT) {
      if (autoSkipIfUnneeded(task, s)) continue;
      s.status = STEP_STATUS.READY;
      return s;
    }
  }
  return null;
}

export function markCopied(task, step, state, promptText) {
  if (step.status === STEP_STATUS.WAITING) step.status = STEP_STATUS.READY;
  step.prompt = promptText || step.prompt;
  if (step.status === STEP_STATUS.READY || step.status === STEP_STATUS.WAITING_FOR_INPUT) {
    step.status = STEP_STATUS.WORKING;
    step.startedAt = step.startedAt || nowIso();
  }
  if (task.status === TASK_STATUS.PLANNED) {
    task.status = TASK_STATUS.RUNNING;
    task.startedAt = task.startedAt || nowIso();
  }
  touchTask(task);
  activityPush(state, {
    type: 'PROMPT_COPIED',
    level: 'info',
    actor: step.role,
    taskId: task.id,
    message: `${step.index}단계 ${step.name} 작업 카드를 복사했습니다 (${(memberById(state, step.role) || {}).name || step.role}).`,
  });
  return step;
}

/* ── API execution (real connector calls) ────────────────────────────────── */

/**
 * Mark a step as being executed by an API connector (Claude Messages API).
 * The task card built for this step is stored as the prompt that was sent.
 */
export function startApiStep(task, step, state, promptText, meta = {}) {
  step.prompt = promptText || step.prompt || '';
  step.status = STEP_STATUS.WORKING;
  step.startedAt = step.startedAt || nowIso();
  step.failedReason = '';
  step.apiError = null;
  step.apiRun = null;
  if (task.status === TASK_STATUS.PLANNED) {
    task.status = TASK_STATUS.RUNNING;
    task.startedAt = task.startedAt || nowIso();
  }
  touchTask(task);
  const who = (memberById(state, step.role) || {}).name || step.role;
  activityPush(state, {
    type: 'API_STARTED',
    level: 'info',
    actor: step.role,
    taskId: task.id,
    message: `${step.index}단계 ${step.name} — ${who} API 실행 시작${meta.model ? ` (${meta.model})` : ''}.`,
  });
  return step;
}

/**
 * Record a failed API call. No result is written and the step stays WORKING so
 * the same [▶ API 실행] button is the retry.
 */
export function failApiStep(task, step, state, message, meta = {}) {
  step.status = STEP_STATUS.WORKING;
  step.apiError = {
    message: String(message || '알 수 없는 오류'),
    code: meta.code || 'ERROR',
    status: meta.status || null,
    model: meta.model || '',
    providerLabel: meta.providerLabel || '',
    at: nowIso(),
  };
  step.apiRun = null;
  touchTask(task);
  const who = (memberById(state, step.role) || {}).name || step.role;
  activityPush(state, {
    type: 'API_ERROR',
    level: 'err',
    actor: step.role,
    taskId: task.id,
    message: `${step.index}단계 ${step.name} — ${who} API 실패 (${step.apiError.code}): ${step.apiError.message}`,
  });
  return step;
}

export function applyResult(task, step, text, state) {
  const body = String(text || '').trim();
  if (!body) throw new Error('붙여넣은 결과가 비어 있습니다.');
  step.result = body;
  step.status = STEP_STATUS.COMPLETED;
  step.completedAt = nowIso();
  step.startedAt = step.startedAt || nowIso();
  step.failedReason = '';
  if (task.status === TASK_STATUS.PLANNED) {
    task.status = TASK_STATUS.RUNNING;
    task.startedAt = task.startedAt || nowIso();
  }
  if (task.github.stage === 'task') task.github.stage = 'ai_work';

  activityPush(state, {
    type: 'STEP_DONE',
    level: 'success',
    actor: step.role,
    taskId: task.id,
    message: `${step.index}단계 ${step.name} 완료 — 결과 ${body.length.toLocaleString()}자 등록.`,
  });

  const next = activateNext(task);
  if (next) {
    notify(state, {
      taskId: task.id,
      level: 'info',
      message: `${task.id} · ${next.index}단계 ${next.name}(${(memberById(state, next.role) || {}).name || next.role}) 작업 카드가 준비되었습니다.`,
    });
  } else {
    task.status = TASK_STATUS.DONE;
    task.completedAt = nowIso();
    activityPush(state, {
      type: 'TASK_DONE',
      level: 'success',
      actor: 'system',
      taskId: task.id,
      message: `「${task.title}」 모든 단계가 끝나 완료 처리했습니다.`,
    });
    notify(state, {
      taskId: task.id,
      level: 'success',
      message: `${task.id} 「${task.title}」 완료. 최종 검수 결과를 확인하세요.`,
    });
  }
  touchTask(task);
  return next;
}

export function skipStep(task, step, state, note) {
  step.status = STEP_STATUS.SKIPPED;
  step.note = note || '사용자가 건너뜀';
  step.completedAt = nowIso();
  activityPush(state, {
    type: 'STEP_SKIPPED',
    level: 'warn',
    actor: step.role,
    taskId: task.id,
    message: `${step.index}단계 ${step.name} 건너뜀 — ${step.note}`,
  });
  const next = activateNext(task);
  if (!next && task.status !== TASK_STATUS.DONE) {
    const remaining = stepsOf(task).filter(
      (s) => s.status !== STEP_STATUS.COMPLETED && s.status !== STEP_STATUS.SKIPPED,
    ).length;
    if (!remaining) {
      task.status = TASK_STATUS.DONE;
      task.completedAt = nowIso();
    }
  }
  touchTask(task);
  return next;
}

export function reviveStep(task, step, state) {
  step.status = STEP_STATUS.WAITING;
  step.note = '';
  step.completedAt = null;
  touchTask(task);
  activityPush(state, {
    type: 'STEP_REVIVED',
    level: 'info',
    actor: step.role,
    taskId: task.id,
    message: `${step.index}단계 ${step.name}을(를) 다시 대기 상태로 되돌렸습니다.`,
  });
}

export function failStep(task, step, state, reason) {
  step.status = STEP_STATUS.FAILED;
  step.failedReason = reason || '';
  task.status = TASK_STATUS.BLOCKED;
  activityPush(state, {
    type: 'STEP_FAILED',
    level: 'error',
    actor: step.role,
    taskId: task.id,
    message: `${step.index}단계 ${step.name} 실패 — ${reason || '사유 미기록'}`,
  });
  notify(state, {
    taskId: task.id,
    level: 'error',
    message: `${task.id} ${step.index}단계 실패. 수정 작업을 만들거나 결과를 다시 붙여넣으세요.`,
  });
  touchTask(task);
}

export function setStepWaitingInput(task, step, state, reason) {
  step.status = STEP_STATUS.WAITING_FOR_INPUT;
  step.note = reason || '사용자 입력 대기';
  activityPush(state, {
    type: 'STEP_WAITING_INPUT',
    level: 'warn',
    actor: step.role,
    taskId: task.id,
    message: `${step.index}단계 ${step.name} — 입력 대기: ${step.note}`,
  });
  touchTask(task);
}

/* ── GitHub workflow tracker ─────────────────────────────────────────────── */

export function githubStageIndex(stageKey) {
  const i = GITHUB_STAGES.findIndex((s) => s.key === stageKey);
  return i === -1 ? 0 : i;
}

export function setGithubStage(task, stageKey, state, extra = {}) {
  const valid = GITHUB_STAGES.some((s) => s.key === stageKey);
  if (!valid) return false;
  task.github.stage = stageKey;
  Object.assign(task.github, extra);
  task.github.history.push({ stage: stageKey, at: nowIso() });
  activityPush(state, {
    type: 'GITHUB_STAGE',
    level: 'info',
    actor: 'github',
    taskId: task.id,
    message: `GitHub 워크플로 단계 → ${GITHUB_STAGES.find((s) => s.key === stageKey).name}`,
  });
  touchTask(task);
  return true;
}

export function nextGithubStage(task) {
  const i = githubStageIndex(task.github.stage);
  return GITHUB_STAGES[i + 1] || null;
}

/* ── QA ──────────────────────────────────────────────────────────────────── */

export function qaEnsure(task) {
  if (!task.qa) task.qa = makeQA();
  if (!task.qa.checklist || task.qa.checklist.length !== 15) {
    const fresh = makeQA();
    if (!task.qa.checklist) task.qa.checklist = fresh.checklist;
  }
  // v1.5.0 모바일 페르소나 4종 — 기존 저장 상태에도 빠진 항목만 더한다(판정은 유지).
  if (!Array.isArray(task.qa.personas)) task.qa.personas = [];
  for (const def of QA_PERSONAS) {
    if (!task.qa.personas.some((p) => p && p.key === def.key)) {
      task.qa.personas.push({ key: def.key, status: 'PENDING', note: '' });
    }
  }
  return task.qa;
}

export function qaPersonaSet(task, key, status, note) {
  const qa = qaEnsure(task);
  const item = qa.personas.find((p) => p.key === key);
  if (!item) return;
  item.status = status;
  if (typeof note === 'string') item.note = note;
}

export function qaPersonaTotals(task) {
  const qa = qaEnsure(task);
  const t = { PASS: 0, FAIL: 0, WARNING: 0, 'N/A': 0, PENDING: 0 };
  qa.personas.forEach((p) => {
    if (t[p.status] === undefined) t.PENDING += 1;
    else t[p.status] += 1;
  });
  return t;
}

export function qaSetItem(task, key, status, note) {
  const qa = qaEnsure(task);
  const item = qa.checklist.find((c) => c.key === key);
  if (!item) return;
  item.status = status;
  if (typeof note === 'string') item.note = note;
}

export function qaTotals(task) {
  const qa = qaEnsure(task);
  const t = { PASS: 0, FAIL: 0, WARNING: 0, 'N/A': 0, PENDING: 0 };
  qa.checklist.forEach((c) => {
    if (t[c.status] === undefined) t.PENDING += 1;
    else t[c.status] += 1;
  });
  return t;
}

export function qaSetVerdict(task, verdict, note, state) {
  const qa = qaEnsure(task);
  qa.verdict = verdict;
  qa.verdictNote = note || '';
  qa.checkedAt = nowIso();
  const totals = qaTotals(task);
  activityPush(state, {
    type: verdict === QA_VERDICT.PASS ? 'QA_PASS' : verdict === QA_VERDICT.FAIL ? 'QA_FAIL' : 'QA_WARNING',
    level: verdict === QA_VERDICT.PASS ? 'success' : verdict === QA_VERDICT.FAIL ? 'error' : 'warn',
    actor: 'pickle2',
    taskId: task.id,
    message: `QA 판정 ${verdict} — PASS ${totals.PASS} / FAIL ${totals.FAIL} / WARNING ${totals.WARNING} / 미확인 ${totals.PENDING}.`,
  });
  if (verdict === QA_VERDICT.FAIL) {
    notify(state, {
      taskId: task.id,
      level: 'error',
      message: `${task.id} QA FAIL — 수정 작업을 만들어 ChatGPT 분석 → Pickle 1 수정 루프를 시작하세요.`,
    });
  }
  touchTask(task);
}

export function addIssue(task, issue) {
  const qa = qaEnsure(task);
  const item = {
    id: uid('iss'),
    problem: '',
    severity: 'MEDIUM',
    file: '',
    description: '',
    suggestedFix: '',
    createdAt: nowIso(),
    ...issue,
  };
  qa.issues.push(item);
  return item;
}

export function removeIssue(task, issueId) {
  const qa = qaEnsure(task);
  qa.issues = qa.issues.filter((i) => i.id !== issueId);
}

/** Create the fix loop task: ChatGPT 분석 → Pickle 1 수정 → QA 재검증 → 최종 검수. */
export function createFixTask(sourceTask, state, issueIds) {
  const qa = qaEnsure(sourceTask);
  const issues = qa.issues.filter((i) => !issueIds || issueIds.includes(i.id));
  if (!issues.length) throw new Error('선택된 이슈가 없습니다.');

  const defs = [
    { key: 'requirements', name: 'ChatGPT 분석', role: 'chatgpt', deliverable: '원인 분석 · 수정 범위 · 재현 조건' },
    { key: 'build', name: 'Pickle 1 수정', role: 'pickle1', deliverable: '수정 코드 · 변경 파일 · 검증 방법' },
    { key: 'qa', name: 'QA 재검증', role: 'pickle2', deliverable: '15항목 재판정 · 이슈 종결 여부' },
    { key: 'review', name: '최종 검수', role: 'chatgpt', deliverable: '종결 판단 · 남은 리스크' },
  ];

  const steps = defs.map((d, i) => ({
    key: d.key,
    index: i + 1,
    name: d.name,
    role: d.role,
    optional: false,
    status: i === 0 ? STEP_STATUS.READY : STEP_STATUS.WAITING,
    prompt: null,
    result: null,
    note: '',
    focus: '이슈의 재현 경로(Steps to Reproduce)를 그대로 따라가 원인을 확인하고, 테스트 기준(수용 기준)으로 결과를 판정한다.',
    startedAt: null,
    completedAt: null,
    failedReason: '',
    revisions: [],
    parallel: null,
  }));

  const project = projectById(state, sourceTask.projectId);
  const testCriteria = [...(sourceTask.acceptance || [])];
  const reproLines = issues
    .map((i, n) => `${n + 1}. [${i.severity}] ${i.problem || '(제목 없음)'} — 재현 경로: ${String(i.steps || '').trim() || '미기재'}`)
    .join('\n');
  const issueText = issues
    .map(
      (i, n) =>
        `${n + 1}. [${i.severity}] ${i.problem || '(제목 없음)'} — 파일: ${i.file || '미지정'}\n   증상: ${i.description || '-'}\n   재현 경로(Steps to Reproduce): ${String(i.steps || '').trim() || '미기재'}\n   제안: ${i.suggestedFix || '-'}`,
    )
    .join('\n');

  const task = {
    id: uniqueTaskId(state),
    title: `[수정] ${sourceTask.title}`,
    goal: `${sourceTask.id} QA에서 나온 ${issues.length}건의 이슈를 재현 경로대로 따라가 수정하고 재검증한다.`,
    priority: issues.some((i) => i.severity === 'CRITICAL') ? 'URGENT' : 'HIGH',
    type: 'FIX',
    projectId: sourceTask.projectId,
    status: TASK_STATUS.PLANNED,
    createdAt: nowIso(),
    startedAt: null,
    completedAt: null,
    requirements: [
      `원본 작업 ${sourceTask.id}의 QA 이슈 ${issues.length}건을 모두 처리`,
      '이슈별 재현 경로(Steps to Reproduce)를 그대로 따라 수정 전/후 동작 비교 기록',
      `테스트 기준: ${testCriteria.length ? testCriteria.join(' · ') : '수용 기준 없음 — QA 판정 메모로 대신한다'}`,
      '기존 기능 회귀 없음 확인',
      '390×844 / 1440×900 가로 넘침 0px · 콘솔 오류 0건',
    ],
    doNot: [...(sourceTask.doNot || [])],
    acceptance: ['QA 이슈 전건 종결 또는 근거 있는 보류 판단', '재검증 판정 PASS 또는 WARNING', '빌드/배포 상태 확인'],
    tags: ['fix', ...(issues.map((i) => i.severity))].filter((v, i, a) => a.indexOf(v) === i),
    scopeFiles: [...new Set(issues.map((i) => i.file).filter(Boolean))],
    needsMotion: false,
    source: 'QA_FAIL',
    parentTaskId: sourceTask.id,
    fixIssues: issues,
    issueDigest: issueText,
    reproSteps: reproLines,
    testCriteria,
    steps,
    github: makeGitHubTrack(),
    qa: makeQA(),
  };
  state.tasks.unshift(task);
  activityPush(state, {
    type: 'FIX_TASK_CREATED',
    level: 'warn',
    actor: 'pickle2',
    taskId: task.id,
    message: `${sourceTask.id} QA 이슈 ${issues.length}건으로 수정 작업 ${task.id}를 만들었습니다 (ChatGPT 분석 → Pickle 1 수정).`,
  });
  notify(state, {
    taskId: task.id,
    level: 'warn',
    message: `${task.id} 수정 작업 생성 — 1단계 ChatGPT 분석 카드를 복사하세요.`,
  });
  return task;
}

/* ── Misc ────────────────────────────────────────────────────────────────── */

export function nextActionLabel(step) {
  if (!step) return '완료';
  switch (step.status) {
    case STEP_STATUS.READY:
      return `작업 카드 복사 (${step.name})`;
    case STEP_STATUS.WORKING:
      return `결과 붙여넣기 (${step.name})`;
    case STEP_STATUS.WAITING_FOR_INPUT:
      return `입력 후 재개 (${step.name})`;
    case STEP_STATUS.FAILED:
      return `실패 처리됨 (${step.name})`;
    default:
      return step.name;
  }
}

export function statusTone(status) {
  switch (status) {
    case STEP_STATUS.COMPLETED:
      return 'ok';
    case STEP_STATUS.WORKING:
      return 'work';
    case STEP_STATUS.READY:
      return 'ready';
    case STEP_STATUS.WAITING_FOR_INPUT:
      return 'input';
    case STEP_STATUS.FAILED:
      return 'fail';
    case STEP_STATUS.SKIPPED:
      return 'skip';
    default:
      return 'idle';
  }
}

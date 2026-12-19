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
  TASK_PHASE,
  TASK_PHASES,
  APPROVAL_KINDS,
  APPROVAL_STATUS,
  taskPhaseMeta,
  taskPhaseLabel,
  taskPhaseTone,
  approvalKindMeta,
  approvalKindLabel,
  approvalStatusLabel,
  deriveTaskPhase,
  makeSteps,
  makeQA,
  makeGitHubTrack,
  uid,
  nowIso,
  uniqueTaskId,
  memberById,
  projectById,
  memberAssignedToProject,
  normalizeMemberPermissions,
} from './data.js?v=1.11.0';
import * as LOCKS from './locks.js?v=1.11.0';

export {
  STEP_STATUS,
  TASK_STATUS,
  QA_VERDICT,
  TASK_PHASE,
  TASK_PHASES,
  APPROVAL_KINDS,
  APPROVAL_STATUS,
  taskPhaseMeta,
  taskPhaseLabel,
  taskPhaseTone,
  approvalKindMeta,
  approvalKindLabel,
  approvalStatusLabel,
  deriveTaskPhase,
};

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

/* ── v1.8.0 (Phase 3) · Task 12상태 머신 ────────────────────────────────── */

/**
 * 허용 전이표 — 목표 상태별로 "여기서 올 수 있는 상태".
 * `null`은 어디서든 올 수 있는 게이트(승인 대기·수정 필요)를 뜻한다.
 * 앞으로 가는 전이 외에, 검수·diff·완료에서 작업으로 돌아가는 되돌림(재작업)도 허용한다.
 */
export const PHASE_TRANSITIONS = {
  REQUESTED: ['MEETING', 'ASSIGNED'],
  MEETING: ['REQUESTED', 'ASSIGNED'],
  ASSIGNED: ['REQUESTED', 'MEETING', 'IN_PROGRESS'],
  IN_PROGRESS: ['ASSIGNED', 'MEETING', 'REVIEWING', 'DIFF_READY', 'NEEDS_FIX', 'WAITING_APPROVAL', 'APPROVED'],
  DIFF_READY: ['IN_PROGRESS', 'REVIEWING', 'NEEDS_FIX', 'WAITING_APPROVAL', 'APPROVED'],
  REVIEWING: ['IN_PROGRESS', 'DIFF_READY', 'NEEDS_FIX', 'WAITING_APPROVAL', 'APPROVED'],
  NEEDS_FIX: null,
  WAITING_APPROVAL: null,
  APPROVED: ['WAITING_APPROVAL', 'DIFF_READY', 'REVIEWING', 'IN_PROGRESS'],
  PR_OPEN: ['APPROVED', 'REVIEWING', 'DIFF_READY', 'WAITING_APPROVAL', 'MERGED'],
  MERGED: ['PR_OPEN', 'APPROVED', 'REVIEWING'],
  DONE: ['MERGED', 'PR_OPEN', 'APPROVED', 'REVIEWING', 'DIFF_READY', 'IN_PROGRESS'],
};

/** 목표 상태로의 전이가 허용되는가. */
export function canTransition(from, to) {
  if (!to || !TASK_PHASE[to]) return false;
  if (!from) return true;
  if (from === to) return true;
  const allowed = PHASE_TRANSITIONS[to];
  if (allowed === null) return true;
  return Array.isArray(allowed) && allowed.includes(from);
}

function phaseHistoryPush(task, entry) {
  if (!Array.isArray(task.phaseHistory)) task.phaseHistory = [];
  task.phaseHistory.push(entry);
  if (task.phaseHistory.length > 60) task.phaseHistory = task.phaseHistory.slice(-60);
}

/**
 * Task의 phase를 전이한다.
 * - `opts.auto`(파생 동기화)면 허용 전이표를 건너뛰고 실제 상태를 따른다.
 *   그래도 바뀐 경우만 이력을 남긴다.
 * @returns {{ok:boolean, changed:boolean, from:string, to:string, reason?:string, message?:string}}
 */
export function transitionTask(task, phase, state, meta = {}, opts = {}) {
  if (!task) return { ok: false, changed: false, from: '', to: '', reason: 'NO_TASK' };
  const to = String(phase || '');
  if (!TASK_PHASE[to]) {
    return { ok: false, changed: false, from: task.phase || '', to, reason: 'UNKNOWN', message: `알 수 없는 상태입니다: ${to}` };
  }
  const from = task.phase || '';
  if (from === to) return { ok: true, changed: false, from, to };
  if (!opts.auto && !canTransition(from, to)) {
    return {
      ok: false,
      changed: false,
      from,
      to,
      reason: 'FORBIDDEN',
      message: `${taskPhaseLabel(from)} → ${taskPhaseLabel(to)} 전이는 허용되지 않습니다.`,
    };
  }
  task.phase = to;
  task.updatedAt = nowIso();
  phaseHistoryPush(task, {
    from: from || null,
    to,
    at: nowIso(),
    source: meta.source || (opts.auto ? 'AUTO' : 'MANUAL'),
    stepIndex: meta.stepIndex === undefined ? null : meta.stepIndex,
    actor: meta.actor || 'system',
    note: String(meta.note || '').slice(0, 200),
  });
  if (state) {
    activityPush(state, {
      type: 'TASK_PHASE',
      level: to === TASK_PHASE.NEEDS_FIX ? 'warn' : to === TASK_PHASE.DONE ? 'success' : 'info',
      actor: meta.actor || 'system',
      taskId: task.id,
      message: `${task.id} 단계 상태 → ${taskPhaseLabel(to)} (${to})${from ? ` · 이전 ${from}` : ''}${
        meta.note ? ` — ${String(meta.note).slice(0, 80)}` : ''
      }`,
    });
  }
  return { ok: true, changed: true, from, to };
}

/**
 * 실제 단계·승인·GitHub 기록에서 phase를 다시 계산해 맞춘다(파생 동기화).
 * 사용자가 손으로 고른 phase와 실제 상태가 어긋나지 않게 각 상태 변화 뒤 호출한다.
 */
export function syncTaskPhase(task, state, meta = {}) {
  if (!task) return { ok: false, changed: false, from: '', to: '' };
  const derived = deriveTaskPhase(task);
  return transitionTask(task, derived, state, { ...meta, source: meta.source || 'DERIVED' }, { auto: true });
}

/** 사용자가 고른 phase로 직접 전이(허용 전이표 적용). */
export function setTaskPhase(task, phase, state, meta = {}) {
  const out = transitionTask(task, phase, state, { ...meta, source: meta.source || 'MANUAL' });
  if (out.ok && out.changed) touchTask(task);
  return out;
}

/* ── v1.8.0 (Phase 3) · 승인 레코드 (`task.approvals[]`) ────────────────── */

function approvalStore(state) {
  if (!state) return [];
  if (!Array.isArray(state.approvals)) state.approvals = [];
  return state.approvals;
}

/**
 * 승인 요청을 기록한다(PENDING). 확인 모달을 열 때 호출한다.
 * - 작업이 연결돼 있으면 `task.approvals[]`, 없으면 `state.approvals[]`(전역 원장)에 남긴다.
 * - 작업의 phase를 WAITING_APPROVAL로 옮긴다(승인 전에는 다음 진행을 기다림).
 */
export function requestApproval(state, task, meta = {}) {
  const kind = approvalKindMeta(meta.kind) ? meta.kind : 'COMMIT';
  const record = {
    id: uid('apr'),
    taskId: task ? task.id : meta.taskId || '',
    kind,
    status: APPROVAL_STATUS.PENDING,
    summary: String(meta.summary || approvalKindLabel(kind)).slice(0, 400),
    target: String(meta.target || '').slice(0, 300),
    requestedBy: meta.actor || 'user',
    requestedAt: nowIso(),
    decidedBy: '',
    decidedAt: null,
    note: String(meta.note || '').slice(0, 400),
    previousPhase: task ? task.phase || '' : '',
  };
  if (task) {
    if (!Array.isArray(task.approvals)) task.approvals = [];
    task.approvals.push(record);
    if (state) {
      transitionTask(task, TASK_PHASE.WAITING_APPROVAL, state, {
        source: 'APPROVAL_REQUEST',
        note: `${approvalKindLabel(kind)} 승인 요청`,
        actor: record.requestedBy,
        stepIndex: meta.stepIndex === undefined ? null : meta.stepIndex,
      });
    }
  } else {
    approvalStore(state).push(record);
  }
  if (state) {
    activityPush(state, {
      type: 'APPROVAL_REQUESTED',
      level: 'info',
      actor: record.requestedBy,
      taskId: record.taskId || null,
      message: `${approvalKindLabel(kind)} 승인 요청 — ${record.summary}${record.target ? ` (${record.target})` : ''}`,
    });
  }
  return record;
}

/**
 * v1.9.0 — 승인 모달이 열린 채 새로고침될 때 남는 stale PENDING 승인 정리.
 * 페이지가 새로 열리면 열려 있던 확인 모달이 없으므로, 아직 PENDING인 승인은
 * "새로고침으로 모달이 닫혀 자동 거절"로 마감하고 phase를 실제 기록으로 되돌린다.
 * @returns {Array<{id:string, taskId:string, kind:string}>} 정리한 레코드
 */
export function cleanupStaleApprovals(state) {
  if (!state) return [];
  const cleaned = [];
  const targets = [];
  if (Array.isArray(state.approvals)) targets.push({ task: null, list: state.approvals });
  (state.tasks || []).forEach((t) => {
    if (t && Array.isArray(t.approvals)) targets.push({ task: t, list: t.approvals });
  });
  targets.forEach(({ task, list }) => {
    list.slice().forEach((a) => {
      if (!a || a.status !== APPROVAL_STATUS.PENDING) return;
      const out = decideApproval(state, task, a.id, APPROVAL_STATUS.REJECTED, {
        actor: 'system',
        note: '승인 모달이 열린 채 새로고침되어 자동 거절(stale PENDING 정리)',
      });
      if (out.ok) cleaned.push({ id: a.id, taskId: a.taskId || '', kind: a.kind });
    });
  });
  return cleaned;
}

/** 승인 요청의 결정을 기록한다(APPROVED/REJECTED). */
export function decideApproval(state, task, approvalId, decision, meta = {}) {
  const list = task && Array.isArray(task.approvals) ? task.approvals : approvalStore(state);
  const record = list.find((a) => a && a.id === approvalId);
  if (!record) return { ok: false, reason: 'NOT_FOUND' };
  if (record.status !== APPROVAL_STATUS.PENDING) return { ok: false, reason: 'ALREADY_DECIDED', record };
  record.status = decision === APPROVAL_STATUS.REJECTED ? APPROVAL_STATUS.REJECTED : APPROVAL_STATUS.APPROVED;
  record.decidedBy = meta.actor || 'user';
  record.decidedAt = nowIso();
  if (meta.note) record.note = String(meta.note).slice(0, 400);
  if (state) {
    activityPush(state, {
      type: record.status === APPROVAL_STATUS.APPROVED ? 'APPROVAL_APPROVED' : 'APPROVAL_REJECTED',
      level: record.status === APPROVAL_STATUS.APPROVED ? 'success' : 'warn',
      actor: record.decidedBy,
      taskId: record.taskId || null,
      message: `${approvalKindLabel(record.kind)} ${approvalStatusLabel(record.status)} — ${record.summary}`,
    });
  }
  if (task) {
    if (record.status === APPROVAL_STATUS.APPROVED) {
      transitionTask(task, TASK_PHASE.APPROVED, state, {
        source: 'APPROVAL_APPROVED',
        note: `${approvalKindLabel(record.kind)} 승인`,
        actor: record.decidedBy,
      });
    } else {
      syncTaskPhase(task, state, { source: 'APPROVAL_REJECTED', note: `${approvalKindLabel(record.kind)} 거절` });
    }
  }
  return { ok: true, record };
}

/** 작업의 가장 최근 PENDING 승인. */
export function pendingApproval(state, task) {
  const list = task && Array.isArray(task.approvals) ? task.approvals : [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (list[i] && list[i].status === APPROVAL_STATUS.PENDING) return list[i];
  }
  return null;
}

/** 작업(없으면 전역)의 승인 이력 — 최근 순. */
export function approvalHistory(state, task, limit = 20) {
  const own = task && Array.isArray(task.approvals) ? task.approvals : [];
  const tied = state && Array.isArray(state.approvals)
    ? state.approvals.filter((a) => (task ? a.taskId === task.id : true))
    : [];
  return [...own, ...tied]
    .filter(Boolean)
    .sort((a, b) => String(b.requestedAt || '').localeCompare(String(a.requestedAt || '')))
    .slice(0, limit);
}

/** 승인 통계(승인/거절/대기). */
export function approvalTotals(state, task) {
  const totals = { APPROVED: 0, REJECTED: 0, PENDING: 0 };
  approvalHistory(state, task, 500).forEach((a) => {
    if (totals[a.status] === undefined) totals.PENDING += 1;
    else totals[a.status] += 1;
  });
  return totals;
}

/* ── v1.8.0 (Phase 3) · 작업 로그 Markdown 내보내기 ─────────────────────── */

function mdEscape(value) {
  return String(value === null || value === undefined ? '' : value).replace(/\|/g, '\\|');
}

function mdTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/**
 * 작업 하나의 상태·단계·승인·활동 타임라인을 Markdown으로 만든다.
 * 화면의 [Markdown 내보내기]가 이 문자열을 파일/클립보드로 내보낸다.
 */
export function taskLogMarkdown(task, state, opts = {}) {
  if (!task) return '';
  const project = projectById(state, task.projectId);
  const prog = progress(task);
  const approvals = approvalHistory(state, task, 100);
  const acts = ((state && state.activity) || [])
    .filter((a) => a && a.taskId === task.id)
    .slice()
    .sort((a, b) => String(a.ts || '').localeCompare(String(b.ts || '')));
  const locks = state ? LOCKS.locksHeldByTask(state, task.id) : [];
  const lines = [];
  lines.push(`# ${task.id} · ${task.title}`);
  lines.push('');
  lines.push('> AI OFFICE 작업 로그 (Markdown 내보내기)');
  lines.push(`> 내보낸 시각: ${mdTime(nowIso())}${opts.author ? ` · 작성자 ${opts.author}` : ''}`);
  lines.push('');
  lines.push('## 요약');
  lines.push('');
  lines.push('| 항목 | 값 |');
  lines.push('| --- | --- |');
  lines.push(`| 프로젝트 | ${mdEscape(project ? `${project.name} (${project.owner}/${project.repo})` : task.projectId || '—')} |`);
  lines.push(`| 상태 (TASK_STATUS) | ${mdEscape(task.status)} |`);
  lines.push(`| 단계 (phase) | ${mdEscape(`${taskPhaseLabel(task.phase)} (${task.phase})`)} |`);
  lines.push(`| 우선순위 · 유형 | ${mdEscape(`${task.priority} · ${task.type}`)} |`);
  lines.push(`| 진행 | ${prog.done}/${prog.total} (${prog.pct}%) |`);
  lines.push(`| 생성 · 시작 · 완료 | ${mdTime(task.createdAt)} · ${mdTime(task.startedAt)} · ${mdTime(task.completedAt)} |`);
  lines.push(`| 브랜치 · 커밋 · PR | ${mdEscape(`${task.github && task.github.branch ? task.github.branch : '—'} · ${(task.github && task.github.commit) || '—'} · ${task.github && task.github.pr ? `#${task.github.pr}` : '—'}`)} |`);
  lines.push(`| QA 판정 | ${mdEscape((task.qa && task.qa.verdict) || '미판정')} |`);
  lines.push('');

  lines.push('## 목표');
  lines.push('');
  lines.push(String(task.goal || task.title || '').trim() || '—');
  lines.push('');

  if (Array.isArray(task.requirements) && task.requirements.length) {
    lines.push('## 요구사항');
    lines.push('');
    task.requirements.forEach((r, i) => lines.push(`${i + 1}. ${r}`));
    lines.push('');
  }
  if (Array.isArray(task.acceptance) && task.acceptance.length) {
    lines.push('## 수용 기준');
    lines.push('');
    task.acceptance.forEach((a) => lines.push(`- ${a}`));
    lines.push('');
  }

  lines.push('## 단계');
  lines.push('');
  lines.push('| # | 단계 | 담당 | 상태 | 시작 | 완료 | 재실행 | 결과 |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
  stepsOf(task).forEach((s) => {
    const who = (memberById(state, s.role) || {}).name || s.role;
    const revs = Array.isArray(s.revisions) ? s.revisions.length : 0;
    const resultLen = String(s.result || '').length;
    lines.push(
      `| ${s.index} | ${mdEscape(s.name)}${s.optional ? ' (선택)' : ''} | ${mdEscape(who)} | ${mdEscape(s.status)} | ${mdTime(s.startedAt)} | ${mdTime(s.completedAt)} | ${revs ? `${revs}회` : '—'} | ${resultLen ? `${resultLen.toLocaleString()}자` : '—'} |`,
    );
  });
  lines.push('');

  if (Array.isArray(task.phaseHistory) && task.phaseHistory.length) {
    lines.push('## 단계(phase) 이력');
    lines.push('');
    task.phaseHistory.forEach((h) => {
      lines.push(
        `- ${mdTime(h.at)} · ${h.from ? `${taskPhaseLabel(h.from)} → ` : ''}**${taskPhaseLabel(h.to)}** (${h.to}) · ${h.source || 'MANUAL'}${h.note ? ` — ${h.note}` : ''}`,
      );
    });
    lines.push('');
  }

  lines.push('## 승인 이력');
  lines.push('');
  if (!approvals.length) {
    lines.push('- (기록된 승인 없음)');
  } else {
    lines.push('| 시각 | 종류 | 결정 | 대상 | 요약 | 결정자 · 시각 |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    approvals.forEach((a) => {
      lines.push(
        `| ${mdTime(a.requestedAt)} | ${mdEscape(approvalKindLabel(a.kind))} | ${mdEscape(approvalStatusLabel(a.status))} | ${mdEscape(a.target || '—')} | ${mdEscape(a.summary || '—')} | ${mdEscape(a.decidedBy || '—')} · ${mdTime(a.decidedAt)} |`,
      );
    });
  }
  lines.push('');

  if (locks.length) {
    lines.push('## 파일 락 (단일 브라우저)');
    lines.push('');
    locks.forEach((l) =>
      lines.push(`- \`${l.path}\` · ${l.taskId}${l.stepIndex !== null && l.stepIndex !== undefined ? ` ${l.stepIndex}단계` : ''} · 만료 ${mdTime(l.expiresAt)}`),
    );
    lines.push('');
  }

  lines.push('## 활동 타임라인');
  lines.push('');
  if (!acts.length) {
    lines.push('- (기록된 활동 없음)');
  } else {
    acts.forEach((a) => {
      const who = a.actor && a.actor !== 'user' && a.actor !== 'system' ? `[${(memberById(state, a.actor) || {}).name || a.actor}] ` : '';
      lines.push(`- ${mdTime(a.ts)} · ${a.type || 'ACTIVITY'} · ${who}${a.message || ''}`);
    });
  }
  lines.push('');

  if (task.qa && Array.isArray(task.qa.issues) && task.qa.issues.length) {
    lines.push('## QA 이슈');
    lines.push('');
    task.qa.issues.forEach((i, n) => {
      lines.push(`${n + 1}. [${i.severity || 'MEDIUM'}] ${i.problem || '(제목 없음)'} — 파일: ${i.file || '미지정'}`);
      if (i.steps) lines.push(`   - 재현 경로: ${i.steps}`);
      if (i.suggestedFix) lines.push(`   - 제안: ${i.suggestedFix}`);
    });
    lines.push('');
  }

  lines.push('---');
  lines.push('AI OFFICE · 이 파일은 앱이 만든 기록입니다. 확인하지 못한 값은 비워 두고 추측해 채우지 않았습니다.');
  return lines.join('\n');
}

/** 내보내기 파일 이름 — `TASK-...md` (경로 문자 제거). */
export function taskLogFileName(task) {
  const base = String((task && task.id) || 'task').replace(/[^A-Za-z0-9._-]+/g, '-');
  return `${base}-log.md`;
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
    // v1.8.0 (Phase 3) — 12상태 머신·승인 레코드·이력. 기존 status 5종은 그대로 둔다.
    phase: TASK_PHASE.REQUESTED,
    approvals: [],
    phaseHistory: [{ from: null, to: TASK_PHASE.REQUESTED, at: nowIso(), source: 'TASK_CREATED', stepIndex: null, actor: 'system', note: '' }],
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

export function startTask(task, state, opts = {}) {
  if (task.status === TASK_STATUS.RUNNING) return task;
  task.status = TASK_STATUS.RUNNING;
  task.startedAt = task.startedAt || nowIso();
  const first = stepsOf(task)[0];
  if (first && first.status === STEP_STATUS.WAITING) first.status = STEP_STATUS.READY;
  /*
   * v1.8.0 (Phase 3) — 시작 시 scopeFiles에 로컬 락을 건다.
   * 다른 작업이 쥐고 있는 파일은 빼앗지 않고 충돌로 알린다(작업 자체는 시작).
   */
  if (opts.locks !== false) {
    const out = LOCKS.acquireLocksForTask(state, task, { memberId: first ? first.role : '', stepIndex: null });
    const heldByOther = LOCKS.taskLockConflicts(state, task);
    if (out.conflicts.length || heldByOther.length) {
      const names = (out.conflicts.length ? out.conflicts.map((c) => c.path) : heldByOther.map((c) => c.path)).slice(0, 5);
      activityPush(state, {
        type: 'LOCK_CONFLICT',
        level: 'warn',
        actor: 'system',
        taskId: task.id,
        message: `파일 락 충돌 — ${names.join(', ')} 은(는) 다른 작업이 락 중입니다. 해당 파일은 잠그지 않고 시작했습니다(단일 브라우저 락).`,
      });
      notify(state, {
        taskId: task.id,
        level: 'warn',
        message: `${task.id} 락 충돌 ${names.length}건 — ${names.join(', ')}. 파일 수정 전에 락 현황을 확인하세요.`,
      });
    }
  }
  syncTaskPhase(task, state, { source: 'TASK_STARTED', note: '작업 시작' });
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

  /*
   * v1.8.0 (Phase 3) — 다른 작업이 락을 쥐고 있는 파일은 카드에도 명시한다.
   * 락은 단일 브라우저(localStorage) 기준이라, 이 정보도 이 브라우저 안에서만 정확하다.
   */
  if (state) {
    const conflicts = LOCKS.taskLockConflicts(state, task);
    if (conflicts.length) {
      sections.push([
        'LOCKED FILES (다른 작업이 락 중 — 이 파일은 의견만, 직접 수정 금지)',
        bullet(
          conflicts.map(
            (c) =>
              `${c.path} — ${c.lock.taskId}${c.lock.stepIndex ? ` ${c.lock.stepIndex}단계` : ''} 락 (만료 ${LOCKS.formatLockRemaining(c.lock)} 남음)`,
          ),
        ),
      ]);
    }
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

  // v1.9.0 (Phase 2 1단계) — AI 발언 규칙: 모든 발언 앞에 [멤버이름] 머리말.
  const speakerName = member ? member.name : String(step.role || 'AI');
  sections.push([
    'OUTPUT FORMAT',
    [
      revComment ? '한국어로 답하세요. 이번에는 재실행이므로 수정본 전체를 아래 형식으로 내세요.' : '한국어로 답하세요. 아래 형식을 지켜 주세요.',
      `0) 머리말 — 응답 첫 줄은 반드시 [${speakerName}] 로 시작합니다 (AI 발언 규칙: [멤버이름] 머리말)`,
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
  lines.push(`TASK ID: ${task.id}${task.phase ? ` · PHASE: ${task.phase}` : ''}`);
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
  syncTaskPhase(task, state, { source: 'STEP_REVISED', stepIndex: step.index });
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

/* ── v1.8.0 · 단계 작업 시작 시 로컬 파일 락 ─────────────────────────────── */

/**
 * 단계가 WORKING으로 넘어갈 때 scopeFiles에 락을 걸고, 충돌은 한 번만 알린다.
 * (다른 작업의 락은 빼앗지 않는다 — 워크플로 수정 화면이 "의견만" 안내를 띄운다)
 */
export function acquireStepLocks(task, step, state, opts = {}) {
  if (!task || !step) return { acquired: [], conflicts: [] };
  const out = LOCKS.acquireLocksForTask(state, task, {
    memberId: opts.memberId || step.role || '',
    stepIndex: step.index,
    ttlMs: opts.ttlMs,
  });
  const conflicts = out.conflicts.length ? out.conflicts : LOCKS.taskLockConflicts(state, task);
  if (conflicts.length && step.lockConflictAt !== nowIso().slice(0, 16)) {
    step.lockConflictAt = nowIso().slice(0, 16);
    const names = conflicts.map((c) => c.path).slice(0, 5);
    activityPush(state, {
      type: 'LOCK_CONFLICT',
      level: 'warn',
      actor: step.role,
      taskId: task.id,
      message: `${step.index}단계 ${step.name} — ${names.join(', ')} 은(는) 다른 작업이 락 중입니다. 락을 빼앗지 않고 진행합니다.`,
    });
  }
  return { acquired: out.acquired, conflicts };
}

/** 단계 종료(완료·실패·건너뜀) 시 그 단계가 쥔 락을 해제한다. */
export function releaseStepLocks(task, step, state) {
  if (!task || !step) return [];
  const released = LOCKS.releaseLocksForTask(state, task.id, { stepIndex: step.index });
  if (released.length && state) {
    activityPush(state, {
      type: 'LOCK_RELEASED',
      level: 'info',
      actor: step.role,
      taskId: task.id,
      message: `${step.index}단계 ${step.name} — 파일 락 ${released.length}개 해제 (${released.map((r) => r.path).join(', ')}).`,
    });
  }
  return released;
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
  if (step.status === STEP_STATUS.WORKING) acquireStepLocks(task, step, state);
  syncTaskPhase(task, state, { source: 'STEP_WORKING', stepIndex: step.index });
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
  acquireStepLocks(task, step, state, { memberId: step.role });
  syncTaskPhase(task, state, { source: 'API_STARTED', stepIndex: step.index });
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
  releaseStepLocks(task, step, state);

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
    // 완료된 작업은 파일 락을 더 쥐지 않는다.
    LOCKS.releaseLocksForTask(state, task.id);
  }
  syncTaskPhase(task, state, { source: 'STEP_DONE', stepIndex: step.index });
  touchTask(task);
  return next;
}

export function skipStep(task, step, state, note) {
  step.status = STEP_STATUS.SKIPPED;
  step.note = note || '사용자가 건너뜀';
  step.completedAt = nowIso();
  releaseStepLocks(task, step, state);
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
      LOCKS.releaseLocksForTask(state, task.id);
    }
  }
  syncTaskPhase(task, state, { source: 'STEP_SKIPPED', stepIndex: step.index });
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
  releaseStepLocks(task, step, state);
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
  syncTaskPhase(task, state, { source: 'STEP_FAILED', stepIndex: step.index, note: reason || '' });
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
  syncTaskPhase(task, state, { source: 'GITHUB_STAGE', note: GITHUB_STAGES.find((s) => s.key === stageKey).name });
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
  syncTaskPhase(task, state, { source: 'QA_VERDICT', note: `QA ${verdict}` });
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
    // v1.8.0 — 수정 작업은 "수정 필요" 상태에서 시작한다.
    phase: TASK_PHASE.REQUESTED,
    approvals: [],
    phaseHistory: [{ from: null, to: TASK_PHASE.REQUESTED, at: nowIso(), source: 'FIX_TASK_CREATED', stepIndex: null, actor: 'pickle2', note: '' }],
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

/* ── v1.10.0 (Phase 6) · 코드 수정 요청 · [코드 작업 결과] · scopeFiles 밖 경고 ── */

export const CODE_WORK_RESULT_TAG = '[코드 작업 결과]';
export const CODE_WORK_RESULT_FIELDS = [
  { key: 'summary', label: '요약' },
  { key: 'files', label: '수정 파일' },
  { key: 'reasons', label: '변경 이유' },
  { key: 'code', label: '전체 수정 코드 또는 패치' },
  { key: 'tests', label: '테스트/검증 포인트' },
];
export const CODE_EDIT_LIMITS = { fileChars: 60000, docChars: 3000, maxDocs: 3, stepChars: 1200 };
export const CODE_EDIT_ACTIONS = Object.freeze({ REQUEST: 'request', REVIEW: 'review', COMMIT: 'commit' });

/** AI가 반환할 [코드 작업 결과] 표준 템플릿(요약·수정 파일·변경 이유·전체 수정 코드 또는 패치·테스트/검증 포인트). */
export const CODE_WORK_RESULT_FORMAT = [
  '응답은 반드시 아래 [코드 작업 결과] 표준 템플릿으로 작성하세요. 첫 줄은 [코드 작업 결과] 입니다.',
  CODE_WORK_RESULT_TAG,
  '[담당 AI] <멤버 이름>',
  '[Task] <TASK-ID 또는 없음>',
  '[수정 파일] <저장소 기준 경로>',
  '1) 요약 — 이 수정이 무엇을 어떻게 바꾸는지 3줄 이내',
  '2) 수정 파일 — 바꾸는 파일 경로(여러 개면 쉼표 또는 줄바꿈)',
  '3) 변경 이유 — 왜 이렇게 바꾸는지(요구사항·수용 기준과 연결)',
  '4) 전체 수정 코드 또는 패치 — 아래 코드 블록에 수정할 파일의 전체 내용(바꾸지 않는 부분도 그대로) 또는 통합 diff 패치를 넣습니다. 파일 전체를 빠짐없이 내고, 일부만 보여 주지 마세요.',
  '```',
  '<여기에 전체 수정 코드 또는 통합 diff 패치>',
  '```',
  '5) 테스트/검증 포인트 — 실제로 확인할 것과 확인하지 못한 것을 구분',
].join('\n');

function normScopePath(p) {
  return String(p === null || p === undefined ? '' : p)
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '');
}

function scopeEntryMatches(entry, file) {
  const e = normScopePath(entry);
  const f = normScopePath(file);
  if (!e || !f) return false;
  if (e === f) return true;
  if (e.endsWith('/')) return f.startsWith(e);
  if (e.includes('*')) {
    const re = new RegExp(
      `^${e
        .split('*')
        .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
        .join('.*')}$`,
    );
    return re.test(f);
  }
  return false;
}

/**
 * 연결된 Task의 scopeFiles와 이 파일을 비교한다.
 * scopeFiles 밖이면 차단하지 않고 `scopeFiles 외 파일` 경고 배지·확인 문구에 쓴다.
 */
export function workflowScopeCheck(task, file) {
  if (!task || !file) return { linked: false, inScope: true, outOfScope: false, label: '', scopeFiles: [] };
  const scopeFiles = Array.isArray(task.scopeFiles) ? task.scopeFiles.filter(Boolean) : [];
  if (!scopeFiles.length) {
    return { linked: true, inScope: true, outOfScope: false, label: '', scopeFiles: [], note: 'scopeFiles 없음' };
  }
  const inScope = scopeFiles.some((e) => scopeEntryMatches(e, file));
  return {
    linked: true,
    inScope,
    outOfScope: !inScope,
    label: inScope ? '' : 'scopeFiles 외 파일',
    scopeFiles,
  };
}

/**
 * v1.10.0 (PR #8 메모 ④) — 코드 수정 요청·검수·커밋 전에 멤버 권한과 담당 프로젝트를 확인한다.
 * - 담당 프로젝트(memberAssignedToProject): 비어 있으면 전체 프로젝트
 * - request: canRead + canWrite · review: canReview · commit: canCommit
 * - canMerge는 항상 false(자동 merge 금지 원칙은 normalizeMemberPermissions가 강제)
 */
export function codeEditGuard(state, member, projectId, action = CODE_EDIT_ACTIONS.REQUEST) {
  if (!member) return { ok: false, code: 'NO_MEMBER', message: 'AI 멤버를 찾지 못했습니다.' };
  const name = member.name || member.id || 'AI';
  if (member.enabled === false) {
    return { ok: false, code: 'MEMBER_DISABLED', message: `${name} 멤버가 중지(enabled=false)되어 있습니다.`, memberId: member.id };
  }
  if (projectId && !memberAssignedToProject(member, projectId)) {
    const p = state ? (state.projects || []).find((x) => x.id === projectId) : null;
    return {
      ok: false,
      code: 'PROJECT_NOT_ASSIGNED',
      message: `${name} 멤버는 ${p ? p.name : projectId} 프로젝트 담당(assignedProjectIds)이 아닙니다.`,
      memberId: member.id,
    };
  }
  const perms = normalizeMemberPermissions(member.permissions);
  const fail = (code, message) => ({ ok: false, code, message, memberId: member.id, permissions: perms });
  if (action === CODE_EDIT_ACTIONS.REQUEST) {
    if (!perms.canRead) return fail('NO_READ_PERMISSION', `${name} 멤버에는 읽기 권한(canRead)이 없습니다.`);
    if (!perms.canWrite) return fail('NO_WRITE_PERMISSION', `${name} 멤버에는 코드 수정안 작성 권한(canWrite)이 없습니다.`);
  } else if (action === CODE_EDIT_ACTIONS.REVIEW) {
    if (!perms.canReview) return fail('NO_REVIEW_PERMISSION', `${name} 멤버에는 검수 권한(canReview)이 없습니다.`);
  } else if (action === CODE_EDIT_ACTIONS.COMMIT) {
    if (!perms.canCommit) return fail('NO_COMMIT_PERMISSION', `${name} 멤버에는 커밋 요청 권한(canCommit)이 없습니다.`);
  } else {
    return fail('INVALID_ACTION', `알 수 없는 권한 동작입니다: ${action}`);
  }
  return { ok: true, code: 'OK', message: '', memberId: member.id, permissions: perms, canMerge: false };
}

function bulletList(list, empty = '- (없음)') {
  return list && list.length ? list.map((x) => `- ${x}`).join('\n') : empty;
}

function numberedList(list, empty = '1. (없음)') {
  return list && list.length ? list.map((x, i) => `${i + 1}. ${x}`).join('\n') : empty;
}

function clipBlock(text, max, label) {
  const s = String(text || '');
  if (s.length <= max) return s;
  return `${s.slice(0, max).trim()}\n… (${label || '내용'} ${s.length.toLocaleString()}자 중 앞 ${max.toLocaleString()}자만 포함 — 전문은 저장소/AI OFFICE에 있음)`;
}

/**
 * "이 파일 AI에게 수정 요청" 프롬프트 — 현재 파일 원문 + 프로젝트 기억(AI/*.md 캐시 포함) +
 * 연결된 Task 요구사항·수용 기준 + LOCKED FILES 컨텍스트를 자동으로 넘긴다.
 */
export function buildCodeEditPrompt({ task = null, project = null, file = '', original = '', branch = '', state = null, member = null, instruction = '', step = null } = {}) {
  const projectId = project ? project.id : '';
  const memory = (project && project.memory) || {};
  const scope = workflowScopeCheck(task, file);
  const scopeFiles = task && Array.isArray(task.scopeFiles) ? task.scopeFiles : [];
  const lines = [];
  lines.push(`# AI OFFICE · CODE EDIT REQUEST (v1.10.0)`);
  lines.push('> 현재 파일 원문과 프로젝트 기억, 연결된 Task 요구사항, LOCKED FILES를 바탕으로 최소 범위의 수정안을 만듭니다.');
  lines.push('');
  lines.push('## 1. REQUEST');
  lines.push(`- 대상 파일: ${file || '(미선택)'}`);
  lines.push(`- 브랜치: ${branch || (project && project.branch) || '(미지정)'}`);
  lines.push(`- 프로젝트: ${project ? `${project.name} (${project.owner}/${project.repo})` : '(미지정)'}`);
  lines.push(`- 담당 AI: ${member ? member.name : '(미지정)'}`);
  if (task) {
    lines.push(`- 연결 Task: ${task.id} · ${task.title}${task.phase ? ` · phase ${task.phase}` : ''}`);
  } else {
    lines.push('- 연결 Task: 없음 (Task를 연결하면 요구사항·수용 기준이 함께 들어갑니다)');
  }
  lines.push(`- 수정 범위(scopeFiles): ${scopeFiles.length ? scopeFiles.join(', ') : '(없음)'}${scope.outOfScope ? ' — ⚠ 이 파일은 scopeFiles 밖입니다. 범위 밖 변경을 최소화하고 이유를 적으세요.' : ''}`);
  lines.push(`- 추가 지시: ${String(instruction || '').trim() || '(없음)'}`);
  lines.push('');

  lines.push('## 2. PROJECT MEMORY (프로젝트 기억)');
  const mem = [];
  if (memory.purpose) mem.push(`- 목적: ${memory.purpose}`);
  if (memory.current) mem.push(`- 현재 상태: ${memory.current}`);
  if (memory.keyPaths && memory.keyPaths.length) {
    mem.push('- 핵심 경로:');
    memory.keyPaths.slice(0, 6).forEach((k) => mem.push(`  · ${k.path} — ${k.desc}`));
  }
  if (memory.rules && memory.rules.length) {
    mem.push('- 작업 규칙:');
    memory.rules.slice(0, 8).forEach((r) => mem.push(`  · ${r}`));
  }
  if (memory.doNot && memory.doNot.length) {
    mem.push('- 하지 말 것:');
    memory.doNot.slice(0, 8).forEach((d) => mem.push(`  · ${d}`));
  }
  if (memory.design && memory.design.length) {
    mem.push('- 디자인 톤:');
    memory.design.slice(0, 4).forEach((d) => mem.push(`  · ${d}`));
  }
  lines.push(mem.length ? mem.join('\n') : '- (등록된 프로젝트 메모리 없음)');

  // AI/MASTER.md 등 저장소 AI 문서 캐시 — 있으면 함께 넣고, 없으면 정직하게 없음으로 적는다.
  const docPaths = (project && Array.isArray(project.docPaths) ? project.docPaths : []).slice();
  ['AI/MASTER.md', 'AI/TECHNICAL.md', 'AI/UX.md'].forEach((p) => {
    if (!docPaths.includes(p)) docPaths.push(p);
  });
  const cached = state && state.docs && projectId ? state.docs[projectId] || {} : {};
  const docsWithContent = docPaths.filter((p) => cached[p] && String(cached[p].content || '').trim());
  const chosen = docsWithContent.slice(0, CODE_EDIT_LIMITS.maxDocs);
  lines.push('');
  lines.push('### AI 문서 캐시 (프로젝트 기억 — AI/MASTER.md 등)');
  if (chosen.length) {
    chosen.forEach((p) => {
      lines.push(`#### ${p}`);
      lines.push('<<<');
      lines.push(clipBlock(cached[p].content, CODE_EDIT_LIMITS.docChars, p));
      lines.push('>>>');
    });
    const missing = docPaths.filter((p) => !chosen.includes(p));
    if (missing.length) lines.push(`- 캐시 없음(이번 요청에 미포함): ${missing.join(', ')}`);
  } else {
    lines.push('- AI 문서 캐시 없음 — 프로젝트 화면에서 AI/*.md를 불러오면 AI/MASTER.md 등이 함께 들어갑니다.');
  }
  lines.push('');

  lines.push('## 3. LINKED TASK (연결된 Task 요구사항)');
  if (task) {
    lines.push(`- ID: ${task.id}`);
    lines.push(`- 제목: ${task.title || ''}`);
    lines.push(`- 목표: ${task.goal || '(없음)'}`);
    lines.push(`- 우선순위/유형: ${task.priority || '-'} / ${task.type || '-'}`);
    lines.push('- 요구사항:');
    lines.push(numberedList(task.requirements));
    lines.push('- 수용 기준:');
    lines.push(bulletList(task.acceptance));
    lines.push('- 하지 말 것:');
    lines.push(bulletList(task.doNot));
    lines.push('- 수정 범위(scopeFiles):');
    lines.push(bulletList(scopeFiles));
    if (step && String(step.result || '').trim()) {
      lines.push(`- 연결 단계 결과 (${step.index}단계 ${step.name}):`);
      lines.push('<<<');
      lines.push(clipBlock(step.result, CODE_EDIT_LIMITS.stepChars, '단계 결과'));
      lines.push('>>>');
    }
    if (scope.outOfScope) {
      lines.push(`- ⚠ 경고: ${file} 은(는) scopeFiles 밖 파일입니다. 꼭 필요한 최소 수정만 하고 변경 이유에 적으세요.`);
    }
  } else {
    lines.push('- 연결된 Task 없음 — 추가 지시와 프로젝트 기억을 기준으로 최소 수정만 하세요.');
  }
  lines.push('');

  lines.push('## 4. LOCKED FILES (단일 브라우저 락 · 다른 작업이 락 중인 파일은 직접 수정 금지)');
  const locks = state && projectId ? LOCKS.locksFor(state, projectId) : [];
  if (locks.length) {
    locks.forEach((l) => {
      lines.push(
        `- ${l.path} — ${l.taskId}${l.stepIndex ? ` ${l.stepIndex}단계` : ''}${l.memberId ? ` (${l.memberId})` : ''} 락 · 남은 ${LOCKS.formatLockRemaining(l)}`,
      );
    });
  } else {
    lines.push('- (없음)');
  }
  lines.push('');

  lines.push(`## 5. CURRENT FILE — ${file || '(미선택)'} (원문 ${String(original || '').length.toLocaleString()}자)`);
  lines.push('<<<');
  lines.push(clipBlock(original, CODE_EDIT_LIMITS.fileChars, '파일 원문'));
  lines.push('>>>');
  lines.push('');
  lines.push('## 6. OUTPUT FORMAT — [코드 작업 결과]');
  lines.push(CODE_WORK_RESULT_FORMAT);
  lines.push('');
  lines.push('기존 기능을 깨지 않는 최소 수정으로 작성하고, 확인하지 못한 것은 확인 불가로 적으세요.');
  return lines.join('\n');
}

// 한국어에는 JS의 ASCII 단어 경계가 없으므로 구분자·공백·끝을 lookahead로 직접 확인한다.
const CODE_SECTION_LABEL_RES = {
  1: /^\s*(?:\*\*)?\s*요약(?=\s|[—–:：-]|$)/,
  2: /^\s*(?:\*\*)?\s*수정\s*파일(?=\s|[—–:：-]|$)/,
  3: /^\s*(?:\*\*)?\s*변경\s*이유(?=\s|[—–:：-]|$)/,
  4: /^\s*(?:\*\*)?\s*(?:전체\s*수정\s*코드|전체\s*코드|패치)(?=\s|[—–:：-]|$)/,
  5: /^\s*(?:\*\*)?\s*(?:테스트\s*\/?\s*검증\s*포인트|테스트)(?=\s|[—–:：-]|$)/,
};

/** v1.11.0 (PR #9 메모 ②) — 이 섹션 머리말이 자기 자리의 핵심 라벨로 시작하는지. */
function codeWorkSectionLabeled(n, rest) {
  const re = CODE_SECTION_LABEL_RES[n];
  return Boolean(re && re.test(String(rest || '')));
}

function codeWorkSections(lines) {
  const marks = [];
  // v1.10.0 검수 보강 — 코드 펜스(```·~~~) 안의 "1) …" 같은 번호 줄은 섹션 머리말이 아니다.
  // (문서·코드 안의 번호 목록을 섹션 경계로 오인해 전체 코드가 잘려 자동 채워지는 것을 막는다)
  let inFence = false;
  lines.forEach((line, i) => {
    if (/^\s*(?:```|~~~)/.test(line)) {
      inFence = !inFence;
      return;
    }
    if (inFence) return;
    const mClose = line.match(/^\s*(?:\*\*)?([1-5])\)\s*(?:\*\*)?\s*(.*)$/);
    const mDot = !mClose ? line.match(/^\s*(?:\*\*)?([1-5])\.\s*(?:\*\*)?\s*(.*)$/) : null;
    // v1.11.0 — `1.` 형식은 해당 자리의 섹션 라벨(요약·수정 파일 등)이 있을 때만 섹션으로 본다.
    // 일반 번호 목록 `1. / 2.`은 섹션 머리말로 오인하지 않는다.
    const m =
      mClose ||
      (mDot && codeWorkSectionLabeled(Number(mDot[1]), mDot[2] || '') ? mDot : null);
    if (m) marks.push({ n: Number(m[1]), idx: i, rest: m[2] || '' });
  });
  const out = {};
  marks.forEach((mark, k) => {
    if (out[mark.n] !== undefined) return;
    const end = k + 1 < marks.length ? marks[k + 1].idx : lines.length;
    const first = mark.rest
      .replace(/^\s*[—–:：-]\s*/, '')
      .replace(
        /^(?:요약|수정\s*파일|변경\s*이유|전체\s*수정\s*코드(?:\s*또는\s*패치)?|테스트\s*\/\s*검증\s*포인트)\s*[—–:：-]\s*/,
        '',
      )
      .trim();
    const tail = lines.slice(mark.idx + 1, end).join('\n').trim();
    out[mark.n] = {
      first,
      body: [first, tail].filter(Boolean).join('\n').trim(),
      tail,
      rawRest: mark.rest,
      labeled: codeWorkSectionLabeled(mark.n, mark.rest),
    };
  });
  return out;
}

function splitFiles(text) {
  return String(text || '')
    .split(/[\n,，]+/)
    .map((x) =>
      x
        .replace(/^\s*[-*•]\s*/, '')
        .replace(/^(?:수정\s*파일|파일)\s*[—–:：-]\s*/, '')
        .replace(/`/g, '')
        .trim(),
    )
    .filter((x) => x && !/^\(?(없음|none)\)?$/i.test(x));
}

/**
 * AI 응답을 [코드 작업 결과] 표준 템플릿으로 파싱한다.
 * 템플릿이 아니어도 코드 블록이 있으면 코드만 뽑고 structured=false로 정직하게 표시한다.
 */
export function parseCodeWorkResult(text) {
  const raw = String(text || '').trim();
  const result = {
    raw,
    structured: false,
    hasTemplate: raw.includes(CODE_WORK_RESULT_TAG),
    member: '',
    task: '',
    files: [],
    summary: '',
    reasons: '',
    code: '',
    codeKind: '',
    tests: '',
    found: [],
  };
  if (!raw) return result;
  const lines = raw.split(/\r?\n/);
  const memberM = raw.match(/^\s*\[\s*담당\s*AI\s*\]\s*[:：-]?\s*(.+)$/m);
  if (memberM) result.member = memberM[1].trim();
  const taskM = raw.match(/^\s*\[\s*Task\s*\]\s*[:：-]?\s*(.+)$/im);
  if (taskM) result.task = taskM[1].trim();
  const headerFiles = [...raw.matchAll(/^\s*\[\s*수정\s*파일\s*\]\s*[:：-]?\s*(.+)$/gm)].flatMap((m) => splitFiles(m[1]));

  const sec = codeWorkSections(lines);
  result.found = Object.keys(sec).map(Number).sort();
  // v1.11.0 (PR #9 메모 ②) — 일반 번호 목록(1. / 2.)만으로 structured:true로 오인하지 않는다.
  // `[코드 작업 결과]` 헤더 또는 핵심 섹션 라벨(수정 파일·전체 수정 코드/패치 등) 신호를 함께 확인한다.
  const labelSignals = Object.keys(sec)
    .map(Number)
    .filter((n) => sec[n] && sec[n].labeled)
    .sort();
  const headerSignals = Boolean(memberM || taskM || headerFiles.length);
  const coreLabeled = labelSignals.includes(2) || labelSignals.includes(4);
  result.sectionLabels = labelSignals;
  result.structured =
    result.hasTemplate ||
    coreLabeled ||
    (headerSignals && labelSignals.length >= 1) ||
    (labelSignals.length >= 3 && labelSignals.includes(1) && labelSignals.includes(3));
  if (sec[1]) result.summary = sec[1].body;
  if (sec[3]) result.reasons = sec[3].body;
  if (sec[5]) result.tests = sec[5].body;
  const files = [...headerFiles];
  if (sec[2]) splitFiles(sec[2].body).forEach((f) => files.push(f));
  result.files = [...new Set(files)];

  // 코드/패치 — 4) 섹션의 코드 펜스 우선, 없으면 전체 응답의 첫 코드 펜스
  const fenceRe = /```[^\n]*\r?\n([\s\S]*?)\r?\n```/;
  if (sec[4]) {
    const fm = sec[4].body.match(fenceRe) || sec[4].tail.match(fenceRe);
    if (fm) {
      result.code = fm[1].replace(/\r\n?/g, '\n');
    } else {
      const firstIsProse = sec[4].first && /(아래|다음|코드\s*블록|넣습니다|작성)/.test(sec[4].first) && !/[;{}]/.test(sec[4].first);
      result.code = (firstIsProse ? sec[4].tail : sec[4].body).replace(/\r\n?/g, '\n').trim();
    }
  }
  if (!result.code) {
    const anyFence = raw.match(fenceRe);
    if (anyFence) result.code = anyFence[1].replace(/\r\n?/g, '\n');
  }
  if (result.code) {
    const looksPatch = /^diff --git|^---\s+\S|^\+\+\+\s+\S|^@@\s/m.test(result.code);
    result.codeKind = looksPatch ? 'patch' : 'file';
  }
  return result;
}

/** 추출한 전체 코드를 원본 파일의 줄바꿈 끝맺음에 맞춘다. */
export function matchFileEnding(code, original) {
  let out = String(code || '').replace(/\r\n?/g, '\n');
  const orig = String(original || '');
  if (/\n$/.test(orig)) {
    if (out && !out.endsWith('\n')) out += '\n';
  } else {
    out = out.replace(/\n+$/, '');
  }
  return out;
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

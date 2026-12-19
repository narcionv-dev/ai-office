/**
 * AI OFFICE — 통합 오케스트레이션 파이프라인 (v1.11.0 · Phase 11)
 * -----------------------------------------------------------------------------
 * 기획 → 분배 → 파일 락 → 코드 수정 요청 → Diff → 검수(Phase 9) → 승인 대기 →
 * 커밋·PR → 완료까지 **전체 단계 진행 상태**와 **다음 권장 액션**을 계산한다.
 *
 * - 순수 함수: state·task·wf(워크플로 세션 상태)만 읽는다. 저장(saveState)은 호출한 쪽이 한다.
 * - 원클릭 실행(`orch-run`)은 API 멤버가 있는 단계만 자동 호출하며,
 *   커밋·PR·Merge는 항상 `approvalConfirm()` 확인 모달을 거친다(자동 merge 없음).
 */

import { STEP_STATUS, TASK_STATUS, TASK_PHASE, deriveTaskPhase, memberById } from './data.js?v=1.11.0';
import * as LOCKS from './locks.js?v=1.11.0';
import * as REVIEW from './review.js?v=1.11.0';

export const ORCH_STAGE_STATUS = Object.freeze({
  DONE: 'done',
  CURRENT: 'current',
  PENDING: 'pending',
  BLOCKED: 'blocked',
  SKIPPED: 'skipped',
});

export const ORCH_STAGES = Object.freeze([
  { key: 'plan', label: '기획', hint: '요구사항·UX·디자인' },
  { key: 'assign', label: '분배', hint: '담당 AI 배정·작업 착수' },
  { key: 'lock', label: '파일 락', hint: 'scopeFiles 로컬 락' },
  { key: 'code', label: '코드 수정 요청', hint: '개발 단계·AI 수정 요청' },
  { key: 'diff', label: 'Diff', hint: '수정안·Diff 비교' },
  { key: 'review', label: '검수', hint: 'review_passed / review_failed' },
  { key: 'approval', label: '승인 대기', hint: '확인 모달 승인' },
  { key: 'commit', label: '커밋·PR', hint: '새 브랜치 커밋 + PR (수동 확인)' },
  { key: 'done', label: '완료', hint: 'PR 생성·완료' },
]);

export const ORCH_STAGE_KEYS = ORCH_STAGES.map((s) => s.key);

const PLANNING_KEYS = ['requirements', 'ux', 'design'];
const BUILD_KEYS = ['build', 'dev', 'implementation', 'develop'];

function isStepDone(step) {
  return Boolean(step && (step.status === STEP_STATUS.COMPLETED || step.status === STEP_STATUS.SKIPPED));
}

function stepHasResult(step) {
  return Boolean(step && String(step.result || '').trim());
}

function shortSha(sha) {
  const s = String(sha || '');
  return s ? s.slice(0, 7) : '';
}

/**
 * 작업의 통합 오케스트레이션 상태.
 * @param {{task:object, state:object, wf?:object, opts?:{isApiMember?:Function, hasKey?:Function}}} args
 * @returns {{stages:Array, currentKey:string, next:object|null, pct:number, doneCount:number, total:number}}
 */
export function orchestrationState({ task, state, wf = null, opts = {} } = {}) {
  if (!task) return { stages: [], currentKey: '', next: null, pct: 0, doneCount: 0, total: ORCH_STAGES.length };
  const steps = Array.isArray(task.steps) ? task.steps : [];
  const gh = task.github || {};
  const rv = REVIEW.reviewEnsure(task);
  const wfLinked = wf && wf.fromTask === task.id ? wf : null;
  const phase = task.phase || deriveTaskPhase(task);

  /* ── 1. 기획 ── */
  const planning = steps.filter((s) => s && (PLANNING_KEYS.includes(s.key) || /요구사항|UX|디자인/.test(String(s.name || ''))));
  const planDone = planning.length ? planning.every(isStepDone) : steps.length === 0;
  const planDoneCount = planning.filter(isStepDone).length;

  /* ── 2. 분배(담당 배정·작업 착수) ── */
  const started =
    Boolean(task.startedAt) ||
    task.status === TASK_STATUS.RUNNING ||
    task.status === TASK_STATUS.DONE ||
    steps.some((s) => s && s.status !== STEP_STATUS.WAITING);
  const assignees = [...new Set(steps.filter((s) => s && s.role).map((s) => s.role))];
  const assigneeNames = assignees
    .map((id) => {
      const m = memberById(state, id);
      return m ? m.name : id;
    })
    .filter(Boolean);

  /* ── 3. 파일 락 ── */
  const scopeFiles = (task.scopeFiles || []).filter(Boolean).map((f) => LOCKS.normalizeLockPath(f));
  const held = LOCKS.locksHeldByTask(state, task.id);
  const heldPaths = new Set(held.map((l) => l.path));
  const conflicts = LOCKS.taskLockConflicts(state, task);
  // 락은 단계 완료 시 풀리므로, 현재 쥐고 있거나 이미 작업이 진행돼 락 단계를 지났으면 완료로 본다.
  const lockDone = scopeFiles.length
    ? scopeFiles.every((f) => heldPaths.has(f)) || (started && steps.some(isStepDone))
    : started;
  const lockDetail = scopeFiles.length
    ? `${heldPaths.size}/${scopeFiles.length}개 파일 락${conflicts.length ? ` · 충돌 ${conflicts.length}` : ''}${lockDone && !scopeFiles.every((f) => heldPaths.has(f)) ? ' · 락 단계 지남' : ''}`
    : 'scopeFiles 없음';

  /* ── 4. 코드 수정 요청 ── */
  const buildStep =
    steps.find((s) => s && BUILD_KEYS.includes(s.key)) || steps.find((s) => s && /개발|구현/.test(String(s.name || '')));
  const buildDone = Boolean(buildStep && isStepDone(buildStep) && (stepHasResult(buildStep) || buildStep.status === STEP_STATUS.SKIPPED));
  const wfAiDone = Boolean(wfLinked && wfLinked.ai && wfLinked.ai.status === 'done');
  const wfApplied = Boolean(wfLinked && wfLinked.ai && wfLinked.ai.status === 'done' && wfLinked.ai.applied);
  const codeDone = buildDone || wfApplied || wfAiDone;
  let codeDetail = '개발 단계 대기';
  if (wfAiDone) codeDetail = `${wfLinked.file || '파일'} AI 수정 결과 수신${wfApplied ? ' · 수정안 반영' : ''}`;
  else if (buildDone) codeDetail = `${buildStep.index}단계 ${buildStep.name} ${buildStep.status === STEP_STATUS.SKIPPED ? '건너뜀' : '결과 있음'}`;
  else if (buildStep && buildStep.status === STEP_STATUS.WORKING) codeDetail = `${buildStep.index}단계 ${buildStep.name} 작업 중`;

  /* ── 5. Diff ── */
  const wfChanged = Boolean(wfLinked && wfLinked.file && wfLinked.original !== wfLinked.draft);
  const hasCommit = Boolean(gh.commit || gh.pr);
  const diffDone = wfChanged || hasCommit;
  const coreSteps = steps.filter((s) => s && !s.optional);
  const coreDone = coreSteps.length > 0 && coreSteps.every(isStepDone);
  const diffSkipped = !diffDone && coreDone;
  const diffDetail = wfChanged
    ? `${wfLinked.file} 수정안 있음 (Diff 비교 가능)`
    : hasCommit
      ? `커밋 ${shortSha(gh.commit)}${gh.pr ? ` · PR #${gh.pr}` : ''}`
      : diffSkipped
        ? '워크플로 Diff 없음 — 단계 결과로 검수 진행'
        : '수정안·Diff 대기';

  /* ── 6. 검수 ── */
  let reviewStatus = ORCH_STAGE_STATUS.PENDING;
  let reviewDetail = '검수 전 — 체크리스트·테스트 스냅샷·AI 검수';
  if (rv.verdict === REVIEW.REVIEW_VERDICT.PASSED) {
    reviewStatus = ORCH_STAGE_STATUS.DONE;
    reviewDetail = `review_passed${rv.note ? ` — ${rv.note.slice(0, 60)}` : ''}`;
  } else if (rv.verdict === REVIEW.REVIEW_VERDICT.FAILED) {
    reviewStatus = ORCH_STAGE_STATUS.BLOCKED;
    reviewDetail = `review_failed — 재수정 필요${rv.note ? ` (${rv.note.slice(0, 50)})` : ''}`;
  } else if (rv.history && rv.history.length) {
    reviewDetail = `미판정 — 최근 ${rv.history[rv.history.length - 1].verdict || '기록'}`;
  }

  /* ── 7. 승인 대기 ── */
  const approvals = Array.isArray(task.approvals) ? task.approvals : [];
  const pendingApproval = approvals.slice().reverse().find((a) => a && a.status === 'PENDING') || null;
  const approvedCommit = approvals.some((a) => a && ['COMMIT', 'PR'].includes(a.kind) && a.status === 'APPROVED');
  let approvalStatus = ORCH_STAGE_STATUS.PENDING;
  let approvalDetail = '커밋·PR 확인 모달 승인 대기';
  if (pendingApproval) {
    approvalDetail = `${pendingApproval.kind} 승인 대기 — ${String(pendingApproval.summary || '').slice(0, 60)}`;
  } else if (approvedCommit) {
    approvalStatus = ORCH_STAGE_STATUS.DONE;
    const last = approvals.slice().reverse().find((a) => a && ['COMMIT', 'PR'].includes(a.kind) && a.status === 'APPROVED');
    approvalDetail = `${last ? last.kind : 'COMMIT'} 승인됨 (${last ? String(last.decidedAt || '').slice(0, 10) : ''})`;
  }

  /* ── 8. 커밋·PR ── */
  const ghStage = String(gh.stage || '');
  const merged = Boolean(gh.merged || ghStage === 'merge' || ghStage === 'release' || phase === TASK_PHASE.MERGED);
  const hasPr = Boolean(gh.pr || gh.commit || ghStage === 'pr' || merged || [TASK_PHASE.PR_OPEN, TASK_PHASE.MERGED].includes(phase));
  const prDone = hasPr;
  const commitDetail = gh.pr
    ? `PR #${gh.pr}${gh.commit ? ` · 커밋 ${shortSha(gh.commit)}` : ''}`
    : gh.commit
      ? `커밋 ${shortSha(gh.commit)}`
      : hasPr
        ? 'PR 생성됨'
        : '커밋·PR 대기 (확인 모달 · 자동 merge 없음)';

  /* ── 9. 완료 ── */
  // 단계가 모두 끝나면 deriveTaskPhase가 DONE을 주므로, 완료 단계는 실제 작업 완료(status DONE)나 Merge 기록을 기준으로 본다.
  const doneDone = task.status === TASK_STATUS.DONE || merged;
  const doneDetail = merged
    ? 'Merge 완료 — GitHub에서 병합됨'
    : task.status === TASK_STATUS.DONE
      ? '작업 완료 — 모든 단계 종료'
      : hasPr
        ? 'PR 생성 완료 — GitHub에서 검수·병합 (수동)'
        : 'PR 생성 후 GitHub에서 검수·병합 (수동)';

  const raw = [
    { key: 'plan', status: planDone ? 'done' : 'pending', detail: planning.length ? `${planDoneCount}/${planning.length}단계 완료` : '기획 단계 없음' },
    { key: 'assign', status: started ? 'done' : 'pending', detail: started ? `담당 AI ${assigneeNames.length}명 배정 · 착수됨` : '작업 시작 전' },
    { key: 'lock', status: lockDone ? 'done' : 'pending', detail: lockDetail },
    { key: 'code', status: codeDone ? 'done' : 'pending', detail: codeDetail },
    { key: 'diff', status: diffDone ? 'done' : diffSkipped ? 'skipped' : 'pending', detail: diffDetail },
    { key: 'review', status: reviewStatus, detail: reviewDetail },
    { key: 'approval', status: approvalStatus, detail: approvalDetail },
    { key: 'commit', status: prDone ? 'done' : 'pending', detail: commitDetail },
    { key: 'done', status: doneDone ? 'done' : 'pending', detail: doneDetail },
  ];
  const stages = ORCH_STAGES.map((def) => {
    const row = raw.find((x) => x.key === def.key);
    return { ...def, status: row.status, detail: row.detail, isCurrent: false };
  });

  // 리뷰 실패(blocked)를 우선 현재 지점으로 보고, 아니면 첫 미완료 단계를 current로 표시한다.
  const blockedIdx = stages.findIndex((s) => s.status === ORCH_STAGE_STATUS.BLOCKED);
  const firstOpen = stages.findIndex((s) => s.status !== ORCH_STAGE_STATUS.DONE && s.status !== ORCH_STAGE_STATUS.SKIPPED);
  const currentIdx = blockedIdx >= 0 ? blockedIdx : firstOpen;
  stages.forEach((s, i) => {
    s.isCurrent = i === currentIdx;
    if (i === currentIdx && s.status === ORCH_STAGE_STATUS.PENDING) s.status = ORCH_STAGE_STATUS.CURRENT;
  });
  const doneCount = stages.filter((s) => s.status === ORCH_STAGE_STATUS.DONE).length;
  const pct = Math.round((doneCount / ORCH_STAGES.length) * 100);

  /* ── 다음 권장 액션 ── */
  const isApiMember = typeof opts.isApiMember === 'function' ? opts.isApiMember : () => false;
  const hasKey = typeof opts.hasKey === 'function' ? opts.hasKey : () => true;
  let next = null;

  if (rv.verdict === REVIEW.REVIEW_VERDICT.FAILED) {
    next = {
      key: 'rework',
      tone: 'warn',
      label: `재수정 루프 시작 — review_failed → ${TASK_PHASE.IN_PROGRESS}`,
      action: 'review-rework',
      buttonLabel: '↺ 재수정 루프 시작',
      reason: '검수 실패로 수정 필요 상태입니다. 재수정 루프를 열면 개발 단계가 다시 READY가 됩니다.',
    };
  } else if (!started && (task.status === TASK_STATUS.PLANNED || steps.every((s) => s && s.status === STEP_STATUS.WAITING))) {
    next = {
      key: 'start',
      tone: 'primary',
      label: '작업 시작 — 담당 AI 배정·파일 락 걸기',
      action: 'orch-start',
      buttonLabel: '▶ 작업 시작',
      reason: '계획만 있는 작업입니다. 시작하면 1단계 카드가 READY가 되고 scopeFiles에 락이 걸립니다.',
    };
  } else {
    const working = steps.find((s) => s && s.status === STEP_STATUS.WORKING);
    const ready = steps.find((s) => s && s.status === STEP_STATUS.READY);
    const waitingInput = steps.find((s) => s && s.status === STEP_STATUS.WAITING_FOR_INPUT);
    const step = working || waitingInput || ready || null;
    if (step) {
      const member = memberById(state, step.role);
      const memberName = member ? member.name : step.role || 'AI';
      const api = Boolean(member && isApiMember(member));
      const keyReady = api && Boolean(hasKey(member.id));
      if (api && keyReady && step.status !== STEP_STATUS.WAITING_FOR_INPUT) {
        next = {
          key: 'step',
          kind: 'api',
          stepIndex: step.index,
          memberId: member.id,
          memberName,
          tone: 'primary',
          label: `${step.index}단계 ${step.name} — ${memberName} API 실행`,
          action: 'api-run',
          buttonLabel: '▶ 다음 단계 API 실행',
          reason: '키가 있는 API 멤버 단계라 원클릭으로 실제 호출합니다(예산 상한을 넘으면 확인 모달이 먼저 열립니다).',
        };
      } else if (step.status === STEP_STATUS.WORKING || step.status === STEP_STATUS.WAITING_FOR_INPUT) {
        next = {
          key: 'step',
          kind: 'manual',
          stepIndex: step.index,
          memberId: step.role,
          memberName,
          tone: 'primary',
          label: `${step.index}단계 ${step.name} — 결과 붙여넣기 (${memberName})`,
          action: 'open-paste',
          buttonLabel: '📥 결과 붙여넣기',
          reason: api && !keyReady ? `${memberName} API 키가 없어 수동으로 회수합니다.` : '작업 카드를 보낸 뒤 결과를 붙여넣으면 다음 단계가 열립니다.',
        };
      } else {
        next = {
          key: 'step',
          kind: 'manual',
          stepIndex: step.index,
          memberId: step.role,
          memberName,
          tone: 'primary',
          label: `${step.index}단계 ${step.name} — ${memberName} 작업 카드 복사`,
          action: 'copy-prompt',
          buttonLabel: '📋 작업 카드 복사',
          reason: api && !keyReady ? `${memberName} API 키가 없어 복사·붙여넣기로 진행합니다.` : 'MANUAL 멤버 단계라 작업 카드를 복사해 넘깁니다.',
        };
      }
    } else if (steps.length && !steps.some((s) => s && s.status !== STEP_STATUS.WAITING && !isStepDone(s))) {
      // 모든 단계가 끝났거나 진행할 단계가 없을 때 — 검수 → 워크플로 → 커밋 순.
      if (rv.verdict !== REVIEW.REVIEW_VERDICT.PASSED) {
        next = {
          key: 'review',
          tone: 'primary',
          label: '검수 실행 — 체크리스트·테스트 스냅샷·AI 검수',
          action: 'orch-review',
          buttonLabel: '🔎 검수 실행',
          reason: '단계가 끝났습니다. 검수 체크리스트와 판정(review_passed / review_failed)을 남겨야 승인·커밋으로 넘어갑니다.',
        };
      } else if (hasCommit || prDone || doneDone) {
        next = {
          key: 'merge',
          tone: 'ok',
          label: 'PR 검수·병합은 GitHub에서 수동으로 진행 (자동 merge 없음)',
          action: 'none',
          buttonLabel: '',
          reason: 'AI OFFICE는 자동 merge를 하지 않습니다(canMerge 항상 false).',
        };
      } else if (wfLinked && wfLinked.file && wfLinked.original !== wfLinked.draft) {
        next = {
          key: 'commit',
          tone: 'primary',
          label: '커밋·PR 확인 모달 열기 (수동 승인)',
          action: 'orch-commit',
          buttonLabel: '✓ 커밋 확인 모달 열기',
          reason: '수정안 Diff가 준비됐습니다. 확인 모달에서 직접 승인해야 커밋·PR이 만들어집니다.',
        };
      } else {
        next = {
          key: 'workflow',
          tone: 'primary',
          label: 'GitHub 워크플로에서 파일 선택·Diff 확인',
          action: 'orch-workflow',
          buttonLabel: '↗ 워크플로 열기',
          reason: '검수는 통과했습니다. GitHub 워크플로에서 대상 파일을 열어 수정안을 반영하세요(커밋은 확인 모달).',
        };
      }
    } else if (!steps.length) {
      next = {
        key: 'workflow',
        tone: 'primary',
        label: '단계가 없는 작업 — 커맨드 센터에서 계획을 다시 만드세요',
        action: 'none',
        buttonLabel: '',
        reason: '',
      };
    }
  }

  return {
    stages,
    currentKey: currentIdx >= 0 ? stages[currentIdx].key : '',
    next,
    pct,
    doneCount,
    total: ORCH_STAGES.length,
  };
}

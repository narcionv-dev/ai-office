/**
 * AI OFFICE — 검수·테스트 실행기 (v1.11.0 · Phase 9)
 * -----------------------------------------------------------------------------
 * 코드 수정안·PR에 대한 **검수 체크리스트**(기능·보안·테스트·회귀·scopeFiles 준수),
 * `review_passed` / `review_failed` 판정 기록, 테스트 실행 명령·결과 스냅샷을
 * `task.review`에 저장하는 순수 함수 모음.
 *
 * - `review_failed`는 phase를 `NEEDS_FIX`로 되돌리고, `reviewStartRework()`가
 *   `IN_PROGRESS`로 재수정 루프를 연다(개발 단계를 다시 READY로).
 * - AI 자동 검수는 `canReview` + 담당 프로젝트 가드를 통과한 API 멤버만 호출하며,
 *   키가 없거나 실패하면 실제 오류만 남긴다(가짜 판정 금지).
 */

import {
  uid,
  nowIso,
  TASK_PHASE,
  STEP_STATUS,
  memberAssignedToProject,
  normalizeMemberPermissions,
  taskPhaseLabel,
} from './data.js?v=1.11.0';
import * as W from './workflow.js?v=1.11.0';

export const REVIEW_VERDICT = Object.freeze({
  PASSED: 'review_passed',
  FAILED: 'review_failed',
});

export const REVIEW_VERDICT_LABEL = Object.freeze({
  review_passed: '검수 통과 (review_passed)',
  review_failed: '검수 실패 (review_failed)',
});

export const REVIEW_CHECK_STATUS = Object.freeze({
  PENDING: 'PENDING',
  PASS: 'PASS',
  FAIL: 'FAIL',
});

export const REVIEW_CHECKLIST = Object.freeze([
  { key: 'feature', label: '기능', hint: '요구사항·수용 기준을 실제로 충족하는가' },
  { key: 'security', label: '보안', hint: '키·토큰 노출, 권한 경계(canMerge false·기본 브랜치 직접 커밋 금지)를 어기지 않는가' },
  { key: 'test', label: '테스트', hint: '테스트 실행 명령과 결과 스냅샷으로 확인했는가' },
  { key: 'regression', label: '회귀', hint: '기존 기능·11개 라우트·ai_office_state_v1 저장 데이터를 깨지 않는가' },
  { key: 'scope', label: 'scopeFiles 준수', hint: '연결된 Task의 scopeFiles 안에서 최소 수정했는가(밖이면 사유 기록)' },
]);

export const REVIEW_CHECK_KEYS = REVIEW_CHECKLIST.map((item) => item.key);

export const REVIEW_RESULT_TAG = '[검수 결과]';

export const REVIEW_RESULT_FORMAT = [
  '응답은 반드시 아래 [검수 결과] 템플릿으로 작성하세요. 첫 줄은 [검수 결과] 입니다.',
  REVIEW_RESULT_TAG,
  '[판정] review_passed 또는 review_failed',
  '1) 기능 — PASS 또는 FAIL — 근거 한 줄',
  '2) 보안 — PASS 또는 FAIL — 근거 한 줄',
  '3) 테스트 — PASS 또는 FAIL — 근거 한 줄',
  '4) 회귀 — PASS 또는 FAIL — 근거 한 줄',
  '5) scopeFiles 준수 — PASS 또는 FAIL — 근거 한 줄',
  '[요약] — 통과/실패 이유와 남은 위험 3줄 이내',
].join('\n');

export function emptyReview() {
  return {
    verdict: '',
    note: '',
    checklist: REVIEW_CHECKLIST.map((item) => ({ key: item.key, status: REVIEW_CHECK_STATUS.PENDING, note: '' })),
    tests: [],
    history: [],
    ai: null,
  };
}

/** 작업의 `task.review`를 기본 구조로 보장한다(기존 저장 값은 보존). */
export function reviewEnsure(task) {
  if (!task || typeof task !== 'object') return emptyReview();
  if (!task.review || typeof task.review !== 'object' || Array.isArray(task.review)) task.review = {};
  const r = task.review;
  if (typeof r.verdict !== 'string') r.verdict = '';
  if (typeof r.note !== 'string') r.note = '';
  if (!Array.isArray(r.checklist)) r.checklist = [];
  const byKey = new Map();
  r.checklist.forEach((c) => {
    if (c && c.key) byKey.set(c.key, c);
  });
  r.checklist = REVIEW_CHECKLIST.map((item) => {
    const cur = byKey.get(item.key) || {};
    return {
      key: item.key,
      status: ['PENDING', 'PASS', 'FAIL'].includes(cur.status) ? cur.status : REVIEW_CHECK_STATUS.PENDING,
      note: String(cur.note || ''),
    };
  });
  if (!Array.isArray(r.tests)) r.tests = [];
  if (!Array.isArray(r.history)) r.history = [];
  if (r.ai === undefined) r.ai = null;
  return r;
}

export function reviewChecklistState(task) {
  const r = reviewEnsure(task);
  return REVIEW_CHECKLIST.map((item) => {
    const cur = r.checklist.find((c) => c.key === item.key) || { status: REVIEW_CHECK_STATUS.PENDING, note: '' };
    return { ...item, status: cur.status, note: cur.note };
  });
}

export function reviewSetItem(task, key, status, note) {
  const r = reviewEnsure(task);
  const row = r.checklist.find((c) => c.key === key);
  if (!row) return { ok: false, reason: 'UNKNOWN_KEY' };
  if (status && ['PENDING', 'PASS', 'FAIL'].includes(status)) row.status = status;
  if (note !== undefined && note !== null) row.note = String(note).slice(0, 400);
  return { ok: true, row };
}

export function reviewAddTest(task, { command = '', result = '', status = 'UNKNOWN', by = 'user', note = '' } = {}) {
  const r = reviewEnsure(task);
  const cmd = String(command || '').trim();
  const res = String(result || '').trim();
  if (!cmd && !res) return { ok: false, reason: 'EMPTY' };
  const entry = {
    id: uid('test'),
    command: cmd.slice(0, 500),
    result: res.slice(0, 4000),
    status: ['PASS', 'FAIL', 'UNKNOWN'].includes(status) ? status : 'UNKNOWN',
    by: by || 'user',
    note: String(note || '').slice(0, 300),
    at: nowIso(),
  };
  r.tests.push(entry);
  if (r.tests.length > 30) r.tests = r.tests.slice(-30);
  return { ok: true, entry };
}

export function reviewRemoveTest(task, id) {
  const r = reviewEnsure(task);
  const before = r.tests.length;
  r.tests = r.tests.filter((t) => t && t.id !== id);
  return { ok: r.tests.length !== before };
}

export function reviewTotals(task) {
  const r = reviewEnsure(task);
  const totals = { PASS: 0, FAIL: 0, PENDING: 0, tests: r.tests.length, testsPass: 0, testsFail: 0 };
  r.checklist.forEach((c) => {
    if (totals[c.status] === undefined) totals.PENDING += 1;
    else totals[c.status] += 1;
  });
  r.tests.forEach((t) => {
    if (t.status === 'PASS') totals.testsPass += 1;
    if (t.status === 'FAIL') totals.testsFail += 1;
  });
  return totals;
}

export function reviewSummaryLine(task) {
  const r = reviewEnsure(task);
  if (r.verdict === REVIEW_VERDICT.PASSED) return `review_passed${r.note ? ` — ${r.note}` : ''}`;
  if (r.verdict === REVIEW_VERDICT.FAILED) return `review_failed${r.note ? ` — ${r.note}` : ''}`;
  const t = reviewTotals(task);
  return `미판정 — 체크 PASS ${t.PASS}/FAIL ${t.FAIL}/미확인 ${t.PENDING} · 테스트 스냅샷 ${t.tests}개`;
}

/**
 * 검수 판정을 기록한다.
 * - `review_failed` → phase `NEEDS_FIX`로 되돌리고 알림·활동 로그(REVIEW_FAILED).
 * - `review_passed` → 활동 로그(REVIEW_PASSED)·알림. 이전이 실패였다면 파생 상태로 복귀.
 * @returns {{ok:boolean, verdict?:string, phase?:string, transition?:object, record?:object}}
 */
export function reviewSetVerdict(task, verdict, state, meta = {}) {
  if (!task) return { ok: false, reason: 'NO_TASK' };
  if (!Object.values(REVIEW_VERDICT).includes(verdict)) return { ok: false, reason: 'BAD_VERDICT' };
  const r = reviewEnsure(task);
  const note = meta.note === undefined ? r.note : String(meta.note || '').slice(0, 400);
  const actor = meta.actor || 'user';
  const memberName = meta.memberName || '';
  const source = meta.source || 'MANUAL';
  const previous = r.verdict;
  r.verdict = verdict;
  if (meta.note !== undefined) r.note = note;
  const record = {
    id: uid('rev'),
    verdict,
    at: nowIso(),
    by: memberName || actor,
    actor,
    memberId: meta.memberId || '',
    source,
    note,
  };
  r.history.push(record);
  if (r.history.length > 30) r.history = r.history.slice(-30);

  W.activityPush(state, {
    type: verdict === REVIEW_VERDICT.PASSED ? 'REVIEW_PASSED' : 'REVIEW_FAILED',
    level: verdict === REVIEW_VERDICT.PASSED ? 'success' : 'warn',
    actor,
    taskId: task.id,
    message: `${task.id} 검수 판정 ${verdict}${memberName ? ` (${memberName})` : ''}${note ? ` — ${note.slice(0, 120)}` : ''}`,
  });

  let transition = null;
  if (verdict === REVIEW_VERDICT.FAILED) {
    transition = W.transitionTask(task, TASK_PHASE.NEEDS_FIX, state, {
      source: source === 'AI_REVIEW' ? 'REVIEW_FAILED_AI' : 'REVIEW_FAILED',
      note: note || '검수 실패 — 재수정 필요',
      actor,
    });
    W.notify(state, {
      type: 'REVIEW_FAILED',
      level: 'warn',
      message: `${task.id} 검수 실패(review_failed) — ${taskPhaseLabel(TASK_PHASE.NEEDS_FIX)} 상태로 되돌렸습니다. 재수정 루프를 시작하세요.`,
      taskId: task.id,
    });
  } else {
    if (previous === REVIEW_VERDICT.FAILED) {
      transition = W.syncTaskPhase(task, state, { source: 'REVIEW_PASSED', note: note || '검수 통과' });
    }
    W.notify(state, {
      type: 'REVIEW_PASSED',
      level: 'success',
      message: `${task.id} 검수 통과(review_passed) — 승인·커밋 확인 모달로 진행할 수 있습니다(자동 merge 없음).`,
      taskId: task.id,
    });
  }
  return { ok: true, verdict, note, phase: task.phase, transition, record };
}

const BUILD_STEP_KEYS = ['build', 'dev', 'implementation', 'develop'];

/**
 * `review_failed` 뒤 재수정 루프 시작 — phase를 `IN_PROGRESS`로 되돌리고
 * 개발(구현) 단계를 다시 READY로 연다(이전 결과는 보존, 실패 체크 항목은 PENDING으로 초기화).
 */
export function reviewStartRework(task, state, meta = {}) {
  if (!task) return { ok: false, reason: 'NO_TASK' };
  const r = reviewEnsure(task);
  const actor = meta.actor || 'user';
  const wasFailed = r.verdict === REVIEW_VERDICT.FAILED;
  r.verdict = '';
  r.note = '';
  r.checklist.forEach((c) => {
    if (c.status === REVIEW_CHECK_STATUS.FAIL) c.status = REVIEW_CHECK_STATUS.PENDING;
  });
  const transition = W.transitionTask(task, TASK_PHASE.IN_PROGRESS, state, {
    source: 'REVIEW_REWORK',
    note: '검수 실패 — 재수정 루프 시작',
    actor,
  });
  const steps = Array.isArray(task.steps) ? task.steps : [];
  const buildStep =
    steps.find((s) => s && BUILD_STEP_KEYS.includes(s.key)) || steps.find((s) => s && /개발|구현/.test(String(s.name || '')));
  let reopened = null;
  if (buildStep && buildStep.status === STEP_STATUS.COMPLETED) {
    buildStep.status = STEP_STATUS.READY;
    buildStep.completedAt = null;
    buildStep.note = '검수 실패(review_failed) — 재수정 루프: 다시 작업 카드를 복사/실행하세요. 이전 결과는 보존됩니다.';
    reopened = { index: buildStep.index, name: buildStep.name, role: buildStep.role };
  }
  W.activityPush(state, {
    type: 'REVIEW_REWORK',
    level: 'info',
    actor,
    taskId: task.id,
    message: `${task.id} 재수정 루프 시작${wasFailed ? ' (review_failed)' : ''} — ${taskPhaseLabel(TASK_PHASE.IN_PROGRESS)}로 되돌리고${
      reopened ? ` ${reopened.index}단계 ${reopened.name}을(를) READY로 열었습니다.` : ' 단계 상태를 작업 중으로 되돌렸습니다.'
    }`,
  });
  return { ok: true, phase: task.phase, transition, reopened };
}

/** AI 자동 검수 요청 권한·담당 프로젝트 가드 (canReview). canMerge는 항상 false. */
export function reviewGuard(state, member, projectId) {
  if (!member) return { ok: false, code: 'NO_MEMBER', message: '검수할 AI 멤버를 찾지 못했습니다.' };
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
  if (!perms.canReview) {
    return { ok: false, code: 'NO_REVIEW_PERMISSION', message: `${name} 멤버에는 검수 권한(canReview)이 없습니다.`, memberId: member.id, permissions: perms };
  }
  return { ok: true, code: 'OK', message: '', memberId: member.id, permissions: perms, canMerge: false };
}

function bulletList(list, empty = '- (없음)') {
  return Array.isArray(list) && list.length ? list.map((x) => `- ${x}`).join('\n') : empty;
}

function numberedList(list, empty = '1. (없음)') {
  return Array.isArray(list) && list.length ? list.map((x, i) => `${i + 1}. ${x}`).join('\n') : empty;
}

function clip(text, max, label) {
  const s = String(text || '');
  if (s.length <= max) return s;
  return `${s.slice(0, max).trim()}\n… (${label || '내용'} ${s.length.toLocaleString()}자 중 앞 ${max.toLocaleString()}자만 포함)`;
}

/**
 * AI 자동 검수 프롬프트 — 작업 요구사항·수용 기준·scopeFiles·테스트 스냅샷·수정 diff와
 * [검수 결과] 템플릿을 묶는다. 모든 내용은 실제 저장 값만 넣는다.
 */
export function buildReviewPrompt({
  task = null,
  project = null,
  state = null,
  member = null,
  file = '',
  original = '',
  draft = '',
  diffText = '',
  step = null,
} = {}) {
  const lines = [];
  lines.push('# AI OFFICE · CODE REVIEW REQUEST (v1.11.0)');
  lines.push('> 코드 수정안·PR을 검수해 [검수 결과] 템플릿으로 판정하세요. 추측하지 말고 확인하지 못한 것은 FAIL 또는 확인 불가로 적으세요.');
  lines.push('');
  lines.push('## 1. REQUEST');
  lines.push(`- 프로젝트: ${project ? `${project.name} (${project.owner}/${project.repo})` : '(미지정)'}`);
  lines.push(`- 검수 AI: ${member ? member.name : '(미지정)'}`);
  lines.push(`- 대상 파일: ${file || '(미지정)'}`);
  if (task) {
    lines.push(`- 연결 Task: ${task.id} · ${task.title} · phase ${task.phase || ''}`);
  } else {
    lines.push('- 연결 Task: 없음');
  }
  lines.push('');

  lines.push('## 2. REVIEW CHECKLIST (판정 기준)');
  REVIEW_CHECKLIST.forEach((item, i) => lines.push(`${i + 1}) ${item.label} — ${item.hint}`));
  lines.push('');

  lines.push('## 3. LINKED TASK (요구사항·수용 기준·범위)');
  if (task) {
    lines.push(`- 목표: ${task.goal || '(없음)'}`);
    lines.push('- 요구사항:');
    lines.push(numberedList(task.requirements));
    lines.push('- 수용 기준:');
    lines.push(bulletList(task.acceptance));
    lines.push('- 하지 말 것:');
    lines.push(bulletList(task.doNot));
    const scopeFiles = Array.isArray(task.scopeFiles) ? task.scopeFiles : [];
    lines.push(`- scopeFiles: ${scopeFiles.length ? scopeFiles.join(', ') : '(없음)'}`);
    if (file && W.workflowScopeCheck) {
      const scope = W.workflowScopeCheck(task, file);
      lines.push(`- scopeFiles 판정: ${scope.outOfScope ? '⚠ scopeFiles 외 파일 — 사유가 변경 이유에 있어야 함' : scope.linked ? '범위 안' : '판정 불가'}`);
    }
    const r = reviewEnsure(task);
    lines.push('- 현재 검수 체크리스트:');
    r.checklist.forEach((c) => {
      const meta = REVIEW_CHECKLIST.find((x) => x.key === c.key);
      lines.push(`  · ${meta ? meta.label : c.key}: ${c.status}${c.note ? ` — ${c.note}` : ''}`);
    });
    lines.push('- 테스트 스냅샷:');
    if (r.tests.length) {
      r.tests.slice(-6).forEach((t) => {
        lines.push(`  · [${t.status}] ${t.command || '(명령 없음)'}${t.result ? ` → ${String(t.result).replace(/\s+/g, ' ').slice(0, 240)}` : ''}`);
      });
    } else {
      lines.push('  · (없음 — 테스트 스냅샷이 없으면 테스트 항목을 FAIL로 적거나 확인 불가로 남기세요)');
    }
    const devStep = step || (task.steps || []).find((s) => s && (s.key === 'build' || /개발/.test(String(s.name || ''))));
    if (devStep && String(devStep.result || '').trim()) {
      lines.push(`- 개발 단계 결과 (${devStep.index}단계 ${devStep.name}):`);
      lines.push('<<<');
      lines.push(clip(devStep.result, 1800, '단계 결과'));
      lines.push('>>>');
    }
    const testStep = (task.steps || []).find((s) => s && (s.key === 'test' || s.key === 'qa' || s.key === 'review'));
    if (testStep && String(testStep.result || '').trim()) {
      lines.push(`- QA/테스트 단계 결과 (${testStep.index}단계 ${testStep.name}):`);
      lines.push('<<<');
      lines.push(clip(testStep.result, 1200, '단계 결과'));
      lines.push('>>>');
    }
  } else {
    lines.push('- 연결된 Task 없음 — 파일과 diff만으로 검수하세요.');
  }
  lines.push('');

  lines.push('## 4. CHANGE UNDER REVIEW');
  if (original || draft) {
    lines.push(`- 파일: ${file || '(미지정)'}`);
    lines.push(`- 원문 ${String(original).length.toLocaleString()}자 → 수정안 ${String(draft).length.toLocaleString()}자`);
    if (diffText) {
      lines.push('- Diff:');
      lines.push('<<<');
      lines.push(clip(diffText, 12000, 'Diff'));
      lines.push('>>>');
    } else {
      lines.push('- Diff 텍스트 없음 — 원문·수정안 일부를 첨부합니다.');
      lines.push('### 원문');
      lines.push('<<<');
      lines.push(clip(original, 6000, '원문'));
      lines.push('>>>');
      lines.push('### 수정안');
      lines.push('<<<');
      lines.push(clip(draft, 6000, '수정안'));
      lines.push('>>>');
    }
  } else {
    lines.push('- (수정안 diff 없음 — 연결 Task의 단계 결과를 기준으로 검수하세요)');
  }
  lines.push('');

  lines.push('## 5. PROJECT MEMORY');
  const memory = (project && project.memory) || {};
  const mem = [];
  if (memory.purpose) mem.push(`- 목적: ${memory.purpose}`);
  if (memory.current) mem.push(`- 현재 상태: ${memory.current}`);
  if (Array.isArray(memory.rules) && memory.rules.length) mem.push(`- 규칙: ${memory.rules.slice(0, 6).join(' / ')}`);
  if (Array.isArray(memory.doNot) && memory.doNot.length) mem.push(`- 하지 말 것: ${memory.doNot.slice(0, 6).join(' / ')}`);
  lines.push(mem.length ? mem.join('\n') : '- (등록된 프로젝트 메모리 없음)');
  lines.push('');

  lines.push('## 6. OUTPUT FORMAT — [검수 결과]');
  lines.push(REVIEW_RESULT_FORMAT);
  lines.push('');
  lines.push('기존 기능을 깨지 않는지, 보안 경계(키·토큰·자동 merge 금지)를 지키는지, scopeFiles를 지켰는지를 반드시 판정에 포함하세요.');
  return lines.join('\n');
}

function verdictToken(value) {
  const v = String(value || '').toLowerCase();
  if (!v) return '';
  if (v.includes('review_failed')) return REVIEW_VERDICT.FAILED;
  if (v.includes('review_passed')) return REVIEW_VERDICT.PASSED;
  if (/\bfail\b/.test(v)) return REVIEW_VERDICT.FAILED;
  if (/\bpass\b/.test(v)) return REVIEW_VERDICT.PASSED;
  return '';
}

function checkStatusIn(rest) {
  const m = String(rest || '').match(/\b(PASS|FAIL)\b/i);
  if (!m) return '';
  return m[1].toUpperCase();
}

/**
 * AI 검수 응답을 [검수 결과] 템플릿으로 파싱한다.
 * 템플릿이 아니면 structured:false로 정직하게 표시하고 판정을 만들지 않는다.
 */
export function parseReviewResult(text) {
  const raw = String(text || '').trim();
  const result = {
    raw,
    structured: false,
    hasTemplate: raw.includes(REVIEW_RESULT_TAG),
    verdict: '',
    checks: {},
    summary: '',
    member: '',
  };
  if (!raw) return result;
  const memberM = raw.match(/^\s*\[\s*담당\s*AI\s*\]\s*[:：-]?\s*(.+)$/m);
  if (memberM) result.member = memberM[1].trim();
  const verdictM = raw.match(/^\s*\[\s*판정\s*\]\s*[:：-]?\s*(.+)$/m);
  if (verdictM) result.verdict = verdictToken(verdictM[1]);

  const lines = raw.split(/\r?\n/);
  let checkCount = 0;
  lines.forEach((line) => {
    const m = line.match(/^\s*(?:\*\*)?([1-5])\s*[).]\s*(?:\*\*)?\s*(.+)$/);
    if (!m) return;
    const idx = Number(m[1]) - 1;
    const item = REVIEW_CHECKLIST[idx];
    if (!item) return;
    let rest = m[2].trim();
    rest = rest.replace(new RegExp(`^${item.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[—–:：-]?\\s*`), '').trim();
    const status = checkStatusIn(rest);
    if (!status) return;
    const note = rest.replace(/\b(PASS|FAIL)\b/i, '').replace(/^\s*[—–:：-]\s*/, '').trim();
    result.checks[item.key] = { status, note: note.slice(0, 300) };
    checkCount += 1;
  });

  const summaryM = raw.match(/^\s*\[\s*요약\s*\]\s*[:：-]?\s*(.*)$/m);
  if (summaryM) {
    const start = raw.indexOf(summaryM[0]) + summaryM[0].length;
    const rest = raw.slice(start).split(/\r?\n/);
    const collected = [summaryM[1].trim()];
    for (let i = 1; i < rest.length; i += 1) {
      const l = rest[i];
      if (/^\s*\[[^\]]+\]\s*/.test(l)) break;
      if (l.trim()) collected.push(l.trim());
    }
    result.summary = collected.filter(Boolean).join(' ').slice(0, 800);
  }

  result.structured = result.hasTemplate || (Boolean(result.verdict) && checkCount >= 2);
  if (!result.structured) result.verdict = '';
  return result;
}

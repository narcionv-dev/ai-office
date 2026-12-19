/**
 * AI OFFICE — Notion AI 공용 회의실 (v1.9.0 · Phase 2 1단계 / 정적 구조)
 * -----------------------------------------------------------------------------
 * 이번 1단계는 Notion API 실연동·토큰 입력을 넣지 않는다.
 * 프로젝트/Task를 골라 Notion 회의실에 붙일 **안건 초안(agendaMarkdown)** 만 만들고,
 * 클립보드 복사·.md 파일 저장을 지원한다. (수동 복사 / 2단계 API 연동 예정)
 *
 * Phase 3의 `task.phase`와 `approvalHistory()`를 재사용한다.
 * AI 발언 규칙: 모든 발언·안건 첫 줄에 `[멤버이름]` 머리말을 붙인다.
 *
 * 순수 함수만 둔다 — 네트워크 호출·토큰·localStorage 접근 없음.
 */

import {
  memberById,
  projectById,
  taskPhaseLabel,
  taskPhaseMeta,
  deriveTaskPhase,
  approvalKindLabel,
  approvalStatusLabel,
  nowIso,
} from './data.js?v=1.11.0';
import { approvalHistory, approvalTotals, qaTotals } from './workflow.js?v=1.11.0';

/** 1단계 고정 안내 — 화면과 내보내기 머리말에 그대로 표시한다. */
export const NOTION_STAGE_NOTICE = '수동 복사 / 2단계 API 연동 예정';

export const NOTION_STAGE = Object.freeze({
  stage: 1,
  mode: 'MANUAL_COPY',
  apiConnected: false,
  notice: NOTION_STAGE_NOTICE,
  roomName: '🗣️ AI 공용 회의실',
  boardName: '💬 AI 토론방',
  speakerRule: '[멤버이름] 머리말 — 모든 AI 발언 첫 줄',
});

/** Notion 안건에 기록하는 11개 항목(요구사항 §9 순서). */
export const AGENDA_FIELD_KEYS = [
  'title',
  'status',
  'participants',
  'assignee',
  'reviewer',
  'priority',
  'conclusion',
  'task',
  'github',
  'files',
  'tests',
];

export const AGENDA_FIELD_LABELS = Object.freeze({
  title: '안건명',
  status: '상태',
  participants: '참여 AI',
  assignee: '담당 AI',
  reviewer: '검수 AI',
  priority: '우선순위',
  conclusion: '한줄 결론',
  task: '관련 Task',
  github: '관련 GitHub',
  files: '변경 파일',
  tests: '테스트 결과',
});

/* ── AI 발언 규칙 (`[이름]` 머리말) ──────────────────────────────────────── */

export function speakerTag(name) {
  const n = String(name || '').trim() || 'AI';
  return `[${n}]`;
}

/** 본문이 이미 `[이름]` 머리말로 시작하지 않으면 첫 줄에 붙인다. */
export function withSpeakerPrefix(text, name) {
  const tag = speakerTag(name);
  const body = String(text || '').trim();
  if (!body) return tag;
  if (body.startsWith(tag)) return body;
  return `${tag}\n${body}`;
}

/* ── 문자열 도우미 ───────────────────────────────────────────────────────── */

function firstLine(text, max = 140) {
  const line =
    String(text || '')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)[0] || '';
  return line.length > max ? `${line.slice(0, max)}…` : line;
}

function clipBody(text, max = 1600) {
  const body = String(text || '').trim();
  if (body.length <= max) return body;
  return `${body.slice(0, max).trim()}…\n(전문은 AI OFFICE 작업 상세에 있음)`;
}

function mdCell(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/\r?\n/g, ' ')
    .replace(/\|/g, '\\|');
}

function timeShort(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function memberName(state, memberId) {
  const m = memberById(state, memberId);
  return m ? m.name : String(memberId || '미지정');
}

function stepRoleNames(state, steps) {
  const names = [];
  (steps || []).forEach((s) => {
    if (!s) return;
    const n = memberName(state, s.role);
    if (!names.includes(n)) names.push(n);
  });
  return names;
}

/* ── 안건 항목 ───────────────────────────────────────────────────────────── */

/**
 * Task 하나에서 Notion 안건의 11개 항목을 계산한다.
 * phase는 Phase 3의 `task.phase`(없으면 deriveTaskPhase), 승인 이력은 `approvalHistory()`를 쓴다.
 */
export function agendaFields({ task, state, opts = {} } = {}) {
  if (!task) return null;
  const project = projectById(state, task.projectId);
  const steps = (Array.isArray(task.steps) ? task.steps : []).filter(Boolean);
  const phase = task.phase || deriveTaskPhase(task);
  const phaseMeta = taskPhaseMeta(phase);
  const participants = stepRoleNames(state, steps);
  const buildSteps = steps.filter((s) => s.key === 'build' || /개발|구현/.test(String(s.name || '')));
  const assigneeNames = stepRoleNames(state, buildSteps.length ? buildSteps : steps.slice(0, 1));
  const reviewerNames = stepRoleNames(
    state,
    steps.filter((s) => s.key === 'qa' || s.key === 'test' || s.key === 'review'),
  );
  const approvals = approvalHistory(state, task, 20);
  const totals = approvalTotals(state, task);

  const testParts = [];
  if (task.qa && task.qa.verdict) {
    const t = qaTotals(task);
    testParts.push(`QA 판정 ${task.qa.verdict} (PASS ${t.PASS} / FAIL ${t.FAIL} / WARNING ${t.WARNING} / 미확인 ${t.PENDING})`);
    if (task.qa.verdictNote) testParts.push(`QA 메모: ${firstLine(task.qa.verdictNote, 160)}`);
  } else {
    testParts.push('QA 판정 미입력');
  }
  const testStep = steps.find((s) => s.key === 'test');
  if (testStep && String(testStep.result || '').trim()) {
    testParts.push(`테스트 단계: ${firstLine(testStep.result, 140)}`);
  } else {
    testParts.push('테스트 단계 결과 없음');
  }

  const gh = task.github || {};
  const ghParts = [];
  ghParts.push(project && project.owner && project.repo ? `${project.owner}/${project.repo}` : '연결 프로젝트 없음');
  if (gh.stage) ghParts.push(`stage ${gh.stage}`);
  if (gh.branch) ghParts.push(`branch ${gh.branch}`);
  if (gh.commit) ghParts.push(`commit ${gh.commit}`);
  if (gh.pr) ghParts.push(`PR #${gh.pr}`);
  if (gh.issue) ghParts.push(`issue #${gh.issue}`);

  const conclusionInput = String(opts.conclusion || '').trim();
  const conclusion = conclusionInput || (task.qa && task.qa.verdictNote) || '미정 — 회의에서 결정';

  return {
    title: String(opts.title || task.title || task.id || '안건').trim(),
    status: `${taskPhaseLabel(phase)} (${phase})${phaseMeta ? ` · ${phaseMeta.n}/12` : ''} · TASK_STATUS ${task.status || '—'}`,
    phase,
    phaseName: taskPhaseLabel(phase),
    participants: participants.length ? participants.map(speakerTag).join(', ') : '—',
    participantsList: participants,
    assignee: assigneeNames.length ? assigneeNames.map(speakerTag).join(', ') : '미정',
    reviewer: reviewerNames.length ? reviewerNames.map(speakerTag).join(', ') : '미정',
    priority: task.priority || '—',
    conclusion,
    task: `${task.id} · ${task.title} (AI OFFICE #/tasks/${task.id})`,
    github: ghParts.join(' · '),
    files: Array.isArray(task.scopeFiles) && task.scopeFiles.length ? task.scopeFiles.join(', ') : '(미정)',
    tests: testParts.join(' · '),
    approvals,
    approvalTotals: totals,
    project,
  };
}

/* ── 안건 초안 Markdown ──────────────────────────────────────────────────── */

/**
 * Notion AI 공용 회의실에 붙일 안건 초안 Markdown을 만든다.
 * 첫 줄은 작성자 `[이름]` 머리말, 각 AI 발언은 `[멤버이름]` 머리말로 시작한다.
 */
export function agendaMarkdown({ task, state, opts = {} } = {}) {
  if (!task) return '';
  const f = agendaFields({ task, state, opts });
  const author = String((state && state.settings && state.settings.authorName) || opts.author || '').trim() || '까바';
  const steps = (Array.isArray(task.steps) ? task.steps : []).filter(Boolean);
  const lines = [];

  lines.push(speakerTag(author));
  lines.push(`# ${NOTION_STAGE.roomName} — 안건: ${f.title}`);
  lines.push(
    `> AI OFFICE · ${f.project ? `${f.project.name} (${f.project.owner}/${f.project.repo})` : task.projectId || '프로젝트 미지정'} · 초안 생성 ${
      opts.now ? timeShort(opts.now) : timeShort(nowIso())
    } · ${NOTION_STAGE.boardName}`,
  );
  lines.push(`> **Notion 1단계(정적 구조) — ${NOTION_STAGE_NOTICE}.** 이 초안은 클립보드 복사·.md 저장만 하며 Notion API로 자동 전송하지 않습니다.`);
  lines.push('');

  lines.push('## 1. 안건 정보');
  lines.push('');
  lines.push('| 항목 | 내용 |');
  lines.push('| --- | --- |');
  AGENDA_FIELD_KEYS.forEach((key) => {
    lines.push(`| ${AGENDA_FIELD_LABELS[key]} | ${mdCell(f[key])} |`);
  });
  lines.push('');

  lines.push('## 2. AI 발언 (단계 결과)');
  lines.push('');
  const said = steps.filter((s) => String(s.result || '').trim());
  if (!said.length) {
    lines.push('- (기록된 AI 발언 없음 — 회의에서 의견을 받아 `[이름]` 머리말로 적습니다.)');
    lines.push('');
  } else {
    said.forEach((s) => {
      const name = memberName(state, s.role);
      lines.push(
        `### ${speakerTag(name)} · ${s.index || ''}단계 ${s.name || s.key || ''}${
          s.completedAt ? ` · ${timeShort(s.completedAt)}` : ''
        }`,
      );
      lines.push('');
      lines.push(withSpeakerPrefix(clipBody(s.result), name));
      lines.push('');
    });
  }

  lines.push('## 3. 승인 이력');
  lines.push('');
  lines.push(`요약: 승인 ${f.approvalTotals.APPROVED} · 거절 ${f.approvalTotals.REJECTED} · 대기 ${f.approvalTotals.PENDING}`);
  lines.push('');
  if (!f.approvals.length) {
    lines.push('- (기록된 승인 없음)');
  } else {
    lines.push('| 시각 | 종류 | 결정 | 대상 | 요약 | 결정자 |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    f.approvals.slice(0, 20).forEach((a) => {
      lines.push(
        `| ${mdCell(timeShort(a.requestedAt))} | ${mdCell(approvalKindLabel(a.kind))} | ${mdCell(approvalStatusLabel(a.status))} | ${mdCell(a.target || '—')} | ${mdCell(a.summary || '—')} | ${mdCell(a.decidedBy || '—')} |`,
      );
    });
  }
  lines.push('');

  const phaseHistory = Array.isArray(task.phaseHistory) ? task.phaseHistory.slice(-8) : [];
  if (phaseHistory.length) {
    lines.push('## 4. 단계(phase) 이력');
    lines.push('');
    phaseHistory.forEach((h) => {
      lines.push(
        `- ${timeShort(h.at)} · ${h.from ? `${taskPhaseLabel(h.from)} → ` : ''}${taskPhaseLabel(h.to)} (${h.to}) · ${h.source || 'MANUAL'}${
          h.note ? ` — ${h.note}` : ''
        }`,
      );
    });
    lines.push('');
  }

  lines.push('---');
  lines.push(
    `AI OFFICE · ${NOTION_STAGE.roomName} / ${NOTION_STAGE.boardName} · ${NOTION_STAGE_NOTICE} · AI 발언 규칙: ${NOTION_STAGE.speakerRule}`,
  );
  return lines.join('\n');
}

/** 내보내기 파일 이름 — `AGENDA-TASK-….md` (경로 문자 제거). */
export function agendaFileName(task) {
  const base = String((task && task.id) || 'agenda').replace(/[^A-Za-z0-9._-]+/g, '-');
  return `AGENDA-${base}.md`;
}

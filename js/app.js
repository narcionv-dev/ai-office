/**
 * AI OFFICE — app
 * -----------------------------------------------------------------------------
 * UI controller: hash routing, rendering, event delegation, persistence.
 * No framework, no build step.
 */

import {
  loadState,
  saveState,
  resetState,
  exportState,
  importState,
  projectById,
  taskById,
  memberById,
  STEP_STATUS,
  TASK_STATUS,
  GITHUB_STAGES,
  WORKFLOW_STEPS,
  QA_CHECKLIST,
  QA_PERSONAS,
  PRIORITY,
  ISSUE_SEVERITY,
  API_STATUS,
  CONNECTION_TYPES,
  ROLE_OPTIONS,
  MEMBER_ACCENTS,
  AI_PRESETS,
  FREE_TEAM_PRESET,
  applyFreeTeamPreset,
  promoteToProjectMemory,
  suggestInitials,
  normalizeInitials,
  uniqueMemberId,
  nowIso,
  LOCAL_BRIDGES,
  localBridgeById,
  localBridgeOfEndpoint,
  isLoopbackEndpoint,
  TASK_PHASES,
  TASK_PHASE,
  taskPhaseMeta,
  taskPhaseLabel,
  taskPhaseTone,
  APPROVAL_KINDS,
  APPROVAL_STATUS,
  approvalKindMeta,
  approvalKindLabel,
  approvalStatusLabel,
  deriveTaskPhase,
  AI_STATUS,
  AI_STATUS_LIST,
  aiStatusMeta,
  memberStatus as deriveMemberStatus,
  MEMBER_PERMISSIONS,
  DEFAULT_MEMBER_PERMISSIONS,
  normalizeMemberPermissions,
  normalizeAssignedProjectIds,
  memberProjects,
  memberAssignedToProject,
  TEAM_PRESETS,
} from './data.js?v=1.11.1';
import { planTask, PLAN_SAMPLES } from './planner.js?v=1.11.1';
import * as W from './workflow.js?v=1.11.1';
import * as GH from './github.js?v=1.11.1';
import * as LLM from './llm.js?v=1.11.1';
import * as D from './diff.js?v=1.11.1';
import * as KEYS from './keyshare.js?v=1.11.1';
import * as RELAY from './relay.js?v=1.11.1';
import * as IDEM from './idem.js?v=1.11.1';
import * as LOCKS from './locks.js?v=1.11.1';
import * as NOTION from './notion.js?v=1.11.1';
import * as REVIEW from './review.js?v=1.11.1';
import * as COST from './cost.js?v=1.11.1';
import * as ORCH from './orchestrator.js?v=1.11.1';

/* ── State ───────────────────────────────────────────────────────────────── */

let state = loadState();

const ui = {
  commandText: '',
  plan: null,
  stepIndex: {},
  gh: {},
  doc: null,
  drawerOpen: false,
  taskFilter: 'ALL',
  activityFilter: 'ALL',
  ghTab: 'overview',
  apiRun: null, // { taskId, stepIndex, startedAt, model } while a Claude API call is in flight
  qaTaskId: state.ui.qaTaskId || (state.tasks[0] && state.tasks[0].id) || '',
  ghProjectId: state.ui.ghProjectId || (state.projects[0] && state.projects[0].id) || '',
  wf: null,
  notice: null,
  // v1.5.0 — 병렬/토론 멤버 선택(세션 메모리), 실행 중 표시, 수정 재실행 초안
  parSel: {}, // `${taskId}:${stepIndex}` -> [memberId]
  parRun: null, // { taskId, stepIndex, mode, phase, done, total }
  // v1.7.0 — 비교(Compare) 모드: 멤버 선택·상관 진행
  cmpSel: {}, // `${taskId}:${stepIndex}` -> [memberId] (2~4명)
  cmpRun: null, // { taskId, stepIndex, done, total }
  rev: null, // { taskId, stepIndex, comment, card, source }
  // v1.6.0 — PIN 키 번들(세션 메모리: 내보낸 1줄·결과 안내), 릴레이 확인 결과, 마지막 노션 양식
  bundleOut: '', // 이번 탭에서 만든 1줄 문자열(새로고침하면 사라짐)
  bundleResult: null, // { ok, message, applied:[], skipped:[] }
  relayTest: null, // { ok, message, latencyMs }
  lastNotion: '', // 마지막으로 복사한 노션 마크다운(검증·재복사용, localStorage 아님)
  // v1.8.0 (Phase 3) — 확인 모달에서 기다리는 승인 레코드(취소하면 거절로 기록)
  pendingApproval: null, // { taskId, ids: [] }
  lockTtl: null, // 새로 락을 걸 때 쓸 TTL(ms), null이면 기본 2시간
  lastTaskLog: '', // 마지막으로 만든 작업 로그 Markdown(복사·검증용)
  // v1.9.0 — AI 회의실(#/meeting) 선택 상태(세션 메모리)와 마지막으로 만든 안건 초안
  meeting: null, // { projectId, taskId, conclusion }
  lastAgenda: '', // 마지막으로 만든 안건 Markdown(복사·검증용, localStorage 아님)
  // v1.11.0 (Phase 9·10) — AI 검수 선택/진행(세션 메모리), 세션 누적 비용 시작 시각
  reviewSel: {}, // taskId -> memberId
  reviewRun: null, // { taskId, memberId } while an AI review call is in flight
  sessionStartedAt: nowIso(),
};

/* ── Utilities ───────────────────────────────────────────────────────────── */

function esc(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtDate(iso, withTime = true) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const p = (n) => String(n).padStart(2, '0');
  const date = `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())}`;
  return withTime ? `${date} ${p(d.getHours())}:${p(d.getMinutes())}` : date;
}

function timeAgo(iso) {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const diff = Date.now() - t;
  const min = Math.round(diff / 60000);
  if (min < 1) return '방금 전';
  if (min < 60) return `${min}분 전`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}시간 전`;
  const day = Math.round(hr / 24);
  if (day < 30) return `${day}일 전`;
  return fmtDate(iso, false);
}

function bytes(n) {
  if (!n && n !== 0) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

async function copyText(text) {
  const body = String(text || '');
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(body);
      return true;
    }
  } catch (err) {
    /* fall through to legacy path */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = body;
    ta.setAttribute('readonly', 'readonly');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, body.length);
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (err) {
    return false;
  }
}

function toast(message, tone = 'ok') {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const node = document.createElement('div');
  node.className = `toast ${tone}`;
  node.setAttribute('role', 'status');
  node.innerHTML = `<span class="t-icon">${tone === 'err' ? '⚠️' : tone === 'warn' ? '•' : '✓'}</span><span>${esc(message)}</span>`;
  root.appendChild(node);
  setTimeout(() => {
    node.style.opacity = '0';
    node.style.transition = 'opacity .25s ease';
    setTimeout(() => node.remove(), 260);
  }, 3200);
}

function roleName(memberId) {
  const m = memberById(state, memberId);
  return m ? m.name : memberId;
}

function memberAccent(memberId) {
  const m = memberById(state, memberId);
  return (m && m.accent) || 'var(--accent)';
}

/** Only http(s) links are ever rendered or stored — blocks javascript:/data: URLs. */
function safeWebUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.href;
  } catch (err) {
    return '';
  }
}

/** The AI assigned to a step, with its opening link resolved safely. */
function stepAi(step) {
  const m = step ? memberById(state, step.role) : null;
  return { member: m, url: m ? safeWebUrl(m.webUrl) : '' };
}

function taskTone(status) {
  switch (status) {
    case TASK_STATUS.RUNNING:
      return 'work';
    case TASK_STATUS.PLANNED:
      return 'ready';
    case TASK_STATUS.BLOCKED:
      return 'fail';
    case TASK_STATUS.DONE:
      return 'ok';
    default:
      return 'skip';
  }
}

function stepTone(status) {
  return W.statusTone(status);
}

function badgeStep(status) {
  return `<span class="badge badge-${stepTone(status)}">${esc(status)}</span>`;
}

function badgeTask(status) {
  return `<span class="badge badge-${taskTone(status)}">${esc(status)}</span>`;
}

function badgePriority(p) {
  return `<span class="badge badge-${String(p || '').toLowerCase()}">${esc(p || '—')}</span>`;
}

/* ── v1.8.0 (Phase 3) · phase 배지 · 승인·락 도우미 ─────────────────────── */

/** task.phase를 12상태 이름·번호와 함께 배지로 보여 준다. */
function badgePhase(phase, { short = false } = {}) {
  const meta = taskPhaseMeta(phase);
  if (!meta) return `<span class="badge badge-idle">${esc(phase || '상태 없음')}</span>`;
  return `<span class="badge badge-${taskPhaseTone(phase)}" title="${esc(`12상태 ${meta.n}/12 · ${meta.name} — ${meta.hint}`)}">${
    short ? esc(meta.name) : `${meta.n}/12 ${esc(meta.name)}`
  }</span>`;
}

/* ── v1.9.0 (Phase 1) · AI 상태 6종 · 멤버 권한/담당 프로젝트 도우미 ─────── */

/** 멤버의 렌더 시 파생 상태(ONLINE/WORKING/WAITING/REVIEWING/ERROR/OFFLINE). 저장하지 않는다. */
function memberStatusOf(m) {
  if (!m) return {};
  const prov = LLM.providerOf(m);
  const isApi = LLM.isApiMember(m);
  const hasKey = Boolean(LLM.getMemberKey(m.id));
  const relayOnly = Boolean(prov && prov.relayOnly);
  const relayConfigured = RELAY.relayConfigured();
  const modelMissing = Boolean(
    isApi && prov && (prov.localBridge || prov.id === 'local-bridge' || prov.id === 'local') && !String(LLM.resolveModel(m) || '').trim(),
  );
  return deriveMemberStatus(state, m, { hasKey, isApi, relayOnly, relayConfigured, modelMissing });
}

/** 6종 AI 상태 배지 — title에 파생 근거(reason)를 함께 둔다. */
function memberStatusBadge(m, st = null) {
  const s = st || memberStatusOf(m);
  const title = `${s.hint || ''}${s.reason ? ` — ${s.reason}` : ''}`;
  return `<span class="badge badge-${esc(s.tone || 'idle')}" data-member-status="${esc(s.status || '')}" title="${esc(title)}">● ${esc(s.status || 'OFFLINE')} · ${esc(s.name || '')}</span>`;
}

/** 멤버 권한 배지([읽기/작성/검수/커밋/ Merge 항상 불가]). */
function memberPermissionsHtml(m) {
  const perms = normalizeMemberPermissions(m && m.permissions);
  return `<span class="permission-chips">${MEMBER_PERMISSIONS.map((p) => {
    const on = p.key === 'canMerge' ? false : Boolean(perms[p.key]);
    return `<span class="badge badge-${on ? 'ok' : 'skip'}" data-permission="${esc(p.key)}" data-on="${on}" title="${esc(p.hint)}">${esc(p.name)} ${on ? '✓' : '✕'}</span>`;
  }).join('')}</span>`;
}

/** 멤버 담당 프로젝트 표시 — 비어 있으면 전체 프로젝트. */
function memberProjectLabel(m) {
  const list = memberProjects(state, m);
  const ids = normalizeAssignedProjectIds(m && m.assignedProjectIds);
  if (!ids.length) return '전체 프로젝트';
  return list.length ? list.map((p) => p.name).join(', ') : '전체 프로젝트(지정 프로젝트 없음)';
}

/** 다른 작업이 락을 쥐고 있는 scopeFiles 수(경고 배지용). */
function lockConflictCount(task) {
  if (!task) return 0;
  return LOCKS.taskLockConflicts(state, task).length;
}

/** 이 작업이 쥐고 있는 락. */
function locksHeld(task) {
  return task ? LOCKS.locksHeldByTask(state, task.id) : [];
}

/** 모달에서 기다리는 승인 레코드를 결정한다(승인/거절). */
function decidePendingApproval(decision) {
  const pending = ui.pendingApproval;
  if (!pending) return;
  ui.pendingApproval = null;
  const task = pending.taskId ? taskById(state, pending.taskId) : null;
  let decided = 0;
  (pending.ids || []).forEach((id) => {
    const out = W.decideApproval(state, task, id, decision);
    if (out.ok) decided += 1;
  });
  if (decided) save();
}

/**
 * 되돌리기 어려운 동작의 확인 모달을 열면서 승인 레코드를 남긴다.
 * - 열 때: PENDING 레코드(`task.approvals[]` 또는 `state.approvals[]`) + phase WAITING_APPROVAL
 * - [확인]을 누르면 APPROVED, [취소]·Esc로 닫으면 REJECTED로 기록된다.
 */
function approvalConfirm({ task = null, kinds = ['COMMIT'], summary = '', target = '', stepIndex = null, title, message, confirmLabel, danger = false, action, dataset = {} }) {
  const list = Array.isArray(kinds) && kinds.length ? kinds : ['COMMIT'];
  const records = list.map((kind) =>
    W.requestApproval(state, task, {
      kind,
      summary: summary || `「${title || '확인'}」 확인 모달 승인`,
      target,
      actor: 'user',
      stepIndex,
    }),
  );
  ui.pendingApproval = { taskId: task ? task.id : '', ids: records.map((r) => r.id) };
  save();
  const kindLine = list.map((k) => approvalKindLabel(k)).join(' · ');
  confirmModal({
    title,
    message: `${message} — 승인 종류: ${kindLine}. 이 결정은 ${task ? '작업의 승인 이력' : '승인 기록'}에 남습니다(기록은 실행을 되돌리지 않습니다).`,
    confirmLabel,
    danger,
    action,
    dataset,
  });
}

/** 변경 diff가 "대규모 변경" 기준에 닿는지(200줄 이상 또는 삭제 50줄 이상). */
function isLargeChange(stats) {
  if (!stats) return false;
  return (stats.added || 0) + (stats.removed || 0) >= 200 || (stats.removed || 0) >= 50;
}

function save() {
  const ok = saveState(state);
  if (!ok) toast('저장 공간이 부족합니다. 오래된 작업을 정리하거나 백업 후 초기화하세요.', 'err');
}

/* ── Theme & chrome ──────────────────────────────────────────────────────── */

function applyTheme() {
  const theme = state.ui.theme === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  const icon = document.querySelector('[data-theme-icon]');
  if (icon) icon.textContent = theme === 'dark' ? '☀' : '☾';
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) meta.setAttribute('content', theme === 'dark' ? 'dark light' : 'light dark');
}

function updateChrome() {
  const unread = (state.notifications || []).filter((n) => !n.read).length;
  const bell = document.getElementById('bell-badge');
  if (bell) bell.hidden = unread === 0;

  const chip = document.getElementById('gh-conn-chip');
  const ghMember = memberById(state, 'github');
  if (chip && ghMember) {
    const ok = ghMember.apiStatus === API_STATUS.CONNECTED;
    const err = ghMember.apiStatus === API_STATUS.ERROR;
    chip.classList.toggle('is-ok', ok);
    chip.classList.toggle('is-err', err);
    const txt = chip.querySelector('.conn-text');
    if (txt) txt.textContent = ok ? 'GitHub 연결' : err ? 'GitHub 오류' : 'GitHub';
    chip.title = ok
      ? 'GitHub REST API 연결됨 (공개 읽기)'
      : err
        ? 'GitHub API 오류 — GitHub 탭에서 자세히 확인'
        : 'GitHub 연결 확인 전';
  }
}

/* ── Router ──────────────────────────────────────────────────────────────── */

function currentRoute() {
  const raw = (location.hash || '').replace(/^#\/?/, '');
  return raw || 'dashboard';
}

function routeParts() {
  return currentRoute().split('/').filter(Boolean);
}

function go(path) {
  const next = `#/${String(path).replace(/^#?\/?/, '')}`;
  if (location.hash === next) render();
  else location.hash = next;
}

function updateNav() {
  const head = routeParts()[0] || 'dashboard';
  document.querySelectorAll('[data-route]').forEach((node) => {
    node.classList.toggle('is-active', node.dataset.route === head);
  });
}

/* ── Render ──────────────────────────────────────────────────────────────── */

const TITLES = {
  dashboard: '대시보드',
  command: '커맨드 센터',
  projects: '프로젝트',
  tasks: '작업·파이프라인',
  team: 'AI 팀·커넥터',
  qa: 'QA 시스템',
  github: 'GitHub·문서',
  meeting: 'AI 회의실',
  activity: '활동 로그',
  notifications: '알림',
  settings: '설정',
};

function render() {
  applyTheme();
  updateNav();
  updateChrome();
  const parts = routeParts();
  const head = parts[0] || 'dashboard';
  const view = document.getElementById('view');
  if (!view) return;

  let html = '';
  try {
    switch (head) {
      case 'dashboard':
        html = viewDashboard();
        break;
      case 'command':
        html = viewCommand();
        break;
      case 'projects':
        html = viewProjects();
        break;
      case 'tasks':
        html = parts[1] ? viewTaskDetail(parts[1]) : viewTasks();
        break;
      case 'team':
        html = viewTeam();
        break;
      case 'qa':
        html = viewQA();
        break;
      case 'github':
        html = viewGitHub();
        break;
      case 'meeting':
        html = viewMeeting();
        break;
      case 'activity':
        html = viewActivity();
        break;
      case 'notifications':
        html = viewNotifications();
        break;
      case 'settings':
        html = viewSettings();
        break;
      default:
        html = `<div class="card"><div class="card-body"><h1>페이지를 찾을 수 없습니다</h1><p class="muted">#/dashboard 로 돌아가세요.</p></div></div>`;
    }
  } catch (err) {
    console.error('[AI OFFICE] render error', err);
    html = `<div class="card"><div class="card-body"><h2>화면을 그리는 중 문제가 발생했습니다</h2><pre class="result-box">${esc(
      err && err.message ? err.message : String(err),
    )}</pre><button class="btn" data-action="go" data-path="dashboard">대시보드로</button></div></div>`;
  }

  view.innerHTML = html;
  document.title = `${TITLES[head] || 'AI OFFICE'} · AI OFFICE`;
  if (ui.drawerOpen) openDrawer(false);

  // async side-effects for the GitHub view
  if (head === 'github') {
    const pid = ui.ghProjectId;
    const cache = ui.gh[pid];
    if (pid && (!cache || (!cache.loading && !cache.data && !cache.error))) {
      loadRepo(pid);
    }
    if (ui.ghTab === 'workflow') ensureWorkflow();
  }
}

/* ── Dashboard ───────────────────────────────────────────────────────────── */

function viewDashboard() {
  const tasks = state.tasks;
  const active = tasks.filter((t) => t.status === TASK_STATUS.RUNNING || t.status === TASK_STATUS.PLANNED);
  const done = tasks.filter((t) => t.status === TASK_STATUS.DONE);
  const actionable = W.actionableSteps(state);
  const issueCount = tasks.reduce((n, t) => n + ((t.qa && t.qa.issues) || []).length, 0);
  const projects = state.projects;
  const gh = memberById(state, 'github');
  const runningTask = active.find((t) => t.status === TASK_STATUS.RUNNING) || active[0];
  // v1.9.0 (Phase 1) — AI 상태 6종은 저장 필드가 아니라 여기서 렌더 시 파생한다.
  const aiStatusRows = state.team.map((m) => ({ m, st: memberStatusOf(m) }));

  const kpis = [
    { label: '프로젝트', value: projects.length, unit: '개', bar: 100, sub: 'GitHub 저장소 연결' },
    { label: '진행 중 작업', value: active.length, unit: '건', bar: tasks.length ? (active.length / tasks.length) * 100 : 0, sub: 'RUNNING · PLANNED' },
    { label: '대기 핸드오프', value: actionable.length, unit: '건', bar: Math.min(100, actionable.length * 25), sub: '복사/붙여넣기 필요' },
    { label: '완료 작업', value: done.length, unit: '건', bar: tasks.length ? (done.length / tasks.length) * 100 : 0, sub: '모든 단계 종료' },
    { label: 'QA 이슈', value: issueCount, unit: '건', bar: Math.min(100, issueCount * 20), sub: '열린 수정 항목' },
  ];

  const todo = actionable.slice(0, 6).map(({ task, step }) => {
    const p = projectById(state, task.projectId);
    const ai = stepAi(step);
    return `
      <div class="list-item">
        <span class="avatar" style="background:${memberAccent(step.role)}">${esc(((memberById(state, step.role) || {}).initials) || roleName(step.role).slice(0, 2))}</span>
        <div class="li-main">
          <a class="li-title" href="#/tasks/${esc(task.id)}">${esc(task.title)}</a>
          <div class="li-sub">
            <span>${esc(p ? p.name : task.projectId || '프로젝트 미지정')}</span>
            <span>·</span>
            <span>${step.index}단계 ${esc(step.name)}</span>
            <span>·</span>
            <span>${esc(roleName(step.role))}</span>
          </div>
        </div>
        <div class="li-side">
          ${badgeStep(step.status)}
          ${ai.url ? `<a class="btn btn-sm btn-ghost" data-ai-open="dashboard" href="${esc(ai.url)}" target="_blank" rel="noopener noreferrer">AI 열기 ↗</a>` : ''}
          <button class="btn btn-sm" type="button" data-action="copy-prompt" data-task="${esc(task.id)}" data-step="${step.index}">카드 복사</button>
          <button class="btn btn-sm btn-primary" type="button" data-action="open-paste" data-task="${esc(task.id)}" data-step="${step.index}">결과 붙여넣기</button>
        </div>
      </div>`;
  });

  const flow = runningTask
    ? `<div class="flow">${runningTask.steps
        .map((s, i) => {
          const tone = W.statusTone(s.status);
          const label = tone === 'ok' ? '✓' : tone === 'work' ? '●' : tone === 'ready' ? '▶' : tone === 'fail' ? '✕' : s.index;
          const node = `<span class="flow-node ${tone}" title="${esc(s.name)} · ${esc(s.status)}">${label} ${esc(s.name)}</span>`;
          return i === runningTask.steps.length - 1 ? node : `${node}<span class="flow-arrow">→</span>`;
        })
        .join('')}</div>`
    : `<div class="empty"><span class="e-mark">◇</span>진행 중인 작업이 없습니다. 커맨드 센터에서 새 작업을 계획하세요.</div>`;

  const teamChips = aiStatusRows
    .map(({ m, st }) => {
      return `<span class="badge badge-${esc(st.tone || 'idle')}" data-member-status="${esc(st.status)}" title="${esc(`${st.hint}${st.reason ? ` — ${st.reason}` : ''} · ${m.instructions}`)}">${esc(m.name)} · ${esc(st.status)}</span>`;
    })
    .join(' ');

  const recent = state.activity.slice(0, 6).map(activityItem).join('');

  return `
    <section class="hero">
      <div class="hero-top">
        <div>
          <div class="eyebrow">AI OFFICE · v1.11</div>
          <h1>여러 AI를 한 팀처럼 굴리는 작업실</h1>
          <p>기획(ChatGPT) → 디자인(Muse) → 개발(Pickle 1) → QA(Pickle 2) → 모션(Kling) → 저장(GitHub).
          각 단계의 결과가 다음 AI의 작업 카드에 자동으로 이어집니다.</p>
        </div>
        <div class="page-actions">
          <a class="btn btn-primary" href="#/command">새 작업 계획</a>
          <a class="btn" href="#/tasks">파이프라인 열기</a>
        </div>
      </div>
      <div class="hero-stats">
        <div class="stat"><span class="n">${projects.length}</span><span class="l">연결 프로젝트</span></div>
        <div class="stat"><span class="n">${state.team.length}</span><span class="l">AI 팀 멤버</span></div>
        <div class="stat"><span class="n">${tasks.length}</span><span class="l">전체 작업</span></div>
        <div class="stat"><span class="n">${GITHUB_STAGES.length}</span><span class="l">GitHub 워크플로 단계</span></div>
      </div>
    </section>

    <div class="grid grid-kpi" style="margin-bottom:14px">
      ${kpis
        .map(
          (k) => `
        <div class="kpi">
          <div class="k-label"><span>${esc(k.label)}</span><span class="muted">${esc(k.sub)}</span></div>
          <div class="k-value">${k.value}<small>${esc(k.unit)}</small></div>
          <div class="k-bar"><i style="width:${Math.max(4, Math.min(100, k.bar))}%"></i></div>
        </div>`,
        )
        .join('')}
    </div>

    <div class="split">
      <div class="stack">
        <div class="card">
          <div class="card-head">
            <h2>지금 할 일 <span class="count">${actionable.length}건</span></h2>
            <a class="btn btn-sm btn-ghost" href="#/command">+ 계획</a>
          </div>
          <div class="card-body tight">
            ${todo.length ? `<div class="list">${todo.join('')}</div>` : `<div class="empty"><span class="e-mark">✓</span>대기 중인 핸드오프가 없습니다.</div>`}
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <h2>진행 중 파이프라인</h2>
            ${runningTask ? `<a class="btn btn-sm btn-ghost" href="#/tasks/${esc(runningTask.id)}">상세</a>` : ''}
          </div>
          <div class="card-body">
            ${
              runningTask
                ? `<div class="list-item" style="padding:0 0 10px;border:none">
                    <div class="li-main">
                      <div class="li-title">${esc(runningTask.title)}</div>
                      <div class="li-sub"><span>${esc((projectById(state, runningTask.projectId) || {}).name || runningTask.projectId || '')}</span><span>·</span><span>${W.progress(runningTask).pct}% 진행</span></div>
                    </div>
                    ${badgeTask(runningTask.status)}
                  </div>
                  ${flow}`
                : flow
            }
          </div>
        </div>
      </div>

      <div class="stack">
        <div class="card" id="ai-status-card">
          <div class="card-head">
            <h2>AI 상태 <span class="count">6종 · 파생</span></h2>
            <span class="hint">저장 필드 아님 · 연결·단계·오류에서 렌더 시 계산</span>
          </div>
          <div class="card-body tight">
            <div class="data-list">
              ${aiStatusRows
                .map(
                  ({ m, st }) => `<div class="data-row" data-ai-status-row="${esc(m.id)}" data-status="${esc(st.status)}">
                    <div class="dr-main">
                      <div class="dr-title"><span class="avatar" style="background:${esc(m.accent)}">${esc(m.initials)}</span> ${esc(m.name)} ${memberStatusBadge(m, st)}</div>
                      <div class="dr-sub"><span>${
                        st.taskId
                          ? `${esc(st.taskId)} · ${st.stepIndex ? `${esc(String(st.stepIndex))}단계 ` : ''}${esc(st.stepName || '')}`
                          : esc(st.reason || st.hint)
                      }</span></div>
                    </div>
                    <span class="badge badge-${esc(st.tone || 'idle')}">${esc(st.name || '')}</span>
                  </div>`,
                )
                .join('')}
            </div>
          </div>
        </div>
        ${freeApiCardHtml()}
        <div class="card">
          <div class="card-head"><h2>AI 팀 커넥터</h2><a class="btn btn-sm btn-ghost" href="#/team">관리</a></div>
          <div class="card-body">
            <div class="chip-row">${teamChips}</div>
            <div class="divider"></div>
            <p class="hint">MANUAL 멤버는 API로 호출하지 않습니다. AI OFFICE가 만든 작업 카드를 복사해 각 AI에 붙여 넣고, 결과를 다시 붙여넣으면 다음 단계로 이어집니다. GitHub만 REST API로 실제 데이터를 읽습니다.</p>
            <div class="divider"></div>
            <div class="kv">
              <dt>GitHub 상태</dt><dd>${esc(gh ? gh.apiStatus : '—')}${gh && gh.endpoint ? ` · <span class="mono small">${esc(gh.endpoint)}</span>` : ''}</dd>
              <dt>저장</dt><dd>localStorage <span class="code">ai_office_state_v1</span></dd>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h2>최근 활동</h2><a class="btn btn-sm btn-ghost" href="#/activity">전체</a></div>
          <div class="card-body tight">
            ${recent ? `<div class="timeline">${recent}</div>` : `<div class="empty">활동 기록이 없습니다.</div>`}
          </div>
        </div>
      </div>
    </div>`;
}

function activityItem(a) {
  const tone = a.level === 'success' ? 'ok' : a.level === 'error' ? 'err' : a.level === 'warn' ? 'warn' : '';
  return `<div class="tl-item ${tone}">
      <div class="tl-msg">${esc(a.message)}</div>
      <div class="tl-meta">
        <span>${esc(fmtDate(a.ts))}</span>
        ${a.taskId ? `<a href="#/tasks/${esc(a.taskId)}">${esc(a.taskId)}</a>` : ''}
        <span>${esc(a.type || '')}</span>
      </div>
    </div>`;
}

/* ── Command Center ──────────────────────────────────────────────────────── */

function viewCommand() {
  const plan = ui.plan;
  return `
    <div class="page-head">
      <div>
        <div class="eyebrow">Command Center</div>
        <h1>무엇을 만들거나 수정할까요?</h1>
        <div class="sub">한국어로 편하게 적으면 프로젝트·범위·우선순위를 읽어 9단계 작업 계획으로 바꿉니다.</div>
      </div>
    </div>

    <div class="card command-card" style="margin-bottom:14px">
      <div class="card-body">
        <textarea id="command-input" class="command-input" data-input="command" placeholder="예: 까비오피스 렌즈 비교 화면을 개선해줘 — 모바일에서 두 카드가 잘리지 않게, 다크 모드도 확인">${esc(ui.commandText)}</textarea>
        <div class="command-bar">
          <span class="hint">PLAN TASK는 계획만 만듭니다. 실제 AI 호출은 [START TASK] 이후 단계별 카드 복사로 진행됩니다.</span>
          <div class="page-actions">
            <button class="btn btn-ghost" type="button" data-action="clear-command">지우기</button>
            <button class="btn btn-primary" type="button" data-action="plan-task">PLAN TASK</button>
          </div>
        </div>
        <div class="sample-row">
          ${PLAN_SAMPLES.map((s) => `<button class="sample" type="button" data-action="use-sample" data-sample="${esc(s)}">${esc(s)}</button>`).join('')}
        </div>
      </div>
    </div>

    ${plan ? planPreview(plan) : `<div class="card"><div class="card-body"><div class="empty"><span class="e-mark">⌘</span>아직 계획이 없습니다. 위에 요청을 적고 <strong>PLAN TASK</strong>를 누르세요.</div></div></div>`}
  `;
}

function planPreview(plan) {
  const project = projectById(state, plan.projectId);
  const totalMinutes = plan.steps.reduce((n, s) => n + (s.minutes || 0), 0);
  const mentions = plan.aiMentions || [];
  const mentionAt = (index) => mentions.find((d) => d.stepIndex === index) || null;
  const stepMember = (s) => {
    const d = mentionAt(s.index);
    if (d) return memberById(state, d.existingId || '') || { name: d.name, connectionType: 'MANUAL' };
    return memberById(state, s.role);
  };
  return `
    <div class="card">
      <div class="card-head">
        <h2>생성된 작업 계획 <span class="count">${esc(plan.taskId)}</span></h2>
        <div class="tag-row">
          ${badgePriority(plan.priority)}
          <span class="badge badge-ready">${esc(plan.type)}</span>
          ${plan.needsMotion ? '<span class="badge badge-manual">모션 포함</span>' : '<span class="badge badge-skip">모션 생략</span>'}
        </div>
      </div>
      <div class="card-body stack">
        <div class="form-grid">
          <div class="field span-2">
            <label for="plan-title">작업 제목</label>
            <input id="plan-title" class="input" data-input="plan-title" value="${esc(plan.title)}" />
          </div>
          <div class="field span-2">
            <label for="plan-goal">목표</label>
            <textarea id="plan-goal" class="textarea" data-input="plan-goal">${esc(plan.goal)}</textarea>
          </div>
          <div class="field">
            <label for="plan-project">프로젝트</label>
            <select id="plan-project" class="select" data-change="plan-project">
              ${state.projects
                .map(
                  (p) =>
                    `<option value="${esc(p.id)}" ${p.id === plan.projectId ? 'selected' : ''}>${esc(p.name)} · ${esc(p.repo)}</option>`,
                )
                .join('')}
            </select>
          </div>
          <div class="field">
            <label for="plan-priority">우선순위</label>
            <select id="plan-priority" class="select" data-change="plan-priority">
              ${PRIORITY.map((p) => `<option value="${p}" ${p === plan.priority ? 'selected' : ''}>${p}</option>`).join('')}
            </select>
          </div>
        </div>

        <div class="notice">
          <span class="n-icon">🧠</span>
          <div>
            <strong>분석 근거</strong><br />
            ${esc(plan.analysis.projectReason)}<br />
            ${esc(plan.analysis.intentReason)} ${esc(plan.analysis.priorityReason)}
            ${
              plan.analysis.matchedAspects.length
                ? `<br />감지된 조건: ${plan.analysis.matchedAspects.map((a) => `<span class="tag">${esc(a)}</span>`).join(' ')}`
                : ''
            }
          </div>
        </div>

        ${
          mentions.length
            ? `<div class="notice ai-detected">
                <span class="n-icon">🤖</span>
                <div>
                  <strong>감지된 AI ${mentions.length}명</strong> — 이름으로 부른 AI를 해당 단계 담당으로 배정합니다.
                  <div class="tag-row" style="margin-top:6px">${mentions
                    .map(
                      (d) =>
                        `<span class="tag">${esc(d.name)} → ${d.stepIndex}단계 ${esc(d.stepName)}${d.existingId ? ' · 기존 팀' : ' · MANUAL로 추가'}</span>`,
                    )
                    .join('')}</div>
                  ${
                    mentions.some((d) => !d.existingId)
                      ? '<div class="hint">팀에 없는 AI는 START TASK 때 MANUAL 멤버로 팀에 자동 등록됩니다.</div>'
                      : ''
                  }
                </div>
              </div>`
            : ''
        }

        <div class="grid grid-2">
          <div>
            <div class="section-title">요구사항 <span class="count">${plan.requirements.length}</span></div>
            <ol style="padding-left:16px;list-style:decimal;display:grid;gap:4px;font-size:12.5px;color:var(--text-2)">
              ${plan.requirements.map((r) => `<li>${esc(r)}</li>`).join('')}
            </ol>
          </div>
          <div>
            <div class="section-title">하지 말 것</div>
            <ul style="display:grid;gap:4px;font-size:12.5px;color:var(--text-2)">
              ${plan.doNot.map((d) => `<li>· ${esc(d)}</li>`).join('')}
            </ul>
            <div class="section-title" style="margin-top:12px">예상 수정 파일</div>
            <div class="tag-row">${plan.scopeFiles.map((f) => `<span class="tag mono">${esc(f)}</span>`).join('') || '<span class="muted small">미정</span>'}</div>
          </div>
        </div>

        <div>
          <div class="section-title">9단계 워크플로 <span class="count">약 ${Math.round(totalMinutes / 60)}시간 ${totalMinutes % 60}분 · ${esc(project ? project.name : '')}</span></div>
          <div class="data-list">
            ${plan.steps
              .map(
                (s) => `
              <div class="data-row">
                <div class="dr-main">
                  <div class="dr-title">${s.index}. ${esc(s.name)} ${s.optional ? '<span class="badge badge-skip">OPTIONAL</span>' : ''}</div>
                  <div class="dr-sub"><span>${esc((stepMember(s) || {}).name || roleName(s.role))}</span><span>·</span><span>${esc(s.deliverable)}</span></div>
                </div>
                <span class="badge ${(stepMember(s) || {}).connectionType === 'MANUAL' || !(stepMember(s) || {}).connectionType ? 'badge-manual' : 'badge-api'}">${esc((stepMember(s) || {}).connectionType || 'MANUAL')}</span>
              </div>`,
              )
              .join('')}
          </div>
        </div>
      </div>
      <div class="card-foot">
        <span class="hint">START TASK → 작업 생성, GitHub 추적 메타데이터 부착, 1단계 작업 카드 준비</span>
        <div class="page-actions">
          <button class="btn btn-ghost" type="button" data-action="discard-plan">계획 버리기</button>
          <button class="btn btn-primary" type="button" data-action="start-task">START TASK</button>
        </div>
      </div>
    </div>`;
}

/* ── Projects ────────────────────────────────────────────────────────────── */

function viewProjects() {
  const cards = state.projects
    .map((p) => {
      const docs = (state.docs[p.id] && Object.keys(state.docs[p.id]).length) || 0;
      const taskCount = state.tasks.filter((t) => t.projectId === p.id).length;
      return `
      <div class="card">
        <div class="card-head">
          <h2>${esc(p.name)}</h2>
          <span class="badge badge-${p.docPaths && p.docPaths.length ? 'ok' : 'skip'}">${p.docPaths && p.docPaths.length ? `AI/*.md ${p.docPaths.length}` : '문서 없음'}</span>
        </div>
        <div class="card-body stack" style="gap:10px">
          <p style="font-size:12.5px;color:var(--text-2)">${esc(p.description)}</p>
          <div class="kv">
            <dt>저장소</dt><dd><a href="https://github.com/${esc(p.owner)}/${esc(p.repo)}" target="_blank" rel="noopener">${esc(p.owner)}/${esc(p.repo)}</a></dd>
            <dt>브랜치</dt><dd class="mono">${esc(p.branch)}</dd>
            <dt>스택</dt><dd>${esc(p.stack)}</dd>
            <dt>작업</dt><dd>${taskCount}건 · 로컬 문서 캐시 ${docs}개</dd>
          </div>
          <div class="result-box" style="max-height:78px">${esc(p.memory.purpose)}</div>
          <div class="tag-row">
            ${(p.memory.rules || []).length ? `<span class="tag">규칙 ${p.memory.rules.length}</span>` : ''}
            ${(p.memory.doNot || []).length ? `<span class="tag">금지 ${p.memory.doNot.length}</span>` : ''}
            ${(p.memory.keyPaths || []).length ? `<span class="tag">경로 ${p.memory.keyPaths.length}</span>` : ''}
          </div>
        </div>
        <div class="card-foot">
          <button class="btn btn-sm" type="button" data-action="open-memory" data-project="${esc(p.id)}">프로젝트 메모리</button>
          <div class="page-actions">
            <a class="btn btn-sm btn-ghost" href="https://github.com/${esc(p.owner)}/${esc(p.repo)}" target="_blank" rel="noopener">GitHub</a>
            <button class="btn btn-sm btn-ghost" type="button" data-action="gh-open-project" data-project="${esc(p.id)}">문서 보기</button>
          </div>
        </div>
      </div>`;
    })
    .join('');

  return `
    <div class="page-head">
      <div>
        <div class="eyebrow">Projects</div>
        <h1>프로젝트</h1>
        <div class="sub">작업 카드에 주입되는 프로젝트 메모리(목적·규칙·금지사항)를 저장소 단위로 관리합니다.</div>
      </div>
      <div class="page-actions">
        <button class="btn btn-primary" type="button" data-action="new-project">+ 새 프로젝트</button>
      </div>
    </div>
    <div class="grid grid-2">${cards}</div>
    <div class="notice" style="margin-top:14px">
      <span class="n-icon">ℹ️</span>
      <div>새 프로젝트는 이 브라우저에만 추가됩니다. 저장소는 GitHub에서 먼저 만들고, 여기에는 <span class="code">owner/repo</span>만 적으면 됩니다. AI/*.md 문서는 GitHub 탭에서 실제 파일을 읽어옵니다.</div>
    </div>`;
}

function projectMemoryModal(projectId) {
  const p = projectById(state, projectId);
  if (!p) return;
  const m = p.memory || {};
  openModal({
    title: `${p.name} · 프로젝트 메모리`,
    wide: true,
    body: `
      <div class="notice"><span class="n-icon">🧠</span><div>이 내용은 모든 작업 카드의 <strong>PROJECT MEMORY</strong> 항목에 그대로 들어갑니다. 한 줄에 하나씩 적으세요.</div></div>
      <div class="field"><label>목적</label><textarea class="textarea" data-mem="purpose">${esc(m.purpose)}</textarea></div>
      <div class="field"><label>현재 상태</label><textarea class="textarea" data-mem="current">${esc(m.current)}</textarea></div>
      <div class="grid grid-2">
        <div class="field"><label>작업 규칙 (줄바꿈으로 구분)</label><textarea class="textarea textarea-lg" data-mem="rules">${esc((m.rules || []).join('\n'))}</textarea></div>
        <div class="field"><label>하지 말 것</label><textarea class="textarea textarea-lg" data-mem="doNot">${esc((m.doNot || []).join('\n'))}</textarea></div>
      </div>
      <div class="field"><label>디자인 톤</label><textarea class="textarea" data-mem="design">${esc((m.design || []).join('\n'))}</textarea></div>
      <div class="field"><label>핵심 경로 (읽기 전용 · 저장소 AI/MASTER.md 기준)</label>
        <div class="data-list">${(m.keyPaths || [])
          .map(
            (k) => `<div class="data-row"><div class="dr-main"><div class="dr-title mono">${esc(k.path)}</div><div class="dr-sub">${esc(k.desc)}</div></div></div>`,
          )
          .join('')}</div>
      </div>`,
    footer: `
      <button class="btn" type="button" data-action="close-modal">취소</button>
      <button class="btn btn-primary" type="button" data-action="save-memory" data-project="${esc(p.id)}">메모리 저장</button>`,
  });
}

/* ── Tasks list ──────────────────────────────────────────────────────────── */

function viewTasks() {
  const filters = ['ALL', TASK_STATUS.RUNNING, TASK_STATUS.PLANNED, TASK_STATUS.BLOCKED, TASK_STATUS.DONE];
  const list = state.tasks.filter((t) => (ui.taskFilter === 'ALL' ? true : t.status === ui.taskFilter));

  const rows = list
    .map((t) => {
      const p = projectById(state, t.projectId);
      const step = W.currentStep(t);
      const prog = W.progress(t);
      return `
      <a class="task-row" href="#/tasks/${esc(t.id)}">
        <div class="tr-main">
          <div class="tr-title">${esc(t.title)}</div>
          <div class="tr-sub">
            <span>${esc(t.id)}</span>
            <span>·</span>
            <span>${esc(p ? p.name : t.projectId || '—')}</span>
            <span>·</span>
            <span>${step ? `${step.index}단계 ${esc(step.name)}` : '단계 없음'}</span>
            <span>·</span>
            <span class="tr-phase">${badgePhase(t.phase, { short: true })}</span>
            ${lockConflictCount(t) ? `<span class="badge badge-fail" title="다른 작업이 락 중인 수정 범위 파일 있음">🔒 ${lockConflictCount(t)}</span>` : ''}
          </div>
        </div>
        <div class="tr-progress-cell">
          <div class="step-bar"><i style="width:${prog.pct}%"></i></div>
          <div class="small muted" style="margin-top:4px">${prog.done}/${prog.total} · ${prog.pct}%</div>
        </div>
        <div class="tr-priority">${badgePriority(t.priority)}</div>
        <div class="li-side">${badgeTask(t.status)}</div>
      </a>`;
    })
    .join('');

  return `
    <div class="page-head">
      <div>
        <div class="eyebrow">Tasks &amp; Pipeline</div>
        <h1>작업·파이프라인</h1>
        <div class="sub">9단계 핸드오프 상태를 추적합니다. 카드에 표시된 12단계 상태(phase)는 단계·승인·GitHub 기록에서 계산되며, 작업 상세에서 승인 이력·파일 락·로그 내보내기를 볼 수 있습니다.</div>
      </div>
      <div class="page-actions"><a class="btn btn-primary" href="#/command">+ 새 작업</a></div>
    </div>

    <div class="card">
      <div class="card-head">
        <div class="chip-row">
          ${filters
            .map(
              (f) =>
                `<button class="chip ${ui.taskFilter === f ? 'is-on' : ''}" type="button" data-action="task-filter" data-filter="${esc(f)}">${
                  f === 'ALL' ? '전체' : esc(f)
                }</button>`,
            )
            .join('')}
        </div>
        <span class="count">${list.length}건</span>
      </div>
      <div class="row-head"><span>작업</span><span>진행</span><span>우선순위</span><span>상태</span></div>
      ${rows || `<div class="empty"><span class="e-mark">◇</span>해당 상태의 작업이 없습니다.</div>`}
    </div>`;
}

/* ── Task detail ─────────────────────────────────────────────────────────── */

/** v1.5.0 — 병렬/토론 멤버 선택 기억 키 */
function parSelKey(task, step) {
  return `${task.id}:${step.index}`;
}

function parallelSelection(task, step, cands) {
  const key = parSelKey(task, step);
  const ids = cands.map((c) => c.member.id);
  if (Array.isArray(ui.parSel[key])) return ui.parSel[key].filter((id) => ids.includes(id));
  const remembered = (step.parallel && Array.isArray(step.parallel.memberIds) ? step.parallel.memberIds : []).filter((id) =>
    ids.includes(id),
  );
  const def = remembered.length ? remembered : cands.filter((c) => c.hasKey).slice(0, 3).map((c) => c.member.id);
  ui.parSel[key] = def;
  return def;
}

const PAR_TOKENS = { answer: 1600, critique: 900, consensus: 1600 };
const PAR_TEXT_CAP = 6000;

function clipText(text, max = PAR_TEXT_CAP) {
  const s = String(text || '').trim();
  return s.length > max ? `${s.slice(0, max)}… (전문은 저장하지 않음)` : s;
}

/**
 * v1.10.0 (PR #8 메모 ③) — 응답 첫 줄에 이미 `[이름]` 머리말이 있으면
 * 병렬·비교 결과 패널의 .speaker-prefix 를 중복 표시하지 않는다.
 * v1.11.0 (PR #9 메모 ①) — 정확 일치뿐 아니라 다음 형태도 머리말이 있는 것으로 본다.
 *   · `[까바]` vs 이름 `까바 (@kkaba1)` (괄호 부가정보 제거)
 *   · `[요구사항 분석 · 까바]` · `[까바 · gpt-4o-mini]` (`·` 등으로 나뉜 조각 중 하나가 이름)
 */
function hasSpeakerHead(text, name) {
  const t = String(text || '').replace(/^\s+/, '');
  const n = String(name || '').trim();
  if (!t || !n) return false;
  const m = t.match(/^\[([^\]\n]{1,80})\]/);
  if (!m) return false;
  const norm = (x) => String(x || '').replace(/\s+/g, '').toLowerCase();
  const unParen = (x) => String(x || '').replace(/[\(（][^)）]*[\)）]/g, '').trim();
  const head = m[1];
  const names = new Set([norm(n), norm(unParen(n))].filter(Boolean));
  const heads = new Set([norm(head), norm(unParen(head))].filter(Boolean));
  head.split(/[·|/,:：—]+/).forEach((part) => {
    const a = norm(part);
    const b = norm(unParen(part));
    if (a) heads.add(a);
    if (b) heads.add(b);
  });
  head.split(/[\s·|/,:：—]+/).forEach((part) => {
    const a = norm(part);
    const b = norm(unParen(part));
    if (a) heads.add(a);
    if (b) heads.add(b);
  });
  for (const h of heads) {
    for (const nm of names) {
      if (h === nm) return true;
    }
  }
  return false;
}

const PAR_STATUS_LABEL = { OK: 'OK', ERROR: '오류', NO_KEY: '키 없음' };

/**
 * 프로젝트 메모리 승강 기본값 — 마지막 수정 지시/QA 제안/판정 메모에서 한 줄을 고른다.
 * 결과 전체를 규칙으로 넣지 않는다(카드가 쓸모없이 길어짐).
 */
function memorySuggestion(task, step) {
  const issues = (task.qa && task.qa.issues) || [];
  const revs = step && Array.isArray(step.revisions) ? step.revisions : [];
  const first =
    [
      revs.length ? String(revs[revs.length - 1].comment || '').trim() : '',
      issues.length ? String(issues[issues.length - 1].suggestedFix || issues[issues.length - 1].problem || '').trim() : '',
      task.qa ? String(task.qa.verdictNote || '').trim() : '',
    ].find(Boolean) || '';
  return first.length > 160 ? `${first.slice(0, 160)}…` : first;
}

function defaultMemoryKind(task, step) {
  const issues = (task.qa && task.qa.issues) || [];
  const revs = step && Array.isArray(step.revisions) ? step.revisions : [];
  if (revs.length) return 'rules';
  if (issues.length) return 'doNot';
  return 'rules';
}

function parEntryHtml(entry, task, step, { demo, kind }) {
  const ok = entry.status === 'OK';
  const tone = ok ? 'ok' : entry.status === 'NO_KEY' ? 'skip' : 'fail';
  const canApply = ok && !demo;
  const applyAttr = kind === 'CONSENSUS' ? 'data-consensus="1"' : `data-member="${esc(entry.memberId || '')}"`;
  const prefixed = ok && hasSpeakerHead(entry.text, entry.name);
  return `<div class="par-col ${ok ? '' : 'is-err'} ${demo ? 'is-demo' : ''}" data-par-col="${esc(entry.memberId || '')}">
    <div class="par-head">
      <span class="par-name">${esc(entry.name || 'AI')}</span>
      <span class="badge badge-${tone}">${esc(PAR_STATUS_LABEL[entry.status] || entry.status)}</span>
    </div>
    <div class="par-meta">${esc(entry.providerLabel || 'API')} · ${esc(entry.model || '')}${
      entry.latencyMs ? ` · ${(entry.latencyMs / 1000).toFixed(1)}s` : ''
    }${entry.httpStatus ? ` · HTTP ${esc(entry.httpStatus)}` : ''}</div>
    ${
      ok
        ? `${prefixed ? '' : `<div class="speaker-prefix" data-speaker="${esc(entry.name || 'AI')}">[${esc(entry.name || 'AI')}]</div>`}<div class="par-text"${prefixed ? ' data-speaker-inline="1"' : ''}>${esc(clipText(entry.text, 1600))}</div>`
        : `<div class="par-text par-err">${esc(entry.message || '실제 오류 메시지 없음')}</div>`
    }
    ${
      canApply
        ? `<button class="btn btn-sm" type="button" data-action="par-apply" data-task="${esc(task.id)}" data-step="${step.index}" ${applyAttr}>${
            kind === 'CONSENSUS' ? '합의안을 단계 결과로' : '이 답변을 단계 결과로'
          }</button>`
        : demo
          ? `<span class="hint">모의 결과는 단계 결과로 저장하지 않습니다.</span>`
          : ''
    }
    ${
      kind === 'CONSENSUS' && ok && !demo
        ? `<button class="btn btn-sm btn-ghost" type="button" data-action="copy-notion" data-task="${esc(task.id)}" data-step="${step.index}" data-kind="CONSENSUS" data-member="${esc(entry.memberId || '')}">[${esc(notionWriter())}] 노션 양식 복사</button>`
        : ''
    }
  </div>`;
}

function parallelPanel(task, step) {
  const cands = LLM.parallelCandidates({ team: state.team, hasKey: LLM.getMemberKey });
  const sel = parallelSelection(task, step, cands);
  const par = step.parallel;
  const mode = ui.parSel[`${parSelKey(task, step)}:mode`] || (par && par.mode) || 'PARALLEL';
  const running = Boolean(ui.parRun && ui.parRun.taskId === task.id && ui.parRun.stepIndex === step.index);
  const modeDef = W.PARALLEL_MODES.find((m) => m.key === mode) || W.PARALLEL_MODES[0];
  const keyed = cands.filter((c) => c.hasKey).length;
  const demo = Boolean(par && par.demo);

  const memberRows = cands.length
    ? `<div class="par-members">${cands
        .map(
          (c) => `<label class="par-member ${c.hasKey ? '' : 'is-nokey'}">
            <input type="checkbox" data-par-member="1" data-task="${esc(task.id)}" data-step="${step.index}" data-member="${esc(
              c.member.id,
            )}" ${sel.includes(c.member.id) ? 'checked' : ''} ${c.hasKey ? '' : 'disabled'} />
            <span class="par-member-body">
              <span class="par-member-name">${esc(c.member.name)}</span>
              <span class="par-member-sub">${esc(c.provider ? c.provider.short : 'API')} · ${esc(
                LLM.resolveModel(c.member),
              )}${c.free ? ' · 무료' : ''}</span>
            </span>
            <span class="badge badge-${c.hasKey ? 'ok' : 'skip'}">${c.hasKey ? '키 있음' : '키 없음'}</span>
          </label>`,
        )
        .join('')}</div>`
    : `<div class="empty small">API로 연결된 AI 멤버가 없습니다. <a href="#/team">AI 팀</a>에서 <strong>0원 무료 AI 팀</strong>을 만들고 키를 넣으면 병렬·토론 실행이 가능합니다.</div>`;

  const results = (() => {
    if (!par) return '';
    if (par.mode === 'PARALLEL') {
      if (!par.results || !par.results.length) return '';
      return `<div class="par-round"><div class="par-round-head">1차 답변 ${par.results.length}개 · 나란히 비교${demo ? ' · 모의' : ''}</div><div class="par-grid">${par.results
        .map((e) => parEntryHtml(e, task, step, { demo }))
        .join('')}</div></div>`;
    }
    const rounds = par.rounds || [];
    if (!rounds.length) return '';
    return `<div class="stack" style="gap:10px">${rounds
      .map((r, i) => {
        const title =
          r.kind === 'ANSWER'
            ? '라운드 1 — 1차 병렬 답변'
            : r.kind === 'CRITIQUE'
              ? '라운드 2 — 상호 비평·보완'
              : '라운드 3 — 최종 합의안';
        return `<div class="par-round"><div class="par-round-head">${esc(title)}${
          r.entries && r.entries.length ? ` · ${r.entries.length}개` : ''
        }${demo ? ' · 모의' : ''}</div><div class="par-grid">${(r.entries || [])
          .map((e) => parEntryHtml(e, task, step, { demo, kind: r.kind }))
          .join('')}</div>${i === rounds.length - 1 && par.consensusFailed ? `<div class="notice err"><span class="n-icon">✕</span><div>${esc(par.consensusFailed)}</div></div>` : ''}</div>`;
      })
      .join('')}</div>`;
  })();

  return `
    <div class="card" id="parallel-panel">
      <div class="card-head">
        <h2>병렬·토론 모드 <span class="count">${esc(modeDef.short)}</span></h2>
        <span class="hint">같은 작업 카드 · 동시 호출 ${keyed}명 키 있음</span>
      </div>
      <div class="card-body stack" style="gap:10px">
        <div class="chip-row">
          ${W.PARALLEL_MODES.map(
            (m) =>
              `<button class="chip ${mode === m.key ? 'is-on' : ''}" type="button" data-action="par-mode" data-task="${esc(
                task.id,
              )}" data-step="${step.index}" data-mode="${esc(m.key)}">${esc(m.label)}</button>`,
          ).join('')}
        </div>
        <div class="hint">${esc(modeDef.hint)} 선택한 멤버에게 이 단계의 작업 카드를 <strong>같은 내용으로</strong> 보냅니다. 429 등으로 실패한 멤버는 그 실제 오류가 그 자리에 남고, 다른 멤버 결과를 대신 채우지 않습니다.</div>
        ${memberRows}
        ${par ? `<div class="notice ${demo ? 'warn' : ''}"><span class="n-icon">${demo ? '🧪' : 'ℹ️'}</span><div>${
          demo
            ? '<strong>모의 미리보기</strong> — 실제 API를 호출하지 않은 데모 결과입니다. 키를 넣으면 같은 흐름이 실제 호출로 바뀝니다.'
            : `<strong>${esc(par.mode === 'DEBATE' ? '토론' : '병렬')} 실행 기록</strong> — ${esc(fmtDate(par.at))} · ${(par.results || []).length}명 응답`
        }</div></div>` : ''}
        <div class="page-actions">
          <button class="btn btn-sm btn-primary" type="button" data-action="par-run" data-task="${esc(task.id)}" data-step="${step.index}" data-mode="PARALLEL" ${running || !cands.length ? 'disabled' : ''}>∥ 병렬 실행</button>
          <button class="btn btn-sm" type="button" data-action="par-run" data-task="${esc(task.id)}" data-step="${step.index}" data-mode="DEBATE" ${running || !cands.length ? 'disabled' : ''}>💬 토론 실행</button>
          <button class="btn btn-sm btn-ghost" type="button" data-action="par-demo" data-task="${esc(task.id)}" data-step="${step.index}" data-mode="${esc(mode)}" ${running || !cands.length ? 'disabled' : ''}>🧪 모의 미리보기 (데모)</button>
        </div>
        ${running ? `<div class="notice"><span class="n-icon">⏳</span><div><strong>${esc(ui.parRun.mode === 'DEBATE' ? '토론' : '병렬')} 실행 중…</strong> ${esc(ui.parRun.phase || '')} · ${ui.parRun.done || 0}/${ui.parRun.total || 0} 응답</div></div>` : ''}
        ${results}
      </div>
    </div>`;
}

/* ── v1.7.0 · 비교(Compare) 모드 — 2~4명 동시 질의 · 나란히 비교 · 바로 채택 ── */

function cmpSelKey(task, step) {
  return `${task.id}:${step.index}`;
}

function compareSelection(task, step, cands) {
  const ids = cands.map((c) => c.member.id);
  const key = cmpSelKey(task, step);
  if (Array.isArray(ui.cmpSel[key])) return ui.cmpSel[key].filter((id) => ids.includes(id));
  const remembered = (step.compare && Array.isArray(step.compare.memberIds) ? step.compare.memberIds : []).filter((id) =>
    ids.includes(id),
  );
  const keyed = cands.filter((c) => c.hasKey).map((c) => c.member.id);
  const def = (remembered.length ? remembered : keyed).slice(0, W.COMPARE_LIMITS.max);
  ui.cmpSel[key] = def;
  return def;
}

const CMP_STATUS = { OK: 'OK', ERROR: '오류', NO_KEY: '키 없음' };

/** 비교 표에 찍는 숫자 — 응답에서 실제로 받은 값만 쓴다(없으면 —). */
function cmpMetrics(entry) {
  const chars = entry.chars || (entry.text ? String(entry.text).length : 0);
  return [
    entry.latencyMs ? `${(entry.latencyMs / 1000).toFixed(1)}s` : '—',
    chars ? `${chars.toLocaleString()}자` : '—',
    entry.outputTokens ? `out ${entry.outputTokens}` : '',
    entry.httpStatus ? `HTTP ${entry.httpStatus}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

function compareEntryHtml(entry, task, step, { running }) {
  const ok = entry.status === 'OK';
  const tone = ok ? 'ok' : entry.status === 'NO_KEY' ? 'skip' : 'fail';
  const applied = step.compare && step.compare.applied && step.compare.applied.memberId === entry.memberId;
  const prefixed = ok && hasSpeakerHead(entry.text, entry.name);
  return `<div class="par-col cmp-col ${ok ? '' : 'is-err'}" data-cmp-col="${esc(entry.memberId || '')}">
    <div class="par-head">
      <span class="par-name">${esc(entry.name || 'AI')}</span>
      <span class="badge badge-${tone}">${esc(CMP_STATUS[entry.status] || entry.status)}</span>
    </div>
    <div class="par-meta">${esc(entry.providerLabel || 'API')} · ${esc(entry.model || '모델 미지정')}</div>
    <div class="cmp-metrics" data-cmp-metrics>${esc(cmpMetrics(entry))}</div>
    ${
      ok
        ? `${prefixed ? '' : `<div class="speaker-prefix" data-speaker="${esc(entry.name || 'AI')}">[${esc(entry.name || 'AI')}]</div>`}<div class="par-text"${prefixed ? ' data-speaker-inline="1"' : ''}>${esc(clipText(entry.text, 1600))}</div>`
        : `<div class="par-text par-err">${esc(entry.message || '실제 오류 메시지 없음')}</div>`
    }
    ${entry.idempotencyKey ? `<div class="hint mono">Idempotency-Key ${esc(entry.idempotencyKey)}${entry.idempotencyHeaderSent ? ' · 헤더 전송' : ''}</div>` : ''}
    ${
      ok
        ? `<div class="page-actions">
             <button class="btn btn-sm ${applied ? 'btn-primary' : ''}" type="button" data-action="cmp-apply" data-task="${esc(task.id)}" data-step="${step.index}" data-member="${esc(entry.memberId)}">${applied ? '✓ 채택됨 — 다시 채택' : '이 답변 채택'}</button>
             <button class="btn btn-sm btn-ghost" type="button" data-action="cmp-copy" data-task="${esc(task.id)}" data-step="${step.index}" data-member="${esc(entry.memberId)}">답변 복사</button>
           </div>`
        : running
          ? `<span class="hint">응답 대기 중…</span>`
          : ''
    }
  </div>`;
}

/**
 * 비교 패널 — 같은 작업 카드를 2~4명에게 동시에 보내고(Promise.allSettled),
 * 응답·지연·길이·오류를 나란히 놓고 하나를 바로 채택한다.
 * 실패한 멤버는 그 자리에 실제 오류로 남기고, 다른 멤버 응답을 대신 채우지 않는다.
 */
function comparePanel(task, step) {
  const cands = LLM.parallelCandidates({ team: state.team, hasKey: LLM.getMemberKey });
  const sel = compareSelection(task, step, cands);
  const cmp = step.compare;
  const running = Boolean(ui.cmpRun && ui.cmpRun.taskId === task.id && ui.cmpRun.stepIndex === step.index);
  const problem = W.compareSelectionProblem(sel.length);
  const entries = (cmp && cmp.entries) || [];
  const okEntries = entries.filter((e) => e.status === 'OK');

  const memberRows = cands.length
    ? `<div class="par-members">${cands
        .map(
          (c) => `<label class="par-member ${c.hasKey ? '' : 'is-nokey'}">
            <input type="checkbox" data-cmp-member="1" data-task="${esc(task.id)}" data-step="${step.index}" data-member="${esc(
              c.member.id,
            )}" ${sel.includes(c.member.id) ? 'checked' : ''} ${c.hasKey ? '' : 'disabled'} />
            <span class="par-member-body">
              <span class="par-member-name">${esc(c.member.name)}</span>
              <span class="par-member-sub">${esc(c.provider ? c.provider.short : 'API')} · ${esc(
                LLM.resolveModel(c.member) || '모델 미지정',
              )}${c.free ? ' · 무료' : ''}</span>
            </span>
            <span class="badge badge-${c.hasKey ? 'ok' : 'skip'}">${c.hasKey ? '키 있음' : '키 없음'}</span>
          </label>`,
        )
        .join('')}</div>`
    : `<div class="empty small">API로 연결된 AI 멤버가 없습니다. <a href="#/team">AI 팀</a>에서 멤버를 추가하고 키를 넣으면 비교할 수 있습니다.</div>`;

  const fastest = okEntries.filter((e) => e.latencyMs).sort((a, b) => a.latencyMs - b.latencyMs)[0] || null;
  const longest = okEntries.slice().sort((a, b) => (b.chars || 0) - (a.chars || 0))[0] || null;
  const summary =
    entries.length && okEntries.length
      ? `<div class="cmp-summary" data-cmp-summary>
           <span>응답 <strong>${okEntries.length}/${entries.length}</strong>${entries.length - okEntries.length ? ` · 오류 ${entries.length - okEntries.length}` : ''}</span>
           ${fastest ? `<span>가장 빠름 <strong>${esc(fastest.name)}</strong> ${(fastest.latencyMs / 1000).toFixed(1)}s</span>` : ''}
           ${longest ? `<span>가장 긴 답변 <strong>${esc(longest.name)}</strong> ${(longest.chars || 0).toLocaleString()}자</span>` : ''}
           ${cmp && cmp.applied ? `<span>채택 <strong>${esc(cmp.applied.name)}</strong> · ${esc(fmtDate(cmp.applied.at))}</span>` : '<span>아직 채택한 답변이 없습니다</span>'}
         </div>`
      : '';

  return `
    <div class="card" id="compare-panel">
      <div class="card-head">
        <h2>비교(Compare) 모드 <span class="count">${sel.length}/${W.COMPARE_LIMITS.max}명 선택</span></h2>
        <span class="hint">같은 작업 카드 · 동시 질의 · 나란히 비교</span>
      </div>
      <div class="card-body stack" style="gap:10px">
        <div class="hint">키가 있는 API 멤버 <strong>${W.COMPARE_LIMITS.min}~${W.COMPARE_LIMITS.max}명</strong>을 고르면 같은 카드를 <strong>동시에</strong> 보내고, 응답을 지연·길이·오류와 함께 나란히 보여 줍니다. 한 멤버가 실패해도 나머지 응답은 그대로 남고, 마음에 드는 답변을 <strong>[이 답변 채택]</strong>으로 이 단계 결과에 바로 넣습니다.</div>
        ${memberRows}
        <div class="page-actions">
          <button class="btn btn-sm btn-primary" type="button" data-action="cmp-run" data-task="${esc(task.id)}" data-step="${step.index}" ${running || Boolean(problem) || !cands.length ? 'disabled' : ''}>⇄ 비교 실행 (${sel.length}명)</button>
          <span class="hint">${esc(problem || '준비됨 — 누르면 선택한 멤버에게 동시에 보냅니다.')}</span>
        </div>
        ${running ? `<div class="notice"><span class="n-icon">⏳</span><div><strong>비교 실행 중…</strong> ${ui.cmpRun.done || 0}/${ui.cmpRun.total || sel.length} 응답</div></div>` : ''}
        ${cmp && cmp.at && !running ? `<div class="hint">마지막 비교 ${esc(fmtDate(cmp.at))} · ${entries.length}명 · ${esc((cmp.mode || 'COMPARE').toString())}${cmp.partial ? ' · 일부 응답 없음(불확실)' : ''}</div>` : ''}
        ${entries.length ? `<div class="cmp-grid" data-cmp-grid>${entries.map((e) => compareEntryHtml(e, task, step, { running })).join('')}</div>${summary}` : ''}
      </div>
    </div>`;
}

/**
 * Idempotency-Key / 전송 확인 필요(uncertain) 안내 — 실행 중·보류 상태를 화면에 남긴다.
 * 타임아웃·네트워크 끊김은 “성공/실패”가 아니라 “전송 확인 필요”다.
 */
function idemNoticeHtml(task, step) {
  const idem = step.idem;
  if (!idem) return '';
  const keyLine = `<div class="hint mono">Idempotency-Key <span data-idem-key>${esc(idem.key)}</span> · ${esc(
    IDEM.headerLine(step),
  )}</div>`;
  if (idem.state === IDEM.IDEM_STATE.UNCERTAIN) {
    return `<div class="card idem-uncertain" id="idem-panel" data-idem-state="UNCERTAIN">
      <div class="card-head">
        <h2>전송 확인 필요 (uncertain)</h2>
        <span class="badge badge-work">자동 재전송 안 함</span>
      </div>
      <div class="card-body stack" style="gap:8px">
        <div class="notice warn"><span class="n-icon">⚠️</span><div><strong>${esc(idem.providerLabel || 'API')} 응답을 받지 못했습니다 (${esc(
          idem.code || 'NETWORK',
        )}).</strong> 요청이 상대에 도착했는지 알 수 없어 결과를 쓰지 않고 보류했습니다. 중복 실행을 피하려고 같은 요청을 자동으로 다시 보내지 않았습니다.</div></div>
        ${keyLine}
        <div class="hint">${esc(idem.message || '')}</div>
        <ol class="idem-guide">${IDEM.UNCERTAIN_GUIDE.map((g) => `<li>${esc(g)}</li>`).join('')}</ol>
        <div class="page-actions">
          <button class="btn btn-sm btn-primary" type="button" data-action="idem-retry" data-task="${esc(task.id)}" data-step="${step.index}">같은 키로 재시도</button>
          <button class="btn btn-sm" type="button" data-action="idem-paste" data-task="${esc(task.id)}" data-step="${step.index}">결과 붙여넣기</button>
          <button class="btn btn-sm btn-ghost" type="button" data-action="idem-absent" data-task="${esc(task.id)}" data-step="${step.index}">전송 안 됨으로 표시</button>
        </div>
        <span class="hint">재시도는 <strong>같은 키</strong>를 다시 씁니다. Idempotency-Key를 지원하지 않는 서버는 같은 요청을 한 번 더 실행할 수 있습니다.</span>
      </div>
    </div>`;
  }
  if (IDEM.isSending(step)) {
    return `<div class="notice" data-idem-state="SENDING"><span class="n-icon">📨</span><div><strong>전송 중</strong> — 이 요청의 Idempotency-Key <span class="mono">${esc(
      idem.key,
    )}</span> 로 보냈습니다. 끝날 때까지 같은 요청을 다시 보낼 수 없습니다.</div></div>`;
  }
  if (IDEM.isStaleSending(step)) {
    return `<div class="notice warn" data-idem-state="STALE"><span class="n-icon">⌛</span><div><strong>전송 중 상태가 남아 있습니다</strong> — 새로고침·탭 종료로 응답을 받지 못한 것 같습니다(
      ${esc(fmtDate(idem.at))}, Idempotency-Key <span class="mono">${esc(idem.key)}</span>). 전송 여부를 확인한 뒤 보류 상태로 넘기세요. <button class="btn btn-sm btn-ghost" type="button" data-action="idem-mark-uncertain" data-task="${esc(
        task.id,
      )}" data-step="${step.index}">전송 확인 필요로 표시</button></div></div>`;
  }
  if (idem.state === IDEM.IDEM_STATE.ABSENT) {
    return `<div class="hint" data-idem-state="ABSENT">Idempotency-Key <span class="mono">${esc(idem.key)}</span> · 전송 안 됨을 확인해 보류를 해제했습니다${idem.absentNote ? ` (${esc(idem.absentNote)})` : ''}.</div>`;
  }
  return `<div class="hint" data-idem-state="${esc(idem.state)}">Idempotency-Key <span class="mono">${esc(idem.key)}</span> · ${esc(
    (IDEM.IDEM_LABEL[idem.state] || {}).label || idem.state,
  )}${idem.attempts > 1 ? ` · ${idem.attempts}회차` : ''}</div>`;
}

/**
 * 로컬 브리지 단계 안내 — 모델 ID가 비었는지, 이 페이지에서 호출이 막힐 수 있는지
 * 를 사실대로 적는다. 우회 코드는 넣지 않는다.
 */
function localBridgeStepNotice(member, prov) {
  const risk = LLM.localBridgeRisk();
  const noModel = !String(LLM.resolveModel(member) || '').trim();
  return `<div class="notice ${risk.level === 'ok' ? '' : 'warn'}" id="local-bridge-notice">
    <span class="n-icon">${risk.level === 'ok' ? '🧩' : '🔌'}</span>
    <div>
      <strong>${esc(prov.label)}</strong> — ${esc(risk.title)}
      <div class="hint">${esc(risk.detail)}</div>
      ${noModel ? `<div class="notice err" style="margin-top:6px"><span class="n-icon">!</span><div><strong>모델 ID가 비어 있습니다.</strong> 브리지가 지원하는 모델 ID를 <a href="#/settings">설정 → 멤버 모델</a>에 넣기 전에는 호출하지 않습니다(추측한 모델명을 대신 보내지 않음).</div></div>` : ''}
      <ul class="hint idem-guide" style="margin:6px 0 0">${risk.options.map((o) => `<li>${esc(o)}</li>`).join('')}</ul>
    </div>
  </div>`;
}

/* ── v1.8.0 (Phase 3) · 작업 상세 카드: 12상태 · 승인 · 락 · 로그 ────── */

function phaseCard(task) {
  const current = task.phase || deriveTaskPhase(task);
  const meta = taskPhaseMeta(current);
  const history = Array.isArray(task.phaseHistory) ? task.phaseHistory.slice(-5).reverse() : [];
  const options = TASK_PHASES.map((p) => {
    const allowed = W.canTransition(current, p.key);
    return `<option value="${esc(p.key)}" ${p.key === current ? 'selected' : ''} ${allowed ? '' : 'disabled'}>${p.n}. ${esc(p.name)} (${esc(p.key)})${allowed ? '' : ' — 전이 불가'}</option>`;
  }).join('');
  return `
    <div class="card" id="phase-card">
      <div class="card-head">
        <h2>단계 상태 (12상태)</h2>
        ${badgePhase(current)}
      </div>
      <div class="card-body stack" style="gap:8px">
        <div class="phase-steps">
          ${TASK_PHASES.map((p) => {
            const isNow = p.key === current;
            const passed = meta && p.n < meta.n;
            return `<span class="phase-step ${isNow ? 'is-now' : passed ? 'is-past' : ''}" title="${esc(`${p.key} — ${p.hint}`)}"><b>${p.n}</b>${esc(p.name)}</span>`;
          }).join('')}
        </div>
        <div class="hint">${esc(meta ? meta.hint : '단계 상태가 지정되지 않았습니다.')} · 기존 TASK_STATUS(${esc(task.status)})는 그대로 유지됩니다.</div>
        <div class="rev-form">
          <select class="select" data-change="phase-select" data-input="phase-select" data-task="${esc(task.id)}" aria-label="단계 상태 선택">${options}</select>
          <button class="btn btn-sm btn-primary" type="button" data-action="phase-set" data-task="${esc(task.id)}">적용</button>
          <button class="btn btn-sm btn-ghost" type="button" data-action="phase-sync" data-task="${esc(task.id)}">기록에서 다시 계산</button>
        </div>
        <span class="hint">직접 바꾸면 허용된 전이만 적용되고(아닌 것은 거부), 단계·승인·GitHub 기록이 바뀌면 자동으로 다시 계산됩니다. 모든 변경은 활동 로그에 남습니다.</span>
        ${
          history.length
            ? `<div class="rev-history">${history
                .map(
                  (h) => `<div class="rev-item"><span class="badge badge-${
                    taskPhaseTone(h.to) === 'idle' ? 'skip' : taskPhaseTone(h.to)
                  }">${esc(taskPhaseLabel(h.to))}</span> ${esc(fmtDate(h.at))} <span class="muted small">${esc(h.source || 'MANUAL')}${h.from ? ` · ${esc(taskPhaseLabel(h.from))} →` : ''}${h.note ? ` · ${esc(h.note)}` : ''}</span></div>`,
                )
                .join('')}</div>`
            : ''
        }
      </div>
    </div>`;
}

function approvalsCard(task) {
  const totals = W.approvalTotals(state, task);
  const list = W.approvalHistory(state, task, 10);
  return `
    <div class="card" id="approvals-card">
      <div class="card-head">
        <h2>승인 이력</h2>
        <span class="count">승인 ${totals.APPROVED} · 거절 ${totals.REJECTED} · 대기 ${totals.PENDING}</span>
      </div>
      <div class="card-body stack" style="gap:8px">
        ${
          list.length
            ? `<div class="data-list">${list
                .map((a) => {
                  const tone = a.status === APPROVAL_STATUS.APPROVED ? 'ok' : a.status === APPROVAL_STATUS.REJECTED ? 'fail' : 'work';
                  return `<div class="data-row" data-approval="${esc(a.id)}">
                    <div class="dr-main">
                      <div class="dr-title">${esc(approvalKindLabel(a.kind))} <span class="badge badge-${tone}">${esc(approvalStatusLabel(a.status))}</span></div>
                      <div class="dr-sub">${esc(a.summary || '—')}${a.target ? `<br /><span class="mono">${esc(a.target)}</span>` : ''}</div>
                      <div class="dr-sub"><span>요청 ${esc(fmtDate(a.requestedAt))}</span><span>·</span><span>${a.decidedAt ? `결정 ${esc(fmtDate(a.decidedAt))} (${esc(a.decidedBy || 'user')})` : '결정 대기'}</span>${a.note ? `<span>·</span><span>${esc(a.note)}</span>` : ''}</div>
                    </div>
                  </div>`;
                })
                .join('')}</div>`
            : `<div class="empty small">아직 승인 기록이 없습니다. 커밋·PR·작업 삭제·단계 건너뛰기 확인 모달을 거치면 여기에 남습니다.</div>`
        }
        <div class="hint">승인 기록은 “결정을 남기는” 기능입니다 — 승인해도 실행을 되돌릴 수 없고, 자동 merge는 하지 않습니다.</div>
      </div>
    </div>`;
}

function locksCard(task) {
  const files = (task.scopeFiles || []).filter(Boolean);
  const held = locksHeld(task);
  const conflicts = LOCKS.taskLockConflicts(state, task);
  const ttl = ui.lockTtl || LOCKS.LOCK_TTL_MS;
  const rows = files.map((raw) => {
    const path = LOCKS.normalizeLockPath(raw);
    const lock = LOCKS.lockOf(state, task.projectId, path);
    const mine = Boolean(lock && lock.taskId === task.id);
    const other = Boolean(lock && lock.taskId !== task.id);
    return `<div class="data-row">
      <div class="dr-main">
        <div class="dr-title mono">${esc(path)}</div>
        <div class="dr-sub">${
          mine
            ? `이 작업이 락 중 · 만료까지 ${esc(LOCKS.formatLockRemaining(lock))}${lock.stepIndex ? ` · ${esc(String(lock.stepIndex))}단계` : ''}`
            : other
              ? `작업 ${esc(lock.taskId)} 락 중 · 만료까지 ${esc(LOCKS.formatLockRemaining(lock))}`
              : '락 없음'
        }</div>
      </div>
      ${
        other
          ? `<button class="btn btn-sm btn-danger" type="button" data-action="lock-force-one" data-task="${esc(task.id)}" data-path="${esc(path)}">강제로 가져오기</button>`
          : mine
            ? `<span class="badge badge-ok">LOCK</span>`
            : `<span class="badge badge-skip">FREE</span>`
      }
    </div>`;
  });
  return `
    <div class="card" id="locks-card">
      <div class="card-head">
        <h2>파일 락 <span class="count">${held.length}개 잡음</span></h2>
        <span class="badge badge-idle" title="${esc(LOCKS.LOCK_SCOPE_NOTE)}">${esc(LOCKS.LOCK_SCOPE_LABEL)}</span>
      </div>
      <div class="card-body stack" style="gap:8px">
        <div class="notice"><span class="n-icon">🔒</span><div><strong>${esc(LOCKS.LOCK_SCOPE_LABEL)}</strong> — ${esc(LOCKS.LOCK_SCOPE_NOTE)} 만료(TTL)가 지나면 자동으로 풀립니다.</div></div>
        ${files.length ? `<div class="data-list">${rows.join('')}</div>` : '<div class="empty small">이 작업에는 수정 범위(scopeFiles)가 없습니다.</div>'}
        ${conflicts.length ? `<div class="notice warn"><span class="n-icon">!</span><div>다른 작업이 쥐고 있는 파일 ${conflicts.length}개 — 단계를 시작해도 빼앗지 않고, 워크플로에서 그 파일은 읽기만 됩니다.</div></div>` : ''}
        <div class="rev-form">
          <select class="select" data-change="lock-ttl" aria-label="락 만료 시간">${LOCKS.LOCK_TTL_OPTIONS.map(
            (o) => `<option value="${o.ms}" ${o.ms === ttl ? 'selected' : ''}>TTL ${esc(o.label)}</option>`,
          ).join('')}</select>
          <button class="btn btn-sm" type="button" data-action="lock-acquire" data-task="${esc(task.id)}">범위 파일 락 걸기</button>
          <button class="btn btn-sm btn-ghost" type="button" data-action="lock-release" data-task="${esc(task.id)}" ${held.length ? '' : 'disabled'}>이 작업 락 해제</button>
          <button class="btn btn-sm btn-ghost" type="button" data-action="lock-clear-expired">만료 정리</button>
        </div>
        <span class="hint">단계가 작업 중(WORKING)이 되면 이 범위 파일에 자동으로 락이 걸리고, 단계가 끝나거나 작업을 삭제하면 풀립니다.</span>
      </div>
    </div>`;
}

function taskLogCard(task) {
  const md = W.taskLogMarkdown(task, state, { author: notionWriter() });
  const approvals = W.approvalHistory(state, task, 200).length;
  const acts = state.activity.filter((a) => a.taskId === task.id).length;
  return `
    <div class="card" id="task-log-card">
      <div class="card-head"><h2>작업 로그 내보내기</h2><span class="count">${md.length.toLocaleString()}자</span></div>
      <div class="card-body stack" style="gap:8px">
        <div class="hint">상태·12단계·각 단계 상태·승인 이력·활동 타임라인·QA 이슈를 Markdown 한 파일로 만듭니다(활동 ${acts}건 · 승인 ${approvals}건 포함).</div>
        <div class="page-actions">
          <button class="btn btn-sm btn-primary" type="button" data-action="task-log-md" data-task="${esc(task.id)}">Markdown 파일 저장</button>
          <button class="btn btn-sm" type="button" data-action="task-log-copy" data-task="${esc(task.id)}">클립보드로 복사</button>
          <button class="btn btn-sm btn-ghost" type="button" data-action="open-meeting" data-task="${esc(task.id)}">💬 회의실 안건 초안</button>
        </div>
        <span class="hint">파일 이름: <span class="mono">${esc(W.taskLogFileName(task))}</span> · 이 브라우저에서만 만들어지며 어디에도 자동 업로드하지 않습니다.</span>
      </div>
    </div>`;
}

/* ── v1.11.0 (Phase 9·10·11) · 검수·테스트 실행기 · 예상 비용 · 통합 오케스트레이션 ── */

function reviewCandidates(p) {
  const rows = [];
  (state.team || []).forEach((m) => {
    if (!m || m.id === 'github') return;
    const api = LLM.isApiMember(m);
    if (m.connectionType !== 'API' && !api) return;
    const guard = REVIEW.reviewGuard(state, m, p ? p.id : '');
    const hasKey = Boolean(LLM.getMemberKey(m.id));
    let reason = '';
    if (!api) reason = 'API 호출 대상 아님(릴레이 필요 또는 미지원)';
    else if (!guard.ok) reason = guard.message;
    else if (!hasKey) reason = `${LLM.providerLabel(m)} API 키 없음`;
    rows.push({ member: m, api, hasKey, guard, eligible: api && guard.ok && hasKey, reason });
  });
  return rows;
}

function reviewSelected(p, task) {
  const cands = reviewCandidates(p);
  const eligible = cands.filter((c) => c.eligible);
  if (!cands.length) return { cands, row: null, eligible };
  const saved = task && ui.reviewSel[task.id];
  if (saved) {
    // 사용자가 고른 멤버가 막힌 멤버(canReview 없음·키 없음)여도 그대로 선택해 이유를 보여 준다.
    const hit = cands.find((c) => c.member.id === saved);
    if (hit) return { cands, row: hit, eligible };
  }
  const reviewStep = task ? (task.steps || []).find((s) => s && ['review', 'qa', 'test'].includes(s.key)) : null;
  if (reviewStep) {
    const hit = eligible.find((c) => c.member.id === reviewStep.role);
    if (hit) return { cands, row: hit, eligible };
  }
  return { cands, row: eligible[0] || cands[0], eligible };
}

/** 검수 프롬프트에 넣을 현재 워크플로 Diff 문맥(있으면). */
function reviewPromptContext(task, wf = null) {
  const use = wf && task && wf.fromTask === task.id ? wf : null;
  let file = '';
  let original = '';
  let draft = '';
  let diffText = '';
  if (use && use.file) {
    file = use.file;
    original = use.original || '';
    draft = use.draft || '';
    if (original !== draft) {
      try {
        diffText = D.toUnifiedText(D.diffLines(original, draft), { path: file });
      } catch (err) {
        diffText = '';
      }
    }
  }
  return { file, original, draft, diffText };
}

function reviewCard(task, opts = {}) {
  const scope = opts.scope === 'wf' ? 'wf' : 'task';
  const cardId = scope === 'wf' ? 'wf-review-card' : 'review-card';
  const p = projectById(state, task.projectId);
  const r = REVIEW.reviewEnsure(task);
  const items = REVIEW.reviewChecklistState(task);
  const totals = REVIEW.reviewTotals(task);
  const verdict = r.verdict || '';
  const verdictBadge = verdict
    ? `<span class="badge badge-${verdict === REVIEW.REVIEW_VERDICT.PASSED ? 'ok' : 'fail'}" data-review-verdict="${esc(verdict)}">${esc(verdict)}</span>`
    : `<span class="badge badge-skip" data-review-verdict="">미판정</span>`;
  const sel = reviewSelected(p, task);
  const selRow = sel.row || sel.fallback || null;
  const selMember = selRow ? selRow.member : null;
  const running = Boolean(ui.reviewRun && ui.reviewRun.taskId === task.id);
  const blocked = sel.cands.filter((c) => !c.eligible);
  const blockedNote = blocked.length
    ? `<div class="hint wf-ai-blocked" data-review-blocked>${blocked
        .slice(0, 5)
        .map((c) => `${esc(c.member.name)} — ${esc(c.reason || '사용 불가')}`)
        .join(' · ')}${blocked.length > 5 ? ` 外 ${blocked.length - 5}명` : ''}</div>`
    : '';
  const options = sel.cands.length
    ? sel.cands
        .map(
          (c) =>
            `<option value="${esc(c.member.id)}" ${selMember && selMember.id === c.member.id ? 'selected' : ''}>${esc(c.member.name)} · ${esc(
              LLM.providerLabel(c.member),
            )}${LLM.resolveModel(c.member) ? ` · ${esc(LLM.resolveModel(c.member))}` : ''}${c.eligible ? '' : ` — ${esc(c.reason || '사용 불가')}`}</option>`,
        )
        .join('')
    : '<option value="">API 멤버 없음</option>';

  // 실행 전 예상 비용 미리보기(로컬 추정치)
  let estHtml = '';
  if (selMember) {
    const ctx = reviewPromptContext(task, opts.wf || (scope === 'wf' ? ui.wf : null));
    const prompt = REVIEW.buildReviewPrompt({ task, project: p, state, member: selMember, ...ctx });
    const prov = LLM.providerOf(selMember);
    const est = COST.estimateCallCost({
      providerId: prov ? prov.id : '',
      model: LLM.resolveModel(selMember),
      provider: prov,
      promptText: prompt,
      maxTokens: LLM.MAX_TOKENS,
    });
    estHtml = `<div class="hint" data-review-cost>예상 비용 ${esc(COST.formatUsd(est.costUsd))} (${esc(est.kindLabel)}) · 토큰 in ${COST.formatTokens(est.inputTokens)} / out ${COST.formatTokens(est.outputTokens)} · 로컬 추정치</div>`;
  }

  const ai = r.ai || null;
  let aiStatus = '';
  if (ai && ai.status === 'running') {
    aiStatus = `<div class="notice" data-review-ai-status="running"><span class="n-icon">⏳</span><div><strong>${esc(ai.memberName || 'AI')}에게 AI 검수를 요청했습니다…</strong> 응답이 오면 [검수 결과]로 정리해 보여 줍니다.${
      ai.idemKey ? `<div class="hint mono">Idempotency-Key ${esc(ai.idemKey)}</div>` : ''
    }</div></div>`;
  } else if (ai && ai.status === 'error') {
    aiStatus = `<div class="notice err" data-review-ai-status="error"><span class="n-icon">✕</span><div><strong>AI 검수 요청이 실패했습니다${ai.code ? ` (${esc(ai.code)})` : ''}</strong><div>${esc(ai.error || '알 수 없는 오류')}</div><div class="hint">가짜 판정은 만들지 않았습니다. 키·검수 권한(canReview)·담당 프로젝트를 확인한 뒤 다시 요청하세요.</div></div></div>`;
  } else if (ai && ai.status === 'done') {
    const parsed = ai.parsed || REVIEW.parseReviewResult(ai.raw || '');
    const metaRow = `<div class="tag-row" data-review-ai-meta><span class="badge badge-api">${esc(ai.providerLabel || 'API')}${ai.model ? ` · ${esc(ai.model)}` : ''}</span>${
      ai.latencyMs ? `<span class="tag">${(ai.latencyMs / 1000).toFixed(1)}s</span>` : ''
    }${ai.usage && ai.usage.outputTokens ? `<span class="tag">out ${esc(String(ai.usage.outputTokens))} tokens</span>` : ''}${
      ai.idemKey ? `<span class="tag mono">Idempotency-Key ${esc(ai.idemKey)}</span>` : ''
    }</div>`;
    const rawBlock = `<details class="cwr-raw"><summary>응답 원문 보기 (${(ai.raw || '').length.toLocaleString()}자)</summary><pre class="cwr-code">${esc(clipText(ai.raw || '', 14000))}</pre></details>`;
    if (!parsed.structured) {
      aiStatus = `<div class="code-work-result" data-review-ai-result="0" data-review-ai-status="done">${metaRow}<div class="notice warn"><span class="n-icon">⚠️</span><div><strong>응답이 [검수 결과] 표준 템플릿 형식과 다릅니다.</strong> 판정을 자동 적용하지 않았으니 원문을 확인하세요.</div></div>${rawBlock}</div>`;
    } else {
      const checkRows = REVIEW.REVIEW_CHECKLIST.map((item, i) => {
        const c = (parsed.checks || {})[item.key];
        const st = c ? c.status : 'UNKNOWN';
        const tone = st === 'PASS' ? 'ok' : st === 'FAIL' ? 'fail' : 'skip';
        return `<div class="data-row" data-review-ai-check="${esc(item.key)}"><div class="dr-main"><div class="dr-title">${i + 1}) ${esc(item.label)} <span class="badge badge-${tone}">${esc(st)}</span></div><div class="dr-sub">${esc((c && c.note) || '—')}</div></div></div>`;
      }).join('');
      const vTone = parsed.verdict === REVIEW.REVIEW_VERDICT.PASSED ? 'ok' : parsed.verdict === REVIEW.REVIEW_VERDICT.FAILED ? 'fail' : 'work';
      aiStatus = `<div class="code-work-result" data-review-ai-result="1" data-review-ai-status="done">
          <div class="cwr-head"><span class="badge badge-ok">[검수 결과]</span><span class="badge badge-${vTone}" data-review-ai-verdict>${esc(parsed.verdict || '판정 없음')}</span></div>
          ${metaRow}
          <div class="data-list">${checkRows}</div>
          ${parsed.summary ? `<div class="hint">${esc(parsed.summary)}</div>` : ''}
          ${rawBlock}
        </div>`;
    }
  }

  const checklistHtml = items
    .map(
      (item) => `<div class="review-item" data-review-item="${esc(item.key)}" data-status="${esc(item.status)}">
        <div class="review-item-main"><strong>${esc(item.label)}</strong><span class="hint">${esc(item.hint)}</span></div>
        <div class="chip-row">
          ${['PASS', 'FAIL', 'PENDING']
            .map(
              (st) => `<button class="chip ${item.status === st ? 'is-on' : ''}" type="button" data-action="review-item" data-task="${esc(task.id)}" data-key="${esc(item.key)}" data-status="${st}">${st === 'PENDING' ? '미확인' : st}</button>`,
            )
            .join('')}
        </div>
      </div>`,
    )
    .join('');

  const testsHtml = r.tests.length
    ? `<div class="data-list">${r.tests
        .slice()
        .reverse()
        .map((t) => {
          const tone = t.status === 'PASS' ? 'ok' : t.status === 'FAIL' ? 'fail' : 'skip';
          return `<div class="data-row" data-review-test="${esc(t.id)}">
            <div class="dr-main">
              <div class="dr-title"><span class="badge badge-${tone}">${esc(t.status)}</span> <span class="mono">${esc(t.command || '(명령 없음)')}</span></div>
              ${t.result ? `<pre class="review-test-result">${esc(clipText(t.result, 1200))}</pre>` : ''}
              <div class="dr-sub"><span>${esc(fmtDate(t.at))}</span><span>·</span><span>${esc(t.by || 'user')}</span>${t.note ? `<span>·</span><span>${esc(t.note)}</span>` : ''}</div>
            </div>
            <button class="btn btn-sm btn-ghost" type="button" data-action="review-test-remove" data-task="${esc(task.id)}" data-test="${esc(t.id)}">삭제</button>
          </div>`;
        })
        .join('')}</div>`
    : `<div class="empty small">테스트 실행 명령·결과 스냅샷이 아직 없습니다.</div>`;

  const historyHtml = r.history.length
    ? `<div class="rev-history" data-review-history>${r.history
        .slice(-4)
        .reverse()
        .map(
          (h) => `<div class="rev-item"><span class="badge badge-${h.verdict === REVIEW.REVIEW_VERDICT.PASSED ? 'ok' : 'fail'}">${esc(h.verdict)}</span> ${esc(fmtDate(h.at))} <span class="muted small">${esc(h.by || h.actor || 'user')}${h.source === 'AI_REVIEW' ? ' · AI' : ''}${h.note ? ` · ${esc(h.note)}` : ''}</span></div>`,
        )
        .join('')}</div>`
    : '';

  const reworkVisible = verdict === REVIEW.REVIEW_VERDICT.FAILED || task.phase === TASK_PHASE.NEEDS_FIX || (r.history.length && r.history[r.history.length - 1].verdict === REVIEW.REVIEW_VERDICT.FAILED);
  const scopeHint = scope === 'wf' ? '현재 파일·Diff 문맥을 함께 보냅니다.' : '';
  const aiDisabled = running || !sel.cands.length;
  const selGuard = selMember ? REVIEW.reviewGuard(state, selMember, p ? p.id : '') : null;

  return `
    <div class="card review-card" id="${cardId}" data-review-scope="${scope}">
      <div class="card-head">
        <h2>검수·테스트 실행기 <span class="count">Phase 9</span></h2>
        <span class="tag-row">${verdictBadge}<span class="badge badge-idle">PASS ${totals.PASS} · FAIL ${totals.FAIL} · 미확인 ${totals.PENDING}</span></span>
      </div>
      <div class="card-body stack" style="gap:10px">
        <div class="hint">체크리스트(기능·보안·테스트·회귀·scopeFiles 준수)와 판정을 <span class="mono">task.review</span>에 기록합니다. <strong>review_failed</strong>는 단계 상태를 <strong>수정 필요(NEEDS_FIX)</strong>로 되돌리고 재수정 루프로 이어집니다.</div>
        <div class="review-checklist" data-review-checklist>${checklistHtml}</div>
        <div class="field">
          <label for="${cardId}-note">검수 메모</label>
          <input id="${cardId}-note" class="input" data-input="review-note" data-task="${esc(task.id)}" value="${esc(r.note || '')}" placeholder="통과/실패 이유, 남은 위험 한 줄" autocomplete="off" />
        </div>
        <div class="page-actions">
          <button class="btn btn-sm btn-primary" type="button" data-action="review-verdict" data-task="${esc(task.id)}" data-verdict="review_passed">review_passed — 통과</button>
          <button class="btn btn-sm btn-danger" type="button" data-action="review-verdict" data-task="${esc(task.id)}" data-verdict="review_failed">review_failed — 실패</button>
          ${reworkVisible ? `<button class="btn btn-sm" type="button" data-action="review-rework" data-task="${esc(task.id)}">↺ 재수정 루프 시작 (IN_PROGRESS)</button>` : ''}
          <span class="hint">${scopeHint} 판정은 기록이며 승인·커밋·자동 merge를 대신하지 않습니다.</span>
        </div>
        ${historyHtml}

        <div class="section-title">테스트 실행 명령 · 결과 스냅샷 <span class="count">${r.tests.length}개</span></div>
        ${testsHtml}
        <div class="review-test-form">
          <input class="input mono" data-input="review-test-command" data-task="${esc(task.id)}" placeholder="예: python3 tests/verify.py" autocomplete="off" />
          <select class="select" data-input="review-test-status" data-task="${esc(task.id)}" aria-label="테스트 결과">
            <option value="UNKNOWN">결과 미확인</option>
            <option value="PASS">PASS</option>
            <option value="FAIL">FAIL</option>
          </select>
          <textarea class="textarea" data-input="review-test-result" data-task="${esc(task.id)}" placeholder="실행 결과 요약(실제 출력만)"></textarea>
          <button class="btn btn-sm" type="button" data-action="review-test-add" data-task="${esc(task.id)}">테스트 스냅샷 추가</button>
        </div>

        <div class="section-title">AI 자동 검수 <span class="count">canReview · 담당 프로젝트</span></div>
        <div class="wf-ai-controls">
          <label class="wf-ai-field"><span class="label">검수 AI</span>
            <select class="select" data-change="review-ai-member" data-task="${esc(task.id)}" aria-label="검수 AI" ${sel.cands.length ? '' : 'disabled'}>${options}</select>
          </label>
        </div>
        ${selMember && selGuard ? `<div class="wf-ai-member-meta"><span class="hint">${esc(selMember.name)} · 담당 프로젝트: ${esc(memberProjectLabel(selMember))}</span> ${memberPermissionsHtml(selMember)}${selGuard.ok ? '' : `<div class="hint wf-warn">${esc(selGuard.message)}</div>`}</div>` : ''}
        ${blockedNote}
        ${estHtml}
        <div class="page-actions">
          <button class="btn btn-sm btn-primary" type="button" data-action="review-ai-run" data-task="${esc(task.id)}" data-scope="${scope}" ${aiDisabled ? 'disabled' : ''}>${running ? '검수 중…' : '🔎 AI 자동 검수 요청'}</button>
          <span class="hint">${running ? '응답 대기 중…' : !sel.cands.length ? 'API 키·검수 권한(canReview)·담당 프로젝트를 확인하세요.' : '키가 없거나 권한이 없으면 가짜 판정 없이 실제 오류만 표시합니다.'}</span>
        </div>
        ${aiStatus}
      </div>
    </div>`;
}

function costBreakdownHtml(totals) {
  const kinds = [
    ['free', '무료 티어'],
    ['subscription', '구독/수동'],
    ['api', 'API 키(유료)'],
    ['local', '로컬 브리지'],
    ['unknown', '단가 미등록'],
  ];
  return `<div class="tag-row" data-cost-breakdown>${kinds
    .map(([k, label]) => {
      const row = totals.byKind[k] || { count: 0, usd: 0 };
      if (!row.count) return '';
      return `<span class="tag" data-cost-kind="${k}">${esc(label)} ${row.count}회${k === 'api' ? ` · ${esc(COST.formatUsd(row.usd))}` : ''}</span>`;
    })
    .join('')}${totals.unknownCalls ? `<span class="tag">단가 미등록 ${totals.unknownCalls}회 — 확인 필요</span>` : ''}</div>`;
}

function costCard(task) {
  const taskTotals = COST.costTotals(state, { taskId: task.id });
  const sessionTotals = COST.costTotals(state, { since: ui.sessionStartedAt });
  const allTotals = COST.costTotals(state);
  const warnUsd = COST.budgetWarnUsd(state);
  const records = COST.costRoot(state)
    .records.filter((r) => r && r.taskId === task.id)
    .slice(-5)
    .reverse();
  const sessionOver = warnUsd > 0 && sessionTotals.usd >= warnUsd;
  return `
    <div class="card" id="cost-card">
      <div class="card-head">
        <h2>예상 비용 <span class="count">Phase 10</span></h2>
        <span class="badge badge-idle" title="${esc(COST.NOTICE)}">로컬 추정치</span>
      </div>
      <div class="card-body stack" style="gap:8px">
        <div class="cost-totals">
          <div class="cost-total" data-cost-task-total="${esc(COST.formatUsd(taskTotals.usd))}"><span>이 작업 누적</span><strong>${esc(COST.formatUsd(taskTotals.usd))}</strong><small>${taskTotals.count}회${taskTotals.unknownCalls ? ` · 미등록 ${taskTotals.unknownCalls}회` : ''}</small></div>
          <div class="cost-total" data-cost-session-total="${esc(COST.formatUsd(sessionTotals.usd))}"><span>세션 누적</span><strong>${esc(COST.formatUsd(sessionTotals.usd))}</strong><small>이 탭을 연 뒤 ${sessionTotals.count}회</small></div>
          <div class="cost-total"><span>전체 기록</span><strong>${esc(COST.formatUsd(allTotals.usd))}</strong><small>${allTotals.count}회</small></div>
        </div>
        ${costBreakdownHtml(taskTotals)}
        <div class="hint">예산 상한(경고) <strong>${warnUsd > 0 ? esc(COST.formatUsd(warnUsd)) : '비활성'}</strong> — <a href="#/settings">설정</a>에서 바꿉니다.${sessionOver ? ' <span class="badge badge-work">세션 누적이 상한 이상</span>' : ''}</div>
        ${sessionOver ? `<div class="notice warn"><span class="n-icon">💸</span><div>세션 누적 예상 비용이 경고 상한을 넘었습니다 — 다음 API 실행 전에 확인 모달이 열립니다.</div></div>` : ''}
        ${
          records.length
            ? `<div class="data-list">${records
                .map(
                  (r) => `<div class="data-row" data-cost-record="${esc(r.id)}">
                    <div class="dr-main">
                      <div class="dr-title">${esc(r.source === 'step' ? `${r.stepIndex ? `${r.stepIndex}단계 ` : ''}단계 API${r.stepIndex ? '' : ''}` : r.source === 'review' ? 'AI 검수' : r.source === 'codeedit' ? '코드 수정 요청' : r.source)} <span class="badge badge-${r.kind === 'api' ? 'api' : r.kind === 'unknown' ? 'work' : 'skip'}">${esc(r.kindLabel || r.kind)}</span></div>
                      <div class="dr-sub">${esc(r.memberName || r.memberId || 'AI')} · ${esc(r.model || '')} · in ${esc(String(r.inputTokens || 0))} / out ${esc(String(r.outputTokens || 0))} tokens · <strong>${esc(COST.formatUsd(r.costUsd))}</strong></div>
                      <div class="dr-sub"><span>${esc(fmtDate(r.at))}</span></div>
                    </div>
                  </div>`,
                )
                .join('')}</div>`
            : '<div class="empty small">이 작업의 API 실행 기록이 아직 없습니다.</div>'
        }
        <div class="hint">${esc(COST.COST_NOTICE)} ${esc(COST.COST_BASIS_NOTE)}</div>
      </div>
    </div>`;
}

/** 단계 카드 안의 실행 전 예상 비용 미리보기. */
function stepCostPreview(task, step, member) {
  const prov = LLM.providerOf(member);
  const card = W.buildTaskCard(task, step, state);
  const est = COST.estimateCallCost({
    providerId: prov ? prov.id : '',
    model: LLM.resolveModel(member),
    provider: prov,
    promptText: card,
    maxTokens: LLM.MAX_TOKENS,
  });
  const check = COST.budgetCheck(state, est, { since: ui.sessionStartedAt });
  return `<div class="hint cost-preview" data-cost-preview="${esc(COST.formatUsd(est.costUsd))}">실행 전 예상 — 토큰 in ${COST.formatTokens(est.inputTokens)} / out ${COST.formatTokens(
    est.outputTokens,
  )} · 예상 비용 <strong>${esc(COST.formatUsd(est.costUsd))}</strong> (${esc(est.kindLabel)}) · 로컬 추정치${
    check.enabled ? ` · 세션 누적 ${esc(COST.formatUsd(check.soFarUsd))} / 상한 ${esc(COST.formatUsd(check.warnUsd))}` : ' · 예산 경고 꺼짐'
  }${check.exceeded ? ' <span class="badge badge-work">상한 초과 — 확인 모달</span>' : ''}</div>`;
}

function orchOpts() {
  return {
    isApiMember: (m) => Boolean(m && LLM.isApiMember(m)),
    hasKey: (id) => Boolean(LLM.getMemberKey(id)),
  };
}

function orchStateFor(task) {
  const wf = ui.wf && ui.wf.fromTask === task.id ? ui.wf : null;
  return ORCH.orchestrationState({ task, state, wf, opts: orchOpts() });
}

function orchStageClass(status) {
  if (status === 'done') return 'ok';
  if (status === 'current') return 'work';
  if (status === 'blocked') return 'fail';
  if (status === 'skipped') return 'skip';
  return 'idle';
}

function orchStagesHtml(o) {
  return `<div class="orch-stages" data-orch-progress="${o.pct}">${o.stages
    .map(
      (s, i) =>
        `<span class="orch-stage is-${esc(s.status)}${s.isCurrent ? ' is-current' : ''}" data-orch-stage="${esc(s.key)}" data-status="${esc(s.status)}" title="${esc(s.detail)}"><b>${
          s.status === 'done' ? '✓' : i + 1
        }</b>${esc(s.label)}</span>`,
    )
    .join('')}</div>`;
}

function orchNextHtml(task, o, scope) {
  const next = o.next;
  if (!next) return '';
  const cls = next.tone === 'warn' ? 'warn' : next.tone === 'ok' ? 'ok' : '';
  return `<div class="notice ${cls} orch-next" data-orch-next="${esc(next.key)}">
    <span class="n-icon">▶</span>
    <div>
      <strong>다음 권장 액션 — ${esc(next.label)}</strong>
      ${next.reason ? `<div class="hint">${esc(next.reason)}</div>` : ''}
      ${
        next.buttonLabel
          ? `<div class="page-actions" style="margin-top:6px"><button class="btn btn-sm btn-primary" type="button" data-action="orch-run" data-task="${esc(task.id)}" data-scope="${esc(scope)}" data-next="${esc(next.key)}">${esc(next.buttonLabel)}</button></div>`
          : ''
      }
    </div>
  </div>`;
}

function orchCard(task) {
  const o = orchStateFor(task);
  return `
    <div class="card" id="orch-card" data-orch-scope="task">
      <div class="card-head">
        <h2>통합 오케스트레이션 <span class="count">${o.doneCount}/${o.total} · ${o.pct}%</span></h2>
        <span class="hint">기획 → 분배 → 파일 락 → 코드 수정 요청 → Diff → 검수 → 승인 대기 → 커밋·PR → 완료</span>
      </div>
      <div class="card-body stack" style="gap:8px">
        ${orchStagesHtml(o)}
        <div class="orch-bar"><i style="width:${o.pct}%"></i></div>
        ${orchNextHtml(task, o, 'task')}
        <div class="data-list" data-orch-details>${o.stages
          .map(
            (s) => `<div class="data-row" data-orch-detail="${esc(s.key)}">
              <div class="dr-main"><div class="dr-title">${esc(s.label)} <span class="badge badge-${orchStageClass(s.status)}">${esc(
                s.status === 'done' ? '완료' : s.status === 'current' ? '지금' : s.status === 'blocked' ? '막힘' : s.status === 'skipped' ? '건너뜀' : '대기',
              )}</span></div><div class="dr-sub">${esc(s.detail)}</div></div>
            </div>`,
          )
          .join('')}</div>
        <div class="hint">원클릭 실행은 <strong>API 멤버만 자동 호출</strong>하고, 커밋·PR·Merge는 언제나 <strong>확인 모달(수동 승인)</strong>을 거칩니다(자동 merge 없음).</div>
      </div>
    </div>`;
}

function wfOrchCard(p, wf) {
  const task = wfLinkedTask(wf);
  if (!task) {
    return `<div class="card" id="wf-orch-card" data-orch-scope="wf"><div class="card-head"><h2>통합 오케스트레이션</h2></div><div class="card-body"><div class="empty small">연결 Task를 고르면 이 워크플로가 전체 파이프라인(기획 → 분배 → 파일 락 → 코드 수정 요청 → Diff → 검수 → 승인 → 커밋·PR → 완료)의 어디인지 보여 줍니다.</div></div></div>`;
  }
  const o = ORCH.orchestrationState({ task, state, wf, opts: orchOpts() });
  return `<div class="card" id="wf-orch-card" data-orch-scope="wf">
    <div class="card-head">
      <h2>통합 오케스트레이션 <span class="count">${esc(task.id)} · ${o.doneCount}/${o.total} · ${o.pct}%</span></h2>
      <a class="btn btn-sm btn-ghost" href="#/tasks/${esc(task.id)}">작업 상세</a>
    </div>
    <div class="card-body stack" style="gap:8px">
      ${orchStagesHtml(o)}
      <div class="orch-bar"><i style="width:${o.pct}%"></i></div>
      ${orchNextHtml(task, o, 'wf')}
      <div class="hint">원클릭 실행은 API 멤버만 자동 호출하고, 커밋·PR·Merge는 항상 확인 모달을 거칩니다(자동 merge 없음).</div>
    </div>
  </div>`;
}

function wfReviewCard(p, wf) {
  const task = wfLinkedTask(wf);
  if (!task) {
    return `<div class="card review-card" id="wf-review-card" data-review-scope="wf"><div class="card-head"><h2>검수·테스트 실행기 <span class="count">Phase 9</span></h2></div><div class="card-body"><div class="empty small">연결 Task를 고르면 이 수정안의 검수 체크리스트·판정·테스트 스냅샷·AI 검수(현재 파일 Diff 문맥 포함)를 기록할 수 있습니다.</div></div></div>`;
  }
  return reviewCard(task, { scope: 'wf', wf });
}

/** 카드 안의 입력값을 읽는다(작업 상세·워크플로에 같은 카드가 두 번 보여도 서로 섞이지 않게). */
function cardField(node, inputName) {
  const card = (node && node.closest && node.closest('.card')) || document;
  const el = card.querySelector(`[data-input="${inputName}"]`);
  return el ? el.value : '';
}

/** 워크플로 AI 코드 수정 요청 프롬프트(현재 파일 원문·프로젝트 기억·Task·LOCKED FILES·추가 지시). */
function wfCodeEditPrompt(p, wf, member) {
  const task = wfLinkedTask(wf);
  const step = task && wf.fromStep ? (task.steps || []).find((s) => s.index === Number(wf.fromStep)) : null;
  return W.buildCodeEditPrompt({
    task,
    project: p,
    file: wf.file,
    original: wf.original,
    branch: wf.branch,
    state,
    member,
    instruction: wf.aiInstruction || '',
    step,
  });
}

/**
 * v1.11.1 (PR #10 메모 ①) — 워크플로 AI 코드 수정 요청도 실행 전 예상 비용이 세션 누적과 함께
 * 경고 상한을 넘으면 approvalConfirm(COST_INCREASE) 확인 모달을 먼저 연다. 취소 시 호출 0건.
 */
function budgetConfirmCodeEdit(p, wf, member, prompt) {
  const prov = LLM.providerOf(member);
  const est = COST.estimateCallCost({
    providerId: prov ? prov.id : '',
    model: LLM.resolveModel(member),
    provider: prov,
    promptText: prompt,
    maxTokens: LLM.MAX_TOKENS,
  });
  const check = COST.budgetCheck(state, est, { since: ui.sessionStartedAt });
  if (!check.exceeded) return false;
  approvalConfirm({
    task: wfLinkedTask(wf),
    kinds: ['COST_INCREASE'],
    summary: `${wf.file} AI 코드 수정 요청 — 예상 ${COST.formatUsd(est.costUsd)} (세션 누적 ${COST.formatUsd(check.soFarUsd)} → 예상 ${COST.formatUsd(check.projectedUsd)}, 상한 ${COST.formatUsd(check.warnUsd)})`,
    target: `${wf.file} · ${member.name}`,
    title: '예상 비용 경고 — 예산 상한 초과',
    message: `이 코드 수정 요청의 예상 비용은 ${COST.formatUsd(est.costUsd)}(${est.kindLabel})이고, 세션 누적 예상 비용은 ${COST.formatUsd(check.projectedUsd)}로 경고 상한 ${COST.formatUsd(check.warnUsd)}을 넘습니다(로컬 추정치). 계속 요청하시겠습니까?`,
    confirmLabel: '확인 — 이번 요청 계속',
    action: 'do-codeedit-budget-run',
    dataset: { project: p.id, member: member.id, file: wf.file },
  });
  return true;
}

/** AI 코드 수정 요청 실제 실행(프롬프트 준비 후 — 가드·예산 확인을 마친 뒤에만 호출). */
async function sendWfCodeEditRequest(p, wf, member, prompt) {
  const task = wfLinkedTask(wf);
  // v1.10.0 검수 보강 — 응답 대기 중 다른 파일로 바꿨다면 그 응답을 현재 파일 수정안에 덮어쓰지 않는다.
  const requestFile = wf.file;
  const requestProjectId = p.id;
  const isStaleResponse = () => ui.wf !== wf || wf.file !== requestFile || ui.ghProjectId !== requestProjectId;
  const step = task && wf.fromStep ? (task.steps || []).find((s) => s.index === Number(wf.fromStep)) : null;
  const idemKey = IDEM.newRunKey('codeedit');
  wf.ai = {
    status: 'running',
    memberId: member.id,
    memberName: member.name,
    providerLabel: LLM.providerLabel(member),
    model: LLM.resolveModel(member),
    at: nowIso(),
    idemKey,
    promptChars: prompt.length,
  };
  W.activityPush(state, {
    type: 'CODE_EDIT_REQUESTED',
    level: 'info',
    actor: member.id,
    taskId: task ? task.id : null,
    message: `${wf.file} — ${member.name}(${LLM.providerLabel(member)})에게 AI 코드 수정 요청을 보냈습니다 (프롬프트 ${prompt.length.toLocaleString()}자 · Idempotency-Key ${idemKey}).`,
  });
  save();
  render();
  try {
    const out = await LLM.callCodeEditRequest({
      member,
      prompt,
      idempotencyKey: idemKey,
      forceIdempotencyHeader: state.settings.idempotencyHeader === true,
    });
    if (isStaleResponse()) {
      member.apiStatus = API_STATUS.CONNECTED;
      W.activityPush(state, {
        type: 'CODE_EDIT_DONE',
        level: 'warn',
        actor: member.id,
        taskId: task ? task.id : null,
        message: `${requestFile} — ${member.name} 코드 수정 응답(${out.text.length.toLocaleString()}자)을 받았지만 다른 파일로 전환되어 수정안에 반영하지 않았습니다.`,
      });
      save();
      toast(`${requestFile} AI 수정 응답을 받았지만 파일이 바뀌어 현재 파일에는 반영하지 않았습니다.`, 'warn');
      return;
    }
    const parsed = W.parseCodeWorkResult(out.text);
    let applied = false;
    let applyNote = '';
    if (parsed.code && parsed.codeKind === 'file') {
      const nextDraft = W.matchFileEnding(parsed.code, wf.original);
      if (nextDraft !== wf.draft) applied = true;
      wf.draft = nextDraft;
      applyNote = '전체 수정 코드를 수정안 에디터·Diff에 채웠습니다.';
    } else if (parsed.code && parsed.codeKind === 'patch') {
      applyNote = '통합 diff 패치로 받았습니다 — 자동 적용하지 않으니 복사해 직접 적용하세요.';
    } else {
      applyNote = '응답에서 적용할 코드 블록을 찾지 못했습니다 — 원문을 확인하세요.';
    }
    member.apiStatus = API_STATUS.CONNECTED;
    // v1.11.0 (Phase 10) — 코드 수정 요청도 누적 예상 비용에 기록
    COST.recordUsage(state, {
      taskId: task ? task.id : '',
      memberId: member.id,
      memberName: member.name,
      providerId: out.providerId,
      providerLabel: out.providerLabel,
      model: out.model,
      provider: LLM.providerOf(member),
      inputTokens: (out.usage && out.usage.inputTokens) || 0,
      outputTokens: (out.usage && out.usage.outputTokens) || 0,
      source: 'codeedit',
    });
    wf.ai = {
      status: 'done',
      memberId: member.id,
      memberName: member.name,
      providerLabel: out.providerLabel,
      model: out.model,
      latencyMs: out.latencyMs,
      usage: out.usage,
      stopReason: out.stopReason,
      idemKey,
      at: nowIso(),
      raw: out.text,
      parsed,
      applied,
      applyNote,
    };
    W.activityPush(state, {
      type: 'CODE_EDIT_DONE',
      level: 'success',
      actor: member.id,
      taskId: task ? task.id : null,
      message: `${wf.file} — ${member.name} 코드 수정 결과 수신 (${out.text.length.toLocaleString()}자 · ${parsed.structured ? '[코드 작업 결과] 템플릿' : '템플릿 외 응답'}${parsed.codeKind ? ` · ${parsed.codeKind === 'patch' ? '패치' : '전체 코드'}` : ''}). ${applyNote}`,
    });
    save();
    render();
    toast(`AI 코드 수정 결과를 받았습니다 — ${applyNote}`, applied ? 'ok' : 'warn');
  } catch (err) {
    const message = LLM.redactKey((err && err.message) || '알 수 없는 오류', LLM.getMemberKey(member.id));
    if (isStaleResponse()) {
      W.activityPush(state, {
        type: 'CODE_EDIT_ERROR',
        level: 'err',
        actor: member.id,
        taskId: task ? task.id : null,
        message: `${requestFile} — ${member.name} 코드 수정 요청 실패 (${(err && err.code) || 'ERROR'}): ${message} (다른 파일로 전환되어 현재 파일에는 표시하지 않음)`,
      });
      save();
      toast(`${requestFile} AI 수정 요청 실패: ${message}`, 'err');
      return;
    }
    if (err && err.code !== 'NO_KEY') member.apiStatus = API_STATUS.ERROR;
    wf.ai = {
      status: 'error',
      code: (err && err.code) || 'ERROR',
      statusCode: (err && err.status) || null,
      memberId: member.id,
      memberName: member.name,
      idemKey,
      error: message,
      at: nowIso(),
    };
    W.activityPush(state, {
      type: 'CODE_EDIT_ERROR',
      level: 'err',
      actor: member.id,
      taskId: task ? task.id : null,
      message: `${wf.file} — ${member.name} 코드 수정 요청 실패 (${wf.ai.code}): ${message}`,
    });
    save();
    render();
    toast(`코드 수정 요청 실패: ${message}`, 'err');
  }
}

/**
 * v1.11.0 (Phase 9) — AI 자동 검수 요청.
 * canReview·담당 프로젝트 가드 → 키 확인 → 예산 상한 확인(v1.11.1) → 실제 호출 → [검수 결과] 파싱까지.
 * 실패·키 없음은 실제 오류를 card에 남기고, 가짜 판정을 만들지 않는다.
 */
async function runReviewAi(task, member, opts = {}) {
  if (!task) return;
  const p = projectById(state, task.projectId);
  const r = REVIEW.reviewEnsure(task);
  if (ui.reviewRun && ui.reviewRun.taskId === task.id) {
    toast('이미 AI 검수 요청이 진행 중입니다.', 'warn');
    return;
  }
  if (!member) {
    r.ai = { status: 'error', code: 'NO_MEMBER', error: '검수할 AI 멤버가 없습니다. AI 팀에서 API 멤버와 키를 확인하세요.', at: nowIso() };
    W.activityPush(state, { type: 'REVIEW_ERROR', level: 'err', taskId: task.id, message: `${task.id} AI 검수 요청 실패 (NO_MEMBER) — 검수할 API 멤버가 없습니다.` });
    save();
    render();
    toast('검수할 AI 멤버가 없습니다.', 'err');
    return;
  }
  const guard = REVIEW.reviewGuard(state, member, p ? p.id : '');
  if (!guard.ok) {
    r.ai = { status: 'error', code: guard.code, memberId: member.id, memberName: member.name, error: guard.message, at: nowIso() };
    W.activityPush(state, { type: 'REVIEW_BLOCKED', level: 'warn', actor: member.id, taskId: task.id, message: `${task.id} AI 검수 차단 — ${guard.message}` });
    save();
    render();
    toast(guard.message, 'err');
    return;
  }
  if (!LLM.isApiMember(member) || !LLM.getMemberKey(member.id)) {
    r.ai = {
      status: 'error',
      code: 'NO_KEY',
      memberId: member.id,
      memberName: member.name,
      error: `${member.name} API 키가 없거나 API 호출 대상이 아닙니다. 설정에서 키를 넣어 주세요.`,
      at: nowIso(),
    };
    W.activityPush(state, { type: 'REVIEW_ERROR', level: 'err', actor: member.id, taskId: task.id, message: `${task.id} AI 검수 요청 실패 (NO_KEY): ${member.name} API 키 없음` });
    save();
    render();
    toast('API 키가 없습니다.', 'err');
    return;
  }
  const wfUse = opts.wf && opts.wf.fromTask === task.id ? opts.wf : null;
  const ctx = reviewPromptContext(task, wfUse);
  const prompt = REVIEW.buildReviewPrompt({ task, project: p, state, member, ...ctx });
  // v1.11.1 (PR #10 메모 ①) — AI 검수도 실행 전 예상 비용이 세션 누적과 함께 경고 상한을 넘으면
  // requestApiRun()과 같은 approvalConfirm(COST_INCREASE) 확인 모달을 먼저 연다. 취소 시 호출 0건.
  if (!opts.budgetApproved) {
    const prov = LLM.providerOf(member);
    const est = COST.estimateCallCost({
      providerId: prov ? prov.id : '',
      model: LLM.resolveModel(member),
      provider: prov,
      promptText: prompt,
      maxTokens: LLM.MAX_TOKENS,
    });
    const check = COST.budgetCheck(state, est, { since: ui.sessionStartedAt });
    if (check.exceeded) {
      approvalConfirm({
        task,
        kinds: ['COST_INCREASE'],
        summary: `${task.id} AI 검수 — 예상 ${COST.formatUsd(est.costUsd)} (세션 누적 ${COST.formatUsd(check.soFarUsd)} → 예상 ${COST.formatUsd(
          check.projectedUsd,
        )}, 상한 ${COST.formatUsd(check.warnUsd)})`,
        target: `${task.id} · AI 검수 · ${member.name}`,
        title: '예상 비용 경고 — 예산 상한 초과',
        message: `이 AI 검수의 예상 비용은 ${COST.formatUsd(est.costUsd)}(${est.kindLabel})이고, 세션 누적 예상 비용은 ${COST.formatUsd(
          check.projectedUsd,
        )}로 경고 상한 ${COST.formatUsd(check.warnUsd)}을 넘습니다(로컬 추정치). 계속 검수를 요청하시겠습니까?`,
        confirmLabel: '확인 — 이번 검수 계속',
        action: 'do-review-budget-run',
        dataset: { task: task.id, member: member.id, scope: wfUse ? 'wf' : '' },
      });
      return;
    }
  }
  const idemKey = IDEM.newRunKey('review');
  ui.reviewRun = { taskId: task.id, memberId: member.id };
  r.ai = {
    status: 'running',
    memberId: member.id,
    memberName: member.name,
    providerLabel: LLM.providerLabel(member),
    model: LLM.resolveModel(member),
    at: nowIso(),
    idemKey,
    promptChars: prompt.length,
  };
  W.activityPush(state, {
    type: 'REVIEW_REQUESTED',
    level: 'info',
    actor: member.id,
    taskId: task.id,
    message: `${task.id} — ${member.name}(${LLM.providerLabel(member)})에게 AI 검수를 요청했습니다 (프롬프트 ${prompt.length.toLocaleString()}자 · Idempotency-Key ${idemKey}).`,
  });
  save();
  render();
  try {
    const out = await LLM.callReviewRequest({
      member,
      prompt,
      idempotencyKey: idemKey,
      forceIdempotencyHeader: state.settings.idempotencyHeader === true,
    });
    const parsed = REVIEW.parseReviewResult(out.text);
    ui.reviewRun = null;
    member.apiStatus = API_STATUS.CONNECTED;
    COST.recordUsage(state, {
      taskId: task.id,
      memberId: member.id,
      memberName: member.name,
      providerId: out.providerId,
      providerLabel: out.providerLabel,
      model: out.model,
      provider: LLM.providerOf(member),
      inputTokens: (out.usage && out.usage.inputTokens) || 0,
      outputTokens: (out.usage && out.usage.outputTokens) || 0,
      source: 'review',
    });
    r.ai = {
      status: 'done',
      memberId: member.id,
      memberName: member.name,
      providerLabel: out.providerLabel,
      model: out.model,
      latencyMs: out.latencyMs,
      usage: out.usage,
      idemKey,
      at: nowIso(),
      raw: out.text,
      parsed,
    };
    if (parsed.structured) {
      Object.keys(parsed.checks || {}).forEach((key) => {
        const c = parsed.checks[key];
        if (c && c.status) REVIEW.reviewSetItem(task, key, c.status, c.note || '');
      });
      if (parsed.verdict) {
        const vres = REVIEW.reviewSetVerdict(task, parsed.verdict, state, {
          note: parsed.summary || '',
          actor: member.id,
          memberName: member.name,
          memberId: member.id,
          source: 'AI_REVIEW',
        });
        r.ai.verdict = parsed.verdict;
        r.ai.appliedVerdict = Boolean(vres.ok);
        r.ai.phase = task.phase;
      }
    }
    W.activityPush(state, {
      type: parsed.structured ? 'REVIEW_AI_DONE' : 'REVIEW_AI_UNSTRUCTURED',
      level: parsed.structured ? (parsed.verdict === REVIEW.REVIEW_VERDICT.FAILED ? 'warn' : 'success') : 'warn',
      actor: member.id,
      taskId: task.id,
      message: `${task.id} — ${member.name} AI 검수 응답 수신 (${out.text.length.toLocaleString()}자 · ${parsed.structured ? `판정 ${parsed.verdict || '없음'}` : '템플릿 외 응답 — 판정 미적용'}).`,
    });
    save();
    render();
    toast(
      parsed.structured
        ? `AI 검수 완료 — ${parsed.verdict || '판정 없음'}${parsed.verdict === REVIEW.REVIEW_VERDICT.FAILED ? ' (수정 필요로 되돌림)' : ''}`
        : 'AI 응답이 [검수 결과] 템플릿 형식과 달라 판정을 적용하지 않았습니다.',
      parsed.structured && parsed.verdict !== REVIEW.REVIEW_VERDICT.FAILED ? 'ok' : 'warn',
    );
  } catch (err) {
    const message = LLM.redactKey((err && err.message) || '알 수 없는 오류', LLM.getMemberKey(member.id));
    ui.reviewRun = null;
    if (err && err.code !== 'NO_KEY') member.apiStatus = API_STATUS.ERROR;
    r.ai = {
      status: 'error',
      code: (err && err.code) || 'ERROR',
      statusCode: (err && err.status) || null,
      memberId: member.id,
      memberName: member.name,
      idemKey,
      error: message,
      at: nowIso(),
    };
    W.activityPush(state, {
      type: 'REVIEW_ERROR',
      level: 'err',
      actor: member.id,
      taskId: task.id,
      message: `${task.id} — ${member.name} AI 검수 실패 (${r.ai.code}): ${message}`,
    });
    save();
    render();
    toast(`AI 검수 실패: ${message}`, 'err');
  }
}

function viewTaskDetail(taskId) {
  const task = taskById(state, taskId);
  if (!task) {
    return `<div class="card"><div class="card-body"><h1>작업을 찾을 수 없습니다</h1><p class="muted">${esc(taskId)}</p><a class="btn" href="#/tasks">목록으로</a></div></div>`;
  }  const p = projectById(state, task.projectId);
  const current = W.currentStep(task);
  const selectedIndex = ui.stepIndex[task.id] || (current ? current.index : 1);
  const step = task.steps.find((s) => s.index === selectedIndex) || task.steps[0];
  const prog = W.progress(task);
  const card = W.buildTaskCard(task, step, state);
  const prev = W.previousCompletedStep(task, step);
  const ai = stepAi(step);
  const aiMember = memberById(state, step.role);
  const apiMember = LLM.isApiMember(aiMember);
  const apiProv = LLM.providerOf(aiMember);
  const apiRunning = Boolean(ui.apiRun && ui.apiRun.taskId === task.id && ui.apiRun.stepIndex === step.index);
  const apiButton = apiMember
    ? `<button class="btn btn-api" type="button" data-action="api-run" data-task="${esc(task.id)}" data-step="${step.index}" ${apiRunning ? 'disabled' : ''}>${apiRunning ? '⏳ 실행 중…' : '▶ API 실행'}</button>`
    : '';
  const qa = task.qa || { verdict: null, issues: [], checklist: [] };
  const qaT = W.qaTotals(task);
  const revisions = Array.isArray(step.revisions) ? step.revisions : [];
  const revApi = apiMember && Boolean(LLM.getMemberKey(aiMember.id));
  const memKind = defaultMemoryKind(task, step);

  const stepChip = (s) => {
    const tone = W.statusTone(s.status);
    const cls = `step ${tone === 'ok' ? 'is-completed' : tone === 'work' ? 'is-working' : tone === 'ready' ? 'is-ready' : tone === 'fail' ? 'is-failed' : tone === 'skip' ? 'is-skipped' : ''} ${s.index === selectedIndex ? 'is-selected' : ''}`;
    const pct = tone === 'ok' ? 100 : tone === 'work' ? 60 : tone === 'ready' ? 15 : tone === 'fail' ? 100 : 0;
    return `
      <button class="${cls}" type="button" data-action="select-step" data-task="${esc(task.id)}" data-step="${s.index}">
        <div class="step-top">
          <span class="step-num">STEP ${String(s.index).padStart(2, '0')}${s.optional ? ' · OPT' : ''}</span>
          ${badgeStep(s.status)}
        </div>
        <div class="step-name">${esc(s.name)}</div>
        <div class="step-role"><span class="dot" style="background:${memberAccent(s.role)}"></span>${esc(roleName(s.role))}</div>
        <div class="step-bar"><i style="width:${pct}%"></i></div>
      </button>`;
  };

  const ghTrack = `
    <div class="data-list">
      ${GITHUB_STAGES.map((st, i) => {
        const cur = W.githubStageIndex(task.github.stage);
        const done = i < cur;
        const isCur = i === cur;
        return `<div class="data-row">
          <div class="dr-main"><div class="dr-title">${done ? '✓' : isCur ? '▶' : '○'} ${esc(st.name)}</div>
          <div class="dr-sub">${isCur ? '현재 단계' : done ? '기록됨' : '대기'}${st.key === 'pr' && task.github.pr ? ` · PR #${task.github.pr}` : ''}${st.key === 'commit' && task.github.commit ? ` · ${esc(task.github.commit)}` : ''}${st.key === 'branch' && (task.github.branch || task.branchSuggestion) ? ` · ${esc(task.github.branch || task.branchSuggestion)}` : ''}</div></div>
          <span class="badge badge-${done ? 'ok' : isCur ? 'work' : 'skip'}">${done ? 'DONE' : isCur ? 'NOW' : 'PENDING'}</span>
        </div>`;
      }).join('')}
    </div>`;

  return `
    <div class="page-head">
      <div style="min-width:0">
        <div class="eyebrow"><a href="#/tasks">작업</a> / ${esc(task.id)}</div>
        <h1>${esc(task.title)}</h1>
        <div class="tag-row" style="margin-top:6px">
          ${badgeTask(task.status)}
          ${badgePhase(task.phase)}
          ${badgePriority(task.priority)}
          <span class="badge badge-idle">${esc(task.type)}</span>
          ${p ? `<a class="badge badge-ready" href="#/projects">${esc(p.name)}</a>` : ''}
          ${task.parentTaskId ? `<a class="badge badge-fail" href="#/tasks/${esc(task.parentTaskId)}">원본 ${esc(task.parentTaskId)}</a>` : ''}
          ${lockConflictCount(task) ? `<span class="badge badge-fail" data-lock-conflict title="다른 작업이 수정 범위 파일을 락 중 — 아래 파일 락 카드">🔒 락 충돌 ${lockConflictCount(task)}</span>` : ''}
        </div>
      </div>
      <div class="page-actions">
        <button class="btn" type="button" data-action="copy-prompt" data-task="${esc(task.id)}" data-step="${step.index}">COPY PROMPT</button>
        <button class="btn btn-primary" type="button" data-action="open-paste" data-task="${esc(task.id)}" data-step="${step.index}">PASTE RESULT</button>
        ${apiButton}
      </div>
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="card-head">
        <h2>파이프라인 <span class="count">${prog.done}/${prog.total} · ${prog.pct}%</span></h2>
        <span class="hint">${esc(p ? `${p.owner}/${p.repo}` : '프로젝트 미지정')}</span>
      </div>
      <div class="card-body">
        <div class="pipeline">${task.steps.map(stepChip).join('')}</div>
      </div>
    </div>

    <div style="margin-bottom:14px">${orchCard(task)}</div>

    <div class="split">
      <div class="stack">
        <div class="card">
          <div class="card-head">
            <h2>STEP ${String(step.index).padStart(2, '0')} · ${esc(step.name)}</h2>
            ${badgeStep(step.status)}
          </div>
          <div class="card-body stack">
            <div class="tag-row">
              <span class="tag">${esc(roleName(step.role))}</span>
              <span class="tag">${esc((memberById(state, step.role) || {}).connectionType || 'MANUAL')}</span>
              ${apiMember ? `<span class="tag">${esc(LLM.providerShort(aiMember))} API · ${esc(LLM.resolveModel(aiMember))}</span>` : ''}
              <span class="tag">${esc((WORKFLOW_STEPS.find((w) => w.key === step.key) || {}).deliverable || '')}</span>
              ${step.optional ? '<span class="tag">선택 단계</span>' : ''}
            </div>
            <div class="hint">${esc(step.focus || '')}</div>

            <div class="assignee-row">
              <div class="field">
                <label for="step-assignee-${esc(task.id)}-${step.index}">담당 AI</label>
                <select class="select" id="step-assignee-${esc(task.id)}-${step.index}" data-change="step-assignee" data-task="${esc(task.id)}" data-step="${step.index}">
                  ${state.team
                    .map(
                      (m) =>
                        `<option value="${esc(m.id)}" ${m.id === step.role ? 'selected' : ''} ${!m.enabled && m.id !== step.role ? 'disabled' : ''}>${esc(m.name)} · ${esc(m.roles[0] || 'CUSTOM')} · ${esc(m.connectionType)}</option>`,
                    )
                    .join('')}
                  ${memberById(state, step.role) ? '' : `<option value="${esc(step.role)}" selected>${esc(step.role)} (팀에 없음)</option>`}
                </select>
              </div>
              <div class="assignee-note">
                <span class="hint">이 단계의 작업 카드·복사·붙여넣기 대상이 바뀝니다. 새 AI는 <a href="#/team">AI 팀</a>에서 추가할 수 있습니다.</span>
                <span class="hint">${esc((memberById(state, step.role) || {}).model || '모델 미지정')} · 지시문은 카드의 AI INSTRUCTIONS에 포함됩니다.</span>
                <span class="hint">${ai.url ? `링크: ${esc(ai.url)}` : '링크 없음 — 커넥터 설정에서 바로가기 URL을 넣으면 한 번에 열 수 있습니다.'}</span>
              </div>
            </div>

            <div class="page-actions">
              <button class="btn btn-primary" type="button" data-action="copy-prompt" data-task="${esc(task.id)}" data-step="${step.index}">COPY PROMPT</button>
              <button class="btn" type="button" data-action="open-paste" data-task="${esc(task.id)}" data-step="${step.index}">PASTE RESULT</button>
              ${apiButton}
              ${
                ai.url
                  ? `<a class="btn btn-ghost" data-ai-open="task" href="${esc(ai.url)}" target="_blank" rel="noopener noreferrer">AI 열기 ↗</a>
                     <button class="btn btn-ghost" type="button" data-action="copy-and-open" data-task="${esc(task.id)}" data-step="${step.index}">복사 후 열기 ↗</button>`
                  : ''
              }
              ${
                step.status === STEP_STATUS.SKIPPED
                  ? `<button class="btn btn-ghost" type="button" data-action="revive-step" data-task="${esc(task.id)}" data-step="${step.index}">되살리기</button>`
                  : `<button class="btn btn-ghost" type="button" data-action="skip-step" data-task="${esc(task.id)}" data-step="${step.index}">건너뛰기</button>`
              }
              <button class="btn btn-ghost" type="button" data-action="fail-step" data-task="${esc(task.id)}" data-step="${step.index}">실패 처리</button>
            </div>
            ${step.note ? `<div class="notice warn"><span class="n-icon">!</span><div>${esc(step.note)}</div></div>` : ''}
            ${step.failedReason ? `<div class="notice err"><span class="n-icon">✕</span><div>${esc(step.failedReason)}</div></div>` : ''}
            ${
              apiRunning
                ? `<div class="notice"><span class="n-icon">⏳</span><div><strong>${esc(LLM.providerLabel(aiMember))} 실행 중…</strong> ${esc(LLM.resolveModel(aiMember))}에 이 단계의 작업 카드를 보냈습니다. 응답이 오면 이 단계 결과에 자동으로 기록됩니다.</div></div>`
                : ''
            }
            ${
              step.apiError && !IDEM.isUncertain(step)
                ? `<div class="notice err" data-api-error><span class="n-icon">✕</span><div><strong>${esc(step.apiError.providerLabel || 'API')} 오류${step.apiError.status ? ` (${esc(step.apiError.status)})` : ''} · ${esc(step.apiError.code || '')}</strong> <span class="badge badge-${
                    (LLM.connectionBadge({ status: 'ERROR', code: step.apiError.code, statusCode: step.apiError.status }).tone === 'warn' ? 'work' : 'fail')
                  }" data-api-badge>${esc(LLM.connectionBadge({ status: 'ERROR', code: step.apiError.code, statusCode: step.apiError.status }).badge)}</span><div>${esc(step.apiError.message)}</div><div class="hint">가짜 결과는 넣지 않았습니다. 키·모델·크레딧을 확인한 뒤 [▶ API 실행]을 다시 누르면 이 단계에서 재시도합니다.</div></div></div>`
                : ''
            }
            ${idemNoticeHtml(task, step)}
            ${apiMember ? stepCostPreview(task, step, aiMember) : ''}
            ${apiMember && !apiRunning && !LLM.getMemberKey(aiMember.id) ? `<div class="notice warn"><span class="n-icon">🔑</span><div>${esc(LLM.providerLabel(aiMember))} 키가 없습니다. <a href="#/settings">설정</a>에서 키를 넣으면 [▶ API 실행]이 동작합니다. 키는 sessionStorage에만 저장됩니다.</div></div>` : ''}
            ${
              apiMember && apiProv && apiProv.relayOnly && !RELAY.relayConfigured()
                ? `<div class="notice warn"><span class="n-icon">🔀</span><div><strong>${esc(apiProv.short)} API는 브라우저 직접 호출이 CORS로 막혀 있습니다.</strong> <a href="#/settings">설정 → 무료 릴레이</a>에 Cloudflare Worker URL과 팀 패스코드를 넣으면 이 단계가 릴레이로 실행됩니다.</div></div>`
                : ''
            }
            ${apiMember && LLM.isLocalProvider(apiProv) ? localBridgeStepNotice(aiMember, apiProv) : ''}

            <div>
              <div class="section-title">AI Task Card (복사해서 ${esc(roleName(step.role))}에 붙여넣기)</div>
              <div class="prompt-box"><pre>${esc(card)}</pre></div>
              <div class="page-actions" style="margin-top:8px">
                <button class="btn btn-sm" type="button" data-action="copy-prompt" data-task="${esc(task.id)}" data-step="${step.index}">전체 복사</button>
                <span class="hint">${card.length.toLocaleString()}자 · 이전 AI 결과 자동 주입 ${prev ? '됨' : '없음(첫 단계)'}</span>
              </div>
            </div>

            ${
              prev
                ? `<div>
                    <div class="section-title">이전 단계 결과 — ${prev.index}. ${esc(prev.name)} <span class="count">${esc(fmtDate(prev.completedAt))}</span></div>
                    <div class="speaker-prefix" data-speaker="${esc(roleName(prev.role))}">[${esc(roleName(prev.role))}]</div>
                    <div class="result-box">${esc(prev.result)}</div>
                  </div>`
                : ''
            }
            ${
              step.result
                ? `<div>
                    <div class="section-title">이 단계 결과 <span class="count">${esc(fmtDate(step.completedAt))}</span>${step.apiRun ? ` <span class="badge badge-api">${esc(step.apiRun.providerLabel || 'API')}</span>` : ''}${step.apiRun && step.apiRun.fallbacks && step.apiRun.fallbacks.length ? ` <span class="badge badge-work">429 폴백 ${step.apiRun.fallbacks.length}회</span>` : ''}</div>
                    ${step.apiRun ? `<div class="hint">${esc(LLM.apiRunSummary(step))}</div>` : ''}
                    ${step.apiRun && step.apiRun.fallbacks && step.apiRun.fallbacks.length ? `<div class="notice warn"><span class="n-icon">↪</span><div><strong>무료 한도(429) 폴백 이력</strong> — ${step.apiRun.fallbacks.map((f) => `${esc(f.providerLabel)}${f.status ? ` ${f.status}` : ''}`).join(' → ')} → <strong>${esc(step.apiRun.providerLabel)}</strong> 성공. 응답을 대신 만들지 않고, 실제 호출만 기록했습니다.</div></div>` : ''}
                    <div class="speaker-prefix" data-speaker="${esc(roleName(step.role))}">[${esc(roleName(step.role))}]</div>
                    <div class="result-box" style="max-height:280px">${esc(step.result)}</div>
                    <div class="page-actions" style="margin-top:8px">
                      <button class="btn btn-sm" type="button" data-action="copy-notion" data-task="${esc(task.id)}" data-step="${step.index}" data-kind="STEP">[${esc(notionWriter())}] 노션 양식 복사</button>
                      <button class="btn btn-sm" type="button" data-action="send-to-workflow" data-task="${esc(task.id)}" data-step="${step.index}">GitHub PR 워크플로로 보내기</button>
                      <span class="hint">${esc(p ? `${p.owner}/${p.repo} · ${p.branch}` : '프로젝트 미지정')} — 파일을 고르면 이 결과가 수정안으로 들어갑니다.</span>
                    </div>
                  </div>`
                : ''
            }

            <div class="rev-block" id="rev-block">
              <div class="section-title">한 줄 수정 지시 → 재실행 ${revisions.length ? `<span class="count">재실행 ${revisions.length}회</span>` : ''}</div>
              <div class="rev-form">
                <input class="input" id="rev-input" data-task="${esc(task.id)}" data-step="${step.index}" placeholder="예: 390px에서 카드가 잘리니 카드 간격을 12px로 줄여줘" />
                <button class="btn btn-sm btn-primary" type="button" data-action="rev-run" data-task="${esc(task.id)}" data-step="${step.index}">재실행</button>
              </div>
              <span class="hint">이전 단계 결과 · 이 단계의 직전 결과 · 이 지시를 합쳐 프롬프트를 다시 만듭니다. ${
                revApi
                  ? `${esc(LLM.providerLabel(aiMember))} 키가 있어 바로 실제 API로 재실행합니다.`
                  : `${esc(roleName(step.role))}에 붙여넣을 수정 카드를 만들고, 받은 결과를 저장하면 이 단계 결과가 갱신됩니다.`
              } 다음 단계 순서는 건드리지 않습니다.</span>
              ${revisions.length ? `<div class="rev-history">${revisions
                .slice(-3)
                .reverse()
                .map(
                  (r) => `<div class="rev-item"><span class="badge badge-${r.source === 'API_REVISION' ? 'api' : 'ready'}">${esc(
                    r.source === 'API_REVISION' ? 'API' : '수동',
                  )}</span> <strong>${r.attempt}회차</strong> · ${esc(r.comment || '(지시 없음)')} <span class="muted small">${esc(fmtDate(r.at))} · ${
                    (r.length || 0).toLocaleString()
                  }자</span></div>`,
                )
                .join('')}</div>` : ''}
            </div>

            <div class="page-actions">
              <button class="btn btn-sm btn-ghost" type="button" data-action="promote-memory" data-task="${esc(task.id)}" data-step="${step.index}" data-kind="${esc(memKind)}">프로젝트 메모리로 승격</button>
              <span class="hint">이 단계에서 확인된 규칙·교정 사항을 이 프로젝트의 메모리(rules / doNot)에 바로 저장합니다.</span>
            </div>
          </div>
          <div class="card-foot">
            <span class="hint">${esc(task.source)} · 생성 ${esc(fmtDate(task.createdAt))}</span>
            <button class="btn btn-sm btn-ghost" type="button" data-action="delete-task" data-task="${esc(task.id)}">작업 삭제</button>
          </div>
        </div>
        ${parallelPanel(task, step)}
        ${comparePanel(task, step)}
      </div>

      <div class="stack">
        <div class="card">
          <div class="card-head"><h2>작업 정보</h2></div>
          <div class="card-body stack" style="gap:10px">
            <dl class="kv">
              <dt>작업 ID</dt><dd class="mono">${esc(task.id)}</dd>
              <dt>프로젝트</dt><dd>${esc(p ? `${p.name} (${p.owner}/${p.repo})` : task.projectId || '—')}</dd>
              <dt>생성</dt><dd>${esc(fmtDate(task.createdAt))}</dd>
              <dt>시작</dt><dd>${esc(fmtDate(task.startedAt))}</dd>
              <dt>완료</dt><dd>${esc(fmtDate(task.completedAt))}</dd>
              <dt>브랜치</dt><dd class="mono">${esc(task.github.branch || task.branchSuggestion || '—')}</dd>
            </dl>
            <div class="divider"></div>
            <div class="section-title">요구사항</div>
            <ol style="padding-left:16px;list-style:decimal;display:grid;gap:4px;font-size:12px;color:var(--text-2)">
              ${task.requirements.map((r) => `<li>${esc(r)}</li>`).join('')}
            </ol>
            <div class="section-title">수용 기준</div>
            <ul style="display:grid;gap:3px;font-size:12px;color:var(--text-2)">
              ${task.acceptance.map((a) => `<li>· ${esc(a)}</li>`).join('')}
            </ul>
            <div class="section-title">수정 범위</div>
            <div class="tag-row">${(task.scopeFiles || []).map((f) => `<span class="tag mono">${esc(f)}</span>`).join('') || '<span class="muted small">미정</span>'}</div>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h2>GitHub 워크플로</h2><span class="badge badge-ready">${esc(task.github.stage)}</span></div>
          <div class="card-body stack" style="gap:8px">
            ${ghTrack}
            <div class="page-actions">
              <button class="btn btn-sm" type="button" data-action="gh-advance" data-task="${esc(task.id)}">다음 단계로</button>
              <button class="btn btn-sm btn-ghost" type="button" data-action="gh-record" data-task="${esc(task.id)}">기록 추가</button>
            </div>
            <p class="hint">이 트래커는 기록용입니다. 실제 Issue·PR·머지는 GitHub에서 일어난 일을 적어 넣는 방식이고, AI OFFICE가 대신 만들어 주지 않습니다.</p>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h2>QA</h2><a class="btn btn-sm btn-ghost" href="#/qa">QA 열기</a></div>
          <div class="card-body stack" style="gap:8px">
            <div class="verdict-bar">
              <span class="verdict-pill" style="color:${qa.verdict === 'PASS' ? 'var(--ok)' : qa.verdict === 'FAIL' ? 'var(--err)' : qa.verdict === 'WARNING' ? 'var(--warn)' : 'var(--muted)'}">${esc(qa.verdict || '미판정')}</span>
              <span class="small muted">PASS ${qaT.PASS} · FAIL ${qaT.FAIL} · WARN ${qaT.WARNING} · 미확인 ${qaT.PENDING}</span>
            </div>
            <div class="small muted">이슈 ${qa.issues.length}건 ${qa.issues.length ? `· ${qa.issues.map((i) => esc(i.problem || '(제목 없음)')).join(', ')}` : ''}</div>
            <div class="page-actions">
              <button class="btn btn-sm" type="button" data-action="qa-open-task" data-task="${esc(task.id)}">체크리스트 작성</button>
            </div>
          </div>
        </div>

        ${reviewCard(task)}
        ${costCard(task)}
        ${phaseCard(task)}
        ${approvalsCard(task)}
        ${locksCard(task)}
        ${taskLogCard(task)}

        <div class="card">
          <div class="card-head"><h2>이 작업의 활동</h2></div>
          <div class="card-body tight">
            ${
              state.activity.filter((a) => a.taskId === task.id).length
                ? `<div class="timeline">${state.activity
                    .filter((a) => a.taskId === task.id)
                    .slice(0, 10)
                    .map(activityItem)
                    .join('')}</div>`
                : `<div class="empty small">기록 없음</div>`
            }
          </div>
        </div>
      </div>
    </div>`;
}

/* ── Team ────────────────────────────────────────────────────────────────── */

/** Tone → existing badge class (ok / warn / skip / err). */
const BADGE_BY_TONE = { ok: 'ok', warn: 'work', skip: 'skip', err: 'fail' };

/** The 401/402/429/CORS pill a connection test left on a member. */
function apiCheckBadge(m) {
  const c = m && m.apiCheck;
  if (!c || !c.badge) return '';
  const tone = BADGE_BY_TONE[c.tone] || 'skip';
  const when = c.at ? ` · ${fmtDate(c.at, false)}` : '';
  return `<span class="badge badge-${tone}" title="${esc([c.badgeLabel, c.message].filter(Boolean).join(' — ') + when)}" data-api-check="${esc(c.badge)}">${esc(c.badge)}</span>`;
}

/** Human label next to the pill (연결 정상 / 키 오류 / 결제 필요 / 한도 / CORS 차단). */
function apiCheckLabel(m) {
  const c = m && m.apiCheck;
  if (!c) return '';
  return c.short || '';
}

/**
 * v1.7.0 — 로컬 AI 브리지 카드 (#/team)
 * Picklimation(127.0.0.1:8085) · Modutomation(127.0.0.1:8790) · 커스텀 OpenAI 호환 엔드포인트를
 * 멤버로 추가한다. HTTPS 페이지에서의 차단 가능성은 숨기지 않고 그대로 적는다.
 */
function localBridgeCardHtml() {
  const risk = LLM.localBridgeRisk();
  const existing = (endpoint) =>
    state.team.find((m) => m.connectionType === 'API' && String(m.endpoint || '').trim() === String(endpoint || '').trim()) || null;
  const rows = LOCAL_BRIDGES.map((b) => {
    const member = existing(b.endpoint);
    const keySet = member ? Boolean(LLM.getMemberKey(member.id)) : false;
    const modelSet = member ? Boolean(String(LLM.resolveModel(member) || '').trim()) : false;
    return `<div class="connector-box" data-local-bridge="${esc(b.id)}">
      <div class="connector-box-head">
        <strong>${esc(b.label)}</strong>
        <span class="badge badge-${member ? 'ok' : 'skip'}">${member ? '멤버 있음' : '프리셋'}</span>
      </div>
      <span class="hint mono">${esc(b.endpoint)}</span>
      <div class="hint">${esc(b.auth)} · ${esc(b.note)}</div>
      <div class="tag-row">
        ${member ? `<span class="badge badge-${keySet ? 'ok' : 'fail'}">${keySet ? '키 있음' : '키 없음'}</span>` : ''}
        ${member ? `<span class="badge badge-${modelSet ? 'ok' : 'work'}">${modelSet ? `모델 ${esc(LLM.resolveModel(member))}` : '모델 ID 필요'}</span>` : ''}
      </div>
      <div class="page-actions">
        ${
          member
            ? `<a class="btn btn-sm btn-ghost" href="#/settings">키·모델 설정</a>`
            : `<button class="btn btn-sm btn-primary" type="button" data-action="add-local-bridge" data-bridge="${esc(b.id)}">프리셋 추가</button>`
        }
      </div>
    </div>`;
  }).join('');

  return `<div class="card" id="local-bridge" style="margin-top:14px">
    <div class="card-head">
      <h2>로컬 AI 브리지 <span class="count">${LOCAL_BRIDGES.length + 1}</span></h2>
      <span class="badge badge-${risk.level === 'ok' ? 'ok' : 'work'}">${risk.level === 'ok' ? '로컬 페이지' : 'HTTPS 페이지'}</span>
    </div>
    <div class="card-body stack" style="gap:10px">
      <p class="small muted" style="margin:0">다른 Pickle 비서가 자기 PC에서 띄워 둔 OpenAI 호환 브리지를 AI OFFICE 멤버로 붙입니다. 브리지가 요구하는 키(예: <span class="mono">owner.key</span>)와 모델 ID는 이 앱이 알 수 없으므로 비워 둡니다 — 직접 확인해 넣어야 호출됩니다. 배포된 HTTPS 페이지(<span class="mono">https://narcionv-dev.github.io/ai-office/</span>)에서 열면 브라우저가 127.0.0.1 호출을 막을 수 있습니다.</p>
      <div class="notice ${risk.level === 'ok' ? '' : 'warn'}" id="local-bridge-risk">
        <span class="n-icon">${risk.level === 'ok' ? '🧩' : '🔒'}</span>
        <div><strong>${esc(risk.title)}</strong><div class="hint">${esc(risk.detail)}</div>
          <ul class="hint idem-guide" style="margin:6px 0 0">${risk.options.map((o) => `<li>${esc(o)}</li>`).join('')}</ul>
        </div>
      </div>
      <div class="grid grid-2" style="gap:10px">${rows}</div>
      <div class="connector-box" data-local-bridge="custom">
        <div class="connector-box-head"><strong>커스텀 로컬 브리지</strong><span class="badge badge-api">OpenAI 호환</span></div>
        <div class="field">
          <label for="lb-endpoint">Endpoint (127.0.0.1 · localhost만)</label>
          <input id="lb-endpoint" class="input mono" data-input="lb-endpoint" placeholder="http://127.0.0.1:PORT/v1/chat/completions" autocomplete="off" />
          <span class="hint">경로는 <span class="mono">/v1/chat/completions</span> 형식이면 됩니다. 포트는 브리지 설정에서 확인하세요.</span>
        </div>
        <div class="page-actions">
          <button class="btn btn-sm" type="button" data-action="add-local-bridge" data-bridge="custom">커스텀 프리셋 추가</button>
        </div>
      </div>
    </div>
  </div>`;
}

function addLocalBridgeMember({ bridge = null, endpoint = '' } = {}) {
  const target = String(bridge ? bridge.endpoint : endpoint).trim();
  const dup = state.team.find((m) => m.connectionType === 'API' && String(m.endpoint || '').trim() === target);
  if (dup) {
    toast(`이미 ${dup.name} 멤버가 이 주소로 연결되어 있습니다.`, 'warn');
    return null;
  }
  let label = bridge ? bridge.name : '';
  if (!label) {
    try {
      const u = new URL(target);
      label = `로컬 브리지 (${u.hostname}:${u.port || (u.protocol === 'https:' ? 443 : 80)})`;
    } catch (err) {
      label = '로컬 브리지';
    }
  }
  const member = {
    id: uniqueMemberId(state, label),
    name: label,
    provider: bridge ? bridge.provider : 'Local',
    roles: bridge ? [...bridge.roles] : ['BUILDER', 'CUSTOM'],
    connectionType: 'API',
    apiStatus: API_STATUS.UNKNOWN,
    enabled: true,
    endpoint: target,
    // 모델 ID는 브리지마다 다르므로 비워 둔다 — 확인해 넣어야 호출된다.
    model: '',
    instructions: bridge
      ? bridge.instructions
      : '내 PC에서 띄운 OpenAI 호환 로컬 엔드포인트로 직접 호출되는 AI. 모델 ID와 키는 브리지 설정에서 확인해 넣는다.',
    accent: bridge ? bridge.accent : '#06b6d4',
    initials: normalizeInitials('', label),
    webUrl: '',
    custom: true,
    localBridge: bridge ? bridge.id : 'custom',
    assignedProjectIds: [],
    permissions: normalizeMemberPermissions(),
  };
  state.team.push(member);
  W.activityPush(state, {
    type: 'MEMBER_ADDED',
    level: 'info',
    message: `로컬 브리지 멤버 추가 — ${label} (${target}). 키·모델 ID는 설정에서 넣습니다.`,
  });
  save();
  render();
  toast(
    `${label} 멤버를 추가했습니다. 설정에서 ${bridge ? 'owner.key 값과' : '키(필요한 경우)와'} 모델 ID를 넣으면 [▶ API 실행]이 실제로 호출합니다.`,
    'ok',
  );
  return member;
}

function viewTeam() {
  const teamStatuses = state.team.map((m) => ({ m, st: memberStatusOf(m) }));
  const statusCounts = AI_STATUS_LIST.map((s) => ({
    ...s,
    count: teamStatuses.filter(({ st }) => st.status === s.key).length,
  }));
  const cards = state.team
    .map((m) => {
      const keySet = Boolean(LLM.getMemberKey(m.id));
      const isApi = LLM.isApiMember(m);
      const prov = LLM.providerOf(m);
      const web = safeWebUrl(m.webUrl);
      const st = memberStatusOf(m);
      const statusTone =
        m.apiStatus === API_STATUS.CONNECTED ? 'ok' : m.apiStatus === API_STATUS.ERROR ? 'fail' : 'skip';
      return `
      <div class="card" data-member-card="${esc(m.id)}" data-member-status="${esc(st.status)}">
        <div class="card-head">
          <h2><span class="avatar" style="background:${esc(m.accent)}">${esc(m.initials)}</span> ${esc(m.name)}</h2>
          <div class="tag-row">
            ${memberStatusBadge(m, st)}
            <span class="badge badge-${statusTone}">${esc(m.apiStatus)}</span>
            ${apiCheckBadge(m)}
            <span class="badge badge-${m.connectionType === 'MANUAL' ? 'manual' : 'api'}">${esc(m.connectionType)}</span>
            ${isApi ? `<span class="badge badge-api">${esc(prov ? prov.short : 'API')} · API</span>` : ''}
            ${prov && prov.localBridge ? '<span class="badge badge-ready">로컬 브리지</span>' : ''}
            ${prov && prov.relayOnly ? `<span class="badge badge-${isApi ? 'ok' : 'work'}" title="${esc(prov.reason || '')}">${isApi ? '릴레이 API' : '릴레이 필요'}</span>` : ''}
            ${m.custom ? '<span class="badge badge-ready">직접 추가</span>' : ''}
          </div>
        </div>
        <div class="card-body stack" style="gap:10px">
          <div class="tag-row">${m.roles.map((r) => `<span class="tag">${esc(r)}</span>`).join('')}</div>
          <dl class="kv">
            <dt>AI 상태</dt><dd><div class="tag-row">${memberStatusBadge(m, st)}<span class="small muted">${esc(st.reason || st.hint)}</span></div></dd>
            <dt>담당 프로젝트</dt><dd data-member-projects="${esc(m.id)}">${esc(memberProjectLabel(m))}</dd>
            <dt>권한</dt><dd>${memberPermissionsHtml(m)}</dd>
            <dt>Provider</dt><dd>${esc(m.provider)}</dd>
            <dt>Model / API</dt><dd>${esc(m.model || '—')}${isApi ? `<span class="hint"> · ${esc(prov ? prov.label : 'API')}${prov && prov.freeTier ? ' · 무료 티어' : ''}</span>` : ''}</dd>
            <dt>Endpoint</dt><dd class="mono small">${esc(m.endpoint || '— (수동)')}</dd>
            <dt>링크</dt><dd class="mono small">${
              web
                ? `<a href="${esc(web)}" target="_blank" rel="noopener noreferrer">${esc(web)}</a>`
                : '<span class="muted">—</span>'
            }</dd>
            <dt>API Key</dt><dd>${
              m.connectionType === 'MANUAL'
                ? '<span class="muted small">사용하지 않음</span>'
                : keySet
                  ? '<span class="badge badge-ok">sessionStorage에 있음</span>'
                  : `<span class="badge badge-${isApi ? 'fail' : 'skip'}">${isApi ? '없음 — API 실행 불가' : '없음 (선택)'}</span>`
            }</dd>
            <dt>활성</dt><dd>${m.enabled ? '사용' : '중지'}</dd>
            ${prov && prov.relayOnly && !RELAY.relayConfigured() ? `<dt>릴레이</dt><dd><span class="small">브라우저 직접 호출이 CORS로 막혀 있습니다 — <a href="#/settings">설정 → 무료 릴레이</a>에 Worker URL·팀 패스코드를 넣으면 이 멤버가 API로 실행됩니다.</span></dd>` : ''}
            ${isApi && m.apiCheck ? `<dt>연결 확인</dt><dd><div class="tag-row">${apiCheckBadge(m)}<span class="small muted">${esc(apiCheckLabel(m))}</span></div><div class="hint">${esc(m.apiCheck.message || '')}</div></dd>` : ''}
          </dl>
          <div class="result-box" style="max-height:96px">${esc(m.instructions)}</div>
        </div>
        <div class="card-foot">
          ${web ? `<a class="btn btn-sm btn-ghost" data-ai-open="team" data-member="${esc(m.id)}" href="${esc(web)}" target="_blank" rel="noopener noreferrer">AI 열기 ↗</a>` : ''}
          <button class="btn btn-sm" type="button" data-action="edit-member" data-member="${esc(m.id)}">커넥터 설정</button>
          <div class="page-actions">
            ${
              m.connectionType !== 'MANUAL'
                ? `<button class="btn btn-sm btn-ghost" type="button" data-action="test-member" data-member="${esc(m.id)}">${isApi ? '연결 테스트' : '연결 확인'}</button>`
                : `<span class="hint">COPY PROMPT / PASTE RESULT</span>`
            }
            <button class="btn btn-sm btn-ghost" type="button" data-action="toggle-member" data-member="${esc(m.id)}">${m.enabled ? '중지' : '사용'}</button>
            ${
              m.custom
                ? `<button class="btn btn-sm btn-danger" type="button" data-action="delete-member" data-member="${esc(m.id)}">삭제</button>`
                : ''
            }
          </div>
        </div>
      </div>`;
    })
    .join('');

  const enabledCount = state.team.filter((m) => m.enabled).length;
  return `
    <div class="page-head">
      <div>
        <div class="eyebrow">AI Team &amp; Connectors</div>
        <h1>AI 팀·커넥터</h1>
        <div class="sub">${state.team.length}명의 AI 팀(사용 ${enabledCount}명). MANUAL은 사람이 카드를 옮기고, API는 실제 엔드포인트로 확인합니다.</div>
      </div>
      <div class="page-actions">
        <button class="btn btn-primary" type="button" data-action="new-member">+ AI 멤버 추가</button>
        <button class="btn" type="button" data-action="free-team">0원 무료 AI 팀 세팅</button>
      </div>
    </div>
    <div class="chip-row" id="team-status-summary" style="margin-bottom:12px">
      ${statusCounts
        .map(
          (s) => `<span class="badge badge-${esc(s.tone)}" data-status-count="${esc(s.key)}" title="${esc(s.hint)}">● ${esc(s.key)} · ${esc(s.name)} ${s.count}</span>`,
        )
        .join(' ')}
      <span class="hint">6종 상태는 저장 필드가 아니라 연결 상태·진행 중인 단계·오류에서 렌더 시 계산합니다.</span>
    </div>
    <div class="grid grid-2">${cards}</div>

    ${relayCardHtml()}

    ${localBridgeCardHtml()}

    <div class="card" style="margin-top:14px" id="cors-guide">
      <div class="card-head">
        <h2>무료 API — 브라우저 직접 호출 제약 <span class="count">${LLM.CONSTRAINED_PROVIDERS.length}</span></h2>
        <span class="hint">2026-12-14 직접 측정</span>
      </div>
      <div class="card-body stack" style="gap:10px">
        <p class="small muted" style="margin:0">아래 서비스는 무료 키가 있어도 정적 웹앱(브라우저)에서 직접 호출하면 CORS/인증 문제로 막힙니다. 깨지는 호출 버튼 대신 이유와 키 발급 링크를 남겨 두고, 프록시를 붙일 때 Endpoint만 바꿔 연결합니다.</p>
        <div class="grid grid-2" style="gap:10px">
          ${LLM.CONSTRAINED_PROVIDERS.map(
            (p) => `<div class="connector-box" data-constrained="${esc(p.id)}">
              <div class="connector-box-head">
                <strong>${esc(p.label)}</strong>
                <span class="badge badge-fail">CORS/프록시 필요</span>
              </div>
              <span class="hint mono">${esc(p.endpoint)}</span>
              <div class="tag-row">${p.models.slice(0, 3).map((mm) => `<span class="tag mono">${esc(mm)}</span>`).join('')}</div>
              <div class="hint"><strong>무료:</strong> ${esc(p.freeInfo)}</div>
              <div class="hint"><strong>막힌 이유:</strong> ${esc(p.reason)}</div>
              <div class="hint"><strong>연결하려면:</strong> ${esc(p.proxy)}</div>
              <div class="page-actions">
                <a class="btn btn-sm btn-ghost" href="${esc(p.keysUrl)}" target="_blank" rel="noopener noreferrer">키 발급 안내 ↗</a>
              </div>
            </div>`,
          ).join('')}
        </div>
        <div class="notice warn"><span class="n-icon">💳</span><div><strong>402 결제 함정</strong> — <strong>Mistral</strong>은 무료(Free) 모드에 API 사용량이 없어 키를 만들어도 chat 호출이 402(코드 2314)로 실패하고, <strong>SambaNova</strong>는 결제 수단·크레딧을 넣기 전 모든 호출이 402(PAYMENT_METHOD_REQUIRED)입니다. 카드 없이 쓰려면 Gemini·Groq·OpenRouter·Z.ai·Cohere를 쓰세요.</div></div>
      </div>
    </div>

    <div class="notice" style="margin-top:14px">
      <span class="n-icon">🔒</span>
      <div><strong>키 보관 원칙</strong> — 이 앱은 어떤 API 키도 코드에 넣지 않습니다. 연결에 키가 필요하면 Settings에서 넣고, 그 값은 <span class="code">sessionStorage</span>에만 저장되어 탭을 닫으면 사라집니다. GitHub PAT도 같습니다.</div>
    </div>`;
}

function memberModal(memberId) {
  const m = memberById(state, memberId);
  if (!m) return;
  const isApi = LLM.isApiMember(m);
  const prov = LLM.providerOf(m);
  const keySet = Boolean(LLM.getMemberKey(m.id));
  openModal({
    title: `${m.name} · 커넥터 설정`,
    body: `
      <div class="form-grid">
        <div class="field"><label>이름</label><input class="input" data-mf="name" value="${esc(m.name)}" /></div>
        <div class="field"><label>Provider</label><input class="input" data-mf="provider" value="${esc(m.provider)}" /></div>
        <div class="field span-2"><label>역할 (쉼표로 구분)</label><input class="input" data-mf="roles" value="${esc(m.roles.join(', '))}" /></div>
        <div class="field span-2">
          <label>담당 프로젝트 (비우면 전체 프로젝트)</label>
          <div class="role-chips" data-mf="projects">
            ${state.projects
              .map(
                (p) => `<label class="chip"><input type="checkbox" data-mf="project" value="${esc(p.id)}" ${
                  normalizeAssignedProjectIds(m.assignedProjectIds).includes(p.id) ? 'checked' : ''
                } />${esc(p.name)}</label>`,
              )
              .join('')}
          </div>
          <span class="hint">아무것도 고르지 않으면 전체 프로젝트를 담당합니다. 현재: <strong>${esc(memberProjectLabel(m))}</strong></span>
        </div>
        <div class="field span-2">
          <label>권한</label>
          <div class="role-chips" data-mf="perms">
            ${MEMBER_PERMISSIONS.map((p) => {
              if (p.key === 'canMerge') {
                return `<label class="chip" title="${esc(p.hint)}"><input type="checkbox" data-mf="perm" data-perm="canMerge" disabled />${esc(p.name)} — 항상 불가</label>`;
              }
              const perms = normalizeMemberPermissions(m.permissions);
              return `<label class="chip"><input type="checkbox" data-mf="perm" data-perm="${esc(p.key)}" ${perms[p.key] ? 'checked' : ''} />${esc(p.name)}</label>`;
            }).join('')}
          </div>
          <span class="hint">canMerge는 자동 merge 금지 원칙에 따라 항상 false입니다. 커밋은 언제나 사용자 확인 모달을 거칩니다.</span>
        </div>
        <div class="field"><label>연결 방식</label>
          <select class="select" data-mf="connectionType">
            ${CONNECTION_TYPES.map((t) => `<option value="${t}" ${t === m.connectionType ? 'selected' : ''}>${t}</option>`).join('')}
          </select>
        </div>
        <div class="field"><label>모델</label><input class="input" data-mf="model" list="mf-model-list" value="${esc(m.model || '')}" /><span class="hint">${
          isApi && prov && prov.localBridge
            ? `${esc(prov.label)} 모델 ID를 넣으세요 — 비어 있으면 호출하지 않습니다(모델명을 대신 만들지 않음). 브리지의 /v1/models에서 확인합니다.`
            : isApi
              ? `${esc(prov ? prov.label : 'API')} 모델 ID를 넣습니다 (기본 ${esc(LLM.defaultModelFor(m))}).`
              : '예: Claude Sonnet 4, Gemini 2.5 Pro. API로 연결하면 모델 ID가 필요합니다.'
        }</span></div>
        <datalist id="mf-model-list">${LLM.modelOptions(m).map((x) => `<option value="${esc(x.id)}">${esc(x.label)}</option>`).join('')}</datalist>
        <div class="field span-2"><label>Endpoint</label><input class="input mono" data-mf="endpoint" value="${esc(m.endpoint || '')}" placeholder="https://api.anthropic.com/v1/messages" /><span class="hint">${
          isApi
            ? `${esc(prov.label)} — 이 멤버는 작업 상세에서 [▶ API 실행]으로 실제 호출합니다.${prov.freeTier ? ' 무료 티어 사용 가능.' : ''}`
            : 'API · MCP · WEBHOOK일 때만 사용합니다. 지원 엔드포인트: Anthropic · Gemini · Groq · OpenRouter · OpenAI · xAI Grok.'
        }</span></div>
        <div class="field span-2"><label>바로가기 링크 (URL)</label><input class="input mono" data-mf="webUrl" value="${esc(m.webUrl || '')}" placeholder="https://claude.ai" /><span class="hint">작업 카드·대시보드·AI 팀 카드의 [AI 열기 ↗]가 이 링크를 엽니다. http/https만 저장됩니다.</span></div>
        <div class="field span-2"><label>지시문 (작업 카드에 함께 표시)</label><textarea class="textarea" data-mf="instructions">${esc(m.instructions)}</textarea></div>
        <div class="field"><label>이니셜 (2–3자)</label><input class="input mono" data-mf="initials" maxlength="3" value="${esc(m.initials)}" /></div>
        <div class="field"><label>강조 색</label>
          <div class="accent-field">
            <input class="accent-color" type="color" data-mf="accent" value="${esc(m.accent)}" />
            <div class="swatch-row">${MEMBER_ACCENTS.map((c) => `<button class="swatch" type="button" data-action="pick-edit-accent" data-accent="${esc(c)}" style="background:${esc(c)}" aria-label="${esc(c)}"></button>`).join('')}</div>
          </div>
        </div>
        <div class="field span-2">
          <label class="check"><input type="checkbox" data-mf="enabled" ${m.enabled ? 'checked' : ''} /> 이 멤버를 파이프라인에서 사용</label>
        </div>
      </div>
      ${
        m.connectionType === 'MANUAL'
          ? `<div class="notice"><span class="n-icon">✋</span><div>MANUAL 멤버는 API를 호출하지 않습니다. 작업 카드를 복사해 붙여넣는 방식으로만 동작합니다.</div></div>`
          : `<div class="field">
              <label>API Key (선택 · sessionStorage에만 저장) <span class="badge badge-${keySet ? 'ok' : 'skip'}">${keySet ? '키 있음' : '키 없음'}</span></label>
              <input class="input" type="password" data-mf="apikey" placeholder="${keySet ? '저장됨 — 바꾸려면 새 키를 입력' : isApi ? `${esc(prov.short)} 키` : 'API 키'}" autocomplete="off" />
              <span class="hint">이 값은 localStorage·서버·백업 JSON으로 전송되지 않습니다. 탭을 닫으면 삭제됩니다.</span>
              ${
                isApi
                  ? `<div class="page-actions" style="margin-top:6px">
                       <button class="btn btn-sm" type="button" data-action="test-member" data-member="${esc(m.id)}">연결 테스트</button>
                       <span class="hint">지금 입력한 키(비어 있으면 저장된 키)로 “Reply with OK”를 실제 전송합니다.</span>
                     </div>
                     <div class="test-result" data-test-result hidden></div>`
                  : ''
              }
            </div>`
      }`,
    footer: `
      <button class="btn" type="button" data-action="close-modal">취소</button>
      <button class="btn btn-primary" type="button" data-action="save-member" data-member="${esc(m.id)}">저장</button>`,
  });
}

/** Create-a-member modal: live preview, role chips, auto initials and accent palette. */
function newMemberModal() {
  openModal({
    title: 'AI 멤버 추가',
    wide: true,
    body: `
      <div class="preset-block">
        <span class="hint">자주 부르는 AI — 누르면 이름·Provider·역할·모델·지시문·링크가 채워집니다.</span>
        <div class="chip-row" data-nm="presets">
          ${AI_PRESETS.map((p) => `<button class="chip preset" type="button" data-action="member-preset" data-preset="${esc(p.key)}">${esc(p.name)}</button>`).join('')}
          <button class="chip preset" type="button" data-action="member-preset" data-preset="custom">직접 입력</button>
        </div>
      </div>
      <div class="member-preview">
        <span class="avatar avatar-lg" data-nm-preview="avatar" style="background:${esc(MEMBER_ACCENTS[0])}">AI</span>
        <div class="member-preview-text">
          <strong data-nm-preview="name">새 AI 멤버</strong>
          <span class="hint" data-nm-preview="meta">PLANNER · MANUAL · 모델 미지정</span>
        </div>
      </div>
      <div class="form-grid">
        <div class="field"><label for="nm-name">이름 *</label><input class="input" id="nm-name" data-nm="name" placeholder="예: Claude, Gemini, 까바 피클" autocomplete="off" /></div>
        <div class="field"><label for="nm-provider">Provider</label><input class="input" id="nm-provider" data-nm="provider" placeholder="예: Anthropic, Google, Pickle" autocomplete="off" /></div>
        <div class="field span-2"><label>역할</label>
          <div class="role-chips" data-nm="roles">
            ${ROLE_OPTIONS.map((r) => `<label class="chip"><input type="checkbox" value="${esc(r)}" ${r === 'PLANNER' ? 'checked' : ''} />${esc(r)}</label>`).join('')}
          </div>
          <span class="hint">여러 개를 고를 수 있습니다. 목록에 없는 역할은 아래에 직접 적으세요.</span>
        </div>
        <div class="field span-2"><label for="nm-custom-role">추가 역할 (쉼표로 구분, 선택)</label><input class="input" id="nm-custom-role" data-nm="customRole" placeholder="예: DATA ANALYST, DOC WRITER" autocomplete="off" /></div>
        <div class="field span-2">
          <label>담당 프로젝트 (비우면 전체 프로젝트)</label>
          <div class="role-chips" data-nm="projects">
            ${state.projects
              .map(
                (p) => `<label class="chip"><input type="checkbox" data-nm="project" value="${esc(p.id)}" />${esc(p.name)}</label>`,
              )
              .join('')}
          </div>
          <span class="hint">아무것도 고르지 않으면 전체 프로젝트를 담당합니다.</span>
        </div>
        <div class="field span-2">
          <label>권한</label>
          <div class="role-chips" data-nm="perms">
            ${MEMBER_PERMISSIONS.map((p) => {
              if (p.key === 'canMerge') {
                return `<label class="chip" title="${esc(p.hint)}"><input type="checkbox" data-nm="perm" data-perm="canMerge" disabled />${esc(p.name)} — 항상 불가</label>`;
              }
              return `<label class="chip"><input type="checkbox" data-nm="perm" data-perm="${esc(p.key)}" ${
                DEFAULT_MEMBER_PERMISSIONS[p.key] ? 'checked' : ''
              } />${esc(p.name)}</label>`;
            }).join('')}
          </div>
          <span class="hint">기본값은 읽기·작성·검수·커밋 허용이며, Merge는 자동 merge 금지 원칙에 따라 항상 false입니다.</span>
        </div>
        <div class="field"><label for="nm-connection">연결 방식</label><select class="select" id="nm-connection" data-nm="connectionType">${CONNECTION_TYPES.map((t) => `<option value="${t}">${t}</option>`).join('')}</select></div>
        <div class="field"><label for="nm-model">모델</label><input class="input" id="nm-model" data-nm="model" list="nm-model-list" placeholder="예: claude-sonnet-4-20250514" autocomplete="off" /><span class="hint">Claude를 API로 쓸 때는 모델 ID를 넣습니다.</span></div>
        <datalist id="nm-model-list">${LLM.modelOptions({ connectionType: 'API', endpoint: '' }).map((x) => `<option value="${esc(x.id)}">${esc(x.label)}</option>`).join('')}</datalist>
        <div class="field span-2"><label for="nm-web">바로가기 링크 (URL, 선택)</label><input class="input mono" id="nm-web" data-nm="webUrl" placeholder="https://claude.ai" autocomplete="off" /><span class="hint">http:// 또는 https:// 주소만 저장됩니다. 작업 카드의 [AI 열기 ↗]가 이 링크를 엽니다.</span></div>
        <div class="field span-2" data-nm="endpointField" style="display:none"><label for="nm-endpoint">Endpoint (선택)</label><input class="input mono" id="nm-endpoint" data-nm="endpoint" placeholder="https://api.anthropic.com/v1/messages" autocomplete="off" /><span class="hint">API · MCP · WEBHOOK일 때만 사용합니다. <span class="code">api.anthropic.com</span>을 넣으면 작업 상세에 [▶ API 실행] 버튼이 생깁니다. 키는 설정에서 넣고 sessionStorage에만 저장됩니다.</span></div>
        <div class="field span-2"><label for="nm-instructions">지시문 (이 AI의 역할 프롬프트)</label><textarea class="textarea" id="nm-instructions" data-nm="instructions" placeholder="이 AI가 작업 카드에서 지켜야 할 것 — 말투, 검증 방식, 하지 말아야 할 것"></textarea></div>
        <div class="field"><label for="nm-initials">이니셜 (2–3자)</label><input class="input mono" id="nm-initials" data-nm="initials" maxlength="3" value="AI" autocomplete="off" /></div>
        <div class="field"><label for="nm-accent">강조 색</label>
          <div class="accent-field">
            <input class="accent-color" type="color" id="nm-accent" data-nm="accent" value="${esc(MEMBER_ACCENTS[0])}" />
            <div class="swatch-row">${MEMBER_ACCENTS.map((c) => `<button class="swatch" type="button" data-action="pick-accent" data-accent="${esc(c)}" style="background:${esc(c)}" aria-label="${esc(c)}"></button>`).join('')}</div>
          </div>
        </div>
        <div class="field span-2"><label class="check"><input type="checkbox" data-nm="enabled" checked /> 저장 후 바로 파이프라인에서 사용</label></div>
      </div>
      <div class="notice"><span class="n-icon">➕</span><div>추가한 AI는 작업 상세의 <strong>담당 AI</strong>에서 바로 고를 수 있고, COPY PROMPT에 이 AI의 이름·역할·지시문과 링크가 함께 실립니다. 이름만 적고 Enter를 눌러도 추가됩니다. MANUAL은 API를 호출하지 않습니다. <strong>API(Anthropic)</strong>로 연결한 멤버는 작업 상세에서 <strong>[▶ API 실행]</strong>으로 실제 Messages API를 호출합니다 — 키는 설정에서 넣고 sessionStorage에만 저장됩니다.</div></div>`,
    footer: `<button class="btn" type="button" data-action="close-modal">취소</button>
      <button class="btn btn-primary" type="button" data-action="create-member">AI 멤버 추가</button>`,
    onMount(root) {
      const q = (key) => root.querySelector(`[data-nm="${key}"]`);
      const nameEl = q('name');
      const providerEl = q('provider');
      const initialsEl = q('initials');
      const accentEl = q('accent');
      const connEl = q('connectionType');
      const modelEl = q('model');
      const customRoleEl = q('customRole');
      const endpointField = q('endpointField');
      const endpointEl = q('endpoint');
      const modelListEl = root.querySelector('#nm-model-list');
      const avatarEl = root.querySelector('[data-nm-preview="avatar"]');
      const namePreview = root.querySelector('[data-nm-preview="name"]');
      const metaPreview = root.querySelector('[data-nm-preview="meta"]');
      let initialsTouched = false;

      const refresh = () => {
        const roles = Array.from(root.querySelectorAll('[data-nm="roles"] input:checked'))
          .map((n) => n.value)
          .filter((r) => r !== 'CUSTOM');
        const extra = String(customRoleEl.value || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const all = roles.concat(extra.filter((r) => !roles.includes(r)));
        const conn = connEl.value;
        const model = modelEl.value.trim();
        avatarEl.textContent = normalizeInitials(initialsEl.value, nameEl.value);
        avatarEl.style.background = /^#[0-9a-f]{6}$/i.test(accentEl.value) ? accentEl.value : MEMBER_ACCENTS[0];
        namePreview.textContent = nameEl.value.trim() || '새 AI 멤버';
        metaPreview.textContent = `${all.length ? all.join(' / ') : 'CUSTOM'} · ${conn}${model ? ` · ${model}` : ' · 모델 미지정'}`;
        endpointField.style.display = conn === 'MANUAL' ? 'none' : '';
        if (modelListEl) {
          const prov = LLM.providerForEndpoint(endpointEl.value);
          modelListEl.innerHTML = LLM.modelOptions({ connectionType: 'API', endpoint: endpointEl.value })
            .map((x) => `<option value="${esc(x.id)}">${esc(x.label)}</option>`)
            .join('');
          endpointEl.placeholder = prov ? prov.endpoint : 'https://api.anthropic.com/v1/messages';
        }
      };

      nameEl.addEventListener('input', () => {
        if (!initialsTouched) initialsEl.value = suggestInitials(nameEl.value);
        refresh();
      });
      nameEl.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && !ev.shiftKey) {
          ev.preventDefault();
          actions['create-member']();
        }
      });
      initialsEl.addEventListener('input', () => {
        initialsTouched = true;
        refresh();
      });
      // Listen on the modal itself: openModal() replaces its innerHTML, so
      // listeners die with the modal instead of piling up on #modal-root.
      const modalEl = root.querySelector('.modal');
      if (modalEl) {
        modalEl.addEventListener('input', refresh);
        modalEl.addEventListener('change', refresh);
      }
      refresh();
    },
  });
}

/* ── 0원 무료 AI 팀 프리셋 ──────────────────────────────────────────────── */

function freeTeamPreviewRows() {
  return FREE_TEAM_PRESET.map((p) => {
    const existing = state.team.find(
      (m) => m.connectionType === 'API' && LLM.providerForEndpoint(m.endpoint) && LLM.providerForEndpoint(m.endpoint).id === (LLM.providerForEndpoint(p.endpoint) || {}).id,
    );
    return `<div class="data-row">
      <div class="dr-main">
        <div class="dr-title">${esc(p.name)}</div>
        <div class="dr-sub"><span>${esc(p.roles.join(' / '))}</span><span class="mono">${esc(p.model)}</span></div>
        <div class="hint">${esc(p.note)}</div>
      </div>
      <span class="badge badge-${existing ? 'skip' : 'ok'}">${existing ? `이미 있음 · ${esc(existing.name)}` : '추가 예정'}</span>
    </div>`;
  }).join('');
}

function freeTeamModal() {
  openModal({
    title: '0원 무료 AI 팀 세팅',
    wide: true,
    body: `
      <div class="notice ok"><span class="n-icon">🎁</span><div>카드 등록 없이 무료 티어·Trial 키로 돌릴 수 있는 <strong>역할별 멤버 5명</strong>을 한 번에 세팅합니다. 기존 멤버는 지우지 않고, 이미 같은 프로바이더로 연결된 멤버나 같은 이름이 있으면 건너뜁니다.</div></div>
      <div class="data-list" data-free-team-list>${freeTeamPreviewRows()}</div>
      <div class="notice" style="margin-top:10px"><span class="n-icon">🔑</span><div>추가되는 것은 멤버와 엔드포인트·모델뿐입니다. API 키는 여전히 <a href="#/settings">설정</a>에서 넣고, <span class="code">sessionStorage</span>에만 저장됩니다.</div></div>
      <div class="hint">키를 넣으면 작업 상세의 [▶ API 실행]으로 실행되고, 진행 중인 단계가 429(무료 한도)로 막히면 팀의 다른 무료 멤버로 자동 폴백합니다.</div>`,
    footer: `<button class="btn" type="button" data-action="close-modal">취소</button>
      <button class="btn btn-primary" type="button" data-action="do-free-team">무료 팀 세팅 적용</button>`,
  });
}

/* ── QA ──────────────────────────────────────────────────────────────────── */

function viewQA() {
  const task = taskById(state, ui.qaTaskId) || state.tasks[0];
  if (!task) {
    return `<div class="card"><div class="card-body"><h1>QA할 작업이 없습니다</h1><a class="btn" href="#/command">새 작업 계획</a></div></div>`;
  }
  ui.qaTaskId = task.id;
  const qa = W.qaEnsure(task);
  const totals = W.qaTotals(task);
  const pTotals = W.qaPersonaTotals(task);
  const p = projectById(state, task.projectId);

  const rows = QA_CHECKLIST.map((item, i) => {
    const cur = qa.checklist.find((c) => c.key === item.key) || { status: 'PENDING', note: '' };
    const cls = cur.status === 'PASS' ? 'pass' : cur.status === 'FAIL' ? 'fail' : cur.status === 'WARNING' ? 'warning' : cur.status === 'N/A' ? 'na' : '';
    const seg = [
      ['PASS', 'on-pass'],
      ['FAIL', 'on-fail'],
      ['WARNING', 'WARN'],
      ['N/A', 'on-na'],
    ]
      .map(([val, clsOn]) => {
        const on = cur.status === val ? (val === 'WARNING' ? 'on-warn' : clsOn) : '';
        return `<button type="button" class="${on}" data-action="qa-set" data-task="${esc(task.id)}" data-key="${esc(item.key)}" data-status="${esc(val)}">${esc(val === 'WARNING' ? 'WARN' : val)}</button>`;
      })
      .join('');
    return `
      <div class="check-row ${cls}">
        <div class="cr-label"><span class="cr-num">${String(i + 1).padStart(2, '0')}</span>${esc(item.label)}
          <input class="input" style="padding:4px 8px;font-size:11.5px;flex:0 1 150px;width:auto;min-width:80px" data-input="qa-note" data-task="${esc(task.id)}" data-key="${esc(item.key)}" placeholder="메모" value="${esc(cur.note || '')}" />
        </div>
        <div class="seg">${seg}</div>
      </div>`;
  }).join('');

  const issues = qa.issues
    .map(
      (i) => `
      <div class="issue sev-${esc(i.severity)}">
        <div class="i-head">
          <label class="check" style="gap:6px">
            <input type="checkbox" data-issue-check="${esc(i.id)}" ${i.selected ? 'checked' : ''} />
            <span class="i-title">${esc(i.problem || '(제목 없음)')}</span>
          </label>
          <div class="tag-row">
            <span class="badge badge-${i.severity === 'CRITICAL' || i.severity === 'HIGH' ? 'fail' : i.severity === 'MEDIUM' ? 'medium' : 'low'}">${esc(i.severity)}</span>
            <button class="btn btn-sm btn-ghost" type="button" data-action="del-issue" data-task="${esc(task.id)}" data-issue="${esc(i.id)}">삭제</button>
          </div>
        </div>
        <div class="i-meta">
          <span>FILE ${esc(i.file || '미지정')}</span>
          <span>${esc(fmtDate(i.createdAt))}</span>
        </div>
        <div class="small">${esc(i.description || '')}</div>
        ${
          i.steps
            ? `<div class="small muted rev-echo" style="white-space:pre-wrap">재현 경로: ${esc(i.steps)}</div>`
            : `<div class="small muted">재현 경로: 미기재</div>`
        }
        ${i.suggestedFix ? `<div class="small muted">제안: ${esc(i.suggestedFix)}</div>` : ''}
      </div>`,
    )
    .join('');

  return `
    <div class="page-head">
      <div>
        <div class="eyebrow">QA System · Pickle 2</div>
        <h1>QA 시스템</h1>
        <div class="sub">15항목 체크리스트 → PASS/FAIL/WARNING 판정 → 이슈 기록 → 수정 작업(ChatGPT 분석 → Pickle 1 수정) 생성.</div>
      </div>
      <div class="page-actions">
        <select class="select qa-task-select" data-change="qa-task">
          ${state.tasks.map((t) => `<option value="${esc(t.id)}" ${t.id === task.id ? 'selected' : ''}>${esc(t.id)} · ${esc(t.title)}</option>`).join('')}
        </select>
      </div>
    </div>

    <div class="grid grid-kpi" style="margin-bottom:14px">
      ${[
        { l: 'PASS', v: totals.PASS, c: 'ok' },
        { l: 'FAIL', v: totals.FAIL, c: 'fail' },
        { l: 'WARNING', v: totals.WARNING, c: 'work' },
        { l: '미확인', v: totals.PENDING, c: 'skip' },
        { l: '판정', v: qa.verdict || '—', c: qa.verdict === 'PASS' ? 'ok' : qa.verdict === 'FAIL' ? 'fail' : 'skip' },
      ]
        .map(
          (k) => `<div class="kpi"><div class="k-label"><span>${esc(k.l)}</span></div>
          <div class="k-value" style="color:var(--${k.c === 'ok' ? 'ok' : k.c === 'fail' ? 'err' : k.c === 'work' ? 'warn' : 'muted'})">${esc(k.v)}</div></div>`,
        )
        .join('')}
    </div>

    <div class="split">
      <div class="stack">
        <div class="card">
          <div class="card-head">
            <h2>체크리스트 <span class="count">${esc(task.id)}</span></h2>
            <span class="hint">${esc(p ? p.name : '')}</span>
          </div>
          <div class="card-body stack" style="gap:6px">${rows}</div>
          <div class="card-foot">
            <div class="verdict-bar" style="flex:1;border:none;padding:0;background:transparent">
              <span class="label">판정</span>
              <button class="btn btn-sm" type="button" data-action="qa-verdict" data-task="${esc(task.id)}" data-verdict="PASS">PASS</button>
              <button class="btn btn-sm" type="button" data-action="qa-verdict" data-task="${esc(task.id)}" data-verdict="WARNING">WARNING</button>
              <button class="btn btn-sm btn-danger" type="button" data-action="qa-verdict" data-task="${esc(task.id)}" data-verdict="FAIL">FAIL</button>
              <button class="btn btn-sm btn-ghost" type="button" data-action="promote-memory" data-task="${esc(task.id)}" data-kind="auto">프로젝트 메모리로 승격</button>
            </div>
            <span class="hint">${qa.checkedAt ? `최근 판정 ${esc(fmtDate(qa.checkedAt))}` : '아직 판정 없음'}</span>
          </div>
        </div>

        <div class="card" id="qa-personas">
          <div class="card-head">
            <h2>모바일 페르소나 4종 <span class="count">${pTotals.PASS}/${qa.personas.length} PASS</span></h2>
            <span class="hint">${esc(p ? p.name : '')} · 판정은 이 작업에 저장됩니다</span>
          </div>
          <div class="card-body stack" style="gap:6px">
            ${qa.personas
              .map((row, i) => {
                const def = QA_PERSONAS.find((d) => d.key === row.key) || { label: row.key, hint: '' };
                const cls =
                  row.status === 'PASS'
                    ? 'pass'
                    : row.status === 'FAIL'
                      ? 'fail'
                      : row.status === 'WARNING'
                        ? 'warning'
                        : row.status === 'N/A'
                          ? 'na'
                          : '';
                const seg = [
                  ['PASS', 'on-pass'],
                  ['FAIL', 'on-fail'],
                  ['WARNING', 'on-warn'],
                  ['N/A', 'on-na'],
                ]
                  .map(
                    ([val, on]) =>
                      `<button type="button" class="${row.status === val ? on : ''}" data-action="qa-persona" data-task="${esc(
                        task.id,
                      )}" data-key="${esc(row.key)}" data-status="${esc(val)}">${esc(val === 'WARNING' ? 'WARN' : val)}</button>`,
                  )
                  .join('');
                return `<div class="check-row persona-row ${cls}" data-persona="${esc(row.key)}">
                  <div class="cr-label"><span class="cr-num">${String(i + 1).padStart(2, '0')}</span>
                    <span class="persona-label">${esc(def.label)}
                      <input class="input" style="padding:4px 8px;font-size:11.5px;flex:0 1 150px;width:auto;min-width:80px" data-input="qa-persona-note" data-task="${esc(
                        task.id,
                      )}" data-key="${esc(row.key)}" placeholder="확인 메모" value="${esc(row.note || '')}" />
                    </span>
                  </div>
                  <div class="seg">${seg}</div>
                  <div class="hint persona-hint">${esc(def.hint)}</div>
                </div>`;
              })
              .join('')}
          </div>
        </div>
      </div>

      <div class="stack">
        <div class="card">
          <div class="card-head"><h2>이슈 기록</h2><span class="count">${qa.issues.length}건</span></div>
          <div class="card-body stack" style="gap:8px">
            <div class="field"><label>Problem</label><input class="input" id="iss-problem" placeholder="예: 모바일에서 렌즈 카드가 잘림" /></div>
            <div class="form-grid">
              <div class="field"><label>Severity</label>
                <select class="select" id="iss-severity">${ISSUE_SEVERITY.map((s) => `<option value="${s}" ${s === 'MEDIUM' ? 'selected' : ''}>${s}</option>`).join('')}</select>
              </div>
              <div class="field"><label>File</label><input class="input mono" id="iss-file" placeholder="fx/index.css" /></div>
            </div>
            <div class="field"><label>Description</label><textarea class="textarea" id="iss-desc" placeholder="증상·재현 조건" style="min-height:60px"></textarea></div>
            <div class="field"><label for="iss-steps">재현 경로 (Steps to Reproduce)</label><textarea class="textarea" id="iss-steps" placeholder="1) #/qa에서 이 작업 선택&#10;2) 390px로 화면을 좀힘&#10;3) 비교 카드가 잘리는 것을 확인" style="min-height:88px"></textarea><span class="hint">이 순서와 테스트 기준(수용 기준)이 Create Fix Task로 만든 작업의 설명·단계·카드에 함께 넘어갑니다.</span></div>
            <div class="field"><label>Suggested Fix</label><input class="input" id="iss-fix" placeholder="min-width:0 + overflow-wrap 적용" /></div>
            <button class="btn btn-block" type="button" data-action="add-issue" data-task="${esc(task.id)}">이슈 추가</button>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h2>수정 작업 루프</h2></div>
          <div class="card-body stack" style="gap:8px">
            ${
              issues
                ? `<div class="stack" style="gap:8px">${issues}</div>`
                : `<div class="empty small">기록된 이슈가 없습니다. FAIL 항목이 있으면 이슈로 남기세요.</div>`
            }
          </div>
          <div class="card-foot">
            <span class="hint">선택한 이슈로 ChatGPT 분석 → Pickle 1 수정 → QA 재검증 작업을 만듭니다.</span>
            <button class="btn btn-sm btn-primary" type="button" data-action="create-fix" data-task="${esc(task.id)}">Create Fix Task</button>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h2>판정 메모</h2></div>
          <div class="card-body">
            <div class="field">
              <textarea class="textarea" data-input="qa-verdict-note" data-task="${esc(task.id)}" placeholder="판정 근거 한두 줄">${esc(qa.verdictNote || '')}</textarea>
              <span class="hint">판정 버튼을 누르면 이 메모가 함께 저장됩니다.</span>
            </div>
          </div>
        </div>
      </div>
    </div>`;
}

/* ── GitHub ──────────────────────────────────────────────────────────────── */

function viewGitHub() {
  const p = projectById(state, ui.ghProjectId) || state.projects[0];
  if (!p) {
    return `<div class="card"><div class="card-body"><h1>프로젝트가 없습니다</h1><a class="btn" href="#/projects">프로젝트 추가</a></div></div>`;
  }
  ui.ghProjectId = p.id;
  const cache = ui.gh[p.id] || {};
  const d = cache.data;
  const token = GH.hasToken();

  const tabs = [
    ['overview', '개요'],
    ['workflow', '워크플로 (PR)'],
    ['branches', '브랜치'],
    ['commits', '커밋'],
    ['issues', '이슈·PR'],
    ['releases', '릴리스'],
    ['actions', 'Actions'],
    ['docs', 'AI 문서'],
  ];

  let body = '';
  if (ui.ghTab === 'workflow') {
    body = wfCard(p);
  } else if (cache.loading) {
    body = `<div class="empty"><span class="e-mark">⟳</span>GitHub에서 실제 데이터를 불러오는 중…</div>`;
  } else if (cache.error) {
    body = `<div class="notice err"><span class="n-icon">✕</span><div><strong>${esc(cache.error)}</strong>${
      cache.hint ? `<br />${esc(cache.hint)}` : ''
    }</div></div>
      <div class="page-actions" style="margin-top:10px">
        <button class="btn" type="button" data-action="gh-load" data-project="${esc(p.id)}" data-force="1">다시 시도</button>
      </div>`;
  } else if (!d) {
    body = `<div class="empty"><span class="e-mark">◇</span>불러오기 버튼을 누르면 공개 저장소 정보를 읽어옵니다.</div>`;
  } else {
    body = ghTabContent(p, d, ui.ghTab);
  }

  const info = d && d.info;
  return `
    <div class="page-head">
      <div>
        <div class="eyebrow">GitHub &amp; Docs</div>
        <h1>GitHub·문서</h1>
        <div class="sub">공개 저장소는 토큰 없이 읽습니다. 실제 api.github.com 응답만 표시하고, 없는 것을 있는 것처럼 그리지 않습니다.</div>
      </div>
      <div class="page-actions">
        <select class="select" style="width:auto;min-width:200px" data-change="gh-project">
          ${state.projects.map((x) => `<option value="${esc(x.id)}" ${x.id === p.id ? 'selected' : ''}>${esc(x.name)} · ${esc(x.repo)}</option>`).join('')}
        </select>
        <button class="btn" type="button" data-action="gh-load" data-project="${esc(p.id)}" data-force="1">불러오기</button>
      </div>
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="card-head">
        <h2>${esc(p.owner)}/${esc(p.repo)} <span class="count">${esc(p.branch)}</span></h2>
        <div class="tag-row">
          <span class="badge badge-${token ? 'ok' : 'skip'}">${token ? 'PAT 있음 (sessionStorage)' : '공개 읽기 (토큰 없음)'}</span>
          ${d && d.rate ? `<span class="badge badge-idle">API 잔여 ${d.rate.remaining}/${d.rate.limit}</span>` : ''}
        </div>
      </div>
      <div class="card-body">
        ${
          info
            ? `<div class="grid grid-2" style="gap:12px">
                <div>
                  <p style="font-size:12.5px;color:var(--text-2)">${esc(info.description || '(설명 없음)')}</p>
                  <div class="tag-row" style="margin-top:8px">
                    <span class="tag">${esc(info.language || '—')}</span>
                    <span class="tag">★ ${info.stars}</span>
                    <span class="tag">forks ${info.forks}</span>
                    <span class="tag">open issues ${info.openIssues}</span>
                    ${info.private ? '<span class="tag">private</span>' : '<span class="tag">public</span>'}
                  </div>
                </div>
                <dl class="kv">
                  <dt>기본 브랜치</dt><dd class="mono">${esc(info.defaultBranch)}</dd>
                  <dt>마지막 푸시</dt><dd>${esc(fmtDate(info.pushedAt))} · ${esc(timeAgo(info.pushedAt))}</dd>
                  <dt>저장소</dt><dd><a href="${esc(info.htmlUrl)}" target="_blank" rel="noopener">${esc(info.fullName)}</a></dd>
                </dl>
              </div>`
            : `<p class="muted small">저장소 정보를 아직 불러오지 않았습니다.</p>`
        }
        <div class="tabs" style="margin-top:12px">
          ${tabs.map(([key, label]) => `<button type="button" class="${ui.ghTab === key ? 'is-on' : ''}" data-action="gh-tab" data-tab="${key}">${esc(label)}</button>`).join('')}
        </div>
      </div>
    </div>

    ${
      ui.ghTab === 'workflow'
        ? `<div>${body}</div>`
        : `<div class="card">
      <div class="card-body stack">${body}</div>
    </div>`
    }`;
}

function ghTabContent(p, d, tab) {
  if (tab === 'branches') {
    return d.branches.length
      ? `<div class="data-list">${d.branches
          .map(
            (b) => `<div class="data-row"><div class="dr-main"><div class="dr-title mono">${esc(b.name)}</div><div class="dr-sub">${esc(b.sha)}</div></div>
            <span class="badge badge-${b.name === p.branch ? 'ok' : 'idle'}">${b.name === p.branch ? 'default' : 'branch'}</span></div>`,
          )
          .join('')}</div>`
      : `<div class="empty small">브랜치 정보를 불러오지 못했습니다.</div>`;
  }
  if (tab === 'commits') {
    return d.commits.length
      ? `<div class="data-list">${d.commits
          .map(
            (c) => `<div class="data-row"><div class="dr-main">
              <div class="dr-title">${esc(c.message)}</div>
              <div class="dr-sub"><span class="sha">${esc(c.short)}</span><span>${esc(c.author)}</span><span>${esc(fmtDate(c.date))}</span></div>
            </div><a class="btn btn-sm btn-ghost" href="${esc(c.url)}" target="_blank" rel="noopener">열기</a></div>`,
          )
          .join('')}</div>`
      : `<div class="empty small">커밋이 없거나 불러오지 못했습니다.</div>`;
  }
  if (tab === 'issues') {
    return `
      <div class="section-title">Pull Requests <span class="count">${d.pulls.length}</span></div>
      ${
        d.pulls.length
          ? `<div class="data-list">${d.pulls
              .map(
                (x) => `<div class="data-row"><div class="dr-main">
                  <div class="dr-title">#${x.number} ${esc(x.title)}</div>
                  <div class="dr-sub"><span>${esc(x.user)}</span><span>·</span><span>${esc(x.head)} → ${esc(x.base)}</span><span>·</span><span>${esc(x.mergedAt ? `merged ${fmtDate(x.mergedAt)}` : x.state)}</span></div>
                </div><a class="btn btn-sm btn-ghost" href="${esc(x.url)}" target="_blank" rel="noopener">열기</a></div>`,
              )
              .join('')}</div>`
          : `<div class="empty small">PR이 없습니다.</div>`
      }
      <div class="section-title" style="margin-top:8px">Issues <span class="count">${d.issues.length}</span></div>
      ${
        d.issues.length
          ? `<div class="data-list">${d.issues
              .map(
                (x) => `<div class="data-row"><div class="dr-main">
                  <div class="dr-title">#${x.number} ${esc(x.title)}</div>
                  <div class="dr-sub"><span>${esc(x.user)}</span><span>·</span><span>${esc(x.state)}</span><span>·</span><span>${esc(fmtDate(x.createdAt, false))}</span></div>
                </div><a class="btn btn-sm btn-ghost" href="${esc(x.url)}" target="_blank" rel="noopener">열기</a></div>`,
              )
              .join('')}</div>`
          : `<div class="empty small">이슈가 없습니다.</div>`
      }`;
  }
  if (tab === 'releases') {
    return d.releases.length
      ? `<div class="data-list">${d.releases
          .map(
            (r) => `<div class="data-row"><div class="dr-main"><div class="dr-title">${esc(r.tag)} ${esc(r.name || '')}</div>
            <div class="dr-sub"><span>${esc(fmtDate(r.publishedAt, false))}</span>${r.prerelease ? '<span>· prerelease</span>' : ''}</div></div>
            <a class="btn btn-sm btn-ghost" href="${esc(r.url)}" target="_blank" rel="noopener">열기</a></div>`,
          )
          .join('')}</div>`
      : `<div class="empty small">릴리스가 없습니다(또는 API 권한 없음).</div>`;
  }
  if (tab === 'actions') {
    return d.runs.length
      ? `<div class="data-list">${d.runs
          .map((r) => {
            const ok = r.conclusion === 'success';
            const bad = ['failure', 'cancelled', 'timed_out'].includes(r.conclusion);
            return `<div class="data-row"><div class="dr-main">
              <div class="dr-title">${esc(r.name)} <span class="badge badge-${ok ? 'ok' : bad ? 'fail' : 'work'}">${esc(r.conclusion || r.status || '—')}</span></div>
              <div class="dr-sub"><span>${esc(r.branch || '')}</span><span>·</span><span>${esc(r.event)}</span><span>·</span><span>${esc(fmtDate(r.createdAt))}</span></div>
            </div><a class="btn btn-sm btn-ghost" href="${esc(r.url)}" target="_blank" rel="noopener">열기</a></div>`;
          })
          .join('')}</div>`
      : `<div class="empty small">워크플로 실행 기록이 없거나 Actions 권한이 없습니다.</div>`;
  }
  if (tab === 'docs') return ghDocs(p, d);

  // overview
  return `
    <div class="grid grid-2">
      <div>
        <div class="section-title">최근 커밋</div>
        ${
          d.commits.length
            ? `<div class="data-list">${d.commits
                .slice(0, 5)
                .map(
                  (c) => `<div class="data-row"><div class="dr-main"><div class="dr-title">${esc(c.message)}</div>
                  <div class="dr-sub"><span class="sha">${esc(c.short)}</span><span>${esc(fmtDate(c.date))}</span></div></div></div>`,
                )
                .join('')}</div>`
            : `<div class="empty small">커밋 없음</div>`
        }
      </div>
      <div>
        <div class="section-title">AI 문서</div>
        ${
          d.docs.length
            ? `<div class="data-list">${d.docs
                .map(
                  (f) => `<div class="data-row"><div class="dr-main"><div class="dr-title mono">${esc(f.path)}</div>
                  <div class="dr-sub">${bytes(f.size)}</div></div>
                  <button class="btn btn-sm" type="button" data-action="gh-doc" data-project="${esc(p.id)}" data-path="${esc(f.path)}">열기</button></div>`,
                )
                .join('')}</div>`
            : `<div class="empty small">AI/ 폴더에 문서가 없습니다.</div>`
        }
        <div class="notice" style="margin-top:10px"><span class="n-icon">📄</span><div>AI/MASTER.md · CURRENT_TASK.md · DESIGN.md · UX.md · TECHNICAL.md · CHANGELOG.md 를 읽고 편집할 수 있습니다.</div></div>
      </div>
    </div>`;
}

function ghDocs(p, d) {
  const doc = ui.doc && ui.doc.projectId === p.id ? ui.doc : null;
  const files = d.docs || [];
  const list = files.length
    ? `<div class="data-list">${files
        .map(
          (f) => `<button class="data-row" type="button" style="text-align:left;border:none;cursor:pointer" data-action="gh-doc" data-project="${esc(p.id)}" data-path="${esc(f.path)}">
            <div class="dr-main"><div class="dr-title mono">${esc(f.path)}</div><div class="dr-sub">${bytes(f.size)}${doc && doc.path === f.path ? ' · 열림' : ''}</div></div>
            <span class="badge badge-${doc && doc.path === f.path ? 'ok' : 'idle'}">${doc && doc.path === f.path ? 'VIEW' : 'OPEN'}</span>
          </button>`,
        )
        .join('')}</div>`
    : `<div class="empty small">이 저장소에는 AI/ 문서가 없습니다. 저장소에 AI/MASTER.md 등을 만들면 여기에서 바로 읽고 편집할 수 있습니다.</div>`;

  let editor = '';
  if (doc) {
    if (doc.loading) {
      editor = `<div class="empty"><span class="e-mark">⟳</span>${esc(doc.path)} 불러오는 중…</div>`;
    } else if (doc.error) {
      editor = `<div class="notice err"><span class="n-icon">✕</span><div>${esc(doc.error)}${doc.hint ? `<br />${esc(doc.hint)}` : ''}</div></div>`;
    } else {
      editor = `
        <div class="stack" style="gap:8px">
          <div class="tag-row">
            <span class="tag mono">${esc(doc.path)}</span>
            <span class="tag">${esc(bytes(doc.draft.length))}</span>
            ${doc.sha ? `<span class="tag">sha ${esc(String(doc.sha).slice(0, 7))}</span>` : ''}
            <span class="tag">${doc.fetchedAt ? esc(timeAgo(doc.fetchedAt)) : ''}</span>
          </div>
          <textarea class="textarea textarea-prompt" data-input="doc-draft" spellcheck="false">${esc(doc.draft)}</textarea>
          <div class="page-actions">
            <button class="btn btn-sm" type="button" data-action="doc-copy">클립보드 복사</button>
            <button class="btn btn-sm" type="button" data-action="doc-save-local">로컬에 저장</button>
            <button class="btn btn-sm btn-ghost" type="button" data-action="doc-download">.md 다운로드</button>
            <button class="btn btn-sm btn-primary" type="button" data-action="doc-push" ${GH.hasToken() ? '' : 'disabled title="PAT 필요"'}>GitHub에 반영</button>
          </div>
          <p class="hint">로컬 저장은 이 브라우저의 localStorage에만 기록합니다. GitHub 반영은 Settings의 PAT(sessionStorage)가 있어야 하며, 실제 커밋이 만들어집니다.</p>
        </div>`;
    }
  } else {
    editor = `<div class="empty"><span class="e-mark">📄</span>왼쪽에서 문서를 선택하세요.</div>`;
  }

  return `<div class="grid" style="grid-template-columns:minmax(0,240px) minmax(0,1fr);gap:14px">
      <div class="stack" style="gap:8px">${list}</div>
      <div>${editor}</div>
    </div>`;
}

/* ── GitHub: file → edit → diff → commit/PR workflow ─────────────────────── */

const WF_MAX_EDIT_CHARS = 400 * 1024;
const WF_DIFF_MAX_LINES = 600;

function wfOnScreen() {
  return routeParts()[0] === 'github' && ui.ghTab === 'workflow';
}

function wfStamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

/** Branch name from a file name: "js/app.js" → "app-js". */
function wfSlug(path) {
  const base = String(path || '').split('/').pop() || 'file';
  const slug = base
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'file';
}

/** Git ref rules we can check before asking GitHub (server errors stay authoritative). */
function validBranchName(name) {
  const n = String(name || '').trim();
  if (!n || n.length > 200) return false;
  if (n.startsWith('/') || n.endsWith('/') || n.endsWith('.') || n.endsWith('.lock')) return false;
  if (n.includes('..') || n.includes('//') || n.includes('@{') || n.includes('\\')) return false;
  if (/[\s~^:?*[\]]/.test(n)) return false;
  if (n.split('/').some((seg) => !seg || seg.startsWith('.') || seg.endsWith('.lock'))) return false;
  return /^[A-Za-z0-9._/-]+$/.test(n);
}

function wfGet(p) {
  if (!ui.wf || ui.wf.projectId !== p.id) {
    ui.wf = {
      projectId: p.id,
      branch: p.branch || '',
      branches: [],
      branchesTried: false,
      branchesLoading: false,
      dir: '',
      dirTriedKey: '',
      dirLoading: false,
      dirError: '',
      dirHint: '',
      dirAt: 0,
      entries: [],
      file: '',
      original: '',
      draft: '',
      sha: '',
      fileLoading: false,
      fileError: '',
      fileHint: '',
      fileAt: 0,
      mode: 'branch',
      newBranch: '',
      message: '',
      prTitle: '',
      prBody: '',
      auto: { branch: true, message: true, title: true, body: true },
      source: '',
      intent: '',
      pendingDraft: '',
      fromTask: '',
      fromStep: 0,
      busy: false,
      error: '',
      result: null,
      // v1.10.0 (Phase 6) — AI 코드 수정 요청 상태(세션 메모리)
      ai: null, // { status:'running'|'done'|'error', memberId, memberName, raw, parsed, applied, error, ... }
      aiMember: '',
      aiInstruction: '',
    };
  }
  return ui.wf;
}

function wfSuggest(wf) {
  const base = (wf.file || '').split('/').pop() || 'file';
  const kind = /\.(md|markdown|txt)$/i.test(base) ? 'docs' : 'feat';
  wf.newBranch = `feature/update-${wfSlug(wf.file)}-${wfStamp()}`;
  wf.message = `${kind}: ${base} 업데이트 (AI OFFICE)`;
  wf.prTitle = `[AI OFFICE] ${base} 업데이트`;
  wf.prBody = wfDefaultPrBody(wf, wfStats(wf));
  wf.auto = { branch: true, message: true, title: true, body: true };
}

function wfDefaultPrBody(wf, stats) {
  return [
    '## 변경 파일',
    `- \`${wf.file}\``,
    '',
    '## Diff',
    `- +${stats.added} / -${stats.removed}`,
    '',
    '## 요약',
    '- AI OFFICE에서 편집한 내용을 반영합니다.',
    '',
    '## 검증',
    '- (검증 내용을 적어 주세요)',
  ].join('\n');
}

/** PR body prefilled from a task step (the result the workflow was sent with). */
function wfTaskPrBody(task, step, wf) {
  const excerpt = String(step.result || '')
    .split('\n')
    .slice(0, 24)
    .join('\n')
    .slice(0, 1800);
  return [
    '## 작업',
    `- ${task.id} · ${step.name} (${step.index}단계) — ${task.title}`,
    `- 프로젝트: ${task.projectId || '-'}`,
    '',
    '## 변경 파일',
    `- \`${wf.file || '(파일 미선택)'}\``,
    '',
    '## 반영 내용 (${step.name} 결과)',
    excerpt ? excerpt.replace(/^/gm, '> ') : '> (결과 없음)',
    '',
    '## 검증',
    '- (검증 내용을 적어 주세요)',
  ].join('\n');
}

function wfChanged(wf) {
  return Boolean(wf.file) && wf.draft !== wf.original;
}

/** Token / API-key labels added by this edit (the pattern list lives in github.js). */
function wfSecrets(wf) {
  return GH.newSecrets(wf.original, wf.draft);
}

function wfSecretBanner(labels) {
  return `<div class="notice err wf-secret"><span class="n-icon">⛔</span><div><strong>시크릿 의심 패턴이 감지되어 커밋·PR을 차단했습니다.</strong><br />${labels
    .map((l) => `<code>${esc(l)}</code>`)
    .join(' · ')} — 값을 지우거나 환경변수·시크릿 저장소로 옮긴 뒤 다시 시도하세요.</div></div>`;
}

/** UTF-8 byte length (the size GitHub stores), not JavaScript code units. */
function wfSize(text) {
  try {
    return new TextEncoder().encode(String(text || '')).length;
  } catch (err) {
    return String(text || '').length;
  }
}

function wfStats(wf) {
  return D.diffStats(D.diffLines(wf.original, wf.draft));
}

function wfStageBar(wf) {
  const changed = wfChanged(wf);
  const stages = [
    { n: 1, name: '파일 확인', done: Boolean(wf.file) },
    { n: 2, name: '수정안', done: changed },
    { n: 3, name: 'Diff', done: changed },
    { n: 4, name: '커밋·PR', done: Boolean(wf.result) },
  ];
  const current = stages.find((s) => !s.done);
  return stages
    .map(
      (s) => `<span class="wf-stage ${s.done ? 'done' : s === current ? 'current' : ''}"><b>${s.done ? '✓' : s.n}</b>${esc(s.name)}</span>`,
    )
    .join('');
}

function wfBranchOptions(p, wf) {
  const names = wf.branches.length ? wf.branches.slice() : [p.branch];
  if (wf.branch && !names.includes(wf.branch)) names.unshift(wf.branch);
  return names
    .map((n) => `<option value="${esc(n)}" ${n === wf.branch ? 'selected' : ''}>${esc(n)}</option>`)
    .join('');
}

function wfBreadcrumb(p, wf) {
  const parts = wf.dir ? wf.dir.split('/') : [];
  const crumbs = [`<button class="wf-crumb" type="button" data-action="wf-dir" data-path="">${esc(p.repo)}</button>`];
  parts.forEach((seg, i) => {
    crumbs.push('<span class="wf-sep">/</span>');
    crumbs.push(
      `<button class="wf-crumb mono" type="button" data-action="wf-dir" data-path="${esc(parts.slice(0, i + 1).join('/'))}">${esc(seg)}</button>`,
    );
  });
  return `<div class="wf-crumbs">${crumbs.join('')}<span class="tag wf-branch-tag" title="현재 브랜치">${esc(wf.branch || p.branch)}</span></div>`;
}

function wfBrowserBody(wf) {
  if (wf.dirLoading) {
    return `<div class="empty small"><span class="e-mark">⟳</span>폴더를 불러오는 중…</div>`;
  }
  if (wf.dirError) {
    return `<div class="notice err"><span class="n-icon">✕</span><div><strong>${esc(wf.dirError)}</strong>${
      wf.dirHint ? `<br />${esc(wf.dirHint)}` : ''
    }</div></div><button class="btn btn-sm" type="button" data-action="wf-refresh">다시 시도</button>`;
  }
  if (!wf.entries.length) {
    return `<div class="empty small">표시할 항목이 없습니다. 비공개 저장소는 설정의 PAT가 필요합니다.</div>`;
  }
  const rows = [];
  if (wf.dir) {
    const parent = wf.dir.split('/').slice(0, -1).join('/');
    rows.push(
      `<button class="wf-file is-dir" type="button" data-action="wf-dir" data-path="${esc(parent)}"><span aria-hidden="true">↰</span><span class="wf-name">..</span><span class="wf-meta">상위</span></button>`,
    );
  }
  wf.entries.forEach((f) => {
    const isDir = f.type === 'dir';
    const on = !isDir && wf.file === f.path;
    rows.push(
      `<button class="wf-file ${isDir ? 'is-dir' : ''} ${on ? 'on' : ''}" type="button" data-action="${
        isDir ? 'wf-dir' : 'wf-open'
      }" data-path="${esc(f.path)}" ${on ? 'aria-current="true"' : ''}>
        <span aria-hidden="true">${isDir ? '📁' : '📄'}</span>
        <span class="wf-name mono">${esc(f.name)}</span>
        <span class="wf-meta">${isDir ? '폴더' : bytes(f.size)}</span>
      </button>`,
    );
  });
  return `<div class="wf-files" role="list">${rows.join('')}</div>`;
}

function wfResultOptions(wf) {
  const opts = [];
  state.tasks.forEach((t) => {
    (t.steps || []).forEach((s) => {
      if ((s.result || '').trim()) {
        opts.push({ id: `${t.id}::${s.index}`, label: `${t.id} · ${s.index}단계 ${s.name}` });
      }
    });
  });
  const items = opts.length
    ? opts.slice(0, 30).map((o) => `<option value="${esc(o.id)}" ${wf.source === o.id ? 'selected' : ''}>${esc(o.label)}</option>`).join('')
    : '<option value="">저장된 AI 결과 없음</option>';
  return `<select class="select" style="width:auto;max-width:230px" data-change="wf-source" aria-label="작업 결과">${items}</select>`;
}

/* ── v1.8.0 (Phase 3) · 워크플로 파일 락 보호 ───────────────────────────── */

/** 이 워크플로 파일을 다른 작업이 락 중인가(락 객체 또는 null). */
function wfLock(p, wf) {
  if (!p || !wf || !wf.file) return null;
  const lock = LOCKS.lockOf(state, p.id, wf.file);
  if (!lock) return null;
  if (wf.fromTask && lock.taskId === wf.fromTask) return null;
  return lock;
}

function wfLockNotice(p, wf, lock) {
  return `<div class="notice warn wf-lock-block"><span class="n-icon">🔒</span><div>
    <strong>${esc(wf.file)} 은(는) 작업 ${esc(lock.taskId)}${lock.stepIndex ? ` ${esc(String(lock.stepIndex))}단계` : ''}이(가) 락 중입니다.</strong>
    <div class="hint">단일 브라우저 락(localStorage) — 이 브라우저의 탭끼리만 유효합니다. 만료까지 ${esc(LOCKS.formatLockRemaining(lock))} 남음.</div>
    <div class="hint">다른 작업이 쓰는 파일은 덮어쓰지 않도록 편집·커밋을 막았습니다. 의견만 남기려면 메모를, 직접 고치려면 락을 해제하세요.</div>
    <div class="page-actions" style="margin-top:6px">
      <button class="btn btn-sm btn-danger" type="button" data-action="wf-lock-take" data-project="${esc(p.id)}" data-path="${esc(wf.file)}">락 강제 해제하고 편집</button>
      <button class="btn btn-sm btn-ghost" type="button" data-action="copy-lock-info" data-project="${esc(p.id)}" data-path="${esc(wf.file)}">락 정보 복사</button>
    </div>
  </div></div>`;
}

/* ── v1.10.0 (Phase 6) · 이 파일 AI에게 수정 요청 · [코드 작업 결과] · scopeFiles 밖 경고 ── */

function wfLinkedTask(wf) {
  return wf && wf.fromTask ? taskById(state, wf.fromTask) : null;
}

function wfScopeInfo(wf) {
  return W.workflowScopeCheck(wfLinkedTask(wf), wf && wf.file);
}

function wfScopeBadgeHtml(scope) {
  if (!scope || !scope.linked || !scope.outOfScope) return '';
  return `<span class="badge badge-high wf-scope-badge" data-scope-out="1" title="연결된 Task의 scopeFiles 밖 파일 — 차단하지 않고 커밋 확인 모달에서 한 번 더 확인합니다.">⚠ scopeFiles 외 파일</span>`;
}

function wfScopeGateHtml(p, wf) {
  const task = wfLinkedTask(wf);
  const scope = W.workflowScopeCheck(task, wf.file);
  if (!scope.outOfScope) return '';
  return `<div class="notice warn wf-scope-warn" data-scope-warning><span class="n-icon">⚠️</span><div><strong>scopeFiles 외 파일</strong> — <span class="mono">${esc(wf.file)}</span> 은(는) 연결된 Task ${esc(task.id)}의 수정 범위(<span class="mono">${esc((scope.scopeFiles || []).join(', '))}</span>)에 없습니다. 차단하지 않지만 커밋·PR 확인 모달에서 한 번 더 확인합니다.</div></div>`;
}

/** 코드 수정 요청에 쓸 수 있는 API 멤버와 막힌 이유(키·canWrite·담당 프로젝트). */
function wfAiCandidates(p) {
  const rows = [];
  (state.team || []).forEach((m) => {
    if (!m || m.id === 'github') return;
    if (m.connectionType !== 'API' && !LLM.isApiMember(m)) return;
    const api = LLM.isApiMember(m);
    const hasKey = Boolean(LLM.getMemberKey(m.id));
    const guard = W.codeEditGuard(state, m, p ? p.id : '', W.CODE_EDIT_ACTIONS.REQUEST);
    let reason = '';
    if (!api) reason = 'API 호출 대상 아님(릴레이 필요 또는 미지원)';
    else if (!guard.ok) reason = guard.message;
    else if (!hasKey) reason = `${LLM.providerLabel(m)} API 키 없음`;
    rows.push({ member: m, api, hasKey, guard, eligible: api && guard.ok && hasKey, reason });
  });
  return rows;
}

function wfAiSelected(p, wf) {
  const cands = wfAiCandidates(p);
  const eligible = cands.filter((c) => c.eligible);
  if (!eligible.length) return { cands, row: null, eligible };
  if (wf.aiMember) {
    const picked = eligible.find((c) => c.member.id === wf.aiMember);
    if (picked) return { cands, row: picked, eligible };
  }
  const task = wfLinkedTask(wf);
  if (task) {
    const steps = [...(task.steps || [])].reverse();
    for (const s of steps) {
      const hit = eligible.find((c) => c.member.id === s.role);
      if (hit) return { cands, row: hit, eligible };
    }
  }
  return { cands, row: eligible[0], eligible };
}

/** AI 수정안을 만든 멤버의 canCommit·담당 프로젝트 가드(없으면 통과). */
function wfCommitGuard(p, wf) {
  if (!p || !wf || !wf.ai || !wf.ai.memberId) return { ok: true, message: '', member: null };
  const member = memberById(state, wf.ai.memberId);
  if (!member) return { ok: true, message: '', member: null };
  const g = W.codeEditGuard(state, member, p.id, W.CODE_EDIT_ACTIONS.COMMIT);
  return { ...g, member };
}

/** 연결된 Task의 검수 단계 담당 멤버의 canReview 가드(모달 안내용). */
function wfReviewerGuard(p, task) {
  if (!p || !task) return null;
  const reviewStep = (task.steps || []).find((s) => s && ['qa', 'test', 'review'].includes(s.key));
  const reviewer = reviewStep ? memberById(state, reviewStep.role) : null;
  if (!reviewer) return null;
  const g = W.codeEditGuard(state, reviewer, p.id, W.CODE_EDIT_ACTIONS.REVIEW);
  return { member: reviewer, ...g };
}

function wfAiTaskOptions(wf) {
  const p = projectById(state, ui.ghProjectId);
  const tasks = (state.tasks || []).filter((t) => t && (!p || t.projectId === p.id));
  const items = ['<option value="">연결 Task 없음</option>'].concat(
    tasks.map(
      (t) => `<option value="${esc(t.id)}" ${wf.fromTask === t.id ? 'selected' : ''}>${esc(t.id)} · ${esc(t.title)}</option>`,
    ),
  );
  if (wf.fromTask && !tasks.some((t) => t.id === wf.fromTask)) {
    const t = taskById(state, wf.fromTask);
    items.push(`<option value="${esc(wf.fromTask)}" selected>${esc(wf.fromTask)}${t ? ` · ${esc(t.title)}` : ''}</option>`);
  }
  return items.join('');
}

function wfAiContextTags(p, wf) {
  const task = wfLinkedTask(wf);
  const scope = W.workflowScopeCheck(task, wf.file);
  const locks = p && wf.file ? LOCKS.locksFor(state, p.id) : [];
  const cached = p && state.docs && state.docs[p.id] ? state.docs[p.id] : {};
  const docCount = Object.keys(cached).filter((k) => cached[k] && String(cached[k].content || '').trim()).length;
  const memory = (p && p.memory) || {};
  const hasMemory = Boolean(memory.purpose || memory.current || (memory.rules && memory.rules.length) || (memory.doNot && memory.doNot.length));
  return `<div class="tag-row wf-ai-context" data-wf-ai-context>
      <span class="tag">파일 원문 ${bytes(wfSize(wf.original))}</span>
      <span class="tag">프로젝트 기억 ${hasMemory ? '있음' : '없음'}</span>
      <span class="tag">AI 문서 캐시 ${docCount}개</span>
      <span class="tag">Task ${task ? esc(task.id) : '연결 없음'}</span>
      <span class="tag">LOCKED FILES ${locks.length}개</span>
      ${scope.linked && scope.outOfScope ? wfScopeBadgeHtml(scope) : ''}
    </div>`;
}

function wfCodeBlockHtml(p, wf, ai, parsed) {
  const kindLabel = parsed.codeKind === 'patch' ? '통합 diff 패치' : '전체 수정 코드';
  const canApply = parsed.codeKind !== 'patch';
  return `<div class="cwr-field" data-cwr="code">
      <div class="cwr-label">4) 전체 수정 코드 또는 패치 <span class="badge ${parsed.codeKind === 'patch' ? 'badge-work' : 'badge-ok'}">${esc(kindLabel)}</span>${ai.applied ? ' <span class="badge badge-api" data-cwr-applied="1">수정안에 반영됨</span>' : ''}</div>
      <pre class="cwr-code">${esc(clipText(parsed.code, 14000))}</pre>
      <div class="page-actions">
        <button class="btn btn-sm btn-primary" type="button" data-action="wf-ai-apply" ${canApply ? '' : 'disabled title="패치는 자동 적용하지 않습니다 — 복사해서 직접 적용하세요"'}>${ai.applied ? '수정안에 다시 넣기' : '수정안에 넣기 (Diff 비교)'}</button>
        <button class="btn btn-sm" type="button" data-action="wf-ai-copy-code">코드 복사</button>
        <span class="hint">${canApply ? '넣으면 아래 수정안 에디터와 Diff 미리보기에 바로 채워집니다 — 커밋은 별도 확인 모달을 거칩니다.' : '패치는 자동 적용하지 않습니다 — 복사해 직접 적용하세요.'}</span>
      </div>
    </div>`;
}

function wfCodeResultHtml(p, wf, ai) {
  const parsed = ai.parsed || W.parseCodeWorkResult(ai.raw || '');
  const meta = `<div class="tag-row" data-cwr-meta>
      <span class="badge badge-api">${esc(ai.providerLabel || 'API')}${ai.model ? ` · ${esc(ai.model)}` : ''}</span>
      ${ai.latencyMs ? `<span class="tag">${(ai.latencyMs / 1000).toFixed(1)}s</span>` : ''}
      ${ai.usage && ai.usage.outputTokens ? `<span class="tag">out ${esc(String(ai.usage.outputTokens))} tokens</span>` : ''}
      ${ai.idemKey ? `<span class="tag mono">Idempotency-Key ${esc(ai.idemKey)}</span>` : ''}
    </div>`;
  const rawBlock = `<details class="cwr-raw"><summary>응답 원문 보기 (${(ai.raw || '').length.toLocaleString()}자)</summary><pre class="cwr-code">${esc(ai.raw || '')}</pre></details>`;
  if (!parsed.structured) {
    return `<div class="code-work-result" id="wf-ai-result" data-cwr-structured="0">
        ${meta}
        <div class="notice warn"><span class="n-icon">⚠️</span><div><strong>응답이 [코드 작업 결과] 표준 템플릿 형식과 다릅니다.</strong> 템플릿으로 구조화하지 못했으므로 원문 그대로 보여 줍니다.${parsed.code ? ' 코드 블록은 추출해 Diff에 넣을 수 있습니다.' : ''}</div></div>
        ${parsed.code ? wfCodeBlockHtml(p, wf, ai, parsed) : ''}
        ${rawBlock}
      </div>`;
  }
  const field = (key, label, body) =>
    `<div class="cwr-field" data-cwr="${esc(key)}"><div class="cwr-label">${esc(label)}</div><div class="cwr-body">${body}</div></div>`;
  const pre = (text) => esc(String(text || '').trim() || '—').replace(/\n/g, '<br />');
  const filesHtml = (parsed.files || []).length
    ? `<div class="tag-row">${parsed.files
        .map((f) =>
          p && p.owner && p.repo
            ? `<a class="tag mono" href="${esc(GH.fileUrl(p.owner, p.repo, f, wf.branch))}" target="_blank" rel="noopener">${esc(f)} ↗</a>`
            : `<span class="tag mono">${esc(f)}</span>`,
        )
        .join('')}</div>`
    : '—';
  return `<div class="code-work-result" id="wf-ai-result" data-cwr-structured="1">
      <div class="cwr-head"><span class="badge badge-ok">[코드 작업 결과]</span>${parsed.member ? `<span class="tag">담당 AI ${esc(parsed.member)}</span>` : ''}${parsed.task ? `<span class="tag mono">Task ${esc(parsed.task)}</span>` : ''}</div>
      ${meta}
      ${field('summary', '1) 요약', pre(parsed.summary))}
      ${field('files', '2) 수정 파일', filesHtml)}
      ${field('reasons', '3) 변경 이유', pre(parsed.reasons))}
      ${parsed.code ? wfCodeBlockHtml(p, wf, ai, parsed) : field('code', '4) 전체 수정 코드 또는 패치', '<span class="hint">코드 블록이 응답에 없습니다 — 응답 원문을 확인하세요.</span>')}
      ${field('tests', '5) 테스트/검증 포인트', pre(parsed.tests))}
      ${rawBlock}
    </div>`;
}

function wfAiPanel(p, wf) {
  if (!wf) return '';
  const sel = wfAiSelected(p, wf);
  const task = wfLinkedTask(wf);
  const scope = W.workflowScopeCheck(task, wf.file);
  const lock = wfLock(p, wf);
  const running = Boolean(wf.ai && wf.ai.status === 'running');
  const options = sel.eligible.length
    ? sel.eligible
        .map(
          (c) =>
            `<option value="${esc(c.member.id)}" ${sel.row && sel.row.member.id === c.member.id ? 'selected' : ''}>${esc(c.member.name)} · ${esc(LLM.providerLabel(c.member))}${LLM.resolveModel(c.member) ? ` · ${esc(LLM.resolveModel(c.member))}` : ''}</option>`,
        )
        .join('')
    : '<option value="">사용 가능한 API 멤버 없음</option>';
  const blocked = sel.cands.filter((c) => !c.eligible);
  const blockedNote = blocked.length
    ? `<div class="hint wf-ai-blocked" data-wf-ai-blocked>${blocked
        .slice(0, 5)
        .map((c) => `${esc(c.member.name)} — ${esc(c.reason || '사용 불가')}`)
        .join(' · ')}${blocked.length > 5 ? ` 외 ${blocked.length - 5}명` : ''}</div>`
    : '';
  const selMember = sel.row ? sel.row.member : null;
  const selGuard = selMember ? W.codeEditGuard(state, selMember, p ? p.id : '', W.CODE_EDIT_ACTIONS.REQUEST) : null;
  const disabled = !wf.file || Boolean(lock) || running || !sel.row || Boolean(wf.fileLoading) || Boolean(wf.fileError);
  let status = '';
  if (wf.ai && wf.ai.status === 'running') {
    status = `<div class="notice" data-wf-ai-status="running"><span class="n-icon">⏳</span><div><strong>${esc(wf.ai.memberName || 'AI')}에게 수정 요청을 보내는 중…</strong> 응답이 오면 [코드 작업 결과]로 정리해 보여 줍니다.${wf.ai.idemKey ? `<div class="hint mono">Idempotency-Key ${esc(wf.ai.idemKey)}</div>` : ''}</div></div>`;
  } else if (wf.ai && wf.ai.status === 'error') {
    status = `<div class="notice err" data-wf-ai-status="error"><span class="n-icon">✕</span><div><strong>코드 수정 요청이 실패했습니다${wf.ai.code ? ` (${esc(wf.ai.code)})` : ''}</strong><div>${esc(wf.ai.error || '알 수 없는 오류')}</div><div class="hint">가짜 수정안은 만들지 않았습니다. 키·모델·권한을 확인한 뒤 다시 요청하세요.</div></div></div>`;
  } else if (wf.ai && wf.ai.status === 'done') {
    status = wfCodeResultHtml(p, wf, wf.ai);
  }
  return `<div class="card wf-ai-card" id="wf-ai-card">
      <div class="card-head">
        <h2>AI 코드 수정 요청 <span class="count">[코드 작업 결과]</span></h2>
        <span class="hint">현재 파일 원문 · 프로젝트 기억 · Task 요구사항 · LOCKED FILES 자동 첨부</span>
      </div>
      <div class="card-body stack" style="gap:8px">
        ${
          !wf.file
            ? '<div class="empty small">왼쪽에서 파일을 선택하면 이 파일을 AI에게 수정 요청할 수 있습니다.</div>'
            : `
        ${wfAiContextTags(p, wf)}
        <div class="wf-ai-controls">
          <label class="wf-ai-field"><span class="label">연결 Task</span>
            <select class="select" data-change="wf-task" aria-label="연결 Task">${wfAiTaskOptions(wf)}</select>
          </label>
          <label class="wf-ai-field"><span class="label">수정 요청 AI (canWrite · 담당 프로젝트)</span>
            <select class="select" data-change="wf-ai-member" aria-label="수정 요청 AI" ${sel.eligible.length ? '' : 'disabled'}>${options}</select>
          </label>
        </div>
        ${selMember && selGuard ? `<div class="wf-ai-member-meta"><span class="hint">${esc(selMember.name)} · 담당 프로젝트: ${esc(memberProjectLabel(selMember))}</span> ${memberPermissionsHtml(selMember)}${selGuard.ok ? '' : `<div class="hint wf-warn">${esc(selGuard.message)}</div>`}</div>` : ''}
        ${blockedNote}
        <label class="wf-ai-field"><span class="label">추가 지시 (선택)</span>
          <input class="input" data-input="wf-ai-instruction" value="${esc(wf.aiInstruction || '')}" placeholder="예: 기존 함수 이름은 그대로 두고 검증만 추가해줘" autocomplete="off" />
        </label>
        <div class="page-actions">
          <button class="btn btn-primary" type="button" data-action="wf-ai-request" ${disabled ? 'disabled' : ''}>${running ? '요청 중…' : '🤖 이 파일 AI에게 수정 요청'}</button>
          ${scope.linked && scope.outOfScope ? wfScopeBadgeHtml(scope) : ''}
          <span class="hint">${lock ? '다른 작업이 락 중인 파일은 요청할 수 없습니다.' : running ? '응답 대기 중…' : !sel.eligible.length ? 'API 키·작성 권한(canWrite)·담당 프로젝트를 확인하세요.' : `${esc(selMember ? selMember.name : 'AI')}에게 현재 파일 원문과 맥락을 보냅니다. 결과는 편집기·Diff에 넣어 비교한 뒤 확인 모달로만 커밋합니다.`}</span>
        </div>
        ${status}`
        }
      </div>
    </div>`;
}

function wfEditor(p, wf) {
  const lock = wfLock(p, wf);
  const head = `<div class="card-head">
      <h2>2 · 수정안 작성</h2>
      <div class="tag-row">
        ${wf.file ? `<span class="tag mono">${esc(wf.file)}</span>` : ''}
        ${wf.file ? wfScopeBadgeHtml(wfScopeInfo(wf)) : ''}
        ${wfChanged(wf) ? '<span class="badge badge-work" data-wf-changed="1">수정됨</span>' : ''}
        ${wf.sha ? `<span class="tag">sha ${esc(String(wf.sha).slice(0, 7))}</span>` : ''}
        ${wf.file ? `<span class="tag">${bytes(wfSize(wf.original))}</span>` : ''}
      </div>
    </div>`;

  let body = '';
  if (wf.fileLoading) {
    body = `<div class="empty"><span class="e-mark">⟳</span>${esc(wf.file)} 불러오는 중…</div>`;
  } else if (wf.fileError) {
    body = `<div class="notice err"><span class="n-icon">✕</span><div><strong>${esc(wf.fileError)}</strong>${
      wf.fileHint ? `<br />${esc(wf.fileHint)}` : ''
    }</div></div>`;
  } else if (!wf.file) {
    body = `<div class="empty"><span class="e-mark">📄</span>${
      wf.pendingDraft
        ? `왼쪽에서 파일을 고르면 작업 결과(${esc(wf.fromTask || '')})를 수정안으로 넣어 불러옵니다.`
        : '왼쪽에서 파일을 선택하면 원본을 불러옵니다.'
    }</div>`;
  } else {
    body = `
      <div id="wf-secret">${wfSecrets(wf).length ? wfSecretBanner(wfSecrets(wf)) : ''}</div>
      ${lock ? wfLockNotice(p, wf, lock) : ''}
      <div class="wf-filebar">
        <button class="btn btn-sm btn-primary" type="button" data-action="wf-ai-request" ${lock || (wf.ai && wf.ai.status === 'running') ? 'disabled' : ''}>🤖 이 파일 AI에게 수정 요청</button>
        <button class="btn btn-sm" type="button" data-action="wf-restore" ${wfChanged(wf) ? '' : 'disabled'}>원본 복원</button>
        <button class="btn btn-sm" type="button" data-action="wf-clipboard" ${lock ? 'disabled' : ''}>클립보드에서 붙여넣기</button>
        ${wfResultOptions(wf)}
        <button class="btn btn-sm btn-ghost" type="button" data-action="wf-insert-result" ${lock ? 'disabled' : ''}>결과 삽입</button>
      </div>
      <textarea class="textarea textarea-prompt wf-textarea" data-input="wf-draft" spellcheck="false" aria-label="수정안"${lock ? ' readonly' : ''}>${esc(wf.draft)}</textarea>
      <p class="hint">${
        lock
          ? '다른 작업이 락 중인 파일입니다 — 읽기만 가능(의견만)합니다. 락을 해제해야 편집·커밋할 수 있습니다.'
          : '불러온 파일을 직접 고치거나, AI가 준 수정본·클립보드를 그대로 붙여넣으세요. 커밋 전까지는 이 브라우저에만 있습니다.'
      }</p>`;
  }
  return `<div class="card">${head}<div class="card-body stack" style="gap:8px">${body}</div></div>`;
}

function wfDiffBody(wf) {
  if (!wf.file) {
    return `<div class="empty small">파일을 선택하면 원본과 수정안의 차이를 보여줍니다.</div>`;
  }
  const result = D.diffLines(wf.original, wf.draft);
  const stats = D.diffStats(result);
  const head = `<div class="wf-diff-head">
      <span class="wf-stat add">+${stats.added}</span>
      <span class="wf-stat del">-${stats.removed}</span>
      <span class="hint">${stats.same}줄 유지 · ${result.lines.length}줄 비교</span>
    </div>`;
  if (!stats.changed) {
    return `${head}<div class="empty small">변경 없음 — 원본과 동일합니다.</div>`;
  }
  const firstChanged = result.lines.findIndex((l) => l.type !== ' ');
  const from = Math.max(0, firstChanged - 12);
  const shown = result.lines.slice(from, from + WF_DIFF_MAX_LINES);
  const rows = shown
    .map((l) => {
      const cls = l.type === '+' ? 'add' : l.type === '-' ? 'del' : 'same';
      const oldNo = l.a === null || l.a === undefined ? '' : l.a;
      const newNo = l.b === null || l.b === undefined ? '' : l.b;
      return `<div class="wf-line ${cls}"><span class="wf-ln">${oldNo}</span><span class="wf-ln">${newNo}</span><span class="wf-sign">${
        l.type === ' ' ? '' : l.type
      }</span><code>${esc(l.text) || ' '}</code></div>`;
    })
    .join('');
  const omittedBefore = from > 0 ? `<div class="hint" style="padding:6px 10px">… 앞 ${from}줄 생략</div>` : '';
  const more =
    result.lines.length > from + shown.length
      ? `<div class="hint" style="padding:6px 10px">… ${result.lines.length - from - shown.length}줄 더 있습니다. [diff 복사]로 전체를 볼 수 있습니다.</div>`
      : '';
  return `${head}<div class="wf-diff">${omittedBefore}${rows}${more}</div>`;
}

function wfDiffPanel(p, wf) {
  return `<div class="card">
      <div class="card-head">
        <h2>3 · Diff 미리보기</h2>
        <button class="btn btn-sm btn-ghost" type="button" data-action="wf-copy-diff" ${
          wf.file ? '' : 'disabled'
        }>diff 복사</button>
      </div>
      <div class="card-body" id="wf-diff">${wfDiffBody(wf)}</div>
    </div>`;
}

function wfGateHtml(wf) {
  const p = projectById(state, ui.ghProjectId);
  if (!GH.hasToken()) {
    return `<div class="notice err"><span class="n-icon">🔑</span><div><strong>PAT가 필요합니다.</strong> 브랜치 생성·커밋·PR 생성에는 <code>contents:write</code> · <code>pull_requests:write</code> 권한의 Personal Access Token이 필요합니다. 토큰은 sessionStorage에만 저장됩니다. <a href="#/settings">설정에서 PAT 넣기 →</a></div></div>`;
  }
  const cguard = wfCommitGuard(p, wf);
  if (!cguard.ok) {
    return `<div class="notice err" data-wf-commit-guard="${esc(cguard.code || '')}"><span class="n-icon">🔐</span><div><strong>커밋 요청 권한(canCommit) 확인 실패</strong> — ${esc(cguard.message)} 수정안을 만든 AI의 권한·담당 프로젝트를 확인하세요.</div></div>`;
  }
  const secrets = wfSecrets(wf);
  if (secrets.length) {
    return `<div class="notice err wf-secret"><span class="n-icon">⛔</span><div><strong>시크릿 의심 패턴이 있어 커밋·PR이 차단되었습니다.</strong><br />${secrets
      .map((l) => `<code>${esc(l)}</code>`)
      .join(' · ')} — 해당 값을 지운 뒤 다시 시도하세요.</div></div>`;
  }
  if (!wf.file) return '<span class="hint">파일을 선택하면 커밋할 수 있습니다.</span>';
  const lock = wfLock(p, wf);
  if (lock) {
    return `<div class="notice warn"><span class="n-icon">🔒</span><div><strong>다른 작업이 락 중인 파일은 커밋하지 않습니다.</strong> ${esc(lock.taskId)}${lock.stepIndex ? ` ${esc(String(lock.stepIndex))}단계` : ''} · 남은 ${esc(LOCKS.formatLockRemaining(lock))} — 위 2·수정안 카드에서 락을 강제 해제한 뒤 다시 시도하세요.</div></div>`;
  }
  if (!wfChanged(wf)) return '<span class="hint">수정된 내용이 없습니다. 위에서 파일을 편집하면 커밋할 수 있습니다.</span>';
  if (p && wf.mode === 'existing' && wf.branch === (p.branch || '')) {
    return '<div class="notice warn"><span class="n-icon">⚠️</span><div>기본 브랜치에는 직접 커밋하지 않습니다. [새 브랜치 커밋 + PR]을 사용하세요.</div></div>';
  }
  return '<span class="hint">확인 모달을 거쳐 실제 GitHub에 커밋합니다. PR은 생성만 하며 자동 병합하지 않습니다.</span>';
}

function wfCommitPanel(p, wf) {
  const token = GH.hasToken();
  const changed = wfChanged(wf);
  const stats = wfStats(wf);
  const onDefault = wf.branch === (p.branch || '');
  const blockedByDefault = wf.mode === 'existing' && onDefault;
  const secrets = wfSecrets(wf);
  const lock = wfLock(p, wf);
  const cguard = wfCommitGuard(p, wf);
  const ready = Boolean(wf.file) && changed && token && !wf.busy && !blockedByDefault && !secrets.length && !lock && cguard.ok;

  const modeChips = `<div class="chip-row">
      <button class="chip ${wf.mode === 'branch' ? 'is-on' : ''}" type="button" data-action="wf-mode" data-mode="branch">새 브랜치 커밋 + PR</button>
      <button class="chip ${wf.mode === 'existing' ? 'is-on' : ''}" type="button" data-action="wf-mode" data-mode="existing">기존 브랜치에 커밋</button>
    </div>`;

  const branchFields =
    wf.mode === 'branch'
      ? `<div class="grid grid-2">
          <div class="field"><span class="label">기준 브랜치</span><div class="input mono wf-static">${esc(wf.branch)}</div></div>
          <div class="field"><label for="wf-new-branch">새 브랜치</label><input id="wf-new-branch" class="input mono" data-input="wf-new-branch" value="${esc(
            wf.newBranch,
          )}" placeholder="ai-office/update-..." autocomplete="off" spellcheck="false" /></div>
        </div>`
      : `<div class="field"><span class="label">커밋할 브랜치</span><div class="input mono wf-static">${esc(wf.branch)}</div>${
          blockedByDefault
            ? '<span class="hint wf-warn">기본 브랜치에는 직접 커밋하지 않습니다. 새 브랜치 + PR을 사용하세요.</span>'
            : ''
        }</div>`;

  const prFields =
    wf.mode === 'branch'
      ? `<div class="field"><label for="wf-pr-title">PR 제목</label><input id="wf-pr-title" class="input" data-input="wf-pr-title" value="${esc(
          wf.prTitle,
        )}" /></div>
        <div class="field"><label for="wf-pr-body">PR 본문</label><textarea id="wf-pr-body" class="textarea" style="min-height:120px" data-input="wf-pr-body">${esc(
          wf.prBody,
        )}</textarea></div>`
      : '';

  const result = wf.result
    ? `<div class="notice ok"><span class="n-icon">✓</span><div class="wf-result">
        <div><strong>${wf.result.pr ? `PR #${wf.result.pr.number} 생성` : '브랜치 커밋 완료'}</strong></div>
        <div>브랜치 <span class="mono">${esc(wf.result.branch)}</span> · 커밋 <span class="mono">${esc(
          String(wf.result.commit || '').slice(0, 7),
        )}</span>${wf.result.stats ? ` · +${wf.result.stats.added} / -${wf.result.stats.removed}` : ''}</div>
        <div class="tag-row">
          ${wf.result.pr ? `<a class="btn btn-sm" href="${esc(wf.result.pr.url)}" target="_blank" rel="noopener">PR #${wf.result.pr.number} 열기 ↗</a>` : ''}
          ${wf.result.commitUrl ? `<a class="btn btn-sm btn-ghost" href="${esc(wf.result.commitUrl)}" target="_blank" rel="noopener">커밋 열기 ↗</a>` : ''}
        </div>
      </div></div>`
    : '';

  return `<div class="card">
      <div class="card-head">
        <h2>4 · 커밋 &amp; PR</h2>
        <span class="tag-row">${wfScopeBadgeHtml(wfScopeInfo(wf))}<span class="badge badge-${token ? 'ok' : 'skip'}">${token ? 'PAT 있음 (sessionStorage)' : 'PAT 없음'}</span></span>
      </div>
      <div class="card-body stack" style="gap:10px">
        <div id="wf-scope-gate">${wfScopeGateHtml(p, wf)}</div>
        <div id="wf-gate">${wfGateHtml(wf)}</div>
        ${modeChips}
        ${branchFields}
        <div class="field"><label for="wf-message">커밋 메시지</label><input id="wf-message" class="input" data-input="wf-message" value="${esc(
          wf.message,
        )}" /></div>
        ${prFields}
        <div class="page-actions">
          <button class="btn btn-primary" type="button" data-action="wf-commit" ${ready ? '' : 'disabled'}>${
            wf.busy ? '진행 중…' : wf.mode === 'branch' ? '새 브랜치 커밋 + PR 생성' : '기존 브랜치에 커밋'
          }</button>
          <span class="hint">+${stats.added} / -${stats.removed} · main에는 직접 푸시하지 않습니다.</span>
        </div>
        ${wf.error ? `<div class="notice err"><span class="n-icon">✕</span><div>${esc(wf.error)}</div></div>` : ''}
        ${result}
      </div>
    </div>`;
}

function wfCard(p) {
  const wf = wfGet(p);
  return `
    <div class="section-title" style="margin-top:0">파일 확인 → 수정안 → diff → 커밋·PR</div>
    <div class="wf-stages" id="wf-stages">${wfStageBar(wf)}</div>
    ${wf.intent ? `<div class="notice wf-intent" data-wf-intent><span class="n-icon">↪</span><div><strong>${esc(wf.fromTask || '작업')} ${wf.fromStep ? `${wf.fromStep}단계` : ''} 결과에서 왔습니다</strong> — ${esc(wf.intent)}<div class="hint" style="margin-top:4px">아래에서 대상 파일을 고르면 이 결과가 수정안으로 들어가고, 브랜치·PR 문구도 작업 기준으로 채워집니다. 커밋·PR은 확인 모달을 거쳐 실제 GitHub에 반영됩니다(자동 병합 없음).</div></div></div>` : ''}
    <div class="notice" style="margin-bottom:12px"><span class="n-icon">🛡️</span><div>읽기는 공개 저장소면 토큰 없이 동작합니다. 브랜치 생성·커밋·PR 생성은 PAT(<code>contents:write</code> · <code>pull_requests:write</code>)가 필요하며, 기본 브랜치가 아니라 <strong>새 브랜치</strong>에 커밋한 뒤 PR을 엽니다.</div></div>
    <div style="margin-bottom:12px">${wfOrchCard(p, wf)}</div>
    <div class="wf-layout">
      <div class="card">
        <div class="card-head">
          <h2>1 · 파일 확인</h2>
        </div>
        <div class="card-body stack" style="gap:8px">
          <div class="wf-filebar">
            <select class="select wf-branch-select" data-change="wf-branch" aria-label="브랜치">${wfBranchOptions(p, wf)}</select>
            <button class="btn btn-sm btn-ghost" type="button" data-action="wf-refresh">새로고침</button>
          </div>
          ${wfBreadcrumb(p, wf)}
          ${wfBrowserBody(wf)}
        </div>
      </div>
      <div class="stack">
        ${wfEditor(p, wf)}
        ${wfAiPanel(p, wf)}
        ${wfDiffPanel(p, wf)}
        ${wfReviewCard(p, wf)}
        ${wfCommitPanel(p, wf)}
      </div>
    </div>`;
}

/** Patch the parts that must react to typing without re-rendering (and losing focus). */
function wfRefreshLive() {
  const wf = ui.wf;
  if (!wf) return;
  const p = projectById(state, ui.ghProjectId);
  const secrets = wfSecrets(wf);
  const stages = document.getElementById('wf-stages');
  if (stages) stages.innerHTML = wfStageBar(wf);
  const diff = document.getElementById('wf-diff');
  if (diff) diff.innerHTML = wfDiffBody(wf);
  const secretBox = document.getElementById('wf-secret');
  if (secretBox) secretBox.innerHTML = secrets.length ? wfSecretBanner(secrets) : '';
  const scopeGate = document.getElementById('wf-scope-gate');
  if (scopeGate && p) scopeGate.innerHTML = wfScopeGateHtml(p, wf);
  const gateBox = document.getElementById('wf-gate');
  if (gateBox) gateBox.innerHTML = wfGateHtml(wf);
  const btn = document.querySelector('[data-action="wf-commit"]');
  if (btn) {
    const onDefault = p && wf.branch === (p.branch || '');
    btn.disabled =
      wf.busy ||
      !wf.file ||
      !wfChanged(wf) ||
      !GH.hasToken() ||
      (wf.mode === 'existing' && onDefault) ||
      secrets.length > 0 ||
      Boolean(p && wfLock(p, wf)) ||
      !wfCommitGuard(p, wf).ok;
  }
  const restore = document.querySelector('[data-action="wf-restore"]');
  if (restore) restore.disabled = !wfChanged(wf);
}

/* ── Activity / Notifications ────────────────────────────────────────────── */

function viewActivity() {
  const filters = [
    ['ALL', '전체'],
    ['TASK', '작업'],
    ['STEP', '단계'],
    ['QA', 'QA'],
    ['GITHUB', 'GitHub'],
  ];
  const items = state.activity.filter((a) => {
    if (ui.activityFilter === 'ALL') return true;
    return String(a.type || '').startsWith(ui.activityFilter);
  });
  return `
    <div class="page-head">
      <div>
        <div class="eyebrow">Activity Log</div>
        <h1>활동 로그</h1>
        <div class="sub">계획·카드 복사·결과 회수·QA·GitHub 단계가 시간순으로 기록됩니다.</div>
      </div>
      <div class="page-actions">
        <button class="btn btn-sm btn-ghost" type="button" data-action="export-data">JSON 백업</button>
      </div>
    </div>
    <div class="card">
      <div class="card-head">
        <div class="chip-row">
          ${filters.map(([k, l]) => `<button class="chip ${ui.activityFilter === k ? 'is-on' : ''}" type="button" data-action="activity-filter" data-filter="${k}">${l}</button>`).join('')}
        </div>
        <span class="count">${items.length}건</span>
      </div>
      <div class="card-body">
        ${items.length ? `<div class="timeline">${items.slice(0, 80).map(activityItem).join('')}</div>` : `<div class="empty small">기록이 없습니다.</div>`}
      </div>
    </div>`;
}

function viewNotifications() {
  const items = state.notifications;
  return `
    <div class="page-head">
      <div>
        <div class="eyebrow">Notifications</div>
        <h1>알림</h1>
        <div class="sub">다음 단계가 준비되거나 QA가 실패했을 때 쌓입니다.</div>
      </div>
      <div class="page-actions">
        <button class="btn" type="button" data-action="mark-all-read">모두 읽음</button>
      </div>
    </div>
    <div class="card">
      <div class="card-body tight">
        ${
          items.length
            ? `<div class="list">${items
                .map(
                  (n) => `<div class="list-item">
                    <span class="dot ${n.level === 'success' ? 'ok' : n.level === 'error' ? 'err' : n.level === 'warn' ? 'warn' : 'idle'}"></span>
                    <div class="li-main">
                      <div class="li-title" style="${n.read ? 'font-weight:500;color:var(--text-2)' : ''}">${esc(n.message)}</div>
                      <div class="li-sub"><span>${esc(fmtDate(n.ts))}</span>${n.taskId ? `<a href="#/tasks/${esc(n.taskId)}">${esc(n.taskId)}</a>` : ''}</div>
                    </div>
                    <div class="li-side">
                      ${n.read ? '' : `<button class="btn btn-sm btn-ghost" type="button" data-action="mark-read" data-id="${esc(n.id)}">읽음</button>`}
                    </div>
                  </div>`,
                )
                .join('')}</div>`
            : `<div class="empty">알림이 없습니다.</div>`
        }
      </div>
    </div>`;
}

/* ── Settings ────────────────────────────────────────────────────────────── */

/* ── v1.6.0 · 팀 키 번들(PIN) · 무료 릴레이 · 노션 양식 ──────────────────── */

/** sessionStorage에 키가 있는 API 멤버의 키 목록(내보내기 대상). */
function apiKeyEntries() {
  return state.team
    .filter((m) => m && m.connectionType === 'API' && LLM.isApiMember(m) && Boolean(LLM.getMemberKey(m.id)))
    .map((m) => ({
      memberId: m.id,
      name: m.name,
      provider: (LLM.providerOf(m) || {}).id || '',
      key: LLM.getMemberKey(m.id),
    }));
}

function bundleResultHtml() {
  const r = ui.bundleResult;
  if (!r) return '';
  const list = (r.applied || []).length
    ? `<ul class="bundle-keys">${r.applied
        .map(
          (a) =>
            `<li><span class="badge badge-ok">키 저장</span> ${esc(a.name)} <span class="muted small">${esc(a.provider || 'API')}${
              a.renamed ? ' · 이 팀의 같은 프로바이더 멤버로 연결' : ''
            }</span></li>`,
        )
        .join('')}</ul>`
    : '';
  const skipped = (r.skipped || []).length
    ? `<div class="hint">건너뜀: ${r.skipped.map((s) => esc(s)).join(', ')}</div>`
    : '';
  return `<div class="notice ${r.ok ? '' : 'err'} bundle-result" data-bundle-result data-tone="${r.ok ? 'ok' : 'err'}"><span class="n-icon">${
    r.ok ? '✓' : '✕'
  }</span><div><strong>${esc(r.message)}</strong>${list}${skipped}</div></div>`;
}

function keyBundleCardHtml() {
  const entries = apiKeyEntries();
  return `
    <div class="card" id="key-bundle-card">
      <div class="card-head">
        <h2>팀 키 번들 <span class="count">PIN 암호화</span></h2>
        <span class="badge badge-api">AES-GCM · PBKDF2</span>
      </div>
      <div class="card-body stack" style="gap:12px">
        <p class="hint" style="margin:0">이 브라우저 <span class="code">sessionStorage</span>에 있는 API 키 <strong>${entries.length}개</strong>를 4자리 이상 PIN으로 암호화해 <strong>1줄 문자열</strong>로 내보냅니다. 다른 기기·팀원은 같은 문자열 + PIN으로 불러오고, 복호화된 키는 <strong>sessionStorage에만</strong> 저장됩니다(백업 JSON·localStorage에는 들어가지 않습니다).</p>
        <div class="field">
          <label for="bundle-pin">PIN (4자리 이상)</label>
          <input id="bundle-pin" class="input" data-input="bundle-pin" type="password" inputmode="numeric" autocomplete="new-password" placeholder="내보낼 때와 불러올 때 같은 값" />
        </div>
        <div class="page-actions">
          <button class="btn btn-primary" type="button" data-action="bundle-export">키 번들 내보내기</button>
          <button class="btn" type="button" data-action="bundle-copy">1줄 복사</button>
        </div>
        <textarea class="textarea mono bundle-out" data-input="bundle-out" rows="3" readonly placeholder="내보낸 1줄 문자열이 여기에 표시됩니다.">${esc(ui.bundleOut || '')}</textarea>
        <div class="divider"></div>
        <div class="field">
          <label for="bundle-in">불러올 1줄 문자열</label>
          <textarea id="bundle-in" class="textarea mono" data-input="bundle-in" rows="3" placeholder="AIOFFICE-KEY:1:…"></textarea>
        </div>
        <div class="field">
          <label for="bundle-import-pin">PIN</label>
          <input id="bundle-import-pin" class="input" data-input="bundle-import-pin" type="password" inputmode="numeric" autocomplete="off" placeholder="번들 PIN" />
        </div>
        <div class="page-actions">
          <button class="btn btn-primary" type="button" data-action="bundle-import">불러오기 (sessionStorage)</button>
          <button class="btn btn-ghost" type="button" data-action="bundle-clear-all">전체 키 초기화</button>
        </div>
        ${bundleResultHtml()}
        <div class="notice warn"><span class="n-icon">🔐</span><div><strong>공유 주의</strong> — 1줄 문자열은 PIN으로 잠근 키 묶음입니다. PIN을 함께 아는 사람은 모든 키를 꺼낼 수 있으니 <strong>믿는 팀원에게만</strong> 주고, 공개 채널·이슈·커밋에 올리지 마세요. PIN은 6자리 이상(숫자+문자)을 권합니다. 키가 샜다면 각 프로바이더 콘솔에서 폐기·재발급하세요.</div></div>
      </div>
    </div>`;
}

function relayCardHtml() {
  const conf = RELAY.getRelayConfig();
  const on = Boolean(conf.url && conf.pass);
  const t = ui.relayTest;
  return `
    <div class="card" id="relay-card">
      <div class="card-head">
        <h2>무료 릴레이 <span class="count">Cloudflare Workers</span></h2>
        <span class="badge badge-${on ? 'ok' : 'skip'}">${on ? `사용 중 · ${esc(conf.host)}` : '미설정 · 직접 호출'}</span>
      </div>
      <div class="card-body stack" style="gap:12px">
        <p class="hint" style="margin:0">브라우저에서 직접 부를 수 없는 무료 API(NVIDIA NIM · HASA · Cloudflare Workers AI · SambaNova)와 방화벽·프록시 환경을 위해, 직접 배포한 Worker를 경유합니다. <strong>Worker URL이 비어 있으면 모든 호출은 지금처럼 프로바이더로 직접 나갑니다.</strong></p>
        <div class="field">
          <label for="relay-url">Worker URL</label>
          <input id="relay-url" class="input mono" data-input="relay-url" value="${esc(conf.url)}" placeholder="https://ai-office-relay.<계정>.workers.dev" autocomplete="off" />
        </div>
        <div class="field">
          <label for="relay-pass">팀 패스코드 (Worker의 TEAM_PASSCODE)</label>
          <input id="relay-pass" class="input" data-input="relay-pass" type="password" value="" placeholder="${
            on ? '저장됨 — 변경하려면 새 값을 입력' : '패스코드'
          }" autocomplete="off" />
          <span class="hint">${on ? '패스코드는 sessionStorage에 저장되어 있습니다.' : 'Worker의 Settings → Variables and Secrets 에 넣은 값과 같아야 합니다.'}</span>
        </div>
        <div class="page-actions">
          <button class="btn btn-primary" type="button" data-action="save-relay">저장 (세션)</button>
          <button class="btn" type="button" data-action="test-relay">릴레이 확인</button>
          <button class="btn btn-ghost" type="button" data-action="clear-relay">삭제</button>
        </div>
        ${
          t
            ? `<div class="notice ${t.ok ? '' : 'err'}" data-relay-test data-tone="${t.ok ? 'ok' : 'err'}"><span class="n-icon">${
                t.ok ? '✓' : '✕'
              }</span><div>${esc(t.message)}${t.latencyMs ? ` <span class="muted small">(${(t.latencyMs / 1000).toFixed(1)}s)</span>` : ''}</div></div>`
            : ''
        }
        <details class="relay-template">
          <summary>worker.js 템플릿 보기 · 복사</summary>
          <div class="page-actions" style="margin-top:8px;align-items:center">
            <button class="btn btn-sm" type="button" data-action="copy-worker-template">템플릿 복사</button>
            <span class="hint">${RELAY.WORKER_TEMPLATE.length.toLocaleString()}자 · 허용 목록 ${LLM.CONSTRAINED_PROVIDERS.length + LLM.PROVIDERS.length}개 호스트</span>
          </div>
          <pre class="mono small relay-code" data-worker-template>${esc(RELAY.WORKER_TEMPLATE)}</pre>
        </details>
        <div class="notice"><span class="n-icon">ℹ️</span><div>Worker URL·패스코드는 <strong>sessionStorage</strong>에만 저장됩니다(탭을 닫으면 삭제, 백업 JSON 없음). 키는 앱이 그 Worker로만 보내고, Worker는 허용 목록의 프로바이더로 그대로 전달합니다. <strong>남의 Worker 주소는 넣지 마세요</strong> — 키가 그쪽으로 갑니다.</div></div>
      </div>
    </div>`;
}

function freeApiCardHtml() {
  const rows = LLM.freeApiStatuses({
    team: state.team,
    getKey: LLM.getMemberKey,
    autoFallback: state.settings.autoFallback !== false,
  });
  const relay = RELAY.getRelayConfig();
  const relayOn = Boolean(relay.url && relay.pass);
  const usable = rows.filter((r) => r.state === 'CONNECTED' || r.state === 'KEYED').length;
  return `
    <div class="card" id="free-api-status">
      <div class="card-head">
        <h2>오늘의 무료 API <span class="count">${usable}/${rows.length} 사용 가능</span></h2>
        <span class="badge badge-${relayOn ? 'ok' : 'skip'}">${relayOn ? `릴레이 ${esc(relay.host)}` : '직접 호출'}</span>
      </div>
      <div class="card-body stack" style="gap:8px">
        <div class="free-api-rows">
          ${rows
            .map(
              (r) => `<div class="free-api-row" data-free-api="${esc(r.id)}" data-free-state="${esc(r.state)}">
              <div class="fa-main">
                <span class="fa-name">${esc(r.short)}</span>
                <span class="fa-sub">${esc(r.memberName || '팀에 없음')} · ${esc(r.model)}${r.checkBadge ? ` · 확인 ${esc(r.checkBadge)}` : ''}</span>
              </div>
              <span class="badge badge-${esc(r.tone)}" data-free-label>${esc(r.statusLabel)}</span>
            </div>`,
            )
            .join('')}
        </div>
        <span class="hint"><strong>연결됨</strong>은 키가 있고 마지막 연결 확인이 200, <strong>429 제한</strong>은 그 확인이 한도 초과였던 상태입니다. <strong>폴백 가능</strong>은 이 프로바이더 키가 없어도 다른 무료 키로 자동 폴백해 이어서 실행된다는 뜻입니다.</span>
        ${relayOn ? `<span class="hint">릴레이 사용 중 — CORS로 막힌 무료 API(${LLM.CONSTRAINED_PROVIDERS.map((x) => esc(x.short)).join(' · ')})도 <a href="#/team">AI 팀</a>에 멤버로 추가하면 이 Worker를 거쳐 호출됩니다.</span>` : ''}
        <div class="page-actions">
          <button class="btn btn-sm btn-primary" type="button" data-action="open-bundle-import">팀 키 번들 불러오기</button>
          <a class="btn btn-sm btn-ghost" href="#/settings">설정</a>
          <a class="btn btn-sm btn-ghost" href="#/team">AI 팀</a>
        </div>
      </div>
    </div>`;
}

function bundleImportModal() {
  openModal({
    title: '팀 키 번들 불러오기',
    body: `
      <div class="notice"><span class="n-icon">🔐</span><div>팀원이 보낸 <strong>1줄 문자열</strong>과 PIN을 넣으면 API 키가 이 탭의 <span class="code">sessionStorage</span>로 들어옵니다. localStorage·백업 JSON에는 저장되지 않습니다.</div></div>
      <div class="field" style="margin-top:12px">
        <label for="modal-bundle-in">1줄 문자열</label>
        <textarea id="modal-bundle-in" class="textarea mono" data-input="bundle-in" rows="3" placeholder="AIOFFICE-KEY:1:…"></textarea>
      </div>
      <div class="field">
        <label for="modal-bundle-pin">PIN</label>
        <input id="modal-bundle-pin" class="input" data-input="bundle-import-pin" type="password" inputmode="numeric" autocomplete="off" placeholder="번들 PIN" />
      </div>
      <div class="bundle-result" data-bundle-modal-result hidden></div>
      <p class="hint">PIN이 다르면 아무 키도 저장되지 않습니다. 번들을 만든 사람에게 PIN을 따로 받으세요.</p>`,
    footer: `<button class="btn" type="button" data-action="close-modal">닫기</button>
      <button class="btn btn-primary" type="button" data-action="bundle-import-modal">불러오기</button>`,
  });
}

/** 복호화된 키를 sessionStorage에 넣는다(멤버 id 우선, 없으면 같은 프로바이더로 연결). */
async function applyBundleToSession({ text, pin, scope }) {
  try {
    const out = await KEYS.importKeyBundle({ text, pin });
    const applied = [];
    const skipped = [];
    for (const entry of out.keys) {
      let target = memberById(state, entry.memberId);
      if (!target || target.connectionType !== 'API') {
        target = state.team.find(
          (m) => m && m.connectionType === 'API' && LLM.isApiMember(m) && (LLM.providerOf(m) || {}).id === entry.provider,
        );
      }
      if (!target) {
        skipped.push(`${entry.name || entry.provider || entry.memberId} (이 팀에 없는 멤버)`);
        continue;
      }
      if (!LLM.setMemberKey(target.id, entry.key)) {
        skipped.push(`${target.name} (sessionStorage 저장 실패)`);
        continue;
      }
      target.apiStatus = API_STATUS.UNKNOWN;
      applied.push({
        name: target.name,
        provider: (LLM.providerOf(target) || {}).short || entry.provider || 'API',
        renamed: target.id !== entry.memberId,
      });
    }
    const message = applied.length
      ? `키 ${applied.length}개를 sessionStorage에 불러왔습니다${out.at ? ` (번들 ${fmtDate(out.at)})` : ''}.`
      : '불러올 키가 이 팀의 API 멤버와 맞지 않습니다 — AI 팀에서 멤버를 먼저 추가하세요.';
    ui.bundleResult = { ok: applied.length > 0, message, applied, skipped };
    save();
    if (scope === 'modal') {
      const box = document.querySelector('[data-bundle-modal-result]');
      if (box) {
        box.innerHTML = bundleResultHtml();
        box.hidden = false;
      }
    } else {
      render();
    }
    toast(message, applied.length ? 'ok' : 'warn');
    return ui.bundleResult;
  } catch (err) {
    const message = (err && err.message) || '키 번들을 불러오지 못했습니다.';
    ui.bundleResult = { ok: false, message, applied: [], skipped: [] };
    if (scope === 'modal') {
      const box = document.querySelector('[data-bundle-modal-result]');
      if (box) {
        box.innerHTML = `<div class="notice err"><span class="n-icon">✕</span><div>${esc(message)}</div></div>`;
        box.hidden = false;
      }
    } else {
      render();
    }
    toast(message, 'err');
    return ui.bundleResult;
  }
}

/* ── 노션 토론방 양식 ───────────────────────────────────────────────────── */

function notionWriter() {
  return String((state.settings && state.settings.authorName) || '').trim() || '까바';
}

function consensusEntry(step) {
  const par = step && step.parallel;
  if (!par || !Array.isArray(par.rounds)) return null;
  const round = [...par.rounds].reverse().find((r) => r && r.kind === 'CONSENSUS');
  const entries = (round && round.entries) || [];
  return entries.find((e) => e && e.status === 'OK' && String(e.text || '').trim()) || null;
}

function notionMarkdown({ task, step, kind, text, memberName }) {
  const name = notionWriter();
  const p = projectById(state, task.projectId);
  const what = kind === 'CONSENSUS' ? `토론 합의안${memberName ? ` (${memberName})` : ''}` : '단계 결과';
  return [
    `[${name}]`,
    `## ${task.id} · ${step.index}단계 ${step.name} — ${what}`,
    `> AI OFFICE · ${p ? p.name : task.projectId || '프로젝트 미지정'} · 작성 ${name} · ${fmtDate(nowIso())}`,
    '',
    String(text || '').trim(),
    '',
    '---',
  ].join('\n');
}

/* ── v1.9.0 (Phase 2 1단계) · #/meeting AI 공용 회의실 ──────────────────── */

/** 회의실 선택 상태(프로젝트/Task)를 보장하고 현재 목록·선택 Task를 돌려준다. */
function meetingState() {
  if (!ui.meeting) ui.meeting = { projectId: 'kkabi-office', taskId: '', conclusion: '' };
  const m = ui.meeting;
  const all = state.tasks || [];
  const hasProject = (id) => id === 'ALL' || state.projects.some((p) => p.id === id);
  if (!m.projectId || !hasProject(m.projectId)) {
    m.projectId = state.projects.some((p) => p.id === 'kkabi-office') ? 'kkabi-office' : 'ALL';
  }
  const tasksFor = (pid) => all.filter((t) => pid === 'ALL' || t.projectId === pid);
  let list = tasksFor(m.projectId);
  if (!list.length && m.projectId !== 'ALL') {
    m.projectId = 'ALL';
    list = tasksFor('ALL');
  }
  if (!m.taskId || !list.some((t) => t.id === m.taskId)) m.taskId = (list[0] && list[0].id) || '';
  return { m, list, task: list.find((t) => t.id === m.taskId) || null };
}

function viewMeeting() {
  const { m, list, task } = meetingState();
  const md = task ? NOTION.agendaMarkdown({ task, state, opts: { conclusion: m.conclusion } }) : '';
  const fields = task ? NOTION.agendaFields({ task, state, opts: { conclusion: m.conclusion } }) : null;
  const author = notionWriter();
  const approvalCount = task ? W.approvalHistory(state, task, 200).length : 0;
  return `
    <div class="page-head">
      <div style="min-width:0">
        <div class="eyebrow">AI Meeting Room · Notion 회의실 1단계</div>
        <h1>💬 AI 회의실</h1>
        <div class="sub">프로젝트와 Task를 고르면 Notion 공용 회의실(${esc(NOTION.NOTION_STAGE.roomName)} → ${esc(NOTION.NOTION_STAGE.boardName)})에
        붙일 <strong>안건 초안</strong>을 만듭니다. AI 발언은 모두 <span class="code">[멤버이름]</span> 머리말로 시작합니다.</div>
      </div>
      <div class="page-actions">
        <span class="badge badge-work" data-notion-stage="1">${esc(NOTION.NOTION_STAGE_NOTICE)}</span>
      </div>
    </div>

    <div class="notice warn" id="meeting-stage-notice">
      <span class="n-icon">📝</span>
      <div><strong>1단계는 정적 구조입니다 — ${esc(NOTION.NOTION_STAGE_NOTICE)}.</strong>
      Notion API 실연동·토큰 입력은 2단계 예정이며, 이 화면은 안건을 <strong>클립보드로 복사</strong>하거나 <strong>.md 파일로 저장</strong>만 합니다(자동 전송 없음).</div>
    </div>

    <div class="grid grid-2">
      <div class="card" id="meeting-picker">
        <div class="card-head"><h2>안건 선택</h2><span class="hint">프로젝트 / Task</span></div>
        <div class="card-body stack" style="gap:10px">
          <div class="field">
            <label for="meeting-project">프로젝트</label>
            <select class="select" id="meeting-project" data-change="meeting-project">
              <option value="ALL" ${m.projectId === 'ALL' ? 'selected' : ''}>전체 프로젝트</option>
              ${state.projects
                .map((p) => `<option value="${esc(p.id)}" ${p.id === m.projectId ? 'selected' : ''}>${esc(p.name)}</option>`)
                .join('')}
            </select>
          </div>
          <div class="field">
            <label for="meeting-task">Task</label>
            <select class="select" id="meeting-task" data-change="meeting-task">
              ${list.length
                ? list
                    .map((t) => `<option value="${esc(t.id)}" ${t.id === m.taskId ? 'selected' : ''}>${esc(t.id)} · ${esc(t.title)}</option>`)
                    .join('')
                : '<option value="">(이 프로젝트에 Task 없음)</option>'}
            </select>
            <span class="hint">${task
              ? `<a href="#/tasks/${esc(task.id)}">작업 상세 열기 →</a> · phase ${esc(task.phase || '')} · 승인 이력 ${approvalCount}건`
              : 'Task를 고르세요.'}</span>
          </div>
          <div class="field">
            <label for="meeting-conclusion">한줄 결론 (선택 — 비우면 기존 QA 메모·미정)</label>
            <input class="input" id="meeting-conclusion" data-input="meeting-conclusion" value="${esc(m.conclusion || '')}" placeholder="예: 1단계 정적 구조로 진행 — 2단계 API 연동은 별도 PR" autocomplete="off" />
          </div>
          <div class="page-actions">
            <button class="btn btn-sm btn-primary" type="button" data-action="meeting-generate" ${task ? '' : 'disabled'}>안건 초안 생성</button>
            <button class="btn btn-sm" type="button" data-action="meeting-copy" ${task ? '' : 'disabled'}>클립보드로 복사</button>
            <button class="btn btn-sm btn-ghost" type="button" data-action="meeting-download" ${task ? '' : 'disabled'}>Markdown .md 저장</button>
          </div>
          <span class="hint">[이름] 머리말 규칙: 작성자 [${esc(author)}] 머리말 + 각 AI 발언 [멤버 이름] + 워크플로 카드 OUTPUT FORMAT과 같은 규칙을 씁니다.</span>
        </div>
      </div>

      <div class="card" id="meeting-fields">
        <div class="card-head"><h2>안건 항목 <span class="count">${NOTION.AGENDA_FIELD_KEYS.length}개</span></h2><span class="hint">Notion 안건 필드</span></div>
        <div class="card-body">
          ${fields
            ? `<dl class="kv">${NOTION.AGENDA_FIELD_KEYS.map(
                (key) => `<dt data-agenda-field-label="${esc(key)}">${esc(NOTION.AGENDA_FIELD_LABELS[key])}</dt><dd data-agenda-field="${esc(key)}">${esc(fields[key])}</dd>`,
              ).join('')}</dl>`
            : '<div class="empty small">고른 프로젝트에 Task가 없습니다. 다른 프로젝트를 고르거나 커맨드 센터에서 새 작업을 계획하세요.</div>'}
        </div>
      </div>
    </div>

    <div class="card" id="meeting-preview" style="margin-top:14px">
      <div class="card-head">
        <h2>안건 초안 (Notion Markdown)</h2>
        <span class="count">${md.length.toLocaleString()}자</span>
      </div>
      <div class="card-body stack" style="gap:8px">
        <div class="hint">파일 이름: <span class="mono">${task ? esc(NOTION.agendaFileName(task)) : '—'}</span> · 어디에도 자동 업로드하지 않습니다 · ${esc(NOTION.NOTION_STAGE_NOTICE)}</div>
        <div class="prompt-box" id="meeting-preview-box"><pre id="meeting-markdown">${esc(md || '(Task를 고르면 안건 초안이 만들어집니다.)')}</pre></div>
      </div>
    </div>`;
}

function viewSettings() {
  const token = GH.hasToken();
  const ghM = memberById(state, 'github');
  const sessionTotals = COST.costTotals(state, { since: ui.sessionStartedAt });
  const allTotals = COST.costTotals(state);
  const size = (() => {
    try {
      return new Blob([localStorage.getItem('ai_office_state_v1') || '']).size;
    } catch (err) {
      return 0;
    }
  })();

  return `
    <div class="page-head">
      <div>
        <div class="eyebrow">Settings</div>
        <h1>설정</h1>
        <div class="sub">키·토큰·데이터는 모두 이 브라우저 안에서만 다룹니다.</div>
      </div>
    </div>

    <div class="split">
      <div class="stack">
        ${keyBundleCardHtml()}
        <div class="card">
          <div class="card-head"><h2>화면 · API 동작</h2></div>
          <div class="card-body stack" style="gap:10px">
            <div class="field">
              <label>테마</label>
              <div class="chip-row">
                <button class="chip ${state.ui.theme === 'dark' ? 'is-on' : ''}" type="button" data-action="set-theme" data-theme="dark">다크</button>
                <button class="chip ${state.ui.theme === 'light' ? 'is-on' : ''}" type="button" data-action="set-theme" data-theme="light">라이트</button>
              </div>
              <span class="hint">상단 ◐ 버튼으로도 전환됩니다.</span>
            </div>
            <div class="field">
              <label>기본 프로젝트</label>
              <select class="select" data-change="default-project">
                ${state.projects.map((p) => `<option value="${esc(p.id)}" ${p.id === state.settings.defaultProjectId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
              </select>
              <span class="hint">프로젝트 키워드를 찾지 못한 요청이 이 프로젝트로 잡힙니다.</span>
            </div>
            <div class="field">
              <label for="author-name">노션 작성자명 ([이름] 머리말)</label>
              <div class="page-actions">
                <input id="author-name" class="input" data-input="author-name" value="${esc((state.settings && state.settings.authorName) || '까바')}" placeholder="예: 까바" style="flex:1;min-width:140px" />
                <button class="btn btn-sm" type="button" data-action="save-author-name">저장</button>
              </div>
              <span class="hint">#/tasks 단계 결과·토론 합의안의 [노션 양식 복사]가 이 이름으로 시작하는 <span class="code">[이름]</span> 머리말을 붙입니다. 비우면 기본값 까바를 씁니다.</span>
            </div>
            <div class="field">
              <label>무료 한도(429) 자동 폴백</label>
              <div class="chip-row">
                <button class="chip ${state.settings.autoFallback !== false ? 'is-on' : ''}" type="button" data-action="set-auto-fallback" data-value="on">켜기 (기본)</button>
                <button class="chip ${state.settings.autoFallback === false ? 'is-on' : ''}" type="button" data-action="set-auto-fallback" data-value="off">끄기</button>
              </div>
              <span class="hint">단계 실행이 <strong>429(무료 한도)</strong>로 막히면 키가 있는 다른 무료 멤버(Gemini → Groq → OpenRouter → Z.ai → Cohere)로 이어서 재시도하고, 폴백 이력을 결과·활동 로그에 남깁니다. 모두 실패하면 실제 오류만 보여 줍니다.</span>
            </div>
            <div class="field">
              <label>Idempotency-Key (중복 실행 방지)</label>
              <div class="chip-row">
                <button class="chip ${state.settings.idempotencyHeader !== true ? 'is-on' : ''}" type="button" data-action="set-idem-header" data-value="off">안전한 경로만 (기본)</button>
                <button class="chip ${state.settings.idempotencyHeader === true ? 'is-on' : ''}" type="button" data-action="set-idem-header" data-value="on">모든 직접 호출에 헤더 전송</button>
              </div>
              <span class="hint">실행 요청마다 고유 <span class="code">Idempotency-Key</span>를 만들고, 재시도는 <strong>같은 키</strong>를 다시 씁니다. 타임아웃·네트워크 끊김은 결과를 쓰지 않고 <strong>전송 확인 필요</strong> 보류로 남깁니다. 공개 프로바이더의 CORS 허용 목록에 없는 헤더는 preflight를 깨뜨리므로, 기본은 릴레이·로컬 브리지에만 헤더로 보냅니다(키는 모든 실행에 기록).</span>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <h2>GitHub 연결</h2>
            <span class="badge badge-${token ? 'ok' : 'skip'}">${token ? 'PAT 있음' : '토큰 없음'}</span>
          </div>
          <div class="card-body stack" style="gap:10px">
            <div class="notice"><span class="n-icon">🔑</span><div>공개 저장소 읽기는 토큰 없이 동작합니다. 비공개 저장소·문서 쓰기·이슈 생성에는 PAT가 필요합니다. 넣은 값은 <strong>sessionStorage</strong>에만 저장되고 탭을 닫으면 사라집니다. localStorage·서버로는 전송되지 않습니다.</div></div>
            <div class="field">
              <label for="gh-token">Personal Access Token</label>
              <input id="gh-token" class="input" type="password" autocomplete="off" placeholder="ghp_… (입력 후 저장)" />
              <span class="hint">${token ? `현재: ${esc(GH.tokenPreview())}` : '아직 저장된 토큰이 없습니다.'}</span>
            </div>
            <div class="page-actions">
              <button class="btn btn-primary" type="button" data-action="save-token">저장 (세션)</button>
              <button class="btn btn-ghost" type="button" data-action="test-gh">연결 확인</button>
              <button class="btn btn-ghost" type="button" data-action="clear-token">삭제</button>
            </div>
            <div class="kv">
              <dt>API 상태</dt><dd>${esc(ghM ? ghM.apiStatus : '—')}</dd>
              <dt>Endpoint</dt><dd class="mono small">${esc(GH_API_LABEL)}</dd>
              <dt>잔여 한도</dt><dd>${state.meta.githubRateLimit ? `${state.meta.githubRateLimit.remaining}/${state.meta.githubRateLimit.limit}` : '확인 전'}</dd>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h2>멤버 API 키 (sessionStorage)</h2><span class="badge badge-api">Anthropic · Gemini · Groq · OpenRouter · OpenAI · xAI · Z.ai · Cohere</span></div>
          <div class="card-body stack" style="gap:14px">
            ${state.team
              .filter((m) => m.connectionType !== 'MANUAL')
              .map((m) => {
                const isApi = LLM.isApiMember(m);
                const prov = LLM.providerOf(m);
                const hasKey = Boolean(LLM.getMemberKey(m.id));
                return `<div class="connector-box" data-connector="${esc(m.id)}" data-provider="${esc(prov ? prov.id : '')}">
                  <div class="connector-box-head">
                    <strong>${esc(m.name)}</strong>
                    ${prov ? `<span class="badge badge-api">${esc(prov.short)}${prov.freeTier ? ' · 무료' : ''}</span>` : ''}
                    ${prov && prov.localBridge ? '<span class="badge badge-ready">로컬 브리지</span>' : ''}
                    <span class="badge badge-${hasKey ? 'ok' : isApi ? 'fail' : 'skip'}">${hasKey ? '키 있음' : '키 없음'}</span>
                  </div>
                  <span class="hint mono">${esc(m.endpoint || '엔드포인트 미지정')}</span>
                  ${prov && prov.localBridge ? `<div class="hint">로컬 브리지 — 키(${esc(prov.keyName || '인증 값')})와 모델 ID를 직접 확인해 넣습니다. HTTPS 페이지에서는 브라우저가 127.0.0.1 호출을 막을 수 있습니다(<a href="#/team">AI 팀 화면 안내</a>).</div>` : ''}
                  ${
                    isApi
                      ? `<div class="field">
                          <label for="ck-model-${esc(m.id)}">모델 (${esc(prov.label)} 모델 ID)</label>
                          <div class="page-actions">
                            <input id="ck-model-${esc(m.id)}" class="input mono" data-input="member-model" data-member="${esc(m.id)}" list="models-${esc(m.id)}" value="${esc(m.model || '')}" placeholder="${esc(LLM.defaultModelFor(m))}" autocomplete="off" style="flex:1;min-width:180px" />
                            <button class="btn btn-sm" type="button" data-action="save-member-model" data-member="${esc(m.id)}">모델 저장</button>
                          </div>
                          <datalist id="models-${esc(m.id)}">${LLM.modelOptions(m).map((x) => `<option value="${esc(x.id)}">${esc(x.label)}</option>`).join('')}</datalist>
                        </div>`
                      : `<div class="hint">모델: ${esc(m.model || '—')} · ${
                          m.id === 'github' ? 'PAT는 위 GitHub 연결 카드에서 넣습니다.' : 'MCP·WEBHOOK 엔드포인트는 연결 테스트 대상이 아닙니다.'
                        }</div>`
                  }
                  <div class="field">
                    <label for="ck-key-${esc(m.id)}">API Key</label>
                    <div class="page-actions">
                      <input id="ck-key-${esc(m.id)}" class="input" type="password" data-input="member-key" data-member="${esc(m.id)}" placeholder="${hasKey ? '저장됨 (변경하려면 입력)' : isApi ? (prov && prov.localBridge ? `${esc(prov.keyName || '키')} 값 (필수)` : `${esc(prov.short)} 키 (필수)`) : '키 없음 (선택)'}" autocomplete="off" style="flex:1;min-width:160px" />
                      <button class="btn btn-sm" type="button" data-action="save-member-key" data-member="${esc(m.id)}">저장</button>
                      <button class="btn btn-sm btn-ghost" type="button" data-action="clear-member-key" data-member="${esc(m.id)}">삭제</button>
                      ${isApi ? `<button class="btn btn-sm" type="button" data-action="test-member" data-member="${esc(m.id)}">연결 테스트</button>` : ''}
                    </div>
                  </div>
                  ${isApi ? `<div class="test-result" data-test-result hidden></div>` : ''}
                </div>`;
              })
              .join('')}
            <span class="hint">MANUAL 멤버(ChatGPT·Muse·Pickle 1·Pickle 2·Kling)는 키를 쓰지 않습니다. 키는 <span class="code">sessionStorage</span>에만 보관되어 탭을 닫으면 사라지며, 백업 JSON·localStorage에 들어가지 않습니다.</span>
            <span class="hint">지원 API: Anthropic(Claude) · Google Gemini(무료 티어) · Groq(무료) · OpenRouter(:free) · OpenAI · xAI Grok · Z.ai GLM Flash(무료) · Cohere Trial(무료). 엔드포인트로 프로바이더를 구분합니다.</span>
            <div class="notice warn"><span class="n-icon">💳</span><div><strong>402 결제 함정</strong> — Mistral은 무료 모드에 API 사용량이 없어 402(2314), SambaNova는 결제 수단·크레딧 전 모든 호출이 402입니다. 브라우저 CORS로 막히는 무료 API(NVIDIA NIM · HASA · Cloudflare Workers AI · SambaNova)는 <a href="#/team">AI 팀 화면의 제약 안내</a>에 이유와 키 발급 링크를 두었습니다.</div></div>
          </div>
        </div>
      </div>

      <div class="stack">
        <div class="card" id="budget-card">
          <div class="card-head"><h2>예상 비용 · 예산 상한</h2><span class="badge badge-idle">로컬 추정치</span></div>
          <div class="card-body stack" style="gap:10px">
            <div class="field">
              <label for="budget-warn-usd">경고 상한 (USD)</label>
              <div class="page-actions">
                <input id="budget-warn-usd" class="input" data-input="budget-warn-usd" value="${esc(String(COST.budgetWarnUsd(state)))}" inputmode="decimal" autocomplete="off" style="flex:1;min-width:120px" />
                <button class="btn btn-sm" type="button" data-action="save-budget">저장</button>
              </div>
              <span class="hint">세션 누적 예상 비용 + 이번 실행 예상 비용이 이 값 이상이면 실행 전에 확인 모달(승인 종류: 비용 증가)이 열립니다. 0이면 경고를 끕니다.</span>
            </div>
            <div class="kv">
              <dt>세션 누적</dt><dd>${esc(COST.formatUsd(sessionTotals.usd))} · ${sessionTotals.count}회</dd>
              <dt>전체 기록</dt><dd>${esc(COST.formatUsd(allTotals.usd))} · ${allTotals.count}회</dd>
              <dt>기록 수</dt><dd>${COST.costRoot(state).records.length}건</dd>
            </div>
            ${costBreakdownHtml(sessionTotals)}
            <p class="hint">${esc(COST.COST_NOTICE)} ${esc(COST.COST_BASIS_NOTE)}</p>
            <p class="hint">요금제 구분: <strong>무료 티어</strong>(Gemini Flash·Groq·OpenRouter :free·Z.ai Flash·Cohere Trial) · <strong>구독/수동</strong>(MANUAL AI) · <strong>API 키(유료)</strong>(단가표 있는 모델) · <strong>로컬 브리지</strong> · <strong>단가 미등록</strong>(확인 필요).</p>
          </div>
        </div>
        ${relayCardHtml()}
        <div class="card">
          <div class="card-head"><h2>데이터</h2><span class="count">${bytes(size)}</span></div>
          <div class="card-body stack" style="gap:10px">
            <dl class="kv">
              <dt>저장 키</dt><dd class="mono small">ai_office_state_v1</dd>
              <dt>프로젝트</dt><dd>${state.projects.length}</dd>
              <dt>작업</dt><dd>${state.tasks.length}</dd>
              <dt>활동</dt><dd>${state.activity.length}</dd>
              <dt>최근 저장</dt><dd>${esc(fmtDate(state.meta.lastSavedAt))}</dd>
            </dl>
            <div class="page-actions">
              <button class="btn" type="button" data-action="export-data">JSON 내보내기</button>
              <button class="btn" type="button" data-action="import-data">JSON 가져오기</button>
              <button class="btn btn-danger" type="button" data-action="reset-data">초기화</button>
            </div>
            <input type="file" id="import-file" accept="application/json,.json" hidden />
            <p class="hint">내보낸 JSON에는 프로젝트·작업·활동·문서 캐시가 들어 있습니다. API 키·토큰은 포함되지 않습니다.</p>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h2>이 앱에 대해</h2></div>
          <div class="card-body stack" style="gap:10px">
            <p class="small">AI OFFICE v1.11.1 — 무빌드 정적 웹앱(HTML/CSS/Vanilla JS). Claude API 연동 포함. GitHub Pages에 그대로 올릴 수 있습니다.</p>
            <div class="kv">
              <dt>파일</dt><dd class="mono small">index.html · styles.css · js/data.js · js/planner.js · js/workflow.js · js/github.js · js/claude.js · js/llm.js · js/idem.js · js/locks.js · js/notion.js · js/review.js · js/cost.js · js/orchestrator.js · js/app.js</dd>
              <dt>워크플로</dt><dd>9단계 · 선택 단계 1개(모션)</dd>
              <dt>QA</dt><dd>15항목 + PASS/FAIL/WARNING + 이슈 루프</dd>
              <dt>실행</dt><dd>API 실행 · 병렬 · 토론 · 비교(Compare) · Idempotency-Key</dd>
              <dt>v1.11.1</dt><dd>PR #10 메모 3건 — AI 검수·워크플로 코드 수정 요청 예산 상한 확인 모달(COST_INCREASE) · 워크플로 원클릭 검수(orch-review) Diff 문맥 · README 예산 기본값 문구 보완</dd>
              <dt>v1.11.0</dt><dd>Phase 9 검수·테스트 실행기(review_passed/review_failed · 재수정 루프) · Phase 10 예상 비용·예산 상한 · Phase 11 통합 오케스트레이션 파이프라인 · PR #9 메모 2건</dd>
              <dt>v1.10.0</dt><dd>Phase 6 — 이 파일 AI에게 수정 요청 · [코드 작업 결과] 템플릿 · scopeFiles 밖 경고 배지 · 멤버 권한/담당 프로젝트 가드</dd>
              <dt>v1.9.0</dt><dd>AI 멤버 담당 프로젝트·권한 · 6종 AI 상태(파생) · AI 회의실(#/meeting, 안건 초안 수동 복사 / 2단계 API 연동 예정)</dd>
            </div>
            <div class="notice"><span class="n-icon">ℹ️</span><div>MANUAL 멤버는 API로 호출하지 않습니다. 이 앱은 "AI를 대신 실행"하는 대신 "AI 사이의 핸드오프를 정확히 넘기는" 도구입니다.</div></div>
          </div>
        </div>
      </div>
    </div>`;
}

const GH_API_LABEL = 'https://api.github.com';

/* ── Modal ───────────────────────────────────────────────────────────────── */

function openModal({ title, body, footer = '', wide = false, onMount }) {
  const root = document.getElementById('modal-root');
  root.innerHTML = `
    <div class="modal-backdrop" data-action="close-modal">
      <div class="modal ${wide ? 'modal-wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <div class="modal-head">
          <h3>${esc(title)}</h3>
          <button class="icon-btn" type="button" data-action="close-modal" aria-label="닫기">✕</button>
        </div>
        <div class="modal-body">${body}</div>
        ${footer ? `<div class="modal-foot">${footer}</div>` : ''}
      </div>
    </div>`;
  if (typeof onMount === 'function') onMount(root);
  const first = root.querySelector('input, textarea, select, button');
  if (first) setTimeout(() => first.focus(), 30);
}

function closeModal() {
  // v1.8.0 — 확인 모달을 결정 없이 닫으면 승인 레코드를 거절로 남긴다.
  if (ui.pendingApproval) decidePendingApproval(APPROVAL_STATUS.REJECTED);
  const root = document.getElementById('modal-root');
  if (root) root.innerHTML = '';
}

function confirmModal({ title, message, confirmLabel = '확인', danger = false, action, dataset = {} }) {
  const attrs = Object.entries(dataset)
    .map(([k, v]) => `data-${k}="${esc(v)}"`)
    .join(' ');
  openModal({
    title,
    body: `<div class="notice ${danger ? 'err' : ''}"><span class="n-icon">${danger ? '⚠️' : 'ℹ️'}</span><div>${esc(message)}</div></div>`,
    footer: `<button class="btn" type="button" data-action="close-modal">취소</button>
      <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" type="button" data-action="${esc(action)}" ${attrs}>${esc(confirmLabel)}</button>`,
  });
}

/* ── Plan → team (AI names called in the command center) ─────────────────── */

function ensurePlanMembers(plan) {
  const added = [];
  (plan.aiMentions || []).forEach((d) => {
    let m = (d.existingId && memberById(state, d.existingId)) || state.team.find((x) => x.name === d.name);
    if (!m) {
      m = {
        id: uniqueMemberId(state, d.name),
        name: d.name,
        provider: d.provider || '미지정',
        roles: d.roles && d.roles.length ? d.roles : ['CUSTOM'],
        connectionType: 'MANUAL',
        apiStatus: API_STATUS.NOT_CONNECTED,
        enabled: true,
        endpoint: '',
        model: d.model || '',
        instructions: d.instructions || '',
        accent: /^#[0-9a-f]{6}$/i.test(d.accent || '') ? d.accent : MEMBER_ACCENTS[0],
        initials: normalizeInitials('', d.name),
        webUrl: safeWebUrl(d.webUrl),
        custom: true,
        addedFrom: 'command',
        createdAt: nowIso(),
        assignedProjectIds: [],
        permissions: normalizeMemberPermissions(),
      };
      state.team.push(m);
      added.push(m.name);
      W.activityPush(state, {
        type: 'MEMBER_ADDED',
        level: 'success',
        actor: m.id,
        message: `커맨드 센터에서 「${m.name}」을(를) MANUAL AI 멤버로 자동 등록했습니다.`,
      });
    }
    d.memberId = m.id;
  });
  return added;
}

/* ── Actions ─────────────────────────────────────────────────────────────── */

const actions = {
  'toggle-theme'() {
    state.ui.theme = state.ui.theme === 'dark' ? 'light' : 'dark';
    save();
    render();
  },
  'set-theme'(node) {
    state.ui.theme = node.dataset.theme;
    save();
    render();
  },
  'set-auto-fallback'(node) {
    state.settings.autoFallback = node.dataset.value !== 'off';
    save();
    render();
    toast(state.settings.autoFallback ? '429(무료 한도) 자동 폴백을 켰습니다.' : '자동 폴백을 꼈습니다 — 429가 나면 그 단계에서 멈춥니다.', 'warn');
  },
  'toggle-drawer'() {
    openDrawer(!ui.drawerOpen);
  },
  'close-drawer'() {
    openDrawer(false);
  },
  'go'(node) {
    go(node.dataset.path || 'dashboard');
  },
  'use-sample'(node) {
    ui.commandText = node.dataset.sample || '';
    const input = document.getElementById('command-input');
    if (input) {
      input.value = ui.commandText;
      input.focus();
    }
  },
  'clear-command'() {
    ui.commandText = '';
    const input = document.getElementById('command-input');
    if (input) {
      input.value = '';
      input.focus();
    }
  },
  'plan-task'() {
    const input = document.getElementById('command-input');
    const text = (input ? input.value : ui.commandText || '').trim();
    ui.commandText = text;
    if (!text) {
      toast('요청 내용을 먼저 적어 주세요.', 'warn');
      if (input) input.focus();
      return;
    }
    try {
      ui.plan = planTask(text, {
        projects: state.projects,
        team: state.team,
        tasks: state.tasks,
        defaultProjectId: state.settings.defaultProjectId,
      });
      state.plans.unshift({ ...ui.plan, tasks: undefined });
      if (state.plans.length > 20) state.plans.length = 20;
      save();
      render();
      toast('작업 계획을 만들었습니다. 내용을 확인하고 START TASK를 누르세요.');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      toast(err.message || '계획을 만들지 못했습니다.', 'err');
    }
  },
  'discard-plan'() {
    ui.plan = null;
    render();
  },
  'start-task'() {
    if (!ui.plan) return;
    const plan = ui.plan;
    const task = W.createTaskFromPlan(plan, state);
    const addedAi = ensurePlanMembers(plan);
    (plan.aiMentions || []).forEach((d) => {
      const st = task.steps.find((s) => s.index === d.stepIndex);
      if (!st || !d.memberId) return;
      st.role = d.memberId;
      W.activityPush(state, {
        type: 'STEP_ASSIGNED',
        level: 'info',
        actor: d.memberId,
        taskId: task.id,
        message: `${st.index}단계 ${st.name} 담당 AI를 「${d.name}」로 배정했습니다 (커맨드 센터 이름 감지).`,
      });
    });
    W.startTask(task, state);
    task.branchSuggestion = `feat/${String(task.id).toLowerCase()}`;
    task.github.branch = task.branchSuggestion;
    task.github.history.push({ stage: 'branch', at: nowIso(), note: '제안 브랜치 (아직 생성 전)' });
    ui.plan = null;
    D_saveAndGo(task.id);
    if (addedAi.length) {
      toast(`${addedAi.join(', ')}을(를) MANUAL AI 멤버로 추가하고 해당 단계에 배정했습니다.`);
    }
  },
  'task-filter'(node) {
    ui.taskFilter = node.dataset.filter;
    render();
  },
  'select-step'(node) {
    ui.stepIndex[node.dataset.task] = Number(node.dataset.step);
    render();
  },
  async 'copy-prompt'(node) {
    const task = taskById(state, node.dataset.task);
    const step = task && task.steps.find((s) => s.index === Number(node.dataset.step));
    if (!task || !step) return;
    const text = W.buildTaskCard(task, step, state);
    const ok = await copyText(text);
    if (!ok) {
      toast('클립보드에 복사하지 못했습니다. 브라우저 권한을 확인하세요.', 'err');
      return;
    }
    W.markCopied(task, step, state, text);
    save();
    render();
    toast(`${step.name} 작업 카드를 복사했습니다 → ${roleName(step.role)}에 붙여넣으세요.`);
  },
  async 'copy-and-open'(node) {
    const task = taskById(state, node.dataset.task);
    const step = task && task.steps.find((s) => s.index === Number(node.dataset.step));
    if (!task || !step) return;
    const m = memberById(state, step.role);
    const url = safeWebUrl(m && m.webUrl);
    if (!url) {
      toast('이 AI에는 바로가기 링크가 없습니다. AI 팀의 커넥터 설정에서 넣어 주세요.', 'warn');
      return;
    }
    const text = W.buildTaskCard(task, step, state);
    const ok = await copyText(text);
    // Open inside the click gesture so popup blockers let it through.
    window.open(url, '_blank', 'noopener,noreferrer');
    if (ok) {
      W.markCopied(task, step, state, text);
      save();
      render();
    }
    toast(
      ok
        ? `카드를 복사하고 ${m.name}을(를) 새 탭에서 열었습니다. 붙여넣고 결과를 [PASTE RESULT]로 가져오세요.`
        : '카드 복사는 실패했지만 AI 링크를 열었습니다. COPY PROMPT를 다시 눌러 주세요.',
      ok ? 'ok' : 'warn',
    );
  },
  'open-paste'(node) {
    const task = taskById(state, node.dataset.task);
    const step = task && task.steps.find((s) => s.index === Number(node.dataset.step));
    if (!task || !step) return;
    openModal({
      title: `${step.index}단계 ${step.name} · 결과 붙여넣기`,
      wide: true,
      body: `
        <div class="notice"><span class="n-icon">📥</span><div><strong>${esc(roleName(step.role))}</strong>의 답변을 그대로 붙여넣으세요. 저장하면 이 단계가 <strong>COMPLETED</strong>가 되고, 결과가 다음 AI의 작업 카드에 자동 주입됩니다.</div></div>
        <div class="field">
          <label for="paste-input">결과 텍스트</label>
          <textarea id="paste-input" class="textarea textarea-prompt" placeholder="AI가 답한 내용을 여기에 붙여넣기 (Ctrl+V)"></textarea>
        </div>
        <div class="hint">${esc(task.id)} · ${esc(task.title)}</div>`,
      footer: `<button class="btn" type="button" data-action="close-modal">취소</button>
        <button class="btn btn-primary" type="button" data-action="save-paste" data-task="${esc(task.id)}" data-step="${step.index}">결과 저장 → 다음 단계</button>`,
    });
  },
  'save-paste'(node) {
    const task = taskById(state, node.dataset.task);
    const step = task && task.steps.find((s) => s.index === Number(node.dataset.step));
    const input = document.getElementById('paste-input');
    if (!task || !step || !input) return;
    const text = input.value.trim();
    if (!text) {
      toast('붙여넣은 내용이 비어 있습니다.', 'warn');
      return;
    }
    try {
      const next = W.applyResult(task, step, text, state);
      save();
      closeModal();
      render();
      toast(next ? `${step.name} 완료 → ${next.index}단계 ${next.name} 준비됨` : '모든 단계가 끝났습니다. 작업 완료.');
    } catch (err) {
      toast(err.message || '저장 실패', 'err');
    }
  },
  async 'api-run'(node) {
    const task = taskById(state, node.dataset.task);
    const step = task && task.steps.find((s) => s.index === Number(node.dataset.step));
    if (!task || !step) return;
    const member = memberById(state, step.role);
    if (!LLM.isApiMember(member)) {
      toast('이 단계 담당 AI가 지원 API(Anthropic·Gemini·Groq·OpenRouter·OpenAI·xAI·Z.ai·Cohere)로 연결되어 있지 않습니다.', 'warn');
      return;
    }
    if (ui.apiRun) {
      toast('이미 API 실행이 진행 중입니다. 끝난 뒤 다시 시도하세요.', 'warn');
      return;
    }
    // v1.7.0 — 전송 여부가 불확실한 단계는 새 키로 보내지 않는다(중복 실행 위험).
    if (IDEM.isUncertain(step)) {
      confirmModal({
        title: '전송 확인 필요 (uncertain)',
        message: `이 단계는 응답을 받지 못해 보류 중입니다(Idempotency-Key ${IDEM.idemKey(step)}). 같은 키로 다시 시도하면 Idempotency-Key를 지원하는 서버는 중복 실행하지 않습니다. 먼저 브리지·프로바이더 로그에서 요청이 있었는지 확인하는 것을 권장합니다.`,
        confirmLabel: '같은 키로 재시도',
        action: 'idem-retry',
        dataset: { task: task.id, step: step.index },
      });
      return;
    }
    if (step.status === STEP_STATUS.COMPLETED && step.result) {
      confirmModal({
        title: 'API 다시 실행',
        message: `이 단계에는 이미 결과(${step.result.length.toLocaleString()}자)가 있습니다. 다시 실행하면 결과를 새 응답으로 덮어씁니다.`,
        confirmLabel: '다시 실행',
        action: 'do-api-run',
        dataset: { task: task.id, step: step.index },
      });
      return;
    }
    await requestApiRun(task, step, member);
  },
  async 'do-api-run'(node) {
    const task = taskById(state, node.dataset.task);
    const step = task && task.steps.find((s) => s.index === Number(node.dataset.step));
    if (!task || !step) return;
    const member = memberById(state, step.role);
    closeModal();
    if (!member || !LLM.isApiMember(member)) return;
    await requestApiRun(task, step, member);
  },
  async 'do-api-budget-run'(node) {
    const task = taskById(state, node.dataset.task);
    const step = task && task.steps.find((s) => s.index === Number(node.dataset.step));
    if (!task || !step) return;
    const member = memberById(state, step.role);
    decidePendingApproval(APPROVAL_STATUS.APPROVED);
    closeModal();
    if (!member || !LLM.isApiMember(member)) return;
    await runApiStep(task, step, member);
  },
  async 'do-review-budget-run'(node) {
    const task = taskById(state, node.dataset.task);
    const member = memberById(state, node.dataset.member);
    if (!task || !member) return;
    decidePendingApproval(APPROVAL_STATUS.APPROVED);
    closeModal();
    const wf = node.dataset.scope === 'wf' ? ui.wf : ui.wf && ui.wf.fromTask === task.id ? ui.wf : null;
    await runReviewAi(task, member, { wf, budgetApproved: true });
  },
  async 'do-codeedit-budget-run'(node) {
    const p = projectById(state, node.dataset.project) || projectById(state, ui.ghProjectId);
    const wf = ui.wf;
    const member = memberById(state, node.dataset.member);
    decidePendingApproval(APPROVAL_STATUS.APPROVED);
    closeModal();
    if (!p || !wf || !wf.file || !member) return;
    if (node.dataset.file && wf.file !== node.dataset.file) {
      toast(`${node.dataset.file} 승인 뒤 다른 파일로 바뀌어 AI 코드 수정 요청을 보내지 않았습니다.`, 'warn');
      return;
    }
    const guard = W.codeEditGuard(state, member, p.id, W.CODE_EDIT_ACTIONS.REQUEST);
    if (!guard.ok) {
      W.activityPush(state, {
        type: 'CODE_EDIT_BLOCKED',
        level: 'warn',
        actor: member.id,
        taskId: wf.fromTask || null,
        message: `${wf.file} 코드 수정 요청 차단 — ${guard.message}`,
      });
      save();
      render();
      toast(guard.message, 'err');
      return;
    }
    if (!LLM.isApiMember(member) || !LLM.getMemberKey(member.id)) {
      toast('API 키가 없습니다.', 'err');
      return;
    }
    const prompt = wfCodeEditPrompt(p, wf, member);
    await sendWfCodeEditRequest(p, wf, member, prompt);
  },
  'skip-step'(node) {
    const task = taskById(state, node.dataset.task);
    const step = task && task.steps.find((s) => s.index === Number(node.dataset.step));
    if (!task || !step) return;
    approvalConfirm({
      task,
      kinds: ['STEP_SKIP'],
      summary: `${step.index}단계 ${step.name} 건너뛰기`,
      target: `${task.id} · ${step.name}`,
      stepIndex: step.index,
      title: '단계 건너뛰기',
      message: `${step.index}단계 ${step.name}을(를) SKIPPED로 넘기고 다음 단계로 갑니다. 이 결정은 활동 로그에 남습니다.`,
      confirmLabel: '건너뛰기',
      action: 'do-skip',
      dataset: { task: task.id, step: step.index },
    });
  },
  'do-skip'(node) {
    const task = taskById(state, node.dataset.task);
    const step = task && task.steps.find((s) => s.index === Number(node.dataset.step));
    if (!task || !step) return;
    decidePendingApproval(APPROVAL_STATUS.APPROVED);
    W.skipStep(task, step, state);
    save();
    closeModal();
    render();
    toast(`${step.name} 단계를 건너뛰었습니다.`, 'warn');
  },
  'revive-step'(node) {
    const task = taskById(state, node.dataset.task);
    const step = task && task.steps.find((s) => s.index === Number(node.dataset.step));
    if (!task || !step) return;
    W.reviveStep(task, step, state);
    save();
    render();
  },
  'fail-step'(node) {
    const task = taskById(state, node.dataset.task);
    const step = task && task.steps.find((s) => s.index === Number(node.dataset.step));
    if (!task || !step) return;
    openModal({
      title: `${step.name} · 실패 처리`,
      body: `<div class="notice warn"><span class="n-icon">!</span><div>실패로 기록하면 작업이 BLOCKED가 됩니다. QA 이슈로 남기고 수정 작업을 만드는 흐름을 권장합니다.</div></div>
        <div class="field"><label>사유</label><textarea class="textarea" id="fail-reason" placeholder="무엇이 막혔는지">${esc(step.failedReason || '')}</textarea></div>`,
      footer: `<button class="btn" type="button" data-action="close-modal">취소</button>
        <button class="btn btn-danger" type="button" data-action="do-fail" data-task="${esc(task.id)}" data-step="${step.index}">실패로 기록</button>`,
    });
  },
  'do-fail'(node) {
    const task = taskById(state, node.dataset.task);
    const step = task && task.steps.find((s) => s.index === Number(node.dataset.step));
    const ta = document.getElementById('fail-reason');
    if (!task || !step) return;
    W.failStep(task, step, state, ta ? ta.value.trim() : '');
    save();
    closeModal();
    render();
  },
  'delete-task'(node) {
    const task = taskById(state, node.dataset.task);
    if (!task) return;
    approvalConfirm({
      kinds: ['TASK_DELETE'],
      summary: `「${task.title}」 삭제`,
      target: task.id,
      title: '작업 삭제',
      message: `「${task.title}」(${task.id})을(를) 삭제합니다. 되돌릴 수 없으며, 먼저 JSON 백업을 권장합니다.`,
      confirmLabel: '삭제',
      danger: true,
      action: 'do-delete-task',
      dataset: { task: task.id },
    });
  },
  'do-delete-task'(node) {
    const id = node.dataset.task;
    decidePendingApproval(APPROVAL_STATUS.APPROVED);
    const task = taskById(state, id);
    // 작업이 쥐고 있던 파일 락도 함께 해제한다.
    const released = LOCKS.releaseLocksForTask(state, id);
    state.tasks = state.tasks.filter((t) => t.id !== id);
    save();
    closeModal();
    go('tasks');
    toast(`작업을 삭제했습니다.${released.length ? ` 파일 락 ${released.length}개도 해제했습니다.` : ''}`, 'warn');
  },
  'new-project'() {
    openModal({
      title: '새 프로젝트',
      body: `<div class="notice"><span class="n-icon">ℹ️</span><div>저장소는 GitHub에 먼저 만들어 두세요. 여기에는 owner/repo만 적으면 나중에 GitHub 탭에서 실제 데이터를 읽습니다.</div></div>
        <div class="form-grid">
          <div class="field"><label>이름</label><input class="input" id="np-name" placeholder="예: 새 프로젝트" /></div>
          <div class="field"><label>스택</label><input class="input" id="np-stack" placeholder="예: HTML · CSS · Vanilla JS" /></div>
          <div class="field"><label>owner</label><input class="input" id="np-owner" placeholder="narcionv-dev" /></div>
          <div class="field"><label>repo</label><input class="input" id="np-repo" placeholder="my-repo" /></div>
          <div class="field"><label>브랜치</label><input class="input" id="np-branch" value="main" /></div>
          <div class="field span-2"><label>설명</label><textarea class="textarea" id="np-desc" style="min-height:60px"></textarea></div>
          <div class="field span-2"><label>목적 (프로젝트 메모리)</label><textarea class="textarea" id="np-purpose" style="min-height:60px"></textarea></div>
        </div>`,
      footer: `<button class="btn" type="button" data-action="close-modal">취소</button>
        <button class="btn btn-primary" type="button" data-action="save-project">프로젝트 추가</button>`,
    });
  },
  'save-project'() {
    const get = (id) => {
      const el = document.getElementById(id);
      return el ? el.value.trim() : '';
    };
    const name = get('np-name');
    const repo = get('np-repo');
    const owner = get('np-owner');
    if (!name || !repo || !owner) {
      toast('이름·owner·repo는 필수입니다.', 'warn');
      return;
    }
    const id = `${repo}`.toLowerCase().replace(/[^a-z0-9-_]+/g, '-');
    if (state.projects.some((p) => p.id === id)) {
      toast('같은 id의 프로젝트가 이미 있습니다.', 'warn');
      return;
    }
    state.projects.push({
      id,
      name,
      owner,
      repo,
      branch: get('np-branch') || 'main',
      stack: get('np-stack') || '미지정',
      description: get('np-desc') || '',
      pagesUrl: '',
      memory: {
        purpose: get('np-purpose') || '',
        keyPaths: [],
        rules: [],
        doNot: [],
        design: [],
        current: '',
      },
      docPaths: [],
      seed: false,
      createdAt: nowIso(),
    });
    save();
    closeModal();
    render();
    toast(`프로젝트 「${name}」을(를) 추가했습니다.`);
  },
  'open-memory'(node) {
    projectMemoryModal(node.dataset.project);
  },
  'save-memory'(node) {
    const p = projectById(state, node.dataset.project);
    if (!p) return;
    const read = (key) => {
      const el = document.querySelector(`[data-mem="${key}"]`);
      return el ? el.value : '';
    };
    const lines = (v) => v.split('\n').map((s) => s.trim()).filter(Boolean);
    p.memory = {
      ...p.memory,
      purpose: read('purpose').trim(),
      current: read('current').trim(),
      rules: lines(read('rules')),
      doNot: lines(read('doNot')),
      design: lines(read('design')),
    };
    save();
    closeModal();
    render();
    toast('프로젝트 메모리를 저장했습니다. 다음 작업 카드부터 반영됩니다.');
  },
  'gh-open-project'(node) {
    ui.ghProjectId = node.dataset.project;
    state.ui.ghProjectId = ui.ghProjectId;
    save();
    ui.ghTab = 'docs';
    go('github');
  },
  'new-member'() {
    newMemberModal();
  },
  'member-preset'(node) {
    const key = node.dataset.preset;
    const preset = AI_PRESETS.find((p) => p.key === key) || null;
    const q = (k) => document.querySelector(`[data-nm="${k}"]`);
    const setVal = (k, v) => {
      const el = q(k);
      if (!el) return;
      el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    if (!preset) {
      ['name', 'provider', 'model', 'instructions', 'customRole', 'webUrl', 'endpoint'].forEach((k) => setVal(k, ''));
      setVal('initials', 'AI');
      setVal('accent', MEMBER_ACCENTS[0]);
      const conn = q('connectionType');
      if (conn) {
        conn.value = 'MANUAL';
        conn.dispatchEvent(new Event('change', { bubbles: true }));
      }
      document.querySelectorAll('[data-nm="roles"] input').forEach((i) => {
        i.checked = i.value === 'PLANNER';
      });
    } else {
      setVal('name', preset.name);
      setVal('provider', preset.provider);
      setVal('model', preset.model);
      setVal('instructions', preset.instructions);
      setVal('webUrl', preset.webUrl);
      setVal('initials', suggestInitials(preset.name));
      setVal('accent', preset.accent);
      setVal('endpoint', preset.endpoint || '');
      const conn = q('connectionType');
      if (conn) {
        conn.value = preset.connectionType === 'API' ? 'API' : 'MANUAL';
        conn.dispatchEvent(new Event('change', { bubbles: true }));
      }
      document.querySelectorAll('[data-nm="roles"] input').forEach((i) => {
        i.checked = preset.roles.includes(i.value);
      });
    }
    document.querySelectorAll('[data-action="member-preset"]').forEach((b) => {
      b.classList.toggle('is-on', b === node);
    });
    const nameEl = q('name');
    if (nameEl) nameEl.focus();
    toast(
      preset
        ? `${preset.name} 프리셋을 채웠습니다.${preset.keyHint ? ` ${preset.keyHint}` : ' 그대로 추가하거나 이름·지시문을 바꾸세요.'}`
        : '직접 입력 — 이름만 적고 Enter를 눌러도 추가됩니다.',
    );
  },
  'pick-accent'(node) {
    const el = document.querySelector('[data-nm="accent"]');
    if (el) {
      el.value = node.dataset.accent;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
  },
  'pick-edit-accent'(node) {
    const el = document.querySelector('[data-mf="accent"]');
    if (el) {
      el.value = node.dataset.accent;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
  },
  'create-member'() {
    const read = (key) => {
      const el = document.querySelector(`[data-nm="${key}"]`);
      return el ? el.value : '';
    };
    const name = read('name').trim();
    if (!name) {
      toast('AI 이름을 먼저 적어 주세요.', 'warn');
      const el = document.querySelector('[data-nm="name"]');
      if (el) el.focus();
      return;
    }
    if (name.length > 40) {
      toast('이름은 40자 이내로 적어 주세요.', 'warn');
      return;
    }
    const checkedRoles = Array.from(document.querySelectorAll('[data-nm="roles"] input:checked'))
      .map((n) => n.value)
      .filter((r) => r !== 'CUSTOM');
    const extraRoles = read('customRole')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const roles = checkedRoles.concat(extraRoles.filter((r) => !checkedRoles.includes(r)));
    const connectionType = read('connectionType') || 'MANUAL';
    const endpoint = read('endpoint').trim();
    const webRaw = read('webUrl').trim();
    const webUrl = safeWebUrl(webRaw);
    const accentVal = read('accent');
    const enabledEl = document.querySelector('[data-nm="enabled"]');
    const readProjects = (scope) =>
      Array.from(document.querySelectorAll(`[data-${scope}="project"]:checked`))
        .map((n) => n.value)
        .filter(Boolean);
    const readPermissions = (scope) => {
      const box = (key) => document.querySelector(`[data-${scope}="perm"][data-perm="${key}"]`);
      const on = (key) => Boolean(box(key) && box(key).checked);
      return normalizeMemberPermissions({
        canRead: on('canRead'),
        canWrite: on('canWrite'),
        canReview: on('canReview'),
        canCommit: on('canCommit'),
        canMerge: false,
      });
    };
    const assignedProjectIds = normalizeAssignedProjectIds(readProjects('nm'));
    const permissions = readPermissions('nm');
    const member = {
      id: uniqueMemberId(state, name),
      name,
      provider: read('provider').trim() || '미지정',
      roles: roles.length ? roles : ['CUSTOM'],
      connectionType,
      apiStatus:
        connectionType === 'MANUAL' || !endpoint ? API_STATUS.NOT_CONNECTED : API_STATUS.UNKNOWN,
      enabled: enabledEl ? enabledEl.checked : true,
      endpoint: connectionType === 'MANUAL' ? '' : endpoint,
      model: read('model').trim(),
      instructions: read('instructions').trim(),
      accent: /^#[0-9a-f]{6}$/i.test(accentVal) ? accentVal : MEMBER_ACCENTS[0],
      initials: normalizeInitials(read('initials'), name),
      webUrl,
      custom: true,
      addedFrom: 'manual',
      createdAt: nowIso(),
      // v1.9.0 (Phase 1) — 선택 필드: 담당 프로젝트·권한(canMerge 항상 false)
      assignedProjectIds,
      permissions,
    };
    state.team.push(member);
    W.activityPush(state, {
      type: 'MEMBER_ADDED',
      level: 'success',
      actor: member.id,
      message: `AI 멤버 「${member.name}」(${member.roles.join(' / ')})를 추가했습니다.`,
    });
    save();
    closeModal();
    render();
    toast(
      webRaw && !webUrl
        ? `${member.name}을(를) 추가했습니다. 링크는 http/https 주소가 아니라 저장하지 않았습니다.`
        : `${member.name}을(를) AI 팀에 추가했습니다. 작업 상세의 담당 AI에서 바로 고를 수 있습니다.`,
      webRaw && !webUrl ? 'warn' : 'ok',
    );
  },
  'delete-member'(node) {
    const m = memberById(state, node.dataset.member);
    if (!m) return;
    if (!m.custom) {
      toast('기본 팀 멤버는 삭제할 수 없습니다. 필요 없으면 중지로 숨기세요.', 'warn');
      return;
    }
    const assigned = state.tasks.reduce(
      (n, t) => n + t.steps.filter((s) => s.role === m.id).length,
      0,
    );
    const fallback = state.team.find((x) => x.id !== m.id && x.enabled) || state.team.find((x) => x.id !== m.id);
    confirmModal({
      title: 'AI 멤버 삭제',
      message: `「${m.name}」을(를) AI 팀에서 삭제합니다.${
        assigned
          ? ` 이 AI가 담당한 ${assigned}개 단계는 「${fallback ? fallback.name : '담당 없음'}」에게 넘어가고, 작업 기록과 붙여넣은 결과는 그대로 남습니다.`
          : ' 아직 담당한 단계는 없습니다. 작업 기록은 그대로 남습니다.'
      }`,
      confirmLabel: '삭제',
      danger: true,
      action: 'do-delete-member',
      dataset: { member: m.id, fallback: fallback ? fallback.id : '' },
    });
  },
  'do-delete-member'(node) {
    const id = node.dataset.member;
    const m = memberById(state, id);
    if (!m) return;
    const fallbackId = node.dataset.fallback;
    let moved = 0;
    state.tasks.forEach((t) =>
      t.steps.forEach((s) => {
        if (s.role === id) {
          s.role = fallbackId;
          moved += 1;
        }
      }),
    );
    state.team = state.team.filter((x) => x.id !== id);
    try {
      sessionStorage.removeItem(`ai_office_key_${id}`);
    } catch (err) {
      /* ignore */
    }
    W.activityPush(state, {
      type: 'MEMBER_REMOVED',
      level: 'warn',
      message: `AI 멤버 「${m.name}」을(를) 삭제했습니다.${
        moved ? ` ${moved}개 단계의 담당을 「${roleName(fallbackId)}」로 넘겼습니다.` : ''
      }`,
    });
    save();
    closeModal();
    render();
    toast(`${m.name}을(를) 삭제했습니다.${moved ? ` ${moved}개 단계는 ${roleName(fallbackId)}에게 넘겼습니다.` : ''}`, 'warn');
  },
  'edit-member'(node) {
    memberModal(node.dataset.member);
  },
  'save-member'(node) {
    const m = memberById(state, node.dataset.member);
    if (!m) return;
    const val = (key) => {
      const el = document.querySelector(`[data-mf="${key}"]`);
      return el ? el.value : '';
    };
    m.name = val('name').trim() || m.name;
    m.provider = val('provider').trim();
    m.roles = val('roles')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (!m.roles.length) m.roles = ['CUSTOM'];
    m.connectionType = val('connectionType');
    m.model = val('model').trim();
    m.endpoint = val('endpoint').trim();
    m.instructions = val('instructions').trim();
    const enabled = document.querySelector('[data-mf="enabled"]');
    m.enabled = enabled ? enabled.checked : m.enabled;
    m.initials = normalizeInitials(val('initials'), m.name);
    const accentVal = val('accent');
    if (/^#[0-9a-f]{6}$/i.test(accentVal)) m.accent = accentVal;
    // v1.9.0 (Phase 1) — 담당 프로젝트·권한 저장(canMerge는 항상 false로 강제)
    m.assignedProjectIds = normalizeAssignedProjectIds(
      Array.from(document.querySelectorAll('[data-mf="project"]:checked')).map((n) => n.value),
    );
    const permBox = (key) => document.querySelector(`[data-mf="perm"][data-perm="${key}"]`);
    const permOn = (key) => Boolean(permBox(key) && permBox(key).checked);
    m.permissions = normalizeMemberPermissions({
      canRead: permOn('canRead'),
      canWrite: permOn('canWrite'),
      canReview: permOn('canReview'),
      canCommit: permOn('canCommit'),
      canMerge: false,
    });
    const webRaw = val('webUrl').trim();
    m.webUrl = safeWebUrl(webRaw);
    if (m.connectionType === 'MANUAL') {
      m.apiStatus = API_STATUS.NOT_CONNECTED;
      try {
        sessionStorage.removeItem(`ai_office_key_${m.id}`);
      } catch (err) {
        /* ignore */
      }
    } else if (!m.endpoint) {
      m.apiStatus = API_STATUS.UNKNOWN;
    }
    const keyInput = document.querySelector('[data-mf="apikey"]');
    if (keyInput) {
      const v = keyInput.value.trim();
      // An empty field keeps the existing session key; deleting it is the
      // explicit [삭제] button in 설정. This avoids wiping a key just by saving.
      if (v) {
        if (!LLM.setMemberKey(m.id, v)) toast('sessionStorage에 저장하지 못했습니다.', 'err');
      }
    }
    save();
    closeModal();
    render();
    toast(
      webRaw && !m.webUrl
        ? `${m.name} 설정을 저장했습니다. 링크는 http/https 주소가 아니라서 비워 두었습니다.`
        : `${m.name} 설정을 저장했습니다.`,
      webRaw && !m.webUrl ? 'warn' : 'ok',
    );
  },
  'toggle-member'(node) {
    const m = memberById(state, node.dataset.member);
    if (!m) return;
    m.enabled = !m.enabled;
    save();
    render();
    toast(`${m.name} ${m.enabled ? '사용' : '중지'}`);
  },
  'free-team'() {
    freeTeamModal();
  },
  'do-free-team'() {
    const { added, skipped } = applyFreeTeamPreset(state);
    save();
    closeModal();
    render();
    toast(
      added.length
        ? `0원 무료 AI 팀 — ${added.length}명 추가${skipped.length ? ` · ${skipped.length}명은 이미 있어 건너뜀` : ''}. 키는 설정에서 넣으세요.`
        : '추가할 멤버가 없습니다 — 무료 프로바이더가 이미 모두 연결되어 있습니다.',
      added.length ? 'ok' : 'warn',
    );
  },
  'send-to-workflow'(node) {
    const task = taskById(state, node.dataset.task);
    const step = task && task.steps.find((s) => s.index === Number(node.dataset.step));
    if (!task || !step) return;
    if (!String(step.result || '').trim()) {
      toast('이 단계에는 아직 결과가 없습니다. API 실행이나 결과 붙여넣기로 먼저 결과를 만드세요.', 'warn');
      return;
    }
    const p = projectById(state, task.projectId);
    if (!p || !p.owner || !p.repo) {
      toast('이 작업에는 GitHub 저장소가 연결된 프로젝트가 없습니다. 프로젝트를 먼저 고르세요.', 'warn');
      return;
    }
    state.ui.ghProjectId = p.id;
    ui.ghProjectId = p.id;
    ui.ghTab = 'workflow';
    ui.doc = null;
    ui.wf = null;
    const wf = wfGet(p);
    wf.source = `${task.id}::${step.index}`;
    wf.fromTask = task.id;
    wf.fromStep = step.index;
    wf.intent = `${step.name} 결과 ${step.result.length.toLocaleString()}자를 수정안 초안으로 가져왔습니다. ${p.owner}/${p.repo}에서 대상 파일을 고르세요.`;
    wf.pendingDraft = step.result;
    wf.message = `feat: ${task.title} (${task.id})`;
    wf.prTitle = `[${task.id}] ${task.title} — ${step.name}`;
    wf.prBody = wfTaskPrBody(task, step, wf);
    wf.auto = { branch: false, message: false, title: false, body: false };
    save();
    go('github');
    toast(`${task.id} ${step.index}단계 결과를 워크플로로 보냈습니다 — 파일을 고르면 수정안에 들어갑니다.`);
  },
  async 'test-member'(node) {
    const m = memberById(state, node.dataset.member);
    if (!m) return;
    if (m.id === 'github') {
      await testGitHub(true);
      return;
    }
    if (!m.endpoint) {
      toast(`${m.name}은(는) 엔드포인트가 없습니다. 설정에서 주소를 먼저 넣으세요.`, 'warn');
      return;
    }
    if (LLM.isApiMember(m)) {
      await testApiMember(m);
      return;
    }
    toast(`${m.name} 엔드포인트 확인은 아직 자동화되어 있지 않습니다. (지원: Anthropic·Gemini·Groq·OpenRouter·OpenAI·xAI·Z.ai·Cohere)`, 'warn');
  },
  'qa-set'(node) {
    const task = taskById(state, node.dataset.task);
    if (!task) return;
    W.qaSetItem(task, node.dataset.key, node.dataset.status);
    save();
    render();
  },
  'qa-verdict'(node) {
    const task = taskById(state, node.dataset.task);
    if (!task) return;
    const noteEl = document.querySelector(`[data-input="qa-verdict-note"][data-task="${task.id}"]`);
    W.qaSetVerdict(task, node.dataset.verdict, noteEl ? noteEl.value : '', state);
    save();
    render();
    toast(`QA 판정 ${node.dataset.verdict}로 기록했습니다.`);
  },
  'add-issue'(node) {
    const task = taskById(state, node.dataset.task);
    if (!task) return;
    const val = (id) => {
      const el = document.getElementById(id);
      return el ? el.value.trim() : '';
    };
    const problem = val('iss-problem');
    if (!problem) {
      toast('Problem(제목)을 적어 주세요.', 'warn');
      return;
    }
    W.addIssue(task, {
      problem,
      severity: val('iss-severity') || 'MEDIUM',
      file: val('iss-file'),
      description: val('iss-desc'),
      steps: val('iss-steps'),
      suggestedFix: val('iss-fix'),
    });
    save();
    render();
    toast(val('iss-steps') ? '이슈를 재현 경로와 함께 기록했습니다.' : '이슈를 기록했습니다. 재현 경로를 함께 적으면 수정 작업에 그대로 넘어갑니다.', val('iss-steps') ? 'ok' : 'warn');
  },
  'del-issue'(node) {
    const task = taskById(state, node.dataset.task);
    if (!task) return;
    W.removeIssue(task, node.dataset.issue);
    save();
    render();
  },
  'create-fix'(node) {
    const task = taskById(state, node.dataset.task);
    if (!task) return;
    const qa = W.qaEnsure(task);
    const checked = Array.from(document.querySelectorAll('[data-issue-check]:checked')).map(
      (n) => n.dataset.issueCheck,
    );
    if (!qa.issues.length) {
      toast('먼저 이슈를 기록하세요.', 'warn');
      return;
    }
    if (!checked.length) {
      toast('수정할 이슈를 선택하세요.', 'warn');
      return;
    }
    const fix = W.createFixTask(task, state, checked);
    save();
    go(`tasks/${fix.id}`);
    toast(`수정 작업 ${fix.id}를 만들었습니다.`);
  },
  'qa-open-task'(node) {
    ui.qaTaskId = node.dataset.task;
    state.ui.qaTaskId = ui.qaTaskId;
    save();
    go('qa');
  },
  'qa-persona'(node) {
    const task = taskById(state, node.dataset.task);
    if (!task) return;
    W.qaPersonaSet(task, node.dataset.key, node.dataset.status);
    save();
    render();
  },

  /* ── v1.5.0 · 병렬 / 토론 모드 ───────────────────────────────────── */
  'par-mode'(node) {
    const task = taskById(state, node.dataset.task);
    const step = task && task.steps.find((s) => s.index === Number(node.dataset.step));
    if (!task || !step) return;
    ui.parSel[`${parSelKey(task, step)}:mode`] = node.dataset.mode === 'DEBATE' ? 'DEBATE' : 'PARALLEL';
    render();
  },
  async 'par-run'(node) {
    const task = taskById(state, node.dataset.task);
    const step = task && task.steps.find((s) => s.index === Number(node.dataset.step));
    if (!task || !step) return;
    if (ui.parRun) {
      toast('이미 병렬·토론 실행이 진행 중입니다.', 'warn');
      return;
    }
    const cands = LLM.parallelCandidates({ team: state.team, hasKey: LLM.getMemberKey });
    const sel = parallelSelection(task, step, cands).filter((id) => cands.some((c) => c.member.id === id && c.hasKey));
    const members = sel.map((id) => memberById(state, id)).filter(Boolean);
    const modeKey = node.dataset.mode === 'DEBATE' ? 'DEBATE' : 'PARALLEL';
    if (modeKey === 'DEBATE' && members.length < 2) {
      toast('토론 모드는 키가 있는 API 멤버를 2명 이상 골라야 합니다.', 'warn');
      return;
    }
    if (!members.length) {
      toast('키가 있는 API 멤버를 1명 이상 고르세요. 키가 없으면 [모의 미리보기]로 흐름만 확인할 수 있습니다.', 'warn');
      return;
    }
    await runParallelStep(task, step, members, modeKey);
  },
  'par-demo'(node) {
    const task = taskById(state, node.dataset.task);
    const step = task && task.steps.find((s) => s.index === Number(node.dataset.step));
    if (!task || !step) return;
    if (ui.parRun) return;
    const cands = LLM.parallelCandidates({ team: state.team, hasKey: LLM.getMemberKey });
    let sel = parallelSelection(task, step, cands).map((id) => memberById(state, id)).filter(Boolean);
    if (!sel.length) sel = cands.slice(0, 2).map((c) => c.member);
    if (!sel.length) {
      toast('데모를 보여줄 API 멤버가 없습니다. AI 팀에서 무료 팀을 먼저 세팅하세요.', 'warn');
      return;
    }
    runDemoParallel(task, step, sel, node.dataset.mode === 'DEBATE' ? 'DEBATE' : 'PARALLEL');
  },
  'par-apply'(node) {
    const task = taskById(state, node.dataset.task);
    const step = task && task.steps.find((s) => s.index === Number(node.dataset.step));
    const par = step && step.parallel;
    if (!task || !step || !par) return;
    if (par.demo) {
      toast('모의(데모) 결과는 단계 결과로 저장하지 않습니다. 실제 API로 바꿔 다시 실행하세요.', 'warn');
      return;
    }
    let entry = null;
    if (node.dataset.consensus) entry = par.consensus;
    else entry = (par.results || []).find((e) => e.memberId === node.dataset.member) || null;
    if (!entry || entry.status !== 'OK' || !String(entry.text || '').trim()) {
      toast('반영할 수 있는 답변이 없습니다.', 'warn');
      return;
    }
    const label = `${par.mode === 'DEBATE' ? '토론' : '병렬'} 모드 — ${entry.name}${node.dataset.consensus ? ' 합의안' : ' 답변'} 채택`;
    try {
      const out = W.applyParallelResult(task, step, entry.text, state, {
        comment: label,
        source: par.mode === 'DEBATE' ? 'DEBATE' : 'PARALLEL',
        providerLabel: entry.providerLabel,
        model: entry.model,
        memberId: entry.memberId,
      });
      save();
      render();
      toast(
        out.applied === 'RESULT'
          ? `${entry.name} 답변을 ${step.index}단계 결과로 저장했습니다${out.next ? ` → ${out.next.index}단계 ${out.next.name} 준비됨` : ''}.`
          : `${entry.name} 답변으로 ${step.index}단계 결과를 갱신했습니다 (다음 단계 순서 유지).`,
      );
    } catch (err) {
      toast(err.message || '반영 실패', 'err');
    }
  },

  /* ── v1.7.0 · 비교(Compare) 모드 ─────────────────────────────────── */
  'cmp-run'(node) {
    const task = taskById(state, node.dataset.task);
    const step = task && task.steps.find((s) => s.index === Number(node.dataset.step));
    if (!task || !step) return;
    if (ui.cmpRun || ui.parRun || ui.apiRun) {
      toast('다른 실행이 진행 중입니다. 끝난 뒤 다시 시도하세요.', 'warn');
      return;
    }
    if (IDEM.isSending(step)) {
      toast(`이 단계는 방금 요청을 보냈습니다 (Idempotency-Key ${IDEM.idemKey(step)}). 응답이 올 때까지 다시 보내지 않습니다.`, 'warn');
      return;
    }
    const cands = LLM.parallelCandidates({ team: state.team, hasKey: LLM.getMemberKey });
    const sel = compareSelection(task, step, cands).filter((id) => cands.some((c) => c.member.id === id && c.hasKey));
    const problem = W.compareSelectionProblem(sel.length);
    if (problem) {
      toast(problem, 'warn');
      return;
    }
    const members = sel.map((id) => memberById(state, id)).filter(Boolean);
    runCompareStep(task, step, members);
  },
  'cmp-apply'(node) {
    const task = taskById(state, node.dataset.task);
    const step = task && task.steps.find((s) => s.index === Number(node.dataset.step));
    const entry = step && step.compare && (step.compare.entries || []).find((e) => e.memberId === node.dataset.member);
    if (!task || !step || !entry) return;
    if (entry.status !== 'OK' || !String(entry.text || '').trim()) {
      toast('채택할 수 있는 답변이 없습니다. 실제 오류를 확인하세요.', 'warn');
      return;
    }
    try {
      const out = W.applyCompareResult(task, step, entry.text, state, {
        comment: `비교(Compare) 모드 — ${entry.name} 답변 채택`,
        providerLabel: entry.providerLabel,
        model: entry.model,
        memberId: entry.memberId,
        memberName: entry.name,
        idempotencyKey: entry.idempotencyKey || '',
      });
      save();
      render();
      toast(
        out.applied === 'RESULT'
          ? `${entry.name} 답변을 ${step.index}단계 결과로 저장했습니다${out.next ? ` → ${out.next.index}단계 ${out.next.name} 준비됨` : ''}.`
          : `${entry.name} 답변으로 ${step.index}단계 결과를 갱신했습니다 (다음 단계 순서 유지).`,
      );
    } catch (err) {
      toast(err.message || '채택 실패', 'err');
    }
  },
  async 'cmp-copy'(node) {
    const task = taskById(state, node.dataset.task);
    const step = task && task.steps.find((s) => s.index === Number(node.dataset.step));
    const entry = step && step.compare && (step.compare.entries || []).find((e) => e.memberId === node.dataset.member);
    if (!entry) return;
    const ok = await copyText(String(entry.text || ''));
    toast(ok ? `${entry.name} 답변을 복사했습니다.` : '클립보드에 복사하지 못했습니다.', ok ? 'ok' : 'err');
  },

  /* ── v1.7.0 · Idempotency-Key / 전송 확인 필요(uncertain) ─────────── */
  async 'idem-retry'(node) {
    const task = taskById(state, node.dataset.task);
    const step = task && task.steps.find((s) => s.index === Number(node.dataset.step));
    if (!task || !step) return;
    if (ui.apiRun) {
      toast('이미 API 실행이 진행 중입니다.', 'warn');
      return;
    }
    if (IDEM.isSending(step)) {
      toast('아직 전송 중입니다. 응답이 올 때까지 기다리세요.', 'warn');
      return;
    }
    const member = memberById(state, step.role);
    if (!member || !LLM.isApiMember(member)) {
      toast('이 단계의 담당 AI가 API 멤버가 아닙니다. 담당 AI를 API 멤버로 바꾸거나 [결과 붙여넣기]를 쓰세요.', 'warn');
      return;
    }
    await runApiStep(task, step, member, { retry: true });
  },
  'idem-paste'(node) {
    actions['open-paste']({ dataset: { task: node.dataset.task, step: node.dataset.step } });
  },
  'idem-absent'(node) {
    const task = taskById(state, node.dataset.task);
    const step = task && task.steps.find((s) => s.index === Number(node.dataset.step));
    if (!task || !step || !step.idem) return;
    IDEM.markAbsent(step, '사용자 확인 — 요청이 나가지 않음');
    step.apiError = null;
    W.activityPush(state, {
      type: 'IDEM_ABSENT',
      level: 'info',
      actor: step.role,
      taskId: task.id,
      message: `${step.index}단계 ${step.name} — Idempotency-Key ${IDEM.idemKey(step)} 전송 안 됨을 사용자가 확인해 보류를 해제했습니다.`,
    });
    save();
    render();
    toast('보류를 해제했습니다. 같은 키로 다시 실행할 수 있습니다.', 'ok');
  },
  'idem-mark-uncertain'(node) {
    const task = taskById(state, node.dataset.task);
    const step = task && task.steps.find((s) => s.index === Number(node.dataset.step));
    if (!task || !step || !step.idem) return;
    IDEM.markUncertain(step, {
      code: 'INTERRUPTED',
      message: '페이지를 새로고침하거나 탭을 닫아 응답을 받지 못했습니다. 요청이 도착했는지 서버 로그로 확인하세요.',
    });
    save();
    render();
    toast('전송 확인 필요 상태로 표시했습니다. 자동으로 다시 보내지 않습니다.', 'warn');
  },
  'set-idem-header'(node) {
    state.settings.idempotencyHeader = node.dataset.value === 'on';
    save();
    render();
    toast(
      state.settings.idempotencyHeader
        ? 'Idempotency-Key 헤더를 모든 직접 호출에도 보냅니다 — 프로바이더가 이 헤더를 CORS 허용 목록에 두지 않으면 호출이 막힐 수 있습니다.'
        : 'Idempotency-Key는 안전한 경로(로컬 브리지·릴레이)에만 헤더로 보냅니다.',
      state.settings.idempotencyHeader ? 'warn' : 'ok',
    );
  },
  'add-local-bridge'(node) {
    const kind = node.dataset.bridge || '';
    if (kind === 'custom') {
      const el = document.getElementById('lb-endpoint');
      const endpoint = el ? el.value.trim() : '';
      if (!isLoopbackEndpoint(endpoint)) {
        toast('127.0.0.1 · localhost 주소를 넣어 주세요. 예: http://127.0.0.1:1234/v1/chat/completions', 'warn');
        return;
      }
      addLocalBridgeMember({ endpoint });
      return;
    }
    const bridge = localBridgeById(kind);
    if (!bridge) return;
    addLocalBridgeMember({ bridge });
  },

  /* ── v1.5.0 · 단계별 피드백 재실행 ───────────────────────────────── */
  async 'rev-run'(node) {
    const task = taskById(state, node.dataset.task);
    const step = task && task.steps.find((s) => s.index === Number(node.dataset.step));
    if (!task || !step) return;
    const input = document.getElementById('rev-input');
    const comment = input ? input.value.trim() : '';
    if (!comment) {
      toast('한 줄 수정 지시를 먼저 적어 주세요.', 'warn');
      if (input) input.focus();
      return;
    }
    if (ui.apiRun) {
      toast('API 실행이 진행 중입니다. 끝난 뒤 다시 시도하세요.', 'warn');
      return;
    }
    await runRevision(task, step, comment);
  },
  async 'rev-copy'(node) {
    const task = taskById(state, node.dataset.task);
    const step = task && task.steps.find((s) => s.index === Number(node.dataset.step));
    if (!task || !step) return;
    const comment = (ui.rev && ui.rev.comment) || '';
    const attempt = (Array.isArray(step.revisions) ? step.revisions.length : 0) + 1;
    const card = W.buildTaskCard(task, step, state, { revision: { comment, attempt, previousResult: step.result || '' } });
    const ok = await copyText(card);
    toast(ok ? '수정 지시가 반영된 카드를 복사했습니다.' : '클립보드에 복사하지 못했습니다.', ok ? 'ok' : 'err');
  },
  'rev-save'(node) {
    const task = taskById(state, node.dataset.task);
    const step = task && task.steps.find((s) => s.index === Number(node.dataset.step));
    const box = document.getElementById('rev-paste');
    if (!task || !step || !box) return;
    const text = box.value.trim();
    if (!text) {
      toast('재실행 결과를 붙여넣어 주세요.', 'warn');
      return;
    }
    try {
      const out = W.applyParallelResult(task, step, text, state, {
        comment: (ui.rev && ui.rev.comment) || '',
        source: 'MANUAL_REVISION',
      });
      save();
      closeModal();
      ui.rev = null;
      render();
      toast(
        out.applied === 'REVISION'
          ? `${step.index}단계 결과를 ${out.attempt}회차 재실행으로 갱신했습니다 (다음 단계 순서 유지).`
          : `${step.index}단계 결과로 저장했습니다${out.next ? ` → ${out.next.index}단계 ${out.next.name} 준비됨` : ''}.`,
      );
    } catch (err) {
      toast(err.message || '저장 실패', 'err');
    }
  },

  /* ── v1.5.0 · 프로젝트 메모리 1클릭 승격 ──────────────────────────── */
  'promote-memory'(node) {
    const task = taskById(state, node.dataset.task);
    if (!task) return;
    const p = projectById(state, task.projectId);
    if (!p) {
      toast('이 작업에는 연결된 프로젝트가 없습니다. 프로젝트를 먼저 고르세요.', 'warn');
      return;
    }
    const step = node.dataset.step ? task.steps.find((s) => s.index === Number(node.dataset.step)) : W.currentStep(task) || task.steps[0];
    const auto = node.dataset.kind === 'auto' ? defaultMemoryKind(task, step) : node.dataset.kind === 'doNot' ? 'doNot' : 'rules';
    const suggestion = memorySuggestion(task, step);
    ui.rev = { ...(ui.rev || {}), promote: { taskId: task.id, stepIndex: step ? step.index : null } };
    openModal({
      title: `${p.name} · 프로젝트 메모리로 승격`,
      wide: true,
      body: `
        <div class="notice"><span class="n-icon">🧠</span><div>여기 저장하면 앞으로 이 프로젝트의 <strong>모든 작업 카드 PROJECT MEMORY</strong>에 바로 들어갑니다. 규칙(rules)은 “지켜야 할 것”, 하지 말 것(doNot)은 “하면 안 되는 것”입니다.</div></div>
        <div class="field"><label>저장 위치</label>
          <select class="select" id="mem-kind">
            <option value="rules" ${auto === 'rules' ? 'selected' : ''}>rules — 작업 규칙</option>
            <option value="doNot" ${auto === 'doNot' ? 'selected' : ''}>doNot — 하지 말 것</option>
          </select>
        </div>
        <div class="field"><label for="mem-text">내용 (한 줄)</label>
          <input class="input" id="mem-text" value="${esc(suggestion)}" placeholder="예: 390px에서는 카드 간격을 12px로 유지한다" />
          <span class="hint">${suggestion ? '검수 기록에서 한 줄을 미리 채웠습니다. 필요하면 고치세요.' : '이 작업에 남은 수정 지시·QA 제안이 없어 직접 적습니다.'}</span>
        </div>
        <div class="hint">현재 ${esc(p.name)} 메모리 — rules ${(p.memory.rules || []).length}개 · doNot ${(p.memory.doNot || []).length}개</div>`,
      footer: `<button class="btn" type="button" data-action="close-modal">취소</button>
        <button class="btn btn-primary" type="button" data-action="do-promote-memory" data-task="${esc(task.id)}">메모리에 저장</button>`,
    });
  },
  'do-promote-memory'(node) {
    const task = taskById(state, node.dataset.task);
    if (!task) return;
    const p = projectById(state, task.projectId);
    const kindEl = document.getElementById('mem-kind');
    const textEl = document.getElementById('mem-text');
    if (!p || !textEl) return;
    const kind = kindEl && kindEl.value === 'doNot' ? 'doNot' : 'rules';
    const out = promoteToProjectMemory(p, kind, textEl.value);
    if (!out.added) {
      toast(out.reason || '저장하지 못했습니다.', 'warn');
      return;
    }
    W.activityPush(state, {
      type: 'MEMORY_PROMOTED',
      level: 'success',
      taskId: task.id,
      message: `${p.name} 프로젝트 메모리 ${kind}에 추가: ${out.text}`,
    });
    save();
    closeModal();
    render();
    toast(`${p.name} ${kind}에 저장했습니다. 다음 작업 카드부터 반영됩니다.`);
  },
  /* ── v1.8.0 (Phase 3) · 12상태·락·승인·로그 내보내기 ─────────────── */
  'phase-set'(node) {
    const task = taskById(state, node.dataset.task);
    const el = document.querySelector(`[data-input="phase-select"][data-task="${node.dataset.task}"]`);
    if (!task || !el) return;
    const out = W.setTaskPhase(task, el.value, state, { source: 'MANUAL', actor: 'user', note: '사용자가 직접 변경' });
    if (!out.ok) {
      toast(out.message || '이 상태로는 바꿀 수 없습니다.', 'warn');
      return;
    }
    save();
    render();
    toast(
      out.changed
        ? `단계 상태를 ${taskPhaseLabel(out.to)}(${out.to})로 바꿨습니다.`
        : `이미 ${taskPhaseLabel(out.to)} 상태입니다.`,
    );
  },
  'phase-sync'(node) {
    const task = taskById(state, node.dataset.task);
    if (!task) return;
    const out = W.syncTaskPhase(task, state, { source: 'MANUAL_SYNC', note: '단계·승인 기록에서 다시 계산' });
    save();
    render();
    toast(
      out.changed
        ? `단계·승인 기록에서 다시 계산해 ${taskPhaseLabel(task.phase)}로 맞췄습니다(이전 ${out.from}).`
        : `기록과 이미 일치합니다 — ${taskPhaseLabel(task.phase)}.`,
    );
  },
  'lock-acquire'(node) {
    const task = taskById(state, node.dataset.task);
    if (!task) return;
    const paths = (task.scopeFiles || []).filter(Boolean);
    if (!paths.length) {
      toast('수정 범위(scopeFiles)에 파일이 없어 락을 걸 대상이 없습니다.', 'warn');
      return;
    }
    const ttl = ui.lockTtl || LOCKS.LOCK_TTL_MS;
    const out = LOCKS.acquireLocksForTask(state, task, { memberId: (W.currentStep(task) || {}).role || '', ttlMs: ttl });
    save();
    render();
    toast(
      `락 ${out.acquired.length}개 획득${out.conflicts.length ? ` · 다른 작업이 쥔 ${out.conflicts.length}개는 그대로 둠` : ''} (TTL ${Math.round(ttl / 60000)}분, 단일 브라우저).`,
      out.conflicts.length ? 'warn' : 'ok',
    );
  },
  'lock-release'(node) {
    const task = taskById(state, node.dataset.task);
    if (!task) return;
    const released = LOCKS.releaseLocksForTask(state, task.id);
    save();
    render();
    toast(released.length ? `이 작업의 파일 락 ${released.length}개를 해제했습니다.` : '해제할 락이 없습니다.', released.length ? 'ok' : 'warn');
  },
  'lock-clear-expired'() {
    const expired = LOCKS.expireLocks(state);
    save();
    render();
    toast(expired.length ? `만료된 락 ${expired.length}개를 정리했습니다.` : '만료된 락이 없습니다.', expired.length ? 'ok' : 'warn');
  },
  'lock-force-one'(node) {
    const task = taskById(state, node.dataset.task);
    if (!task) return;
    const path = LOCKS.normalizeLockPath(node.dataset.path);
    const before = LOCKS.lockOf(state, task.projectId, path);
    LOCKS.forceReleaseLock(state, task.projectId, path);
    const out = LOCKS.acquireLock(state, {
      projectId: task.projectId,
      path,
      taskId: task.id,
      memberId: (W.currentStep(task) || {}).role || '',
      ttlMs: ui.lockTtl || LOCKS.LOCK_TTL_MS,
      note: '사용자가 강제로 가져옴',
    });
    if (out.ok) {
      W.activityPush(state, {
        type: 'LOCK_FORCE',
        level: 'warn',
        actor: 'user',
        taskId: task.id,
        message: `${path} 락을 ${before ? before.taskId : '(없음)'} 에게서 강제로 가져와 ${task.id}이(가) 잠갔습니다(단일 브라우저 락).`,
      });
    }
    save();
    render();
    toast(out.ok ? `${path} 락을 강제로 가져왔습니다.` : out.message || '락을 가져오지 못했습니다.', out.ok ? 'warn' : 'err');
  },
  'wf-lock-take'(node) {
    const p = projectById(state, node.dataset.project);
    const wf = ui.wf;
    if (!p || !wf || !wf.file) return;
    const out = LOCKS.forceReleaseLock(state, p.id, wf.file);
    if (wf.fromTask) {
      LOCKS.acquireLock(state, {
        projectId: p.id,
        path: wf.file,
        taskId: wf.fromTask,
        memberId: '',
        ttlMs: ui.lockTtl || LOCKS.LOCK_TTL_MS,
        note: '워크플로에서 강제 해제 후 편집',
      });
    }
    W.activityPush(state, {
      type: 'LOCK_FORCE',
      level: 'warn',
      actor: 'user',
      taskId: wf.fromTask || null,
      message: `${p.id} ${wf.file} 락을 ${out.released ? `${out.released.taskId} 에게서 ` : ''}강제 해제했습니다(단일 브라우저 락).`,
    });
    save();
    render();
    toast(out.ok ? `${wf.file} 락을 강제 해제했습니다. 이제 편집할 수 있습니다.` : '해제할 락이 없습니다.', out.ok ? 'warn' : 'ok');
  },
  async 'copy-lock-info'(node) {
    const p = projectById(state, node.dataset.project);
    const lock = p ? LOCKS.lockOf(state, p.id, node.dataset.path) : null;
    const text = lock
      ? `[AI OFFICE 락] ${p.id}:${node.dataset.path} — 작업 ${lock.taskId}${lock.stepIndex ? ` ${lock.stepIndex}단계` : ''} · ${fmtDate(lock.at)} 획득 · 만료까지 ${LOCKS.formatLockRemaining(lock)} (단일 브라우저 락)`
      : `[AI OFFICE 락] ${node.dataset.path} — 잡고 있는 작업 없음`;
    const ok = await copyText(text);
    toast(ok ? '락 정보를 복사했습니다.' : '복사하지 못했습니다.', ok ? 'ok' : 'err');
  },
  'task-log-md'(node) {
    const task = taskById(state, node.dataset.task);
    if (!task) return;
    const md = W.taskLogMarkdown(task, state, { author: notionWriter() });
    ui.lastTaskLog = md;
    const name = W.taskLogFileName(task);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    W.activityPush(state, {
      type: 'TASK_LOG_EXPORT',
      level: 'info',
      actor: 'user',
      taskId: task.id,
      message: `${task.id} 작업 로그 Markdown(${name}, ${md.length.toLocaleString()}자)을 내보냈습니다.`,
    });
    save();
    render();
    toast(`${name} 파일을 만들었습니다 (${md.length.toLocaleString()}자).`);
  },
  async 'task-log-copy'(node) {
    const task = taskById(state, node.dataset.task);
    if (!task) return;
    const md = W.taskLogMarkdown(task, state, { author: notionWriter() });
    ui.lastTaskLog = md;
    const ok = await copyText(md);
    W.activityPush(state, {
      type: 'TASK_LOG_EXPORT',
      level: 'info',
      actor: 'user',
      taskId: task.id,
      message: ok
        ? `${task.id} 작업 로그 Markdown(${md.length.toLocaleString()}자)을 클립보드로 복사했습니다.`
        : `${task.id} 작업 로그 복사 실패 — 클립보드 권한을 확인하세요.`,
    });
    save();
    render();
    toast(ok ? `작업 로그 Markdown(${md.length.toLocaleString()}자)을 복사했습니다.` : '클립보드에 복사하지 못했습니다.', ok ? 'ok' : 'err');
  },

  'gh-advance'(node) {
    const task = taskById(state, node.dataset.task);
    if (!task) return;
    const next = W.nextGithubStage(task);
    if (!next) {
      toast('마지막 단계(Release)입니다.', 'warn');
      return;
    }
    W.setGithubStage(task, next.key, state);
    save();
    render();
    toast(`GitHub 워크플로 → ${next.name}`);
  },
  'gh-record'(node) {
    const task = taskById(state, node.dataset.task);
    if (!task) return;
    openModal({
      title: 'GitHub 기록 추가',
      body: `<div class="notice"><span class="n-icon">📌</span><div>실제로 GitHub에서 만든 것을 기록합니다. 여기 적는 값은 추적용 메타데이터입니다.</div></div>
        <div class="form-grid">
          <div class="field"><label>단계</label><select class="select" id="ghr-stage">${GITHUB_STAGES.map((s) => `<option value="${esc(s.key)}" ${s.key === task.github.stage ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>
          <div class="field"><label>브랜치</label><input class="input mono" id="ghr-branch" value="${esc(task.github.branch || '')}" /></div>
          <div class="field"><label>커밋 해시</label><input class="input mono" id="ghr-commit" value="${esc(task.github.commit || '')}" /></div>
          <div class="field"><label>PR 번호</label><input class="input" id="ghr-pr" value="${esc(task.github.pr || '')}" /></div>
        </div>`,
      footer: `<button class="btn" type="button" data-action="close-modal">취소</button>
        <button class="btn btn-primary" type="button" data-action="do-gh-record" data-task="${esc(task.id)}">기록</button>`,
    });
  },
  'do-gh-record'(node) {
    const task = taskById(state, node.dataset.task);
    if (!task) return;
    const val = (id) => {
      const el = document.getElementById(id);
      return el ? el.value.trim() : '';
    };
    W.setGithubStage(task, val('ghr-stage'), state, {
      branch: val('ghr-branch') || task.github.branch,
      commit: val('ghr-commit') || task.github.commit,
      pr: val('ghr-pr') ? Number(val('ghr-pr')) : task.github.pr,
    });
    save();
    closeModal();
    render();
    toast('GitHub 단계를 기록했습니다.');
  },
  'gh-tab'(node) {
    ui.ghTab = node.dataset.tab;
    render();
  },
  'gh-load'(node) {
    loadRepo(node.dataset.project, { force: true });
  },
  async 'gh-doc'(node) {
    await openDoc(node.dataset.project, node.dataset.path);
  },
  'wf-dir'(node) {
    const wf = ui.wf;
    if (!wf) return;
    wf.dir = node.dataset.path || '';
    wf.dirTriedKey = '';
    loadWorkflowDir({ force: true });
  },
  'wf-open'(node) {
    openWorkflowFile(node.dataset.path);
  },
  'wf-refresh'() {
    loadWorkflowDir({ force: true });
  },
  'wf-restore'() {
    const wf = ui.wf;
    if (!wf) return;
    wf.draft = wf.original;
    render();
    toast('원본으로 되돌렸습니다.');
  },
  async 'wf-clipboard'() {
    const wf = ui.wf;
    if (!wf || !wf.file) return;
    try {
      const text = await navigator.clipboard.readText();
      if (!text) {
        toast('클립보드가 비어 있습니다.', 'warn');
        return;
      }
      wf.draft = text;
      render();
      toast(`클립보드 내용을 수정안으로 넣었습니다 (${bytes(text.length)}).`);
    } catch (err) {
      toast('클립보드를 읽지 못했습니다. 입력창에 직접 붙여넣어 주세요.', 'err');
    }
  },
  'wf-insert-result'() {
    const wf = ui.wf;
    if (!wf || !wf.file) return;
    const [taskId, idx] = String(wf.source || '').split('::');
    const task = taskById(state, taskId);
    const step = task && task.steps.find((s) => s.index === Number(idx));
    if (!step || !step.result) {
      toast('삽입할 AI 결과가 없습니다.', 'warn');
      return;
    }
    wf.draft = step.result;
    render();
    toast(`${taskId} ${step.index}단계 결과를 수정안으로 넣었습니다.`);
  },
  async 'wf-ai-request'() {
    const p = projectById(state, ui.ghProjectId);
    const wf = ui.wf;
    if (!p || !wf || !wf.file) return;
    if (wf.fileLoading || (wf.ai && wf.ai.status === 'running')) return;
    const instrEl = document.querySelector('[data-input="wf-ai-instruction"]');
    if (instrEl) wf.aiInstruction = instrEl.value;
    const memberSel = document.querySelector('[data-change="wf-ai-member"]');
    if (memberSel && memberSel.value) wf.aiMember = memberSel.value;
    const lock = wfLock(p, wf);
    if (lock) {
      toast(`${wf.file} 은(는) 다른 작업이 락 중입니다. 락을 해제한 뒤 요청하세요.`, 'warn');
      return;
    }
    const sel = wfAiSelected(p, wf);
    if (!sel.row) {
      const reasons = sel.cands
        .filter((c) => !c.eligible)
        .slice(0, 3)
        .map((c) => `${c.member.name}: ${c.reason}`)
        .join(' / ');
      wf.ai = {
        status: 'error',
        code: 'NO_ELIGIBLE_MEMBER',
        memberId: '',
        memberName: '',
        error: `수정 요청을 보낼 수 있는 API 멤버가 없습니다${reasons ? ` — ${reasons}` : ' (API 멤버·키·작성 권한 canWrite·담당 프로젝트 필요)'}`,
        at: nowIso(),
      };
      render();
      toast('수정 요청을 보낼 수 있는 AI 멤버가 없습니다.', 'err');
      return;
    }
    const member = sel.row.member;
    wf.aiMember = member.id;
    // v1.10.0 (PR #8 메모 ④) — 담당 프로젝트 · canWrite/canRead 가드
    const guard = W.codeEditGuard(state, member, p.id, W.CODE_EDIT_ACTIONS.REQUEST);
    if (!guard.ok) {
      wf.ai = { status: 'error', code: guard.code, memberId: member.id, memberName: member.name, error: guard.message, at: nowIso() };
      W.activityPush(state, {
        type: 'CODE_EDIT_BLOCKED',
        level: 'warn',
        actor: member.id,
        taskId: wf.fromTask || null,
        message: `${wf.file} 코드 수정 요청 차단 — ${guard.message}`,
      });
      save();
      render();
      toast(guard.message, 'err');
      return;
    }
    if (!LLM.isApiMember(member) || !LLM.getMemberKey(member.id)) {
      wf.ai = {
        status: 'error',
        code: 'NO_KEY',
        memberId: member.id,
        memberName: member.name,
        error: `${member.name} API 키가 없거나 API 호출 대상이 아닙니다. 설정에서 키를 넣어 주세요.`,
        at: nowIso(),
      };
      render();
      toast('API 키가 없습니다.', 'err');
      return;
    }
    const prompt = wfCodeEditPrompt(p, wf, member);
    if (budgetConfirmCodeEdit(p, wf, member, prompt)) return;
    await sendWfCodeEditRequest(p, wf, member, prompt);
  },
  'wf-ai-apply'() {
    const wf = ui.wf;
    if (!wf || !wf.ai || wf.ai.status !== 'done') return;
    const parsed = wf.ai.parsed || {};
    if (!parsed.code || parsed.codeKind === 'patch') {
      toast('적용할 전체 코드가 없습니다(패치는 복사해 직접 적용하세요).', 'warn');
      return;
    }
    wf.draft = W.matchFileEnding(parsed.code, wf.original);
    wf.ai.applied = true;
    render();
    toast('AI 수정안을 편집기와 Diff에 넣었습니다 — 비교한 뒤 확인 모달로 커밋하세요.');
  },
  async 'wf-ai-copy-code'() {
    const wf = ui.wf;
    const code = wf && wf.ai && wf.ai.parsed && wf.ai.parsed.code;
    if (!code) {
      toast('복사할 코드가 없습니다.', 'warn');
      return;
    }
    const ok = await copyText(code);
    toast(ok ? 'AI 수정 코드를 복사했습니다.' : '복사하지 못했습니다 — 클립보드 권한을 확인하세요.', ok ? 'ok' : 'err');
  },
  'wf-mode'(node) {
    const wf = ui.wf;
    if (!wf) return;
    wf.mode = node.dataset.mode === 'existing' ? 'existing' : 'branch';
    render();
  },
  'wf-copy-diff'() {
    const wf = ui.wf;
    if (!wf || !wf.file) return;
    const result = D.diffLines(wf.original, wf.draft);
    const stats = D.diffStats(result);
    copyText(D.toUnifiedText(result, { path: wf.file })).then((ok) =>
      toast(ok ? `diff 전체를 복사했습니다 (+${stats.added} / -${stats.removed}).` : '복사 실패', ok ? 'ok' : 'err'),
    );
  },
  'wf-commit'() {
    const p = projectById(state, ui.ghProjectId);
    const wf = ui.wf;
    if (!p || !wf || !wf.file) return;
    if (!GH.hasToken()) {
      toast('PAT가 필요합니다. 설정에서 넣어 주세요.', 'err');
      return;
    }
    const stats = wfStats(wf);
    if (!stats.changed) {
      toast('변경된 내용이 없습니다.', 'warn');
      return;
    }
    const secrets = wfSecrets(wf);
    if (secrets.length) {
      wf.error = `시크릿 의심 패턴이 있어 커밋·PR을 중단했습니다: ${secrets.join(', ')}`;
      render();
      toast('시크릿 의심 패턴이 있어 커밋·PR을 중단했습니다.', 'err');
      return;
    }
    if (wf.mode === 'branch') {
      const name = wf.newBranch.trim();
      if (!validBranchName(name)) {
        wf.error = `브랜치 이름이 Git 규칙에 맞지 않습니다: "${name}"`;
        render();
        toast('브랜치 이름을 확인해 주세요.', 'err');
        return;
      }
      if (name === wf.branch) {
        wf.error = '기준 브랜치와 다른 새 브랜치 이름을 넣어 주세요.';
        render();
        return;
      }
    } else if (wf.branch === (p.branch || '')) {
      wf.error = '기본 브랜치에는 직접 커밋하지 않습니다. [새 브랜치 커밋 + PR]을 사용하세요.';
      render();
      toast('기본 브랜치 직접 커밋은 막아 두었습니다.', 'err');
      return;
    }
    wf.error = '';
    const linked = wf.fromTask ? taskById(state, wf.fromTask) : null;
    // v1.10.0 (PR #8 메모 ④) — AI 수정안을 만든 멤버의 canCommit·담당 프로젝트 가드
    const cguard = wfCommitGuard(p, wf);
    if (!cguard.ok) {
      wf.error = cguard.message;
      W.activityPush(state, {
        type: 'CODE_EDIT_BLOCKED',
        level: 'warn',
        actor: cguard.member ? cguard.member.id : 'system',
        taskId: linked ? linked.id : null,
        message: `${wf.file} 커밋 차단 — ${cguard.message}`,
      });
      save();
      render();
      toast(cguard.message, 'err');
      return;
    }
    const scope = W.workflowScopeCheck(linked, wf.file);
    const reviewer = wfReviewerGuard(p, linked);
    const scopeNote = scope.outOfScope
      ? ` ⚠ scopeFiles 외 파일 — ${wf.file} 은(는) 연결된 Task ${linked.id}의 수정 범위(${(scope.scopeFiles || []).join(', ')})에 없습니다. 그래도 진행하시겠습니까?`
      : '';
    const reviewerNote = reviewer
      ? reviewer.ok
        ? ` 검수 AI ${reviewer.member.name}: 검수 권한(canReview) 확인됨.`
        : ` 검수 AI ${reviewer.member.name}: ${reviewer.message}`
      : '';
    const target =
      wf.mode === 'branch' ? `새 브랜치 ${wf.newBranch.trim()} → ${wf.branch}` : `브랜치 ${wf.branch}`;
    const kinds = wf.mode === 'branch' ? ['COMMIT', 'PR'] : ['COMMIT'];
    if (isLargeChange(stats)) kinds.push('LARGE_CHANGE');
    approvalConfirm({
      task: linked,
      kinds,
      summary: `${wf.file} ${wf.mode === 'branch' ? '커밋 + PR' : '커밋'} (+${stats.added} / -${stats.removed})${scope.outOfScope ? ' · scopeFiles 외 파일' : ''}`,
      target: `${p.owner}/${p.repo} · ${wf.file} · ${target}`,
      title: wf.mode === 'branch' ? '새 브랜치 커밋 + PR 생성' : '기존 브랜치에 커밋',
      message: `${p.owner}/${p.repo} · ${wf.file} · ${target} · +${stats.added} / -${stats.removed} · 커밋: ${wf.message.trim()} — 실제 GitHub에 기록됩니다.${scopeNote}${reviewerNote} 자동 병합은 하지 않습니다(canMerge 항상 false).`,
      confirmLabel:
        wf.mode === 'branch'
          ? scope.outOfScope
            ? 'scopeFiles 외 — 커밋하고 PR 열기'
            : '커밋하고 PR 열기'
          : scope.outOfScope
            ? 'scopeFiles 외 — 커밋 만들기'
            : '커밋 만들기',
      action: 'do-wf-commit',
    });
  },
  async 'do-wf-commit'() {
    decidePendingApproval(APPROVAL_STATUS.APPROVED);
    closeModal();
    await runWorkflowCommit();
  },
  async 'doc-copy'() {
    if (!ui.doc) return;
    const ok = await copyText(ui.doc.draft);
    toast(ok ? '문서를 클립보드에 복사했습니다.' : '복사 실패', ok ? 'ok' : 'err');
  },
  'doc-save-local'() {
    if (!ui.doc) return;
    const { projectId, path, draft, sha } = ui.doc;
    state.docs[projectId] = state.docs[projectId] || {};
    state.docs[projectId][path] = { content: draft, sha: sha || (state.docs[projectId][path] || {}).sha || '', fetchedAt: nowIso() };
    save();
    render();
    toast('브라우저에 저장했습니다 (GitHub에는 아직 반영 전).');
  },
  'doc-download'() {
    if (!ui.doc) return;
    const name = ui.doc.path.split('/').pop();
    const blob = new Blob([ui.doc.draft], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    toast(`${name} 다운로드 시작`);
  },
  'doc-push'() {
    if (!ui.doc) return;
    if (!GH.hasToken()) {
      toast('PAT가 필요합니다. 설정에서 넣어 주세요.', 'err');
      return;
    }
    const { path, draft } = ui.doc;
    const project = projectById(state, doc.projectId);
    approvalConfirm({
      kinds: ['COMMIT'],
      summary: `AI 문서 커밋 — ${path}`,
      target: project ? `${project.owner}/${project.repo} · ${path}` : path,
      title: 'GitHub에 반영',
      message: `${path} 파일을 실제 저장소에 커밋합니다. 커밋 메시지: "docs(${path}): update from AI OFFICE". 되돌리려면 GitHub에서 revert 해야 합니다.`,
      confirmLabel: '커밋 만들기',
      action: 'do-doc-push',
      dataset: { path },
    });
  },
  async 'do-doc-push'(node) {
    const doc = ui.doc;
    if (!doc) return;
    decidePendingApproval(APPROVAL_STATUS.APPROVED);
    const p = projectById(state, doc.projectId);
    if (!p) return;
    const sha = (state.docs[doc.projectId] && state.docs[doc.projectId][doc.path] && state.docs[doc.projectId][doc.path].sha) || doc.sha;
    closeModal();
    try {
      const res = await GH.putFile(p.owner, p.repo, doc.path, doc.draft, `docs(${doc.path}): update from AI OFFICE`, sha);
      state.docs[doc.projectId][doc.path] = { content: doc.draft, sha: res.sha, fetchedAt: nowIso() };
      ui.doc = { ...doc, sha: res.sha };
      save();
      render();
      toast(`커밋 생성됨 ${String(res.commit).slice(0, 7)} — ${doc.path}`);
    } catch (err) {
      toast(err.message || 'GitHub 반영 실패', 'err');
    }
  },
  async 'save-token'() {
    const input = document.getElementById('gh-token');
    const v = input ? input.value.trim() : '';
    if (!v) {
      toast('토큰을 입력하세요.', 'warn');
      return;
    }
    if (!/^(gh[pousr]_|github_pat_)/.test(v) && v.length < 20) {
      toast('PAT 형식이 아닌 것 같습니다. 그래도 세션에만 저장합니다.', 'warn');
    }
    GH.setToken(v);
    if (input) input.value = '';
    await testGitHub(true);
    render();
    toast('토큰을 sessionStorage에 저장했습니다. 탭을 닫으면 삭제됩니다.');
  },
  async 'test-gh'() {
    await testGitHub(true);
    render();
  },
  'clear-token'() {
    GH.setToken('');
    toast('저장된 토큰을 지웠습니다.', 'warn');
    render();
  },
  'save-member-key'(node) {
    const id = node.dataset.member;
    const input = document.querySelector(`[data-input="member-key"][data-member="${id}"]`);
    const v = input ? input.value.trim() : '';
    if (!v) {
      toast('키를 입력하세요.', 'warn');
      return;
    }
    if (!LLM.setMemberKey(id, v)) {
      toast('sessionStorage에 저장하지 못했습니다.', 'err');
      return;
    }
    if (input) input.value = '';
    render();
    toast('sessionStorage에 저장했습니다. 탭을 닫으면 삭제됩니다.');
  },
  'save-member-model'(node) {
    const m = memberById(state, node.dataset.member);
    if (!m) return;
    const input = document.querySelector(`[data-input="member-model"][data-member="${m.id}"]`);
    const v = input ? input.value.trim() : '';
    m.model = v;
    if (LLM.isApiMember(m)) m.apiStatus = m.apiStatus === API_STATUS.CONNECTED ? API_STATUS.CONNECTED : API_STATUS.UNKNOWN;
    save();
    render();
    toast(`${m.name} 모델을 ${v || LLM.defaultModelFor(m)}로 저장했습니다.`);
  },
  'clear-member-key'(node) {
    const m = memberById(state, node.dataset.member);
    LLM.clearMemberKey(node.dataset.member);
    if (m && LLM.isApiMember(m)) {
      m.apiStatus = API_STATUS.NOT_CONNECTED;
      save();
    }
    render();
    toast(`${m ? m.name : '멤버'} 키를 삭제했습니다.`, 'warn');
  },
  async 'bundle-export'() {
    const pinEl = document.querySelector('[data-input="bundle-pin"]');
    const pin = pinEl ? pinEl.value : '';
    const entries = apiKeyEntries();
    try {
      const line = await KEYS.exportKeyBundle({ pin, entries });
      ui.bundleOut = line;
      ui.bundleResult = {
        ok: true,
        message: `키 ${entries.length}개를 PIN으로 암호화해 1줄로 내보냈습니다 (${line.length.toLocaleString()}자). PIN은 이 문자열과 따로 전하세요.`,
        applied: [],
        skipped: [],
      };
      render();
      toast(`키 번들 1줄을 만들었습니다 — 키 ${entries.length}개 · ${line.length.toLocaleString()}자.`);
    } catch (err) {
      ui.bundleResult = { ok: false, message: (err && err.message) || '키 번들을 만들지 못했습니다.', applied: [], skipped: [] };
      render();
      toast((err && err.message) || '키 번들을 만들지 못했습니다.', 'err');
    }
  },
  async 'bundle-copy'() {
    const el = document.querySelector('[data-input="bundle-out"]');
    const line = String((el && el.value) || ui.bundleOut || '').trim();
    if (!line) {
      toast('먼저 [키 번들 내보내기]로 1줄 문자열을 만드세요.', 'warn');
      return;
    }
    const ok = await copyText(line);
    toast(ok ? '1줄 문자열을 복사했습니다 — PIN과 함께 믿는 팀원에게만 전하세요.' : '복사하지 못했습니다 — 브라우저 클립보드 권한을 확인하세요.', ok ? 'ok' : 'err');
  },
  async 'bundle-import'() {
    const textEl = document.querySelector('[data-input="bundle-in"]');
    const pinEl = document.querySelector('[data-input="bundle-import-pin"]');
    await applyBundleToSession({ text: textEl ? textEl.value : '', pin: pinEl ? pinEl.value : '', scope: 'page' });
  },
  async 'bundle-import-modal'() {
    const textEl = document.querySelector('.modal [data-input="bundle-in"]');
    const pinEl = document.querySelector('.modal [data-input="bundle-import-pin"]');
    await applyBundleToSession({ text: textEl ? textEl.value : '', pin: pinEl ? pinEl.value : '', scope: 'modal' });
  },
  'open-bundle-import'() {
    bundleImportModal();
  },
  'bundle-clear-all'() {
    confirmModal({
      title: '전체 API 키 초기화',
      message: '이 탭의 sessionStorage에 있는 모든 API 키를 지웁니다. 저장한 키 번들이 없으면 다시 입력해야 합니다.',
      confirmLabel: '전체 키 지우기',
      danger: true,
      action: 'do-bundle-clear',
    });
  },
  'do-bundle-clear'() {
    let cleared = 0;
    try {
      for (const key of Object.keys(sessionStorage)) {
        if (key.startsWith('ai_office_key_')) {
          sessionStorage.removeItem(key);
          cleared += 1;
        }
      }
    } catch (err) {
      /* ignore */
    }
    state.team.forEach((m) => {
      if (LLM.isApiMember(m)) m.apiStatus = API_STATUS.NOT_CONNECTED;
    });
    ui.bundleOut = '';
    ui.bundleResult = { ok: true, message: `API 키 ${cleared}개를 sessionStorage에서 지웠습니다.`, applied: [], skipped: [] };
    save();
    closeModal();
    render();
    toast(`API 키 ${cleared}개를 지웠습니다.`, 'warn');
  },
  'save-relay'() {
    const urlEl = document.querySelector('[data-input="relay-url"]');
    const passEl = document.querySelector('[data-input="relay-pass"]');
    const existing = RELAY.getRelayConfig();
    const url = urlEl ? urlEl.value : '';
    const pass = (passEl && passEl.value.trim()) || existing.pass;
    const out = RELAY.setRelayConfig({ url, pass });
    if (!out.ok) {
      toast(out.error || '릴레이 설정을 저장하지 못했습니다.', 'err');
      return;
    }
    ui.relayTest = null;
    render();
    toast(`릴레이를 sessionStorage에 저장했습니다 — ${out.host}. API 호출이 이 Worker를 거쳐 나갑니다.`);
  },
  'clear-relay'() {
    RELAY.clearRelayConfig();
    ui.relayTest = null;
    render();
    toast('릴레이 설정을 지웠습니다 — 다시 프로바이더로 직접 호출합니다.', 'warn');
  },
  async 'test-relay'() {
    ui.relayTest = { ok: false, message: '릴레이 워커에 확인 요청을 보내는 중…' };
    render();
    const out = await RELAY.testRelay();
    ui.relayTest = out;
    render();
    toast(out.ok ? `릴레이 확인 — ${out.message}` : `릴레이 확인 실패 — ${out.message}`, out.ok ? 'ok' : 'err');
  },
  async 'copy-worker-template'() {
    const ok = await copyText(RELAY.WORKER_TEMPLATE);
    toast(
      ok
        ? 'worker.js 템플릿을 복사했습니다 — Cloudflare Worker에 붙여넣고 TEAM_PASSCODE를 Secret으로 넣으세요.'
        : '복사하지 못했습니다 — 브라우저 클립보드 권한을 확인하세요.',
      ok ? 'ok' : 'err',
    );
  },
  'save-author-name'() {
    const el = document.querySelector('[data-input="author-name"]');
    state.settings.authorName = String((el && el.value) || '').trim() || '까바';
    save();
    render();
    toast(`노션 작성자명을 [${state.settings.authorName}](으)로 저장했습니다.`);
  },
  async 'copy-notion'(node) {
    const task = taskById(state, node.dataset.task);
    const step = task && task.steps.find((s) => s.index === Number(node.dataset.step));
    if (!task || !step) return;
    const kind = node.dataset.kind === 'CONSENSUS' ? 'CONSENSUS' : 'STEP';
    const entry = kind === 'CONSENSUS' ? consensusEntry(step) : null;
    const text = kind === 'CONSENSUS' ? (entry && entry.text) || '' : step.result || '';
    if (!String(text || '').trim()) {
      toast(kind === 'CONSENSUS' ? '토론 합의안이 아직 없습니다 — [토론 실행]으로 합의안을 먼저 만드세요.' : '이 단계에는 아직 결과가 없습니다.', 'warn');
      return;
    }
    const md = notionMarkdown({
      task,
      step,
      kind,
      text,
      memberName: kind === 'CONSENSUS' ? (entry && entry.name) || '' : '',
    });
    ui.lastNotion = md;
    const ok = await copyText(md);
    toast(
      ok
        ? `[${notionWriter()}] 머리말이 든 노션 양식으로 복사했습니다 (${md.length.toLocaleString()}자).`
        : '복사하지 못했습니다 — 브라우저 클립보드 권한을 확인하세요.',
      ok ? 'ok' : 'err',
    );
  },
  /* ── v1.9.0 (Phase 2 1단계) · AI 회의실 안건 초안 ─────────────────── */
  'meeting-generate'() {
    const { m, task } = meetingState();
    const input = document.getElementById('meeting-conclusion');
    if (input) m.conclusion = input.value;
    if (!task) {
      toast('안건을 만들 Task가 없습니다.', 'warn');
      return;
    }
    const md = NOTION.agendaMarkdown({ task, state, opts: { conclusion: m.conclusion } });
    ui.lastAgenda = md;
    render();
    toast(`안건 초안을 만들었습니다 (${md.length.toLocaleString()}자) — ${NOTION.NOTION_STAGE_NOTICE}.`);
  },
  async 'meeting-copy'() {
    const { m, task } = meetingState();
    const input = document.getElementById('meeting-conclusion');
    if (input) m.conclusion = input.value;
    if (!task) {
      toast('안건을 만들 Task를 먼저 고르세요.', 'warn');
      return;
    }
    const md = NOTION.agendaMarkdown({ task, state, opts: { conclusion: m.conclusion } });
    ui.lastAgenda = md;
    const ok = await copyText(md);
    W.activityPush(state, {
      type: 'NOTION_AGENDA',
      level: 'info',
      actor: 'user',
      taskId: task.id,
      message: ok
        ? `${task.id} 안건 초안(${md.length.toLocaleString()}자)을 클립보드로 복사했습니다 — ${NOTION.NOTION_STAGE_NOTICE}.`
        : `${task.id} 안건 초안 복사 실패 — 클립보드 권한을 확인하세요.`,
    });
    save();
    render();
    toast(
      ok
        ? `[${notionWriter()}] 머리말이 든 안건 초안을 복사했습니다 (${md.length.toLocaleString()}자) — ${NOTION.NOTION_STAGE_NOTICE}.`
        : '복사하지 못했습니다 — 브라우저 클립보드 권한을 확인하세요.',
      ok ? 'ok' : 'err',
    );
  },
  'meeting-download'() {
    const { m, task } = meetingState();
    const input = document.getElementById('meeting-conclusion');
    if (input) m.conclusion = input.value;
    if (!task) {
      toast('안건을 만들 Task를 먼저 고르세요.', 'warn');
      return;
    }
    const md = NOTION.agendaMarkdown({ task, state, opts: { conclusion: m.conclusion } });
    ui.lastAgenda = md;
    const name = NOTION.agendaFileName(task);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    W.activityPush(state, {
      type: 'NOTION_AGENDA',
      level: 'info',
      actor: 'user',
      taskId: task.id,
      message: `${task.id} 안건 초안 Markdown(${name}, ${md.length.toLocaleString()}자)을 저장했습니다 — ${NOTION.NOTION_STAGE_NOTICE}.`,
    });
    save();
    render();
    toast(`${name} 파일을 만들었습니다 (${md.length.toLocaleString()}자) — ${NOTION.NOTION_STAGE_NOTICE}.`);
  },
  'open-meeting'(node) {
    const task = taskById(state, node.dataset.task);
    if (!task) return;
    ui.meeting = { projectId: task.projectId || 'ALL', taskId: task.id, conclusion: '' };
    ui.lastAgenda = '';
    go('meeting');
  },
  'mark-read'(node) {
    const n = state.notifications.find((x) => x.id === node.dataset.id);
    if (n) n.read = true;
    save();
    render();
  },
  'mark-all-read'() {
    state.notifications.forEach((n) => {
      n.read = true;
    });
    save();
    render();
  },
  'export-data'() {
    const blob = new Blob([exportState(state)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ai-office-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    toast('JSON 백업 파일을 만들었습니다.');
  },
  'import-data'() {
    const file = document.getElementById('import-file');
    if (file) file.click();
  },
  'reset-data'() {
    confirmModal({
      title: '모든 데이터 초기화',
      message: '프로젝트·작업·활동·문서 캐시가 모두 지워지고 기본 예시 상태로 돌아갑니다. 먼저 JSON으로 백업하는 것을 권장합니다.',
      confirmLabel: '초기화',
      danger: true,
      action: 'do-reset',
    });
  },
  'do-reset'() {
    state = resetState();
    ui.plan = null;
    ui.gh = {};
    ui.doc = null;
    ui.wf = null;
    ui.stepIndex = {};
    ui.taskFilter = 'ALL';
    save();
    closeModal();
    go('dashboard');
    render();
    toast('초기 상태로 되돌렸습니다.', 'warn');
  },
  /* ── v1.11.0 (Phase 9·10·11) · 검수·예상 비용·통합 오케스트레이션 ── */
  'review-item'(node) {
    const task = taskById(state, node.dataset.task);
    if (!task) return;
    REVIEW.reviewSetItem(task, node.dataset.key, node.dataset.status);
    save();
    render();
  },
  'review-verdict'(node) {
    const task = taskById(state, node.dataset.task);
    if (!task) return;
    const note = cardField(node, 'review-note');
    const out = REVIEW.reviewSetVerdict(task, node.dataset.verdict, state, { note, actor: 'user' });
    if (!out.ok) {
      toast('판정을 기록하지 못했습니다.', 'err');
      return;
    }
    save();
    render();
    toast(
      out.verdict === REVIEW.REVIEW_VERDICT.FAILED
        ? '검수 실패(review_failed) — 수정 필요(NEEDS_FIX)로 되돌렸습니다. 재수정 루프를 시작하세요.'
        : '검수 통과(review_passed)로 기록했습니다 — 승인·커밋은 확인 모달로 진행합니다.',
      out.verdict === REVIEW.REVIEW_VERDICT.FAILED ? 'warn' : 'ok',
    );
  },
  'review-test-add'(node) {
    const task = taskById(state, node.dataset.task);
    if (!task) return;
    const command = cardField(node, 'review-test-command');
    const result = cardField(node, 'review-test-result');
    const status = cardField(node, 'review-test-status') || 'UNKNOWN';
    const out = REVIEW.reviewAddTest(task, { command, result, status, by: 'user' });
    if (!out.ok) {
      toast('테스트 명령이나 결과를 먼저 적어 주세요.', 'warn');
      return;
    }
    W.activityPush(state, {
      type: 'REVIEW_TEST_ADDED',
      level: 'info',
      actor: 'user',
      taskId: task.id,
      message: `${task.id} 테스트 스냅샷 추가 [${out.entry.status}] ${out.entry.command || '(명령 없음)'}`,
    });
    save();
    render();
    toast('테스트 실행 명령·결과 스냅샷을 기록했습니다.');
  },
  'review-test-remove'(node) {
    const task = taskById(state, node.dataset.task);
    if (!task) return;
    REVIEW.reviewRemoveTest(task, node.dataset.test);
    save();
    render();
  },
  'review-rework'(node) {
    const task = taskById(state, node.dataset.task);
    if (!task) return;
    const out = REVIEW.reviewStartRework(task, state, { actor: 'user' });
    if (!out.ok) {
      toast('재수정 루프를 시작하지 못했습니다.', 'err');
      return;
    }
    save();
    render();
    toast(
      out.reopened
        ? `재수정 루프 시작 — ${out.reopened.index}단계 ${out.reopened.name}이(가) 다시 READY가 됐습니다(IN_PROGRESS).`
        : '재수정 루프를 시작했습니다 — 단계 상태 IN_PROGRESS.',
    );
  },
  async 'review-ai-run'(node) {
    const task = taskById(state, node.dataset.task);
    if (!task) return;
    const card = (node.closest && node.closest('.card')) || document;
    const sel = card.querySelector('[data-change="review-ai-member"]');
    const p = projectById(state, task.projectId);
    const picked = sel && sel.value ? memberById(state, sel.value) : null;
    const fallback = reviewSelected(p, task);
    const member = picked || (fallback.row ? fallback.row.member : fallback.fallback ? fallback.fallback.member : null);
    await runReviewAi(task, member, { wf: node.dataset.scope === 'wf' ? ui.wf : null });
  },
  async 'orch-run'(node) {
    const task = taskById(state, node.dataset.task);
    if (!task) return;
    const o = orchStateFor(task);
    const next = o.next;
    if (!next || next.action === 'none') {
      toast(next ? next.label : '지금 실행할 다음 단계가 없습니다.', 'warn');
      return;
    }
    if (next.action === 'orch-start') {
      W.startTask(task, state);
      task.branchSuggestion = task.branchSuggestion || `feat/${String(task.id).toLowerCase()}`;
      if (task.github && !task.github.branch) {
        task.github.branch = task.branchSuggestion;
        task.github.history = Array.isArray(task.github.history) ? task.github.history : [];
        task.github.history.push({ stage: 'branch', at: nowIso(), note: '제안 브랜치 (아직 생성 전)' });
      }
      save();
      render();
      toast('작업을 시작했습니다 — 담당 AI 배정·파일 락이 적용됐습니다.');
      return;
    }
    if (next.action === 'api-run') {
      const step = (task.steps || []).find((s) => s.index === Number(next.stepIndex));
      const member = memberById(state, step ? step.role : '');
      if (!step || !member || !LLM.isApiMember(member)) {
        toast('API 멤버 단계를 찾지 못했습니다.', 'warn');
        return;
      }
      if (ui.apiRun) {
        toast('이미 API 실행이 진행 중입니다.', 'warn');
        return;
      }
      if (step.status === STEP_STATUS.COMPLETED && step.result) {
        confirmModal({
          title: 'API 다시 실행',
          message: `이 단계에는 이미 결과(${step.result.length.toLocaleString()}자)가 있습니다. 다시 실행하면 결과를 새 응답으로 덮어씁니다.`,
          confirmLabel: '다시 실행',
          action: 'do-api-run',
          dataset: { task: task.id, step: step.index },
        });
        return;
      }
      await requestApiRun(task, step, member);
      return;
    }
    if (next.action === 'copy-prompt') {
      await actions['copy-prompt']({ dataset: { task: task.id, step: String(next.stepIndex) } });
      return;
    }
    if (next.action === 'open-paste') {
      actions['open-paste']({ dataset: { task: task.id, step: String(next.stepIndex) } });
      return;
    }
    if (next.action === 'review-rework') {
      actions['review-rework']({ dataset: { task: task.id } });
      return;
    }
    if (next.action === 'orch-review') {
      const p = projectById(state, task.projectId);
      const sel = reviewSelected(p, task);
      if (sel.row && sel.row.eligible) {
        // v1.11.1 (PR #10 메모 ②) — 워크플로 화면 원클릭 검수도 현재 파일·Diff 문맥을 검수 프롬프트에 넘긴다.
        const wfCtx = node.dataset.scope === 'wf' ? ui.wf : ui.wf && ui.wf.fromTask === task.id ? ui.wf : null;
        await runReviewAi(task, sel.row.member, { wf: wfCtx });
        return;
      }
      const card = document.getElementById('review-card');
      if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
      toast('검수 카드에서 체크리스트·테스트 스냅샷을 채우세요. AI 검수는 canReview·키가 있는 API 멤버가 필요합니다.', 'warn');
      return;
    }
    if (next.action === 'orch-workflow' || next.action === 'orch-commit') {
      const p = projectById(state, task.projectId);
      if (!p || !p.owner || !p.repo) {
        toast('이 작업에는 GitHub 저장소가 연결된 프로젝트가 없습니다.', 'warn');
        return;
      }
      const wfLinked = ui.wf && ui.wf.fromTask === task.id ? ui.wf : null;
      if (next.action === 'orch-commit' && wfLinked && wfLinked.file && wfLinked.original !== wfLinked.draft) {
        ui.ghProjectId = wfLinked.projectId;
        state.ui.ghProjectId = ui.ghProjectId;
        save();
        actions['wf-commit']();
        return;
      }
      const resultStep = (task.steps || [])
        .slice()
        .reverse()
        .find((s) => s && String(s.result || '').trim());
      if (resultStep) {
        actions['send-to-workflow']({ dataset: { task: task.id, step: String(resultStep.index) } });
      } else {
        state.ui.ghProjectId = p.id;
        ui.ghProjectId = p.id;
        ui.ghTab = 'workflow';
        ui.doc = null;
        ui.wf = null;
        const wf = wfGet(p);
        wf.fromTask = task.id;
        wf.fromStep = 0;
        wf.intent = `${task.id} 작업의 워크플로입니다. 대상 파일을 골라 수정안·Diff를 확인하세요.`;
        save();
        go('github');
      }
      return;
    }
    toast(next.label || '다음 액션을 실행하지 못했습니다.', 'warn');
  },
  'save-budget'() {
    const el = document.querySelector('[data-input="budget-warn-usd"]');
    const raw = el ? el.value.trim() : '';
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) {
      toast('0 이상의 숫자(USD)를 넣어 주세요. 0이면 경고를 끕니다.', 'warn');
      return;
    }
    state.settings.budgetWarnUsd = n;
    save();
    render();
    toast(n > 0 ? `예산 경고 상한을 ${COST.formatUsd(n)}로 저장했습니다(로컬 추정치).` : '예산 경고를 껐습니다(0).');
  },
  'close-modal'() {
    closeModal();
  },
  'go-settings'() {
    closeModal();
    go('settings');
  },
};

function D_saveAndGo(taskId) {
  save();
  go(`tasks/${taskId}`);
  toast('작업을 시작했습니다. 1단계 작업 카드를 복사하세요.');
}

/* ── Drawer ──────────────────────────────────────────────────────────────── */

function openDrawer(open) {
  ui.drawerOpen = open;
  const drawer = document.getElementById('drawer');
  if (drawer) drawer.hidden = !open;
  const btn = document.querySelector('.menu-btn');
  if (btn) btn.setAttribute('aria-expanded', String(open));
}

/* ── GitHub data loading ─────────────────────────────────────────────────── */

async function loadRepo(projectId, { force = false } = {}) {
  const p = projectById(state, projectId);
  if (!p) return;
  const prev = ui.gh[projectId] || {};
  if (prev.loading) return;
  if (prev.data && !force) return;
  ui.gh[projectId] = { ...prev, loading: true, error: null, hint: '' };
  if (routeParts()[0] === 'github' && ui.ghProjectId === projectId) render();

  const data = { info: null, branches: [], commits: [], issues: [], pulls: [], releases: [], runs: [], docs: [], rate: null, errors: [] };
  const step = async (label, fn, fallback) => {
    try {
      return await fn();
    } catch (err) {
      data.errors.push(`${label}: ${err.message}${err.hint ? ` (${err.hint})` : ''}`);
      return fallback;
    }
  };

  try {
    data.info = await GH.repoInfo(p.owner, p.repo);
  } catch (err) {
    ui.gh[projectId] = { loading: false, error: err.message, hint: err.hint || '', data: null };
    if (routeParts()[0] === 'github') render();
    return;
  }
  data.rate = await step('rate_limit', () => GH.rateLimit(), null);
  data.branches = await step('branches', () => GH.branches(p.owner, p.repo), []);
  data.commits = await step('commits', () => GH.commits(p.owner, p.repo), []);
  data.issues = await step('issues', () => GH.issues(p.owner, p.repo), []);
  data.pulls = await step('pulls', () => GH.pulls(p.owner, p.repo), []);
  data.releases = await step('releases', () => GH.releases(p.owner, p.repo), []);
  data.runs = await step('actions', () => GH.actionsRuns(p.owner, p.repo), []);
  data.docs = await step('docs', () => GH.listDir(p.owner, p.repo, 'AI', p.branch), []);

  ui.gh[projectId] = { loading: false, error: null, data, at: Date.now() };

  const ghMember = memberById(state, 'github');
  if (ghMember && data.info) {
    ghMember.apiStatus = API_STATUS.CONNECTED;
    if (data.rate) state.meta.githubRateLimit = { remaining: data.rate.remaining, limit: data.rate.limit, at: Date.now() };
    save();
  }
  if (routeParts()[0] === 'github') render();
}

async function openDoc(projectId, path) {
  const p = projectById(state, projectId);
  if (!p) return;
  const cached = state.docs[projectId] && state.docs[projectId][path];
  ui.doc = { projectId, path, draft: cached ? cached.content : '', sha: cached ? cached.sha : '', loading: !cached, fetchedAt: cached ? cached.fetchedAt : null };
  render();
  if (cached) return;
  try {
    const { content, sha } = await GH.readFile(p.owner, p.repo, path, p.branch);
    state.docs[projectId] = state.docs[projectId] || {};
    state.docs[projectId][path] = { content, sha, fetchedAt: nowIso() };
    save();
    ui.doc = { projectId, path, draft: content, sha, loading: false, fetchedAt: nowIso() };
  } catch (err) {
    ui.doc = { projectId, path, loading: false, error: err.message, hint: err.hint || '' };
  }
  if (routeParts()[0] === 'github') render();
}

/* ── v1.5.0 · 병렬 / 토론 실행 · 단계 재실행 ─────────────────────────────── */

/** One real API call for a parallel/debate participant — errors stay with that member. */
async function callMemberOnce(member, prompt, maxTokens, idempotencyKey = '') {
  const p = LLM.providerOf(member);
  const key = LLM.getMemberKey(member.id);
  const base = {
    memberId: member.id,
    name: member.name,
    providerId: p ? p.id : '',
    providerLabel: p ? p.label : 'API',
    model: LLM.resolveModel(member),
  };
  if (!p || !key) {
    return {
      ...base,
      status: 'NO_KEY',
      code: 'NO_KEY',
      httpStatus: null,
      latencyMs: 0,
      text: '',
      message: `${base.providerLabel} 키가 없어 호출하지 않았습니다. 설정에서 키를 넣으세요.`,
    };
  }
  const started = Date.now();
  try {
    const out = await LLM.callLLM({
      provider: p,
      endpoint: member.endpoint,
      apiKey: key,
      model: base.model,
      prompt,
      system: member.instructions || '',
      maxTokens,
      idempotencyKey,
      forceIdempotencyHeader: state.settings.idempotencyHeader === true,
    });
    member.apiStatus = API_STATUS.CONNECTED;
    return {
      ...base,
      status: 'OK',
      code: 'OK',
      httpStatus: 200,
      latencyMs: out.latencyMs || Date.now() - started,
      text: clipText(out.text),
      message: '',
    };
  } catch (err) {
    member.apiStatus = API_STATUS.ERROR;
    return {
      ...base,
      status: 'ERROR',
      code: (err && err.code) || 'ERROR',
      httpStatus: (err && err.status) || null,
      latencyMs: Date.now() - started,
      text: '',
      message: LLM.redactKey((err && err.message) || '알 수 없는 오류', key),
    };
  }
}

/**
 * 병렬 모드 / 토론 모드 실행.
 * 병렬: 선택 멤버에게 같은 카드를 동시에 보내고 결과를 그 자리에 나란히 둔다.
 * 토론: 1차 답변(동시) → 상호 비평(동시) → 합의안 1개.
 * 실패한 호출은 그 프로바이더의 실제 오류만 남기고 대신 채우지 않는다.
 */
async function runParallelStep(task, step, members, mode) {
  const prompt = W.buildTaskCard(task, step, state);
  // v1.7.0 — 같은 실행의 호출마다 Idempotency-Key를 붙인다(실행 1개 = runKey 1개).
  const runKey = IDEM.newRunKey(mode === 'DEBATE' ? 'debate' : 'parallel');
  let runSeq = 0;
  const nextKey = () => `${runKey}:${(runSeq += 1)}`;
  const total = mode === 'DEBATE' ? members.length * 2 + 1 : members.length;
  ui.parRun = { taskId: task.id, stepIndex: step.index, mode, phase: '라운드 1 · 1차 병렬 답변', done: 0, total };
  step.parallel = {
    mode,
    memberIds: members.map((m) => m.id),
    demo: false,
    at: nowIso(),
    results: [],
    rounds: [],
    consensus: null,
    consensusFailed: '',
  };
  W.activityPush(state, {
    type: 'PARALLEL_STARTED',
    level: 'info',
    actor: 'system',
    taskId: task.id,
    message: `${step.index}단계 ${step.name} — ${mode === 'DEBATE' ? '토론' : '병렬'} 모드 시작 (${members.map((m) => m.name).join(', ')}).`,
  });
  save();
  render();

  try {
    const answers = await Promise.all(members.map((m) => callMemberOnce(m, prompt, PAR_TOKENS.answer, nextKey())));
    step.parallel.results = answers;
    step.parallel.rounds = [{ round: 1, kind: 'ANSWER', at: nowIso(), entries: answers }];
    const ok = answers.filter((a) => a.status === 'OK' && String(a.text || '').trim());
    ui.parRun = {
      ...ui.parRun,
      done: ok.length,
      phase: mode === 'DEBATE' ? '라운드 2 · 상호 비평' : '응답 정리',
    };
    save();
    render();

    if (mode === 'DEBATE') {
      if (!ok.length) {
        step.parallel.consensusFailed = '답변을 받은 멤버가 없어 토론을 이어가지 못했습니다. 표시된 실제 오류를 확인하고 키·한도를 점검하세요.';
      } else {
        const critiques = await Promise.all(
          ok.map((a) => {
            const m = memberById(state, a.memberId);
            return callMemberOnce(
              m,
              W.buildParallelCritiqueCard(task, step, state, { member: m, answers: ok }),
              PAR_TOKENS.critique,
              nextKey(),
            );
          }),
        );
        step.parallel.rounds.push({ round: 2, kind: 'CRITIQUE', at: nowIso(), entries: critiques });
        ui.parRun = { ...ui.parRun, done: ok.length * 2, phase: '라운드 3 · 최종 합의안' };
        save();
        render();
        const speakerAnswer = ok.find((a) => a.memberId === step.role) || ok[0];
        const speaker = memberById(state, speakerAnswer.memberId);
        const cons = await callMemberOnce(
          speaker,
          W.buildParallelConsensusCard(task, step, state, { answers: ok, critiques }),
          PAR_TOKENS.consensus,
          nextKey(),
        );
        step.parallel.rounds.push({ round: 3, kind: 'CONSENSUS', at: nowIso(), entries: [cons] });
        if (cons.status === 'OK' && String(cons.text || '').trim()) step.parallel.consensus = cons;
        else step.parallel.consensusFailed = `합의안을 만들지 못했습니다 — ${cons.message || '응답 없음'}`;
        ui.parRun = { ...ui.parRun, done: ok.length * 2 + (step.parallel.consensus ? 1 : 0) };
      }
    }
  } catch (err) {
    step.parallel.consensusFailed = (err && err.message) || '병렬 실행 중 오류가 발생했습니다.';
  } finally {
    ui.parRun = null;
  }

  const results = step.parallel.results || [];
  const okCount = results.filter((a) => a.status === 'OK').length;
  const errCount = results.length - okCount;
  W.activityPush(state, {
    type: 'PARALLEL_DONE',
    level: okCount ? 'success' : 'error',
    actor: 'system',
    taskId: task.id,
    message: `${step.index}단계 ${step.name} — ${mode === 'DEBATE' ? '토론' : '병렬'} 결과 ${okCount}명 성공${errCount ? ` · ${errCount}명 실제 오류` : ''}${
      step.parallel.consensus ? ' · 합의안 1개' : ''
    }.`,
  });
  save();
  render();
  toast(
    okCount
      ? `${mode === 'DEBATE' ? '토론' : '병렬'} 실행 — ${okCount}명 응답${step.parallel.consensus ? ' · 합의안 정리 완료' : ''}${errCount ? ` (${errCount}명 오류)` : ''}.`
      : '응답을 받은 멤버가 없습니다. 표시된 실제 오류를 확인하세요.',
    okCount ? 'ok' : 'err',
  );
}

/** 데모(모의) 실행 — 실제 API를 부르지 않는다. 단계 결과로 저장할 수 없다. */
function runDemoParallel(task, step, members, mode) {
  const demoEntry = (member, kind) => ({
    memberId: member.id,
    name: member.name,
    providerId: LLM.providerOf(member) ? LLM.providerOf(member).id : '',
    providerLabel: LLM.providerLabel(member),
    model: LLM.resolveModel(member),
    status: 'OK',
    code: 'DEMO',
    httpStatus: null,
    latencyMs: 0,
    demo: true,
    text: [
      '[모의 응답 · 실제 API 호출 아님]',
      `1) 요약 — ${member.name}(${LLM.providerLabel(member)}) 데모 ${kind}입니다.`,
      `2) 작업 내용 —「${task.title}」${step.index}단계 ${step.name}의 작업 카드를 받아 처리하는 흐름을 미리 보여 줍니다.`,
      '3) 검증 — 실제 검증 없음(데모).',
      '4) NEXT HANDOFF — 키를 넣고 병렬/토론 실행을 누르면 이 자리에 실제 응답이 들어옵니다.',
    ].join('\n'),
    message: '',
  });
  const answers = members.map((m) => demoEntry(m, '1차 답변'));
  const rounds = [{ round: 1, kind: 'ANSWER', at: nowIso(), entries: answers }];
  let consensus = null;
  if (mode === 'DEBATE') {
    const critiques = members.map((m) => demoEntry(m, '상호 비평'));
    rounds.push({ round: 2, kind: 'CRITIQUE', at: nowIso(), entries: critiques });
    consensus = demoEntry(members[0], '최종 합의안');
    rounds.push({ round: 3, kind: 'CONSENSUS', at: nowIso(), entries: [consensus] });
  }
  step.parallel = {
    mode,
    memberIds: members.map((m) => m.id),
    demo: true,
    at: nowIso(),
    results: answers,
    rounds,
    consensus,
    consensusFailed: '',
  };
  save();
  render();
  toast('모의 미리보기입니다 — 실제 API 응답이 아니며, 단계 결과로 저장되지 않습니다.', 'warn');
}

/**
 * 비교(Compare) 모드용 단일 호출 — 실패하면 그대로 throw해 Promise.allSettled가
 * 멤버별 결과로 나누어 담게 한다(하나가 실패해도 다른 응답은 살아남는다).
 */
async function callMemberRaw(member, prompt, maxTokens, idempotencyKey) {
  const p = LLM.providerOf(member);
  const key = LLM.getMemberKey(member.id);
  if (!p || !key) {
    const err = new Error(
      `${p ? p.label : 'API'} 키가 없어 호출하지 않았습니다. ${p && p.keyName ? `${p.keyName} 값을 설정에서 넣으세요.` : '설정에서 키를 넣으세요.'}`,
    );
    err.code = 'NO_KEY';
    err.providerLabel = p ? p.label : 'API';
    throw err;
  }
  const out = await LLM.callLLM({
    provider: p,
    endpoint: member.endpoint,
    apiKey: key,
    model: LLM.resolveModel(member),
    prompt,
    system: member.instructions || '',
    maxTokens,
    idempotencyKey,
    forceIdempotencyHeader: state.settings.idempotencyHeader === true,
  });
  member.apiStatus = API_STATUS.CONNECTED;
  return { out, provider: p };
}

/**
 * 비교(Compare) 실행 — 선택한 2~4명에게 같은 작업 카드를 동시에 보낸다.
 * Promise.allSettled라서 한 명이 500·타임아웃으로 실패해도 다른 응답은 그대로 남고,
 * 실패한 자리에는 그 실제 오류만 들어간다. 채택은 사용자가 누를 때만 일어난다.
 */
async function runCompareStep(task, step, members) {
  const card = W.buildTaskCard(task, step, state);
  const runKey = IDEM.newRunKey('compare');
  ui.cmpRun = { taskId: task.id, stepIndex: step.index, total: members.length, done: 0, runKey };
  step.compare = {
    mode: 'COMPARE',
    at: nowIso(),
    memberIds: members.map((m) => m.id),
    entries: [],
    applied: null,
    partial: false,
    runKey,
  };
  W.activityPush(state, {
    type: 'COMPARE_STARTED',
    level: 'info',
    actor: 'system',
    taskId: task.id,
    message: `${step.index}단계 ${step.name} — 비교 모드 시작 (${members.map((m) => m.name).join(', ')}) · Idempotency-Key ${runKey}`,
  });
  save();
  render();

  let settled = [];
  try {
    settled = await Promise.allSettled(
      members.map((m, i) => callMemberRaw(m, card, PAR_TOKENS.answer, `${runKey}:${i + 1}`)),
    );
  } catch (err) {
    settled = members.map(() => ({ status: 'rejected', reason: err }));
  }

  const entries = settled.map((res, i) => {
    const member = members[i];
    const p = LLM.providerOf(member);
    const base = {
      memberId: member.id,
      name: member.name,
      providerId: p ? p.id : '',
      providerLabel: p ? p.label : 'API',
      model: LLM.resolveModel(member) || '',
      idempotencyKey: `${runKey}:${i + 1}`,
    };
    if (res.status === 'fulfilled') {
      const out = res.value.out;
      return {
        ...base,
        status: 'OK',
        code: 'OK',
        httpStatus: 200,
        latencyMs: out.latencyMs || 0,
        chars: String(out.text || '').length,
        outputTokens: (out.usage && out.usage.outputTokens) || 0,
        idempotencyHeaderSent: Boolean(out.idempotency && out.idempotency.headerSent),
        text: clipText(out.text, PAR_TEXT_CAP),
        message: '',
      };
    }
    const err = res.reason || {};
    const uncertain = IDEM.isUncertainCode(err.code);
    if (err.code !== 'NO_KEY') member.apiStatus = API_STATUS.ERROR;
    return {
      ...base,
      status: uncertain ? 'UNCERTAIN' : 'ERROR',
      code: err.code || 'ERROR',
      httpStatus: err.status || null,
      latencyMs: 0,
      chars: 0,
      text: '',
      uncertain,
      message: LLM.redactKey(err.message || '알 수 없는 오류', LLM.getMemberKey(member.id)),
    };
  });

  step.compare.entries = entries;
  step.compare.partial = entries.some((e) => e.uncertain);
  const okCount = entries.filter((e) => e.status === 'OK').length;
  ui.cmpRun = null;
  W.activityPush(state, {
    type: 'COMPARE_DONE',
    level: okCount ? 'success' : 'error',
    actor: 'system',
    taskId: task.id,
    message: `${step.index}단계 ${step.name} — 비교 모드 응답 ${okCount}/${entries.length}${
      entries.length - okCount ? ` · 실제 오류/불확실 ${entries.length - okCount}` : ''
    } · Idempotency-Key ${runKey}`,
  });
  save();
  render();
  toast(
    okCount
      ? `비교 실행 — ${okCount}/${entries.length}명 응답. 마음에 드는 답변을 [이 답변 채택]으로 넣으세요.`
      : '응답을 받은 멤버가 없습니다. 각 칸의 실제 오류를 확인하세요.',
    okCount ? 'ok' : 'err',
  );
}

/**
 * 단계별 피드백 재실행.
 * 지시 + 직전 결과를 넣은 카드를 다시 만들고, API 키가 있으면 바로 호출,
 * 없으면 복사·붙여넣기 창을 열어 결과를 회수한다. 다음 단계 순서는 그대로 둔다.
 */
async function runRevision(task, step, comment) {
  const member = memberById(state, step.role);
  const attempt = (Array.isArray(step.revisions) ? step.revisions.length : 0) + 1;
  const card = W.buildTaskCard(task, step, state, { revision: { comment, attempt, previousResult: step.result || '' } });
  ui.rev = { taskId: task.id, stepIndex: step.index, comment };
  const canApi = Boolean(member && LLM.isApiMember(member) && LLM.getMemberKey(member.id));
  const revKey = IDEM.newRunKey('revision');

  if (canApi) {
    const prov = LLM.providerOf(member);
    ui.apiRun = { taskId: task.id, stepIndex: step.index, startedAt: Date.now(), model: LLM.resolveModel(member), provider: prov ? prov.id : '' };
    save();
    render();
    const attempts = [];
    const queue = [member, ...LLM.fallbackCandidates({ member, team: state.team, hasKey: LLM.getMemberKey })];
    let entry = null;
    try {
      for (const cand of queue) {
        entry = await callMemberOnce(cand, card, PAR_TOKENS.answer, `${revKey}:${cand.id}:${attempts.length + 1}`);
        attempts.push(entry);
        if (entry.status === 'OK') break;
        const rateLimited = entry.httpStatus === 429 || entry.code === 'RATE_LIMIT';
        if (!rateLimited || state.settings.autoFallback === false) break;
      }
    } finally {
      ui.apiRun = null;
    }
    const winner = attempts[attempts.length - 1];
    if (winner && winner.status === 'OK' && String(winner.text || '').trim()) {
      const out = W.applyParallelResult(task, step, winner.text, state, {
        comment,
        source: 'API_REVISION',
        providerLabel: winner.providerLabel,
        model: winner.model,
        memberId: winner.memberId,
      });
      const applied = out.applied === 'REVISION' ? out.attempt : 1;
      step.apiRun = {
        provider: winner.providerId || '',
        providerLabel: winner.providerLabel,
        memberId: winner.memberId,
        memberName: winner.name,
        model: winner.model,
        latencyMs: winner.latencyMs,
        at: nowIso(),
        revision: applied,
        fallbacks: attempts.slice(0, -1),
      };
      save();
      render();
      toast(
        `${winner.providerLabel} 응답으로 ${step.index}단계를 ${applied}회차 재실행했습니다${
          attempts.length > 1 ? ` (429 폴백 ${attempts.length - 1}회)` : ''
        }${out.applied === 'RESULT' && out.next ? ` → ${out.next.index}단계 ${out.next.name} 준비됨` : ' · 다음 단계 순서 유지'}.`,
      );
      return;
    }
    save();
    render();
    toast(`재실행 API 오류: ${winner ? winner.message : '응답 없음'} — 수정 카드를 복사해 수동으로 회수할 수 있습니다.`, 'err');
  }

  const ok = await copyText(card);
  openModal({
    title: `${step.index}단계 ${step.name} · 수정 지시 반영 재실행`,
    wide: true,
    body: `
      <div class="notice"><span class="n-icon">${ok ? '📋' : '⚠️'}</span><div>수정 지시를 반영한 카드${
        ok ? '를 클립보드에 복사했습니다' : '를 만들었습니다 (복사는 실패 — 아래 카드에서 직접 복사하세요)'
      }. <strong>${esc(roleName(step.role))}</strong>에 붙여넣고, 받은 수정본을 아래에 붙여넣으세요. 저장하면 이 단계 결과가 갱신되고 <strong>다음 단계 순서는 그대로</strong>입니다.</div></div>
      <div class="field"><label>이번 수정 지시 (${attempt}회차)</label><div class="rev-echo">${esc(comment)}</div></div>
      <div class="field"><label for="rev-paste">재실행 결과 텍스트</label><textarea id="rev-paste" class="textarea textarea-prompt" placeholder="AI가 답한 수정본을 그대로 붙여넣기"></textarea></div>
      <div class="section-title">수정 지시가 반영된 카드 (${card.length.toLocaleString()}자)</div>
      <div class="prompt-box" style="max-height:220px"><pre>${esc(card)}</pre></div>`,
    footer: `<button class="btn" type="button" data-action="close-modal">취소</button>
      <button class="btn" type="button" data-action="rev-copy" data-task="${esc(task.id)}" data-step="${step.index}">카드 다시 복사</button>
      <button class="btn btn-primary" type="button" data-action="rev-save" data-task="${esc(task.id)}" data-step="${step.index}">결과 저장</button>`,
  });
}

/* ── LLM API execution (Anthropic · Gemini · Groq · OpenRouter · OpenAI · xAI) ── */

/**
 * v1.11.0 (Phase 10) — API 실행 전 예상 비용을 계산하고, 세션 누적이 경고 상한을
 * 넘으면 `approvalConfirm()`(종류 COST_INCREASE) 확인 모달을 먼저 연다.
 * 무료 티어·구독/수동·로컬 브리지는 비용이 0이라 바로 실행된다.
 */
async function requestApiRun(task, step, member) {
  if (!task || !step || !member) return;
  const prov = LLM.providerOf(member);
  const card = W.buildTaskCard(task, step, state);
  const est = COST.estimateCallCost({
    providerId: prov ? prov.id : '',
    model: LLM.resolveModel(member),
    provider: prov,
    promptText: card,
    maxTokens: LLM.MAX_TOKENS,
  });
  const check = COST.budgetCheck(state, est, { since: ui.sessionStartedAt });
  if (check.exceeded) {
    approvalConfirm({
      task,
      kinds: ['COST_INCREASE'],
      summary: `${step.index}단계 ${step.name} API 실행 — 예상 ${COST.formatUsd(est.costUsd)} (세션 누적 ${COST.formatUsd(check.soFarUsd)} → 예상 ${COST.formatUsd(
        check.projectedUsd,
      )}, 상한 ${COST.formatUsd(check.warnUsd)})`,
      target: `${task.id} · ${step.name} · ${member.name}`,
      stepIndex: step.index,
      title: '예상 비용 경고 — 예산 상한 초과',
      message: `이 실행의 예상 비용은 ${COST.formatUsd(est.costUsd)}(${est.kindLabel})이고, 세션 누적 예상 비용은 ${COST.formatUsd(
        check.projectedUsd,
      )}로 경고 상한 ${COST.formatUsd(check.warnUsd)}을 넘습니다(로컬 추정치). 계속 실행하시겠습니까?`,
      confirmLabel: '확인 — 이번 실행 계속',
      action: 'do-api-budget-run',
      dataset: { task: task.id, step: step.index },
    });
    return;
  }
  await runApiStep(task, step, member);
}

/**
 * Run one pipeline step against the real API of its assigned connector.
 * Success → the response text is stored as the step result (COMPLETED, next READY).
 * Failure → the provider's real error message is kept on the step, no result is
 *           written, and the step stays WORKING so [▶ API 실행] is the retry.
 */
async function runApiStep(task, step, member, opts = {}) {
  const prov = LLM.providerOf(member);
  const key = LLM.getMemberKey(member.id);
  const keyPlace = prov ? prov.keysUrl : 'https://console.anthropic.com/settings/keys';
  // v1.7.0 — 전송 중 중복 클릭 차단: 같은 단계가 아직 SENDING이면 다시 보내지 않는다.
  if (IDEM.isSending(step)) {
    toast(
      `이미 같은 요청을 보냈습니다 (Idempotency-Key ${IDEM.idemKey(step)}). 응답이 올 때까지 다시 보내지 않습니다.`,
      'warn',
    );
    return null;
  }
  if (!key) {
    const keyGuide = prov && prov.keyName ? `${prov.keyName} 파일의 값을 붙여넣으세요.` : 'API 키를 붙여넣으세요.';
    toast(`${member.name} API 키가 없습니다 — 설정에서 ${keyGuide}`, 'warn');
    openModal({
      title: `${prov ? prov.label : 'API'} 키가 필요합니다`,
      body: `<div class="notice warn"><span class="n-icon">🔑</span><div>이 단계의 담당 AI <strong>${esc(member.name)}</strong>은(는) ${esc(prov ? prov.label : 'API')}로 실행됩니다. 키가 없으면 실제 호출을 할 수 없고, 가짜 결과도 만들지 않습니다.</div></div>
        <ol class="step-list" style="padding-left:16px;list-style:decimal;display:grid;gap:6px">
          ${
            prov && prov.localBridge
              ? `<li>브리지가 요구하는 키(${esc(prov.keyName || '인증 값')})를 브리지 폴더·설정에서 확인합니다. Authorization: Bearer 헤더로 보냅니다.</li>`
              : `<li><a href="${esc(keyPlace)}" target="_blank" rel="noopener noreferrer">${esc(keyPlace)}</a>에서 API 키를 만듭니다.${prov && prov.freeTier ? ' (무료 티어 발급 가능)' : ''}</li>`
          }
          <li><a href="#/settings">설정 → 멤버 API 키</a>에서 <strong>${esc(member.name)}</strong> 칸에 키를 넣고 [저장]을 누릅니다.</li>
          ${
            prov && prov.localBridge
              ? `<li>모델 ID도 함께 넣습니다 — 브리지의 <span class="mono">/v1/models</span> 응답이나 브리지 설정에서 확인한 값이어야 합니다.</li>`
              : `<li>[연결 테스트]로 “Reply with OK” 응답을 확인한 뒤 작업으로 돌아옵니다.</li>`
          }
        </ol>
        <p class="hint">모델: <span class="code">${esc(LLM.resolveModel(member) || '미지정')}</span> · 엔드포인트: <span class="code">${esc(member.endpoint)}</span></p>
        <p class="hint">키는 sessionStorage에만 보관되어 탭을 닫으면 사라지고, localStorage·백업 JSON에는 들어가지 않습니다.</p>`,
      footer: `<button class="btn" type="button" data-action="close-modal">닫기</button>
        <button class="btn btn-primary" type="button" data-action="go-settings">설정 열기</button>`,
    });
    return null;
  }

  const model = LLM.resolveModel(member);
  const card = W.buildTaskCard(task, step, state);
  W.startApiStep(task, step, state, card, { model });
  // Idempotency-Key — 재시도는 같은 키, 새 실행은 새 키. 헤더로 보낼 수 있는 경로인지도
  // 시작 시점에 정해 step.idem에 남긴다(결과를 받은 뒤 화면에서 그대로 보여 준다).
  const forceIdemHeader = state.settings.idempotencyHeader === true;
  const idemHeaderSent = LLM.idempotencyHeaderAllowed(prov, member.endpoint) || forceIdemHeader;
  const idem = opts.retry
    ? IDEM.retryRun(step, {
        memberId: member.id,
        memberName: member.name,
        providerId: prov ? prov.id : '',
        providerLabel: prov ? prov.label : 'API',
        model,
        headerSent: idemHeaderSent,
        scope: 'step',
      })
    : IDEM.beginRun(step, {
        memberId: member.id,
        memberName: member.name,
        providerId: prov ? prov.id : '',
        providerLabel: prov ? prov.label : 'API',
        model,
        headerSent: idemHeaderSent,
        scope: 'step',
      });
  ui.apiRun = {
    taskId: task.id,
    stepIndex: step.index,
    startedAt: Date.now(),
    model,
    provider: prov ? prov.id : '',
    idempotencyKey: idem.key,
  };
  save();
  render();

  /*
   * Free tiers answer 429 when their quota is gone. Instead of stopping there,
   * the same step is retried with another free member that already has a key
   * (settings.autoFallback, on by default). Every attempt is kept, so a total
   * failure shows the real errors of each provider — no invented answer.
   */
  const attempts = [];
  const tried = new Set();
  const fallbackOn = state.settings.autoFallback !== false;
  let current = member;
  let out = null;

  try {
    for (let round = 0; ; round += 1) {
      const p = LLM.providerOf(current);
      const keyNow = LLM.getMemberKey(current.id);
      const modelNow = LLM.resolveModel(current);
      const labelNow = p ? p.label : 'API';
      try {
        out = await LLM.callLLM({
          provider: p,
          endpoint: current.endpoint,
          apiKey: keyNow,
          model: modelNow,
          prompt: card,
          system: current.instructions || '',
          maxTokens: LLM.MAX_TOKENS,
          idempotencyKey: idem.key,
          forceIdempotencyHeader: forceIdemHeader,
        });
        out.memberId = current.id;
        out.memberName = current.name;
        out.providerLabel = labelNow;
        out.requestedModel = modelNow;
        break;
      } catch (err) {
        attempts.push({
          memberId: current.id,
          memberName: current.name,
          providerLabel: labelNow,
          model: modelNow,
          code: (err && err.code) || 'ERROR',
          status: (err && err.status) || null,
          message: (err && err.message) || '알 수 없는 오류',
        });
        current.apiStatus = API_STATUS.ERROR;
        tried.add(current.id);
        const rateLimited = Boolean(err) && (err.status === 429 || err.code === 'RATE_LIMIT');
        if (!rateLimited || !fallbackOn) throw err;
        const nextMember = LLM.fallbackCandidates({ member: current, team: state.team, hasKey: LLM.getMemberKey }).find(
          (m) => !tried.has(m.id),
        );
        if (!nextMember) throw err;
        W.activityPush(state, {
          type: 'API_FALLBACK',
          level: 'warn',
          actor: nextMember.id,
          taskId: task.id,
          message: `${step.index}단계 ${step.name} — ${labelNow} 무료 한도(429) → ${nextMember.name}(${LLM.providerLabel(nextMember)})로 폴백 재시도.`,
        });
        save();
        toast(`${labelNow} 요청 한도(429) → ${nextMember.name}로 자동 폴백합니다.`, 'warn');
        current = nextMember;
        ui.apiRun = {
          taskId: task.id,
          stepIndex: step.index,
          startedAt: Date.now(),
          model: LLM.resolveModel(current),
          provider: (LLM.providerOf(current) || {}).id || '',
          fallbackTo: current.name,
          round: round + 1,
        };
        save();
        render();
      }
    }

    step.apiRun = {
      provider: out.provider,
      providerLabel: out.providerLabel,
      memberId: out.memberId,
      memberName: out.memberName,
      model: out.model,
      requestedModel: out.requestedModel,
      latencyMs: out.latencyMs,
      at: nowIso(),
      stopReason: out.stopReason,
      inputTokens: (out.usage && out.usage.inputTokens) || 0,
      outputTokens: (out.usage && out.usage.outputTokens) || 0,
      fallbacks: attempts,
    };
    current.apiStatus = API_STATUS.CONNECTED;
    ui.apiRun = null;
    IDEM.finishRun(step, IDEM.IDEM_STATE.DONE, {
      headerSent: Boolean(out.idempotency && out.idempotency.headerSent) || idemHeaderSent,
      status: 200,
      model: out.model,
      providerLabel: out.providerLabel,
    });
    // v1.11.0 (Phase 10) — 실제 usage 토큰으로 누적 예상 비용을 기록한다(로컬 추정치).
    COST.recordUsage(state, {
      taskId: task.id,
      stepIndex: step.index,
      memberId: out.memberId,
      memberName: out.memberName,
      providerId: out.provider,
      providerLabel: out.providerLabel,
      model: out.model,
      provider: LLM.providerOf(current),
      inputTokens: (out.usage && out.usage.inputTokens) || 0,
      outputTokens: (out.usage && out.usage.outputTokens) || 0,
      source: 'step',
    });
    const next = W.applyResult(task, step, out.text, state);
    W.activityPush(state, {
      type: 'API_DONE',
      level: 'success',
      actor: current.id,
      taskId: task.id,
      message: `${step.index}단계 ${step.name} — ${out.providerLabel} 응답 ${out.text.length.toLocaleString()}자 저장 (${out.model}, ${(out.latencyMs / 1000).toFixed(1)}s)${attempts.length ? ` · 429 폴백 ${attempts.length}회` : ''} · Idempotency-Key ${idem.key}.`,
    });
    save();
    render();
    toast(
      next
        ? `${out.providerLabel} 응답 저장 → ${next.index}단계 ${next.name} 준비됨 (${out.model}, ${(out.latencyMs / 1000).toFixed(1)}s)`
        : `${out.providerLabel} 응답 저장 — 모든 단계가 끝났습니다 (${out.model}).`,
    );
    return out;
  } catch (err) {
    const message = (err && err.message) || '알 수 없는 오류';
    ui.apiRun = null;
    current.apiStatus = API_STATUS.ERROR;
    const code = (err && err.code) || 'ERROR';
    // 타임아웃·네트워크 끊김은 “실패”가 아니라 “전송 확인 필요”다. 결과를 쓰지 않고
    // 보류해 두고, 사용자가 확인한 뒤 같은 키로 재시도하게 한다.
    const uncertain = IDEM.isUncertainCode(code);
    const combined =
      attempts.length > 1
        ? `${attempts.length}개 API가 모두 실패했습니다(429 폴백 포함). ${attempts
            .map((a) => `${a.providerLabel}${a.status ? ` ${a.status}` : ''}: ${a.message}`)
            .join(' | ')}`
        : message;
    W.failApiStep(task, step, state, combined, {
      code,
      status: (err && err.status) || null,
      model: LLM.resolveModel(current),
      providerLabel: LLM.providerLabel(current),
    });
    if (attempts.length > 1) {
      step.apiError.attempts = attempts;
    }
    if (uncertain) {
      IDEM.markUncertain(step, {
        code,
        status: (err && err.status) || null,
        message: combined,
        headerSent: idemHeaderSent,
      });
      W.activityPush(state, {
        type: 'IDEM_UNCERTAIN',
        level: 'warn',
        actor: current.id,
        taskId: task.id,
        message: `${step.index}단계 ${step.name} — 응답 없음(${code})으로 결과를 쓰지 않고 보류했습니다. Idempotency-Key ${idem.key} · 자동 재전송 안 함.`,
      });
      save();
      render();
      toast(
        `응답을 받지 못했습니다 (${code}) — 전송 확인 필요로 보류했습니다. 중복 실행을 막으려고 자동으로 다시 보내지 않았습니다. Idempotency-Key ${idem.key}`,
        'warn',
      );
      return null;
    }
    IDEM.finishRun(step, IDEM.IDEM_STATE.FAILED, { code, status: (err && err.status) || null, headerSent: idemHeaderSent });
    save();
    render();
    toast(`${LLM.providerLabel(current)} 오류: ${message}`, 'err');
    return null;
  }
}

async function testApiMember(member, opts = {}) {
  const modalKeyEl = document.querySelector('[data-mf="apikey"]');
  const modalModelEl = document.querySelector('[data-mf="model"]');
  const typedKey = modalKeyEl ? modalKeyEl.value.trim() : '';
  const key = typedKey || LLM.getMemberKey(member.id);
  const model = LLM.resolveModel(member, modalModelEl ? modalModelEl.value.trim() : '');
  // Re-query on every write: render() rebuilds #view, so a captured node would
  // be detached from the page by the time the test finishes.
  const setResult = (text, tone, html = '') => {
    // Scope to this member: the settings page renders one result box per
    // connector, and the modal one lives inside the dialog.
    const el =
      document.querySelector(`[data-connector="${member.id}"] [data-test-result]`) ||
      document.querySelector('.modal [data-test-result]');
    if (!el) return;
    if (html) {
      el.innerHTML = html;
      el.dataset.done = '1';
    } else {
      el.textContent = text;
      delete el.dataset.done;
    }
    el.dataset.tone = tone;
    el.hidden = false;
  };

  if (!key) {
    const msg = 'API 키가 없습니다. 설정(또는 이 창의 API Key 칸)에 키를 넣은 뒤 다시 확인하세요.';
    setResult(msg, 'err');
    toast(`${member.name}: ${msg}`, 'warn');
    return { status: 'ERROR', message: msg, code: 'NO_KEY' };
  }

  const prov = LLM.providerOf(member);
  const label = prov ? prov.label : 'API';
  setResult(`${label}에 “Reply with OK”를 보내 확인하는 중…`, 'work');
  const out = await LLM.testLLMConnection({ member, apiKey: key, model });
  member.apiStatus = out.status === 'CONNECTED' ? API_STATUS.CONNECTED : API_STATUS.ERROR;
  // The status code stays on the member (and in the saved state) so #/team shows
  // 200 / 401 / 402 / 429 / CORS without re-running the call.
  member.apiCheck = {
    badge: out.badge || (out.status_code ? String(out.status_code) : 'ERR'),
    badgeLabel: out.badgeLabel || '',
    short: out.badgeShort || '',
    tone: out.tone || (out.status === 'CONNECTED' ? 'ok' : 'err'),
    code: out.code || '',
    status: out.status_code || null,
    message: LLM.redactKey(out.message || '', key),
    model: out.model || model,
    latencyMs: out.latencyMs || 0,
    at: nowIso(),
  };
  save();
  if (!opts.keepModal) render();
  const tone = member.apiCheck.tone === 'ok' ? 'ok' : member.apiCheck.tone === 'warn' ? 'work' : 'err';
  const html = `<div class="tag-row">${apiCheckBadge(member)}<span class="small muted">${esc(apiCheckLabel(member))}</span></div><div style="margin-top:6px">${esc(member.apiCheck.message)}</div><div class="hint" style="margin-top:4px">${esc(out.model || model)} · ${((out.latencyMs || 0) / 1000).toFixed(1)}s${out.code ? ` · ${esc(out.code)}` : ''}</div>`;
  setResult('', tone, html);
  toast(
    `${member.name} ${out.status === 'CONNECTED' ? '연결됨' : '연결 실패'} — ${out.message}` +
      (typedKey ? ' (입력한 키는 아직 저장되지 않았습니다 — [저장]을 누르세요)' : ''),
    out.status === 'CONNECTED' ? 'ok' : 'err',
  );
  return out;
}

/* ── GitHub workflow: directory + file loading ──────────────────────────── */

async function ensureWorkflow() {
  const p = projectById(state, ui.ghProjectId);
  if (!p || !ui.wf || ui.wf.projectId !== p.id) return;
  const wf = ui.wf;
  if (!wf.branch) wf.branch = p.branch || '';

  if (!wf.branches.length && !wf.branchesTried) {
    wf.branchesTried = true;
    wf.branchesLoading = true;
    GH.branches(p.owner, p.repo, 30)
      .then((list) => {
        wf.branches = (list || []).map((b) => b.name);
      })
      .catch(() => {
        wf.branches = wf.branch ? [wf.branch] : [];
      })
      .finally(() => {
        wf.branchesLoading = false;
        if (wfOnScreen()) render();
      });
  }

  const key = `${wf.branch}|${wf.dir}`;
  if (!wf.dirLoading && wf.dirTriedKey !== key) await loadWorkflowDir();
}

async function loadWorkflowDir({ force = false } = {}) {
  const p = projectById(state, ui.ghProjectId);
  if (!p || !ui.wf || ui.wf.projectId !== p.id) return;
  const wf = ui.wf;
  const key = `${wf.branch}|${wf.dir}`;
  if (!force && wf.dirTriedKey === key) return;
  wf.dirTriedKey = key;
  wf.dirLoading = true;
  wf.dirError = '';
  wf.dirHint = '';
  if (wfOnScreen()) render();
  try {
    const list = await GH.listDir(p.owner, p.repo, wf.dir, wf.branch);
    if (wf.projectId !== p.id || `${wf.branch}|${wf.dir}` !== key) return;
    wf.entries = list;
    wf.dirAt = Date.now();
  } catch (err) {
    if (wf.projectId !== p.id || `${wf.branch}|${wf.dir}` !== key) return;
    wf.entries = [];
    wf.dirError = err.message || '폴더를 불러오지 못했습니다.';
    wf.dirHint = err.hint || '';
  } finally {
    if (wf.projectId === p.id && `${wf.branch}|${wf.dir}` === key) wf.dirLoading = false;
  }
  if (wfOnScreen()) render();
}

async function openWorkflowFile(path) {
  const p = projectById(state, ui.ghProjectId);
  if (!p || !ui.wf || ui.wf.projectId !== p.id) return;
  const wf = ui.wf;
  wf.file = path;
  wf.fileLoading = true;
  wf.fileError = '';
  wf.fileHint = '';
  wf.original = '';
  wf.draft = '';
  wf.sha = '';
  wf.result = null;
  wf.error = '';
  wf.ai = null;
  if (wfOnScreen()) render();
  try {
    const { content, sha } = await GH.readFile(p.owner, p.repo, path, wf.branch);
    if (wf.file !== path) return;
    if (/\u0000/.test(content)) throw new Error('바이너리 파일은 브라우저에서 편집할 수 없습니다.');
    if (content.length > WF_MAX_EDIT_CHARS) {
      throw new Error(`파일이 너무 큽니다(${bytes(wfSize(content))}). ${bytes(WF_MAX_EDIT_CHARS)} 이하 파일만 편집합니다.`);
    }
    wf.original = content.replace(/\r\n?/g, '\n');
    wf.draft = wf.original;
    wf.sha = sha || '';
    wf.fileAt = Date.now();
    wfSuggest(wf);
    // A task result sent from #/tasks is the draft the user came here to apply:
    // it replaces the untouched file body, and the prompt-derived branch/PR text
    // stays instead of being overwritten by the generic suggestion.
    if (wf.pendingDraft) {
      wf.draft = wf.pendingDraft;
      wf.pendingDraft = '';
      if (wf.fromTask) {
        const t = taskById(state, wf.fromTask);
        const st = t && t.steps.find((s) => s.index === Number(wf.fromStep));
        if (t && st) {
          const slug = wfSlug(wf.file);
          wf.newBranch = `feature/${slug}-${wf.fromTask.toLowerCase()}-${wfStamp()}`;
          wf.message = `feat: ${slug} — ${st.name} (${wf.fromTask})`;
          wf.prTitle = `[${wf.fromTask}] ${t.title} — ${st.name}`;
          wf.prBody = wfTaskPrBody(t, st, wf);
          wf.auto = { branch: false, message: false, title: false, body: false };
        }
      }
    }
  } catch (err) {
    if (wf.file !== path) return;
    wf.fileError = err.message || '파일을 불러오지 못했습니다.';
    wf.fileHint = err.hint || '';
  } finally {
    if (wf.file === path) wf.fileLoading = false;
  }
  if (wfOnScreen()) render();
}

async function runWorkflowCommit() {
  const p = projectById(state, ui.ghProjectId);
  const wf = ui.wf;
  if (!p || !wf || !wf.file) return;
  if (!GH.hasToken()) {
    toast('PAT가 필요합니다. 설정에서 넣어 주세요.', 'err');
    return;
  }
  const stats = wfStats(wf);
  if (!stats.changed) {
    toast('변경된 내용이 없습니다.', 'warn');
    return;
  }
  const secrets = wfSecrets(wf);
  if (secrets.length) {
    wf.error = `시크릿 의심 패턴이 있어 커밋·PR을 중단했습니다: ${secrets.join(', ')}`;
    if (wfOnScreen()) render();
    toast('시크릿 의심 패턴이 있어 커밋·PR을 중단했습니다.', 'err');
    return;
  }
  // v1.8.0 — 다른 작업이 락을 쥔 파일은 커밋하지 않는다(로컬 락 보호).
  const heldByOther = LOCKS.isLockedByOther(state, p.id, wf.file, wf.fromTask || '');
  if (heldByOther) {
    const lock = LOCKS.lockOf(state, p.id, wf.file);
    wf.error = `${wf.file} 은(는) 작업 ${lock ? lock.taskId : '(알 수 없음)'}이(가) 락 중입니다. 락을 해제하거나 강제로 가져온 뒤 다시 시도하세요.`;
    if (wfOnScreen()) render();
    toast(wf.error, 'err');
    return;
  }
  const wantsPr = wf.mode === 'branch';
  const branchName = wantsPr ? wf.newBranch.trim() : wf.branch;
  const baseBranch = wf.branch;
  const msg = wf.message.trim() || `docs: ${wf.file} update from AI OFFICE`;
  wf.busy = true;
  wf.error = '';
  wf.result = null;
  if (wfOnScreen()) render();

  let step = '준비';
  let branchCreated = false;
  let commit = null;
  try {
    if (wantsPr) {
      step = '브랜치 확인';
      const exists = await GH.getBranchSha(p.owner, p.repo, branchName).catch((err) => {
        if (err && err.status === 404) return '';
        throw err;
      });
      if (exists) throw new Error(`브랜치 ${branchName}이(가) 이미 있습니다. 다른 이름을 쓰거나 [기존 브랜치에 커밋]을 사용하세요.`);
      step = '브랜치 생성';
      await GH.createBranch(p.owner, p.repo, branchName, baseBranch);
      branchCreated = true;
      // The branch exists now, so a retry must land on it instead of creating it again.
      wf.branches = [branchName].concat((wf.branches || []).filter((b) => b !== branchName));
      wf.branch = branchName;
      wf.mode = 'existing';
    }

    step = '파일 sha 확인';
    let sha = '';
    try {
      const cur = await GH.readFile(p.owner, p.repo, wf.file, branchName);
      sha = cur.sha || '';
    } catch (err) {
      if (!(err && err.status === 404)) throw err;
      sha = '';
    }

    step = '커밋';
    commit = await GH.putFile(p.owner, p.repo, wf.file, wf.draft, msg, sha, branchName);
    wf.sha = commit.sha || wf.sha;
    wf.original = wf.draft;

    let pr = null;
    let prError = '';
    if (wantsPr) {
      step = 'PR 생성';
      const body = wf.auto.body ? wfDefaultPrBody(wf, stats) : wf.prBody;
      try {
        pr = await GH.createPullRequest(p.owner, p.repo, {
          title: wf.prTitle.trim() || `[AI OFFICE] ${wf.file} 업데이트`,
          body,
          head: branchName,
          base: baseBranch,
        });
      } catch (err) {
        prError = `${err.message || 'GitHub 요청이 실패했습니다.'}${err.hint ? ` — ${err.hint}` : ''}`;
      }
    }

    wf.result = { branch: branchName, commit: commit.commit, commitUrl: commit.url, pr, sha: commit.sha, stats };
    wf.auto.body = false;
    if (state.docs[p.id] && state.docs[p.id][wf.file]) {
      state.docs[p.id][wf.file] = { content: wf.draft, sha: commit.sha || '', fetchedAt: nowIso() };
    }
    /*
     * v1.8.0 (Phase 3) — 이 워크플로가 작업에서 왔으면 작업의 GitHub 기록과 phase를 맞춘다.
     * (커밋·PR은 실제로 만들어진 값만 적는다. PR 생성 실패면 pr은 비워 둔다.)
     */
    const linked = wf.fromTask ? taskById(state, wf.fromTask) : null;
    if (linked) {
      if (!linked.github) linked.github = { stage: 'task', branch: null, commit: null, pr: null, history: [] };
      linked.github.branch = branchName;
      linked.github.commit = commit.commit || linked.github.commit;
      if (pr) linked.github.pr = pr.number;
      linked.github.stage = pr ? 'pr' : 'commit';
      linked.github.history.push({ stage: pr ? 'pr' : 'commit', at: nowIso(), note: 'AI OFFICE 워크플로 커밋' });
      W.syncTaskPhase(linked, state, { source: 'GITHUB_COMMIT', note: `${wf.file} 커밋${pr ? ` · PR #${pr.number}` : ''}` });
    }
    W.activityPush(state, {
      type: 'GITHUB_PR',
      level: 'success',
      actor: 'github',
      message: pr
        ? `PR #${pr.number} 생성 — ${wf.file} → ${branchName}`
        : `브랜치 커밋 — ${wf.file} (${branchName})`,
    });
    save();
    if (prError) {
      wf.error = `PR 생성 실패: ${prError} — 브랜치 ${branchName}에는 커밋이 반영됐습니다. GitHub에서 이 브랜치로 PR을 열어 주세요.`;
      toast('커밋은 반영됐지만 PR 생성이 실패했습니다.', 'err');
    } else {
      toast(pr ? `PR #${pr.number} 생성 — ${branchName}` : `커밋 생성됨 ${String(commit.commit || '').slice(0, 7)}`);
    }
  } catch (err) {
    const detail = `${err.message || 'GitHub 요청이 실패했습니다.'}${err.hint ? ` — ${err.hint}` : ''}`;
    if (commit) {
      wf.result = { branch: branchName, commit: commit.commit, commitUrl: commit.url, pr: null, sha: commit.sha, stats };
      wf.error = `${step} 실패: ${detail} — 커밋 ${String(commit.commit || '').slice(0, 7)}은(는) 반영됐습니다.`;
    } else if (branchCreated) {
      wf.error = `${step} 실패: ${detail} — 브랜치 ${branchName}은(는) 만들어졌습니다. [기존 브랜치에 커밋]으로 다시 시도하거나 GitHub에서 직접 커밋하세요.`;
    } else {
      wf.error = `${step} 실패: ${detail}`;
    }
    toast(wf.error, 'err');
  } finally {
    wf.busy = false;
    if (wfOnScreen()) render();
  }
}

async function testGitHub(notifyUser = false) {
  const ghMember = memberById(state, 'github');
  try {
    const rl = await GH.rateLimit();
    state.meta.githubRateLimit = { remaining: rl.remaining, limit: rl.limit, at: Date.now() };
    if (ghMember) ghMember.apiStatus = API_STATUS.CONNECTED;
    save();
    updateChrome();
    if (notifyUser) toast(`GitHub API 연결됨 · 잔여 ${rl.remaining}/${rl.limit}${GH.hasToken() ? ' (토큰 사용)' : ''}`);
    return true;
  } catch (err) {
    if (ghMember) ghMember.apiStatus = API_STATUS.ERROR;
    save();
    updateChrome();
    if (notifyUser) toast(`GitHub 연결 실패: ${err.message}`, 'err');
    return false;
  }
}

/* ── Event delegation ────────────────────────────────────────────────────── */

document.addEventListener('click', (ev) => {
  const target = ev.target.closest('[data-action]');
  if (!target) return;

  // clicking the backdrop itself closes the modal; clicks inside do nothing
  if (target.dataset.action === 'close-modal' && target.classList.contains('modal-backdrop')) {
    if (ev.target !== target) return;
  }
  if (target.dataset.action === 'close-drawer' && target.classList.contains('drawer-backdrop')) {
    if (ev.target !== target) return;
  }

  const fn = actions[target.dataset.action];
  if (!fn) return;
  ev.preventDefault();
  try {
    const out = fn(target, ev);
    if (out && typeof out.catch === 'function') {
      out.catch((err) => {
        console.error('[AI OFFICE] action error', target.dataset.action, err);
        toast(err && err.message ? err.message : '작업 처리 중 오류가 발생했습니다.', 'err');
      });
    }
  } catch (err) {
    console.error('[AI OFFICE] action error', target.dataset.action, err);
    toast(err && err.message ? err.message : '작업 처리 중 오류가 발생했습니다.', 'err');
  }
});

document.addEventListener('input', (ev) => {
  const t = ev.target;
  if (!t || !t.dataset) return;
  if (t.dataset.input === 'command') {
    ui.commandText = t.value;
    return;
  }
  if (t.dataset.input === 'meeting-conclusion') {
    const ms = meetingState();
    ms.m.conclusion = t.value;
    return;
  }
  if (t.dataset.input === 'plan-title' && ui.plan) {
    ui.plan.title = t.value;
    return;
  }
  if (t.dataset.input === 'plan-goal' && ui.plan) {
    ui.plan.goal = t.value;
    return;
  }
  if (t.dataset.input === 'qa-note') {
    const task = taskById(state, t.dataset.task);
    if (task) {
      W.qaSetItem(task, t.dataset.key, (task.qa.checklist.find((c) => c.key === t.dataset.key) || {}).status || 'PENDING', t.value);
      save();
    }
    const row = t.closest('.check-row');
    if (row) row.dataset.note = t.value;
    return;
  }
  if (t.dataset.input === 'qa-persona-note') {
    const task = taskById(state, t.dataset.task);
    if (task) {
      const row = W.qaEnsure(task).personas.find((p) => p.key === t.dataset.key);
      W.qaPersonaSet(task, t.dataset.key, (row && row.status) || 'PENDING', t.value);
      save();
    }
    return;
  }
  if (t.dataset.input === 'doc-draft' && ui.doc) {
    ui.doc.draft = t.value;
    return;
  }
  if (t.dataset.input === 'wf-draft' && ui.wf) {
    ui.wf.draft = t.value;
    wfRefreshLive();
    return;
  }
  if (t.dataset.input === 'wf-ai-instruction' && ui.wf) {
    ui.wf.aiInstruction = t.value;
    return;
  }
  if (t.dataset.input === 'wf-new-branch' && ui.wf) {
    ui.wf.newBranch = t.value;
    ui.wf.auto.branch = false;
    return;
  }
  if (t.dataset.input === 'wf-message' && ui.wf) {
    ui.wf.message = t.value;
    ui.wf.auto.message = false;
    return;
  }
  if (t.dataset.input === 'wf-pr-title' && ui.wf) {
    ui.wf.prTitle = t.value;
    ui.wf.auto.title = false;
    return;
  }
  if (t.dataset.input === 'wf-pr-body' && ui.wf) {
    ui.wf.prBody = t.value;
    ui.wf.auto.body = false;
    return;
  }
  if (t.dataset.input === 'qa-verdict-note') {
    const task = taskById(state, t.dataset.task);
    if (task) {
      W.qaEnsure(task).verdictNote = t.value;
      save();
    }
  }
});

document.addEventListener('change', (ev) => {
  const t = ev.target;
  if (!t || !t.dataset) return;
  if (t.id === 'import-file' && t.files && t.files[0]) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const next = importState(String(reader.result));
        state = next;
        save();
        ui.plan = null;
        ui.gh = {};
        ui.doc = null;
        ui.wf = null;
        render();
        toast('백업을 가져왔습니다.');
      } catch (err) {
        toast(err.message || '가져오기 실패', 'err');
      }
    };
    reader.readAsText(t.files[0]);
    return;
  }
  if (t.dataset.change === 'plan-project' && ui.plan) {
    ui.plan.projectId = t.value;
    const p = projectById(state, t.value);
    ui.plan.projectName = p ? p.name : '';
    render();
    return;
  }
  if (t.dataset.change === 'plan-priority' && ui.plan) {
    ui.plan.priority = t.value;
    render();
    return;
  }
  if (t.dataset.cmpMember) {
    const task = taskById(state, t.dataset.task);
    const step = task && task.steps.find((s) => s.index === Number(t.dataset.step));
    if (!task || !step) return;
    const cands = LLM.parallelCandidates({ team: state.team, hasKey: LLM.getMemberKey });
    const cur = compareSelection(task, step, cands).slice();
    const id = t.dataset.member;
    const next = t.checked ? [...new Set([...cur, id])] : cur.filter((x) => x !== id);
    if (next.length > W.COMPARE_LIMITS.max) {
      t.checked = false;
      toast(`비교 모드는 한 번에 ${W.COMPARE_LIMITS.max}명까지입니다.`, 'warn');
      return;
    }
    ui.cmpSel[cmpSelKey(task, step)] = next;
    render();
    return;
  }
  if (t.dataset.parMember) {
    const task = taskById(state, t.dataset.task);
    const step = task && task.steps.find((s) => s.index === Number(t.dataset.step));
    if (!task || !step) return;
    const key = parSelKey(task, step);
    const cands = LLM.parallelCandidates({ team: state.team, hasKey: LLM.getMemberKey });
    const cur = parallelSelection(task, step, cands).slice();
    const id = t.dataset.member;
    const next = t.checked ? [...new Set([...cur, id])] : cur.filter((x) => x !== id);
    ui.parSel[key] = next;
    render();
    return;
  }
  if (t.dataset.change === 'step-assignee') {
    const task = taskById(state, t.dataset.task);
    const step = task && task.steps.find((s) => s.index === Number(t.dataset.step));
    const m = memberById(state, t.value);
    if (!task || !step || !m) return;
    const prevName = roleName(step.role);
    step.role = m.id;
    W.activityPush(state, {
      type: 'STEP_ASSIGNED',
      level: 'info',
      actor: m.id,
      taskId: task.id,
      message: `${step.index}단계 ${step.name} 담당 AI를 「${prevName}」 → 「${m.name}」로 바꿨습니다.`,
    });
    save();
    render();
    toast(`${step.index}단계 담당 AI → ${m.name}`);
    return;
  }
  if (t.dataset.change === 'review-ai-member') {
    const task = taskById(state, t.dataset.task);
    if (task) {
      ui.reviewSel[task.id] = t.value;
      render();
    }
    return;
  }
  if (t.dataset.change === 'qa-task') {
    ui.qaTaskId = t.value;
    state.ui.qaTaskId = t.value;
    save();
    render();
    return;
  }
  if (t.dataset.change === 'gh-project') {
    ui.ghProjectId = t.value;
    state.ui.ghProjectId = t.value;
    ui.doc = null;
    ui.wf = null;
    save();
    render();
    return;
  }
  if (t.dataset.change === 'wf-branch') {
    const wf = ui.wf;
    if (!wf) return;
    wf.branch = t.value;
    wf.dir = '';
    wf.dirTriedKey = '';
    wf.dirAt = 0;
    wf.entries = [];
    wf.dirError = '';
    wf.file = '';
    wf.original = '';
    wf.draft = '';
    wf.sha = '';
    wf.fileError = '';
    wf.result = null;
    wf.error = '';
    wf.ai = null;
    render();
    return;
  }
  if (t.dataset.change === 'wf-source') {
    if (ui.wf) ui.wf.source = t.value;
    return;
  }
  if (t.dataset.change === 'wf-task') {
    const wf = ui.wf;
    if (!wf) return;
    wf.fromTask = t.value || '';
    wf.fromStep = 0;
    render();
    return;
  }
  if (t.dataset.change === 'wf-ai-member') {
    const wf = ui.wf;
    if (!wf) return;
    wf.aiMember = t.value || '';
    render();
    return;
  }
  if (t.dataset.change === 'default-project') {
    state.settings.defaultProjectId = t.value;
    save();
    toast('기본 프로젝트를 변경했습니다.');
    return;
  }
  if (t.dataset.change === 'meeting-project') {
    const ms = meetingState();
    ms.m.projectId = t.value || 'ALL';
    ms.m.taskId = '';
    render();
    return;
  }
  if (t.dataset.change === 'meeting-task') {
    const ms = meetingState();
    ms.m.taskId = t.value || '';
    render();
    return;
  }
  if (t.dataset.change === 'meeting-conclusion') {
    const ms = meetingState();
    ms.m.conclusion = t.value;
    return;
  }
  if (t.dataset.change === 'lock-ttl') {
    const ms = Number(t.value) || 0;
    ui.lockTtl = ms || null;
    toast(ms ? `새로 걸 락의 만료 시간을 ${Math.round(ms / 60000)}분으로 지정했습니다.` : '락 TTL을 기본(2시간)으로 두었습니다.');
    return;
  }
  if (t.dataset.change === 'phase-select') {
    // select만 바뀌고 적용 전에는 상태를 바꾸지 않는다(옆 버튼으로 적용).
    return;
  }
});

document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') {
    closeModal();
    if (ui.drawerOpen) openDrawer(false);
  }
  if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') {
    const t = ev.target;
    if (t && t.id === 'command-input') {
      ev.preventDefault();
      actions['plan-task']();
    }
  }
  if (ev.key === 'Enter' && ev.target && ev.target.id === 'rev-input') {
    ev.preventDefault();
    const node = ev.target;
    const out = actions['rev-run'](node);
    if (out && typeof out.catch === 'function') {
      out.catch((err) => {
        console.error('[AI OFFICE] action error rev-run', err);
        toast(err && err.message ? err.message : '재실행 중 오류가 발생했습니다.', 'err');
      });
    }
  }
});

window.addEventListener('hashchange', () => {
  ui.plan = ui.plan; // keep draft across navigation
  render();
});

/* ── Boot ────────────────────────────────────────────────────────────────── */

function boot() {
  if (!location.hash) location.hash = '#/dashboard';
  // v1.9.0 (Phase 3 비차단 정리) — 승인 모달이 열린 채 새로고침되면 남는 stale PENDING 승인을 정리한다.
  const staleApprovals = W.cleanupStaleApprovals(state);
  if (staleApprovals.length) {
    save();
    setTimeout(() => toast(`승인 대기 ${staleApprovals.length}건을 새로고침으로 자동 거절 처리했습니다.`, 'warn'), 0);
  }
  applyTheme();
  render();
  testGitHub(false);
}

// Importing app.js twice (e.g. a module check with a different URL) must not boot twice.
if (!window.__AIOFFICE_BOOTED__) {
  window.__AIOFFICE_BOOTED__ = true;
  boot();

  // expose a tiny debug surface for automated verification (read-only helpers)
  window.AIOffice = {
    getState: () => state,
    route: currentRoute,
    card: (taskId, stepIndex) => {
      const t = taskById(state, taskId);
      const s = t && t.steps.find((x) => x.index === stepIndex);
      return t && s ? W.buildTaskCard(t, s, state) : '';
    },
    plan: (text) =>
      planTask(text, { projects: state.projects, team: state.team, tasks: state.tasks }),
    safeWebUrl,
    llm: LLM,
    apiRunning: () => (ui.apiRun ? { ...ui.apiRun } : null),
    workflowState: () => (ui.wf ? { ...ui.wf } : null),
    parallelRun: () => (ui.parRun ? { ...ui.parRun } : null),
    compareRun: () => (ui.cmpRun ? { ...ui.cmpRun } : null),
    idem: IDEM,
    localBridges: LOCAL_BRIDGES,
    revisionDraft: () => (ui.rev ? { ...ui.rev } : null),
    lastNotion: () => ui.lastNotion,
    bundleState: () => ({ out: ui.bundleOut, result: ui.bundleResult ? { ...ui.bundleResult } : null }),
    keyshare: KEYS,
    relay: RELAY,
    // v1.8.0 (Phase 3) — 12상태·락·승인·로그 내보내기 검증용 표면
    phases: TASK_PHASES,
    phaseOf: (taskId) => {
      const t = taskById(state, taskId);
      return t ? { phase: t.phase, derived: deriveTaskPhase(t), history: (t.phaseHistory || []).length } : null;
    },
    taskLog: (taskId) => {
      const t = taskById(state, taskId);
      return t ? W.taskLogMarkdown(t, state) : '';
    },
    lastTaskLog: () => ui.lastTaskLog,
    approvals: (taskId) => {
      const t = taskId ? taskById(state, taskId) : null;
      return W.approvalHistory(state, t, 50);
    },
    pendingApproval: () => (ui.pendingApproval ? { ...ui.pendingApproval } : null),
    locks: LOCKS,
    lockState: () => JSON.parse(JSON.stringify(state.locks || {})),
    workflow: W,
    setPhase: (taskId, phase) => {
      const t = taskById(state, taskId);
      if (!t) return { ok: false, reason: 'NO_TASK' };
      const out = W.setTaskPhase(t, phase, state, { source: 'DEBUG' });
      save();
      return out;
    },
    // v1.9.0 (Phase 1) — 6종 AI 상태·멤버 선택 필드 검증용 표면
    aiStatuses: AI_STATUS_LIST,
    memberStatus: (memberId) => {
      const m = memberById(state, memberId);
      return m ? memberStatusOf(m) : null;
    },
    memberStatuses: () => state.team.map((m) => ({ id: m.id, name: m.name, ...memberStatusOf(m) })),
    teamPresets: TEAM_PRESETS,
    memberFields: () => ({ permissions: MEMBER_PERMISSIONS, defaults: { ...DEFAULT_MEMBER_PERMISSIONS } }),
    // v1.9.0 (Phase 2 1단계) — AI 회의실 안건 초안 검증용 표면 (Notion API 실연동 없음)
    notion: NOTION,
    lastAgenda: () => ui.lastAgenda,
    meeting: () => (ui.meeting ? { ...ui.meeting } : null),
    cleanupStaleApprovals: () => W.cleanupStaleApprovals(state),
    // v1.11.0 (Phase 9·10·11) — 검수·예상 비용·오케스트레이션 검증용 표면
    review: REVIEW,
    cost: COST,
    orchestrator: ORCH,
    reviewOf: (taskId) => {
      const t = taskById(state, taskId);
      return t ? JSON.parse(JSON.stringify(REVIEW.reviewEnsure(t))) : null;
    },
    orchOf: (taskId) => {
      const t = taskById(state, taskId);
      return t ? orchStateFor(t) : null;
    },
    costOf: (taskId) => ({
      task: COST.costTotals(state, taskId ? { taskId } : {}),
      session: COST.costTotals(state, { since: ui.sessionStartedAt }),
      all: COST.costTotals(state),
      warnUsd: COST.budgetWarnUsd(state),
    }),
    version: '1.11.1',
  };
}

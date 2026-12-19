/**
 * AI OFFICE — 로컬 파일 락 (v1.8.0 · Phase 3)
 * -----------------------------------------------------------------------------
 * localStorage 기반 **단일 브라우저** 파일 락.
 *
 * - `state.locks` = { [projectId]: { [path]: { taskId, memberId, stepIndex, status:'LOCK',
 *     at, renewedAt, expiresAt, note, browser:'localStorage' } } }
 * - 같은 브라우저(localStorage)의 탭끼리만 유효하다. 다른 기기·팀원·서버와 공유되지 않는다.
 * - TTL(기본 2시간)이 지나면 `expireLocks`가 정리하고, 다른 작업이 쥔 락은
 *   강제 해제(`forceReleaseLock`)로만 풀 수 있다.
 * - 이 모듈은 state만 다루고 저장( saveState )은 호출한 쪽이 한다.
 */

import { uid, nowIso } from './data.js?v=1.10.0';

export const LOCK_TTL_MS = 2 * 60 * 60 * 1000; // 2시간
export const LOCK_TTL_OPTIONS = [
  { ms: 30 * 60 * 1000, label: '30분' },
  { ms: 60 * 60 * 1000, label: '1시간' },
  { ms: LOCK_TTL_MS, label: '2시간' },
  { ms: 4 * 60 * 60 * 1000, label: '4시간' },
  { ms: 8 * 60 * 60 * 1000, label: '8시간' },
];
export const LOCK_STATUS = 'LOCK';
export const LOCK_SCOPE_LABEL = '단일 브라우저 락';
export const LOCK_SCOPE_NOTE =
  'localStorage 기반 단일 브라우저 락입니다 — 이 브라우저의 탭끼리만 유효하고 다른 기기·팀원과는 공유되지 않습니다.';

/** 경로 정리: 앞의 `./`·`/`를 떼고 공백을 정리한다. */
export function normalizeLockPath(path) {
  return String(path === null || path === undefined ? '' : path)
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '');
}

/** state.locks 루트를 보장한다. */
export function locksRoot(state) {
  if (!state) return {};
  if (!state.locks || typeof state.locks !== 'object' || Array.isArray(state.locks)) state.locks = {};
  return state.locks;
}

function expiresMs(lock) {
  const t = Date.parse((lock && (lock.expiresAt || lock.at)) || '');
  return Number.isNaN(t) ? 0 : t;
}

/** 만료된 락을 정리하고, 정리한 락 목록을 돌려준다. */
export function expireLocks(state, now = Date.now()) {
  const root = locksRoot(state);
  const expired = [];
  for (const projectId of Object.keys(root)) {
    const map = root[projectId];
    if (!map || typeof map !== 'object' || Array.isArray(map)) {
      delete root[projectId];
      continue;
    }
    for (const path of Object.keys(map)) {
      const lock = map[path];
      if (!lock || !lock.taskId || !expiresMs(lock) || expiresMs(lock) <= now) {
        if (lock) expired.push({ projectId, path, ...lock });
        delete map[path];
      }
    }
    if (!Object.keys(map).length) delete root[projectId];
  }
  return expired;
}

/** 한 파일의 락(없거나 만료면 null). 만료된 항목은 정리한다. */
export function lockOf(state, projectId, path, now = Date.now()) {
  const pid = String(projectId || '').trim();
  const p = normalizeLockPath(path);
  if (!pid || !p) return null;
  const root = locksRoot(state);
  const map = root[pid];
  if (!map || !map[p]) return null;
  const lock = map[p];
  if (!lock.taskId || !expiresMs(lock) || expiresMs(lock) <= now) {
    delete map[p];
    if (!Object.keys(map).length) delete root[pid];
    return null;
  }
  return { projectId: pid, path: p, ...lock };
}

/** 한 프로젝트의 살아 있는 락 목록. */
export function locksFor(state, projectId, now = Date.now()) {
  expireLocks(state, now);
  const pid = String(projectId || '').trim();
  const map = locksRoot(state)[pid] || {};
  return Object.keys(map).map((path) => ({ projectId: pid, path, ...map[path] }));
}

/** 모든 프로젝트의 살아 있는 락 목록. */
export function allLocks(state, now = Date.now()) {
  expireLocks(state, now);
  const root = locksRoot(state);
  const out = [];
  for (const projectId of Object.keys(root)) {
    const map = root[projectId] || {};
    for (const path of Object.keys(map)) out.push({ projectId, path, ...map[path] });
  }
  return out;
}

/** 작업이 쥐고 있는 락 목록. */
export function locksHeldByTask(state, taskId, now = Date.now()) {
  return allLocks(state, now).filter((l) => l.taskId === taskId);
}

/** 다른 작업이 이 파일을 락 중인가. */
export function isLockedByOther(state, projectId, path, taskId, now = Date.now()) {
  const lock = lockOf(state, projectId, path, now);
  return Boolean(lock && lock.taskId !== taskId);
}

/** 락 획득. 같은 작업이면 TTL을 갱신(재획득)하고, 다른 작업이 쥐고 있으면 충돌을 돌려준다. */
export function acquireLock(
  state,
  { projectId, path, taskId, memberId = '', stepIndex = null, ttlMs = LOCK_TTL_MS, note = '' } = {},
  opts = {},
) {
  const pid = String(projectId || '').trim();
  const p = normalizeLockPath(path);
  if (!pid || !p || !taskId) {
    return { ok: false, reason: 'INVALID', message: '프로젝트·파일 경로·작업 ID가 필요합니다.' };
  }
  const now = Number.isFinite(opts.now) ? opts.now : Date.now();
  const existing = lockOf(state, pid, p, now);
  if (existing && existing.taskId !== taskId && !opts.force) {
    return {
      ok: false,
      reason: 'CONFLICT',
      conflict: existing,
      message: `${p} 은(는) 다른 작업 ${existing.taskId}이(가) 락 중입니다.`,
    };
  }
  const ttl = Math.max(1000, Number(ttlMs) || LOCK_TTL_MS);
  const same = Boolean(existing && existing.taskId === taskId);
  const lock = {
    taskId,
    memberId: memberId || (same ? existing.memberId : '') || '',
    stepIndex: stepIndex === null || stepIndex === undefined ? (same ? existing.stepIndex : null) : Number(stepIndex),
    status: LOCK_STATUS,
    at: same ? existing.at : new Date(now).toISOString(),
    renewedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + ttl).toISOString(),
    note: note || (same ? existing.note || '' : ''),
    browser: 'localStorage',
  };
  const root = locksRoot(state);
  root[pid] = root[pid] || {};
  root[pid][p] = lock;
  return { ok: true, lock: { projectId: pid, path: p, ...lock }, renewed: same };
}

/**
 * 작업의 scopeFiles(또는 지정 경로)에 락을 건다.
 * 다른 작업이 쥔 파일은 빼앗지 않고 conflicts로 돌려준다.
 */
export function acquireLocksForTask(state, task, opts = {}) {
  if (!task || !task.id) return { acquired: [], conflicts: [] };
  const paths = Array.isArray(opts.paths) ? opts.paths : task.scopeFiles || [];
  const memberId = opts.memberId || '';
  const stepIndex = opts.stepIndex === undefined ? null : opts.stepIndex;
  const ttlMs = opts.ttlMs || LOCK_TTL_MS;
  const acquired = [];
  const conflicts = [];
  for (const raw of paths) {
    const path = normalizeLockPath(raw);
    if (!path) continue;
    const out = acquireLock(state, {
      projectId: task.projectId,
      path,
      taskId: task.id,
      memberId,
      stepIndex,
      ttlMs,
    });
    if (out.ok) acquired.push(out.lock);
    else if (out.conflict) conflicts.push({ projectId: task.projectId, path, conflict: out.conflict });
  }
  return { acquired, conflicts };
}

/** 작업의 scopeFiles 중 다른 작업이 락을 쥔 파일 목록(경고 배지·착수 안내용). */
export function taskLockConflicts(state, task, now = Date.now()) {
  if (!task) return [];
  const out = [];
  const paths = Array.isArray(task.scopeFiles) ? task.scopeFiles : [];
  for (const raw of paths) {
    const path = normalizeLockPath(raw);
    if (!path) continue;
    const lock = lockOf(state, task.projectId, path, now);
    if (lock && lock.taskId !== task.id) out.push({ projectId: task.projectId, path, lock });
  }
  return out;
}

/** 락 해제 — 기본은 소유 작업만, force면 강제 해제. */
export function releaseLock(state, projectId, path, opts = {}) {
  const pid = String(projectId || '').trim();
  const p = normalizeLockPath(path);
  const root = locksRoot(state);
  const map = root[pid] || {};
  const lock = map[p];
  if (!lock) return { ok: false, reason: 'NONE' };
  if (!opts.force && opts.taskId && lock.taskId !== opts.taskId) {
    return { ok: false, reason: 'CONFLICT', conflict: { projectId: pid, path: p, ...lock } };
  }
  delete map[p];
  if (!Object.keys(map).length) delete root[pid];
  return { ok: true, released: { projectId: pid, path: p, ...lock } };
}

/** 강제 해제(다른 작업이 쥔 락도 푼다). */
export function forceReleaseLock(state, projectId, path) {
  return releaseLock(state, projectId, path, { force: true });
}

/**
 * 작업(또는 특정 단계)이 쥔 락을 모두 해제한다.
 * 단계 COMPLETED·FAILED·SKIPPED, 작업 삭제 시 호출한다.
 */
export function releaseLocksForTask(state, taskId, opts = {}) {
  if (!taskId) return [];
  const root = locksRoot(state);
  const released = [];
  const onlyStep = opts.stepIndex === undefined || opts.stepIndex === null ? null : Number(opts.stepIndex);
  for (const projectId of Object.keys(root)) {
    const map = root[projectId] || {};
    for (const path of Object.keys(map)) {
      const lock = map[path];
      if (!lock || lock.taskId !== taskId) continue;
      if (onlyStep !== null && lock.stepIndex !== null && lock.stepIndex !== onlyStep) continue;
      released.push({ projectId, path, ...lock });
      delete map[path];
    }
    if (!Object.keys(map).length) delete root[projectId];
  }
  return released;
}

/** TTL 갱신(같은 작업만). */
export function renewLock(state, projectId, path, taskId, ttlMs = LOCK_TTL_MS, now = Date.now()) {
  const lock = lockOf(state, projectId, path, now);
  if (!lock) return { ok: false, reason: 'NONE' };
  if (lock.taskId !== taskId) return { ok: false, reason: 'CONFLICT', conflict: lock };
  const root = locksRoot(state);
  const p = normalizeLockPath(path);
  root[projectId][p] = {
    ...root[projectId][p],
    renewedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + Math.max(1000, Number(ttlMs) || LOCK_TTL_MS)).toISOString(),
  };
  return { ok: true, lock: { projectId, path: p, ...root[projectId][p] } };
}

export function lockRemainingMs(lock, now = Date.now()) {
  if (!lock) return 0;
  const left = expiresMs(lock) - now;
  return left > 0 ? left : 0;
}

/** 남은 시간 사람이 읽는 문구. */
export function formatLockRemaining(lock, now = Date.now()) {
  const ms = lockRemainingMs(lock, now);
  if (ms <= 0) return '만료됨';
  const min = Math.round(ms / 60000);
  if (min < 1) return '1분 미만';
  if (min < 60) return `${min}분`;
  const hr = Math.floor(min / 60);
  const rest = min % 60;
  return rest ? `${hr}시간 ${rest}분` : `${hr}시간`;
}

/** 락 현황 요약. */
export function lockSummary(state, now = Date.now()) {
  const locks = allLocks(state, now);
  const byProject = {};
  locks.forEach((l) => {
    byProject[l.projectId] = (byProject[l.projectId] || 0) + 1;
  });
  return { total: locks.length, byProject, locks };
}

/** 락 전체 삭제(작업과 무관하게 초기화할 때). */
export function clearLocks(state) {
  if (state) state.locks = {};
}

/** 새 락 id가 필요할 때(로그·표시용). */
export function newLockId() {
  return uid('lock');
}

/** 락 시각 표시용 ISO(참고). */
export function lockTimestamp() {
  return nowIso();
}

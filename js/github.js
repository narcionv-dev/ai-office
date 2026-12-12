/**
 * AI OFFICE — GitHub
 * -----------------------------------------------------------------------------
 * Real GitHub REST API v3 (https://api.github.com).
 *   · public read: no token needed
 *   · private / write: optional PAT, kept ONLY in sessionStorage (cleared on tab close)
 * No token is hardcoded anywhere. No fake endpoints.
 */

import { GH_API_BASE, GH_TOKEN_KEY } from './data.js?v=1.1.0b';

export class GitHubError extends Error {
  constructor(message, { status = 0, url = '', hint = '' } = {}) {
    super(message);
    this.name = 'GitHubError';
    this.status = status;
    this.url = url;
    this.hint = hint;
  }
}

/* ── Token (session only) ─────────────────────────────────────────────────── */

export function getToken() {
  try {
    return sessionStorage.getItem(GH_TOKEN_KEY) || '';
  } catch (err) {
    return '';
  }
}

export function setToken(token) {
  const t = String(token || '').trim();
  try {
    if (t) sessionStorage.setItem(GH_TOKEN_KEY, t);
    else sessionStorage.removeItem(GH_TOKEN_KEY);
  } catch (err) {
    throw new Error('sessionStorage를 사용할 수 없습니다(브라우저 설정 확인).');
  }
  return Boolean(t);
}

export function hasToken() {
  return Boolean(getToken());
}

export function tokenPreview() {
  const t = getToken();
  if (!t) return '';
  return `${t.slice(0, 4)}…${t.slice(-4)} (sessionStorage)`;
}

/* ── Core fetch ──────────────────────────────────────────────────────────── */

async function ghFetch(path, { method = 'GET', body = null, raw = false, signal } = {}) {
  const url = path.startsWith('http') ? path : `${GH_API_BASE}${path}`;
  const headers = {
    Accept: raw ? 'application/vnd.github.raw' : 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';

  let res;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (err) {
    throw new GitHubError('GitHub API에 연결하지 못했습니다(네트워크 또는 차단).', {
      url,
      hint: '오프라인이거나 방화벽이 api.github.com을 막고 있을 수 있습니다.',
    });
  }

  if (!res.ok) {
    let detail = '';
    try {
      const data = await res.json();
      detail = data && data.message ? data.message : '';
    } catch (err) {
      /* ignore */
    }
    const remaining = res.headers.get('x-ratelimit-remaining');
    const reset = res.headers.get('x-ratelimit-reset');
    let hint = '';
    if (res.status === 403 && remaining === '0') {
      const when = reset ? new Date(Number(reset) * 1000).toLocaleTimeString('ko-KR') : '잠시 후';
      hint = `비인증 요청 한도(시간당 60회)를 모두 썼습니다. ${when} 이후 다시 시도하거나 Settings에 PAT를 넣으세요.`;
    } else if (res.status === 401) {
      hint = 'PAT가 만료되었거나 권한이 없습니다. Settings에서 다시 넣어 주세요.';
    } else if (res.status === 404) {
      hint = '저장소가 없거나 비공개입니다. 비공개 저장소는 PAT가 필요합니다.';
    }
    throw new GitHubError(`GitHub API ${res.status}${detail ? ` — ${detail}` : ''}`, {
      status: res.status,
      url,
      hint,
    });
  }

  return raw ? res.text() : res.json();
}

export { ghFetch };

/* ── Reads ───────────────────────────────────────────────────────────────── */

export async function rateLimit() {
  const data = await ghFetch('/rate_limit');
  const core = (data && data.resources && data.resources.core) || {};
  return { limit: core.limit, remaining: core.remaining, reset: core.reset };
}

export async function repoInfo(owner, repo) {
  const d = await ghFetch(`/repos/${owner}/${repo}`);
  return {
    fullName: d.full_name,
    description: d.description,
    defaultBranch: d.default_branch,
    language: d.language,
    stars: d.stargazers_count,
    forks: d.forks_count,
    openIssues: d.open_issues_count,
    pushedAt: d.pushed_at,
    updatedAt: d.updated_at,
    private: d.private,
    htmlUrl: d.html_url,
    homepage: d.homepage,
    size: d.size,
    topics: d.topics || [],
  };
}

export async function branches(owner, repo, perPage = 20) {
  const d = await ghFetch(`/repos/${owner}/${repo}/branches?per_page=${perPage}`);
  return (Array.isArray(d) ? d : []).map((b) => ({
    name: b.name,
    sha: b.commit && b.commit.sha ? b.commit.sha.slice(0, 7) : '',
  }));
}

export async function commits(owner, repo, perPage = 12) {
  const d = await ghFetch(`/repos/${owner}/${repo}/commits?per_page=${perPage}`);
  return (Array.isArray(d) ? d : []).map((c) => ({
    sha: c.sha,
    short: c.sha.slice(0, 7),
    message: (c.commit && c.commit.message ? c.commit.message : '').split('\n')[0],
    author: (c.commit && c.commit.author && (c.commit.author.name || c.author?.login)) || 'unknown',
    date: c.commit && c.commit.author ? c.commit.author.date : '',
    url: c.html_url,
  }));
}

export async function issues(owner, repo, perPage = 15) {
  const d = await ghFetch(`/repos/${owner}/${repo}/issues?state=all&per_page=${perPage}`);
  return (Array.isArray(d) ? d : [])
    .filter((i) => !i.pull_request)
    .map((i) => ({
      number: i.number,
      title: i.title,
      state: i.state,
      user: i.user ? i.user.login : '',
      comments: i.comments,
      createdAt: i.created_at,
      url: i.html_url,
      labels: (i.labels || []).map((l) => (typeof l === 'string' ? l : l.name)),
    }));
}

export async function pulls(owner, repo, perPage = 15) {
  const d = await ghFetch(`/repos/${owner}/${repo}/pulls?state=all&per_page=${perPage}`);
  return (Array.isArray(d) ? d : []).map((p) => ({
    number: p.number,
    title: p.title,
    state: p.state,
    draft: p.draft,
    user: p.user ? p.user.login : '',
    mergedAt: p.merged_at,
    createdAt: p.created_at,
    head: p.head ? p.head.ref : '',
    base: p.base ? p.base.ref : '',
    url: p.html_url,
  }));
}

export async function releases(owner, repo, perPage = 8) {
  try {
    const d = await ghFetch(`/repos/${owner}/${repo}/releases?per_page=${perPage}`);
    return (Array.isArray(d) ? d : []).map((r) => ({
      tag: r.tag_name,
      name: r.name,
      publishedAt: r.published_at,
      prerelease: r.prerelease,
      url: r.html_url,
    }));
  } catch (err) {
    if (err instanceof GitHubError && err.status === 404) return [];
    throw err;
  }
}

export async function actionsRuns(owner, repo, perPage = 8) {
  try {
    const d = await ghFetch(`/repos/${owner}/${repo}/actions/runs?per_page=${perPage}`);
    return ((d && d.workflow_runs) || []).map((r) => ({
      id: r.id,
      name: r.name,
      status: r.status,
      conclusion: r.conclusion,
      branch: r.head_branch,
      event: r.event,
      createdAt: r.created_at,
      url: r.html_url,
    }));
  } catch (err) {
    if (err instanceof GitHubError && (err.status === 404 || err.status === 403)) return [];
    throw err;
  }
}

/** List files in a repository directory (default AI/). */
export async function listDir(owner, repo, dir = 'AI', ref = '') {
  const q = ref ? `?ref=${encodeURIComponent(ref)}` : '';
  try {
    const d = await ghFetch(`/repos/${owner}/${repo}/contents/${dir}${q}`);
    if (!Array.isArray(d)) return [];
    return d.map((f) => ({ name: f.name, path: f.path, size: f.size, type: f.type, sha: f.sha }));
  } catch (err) {
    if (err instanceof GitHubError && err.status === 404) return [];
    throw err;
  }
}

/** Read one file as text (contents API raw media type, works for public + token). */
export async function readFile(owner, repo, path, ref = '') {
  const q = ref ? `?ref=${encodeURIComponent(ref)}` : '';
  const content = await ghFetch(`/repos/${owner}/${repo}/contents/${path}${q}`, { raw: true });
  let sha = '';
  try {
    const meta = await ghFetch(`/repos/${owner}/${repo}/contents/${path}${q}`, { method: 'GET' });
    sha = meta && meta.sha ? meta.sha : '';
  } catch (err) {
    /* sha is optional */
  }
  return { content, sha };
}

/* ── Writes (require PAT) ────────────────────────────────────────────────── */

function assertToken() {
  if (!hasToken()) {
    throw new GitHubError('쓰기 작업에는 PAT가 필요합니다.', {
      hint: 'Settings → GitHub 연결에서 PAT를 넣으면 sessionStorage에만 보관됩니다(탭을 닫으면 사라짐).',
    });
  }
}

function toBase64Utf8(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  bytes.forEach((b) => {
    bin += String.fromCharCode(b);
  });
  return btoa(bin);
}

/** Create or update a file (docs sync). Requires PAT with contents:write. */
export async function putFile(owner, repo, path, content, message, sha) {
  assertToken();
  const body = {
    message: message || `docs: update ${path}`,
    content: toBase64Utf8(content),
  };
  if (sha) body.sha = sha;
  const d = await ghFetch(`/repos/${owner}/${repo}/contents/${path}`, { method: 'PUT', body });
  return {
    path: d.content ? d.content.path : path,
    sha: d.content ? d.content.sha : '',
    commit: d.commit ? d.commit.sha : '',
    url: d.commit ? d.commit.html_url : '',
  };
}

/** Open an issue. Requires PAT with issues:write. */
export async function createIssue(owner, repo, { title, body, labels }) {
  assertToken();
  const d = await ghFetch(`/repos/${owner}/${repo}/issues`, {
    method: 'POST',
    body: { title, body, labels: labels || [] },
  });
  return { number: d.number, url: d.html_url, title: d.title };
}

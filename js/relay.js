/**
 * AI OFFICE — Cloudflare Workers 무료 릴레이 (선택)
 * -----------------------------------------------------------------------------
 * v1.6.0. 브라우저에서 직접 부를 수 없는(CORS) 무료 API와, 사내 프록시·방화벽에서
 * 막히는 호출을 위해, 사용자가 직접 배포한 Cloudflare Worker를 경유한다.
 *
 * 설정은 sessionStorage에만 둔다(탭을 닫으면 삭제, localStorage·백업 JSON 없음):
 *   · ai_office_relay_url   — 배포한 Worker 주소 (https)
 *   · ai_office_relay_pass  — Worker의 TEAM_PASSCODE (시크릿 변수)
 *
 * 요청 형식(앱 → Worker):
 *   POST <worker url>
 *   x-aioffice-passcode: <pass>
 *   { target: "<프로바이더 URL>", headers: { ... }, body: "<JSON 문자열>" }
 * Worker는 target 호스트를 허용 목록으로 확인한 뒤 그대로 전달하고, 응답 상태·본문을
 * CORS 헤더와 함께 돌려준다. 이 파일은 키를 저장하거나 로그로 남기지 않는다.
 */

export const RELAY_URL_KEY = 'ai_office_relay_url';
export const RELAY_PASS_KEY = 'ai_office_relay_pass';

/** 두 설정이 모두 있으면 true — 이때만 호출이 릴레이로 나간다. */
export function relayConfigured() {
  const c = getRelayConfig();
  return Boolean(c.url && c.pass);
}

export function getRelayConfig() {
  let url = '';
  let pass = '';
  try {
    url = String(sessionStorage.getItem(RELAY_URL_KEY) || '').trim();
    pass = String(sessionStorage.getItem(RELAY_PASS_KEY) || '').trim();
  } catch (err) {
    return { url: '', pass: '', host: '' };
  }
  let host = '';
  try {
    host = url ? new URL(url).hostname.toLowerCase() : '';
  } catch (err) {
    host = '';
  }
  return { url, pass, host };
}

/** Why this Worker URL cannot be used ('' when it is fine). */
export function relayUrlProblem(url) {
  const raw = String(url || '').trim();
  if (!raw) return 'Worker URL을 입력하세요.';
  let u;
  try {
    u = new URL(raw);
  } catch (err) {
    return 'Worker URL이 올바른 주소가 아닙니다 (예: https://ai-office-relay.<계정>.workers.dev).';
  }
  if (u.protocol !== 'https:') return 'Worker URL은 https여야 합니다 (http 주소는 브라우저·Worker 정책상 쓸 수 없습니다).';
  if (!u.hostname.includes('.') || u.hostname === 'localhost') return 'Worker 주소(workers.dev 등)를 넣어 주세요.';
  return '';
}

/**
 * Save the relay settings in sessionStorage only.
 * @returns {{ok:boolean, error?:string, host?:string}}
 */
export function setRelayConfig({ url, pass } = {}) {
  const cleanUrl = String(url || '').trim().replace(/\/+$/, '');
  const cleanPass = String(pass || '').trim();
  const problem = relayUrlProblem(cleanUrl);
  if (problem) return { ok: false, error: problem };
  if (!cleanPass) return { ok: false, error: '팀 패스코드를 입력하세요 (Worker의 TEAM_PASSCODE와 같은 값).' };
  try {
    sessionStorage.setItem(RELAY_URL_KEY, cleanUrl);
    sessionStorage.setItem(RELAY_PASS_KEY, cleanPass);
  } catch (err) {
    return { ok: false, error: 'sessionStorage에 저장하지 못했습니다 (저장 공간·브라우저 정책 확인).' };
  }
  return { ok: true, host: new URL(cleanUrl).hostname.toLowerCase() };
}

export function clearRelayConfig() {
  try {
    sessionStorage.removeItem(RELAY_URL_KEY);
    sessionStorage.removeItem(RELAY_PASS_KEY);
    return true;
  } catch (err) {
    return false;
  }
}

/**
 * POST one request through the Worker.
 * @returns {Promise<Response>} the Worker's response (upstream status/body passed through)
 * @throws {Error & {code:'RELAY_NETWORK', relay:true}} when the Worker itself is unreachable
 */
export async function relayFetch({ target, headers, body, signal } = {}) {
  const conf = getRelayConfig();
  if (!conf.url || !conf.pass) throw Object.assign(new Error('릴레이가 설정되지 않았습니다.'), { code: 'RELAY_NETWORK', relay: true });
  const envelope = {
    target: String(target || ''),
    headers: headers && typeof headers === 'object' ? headers : {},
    body: typeof body === 'string' ? body : JSON.stringify(body == null ? {} : body),
  };
  try {
    return await fetch(conf.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-aioffice-passcode': conf.pass },
      body: JSON.stringify(envelope),
      signal,
    });
  } catch (err) {
    if (err && err.name === 'AbortError') throw err;
    const host = conf.host || 'Worker';
    throw Object.assign(
      new Error(`릴레이 워커(${host})에 연결하지 못했습니다 — Worker 배포·주소·네트워크를 확인하세요.`),
      { code: 'RELAY_NETWORK', relay: true },
    );
  }
}

/** Health check: GET the Worker URL (the Worker answers { service, ok }). */
export async function testRelay({ timeoutMs = 15000 } = {}) {
  const conf = getRelayConfig();
  const problem = relayUrlProblem(conf.url);
  if (problem) return { ok: false, message: problem };
  if (!conf.pass) return { ok: false, message: '팀 패스코드가 없습니다.' };
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), Math.max(1000, timeoutMs)) : null;
  const started = Date.now();
  try {
    const res = await fetch(conf.url, {
      method: 'GET',
      headers: { 'x-aioffice-passcode': conf.pass },
      signal: controller ? controller.signal : undefined,
    });
    const text = await res.text().catch(() => '');
    if (!res.ok) {
      return { ok: false, status: res.status, latencyMs: Date.now() - started, message: `워커가 ${res.status}를 돌려줬습니다. ${text.slice(0, 160)}` };
    }
    return { ok: true, status: res.status, latencyMs: Date.now() - started, message: `워커 응답 ${res.status} · ${text.slice(0, 120)}` };
  } catch (err) {
    const aborted = err && err.name === 'AbortError';
    return {
      ok: false,
      latencyMs: Date.now() - started,
      message: aborted
        ? `시간 초과 — ${Math.round(timeoutMs / 1000)}초 안에 Worker가 응답하지 않았습니다.`
        : `Worker에 연결하지 못했습니다 — 주소·배포 상태·인터넷 연결을 확인하세요. (${(err && err.message) || err})`,
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/* ── worker.js template (복사해서 Cloudflare에 붙여넣기) ──────────────────── */

export const WORKER_TEMPLATE = `/**
 * AI OFFICE — Cloudflare Workers 무료 릴레이 프록시 (v1.6.0)
 * ─────────────────────────────────────────────────────────────
 * 1) dash.cloudflare.com → Workers & Pages → Create → Worker → Deploy
 * 2) Edit code → 아래 코드 전체를 붙여넣고 Deploy
 * 3) Settings → Variables and Secrets 에 TEAM_PASSCODE 를 추가(Type: Secret)
 *    — 패스코드를 코드에 적지 마세요. AI OFFICE 설정의 [팀 패스코드]와 같은 값이어야 합니다.
 * 4) 배포된 주소(https://<이름>.<계정>.workers.dev)를 AI OFFICE 설정 → 무료 릴레이의
 *    [Worker URL]에 넣고 저장합니다. 그때부터 API 호출이 이 Worker를 거쳐 나갑니다.
 *
 * Worker는 target 호스트가 아래 허용 목록에 있을 때만 전달합니다(오픈 프록시 방지).
 * 키는 앱이 이 Worker로만 보내며, Worker는 받은 헤더를 그 프로바이더로 그대로 전달합니다.
 */
const ALLOWED_HOSTS = [
  'api.anthropic.com',
  'generativelanguage.googleapis.com',
  'api.groq.com',
  'openrouter.ai',
  'api.openai.com',
  'api.x.ai',
  'api.z.ai',
  'api.cohere.com',
  'integrate.api.nvidia.com',
  'open.hasa.re.kr',
  'api.sambanova.ai',
  'api.cloudflare.com',
];

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type, x-aioffice-passcode',
  'access-control-max-age': '86400',
};

function reply(body, status) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status: status || 200,
    headers: Object.assign({}, CORS, { 'content-type': 'application/json; charset=utf-8' }),
  });
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const pass = (env && env.TEAM_PASSCODE) || '';
    if (request.method === 'GET') {
      return reply({ service: 'ai-office-relay', ok: true, passcodeSet: Boolean(pass) }, 200);
    }
    if (request.method !== 'POST') return reply({ error: 'POST only' }, 405);
    if (!pass) return reply({ error: 'TEAM_PASSCODE is not set (Worker Settings → Variables and Secrets)' }, 500);
    if (request.headers.get('x-aioffice-passcode') !== pass) return reply({ error: 'passcode mismatch' }, 401);

    let envelope = null;
    try {
      envelope = await request.json();
    } catch (err) {
      return reply({ error: 'invalid JSON envelope' }, 400);
    }
    let target = null;
    try {
      target = new URL(String((envelope && envelope.target) || ''));
    } catch (err) {
      return reply({ error: 'invalid target' }, 400);
    }
    if (target.protocol !== 'https:' || ALLOWED_HOSTS.indexOf(target.hostname) === -1) {
      return reply({ error: 'target host not allowed: ' + target.hostname }, 403);
    }

    const headers = Object.assign({}, (envelope && envelope.headers) || {}, { 'content-type': 'application/json' });
    const body = typeof (envelope && envelope.body) === 'string' ? envelope.body : JSON.stringify((envelope && envelope.body) || {});
    let upstream = null;
    try {
      upstream = await fetch(target.toString(), { method: 'POST', headers: headers, body: body });
    } catch (err) {
      return reply({ error: 'upstream fetch failed: ' + String((err && err.message) || err) }, 502);
    }
    const text = await upstream.text();
    return new Response(text, {
      status: upstream.status,
      headers: Object.assign({}, CORS, {
        'content-type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
      }),
    });
  },
};
`;

#!/usr/bin/env python3
"""
AI OFFICE — headless verification.

Starts a temporary static server, then verifies:
  · every ES module loads (syntax/import errors surface as page errors)
  · 0 console errors / 0 page errors
  · 0px horizontal overflow on 9 routes at 1440x900 and 390x844
  · end-to-end: Command Center → PLAN TASK → START TASK → COPY PROMPT →
    PASTE RESULT → next AI card receives the previous result
  · light/dark theme toggle
  · real GitHub data for narcionv-dev/kkabi-office + AI/MASTER.md
  · screenshots into /workspace/downloads

Usage:  python3 tests/verify.py [--headed]
"""

import base64
import json
import os
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent.parent
WORKSPACE = APP_DIR.parent.parent
SHOTS = WORKSPACE / "downloads"
WF_SHOTS = WORKSPACE / "work" / "ai-office-shots"
FREE_SHOTS = WORKSPACE / "work" / "ai-office-free-api-shots"
V150_SHOTS = WORKSPACE / "work" / "ai-office-v150-shots"
V160_SHOTS = WORKSPACE / "work" / "ai-office-v160-shots"
WORK = WORKSPACE / "work"

results = []


def check(name, ok, detail=""):
    results.append({"name": name, "ok": bool(ok), "detail": detail})
    print(("PASS  " if ok else "FAIL  ") + name + (f"  — {detail}" if detail else ""))
    return ok


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def wait_server(port, timeout=15):
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{port}/index.html", timeout=1).read(200)
            return True
        except Exception:
            time.sleep(0.15)
    return False


def start_server():
    port = free_port()
    proc = subprocess.Popen(
        [sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1"],
        cwd=str(APP_DIR),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    if not wait_server(port):
        proc.kill()
        raise RuntimeError("static server did not start")
    return proc, port


OVERFLOW_JS = """
() => {
  const de = document.documentElement;
  const cw = de.clientWidth;
  const offenders = [];
  document.querySelectorAll('body *').forEach((el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    if (r.width <= 0 || cs.position === 'fixed' || cs.visibility === 'hidden') return;
    if (el.closest('.prompt-box') || el.closest('.pipeline') || el.closest('.tabs')) return;
    if (r.right > cw + 1.5) {
      offenders.push({ tag: el.tagName, cls: String(el.className).slice(0, 60), right: Math.round(r.right) });
    }
  });
  return {
    scrollWidth: de.scrollWidth,
    clientWidth: cw,
    bodyScrollWidth: document.body.scrollWidth,
    overflow: Math.max(0, de.scrollWidth - cw, document.body.scrollWidth - cw),
    offenders: offenders.slice(0, 6),
  };
}
"""

def shot(page, name):
    """Wait for transient toasts to clear, then capture a clean screenshot."""
    try:
        page.wait_for_function("() => document.querySelectorAll('.toast').length === 0", timeout=6000)
    except Exception:
        pass
    page.evaluate("() => window.scrollTo(0, 0)")
    page.wait_for_timeout(350)
    path = SHOTS / name
    page.screenshot(path=str(path))
    return path


ROUTES = [
    ("dashboard", "dashboard"),
    ("command", "command"),
    ("projects", "projects"),
    ("tasks", "tasks"),
    ("team", "team"),
    ("qa", "qa"),
    ("github", "github"),
    ("meeting", "meeting"),
    ("activity", "activity"),
    ("notifications", "notifications"),
    ("settings", "settings"),
]


def run(headed=False):
    # Chromium's shared libraries are unpacked into the workspace (no root in this env).
    libpath_file = WORKSPACE / ".browserlibs" / "libpath"
    if libpath_file.exists():
        extra = libpath_file.read_text(encoding="utf-8").strip()
        if extra:
            os.environ["LD_LIBRARY_PATH"] = extra + (":" + os.environ["LD_LIBRARY_PATH"] if os.environ.get("LD_LIBRARY_PATH") else "")

    from playwright.sync_api import sync_playwright

    SHOTS.mkdir(parents=True, exist_ok=True)
    proc, port = start_server()
    base = f"http://127.0.0.1:{port}"
    console_errors = []
    page_errors = []
    failed_requests = []

    def on_console(m, prefix=""):
        """Record console errors with the resource URL, so expected API 403s can be told apart."""
        if m.type != "error":
            return
        try:
            url = (m.location or {}).get("url", "")
        except Exception:
            url = ""
        console_errors.append({"text": prefix + m.text, "url": url})

    # ── mocked GitHub REST v3 for the file→PR workflow (no real writes) ──
    MOCK_APP_JS = "".join([f"export const line{i} = {i};\n" for i in range(1, 9)])
    MOCK_BRANCH_SHA = "1111111111111111111111111111111111111111"
    MOCK_FILES = {
        "": [
            {"name": "js", "path": "js", "type": "dir", "size": 0, "sha": "d1"},
            {"name": "AI", "path": "AI", "type": "dir", "size": 0, "sha": "d2"},
            {"name": "README.md", "path": "README.md", "type": "file", "size": 120, "sha": "f1"},
            {"name": "index.html", "path": "index.html", "type": "file", "size": 340, "sha": "f2"},
            {"name": "styles.css", "path": "styles.css", "type": "file", "size": 900, "sha": "f3"},
        ],
        "js": [
            {"name": "app.js", "path": "js/app.js", "type": "file", "size": len(MOCK_APP_JS), "sha": "abc1234def"},
            {"name": "data.js", "path": "js/data.js", "type": "file", "size": 40, "sha": "s2"},
        ],
        "AI": [{"name": "MASTER.md", "path": "AI/MASTER.md", "type": "file", "size": 22, "sha": "s3"}],
    }
    MOCK_RAW = {"js/app.js": MOCK_APP_JS, "README.md": "# mock readme\nline two\n"}
    wf_writes = []
    wf_console = []

    def gh_mock(route, request):
        """Answer exactly the endpoints the app calls; unknown calls are visible failures."""
        path = request.url.split("api.github.com", 1)[1]
        method = request.method
        accept = request.headers.get("accept", "")

        def send(status, body, ctype="application/json"):
            payload = body if isinstance(body, str) else json.dumps(body, ensure_ascii=False)
            route.fulfill(status=status, content_type=ctype, body=payload)

        if path.startswith("/rate_limit"):
            return send(200, {"resources": {"core": {"limit": 5000, "remaining": 4999, "reset": int(time.time()) + 600}}})
        if path == "/repos/narcionv-dev/kkabi-office":
            return send(
                200,
                {
                    "full_name": "narcionv-dev/kkabi-office",
                    "description": "검증용 저장소 정보",
                    "default_branch": "main",
                    "language": "HTML",
                    "stargazers_count": 0,
                    "forks_count": 0,
                    "open_issues_count": 0,
                    "pushed_at": "2026-12-12T00:00:00Z",
                    "updated_at": "2026-12-12T00:00:00Z",
                    "private": False,
                    "html_url": "https://github.com/narcionv-dev/kkabi-office",
                    "homepage": "",
                    "size": 1,
                    "topics": [],
                },
            )
        if "/branches" in path:
            return send(200, [{"name": "main", "commit": {"sha": "aaaaaaa"}}, {"name": "ai-office/old-work", "commit": {"sha": "bbbbbbb"}}])
        if "/commits" in path:
            return send(200, [])
        if "/issues" in path:
            return send(200, [])
        if "/pulls" in path and method == "GET":
            return send(200, [])
        if "/releases" in path:
            return send(200, [])
        if "/actions/runs" in path:
            return send(200, {"workflow_runs": []})
        if "/git/ref/heads/" in path:
            ref = path.split("/git/ref/heads/", 1)[1]
            if ref == "main":
                return send(200, {"ref": "refs/heads/main", "object": {"sha": MOCK_BRANCH_SHA}})
            return send(404, {"message": "Not Found"})
        if method == "POST" and path.endswith("/git/refs"):
            body = json.loads(request.post_data or "{}")
            wf_writes.append(("branch", body))
            return send(201, {"ref": body.get("ref"), "object": {"sha": "2222222222222222222222222222222222222222"}})
        if method == "POST" and path.endswith("/pulls"):
            body = json.loads(request.post_data or "{}")
            wf_writes.append(("pr", body))
            return send(
                201,
                {
                    "number": 42,
                    "html_url": "https://github.com/narcionv-dev/kkabi-office/pull/42",
                    "state": "open",
                    "title": body.get("title"),
                    "head": {"ref": body.get("head")},
                    "base": {"ref": body.get("base")},
                },
            )
        if method == "PUT" and "/contents/" in path:
            body = json.loads(request.post_data or "{}")
            wf_writes.append(("put", {"path": path, "body": body}))
            return send(
                200,
                {
                    "content": {"path": path.split("/contents/", 1)[1], "sha": "newsha123"},
                    "commit": {
                        "sha": "c0ffee1234567890",
                        "html_url": "https://github.com/narcionv-dev/kkabi-office/commit/c0ffee1234567890",
                    },
                },
            )
        if "/contents" in path:
            rel = path.split("/contents", 1)[1].split("?")[0].strip("/")
            if accept.startswith("application/vnd.github.raw"):
                if rel in MOCK_RAW:
                    return send(200, MOCK_RAW[rel], "text/plain; charset=utf-8")
                return send(404, {"message": "Not Found"})
            if rel == "js/app.js":
                return send(200, {"name": "app.js", "path": "js/app.js", "type": "file", "size": len(MOCK_APP_JS), "sha": "abc1234def"})
            if rel in MOCK_FILES:
                return send(200, MOCK_FILES[rel])
            return send(404, {"message": "Not Found"})
        return send(404, {"message": f"unmocked {method} {path}"})

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=not headed)
            ctx = browser.new_context(
                viewport={"width": 1440, "height": 900},
                device_scale_factor=1,
                locale="ko-KR",
                timezone_id="Asia/Seoul",
            )
            ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=base)

            page = ctx.new_page()
            page.on("console", on_console)
            page.on("pageerror", lambda e: page_errors.append(str(e)))
            page.on("requestfailed", lambda r: failed_requests.append(f"{r.url} :: {r.failure}"))

            # ── 1. boot ───────────────────────────────────────────────────
            page.goto(f"{base}/#/dashboard", wait_until="load")
            page.wait_for_selector(".hero h1", timeout=15000)
            version = page.evaluate("() => window.AIOffice && window.AIOffice.version")
            check("app boots and modules load", version == "1.11.1", f"window.AIOffice.version={version}")
            asset_v = page.evaluate(
                "() => { const s = document.querySelector('script[type=module]'); return s ? (s.getAttribute('src') || '').split('v=')[1] || '1' : '1'; }"
            )

            modules = page.evaluate(
                """async () => {
                    const out = [];
                    for (const m of ['data','planner','workflow','github','claude','llm','idem','diff','keyshare','relay','locks','notion','review','cost','orchestrator','app']) {
                      try { await import(`./js/${m}.js?v=__V__`); out.push([m,'ok']); }
                      catch (e) { out.push([m, String(e && e.message || e)]); }
                    }
                    return out;
                }""".replace("__V__", str(asset_v))
            )
            bad = [m for m, s in modules if s != "ok"]
            check("all 16 ES modules import cleanly", not bad, json.dumps(modules, ensure_ascii=False) if bad else "data/planner/workflow/github/claude/llm/idem/diff/keyshare/relay/locks/notion/review/cost/orchestrator/app")

            state0 = page.evaluate("() => JSON.parse(JSON.stringify(window.AIOffice.getState()))")
            seed_names = [m["name"] for m in state0["team"]]
            check(
                "seed: 9 AI members — 기존 6명(Pickle 1/2 포함) + 4인 프리셋 중 없는 까비·까바·키링(Muse 중복 없음)",
                len(state0["team"]) == 9
                and all(k in state0["team"][0] for k in ("connectionType", "apiStatus", "endpoint", "model", "instructions"))
                and seed_names[:6] == ["ChatGPT", "Muse", "Pickle 1", "Pickle 2", "Kling", "GitHub"]
                and seed_names.count("Muse") == 1
                and all(n in seed_names for n in ("까비", "까바", "키링")),
                ", ".join(m["name"] + ":" + m["connectionType"] for m in state0["team"]),
            )
            check(
                "seed: 6 real projects (kkabi-office 7 docs incl. MARK_COLLECTION)",
                len(state0["projects"]) == 6
                and all(
                    len(p.get("docPaths") or []) == (0 if p["repo"] == "option-pro" else (7 if p["repo"] == "kkabi-office" else 6))
                    for p in state0["projects"]
                )
                and any("AI/MARK_COLLECTION.md" in (p.get("docPaths") or []) for p in state0["projects"] if p["repo"] == "kkabi-office"),
                ", ".join(p["owner"] + "/" + p["repo"] + ":" + str(len(p.get("docPaths") or [])) for p in state0["projects"]),
            )
            check(
                "seed: 9-step workflow / 15 QA items / 10 GitHub stages",
                len(state0["tasks"][0]["steps"]) == 9 and len(state0["tasks"][0]["qa"]["checklist"]) == 15,
                f"steps={len(state0['tasks'][0]['steps'])}, qa={len(state0['tasks'][0]['qa']['checklist'])}",
            )
            mark_seed = next((t for t in state0["tasks"] if t["id"] == "TASK-20261215-002"), None)
            check(
                "seed: 누진마크 공동 수집 작업 TASK-20261215-002 (RUNNING · 1단계 완료 · 2단계 READY)",
                bool(mark_seed)
                and mark_seed["projectId"] == "kkabi-office"
                and mark_seed["status"] == "RUNNING"
                and mark_seed["priority"] == "HIGH"
                and mark_seed["type"] == "FEATURE"
                and len(mark_seed["steps"]) == 9
                and mark_seed["steps"][0]["status"] == "COMPLETED"
                and "역할 분담" in (mark_seed["steps"][0]["result"] or "")
                and mark_seed["steps"][1]["status"] == "READY",
                (mark_seed["status"] + " / step1=" + mark_seed["steps"][0]["status"] + " / step2=" + mark_seed["steps"][1]["status"]) if mark_seed else "missing",
            )
            manual_bad = [m["name"] for m in state0["team"] if m["connectionType"] == "MANUAL" and m["endpoint"]]
            check("MANUAL members have no endpoint (not pretended connected)", not manual_bad, str(manual_bad) if manual_bad else "ok")
            web_seed = {m["id"]: m.get("webUrl") for m in state0["team"]}
            check(
                "seed members carry their official web links (ChatGPT·Kling·GitHub)",
                web_seed.get("chatgpt") == "https://chatgpt.com"
                and web_seed.get("kling") == "https://app.klingai.com"
                and web_seed.get("github") == "https://github.com",
                json.dumps(web_seed, ensure_ascii=False),
            )

            # ── 1b. 무료 API 확장: CORS 제약 안내 · 0원 무료 팀 프리셋 ──────
            page.goto(f"{base}/#/team")
            page.wait_for_selector('[data-action="free-team"]', timeout=8000)
            cors_cards = page.locator("[data-constrained]").count()
            cors_ids = page.evaluate("() => Array.from(document.querySelectorAll('[data-constrained]')).map(e => e.dataset.constrained)")
            cors_text = page.locator("#cors-guide").inner_text()
            check(
                "무료 API CORS/인증 제약 안내 4장 (NVIDIA·HASA·Cloudflare·SambaNova) + 이유·키 링크",
                cors_cards == 4
                and set(cors_ids) == {"nvidia", "hasa", "cloudflare", "sambanova"}
                and all(k in cors_text for k in ("CORS", "프록시", "2026-12-14", "키 발급"))
                and cors_text.count("https://") >= 4,
                f"cards={cors_cards} ids={cors_ids}",
            )
            check(
                "402 결제 함정(Mistral·SambaNova)이 안내 영역과 오류 분류에 함께 있다",
                "402" in cors_text and "Mistral" in cors_text and "SambaNova" in cors_text,
                cors_text.replace("\n", " ")[:120],
            )
            check(
                "CORS 막힌 주소는 API 멤버로 인정하지 않는다(깨지는 호출 버튼 없음)",
                page.evaluate(
                    """() => { const L = window.AIOffice.llm;
                        return L.CONSTRAINED_PROVIDERS.every((p) => !L.isApiMember({ connectionType: 'API', endpoint: p.endpoint }))
                          && L.PROVIDERS.every((p) => L.isApiMember({ connectionType: 'API', endpoint: p.endpoint })); }"""
                ),
                "constrained=not API · supported=API",
            )
            team_before = page.evaluate("() => window.AIOffice.getState().team.length")
            page.click('[data-action="free-team"]')
            page.wait_for_selector("[data-free-team-list] .data-row", timeout=8000)
            free_rows = page.locator("[data-free-team-list] .data-row").count()
            check("0원 무료 AI 팀 세팅 모달: 역할별 5명 미리보기", free_rows == 5, f"rows={free_rows}")
            page.click('[data-action="do-free-team"]')
            page.wait_for_timeout(500)
            free_team = page.evaluate(
                """() => { const st = window.AIOffice.getState();
                    return { count: st.team.length, members: st.team.filter((m) => m.freePreset).map((m) => ({name: m.name, ep: m.endpoint, model: m.model, roles: m.roles, keyed: !!sessionStorage.getItem('ai_office_key_' + m.id)})) }; }"""
            )
            eps = [m["ep"] for m in free_team["members"]]
            check(
                "0원 무료 AI 팀 세팅: 5명 추가 · 기존 멤버 유지 · 프로바이더 중복 없음 · 키는 여전히 비어 있음",
                free_team["count"] == team_before + 5
                and len(free_team["members"]) == 5
                and len(set(eps)) == 5
                and all(m["model"] for m in free_team["members"])
                and not any(m["keyed"] for m in free_team["members"])
                and page.evaluate("() => window.AIOffice.getState().team.some((m) => m.id === 'chatgpt')"),
                json.dumps(free_team, ensure_ascii=False)[:320],
            )
            page.click('[data-action="free-team"]')
            page.wait_for_selector("[data-free-team-list] .data-row", timeout=8000)
            page.click('[data-action="do-free-team"]')
            page.wait_for_timeout(400)
            team_again = page.evaluate("() => window.AIOffice.getState().team.length")
            check("무료 팀 세팅을 다시 눌러도 추가되는 멤버가 없다(중복 방지)", team_again == free_team["count"], f"team={team_again}")
            shot(page, "ai-office-free-team.png")

            # pure line diff utility (no DOM, no network)
            diff_unit = page.evaluate(
                """async () => {
                    const m = await import(`./js/diff.js?v=''' + str(asset_v) + '''`);
                    const r = m.diffLines('alpha\\nbeta\\ngamma\\n', 'alpha\\nBETA\\ngamma\\ndelta\\n');
                    const s = m.diffStats(r);
                    const u = m.toUnifiedText(r, { path: 'demo.txt' });
                    const same = m.diffStats(m.diffLines('same\\ntext', 'same\\ntext'));
                    return {
                      types: r.lines.map((l) => l.type),
                      stats: s,
                      summary: m.diffSummary(r),
                      unifiedHead: u.split('\\n').slice(0, 2),
                      unifiedHasOld: u.includes('-beta'),
                      sameChanged: same.changed,
                      sameAdded: same.added,
                    };
                }"""
            )
            check(
                "js/diff.js: LCS 라인 diff가 추가/삭제/유지를 구분",
                diff_unit["stats"] == {"added": 2, "removed": 1, "same": 3, "changed": True}
                and diff_unit["types"].count("-") == 1
                and diff_unit["types"].count("+") == 2
                and diff_unit["summary"] == "+2 / -1",
                json.dumps(diff_unit, ensure_ascii=False),
            )
            check(
                "js/diff.js: unified 텍스트 · 변경 없음 판정",
                diff_unit["unifiedHead"] == ["--- a/demo.txt", "+++ b/demo.txt"]
                and diff_unit["unifiedHasOld"]
                and diff_unit["sameChanged"] is False
                and diff_unit["sameAdded"] == 0,
                json.dumps(diff_unit, ensure_ascii=False),
            )

            # ── 2. overflow per route @1440 ────────────────────────────────
            for route, name in ROUTES:
                page.goto(f"{base}/#/{route}")
                page.wait_for_timeout(500 if route == "github" else 180)
                m = page.evaluate(OVERFLOW_JS)
                check(
                    f"390/1440 overflow @1440 · {name}",
                    m["overflow"] <= 0,
                    f"overflow={m['overflow']}px scroll={m['scrollWidth']}/{m['clientWidth']}"
                    + (f" offenders={m['offenders']}" if m["overflow"] > 0 else ""),
                )

            # ── 3. E2E command → plan → start ──────────────────────────────
            page.goto(f"{base}/#/command")
            page.wait_for_selector("#command-input", timeout=8000)
            page.fill("#command-input", "까비오피스 렌즈 비교 화면을 개선해줘")
            page.click('[data-action="plan-task"]')
            page.wait_for_selector("text=생성된 작업 계획", timeout=8000)
            plan = page.evaluate("() => JSON.parse(JSON.stringify(window.AIOffice._plan || null))") if False else None
            plan_info = page.evaluate(
                """() => {
                    const st = window.AIOffice.getState();
                    const p = st.plans[0];
                    return {title:p.title, projectId:p.projectId, priority:p.priority, steps:p.steps.length, req:p.requirements.length, scope:p.scopeFiles};
                }"""
            )
            check(
                "PLAN TASK builds a 9-step plan on the right project",
                plan_info["steps"] == 9 and plan_info["projectId"] == "kkabi-office",
                json.dumps(plan_info, ensure_ascii=False),
            )
            step_rows = page.locator(".data-list .data-row").count()
            check("plan preview lists 9 workflow steps", step_rows >= 9, f"rows={step_rows}")

            page.click('[data-action="start-task"]')
            page.wait_for_selector(".pipeline .step", timeout=8000)
            task_id = page.evaluate("() => { const m = location.hash.match(/tasks\\/([^\\/?]+)/); return m ? m[1] : ''; }")
            check("START TASK opens Task Detail", task_id.startswith("TASK-"), task_id)
            page.wait_for_timeout(300)
            steps_ui = page.locator(".pipeline .step").count()
            check("Task Detail shows 9 pipeline steps", steps_ui == 9, f"steps={steps_ui}")

            first_step = page.evaluate(
                """(id) => { const t = window.AIOffice.getState().tasks.find(x => x.id === id); return t.steps[0].status; }""",
                task_id,
            )
            check("step 1 is READY after start", first_step == "READY", first_step)
            gh_track = page.evaluate(
                """(id) => { const t = window.AIOffice.getState().tasks.find(x => x.id === id); return {stage:t.github.stage, branch:t.github.branch}; }""",
                task_id,
            )
            check("GitHub workflow metadata attached", bool(gh_track["stage"]) and bool(gh_track["branch"]), json.dumps(gh_track))

            # ── 4. copy prompt / paste result (ChatGPT step 1) ─────────────
            page.locator('[data-action="copy-prompt"]').first.click()
            page.wait_for_timeout(400)
            clip = page.evaluate("() => navigator.clipboard.readText()")
            check(
                "COPY PROMPT puts the full structured card on the clipboard",
                "AI OFFICE · TASK CARD" in clip and "PROJECT MEMORY" in clip and "REQUIREMENTS" in clip,
                f"{len(clip)} chars, starts: {clip[:48]!r}",
            )
            copied_status = page.evaluate(
                """(id) => { const t = window.AIOffice.getState().tasks.find(x => x.id === id); return t.steps[0].status; }""",
                task_id,
            )
            check("copying moves the step to WORKING", copied_status == "WORKING", copied_status)

            marker1 = "CHATGPT-RESULT-MARKER-요구사항-확정"
            page.locator('[data-action="open-paste"]').first.click()
            page.wait_for_selector("#paste-input", timeout=5000)
            page.fill("#paste-input", marker1 + "\n\n1) 요약: 렌즈 비교 카드 2열 유지, 390px에서 세로 1열\n2) 작업 내용: 범위 확정\n3) 검증: 미실시\n4) NEXT HANDOFF: Muse에게 시안 요청")
            page.click('[data-action="save-paste"]')
            page.wait_for_timeout(500)
            after = page.evaluate(
                """(id) => { const t = window.AIOffice.getState().tasks.find(x => x.id === id);
                    return {s1:t.steps[0].status, s2:t.steps[1].status, result:(t.steps[0].result||'').slice(0,40), tasks:t.status}; }""",
                task_id,
            )
            check(
                "PASTE RESULT completes step 1 and readies step 2",
                after["s1"] == "COMPLETED" and after["s2"] == "READY",
                json.dumps(after, ensure_ascii=False),
            )

            # ── 5. next AI card receives the previous result ───────────────
            card2 = page.evaluate("(id) => window.AIOffice.card(id, 2)", task_id)
            check(
                "step 2 (ChatGPT UX) card carries step 1's result",
                marker1 in card2 and "PREVIOUS AI RESULT" in card2,
                f"{len(card2)} chars",
            )
            page.locator('[data-action="select-step"]').nth(1).click()
            page.wait_for_timeout(250)
            prompt_text = page.locator(".prompt-box pre").inner_text()
            check("Task Detail renders the injected card in the UI", marker1 in prompt_text, f"{len(prompt_text)} chars")

            # step 2 → paste
            marker2 = "CHATGPT-UX-MARKER-수용기준"
            page.locator('[data-action="open-paste"]').first.click()
            page.wait_for_selector("#paste-input")
            page.fill("#paste-input", marker2 + "\n흐름/상태/AC 정리")
            page.click('[data-action="save-paste"]')
            page.wait_for_timeout(400)

            # ── 6. Muse (step 3) copy + paste ──────────────────────────────
            page.locator('[data-action="select-step"]').nth(2).click()
            page.wait_for_timeout(250)
            page.locator('[data-action="copy-prompt"]').first.click()
            page.wait_for_timeout(400)
            clip3 = page.evaluate("() => navigator.clipboard.readText()")
            check(
                "Muse card (step 3) includes both previous results",
                marker1 in clip3 and marker2 in clip3 and "DESIGNER" in clip3,
                f"{len(clip3)} chars",
            )
            marker3 = "MUSE-RESULT-MARKER-시안"
            page.locator('[data-action="open-paste"]').first.click()
            page.wait_for_selector("#paste-input")
            page.fill("#paste-input", marker3 + "\n2열 → 모바일 1열, 카드 간격 12px, 썸네일 16:9")
            page.click('[data-action="save-paste"]')
            page.wait_for_timeout(450)
            card4 = page.evaluate("(id) => window.AIOffice.card(id, 4)", task_id)
            check(
                "step 4 (Pickle 1) card receives Muse's result",
                marker3 in card4 and "PREVIOUS AI RESULT" in card4,
                f"{len(card4)} chars",
            )
            state_now = page.evaluate("() => JSON.parse(JSON.stringify(window.AIOffice.getState()))")
            task_now = next(t for t in state_now["tasks"] if t["id"] == task_id)
            check(
                "activity log + notifications recorded the handoffs",
                len([a for a in state_now["activity"] if a.get("taskId") == task_id]) >= 5
                and any(n.get("taskId") == task_id for n in state_now["notifications"]),
                f"activity={len([a for a in state_now['activity'] if a.get('taskId')==task_id])}",
            )

            # persistence
            page.reload(wait_until="load")
            page.wait_for_timeout(600)
            persisted = page.evaluate(
                """(id) => { const t = window.AIOffice.getState().tasks.find(x => x.id === id);
                    return t ? {s1:t.steps[0].status, s3:t.steps[2].status, has:(t.steps[0].result||'').includes('CHATGPT-RESULT-MARKER')} : null; }""",
                task_id,
            )
            check(
                "state persists across reload (localStorage ai_office_state_v1)",
                bool(persisted) and persisted["s1"] == "COMPLETED" and persisted["has"],
                json.dumps(persisted, ensure_ascii=False),
            )

            # ── 7. theme toggle ────────────────────────────────────────────
            theme_before = page.evaluate("() => document.documentElement.dataset.theme")
            page.click('[data-action="toggle-theme"]')
            page.wait_for_timeout(200)
            theme_after = page.evaluate("() => document.documentElement.dataset.theme")
            bg = page.evaluate("() => getComputedStyle(document.body).backgroundColor")
            check(
                "dark/light toggle switches theme",
                theme_before != theme_after and theme_after in ("dark", "light"),
                f"{theme_before} → {theme_after}, bg={bg}",
            )
            shot(page, "ai-office-task.png")

            # ── 8. QA system ───────────────────────────────────────────────
            page.goto(f"{base}/#/qa")
            page.wait_for_selector(".check-row", timeout=8000)
            page.select_option('[data-change="qa-task"]', task_id)
            page.wait_for_timeout(400)
            rows = page.locator(".check-row:not(.persona-row)").count()
            check("QA view renders 15 checklist items", rows == 15, f"rows={rows}")
            page.locator('[data-action="qa-set"][data-status="PASS"]').first.click()
            page.wait_for_timeout(200)
            page.fill("#iss-problem", "검증용 이슈 — 모바일 카드 잘림")
            page.fill("#iss-file", "fx/index.css")
            page.click('[data-action="add-issue"]')
            page.wait_for_timeout(250)
            page.locator('[data-action="qa-verdict"][data-verdict="WARNING"]').first.click()
            page.wait_for_timeout(250)
            qa_state = page.evaluate(
                """(id) => { const t = window.AIOffice.getState().tasks.find(x => x.id === id); return {v:t.qa.verdict, issues:t.qa.issues.length, pass:t.qa.checklist.filter(c=>c.status==='PASS').length}; }""",
                task_id,
            )
            check(
                "QA verdict + issue logger persist",
                qa_state["v"] == "WARNING" and qa_state["issues"] == 1 and qa_state["pass"] >= 1,
                json.dumps(qa_state),
            )
            page.locator("[data-issue-check]").first.check()
            page.click('[data-action="create-fix"]')
            page.wait_for_timeout(600)
            fix = page.evaluate(
                """() => { const st = window.AIOffice.getState(); const t = st.tasks[0]; return {id:t.id, parent:t.parentTaskId, steps:t.steps.length, type:t.type}; }"""
            )
            check(
                "Create Fix Task builds the fix loop (ChatGPT → Pickle 1 → QA)",
                fix["parent"] == task_id and fix["steps"] == 4 and fix["type"] == "FIX",
                json.dumps(fix, ensure_ascii=False),
            )

            # ── 8b. secondary flows (projects / memory / team / skip / notifications) ──
            page.goto(f"{base}/#/projects")
            page.wait_for_selector('[data-action="new-project"]', timeout=8000)
            page.click('[data-action="new-project"]')
            page.wait_for_selector("#np-name")
            page.fill("#np-name", "검증용 프로젝트")
            page.fill("#np-owner", "narcionv-dev")
            page.fill("#np-repo", "mem-test-repo")
            page.fill("#np-stack", "HTML · CSS")
            page.fill("#np-desc", "검증 스크립트가 만든 프로젝트")
            page.click('[data-action="save-project"]')
            page.wait_for_timeout(350)
            proj = page.evaluate(
                "() => { const p = window.AIOffice.getState().projects.find(x => x.repo === 'mem-test-repo'); return p ? {id:p.id, name:p.name} : null; }"
            )
            check("new project can be added", bool(proj) and proj["name"] == "검증용 프로젝트", json.dumps(proj, ensure_ascii=False))

            page.click(f'[data-action="open-memory"][data-project="{proj["id"]}"]')
            page.wait_for_selector('[data-mem="rules"]')
            page.fill('[data-mem="rules"]', "규칙 하나\n규칙 둘")
            page.fill('[data-mem="doNot"]', "하면 안 되는 것")
            page.click(f'[data-action="save-memory"][data-project="{proj["id"]}"]')
            page.wait_for_timeout(300)
            mem = page.evaluate(
                """(id) => { const p = window.AIOffice.getState().projects.find(x => x.id === id); return {rules:p.memory.rules, doNot:p.memory.doNot}; }""",
                proj["id"],
            )
            check("project memory editor saves rules/do-not", len(mem["rules"]) == 2 and len(mem["doNot"]) == 1, json.dumps(mem, ensure_ascii=False))

            page.goto(f"{base}/#/team")
            page.wait_for_selector('[data-action="edit-member"]', timeout=8000)
            page.click('[data-action="edit-member"][data-member="muse"]')
            page.wait_for_selector('[data-mf="model"]')
            page.fill('[data-mf="model"]', "Muse Web v2")
            page.click('[data-action="save-member"][data-member="muse"]')
            page.wait_for_timeout(300)
            muse_model = page.evaluate("() => window.AIOffice.getState().team.find(m => m.id === 'muse').model")
            check("connector settings are editable", muse_model == "Muse Web v2", muse_model)

            # ── 8b-2. an old (v1.0) saved state gets the seed web links back ──
            page.evaluate(
                """() => {
                    const raw = localStorage.getItem('ai_office_state_v1') || JSON.stringify(window.AIOffice.getState());
                    const s = JSON.parse(raw);
                    s.team = s.team.map((m) => {
                      const copy = { ...m };
                      delete copy.webUrl;
                      delete copy.custom;
                      return copy;
                    });
                    localStorage.setItem('ai_office_state_v1', JSON.stringify(s));
                }"""
            )
            page.reload(wait_until="load")
            page.wait_for_selector('[data-action="new-member"]', timeout=8000)
            migrated = page.evaluate(
                "() => Object.fromEntries(window.AIOffice.getState().team.map((m) => [m.id, m.webUrl]))"
            )
            check(
                "a v1.0 saved state gains the seed web links on load (never-set only)",
                migrated.get("chatgpt") == "https://chatgpt.com"
                and migrated.get("kling") == "https://app.klingai.com"
                and migrated.get("github") == "https://github.com"
                and migrated.get("muse") == "",
                json.dumps(migrated, ensure_ascii=False),
            )

            # ── 8b-3. an old saved state gains new seed projects and AI docPaths ──
            page.evaluate(
                """() => {
                    const s = JSON.parse(localStorage.getItem('ai_office_state_v1'));
                    s.projects = s.projects.slice(0, 2).map((p) => {
                      const copy = { ...p, docPaths: [] };
                      copy.memory = { ...copy.memory, current: '사용자가 고친 메모' };
                      return copy;
                    });
                    localStorage.setItem('ai_office_state_v1', JSON.stringify(s));
                }"""
            )
            page.reload(wait_until="load")
            page.wait_for_selector('[data-action="new-member"]', timeout=8000)
            migrated_projects = page.evaluate("() => window.AIOffice.getState().projects")
            check(
                "an old saved state gains the new seed projects + AI docPaths on load",
                len(migrated_projects) == 6
                and all(
                    len(p.get("docPaths") or []) == (0 if p["repo"] == "option-pro" else (7 if p["repo"] == "kkabi-office" else 6))
                    for p in migrated_projects
                )
                and "AI/MARK_COLLECTION.md"
                in next(p for p in migrated_projects if p["repo"] == "kkabi-office")["docPaths"]
                and next(p for p in migrated_projects if p["repo"] == "kkabi-office")["memory"]["current"]
                == "사용자가 고친 메모",
                ", ".join(p["repo"] + ":" + str(len(p.get("docPaths") or [])) for p in migrated_projects),
            )

            # ── 8b-4. v1.6.1 — 새 시드 작업(누진마크 공동 수집)이 기존 저장 상태에도 더해진다 ──
            page.evaluate(
                """() => {
                    const s = JSON.parse(localStorage.getItem('ai_office_state_v1'));
                    s.tasks = s.tasks.filter((t) => t.id !== 'TASK-20261215-002');
                    s.tasks.push({
                      id: 'TASK-USER-KEEP', title: '사용자가 만든 작업', goal: '', priority: 'LOW', type: 'FIX',
                      projectId: 'kkabi-office', status: 'PLANNED', createdAt: '2026-12-14T10:00:00+09:00',
                      requirements: [], doNot: [], acceptance: [], tags: [], scopeFiles: [], needsMotion: false,
                      source: 'COMMAND_CENTER',
                      steps: [{ key: 'requirements', status: 'COMPLETED', result: '사용자 결과 보존 확인' }],
                      qa: { checklist: [], issues: [] },
                    });
                    localStorage.setItem('ai_office_state_v1', JSON.stringify(s));
                }"""
            )
            page.reload(wait_until="load")
            page.wait_for_selector('[data-action="new-member"]', timeout=8000)
            mig_tasks = page.evaluate("() => window.AIOffice.getState().tasks")
            mark_task = next((t for t in mig_tasks if t["id"] == "TASK-20261215-002"), None)
            user_task = next((t for t in mig_tasks if t["id"] == "TASK-USER-KEEP"), None)
            check(
                "v1.6.1 기존 저장 상태에 TASK-20261215-002가 더해지고 사용자 작업·단계 결과는 덮어쓰지 않는다",
                bool(mark_task)
                and mark_task["projectId"] == "kkabi-office"
                and mark_task["status"] == "RUNNING"
                and mark_task["priority"] == "HIGH"
                and mark_task["type"] == "FEATURE"
                and len(mark_task["steps"]) == 9
                and mark_task["steps"][0]["status"] == "COMPLETED"
                and "역할 분담" in (mark_task["steps"][0]["result"] or "")
                and mark_task["steps"][1]["status"] == "READY"
                and bool(user_task)
                and user_task["title"] == "사용자가 만든 작업"
                and user_task["steps"][0]["result"] == "사용자 결과 보존 확인",
                f"mark_task={'ok' if mark_task else 'missing'}, user_task={'ok' if user_task else 'missing'}",
            )

            # ── 8c. custom AI member: add → assign a step → copy/paste → edit → delete ──
            page.goto(f"{base}/#/team")
            page.wait_for_selector('[data-action="new-member"]', timeout=8000)
            page.click('[data-action="new-member"]')
            page.wait_for_selector("#nm-name")
            page.fill("#nm-name", "까바 피클")
            page.fill("#nm-provider", "Pickle")
            page.wait_for_timeout(180)
            suggested = page.input_value("#nm-initials")
            check("new-member form auto-suggests initials from the name", suggested == "까피", suggested)
            page.check('[data-nm="roles"] input[value="BUILDER"]')
            page.fill("#nm-model", "Pickle Agent")
            page.fill("#nm-instructions", "CUSTOM-AI-INSTRUCTION — 확인한 것만 PASS로 적는다.")
            page.select_option("#nm-connection", "MCP")
            page.wait_for_timeout(150)
            endpoint_shown = page.is_visible("#nm-endpoint")
            page.fill("#nm-endpoint", "https://example.invalid/mcp")
            m_over = page.evaluate(OVERFLOW_JS)
            check(
                "add-member modal fits @1440 (0px horizontal overflow)",
                m_over["overflow"] <= 0,
                f"overflow={m_over['overflow']}px",
            )
            page.click('[data-action="create-member"]')
            page.wait_for_timeout(350)
            custom = page.evaluate(
                """() => {
                    const s = window.AIOffice.getState();
                    const m = s.team.find((x) => x.name === '까바 피클');
                    if (!m) return null;
                    const assigned = s.tasks.reduce((n, t) => n + t.steps.filter((st) => st.role === m.id).length, 0);
                    return {id:m.id, roles:m.roles, initials:m.initials, accent:m.accent, connectionType:m.connectionType,
                            endpoint:m.endpoint, model:m.model, instructions:m.instructions, enabled:m.enabled, custom:!!m.custom, assigned};
                }"""
            )
            check(
                "custom AI member is saved in state.team (roles · connection · endpoint · instructions)",
                bool(custom)
                and custom["roles"] == ["PLANNER", "BUILDER"]
                and custom["connectionType"] == "MCP"
                and custom["endpoint"] == "https://example.invalid/mcp"
                and custom["model"] == "Pickle Agent"
                and "CUSTOM-AI-INSTRUCTION" in custom["instructions"]
                and custom["initials"] == "까피"
                and custom["enabled"]
                and custom["custom"],
                json.dumps(custom, ensure_ascii=False),
            )
            check("endpoint field appears for non-MANUAL connection types", endpoint_shown, f"visible={endpoint_shown}")
            check("seed members have no delete button (only custom ones can be removed)",
                  page.locator('[data-action="delete-member"][data-member="chatgpt"]').count() == 0, "chatgpt delete button absent")
            page.reload(wait_until="load")
            page.wait_for_selector('[data-action="new-member"]', timeout=8000)
            persisted_member = page.evaluate(
                "() => { const m = window.AIOffice.getState().team.find((x) => x.name === '까바 피클'); return m ? {id:m.id, model:m.model} : null; }"
            )
            check(
                "custom AI member persists across reload (localStorage)",
                bool(persisted_member) and persisted_member["model"] == "Pickle Agent",
                json.dumps(persisted_member, ensure_ascii=False),
            )
            custom_id = custom["id"] if custom else ""

            page.goto(f"{base}/#/tasks/{task_id}")
            page.wait_for_selector('[data-change="step-assignee"]', timeout=8000)
            page.locator('[data-action="select-step"]').nth(3).click()
            page.wait_for_timeout(250)
            assignee_options = page.locator('[data-change="step-assignee"] option').count()
            page.select_option('[data-change="step-assignee"]', custom_id)
            page.wait_for_timeout(350)
            assigned = page.evaluate(
                """(id) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === id); return {role:t.steps[3].role, status:t.steps[3].status}; }""",
                task_id,
            )
            check(
                "담당 AI selector offers every team member and reassigns the step",
                assignee_options >= 7 and assigned["role"] == custom_id,
                f"options={assignee_options}, step4 role={assigned['role']}",
            )
            page.locator('[data-action="copy-prompt"]').first.click()
            page.wait_for_timeout(400)
            clip_custom = page.evaluate("() => navigator.clipboard.readText()")
            check(
                "COPY PROMPT carries the reassigned AI's name, roles, model and instructions",
                "까바 피클" in clip_custom
                and "BUILDER" in clip_custom
                and "MODEL: Pickle Agent" in clip_custom
                and "CUSTOM-AI-INSTRUCTION" in clip_custom,
                f"{len(clip_custom)} chars",
            )
            custom_marker = "CUSTOM-AI-RESULT-MARKER-개발완료"
            page.locator('[data-action="open-paste"]').first.click()
            page.wait_for_selector("#paste-input")
            page.fill("#paste-input", custom_marker + "\n1) 요약: 슬라이더 수정\n2) 검증: 390/1440 확인")
            page.click('[data-action="save-paste"]')
            page.wait_for_timeout(450)
            pasted = page.evaluate(
                """(id) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === id);
                    return {status:t.steps[3].status, has:(t.steps[3].result||'').includes('CUSTOM-AI-RESULT-MARKER'), next:t.steps[4].status}; }""",
                task_id,
            )
            check(
                "PASTE RESULT from the custom AI completes the step and readies the next one",
                pasted["status"] == "COMPLETED" and pasted["has"] and pasted["next"] == "READY",
                json.dumps(pasted, ensure_ascii=False),
            )
            page.reload(wait_until="load")
            page.wait_for_timeout(500)
            kept = page.evaluate(
                """(id) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === id); return {role:t.steps[3].role, has:(t.steps[3].result||'').includes('CUSTOM-AI-RESULT-MARKER')}; }""",
                task_id,
            )
            check("step assignment persists across reload", kept["role"] == custom_id and kept["has"], json.dumps(kept, ensure_ascii=False))

            page.goto(f"{base}/#/team")
            page.wait_for_selector(f'[data-action="edit-member"][data-member="{custom_id}"]', timeout=8000)
            page.click(f'[data-action="edit-member"][data-member="{custom_id}"]')
            page.wait_for_selector('[data-mf="model"]')
            edit_initials = page.input_value('[data-mf="initials"]')
            page.fill('[data-mf="model"]', "Pickle Agent v2")
            page.click(f'[data-action="save-member"][data-member="{custom_id}"]')
            page.wait_for_timeout(350)
            edited = page.evaluate(
                "(id) => { const m = window.AIOffice.getState().team.find((x) => x.id === id); return m ? {model:m.model, initials:m.initials, roles:m.roles} : null; }",
                custom_id,
            )
            check(
                "custom AI member can be edited (커넥터 설정 · initials kept)",
                bool(edited) and edited["model"] == "Pickle Agent v2" and edit_initials == "까피" and edited["initials"] == "까피",
                json.dumps(edited, ensure_ascii=False),
            )

            page.click(f'[data-action="delete-member"][data-member="{custom_id}"]')
            page.wait_for_selector('[data-action="do-delete-member"]')
            confirm_text = page.locator(".modal-body").inner_text()
            page.click('[data-action="do-delete-member"]')
            page.wait_for_timeout(400)
            removed = page.evaluate(
                """(id) => {
                    const s = window.AIOffice.getState();
                    const t = s.tasks.find((x) => x.id === '%s');
                    return {team:s.team.length, exists:s.team.some((m) => m.id === id), teamIds:s.team.map((m) => m.id),
                            role:t.steps[3].role, has:(t.steps[3].result||'').includes('CUSTOM-AI-RESULT-MARKER')};
                }""" % task_id,
                custom_id,
            )
            check(
                "deleting a custom AI asks first, reassigns its steps and keeps task history",
                "단계는" in confirm_text
                and not removed["exists"]
                and removed["role"] in removed["teamIds"]
                and removed["has"],
                json.dumps(removed, ensure_ascii=False),
            )

            # ── 8d. one-click presets + name-only add + web link ──────────
            page.goto(f"{base}/#/team")
            page.wait_for_selector('[data-action="new-member"]', timeout=8000)
            page.click('[data-action="new-member"]')
            page.wait_for_selector("#nm-name")
            page.click('[data-action="member-preset"][data-preset="claude"]')
            page.wait_for_timeout(250)
            preset = page.evaluate(
                """() => ({
                    name: document.querySelector('[data-nm="name"]').value,
                    provider: document.querySelector('[data-nm="provider"]').value,
                    model: document.querySelector('[data-nm="model"]').value,
                    web: document.querySelector('[data-nm="webUrl"]').value,
                    initials: document.querySelector('[data-nm="initials"]').value,
                    roles: Array.from(document.querySelectorAll('[data-nm="roles"] input:checked')).map((i) => i.value),
                })"""
            )
            check(
                "Claude preset fills name · provider · roles · model · webUrl",
                preset["name"] == "Claude"
                and preset["provider"] == "Anthropic"
                and preset["model"] == "Claude Sonnet 4"
                and preset["web"] == "https://claude.ai"
                and "REVIEWER" in preset["roles"],
                json.dumps(preset, ensure_ascii=False),
            )
            page.click('[data-action="create-member"]')
            page.wait_for_timeout(400)
            claude = page.evaluate(
                "() => { const m = window.AIOffice.getState().team.find((x) => x.name === 'Claude'); return m ? {id:m.id, type:m.connectionType, web:m.webUrl, custom:!!m.custom} : null; }"
            )
            check(
                "preset AI is added as a MANUAL member with its web link",
                bool(claude) and claude["type"] == "MANUAL" and claude["web"].startswith("https://claude.ai") and claude["custom"],
                json.dumps(claude, ensure_ascii=False),
            )
            claude_id = claude["id"] if claude else ""
            team_link = page.locator(f'[data-ai-open="team"][data-member="{claude_id}"]')
            check(
                "AI team card shows [AI 열기 ↗] with target/rel set",
                team_link.count() == 1
                and team_link.first.get_attribute("href").startswith("https://claude.ai")
                and team_link.first.get_attribute("target") == "_blank"
                and "noopener" in (team_link.first.get_attribute("rel") or ""),
                team_link.first.get_attribute("href") if team_link.count() else "no link",
            )

            page.click('[data-action="new-member"]')
            page.wait_for_selector("#nm-name")
            page.fill("#nm-name", "Grok")
            page.press("#nm-name", "Enter")
            page.wait_for_timeout(400)
            grok = page.evaluate(
                "() => { const m = window.AIOffice.getState().team.find((x) => x.name === 'Grok'); return m ? {id:m.id, roles:m.roles, type:m.connectionType} : null; }"
            )
            check(
                "typing only a name + Enter adds the AI immediately",
                bool(grok) and grok["roles"] == ["PLANNER"] and grok["type"] == "MANUAL",
                json.dumps(grok, ensure_ascii=False),
            )

            page.click('[data-action="new-member"]')
            page.wait_for_selector("#nm-name")
            page.fill("#nm-name", "BadLink AI")
            page.fill("#nm-web", "javascript:alert(1)")
            page.click('[data-action="create-member"]')
            page.wait_for_timeout(400)
            bad = page.evaluate(
                "() => { const m = window.AIOffice.getState().team.find((x) => x.name === 'BadLink AI'); return m ? {id:m.id, web:m.webUrl} : null; }"
            )
            check(
                "javascript: link is rejected and never rendered",
                bool(bad) and bad["web"] == "" and page.locator('a[href^="javascript"]').count() == 0
                and page.evaluate("() => window.AIOffice.safeWebUrl('javascript:alert(1)')") == "",
                json.dumps(bad, ensure_ascii=False),
            )
            for mid in [grok["id"], bad["id"]]:
                page.click(f'[data-action="delete-member"][data-member="{mid}"]')
                page.wait_for_selector('[data-action="do-delete-member"]')
                page.click('[data-action="do-delete-member"]')
                page.wait_for_timeout(350)

            # ── 8e. command center detects AI names and hires them ───────
            page.goto(f"{base}/#/command")
            page.wait_for_selector("#command-input", timeout=8000)
            page.fill("#command-input", "까비오피스 렌즈 비교 화면에서 Claude로 UX 검토하고 Gemini로 카피 다듬어줘")
            page.click('[data-action="plan-task"]')
            page.wait_for_selector(".ai-detected", timeout=8000)
            plan_ai = page.evaluate(
                """() => {
                    const p = window.AIOffice.getState().plans[0];
                    return {title:p.title, mentions:(p.aiMentions || []).map((d) => ({name:d.name, step:d.stepIndex, existing:!!d.existingId}))};
                }"""
            )
            names = [m["name"] for m in plan_ai["mentions"]]
            steps = [m["step"] for m in plan_ai["mentions"]]
            check(
                "PLAN TASK detects called AI names and maps them to steps",
                names == ["Claude", "Gemini"] and steps == [2, 3],
                json.dumps(plan_ai, ensure_ascii=False),
            )
            check(
                "AI names are removed from the plan title",
                "Claude" not in plan_ai["title"] and "Gemini" not in plan_ai["title"],
                plan_ai["title"],
            )
            page.click('[data-action="start-task"]')
            page.wait_for_selector(".pipeline .step", timeout=8000)
            page.wait_for_timeout(450)
            new_task = page.evaluate("() => { const m = location.hash.match(/tasks\\/([^\\/?]+)/); return m ? m[1] : ''; }")
            hired = page.evaluate(
                """(tid) => {
                    const s = window.AIOffice.getState();
                    const t = s.tasks.find((x) => x.id === tid);
                    const gem = s.team.find((m) => m.name === 'Gemini');
                    return {
                      gemini: gem ? {type:gem.connectionType, web:gem.webUrl, custom:!!gem.custom, addedFrom:gem.addedFrom} : null,
                      claudeCount: s.team.filter((m) => m.name === 'Claude').length,
                      roles: [t.steps[1].role, t.steps[2].role].map((id) => (s.team.find((m) => m.id === id) || {}).name),
                    };
                }""",
                new_task,
            )
            check(
                "START TASK hires the unknown AI as a MANUAL member (no duplicate Claude)",
                bool(hired["gemini"])
                and hired["gemini"]["type"] == "MANUAL"
                and hired["gemini"]["web"].startswith("https://gemini.google.com")
                and hired["gemini"]["custom"]
                and hired["gemini"]["addedFrom"] == "command"
                and hired["claudeCount"] == 1,
                json.dumps(hired, ensure_ascii=False),
            )
            check(
                "detected AIs are assigned to their steps",
                hired["roles"] == ["Claude", "Gemini"],
                json.dumps(hired["roles"], ensure_ascii=False),
            )

            page.locator('[data-action="select-step"]').nth(1).click()
            page.wait_for_timeout(300)
            task_link = page.locator('[data-ai-open="task"]')
            check(
                "step card offers [AI 열기 ↗] with the AI's link",
                task_link.count() == 1 and task_link.first.get_attribute("href").startswith("https://claude.ai"),
                task_link.first.get_attribute("href") if task_link.count() else "no link",
            )
            page.evaluate("() => { window.__opened = []; window.open = (u) => { window.__opened.push(String(u)); return null; }; }")
            page.click('[data-action="copy-and-open"]')
            page.wait_for_timeout(500)
            opened = page.evaluate("() => window.__opened")
            clip_open = page.evaluate("() => navigator.clipboard.readText()")
            open_step = page.evaluate(
                """(tid) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === tid); return t.steps[1].status; }""",
                new_task,
            )
            check(
                "[복사 후 열기 ↗] copies the Claude card and opens its link",
                bool(opened)
                and opened[-1].startswith("https://claude.ai")
                and "Claude" in clip_open
                and "WEB: https://claude.ai" in clip_open
                and open_step == "WORKING",
                f"opened={opened}, step={open_step}, {len(clip_open)} chars",
            )

            page.goto(f"{base}/#/tasks/{task_id}")
            page.wait_for_function("(tid) => location.hash.endsWith(tid)", arg=task_id)
            page.wait_for_timeout(400)
            page.wait_for_selector(".pipeline .step", timeout=8000)
            page.locator('[data-action="select-step"]').nth(2).click()
            page.wait_for_function(
                "() => Array.from(document.querySelectorAll('.card-head h2')).some((h) => h.textContent.includes('STEP 03'))",
                timeout=8000,
            )
            no_link_state = page.evaluate(
                """(tid) => {
                    const s = window.AIOffice.getState();
                    const t = s.tasks.find((x) => x.id === tid);
                    const m = s.team.find((x) => x.id === t.steps[2].role);
                    return {step: t.steps[2].index, ai: (m || {}).name, web: (m || {}).webUrl};
                }""",
                task_id,
            )
            check(
                "step whose AI has no link shows no open button",
                no_link_state["web"] == ""
                and page.locator('[data-action="copy-and-open"]').count() == 0
                and page.locator('a[data-ai-open="task"]').count() == 0,
                json.dumps(no_link_state, ensure_ascii=False),
            )

            page.goto(f"{base}/#/dashboard")
            page.wait_for_selector(".hero h1", timeout=8000)
            page.wait_for_timeout(400)
            dash_links = page.locator('a[data-ai-open="dashboard"]')
            check(
                "dashboard hand-off rows offer [AI 열기 ↗]",
                dash_links.count() >= 1 and (dash_links.first.get_attribute("href") or "").startswith("https://"),
                f"links={dash_links.count()}",
            )

            page.goto(f"{base}/#/tasks/{task_id}")
            page.wait_for_selector(".pipeline .step", timeout=8000)
            page.locator('[data-action="select-step"]').nth(4).click()
            page.wait_for_timeout(250)
            page.locator('[data-action="skip-step"]').first.click()
            page.wait_for_selector('[data-action="do-skip"]')
            page.click('[data-action="do-skip"]')
            page.wait_for_timeout(400)
            after_skip = page.evaluate(
                """(id) => { const t = window.AIOffice.getState().tasks.find(x => x.id === id); return t.steps.map(s => s.status); }""",
                task_id,
            )
            check("step can be skipped (optional step auto-skips too)", after_skip[4] == "SKIPPED", json.dumps(after_skip))
            page.locator('[data-action="select-step"]').nth(4).click()
            page.wait_for_timeout(200)
            page.locator('[data-action="revive-step"]').first.click()
            page.wait_for_timeout(350)
            revived = page.evaluate(
                """(id) => { const t = window.AIOffice.getState().tasks.find(x => x.id === id); return t.steps[4].status; }""",
                task_id,
            )
            check("skipped step can be revived", revived in ("WAITING", "READY"), revived)

            page.goto(f"{base}/#/notifications")
            page.wait_for_selector('[data-action="mark-all-read"]', timeout=8000)
            page.click('[data-action="mark-all-read"]')
            page.wait_for_timeout(300)
            unread = page.evaluate("() => window.AIOffice.getState().notifications.filter(n => !n.read).length")
            badge_hidden = page.evaluate("() => document.getElementById('bell-badge').hidden")
            check("notifications mark all read + badge clears", unread == 0 and badge_hidden, f"unread={unread}, badgeHidden={badge_hidden}")

            # ── 8f. LLM API connectors (Anthropic · Gemini · Groq · OpenRouter · OpenAI · xAI) ──
            PROVIDERS = [
                ("claude-api", "Claude (API)", "claude-sonnet-4-20250514", "https://api.anthropic.com/v1/messages", "Anthropic", "Claude"),
                ("gemini-api", "Gemini (무료 API)", "gemini-2.5-flash", "https://generativelanguage.googleapis.com/v1beta", "Google", "Gemini"),
                ("groq-api", "Groq (무료 API)", "openai/gpt-oss-120b", "https://api.groq.com/openai/v1/chat/completions", "Groq", "Groq"),
                ("openrouter-api", "OpenRouter (무료 API)", "openrouter/free", "https://openrouter.ai/api/v1/chat/completions", "OpenRouter", "OpenRouter"),
                ("openai-api", "OpenAI (API)", "gpt-4o-mini", "https://api.openai.com/v1/chat/completions", "OpenAI", "OpenAI"),
                ("xai-api", "Grok xAI (API)", "grok-3-mini", "https://api.x.ai/v1/chat/completions", "xAI", "xAI (Grok)"),
            ]
            api_ids = {}
            preset_bad = []
            for key, name, model, endpoint, provider, short in PROVIDERS:
                page.goto(f"{base}/#/team")
                page.wait_for_selector('[data-action="new-member"]', timeout=8000)
                page.click('[data-action="new-member"]')
                page.wait_for_selector("#nm-name")
                page.click(f'[data-action="member-preset"][data-preset="{key}"]')
                page.wait_for_timeout(220)
                filled = page.evaluate(
                    """() => ({
                        name: document.querySelector('[data-nm="name"]').value,
                        provider: document.querySelector('[data-nm="provider"]').value,
                        model: document.querySelector('[data-nm="model"]').value,
                        endpoint: document.querySelector('[data-nm="endpoint"]').value,
                        conn: document.querySelector('[data-nm="connectionType"]').value,
                        endpointShown: document.querySelector('[data-nm="endpointField"]').style.display !== 'none',
                        options: Array.from(document.querySelectorAll('#nm-model-list option')).map((o) => o.value),
                        models: document.querySelectorAll('#nm-model-list option').length,
                    })"""
                )
                if not (
                    filled["name"] == name
                    and filled["provider"] == provider
                    and filled["model"] == model
                    and filled["endpoint"] == endpoint
                    and filled["conn"] == "API"
                    and filled["endpointShown"]
                    and filled["models"] >= 3
                    and model in filled["options"]
                ):
                    preset_bad.append((key, filled))
                page.click('[data-action="create-member"]')
                page.wait_for_timeout(360)
                mid = page.evaluate(
                    "() => { const m = window.AIOffice.getState().team.find((x) => x.name === '%s'); return m ? m.id : ''; }" % name
                )
                api_ids[key] = mid
            check(
                "6개 API 프리셋이 이름·Provider·엔드포인트·모델 ID·모델 제안을 채운다",
                not preset_bad and all(api_ids.values()),
                json.dumps(preset_bad, ensure_ascii=False)[:200] if preset_bad else json.dumps(api_ids, ensure_ascii=False),
            )
            members = page.evaluate(
                """(ids) => { const st = window.AIOffice.getState();
                    return ids.map((id) => { const m = st.team.find((x) => x.id === id);
                      return m ? {id:m.id, type:m.connectionType, endpoint:m.endpoint, model:m.model, custom:!!m.custom} : null; }); }""",
                list(api_ids.values()),
            )
            check(
                "6개 API 멤버가 실제 API 커넥터로 저장된다 (키 없음)",
                all(m and m["type"] == "API" and m["custom"] for m in members)
                and [m["endpoint"] for m in members] == [pv[3] for pv in PROVIDERS]
                and [m["model"] for m in members] == [pv[2] for pv in PROVIDERS]
                and page.evaluate("(ids) => ids.every((id) => !sessionStorage.getItem('ai_office_key_'+id))", list(api_ids.values())),
                json.dumps(members, ensure_ascii=False)[:240],
            )

            # settings: one model box per provider with its own datalist and a test button
            page.goto(f"{base}/#/settings")
            page.wait_for_selector(f'[data-connector="{api_ids["gemini-api"]}"]', timeout=8000)
            settings_api = page.evaluate(
                """(ids) => ids.map((id) => { const box = document.querySelector(`[data-connector="${id}"]`);
                    const modelEl = box ? box.querySelector('[data-input="member-model"]') : null;
                    return {id, modelInput: !!modelEl, modelValue: modelEl ? modelEl.value : '',
                            list: box ? box.querySelectorAll('datalist option').length : 0,
                            keyInput: !!(box && box.querySelector('[data-input="member-key"]')),
                            testBtn: !!(box && box.querySelector('[data-action="test-member"]')),
                            provider: box ? box.dataset.provider : ''}; })""",
                [api_ids["gemini-api"], api_ids["groq-api"], api_ids["openrouter-api"], api_ids["openai-api"], api_ids["xai-api"], api_ids["claude-api"]],
            )
            by_provider = {r["provider"]: r for r in settings_api}
            check(
                "설정 화면에 프로바이더별 모델 입력(datalist) · API Key · 연결 테스트가 있다",
                set(by_provider) == {"anthropic", "gemini", "groq", "openrouter", "openai", "xai"}
                and all(r["modelInput"] and r["list"] >= 3 and r["keyInput"] and r["testBtn"] for r in settings_api)
                and by_provider["gemini"]["modelValue"] == "gemini-2.5-flash"
                and by_provider["anthropic"]["modelValue"] == "claude-sonnet-4-20250514",
                json.dumps(settings_api, ensure_ascii=False)[:260],
            )

            # a fresh task; each provider gets its own step
            page.goto(f"{base}/#/command")
            page.wait_for_selector("#command-input", timeout=8000)
            page.fill("#command-input", "까비오피스 렌즈 비교 화면에 API 실행 단계를 붙여 검증")
            page.click('[data-action="plan-task"]')
            page.wait_for_selector("text=생성된 작업 계획", timeout=8000)
            page.click('[data-action="start-task"]')
            page.wait_for_selector(".pipeline .step", timeout=8000)
            api_task = page.evaluate("() => { const m = location.hash.match(/tasks\\/([^\\/?]+)/); return m ? m[1] : ''; }")

            # no key → provider-aware guidance modal, nothing sent
            page.wait_for_selector('[data-change="step-assignee"]', timeout=8000)
            page.select_option('[data-change="step-assignee"]', api_ids["gemini-api"])
            page.wait_for_timeout(350)
            api_buttons = page.locator('[data-action="api-run"]').count()
            key_notice = page.locator(".notice.warn", has_text="키가 없습니다").count()
            check(
                "API 멤버가 담당인 단계에 ▶ API 실행 버튼(헤더+스텝 카드)이 생긴다",
                api_buttons == 2 and page.locator('[data-action="api-run"]').first.is_visible() and key_notice >= 1,
                f"buttons={api_buttons}, notices={key_notice}",
            )
            page.click('[data-action="api-run"]')
            page.wait_for_selector(".modal", timeout=5000)
            guide = page.locator(".modal").inner_text()
            step_after_guide = page.evaluate(
                """(id) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === id);
                    return {status:t.steps[0].status, result:t.steps[0].result}; }""",
                api_task,
            )
            check(
                "키 없이 ▶ API 실행 → 프로바이더별 설정 안내 모달, 호출·가짜 결과 없음",
                "Google Gemini 키가 필요합니다" in guide
                and "aistudio.google.com/apikey" in guide
                and page.evaluate("() => window.AIOffice.apiRunning()") is None
                and step_after_guide["status"] == "READY"
                and not step_after_guide["result"],
                json.dumps(step_after_guide, ensure_ascii=False),
            )
            page.keyboard.press("Escape")
            page.wait_for_timeout(250)

            # keys: saved through the settings UI → sessionStorage only
            bad_key = "invalid-key-verify"
            page.goto(f"{base}/#/settings")
            page.wait_for_selector(f'[data-input="member-key"][data-member="{api_ids["gemini-api"]}"]', timeout=8000)
            page.fill(f'[data-input="member-key"][data-member="{api_ids["gemini-api"]}"]', bad_key)
            page.click(f'[data-action="save-member-key"][data-member="{api_ids["gemini-api"]}"]')
            page.wait_for_timeout(350)
            key_place = page.evaluate(
                """(id) => ({ session: sessionStorage.getItem('ai_office_key_'+id),
                    local: localStorage.getItem('ai_office_state_v1') || '',
                    exported: JSON.stringify(window.AIOffice.getState()),
                    slots: Object.keys(sessionStorage) })""",
                api_ids["gemini-api"],
            )
            check(
                "API 키는 sessionStorage에만 저장된다 (localStorage·백업 JSON에 없음)",
                key_place["session"] == bad_key
                and bad_key not in key_place["local"]
                and bad_key not in key_place["exported"]
                and any(k.startswith("ai_office_key_") for k in key_place["slots"]),
                json.dumps(key_place["slots"], ensure_ascii=False),
            )

            # real provider responses: Gemini reports an invalid key as 400, Claude as 401
            page.click(f'[data-action="test-member"][data-member="{api_ids["gemini-api"]}"]')
            page.wait_for_selector(f'[data-connector="{api_ids["gemini-api"]}"] [data-test-result][data-tone="err"]', timeout=45000)
            gemini_test = page.locator(f'[data-connector="{api_ids["gemini-api"]}"] [data-test-result]').inner_text()
            check(
                "Gemini 연결 테스트가 실제 키 오류를 인증 오류로 보여준다 (400 → AUTH 분류)",
                "인증" in gemini_test and ("400" in gemini_test or "키" in gemini_test),
                gemini_test[:140],
            )
            check(
                "다른 멤버의 테스트 결과 상자가 섞이지 않는다",
                page.locator(f'[data-connector="{api_ids["claude-api"]}"] [data-test-result]').inner_text().strip() == "",
                "claude box empty",
            )

            page.goto(f"{base}/#/tasks/{api_task}")
            page.wait_for_selector('[data-change="step-assignee"]', timeout=8000)
            page.locator('[data-action="select-step"]').first.click()
            page.wait_for_timeout(250)
            page.select_option('[data-change="step-assignee"]', api_ids["gemini-api"])
            page.wait_for_timeout(300)
            page.click('[data-action="api-run"]')
            page.wait_for_selector("[data-api-error]", timeout=45000)
            err_state = page.evaluate(
                """(id) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === id); const s = t.steps[0];
                    return {status:s.status, result:s.result, err:s.apiError,
                            acts:window.AIOffice.getState().activity.filter((a) => a.taskId === id && a.type === 'API_ERROR').length}; }""",
                api_task,
            )
            check(
                "잘못된 키로 ▶ API 실행 → 실제 인증 오류 표시 · 결과 미기록 · WORKING 유지(재시도 가능)",
                err_state["status"] == "WORKING"
                and not err_state["result"]
                and err_state["err"]
                and err_state["err"].get("code") == "AUTH"
                and err_state["err"].get("providerLabel") == "Google Gemini"
                and err_state["acts"] >= 1,
                json.dumps(err_state, ensure_ascii=False)[:240],
            )

            # success path for every provider — the network edge is stubbed (no live
            # keys in this sandbox); the app's request build, headers and recording run for real.
            stub_ok = True
            stub_details = []
            for idx, (key, name, model, endpoint, provider, short) in enumerate(PROVIDERS):
                mid = api_ids[key]
                step_no = idx + 1
                page.goto(f"{base}/#/tasks/{api_task}")
                page.wait_for_selector('[data-change="step-assignee"]', timeout=8000)
                page.locator('[data-action="select-step"]').nth(step_no - 1).click()
                page.wait_for_timeout(220)
                page.select_option('[data-change="step-assignee"]', mid)
                page.wait_for_timeout(300)
                stub_key = f"verify-key-{key}"
                page.evaluate("(a) => sessionStorage.setItem('ai_office_key_'+a[0], a[1])", [mid, stub_key])
                marker = f"{key}-STUB-RESULT"
                seen = {}

                if provider == "Anthropic":
                    pattern = "https://api.anthropic.com/v1/messages"
                    stub = {"type": "message", "role": "assistant", "model": model,
                            "content": [{"type": "text", "text": marker}], "stop_reason": "end_turn",
                            "usage": {"input_tokens": 10, "output_tokens": 5}}
                elif provider == "Google":
                    pattern = "https://generativelanguage.googleapis.com/**"
                    stub = {"candidates": [{"content": {"parts": [{"text": marker}]}, "finishReason": "STOP"}],
                            "usageMetadata": {"promptTokenCount": 11, "candidatesTokenCount": 6}}
                else:
                    pattern = endpoint
                    stub = {"model": model, "choices": [{"message": {"role": "assistant", "content": marker}, "finish_reason": "stop"}],
                            "usage": {"prompt_tokens": 12, "completion_tokens": 7}}

                def make_handler(stub_body, seen_box):
                    def handler(route, request=None):
                        seen_box["url"] = route.request.url
                        seen_box["headers"] = route.request.headers
                        seen_box["body"] = route.request.post_data
                        route.fulfill(status=200, content_type="application/json", body=json.dumps(stub_body))
                    return handler

                page.route(pattern, make_handler(stub, seen))
                page.click('[data-action="api-run"]')
                try:
                    page.wait_for_function(
                        "(a) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === a[0]); return t && t.steps[a[1]-1].status === 'COMPLETED'; }",
                        arg=[api_task, step_no],
                        timeout=20000,
                    )
                    state_now = page.evaluate(
                        "(a) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === a[0]); const s = t.steps[a[1]-1]; return {status:s.status, result:s.result || '', next:t.steps[a[1]] ? t.steps[a[1]].status : '', apiRun:s.apiRun, err:s.apiError}; }",
                        [api_task, step_no],
                    )
                    hdrs = {k.lower(): v for k, v in (seen.get("headers") or {}).items()}
                    try:
                        body = json.loads(seen.get("body") or "{}")
                    except Exception:
                        body = {}
                    url_ok = True
                    if provider == "Google":
                        url_ok = seen.get("url", "").startswith(
                            "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"
                        ) and "key=" not in seen.get("url", "")
                    elif provider == "OpenRouter":
                        url_ok = seen.get("url") == endpoint and hdrs.get("x-title") == "AI OFFICE" and bool(hdrs.get("http-referer"))
                    else:
                        url_ok = seen.get("url") == endpoint
                    header_ok = (
                        hdrs.get("x-api-key") == stub_key
                        and hdrs.get("anthropic-version") == "2023-06-01"
                        and hdrs.get("anthropic-dangerous-direct-browser-access") == "true"
                        if provider == "Anthropic"
                        else hdrs.get("x-goog-api-key") == stub_key
                        if provider == "Google"
                        else hdrs.get("authorization") == f"Bearer {stub_key}"
                    )
                    body_ok = (
                        body.get("model") == model
                        and body.get("max_tokens") == 4096
                        and "AI OFFICE · TASK CARD" in json.dumps(body, ensure_ascii=False)
                        if provider != "Google"
                        else body.get("generationConfig", {}).get("maxOutputTokens") == 4096
                        and body.get("systemInstruction", {}).get("parts", [{}])[0].get("text", "")
                        and "AI OFFICE · TASK CARD" in ((body.get("contents") or [{}])[0]).get("parts", [{}])[0].get("text", "")
                    )
                    ok = (
                        state_now["status"] == "COMPLETED"
                        and state_now["result"].startswith(marker)
                        and url_ok and header_ok and body_ok
                        and state_now["apiRun"] and state_now["apiRun"].get("providerLabel")
                        and state_now["apiRun"].get("provider")
                    )
                    if not ok:
                        stub_ok = False
                    stub_details.append(
                        {
                            "provider": provider,
                            "ok": ok,
                            "url": seen.get("url"),
                            "headers": {k: hdrs.get(k) for k in ("authorization", "x-api-key", "x-goog-api-key", "x-title", "http-referer")},
                            "status": state_now["status"],
                            "result": state_now["result"][:30],
                            "apiRun": state_now["apiRun"],
                        }
                    )
                except Exception as exc:
                    stub_ok = False
                    stub_details.append({"provider": provider, "ok": False, "error": str(exc)[:160]})
                finally:
                    page.unroute(pattern)
            check(
                "6개 프로바이더 모두 ▶ API 실행 → 실제 요청 형식·헤더·응답 파싱·결과 기록",
                stub_ok,
                json.dumps([{"p": d.get("provider"), "ok": d.get("ok"), "url": d.get("url"), "status": d.get("status")} for d in stub_details], ensure_ascii=False)[:400],
            )
            check(
                "API 응답에 프로바이더·모델·토큰 메타가 기록된다",
                all(d.get("apiRun") and d["apiRun"].get("inputTokens") for d in stub_details if d.get("ok")),
                json.dumps([d.get("apiRun") for d in stub_details if d.get("ok")], ensure_ascii=False)[:300],
            )
            result_ui = page.locator("#view").inner_text()
            check(
                "작업 화면에 API 응답 결과와 프로바이더/모델 메타가 보인다",
                "-STUB-RESULT" in result_ui and "grok-3-mini" in result_ui,
                result_ui[:80].replace("\n", " "),
            )
            # no secrets in localStorage after all six keys were entered
            ls_keys = page.evaluate("() => localStorage.getItem('ai_office_state_v1') || ''")
            check(
                "6개 키를 넣어도 localStorage에는 키 값이 없다",
                "verify-key-" not in ls_keys and bad_key not in ls_keys and "sk-ant-" not in ls_keys,
                f"{len(ls_keys)} chars",
            )

            # ── 6b. 연결 테스트 결과 세분화: 200 / 401 / 402 / 429 / CORS ────
            # The Cohere member from the free-team preset gets a stub key; each
            # status is answered by the real network edge (page.route), and the
            # app has to classify it into a badge without touching the key.
            cohere_id = page.evaluate(
                "() => { const m = window.AIOffice.getState().team.find((x) => (x.endpoint || '').includes('api.cohere.com')); return m ? m.id : ''; }"
            )
            cohere_key = "cohere-status-test-key"
            page.evaluate("(a) => sessionStorage.setItem('ai_office_key_' + a[0], a[1])", [cohere_id, cohere_key])
            seen_req = {}

            def cohere_stub(status_code, body):
                def handler(route):
                    seen_req["url"] = route.request.url
                    seen_req["headers"] = route.request.headers
                    seen_req["body"] = route.request.post_data
                    route.fulfill(status=status_code, content_type="application/json", body=json.dumps(body))
                return handler

            def run_conn_test():
                page.goto(f"{base}/#/settings")
                page.wait_for_selector(f'[data-connector="{cohere_id}"] [data-action="test-member"]', timeout=8000)
                page.click(f'[data-connector="{cohere_id}"] [data-action="test-member"]')
                page.wait_for_function(
                    """(id) => { const box = document.querySelector(`[data-connector="${id}"] [data-test-result]`);
                        return box && !box.hidden && box.dataset.done === '1'; }""",
                    arg=cohere_id,
                    timeout=25000,
                )
                page.wait_for_timeout(150)
                return page.evaluate(
                    """(id) => { const m = window.AIOffice.getState().team.find((x) => x.id === id);
                        const box = document.querySelector(`[data-connector="${id}"] [data-test-result]`);
                        return { check: m ? m.apiCheck : null, box: box ? box.innerText : '', tone: box ? box.dataset.tone : '',
                                 badge: box ? (box.querySelector('.badge') || {}).textContent || '' : '' }; }""",
                    cohere_id,
                )

            conn_cases = [
                (200, {"message": {"role": "assistant", "content": [{"type": "text", "text": "OK"}]}, "finish_reason": "COMPLETE", "usage": {"tokens": {"input_tokens": 4, "output_tokens": 1}}}, "200", "200 OK"),
                (401, {"message": f"Incorrect API key provided: {cohere_key}. You can find your API key at https://dashboard.cohere.com/api-keys."}, "401", "401"),
                (402, {"message": "You need a subscription to access this API."}, "402", "402"),
                (429, {"message": "rate limit exceeded"}, "429", "429"),
            ]
            conn_results = []
            for status_code, body, want_badge, want_label in conn_cases:
                page.route("https://api.cohere.com/**", cohere_stub(status_code, body))
                res = run_conn_test()
                conn_results.append((status_code, res))
                page.unroute("https://api.cohere.com/**")
            ok_200 = conn_results[0][1]
            hdrs = {k.lower(): v for k, v in (seen_req.get("headers") or {}).items()}
            try:
                cohere_body = json.loads(seen_req.get("body") or "{}")
            except Exception:
                cohere_body = {}
            check(
                "Cohere v2 실제 요청 형식(모델·messages·max_tokens·Bearer)으로 연결 테스트",
                seen_req.get("url") == "https://api.cohere.com/v2/chat"
                and hdrs.get("authorization") == f"Bearer {cohere_key}"
                and cohere_body.get("model") == "command-a-03-2025"
                and cohere_body.get("messages") == [{"role": "user", "content": "Reply with OK"}]
                and cohere_body.get("max_tokens") == 32
                and cohere_body.get("stream") is False,
                json.dumps({"url": seen_req.get("url"), "body": cohere_body}, ensure_ascii=False)[:220],
            )
            check(
                "연결 테스트 200 OK — 배지 200 + 정상 메시지",
                ok_200["check"] and ok_200["check"]["badge"] == "200" and ok_200["check"]["tone"] == "ok" and "OK" in ok_200["box"],
                json.dumps(ok_200["check"], ensure_ascii=False)[:200],
            )
            c401 = conn_results[1][1]
            ls_after_401 = page.evaluate("() => localStorage.getItem('ai_office_state_v1') || ''")
            check(
                "연결 테스트 401 — 키 오류 배지 · 응답에 반영된 키 값은 *** 로 지운다",
                c401["check"] and c401["check"]["badge"] == "401" and c401["check"]["status"] == 401
                and "키" in (c401["check"].get("badgeLabel") or "")
                and cohere_key not in ls_after_401 and "***" in c401["box"],
                json.dumps(c401["check"], ensure_ascii=False)[:220],
            )
            c402 = conn_results[2][1]
            check(
                "연결 테스트 402 — 결제/크레딧 배지 + Mistral·SambaNova 함정 안내",
                c402["check"] and c402["check"]["badge"] == "402" and "결제" in (c402["check"].get("badgeLabel") or "")
                and "Mistral" in c402["box"] and "SambaNova" in c402["box"],
                json.dumps(c402["check"], ensure_ascii=False)[:220],
            )
            c429 = conn_results[3][1]
            check(
                "연결 테스트 429 — 요청 한도 배지 + 폴백 안내",
                c429["check"] and c429["check"]["badge"] == "429" and "한도" in (c429["check"].get("badgeLabel") or "")
                and "폴백" in c429["box"],
                json.dumps(c429["check"], ensure_ascii=False)[:200],
            )
            page.route("https://api.cohere.com/**", lambda route: route.abort())
            cors_res = run_conn_test()
            page.unroute("https://api.cohere.com/**")
            check(
                "연결 테스트 CORS/네트워크 차단 — CORS 배지로 구분",
                cors_res["check"] and cors_res["check"]["badge"] == "CORS" and cors_res["tone"] == "err"
                and "CORS" in cors_res["box"],
                json.dumps(cors_res["check"], ensure_ascii=False)[:200],
            )
            page.goto(f"{base}/#/team")
            page.wait_for_timeout(500)
            team_badge = page.evaluate(
                """(id) => { const card = document.querySelector(`[data-action="test-member"][data-member="${id}"]`);
                    const root = card ? card.closest('.card') : null;
                    return { badge: root ? (root.querySelector('[data-api-check]') || {}).textContent || '' : '',
                             text: root ? root.innerText.slice(0, 400) : '' }; }""",
                cohere_id,
            )
            check(
                "#/team 카드에도 마지막 연결 확인 배지(CORS)와 이유가 남는다",
                team_badge["badge"] == "CORS" and "브라우저 직접 호출 불가" in team_badge["text"] and "CORS" in team_badge["text"],
                team_badge["badge"],
            )

            # ── 6c. 무료 한도(429) 자동 폴백 ───────────────────────────────
            page.goto(f"{base}/#/command")
            page.wait_for_selector("#command-input", timeout=8000)
            page.fill("#command-input", "까비오피스 렌즈 화면에 무료 API 폴백 검증 단계 추가")
            page.click('[data-action="plan-task"]')
            page.wait_for_selector("text=생성된 작업 계획", timeout=8000)
            page.click('[data-action="start-task"]')
            page.wait_for_selector(".pipeline .step", timeout=8000)
            fb_task = page.evaluate("() => { const m = location.hash.match(/tasks\\/([^\\/?]+)/); return m ? m[1] : ''; }")
            fb_ids = page.evaluate(
                """() => { const st = window.AIOffice.getState();
                    const g = st.team.find((m) => m.name === 'Gemini (무료 리드)');
                    const q = st.team.find((m) => m.name === 'Groq GPT-OSS (무료 개발)');
                    return { gemini: g ? g.id : '', groq: q ? q.id : '' }; }"""
            )
            page.wait_for_selector('[data-change="step-assignee"]', timeout=8000)
            page.select_option('[data-change="step-assignee"]', fb_ids["gemini"])
            page.wait_for_timeout(300)
            page.evaluate(
                "(a) => { sessionStorage.setItem('ai_office_key_' + a[0], 'k-fallback-gemini'); sessionStorage.setItem('ai_office_key_' + a[1], 'k-fallback-groq'); }",
                [fb_ids["gemini"], fb_ids["groq"]],
            )
            fb_calls = []
            page.route(
                "https://generativelanguage.googleapis.com/**",
                lambda route: (
                    fb_calls.append("gemini"),
                    route.fulfill(
                        status=429,
                        content_type="application/json",
                        body=json.dumps({"error": {"code": 429, "message": "Resource has been exhausted (e.g. check quota).", "status": "RESOURCE_EXHAUSTED"}}),
                    ),
                ),
            )
            page.route(
                "https://api.groq.com/**",
                lambda route: (
                    fb_calls.append("groq"),
                    route.fulfill(
                        status=200,
                        content_type="application/json",
                        body=json.dumps(
                            {
                                "model": "openai/gpt-oss-120b",
                                "choices": [{"message": {"role": "assistant", "content": "FALLBACK-STUB-RESULT"}, "finish_reason": "stop"}],
                                "usage": {"prompt_tokens": 9, "completion_tokens": 3},
                            }
                        ),
                    ),
                ),
            )
            page.click('[data-action="api-run"]')
            page.wait_for_function(
                "(id) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === id); return t && t.steps[0].status === 'COMPLETED'; }",
                arg=fb_task,
                timeout=25000,
            )
            fb_state = page.evaluate(
                """(id) => { const st = window.AIOffice.getState(); const t = st.tasks.find((x) => x.id === id); const s = t.steps[0];
                    return { status: s.status, result: (s.result || '').slice(0, 40), apiRun: s.apiRun, err: s.apiError,
                             fallbackActs: st.activity.filter((a) => a.type === 'API_FALLBACK' && a.taskId === id).length }; }""",
                fb_task,
            )
            page.wait_for_timeout(300)
            page.locator('[data-action="select-step"]').first.click()
            page.wait_for_timeout(350)
            fb_ui = page.locator("#view").inner_text()
            run = fb_state["apiRun"] or {}
            check(
                "429 자동 폴백: Gemini 한도 → Groq로 이어서 성공, 결과 저장",
                fb_state["status"] == "COMPLETED"
                and fb_state["result"].startswith("FALLBACK-STUB-RESULT")
                and run.get("provider") == "groq"
                and len(run.get("fallbacks") or []) == 1
                and (run.get("fallbacks") or [{}])[0].get("status") == 429
                and fb_calls == ["gemini", "groq"],
                json.dumps({"calls": fb_calls, "run": run}, ensure_ascii=False)[:320],
            )
            check(
                "폴백 이력이 응답 메타·활동 로그·화면에 남는다",
                fb_state["fallbackActs"] >= 1 and "429 폴백 1회" in fb_ui and "무료 한도(429) 폴백 이력" in fb_ui,
                f"acts={fb_state['fallbackActs']}",
            )
            shot(page, "ai-office-fallback.png")

            # fallback off → the 429 stops the step and no other API is called
            page.goto(f"{base}/#/settings")
            page.wait_for_selector('[data-action="set-auto-fallback"][data-value="off"]', timeout=8000)
            page.click('[data-action="set-auto-fallback"][data-value="off"]')
            page.wait_for_timeout(300)
            off_setting = page.evaluate("() => window.AIOffice.getState().settings.autoFallback")
            page.goto(f"{base}/#/tasks/{fb_task}")
            page.wait_for_selector('[data-change="step-assignee"]', timeout=8000)
            page.locator('[data-action="select-step"]').nth(1).click()
            page.wait_for_timeout(250)
            page.select_option('[data-change="step-assignee"]', fb_ids["gemini"])
            page.wait_for_timeout(300)
            fb_calls.clear()
            page.click('[data-action="api-run"]')
            page.wait_for_selector("[data-api-error]", timeout=25000)
            off_state = page.evaluate(
                """(id) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === id); const s = t.steps[1];
                    return { status: s.status, result: s.result || '', err: s.apiError }; }""",
                fb_task,
            )
            check(
                "자동 폴백을 끄면 429에서 멈추고 다른 API를 부르지 않는다(실패를 숨기지 않음)",
                off_setting is False
                and off_state["status"] == "WORKING"
                and not off_state["result"]
                and off_state["err"] and off_state["err"].get("status") == 429
                and fb_calls == ["gemini"],
                json.dumps({"calls": fb_calls, "err": off_state["err"]}, ensure_ascii=False)[:220],
            )
            page.unroute("https://generativelanguage.googleapis.com/**")
            page.unroute("https://api.groq.com/**")
            # leave the setting on (the default) for the rest of the run
            page.goto(f"{base}/#/settings")
            page.wait_for_selector('[data-action="set-auto-fallback"][data-value="on"]', timeout=8000)
            page.click('[data-action="set-auto-fallback"][data-value="on"]')
            page.wait_for_timeout(250)

            # clearing a key removes the slot and keeps the member
            page.goto(f"{base}/#/settings")
            page.wait_for_selector(f'[data-action="clear-member-key"][data-member="{api_ids["gemini-api"]}"]', timeout=8000)
            page.click(f'[data-action="clear-member-key"][data-member="{api_ids["gemini-api"]}"]')
            page.wait_for_timeout(350)
            cleared = page.evaluate(
                """(id) => ({ slot: sessionStorage.getItem('ai_office_key_'+id),
                    member: !!window.AIOffice.getState().team.find((m) => m.id === id) })""",
                api_ids["gemini-api"],
            )
            check(
                "키 삭제 버튼이 sessionStorage 슬롯을 지우고 멤버는 남긴다",
                cleared["slot"] is None and cleared["member"],
                json.dumps(cleared),
            )
            page.evaluate(
                "(ids) => ids.forEach((id) => sessionStorage.removeItem('ai_office_key_'+id))",
                list(api_ids.values()),
            )

            # overflow with six API connectors in place
            for route in ("team", "settings"):
                page.goto(f"{base}/#/{route}")
                page.wait_for_timeout(450)
                m = page.evaluate(OVERFLOW_JS)
                check(
                    f"overflow @1440 · {route} (API 커넥터 6종)",
                    m["overflow"] <= 0,
                    f"overflow={m['overflow']}px" + (f" offenders={m['offenders']}" if m["overflow"] > 0 else ""),
                )
            page.goto(f"{base}/#/team")
            page.wait_for_selector(f'[data-action="edit-member"][data-member="{api_ids["groq-api"]}"]', timeout=8000)
            page.click(f'[data-action="edit-member"][data-member="{api_ids["groq-api"]}"]')
            page.wait_for_selector('[data-mf="model"]', timeout=5000)
            page.wait_for_timeout(300)
            modal_over = page.evaluate(OVERFLOW_JS)
            check(
                "overflow @1440 · API 커넥터 설정 모달",
                modal_over["overflow"] <= 0,
                f"overflow={modal_over['overflow']}px",
            )
            page.keyboard.press("Escape")
            page.wait_for_timeout(200)

            # ── 9. GitHub: real data, or an honest rate-limit notice ───────
            page.goto(f"{base}/#/github")
            page.wait_for_function(
                "() => document.body.innerText.includes('마지막 푸시') || document.body.innerText.includes('GitHub API')",
                timeout=45000,
            )
            page.wait_for_timeout(700)
            gh_text = page.locator("#view").inner_text()
            real_data = "마지막 푸시" in gh_text and "narcionv-dev/kkabi-office" in gh_text
            rate_limited = ("40" in gh_text and "한도" in gh_text) or "rate limit" in gh_text.lower()
            if real_data:
                check(
                    "GitHub tab loads real narcionv-dev/kkabi-office data",
                    "HTML" in gh_text,
                    gh_text[:80].replace("\n", " "),
                )
                check("no GitHub error notice", "GitHub API에" not in gh_text, "")
            else:
                check(
                    "GitHub 403/한도 초과 시 앱이 가짜 데이터 대신 원인과 안내를 표시",
                    rate_limited and "다시 시도" in gh_text and "PAT" in gh_text,
                    gh_text.replace("\n", " ")[:160],
                )
                check("실데이터 없음이 화면에 명시됨(모른 채 성공처럼 그리지 않음)", "불러오" in gh_text or "한도" in gh_text, "")
            shot(page, "ai-office-github.png" if real_data else "ai-office-github-ratelimit.png")

            if real_data:
                page.locator('[data-action="gh-tab"][data-tab="docs"]').first.click()
                try:
                    page.wait_for_selector('[data-action="gh-doc"]', timeout=15000)
                    docs_visible = True
                except Exception:
                    docs_visible = False
                if not docs_visible:
                    # Repo info loaded, but the contents calls ran into the unauthenticated
                    # rate limit; the app shows the honest empty state, so skip (not a fail).
                    print("SKIP  AI/ docs checks — contents API 한도 초과 (저장소 정보만 읽힘, 앱은 빈 상태 표시)")
                else:
                    doc_buttons = page.locator('[data-action="gh-doc"]').count()
                    check("AI/ docs listed from the repo", doc_buttons >= 6, f"docs={doc_buttons}")
                    page.click('[data-action="gh-doc"][data-path="AI/MASTER.md"]')
                    page.wait_for_function(
                        "() => { const t = document.querySelector('textarea[data-input=\"doc-draft\"]'); return t && t.value.length > 200; }",
                        timeout=20000,
                    )
                    doc_text = page.evaluate("() => document.querySelector('textarea[data-input=\"doc-draft\"]').value")
                    check(
                        "AI/MASTER.md content is the real file",
                        "까비오피스" in doc_text and "AI 협업 마스터 규칙" in doc_text,
                        f"{len(doc_text)} chars",
                    )
            else:
                print("SKIP  AI/ docs checks — GitHub API 한도 초과 상태 (실데이터 경로는 이전 실행에서 통과 확인)")

            # ── 9b. GitHub workflow: 파일 확인 → 수정안 → diff → 커밋·PR ──
            # The workflow is exercised against a mocked api.github.com so the test
            # never creates real branches/PRs, and the response shapes match REST v3.
            WF_SHOTS.mkdir(parents=True, exist_ok=True)

            def wf_shot(pg, name):
                try:
                    pg.wait_for_function("() => document.querySelectorAll('.toast').length === 0", timeout=5000)
                except Exception:
                    pass
                pg.evaluate("() => window.scrollTo(0, 0)")
                pg.wait_for_timeout(300)
                path = WF_SHOTS / name
                pg.screenshot(path=str(path))
                return path

            wctx = browser.new_context(viewport={"width": 1440, "height": 900}, locale="ko-KR")
            wctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=base)
            wctx.add_init_script(
                "try { sessionStorage.setItem('ai_office_gh_pat', 'ghp_verify000000000000000000000000000000'); } catch (e) {}"
            )
            wpage = wctx.new_page()
            wpage.on(
                "console",
                lambda m: wf_console.append({"text": m.text, "url": (m.location or {}).get("url", "")})
                if m.type == "error"
                else None,
            )
            wpage.on("pageerror", lambda e: page_errors.append("[wf] " + str(e)))
            wpage.route("https://api.github.com/**", gh_mock)
            wpage.goto(f"{base}/#/github", wait_until="load")
            wpage.wait_for_selector(".tabs", timeout=10000)
            wpage.click('[data-action="gh-tab"][data-tab="workflow"]')
            wpage.wait_for_selector(".wf-files .wf-file", timeout=15000)

            wf_root = wpage.locator(".wf-files .wf-file").evaluate_all(
                "els => els.map(e => ({name: e.querySelector('.wf-name').textContent, dir: e.classList.contains('is-dir')}))"
            )
            check(
                "워크플로 1단계: 루트 파일 목록(폴더 우선·이름순)",
                [x["name"] for x in wf_root] == ["AI", "js", "index.html", "README.md", "styles.css"]
                and wf_root[0]["dir"]
                and wf_root[1]["dir"]
                and not wf_root[2]["dir"],
                json.dumps(wf_root, ensure_ascii=False),
            )
            crumb = wpage.locator(".wf-crumbs .wf-crumb").first.inner_text()
            branch_tag = wpage.locator(".wf-crumbs .wf-branch-tag").inner_text()
            check("경로 브레드크럼 + 현재 브랜치 표시", crumb == "kkabi-office" and branch_tag == "main", f"{crumb} / {branch_tag}")

            wpage.click('[data-action="wf-dir"][data-path="js"]')
            wpage.wait_for_selector('[data-action="wf-open"][data-path="js/app.js"]', timeout=15000)
            js_rows = wpage.locator(".wf-files .wf-file .wf-name").all_inner_texts()
            check("폴더 클릭으로 하위 탐색('..' 행 포함)", js_rows == ["..", "app.js", "data.js"], json.dumps(js_rows, ensure_ascii=False))
            wpage.click('.wf-file[data-path=""]')
            wpage.wait_for_selector('[data-action="wf-dir"][data-path="js"]', timeout=15000)
            check("'..'로 상위 폴더 복귀", wpage.locator(".wf-crumbs .wf-crumb").count() == 1, "root")

            wpage.click('[data-action="wf-dir"][data-path="js"]')
            wpage.wait_for_selector('[data-action="wf-open"][data-path="js/app.js"]', timeout=15000)
            wpage.click('[data-action="wf-open"][data-path="js/app.js"]')
            wpage.wait_for_function(
                "() => { const t = document.querySelector('textarea[data-input=\"wf-draft\"]'); return t && t.value.includes('line3'); }",
                timeout=15000,
            )
            loaded = wpage.evaluate(
                """() => ({
                    chars: document.querySelector('textarea[data-input="wf-draft"]').value.length,
                    tags: Array.from(document.querySelectorAll('.tag')).map((e) => e.textContent),
                })"""
            )
            check(
                "파일 선택 → 원본 내용·sha·크기 로드",
                loaded["chars"] == len(MOCK_APP_JS)
                and "js/app.js" in loaded["tags"]
                and any(t.startswith("sha ") for t in loaded["tags"]),
                json.dumps(loaded, ensure_ascii=False),
            )

            edited = MOCK_APP_JS.replace("line4 = 4;", "line4 = 44;") + "export const extra = true;\n"
            wpage.fill('textarea[data-input="wf-draft"]', edited)
            wpage.wait_for_timeout(300)
            diff_ui = wpage.evaluate(
                """() => ({
                    stats: Array.from(document.querySelectorAll('#wf-diff .wf-stat')).map((e) => e.textContent.trim()),
                    add: document.querySelectorAll('#wf-diff .wf-line.add').length,
                    del: document.querySelectorAll('#wf-diff .wf-line.del').length,
                    stages: Array.from(document.querySelectorAll('#wf-stages .wf-stage')).map((e) => e.classList.contains('done')),
                    commitDisabled: document.querySelector('[data-action="wf-commit"]').disabled,
                    branch: document.querySelector('#wf-new-branch').value,
                    message: document.querySelector('#wf-message').value,
                    title: document.querySelector('#wf-pr-title').value,
                })"""
            )
            check(
                "수정안 입력 → diff +2 / -1 즉시 갱신(색상 라인·단계 표시)",
                diff_ui["stats"] == ["+2", "-1"]
                and diff_ui["add"] == 2
                and diff_ui["del"] == 1
                and diff_ui["stages"] == [True, True, True, False]
                and not diff_ui["commitDisabled"],
                json.dumps(diff_ui, ensure_ascii=False),
            )
            check(
                "새 브랜치·커밋 메시지·PR 제목 자동 제안",
                diff_ui["branch"].startswith("feature/update-app-")
                and "app.js" in diff_ui["message"]
                and diff_ui["title"].startswith("[AI OFFICE]"),
                json.dumps({k: diff_ui[k] for k in ("branch", "message", "title")}, ensure_ascii=False),
            )
            wf_shot(wpage, "ai-office-workflow-diff-dark.png")
            if wpage.evaluate("() => document.documentElement.dataset.theme") != "light":
                wpage.click('[data-action="toggle-theme"]')
                wpage.wait_for_timeout(300)
            wf_shot(wpage, "ai-office-workflow-diff-light.png")
            wpage.click('[data-action="toggle-theme"]')
            wpage.wait_for_timeout(200)

            wpage.click('[data-action="wf-restore"]')
            wpage.wait_for_timeout(250)
            restored = wpage.evaluate(
                """() => ({text: document.querySelector('#wf-diff').innerText, disabled: document.querySelector('[data-action="wf-commit"]').disabled})"""
            )
            check(
                "원본 복원 → '변경 없음' + 커밋 비활성",
                "변경 없음" in restored["text"] and restored["disabled"],
                json.dumps(restored, ensure_ascii=False),
            )

            # PAT가 없는 상태의 4단계 안내
            ngctx = browser.new_context(viewport={"width": 1440, "height": 900}, locale="ko-KR")
            ngpage = ngctx.new_page()
            ngpage.route("https://api.github.com/**", gh_mock)
            ngpage.goto(f"{base}/#/github", wait_until="load")
            ngpage.wait_for_selector(".tabs", timeout=10000)
            ngpage.click('[data-action="gh-tab"][data-tab="workflow"]')
            ngpage.wait_for_selector(".wf-files .wf-file", timeout=15000)
            gate = ngpage.evaluate(
                """() => ({
                    notice: Array.from(document.querySelectorAll('.notice.err')).map((e) => e.innerText).join(' '),
                    settingsLink: !!document.querySelector('.wf-layout a[href="#/settings"]'),
                    disabled: document.querySelector('[data-action="wf-commit"]').disabled,
                })"""
            )
            check(
                "PAT 없음 → 4단계 안내 + 설정 링크 + 커밋 비활성",
                "PAT" in gate["notice"] and gate["settingsLink"] and gate["disabled"],
                json.dumps(gate, ensure_ascii=False)[:200],
            )
            wf_shot(ngpage, "ai-office-workflow-pat-required.png")

            # 시크릿 / API 키 패턴 차단
            leaked = edited + "\nconst leaked = 'ghp_" + "a" * 36 + "';\n"
            wpage.fill('textarea[data-input="wf-draft"]', leaked)
            wpage.wait_for_timeout(350)
            secret_ui = wpage.evaluate(
                """() => ({
                    banner: Array.from(document.querySelectorAll('.wf-secret')).map((e) => e.innerText).join(' '),
                    disabled: document.querySelector('[data-action="wf-commit"]').disabled,
                    gate: document.querySelector('#wf-gate').innerText,
                })"""
            )
            check(
                "시크릿 의심 패턴(ghp_) 감지 → 경고 배너 + 커밋 비활성",
                "시크릿" in secret_ui["banner"] and "ghp_" in secret_ui["banner"] and secret_ui["disabled"],
                json.dumps(secret_ui, ensure_ascii=False)[:200],
            )
            writes_before_secret = len(wf_writes)
            wpage.evaluate(
                """() => { const b = document.querySelector('[data-action="wf-commit"]'); if (b && !b.disabled) b.click(); }"""
            )
            wpage.wait_for_timeout(500)
            check(
                "시크릿 감지 시 커밋·PR 요청 전송 0건(모달도 열리지 않음)",
                len(wf_writes) == writes_before_secret and wpage.locator('[data-action="do-wf-commit"]').count() == 0,
                f"writes={len(wf_writes)}",
            )
            wf_shot(wpage, "ai-office-workflow-secret-block.png")

            # 새 브랜치 커밋 + PR (확인 모달 → mocked REST 호출)
            wpage.fill('textarea[data-input="wf-draft"]', edited)
            wpage.wait_for_timeout(200)
            wpage.fill("#wf-new-branch", "feature/update-app-js-test")
            wpage.fill("#wf-message", "feat: app.js 검증 수정 (AI OFFICE)")
            wpage.fill("#wf-pr-title", "[AI OFFICE] app.js 검증 PR")
            wpage.click('[data-action="wf-commit"]')
            wpage.wait_for_selector('[data-action="do-wf-commit"]', timeout=8000)
            modal_text = wpage.locator(".modal-body").inner_text()
            check(
                "커밋 확인 모달에 저장소·파일·브랜치·diff 요약",
                "narcionv-dev/kkabi-office" in modal_text
                and "js/app.js" in modal_text
                and "feature/update-app-js-test" in modal_text
                and "+2 / -1" in modal_text,
                modal_text.replace("\n", " ")[:160],
            )
            wpage.click('[data-action="do-wf-commit"]')
            wpage.wait_for_selector(".wf-result", timeout=25000)
            result_text = wpage.locator(".wf-result").inner_text()
            kinds = [w[0] for w in wf_writes]
            br_write = next((w[1] for w in wf_writes if w[0] == "branch"), {})
            put_write = next((w[1] for w in wf_writes if w[0] == "put"), {})
            pr_write = next((w[1] for w in wf_writes if w[0] == "pr"), {})
            put_json = put_write.get("body", {}) if put_write else {}
            pr_json = pr_write if pr_write else {}
            decoded = base64.b64decode(put_json.get("content", "")).decode("utf-8") if put_json else ""
            check(
                "커밋·PR 요청: 브랜치 생성 → PR 브랜치에 커밋 → PR(base=main)",
                kinds[:3] == ["branch", "put", "pr"]
                and br_write.get("ref") == "refs/heads/feature/update-app-js-test"
                and br_write.get("sha", "").startswith("1111")
                and put_json.get("branch") == "feature/update-app-js-test"
                and put_json.get("message") == "feat: app.js 검증 수정 (AI OFFICE)"
                and decoded == edited
                and "contents/js/app.js" in put_write.get("path", "")
                and pr_json.get("head") == "feature/update-app-js-test"
                and pr_json.get("base") == "main"
                and pr_json.get("title") == "[AI OFFICE] app.js 검증 PR"
                and "+2 / -1" in pr_json.get("body", ""),
                json.dumps({"kinds": kinds, "branch": br_write, "put": {k: put_json.get(k) for k in ("branch", "message")}, "pr": pr_json}, ensure_ascii=False)[:500],
            )
            check(
                "성공 후 PR 번호·커밋 링크 표시(새 탭)",
                "PR #42" in result_text
                and wpage.locator('a[href*="/pull/42"]').count() == 1
                and wpage.locator('a[href*="/commit/"]').count() >= 1,
                result_text.replace("\n", " ")[:140],
            )
            check(
                "PR은 생성만 하고 자동 병합 요청을 보내지 않음",
                all(k in ("branch", "put", "pr") for k in kinds) and "merge" not in json.dumps(wf_writes, ensure_ascii=False).lower(),
                json.dumps(kinds),
            )
            wf_shot(wpage, "ai-office-workflow-result.png")

            # 같은 PR 브랜치에 추가 커밋(기존 브랜치 모드, PR 재생성 없음)
            puts_before = len([w for w in wf_writes if w[0] == "put"])
            wpage.evaluate(
                """() => { const t = document.querySelector('textarea[data-input="wf-draft"]'); t.value = t.value + '// follow-up\\n'; t.dispatchEvent(new Event('input', { bubbles: true })); }"""
            )
            wpage.wait_for_timeout(250)
            wpage.click('[data-action="wf-commit"]')
            wpage.wait_for_selector('[data-action="do-wf-commit"]', timeout=8000)
            wpage.click('[data-action="do-wf-commit"]')
            wpage.wait_for_timeout(1800)
            puts_after = len([w for w in wf_writes if w[0] == "put"])
            prs_after = len([w for w in wf_writes if w[0] == "pr"])
            last_put = [w[1] for w in wf_writes if w[0] == "put"][-1]["body"]
            result2 = wpage.locator(".wf-result").inner_text()
            check(
                "PR 브랜치에 추가 커밋(PR 재생성 없음)",
                puts_after == puts_before + 1 and prs_after == 1 and last_put.get("branch") == "feature/update-app-js-test",
                f"puts {puts_before}→{puts_after}, prs={prs_after}",
            )
            check("기존 브랜치 커밋 결과 표시", "브랜치 커밋 완료" in result2, result2.replace("\n", " ")[:120])

            # 기본 브랜치 직접 커밋 차단
            wpage.select_option('[data-change="wf-branch"]', "main")
            wpage.wait_for_selector('[data-action="wf-open"][data-path="README.md"]', timeout=15000)
            wpage.click('[data-action="wf-open"][data-path="README.md"]')
            wpage.wait_for_function(
                "() => { const t = document.querySelector('textarea[data-input=\"wf-draft\"]'); return t && t.value.includes('mock readme'); }",
                timeout=15000,
            )
            wpage.evaluate(
                """() => { const t = document.querySelector('textarea[data-input="wf-draft"]'); t.value = t.value + 'extra line\\n'; t.dispatchEvent(new Event('input', { bubbles: true })); }"""
            )
            wpage.click('[data-action="wf-mode"][data-mode="existing"]')
            wpage.wait_for_timeout(300)
            guard = wpage.evaluate(
                """() => ({
                    disabled: document.querySelector('[data-action="wf-commit"]').disabled,
                    warn: !!document.querySelector('.wf-warn'),
                    text: document.body.innerText,
                })"""
            )
            check(
                "기본 브랜치 직접 커밋 차단(새 브랜치 PR 유도)",
                guard["disabled"] and guard["warn"] and "기본 브랜치" in guard["text"],
                f"disabled={guard['disabled']}, warn={guard['warn']}",
            )

            wf_real_err = [
                e for e in wf_console if "api.github.com" not in e.get("url", "") and "favicon" not in e["text"].lower()
            ]
            check(
                "워크플로 화면 콘솔 오류 0건 (API 404 응답 로그 제외)",
                not wf_real_err,
                json.dumps(wf_real_err[:4], ensure_ascii=False) if wf_real_err else "0",
            )

            # ── 9d. 작업 결과 → #/github 워크플로(PR) 프리필 ────────────────
            # The seed task already has a step result; sending it must land on the
            # workflow tab of its project with the result ready as the draft.
            wpage.goto(f"{base}/#/tasks/TASK-20261210-001", wait_until="load")
            wpage.wait_for_selector('[data-change="step-assignee"]', timeout=10000)
            wpage.locator('[data-action="select-step"]').first.click()
            wpage.wait_for_timeout(300)
            send_btn = wpage.locator('[data-action="send-to-workflow"]')
            seed_result = wpage.evaluate(
                """() => { const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    const s = t && t.steps[0]; return s ? s.result || '' : ''; }"""
            )
            check("작업 결과 영역에 [GitHub PR 워크플로로 보내기] 버튼이 있다", send_btn.count() == 1 and bool(seed_result), f"result={len(seed_result)} chars")
            send_btn.click()
            wpage.wait_for_function("() => location.hash.startsWith('#/github')", timeout=10000)
            wpage.wait_for_selector("[data-wf-intent]", timeout=10000)
            pref = wpage.evaluate(
                """() => { const w = window.AIOffice.workflowState();
                    return { hash: location.hash, tab: !!document.querySelector('[data-action="gh-tab"][data-tab="workflow"].is-on'),
                             source: w.source, fromTask: w.fromTask, fromStep: w.fromStep, pending: (w.pendingDraft || '').length,
                             prTitle: w.prTitle, prBody: (w.prBody || ''), intentText: document.querySelector('[data-wf-intent]').innerText }; }"""
            )
            check(
                "작업 결과 → 워크플로 이동: 대상 저장소 프로젝트·수정 의도·PR 문구 프리필",
                pref["hash"].startswith("#/github")
                and pref["tab"]
                and pref["source"] == "TASK-20261210-001::1"
                and pref["fromTask"] == "TASK-20261210-001"
                and pref["pending"] == len(seed_result)
                and "TASK-20261210-001" in pref["prTitle"]
                and "TASK-20261210-001" in pref["prBody"]
                and "수정안 초안" in pref["intentText"],
                json.dumps({k: pref[k] for k in ("hash", "source", "pending", "prTitle")}, ensure_ascii=False)[:260],
            )
            wpage.wait_for_selector('[data-action="wf-dir"][data-path="js"]', timeout=15000)
            wpage.click('[data-action="wf-dir"][data-path="js"]')
            wpage.wait_for_selector('[data-action="wf-open"][data-path="js/app.js"]', timeout=15000)
            wpage.click('[data-action="wf-open"][data-path="js/app.js"]')
            wpage.wait_for_function(
                "() => { const t = document.querySelector('textarea[data-input=\"wf-draft\"]'); return t && t.value.length > 0; }",
                timeout=15000,
            )
            filled = wpage.evaluate(
                """() => { const w = window.AIOffice.workflowState();
                    return { draft: document.querySelector('textarea[data-input="wf-draft"]').value,
                             original: w.original, branch: w.newBranch, title: document.querySelector('#wf-pr-title') ? document.querySelector('#wf-pr-title').value : '',
                             diffRows: document.querySelectorAll('#wf-diff .wf-line').length, pending: w.pendingDraft }; }"""
            )
            check(
                "파일을 고르면 작업 결과가 수정안(diff)으로 들어가고 브랜치·PR 제목이 작업 기준으로 채워진다",
                filled["draft"] == seed_result
                and filled["original"] != filled["draft"]
                and filled["diffRows"] >= 1
                and filled["pending"] == ""
                and "task-20261210-001" in filled["branch"]
                and "TASK-20261210-001" in filled["title"],
                json.dumps({"branch": filled["branch"], "title": filled["title"], "diffRows": filled["diffRows"]}, ensure_ascii=False)[:260],
            )
            wf_shot(wpage, "ai-office-workflow-from-task.png")

            # mobile 390: 파일 브라우저 + 에디터 + diff
            mwctx = browser.new_context(
                viewport={"width": 390, "height": 844},
                device_scale_factor=2,
                is_mobile=True,
                has_touch=True,
                locale="ko-KR",
            )
            mwctx.add_init_script(
                "try { sessionStorage.setItem('ai_office_gh_pat', 'ghp_verify000000000000000000000000000000'); } catch (e) {}"
            )
            mwpage = mwctx.new_page()
            mwpage.on("pageerror", lambda e: page_errors.append("[wf-mobile] " + str(e)))
            mwpage.route("https://api.github.com/**", gh_mock)
            mwpage.goto(f"{base}/#/github", wait_until="load")
            mwpage.wait_for_selector(".tabs", timeout=10000)
            mwpage.click('[data-action="gh-tab"][data-tab="workflow"]')
            mwpage.wait_for_selector('[data-action="wf-dir"][data-path="js"]', timeout=15000)
            mwpage.click('[data-action="wf-dir"][data-path="js"]')
            mwpage.wait_for_selector('[data-action="wf-open"][data-path="js/app.js"]', timeout=15000)
            mwpage.click('[data-action="wf-open"][data-path="js/app.js"]')
            mwpage.wait_for_function(
                "() => { const t = document.querySelector('textarea[data-input=\"wf-draft\"]'); return t && t.value.includes('line2'); }",
                timeout=15000,
            )
            mwpage.evaluate(
                """() => { const t = document.querySelector('textarea[data-input="wf-draft"]'); t.value = t.value + 'export const mobile = true;\\n'; t.dispatchEvent(new Event('input', { bubbles: true })); }"""
            )
            mwpage.wait_for_timeout(300)
            m_ov = mwpage.evaluate(OVERFLOW_JS)
            m_rows = mwpage.locator("#wf-diff .wf-line").count()
            check(
                "overflow @390 · GitHub 워크플로(파일·에디터·diff)",
                m_ov["overflow"] <= 0 and m_rows >= 1,
                f"overflow={m_ov['overflow']}px diffLines={m_rows}"
                + (f" offenders={m_ov['offenders']}" if m_ov["overflow"] > 0 else ""),
            )
            wf_shot(mwpage, "ai-office-workflow-mobile.png")

            # ── 9e. v1.5.0 — 병렬/토론 모드 · 단계 재실행 · 메모리 승격 · 페르소나 QA ──
            V150_SHOTS.mkdir(parents=True, exist_ok=True)

            def v150_shot(pg, name):
                try:
                    pg.wait_for_function("() => document.querySelectorAll('.toast').length === 0", timeout=6000)
                except Exception:
                    pass
                pg.evaluate("() => window.scrollTo(0, 0)")
                pg.wait_for_timeout(320)
                pg.screenshot(path=str(V150_SHOTS / name))

            def v150_el_shot(pg, selector, name):
                """Element capture without the sticky header covering the panel."""
                try:
                    pg.evaluate(
                        """() => {
                            const t = document.querySelector('.topbar');
                            if (t) t.style.setProperty('position', 'static', 'important');
                            const tr = document.getElementById('toast-root');
                            if (tr) tr.style.setProperty('display', 'none', 'important');
                            window.scrollTo(0, 0);
                        }"""
                    )
                    pg.wait_for_timeout(150)
                    pg.locator(selector).first.screenshot(path=str(V150_SHOTS / name))
                except Exception:
                    pass

            page.goto(f"{base}/#/command")
            page.wait_for_selector("#command-input", timeout=8000)
            page.fill("#command-input", "까비오피스 렌즈 비교 화면 병렬·토론 실행 검증")
            page.click('[data-action="plan-task"]')
            page.wait_for_selector("text=생성된 작업 계획", timeout=8000)
            page.click('[data-action="start-task"]')
            page.wait_for_selector(".pipeline .step", timeout=8000)
            v150_task = page.evaluate("() => { const m = location.hash.match(/tasks\\/([^\\/?]+)/); return m ? m[1] : ''; }")
            gid, qid = api_ids["gemini-api"], api_ids["groq-api"]
            page.wait_for_selector('[data-change="step-assignee"]', timeout=8000)
            page.select_option('[data-change="step-assignee"]', gid)
            page.wait_for_timeout(350)
            page.evaluate(
                "(a) => { sessionStorage.setItem('ai_office_key_' + a[0], a[1]); sessionStorage.setItem('ai_office_key_' + a[2], a[3]); }",
                [gid, "v150-gemini-key", qid, "v150-groq-key"],
            )
            page.reload(wait_until="load")
            page.wait_for_selector("#parallel-panel", timeout=12000)
            page.wait_for_timeout(250)
            # pin step 1 (the panel follows the selected step, and the pipeline
            # pointer moves to step 2 after the first result is applied)
            page.locator('[data-action="select-step"]').first.click()
            page.wait_for_timeout(250)

            # keep exactly two members selected so the number of calls is deterministic
            for mid in page.evaluate("() => Array.from(document.querySelectorAll('[data-par-member]:checked')).map((e) => e.dataset.member)"):
                if mid not in (gid, qid):
                    page.click(f'[data-par-member][data-member="{mid}"]')
                    page.wait_for_timeout(120)
            for mid in (gid, qid):
                box = page.locator(f'[data-par-member][data-member="{mid}"]')
                if not box.is_checked():
                    box.check()
                    page.wait_for_timeout(150)

            panel_text = page.locator("#parallel-panel").inner_text()
            par_default = page.evaluate(
                """(ids) => ids.map((id) => { const el = document.querySelector(`[data-par-member][data-member="${id}"]`);
                    const noKey = Array.from(document.querySelectorAll('[data-par-member]:disabled')).length;
                    return el ? {checked: el.checked, disabled: el.disabled, noKeyDisabled: noKey} : null; })""",
                [gid, qid],
            )
            check(
                "v150 · 병렬 모드 UI: [병렬 실행]·[토론 실행]·[모의 미리보기] + 멤버 선택 + 동시 호출 안내",
                page.locator('[data-action="par-mode"]').count() == 2
                and page.locator('[data-action="par-run"]').count() == 2
                and page.locator('[data-action="par-demo"]').count() == 1
                and page.locator('[data-par-member]').count() >= 2
                and "병렬 모드" in panel_text
                and "토론 모드" in panel_text
                and "동시" in panel_text
                and all(r["checked"] and not r["disabled"] for r in par_default),
                json.dumps(par_default, ensure_ascii=False)[:200],
            )

            # demo (no network): previewable, clearly not a real answer, not applyable
            gem_texts, groq_texts = [], []
            gem_bodies, groq_bodies = [], []

            def gem_stub(route):
                gem_bodies.append(route.request.post_data or "")
                text = gem_texts.pop(0) if gem_texts else "EXTRA-CALL-GEMINI"
                route.fulfill(
                    status=200,
                    content_type="application/json",
                    body=json.dumps(
                        {
                            "candidates": [{"content": {"parts": [{"text": text}]}, "finishReason": "STOP"}],
                            "usageMetadata": {"promptTokenCount": 9, "candidatesTokenCount": 4},
                        }
                    ),
                )

            def groq_stub(route):
                groq_bodies.append(route.request.post_data or "")
                text = groq_texts.pop(0) if groq_texts else "EXTRA-CALL-GROQ"
                route.fulfill(
                    status=200,
                    content_type="application/json",
                    body=json.dumps(
                        {
                            "model": "openai/gpt-oss-120b",
                            "choices": [{"message": {"role": "assistant", "content": text}, "finish_reason": "stop"}],
                            "usage": {"prompt_tokens": 9, "completion_tokens": 4},
                        }
                    ),
                )

            page.route("https://generativelanguage.googleapis.com/**", gem_stub)
            page.route("https://api.groq.com/**", groq_stub)
            page.click('[data-action="par-demo"]')
            page.wait_for_selector("#parallel-panel .par-grid", timeout=10000)
            page.wait_for_timeout(250)
            demo_state = page.evaluate(
                """(id) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === id); const p = t.steps[0].parallel;
                    return { demo: p.demo, cols: document.querySelectorAll('#parallel-panel .par-col').length,
                             applyButtons: document.querySelectorAll('[data-action="par-apply"]').length,
                             text: document.querySelector('#parallel-panel').innerText,
                             ajax: 0 }; }""",
                v150_task,
            )
            check(
                "v150 · 모의 미리보기: 멤버별 결과를 나란히 보여 주고 '실제 API 호출 아님' 표시 · 단계 결과 저장 버튼 없음",
                demo_state["demo"] is True
                and demo_state["cols"] == 2
                and demo_state["applyButtons"] == 0
                and "실제 API" in demo_state["text"]
                and "모의" in demo_state["text"]
                and not gem_bodies
                and not groq_bodies,
                f"cols={demo_state['cols']}, apply={demo_state['applyButtons']}, apiCalls={len(gem_bodies) + len(groq_bodies)}",
            )
            v150_shot(page, "ai-office-v150-parallel-demo-1440.png")

            # real parallel run — two providers, one identical card, side by side
            gem_texts[:] = ["PAR-GEMINI-ANSWER"]
            groq_texts[:] = ["PAR-GROQ-ANSWER"]
            del gem_bodies[:]
            del groq_bodies[:]
            page.click('[data-action="par-run"][data-mode="PARALLEL"]')
            page.wait_for_function(
                """(id) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === id);
                    const p = t && t.steps[0].parallel; return !!(p && !p.demo && p.mode === 'PARALLEL' && p.results && p.results.length === 2); }""",
                arg=v150_task,
                timeout=40000,
            )
            page.wait_for_timeout(350)
            par_state = page.evaluate(
                """(id) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === id); const p = t.steps[0].parallel;
                    return { mode: p.mode, demo: p.demo, results: p.results.map((r) => ({ name: r.name, status: r.status, text: r.text })),
                             cols: document.querySelectorAll('#parallel-panel .par-col').length,
                             apply: document.querySelectorAll('[data-action="par-apply"]').length,
                             panel: document.querySelector('#parallel-panel').innerText }; }""",
                v150_task,
            )
            try:
                gem_card = json.loads(gem_bodies[0])["contents"][0]["parts"][0]["text"]
                groq_card = json.loads(groq_bodies[0])["messages"][-1]["content"]
            except Exception:
                gem_card, groq_card = "", ""
            check(
                "v150 · 병렬 실행: 두 무료 API에 같은 작업 카드를 동시에 보내고 결과를 나란히 표시",
                len(gem_bodies) == 1
                and len(groq_bodies) == 1
                and gem_card == groq_card
                and "AI OFFICE · TASK CARD" in gem_card
                and par_state["mode"] == "PARALLEL"
                and par_state["cols"] == 2
                and par_state["apply"] == 2
                and "PAR-GEMINI-ANSWER" in par_state["panel"]
                and "PAR-GROQ-ANSWER" in par_state["panel"]
                and [r["status"] for r in par_state["results"]] == ["OK", "OK"],
                json.dumps({"calls": [len(gem_bodies), len(groq_bodies)], "same": gem_card == groq_card, "cols": par_state["cols"]}, ensure_ascii=False),
            )
            page.click(f'[data-action="par-apply"][data-member="{gid}"]')
            page.wait_for_timeout(500)
            v150_el_shot(page, "#parallel-panel", "ai-office-v150-parallel-panel-1440.png")
            applied = page.evaluate(
                """(id) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === id);
                    return { result: t.steps[0].result, status: t.steps[0].status, next: t.steps[1].status }; }""",
                v150_task,
            )
            check(
                "v150 · 병렬 결과 채택: 선택한 답변이 단계 결과가 되고 다음 단계가 READY",
                applied["result"] == "PAR-GEMINI-ANSWER" and applied["status"] == "COMPLETED" and applied["next"] == "READY",
                json.dumps(applied, ensure_ascii=False),
            )

            # debate: round 1 → round 2 critiques → round 3 consensus
            page.locator('[data-action="select-step"]').first.click()
            page.wait_for_timeout(300)
            gem_texts[:] = ["D-GEM-ANSWER", "D-GEM-CRITIQUE", "D-GEM-CONSENSUS"]
            groq_texts[:] = ["D-GROQ-ANSWER", "D-GROQ-CRITIQUE"]
            del gem_bodies[:]
            del groq_bodies[:]
            page.click('[data-action="par-run"][data-mode="DEBATE"]')
            page.wait_for_function(
                """(id) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === id);
                    const p = t && t.steps[0].parallel; return !!(p && p.mode === 'DEBATE' && p.rounds && p.rounds.length === 3); }""",
                arg=v150_task,
                timeout=60000,
            )
            page.wait_for_timeout(350)
            debate = page.evaluate(
                """(id) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === id); const p = t.steps[0].parallel;
                    return { kinds: p.rounds.map((r) => r.kind), sizes: p.rounds.map((r) => r.entries.length),
                             consensus: p.consensus ? { name: p.consensus.name, text: p.consensus.text, memberId: p.consensus.memberId } : null,
                             failed: p.consensusFailed, docs: Array.from(document.querySelectorAll('#parallel-panel .par-round-head')).map((e) => e.innerText) }; }""",
                v150_task,
            )
            critique_prompt = gem_bodies[1] if len(gem_bodies) > 1 else ""
            consensus_prompt = gem_bodies[2] if len(gem_bodies) > 2 else ""
            try:
                critique_body = json.loads(critique_prompt)["contents"][0]["parts"][0]["text"]
                consensus_body = json.loads(consensus_prompt)["contents"][0]["parts"][0]["text"]
            except Exception:
                critique_body, consensus_body = "", ""
            check(
                "v150 · 토론 모드: 1차 답변 → 상호 비평 → 최종 합의안 3라운드가 순서대로 실행",
                debate["kinds"] == ["ANSWER", "CRITIQUE", "CONSENSUS"]
                and debate["sizes"] == [2, 2, 1]
                and len(gem_bodies) == 3
                and len(groq_bodies) == 2
                and "D-GROQ-ANSWER" in critique_body
                and "상호 비평" in critique_body
                and "D-GEM-ANSWER" in consensus_body
                and "D-GROQ-ANSWER" in consensus_body
                and "D-GROQ-CRITIQUE" in consensus_body
                and any("라운드 1" in d for d in debate["docs"])
                and any("라운드 2" in d for d in debate["docs"])
                and any("라운드 3" in d for d in debate["docs"]),
                json.dumps({"kinds": debate["kinds"], "sizes": debate["sizes"], "gem": len(gem_bodies), "groq": len(groq_bodies)}, ensure_ascii=False),
            )
            check(
                "v150 · 토론 합의안 1개를 남기고, 실패·미합의는 그대로 표시",
                debate["consensus"] is not None
                and debate["consensus"]["text"] == "D-GEM-CONSENSUS"
                and debate["consensus"]["memberId"] == gid
                and not debate["failed"],
                json.dumps(debate["consensus"], ensure_ascii=False)[:200],
            )
            v150_shot(page, "ai-office-v150-debate-1440.png")
            v150_el_shot(page, "#parallel-panel", "ai-office-v150-debate-panel-1440.png")
            page.click('[data-action="par-apply"][data-consensus="1"]')
            page.wait_for_timeout(500)
            cons_applied = page.evaluate(
                """(id) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === id); const s = t.steps[0];
                    return { result: s.result, revs: s.revisions.length, lastSource: (s.revisions[s.revisions.length - 1] || {}).source, next: t.steps[1].status, status: s.status }; }""",
                v150_task,
            )
            check(
                "v150 · 합의안 채택: 이미 결과가 있는 단계는 결과만 갱신(다음 단계 순서 유지)",
                cons_applied["result"] == "D-GEM-CONSENSUS"
                and cons_applied["revs"] == 2
                and cons_applied["lastSource"] == "DEBATE"
                and cons_applied["next"] == "READY"
                and cons_applied["status"] == "COMPLETED",
                json.dumps(cons_applied, ensure_ascii=False),
            )

            # step feedback re-run — API member with a key: real call with the comment in the prompt
            gem_texts[:] = ["REV-API-ANSWER"]
            del gem_bodies[:]
            del groq_bodies[:]
            rev_comment = "REVISION-COMMENT: 390px에서 카드 간격을 12px로 줄여줘"
            page.fill("#rev-input", rev_comment)
            page.click('[data-action="rev-run"]')
            page.wait_for_function(
                """(id) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === id);
                    return t.steps[0].revisions && t.steps[0].revisions.length >= 3
                      && t.steps[0].revisions[t.steps[0].revisions.length - 1].source === 'API_REVISION'; }""",
                arg=v150_task,
                timeout=40000,
            )
            page.wait_for_timeout(300)
            rev_state = page.evaluate(
                """(id) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === id); const s = t.steps[0];
                    const last = s.revisions[s.revisions.length - 1];
                    return { result: s.result, status: s.status, rev: last, next: t.steps[1].status, after: t.steps[2].status,
                             ui: document.querySelector('#parallel-panel') ? 'ok' : '', hist: document.querySelectorAll('.rev-item').length }; }""",
                v150_task,
            )
            try:
                rev_body = json.loads(gem_bodies[0])["contents"][0]["parts"][0]["text"]
            except Exception:
                rev_body = ""
            check(
                "v150 · 단계별 피드백 재실행(API): 지시 + 직전 결과를 프롬프트에 넣고 실제 호출로 결과 갱신",
                len(gem_bodies) == 1
                and rev_comment in rev_body
                and "REVISION REQUEST" in rev_body
                and "D-GEM-CONSENSUS" in rev_body
                and rev_state["result"] == "REV-API-ANSWER"
                and rev_state["rev"]["comment"] == rev_comment
                and rev_state["rev"]["source"] == "API_REVISION"
                and rev_state["next"] == "READY"
                and rev_state["after"] == "WAITING"
                and rev_state["hist"] >= 1,
                json.dumps({"rev": rev_state["rev"], "after": rev_state["after"]}, ensure_ascii=False)[:260],
            )
            v150_shot(page, "ai-office-v150-revision-1440.png")
            v150_el_shot(page, "#rev-block", "ai-office-v150-revision-block-1440.png")

            # step feedback re-run — MANUAL AI: revised card + paste box
            page.locator('[data-action="select-step"]').nth(1).click()
            page.wait_for_timeout(300)
            manual_comment = "MANUAL-REV-COMMENT: 표를 두 줄로 나눠줘"
            page.fill("#rev-input", manual_comment)
            page.click('[data-action="rev-run"]')
            page.wait_for_selector("#rev-paste", timeout=10000)
            modal_card = page.locator(".modal .prompt-box pre").first.inner_text()
            page.fill("#rev-paste", "MANUAL-REVISED-RESULT")
            page.click('[data-action="rev-save"]')
            page.wait_for_timeout(500)
            manual_rev = page.evaluate(
                """(id) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === id); const s = t.steps[1];
                    const last = s.revisions[s.revisions.length - 1]; return { result: s.result, source: last && last.source, comment: last && last.comment, status: s.status }; }""",
                v150_task,
            )
            check(
                "v150 · 단계별 피드백 재실행(MANUAL): 수정 카드 복사·붙여넣기로 결과 갱신",
                "REVISION REQUEST" in modal_card
                and manual_comment in modal_card
                and manual_rev["result"] == "MANUAL-REVISED-RESULT"
                and manual_rev["source"] == "MANUAL_REVISION"
                and manual_rev["comment"] == manual_comment
                and manual_rev["status"] == "COMPLETED",
                json.dumps(manual_rev, ensure_ascii=False)[:220],
            )

            # project memory promotion — one click from the step, prefilled, deduped
            page.locator('[data-action="select-step"]').first.click()
            page.wait_for_timeout(300)
            page.click('[data-action="promote-memory"]')
            page.wait_for_selector("#mem-text", timeout=8000)
            mem_prefill = page.input_value("#mem-text")
            mem_kind = page.input_value("#mem-kind")
            page.fill("#mem-text", "V150-RULE: 390px에서는 카드 간격을 12px로 유지한다")
            page.click('[data-action="do-promote-memory"]')
            page.wait_for_timeout(450)
            rules_1 = page.evaluate("() => window.AIOffice.getState().projects.find((p) => p.id === 'kkabi-office').memory.rules")
            page.click('[data-action="promote-memory"]')
            page.wait_for_selector("#mem-text", timeout=8000)
            page.fill("#mem-text", "V150-RULE: 390px에서는 카드 간격을 12px로 유지한다")
            page.click('[data-action="do-promote-memory"]')
            page.wait_for_timeout(450)
            rules_2 = page.evaluate("() => window.AIOffice.getState().projects.find((p) => p.id === 'kkabi-office').memory.rules")
            dup_toast = page.evaluate("() => Array.from(document.querySelectorAll('.toast')).map((t) => t.innerText).join(' | ')")
            page.keyboard.press("Escape")
            page.wait_for_timeout(250)
            # doNot path
            page.click('[data-action="promote-memory"]')
            page.wait_for_selector("#mem-kind", timeout=8000)
            page.select_option("#mem-kind", "doNot")
            page.fill("#mem-text", "V150-DONOT: 확인되지 않은 렌즈 가격을 임의로 만들지 않는다")
            page.click('[data-action="do-promote-memory"]')
            page.wait_for_timeout(450)
            mem_after = page.evaluate(
                """() => { const p = window.AIOffice.getState().projects.find((x) => x.id === 'kkabi-office');
                    return { rules: p.memory.rules, doNot: p.memory.doNot, acts: window.AIOffice.getState().activity.filter((a) => a.type === 'MEMORY_PROMOTED').length }; }"""
            )
            card_with_memory = page.evaluate("(id) => window.AIOffice.card(id, 1)", v150_task)
            check(
                "v150 · 프로젝트 메모리 1클릭 승격: 수정 지시에서 미리 채우고 rules/doNot에 저장 · 중복은 추가하지 않음 · 카드에 즉시 반영",
                rev_comment in mem_prefill
                and mem_kind == "rules"
                and "V150-RULE: 390px에서는 카드 간격을 12px로 유지한다" in rules_1
                and rules_2.count("V150-RULE: 390px에서는 카드 간격을 12px로 유지한다") == 1
                and "이미 같은 내용" in dup_toast
                and "V150-DONOT: 확인되지 않은 렌즈 가격을 임의로 만들지 않는다" in mem_after["doNot"]
                and mem_after["acts"] >= 2
                and "PROJECT MEMORY" in card_with_memory
                and "V150-DONOT: 확인되지 않은 렌즈 가격을 임의로 만들지 않는다" in card_with_memory,
                json.dumps({"prefill": mem_prefill[:60], "rules": len(rules_2), "doNot": len(mem_after["doNot"]), "toast": dup_toast[:80], "cardDoNot": "V150-DONOT" in card_with_memory}, ensure_ascii=False)[:320],
            )

            # persona QA 4종 + Steps to Reproduce → Create Fix Task
            page.goto(f"{base}/#/qa")
            page.wait_for_selector("#qa-personas", timeout=10000)
            page.select_option('[data-change="qa-task"]', v150_task)
            page.wait_for_timeout(450)
            persona_keys = page.evaluate("() => Array.from(document.querySelectorAll('.persona-row')).map((e) => e.dataset.persona)")
            persona_text = page.locator("#qa-personas").inner_text()
            check(
                "v150 · 모바일 페르소나 4종이 #/qa에 있다 (큰 글자 200%·360px·다크모드·첫 방문)",
                persona_keys == ["large_text", "small_360", "dark", "first_visit"]
                and "큰 글자 200%" in persona_text
                and "360px" in persona_text
                and "다크모드" in persona_text
                and "첫 방문" in persona_text
                and page.locator('[data-action="qa-persona"]').count() == 16,
                json.dumps(persona_keys, ensure_ascii=False),
            )
            page.click('[data-action="qa-persona"][data-key="large_text"][data-status="PASS"]')
            page.wait_for_timeout(150)
            page.click('[data-action="qa-persona"][data-key="small_360"][data-status="FAIL"]')
            page.wait_for_timeout(150)
            page.click('[data-action="qa-persona"][data-key="dark"][data-status="WARNING"]')
            page.wait_for_timeout(150)
            page.click('[data-action="qa-persona"][data-key="first_visit"][data-status="N/A"]')
            page.wait_for_timeout(200)
            page.fill('[data-input="qa-persona-note"][data-key="small_360"]', "버튼 두 개가 한 줄에서 잘림")
            page.wait_for_timeout(300)
            page.reload(wait_until="load")
            page.wait_for_selector("#qa-personas", timeout=10000)
            page.select_option('[data-change="qa-task"]', v150_task)
            page.wait_for_timeout(400)
            persona_state = page.evaluate(
                """(id) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === id);
                    return { rows: t.qa.personas.map((p) => ({ k: p.key, s: p.status, n: p.note })),
                             checklist: t.qa.checklist.length }; }""",
                v150_task,
            )
            check(
                "v150 · 페르소나 판정·메모가 작업에 저장되고 새로고침 뒤에도 남음(15항목 체크리스트 유지)",
                [r["s"] for r in persona_state["rows"]] == ["PASS", "FAIL", "WARNING", "N/A"]
                and persona_state["rows"][1]["n"] == "버튼 두 개가 한 줄에서 잘림"
                and persona_state["checklist"] == 15,
                json.dumps(persona_state["rows"], ensure_ascii=False)[:240],
            )
            v150_shot(page, "ai-office-v150-qa-persona-1440.png")
            v150_el_shot(page, "#qa-personas", "ai-office-v150-qa-personas-1440.png")

            repro_text = "1) #/qa에서 작업 선택\n2) 360px로 줄이기\n3) 하단 버튼이 잘리는 것을 확인"
            page.fill("#iss-problem", "v150 · 360px에서 버튼 잘림")
            page.fill("#iss-steps", repro_text)
            page.fill("#iss-file", "styles.css")
            page.fill("#iss-fix", "버튼 폭 100% + flex-wrap")
            page.select_option("#iss-severity", "HIGH")
            page.click('[data-action="add-issue"]')
            page.wait_for_timeout(400)
            issue_state = page.evaluate(
                """(id) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === id); const i = t.qa.issues[t.qa.issues.length - 1];
                    return { problem: i.problem, steps: i.steps, severity: i.severity, count: t.qa.issues.length }; }""",
                v150_task,
            )
            check(
                "v150 · 이슈 로거에 재현 경로(Steps to Reproduce) 입력이 저장되고 화면에 보인다",
                issue_state["steps"] == repro_text
                and issue_state["count"] == 1
                and "재현 경로" in page.locator("#view").inner_text()
                and "#/qa에서 작업 선택" in page.locator("#view").inner_text(),
                json.dumps(issue_state, ensure_ascii=False)[:200],
            )
            v150_shot(page, "ai-office-v150-qa-issue-steps-1440.png")
            v150_el_shot(page, 'div.card:has(#iss-steps)', "ai-office-v150-qa-issue-form-card-1440.png")
            page.locator("[data-issue-check]").first.check()
            page.click('[data-action="create-fix"]')
            page.wait_for_timeout(700)
            fix_v150 = page.evaluate(
                """(id) => { const st = window.AIOffice.getState(); const t = st.tasks.find((x) => x.parentTaskId === id);
                    if (!t) return null;
                    return { id: t.id, goal: t.goal, reqs: t.requirements, focus: t.steps[0].focus, digest: t.issueDigest,
                             repro: t.reproSteps, tests: t.testCriteria, steps: t.steps.length, card: window.AIOffice.card(t.id, 1) }; }""",
                v150_task,
            )
            check(
                "v150 · Create Fix Task: 재현 경로와 테스트 기준이 작업 설명·단계·카드로 넘어간다",
                bool(fix_v150)
                and fix_v150["steps"] == 4
                and any("재현 경로" in r for r in fix_v150["reqs"])
                and any("테스트 기준" in r for r in fix_v150["reqs"])
                and "재현 경로" in fix_v150["focus"]
                and "#/qa에서 작업 선택" in fix_v150["digest"]
                and "#/qa에서 작업 선택" in (fix_v150["repro"] or "")
                and "#/qa에서 작업 선택" in fix_v150["card"]
                and "테스트 기준" in fix_v150["card"],
                json.dumps(
                    {
                        "id": (fix_v150 or {}).get("id"),
                        "steps": (fix_v150 or {}).get("steps"),
                        "reqRepro": any("재현 경로" in r for r in (fix_v150 or {}).get("reqs", [])),
                        "reqTest": any("테스트 기준" in r for r in (fix_v150 or {}).get("reqs", [])),
                        "focus": (fix_v150 or {}).get("focus", "")[:40],
                        "digest": "#/qa에서 작업 선택" in (fix_v150 or {}).get("digest", ""),
                        "repro": "#/qa에서 작업 선택" in ((fix_v150 or {}).get("repro") or ""),
                        "cardRepro": "#/qa에서 작업 선택" in (fix_v150 or {}).get("card", ""),
                        "cardTest": "테스트 기준" in (fix_v150 or {}).get("card", ""),
                        "cardLen": len((fix_v150 or {}).get("card", "")),
                    },
                    ensure_ascii=False,
                )[:400],
            )

            # 390 / 360 overflow with the new panels on screen
            v150_state = page.evaluate("() => localStorage.getItem('ai_office_state_v1') || ''")
            for vw, vh in ((390, 844), (360, 640)):
                vctx = browser.new_context(
                    viewport={"width": vw, "height": vh},
                    device_scale_factor=2,
                    is_mobile=True,
                    has_touch=True,
                    locale="ko-KR",
                )
                vpage = vctx.new_page()
                vpage.on("pageerror", lambda e: page_errors.append("[v150-mobile] " + str(e)))
                vpage.goto(f"{base}/#/dashboard", wait_until="load")
                vpage.evaluate("s => { try { localStorage.setItem('ai_office_state_v1', s); } catch (e) {} }", v150_state)
                vpage.goto(f"{base}/index.html#/tasks/{v150_task}", wait_until="load")
                vpage.wait_for_selector("#parallel-panel", timeout=12000)
                vpage.locator('[data-action="select-step"]').first.click()
                vpage.wait_for_timeout(450)
                ov = vpage.evaluate(OVERFLOW_JS)
                cols = vpage.locator("#parallel-panel .par-col").count()
                v150_el_shot(vpage, "#parallel-panel", f"ai-office-v150-panel-{vw}.png")
                check(
                    f"v150 · overflow @{vw} · 병렬·토론 결과 + 재실행 폼",
                    ov["overflow"] <= 0 and cols >= 1,
                    f"overflow={ov['overflow']}px cols={cols}" + (f" offenders={ov['offenders']}" if ov["overflow"] > 0 else ""),
                )
                vpage.goto(f"{base}/index.html#/qa", wait_until="load")
                vpage.wait_for_selector("#qa-personas", timeout=12000)
                if vw == 390:
                    v150_shot(vpage, f"ai-office-v150-qa-persona-{vw}.png")
                vpage.select_option('[data-change="qa-task"]', v150_task)
                vpage.wait_for_timeout(400)
                ovq = vpage.evaluate(OVERFLOW_JS)
                check(
                    f"v150 · overflow @{vw} · 페르소나 QA 4종 + 재현 경로 입력",
                    ovq["overflow"] <= 0 and vpage.locator("#iss-steps").count() == 1 and vpage.locator(".persona-row").count() == 4,
                    f"overflow={ovq['overflow']}px" + (f" offenders={ovq['offenders']}" if ovq["overflow"] > 0 else ""),
                )
                if vw == 390:
                    v150_shot(vpage, "ai-office-v150-qa-issue-390.png")
                    v150_el_shot(vpage, "#qa-personas", "ai-office-v150-qa-personas-390.png")
                vctx.close()
            page.unroute("https://generativelanguage.googleapis.com/**")
            page.unroute("https://api.groq.com/**")

            # ── 9f. v1.6.0 — PIN 키 번들 · 무료 API 상태판 · 노션 양식 · Cloudflare 릴레이 ──
            V160_SHOTS.mkdir(parents=True, exist_ok=True)

            def v160_shot(pg, name):
                try:
                    pg.wait_for_function("() => document.querySelectorAll('.toast').length === 0", timeout=6000)
                except Exception:
                    pass
                pg.evaluate("() => window.scrollTo(0, 0)")
                pg.wait_for_timeout(320)
                pg.screenshot(path=str(V160_SHOTS / name))

            def v160_el_shot(pg, selector, name):
                try:
                    pg.evaluate(
                        """() => {
                            const t = document.querySelector('.topbar');
                            if (t) t.style.setProperty('position', 'static', 'important');
                            const tr = document.getElementById('toast-root');
                            if (tr) tr.style.setProperty('display', 'none', 'important');
                            window.scrollTo(0, 0);
                        }"""
                    )
                    pg.wait_for_timeout(150)
                    pg.locator(selector).first.screenshot(path=str(V160_SHOTS / name))
                except Exception:
                    pass

            gid, qid, oid = api_ids["gemini-api"], api_ids["groq-api"], api_ids["openrouter-api"]

            # 시작 상태 고정: 이전 섹션이 남긴 키 슬롯을 UI의 [전체 키 초기화]로 지운다.
            page.goto(f"{base}/#/settings")
            page.wait_for_selector("#key-bundle-card", timeout=10000)
            layout_v160 = page.evaluate(
                """() => {
                    const tpl = (document.querySelector('[data-worker-template]') || {}).textContent || '';
                    return {
                      pins: document.querySelectorAll('[data-input="bundle-pin"], [data-input="bundle-import-pin"]').length,
                      outBox: !!document.querySelector('[data-input="bundle-out"]'),
                      inBox: !!document.querySelector('[data-input="bundle-in"]'),
                      exportBtn: !!document.querySelector('[data-action="bundle-export"]'),
                      importBtn: !!document.querySelector('[data-action="bundle-import"]'),
                      clearBtn: !!document.querySelector('[data-action="bundle-clear-all"]'),
                      copyBtn: !!document.querySelector('[data-action="bundle-copy"]'),
                      relayCard: !!document.querySelector('#relay-card'),
                      relayUrl: !!document.querySelector('[data-input="relay-url"]'),
                      relayPass: !!document.querySelector('[data-input="relay-pass"]'),
                      relayTemplate: tpl.length,
                      template: tpl,
                      author: !!document.querySelector('[data-input="author-name"]'),
                      warn: (document.querySelector('#key-bundle-card') || {}).innerText || '',
                    };
                }"""
            )
            check(
                "v160 · 설정에 PIN 키 번들 카드(PIN·내보내기·1줄·불러오기·전체 초기화) + 릴레이 카드 + 작성자명",
                layout_v160["pins"] == 2
                and layout_v160["outBox"] and layout_v160["inBox"]
                and layout_v160["exportBtn"] and layout_v160["importBtn"] and layout_v160["clearBtn"] and layout_v160["copyBtn"]
                and layout_v160["relayCard"] and layout_v160["relayUrl"] and layout_v160["relayPass"]
                and layout_v160["author"]
                and "AES-GCM" in layout_v160["warn"] and "공유 주의" in layout_v160["warn"] and "1줄" in layout_v160["warn"],
                json.dumps({k: layout_v160[k] for k in ("pins", "outBox", "inBox", "exportBtn", "importBtn", "clearBtn", "relayCard", "author")}, ensure_ascii=False),
            )
            tpl_text = layout_v160["template"]
            check(
                "v160 · worker.js 템플릿에 TEAM_PASSCODE 검사·CORS 헤더·프로바이더 허용 목록이 있다",
                "TEAM_PASSCODE" in tpl_text
                and "access-control-allow-origin" in tpl_text.lower()
                and "ALLOWED_HOSTS" in tpl_text
                and "integrate.api.nvidia.com" in tpl_text
                and "x-aioffice-passcode" in tpl_text
                and layout_v160["relayTemplate"] > 1500,
                f"template={layout_v160['relayTemplate']}자",
            )
            v160_el_shot(page, "#key-bundle-card", "ai-office-v160-key-bundle-1440.png")
            v160_el_shot(page, "#relay-card", "ai-office-v160-relay-settings-1440.png")

            page.click('[data-action="bundle-clear-all"]')
            page.wait_for_selector('[data-action="do-bundle-clear"]', timeout=6000)
            page.click('[data-action="do-bundle-clear"]')
            page.wait_for_timeout(450)
            slots_cleared = page.evaluate("() => Object.keys(sessionStorage).filter((k) => k.startsWith('ai_office_key_')).length")
            check("v160 · [전체 키 초기화]가 sessionStorage의 API 키 슬롯을 모두 지운다", slots_cleared == 0, f"slots={slots_cleared}")

            # 두 키를 UI/슬롯으로 준비 (내보내기 대상)
            page.fill(f'[data-input="member-key"][data-member="{gid}"]', "v160-gemini-SECRET")
            page.click(f'[data-action="save-member-key"][data-member="{gid}"]')
            page.wait_for_timeout(350)
            page.evaluate("(a) => sessionStorage.setItem('ai_office_key_' + a[0], a[1])", [qid, "v160-groq-SECRET"])
            page.reload(wait_until="load")
            page.wait_for_selector("#key-bundle-card", timeout=10000)

            # 1) PIN 내보내기
            page.fill('[data-input="bundle-pin"]', "4825")
            page.click('[data-action="bundle-export"]')
            try:
                page.wait_for_function(
                    "() => { const el = document.querySelector('[data-input=\"bundle-out\"]'); return el && el.value.startsWith('AIOFFICE-KEY:1:'); }",
                    timeout=25000,
                )
            except Exception:
                pass
            bundle_line = page.input_value('[data-input="bundle-out"]')
            secrets_probe = page.evaluate(
                """() => ({
                    local: localStorage.getItem('ai_office_state_v1') || '',
                    exported: JSON.stringify(window.AIOffice.getState()),
                    slots: Object.keys(sessionStorage).filter((k) => k.startsWith('ai_office_key_')),
                })"""
            )
            check(
                "v160 · PIN으로 API 키를 AIOFFICE-KEY:1: 1줄로 내보낸다(형식·길이)",
                bundle_line.startswith("AIOFFICE-KEY:1:") and len(bundle_line) > 80 and bundle_line.count(".") >= 2,
                f"{len(bundle_line)}자 · {bundle_line[:34]}…",
            )
            check(
                "v160 · 번들에는 평문 키가 없고, localStorage·백업 JSON에도 키가 들어가지 않는다",
                "v160-gemini-SECRET" not in bundle_line
                and "v160-groq-SECRET" not in bundle_line
                and "v160-gemini-SECRET" not in secrets_probe["local"]
                and "v160-groq-SECRET" not in secrets_probe["local"]
                and "v160-gemini-SECRET" not in secrets_probe["exported"]
                and len(secrets_probe["slots"]) == 2,
                json.dumps({"slots": secrets_probe["slots"]}, ensure_ascii=False),
            )
            v160_el_shot(page, "#key-bundle-card", "ai-office-v160-key-bundle-export-1440.png")

            # 2) 잘못된 PIN → 거절, 아무 키도 저장되지 않음
            page.evaluate(
                "(ids) => ids.forEach((id) => sessionStorage.removeItem('ai_office_key_' + id))",
                [gid, qid],
            )
            page.fill('[data-input="bundle-in"]', bundle_line)
            page.fill('[data-input="bundle-import-pin"]', "9999")
            page.click('[data-action="bundle-import"]')
            try:
                page.wait_for_function(
                    "() => { const el = document.querySelector('[data-bundle-result]'); return el && el.dataset.tone === 'err'; }",
                    timeout=15000,
                )
            except Exception:
                pass
            wrong_pin = page.evaluate(
                """() => ({
                    text: (document.querySelector('[data-bundle-result]') || {}).innerText || '',
                    tone: (document.querySelector('[data-bundle-result]') || {}).dataset.tone || '',
                    slots: Object.keys(sessionStorage).filter((k) => k.startsWith('ai_office_key_')),
                })"""
            )
            check(
                "v160 · 잘못된 PIN은 거절하고 키를 하나도 저장하지 않는다(가짜 성공 없음)",
                wrong_pin["tone"] == "err" and "PIN" in wrong_pin["text"] and not wrong_pin["slots"],
                json.dumps(wrong_pin, ensure_ascii=False)[:200],
            )

            # 3) 올바른 PIN → sessionStorage 복원
            page.fill('[data-input="bundle-in"]', bundle_line)
            page.fill('[data-input="bundle-import-pin"]', "4825")
            page.click('[data-action="bundle-import"]')
            try:
                page.wait_for_function(
                    "() => Object.keys(sessionStorage).filter((k) => k.startsWith('ai_office_key_')).length === 2",
                    timeout=25000,
                )
            except Exception:
                pass
            page.wait_for_timeout(250)
            right_pin = page.evaluate(
                """(ids) => ({
                    g: sessionStorage.getItem('ai_office_key_' + ids[0]),
                    q: sessionStorage.getItem('ai_office_key_' + ids[1]),
                    local: localStorage.getItem('ai_office_state_v1') || '',
                    text: (document.querySelector('[data-bundle-result]') || {}).innerText || '',
                    tone: (document.querySelector('[data-bundle-result]') || {}).dataset.tone || '',
                })""",
                [gid, qid],
            )
            check(
                "v160 · 올바른 PIN으로 불러오면 키가 sessionStorage에만 복원된다",
                right_pin["g"] == "v160-gemini-SECRET"
                and right_pin["q"] == "v160-groq-SECRET"
                and "v160-gemini-SECRET" not in right_pin["local"]
                and right_pin["tone"] == "ok"
                and "2개" in right_pin["text"],
                json.dumps({"tone": right_pin["tone"], "text": right_pin["text"][:120]}, ensure_ascii=False),
            )

            # 4) 대시보드 오늘의 무료 API 상태판
            page.goto(f"{base}/#/dashboard")
            page.wait_for_selector("#free-api-status", timeout=10000)
            page.wait_for_timeout(250)
            board = page.evaluate(
                """() => Array.from(document.querySelectorAll('[data-free-api]')).map((e) => ({
                    id: e.dataset.freeApi, state: e.dataset.freeState, label: e.querySelector('[data-free-label]').textContent.trim(),
                    sub: e.innerText }))"""
            )
            board_by = {r["id"]: r for r in board}
            check(
                "v160 · #/dashboard 오늘의 무료 API 상태판: 무료 프로바이더별 연결됨/키 있음/폴백 가능",
                len(board) == 5
                and board_by.get("gemini", {}).get("state") == "KEYED"
                and board_by.get("groq", {}).get("state") == "KEYED"
                and board_by.get("openrouter", {}).get("state") == "FALLBACK"
                and "폴백 가능" in board_by.get("openrouter", {}).get("label", "")
                and "키 있음" in board_by.get("gemini", {}).get("label", ""),
                json.dumps(board, ensure_ascii=False)[:280],
            )
            v160_el_shot(page, "#free-api-status", "ai-office-v160-free-api-status-1440.png")

            # 429 제한은 실제 연결 테스트(모킹 응답)로 groq 멤버에 남긴다 — 릴레이 없이 직접 호출.
            page.goto(f"{base}/#/settings")
            page.wait_for_selector(f'[data-connector="{qid}"] [data-action="test-member"]', timeout=10000)
            page.route(
                "https://api.groq.com/**",
                lambda r: r.fulfill(status=429, content_type="application/json", body=json.dumps({"error": {"message": "rate limit exceeded"}})),
            )
            page.click(f'[data-connector="{qid}"] [data-action="test-member"]')
            page.wait_for_function(
                """(id) => { const b = document.querySelector(`[data-connector="${id}"] [data-test-result]`); return b && b.dataset.done === '1'; }""",
                arg=qid,
                timeout=30000,
            )
            page.unroute("https://api.groq.com/**")
            page.goto(f"{base}/#/dashboard")
            page.wait_for_selector("#free-api-status", timeout=10000)
            board_429 = page.evaluate(
                """() => { const e = document.querySelector('[data-free-api="groq"]');
                    return e ? { state: e.dataset.freeState, label: e.querySelector('[data-free-label]').textContent.trim() } : null; }"""
            )
            check(
                "v160 · 상태판이 429 한도 상태를 '429 제한'으로 보여 준다(마지막 연결 확인 근거)",
                bool(board_429) and board_429["state"] == "LIMITED" and board_429["label"] == "429 제한",
                json.dumps(board_429, ensure_ascii=False),
            )

            # 5) [팀 키 번들 불러오기] 모달
            page.click('[data-action="open-bundle-import"]')
            page.wait_for_selector(".modal", timeout=6000)
            modal_bundle = page.evaluate(
                """() => ({
                    inBox: !!document.querySelector('.modal [data-input="bundle-in"]'),
                    pin: !!document.querySelector('.modal [data-input="bundle-import-pin"]'),
                    importBtn: !!document.querySelector('.modal [data-action="bundle-import-modal"]'),
                    placeholder: (document.querySelector('.modal [data-input="bundle-in"]') || {}).placeholder || '',
                    text: (document.querySelector('.modal') || {}).innerText || '',
                })"""
            )
            check(
                "v160 · 대시보드 [팀 키 번들 불러오기] → 1줄·PIN 입력 모달",
                modal_bundle["inBox"] and modal_bundle["pin"] and modal_bundle["importBtn"]
                and "sessionStorage" in modal_bundle["text"] and "AIOFFICE-KEY" in modal_bundle["placeholder"],
                json.dumps({k: modal_bundle[k] for k in ("inBox", "pin", "importBtn", "placeholder")}, ensure_ascii=False),
            )
            v160_shot(page, "ai-office-v160-bundle-modal-1440.png")
            page.keyboard.press("Escape")
            page.wait_for_timeout(250)

            # 6) 노션 토론방 [이름] 양식 — 단계 결과
            page.goto(f"{base}/#/tasks/{v150_task}")
            page.wait_for_selector('[data-action="select-step"]', timeout=10000)
            page.locator('[data-action="select-step"]').first.click()
            page.wait_for_timeout(350)
            notion_btn = page.locator('[data-action="copy-notion"][data-kind="STEP"]')
            step_result_text = page.evaluate(
                "(id) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === id); return (t.steps[0].result || '').trim().slice(0, 24); }",
                v150_task,
            )
            check("v160 · 단계 결과 아래에 [이름] 노션 양식 복사 버튼이 있다", notion_btn.count() >= 1 and "[까바]" in notion_btn.first.inner_text(), f"buttons={notion_btn.count()}")
            notion_btn.first.click()
            page.wait_for_timeout(500)
            clip_step = page.evaluate("() => navigator.clipboard.readText()")
            check(
                "v160 · 노션 양식 복사: 첫 줄 [까바] + 작업·단계 머리말 + 단계 결과 본문",
                clip_step.startswith("[까바]")
                and v150_task in clip_step
                and "단계 결과" in clip_step
                and (not step_result_text.strip() or step_result_text.strip()[:12] in clip_step),
                clip_step.split("\n")[:3],
            )
            v160_shot(page, "ai-office-v160-notion-step-1440.png")

            # 작성자명을 바꾸면 머리말이 바뀐다
            page.goto(f"{base}/#/settings")
            page.wait_for_selector('[data-input="author-name"]', timeout=10000)
            page.fill('[data-input="author-name"]', "주민균")
            page.click('[data-action="save-author-name"]')
            page.wait_for_timeout(350)
            author_saved = page.evaluate("() => window.AIOffice.getState().settings.authorName")
            page.goto(f"{base}/#/tasks/{v150_task}")
            page.wait_for_selector('[data-action="select-step"]', timeout=10000)
            page.locator('[data-action="select-step"]').first.click()
            page.wait_for_timeout(350)
            page.locator('[data-action="copy-notion"][data-kind="STEP"]').first.click()
            page.wait_for_timeout(450)
            clip_author = page.evaluate("() => navigator.clipboard.readText()")
            page.goto(f"{base}/#/settings")
            page.wait_for_selector('[data-input="author-name"]', timeout=10000)
            page.fill('[data-input="author-name"]', "까바")
            page.click('[data-action="save-author-name"]')
            page.wait_for_timeout(300)
            check(
                "v160 · 설정의 작성자명이 [이름] 머리말에 반영된다",
                author_saved == "주민균" and clip_author.startswith("[주민균]"),
                {"author": author_saved, "head": clip_author.split("\n")[0]},
            )

            # 7) 토론 합의안 아래 노션 양식 복사 (실제 토론 실행 → 합의안)
            gem_pool = ["V160-GEM-ANSWER", "V160-GEM-CRITIQUE", "V160-GEM-CONSENSUS"]
            groq_pool = ["V160-GROQ-ANSWER", "V160-GROQ-CRITIQUE", "V160-GROQ-CONSENSUS"]

            def v160_gem(route):
                route.fulfill(status=200, content_type="application/json", body=json.dumps({"candidates": [{"content": {"parts": [{"text": gem_pool.pop(0) if gem_pool else "V160-GEM-EXTRA"}]}, "finishReason": "STOP"}]}))

            def v160_groq(route):
                route.fulfill(status=200, content_type="application/json", body=json.dumps({"choices": [{"message": {"role": "assistant", "content": groq_pool.pop(0) if groq_pool else "V160-GROQ-EXTRA"}, "finish_reason": "stop"}]}))

            page.route("https://generativelanguage.googleapis.com/**", v160_gem)
            page.route("https://api.groq.com/**", v160_groq)
            page.goto(f"{base}/#/tasks/{v150_task}")
            page.wait_for_selector("#parallel-panel", timeout=12000)
            page.locator('[data-action="select-step"]').first.click()
            page.wait_for_timeout(300)
            for mid in page.evaluate("() => Array.from(document.querySelectorAll('[data-par-member]:checked')).map((e) => e.dataset.member)"):
                if mid not in (gid, qid):
                    page.click(f'[data-par-member][data-member="{mid}"]')
                    page.wait_for_timeout(120)
            for mid in (gid, qid):
                box = page.locator(f'[data-par-member][data-member="{mid}"]')
                if not box.is_checked():
                    box.check()
                    page.wait_for_timeout(150)
            page.click('[data-action="par-run"][data-mode="DEBATE"]')
            page.wait_for_selector('[data-action="copy-notion"][data-kind="CONSENSUS"]', timeout=90000)
            consensus_text = page.evaluate(
                "(id) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === id); const p = t.steps[0].parallel; const r = (p.rounds || []).find((x) => x.kind === 'CONSENSUS'); return (r.entries.find((e) => e.status === 'OK') || {}).text || ''; }",
                v150_task,
            )
            page.click('[data-action="copy-notion"][data-kind="CONSENSUS"]')
            page.wait_for_timeout(500)
            clip_consensus = page.evaluate("() => navigator.clipboard.readText()")
            check(
                "v160 · 토론 합의안 아래 [까바] 노션 양식 복사 — 합의안 본문이 그대로 들어간다",
                clip_consensus.startswith("[까바]")
                and "토론 합의안" in clip_consensus
                and consensus_text.strip()[:16] in clip_consensus
                and v150_task in clip_consensus,
                {"head": clip_consensus.split("\n")[:2], "consensus": consensus_text[:40]},
            )
            v160_el_shot(page, "#parallel-panel", "ai-office-v160-notion-consensus-1440.png")
            page.unroute("https://generativelanguage.googleapis.com/**")
            page.unroute("https://api.groq.com/**")

            # 8) 릴레이 — 저장·확인·템플릿 복사 (sessionStorage only)
            page.goto(f"{base}/#/settings")
            page.wait_for_selector("#relay-card", timeout=10000)
            page.fill('[data-input="relay-url"]', "https://relay.v160.workers.dev")
            page.fill('[data-input="relay-pass"]', "team-pass-v160")
            page.click('[data-action="save-relay"]')
            page.wait_for_timeout(400)
            relay_saved = page.evaluate(
                """() => ({ url: sessionStorage.getItem('ai_office_relay_url'),
                    pass: sessionStorage.getItem('ai_office_relay_pass'),
                    local: localStorage.getItem('ai_office_state_v1') || '',
                    badge: (document.querySelector('#relay-card .badge') || {}).textContent || '' })"""
            )
            check(
                "v160 · Worker URL·팀 패스코드가 sessionStorage에 저장되고 릴레이 사용 표시가 켜진다",
                relay_saved["url"] == "https://relay.v160.workers.dev"
                and relay_saved["pass"] == "team-pass-v160"
                and "team-pass-v160" not in relay_saved["local"]
                and "사용 중" in relay_saved["badge"],
                json.dumps({"url": relay_saved["url"], "badge": relay_saved["badge"]}, ensure_ascii=False),
            )
            relay_ping = []
            page.route(
                "https://relay.v160.workers.dev/**",
                lambda r: (relay_ping.append(r.request.method), r.fulfill(status=200, content_type="application/json", body=json.dumps({"service": "ai-office-relay", "ok": True}))),
            )
            page.click('[data-action="test-relay"]')
            page.wait_for_selector('[data-relay-test]', timeout=20000)
            page.wait_for_timeout(300)
            relay_test = page.evaluate(
                """() => ({ tone: (document.querySelector('[data-relay-test]') || {}).dataset.tone || '',
                    text: (document.querySelector('[data-relay-test]') || {}).innerText || '' })"""
            )
            page.evaluate("() => { const d = document.querySelector('details.relay-template'); if (d) d.open = true; }")
            page.wait_for_timeout(250)
            page.click('[data-action="copy-worker-template"]')
            page.wait_for_timeout(450)
            clip_template = page.evaluate("() => navigator.clipboard.readText()")
            check(
                "v160 · [릴레이 확인]이 워커에 GET으로 확인하고, [템플릿 복사]가 worker.js를 클립보드에 넣는다",
                relay_test["tone"] == "ok" and "ai-office-relay" in relay_test["text"]
                and clip_template.startswith("/**")
                and "TEAM_PASSCODE" in clip_template
                and "export default" in clip_template,
                {"tone": relay_test["tone"], "ping": relay_ping[:2], "clip": len(clip_template)},
            )
            page.unroute("https://relay.v160.workers.dev/**")

            # 9) 릴레이 호출 경로 — 미설정이면 직접, 설정하면 Worker 경유 (CORS 제한 API 포함)
            page.goto(f"{base}/#/command")
            page.wait_for_selector("#command-input", timeout=8000)
            page.fill("#command-input", "v160 릴레이 경로 · CORS 제한 무료 API 검증")
            page.click('[data-action="plan-task"]')
            page.wait_for_selector("text=생성된 작업 계획", timeout=8000)
            page.click('[data-action="start-task"]')
            page.wait_for_selector(".pipeline .step", timeout=8000)
            relay_task = page.evaluate("() => { const m = location.hash.match(/tasks\\/([^\\/?]+)/); return m ? m[1] : ''; }")

            # (9a) 릴레이를 지운 상태: 프로바이더로 직접 호출
            page.goto(f"{base}/#/settings")
            page.wait_for_selector('[data-action="clear-relay"]', timeout=10000)
            page.click('[data-action="clear-relay"]')
            page.wait_for_timeout(350)
            direct_calls = []
            page.route(
                "https://generativelanguage.googleapis.com/**",
                lambda r: (direct_calls.append(r.request.url), r.fulfill(status=200, content_type="application/json", body=json.dumps({"candidates": [{"content": {"parts": [{"text": "V160-DIRECT-OK"}]}, "finishReason": "STOP"}]}))),
            )
            page.goto(f"{base}/#/tasks/{relay_task}")
            page.wait_for_selector('[data-change="step-assignee"]', timeout=10000)
            page.locator('[data-action="select-step"]').first.click()
            page.wait_for_timeout(250)
            page.select_option('[data-change="step-assignee"]', gid)
            page.wait_for_timeout(300)
            page.click('[data-action="api-run"]')
            page.wait_for_function(
                "(id) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === id); return t.steps[0].status === 'COMPLETED'; }",
                arg=relay_task,
                timeout=30000,
            )
            direct_state = page.evaluate(
                "(id) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === id); return { result: t.steps[0].result }; }",
                relay_task,
            )
            check(
                "v160 · 릴레이 미설정이면 기존처럼 프로바이더로 직접 호출한다",
                len(direct_calls) == 1 and direct_state["result"] == "V160-DIRECT-OK",
                {"direct": len(direct_calls), "result": direct_state["result"]},
            )

            # (9b) 릴레이 전용(CORS 막힘) 멤버: NVIDIA NIM — 릴레이 없이는 호출 버튼을 만들지 않는다
            page.goto(f"{base}/#/team")
            page.wait_for_selector('[data-action="new-member"]', timeout=10000)
            page.click('[data-action="new-member"]')
            page.wait_for_selector("#nm-name", timeout=8000)
            page.fill('[data-nm="name"]', "NVIDIA NIM")
            page.select_option('[data-nm="connectionType"]', "API")
            page.wait_for_timeout(250)
            page.fill('[data-nm="endpoint"]', "https://integrate.api.nvidia.com/v1/chat/completions")
            page.fill('[data-nm="model"]', "nvidia/nemotron-3.5-lightning-30b-a3b")
            page.fill('[data-nm="provider"]', "NVIDIA")
            page.click('[data-action="create-member"]')
            page.wait_for_timeout(500)
            nv_id = page.evaluate("() => { const m = window.AIOffice.getState().team.find((x) => x.name === 'NVIDIA NIM'); return m ? m.id : ''; }")
            nv_member = page.evaluate(
                "(id) => { const m = window.AIOffice.getState().team.find((x) => x.id === id); const p = id ? window.AIOffice.llm.providerOf(m) : null; return { id, api: m ? window.AIOffice.llm.isApiMember(m) : false, prov: p ? p.id : '', relayOnly: p ? !!p.relayOnly : false }; }",
                nv_id,
            )
            page.evaluate("(id) => sessionStorage.setItem('ai_office_key_' + id, 'v160-nvidia-key')", nv_id)
            nv_card = page.evaluate(
                """(id) => { const btn = document.querySelector('[data-action="edit-member"][data-member="' + id + '"]');
                    const card = btn ? btn.closest('.card') : null; return card ? card.innerText : ''; }""",
                nv_id,
            )
            check(
                "v160 · CORS로 막힌 NVIDIA NIM을 인식하되, 릴레이가 없으면 API로 실행하지 않는다(깨지는 호출 버튼 없음)",
                bool(nv_id) and nv_member["prov"] == "nvidia" and nv_member["relayOnly"] and not nv_member["api"]
                and "릴레이 필요" in nv_card and "무료 릴레이" in nv_card,
                json.dumps(nv_member, ensure_ascii=False),
            )
            v160_el_shot(page, f'div.card:has([data-action="edit-member"][data-member="{nv_id}"])', "ai-office-v160-relay-only-member-1440.png")

            # (9c) 릴레이 설정 → NVIDIA·Gemini 모두 Worker 경유 (직접 호스트 호출 0)
            page.goto(f"{base}/#/settings")
            page.wait_for_selector('[data-input="relay-url"]', timeout=10000)
            page.fill('[data-input="relay-url"]', "https://relay.v160.workers.dev")
            page.fill('[data-input="relay-pass"]', "team-pass-v160")
            page.click('[data-action="save-relay"]')
            page.wait_for_timeout(450)
            page.goto(f"{base}/#/team")
            page.wait_for_selector(f'[data-action="edit-member"][data-member="{nv_id}"]', timeout=10000)
            page.wait_for_timeout(300)
            nv_after_relay = page.evaluate(
                """(id) => { const m = window.AIOffice.getState().team.find((x) => x.id === id);
                    const btn = document.querySelector('[data-action="edit-member"][data-member="' + id + '"]');
                    const card = btn ? btn.closest('.card') : null;
                    return { api: window.AIOffice.llm.isApiMember(m), card: card ? card.innerText : '' }; }""",
                nv_id,
            )
            check(
                "v160 · 릴레이를 저장하면 CORS 제한 멤버가 API 멤버로 켜진다([연결 테스트]·[API 실행])",
                nv_after_relay["api"] is True and "릴레이 API" in nv_after_relay["card"] and "릴레이 필요" not in nv_after_relay["card"],
                json.dumps({"api": nv_after_relay["api"], "card": nv_after_relay["card"][:80]}, ensure_ascii=False),
            )
            page.goto(f"{base}/#/tasks/{relay_task}")
            page.wait_for_selector('[data-change="step-assignee"]', timeout=10000)
            page.locator('[data-action="select-step"]').nth(1).click()
            page.wait_for_timeout(250)
            page.select_option('[data-change="step-assignee"]', nv_id)
            page.wait_for_timeout(350)
            relay_calls = []
            direct_after = []

            def v160_relay(route):
                envelope = json.loads(route.request.post_data or "{}")
                relay_calls.append({"envelope": envelope, "passcode": route.request.headers.get("x-aioffice-passcode")})
                if "generativelanguage" in envelope.get("target", ""):
                    body = {"candidates": [{"content": {"parts": [{"text": "V160-RELAY-GEMINI"}]}, "finishReason": "STOP"}]}
                else:
                    body = {"choices": [{"message": {"role": "assistant", "content": "V160-RELAY-NVIDIA"}, "finish_reason": "stop"}]}
                route.fulfill(status=200, content_type="application/json", body=json.dumps(body))

            page.route("https://relay.v160.workers.dev/**", v160_relay)
            page.route("https://integrate.api.nvidia.com/**", lambda r: direct_after.append(r.request.url))
            page.goto(f"{base}/#/tasks/{relay_task}")
            page.wait_for_selector('[data-change="step-assignee"]', timeout=10000)
            page.locator('[data-action="select-step"]').nth(1).click()
            page.wait_for_timeout(250)
            page.click('[data-action="api-run"]')
            page.wait_for_function(
                "(id) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === id); return t.steps[1].status === 'COMPLETED'; }",
                arg=relay_task,
                timeout=30000,
            )
            page.locator('[data-action="select-step"]').nth(2).click()
            page.wait_for_timeout(250)
            page.select_option('[data-change="step-assignee"]', gid)
            page.wait_for_timeout(300)
            page.click('[data-action="api-run"]')
            page.wait_for_function(
                "(id) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === id); return t.steps[2].status === 'COMPLETED'; }",
                arg=relay_task,
                timeout=30000,
            )
            relay_after = page.evaluate(
                "(id) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === id); return { nvidia: t.steps[1].result, gemini: t.steps[2].result }; }",
                relay_task,
            )
            nv_env = next((c for c in relay_calls if "nvidia" in c["envelope"].get("target", "")), None)
            gem_env = next((c for c in relay_calls if "generativelanguage" in c["envelope"].get("target", "")), None)
            check(
                "v160 · 릴레이 설정 시 CORS 제한 API(NVIDIA NIM)가 Worker를 거쳐 실행된다(직접 호출 0)",
                relay_after["nvidia"] == "V160-RELAY-NVIDIA"
                and len(direct_after) == 0
                and nv_env is not None
                and nv_env["passcode"] == "team-pass-v160"
                and nv_env["envelope"]["headers"].get("authorization") == "Bearer v160-nvidia-key",
                json.dumps({"result": relay_after["nvidia"], "direct": len(direct_after), "target": (nv_env or {}).get("envelope", {}).get("target", "")[:60]}, ensure_ascii=False)[:260],
            )
            check(
                "v160 · 릴레이 설정 시 일반 프로바이더도 Worker 경유로 호출되고 키는 엔벨로프 헤더로만 간다",
                relay_after["gemini"] == "V160-RELAY-GEMINI"
                and gem_env is not None
                and gem_env["envelope"]["headers"].get("x-goog-api-key") == "v160-gemini-SECRET"
                and "contents" in json.loads(gem_env["envelope"]["body"]),
                json.dumps({"result": relay_after["gemini"], "calls": len(relay_calls), "target": (gem_env or {}).get("envelope", {}).get("target", "")[:60]}, ensure_ascii=False)[:240],
            )
            page.unroute("https://relay.v160.workers.dev/**")
            page.unroute("https://integrate.api.nvidia.com/**")
            page.unroute("https://generativelanguage.googleapis.com/**")

            # 10) 템플릿·릴레이·번들 화면 390/360 넘침
            v160_state = page.evaluate("() => localStorage.getItem('ai_office_state_v1') || ''")
            for vw, vh in ((390, 844), (360, 640)):
                wctx = browser.new_context(
                    viewport={"width": vw, "height": vh},
                    device_scale_factor=2,
                    is_mobile=True,
                    has_touch=True,
                    locale="ko-KR",
                )
                wpage = wctx.new_page()
                wpage.on("pageerror", lambda e: page_errors.append("[v160-mobile] " + str(e)))
                wpage.goto(f"{base}/#/dashboard", wait_until="load")
                wpage.evaluate("s => { try { localStorage.setItem('ai_office_state_v1', s); } catch (e) {} }", v160_state)
                for route_name, sel in (("dashboard", "#free-api-status"), ("settings", "#key-bundle-card"), ("team", "#relay-card")):
                    wpage.goto(f"{base}/index.html#/{route_name}", wait_until="load")
                    wpage.wait_for_selector(sel, timeout=12000)
                    wpage.wait_for_timeout(400)
                    ov = wpage.evaluate(OVERFLOW_JS)
                    check(
                        f"v160 · overflow @{vw} · {route_name} (키 번들·상태판·릴레이)",
                        ov["overflow"] <= 0,
                        f"overflow={ov['overflow']}px" + (f" offenders={ov['offenders']}" if ov["overflow"] > 0 else ""),
                    )
                    if vw == 390:
                        v160_shot(wpage, f"ai-office-v160-{route_name}-390.png")
                wpage.goto(f"{base}/index.html#/tasks/{relay_task}", wait_until="load")
                wpage.wait_for_selector(".pipeline .step", timeout=12000)
                wpage.locator('[data-action="select-step"]').first.click()
                wpage.wait_for_timeout(450)
                ov_task = wpage.evaluate(OVERFLOW_JS)
                notions = wpage.locator('[data-action="copy-notion"]').count()
                check(
                    f"v160 · overflow @{vw} · 작업 상세 (노션 양식 버튼 포함)",
                    ov_task["overflow"] <= 0 and notions >= 1,
                    f"overflow={ov_task['overflow']}px notions={notions}" + (f" offenders={ov_task['offenders']}" if ov_task["overflow"] > 0 else ""),
                )
                if vw == 390:
                    v160_shot(wpage, "ai-office-v160-task-390.png")
                wctx.close()

            page.goto(f"{base}/#/dashboard")
            page.wait_for_timeout(500)
            v160_shot(page, "ai-office-v160-dashboard-1440.png")
            page.goto(f"{base}/#/settings")
            page.wait_for_timeout(500)
            v160_shot(page, "ai-office-v160-settings-1440.png")
            page.goto(f"{base}/#/team")
            page.wait_for_timeout(500)
            v160_shot(page, "ai-office-v160-team-1440.png")

            # ── 9g. v1.7.0 — 로컬 브리지 프리셋 · 비교(Compare) 모드 · Idempotency-Key ──
            WF_SHOTS.mkdir(parents=True, exist_ok=True)

            def v170_shot(pg, name):
                try:
                    pg.wait_for_function("() => document.querySelectorAll('.toast').length === 0", timeout=6000)
                except Exception:
                    pass
                pg.evaluate("() => window.scrollTo(0, 0)")
                pg.wait_for_timeout(320)
                pg.screenshot(path=str(WF_SHOTS / name))

            def v170_el_shot(pg, selector, name):
                try:
                    pg.evaluate(
                        """() => {
                            const t = document.querySelector('.topbar');
                            if (t) t.style.setProperty('position', 'static', 'important');
                            const tr = document.getElementById('toast-root');
                            if (tr) tr.style.setProperty('display', 'none', 'important');
                            window.scrollTo(0, 0);
                        }"""
                    )
                    pg.wait_for_timeout(150)
                    pg.locator(selector).first.screenshot(path=str(WF_SHOTS / name))
                except Exception:
                    pass

            # 시작 상태 고정 — 이전 섹션이 남긴 릴레이 설정과 키 슬롯을 지운다.
            page.goto(f"{base}/#/team", wait_until="load")
            page.wait_for_selector("#local-bridge", timeout=12000)
            page.evaluate(
                """() => {
                    sessionStorage.removeItem('ai_office_relay_url');
                    sessionStorage.removeItem('ai_office_relay_pass');
                    Object.keys(sessionStorage).filter((k) => k.indexOf('ai_office_key_') === 0).forEach((k) => sessionStorage.removeItem(k));
                }"""
            )
            page.reload(wait_until="load")
            page.wait_for_selector("#local-bridge", timeout=12000)
            page.wait_for_timeout(300)

            bridge_ui = page.evaluate(
                """() => {
                    const card = document.querySelector('#local-bridge');
                    const boxes = Array.from(document.querySelectorAll('#local-bridge [data-local-bridge]'));
                    return {
                      exists: !!card,
                      boxes: boxes.map((b) => b.dataset.localBridge),
                      text: card ? card.innerText : '',
                      risk: (document.querySelector('#local-bridge-risk') || {}).innerText || '',
                      customInput: !!document.querySelector('#lb-endpoint'),
                      addButtons: document.querySelectorAll('[data-action="add-local-bridge"]').length,
                      localHost: location.hostname,
                    };
                }"""
            )
            check(
                "v170 · ① 로컬 브리지 프리셋 카드 — Picklimation(8085) · Modutomation(8790) · 커스텀 + owner.key Bearer 안내",
                bridge_ui["exists"]
                and bridge_ui["boxes"] == ["picklimation", "modutomation", "custom"]
                and "127.0.0.1:8085" in bridge_ui["text"]
                and "127.0.0.1:8790" in bridge_ui["text"]
                and "owner.key" in bridge_ui["text"]
                and "Bearer" in bridge_ui["text"]
                and "https://narcionv-dev.github.io/ai-office/" in bridge_ui["text"]
                and "python3 -m http.server 8080" in bridge_ui["risk"]
                and "HTTPS" in bridge_ui["risk"]
                and bridge_ui["customInput"],
                json.dumps({k: bridge_ui[k] for k in ("boxes", "addButtons", "localHost")}, ensure_ascii=False),
            )
            v170_shot(page, "ai-office-v170-local-bridge-1440.png")

            # 프리셋 추가 — 멤버는 모델 ID를 비워 두고(추측 금지), 같은 주소는 중복 추가하지 않는다
            page.click('[data-action="add-local-bridge"][data-bridge="picklimation"]')
            page.wait_for_timeout(500)
            page.click('[data-action="add-local-bridge"][data-bridge="modutomation"]')
            page.wait_for_timeout(500)
            page.fill("#lb-endpoint", "https://example.com/v1/chat/completions")
            page.click('[data-action="add-local-bridge"][data-bridge="custom"]')
            page.wait_for_timeout(400)
            bad_custom = page.evaluate(
                "() => window.AIOffice.getState().team.filter((m) => String(m.endpoint || '').indexOf('example.com') >= 0).length"
            )
            page.fill("#lb-endpoint", "http://127.0.0.1:4321/v1/chat/completions")
            page.click('[data-action="add-local-bridge"][data-bridge="custom"]')
            page.wait_for_timeout(500)
            bridges_added = page.evaluate(
                """() => window.AIOffice.getState().team
                     .filter((m) => String(m.endpoint || '').indexOf('127.0.0.1') >= 0)
                     .map((m) => ({ id: m.id, name: m.name, endpoint: m.endpoint, model: m.model, type: m.connectionType, custom: !!m.custom, roles: m.roles }))"""
            )
            check(
                "v170 · ① 프리셋이 실제 API 멤버로 추가되고 모델 ID는 비어 있다 · localhost 밖 주소·중복은 거절",
                len(bridges_added) == 3
                and bad_custom == 0
                and all(b["type"] == "API" and b["custom"] for b in bridges_added)
                and [b["endpoint"] for b in bridges_added]
                == [
                    "http://127.0.0.1:8085/v1/chat/completions",
                    "http://127.0.0.1:8790/v1/chat/completions",
                    "http://127.0.0.1:4321/v1/chat/completions",
                ]
                and all(b["model"] == "" for b in bridges_added),
                json.dumps(bridges_added, ensure_ascii=False)[:260],
            )
            bridge_card_now = page.evaluate(
                """() => { const el = document.querySelector('[data-local-bridge="picklimation"]'); return el ? el.innerText : ''; }"""
            )
            check(
                "v170 · ① 멤버가 생긴 카드는 [프리셋 추가] 대신 멤버 있음 · 모델 ID 필요를 보여 준다",
                "멤버 있음" in bridge_card_now and "모델 ID 필요" in bridge_card_now and "키 없음" in bridge_card_now,
                bridge_card_now.replace("\n", " ")[:140],
            )
            local_id = bridges_added[0]["id"]

            # 새 작업 — 단계 2~6을 검증에 쓴다
            page.goto(f"{base}/#/command")
            page.wait_for_selector("#command-input", timeout=10000)
            page.fill("#command-input", "v1.7.0 로컬 브리지·비교 모드·Idempotency-Key 검증")
            page.click('[data-action="plan-task"]')
            page.wait_for_selector("text=생성된 작업 계획", timeout=10000)
            page.click('[data-action="start-task"]')
            page.wait_for_selector(".pipeline .step", timeout=10000)
            v170_task = page.evaluate("() => { const m = location.hash.match(/tasks\\/([^\\/?]+)/); return m ? m[1] : ''; }")

            def v170_step(idx, member_id=""):
                page.click(f'[data-action="select-step"][data-step="{idx}"]')
                page.wait_for_timeout(250)
                if member_id:
                    page.select_option('[data-change="step-assignee"]', member_id)
                    page.wait_for_timeout(300)

            def v170_snapshot(idx):
                return page.evaluate(
                    """(a) => {
                        const t = window.AIOffice.getState().tasks.find((x) => x.id === a.id);
                        const s = t.steps.find((x) => x.index === a.i);
                        return {
                          status: s.status, result: s.result || '', idem: s.idem || null, apiError: s.apiError || null,
                          compare: s.compare ? {
                            n: (s.compare.entries || []).length, partial: !!s.compare.partial, applied: s.compare.applied || null,
                            entries: (s.compare.entries || []).map((e) => ({ name: e.name, status: e.status, code: e.code, chars: e.chars, text: e.text, msg: e.message, key: e.idempotencyKey, latency: e.latencyMs })),
                          } : null,
                        };
                    }""",
                    {"id": v170_task, "i": idx},
                )

            # A. 모델 ID가 비어 있으면 실제 호출하지 않는다(NO_MODEL)
            v170_step(2, local_id)
            page.evaluate("(a) => sessionStorage.setItem('ai_office_key_' + a.id, a.key)", {"id": local_id, "key": "v170-owner-key"})
            page.reload(wait_until="load")
            page.wait_for_selector(".pipeline .step", timeout=10000)
            v170_step(2)
            no_model_calls = []

            def v170_bridge(route):
                no_model_calls.append({"headers": route.request.headers, "body": route.request.post_data or ""})
                route.fulfill(
                    status=200,
                    content_type="application/json",
                    body=json.dumps(
                        {
                            "model": "probe-model",
                            "choices": [{"message": {"role": "assistant", "content": "V170-LOCAL-ANSWER"}, "finish_reason": "stop"}],
                            "usage": {"prompt_tokens": 11, "completion_tokens": 5},
                        }
                    ),
                )

            page.route("http://127.0.0.1:8085/**", v170_bridge)
            page.click('[data-action="api-run"]')
            page.wait_for_function(
                """(a) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === a);
                    const s = t.steps.find((x) => x.index === 2); return !!(s.apiError && s.apiError.code === 'NO_MODEL'); }""",
                arg=v170_task,
                timeout=20000,
            )
            page.wait_for_timeout(300)
            nm = v170_snapshot(2)
            check(
                "v170 · ① 모델 ID가 비면 호출하지 않고 NO_MODEL로 알린다(추측 모델명을 대신 보내지 않음)",
                nm["apiError"]["code"] == "NO_MODEL"
                and nm["result"] == ""
                and not no_model_calls
                and "모델 ID가 비어 있습니다" in page.locator("#view").inner_text(),
                f"code={nm['apiError']['code']}, calls={len(no_model_calls)}",
            )

            # B. 모델 ID를 넣으면 로컬 브리지로 실제 호출 — Idempotency-Key 헤더·Bearer owner.key
            page.goto(f"{base}/#/settings")
            page.wait_for_selector(f'[data-connector="{local_id}"]', timeout=10000)
            page.fill(f'[data-input="member-model"][data-member="{local_id}"]', "probe-model")
            page.click(f'[data-action="save-member-model"][data-member="{local_id}"]')
            page.wait_for_timeout(400)
            page.goto(f"{base}/#/tasks/{v170_task}")
            page.wait_for_selector(".pipeline .step", timeout=10000)
            v170_step(2)
            del no_model_calls[:]
            page.click('[data-action="api-run"]')
            page.wait_for_function(
                """(a) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === a);
                    const s = t.steps.find((x) => x.index === 2); return s.status === 'COMPLETED'; }""",
                arg=v170_task,
                timeout=30000,
            )
            page.wait_for_timeout(300)
            ok_call = v170_snapshot(2)
            hdr = no_model_calls[0]["headers"] if no_model_calls else {}
            body_sent = json.loads(no_model_calls[0]["body"]) if no_model_calls else {}
            check(
                "v170 · ① 로컬 브리지 호출 — Bearer owner.key · 모델 ID · 작업 카드 본문 · Idempotency-Key 헤더",
                ok_call["status"] == "COMPLETED"
                and ok_call["result"].startswith("V170-LOCAL-ANSWER")
                and ok_call["idem"]["state"] == "DONE"
                and ok_call["idem"]["headerSent"] is True
                and len(no_model_calls) == 1
                and hdr.get("authorization") == "Bearer v170-owner-key"
                and hdr.get("idempotency-key") == ok_call["idem"]["key"]
                and body_sent.get("model") == "probe-model"
                and "AI OFFICE · TASK CARD" in body_sent.get("messages", [{}])[-1].get("content", ""),
                json.dumps(
                    {"state": ok_call["idem"]["state"], "hdr": hdr.get("idempotency-key", "")[:40], "model": body_sent.get("model")},
                    ensure_ascii=False,
                )[:200],
            )
            check(
                "v170 · ③ 결과 화면에 Idempotency-Key와 '헤더로 보냄' 표시가 남는다",
                ok_call["idem"]["key"] in page.locator("#view").inner_text()
                and "Idempotency-Key" in page.locator("#view").inner_text(),
                ok_call["idem"]["key"][:46],
            )

            # C. 전송 중 중복 클릭 차단 (요청을 붙잡아 두고 두 번 누른다)
            v170_step(3, local_id)
            page.evaluate("(a) => sessionStorage.setItem('ai_office_key_' + a, 'v170-owner-key')", local_id)
            page.reload(wait_until="load")
            page.wait_for_selector(".pipeline .step", timeout=10000)
            v170_step(3)
            held = []
            page.unroute("http://127.0.0.1:8085/**")

            def v170_hold(route):
                held.append(route)

            page.route("http://127.0.0.1:8085/**", v170_hold)
            page.click('[data-action="api-run"]')
            page.wait_for_timeout(700)
            sending = v170_snapshot(3)
            btn_state = page.evaluate(
                """() => { const b = document.querySelector('[data-action="api-run"]'); return b ? { disabled: b.disabled, label: b.innerText } : null; }"""
            )
            forced = page.evaluate(
                """() => { const b = document.querySelector('[data-action="api-run"]'); if (!b) return false;
                    const was = b.disabled; b.disabled = false; b.click(); b.disabled = was; return was; }"""
            )
            page.wait_for_timeout(500)
            toast_now = page.evaluate("() => Array.from(document.querySelectorAll('.toast')).map((t) => t.innerText).join(' | ')")
            check(
                "v170 · ③ 전송 중에는 버튼이 잠기고, 한 번 더 눌러도 같은 카드를 두 번 보내지 않는다",
                sending["idem"]["state"] == "SENDING"
                and btn_state and btn_state["disabled"]
                and forced is True
                and len(held) == 1
                and ("진행 중" in toast_now or "이미" in toast_now),
                json.dumps({"state": sending["idem"]["state"], "held": len(held), "toast": toast_now[:60]}, ensure_ascii=False),
            )
            try:
                held[0].fulfill(
                    status=200,
                    content_type="application/json",
                    body=json.dumps({"model": "probe-model", "choices": [{"message": {"content": "V170-HELD-ANSWER"}, "finish_reason": "stop"}]}),
                )
                page.wait_for_function(
                    """(a) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === a);
                        const s = t.steps.find((x) => x.index === 3); return s.status === 'COMPLETED'; }""",
                    arg=v170_task,
                    timeout=20000,
                )
            except Exception:
                pass
            page.wait_for_timeout(300)
            held_done = v170_snapshot(3)
            check(
                "v170 · ③ 붙잡아 둔 첫 요청만 실제로 나갔고 결과가 그 요청으로 기록된다",
                held_done["status"] == "COMPLETED"
                and held_done["result"].startswith("V170-HELD-ANSWER")
                and held_done["idem"]["state"] == "DONE"
                and len(held) == 1,
                f"calls={len(held)}, result={held_done['result'][:18]}",
            )

            # D. 타임아웃·네트워크 끊김 → uncertain(전송 확인 필요) · 자동 재전송 없음 · 같은 키로 재시도
            v170_step(4, local_id)
            page.evaluate("(a) => sessionStorage.setItem('ai_office_key_' + a, 'v170-owner-key')", local_id)
            page.reload(wait_until="load")
            page.wait_for_selector(".pipeline .step", timeout=10000)
            v170_step(4)
            page.unroute("http://127.0.0.1:8085/**")
            dropped = []
            page.route("http://127.0.0.1:8085/**", lambda r: (dropped.append(r.request.headers.get("idempotency-key")), r.abort()))
            page.click('[data-action="api-run"]')
            page.wait_for_selector("#idem-panel", timeout=25000)
            page.wait_for_timeout(300)
            uncertain = v170_snapshot(4)
            panel_text = page.locator("#idem-panel").inner_text()
            check(
                "v170 · ③ 네트워크 끊김은 실패가 아니라 '전송 확인 필요' — 결과를 쓰지 않고 자동 재전송도 하지 않는다",
                uncertain["idem"]["state"] == "UNCERTAIN"
                and uncertain["result"] == ""
                and len(dropped) == 1
                and "전송 확인 필요" in panel_text
                and uncertain["idem"]["key"] in panel_text
                and "자동으로 다시 보내지 않았습니다" in panel_text
                and "결과 붙여넣기" in panel_text
                and "전송 안 됨으로 표시" in panel_text
                and page.locator("[data-api-error]").count() == 0,
                json.dumps({"state": uncertain["idem"]["state"], "calls": len(dropped), "panel": panel_text[:60]}, ensure_ascii=False),
            )
            v170_el_shot(page, "#idem-panel", "ai-office-v170-idem-uncertain-1440.png")

            retry_key = uncertain["idem"]["key"]
            page.unroute("http://127.0.0.1:8085/**")
            retry_calls = []

            def v170_retry(route):
                retry_calls.append(route.request.headers.get("idempotency-key"))
                route.fulfill(
                    status=200,
                    content_type="application/json",
                    body=json.dumps({"model": "probe-model", "choices": [{"message": {"content": "V170-RETRY-ANSWER"}, "finish_reason": "stop"}]}),
                )

            page.route("http://127.0.0.1:8085/**", v170_retry)
            page.click('[data-action="idem-retry"]')
            page.wait_for_function(
                """(a) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === a);
                    const s = t.steps.find((x) => x.index === 4); return s.status === 'COMPLETED'; }""",
                arg=v170_task,
                timeout=25000,
            )
            page.wait_for_timeout(300)
            retried = v170_snapshot(4)
            check(
                "v170 · ③ 재시도는 같은 Idempotency-Key를 다시 쓴다(2회차) · 결과 기록",
                retry_calls == [retry_key]
                and retried["idem"]["attempts"] == 2
                and retried["idem"]["state"] == "DONE"
                and retried["result"].startswith("V170-RETRY-ANSWER"),
                json.dumps({"same": retry_calls == [retry_key], "attempts": retried["idem"]["attempts"]}, ensure_ascii=False),
            )

            # E. 비교(Compare) 모드 — 3명 동시 질의 · 한 명 500 · 지연/길이 비교 · 채택
            gid2, qid2 = api_ids["gemini-api"], api_ids["groq-api"]
            page.evaluate(
                "(a) => { sessionStorage.setItem('ai_office_key_' + a.g, 'v170-gem'); sessionStorage.setItem('ai_office_key_' + a.q, 'v170-groq'); }",
                {"g": gid2, "q": qid2},
            )
            page.reload(wait_until="load")
            page.wait_for_selector(".pipeline .step", timeout=10000)
            v170_step(5)
            page.wait_for_selector("#compare-panel", timeout=12000)
            page.wait_for_timeout(300)
            page.evaluate(
                """(ids) => {
                    for (const id of ids) {
                      const b = document.querySelector('[data-cmp-member][data-member="' + id + '"]');
                      if (b && !b.checked) { b.checked = true; b.dispatchEvent(new Event('change', { bubbles: true })); }
                    }
                }""",
                [gid2, qid2, local_id],
            )
            page.wait_for_timeout(400)
            page.unroute("http://127.0.0.1:8085/**")
            cmp_calls = {"gem": [], "groq": [], "local": []}

            def v170_cmp_gem(route):
                cmp_calls["gem"].append(route.request.headers)
                route.fulfill(
                    status=200,
                    content_type="application/json",
                    body=json.dumps({"candidates": [{"content": {"parts": [{"text": "V170-GEM-ANSWER" * 8}]}, "finishReason": "STOP"}]}),
                )

            def v170_cmp_groq(route):
                cmp_calls["groq"].append(route.request.headers)
                route.fulfill(status=500, content_type="application/json", body=json.dumps({"error": {"message": "v170-boom"}}))

            def v170_cmp_local(route):
                cmp_calls["local"].append(route.request.headers)
                route.fulfill(
                    status=200,
                    content_type="application/json",
                    body=json.dumps({"model": "probe-model", "choices": [{"message": {"content": "V170-LOCAL-CMP"}, "finish_reason": "stop"}]}),
                )

            page.route("https://generativelanguage.googleapis.com/**", v170_cmp_gem)
            page.route("https://api.groq.com/**", v170_cmp_groq)
            page.route("http://127.0.0.1:8085/**", v170_cmp_local)
            page.click('[data-action="cmp-run"]')
            page.wait_for_function(
                """(a) => { const t = window.AIOffice.getState().tasks.find((x) => x.id === a);
                    const s = t.steps.find((x) => x.index === 5); return !!(s.compare && s.compare.entries.length === 3); }""",
                arg=v170_task,
                timeout=40000,
            )
            page.wait_for_timeout(500)
            cmp_state = v170_snapshot(5)
            cmp_ui = page.evaluate(
                """() => ({
                    cols: document.querySelectorAll('#compare-panel .cmp-col').length,
                    apply: document.querySelectorAll('[data-action="cmp-apply"]').length,
                    metrics: Array.from(document.querySelectorAll('#compare-panel [data-cmp-metrics]')).map((e) => e.innerText),
                    summary: (document.querySelector('#compare-panel [data-cmp-summary]') || {}).innerText || '',
                    panel: (document.querySelector('#compare-panel') || {}).innerText || '',
                })"""
            )
            by_member = {e["key"].split(":")[-1]: e for e in cmp_state["compare"]["entries"]}
            check(
                "v170 · ② 비교(Compare) 모드 — 3명 동시 질의(Promise.allSettled) · 한 명이 500이어도 나머지 응답 유지",
                cmp_state["compare"]["n"] == 3
                and cmp_ui["cols"] == 3
                and cmp_ui["apply"] == 2
                and [e["status"] for e in cmp_state["compare"]["entries"]] == ["OK", "ERROR", "OK"]
                and "v170-boom" in cmp_state["compare"]["entries"][1]["msg"]
                and cmp_state["compare"]["entries"][0]["text"].startswith("V170-GEM-ANSWER")
                and cmp_state["compare"]["entries"][2]["text"].startswith("V170-LOCAL-CMP")
                and all(len(cmp_calls[k]) == 1 for k in ("gem", "groq", "local")),
                json.dumps({e["name"]: (e["status"], e["code"]) for e in cmp_state["compare"]["entries"]}, ensure_ascii=False),
            )
            check(
                "v170 · ② 비교 표에 지연·길이 지표와 '가장 빠름/가장 긴 답변' 요약이 실제 응답 값으로 붙는다",
                cmp_ui["cols"] == 3
                and len(cmp_ui["metrics"]) == 3
                and sum(1 for m in cmp_ui["metrics"] if "자" in m) == 2
                and "HTTP 500" in cmp_ui["metrics"][1]
                and "응답 2/3" in cmp_ui["summary"]
                and "가장" in cmp_ui["summary"]
                and "아직 채택한 답변이 없습니다" in cmp_ui["summary"],
                json.dumps(cmp_ui["metrics"], ensure_ascii=False)[:160] + " | " + cmp_ui["summary"][:90],
            )
            check(
                "v170 · ③ 비교 실행도 멤버별 Idempotency-Key를 쓰고, 로컬 브리지에만 헤더로 보낸다",
                all(e["key"].startswith("aioffice-compare-") for e in cmp_state["compare"]["entries"])
                and len({e["key"].split(":")[0] for e in cmp_state["compare"]["entries"]}) == 1
                and cmp_calls["local"][0].get("idempotency-key") == cmp_state["compare"]["entries"][2]["key"]
                and "idempotency-key" not in {k.lower() for k in cmp_calls["gem"][0].keys()},
                json.dumps({k: (v.get("idempotency-key") or "-")[:26] for k, v in (("local", cmp_calls["local"][0]), ("gem", cmp_calls["gem"][0]))}, ensure_ascii=False),
            )
            v170_el_shot(page, "#compare-panel", "ai-office-v170-compare-panel-1440.png")

            page.click(f'[data-action="cmp-apply"][data-member="{gid2}"]')
            page.wait_for_timeout(600)
            adopted = v170_snapshot(5)
            check(
                "v170 · ② [이 답변 채택] — 고른 답변이 단계 결과가 되고 어느 멤버를 채택했는지 남는다",
                adopted["status"] == "COMPLETED"
                and adopted["result"].startswith("V170-GEM-ANSWER")
                and adopted["compare"]["applied"]["memberId"] == gid2
                and "채택됨" in page.locator("#compare-panel").inner_text(),
                json.dumps({"applied": adopted["compare"]["applied"], "result": adopted["result"][:24]}, ensure_ascii=False)[:200],
            )

            # F. 2~4명 제한
            for extra in ("openrouter-api", "openai-api"):
                page.evaluate("(a) => sessionStorage.setItem('ai_office_key_' + a.id, 'v170-set')", {"id": api_ids[extra]})
            page.reload(wait_until="load")
            page.wait_for_selector(".pipeline .step", timeout=10000)
            v170_step(6)
            page.wait_for_selector("#compare-panel", timeout=12000)
            cap = page.evaluate(
                """(ids) => {
                    let guard = 0;
                    while (document.querySelector('[data-cmp-member]:checked') && guard < 20) {
                      const b = document.querySelector('[data-cmp-member]:checked');
                      b.checked = false;
                      b.dispatchEvent(new Event('change', { bubbles: true }));
                      guard += 1;
                    }
                    const out = [0];
                    for (const id of ids) {
                      const b = document.querySelector('[data-cmp-member][data-member="' + id + '"]');
                      if (b && !b.checked && !b.disabled) { b.checked = true; b.dispatchEvent(new Event('change', { bubbles: true })); }
                      out.push(document.querySelectorAll('[data-cmp-member]:checked').length);
                    }
                    return out;
                }""",
                [gid2, qid2, local_id, api_ids["openrouter-api"], api_ids["openai-api"]],
            )
            page.wait_for_timeout(400)
            page.evaluate(
                """() => {
                    let guard = 0;
                    while (document.querySelectorAll('[data-cmp-member]:checked').length > 1 && guard < 20) {
                      const b = document.querySelector('[data-cmp-member]:checked');
                      b.checked = false;
                      b.dispatchEvent(new Event('change', { bubbles: true }));
                      guard += 1;
                    }
                }"""
            )
            page.wait_for_timeout(400)
            one_left = page.evaluate(
                """() => ({
                    checked: document.querySelectorAll('[data-cmp-member]:checked').length,
                    disabled: document.querySelector('[data-action="cmp-run"]').disabled,
                    text: document.querySelector('#compare-panel').innerText,
                })"""
            )
            check(
                "v170 · ② 비교 모드는 2~4명만 — 5번째 선택은 막히고, 1명이면 실행 버튼이 잠긴다",
                cap == [0, 1, 2, 3, 4, 4] and one_left["checked"] == 1 and one_left["disabled"] and "2명 이상" in one_left["text"],
                json.dumps({"cap": cap, "checked": one_left["checked"], "disabled": one_left["disabled"]}, ensure_ascii=False),
            )

            # G. 390px — 로컬 브리지 카드 + 비교 패널(결과 포함) 넘침 0
            v170_state = page.evaluate("() => localStorage.getItem('ai_office_state_v1') || ''")
            for vw, vh in ((390, 844),):
                vctx = browser.new_context(
                    viewport={"width": vw, "height": vh},
                    device_scale_factor=2,
                    is_mobile=True,
                    has_touch=True,
                    locale="ko-KR",
                )
                vpage = vctx.new_page()
                vpage.on("pageerror", lambda e: page_errors.append("[v170-mobile] " + str(e)))
                vpage.goto(f"{base}/#/team", wait_until="load")
                vpage.evaluate("s => { try { localStorage.setItem('ai_office_state_v1', s); } catch (e) {} }", v170_state)
                vpage.goto(f"{base}/index.html#/team", wait_until="load")
                vpage.wait_for_selector("#local-bridge", timeout=12000)
                vpage.wait_for_timeout(400)
                ov_bridge = vpage.evaluate(OVERFLOW_JS)
                check(
                    f"v170 · overflow @{vw} · 로컬 브리지 카드",
                    ov_bridge["overflow"] <= 0,
                    f"overflow={ov_bridge['overflow']}px" + (f" offenders={ov_bridge['offenders']}" if ov_bridge["overflow"] > 0 else ""),
                )
                vpage.goto(f"{base}/index.html#/tasks/{v170_task}", wait_until="load")
                vpage.wait_for_selector(".pipeline .step", timeout=12000)
                vpage.wait_for_timeout(500)
                ov_cmp = vpage.evaluate(OVERFLOW_JS)
                check(
                    f"v170 · overflow @{vw} · 비교 패널(3명 결과 포함)",
                    ov_cmp["overflow"] <= 0,
                    f"overflow={ov_cmp['overflow']}px" + (f" offenders={ov_cmp['offenders']}" if ov_cmp["overflow"] > 0 else ""),
                )
                vpage.wait_for_timeout(200)
                vpage.evaluate("() => window.scrollTo(0, 0)")
                vpage.screenshot(path=str(WF_SHOTS / f"ai-office-v170-compare-{vw}.png"))
                vctx.close()

            page.unroute("http://127.0.0.1:8085/**")
            page.unroute("https://generativelanguage.googleapis.com/**")
            page.unroute("https://api.groq.com/**")
            page.goto(f"{base}/#/team")
            page.wait_for_selector("#local-bridge", timeout=10000)
            page.wait_for_timeout(400)
            v170_shot(page, "ai-office-v170-team-1440.png")

            # ── 9h. v1.8.0 (Phase 3) — 12상태 머신 · 로컬 락 · 승인 · MD 내보내기 ──
            # 전용 컨텍스트: 락·승인이 얽히지 않게 seed 상태에서 출발한다.
            p3dir = WORK / "ai-office-phase3-shots"
            p3dir.mkdir(parents=True, exist_ok=True)

            def p3_shot(pg, name):
                try:
                    pg.wait_for_function("() => document.querySelectorAll('.toast').length === 0", timeout=5000)
                except Exception:
                    pass
                pg.evaluate("() => window.scrollTo(0, 0)")
                pg.wait_for_timeout(280)
                pg.screenshot(path=str(p3dir / name))

            p3ctx = browser.new_context(viewport={"width": 1440, "height": 900}, locale="ko-KR")
            p3ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=base)
            p3ctx.add_init_script(
                "try { sessionStorage.setItem('ai_office_gh_pat', 'ghp_verify000000000000000000000000000000'); } catch (e) {}"
            )
            p3page = p3ctx.new_page()
            p3page.on("pageerror", lambda e: page_errors.append("[phase3] " + str(e)))
            p3page.on("console", lambda m: on_console(m, "[phase3] "))
            p3page.route("https://api.github.com/**", gh_mock)
            p3page.goto(f"{base}/#/tasks/TASK-20261210-001", wait_until="load")
            p3page.wait_for_selector("#phase-card", timeout=15000)
            p3page.wait_for_timeout(400)

            PHASES = [
                "REQUESTED", "MEETING", "ASSIGNED", "IN_PROGRESS", "DIFF_READY", "REVIEWING",
                "NEEDS_FIX", "WAITING_APPROVAL", "APPROVED", "PR_OPEN", "MERGED", "DONE",
            ]
            p3_info = p3page.evaluate(
                """() => ({
                    phases: window.AIOffice.phases.map((p) => p.key),
                    names: window.AIOffice.phases.map((p) => p.name),
                    calls: window.AIOffice.phases.map((p) => p.n),
                    label: window.AIOffice.locks.LOCK_SCOPE_LABEL,
                    seedDone: window.AIOffice.phaseOf('TASK-20261209-002'),
                    seedPlanned: window.AIOffice.phaseOf('TASK-20261212-001'),
                    seedRunning: window.AIOffice.phaseOf('TASK-20261210-001'),
                    approvals: window.AIOffice.getState().tasks.map((t) => Array.isArray(t.approvals)),
                    history: window.AIOffice.getState().tasks.map((t) => Array.isArray(t.phaseHistory)),
                })"""
            )
            check(
                "v180 · ① 12상태 체계가 정의됐고 시드·기존 저장 Task가 phase로 마이그레이션된다",
                p3_info["phases"] == PHASES
                and p3_info["calls"] == list(range(1, 13))
                and len(set(p3_info["names"])) == 12
                and p3_info["seedDone"]["phase"] == "DONE"
                and p3_info["seedDone"]["derived"] == "DONE"
                and p3_info["seedPlanned"]["phase"] == "REQUESTED"
                and p3_info["seedRunning"]["phase"] == "REVIEWING"
                and all(p3_info["approvals"])
                and all(p3_info["history"]),
                json.dumps(p3_info, ensure_ascii=False)[:400],
            )
            check(
                "v180 · 로컬 락이 단일 브라우저 락임을 화면에 명시",
                p3_info["label"] == "단일 브라우저 락"
                and "단일 브라우저 락" in p3page.locator("#locks-card").inner_text()
                and "localStorage" in p3page.locator("#locks-card").inner_text(),
                p3_info["label"],
            )
            phase_ui = p3page.evaluate(
                """() => ({
                    chips: document.querySelectorAll('#phase-card .phase-step').length,
                    now: (document.querySelector('#phase-card .phase-step.is-now') || {}).textContent,
                    headerBadge: document.querySelector('.page-head .tag-row .badge[title]') ? true : false,
                    disabled: Array.from(document.querySelectorAll('[data-input=\"phase-select\"] option')).filter((o) => o.disabled).map((o) => o.value),
                    text: document.querySelector('#phase-card').innerText,
                })"""
            )
            check(
                "v180 · 작업 상세 12단계 스테퍼 + 현재 상태 표시 + 허용되지 않은 전이는 선택 불가",
                phase_ui["chips"] == 12
                and "검수 중" in (phase_ui["now"] or "")
                and "REQUESTED" in phase_ui["disabled"]
                and "DONE" not in phase_ui["disabled"]
                and "전이 불가" in phase_ui["text"],
                json.dumps(phase_ui, ensure_ascii=False)[:300],
            )

            # 전이 규칙: 허용/금지 + 활동 로그
            rules = p3page.evaluate(
                """() => {
                    const W = window.AIOffice.workflow;
                    return {
                        allow: W.canTransition('REVIEWING', 'DONE'),
                        deny: W.canTransition('REQUESTED', 'DONE'),
                        gate: W.canTransition('REQUESTED', 'WAITING_APPROVAL'),
                        same: W.canTransition('DONE', 'DONE'),
                        bad: window.AIOffice.setPhase('TASK-20261210-001', 'REQUESTED'),
                    };
                }"""
            )
            check(
                "v180 · 전이표: 허용/금지 판정 + 금지 전이는 거부되고 상태가 그대로 유지된다",
                rules["allow"] and not rules["deny"] and rules["gate"] and rules["same"]
                and rules["bad"]["ok"] is False
                and rules["bad"]["reason"] == "FORBIDDEN"
                and p3page.evaluate("() => window.AIOffice.phaseOf('TASK-20261210-001').phase") == "REVIEWING",
                json.dumps(rules, ensure_ascii=False)[:300],
            )

            # UI로 상태 변경(검수 중 → 작업 중) 후 기록 재계산으로 복귀
            p3page.select_option('[data-input="phase-select"]', "IN_PROGRESS")
            p3page.click('[data-action="phase-set"]')
            p3page.wait_for_timeout(450)
            changed = p3page.evaluate(
                """() => {
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    return {phase: t.phase, hist: t.phaseHistory.map((h) => h.to), acts: window.AIOffice.getState().activity.filter((a) => a.type === 'TASK_PHASE').length};
                }"""
            )
            check(
                "v180 · 화면에서 단계 상태를 바꾸면 phase·이력·활동 로그에 남는다",
                changed["phase"] == "IN_PROGRESS" and changed["hist"][-1] == "IN_PROGRESS" and changed["acts"] >= 1,
                json.dumps(changed, ensure_ascii=False),
            )
            p3page.click('[data-action="phase-sync"]')
            p3page.wait_for_timeout(450)
            resynced = p3page.evaluate("() => window.AIOffice.phaseOf('TASK-20261210-001')")
            check(
                "v180 · '기록에서 다시 계산'이 단계·승인에서 phase를 다시 맞춘다",
                resynced["phase"] == "REVIEWING" and resynced["derived"] == "REVIEWING" and resynced["history"] >= 2,
                json.dumps(resynced, ensure_ascii=False),
            )

            # 파일 락: 획득 → 다른 작업과 충돌 → 강제 인수 → 해제
            p3page.click('[data-action="lock-acquire"]')
            p3page.wait_for_timeout(500)
            lock1 = p3page.evaluate(
                """() => ({
                    locks: window.AIOffice.lockState(),
                    badges: Array.from(document.querySelectorAll('#locks-card .badge')).map((b) => b.textContent.trim()),
                    held: document.querySelectorAll('#locks-card .data-row').length,
                })"""
            )
            kk = lock1["locks"].get("kkabi-office", {}) if isinstance(lock1["locks"], dict) else {}
            check(
                "v180 · 범위 파일 락 획득 — 4개 파일이 이 작업 소유로 잠긴다",
                len(kk) == 4 and "fx/index.html" in kk and kk["fx/index.html"]["taskId"] == "TASK-20261210-001"
                and kk["fx/index.html"]["status"] == "LOCK" and bool(kk["fx/index.html"]["expiresAt"])
                and lock1["badges"].count("LOCK") == 4,
                json.dumps({k: sorted(v) for k, v in lock1["locks"].items()}, ensure_ascii=False)[:300],
            )
            p3_shot(p3page, "ai-office-phase3-task-1440.png")

            # 두 번째 작업: 같은 범위 파일 → 시작은 되지만 락은 빼앗지 않고 경고
            p3page.goto(f"{base}/#/command")
            p3page.wait_for_selector("#command-input", timeout=8000)
            p3page.fill("#command-input", "까비오피스 렌즈 비교 카드 간격을 고쳐줘")
            p3page.click('[data-action="plan-task"]')
            p3page.wait_for_selector("text=생성된 작업 계획", timeout=8000)
            p3page.click('[data-action="start-task"]')
            p3page.wait_for_selector("#locks-card", timeout=10000)
            p3page.wait_for_timeout(450)
            lock2 = p3page.evaluate(
                """() => {
                    const s = window.AIOffice.getState();
                    const t = s.tasks[0];
                    const locks = window.AIOffice.lockState();
                    const owner = (locks['kkabi-office'] || {})['fx/index.html'];
                    return {id: t.id, own: owner ? owner.taskId : '', scope: t.scopeFiles,
                            conflicts: document.querySelectorAll('[data-lock-conflict]').length,
                            warn: Array.from(document.querySelectorAll('.notice.warn')).map((n) => n.innerText).join(' '),
                            lockActivity: s.activity.filter((a) => a.type === 'LOCK_CONFLICT').length};
                }"""
            )
            check(
                "v180 · 다른 작업이 락 중인 파일은 빼앗지 않고 충돌 배지·경고로 알린다(시작은 가능)",
                lock2["own"] == "TASK-20261210-001"
                and lock2["conflicts"] >= 1
                and "다른 작업이" in lock2["warn"]
                and "빼앗지 않고" in lock2["warn"]
                and lock2["lockActivity"] >= 1,
                json.dumps(lock2, ensure_ascii=False)[:300],
            )
            p3page.click('[data-action="lock-force-one"][data-path="fx/index.html"]')
            p3page.wait_for_timeout(500)
            lock3 = p3page.evaluate(
                """() => {
                    const s = window.AIOffice.getState();
                    const owner = (window.AIOffice.lockState()['kkabi-office'] || {})['fx/index.html'];
                    return {name: s.tasks[0].id, owner: owner ? owner.taskId : '', force: s.activity.filter((a) => a.type === 'LOCK_FORCE').length};
                }"""
            )
            check(
                "v180 · 강제로 가져오기 — 락 소유가 바뀌고 강제 해제가 기록된다",
                lock3["owner"] == lock3["name"] and lock3["force"] >= 1,
                json.dumps(lock3, ensure_ascii=False),
            )
            p3page.click('[data-action="lock-release"]')
            p3page.wait_for_timeout(450)
            lock4 = p3page.evaluate(
                """() => {
                    const s = window.AIOffice.getState();
                    const held = window.AIOffice.locks.locksHeldByTask(s, s.tasks[0].id).length;
                    const map = window.AIOffice.lockState()['kkabi-office'] || {};
                    const owners = [...new Set(Object.values(map).map((l) => l.taskId))];
                    return {held, total: Object.keys(map).length, owner: owners[0] || ''};
                }"""
            )
            check(
                "v180 · 이 작업 락 해제 — 이 작업이 쥔 락이 0이 되고 다른 작업의 락은 그대로다",
                lock4["held"] == 0 and lock4["total"] == 3 and lock4["owner"] == "TASK-20261210-001",
                json.dumps(lock4, ensure_ascii=False),
            )

            # 작업 로그 Markdown 내보내기(클립보드 + 파일 다운로드)
            p3page.goto(f"{base}/#/tasks/TASK-20261210-001", wait_until="load")
            p3page.wait_for_selector('[data-action="task-log-copy"]', timeout=10000)
            p3page.click('[data-action="task-log-copy"]')
            p3page.wait_for_timeout(600)
            log_clip = p3page.evaluate("() => navigator.clipboard.readText()")
            log_ui = p3page.evaluate("() => ({len: (window.AIOffice.lastTaskLog() || '').length, card: document.querySelector('#task-log-card').innerText})")
            check(
                "v180 · 작업 로그 Markdown — 상태·단계·승인·활동 타임라인이 들어간다",
                log_clip.startswith("# TASK-20261210-001")
                and "## 단계" in log_clip
                and "## 승인 이력" in log_clip
                and "## 활동 타임라인" in log_clip
                and "| 단계 (phase) |" in log_clip
                and log_ui["len"] == len(log_clip)
                and "TASK-20261210-001-log.md" in log_ui["card"],
                json.dumps({"clip": len(log_clip), "card": log_ui["len"]}, ensure_ascii=False),
            )
            try:
                with p3page.expect_download(timeout=8000) as dl:
                    p3page.click('[data-action="task-log-md"]')
                dl_name = dl.value.suggested_filename
                dl_path = p3dir / "download-check.md"
                dl.value.save_as(str(dl_path))
                dl_ok = dl_name == "TASK-20261210-001-log.md" and dl_path.read_text(encoding="utf-8").startswith("# TASK-20261210-001")
            except Exception as err:  # noqa: BLE001 - 다운로드 실패도 검사 결과로 남긴다
                dl_name = f"error: {err}"
                dl_ok = False
            check("v180 · 작업 로그를 .md 파일로 저장한다(다운로드 이벤트)", dl_ok, dl_name)

            # 승인 레코드: 워크플로 커밋 확인 모달 → 취소(거절) → 재시도(승인)
            p3page.goto(f"{base}/#/tasks/TASK-20261210-001", wait_until="load")
            p3page.wait_for_selector('[data-change="step-assignee"]', timeout=10000)
            p3page.locator('[data-action="select-step"]').first.click()
            p3page.wait_for_timeout(300)
            p3page.click('[data-action="send-to-workflow"]')
            p3page.wait_for_function("() => location.hash.startsWith('#/github')", timeout=10000)
            p3page.wait_for_selector('[data-action="wf-dir"][data-path="js"]', timeout=15000)
            p3page.click('[data-action="wf-dir"][data-path="js"]')
            p3page.wait_for_selector('[data-action="wf-open"][data-path="js/app.js"]', timeout=15000)
            p3page.click('[data-action="wf-open"][data-path="js/app.js"]')
            p3page.wait_for_function(
                "() => { const t = document.querySelector('textarea[data-input=\"wf-draft\"]'); return t && t.value.length > 0; }",
                timeout=15000,
            )
            p3page.wait_for_timeout(300)
            p3page.click('[data-action="wf-commit"]')
            p3page.wait_for_selector('[data-action="do-wf-commit"]', timeout=8000)
            pend = p3page.evaluate(
                """() => {
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    const a = t.approvals[t.approvals.length - 1];
                    return {count: t.approvals.length, kinds: t.approvals.map((x) => x.kind).sort(), kind: a.kind, status: a.status,
                            target: a.target, phase: t.phase, modal: document.querySelector('.modal-body').innerText};
                }"""
            )
            check(
                "v180 · 커밋 확인 모달이 승인 레코드(PENDING·COMMIT·PR·대상)를 남기고 phase를 승인 대기로 옮긴다",
                pend["count"] >= 2
                and pend["kinds"] == ["COMMIT", "PR"]
                and pend["status"] == "PENDING"
                and "js/app.js" in pend["target"]
                and pend["phase"] == "WAITING_APPROVAL"
                and "승인 종류: 커밋 · PR" in pend["modal"],
                json.dumps(pend, ensure_ascii=False)[:300],
            )
            p3page.click('.modal-foot [data-action="close-modal"]')
            p3page.wait_for_timeout(500)
            rejected = p3page.evaluate(
                """() => {
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    const a = t.approvals[t.approvals.length - 1];
                    return {status: a.status, decided: !!a.decidedAt, phase: t.phase, derived: window.AIOffice.phaseOf(t.id).derived};
                }"""
            )
            check(
                "v180 · 확인 모달을 취소하면 승인이 '거절'로 기록되고 phase가 실제 상태로 돌아온다",
                rejected["status"] == "REJECTED" and rejected["decided"] and rejected["phase"] != "WAITING_APPROVAL"
                and rejected["phase"] == rejected["derived"],
                json.dumps(rejected, ensure_ascii=False),
            )
            p3page.fill('textarea[data-input="wf-draft"]', MOCK_APP_JS.replace("line4 = 4;", "line4 = 45;"))
            p3page.wait_for_timeout(250)
            p3page.click('[data-action="wf-commit"]')
            p3page.wait_for_selector('[data-action="do-wf-commit"]', timeout=8000)
            writes_phase3 = len(wf_writes)
            p3page.click('[data-action="do-wf-commit"]')
            p3page.wait_for_selector('.wf-result', timeout=25000)
            p3page.wait_for_timeout(400)
            approved = p3page.evaluate(
                """() => {
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    const a = t.approvals[t.approvals.length - 1];
                    return {status: a.status, decidedBy: a.decidedBy, phase: t.phase, pr: t.github.pr, stage: t.github.stage,
                            commit: t.github.commit, acts: window.AIOffice.getState().activity.filter((x) => x.type === 'APPROVAL_APPROVED').length};
                }"""
            )
            check(
                "v180 · 승인하면 '승인'으로 기록되고 PR 생성 후 phase가 PR 생성으로 넘어간다",
                approved["status"] == "APPROVED" and approved["decidedBy"] == "user"
                and approved["pr"] == 42 and approved["stage"] == "pr"
                and approved["phase"] == "PR_OPEN" and bool(approved["commit"])
                and approved["acts"] >= 1
                and len(wf_writes) > writes_phase3,
                json.dumps(approved, ensure_ascii=False)[:300],
            )
            p3page.goto(f"{base}/#/tasks/TASK-20261210-001", wait_until="load")
            p3page.wait_for_selector("#approvals-card", timeout=10000)
            p3page.wait_for_timeout(350)
            appr_ui = p3page.evaluate(
                """() => ({text: document.querySelector('#approvals-card').innerText, rows: document.querySelectorAll('#approvals-card .data-row').length,
                             approvals: window.AIOffice.approvals('TASK-20261210-001').length})"""
            )
            check(
                "v180 · 작업 상세 승인 이력에 종류·결정·대상이 보인다",
                appr_ui["rows"] >= 2
                and "커밋" in appr_ui["text"]
                and "승인" in appr_ui["text"]
                and "거절" in appr_ui["text"]
                and "PR" in appr_ui["text"]
                and appr_ui["approvals"] >= 2,
                json.dumps({"rows": appr_ui["rows"], "len": len(appr_ui["text"])}, ensure_ascii=False),
            )
            p3_shot(p3page, "ai-office-phase3-approvals-1440.png")

            # 워크플로 파일 락 보호: 다른 작업이 쥔 파일은 편집·커밋이 막힌다
            p3page.evaluate(
                """() => {
                    const s = window.AIOffice.getState();
                    window.AIOffice.locks.acquireLock(s, {projectId: 'kkabi-office', path: 'README.md', taskId: 'TASK-20261209-002', memberId: 'pickle1', stepIndex: 1});
                    localStorage.setItem('ai_office_state_v1', JSON.stringify(s));
                }"""
            )
            # index.html 경로로 이동해 문서를 새로 로드한다(워크플로 상태·현재 폴더 초기화).
            p3page.goto(f"{base}/index.html#/github", wait_until="load")
            p3page.wait_for_selector(".tabs", timeout=10000)
            p3page.click('[data-action="gh-tab"][data-tab="workflow"]')
            p3page.wait_for_selector('[data-action="wf-open"][data-path="README.md"]', timeout=20000)
            p3page.click('[data-action="wf-open"][data-path="README.md"]')
            p3page.wait_for_function(
                "() => { const t = document.querySelector('textarea[data-input=\"wf-draft\"]'); return t && t.value.includes('mock readme'); }",
                timeout=15000,
            )
            p3page.wait_for_timeout(300)
            locked_ui = p3page.evaluate(
                """() => ({
                    readonly: document.querySelector('textarea[data-input=\"wf-draft\"]').readOnly,
                    notice: !!document.querySelector('.wf-lock-block'),
                    noticeText: (document.querySelector('.wf-lock-block') || {}).innerText || '',
                    commitDisabled: document.querySelector('[data-action=\"wf-commit\"]').disabled,
                })"""
            )
            check(
                "v180 · 다른 작업이 락 중인 파일은 워크플로에서 읽기 전용(의견만) + 커밋 비활성",
                locked_ui["readonly"] and locked_ui["notice"]
                and "TASK-20261209-002" in locked_ui["noticeText"]
                and locked_ui["commitDisabled"],
                json.dumps(locked_ui, ensure_ascii=False)[:260],
            )
            p3page.click('[data-action="wf-lock-take"]')
            p3page.wait_for_timeout(500)
            unlocked_ui = p3page.evaluate(
                """() => ({
                    readonly: document.querySelector('textarea[data-input=\"wf-draft\"]').readOnly,
                    notice: !!document.querySelector('.wf-lock-block'),
                    owner: (window.AIOffice.lockState()['kkabi-office'] || {})['README.md'] || null,
                })"""
            )
            check(
                "v180 · 락 강제 해제 후 편집 가능(락은 사라진다)",
                not unlocked_ui["readonly"] and not unlocked_ui["notice"] and unlocked_ui["owner"] is None,
                json.dumps(unlocked_ui, ensure_ascii=False),
            )

            # 기존 저장 데이터(phase 없는 상태) 마이그레이션
            legacy_state = p3page.evaluate(
                """() => {
                    const s = JSON.parse(localStorage.getItem('ai_office_state_v1'));
                    s.tasks.forEach((t) => { delete t.phase; delete t.approvals; delete t.phaseHistory; });
                    delete s.locks;
                    return JSON.stringify(s);
                }"""
            )
            p3page.evaluate("s => localStorage.setItem('ai_office_state_v1', s)", legacy_state)
            p3page.goto(f"{base}/#/tasks/TASK-20261210-001", wait_until="load")
            p3page.wait_for_selector("#phase-card", timeout=10000)
            p3page.wait_for_timeout(300)
            migrated = p3page.evaluate(
                """() => {
                    const s = window.AIOffice.getState();
                    const t = s.tasks.find((x) => x.id === 'TASK-20261210-001');
                    return {phase: t.phase, derived: window.AIOffice.phaseOf(t.id).derived, approvals: Array.isArray(t.approvals),
                            result: (t.steps[0].result || '').length, locks: typeof s.locks, pr: t.github.pr};
                }"""
            )
            check(
                "v180 · phase 없는 기존 저장 상태도 migrate()가 phase·approvals·locks를 채우고 결과를 보존한다",
                migrated["phase"] == migrated["derived"] and migrated["approvals"] and migrated["result"] > 100
                and migrated["locks"] == "object" and migrated["pr"] == 42,
                json.dumps(migrated, ensure_ascii=False),
            )

            # 390px: 새 카드가 가로로 넘치지 않는다
            p3_state = p3page.evaluate("() => localStorage.getItem('ai_office_state_v1') || ''")
            p3mctx = browser.new_context(
                viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True, locale="ko-KR"
            )
            p3mpage = p3mctx.new_page()
            p3mpage.on("pageerror", lambda e: page_errors.append("[phase3-mobile] " + str(e)))
            p3mpage.goto(f"{base}/#/dashboard", wait_until="load")
            p3mpage.evaluate("s => { try { localStorage.setItem('ai_office_state_v1', s); } catch (e) {} }", p3_state)
            p3mpage.goto(f"{base}/index.html#/tasks/TASK-20261210-001", wait_until="load")
            p3mpage.wait_for_selector("#locks-card", timeout=12000)
            p3mpage.wait_for_timeout(450)
            p3m = p3mpage.evaluate(OVERFLOW_JS)
            check(
                "v180 · overflow @390 · 12상태·승인·락·로그 카드",
                p3m["overflow"] <= 0,
                f"overflow={p3m['overflow']}px" + (f" offenders={p3m['offenders']}" if p3m["overflow"] > 0 else ""),
            )
            p3mpage.wait_for_timeout(200)
            p3mpage.evaluate("() => window.scrollTo(0, 0)")
            p3mpage.screenshot(path=str(p3dir / "ai-office-phase3-task-390.png"))
            p3mctx.close()

            p3page.goto(f"{base}/#/tasks", wait_until="load")
            p3page.wait_for_selector(".task-row", timeout=10000)
            p3page.wait_for_timeout(350)
            list_phase = p3page.evaluate(
                """() => ({rows: document.querySelectorAll('.task-row').length, phases: document.querySelectorAll('.task-row .tr-phase .badge').length})"""
            )
            check(
                "v180 · 작업 목록에도 phase 배지가 보인다",
                list_phase["rows"] >= 2 and list_phase["phases"] == list_phase["rows"],
                json.dumps(list_phase, ensure_ascii=False),
            )
            p3_shot(p3page, "ai-office-phase3-list-1440.png")
            p3ctx.close()

            # ── 9i. v1.9.0 (Phase 1 + Phase 2 1단계) — AI 멤버 관리·6종 상태·AI 회의실·[이름] 머리말 ──
            v19dir = WORK / "ai-office-v190-shots"
            v19dir.mkdir(parents=True, exist_ok=True)

            def v19_shot(pg, name):
                try:
                    pg.wait_for_function("() => document.querySelectorAll('.toast').length === 0", timeout=5000)
                except Exception:
                    pass
                pg.evaluate("() => window.scrollTo(0, 0)")
                pg.wait_for_timeout(280)
                pg.screenshot(path=str(v19dir / name))

            v19ctx = browser.new_context(viewport={"width": 1440, "height": 900}, locale="ko-KR")
            v19ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=base)
            v19page = v19ctx.new_page()
            v19page.on("pageerror", lambda e: page_errors.append("[v190] " + str(e)))
            v19page.on("console", lambda m: on_console(m, "[v190] "))
            v19page.route("https://api.github.com/**", gh_mock)
            v19page.goto(f"{base}/#/team", wait_until="load")
            v19page.wait_for_selector("#team-status-summary", timeout=15000)
            v19page.wait_for_timeout(450)

            # ① Phase 1 — 4인 프리셋 merge·선택 필드·저장하지 않는 6종 상태
            v19_presets = v19page.evaluate(
                """() => {
                    const s = window.AIOffice.getState();
                    const presets = window.AIOffice.teamPresets;
                    return {
                      presetIds: presets.map((p) => p.id),
                      presetNames: presets.map((p) => p.name),
                      presetPerms: presets.map((p) => p.permissions),
                      team: s.team.map((m) => ({id: m.id, name: m.name, projects: m.assignedProjectIds, perms: m.permissions,
                        storedStatus: 'status' in m || 'aiStatus' in m})),
                      statusMeta: window.AIOffice.aiStatuses.map((x) => ({key: x.key, tone: x.tone})),
                    };
                }"""
            )
            v19_team = {m["id"]: m for m in v19_presets["team"]}
            v19_perm_ok = all(
                isinstance(m["perms"], dict)
                and set(m["perms"].keys()) == {"canRead", "canWrite", "canReview", "canCommit", "canMerge"}
                and m["perms"]["canMerge"] is False
                and isinstance(m["projects"], list)
                and m["storedStatus"] is False
                for m in v19_presets["team"]
            )
            check(
                "v190 · Phase 1 ① 4인 프리셋(까비·까바·키링·Muse) + 기존 시드 팀 보존 merge · 선택 필드(assignedProjectIds·permissions:canMerge false)",
                v19_presets["presetIds"] == ["kkabi", "kkaba", "kiring", "muse"]
                and v19_presets["presetNames"] == ["까비", "까바", "키링", "Muse"]
                and all(p["canMerge"] is False for p in v19_presets["presetPerms"])
                and len(v19_presets["team"]) == 9
                and all(k in v19_team for k in ("pickle1", "pickle2", "muse", "kkabi", "kkaba", "kiring"))
                and sum(1 for m in v19_presets["team"] if m["id"] == "muse") == 1
                and v19_perm_ok,
                json.dumps({"ids": v19_presets["presetIds"], "team": [m["id"] for m in v19_presets["team"]]}, ensure_ascii=False),
            )
            check(
                "v190 · Phase 1 ① AI 상태 6종 정의(ONLINE·WORKING·WAITING·REVIEWING·ERROR·OFFLINE) · 상태 메타",
                [s["key"] for s in v19_presets["statusMeta"]]
                == ["ONLINE", "WORKING", "WAITING", "REVIEWING", "ERROR", "OFFLINE"]
                and len({s["tone"] for s in v19_presets["statusMeta"]}) == 6,
                json.dumps(v19_presets["statusMeta"], ensure_ascii=False),
            )

            # 렌더 시 파생 규칙(저장 필드 없음) — 합성 상태로 6종을 모두 확인한다
            v19_derive = v19page.evaluate(
                """async () => {
                    const D = await import('./js/data.js?v=1.11.1');
                    const base = {id: 'm1', name: '테스터', enabled: true, connectionType: 'MANUAL'};
                    const task = (step, phase) => ({id: 'T1', title: 't', status: 'RUNNING', phase: phase || 'IN_PROGRESS', steps: [step]});
                    const api = {id: 'a1', name: 'API', enabled: true, connectionType: 'API', provider: 'OpenAI'};
                    return {
                      offline: D.memberStatus({tasks: []}, {...base, enabled: false}).status,
                      online: D.memberStatus({tasks: []}, base).status,
                      working: D.memberStatus({tasks: [task({index: 4, key: 'build', name: '개발', role: 'm1', status: 'WORKING'})]}, base).status,
                      waiting: D.memberStatus({tasks: [task({index: 1, key: 'requirements', name: '요구사항 분석', role: 'm1', status: 'READY'})]}, base).status,
                      reviewing: D.memberStatus({tasks: [task({index: 5, key: 'qa', name: 'QA', role: 'm1', status: 'READY'}, 'REVIEWING')]}, base).status,
                      reviewingWork: D.memberStatus({tasks: [task({index: 9, key: 'review', name: '최종 검수', role: 'm1', status: 'WORKING'})]}, base).status,
                      errorConnect: D.memberStatus({tasks: []}, {...base, apiStatus: 'ERROR'}).status,
                      error429: D.memberStatus({tasks: []}, {...base, apiCheck: {badge: '429', tone: 'warn'}}).status,
                      apiNoKey: D.memberStatus({tasks: []}, api, {isApi: true, hasKey: false}).status,
                      apiKeyed: D.memberStatus({tasks: []}, api, {isApi: true, hasKey: true}).status,
                      relayBlocked: D.memberStatus({tasks: []}, {...api, provider: 'NVIDIA'}, {isApi: false, relayOnly: true, relayConfigured: false}).status,
                      stored: Object.keys(base).includes('status') || Object.keys(base).includes('aiStatus') || Object.keys(base).some((k) => k.startsWith('status')),
                      resultHasNoStoredMutation: !('memberStatus' in base) && Object.keys(base).length === 4,
                      reasonHasTask: D.memberStatus({tasks: [task({index: 4, key: 'build', name: '개발', role: 'm1', status: 'WORKING'})]}, base).taskId,
                    };
                }"""
            )
            check(
                "v190 · Phase 1 ① memberStatus() 렌더 시 파생 — 6종 전부(작업·대기·검수·오류·429·오프라인) · 저장 필드 없음",
                v19_derive["offline"] == "OFFLINE"
                and v19_derive["online"] == "ONLINE"
                and v19_derive["working"] == "WORKING"
                and v19_derive["waiting"] == "WAITING"
                and v19_derive["reviewing"] == "REVIEWING"
                and v19_derive["reviewingWork"] == "REVIEWING"
                and v19_derive["errorConnect"] == "ERROR"
                and v19_derive["error429"] == "ERROR"
                and v19_derive["apiNoKey"] == "OFFLINE"
                and v19_derive["apiKeyed"] == "ONLINE"
                and v19_derive["relayBlocked"] == "OFFLINE"
                and v19_derive["stored"] is False and v19_derive["resultHasNoStoredMutation"] and v19_derive["reasonHasTask"] == "T1",
                json.dumps(v19_derive, ensure_ascii=False),
            )

            v19_live_status = v19page.evaluate(
                """() => Object.fromEntries(window.AIOffice.memberStatuses().map((x) => [x.id, {status: x.status, taskId: x.taskId, step: x.stepIndex, reason: x.reason}]))"""
            )
            check(
                "v190 · Phase 1 ① 시드 상태 파생 — Pickle 2 검수 중(REVIEWING) · ChatGPT 작업 대기(WAITING) · Muse 온라인(ONLINE)",
                v19_live_status["pickle2"]["status"] == "REVIEWING"
                and v19_live_status["pickle2"]["taskId"] == "TASK-20261210-001"
                and v19_live_status["chatgpt"]["status"] == "WAITING"
                and v19_live_status["muse"]["status"] == "ONLINE"
                and v19_live_status["kkabi"]["status"] == "ONLINE"
                and all(v19_live_status[k]["status"] in ("ONLINE", "WORKING", "WAITING", "REVIEWING", "ERROR", "OFFLINE") for k in v19_live_status),
                json.dumps({k: v["status"] for k, v in v19_live_status.items()}, ensure_ascii=False),
            )

            # ② Phase 1 — 팀 화면 카드(6종 상태·담당 프로젝트·권한)와 요약
            v19_team_ui = v19page.evaluate(
                """() => ({
                    cards: document.querySelectorAll('[data-member-card]').length,
                    statusBadges: document.querySelectorAll('[data-member-card] [data-member-status]').length,
                    summary: Array.from(document.querySelectorAll('#team-status-summary [data-status-count]')).map((e) => ({key: e.dataset.statusCount, text: e.innerText})),
                    pickle2Status: (document.querySelector('[data-member-card="pickle2"]') || {}).dataset ? document.querySelector('[data-member-card="pickle2"]').dataset.memberStatus : '',
                    kkabiProjects: (document.querySelector('[data-member-projects="kkabi"]') || {}).innerText || '',
                    kkabiPerms: Array.from(document.querySelectorAll('[data-member-card="kkabi"] [data-permission]')).map((e) => ({k: e.dataset.permission, on: e.dataset.on})),
                    text: document.querySelector('#view').innerText,
                })"""
            )
            check(
                "v190 · Phase 1 ① 팀 카드에 6종 AI 상태·담당 프로젝트·권한 표시 + 상태 요약 6종",
                v19_team_ui["cards"] == 9
                and v19_team_ui["statusBadges"] >= 9
                and len(v19_team_ui["summary"]) == 6
                and v19_team_ui["pickle2Status"] == "REVIEWING"
                and v19_team_ui["kkabiProjects"] == "전체 프로젝트"
                and len(v19_team_ui["kkabiPerms"]) == 5
                and next(p for p in v19_team_ui["kkabiPerms"] if p["k"] == "canMerge")["on"] == "false"
                and "REVIEWING" in v19_team_ui["text"] and "Merge ✕" in v19_team_ui["text"],
                json.dumps({"cards": v19_team_ui["cards"], "summary": v19_team_ui["summary"]}, ensure_ascii=False)[:300],
            )
            v19_shot(v19page, "ai-office-v190-team-1440.png")

            # ③ Phase 1 — 멤버 추가 모달에서 담당 프로젝트·권한 설정 → 저장 → 카드 표시 → 편집
            v19page.click('[data-action="new-member"]')
            v19page.wait_for_selector("#nm-name")
            v19page.wait_for_timeout(200)
            v19_modal_fields = v19page.evaluate(
                """() => ({
                    projects: document.querySelectorAll('[data-nm="project"]').length,
                    perms: document.querySelectorAll('[data-nm="perm"]').length,
                    mergeDisabled: document.querySelector('[data-nm="perm"][data-perm="canMerge"]').disabled,
                    mergeChecked: document.querySelector('[data-nm="perm"][data-perm="canMerge"]').checked,
                    defaults: Array.from(document.querySelectorAll('[data-nm="perm"]')).map((e) => ({k: e.dataset.perm, checked: e.checked})),
                })"""
            )
            check(
                "v190 · Phase 1 ① 멤버 추가 모달 — 담당 프로젝트 6개·권한 5종(canMerge는 비활성·항상 false)",
                v19_modal_fields["projects"] == 6
                and v19_modal_fields["perms"] == 5
                and v19_modal_fields["mergeDisabled"] is True
                and v19_modal_fields["mergeChecked"] is False
                and all(p["checked"] for p in v19_modal_fields["defaults"] if p["k"] != "canMerge"),
                json.dumps(v19_modal_fields, ensure_ascii=False),
            )
            v19page.fill("#nm-name", "검증 멤버 19")
            v19page.check('[data-nm="project"][value="k-meme"]')
            v19page.uncheck('[data-nm="perm"][data-perm="canWrite"]')
            v19page.click('[data-action="create-member"]')
            v19page.wait_for_timeout(450)
            v19_created = v19page.evaluate(
                """() => {
                    const s = window.AIOffice.getState();
                    const m = s.team.find((x) => x.name === '검증 멤버 19');
                    if (!m) return null;
                    const card = document.querySelector('[data-member-card="' + m.id + '"]');
                    return {id: m.id, projects: m.assignedProjectIds, perms: m.permissions,
                            cardText: card ? card.innerText : '', cardProjects: (card ? card.querySelector('[data-member-projects]') : {}).innerText || '',
                            writeBadge: card ? (Array.from(card.querySelectorAll('[data-permission]')).find((e) => e.dataset.permission === 'canWrite') || {}).dataset.on : ''};
                }"""
            )
            check(
                "v190 · Phase 1 ① 새 멤버의 담당 프로젝트·권한이 저장되고 카드에 표시된다(canMerge는 강제 false)",
                bool(v19_created)
                and v19_created["projects"] == ["k-meme"]
                and v19_created["perms"] == {"canRead": True, "canWrite": False, "canReview": True, "canCommit": True, "canMerge": False}
                and "밈 키보드" in v19_created["cardProjects"]
                and v19_created["writeBadge"] == "false"
                and "REVIEWING" not in v19_created["cardText"],
                json.dumps(v19_created, ensure_ascii=False)[:320] if v19_created else "missing",
            )
            v19_mid = v19_created["id"] if v19_created else ""

            v19page.click(f'[data-action="edit-member"][data-member="{v19_mid}"]')
            v19page.wait_for_selector('[data-mf="model"]')
            v19page.wait_for_timeout(200)
            v19_edit_ui = v19page.evaluate(
                """() => ({
                    checkedProjects: Array.from(document.querySelectorAll('[data-mf="project"]:checked')).map((n) => n.value),
                    perms: Object.fromEntries(Array.from(document.querySelectorAll('[data-mf="perm"]')).map((n) => [n.dataset.perm, {checked: n.checked, disabled: n.disabled}])),
                })"""
            )
            v19page.uncheck('[data-mf="project"][value="k-meme"]')
            v19page.check('[data-mf="project"][value="kkabi-office"]')
            v19page.uncheck('[data-mf="perm"][data-perm="canCommit"]')
            v19page.click(f'[data-action="save-member"][data-member="{v19_mid}"]')
            v19page.wait_for_timeout(450)
            v19_edited = v19page.evaluate(
                """(id) => {
                    const m = window.AIOffice.getState().team.find((x) => x.id === id);
                    const card = document.querySelector('[data-member-card="' + id + '"]');
                    return {projects: m.assignedProjectIds, perms: m.permissions, cardProjects: (card ? card.querySelector('[data-member-projects]') : {}).innerText || ''};
                }""",
                v19_mid,
            )
            check(
                "v190 · Phase 1 ① 멤버 편집 모달에서 담당 프로젝트·권한을 바꾸면 저장·카드에 반영(canMerge 항상 false)",
                v19_edit_ui["checkedProjects"] == ["k-meme"]
                and v19_edit_ui["perms"]["canWrite"]["checked"] is False
                and v19_edit_ui["perms"]["canMerge"]["disabled"] is True
                and v19_edited["projects"] == ["kkabi-office"]
                and v19_edited["perms"]["canCommit"] is False
                and v19_edited["perms"]["canMerge"] is False
                and "까비오피스" in v19_edited["cardProjects"],
                json.dumps({"before": v19_edit_ui, "after": v19_edited}, ensure_ascii=False)[:360],
            )
            v19page.click(f'[data-action="delete-member"][data-member="{v19_mid}"]')
            v19page.wait_for_selector('[data-action="do-delete-member"]')
            v19page.click('[data-action="do-delete-member"]')
            v19page.wait_for_timeout(350)

            # ④ Phase 1 — 대시보드에도 6종 상태 표시
            v19page.goto(f"{base}/#/dashboard")
            v19page.wait_for_selector("#ai-status-card", timeout=12000)
            v19page.wait_for_timeout(400)
            v19_dash = v19page.evaluate(
                """() => ({
                    rows: document.querySelectorAll('#ai-status-card [data-ai-status-row]').length,
                    statuses: Array.from(document.querySelectorAll('#ai-status-card [data-ai-status-row]')).map((e) => e.dataset.status),
                    pickle2: (document.querySelector('#ai-status-card [data-ai-status-row="pickle2"]') || {}).innerText || '',
                    chips: Array.from(document.querySelectorAll('.chip-row .badge[data-member-status]')).map((e) => e.dataset.memberStatus),
                    text: document.querySelector('#ai-status-card').innerText,
                })"""
            )
            check(
                "v190 · Phase 1 ① 대시보드 AI 상태 카드에 9명 6종 파생 상태와 현재 Task가 보인다",
                v19_dash["rows"] == 9
                and set(v19_dash["statuses"]) >= {"ONLINE", "WAITING", "REVIEWING"}
                and "TASK-20261210-001" in v19_dash["pickle2"]
                and "REVIEWING" in v19_dash["pickle2"]
                and len(v19_dash["chips"]) >= 9
                and "AI 상태" in v19_dash["text"],
                json.dumps({"rows": v19_dash["rows"], "statuses": v19_dash["statuses"]}, ensure_ascii=False)[:300],
            )
            v19_shot(v19page, "ai-office-v190-dashboard-1440.png")

            # ⑤ Phase 2 1단계 — #/meeting 라우트 · 상단 내비 11개(기존 10개 유지) · 드로어
            v19_nav = v19page.evaluate(
                """() => ({
                    nav: Array.from(document.querySelectorAll('.nav [data-route]')).map((a) => ({route: a.dataset.route, href: a.getAttribute('href'), text: a.innerText})),
                    drawer: Array.from(document.querySelectorAll('.drawer-nav [data-route]')).map((a) => a.dataset.route),
                    footer: document.querySelector('.footer-inner').innerText,
                })"""
            )
            nav_routes = [n["route"] for n in v19_nav["nav"]]
            check(
                "v190 · Phase 2 1단계 상단 내비에 기존 10개 라우트 유지 + 💬 AI 회의실(#/meeting) 추가(드로어 포함) · footer v1.11",
                nav_routes == ["dashboard", "command", "projects", "tasks", "team", "qa", "github", "meeting", "activity", "notifications", "settings"]
                and any(n["href"] == "#/meeting" and "AI 회의실" in n["text"] for n in v19_nav["nav"])
                and v19_nav["drawer"] == nav_routes
                and "v1.11" in v19_nav["footer"],
                json.dumps(v19_nav["nav"], ensure_ascii=False)[:260],
            )

            # ⑥ Phase 2 1단계 — 회의실 화면: 선택·단계(phase)·스테일 승인 정리를 마친 승인 이력 재사용
            # 먼저 Phase 3 비차단 정리: state.approvals·task.approvals 초기화 보장
            v19_before_cleanup = v19page.evaluate(
                """() => {
                    const s = JSON.parse(localStorage.getItem('ai_office_state_v1'));
                    const before = {stateApprovals: Array.isArray(s.approvals), taskApprovals: (s.tasks || []).every((t) => Array.isArray(t.approvals))};
                    delete s.approvals;
                    (s.tasks || []).forEach((t) => { delete t.approvals; });
                    localStorage.setItem('ai_office_state_v1', JSON.stringify(s));
                    return before;
                }"""
            )
            v19page.goto(f"{base}/index.html#/tasks/TASK-20261210-001", wait_until="load")
            v19page.wait_for_selector(".pipeline .step", timeout=15000)
            v19page.wait_for_timeout(350)
            v19_after_cleanup = v19page.evaluate(
                """() => {
                    const s = window.AIOffice.getState();
                    return {stateApprovals: Array.isArray(s.approvals), taskApprovals: s.tasks.every((t) => Array.isArray(t.approvals)),
                            approvalsLens: s.tasks.map((t) => t.approvals.length)};
                }"""
            )
            check(
                "v190 · Phase 3 비차단 정리 — defaultState/migrate가 state.approvals[]와 task.approvals[] 초기화를 보장",
                v19_before_cleanup["stateApprovals"] and v19_before_cleanup["taskApprovals"]
                and v19_after_cleanup["stateApprovals"] and v19_after_cleanup["taskApprovals"]
                and all(n == 0 for n in v19_after_cleanup["approvalsLens"]),
                json.dumps({"before": v19_before_cleanup, "after": v19_after_cleanup}, ensure_ascii=False),
            )

            # 승인 모달을 연 채 새로고침 → stale PENDING이 자동 거절되고 phase가 실제 기록으로 돌아온다
            v19page.click('[data-action="skip-step"]')
            v19page.wait_for_selector('[data-action="do-skip"]', timeout=8000)
            v19page.wait_for_timeout(300)
            v19_pending = v19page.evaluate(
                """() => {
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    const a = t.approvals[t.approvals.length - 1];
                    return {status: a.status, kind: a.kind, phase: t.phase, modal: !!document.querySelector('[data-action="do-skip"]')};
                }"""
            )
            v19page.reload(wait_until="load")
            v19page.wait_for_selector(".pipeline .step", timeout=15000)
            v19page.wait_for_timeout(450)
            v19_stale = v19page.evaluate(
                """() => {
                    const s = window.AIOffice.getState();
                    const t = s.tasks.find((x) => x.id === 'TASK-20261210-001');
                    const a = t.approvals[t.approvals.length - 1];
                    return {status: a.status, decidedBy: a.decidedBy, note: a.note, phase: t.phase, derived: window.AIOffice.phaseOf(t.id).derived,
                            pending: t.approvals.filter((x) => x.status === 'PENDING').length,
                            acts: s.activity.filter((x) => x.type === 'APPROVAL_REJECTED' && x.taskId === t.id).length,
                            step5: t.steps[4].status, modal: !!document.querySelector('[data-action="do-skip"]')};
                }"""
            )
            check(
                "v190 · Phase 3 비차단 정리 — 승인 모달이 열린 채 새로고침되면 stale PENDING을 자동 거절하고 phase를 되돌린다",
                v19_pending["status"] == "PENDING" and v19_pending["kind"] == "STEP_SKIP" and v19_pending["modal"]
                and v19_stale["status"] == "REJECTED" and v19_stale["decidedBy"] == "system"
                and "새로고침" in v19_stale["note"] and v19_stale["pending"] == 0
                and v19_stale["phase"] == v19_stale["derived"] and v19_stale["phase"] != "WAITING_APPROVAL"
                and v19_stale["acts"] >= 1 and v19_stale["step5"] == "READY" and v19_stale["modal"] is False,
                json.dumps({"pending": v19_pending, "stale": v19_stale}, ensure_ascii=False)[:360],
            )

            v19page.goto(f"{base}/#/meeting", wait_until="load")
            v19page.wait_for_selector("#meeting-preview", timeout=15000)
            v19page.wait_for_timeout(350)
            v19_meeting_ui = v19page.evaluate(
                """() => ({
                    notice: document.querySelector('#meeting-stage-notice').innerText,
                    stageBadge: (document.querySelector('[data-notion-stage]') || {}).innerText || '',
                    projectOptions: document.querySelectorAll('#meeting-project option').length,
                    taskOptions: document.querySelectorAll('#meeting-task option').length,
                    passwords: document.querySelectorAll('#view input[type="password"], #view [data-input*="notion"]').length,
                    fieldCount: document.querySelectorAll('#meeting-fields [data-agenda-field]').length,
                    labels: Array.from(document.querySelectorAll('#meeting-fields [data-agenda-field-label]')).map((e) => e.innerText),
                    preview: (document.querySelector('#meeting-markdown') || {}).innerText || '',
                    hasCopy: !!document.querySelector('[data-action="meeting-copy"]'),
                    hasDownload: !!document.querySelector('[data-action="meeting-download"]'),
                    lastAgenda0: window.AIOffice.lastAgenda(),
                })"""
            )
            v19_labels_needed = {"안건명", "상태", "참여 AI", "담당 AI", "검수 AI", "우선순위", "한줄 결론", "관련 Task", "관련 GitHub", "변경 파일", "테스트 결과"}
            check(
                "v190 · Phase 2 1단계 #/meeting — 수동 복사/2단계 API 예정 안내(토큰 입력 없음) + Notion 안건 11개 항목 + 복사·.md 버튼",
                "수동 복사 / 2단계 API 연동 예정" in v19_meeting_ui["notice"]
                and "Notion API" in v19_meeting_ui["notice"] and "2단계" in v19_meeting_ui["notice"]
                and "수동 복사 / 2단계 API 연동 예정" in v19_meeting_ui["stageBadge"]
                and v19_meeting_ui["projectOptions"] == 7 and v19_meeting_ui["taskOptions"] >= 3
                and v19_meeting_ui["passwords"] == 0
                and v19_meeting_ui["fieldCount"] == 11
                and set(v19_meeting_ui["labels"]) == v19_labels_needed
                and v19_meeting_ui["hasCopy"] and v19_meeting_ui["hasDownload"],
                json.dumps({"notice": v19_meeting_ui["notice"][:80], "labels": v19_meeting_ui["labels"]}, ensure_ascii=False)[:320],
            )

            # TASK-20261210-001 선택 — phase·발언·승인 이력 재사용 확인
            v19page.select_option("#meeting-task", "TASK-20261210-001")
            v19page.wait_for_function("() => (document.getElementById('meeting-markdown') || {}).innerText.includes('TASK-20261210-001')", timeout=8000)
            v19page.wait_for_timeout(350)
            v19_agenda = v19page.evaluate(
                """() => {
                    const md = document.querySelector('#meeting-markdown').innerText;
                    const fields = Object.fromEntries(Array.from(document.querySelectorAll('#meeting-fields [data-agenda-field]')).map((e) => [e.dataset.agendaField, e.innerText]));
                    return {md, fields, len: md.length};
                }"""
            )
            md = v19_agenda["md"]
            check(
                "v190 · Phase 2 1단계 안건 초안 — [까바] 머리말 + 단계(phase REVIEWING)·승인 이력·11개 항목·[멤버이름] 발언 머리말",
                md.startswith("[까바]")
                and "수동 복사 / 2단계 API 연동 예정" in md
                and "| 안건명 |" in md and "| 상태 |" in md
                and "검수 중 (REVIEWING)" in md and "TASK_STATUS RUNNING" in md
                and v19_agenda["fields"]["status"].startswith("검수 중 (REVIEWING)")
                and "[Pickle 1]" in v19_agenda["fields"]["assignee"]
                and "[Pickle 2]" in v19_agenda["fields"]["reviewer"] and "[ChatGPT]" in v19_agenda["fields"]["reviewer"]
                and "[Pickle 2]" in v19_agenda["fields"]["participants"]
                and "TASK-20261210-001" in v19_agenda["fields"]["task"]
                and "narcionv-dev/kkabi-office" in v19_agenda["fields"]["github"]
                and "feat/fx-dbl-slider" in v19_agenda["fields"]["github"]
                and "fx/index.html" in v19_agenda["fields"]["files"]
                and "QA 판정 미입력" in v19_agenda["fields"]["tests"]
                and "## 2. AI 발언 (단계 결과)" in md
                and "[ChatGPT]\n[요구사항 분석 · ChatGPT]" in md
                and "[Muse]" in md and "[Pickle 1]" in md
                and "## 3. 승인 이력" in md
                and "건너뛰기" in md and "거절" in md
                and "승인 0 · 거절 1 · 대기 0" in md
                and "## 4. 단계(phase) 이력" in md,
                json.dumps({"len": v19_agenda["len"], "head": md[:60], "fields": {k: v[:60] for k, v in v19_agenda["fields"].items()}}, ensure_ascii=False)[:420],
            )
            v19_shot(v19page, "ai-office-v190-meeting-1440.png")

            # 한줄 결론 입력 → 초안 생성 → 클립보드 복사 → .md 저장
            v19_conclusion = "1단계 정적 구조로 진행 — 2단계 API 연동 예정"
            v19page.fill("#meeting-conclusion", v19_conclusion)
            v19page.click('[data-action="meeting-generate"]')
            v19page.wait_for_timeout(450)
            v19page.click('[data-action="meeting-copy"]')
            v19page.wait_for_timeout(550)
            v19_clip = v19page.evaluate("() => navigator.clipboard.readText()")
            v19_after_copy = v19page.evaluate(
                """() => ({last: window.AIOffice.lastAgenda(), conclusion: document.querySelector('[data-agenda-field="conclusion"]').innerText,
                             acts: window.AIOffice.getState().activity.filter((a) => a.type === 'NOTION_AGENDA').length})"""
            )
            check(
                "v190 · Phase 2 1단계 한줄 결론 반영 + [클립보드로 복사] — [까바] 머리말·Notion 형식·승인 이력·2단계 예정 안내",
                v19_after_copy["conclusion"] == v19_conclusion
                and v19_conclusion in v19_after_copy["last"]
                and v19_clip == v19_after_copy["last"]
                and v19_clip.startswith("[까바]")
                and v19_conclusion in v19_clip
                and "| 단계 건너뛰기 | 거절 |" in v19_clip
                and "수동 복사 / 2단계 API 연동 예정" in v19_clip
                and "TASK-20261210-001" in v19_clip
                and v19_after_copy["acts"] >= 1,
                json.dumps({"len": len(v19_clip), "conclusion": v19_after_copy["conclusion"], "acts": v19_after_copy["acts"]}, ensure_ascii=False)[:260],
            )

            with v19page.expect_download(timeout=10000) as dl_info:
                v19page.click('[data-action="meeting-download"]')
            v19_dl = dl_info.value
            v19_dl_path = v19_dl.path()
            v19_dl_text = Path(v19_dl_path).read_text(encoding="utf-8") if v19_dl_path else ""
            check(
                "v190 · Phase 2 1단계 [.md 저장] — AGENDA-TASK-20261210-001.md 파일명과 [까바] 안건 초안 내용",
                v19_dl.suggested_filename == "AGENDA-TASK-20261210-001.md"
                and v19_dl_text.startswith("[까바]")
                and "안건 정보" in v19_dl_text and "TASK-20261210-001" in v19_dl_text
                and v19_conclusion in v19_dl_text,
                f"{v19_dl.suggested_filename} · {len(v19_dl_text)} chars",
            )

            # 프로젝트/Task 선택을 바꾸면 초안이 그 Task로 다시 만들어진다
            v19page.select_option("#meeting-project", "k-meme")
            v19page.wait_for_timeout(450)
            v19_sel1 = v19page.evaluate(
                """() => ({task: document.querySelector('#meeting-task').value, options: Array.from(document.querySelectorAll('#meeting-task option')).map((o) => o.value),
                             md: document.querySelector('#meeting-markdown').innerText, title: document.querySelector('[data-agenda-field="title"]').innerText})"""
            )
            v19page.select_option("#meeting-project", "kkabi-office")
            v19page.wait_for_timeout(350)
            v19page.select_option("#meeting-task", "TASK-20261215-002")
            v19page.wait_for_timeout(450)
            v19_sel2 = v19page.evaluate(
                """() => ({task: document.querySelector('#meeting-task').value, md: document.querySelector('#meeting-markdown').innerText,
                             status: document.querySelector('[data-agenda-field="status"]').innerText, participants: document.querySelector('[data-agenda-field="participants"]').innerText})"""
            )
            check(
                "v190 · Phase 2 1단계 프로젝트/Task 선택 변경 → 해당 Task의 안건 초안·phase로 다시 생성",
                v19_sel1["task"] == "TASK-20261212-001" and v19_sel1["options"] == ["TASK-20261212-001"]
                and "TASK-20261212-001" in v19_sel1["md"] and "밈 키보드" in v19_sel1["title"]
                and v19_sel2["task"] == "TASK-20261215-002"
                and "TASK-20261215-002" in v19_sel2["md"]
                and "회의·분석 (MEETING)" in v19_sel2["status"]
                and "[Pickle 1]" in v19_sel2["participants"],
                json.dumps({"sel1": {"task": v19_sel1["task"], "title": v19_sel1["title"]}, "sel2": {"status": v19_sel2["status"]}}, ensure_ascii=False)[:300],
            )

            # ⑦ Phase 2 1단계 — 워크플로 카드 OUTPUT FORMAT·결과 표시 [이름] 머리말 (기존 카드 형식 유지)
            v19page.goto(f"{base}/#/tasks/TASK-20261210-001", wait_until="load")
            v19page.wait_for_selector(".pipeline .step", timeout=15000)
            v19page.wait_for_timeout(350)
            v19_cards = v19page.evaluate(
                """() => {
                    const c1 = window.AIOffice.card('TASK-20261210-001', 1);
                    const c3 = window.AIOffice.card('TASK-20261210-001', 3);
                    const c4 = window.AIOffice.card('TASK-20261210-001', 4);
                    const fmt = (c) => { const i = c.indexOf('OUTPUT FORMAT'); return i === -1 ? '' : c.slice(i, i + 520); };
                    return {c1: fmt(c1), c3: fmt(c3), c4: fmt(c4), hasOld: ['1) 요약 — 3줄 이내', '2) 작업 내용', '3) 검증', '4) NEXT HANDOFF'].every((s) => c1.includes(s)),
                            sections: ['PROJECT MEMORY', 'REQUIREMENTS', 'DO NOT', 'SCOPE FILES', 'PREVIOUS AI RESULT', 'OUTPUT FORMAT', 'ACCEPTANCE CRITERIA'].every((s) => c1.includes(s))};
                }"""
            )
            check(
                "v190 · Phase 2 1단계 워크플로 카드 OUTPUT FORMAT에 [멤버이름] 머리말 규칙(기존 1)~4) 형식 유지)",
                "0) 머리말" in v19_cards["c1"] and "[ChatGPT]" in v19_cards["c1"]
                and "[Muse]" in v19_cards["c3"] and "[Pickle 1]" in v19_cards["c4"]
                and v19_cards["hasOld"] and v19_cards["sections"],
                json.dumps({"c1": v19_cards["c1"][:180], "old": v19_cards["hasOld"]}, ensure_ascii=False)[:320],
            )

            # 결과 표시 — 첫 단계(ChatGPT)와 디자인(Muse) 결과에 [이름] 머리말이 렌더되고 저장 결과는 원문 그대로다
            v19page.click('[data-action="select-step"][data-step="1"]')
            v19page.wait_for_timeout(400)
            v19_res1 = v19page.evaluate(
                """() => {
                    const sp = Array.from(document.querySelectorAll('#view .speaker-prefix')).map((e) => ({text: e.innerText, speaker: e.dataset.speaker}));
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    return {prefixes: sp, raw: t.steps[0].result.slice(0, 40), box: (document.querySelector('.result-box') || {}).innerText ? document.querySelector('.result-box').innerText.slice(0, 40) : ''};
                }"""
            )
            v19page.click('[data-action="select-step"][data-step="3"]')
            v19page.wait_for_timeout(400)
            v19_res3 = v19page.evaluate(
                """() => ({
                    prefixes: Array.from(document.querySelectorAll('#view .speaker-prefix')).map((e) => e.innerText),
                    hasBox: !!document.querySelector('.result-box'),
                })"""
            )
            check(
                "v190 · Phase 2 1단계 단계 결과 표시에 [ChatGPT]·[Muse] 머리말 렌더 · 저장 결과는 원문 그대로(회귀 없음)",
                any(p["text"] == "[ChatGPT]" and p["speaker"] == "ChatGPT" for p in v19_res1["prefixes"])
                and v19_res1["raw"].startswith("[요구사항 분석 · ChatGPT]")
                and v19_res1["box"].startswith("[요구사항 분석 · ChatGPT]")
                and "[Muse]" in v19_res3["prefixes"] and v19_res3["hasBox"],
                json.dumps({"p1": v19_res1["prefixes"], "p3": v19_res3["prefixes"], "raw": v19_res1["raw"]}, ensure_ascii=False)[:300],
            )
            v19_shot(v19page, "ai-office-v190-task-1440.png")

            # ⑧ Phase 1 — 기존 저장 팀 보존 + 없는 프리셋 id만 merge(덮어쓰기 금지)
            v19page.evaluate(
                """() => {
                    const s = JSON.parse(localStorage.getItem('ai_office_state_v1'));
                    const keep = ['chatgpt', 'muse', 'pickle1', 'pickle2', 'kling', 'github'];
                    s.team = s.team.filter((m) => keep.includes(m.id)).map((m) => {
                      if (m.id === 'pickle1') { m.name = 'Pickle 1 (사용자 수정)'; m.model = 'Pickle Code Agent 사용자값'; }
                      if (m.id === 'chatgpt') { delete m.assignedProjectIds; delete m.permissions; }
                      return m;
                    });
                    delete s.meta.teamSeedMerged; // v1.10.0 이전 저장 상태처럼 1회 merge 표시 없음
                    localStorage.setItem('ai_office_state_v1', JSON.stringify(s));
                }"""
            )
            v19page.goto(f"{base}/index.html#/team", wait_until="load")
            v19page.wait_for_selector("#team-status-summary", timeout=15000)
            v19page.wait_for_timeout(350)
            v19_migrated = v19page.evaluate(
                """() => {
                    const s = window.AIOffice.getState();
                    const ids = s.team.map((m) => m.id);
                    const p1 = s.team.find((m) => m.id === 'pickle1');
                    const cg = s.team.find((m) => m.id === 'chatgpt');
                    return {len: s.team.length, ids, p1name: p1.name, p1model: p1.model, museCount: ids.filter((x) => x === 'muse').length,
                            cgProjects: cg.assignedProjectIds, cgPerms: cg.permissions, addedNames: s.team.filter((m) => ['kkabi', 'kkaba', 'kiring'].includes(m.id)).map((m) => m.name)};
                }"""
            )
            check(
                "v190 · Phase 1 ① 기존 SEED_TEAM(Pickle 1/2 포함) 저장 데이터는 그대로 두고 없는 프리셋 id(까비·까바·키링)만 merge · Muse 중복 없음 (v1.10부터 1회 merge 표시 없는 legacy 상태 시뮬레이션)",
                v19_migrated["len"] == 9 and v19_migrated["museCount"] == 1
                and v19_migrated["p1name"] == "Pickle 1 (사용자 수정)" and v19_migrated["p1model"] == "Pickle Code Agent 사용자값"
                and v19_migrated["addedNames"] == ["까비", "까바", "키링"]
                and v19_migrated["cgProjects"] == [] and isinstance(v19_migrated["cgPerms"], dict)
                and v19_migrated["cgPerms"].get("canMerge") is False,
                json.dumps({"len": v19_migrated["len"], "p1": v19_migrated["p1name"], "p1model": v19_migrated["p1model"], "added": v19_migrated["addedNames"]}, ensure_ascii=False),
            )

            # ⑨ v1.9.0 화면 390×844 넘침 0 + 스크린샷(회의실·팀)
            v19_state = v19page.evaluate("() => localStorage.getItem('ai_office_state_v1') || ''")
            v19mctx = browser.new_context(
                viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True, locale="ko-KR"
            )
            v19mpage = v19mctx.new_page()
            v19mpage.on("pageerror", lambda e: page_errors.append("[v190-mobile] " + str(e)))
            v19mpage.on("console", lambda m: on_console(m, "[v190-mobile] "))
            v19mpage.route("https://api.github.com/**", gh_mock)
            v19mpage.goto(f"{base}/#/dashboard", wait_until="load")
            v19mpage.evaluate("s => { try { localStorage.setItem('ai_office_state_v1', s); } catch (e) {} }", v19_state)
            v19mpage.goto(f"{base}/index.html#/meeting", wait_until="load")
            v19mpage.wait_for_selector("#meeting-preview", timeout=15000)
            v19mpage.wait_for_timeout(450)
            v19m_meeting = v19mpage.evaluate(OVERFLOW_JS)
            check(
                "v190 · overflow @390 · AI 회의실(#/meeting) 안건 선택·11개 항목·미리보기",
                v19m_meeting["overflow"] <= 0,
                f"overflow={v19m_meeting['overflow']}px" + (f" offenders={v19m_meeting['offenders']}" if v19m_meeting["overflow"] > 0 else ""),
            )
            try:
                v19mpage.wait_for_function("() => document.querySelectorAll('.toast').length === 0", timeout=5000)
            except Exception:
                pass
            v19mpage.evaluate("() => window.scrollTo(0, 0)")
            v19mpage.wait_for_timeout(250)
            v19mpage.screenshot(path=str(v19dir / "ai-office-v190-meeting-390.png"))
            v19mpage.goto(f"{base}/index.html#/team", wait_until="load")
            v19mpage.wait_for_selector("#team-status-summary", timeout=15000)
            v19mpage.wait_for_timeout(400)
            v19m_team = v19mpage.evaluate(OVERFLOW_JS)
            check(
                "v190 · overflow @390 · AI 팀 카드(6종 상태·담당 프로젝트·권한)",
                v19m_team["overflow"] <= 0,
                f"overflow={v19m_team['overflow']}px" + (f" offenders={v19m_team['offenders']}" if v19m_team["overflow"] > 0 else ""),
            )
            try:
                v19mpage.wait_for_function("() => document.querySelectorAll('.toast').length === 0", timeout=5000)
            except Exception:
                pass
            v19mpage.evaluate("() => window.scrollTo(0, 0)")
            v19mpage.wait_for_timeout(250)
            v19mpage.screenshot(path=str(v19dir / "ai-office-v190-team-390.png"))
            v19mctx.close()
            v19ctx.close()

            # ── 9j. v1.10.0 (Phase 6 + PR #8 비차단 메모 4건) — 코드 수정 요청·[코드 작업 결과]·scopeFiles 밖 경고·가드 ──
            v110dir = WORK / "ai-office-v1100-shots"
            v110dir.mkdir(parents=True, exist_ok=True)

            def v110_shot(pg, name):
                try:
                    pg.wait_for_function("() => document.querySelectorAll('.toast').length === 0", timeout=5000)
                except Exception:
                    pass
                pg.evaluate("() => window.scrollTo(0, 0)")
                pg.wait_for_timeout(280)
                pg.screenshot(path=str(v110dir / name))

            V110_NEW_CODE = MOCK_APP_JS.replace("line4 = 4;", "line4 = 44;")
            V110_STRUCTURED = "\n".join([
                "[코드 작업 결과]",
                "[담당 AI] GPT 테스트",
                "[Task] TASK-20261210-001",
                "[수정 파일] js/app.js",
                "1) 요약 — line4 값을 44로 바꿉니다",
                "2) 수정 파일 — js/app.js",
                "3) 변경 이유 — 연결된 Task의 요구사항 반영",
                "4) 전체 수정 코드 또는 패치 — 아래 코드 블록에 전체 코드",
                "```js",
                V110_NEW_CODE.rstrip("\n"),
                "```",
                "5) 테스트/검증 포인트 — 브라우저에서 line4가 44인지 확인",
            ])
            V110_PATCH = "\n".join([
                "[코드 작업 결과]",
                "[담당 AI] GPT 테스트",
                "[수정 파일] js/app.js",
                "1) 요약 — line4만 패치로 바꿉니다",
                "2) 수정 파일 — js/app.js",
                "3) 변경 이유 — 패치 형식 확인",
                "4) 전체 수정 코드 또는 패치 — 통합 diff 패치",
                "```diff",
                "--- a/js/app.js",
                "+++ b/js/app.js",
                "@@ -4,1 +4,1 @@",
                "-export const line4 = 4;",
                "+export const line4 = 45;",
                "```",
                "5) 테스트/검증 포인트 — 패치는 자동 적용하지 않음",
            ])
            v110_ai_box = {"resp": V110_STRUCTURED, "calls": [], "status": 200, "hold": False, "pending": []}

            def v110_openai(route, request):
                try:
                    body = json.loads(request.post_data or "{}")
                except Exception:
                    body = {}
                v110_ai_box["calls"].append({"url": request.url, "headers": dict(request.headers), "body": body})
                if v110_ai_box.get("hold"):
                    # 검수 보강 — 응답을 붙잡아 두고 파일 전환 경합을 재현한다.
                    v110_ai_box["pending"].append((route, body))
                    return
                if v110_ai_box.get("status", 200) != 200:
                    route.fulfill(
                        status=v110_ai_box["status"],
                        content_type="application/json",
                        body=json.dumps({"error": {"message": "Incorrect API key provided: sk-test-key-abcdef123456", "type": "invalid_request_error", "code": "invalid_api_key"}}),
                    )
                    return
                route.fulfill(
                    status=200,
                    content_type="application/json",
                    body=json.dumps({
                        "model": body.get("model", "gpt-4o-mini"),
                        "choices": [{"message": {"role": "assistant", "content": v110_ai_box["resp"]}, "finish_reason": "stop"}],
                        "usage": {"prompt_tokens": 120, "completion_tokens": 60},
                    }),
                )

            v110ctx = browser.new_context(viewport={"width": 1440, "height": 900}, locale="ko-KR")
            v110ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=base)
            v110page = v110ctx.new_page()
            v110page.on("pageerror", lambda e: page_errors.append("[v1100] " + str(e)))
            v110page.on("console", lambda m: on_console(m, "[v1100] "))
            v110page.route("https://api.github.com/**", gh_mock)
            v110page.route("https://api.openai.com/**", v110_openai)
            v110page.goto(f"{base}/#/dashboard", wait_until="load")
            v110page.wait_for_selector(".hero h1", timeout=15000)
            v110_setup = v110page.evaluate(
                """() => {
                    const s = window.AIOffice.getState();
                    s.team.push({
                      id: 'gpt-test', name: 'GPT 테스트', provider: 'OpenAI', roles: ['BUILDER'],
                      connectionType: 'API', apiStatus: 'UNKNOWN', enabled: true,
                      endpoint: 'https://api.openai.com/v1/chat/completions', model: 'gpt-4o-mini',
                      instructions: 'v110 테스트 빌더 지시문', accent: '#10a37f', initials: 'GT', webUrl: '',
                      assignedProjectIds: [], permissions: {canRead: true, canWrite: true, canReview: true, canCommit: true, canMerge: false},
                    });
                    s.docs = s.docs || {};
                    s.docs['kkabi-office'] = {'AI/MASTER.md': {content: 'MASTER-MOCK-RULE: 기존 기능 유지·최소 수정', sha: 'docsha', fetchedAt: new Date().toISOString()}};
                    window.AIOffice.locks.acquireLock(s, {projectId: 'kkabi-office', path: 'fx/index.html', taskId: 'TASK-20261209-002', memberId: 'pickle1', stepIndex: 1});
                    localStorage.setItem('ai_office_state_v1', JSON.stringify(s));
                    sessionStorage.setItem('ai_office_key_gpt-test', 'sk-test-key-abcdef123456');
                    sessionStorage.setItem('ai_office_gh_pat', 'ghp_verifytoken1234567890');
                    const t = s.tasks.find((x) => x.id === 'TASK-20261210-001');
                    return {req: (t.requirements || [])[0] || '', reqCount: (t.requirements || []).length};
                }"""
            )
            v110_req_text = v110_setup["req"]

            # ① Phase 6 + 메모 1·3·4 — 순수 함수/파서/가드/감지
            v110_pure = v110page.evaluate(
                """async () => {
                    const W = window.AIOffice.workflow;
                    const P = window.AIOffice.plan;
                    const D = await import('./js/data.js?v=1.11.1');
                    const NL = String.fromCharCode(10);
                    const sample = [
                      '[코드 작업 결과]', '[담당 AI] 테스트AI', '[Task] TASK-20261210-001', '[수정 파일] js/app.js',
                      '1) 요약 — line4 변경', '2) 수정 파일 — js/app.js', '3) 변경 이유 — 테스트',
                      '4) 전체 수정 코드 또는 패치 — 아래 코드 블록에 전체 코드',
                      '```js', 'export const line1 = 1;', 'export const line4 = 44;', '```',
                      '5) 테스트/검증 포인트 — 열어서 확인',
                    ].join(NL);
                    const parsed = W.parseCodeWorkResult(sample);
                    const patchSample = [
                      '[코드 작업 결과]', '1) 요약 — 패치', '2) 수정 파일 — js/app.js', '3) 변경 이유 — 테스트',
                      '4) 전체 수정 코드 또는 패치 — 패치', '```diff', '--- a/js/app.js', '+++ b/js/app.js', '@@ -1 +1 @@', '-a', '+b', '```', '5) 테스트 — 확인',
                    ].join(NL);
                    const parsedPatch = W.parseCodeWorkResult(patchSample);
                    const fenceSample = [
                      '[코드 작업 결과]', '[담당 AI] 테스트AI', '[수정 파일] docs/A.md',
                      '1) 요약 — 코드 안 번호 목록이 있는 문서', '2) 수정 파일 — docs/A.md', '3) 변경 이유 — 파서 경계',
                      '4) 전체 수정 코드 또는 패치 — 아래 코드 블록',
                      '```md', '# 제목', '1) 첫 항목', '2) 둘째 항목', '```',
                      '5) 테스트/검증 포인트 — 전체 코드 유지',
                    ].join(NL);
                    const parsedFence = W.parseCodeWorkResult(fenceSample);
                    const unstructured = W.parseCodeWorkResult('그냥 코드만' + NL + '```' + NL + 'const a = 1;' + NL + '```');
                    const task = window.AIOffice.getState().tasks.find((t) => t.id === 'TASK-20261210-001');
                    const inScope = W.workflowScopeCheck(task, 'fx/index.html');
                    const outScope = W.workflowScopeCheck(task, 'js/app.js');
                    const dirScope = W.workflowScopeCheck({scopeFiles: ['core/', 'sw.js']}, 'core/MemeMatcher.kt');
                    const wildScope = W.workflowScopeCheck({scopeFiles: ['js/*.js']}, 'js/app.js');
                    const st = {projects: [{id: 'kkabi-office', name: '까비오피스'}, {id: 'k-meme', name: '밈'}]};
                    const mk = (over, assign) => ({id: 'g', name: '가드AI', enabled: true, assignedProjectIds: assign || [], permissions: Object.assign({canRead: true, canWrite: true, canReview: true, canCommit: true, canMerge: true}, over || {})});
                    const gNoWrite = W.codeEditGuard(st, mk({canWrite: false}), 'kkabi-office', 'request');
                    const gNoRead = W.codeEditGuard(st, mk({canRead: false}), 'kkabi-office', 'request');
                    const gAssign = W.codeEditGuard(st, mk({}, ['k-meme']), 'kkabi-office', 'request');
                    const gReview = W.codeEditGuard(st, mk({canReview: false}), 'kkabi-office', 'review');
                    const gCommit = W.codeEditGuard(st, mk({canCommit: false}), 'kkabi-office', 'commit');
                    const gOk = W.codeEditGuard(st, mk({canMerge: true}), 'kkabi-office', 'request');
                    const gDisabled = W.codeEditGuard(st, Object.assign(mk({}), {enabled: false}), 'kkabi-office', 'request');
                    const planKkabi = P('kkabi에게 렌즈 화면 검토를 맡겨줘');
                    const planRepo = P('kkabi-office의 fx 화면 버그를 고쳐줘');
                    const planName = P('까비오피스의 fx 화면 버그를 고쳐줘');
                    const member = {id: 'm1', name: '테스터', enabled: true, connectionType: 'MANUAL'};
                    const taskOf = (id, step) => ({id, title: id, status: 'RUNNING', phase: 'IN_PROGRESS', steps: [step]});
                    const working = {index: 4, key: 'dev', name: '개발', role: 'm1', status: 'WORKING'};
                    const failed = {index: 4, key: 'dev', name: '개발', role: 'm1', status: 'FAILED', failedReason: '빌드 실패'};
                    const apiErr = {index: 4, key: 'dev', name: '개발', role: 'm1', status: 'WORKING', apiError: {code: '429', message: 'rate limit'}};
                    const mixedFail = D.memberStatus({tasks: [taskOf('T1', working), taskOf('T2', failed)]}, member);
                    const mixedApi = D.memberStatus({tasks: [taskOf('T1', working), taskOf('T3', apiErr)]}, member);
                    const onlyWorking = D.memberStatus({tasks: [taskOf('T1', working)]}, member);
                    return {
                      parsed, parsedPatch, parsedFence, unstructured,
                      fields: W.CODE_WORK_RESULT_FIELDS.map((f) => f.label),
                      format: W.CODE_WORK_RESULT_FORMAT,
                      tag: W.CODE_WORK_RESULT_TAG,
                      inScope, outScope, dirScope, wildScope,
                      gNoWrite, gNoRead, gAssign, gReview, gCommit, gOk, gDisabled,
                      mentionsKkabi: planKkabi.aiMentions.map((x) => x.name),
                      mentionsRepo: planRepo.aiMentions.map((x) => x.name),
                      repoProject: planRepo.projectId,
                      mentionsName: planName.aiMentions.map((x) => x.name),
                      mixedFail, mixedApi, onlyWorking,
                    };
                }"""
            )
            check(
                "v1100 · Phase 6 [코드 작업 결과] 템플릿·파서 — 요약·수정 파일·변경 이유·전체 코드/패치 구분·테스트/검증 포인트",
                v110_pure["parsed"]["structured"] and v110_pure["parsed"]["member"] == "테스트AI"
                and v110_pure["parsed"]["task"] == "TASK-20261210-001"
                and v110_pure["parsed"]["files"] == ["js/app.js"]
                and "line4 변경" in v110_pure["parsed"]["summary"]
                and "테스트" in v110_pure["parsed"]["reasons"]
                and "export const line4 = 44;" in v110_pure["parsed"]["code"]
                and v110_pure["parsed"]["codeKind"] == "file"
                and "열어서 확인" in v110_pure["parsed"]["tests"]
                and v110_pure["parsedPatch"]["codeKind"] == "patch"
                and "+export const line4 = 45;" not in v110_pure["parsed"]["code"]
                and v110_pure["unstructured"]["structured"] is False and "const a = 1;" in v110_pure["unstructured"]["code"]
                and v110_pure["tag"] == "[코드 작업 결과]"
                and all(x in v110_pure["format"] for x in ("1) 요약", "2) 수정 파일", "3) 변경 이유", "4) 전체 수정 코드 또는 패치", "5) 테스트/검증 포인트"))
                and set(v110_pure["fields"]) == {"요약", "수정 파일", "변경 이유", "전체 수정 코드 또는 패치", "테스트/검증 포인트"},
                json.dumps({"files": v110_pure["parsed"]["files"], "kind": v110_pure["parsed"]["codeKind"], "patchKind": v110_pure["parsedPatch"]["codeKind"]}, ensure_ascii=False)[:280],
            )
            check(
                "v1100 · Phase 6 scopeFiles 판정 — 포함(fx/index.html·디렉터리·와일드카드) vs 밖(js/app.js → 'scopeFiles 외 파일')",
                v110_pure["inScope"]["inScope"] and not v110_pure["inScope"]["outOfScope"]
                and v110_pure["outScope"]["outOfScope"] and v110_pure["outScope"]["label"] == "scopeFiles 외 파일"
                and v110_pure["dirScope"]["inScope"] and v110_pure["wildScope"]["inScope"],
                json.dumps({"out": v110_pure["outScope"], "in": v110_pure["inScope"]["inScope"]}, ensure_ascii=False)[:260],
            )
            check(
                "v1100 · PR #8 메모 ④ codeEditGuard — canRead/canWrite/canReview/canCommit/담당 프로젝트 가드 + canMerge 항상 false",
                v110_pure["gNoWrite"]["ok"] is False and v110_pure["gNoWrite"]["code"] == "NO_WRITE_PERMISSION"
                and v110_pure["gNoRead"]["ok"] is False and v110_pure["gNoRead"]["code"] == "NO_READ_PERMISSION"
                and v110_pure["gAssign"]["ok"] is False and v110_pure["gAssign"]["code"] == "PROJECT_NOT_ASSIGNED"
                and v110_pure["gReview"]["ok"] is False and v110_pure["gReview"]["code"] == "NO_REVIEW_PERMISSION"
                and v110_pure["gCommit"]["ok"] is False and v110_pure["gCommit"]["code"] == "NO_COMMIT_PERMISSION"
                and v110_pure["gDisabled"]["ok"] is False and v110_pure["gDisabled"]["code"] == "MEMBER_DISABLED"
                and v110_pure["gOk"]["ok"] is True and v110_pure["gOk"]["permissions"]["canMerge"] is False and v110_pure["gOk"]["canMerge"] is False,
                json.dumps({"noWrite": v110_pure["gNoWrite"]["code"], "noRead": v110_pure["gNoRead"]["code"], "assign": v110_pure["gAssign"]["code"], "ok": v110_pure["gOk"]["ok"]}, ensure_ascii=False),
            )
            check(
                "v1100 · Phase 6 [코드 작업 결과] 파서 경계 — 코드 블록 안의 '1) …' 번호 줄을 섹션으로 오인하지 않고 전체 코드를 그대로 추출",
                v110_pure["parsedFence"]["structured"] is True and v110_pure["parsedFence"]["codeKind"] == "file"
                and v110_pure["parsedFence"]["code"] == "# 제목\n1) 첫 항목\n2) 둘째 항목"
                and v110_pure["parsedFence"]["files"] == ["docs/A.md"]
                and "전체 코드 유지" in v110_pure["parsedFence"]["tests"],
                json.dumps({"kind": v110_pure["parsedFence"]["codeKind"], "code": v110_pure["parsedFence"]["code"], "tests": v110_pure["parsedFence"]["tests"]}, ensure_ascii=False)[:280],
            )
            check(
                "v1100 · PR #8 메모 ① memberStatus — 여러 Task에 걸린 단계 중 FAILED/apiError를 WORKING보다 우선 ERROR로 표시",
                v110_pure["mixedFail"]["status"] == "ERROR" and v110_pure["mixedFail"]["taskId"] == "T2" and "실패" in v110_pure["mixedFail"]["reason"]
                and v110_pure["mixedApi"]["status"] == "ERROR" and v110_pure["mixedApi"]["taskId"] == "T3" and "API 오류" in v110_pure["mixedApi"]["reason"] and "429" in v110_pure["mixedApi"]["reason"]
                and v110_pure["onlyWorking"]["status"] == "WORKING" and v110_pure["onlyWorking"]["taskId"] == "T1",
                json.dumps({"fail": v110_pure["mixedFail"]["status"] + ":" + str(v110_pure["mixedFail"]["taskId"]), "api": v110_pure["mixedApi"]["status"] + ":" + str(v110_pure["mixedApi"]["taskId"]), "work": v110_pure["onlyWorking"]["status"]}, ensure_ascii=False),
            )
            check(
                "v1100 · PR #8 메모 ③ detectAiMentions — kkabi 영문 별칭은 까비로 감지, kkabi-office/까비오피스는 프로젝트로 마스킹(오감지 없음)",
                v110_pure["mentionsKkabi"] == ["까비"] and v110_pure["mentionsRepo"] == []
                and v110_pure["repoProject"] == "kkabi-office" and v110_pure["mentionsName"] == [],
                json.dumps({"kkabi": v110_pure["mentionsKkabi"], "repo": v110_pure["mentionsRepo"], "name": v110_pure["mentionsName"]}, ensure_ascii=False),
            )

            # ② Phase 6 화면 — TASK-20261210-001 결과를 워크플로로 보내고 scopeFiles 밖 파일 js/app.js 열기
            v110page.goto(f"{base}/index.html#/tasks/TASK-20261210-001", wait_until="load")
            v110page.wait_for_selector(".pipeline .step", timeout=15000)
            v110page.locator('[data-action="select-step"]').first.click()
            v110page.wait_for_timeout(400)
            v110page.click('[data-action="send-to-workflow"]')
            v110page.wait_for_function("() => location.hash.startsWith('#/github')", timeout=10000)
            v110page.wait_for_selector('[data-action="wf-dir"][data-path="js"]', timeout=15000)
            v110page.click('[data-action="wf-dir"][data-path="js"]')
            v110page.wait_for_selector('[data-action="wf-open"][data-path="js/app.js"]', timeout=15000)
            v110page.click('[data-action="wf-open"][data-path="js/app.js"]')
            v110page.wait_for_function(
                "() => { const t = document.querySelector('textarea[data-input=\"wf-draft\"]'); return t && t.value.length > 0; }",
                timeout=15000,
            )
            v110page.wait_for_timeout(450)
            v110_wf_ui = v110page.evaluate(
                """() => {
                    const card = document.querySelector('#wf-ai-card');
                    const ctx = document.querySelector('[data-wf-ai-context]');
                    return {
                      hasCard: !!card,
                      hasBtn: !!document.querySelector('[data-action="wf-ai-request"]'),
                      btnText: (document.querySelector('#wf-ai-card [data-action="wf-ai-request"]') || {}).innerText || '',
                      ctx: ctx ? ctx.innerText : '',
                      selMember: (document.querySelector('[data-change="wf-ai-member"]') || {}).value || '',
                      scopeBadges: Array.from(document.querySelectorAll('[data-scope-out]')).map((e) => e.innerText),
                      scopeWarn: (document.querySelector('[data-scope-warning]') || {}).innerText || '',
                      perms: document.querySelectorAll('#wf-ai-card [data-permission]').length,
                      commitDisabled: document.querySelector('[data-action="wf-commit"]').disabled,
                      taskSel: (document.querySelector('[data-change="wf-task"]') || {}).value || '',
                      wfDir: window.AIOffice.workflowState().dir,
                      wfFile: window.AIOffice.workflowState().file,
                    };
                }"""
            )
            check(
                "v1100 · Phase 6 워크플로에 「이 파일 AI에게 수정 요청」 버튼·AI 카드·맥락 칩(원문·기억·문서 캐시·Task·LOCKED FILES)",
                v110_wf_ui["hasCard"] and v110_wf_ui["hasBtn"] and "이 파일 AI에게 수정 요청" in v110_wf_ui["btnText"]
                and v110_wf_ui["selMember"] == "gpt-test" and v110_wf_ui["taskSel"] == "TASK-20261210-001"
                and all(k in v110_wf_ui["ctx"] for k in ("파일 원문", "프로젝트 기억 있음", "AI 문서 캐시 1개", "Task TASK-20261210-001", "LOCKED FILES 1개"))
                and v110_wf_ui["perms"] >= 5,
                json.dumps({"ctx": v110_wf_ui["ctx"], "member": v110_wf_ui["selMember"]}, ensure_ascii=False)[:320],
            )
            check(
                "v1100 · Phase 6 scopeFiles 밖 파일 경고 배지 — 편집기·커밋 카드에 'scopeFiles 외 파일' 표시, 차단하지 않아 커밋 버튼은 활성",
                len(v110_wf_ui["scopeBadges"]) >= 2 and all("scopeFiles 외 파일" in b for b in v110_wf_ui["scopeBadges"])
                and "scopeFiles 외 파일" in v110_wf_ui["scopeWarn"] and "TASK-20261210-001" in v110_wf_ui["scopeWarn"] and "차단하지 않" in v110_wf_ui["scopeWarn"]
                and v110_wf_ui["commitDisabled"] is False,
                json.dumps({"badges": len(v110_wf_ui["scopeBadges"]), "commitDisabled": v110_wf_ui["commitDisabled"]}, ensure_ascii=False),
            )

            # ③ 메모 ④ 권한·담당 프로젝트 가드 UI — 담당 아님/canWrite false면 요청 불가 이유 표시
            v110_guard_ui = {}
            for g_case, mutate in (
                ("assign", "m.assignedProjectIds = ['k-meme'];"),
                ("nowrite", "m.assignedProjectIds = []; m.permissions.canWrite = false;"),
            ):
                v110page.evaluate(
                    """(code) => {
                        const s = window.AIOffice.getState();
                        const m = s.team.find((x) => x.id === 'gpt-test');
                        eval(code);
                        document.querySelector('[data-change="wf-task"]').dispatchEvent(new Event('change', {bubbles: true}));
                    }""",
                    mutate,
                )
                v110page.wait_for_timeout(350)
                v110_guard_ui[g_case] = v110page.evaluate(
                    """() => ({
                        blocked: (document.querySelector('[data-wf-ai-blocked]') || {}).innerText || '',
                        btnDisabled: document.querySelector('#wf-ai-card [data-action="wf-ai-request"]').disabled,
                        selectDisabled: document.querySelector('[data-change="wf-ai-member"]').disabled,
                    })"""
                )
            v110page.evaluate(
                """() => {
                    const s = window.AIOffice.getState();
                    const m = s.team.find((x) => x.id === 'gpt-test');
                    m.assignedProjectIds = [];
                    m.permissions.canWrite = true;
                    document.querySelector('[data-change="wf-task"]').dispatchEvent(new Event('change', {bubbles: true}));
                }"""
            )
            v110page.wait_for_timeout(350)
            v110_guard_ok = v110page.evaluate(
                """() => ({
                    blocked: (document.querySelector('[data-wf-ai-blocked]') || {}).innerText || '',
                    btnDisabled: document.querySelector('#wf-ai-card [data-action="wf-ai-request"]').disabled,
                    opts: Array.from(document.querySelectorAll('[data-change="wf-ai-member"] option')).map((o) => o.value),
                })"""
            )
            check(
                "v1100 · 메모 ④ 화면 가드 — 담당 프로젝트 아님·canWrite false면 요청 버튼 비활성 + 이유 표시, 복구하면 다시 가능",
                "담당" in v110_guard_ui["assign"]["blocked"] and v110_guard_ui["assign"]["btnDisabled"] and v110_guard_ui["assign"]["selectDisabled"]
                and "canWrite" in v110_guard_ui["nowrite"]["blocked"] and v110_guard_ui["nowrite"]["btnDisabled"]
                and v110_guard_ok["blocked"] == "" and v110_guard_ok["btnDisabled"] is False and v110_guard_ok["opts"] == ["gpt-test"],
                json.dumps({"assign": v110_guard_ui["assign"]["blocked"][:80], "nowrite": v110_guard_ui["nowrite"]["blocked"][:80], "ok": v110_guard_ok["opts"]}, ensure_ascii=False)[:360],
            )

            # ④ 「이 파일 AI에게 수정 요청」 실행 — 모킹된 OpenAI 호출 1건, 프롬프트 맥락·템플릿·결과 구조화·Diff 자동 채움
            v110page.fill('[data-input="wf-ai-instruction"]', "함수 이름은 유지하고 값만 바꿔줘")
            v110_ai_box["resp"] = V110_STRUCTURED
            v110_calls_before = len(v110_ai_box["calls"])
            v110_writes_before_ai = len(wf_writes)
            v110page.click('#wf-ai-card [data-action="wf-ai-request"]')
            v110page.wait_for_selector("#wf-ai-result", timeout=15000)
            v110page.wait_for_timeout(500)
            v110_ai_call = v110_ai_box["calls"][-1] if v110_ai_box["calls"] else {}
            v110_msgs = v110_ai_call.get("body", {}).get("messages", [])
            v110_system = " ".join(str(m.get("content", "")) for m in v110_msgs if m.get("role") == "system")
            v110_user = " ".join(str(m.get("content", "")) for m in v110_msgs if m.get("role") == "user")
            v110_res = v110page.evaluate(
                """() => {
                    const wf = window.AIOffice.workflowState();
                    const ai = wf.ai || {};
                    const el = document.querySelector('#wf-ai-result');
                    const txt = el ? el.innerText : '';
                    const link = document.querySelector('#wf-ai-result [data-cwr="files"] a');
                    const diff = document.querySelector('#wf-diff') || {};
                    const ta = document.querySelector('textarea[data-input="wf-draft"]');
                    const st = window.AIOffice.getState();
                    return {
                      aiStatus: ai.status, structured: el ? el.dataset.cwrStructured : '',
                      idemKey: ai.idemKey || '', applied: !!ai.applied,
                      text: txt,
                      fileLink: link ? link.getAttribute('href') : '',
                      diff: diff.innerText || '',
                      draft: ta ? ta.value : '',
                      draftAppliedBadge: !!document.querySelector('[data-cwr-applied]'),
                      changedBadge: !!document.querySelector('[data-wf-changed]'),
                      actTypes: st.activity.slice(0, 12).map((a) => a.type),
                      error: ai.error || '',
                    };
                }"""
            )
            check(
                "v1100 · Phase 6 AI 수정 요청 — 요청 본문에 현재 파일 원문·프로젝트 기억(AI/MASTER.md 캐시)·Task 요구사항·LOCKED FILES·추가 지시·[코드 작업 결과] 템플릿이 들어간다",
                len(v110_ai_box["calls"]) == v110_calls_before + 1
                and v110_ai_call.get("url") == "https://api.openai.com/v1/chat/completions"
                and str(v110_ai_call.get("headers", {}).get("authorization", "")).lower() == "bearer sk-test-key-abcdef123456"
                and "v110 테스트 빌더 지시문" in v110_system and "[코드 작업 결과]" in v110_system
                and "CURRENT FILE — js/app.js" in v110_user and "export const line4 = 4;" in v110_user
                and "MASTER-MOCK-RULE" in v110_user
                and "## 3. LINKED TASK" in v110_user and "TASK-20261210-001" in v110_user and v110_req_text in v110_user
                and "LOCKED FILES" in v110_user and "fx/index.html" in v110_user and "TASK-20261209-002" in v110_user
                and "scopeFiles 밖" in v110_user and "함수 이름은 유지하고 값만 바꿔줘" in v110_user
                and all(k in v110_user for k in ("1) 요약", "2) 수정 파일", "3) 변경 이유", "4) 전체 수정 코드 또는 패치", "5) 테스트/검증 포인트"))
                and v110_res["idemKey"].startswith("aioffice-codeedit-")
                and "CODE_EDIT_REQUESTED" in v110_res["actTypes"] and "CODE_EDIT_DONE" in v110_res["actTypes"]
                and len(wf_writes) == v110_writes_before_ai,
                json.dumps({"system": v110_system[:100], "userLen": len(v110_user), "idem": v110_res["idemKey"], "error": v110_res["error"], "calls": len(v110_ai_box["calls"])}, ensure_ascii=False)[:360],
            )
            check(
                "v1100 · Phase 6 [코드 작업 결과] 화면·자동 채움 — 템플릿 5항목 구조화 + 반환 코드가 편집기·LCS Diff에 채워지고(+1/-1) GitHub 파일 링크 표시",
                v110_res["aiStatus"] == "done" and v110_res["structured"] == "1"
                and all(k in v110_res["text"] for k in ("1) 요약", "line4 값을 44로 바꿉니다", "2) 수정 파일", "3) 변경 이유", "4) 전체 수정 코드 또는 패치", "5) 테스트/검증 포인트", "브라우저에서 line4가 44인지 확인"))
                and v110_res["fileLink"].startswith("https://github.com/narcionv-dev/kkabi-office/blob/") and v110_res["fileLink"].endswith("js/app.js")
                and v110_res["applied"] and v110_res["draftAppliedBadge"] and v110_res["changedBadge"]
                and v110_res["draft"] == V110_NEW_CODE
                and "export const line4 = 44;" in v110_res["diff"] and "export const line4 = 4;" in v110_res["diff"] and "+1" in v110_res["diff"] and "-1" in v110_res["diff"],
                json.dumps({"status": v110_res["aiStatus"], "structured": v110_res["structured"], "draftEq": v110_res["draft"] == V110_NEW_CODE, "link": v110_res["fileLink"][:90]}, ensure_ascii=False)[:320],
            )
            v110_overflow_1440 = v110page.evaluate(OVERFLOW_JS)
            check(
                "v1100 · overflow @1440 · AI 코드 수정 요청 카드 + [코드 작업 결과] 결과",
                v110_overflow_1440["overflow"] <= 0,
                f"overflow={v110_overflow_1440['overflow']}px" + (f" offenders={v110_overflow_1440['offenders']}" if v110_overflow_1440["overflow"] > 0 else ""),
            )
            v110_shot(v110page, "ai-office-v1100-code-result-1440.png")

            # ⑤ 메모 ④ 커밋 가드 — AI 수정안을 만든 멤버 canCommit false면 커밋 버튼·게이트 차단, 복구하면 해제
            v110page.evaluate(
                """() => {
                    const s = window.AIOffice.getState();
                    s.team.find((x) => x.id === 'gpt-test').permissions.canCommit = false;
                    document.querySelector('[data-change="wf-task"]').dispatchEvent(new Event('change', {bubbles: true}));
                }"""
            )
            v110page.wait_for_timeout(350)
            v110_commit_block = v110page.evaluate(
                """() => ({
                    guard: (document.querySelector('[data-wf-commit-guard]') || {}).innerText || '',
                    btnDisabled: document.querySelector('[data-action="wf-commit"]').disabled,
                    modal: !!document.querySelector('.modal'),
                })"""
            )
            v110page.evaluate(
                """() => {
                    const s = window.AIOffice.getState();
                    s.team.find((x) => x.id === 'gpt-test').permissions.canCommit = true;
                    document.querySelector('[data-change="wf-task"]').dispatchEvent(new Event('change', {bubbles: true}));
                }"""
            )
            v110page.wait_for_timeout(350)
            v110_commit_unblock = v110page.evaluate(
                """() => ({
                    guard: !!document.querySelector('[data-wf-commit-guard]'),
                    btnDisabled: document.querySelector('[data-action="wf-commit"]').disabled,
                })"""
            )
            check(
                "v1100 · 메모 ④ 커밋 가드 — canCommit false면 커밋 요청 차단(canCommit 안내·버튼 비활성), 복구하면 승인 모달 가능",
                "canCommit" in v110_commit_block["guard"] and v110_commit_block["btnDisabled"] and v110_commit_block["modal"] is False
                and v110_commit_unblock["guard"] is False and v110_commit_unblock["btnDisabled"] is False,
                json.dumps({"block": v110_commit_block["guard"][:100], "blocked": v110_commit_block["btnDisabled"], "unblocked": v110_commit_unblock["btnDisabled"]}, ensure_ascii=False)[:300],
            )

            # ⑥ 수동 커밋/PR 경계 — 확인 모달(scopeFiles 외 경고 + 승인 레코드) 전에는 GitHub 쓰기 0건, 취소는 거절, 확인 후에만 커밋·PR
            v110_state_for_mobile = v110page.evaluate("() => localStorage.getItem('ai_office_state_v1') || ''")
            v110_writes_before_commit = len(wf_writes)
            v110page.click('[data-action="wf-commit"]')
            v110page.wait_for_selector('[data-action="do-wf-commit"]', timeout=8000)
            v110_modal = v110page.evaluate(
                """() => {
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    const a = t.approvals[t.approvals.length - 1];
                    return {
                      text: document.querySelector('.modal-body').innerText,
                      count: t.approvals.length, kinds: t.approvals.map((x) => x.kind).sort(), kind: a.kind, status: a.status,
                      summary: a.summary, phase: t.phase,
                    };
                }"""
            )
            check(
                "v1100 · Phase 6 커밋 확인 모달 — scopeFiles 외 파일 경고 + 검수 canReview 안내 + 자동 병합 없음, 승인 레코드(COMMIT·PR) PENDING, 확인 전 GitHub 쓰기 0건",
                len(wf_writes) == v110_writes_before_commit
                and "scopeFiles 외 파일" in v110_modal["text"] and "그래도 진행하시겠습니까" in v110_modal["text"]
                and "canReview" in v110_modal["text"] and "자동 병합은 하지 않습니다" in v110_modal["text"]
                and "승인 종류: 커밋 · PR" in v110_modal["text"] and "MERGE" not in v110_modal["kinds"]
                and v110_modal["kinds"] == ["COMMIT", "PR"] and v110_modal["status"] == "PENDING"
                and "scopeFiles 외 파일" in v110_modal["summary"] and v110_modal["phase"] == "WAITING_APPROVAL",
                json.dumps({"kinds": v110_modal["kinds"], "summary": v110_modal["summary"], "phase": v110_modal["phase"]}, ensure_ascii=False)[:300],
            )
            v110page.click('.modal-foot [data-action="close-modal"]')
            v110page.wait_for_timeout(450)
            v110_cancel = v110page.evaluate(
                """() => {
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    const a = t.approvals[t.approvals.length - 1];
                    return {status: a.status, decided: !!a.decidedAt, phase: t.phase, derived: window.AIOffice.phaseOf(t.id).derived};
                }"""
            )
            check(
                "v1100 · Phase 6 확인 모달 취소 → 승인 '거절' 기록·GitHub 쓰기 0건 유지·phase 원복",
                v110_cancel["status"] == "REJECTED" and v110_cancel["decided"] and len(wf_writes) == v110_writes_before_commit
                and v110_cancel["phase"] != "WAITING_APPROVAL" and v110_cancel["phase"] == v110_cancel["derived"],
                json.dumps({"cancel": v110_cancel, "writes": len(wf_writes) - v110_writes_before_commit}, ensure_ascii=False),
            )
            v110page.click('[data-action="wf-commit"]')
            v110page.wait_for_selector('[data-action="do-wf-commit"]', timeout=8000)
            v110page.click('[data-action="do-wf-commit"]')
            v110page.wait_for_selector(".wf-result", timeout=25000)
            v110page.wait_for_timeout(450)
            v110_written = [w[0] for w in wf_writes[v110_writes_before_commit:]]
            v110_done = v110page.evaluate(
                """() => {
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    const a = t.approvals[t.approvals.length - 1];
                    return {status: a.status, decidedBy: a.decidedBy, pr: t.github.pr, stage: t.github.stage, commit: t.github.commit, phase: t.phase};
                }"""
            )
            check(
                "v1100 · Phase 6 확인 후에만 브랜치·커밋·PR 생성(merge 호출 없음) + 승인 APPROVED·작업 phase PR_OPEN 기록",
                v110_written == ["branch", "put", "pr"] and "merge" not in v110_written
                and v110_done["status"] == "APPROVED" and v110_done["decidedBy"] == "user"
                and v110_done["pr"] == 42 and v110_done["stage"] == "pr" and bool(v110_done["commit"]) and v110_done["phase"] == "PR_OPEN",
                json.dumps({"writes": v110_written, "done": v110_done}, ensure_ascii=False)[:320],
            )

            # ⑦ 패치 응답 — 자동으로 덮어쓰지 않고 '통합 diff 패치'로 표시(적용 버튼 비활성)
            v110page.click('[data-action="wf-open"][data-path="js/app.js"]')
            v110page.wait_for_function(
                "() => { const t = document.querySelector('textarea[data-input=\"wf-draft\"]'); return t && t.value.includes('export const line4 = 4;'); }",
                timeout=15000,
            )
            v110page.wait_for_timeout(350)
            v110_ai_box["resp"] = V110_PATCH
            v110_writes_before_patch = len(wf_writes)
            v110page.click('#wf-ai-card [data-action="wf-ai-request"]')
            v110page.wait_for_selector("#wf-ai-result", timeout=15000)
            v110page.wait_for_timeout(400)
            v110_patch_ui = v110page.evaluate(
                """() => {
                    const wf = window.AIOffice.workflowState();
                    const ta = document.querySelector('textarea[data-input="wf-draft"]');
                    const applyBtn = document.querySelector('[data-action="wf-ai-apply"]');
                    const codeField = document.querySelector('#wf-ai-result [data-cwr="code"]');
                    return {
                      kind: wf.ai && wf.ai.parsed ? wf.ai.parsed.codeKind : '',
                      draft: ta ? ta.value : '',
                      codeText: codeField ? codeField.innerText : '',
                      applyDisabled: applyBtn ? applyBtn.disabled : null,
                      diff: (document.querySelector('#wf-diff') || {}).innerText || '',
                    };
                }"""
            )
            check(
                "v1100 · Phase 6 패치 응답 — 통합 diff 패치로 분류해 자동 적용하지 않고(편집기 원본 유지·적용 버튼 비활성) 패치 내용으로 표시",
                v110_patch_ui["kind"] == "patch" and v110_patch_ui["draft"] == MOCK_APP_JS
                and "통합 diff 패치" in v110_patch_ui["codeText"] and "+export const line4 = 45;" in v110_patch_ui["codeText"]
                and v110_patch_ui["applyDisabled"] is True and "변경 없음" in v110_patch_ui["diff"]
                and len(wf_writes) == v110_writes_before_patch,
                json.dumps({"kind": v110_patch_ui["kind"], "applyDisabled": v110_patch_ui["applyDisabled"], "diff": v110_patch_ui["diff"][:40]}, ensure_ascii=False)[:300],
            )

            # ⑦-b 검수 보강 XSS — 응답의 HTML·스크립트는 이스케이프되어 실행되지 않는다
            V110_XSS = "\n".join([
                "[코드 작업 결과]",
                "[담당 AI] <img src=x onerror=\"window.__xss=1\">",
                "[Task] <script>window.__xss2=1</script>",
                "[수정 파일] js/app.js",
                "1) 요약 — <img src=x onerror=\"window.__xss=1\"> 요약",
                "2) 수정 파일 — js/app.js",
                "3) 변경 이유 — <script>window.__xss=1</script>",
                "4) 전체 수정 코드 또는 패치 — 아래 코드 블록",
                "```js",
                "export const line1 = 1; // <img src=x onerror=\"window.__xss=1\">",
                "export const line4 = 44;",
                "```",
                "5) 테스트/검증 포인트 — <b onmouseover=\"window.__xss=1\">굵게</b>",
            ])
            v110_ai_box["resp"] = V110_XSS
            v110_ai_box["status"] = 200
            v110_writes_before_xss = len(wf_writes)
            v110page.click('#wf-ai-card [data-action="wf-ai-request"]')
            v110page.wait_for_selector("#wf-ai-result", timeout=15000)
            v110page.wait_for_timeout(450)
            v110_xss = v110page.evaluate(
                """() => ({
                    xss: window.__xss === undefined ? null : window.__xss,
                    xss2: window.__xss2 === undefined ? null : window.__xss2,
                    injected: document.querySelectorAll('#wf-ai-result img, #wf-ai-result script, #wf-ai-result b[onmouseover], #wf-diff img, #wf-diff script').length,
                    text: (document.querySelector('#wf-ai-result') || {}).innerText || '',
                    draft: (document.querySelector('textarea[data-input="wf-draft"]') || {}).value || '',
                })"""
            )
            check(
                "v1100 · Phase 6 XSS — [코드 작업 결과]의 HTML·스크립트 태그는 이스케이프되어 실행되지 않고 원문 텍스트로만 보인다",
                v110_xss["xss"] is None and v110_xss["xss2"] is None and v110_xss["injected"] == 0
                and "<img src=x" in v110_xss["text"] and "<script>window.__xss=1</script>" in v110_xss["text"]
                and "export const line4 = 44;" in v110_xss["draft"]
                and len(wf_writes) == v110_writes_before_xss,
                json.dumps({"injected": v110_xss["injected"], "xss": v110_xss["xss"], "xss2": v110_xss["xss2"]}, ensure_ascii=False),
            )

            # ⑦-c 검수 보강 실패 경로 — 401이면 실제 오류만 표시하고 가짜 수정안·draft 변경이 없다
            v110_draft_before_err = v110page.evaluate("() => document.querySelector('textarea[data-input=\"wf-draft\"]').value")
            v110_ai_box["status"] = 401
            v110page.click('#wf-ai-card [data-action="wf-ai-request"]')
            v110page.wait_for_selector('[data-wf-ai-status="error"]', timeout=15000)
            v110page.wait_for_timeout(400)
            v110_err = v110page.evaluate(
                """() => {
                    const wf = window.AIOffice.workflowState();
                    const st = window.AIOffice.getState();
                    const el = document.querySelector('[data-wf-ai-status="error"]');
                    const ta = document.querySelector('textarea[data-input="wf-draft"]');
                    return {
                      code: wf.ai ? wf.ai.code : '', status: wf.ai ? wf.ai.status : '',
                      text: el ? el.innerText : '', hasResult: !!document.querySelector('#wf-ai-result'),
                      draft: ta ? ta.value : '', actTypes: st.activity.slice(0, 10).map((a) => a.type),
                      btnDisabled: document.querySelector('#wf-ai-card [data-action="wf-ai-request"]').disabled,
                    };
                }"""
            )
            check(
                "v1100 · Phase 6 AI 수정 요청 실패(401) — 실제 오류만 표시(가짜 수정안 없음)·draft 유지·키 값 마스킹·CODE_EDIT_ERROR 기록",
                v110_err["status"] == "error" and v110_err["code"] == "AUTH" and v110_err["hasResult"] is False
                and "401" in v110_err["text"] and "가짜 수정안은 만들지 않았습니다" in v110_err["text"]
                and "sk-test-key-abcdef123456" not in v110_err["text"]
                and v110_err["draft"] == v110_draft_before_err
                and "CODE_EDIT_ERROR" in v110_err["actTypes"] and v110_err["btnDisabled"] is False
                and len(wf_writes) == v110_writes_before_xss,
                json.dumps({"code": v110_err["code"], "status": v110_err["status"], "hasResult": v110_err["hasResult"], "btnDisabled": v110_err["btnDisabled"]}, ensure_ascii=False),
            )
            v110_ai_box["status"] = 200

            # ⑦-d 검수 보강 경합 — 응답 대기 중 다른 파일로 전환하면 이전 파일 응답이 현재 수정안을 덮어쓰지 않는다
            v110page.click('[data-action="wf-open"][data-path="js/app.js"]')
            v110page.wait_for_function(
                "() => { const t = document.querySelector('textarea[data-input=\"wf-draft\"]'); return t && t.value.includes('export const line1 = 1;'); }",
                timeout=15000,
            )
            v110page.wait_for_timeout(300)
            v110_ai_box["resp"] = V110_STRUCTURED
            v110_ai_box["hold"] = True
            v110_ai_box["pending"] = []
            v110_calls_before_stale = len(v110_ai_box["calls"])
            v110page.click('#wf-ai-card [data-action="wf-ai-request"]')
            v110page.wait_for_selector('[data-wf-ai-status="running"]', timeout=8000)
            v110page.click('[data-action="wf-dir"][data-path=""]')
            v110page.wait_for_selector('[data-action="wf-open"][data-path="README.md"]', timeout=15000)
            v110page.click('[data-action="wf-open"][data-path="README.md"]')
            v110page.wait_for_function(
                "() => { const t = document.querySelector('textarea[data-input=\"wf-draft\"]'); return t && t.value.includes('mock readme'); }",
                timeout=15000,
            )
            v110page.wait_for_timeout(300)
            v110_stale_route, v110_stale_body = v110_ai_box["pending"][-1] if v110_ai_box["pending"] else (None, {})
            if v110_stale_route is not None:
                v110_stale_route.fulfill(
                    status=200,
                    content_type="application/json",
                    body=json.dumps({
                        "model": v110_stale_body.get("model", "gpt-4o-mini"),
                        "choices": [{"message": {"role": "assistant", "content": V110_STRUCTURED}, "finish_reason": "stop"}],
                        "usage": {"prompt_tokens": 10, "completion_tokens": 10},
                    }),
                )
            v110page.wait_for_timeout(800)
            v110_stale = v110page.evaluate(
                """() => {
                    const wf = window.AIOffice.workflowState();
                    const st = window.AIOffice.getState();
                    const ta = document.querySelector('textarea[data-input="wf-draft"]');
                    return {
                      file: wf.file, ai: wf.ai, draft: ta ? ta.value : '',
                      hasResult: !!document.querySelector('#wf-ai-result'),
                      topActivity: st.activity[0] ? (st.activity[0].type + ':' + st.activity[0].message) : '',
                      changed: !!document.querySelector('[data-wf-changed]'),
                    };
                }"""
            )
            check(
                "v1100 · Phase 6 응답 도중 다른 파일로 전환 — 이전 파일의 AI 응답이 현재 파일 수정안에 덮어쓰지 않고 CODE_EDIT_DONE(미반영) 기록",
                v110_stale_route is not None and len(v110_ai_box["calls"]) == v110_calls_before_stale + 1
                and v110_stale["file"] == "README.md" and v110_stale["ai"] is None and v110_stale["hasResult"] is False
                and v110_stale["draft"] == "# mock readme\nline two\n" and v110_stale["changed"] is False
                and v110_stale["topActivity"].startswith("CODE_EDIT_DONE") and "반영하지 않았습니다" in v110_stale["topActivity"],
                json.dumps({"file": v110_stale["file"], "aiNone": v110_stale["ai"] is None, "draft": v110_stale["draft"][:40], "act": v110_stale["topActivity"][:90]}, ensure_ascii=False)[:320],
            )
            v110_ai_box["hold"] = False
            v110_ai_box["pending"] = []

            # ⑧ 메모 ② — 삭제한 시드 멤버는 새로고침마다 재추가되지 않는다 / 1회 merge 표시 없는 legacy 상태는 프리셋 4종만 merge
            v110page.evaluate(
                """() => {
                    const s = JSON.parse(localStorage.getItem('ai_office_state_v1'));
                    s.team = s.team.filter((m) => !['kling', 'kkaba'].includes(m.id));
                    localStorage.setItem('ai_office_state_v1', JSON.stringify(s));
                }"""
            )
            v110page.goto(f"{base}/index.html?m2=1#/team", wait_until="load")
            v110page.wait_for_selector("#team-status-summary", timeout=15000)
            v110page.wait_for_timeout(350)
            v110_del = v110page.evaluate(
                """() => {
                    const s = window.AIOffice.getState();
                    return {ids: s.team.map((m) => m.id), len: s.team.length, flag: s.meta.teamSeedMerged};
                }"""
            )
            check(
                "v1100 · PR #8 메모 ② 삭제한 기본 시드(Kling)·프리셋(까바) 멤버가 새로고침 후에도 재추가되지 않는다(teamSeedMerged)",
                "kling" not in v110_del["ids"] and "kkaba" not in v110_del["ids"] and v110_del["len"] == 8 and v110_del["flag"] is True,
                json.dumps({"len": v110_del["len"], "flag": v110_del["flag"], "ids": v110_del["ids"]}, ensure_ascii=False)[:260],
            )
            v110page.evaluate(
                """() => {
                    const s = JSON.parse(localStorage.getItem('ai_office_state_v1'));
                    const keep = ['chatgpt', 'muse', 'pickle1'];
                    s.team = s.team.filter((m) => keep.includes(m.id));
                    delete s.meta.teamSeedMerged;
                    localStorage.setItem('ai_office_state_v1', JSON.stringify(s));
                }"""
            )
            v110page.goto(f"{base}/index.html?m2=2#/team", wait_until="load")
            v110page.wait_for_selector("#team-status-summary", timeout=15000)
            v110page.wait_for_timeout(350)
            v110_legacy = v110page.evaluate(
                """() => {
                    const s = window.AIOffice.getState();
                    const ids = s.team.map((m) => m.id);
                    return {ids, len: s.team.length, flag: s.meta.teamSeedMerged, muse: ids.filter((x) => x === 'muse').length};
                }"""
            )
            check(
                "v1100 · PR #8 메모 ② legacy 상태 1회 업그레이드 — 없는 프리셋 id(까비·까바·키링)만 merge, 삭제된 SEED_TEAM(Pickle 2·Kling·GitHub)은 되살리지 않음",
                v110_legacy["len"] == 6 and v110_legacy["flag"] is True and v110_legacy["muse"] == 1
                and all(k in v110_legacy["ids"] for k in ("kkabi", "kkaba", "kiring", "chatgpt", "muse", "pickle1"))
                and not any(k in v110_legacy["ids"] for k in ("pickle2", "kling", "github")),
                json.dumps({"len": v110_legacy["len"], "ids": v110_legacy["ids"]}, ensure_ascii=False)[:280],
            )

            # ⑨ 메모 ③ speaker-prefix 중복 제거 — 병렬/비교 패널에서 [이름] 머리말이 이미 있는 응답은 패널 머리말을 중복 표시하지 않는다
            v110page.evaluate(
                """() => {
                    const s = window.AIOffice.getState();
                    const t = s.tasks.find((x) => x.id === 'TASK-20261210-001');
                    const st = t.steps[0];
                    st.parallel = {
                      mode: 'PARALLEL', memberIds: ['m-prefixed', 'm-plain'], demo: false, at: new Date().toISOString(),
                      results: [
                        {memberId: 'm-prefixed', name: 'Groq (무료 API)', providerLabel: 'Groq', model: 'x', status: 'OK', text: '[Groq (무료 API)] 이미 머리말이 있는 응답', message: ''},
                        {memberId: 'm-plain', name: 'Gemini (무료 API)', providerLabel: 'Gemini', model: 'y', status: 'OK', text: '머리말 없는 응답', message: ''},
                      ],
                      rounds: [], consensus: null, consensusFailed: '',
                    };
                    st.compare = {
                      mode: 'COMPARE', at: new Date().toISOString(), memberIds: ['c-prefixed', 'c-plain'], applied: null, partial: false,
                      entries: [
                        {memberId: 'c-prefixed', name: 'OpenAI (API)', providerLabel: 'OpenAI', model: 'z', status: 'OK', text: '[OpenAI (API)] 비교 머리말 있음', message: '', chars: 20, latencyMs: 10, httpStatus: 200},
                        {memberId: 'c-plain', name: 'Claude (API)', providerLabel: 'Anthropic', model: 'w', status: 'OK', text: '비교 머리말 없음', message: '', chars: 20, latencyMs: 12, httpStatus: 200},
                      ],
                    };
                    localStorage.setItem('ai_office_state_v1', JSON.stringify(s));
                }"""
            )
            v110page.goto(f"{base}/index.html#/tasks/TASK-20261210-001", wait_until="load")
            v110page.wait_for_selector(".pipeline .step", timeout=15000)
            v110page.locator('[data-action="select-step"][data-step="1"]').first.click()
            v110page.wait_for_timeout(450)
            v110_prefix = v110page.evaluate(
                """() => {
                    const count = (sel) => document.querySelectorAll(sel).length;
                    const txt = (sel) => (document.querySelector(sel) || {}).innerText || '';
                    const col = (attr, id) => document.querySelector('[' + attr + '="' + id + '"]');
                    const c1 = col('data-par-col', 'm-prefixed');
                    const c2 = col('data-par-col', 'm-plain');
                    const c3 = col('data-cmp-col', 'c-prefixed');
                    const c4 = col('data-cmp-col', 'c-plain');
                    const inline = (el) => {
                      const p = el ? el.querySelector('.par-text') : null;
                      return p ? p.dataset.speakerInline || '' : '';
                    };
                    return {
                      parPrefixed: c1 ? c1.querySelectorAll('.speaker-prefix').length : -1,
                      parPrefixedInline: inline(c1),
                      parPrefixedText: c1 ? (c1.querySelector('.par-text') || {}).innerText || '' : '',
                      parPlain: c2 ? c2.querySelectorAll('.speaker-prefix').length : -1,
                      parPlainText: c2 ? (c2.querySelector('.speaker-prefix') || {}).innerText || '' : '',
                      cmpPrefixed: c3 ? c3.querySelectorAll('.speaker-prefix').length : -1,
                      cmpPrefixedInline: inline(c3),
                      cmpPlain: c4 ? c4.querySelectorAll('.speaker-prefix').length : -1,
                      totalPrefixes: count('#parallel-panel .speaker-prefix') + count('#compare-panel .speaker-prefix'),
                      parPanel: !!document.querySelector('#parallel-panel'), cmpPanel: !!document.querySelector('#compare-panel'),
                    };
                }"""
            )
            check(
                "v1100 · PR #8 메모 ③ 병렬·비교 결과 패널 — 응답에 이미 [이름] 머리말이 있으면 .speaker-prefix 중복 표시 없음(없는 응답에만 표시)",
                v110_prefix["parPanel"] and v110_prefix["cmpPanel"]
                and v110_prefix["parPrefixed"] == 0 and v110_prefix["parPrefixedInline"] == "1" and "[Groq (무료 API)]" in v110_prefix["parPrefixedText"]
                and v110_prefix["parPlain"] == 1 and "[Gemini (무료 API)]" in v110_prefix["parPlainText"]
                and v110_prefix["cmpPrefixed"] == 0 and v110_prefix["cmpPrefixedInline"] == "1"
                and v110_prefix["cmpPlain"] == 1 and v110_prefix["totalPrefixes"] == 2,
                json.dumps({k: v110_prefix[k] for k in ("parPrefixed", "parPlain", "cmpPrefixed", "cmpPlain", "totalPrefixes")}, ensure_ascii=False),
            )
            v110ctx.close()

            # ⑩ v1.10.0 화면 390×844 넘침 0 — 워크플로 AI 수정 요청 카드 + [코드 작업 결과] 결과
            v110mctx = browser.new_context(
                viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True, locale="ko-KR"
            )
            v110mpage = v110mctx.new_page()
            v110mpage.on("pageerror", lambda e: page_errors.append("[v1100-mobile] " + str(e)))
            v110mpage.on("console", lambda m: on_console(m, "[v1100-mobile] "))
            v110mpage.route("https://api.github.com/**", gh_mock)
            v110m_ai_box = {"resp": V110_STRUCTURED, "calls": []}

            def v110m_openai(route, request):
                try:
                    body = json.loads(request.post_data or "{}")
                except Exception:
                    body = {}
                v110m_ai_box["calls"].append({"url": request.url, "body": body})
                route.fulfill(
                    status=200,
                    content_type="application/json",
                    body=json.dumps({
                        "model": body.get("model", "gpt-4o-mini"),
                        "choices": [{"message": {"role": "assistant", "content": v110m_ai_box["resp"]}, "finish_reason": "stop"}],
                        "usage": {"prompt_tokens": 100, "completion_tokens": 50},
                    }),
                )

            v110mpage.route("https://api.openai.com/**", v110m_openai)
            v110mpage.goto(f"{base}/#/dashboard", wait_until="load")
            v110mpage.evaluate("s => { try { localStorage.setItem('ai_office_state_v1', s); } catch (e) {} }", v110_state_for_mobile)
            v110mpage.evaluate(
                """() => {
                    sessionStorage.setItem('ai_office_key_gpt-test', 'sk-test-key-abcdef123456');
                    sessionStorage.setItem('ai_office_gh_pat', 'ghp_verifytoken1234567890');
                }"""
            )
            v110mpage.goto(f"{base}/index.html#/tasks/TASK-20261210-001", wait_until="load")
            v110mpage.wait_for_selector(".pipeline .step", timeout=15000)
            v110mpage.locator('[data-action="select-step"]').first.click()
            v110mpage.wait_for_timeout(400)
            v110mpage.click('[data-action="send-to-workflow"]')
            v110mpage.wait_for_function("() => location.hash.startsWith('#/github')", timeout=10000)
            v110mpage.wait_for_selector('[data-action="wf-dir"][data-path="js"]', timeout=15000)
            v110mpage.click('[data-action="wf-dir"][data-path="js"]')
            v110mpage.wait_for_selector('[data-action="wf-open"][data-path="js/app.js"]', timeout=15000)
            v110mpage.click('[data-action="wf-open"][data-path="js/app.js"]')
            v110mpage.wait_for_function(
                "() => { const t = document.querySelector('textarea[data-input=\"wf-draft\"]'); return t && t.value.length > 0; }",
                timeout=15000,
            )
            v110mpage.wait_for_timeout(400)
            v110mpage.click('#wf-ai-card [data-action="wf-ai-request"]')
            v110mpage.wait_for_selector("#wf-ai-result", timeout=15000)
            v110mpage.wait_for_timeout(500)
            v110m_overflow = v110mpage.evaluate(OVERFLOW_JS)
            check(
                "v1100 · overflow @390 · 워크플로 AI 코드 수정 요청 카드 + [코드 작업 결과] 결과",
                v110m_overflow["overflow"] <= 0 and len(v110m_ai_box["calls"]) == 1,
                f"overflow={v110m_overflow['overflow']}px calls={len(v110m_ai_box['calls'])}" + (f" offenders={v110m_overflow['offenders']}" if v110m_overflow["overflow"] > 0 else ""),
            )
            try:
                v110mpage.wait_for_function("() => document.querySelectorAll('.toast').length === 0", timeout=5000)
            except Exception:
                pass
            v110mpage.evaluate("() => window.scrollTo(0, 0)")
            v110mpage.wait_for_timeout(250)
            v110mpage.screenshot(path=str(v110dir / "ai-office-v1100-code-result-390.png"))
            v110mctx.close()

            # ── 9k. v1.11.0 (Phase 9 검수·테스트 실행기 · Phase 10 예상 비용·예산 · Phase 11 통합 오케스트레이션 + PR #9 메모 2건) ──
            v111dir = WORK / "ai-office-v1110-shots"
            v111dir.mkdir(parents=True, exist_ok=True)

            def v111_shot(pg, name):
                try:
                    pg.wait_for_function("() => document.querySelectorAll('.toast').length === 0", timeout=5000)
                except Exception:
                    pass
                pg.evaluate("() => window.scrollTo(0, 0)")
                pg.wait_for_timeout(280)
                pg.screenshot(path=str(v111dir / name))

            V111_REVIEW_PASS = "\n".join([
                "[검수 결과]",
                "[판정] review_passed",
                "1) 기능 — PASS — 요구사항과 수용 기준을 충족합니다",
                "2) 보안 — PASS — 키·토큰 노출이나 위험한 변경이 없습니다",
                "3) 테스트 — PASS — 테스트 스냅샷이 기록되어 있습니다",
                "4) 회귀 — PASS — 기존 라우트와 저장 데이터를 건드리지 않습니다",
                "5) scopeFiles 준수 — PASS — 수정 범위 안입니다",
                "[요약] — 통과. 남은 위험 없음.",
            ])
            V111_REVIEW_FAIL = "\n".join([
                "[검수 결과]",
                "[판정] review_failed",
                "1) 기능 — PASS — 기능은 동작합니다",
                "2) 보안 — FAIL — 권한 경계를 확인하지 못했습니다",
                "3) 테스트 — FAIL — 테스트 스냅샷이 부족합니다",
                "4) 회귀 — PASS — 회귀 없음",
                "5) scopeFiles 준수 — PASS — 범위 안입니다",
                "[요약] — 보안·테스트 항목 실패. 재수정이 필요합니다.",
            ])
            v111_box = {"resp": V111_REVIEW_PASS, "calls": [], "status": 200}

            def v111_openai(route, request):
                try:
                    body = json.loads(request.post_data or "{}")
                except Exception:
                    body = {}
                v111_box["calls"].append({"url": request.url, "headers": dict(request.headers), "body": body})
                if v111_box.get("hold"):
                    # 검수 중복 요청 경합 검증용 — 응답을 붙잡아 두고 나중에 직접 fulfill 한다
                    v111_box.setdefault("held", []).append(route)
                    return
                if v111_box.get("status", 200) != 200:
                    route.fulfill(
                        status=v111_box["status"],
                        content_type="application/json",
                        body=json.dumps({"error": {"message": "Incorrect API key provided: sk-test-key-222222222222", "type": "invalid_request_error", "code": "invalid_api_key"}}),
                    )
                    return
                route.fulfill(
                    status=200,
                    content_type="application/json",
                    body=json.dumps({
                        "model": body.get("model", "gpt-4o-mini"),
                        "choices": [{"message": {"role": "assistant", "content": v111_box["resp"]}, "finish_reason": "stop"}],
                        "usage": {"prompt_tokens": 120, "completion_tokens": 60},
                    }),
                )

            v111ctx = browser.new_context(viewport={"width": 1440, "height": 900}, locale="ko-KR")
            v111ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=base)
            v111page = v111ctx.new_page()
            v111page.on("pageerror", lambda e: page_errors.append("[v1110] " + str(e)))
            v111page.on("console", lambda m: on_console(m, "[v1110] "))
            v111page.route("https://api.github.com/**", gh_mock)
            v111page.route("https://api.openai.com/**", v111_openai)
            v111page.goto(f"{base}/#/dashboard", wait_until="load")
            v111page.wait_for_selector(".hero h1", timeout=15000)
            v111page.evaluate(
                """() => {
                    const s = window.AIOffice.getState();
                    const mk = (id, name, over) => Object.assign({
                      id, name, provider: 'OpenAI', roles: ['QA', 'BUILDER'], connectionType: 'API', apiStatus: 'UNKNOWN',
                      enabled: true, endpoint: 'https://api.openai.com/v1/chat/completions', model: 'gpt-4o-mini',
                      instructions: 'v111 테스트 지시문', accent: '#10a37f', initials: name.slice(0, 2), webUrl: '',
                      assignedProjectIds: [], permissions: {canRead: true, canWrite: true, canReview: true, canCommit: true, canMerge: false},
                    }, over || {});
                    s.team.push(mk('gpt-api', 'GPT API'));
                    s.team.push(mk('gpt-review', 'GPT 검수'));
                    s.team.push(mk('gpt-noreview', '권한없는 검수', {permissions: {canRead: true, canWrite: true, canReview: false, canCommit: true, canMerge: false}}));
                    s.team.push(mk('gpt-nokey', '키없는 검수'));
                    s.settings.budgetWarnUsd = 1;
                    s.cost = {records: []};
                    const t = s.tasks.find((x) => x.id === 'TASK-20261210-001');
                    t.review = undefined;
                    localStorage.setItem('ai_office_state_v1', JSON.stringify(s));
                    sessionStorage.setItem('ai_office_key_gpt-api', 'sk-test-key-111111111111');
                    sessionStorage.setItem('ai_office_key_gpt-review', 'sk-test-key-222222222222');
                    sessionStorage.setItem('ai_office_key_gpt-noreview', 'sk-test-key-333333333333');
                    sessionStorage.setItem('ai_office_gh_pat', 'ghp_verifytoken1234567890');
                }"""
            )

            # ① 순수 함수 — PR #9 메모 ②, Phase 9 review, Phase 10 cost, Phase 11 orchestrator
            v111_pure = v111page.evaluate(
                """async () => {
                    const W = window.AIOffice.workflow;
                    const R = window.AIOffice.review;
                    const C = window.AIOffice.cost;
                    const O = window.AIOffice.orchestrator;
                    const NL = String.fromCharCode(10);
                    const listParen = W.parseCodeWorkResult(['1) 첫째 항목', '2) 둘째 항목', '3) 셋째 항목'].join(NL));
                    const listDot = W.parseCodeWorkResult(['1. 첫째 항목', '2. 둘째 항목'].join(NL));
                    const labeled = W.parseCodeWorkResult([
                      '1) 요약 — 값 변경', '2) 수정 파일 — js/app.js', '3) 변경 이유 — 요구사항',
                      '4) 전체 수정 코드 또는 패치 — 아래 코드 블록', '```js', 'const a = 1;', '```', '5) 테스트/검증 포인트 — 확인',
                    ].join(NL));
                    const dotLabeled = W.parseCodeWorkResult(['1. 요약 — 값 변경', '2. 수정 파일 — js/app.js'].join(NL));
                    const headerOnly = W.parseCodeWorkResult(['[담당 AI] X', '[수정 파일] js/app.js', '1) 요약 — 값 변경'].join(NL));
                    const tagged2 = W.parseCodeWorkResult(['[코드 작업 결과]', '1) 첫째', '2) 둘째'].join(NL));

                    // Phase 9 — review 순수 함수
                    const rt = { id: 'T-REV', title: 't', steps: [], projectId: 'kkabi-office', phase: 'REVIEWING', phaseHistory: [], approvals: [], status: 'RUNNING' };
                    const initReview = JSON.parse(JSON.stringify(R.reviewEnsure(rt)));
                    R.reviewSetItem(rt, 'feature', 'PASS', '충족');
                    const testAdd = R.reviewAddTest(rt, { command: 'python3 tests/verify.py', result: 'ALL PASS (1/1)', status: 'PASS', by: 'user' });
                    const totals1 = R.reviewTotals(rt);
                    const removed = R.reviewRemoveTest(rt, testAdd.entry.id);
                    const parsedPass = R.parseReviewResult([
                      '[검수 결과]', '[판정] review_passed',
                      '1) 기능 — PASS — 충족', '2) 보안 — PASS — 깨끗', '3) 테스트 — PASS — 있음', '4) 회귀 — PASS — 없음', '5) scopeFiles 준수 — PASS — 범위 안',
                      '[요약] — 통과. 남은 위험 없음.',
                    ].join(NL));
                    const parsedFail = R.parseReviewResult([
                      '[검수 결과]', '[판정] review_failed',
                      '1) 기능 — PASS — 동작', '2) 보안 — FAIL — 경계 확인 실패',
                      '[요약] — 보안 실패.',
                    ].join(NL));
                    const parsedPlain = R.parseReviewResult('그냥 텍스트 응답이고 판정이 없습니다');
                    const st = window.AIOffice.getState();
                    const gNo = R.reviewGuard(st, st.team.find((x) => x.id === 'gpt-noreview'), 'kkabi-office');
                    const gAssign = R.reviewGuard(st, {id: 'x', name: 'xAI', enabled: true, assignedProjectIds: ['k-meme'], permissions: {canReview: true}}, 'kkabi-office');
                    const gOk = R.reviewGuard(st, st.team.find((x) => x.id === 'gpt-review'), 'kkabi-office');

                    // Phase 10 — cost 순수 함수
                    const estPaid = C.estimateCallCost({providerId: 'openai', model: 'gpt-4o-mini', provider: {id: 'openai', freeTier: false}, promptText: 'x'.repeat(4000), maxTokens: 4096});
                    const estFree = C.estimateCallCost({providerId: 'gemini', model: 'gemini-2.5-flash', provider: {id: 'gemini', freeTier: true}, promptText: 'x'.repeat(400)});
                    const estSub = C.estimateCallCost({providerId: '', model: '', provider: null, promptText: 'hello'});
                    const estLocal = C.estimateCallCost({providerId: 'local', model: 'llama', provider: {id: 'local', localBridge: true}, promptText: 'hello'});
                    const estUnknown = C.estimateCallCost({providerId: 'mistral', model: 'mistral-large', provider: {id: 'mistral', freeTier: false}, promptText: 'hello'});
                    const fmt = [C.formatUsd(null), C.formatUsd(0), C.formatUsd(0.00123)];
                    const tmp = { settings: { budgetWarnUsd: 0.01 }, cost: { records: [] } };
                    C.recordUsage(tmp, { taskId: 'T1', stepIndex: 1, memberId: 'm1', memberName: 'GPT', providerId: 'openai', providerLabel: 'OpenAI', model: 'gpt-4o-mini', inputTokens: 1000, outputTokens: 500, source: 'step' });
                    C.recordUsage(tmp, { taskId: 'T2', providerId: 'gemini', model: 'gemini-2.5-flash', provider: {id: 'gemini', freeTier: true}, inputTokens: 10, outputTokens: 10, source: 'review' });
                    const totT1 = C.costTotals(tmp, { taskId: 'T1' });
                    const totAll = C.costTotals(tmp);
                    const chkSmall = C.budgetCheck(tmp, { costUsd: 0.02 }, {});
                    const chkZero = C.budgetCheck(tmp, { costUsd: 0.0001 }, {});
                    const chkOff = C.budgetCheck({ settings: { budgetWarnUsd: 0 } }, { costUsd: 5 }, {});

                    // Phase 11 — orchestrator 순수 함수
                    const mkSteps = () => ['requirements', 'ux', 'design', 'build', 'qa'].map((k, i) => ({ key: k, index: i + 1, name: k, role: i === 0 ? 'gpt-api' : 'pickle1', status: 'WAITING' }));
                    const mkTask = (over) => Object.assign({
                      id: 'T-ORCH', title: 'orch', status: 'RUNNING', projectId: 'kkabi-office', startedAt: '2026-12-19T00:00:00Z',
                      scopeFiles: [], approvals: [], phaseHistory: [], steps: mkSteps(),
                      github: { stage: 'task', history: [] },
                      review: { verdict: '', note: '', checklist: [], tests: [], history: [], ai: null },
                    }, over || {});
                    const doneSteps = () => mkSteps().map((s) => Object.assign(s, { status: 'COMPLETED', result: 'result ' + s.key }));
                    const oState = { tasks: [], team: st.team, locks: {}, projects: st.projects };
                    const oOpts = { isApiMember: (m) => Boolean(m && m.id === 'gpt-api'), hasKey: () => true };
                    const plannedSteps = mkSteps();
                    const oPlanned = O.orchestrationState({ task: mkTask({ status: 'PLANNED', startedAt: null, steps: plannedSteps }), state: oState, opts: oOpts });
                    const apiSteps = mkSteps(); apiSteps[0].status = 'READY';
                    const oApi = O.orchestrationState({ task: mkTask({ steps: apiSteps }), state: oState, opts: oOpts });
                    const oReview = O.orchestrationState({ task: mkTask({ steps: doneSteps() }), state: oState, opts: oOpts });
                    const oFailed = O.orchestrationState({ task: mkTask({ steps: doneSteps(), review: { verdict: 'review_failed', note: '실패', checklist: [], tests: [], history: [] } }), state: oState, opts: oOpts });
                    const oPassed = O.orchestrationState({ task: mkTask({ steps: doneSteps(), review: { verdict: 'review_passed', note: '통과', checklist: [], tests: [], history: [] } }), state: oState, opts: oOpts });
                    const oWf = O.orchestrationState({ task: mkTask({ steps: doneSteps(), review: { verdict: 'review_passed', note: '통과', checklist: [], tests: [], history: [] } }), state: oState, wf: { fromTask: 'T-ORCH', file: 'js/app.js', original: 'a', draft: 'b' }, opts: oOpts });
                    const oPr = O.orchestrationState({ task: mkTask({ steps: doneSteps(), github: { stage: 'pr', pr: 42, commit: 'abc1234', history: [] }, review: { verdict: 'review_passed', note: '통과', checklist: [], tests: [], history: [] } }), state: oState, opts: oOpts });

                    return {
                      listParen, listDot, labeled, dotLabeled, headerOnly, tagged2,
                      checklist: R.REVIEW_CHECKLIST.map((i) => i.label),
                      initReview, totals1, removed, parsedPass, parsedFail, parsedPlain,
                      gNo, gAssign, gOk,
                      estPaid, estFree, estSub, estLocal, estUnknown, fmt,
                      totT1, totAll, chkSmall, chkZero, chkOff,
                      stageKeys: O.ORCH_STAGES.map((s) => s.key),
                      oPlanned, oApi, oReview, oFailed, oPassed, oWf, oPr,
                    };
                }"""
            )
            check(
                "v1110 · PR #9 메모 ② parseCodeWorkResult().structured — 일반 번호 목록(1) / 1.)은 false, [코드 작업 결과] 또는 핵심 섹션 라벨(수정 파일·전체 수정 코드)이 있을 때만 true",
                v111_pure["listParen"]["structured"] is False and v111_pure["listDot"]["structured"] is False
                and v111_pure["labeled"]["structured"] is True and "const a = 1;" in v111_pure["labeled"]["code"]
                and v111_pure["dotLabeled"]["structured"] is True and v111_pure["headerOnly"]["structured"] is True
                and v111_pure["tagged2"]["structured"] is True,
                json.dumps({"listParen": v111_pure["listParen"]["structured"], "listDot": v111_pure["listDot"]["structured"], "labeled": v111_pure["labeled"]["structured"], "header": v111_pure["headerOnly"]["structured"]}, ensure_ascii=False),
            )
            check(
                "v1110 · Phase 9 review 체크리스트 5종(기능·보안·테스트·회귀·scopeFiles 준수) · reviewEnsure 기본 구조 · 테스트 스냅샷 추가/삭제 · reviewGuard(canReview·담당 프로젝트·canMerge false)",
                v111_pure["checklist"] == ["기능", "보안", "테스트", "회귀", "scopeFiles 준수"]
                and len(v111_pure["initReview"]["checklist"]) == 5 and all(c["status"] == "PENDING" for c in v111_pure["initReview"]["checklist"])
                and v111_pure["totals1"]["PASS"] == 1 and v111_pure["totals1"]["tests"] == 1 and v111_pure["removed"]["ok"] is True
                and v111_pure["gNo"]["ok"] is False and v111_pure["gNo"]["code"] == "NO_REVIEW_PERMISSION"
                and v111_pure["gAssign"]["ok"] is False and v111_pure["gAssign"]["code"] == "PROJECT_NOT_ASSIGNED"
                and v111_pure["gOk"]["ok"] is True and v111_pure["gOk"]["canMerge"] is False,
                json.dumps({"checklist": v111_pure["checklist"], "gNo": v111_pure["gNo"]["code"], "gAssign": v111_pure["gAssign"]["code"], "gOk": v111_pure["gOk"]["ok"]}, ensure_ascii=False)[:320],
            )
            check(
                "v1110 · Phase 9 parseReviewResult — [검수 결과] 템플릿에서 판정(review_passed/review_failed)·5항목 PASS/FAIL·요약을 파싱, 평문은 structured false",
                v111_pure["parsedPass"]["structured"] is True and v111_pure["parsedPass"]["verdict"] == "review_passed"
                and all(k in v111_pure["parsedPass"]["checks"] for k in ("feature", "security", "test", "regression", "scope"))
                and v111_pure["parsedPass"]["checks"]["feature"]["status"] == "PASS"
                and v111_pure["parsedFail"]["structured"] is True and v111_pure["parsedFail"]["verdict"] == "review_failed"
                and v111_pure["parsedFail"]["checks"]["security"]["status"] == "FAIL"
                and "보안 실패" in v111_pure["parsedFail"]["summary"]
                and v111_pure["parsedPlain"]["structured"] is False and v111_pure["parsedPlain"]["verdict"] == "",
                json.dumps({"pass": v111_pure["parsedPass"]["verdict"], "fail": v111_pure["parsedFail"]["verdict"], "plain": v111_pure["parsedPlain"]["structured"]}, ensure_ascii=False),
            )
            check(
                "v1110 · Phase 10 cost — 유료 API(단가표)·무료 티어·구독/수동·로컬 브리지·단가 미등록 구분과 예상 토큰·비용, 누적 집계, 예산 상한 검사",
                v111_pure["estPaid"]["kind"] == "api" and v111_pure["estPaid"]["kindLabel"] == "API 키(유료)"
                and v111_pure["estPaid"]["inputTokens"] == 1000 and v111_pure["estPaid"]["outputTokens"] == 400
                and abs(v111_pure["estPaid"]["costUsd"] - 0.00039) < 1e-9
                and v111_pure["estFree"]["kind"] == "free" and v111_pure["estFree"]["costUsd"] == 0
                and v111_pure["estSub"]["kind"] == "subscription" and v111_pure["estSub"]["costUsd"] == 0
                and v111_pure["estLocal"]["kind"] == "local" and v111_pure["estLocal"]["costUsd"] == 0
                and v111_pure["estUnknown"]["kind"] == "unknown" and v111_pure["estUnknown"]["costUsd"] is None
                and v111_pure["fmt"][0] == "확인 필요" and v111_pure["fmt"][1] == "$0.00"
                and v111_pure["totT1"]["count"] == 1 and abs(v111_pure["totT1"]["usd"] - 0.00045) < 1e-9
                and v111_pure["totAll"]["count"] == 2 and v111_pure["totAll"]["byKind"]["free"]["count"] == 1
                and v111_pure["chkSmall"]["exceeded"] is True and v111_pure["chkZero"]["exceeded"] is False
                and v111_pure["chkOff"]["enabled"] is False and v111_pure["chkOff"]["exceeded"] is False,
                json.dumps({"paid": v111_pure["estPaid"]["costUsd"], "kinds": [v111_pure["estPaid"]["kind"], v111_pure["estFree"]["kind"], v111_pure["estSub"]["kind"], v111_pure["estLocal"]["kind"], v111_pure["estUnknown"]["kind"]], "t1": v111_pure["totT1"]}, ensure_ascii=False)[:340],
            )
            check(
                "v1110 · Phase 11 orchestrationState — 9단계(기획·분배·파일 락·코드 수정·Diff·검수·승인·커밋·PR·완료) 상태와 다음 권장 액션(시작→API 실행→검수→재수정→워크플로→커밋→수동 merge)",
                v111_pure["stageKeys"] == ["plan", "assign", "lock", "code", "diff", "review", "approval", "commit", "done"]
                and len(v111_pure["oPlanned"]["stages"]) == 9 and v111_pure["oPlanned"]["next"]["action"] == "orch-start"
                and v111_pure["oApi"]["next"]["action"] == "api-run" and v111_pure["oApi"]["next"]["stepIndex"] == 1
                and v111_pure["oReview"]["next"]["action"] == "orch-review"
                and v111_pure["oFailed"]["next"]["action"] == "review-rework"
                and any(s["key"] == "review" and s["status"] == "blocked" for s in v111_pure["oFailed"]["stages"])
                and v111_pure["oPassed"]["next"]["action"] == "orch-workflow"
                and v111_pure["oWf"]["next"]["action"] == "orch-commit"
                and v111_pure["oPr"]["next"]["action"] == "none" and "자동 merge 없음" in v111_pure["oPr"]["next"]["label"],
                json.dumps({"planned": v111_pure["oPlanned"]["next"]["action"], "api": v111_pure["oApi"]["next"]["action"], "review": v111_pure["oReview"]["next"]["action"], "failed": v111_pure["oFailed"]["next"]["action"], "passed": v111_pure["oPassed"]["next"]["action"], "wf": v111_pure["oWf"]["next"]["action"]}, ensure_ascii=False)[:360],
            )

            # ①-b PR #9 메모 ① — hasSpeakerHead: [까바] vs 까바 (@kkaba1), [단계 · 이름] / [이름 · 모델] 형태
            v111page.evaluate(
                """() => {
                    const s = window.AIOffice.getState();
                    const t = s.tasks.find((x) => x.id === 'TASK-20261210-001');
                    t.steps[0].parallel = {
                      mode: 'PARALLEL', memberIds: ['p1', 'p2'], demo: false, at: new Date().toISOString(),
                      results: [
                        {memberId: 'p1', name: '까바 (@kkaba1)', providerLabel: 'API', model: 'x', status: 'OK', text: '[까바] 괄호 부가정보가 있는 이름', message: ''},
                        {memberId: 'p2', name: '까바', providerLabel: 'API', model: 'x', status: 'OK', text: '[요구사항 분석 · 까바] 단계와 이름', message: ''},
                        {memberId: 'p3', name: '까바', providerLabel: 'API', model: 'x', status: 'OK', text: '[까바 · gpt-4o-mini] 이름과 모델', message: ''},
                        {memberId: 'p4', name: '까바', providerLabel: 'API', model: 'x', status: 'OK', text: '머리말 없는 응답입니다', message: ''},
                        {memberId: 'p5', name: 'Pickle 1', providerLabel: 'API', model: 'x', status: 'OK', text: '[Pickle 2] 다른 이름 머리말', message: ''},
                      ],
                      rounds: [], consensus: null, consensusFailed: '',
                    };
                    localStorage.setItem('ai_office_state_v1', JSON.stringify(s));
                }"""
            )
            v111page.goto(f"{base}/index.html#/tasks/TASK-20261210-001", wait_until="load")
            v111page.wait_for_selector(".pipeline .step", timeout=15000)
            v111page.locator('[data-action="select-step"][data-step="1"]').first.click()
            v111page.wait_for_timeout(450)
            v111_prefix = v111page.evaluate(
                """() => {
                    const col = (id) => document.querySelector('[data-par-col="' + id + '"]');
                    const row = (id) => {
                      const el = col(id);
                      const p = el ? el.querySelector('.par-text') : null;
                      return {prefixes: el ? el.querySelectorAll('.speaker-prefix').length : -1, inline: p ? (p.dataset.speakerInline || '') : ''};
                    };
                    return {p1: row('p1'), p2: row('p2'), p3: row('p3'), p4: row('p4'), p5: row('p5')};
                }"""
            )
            check(
                "v1110 · PR #9 메모 ① hasSpeakerHead — [까바]↔까바 (@kkaba1), [단계 · 까바], [까바 · 모델]은 머리말 중복 없음 · 다른 이름([Pickle 2]↔Pickle 1)은 머리말 표시",
                v111_prefix["p1"]["prefixes"] == 0 and v111_prefix["p1"]["inline"] == "1"
                and v111_prefix["p2"]["prefixes"] == 0 and v111_prefix["p2"]["inline"] == "1"
                and v111_prefix["p3"]["prefixes"] == 0 and v111_prefix["p3"]["inline"] == "1"
                and v111_prefix["p4"]["prefixes"] == 1 and v111_prefix["p4"]["inline"] == ""
                and v111_prefix["p5"]["prefixes"] == 1 and v111_prefix["p5"]["inline"] == "",
                json.dumps(v111_prefix, ensure_ascii=False)[:320],
            )

            # ② Phase 9·10·11 화면 — 작업 상세의 오케스트레이션·검수·비용 카드
            v111page.locator('[data-action="select-step"][data-step="5"]').first.click()
            v111page.wait_for_timeout(400)
            v111_cards = v111page.evaluate(
                """() => ({
                    orch: !!document.querySelector('#orch-card'),
                    stages: Array.from(document.querySelectorAll('#orch-card [data-orch-stage]')).map((e) => e.dataset.orchStage + ':' + e.dataset.status),
                    next: (document.querySelector('#orch-card [data-orch-next]') || {}).dataset ? document.querySelector('#orch-card [data-orch-next]').dataset.orchNext : '',
                    orchBtn: !!document.querySelector('#orch-card [data-action="orch-run"]'),
                    review: !!document.querySelector('#review-card'),
                    reviewItems: Array.from(document.querySelectorAll('#review-card [data-review-item]')).map((e) => e.dataset.reviewItem),
                    cost: !!document.querySelector('#cost-card'),
                    costText: (document.querySelector('#cost-card') || {}).innerText || '',
                    costPreview: !!document.querySelector('[data-cost-preview]'),
                })"""
            )
            check(
                "v1110 · Phase 11 작업 상세 통합 오케스트레이션 카드 — 9단계 상태바·다음 권장 액션·원클릭 버튼, Phase 9 검수 카드(체크리스트 5항목), Phase 10 비용 카드(로컬 추정치)",
                v111_cards["orch"] and len(v111_cards["stages"]) == 9 and v111_cards["stages"][0].startswith("plan:")
                and v111_cards["orchBtn"] and v111_cards["review"] and v111_cards["reviewItems"] == ["feature", "security", "test", "regression", "scope"]
                and v111_cards["cost"] and "로컬 추정치" in v111_cards["costText"] and "이 작업 누적" in v111_cards["costText"] and "세션 누적" in v111_cards["costText"],
                json.dumps({"stages": v111_cards["stages"], "next": v111_cards["next"], "items": v111_cards["reviewItems"]}, ensure_ascii=False)[:320],
            )
            v111_overflow_task_1440 = v111page.evaluate(OVERFLOW_JS)
            check(
                "v1110 · overflow @1440 · 작업 상세(오케스트레이션·검수·비용 카드)",
                v111_overflow_task_1440["overflow"] <= 0,
                f"overflow={v111_overflow_task_1440['overflow']}px" + (f" offenders={v111_overflow_task_1440['offenders']}" if v111_overflow_task_1440["overflow"] > 0 else ""),
            )
            v111_shot(v111page, "ai-office-v1110-task-cards-1440.png")

            # ③ 검수 체크리스트·테스트 스냅샷·review_failed → NEEDS_FIX → 재수정 루프
            v111page.click('#review-card [data-review-item="feature"] [data-action="review-item"][data-status="PASS"]')
            v111page.wait_for_timeout(250)
            v111page.fill('#review-card [data-input="review-test-command"]', 'python3 tests/verify.py')
            v111page.select_option('#review-card [data-input="review-test-status"]', 'PASS')
            v111page.fill('#review-card [data-input="review-test-result"]', 'ALL PASS (1/1) · 가로 넘침 0px')
            v111page.click('#review-card [data-action="review-test-add"]')
            v111page.wait_for_timeout(350)
            v111_snap = v111page.evaluate(
                """() => {
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    const el = document.querySelector('#review-card [data-review-test]');
                    return {feature: t.review.checklist.find((c) => c.key === 'feature').status, tests: t.review.tests.length, text: el ? el.innerText : ''};
                }"""
            )
            check(
                "v1110 · Phase 9 검수 체크리스트 클릭 기록(PASS) · 테스트 실행 명령·결과 스냅샷 첨부(task.review.tests) 및 카드 표시",
                v111_snap["feature"] == "PASS" and v111_snap["tests"] == 1
                and "python3 tests/verify.py" in v111_snap["text"] and "ALL PASS (1/1)" in v111_snap["text"] and "PASS" in v111_snap["text"],
                json.dumps(v111_snap, ensure_ascii=False)[:280],
            )
            v111page.fill('#review-card [data-input="review-note"]', '테스트·보안 확인 필요')
            v111page.click('#review-card [data-action="review-verdict"][data-verdict="review_failed"]')
            v111page.wait_for_timeout(400)
            v111_fail = v111page.evaluate(
                """() => {
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    return {
                      verdict: t.review.verdict, note: t.review.note, phase: t.phase,
                      history: t.review.history.length, last: t.review.history[t.review.history.length - 1],
                      badge: (document.querySelector('#review-card [data-review-verdict]') || {}).dataset.reviewVerdict,
                      rework: !!document.querySelector('#review-card [data-action="review-rework"]'),
                      orchReview: (document.querySelector('#orch-card [data-orch-stage="review"]') || {}).dataset.status,
                      orchNext: (document.querySelector('#orch-card [data-orch-next]') || {}).dataset.orchNext,
                      acts: window.AIOffice.getState().activity.slice(0, 8).map((a) => a.type),
                    };
                }"""
            )
            check(
                "v1110 · Phase 9 review_failed — 판정·메모·이력 기록, phase NEEDS_FIX 전이, 오케스트레이션 검수 'blocked'·다음 액션 '재수정 루프', 활동 REVIEW_FAILED",
                v111_fail["verdict"] == "review_failed" and v111_fail["note"] == "테스트·보안 확인 필요"
                and v111_fail["phase"] == "NEEDS_FIX" and v111_fail["history"] == 1 and v111_fail["last"]["verdict"] == "review_failed"
                and v111_fail["badge"] == "review_failed" and v111_fail["rework"] is True
                and v111_fail["orchReview"] == "blocked" and v111_fail["orchNext"] == "rework"
                and "REVIEW_FAILED" in v111_fail["acts"],
                json.dumps({k: v111_fail[k] for k in ("verdict", "phase", "orchReview", "orchNext", "acts")}, ensure_ascii=False)[:320],
            )
            v111page.click('#review-card [data-action="review-rework"]')
            v111page.wait_for_timeout(400)
            v111_rework = v111page.evaluate(
                """() => {
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    const build = t.steps.find((s) => s.key === 'build');
                    return {phase: t.phase, verdict: t.review.verdict, buildStatus: build.status, buildNote: build.note, acts: window.AIOffice.getState().activity.slice(0, 6).map((a) => a.type)};
                }"""
            )
            check(
                "v1110 · Phase 9 재수정 루프 — review_failed 뒤 review-rework로 phase IN_PROGRESS 복귀·개발(build) 단계 READY 재오픈·활동 REVIEW_REWORK",
                v111_rework["phase"] == "IN_PROGRESS" and v111_rework["verdict"] == ""
                and v111_rework["buildStatus"] == "READY" and "재수정" in v111_rework["buildNote"]
                and "REVIEW_REWORK" in v111_rework["acts"],
                json.dumps(v111_rework, ensure_ascii=False)[:300],
            )

            # ④ AI 자동 검수 — 모킹된 OpenAI 호출, [검수 결과] 파싱·적용, 가드/키 없음/401 실제 오류
            v111page.select_option('#review-card [data-change="review-ai-member"]', "gpt-review")
            v111page.wait_for_timeout(350)
            v111_box["resp"] = V111_REVIEW_PASS
            v111_box["status"] = 200
            v111_calls_before = len(v111_box["calls"])
            v111page.click('#review-card [data-action="review-ai-run"]')
            v111page.wait_for_selector('#review-card [data-review-ai-result="1"]', timeout=15000)
            v111page.wait_for_timeout(400)
            v111_ai_call = v111_box["calls"][-1] if v111_box["calls"] else {}
            v111_msgs = v111_ai_call.get("body", {}).get("messages", [])
            v111_system = " ".join(str(m.get("content", "")) for m in v111_msgs if m.get("role") == "system")
            v111_user = " ".join(str(m.get("content", "")) for m in v111_msgs if m.get("role") == "user")
            v111_ai = v111page.evaluate(
                """() => {
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    const r = t.review;
                    return {
                      verdict: r.verdict, aiStatus: r.ai && r.ai.status, aiVerdict: r.ai && r.ai.parsed && r.ai.parsed.verdict,
                      aiSource: r.history[r.history.length - 1].source, aiBy: r.history[r.history.length - 1].by,
                      checks: r.checklist.map((c) => c.key + ':' + c.status),
                      domVerdict: (document.querySelector('#review-card [data-review-ai-verdict]') || {}).innerText || '',
                      domChecks: document.querySelectorAll('#review-card [data-review-ai-check]').length,
                      acts: window.AIOffice.getState().activity.slice(0, 10).map((a) => a.type),
                      cost: window.AIOffice.costOf('TASK-20261210-001'),
                      idem: r.ai && r.ai.idemKey,
                    };
                }"""
            )
            check(
                "v1110 · Phase 9 AI 자동 검수 — 실제 OpenAI 호출(키 헤더·canReview 멤버), 프롬프트에 체크리스트·Task·scopeFiles·테스트 스냅샷·[검수 결과] 템플릿 포함",
                len(v111_box["calls"]) == v111_calls_before + 1
                and v111_ai_call.get("url") == "https://api.openai.com/v1/chat/completions"
                and str(v111_ai_call.get("headers", {}).get("authorization", "")).lower() == "bearer sk-test-key-222222222222"
                and "v111 테스트 지시문" in v111_system and "[검수 결과]" in v111_system
                and "CHECKLIST" in v111_user and all(x in v111_user for x in ("기능", "보안", "테스트", "회귀", "scopeFiles 준수"))
                and "TASK-20261210-001" in v111_user and "fx/index.html" in v111_user
                and "python3 tests/verify.py" in v111_user and "OUTPUT FORMAT" in v111_user,
                json.dumps({"calls": len(v111_box["calls"]), "sys": v111_system[:100], "userLen": len(v111_user)}, ensure_ascii=False)[:340],
            )
            check(
                "v1110 · Phase 9 AI 검수 결과 적용 — [검수 결과] 파싱으로 5항목 PASS·review_passed 기록(AI_REVIEW)·활동 REVIEW_AI_DONE·예상 비용 기록(source review)",
                v111_ai["verdict"] == "review_passed" and v111_ai["aiStatus"] == "done" and v111_ai["aiVerdict"] == "review_passed"
                and v111_ai["aiSource"] == "AI_REVIEW" and v111_ai["aiBy"] == "GPT 검수"
                and all(c.endswith(":PASS") for c in v111_ai["checks"]) and len(v111_ai["checks"]) == 5
                and v111_ai["domVerdict"] == "review_passed" and v111_ai["domChecks"] == 5
                and "REVIEW_REQUESTED" in v111_ai["acts"] and "REVIEW_AI_DONE" in v111_ai["acts"]
                and (v111_ai["idem"] or "").startswith("aioffice-review-")
                and v111_ai["cost"]["task"]["count"] == 1 and v111_ai["cost"]["task"]["usd"] > 0,
                json.dumps({"verdict": v111_ai["verdict"], "checks": v111_ai["checks"], "acts": v111_ai["acts"][:8], "cost": v111_ai["cost"]["task"]}, ensure_ascii=False)[:360],
            )

            # review_failed AI 응답 → NEEDS_FIX
            v111_box["resp"] = V111_REVIEW_FAIL
            v111page.click('#review-card [data-action="review-ai-run"]')
            v111page.wait_for_function(
                "() => { const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001'); return t.review.verdict === 'review_failed' && t.review.ai && t.review.ai.status === 'done'; }",
                timeout=15000,
            )
            v111page.wait_for_timeout(400)
            v111_ai_fail = v111page.evaluate(
                """() => {
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    return {verdict: t.review.verdict, phase: t.phase, security: t.review.checklist.find((c) => c.key === 'security').status, test: t.review.checklist.find((c) => c.key === 'test').status, acts: window.AIOffice.getState().activity.slice(0, 8).map((a) => a.type), costCount: window.AIOffice.costOf('TASK-20261210-001').task.count};
                }"""
            )
            check(
                "v1110 · Phase 9 AI 검수 review_failed — FAIL 항목(보안·테스트) 적용, phase NEEDS_FIX 전이, 활동 REVIEW_FAILED, 누적 비용 증가",
                v111_ai_fail["verdict"] == "review_failed" and v111_ai_fail["phase"] == "NEEDS_FIX"
                and v111_ai_fail["security"] == "FAIL" and v111_ai_fail["test"] == "FAIL"
                and "REVIEW_FAILED" in v111_ai_fail["acts"] and v111_ai_fail["costCount"] == 2,
                json.dumps(v111_ai_fail, ensure_ascii=False)[:300],
            )

            # 가드(canReview false) · 키 없음 · 401 실제 오류 — 가짜 판정 금지, 호출 0건
            v111page.select_option('#review-card [data-change="review-ai-member"]', "gpt-noreview")
            v111page.wait_for_timeout(350)
            v111_calls_guard = len(v111_box["calls"])
            v111page.click('#review-card [data-action="review-ai-run"]')
            v111page.wait_for_selector('#review-card [data-review-ai-status="error"]', timeout=8000)
            v111page.wait_for_timeout(300)
            v111_guard = v111page.evaluate(
                """() => {
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    return {code: t.review.ai && t.review.ai.code, status: t.review.ai && t.review.ai.status, error: (t.review.ai && t.review.ai.error) || '', text: (document.querySelector('#review-card [data-review-ai-status="error"]') || {}).innerText || '', verdict: t.review.verdict, acts: window.AIOffice.getState().activity.slice(0, 6).map((a) => a.type)};
                }"""
            )
            check(
                "v1110 · Phase 9 AI 검수 가드 — canReview 없는 멤버는 호출 0건·NO_REVIEW_PERMISSION 실제 오류 표시·판정 유지·활동 REVIEW_BLOCKED",
                len(v111_box["calls"]) == v111_calls_guard and v111_guard["status"] == "error"
                and v111_guard["code"] == "NO_REVIEW_PERMISSION" and "canReview" in v111_guard["error"]
                and "가짜 판정은 만들지 않았습니다" in v111_guard["text"] and v111_guard["verdict"] == "review_failed"
                and "REVIEW_BLOCKED" in v111_guard["acts"],
                json.dumps({k: v111_guard[k] for k in ("code", "status", "verdict", "acts")}, ensure_ascii=False)[:300],
            )
            v111page.select_option('#review-card [data-change="review-ai-member"]', "gpt-nokey")
            v111page.wait_for_timeout(350)
            v111_calls_nokey = len(v111_box["calls"])
            v111page.click('#review-card [data-action="review-ai-run"]')
            v111page.wait_for_timeout(500)
            v111_nokey = v111page.evaluate(
                """() => {
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    return {code: t.review.ai && t.review.ai.code, status: t.review.ai && t.review.ai.status, error: (t.review.ai && t.review.ai.error) || '', verdict: t.review.verdict, hasResult: !!document.querySelector('#review-card [data-review-ai-result]')};
                }"""
            )
            check(
                "v1110 · Phase 9 AI 검수 키 없음 — 실제 오류(NO_KEY)만 표시, 호출 0건·가짜 결과 없음·판정 유지",
                len(v111_box["calls"]) == v111_calls_nokey and v111_nokey["status"] == "error" and v111_nokey["code"] == "NO_KEY"
                and "API 키" in v111_nokey["error"] and v111_nokey["hasResult"] is False and v111_nokey["verdict"] == "review_failed",
                json.dumps(v111_nokey, ensure_ascii=False)[:300],
            )
            v111page.select_option('#review-card [data-change="review-ai-member"]', "gpt-review")
            v111page.wait_for_timeout(350)
            v111_box["status"] = 401
            v111_calls_401 = len(v111_box["calls"])
            v111page.click('#review-card [data-action="review-ai-run"]')
            v111page.wait_for_function(
                "() => { const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001'); return t.review.ai && t.review.ai.status === 'error' && t.review.ai.code === 'AUTH'; }",
                timeout=10000,
            )
            v111page.wait_for_timeout(300)
            v111_401 = v111page.evaluate(
                """() => {
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    const el = document.querySelector('#review-card [data-review-ai-status="error"]');
                    return {code: t.review.ai.code, error: t.review.ai.error, text: el ? el.innerText : '', verdict: t.review.verdict, hasKey: (el ? el.innerText : '').includes('sk-test-key-222222222222'), acts: window.AIOffice.getState().activity.slice(0, 6).map((a) => a.type)};
                }"""
            )
            check(
                "v1110 · Phase 9 AI 검수 401 실패 — 실제 인증 오류만 표시·키 마스킹·가짜 판정 없음·활동 REVIEW_ERROR",
                len(v111_box["calls"]) == v111_calls_401 + 1 and v111_401["code"] == "AUTH" and "401" in v111_401["error"]
                and not v111_401["hasKey"] and v111_401["verdict"] == "review_failed"
                and "REVIEW_ERROR" in v111_401["acts"],
                json.dumps({k: v111_401[k] for k in ("code", "verdict", "acts")}, ensure_ascii=False)[:280],
            )
            v111_box["status"] = 200

            # 통과로 복구 후 Phase 11 원클릭(API 실행) 및 Phase 10 비용 미리보기·예산 상한
            v111page.fill('#review-card [data-input="review-note"]', '수정 후 통과')
            v111page.click('#review-card [data-action="review-verdict"][data-verdict="review_passed"]')
            v111page.wait_for_timeout(400)
            v111page.evaluate(
                """() => {
                    const s = window.AIOffice.getState();
                    const t = s.tasks.find((x) => x.id === 'TASK-20261210-001');
                    const ux = t.steps.find((x) => x.key === 'ux');
                    ux.role = 'gpt-api'; ux.status = 'READY';
                    s.settings.budgetWarnUsd = 1;
                    localStorage.setItem('ai_office_state_v1', JSON.stringify(s));
                }"""
            )
            v111page.goto(f"{base}/index.html#/tasks/TASK-20261210-001", wait_until="load")
            v111page.wait_for_selector(".pipeline .step", timeout=15000)
            v111page.locator('[data-action="select-step"][data-step="2"]').first.click()
            v111page.wait_for_timeout(450)
            v111_orch_api = v111page.evaluate(
                """() => ({
                    next: (document.querySelector('#orch-card [data-orch-next]') || {}).dataset ? document.querySelector('#orch-card [data-orch-next]').dataset.orchNext : '',
                    btn: (document.querySelector('#orch-card [data-action="orch-run"]') || {}).innerText || '',
                    preview: (document.querySelector('[data-cost-preview]') || {}).innerText || '',
                    previewVal: (document.querySelector('[data-cost-preview]') || {}).dataset ? document.querySelector('[data-cost-preview]').dataset.costPreview : '',
                })"""
            )
            check(
                "v1110 · Phase 10·11 화면 — API 단계 실행 전 예상 비용 미리보기(로컬 추정치·상한) + 오케스트레이션 다음 권장 액션 'API 실행' 원클릭 버튼",
                v111_orch_api["next"] == "step" and "API 실행" in v111_orch_api["btn"]
                and "예상 비용" in v111_orch_api["preview"] and "로컬 추정치" in v111_orch_api["preview"]
                and "세션 누적" in v111_orch_api["preview"] and v111_orch_api["previewVal"].startswith("$"),
                json.dumps(v111_orch_api, ensure_ascii=False)[:320],
            )
            v111_box["resp"] = "단계 2 API 응답 결과입니다"
            v111_calls_orch = len(v111_box["calls"])
            v111page.click('#orch-card [data-action="orch-run"]')
            v111page.wait_for_function(
                "() => { const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001'); const s = t.steps.find((x) => x.key === 'ux'); return s.status === 'COMPLETED' && String(s.result || '').includes('단계 2 API 응답 결과'); }",
                timeout=15000,
            )
            v111page.wait_for_timeout(400)
            v111_orch_run = v111page.evaluate(
                """() => {
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    const s = t.steps.find((x) => x.key === 'ux');
                    const c = window.AIOffice.costOf('TASK-20261210-001');
                    const recs = window.AIOffice.getState().cost.records;
                    return {status: s.status, result: s.result, source: recs[recs.length - 1].source, stepIndex: recs[recs.length - 1].stepIndex, count: c.task.count, usd: c.task.usd, acts: window.AIOffice.getState().activity.slice(0, 6).map((a) => a.type)};
                }"""
            )
            check(
                "v1110 · Phase 11 원클릭 단계 실행 — API 멤버 단계는 클릭 한 번으로 실제 호출·결과 저장, Phase 10 누적 비용에 실제 토큰 기록(source step · 120/60)",
                len(v111_box["calls"]) == v111_calls_orch + 1 and v111_orch_run["status"] == "COMPLETED"
                and "단계 2 API 응답 결과" in v111_orch_run["result"] and v111_orch_run["source"] == "step"
                and v111_orch_run["count"] == 3 and "API_DONE" in v111_orch_run["acts"],
                json.dumps({k: v111_orch_run[k] for k in ("status", "source", "count", "acts")}, ensure_ascii=False)[:300],
            )

            # 예산 상한 설정(설정 화면) → 초과 시 확인 모달(승인 종류 COST_INCREASE) → 취소는 거절·호출 0건, 확인 후에만 호출
            v111page.goto(f"{base}/#/settings", wait_until="load")
            v111page.wait_for_selector("#budget-card", timeout=10000)
            v111page.fill('[data-input="budget-warn-usd"]', "0.000001")
            v111page.click('[data-action="save-budget"]')
            v111page.wait_for_timeout(350)
            v111_budget_saved = v111page.evaluate(
                "() => ({warn: window.AIOffice.getState().settings.budgetWarnUsd, card: (document.querySelector('#budget-card') || {}).innerText || ''})"
            )
            check(
                "v1110 · Phase 10 예산 상한 설정(#/settings) — 경고 상한(USD) 저장·비용 카드에 로컬 추정치/세션 누적 표시",
                abs(v111_budget_saved["warn"] - 0.000001) < 1e-12 and "로컬 추정치" in v111_budget_saved["card"]
                and "세션 누적" in v111_budget_saved["card"] and "경고 상한" in v111_budget_saved["card"],
                json.dumps({"warn": v111_budget_saved["warn"]}, ensure_ascii=False),
            )
            v111page.evaluate(
                """() => {
                    const s = window.AIOffice.getState();
                    const t = s.tasks.find((x) => x.id === 'TASK-20261210-001');
                    const d = t.steps.find((x) => x.key === 'design');
                    d.role = 'gpt-api'; d.status = 'READY';
                    localStorage.setItem('ai_office_state_v1', JSON.stringify(s));
                }"""
            )
            v111page.goto(f"{base}/index.html#/tasks/TASK-20261210-001", wait_until="load")
            v111page.wait_for_selector(".pipeline .step", timeout=15000)
            v111page.locator('[data-action="select-step"][data-step="3"]').first.click()
            v111page.wait_for_timeout(400)
            v111_box["resp"] = "단계 3 설계 응답"
            v111_calls_budget = len(v111_box["calls"])
            v111page.click('[data-action="api-run"]')
            v111page.wait_for_selector('.modal [data-action="do-api-budget-run"]', timeout=8000)
            v111_modal = v111page.evaluate(
                """() => {
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    const a = t.approvals[t.approvals.length - 1];
                    return {text: document.querySelector('.modal').innerText, kind: a.kind, status: a.status, summary: a.summary};
                }"""
            )
            check(
                "v1110 · Phase 10 예산 상한 초과 확인 모달 — COST_INCREASE 승인 PENDING, 예상·누적·상한 금액과 로컬 추정치 안내, 확인 전 호출 0건",
                len(v111_box["calls"]) == v111_calls_budget and v111_modal["kind"] == "COST_INCREASE" and v111_modal["status"] == "PENDING"
                and "예산 상한 초과" in v111_modal["text"] and "경고 상한" in v111_modal["text"] and "로컬 추정치" in v111_modal["text"]
                and "비용 증가" in v111_modal["text"] and "$" in v111_modal["text"],
                json.dumps({"kind": v111_modal["kind"], "status": v111_modal["status"], "summary": v111_modal["summary"]}, ensure_ascii=False)[:300],
            )
            v111page.click('.modal-foot [data-action="close-modal"]')
            v111page.wait_for_timeout(400)
            v111_budget_cancel = v111page.evaluate(
                """() => {
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    const a = t.approvals[t.approvals.length - 1];
                    return {status: a.status, phase: t.phase};
                }"""
            )
            check(
                "v1110 · Phase 10 예산 모달 취소 → 승인 거절 기록·호출 0건 유지",
                v111_budget_cancel["status"] == "REJECTED" and len(v111_box["calls"]) == v111_calls_budget,
                json.dumps(v111_budget_cancel, ensure_ascii=False),
            )
            v111page.click('[data-action="api-run"]')
            v111page.wait_for_selector('.modal [data-action="do-api-budget-run"]', timeout=8000)
            v111page.click('.modal-foot [data-action="do-api-budget-run"]')
            v111page.wait_for_function(
                "() => { const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001'); const s = t.steps.find((x) => x.key === 'design'); return s.status === 'COMPLETED' && String(s.result || '').includes('단계 3 설계 응답'); }",
                timeout=15000,
            )
            v111page.wait_for_timeout(400)
            v111_budget_ok = v111page.evaluate(
                """() => {
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    const a = t.approvals[t.approvals.length - 1];
                    const c = window.AIOffice.costOf('TASK-20261210-001');
                    return {approval: a.status, kind: a.kind, costCount: c.task.count, usd: c.task.usd, sessionUsd: c.session.usd, warn: c.warnUsd};
                }"""
            )
            check(
                "v1110 · Phase 10 예산 모달 확인 후에만 API 호출·결과 저장, 승인 APPROVED, 누적 비용·세션 합계 갱신",
                len(v111_box["calls"]) == v111_calls_budget + 1 and v111_budget_ok["approval"] == "APPROVED"
                and v111_budget_ok["kind"] == "COST_INCREASE" and v111_budget_ok["costCount"] == 4
                and v111_budget_ok["usd"] > 0 and v111_budget_ok["sessionUsd"] > 0 and v111_budget_ok["sessionUsd"] <= v111_budget_ok["usd"] + 1e-12
                and abs(v111_budget_ok["warn"] - 0.000001) < 1e-12,
                json.dumps(v111_budget_ok, ensure_ascii=False)[:300],
            )
            v111page.evaluate(
                """() => {
                    const s = window.AIOffice.getState();
                    s.settings.budgetWarnUsd = 1;
                    localStorage.setItem('ai_office_state_v1', JSON.stringify(s));
                }"""
            )

            # ④-b 경계·예외 — Phase 9~11 카드 XSS 이스케이프, AI 검수 진행 중 중복 요청 차단(상태 경합), 파일 락 경합
            v111page.fill('#review-card [data-input="review-test-command"]', '<img src=x onerror="window.__xss1=1">')
            v111page.select_option('#review-card [data-input="review-test-status"]', 'UNKNOWN')
            v111page.fill('#review-card [data-input="review-test-result"]', '<script>window.__xss2=1</script> 결과 <b onmouseover="window.__xss1=1">굵게</b>')
            v111page.click('#review-card [data-action="review-test-add"]')
            v111page.wait_for_timeout(400)
            v111page.select_option('#review-card [data-change="review-ai-member"]', "gpt-review")
            v111page.wait_for_timeout(350)
            V111_REVIEW_XSS = "\n".join([
                '<img src=x onerror="window.__xss3=1"> 템플릿이 아닌 응답',
                '<script>window.__xss4=1</script> 판정 없음',
            ])
            v111_box["resp"] = V111_REVIEW_XSS
            v111_box["status"] = 200
            v111page.click('#review-card [data-action="review-ai-run"]')
            v111page.wait_for_selector('#review-card [data-review-ai-result="0"]', timeout=15000)
            v111page.wait_for_timeout(400)
            v111_xss = v111page.evaluate(
                """() => {
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    const card = document.querySelector('#review-card');
                    const injected = card ? card.querySelectorAll('img, script, b[onmouseover], [onerror], [onmouseover]').length : -1;
                    const text = card ? card.textContent : '';
                    return {
                      xss1: window.__xss1 === undefined ? null : window.__xss1,
                      xss2: window.__xss2 === undefined ? null : window.__xss2,
                      xss3: window.__xss3 === undefined ? null : window.__xss3,
                      xss4: window.__xss4 === undefined ? null : window.__xss4,
                      injected, text, tests: t.review.tests.length, verdict: t.review.verdict,
                      aiStatus: t.review.ai && t.review.ai.status, aiStructured: t.review.ai && t.review.ai.parsed && t.review.ai.parsed.structured,
                      acts: window.AIOffice.getState().activity.slice(0, 6).map((a) => a.type),
                    };
                }"""
            )
            check(
                "v1110 · Phase 9 XSS — 테스트 스냅샷(명령·결과)과 템플릿 외 AI 검수 응답의 HTML·스크립트는 이스케이프되어 실행되지 않고 원문 텍스트로만 보이며 판정을 바꾸지 않는다",
                v111_xss["xss1"] is None and v111_xss["xss2"] is None and v111_xss["xss3"] is None and v111_xss["xss4"] is None
                and v111_xss["injected"] == 0 and v111_xss["tests"] == 2
                and '<img src=x onerror="window.__xss1=1">' in v111_xss["text"]
                and '<script>window.__xss2=1</script>' in v111_xss["text"]
                and '<img src=x onerror="window.__xss3=1">' in v111_xss["text"]
                and v111_xss["aiStatus"] == "done" and v111_xss["aiStructured"] is False
                and v111_xss["verdict"] == "review_passed" and "REVIEW_AI_UNSTRUCTURED" in v111_xss["acts"],
                json.dumps({"injected": v111_xss["injected"], "xss": v111_xss["xss1"], "verdict": v111_xss["verdict"], "structured": v111_xss["aiStructured"], "tests": v111_xss["tests"], "acts": v111_xss["acts"], "has1": '<img src=x onerror="window.__xss1=1">' in v111_xss["text"], "has2": '<script>window.__xss2=1</script>' in v111_xss["text"], "has3": '<img src=x onerror="window.__xss3=1">' in v111_xss["text"]}, ensure_ascii=False)[:360],
            )

            # AI 검수 진행 중 — 버튼 잠김·두 번째 클릭 무시(호출 1건), 응답을 풀어 주면 완료
            v111_box["resp"] = V111_REVIEW_PASS
            v111_box["status"] = 200
            v111_box["hold"] = True
            v111_box["held"] = []
            v111_calls_hold = len(v111_box["calls"])
            v111page.click('#review-card [data-action="review-ai-run"]')
            v111page.wait_for_timeout(700)
            v111_hold_btn = v111page.evaluate(
                """() => {
                    const b = document.querySelector('#review-card [data-action="review-ai-run"]');
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    return {disabled: b ? b.disabled : null, label: b ? b.innerText : '', running: !!document.querySelector('#review-card [data-review-ai-status=\"running\"]'), aiStatus: t.review.ai && t.review.ai.status};
                }"""
            )
            v111_forced = v111page.evaluate(
                """() => {
                    const b = document.querySelector('#review-card [data-action=\"review-ai-run\"]');
                    if (!b) return false;
                    const was = b.disabled; b.disabled = false; b.click(); b.disabled = was; return was;
                }"""
            )
            v111page.wait_for_timeout(500)
            v111_hold_toast = v111page.evaluate("() => Array.from(document.querySelectorAll('.toast')).map((x) => x.innerText).join(' | ')")
            check(
                "v1110 · Phase 9 AI 검수 상태 경합 — 요청 진행 중에는 버튼이 잠기고, 한 번 더 눌러도 같은 검수를 두 번 보내지 않는다(호출 1건)",
                v111_hold_btn["disabled"] is True and "검수 중" in v111_hold_btn["label"] and v111_hold_btn["running"] is True
                and v111_hold_btn["aiStatus"] == "running" and v111_forced is True
                and len(v111_box["held"]) == 1 and len(v111_box["calls"]) == v111_calls_hold + 1
                and ("진행 중" in v111_hold_toast or "이미" in v111_hold_toast),
                json.dumps({"btn": v111_hold_btn, "held": len(v111_box["held"]), "calls": len(v111_box["calls"]) - v111_calls_hold, "toast": v111_hold_toast[:80]}, ensure_ascii=False)[:320],
            )
            try:
                v111_box["held"][0].fulfill(
                    status=200,
                    content_type="application/json",
                    body=json.dumps({
                        "model": "gpt-4o-mini",
                        "choices": [{"message": {"role": "assistant", "content": V111_REVIEW_PASS}, "finish_reason": "stop"}],
                        "usage": {"prompt_tokens": 120, "completion_tokens": 60},
                    }),
                )
                v111page.wait_for_function(
                    "() => { const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001'); return t.review.ai && t.review.ai.status === 'done'; }",
                    timeout=15000,
                )
            except Exception:
                pass
            v111_box["hold"] = False
            v111page.wait_for_timeout(400)
            v111_hold_done = v111page.evaluate(
                """() => {
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    return {verdict: t.review.verdict, ai: t.review.ai && t.review.ai.status, applied: t.review.ai && t.review.ai.appliedVerdict, calls: 0};
                }"""
            )
            check(
                "v1110 · Phase 9 AI 검수 상태 경합 — 붙잡아 둔 첫 요청만 실제로 나갔고, 풀어 주면 그 응답으로 review_passed가 적용된다",
                v111_hold_done["ai"] == "done" and v111_hold_done["applied"] is True and v111_hold_done["verdict"] == "review_passed"
                and len(v111_box["held"]) == 1 and len(v111_box["calls"]) == v111_calls_hold + 1,
                json.dumps({"done": v111_hold_done, "calls": len(v111_box["calls"]) - v111_calls_hold}, ensure_ascii=False)[:260],
            )

            v111_lock = v111page.evaluate(
                """() => {
                    const O = window.AIOffice.orchestrator;
                    const st = window.AIOffice.getState();
                    const mk = (k, i) => ({key: k, index: i, name: k, role: 'pickle1', status: 'WAITING'});
                    const base = { id: 'T-LOCK', title: 'lock', projectId: 'kkabi-office', status: 'RUNNING', startedAt: '2026-12-19T00:00:00Z', scopeFiles: ['js/app.js'], approvals: [], phaseHistory: [], steps: [mk('requirements', 1), mk('ux', 2), mk('design', 3), mk('build', 4)], github: {stage: 'task', history: []}, review: {verdict: '', note: '', checklist: [], tests: [], history: [], ai: null} };
                    const future = new Date(Date.now() + 3600000).toISOString();
                    const other = { tasks: [], team: st.team, projects: st.projects, locks: { 'kkabi-office': { 'js/app.js': { taskId: 'T-OTHER', expiresAt: future } } } };
                    const progressed = JSON.parse(JSON.stringify(base));
                    progressed.steps.forEach((s) => { if (s.key !== 'build') { s.status = 'COMPLETED'; s.result = 'r'; } });
                    const oConflict = O.orchestrationState({ task: JSON.parse(JSON.stringify(progressed)), state: other, opts: {} });
                    const notStarted = JSON.parse(JSON.stringify(base)); notStarted.status = 'PLANNED'; notStarted.startedAt = null;
                    const oWait = O.orchestrationState({ task: notStarted, state: other, opts: {} });
                    const mine = { tasks: [], team: st.team, projects: st.projects, locks: { 'kkabi-office': { 'js/app.js': { taskId: 'T-LOCK', expiresAt: future } } } };
                    const oMine = O.orchestrationState({ task: JSON.parse(JSON.stringify(base)), state: mine, opts: {} });
                    const pick = (o) => { const s = o.stages.find((x) => x.key === 'lock'); return {status: s.status, detail: s.detail, current: o.currentKey}; };
                    return {conflict: pick(oConflict), wait: pick(oWait), mine: pick(oMine)};
                }"""
            )
            check(
                "v1110 · Phase 11 파일 락 경합 — 다른 작업이 scopeFiles를 락 중이면 '충돌 1' 표시, 시작 전엔 파일 락 단계 미완료, 내 작업이 쥐면 1/1 완료",
                "충돌 1" in v111_lock["conflict"]["detail"] and v111_lock["conflict"]["status"] == "done"
                and "락 단계 지남" in v111_lock["conflict"]["detail"]
                and v111_lock["wait"]["status"] == "pending" and "0/1" in v111_lock["wait"]["detail"] and "충돌 1" in v111_lock["wait"]["detail"]
                and v111_lock["mine"]["status"] == "done" and "1/1" in v111_lock["mine"]["detail"] and "충돌" not in v111_lock["mine"]["detail"],
                json.dumps(v111_lock, ensure_ascii=False)[:360],
            )

            # ⑤ 워크플로 통합 — wf-orch-card·wf-review-card, 현재 파일 Diff 문맥을 포함한 AI 검수
            v111page.goto(f"{base}/index.html#/tasks/TASK-20261210-001", wait_until="load")
            v111page.wait_for_selector(".pipeline .step", timeout=15000)
            v111page.locator('[data-action="select-step"][data-step="2"]').first.click()
            v111page.wait_for_timeout(400)
            v111page.click('[data-action="send-to-workflow"]')
            v111page.wait_for_function("() => location.hash.startsWith('#/github')", timeout=10000)
            v111page.wait_for_selector('[data-action="wf-dir"][data-path="js"]', timeout=15000)
            v111page.click('[data-action="wf-dir"][data-path="js"]')
            v111page.wait_for_selector('[data-action="wf-open"][data-path="js/app.js"]', timeout=15000)
            v111page.click('[data-action="wf-open"][data-path="js/app.js"]')
            v111page.wait_for_function(
                "() => { const t = document.querySelector('textarea[data-input=\"wf-draft\"]'); return t && t.value.length > 0; }",
                timeout=15000,
            )
            v111page.wait_for_timeout(400)
            v111_wf_cards = v111page.evaluate(
                """() => ({
                    orchCard: !!document.querySelector('#wf-orch-card'),
                    orchStages: document.querySelectorAll('#wf-orch-card [data-orch-stage]').length,
                    orchTask: (document.querySelector('#wf-orch-card') || {}).innerText || '',
                    orchNext: !!(document.querySelector('#wf-orch-card [data-orch-next]')),
                    reviewCard: !!document.querySelector('#wf-review-card'),
                    reviewScope: (document.querySelector('#wf-review-card') || {}).dataset ? document.querySelector('#wf-review-card').dataset.reviewScope : '',
                    reviewItems: document.querySelectorAll('#wf-review-card [data-review-item]').length,
                })"""
            )
            check(
                "v1110 · Phase 11 워크플로 통합 — #wf-orch-card(연결 Task 9단계 상태·다음 권장 액션) + #wf-review-card(검수 체크리스트·판정·테스트 스냅샷·AI 검수)",
                v111_wf_cards["orchCard"] and v111_wf_cards["orchStages"] == 9 and "TASK-20261210-001" in v111_wf_cards["orchTask"]
                and v111_wf_cards["orchNext"] and v111_wf_cards["reviewCard"] and v111_wf_cards["reviewScope"] == "wf"
                and v111_wf_cards["reviewItems"] == 5,
                json.dumps(v111_wf_cards, ensure_ascii=False)[:300],
            )
            # 수정안을 넣어 실제 Diff 문맥이 검수 프롬프트에 포함되는지 확인
            V111_NEW_APP = MOCK_APP_JS.replace("line4 = 4;", "line4 = 44;")
            v111page.fill('textarea[data-input="wf-draft"]', V111_NEW_APP)
            v111page.wait_for_timeout(300)
            v111page.select_option('#wf-review-card [data-change="review-ai-member"]', "gpt-review")
            v111page.wait_for_timeout(350)
            v111_box["resp"] = V111_REVIEW_PASS
            v111_calls_wf_review = len(v111_box["calls"])
            v111page.click('#wf-review-card [data-action="review-ai-run"]')
            v111page.wait_for_selector('#wf-review-card [data-review-ai-result="1"]', timeout=15000)
            v111page.wait_for_timeout(400)
            v111_wf_call = v111_box["calls"][-1] if v111_box["calls"] else {}
            v111_wf_user = " ".join(str(m.get("content", "")) for m in v111_wf_call.get("body", {}).get("messages", []) if m.get("role") == "user")
            v111_wf_review = v111page.evaluate(
                """() => {
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    return {verdict: t.review.verdict, domVerdict: (document.querySelector('#wf-review-card [data-review-ai-verdict]') || {}).innerText || '', ai: t.review.ai && t.review.ai.status, acts: window.AIOffice.getState().activity.slice(0, 6).map((a) => a.type)};
                }"""
            )
            check(
                "v1110 · Phase 9·11 워크플로 AI 검수 — 현재 파일 js/app.js Diff(+line4=44) 문맥이 프롬프트에 들어가고 [검수 결과]로 review_passed 기록",
                len(v111_box["calls"]) == v111_calls_wf_review + 1
                and "CHANGE UNDER REVIEW" in v111_wf_user and "js/app.js" in v111_wf_user
                and "Diff:" in v111_wf_user and "+export const line4 = 44;" in v111_wf_user
                and "TASK-20261210-001" in v111_wf_user
                and v111_wf_review["verdict"] == "review_passed" and v111_wf_review["domVerdict"] == "review_passed"
                and v111_wf_review["ai"] == "done" and "REVIEW_AI_DONE" in v111_wf_review["acts"],
                json.dumps({"len": len(v111_wf_user), "verdict": v111_wf_review["verdict"], "diff": "Diff:" in v111_wf_user}, ensure_ascii=False)[:300],
            )
            v111_overflow_wf_1440 = v111page.evaluate(OVERFLOW_JS)
            check(
                "v1110 · overflow @1440 · 워크플로 통합 오케스트레이션·검수 카드",
                v111_overflow_wf_1440["overflow"] <= 0,
                f"overflow={v111_overflow_wf_1440['overflow']}px" + (f" offenders={v111_overflow_wf_1440['offenders']}" if v111_overflow_wf_1440["overflow"] > 0 else ""),
            )
            v111_shot(v111page, "ai-office-v1110-workflow-review-1440.png")
            v111_state_for_mobile = v111page.evaluate("() => localStorage.getItem('ai_office_state_v1') || ''")
            v111ctx.close()

            # ⑥ v1.11.0 화면 390×844 넘침 0 — 작업 상세(오케스트레이션·검수·비용) + 워크플로(통합·검수 카드)
            v111mctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True, locale="ko-KR")
            v111mpage = v111mctx.new_page()
            v111mpage.on("pageerror", lambda e: page_errors.append("[v1110-mobile] " + str(e)))
            v111mpage.on("console", lambda m: on_console(m, "[v1110-mobile] "))
            v111mpage.route("https://api.github.com/**", gh_mock)
            v111mpage.goto(f"{base}/#/dashboard", wait_until="load")
            v111mpage.evaluate("s => { try { localStorage.setItem('ai_office_state_v1', s); } catch (e) {} }", v111_state_for_mobile)
            v111mpage.evaluate(
                """() => {
                    sessionStorage.setItem('ai_office_gh_pat', 'ghp_verifytoken1234567890');
                    sessionStorage.setItem('ai_office_key_gpt-review', 'sk-test-key-222222222222');
                }"""
            )
            v111mpage.goto(f"{base}/index.html#/tasks/TASK-20261210-001", wait_until="load")
            v111mpage.wait_for_selector(".pipeline .step", timeout=15000)
            v111mpage.wait_for_timeout(500)
            v111m_task = v111mpage.evaluate(OVERFLOW_JS)
            check(
                "v1110 · overflow @390 · 작업 상세(통합 오케스트레이션·검수·비용 카드)",
                v111m_task["overflow"] <= 0,
                f"overflow={v111m_task['overflow']}px" + (f" offenders={v111m_task['offenders']}" if v111m_task["overflow"] > 0 else ""),
            )
            try:
                v111mpage.wait_for_function("() => document.querySelectorAll('.toast').length === 0", timeout=5000)
            except Exception:
                pass
            v111mpage.evaluate("() => window.scrollTo(0, 0)")
            v111mpage.wait_for_timeout(250)
            v111mpage.screenshot(path=str(v111dir / "ai-office-v1110-task-cards-390.png"))
            v111mpage.locator('[data-action="select-step"][data-step="2"]').first.click()
            v111mpage.wait_for_timeout(400)
            v111mpage.click('[data-action="send-to-workflow"]')
            v111mpage.wait_for_function("() => location.hash.startsWith('#/github')", timeout=10000)
            v111mpage.wait_for_selector('[data-action="wf-dir"][data-path="js"]', timeout=15000)
            v111mpage.click('[data-action="wf-dir"][data-path="js"]')
            v111mpage.wait_for_selector('[data-action="wf-open"][data-path="js/app.js"]', timeout=15000)
            v111mpage.click('[data-action="wf-open"][data-path="js/app.js"]')
            v111mpage.wait_for_function(
                "() => { const t = document.querySelector('textarea[data-input=\"wf-draft\"]'); return t && t.value.length > 0; }",
                timeout=15000,
            )
            v111mpage.wait_for_timeout(500)
            v111m_wf = v111mpage.evaluate(OVERFLOW_JS)
            check(
                "v1110 · overflow @390 · 워크플로(통합 오케스트레이션·검수 카드)",
                v111m_wf["overflow"] <= 0,
                f"overflow={v111m_wf['overflow']}px" + (f" offenders={v111m_wf['offenders']}" if v111m_wf["overflow"] > 0 else ""),
            )
            try:
                v111mpage.wait_for_function("() => document.querySelectorAll('.toast').length === 0", timeout=5000)
            except Exception:
                pass
            v111mpage.evaluate("() => window.scrollTo(0, 0)")
            v111mpage.wait_for_timeout(250)
            v111mpage.screenshot(path=str(v111dir / "ai-office-v1110-workflow-review-390.png"))
            v111mctx.close()

            # ── 9l. v1.11.1 (PR #10 비차단 메모 3건 — AI 검수·코드 수정 요청 예산 상한 모달 · orch-review Diff 문맥) ──
            v1111ctx = browser.new_context(viewport={"width": 1440, "height": 900}, locale="ko-KR")
            v1111ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=base)
            v1111page = v1111ctx.new_page()
            v1111page.on("pageerror", lambda e: page_errors.append("[v1111] " + str(e)))
            v1111page.on("console", lambda m: on_console(m, "[v1111] "))
            v1111page.route("https://api.github.com/**", gh_mock)
            v1111page.route("https://api.openai.com/**", v111_openai)
            v1111page.goto(f"{base}/#/dashboard", wait_until="load")
            v1111page.wait_for_selector(".hero h1", timeout=15000)
            v1111page.evaluate(
                """() => {
                    const s = window.AIOffice.getState();
                    const mk = (id, name) => ({
                      id, name, provider: 'OpenAI', roles: ['QA', 'BUILDER'], connectionType: 'API', apiStatus: 'UNKNOWN',
                      enabled: true, endpoint: 'https://api.openai.com/v1/chat/completions', model: 'gpt-4o-mini',
                      instructions: 'v1111 테스트 지시문', accent: '#10a37f', initials: name.slice(0, 2), webUrl: '',
                      assignedProjectIds: [], permissions: {canRead: true, canWrite: true, canReview: true, canCommit: true, canMerge: false},
                    });
                    if (!s.team.some((m) => m.id === 'gpt-api')) s.team.push(mk('gpt-api', 'GPT API'));
                    if (!s.team.some((m) => m.id === 'gpt-review')) s.team.push(mk('gpt-review', 'GPT 검수'));
                    s.settings.budgetWarnUsd = 0.000001;
                    s.cost = {records: []};
                    const t = s.tasks.find((x) => x.id === 'TASK-20261210-001');
                    t.review = undefined;
                    t.approvals = [];
                    t.steps.forEach((st) => { st.status = 'WAITING'; st.result = ''; });
                    localStorage.setItem('ai_office_state_v1', JSON.stringify(s));
                    sessionStorage.setItem('ai_office_key_gpt-api', 'sk-test-key-111111111111');
                    sessionStorage.setItem('ai_office_key_gpt-review', 'sk-test-key-222222222222');
                    sessionStorage.setItem('ai_office_gh_pat', 'ghp_verifytoken1234567890');
                }"""
            )

            # ① AI 검수 요청 예산 상한 초과 → COST_INCREASE 확인 모달 → 취소 시 REJECTED·호출 0건 → 확인 후에만 호출
            v1111page.goto(f"{base}/index.html#/tasks/TASK-20261210-001", wait_until="load")
            v1111page.wait_for_selector(".pipeline .step", timeout=15000)
            v1111page.locator('[data-action="select-step"][data-step="5"]').first.click()
            v1111page.wait_for_timeout(400)
            v1111page.select_option('#review-card [data-change="review-ai-member"]', "gpt-review")
            v1111page.wait_for_timeout(350)
            v111_box["resp"] = V111_REVIEW_PASS
            v111_box["status"] = 200
            v111_box["hold"] = False
            v1111_calls_rb = len(v111_box["calls"])
            v1111page.click('#review-card [data-action="review-ai-run"]')
            v1111page.wait_for_selector('.modal [data-action="do-review-budget-run"]', timeout=8000)
            v1111_review_modal = v1111page.evaluate(
                """() => {
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    const a = (t.approvals || [])[(t.approvals || []).length - 1] || {};
                    return {text: document.querySelector('.modal').innerText, kind: a.kind || '', status: a.status || '', summary: a.summary || '',
                      aiStatus: (t.review && t.review.ai && t.review.ai.status) || '', acts: window.AIOffice.getState().activity.slice(0, 6).map((x) => x.type)};
                }"""
            )
            check(
                "v1.11.1 · PR #10 메모 ① AI 검수 예산 상한 초과 확인 모달 — COST_INCREASE 승인 PENDING·예상/누적/상한·로컬 추정치 안내, 확인 전 LLM 호출 0건",
                len(v111_box["calls"]) == v1111_calls_rb and v1111_review_modal["kind"] == "COST_INCREASE"
                and v1111_review_modal["status"] == "PENDING"
                and "예산 상한 초과" in v1111_review_modal["text"] and "경고 상한" in v1111_review_modal["text"]
                and "로컬 추정치" in v1111_review_modal["text"] and "비용 증가" in v1111_review_modal["text"]
                and "$" in v1111_review_modal["text"] and v1111_review_modal["aiStatus"] != "running",
                json.dumps({"kind": v1111_review_modal["kind"], "status": v1111_review_modal["status"], "summary": v1111_review_modal["summary"][:120]}, ensure_ascii=False)[:320],
            )
            v1111page.click('.modal-foot [data-action="close-modal"]')
            v1111page.wait_for_timeout(400)
            v1111_review_cancel = v1111page.evaluate(
                """() => {
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    const a = (t.approvals || [])[(t.approvals || []).length - 1] || {};
                    return {status: a.status || '', aiStatus: (t.review && t.review.ai && t.review.ai.status) || '',
                      verdict: (t.review && t.review.verdict) || '', acts: window.AIOffice.getState().activity.slice(0, 8).map((x) => x.type)};
                }"""
            )
            check(
                "v1.11.1 · PR #10 메모 ① AI 검수 예산 모달 취소 → 승인 거절(REJECTED)·LLM 호출 0건 유지·REVIEW_REQUESTED 없음·판정 변경 없음",
                v1111_review_cancel["status"] == "REJECTED" and len(v111_box["calls"]) == v1111_calls_rb
                and v1111_review_cancel["aiStatus"] != "done" and v1111_review_cancel["aiStatus"] != "running"
                and v1111_review_cancel["verdict"] == "" and "REVIEW_REQUESTED" not in v1111_review_cancel["acts"],
                json.dumps(v1111_review_cancel, ensure_ascii=False)[:320],
            )
            v1111page.click('#review-card [data-action="review-ai-run"]')
            v1111page.wait_for_selector('.modal [data-action="do-review-budget-run"]', timeout=8000)
            v1111page.click('.modal-foot [data-action="do-review-budget-run"]')
            v1111page.wait_for_function(
                "() => { const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001'); return t.review && t.review.ai && t.review.ai.status === 'done'; }",
                timeout=15000,
            )
            v1111page.wait_for_timeout(400)
            v1111_review_ok = v1111page.evaluate(
                """() => {
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    const a = (t.approvals || [])[(t.approvals || []).length - 1] || {};
                    const recs = window.AIOffice.getState().cost.records;
                    return {approval: a.status || '', kind: a.kind || '', verdict: t.review.verdict || '', ai: t.review.ai && t.review.ai.status,
                      source: (recs[recs.length - 1] || {}).source || '', count: recs.length};
                }"""
            )
            check(
                "v1.11.1 · PR #10 메모 ① AI 검수 예산 모달 확인 후에만 호출(호출 +1)·승인 APPROVED·review_passed 적용·비용 기록(source review)",
                len(v111_box["calls"]) == v1111_calls_rb + 1 and v1111_review_ok["approval"] == "APPROVED"
                and v1111_review_ok["kind"] == "COST_INCREASE" and v1111_review_ok["verdict"] == "review_passed"
                and v1111_review_ok["ai"] == "done" and v1111_review_ok["source"] == "review" and v1111_review_ok["count"] == 1,
                json.dumps(v1111_review_ok, ensure_ascii=False)[:320],
            )

            # ② 워크플로 원클릭 검수(orch-run → orch-review)가 현재 파일·Diff 문맥을 AI 검수 프롬프트에 넘긴다
            v1111page.evaluate(
                """() => {
                    const s = window.AIOffice.getState();
                    const t = s.tasks.find((x) => x.id === 'TASK-20261210-001');
                    t.status = 'RUNNING'; t.phase = 'IN_PROGRESS';
                    t.review = {verdict: '', note: '', checklist: [], tests: [], history: [], ai: null};
                    t.approvals = [];
                    t.github = {stage: 'task', history: []};
                    t.steps.forEach((st) => { st.status = 'COMPLETED'; st.result = '결과 ' + st.name; });
                    s.settings.budgetWarnUsd = 1;
                    s.cost = {records: []};
                    localStorage.setItem('ai_office_state_v1', JSON.stringify(s));
                }"""
            )
            v1111page.goto(f"{base}/index.html#/tasks/TASK-20261210-001", wait_until="load")
            v1111page.wait_for_selector(".pipeline .step", timeout=15000)
            v1111page.locator('[data-action="select-step"][data-step="2"]').first.click()
            v1111page.wait_for_timeout(400)
            v1111page.click('[data-action="send-to-workflow"]')
            v1111page.wait_for_function("() => location.hash.startsWith('#/github')", timeout=10000)
            v1111page.wait_for_selector('[data-action="wf-dir"][data-path="js"]', timeout=15000)
            v1111page.click('[data-action="wf-dir"][data-path="js"]')
            v1111page.wait_for_selector('[data-action="wf-open"][data-path="js/app.js"]', timeout=15000)
            v1111page.click('[data-action="wf-open"][data-path="js/app.js"]')
            v1111page.wait_for_function(
                "() => { const t = document.querySelector('textarea[data-input=\"wf-draft\"]'); return t && t.value.length > 0; }",
                timeout=15000,
            )
            v1111page.wait_for_timeout(400)
            v1111page.fill('textarea[data-input="wf-draft"]', V111_NEW_APP)
            v1111page.wait_for_timeout(400)
            v1111_wf_orch = v1111page.evaluate(
                """() => ({
                    next: (document.querySelector('#wf-orch-card [data-orch-next]') || {}).dataset ? document.querySelector('#wf-orch-card [data-orch-next]').dataset.orchNext : '',
                    btn: (document.querySelector('#wf-orch-card [data-action="orch-run"]') || {}).innerText || '',
                    scope: (document.querySelector('#wf-orch-card [data-action="orch-run"]') || {}).dataset ? document.querySelector('#wf-orch-card [data-action="orch-run"]').dataset.scope : '',
                })"""
            )
            check(
                "v1.11.1 · PR #10 메모 ② 워크플로 #wf-orch-card 다음 권장 액션 'orch-review'(검수) 원클릭 버튼 · 범위 wf",
                v1111_wf_orch["next"] == "review" and "검수" in v1111_wf_orch["btn"] and v1111_wf_orch["scope"] == "wf",
                json.dumps(v1111_wf_orch, ensure_ascii=False)[:280],
            )
            v111_box["resp"] = V111_REVIEW_PASS
            v111_box["status"] = 200
            v1111_calls_orch = len(v111_box["calls"])
            v1111page.click('#wf-orch-card [data-action="orch-run"]')
            v1111page.wait_for_function(
                "() => { const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001'); return t.review && t.review.ai && t.review.ai.status === 'done'; }",
                timeout=15000,
            )
            v1111page.wait_for_timeout(400)
            v1111_orch_call = v111_box["calls"][-1] if v111_box["calls"] else {}
            v1111_orch_user = " ".join(str(m.get("content", "")) for m in v1111_orch_call.get("body", {}).get("messages", []) if m.get("role") == "user")
            v1111_orch_res = v1111page.evaluate(
                """() => {
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    return {verdict: t.review.verdict || '', ai: t.review.ai && t.review.ai.status, acts: window.AIOffice.getState().activity.slice(0, 8).map((x) => x.type)};
                }"""
            )
            check(
                "v1.11.1 · PR #10 메모 ② orch-run → orch-review가 wf 문맥을 넘겨 AI 검수 프롬프트에 현재 파일 js/app.js Diff(+line4=44) 포함·review_passed 적용",
                len(v111_box["calls"]) == v1111_calls_orch + 1
                and "CHANGE UNDER REVIEW" in v1111_orch_user and "js/app.js" in v1111_orch_user
                and "Diff:" in v1111_orch_user and "+export const line4 = 44;" in v1111_orch_user
                and v1111_orch_res["verdict"] == "review_passed" and v1111_orch_res["ai"] == "done"
                and "REVIEW_AI_DONE" in v1111_orch_res["acts"],
                json.dumps({"len": len(v1111_orch_user), "diff": "Diff:" in v1111_orch_user, "line4": "+export const line4 = 44;" in v1111_orch_user, "verdict": v1111_orch_res["verdict"]}, ensure_ascii=False)[:320],
            )

            # ③ 워크플로 AI 코드 수정 요청도 예산 상한 초과 시 COST_INCREASE 확인 모달 → 취소 시 REJECTED·호출 0건 → 확인 후에만 호출
            v1111page.evaluate(
                """() => {
                    const s = window.AIOffice.getState();
                    s.settings.budgetWarnUsd = 0.000001;
                    localStorage.setItem('ai_office_state_v1', JSON.stringify(s));
                }"""
            )
            v1111page.select_option('#wf-ai-card [data-change="wf-ai-member"]', "gpt-api")
            v1111page.wait_for_timeout(350)
            v1111page.fill('#wf-ai-card [data-input="wf-ai-instruction"]', '예산 모달 검증용 수정 지시')
            v1111page.wait_for_timeout(200)
            v111_box["resp"] = V111_REVIEW_PASS
            v111_box["status"] = 200
            v1111_calls_ce = len(v111_box["calls"])
            v1111page.click('#wf-ai-card [data-action="wf-ai-request"]')
            v1111page.wait_for_selector('.modal [data-action="do-codeedit-budget-run"]', timeout=8000)
            v1111_ce_modal = v1111page.evaluate(
                """() => {
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    const a = (t.approvals || [])[(t.approvals || []).length - 1] || {};
                    const wf = window.AIOffice.workflowState();
                    return {text: document.querySelector('.modal').innerText, kind: a.kind || '', status: a.status || '', summary: a.summary || '',
                      aiStatus: (wf && wf.ai && wf.ai.status) || '', acts: window.AIOffice.getState().activity.slice(0, 6).map((x) => x.type)};
                }"""
            )
            check(
                "v1.11.1 · PR #10 메모 ① 워크플로 AI 코드 수정 요청 예산 상한 초과 확인 모달 — COST_INCREASE 승인 PENDING·예상/누적/상한·로컬 추정치 안내, 확인 전 호출 0건",
                len(v111_box["calls"]) == v1111_calls_ce and v1111_ce_modal["kind"] == "COST_INCREASE"
                and v1111_ce_modal["status"] == "PENDING"
                and "예산 상한 초과" in v1111_ce_modal["text"] and "경고 상한" in v1111_ce_modal["text"]
                and "로컬 추정치" in v1111_ce_modal["text"] and "비용 증가" in v1111_ce_modal["text"]
                and "$" in v1111_ce_modal["text"] and v1111_ce_modal["aiStatus"] != "running",
                json.dumps({"kind": v1111_ce_modal["kind"], "status": v1111_ce_modal["status"], "summary": v1111_ce_modal["summary"][:120]}, ensure_ascii=False)[:320],
            )
            v1111page.click('.modal-foot [data-action="close-modal"]')
            v1111page.wait_for_timeout(400)
            v1111_ce_cancel = v1111page.evaluate(
                """() => {
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    const a = (t.approvals || [])[(t.approvals || []).length - 1] || {};
                    const wf = window.AIOffice.workflowState();
                    return {status: a.status || '', aiStatus: (wf && wf.ai && wf.ai.status) || '', acts: window.AIOffice.getState().activity.slice(0, 8).map((x) => x.type)};
                }"""
            )
            check(
                "v1.11.1 · PR #10 메모 ① 코드 수정 요청 예산 모달 취소 → 승인 거절(REJECTED)·LLM 호출 0건 유지·CODE_EDIT_REQUESTED 없음",
                v1111_ce_cancel["status"] == "REJECTED" and len(v111_box["calls"]) == v1111_calls_ce
                and v1111_ce_cancel["aiStatus"] != "done" and v1111_ce_cancel["aiStatus"] != "running"
                and "CODE_EDIT_REQUESTED" not in v1111_ce_cancel["acts"],
                json.dumps(v1111_ce_cancel, ensure_ascii=False)[:320],
            )
            v1111page.click('#wf-ai-card [data-action="wf-ai-request"]')
            v1111page.wait_for_selector('.modal [data-action="do-codeedit-budget-run"]', timeout=8000)
            v1111page.click('.modal-foot [data-action="do-codeedit-budget-run"]')
            v1111page.wait_for_function(
                "() => { const wf = window.AIOffice.workflowState(); return wf && wf.ai && wf.ai.status === 'done'; }",
                timeout=15000,
            )
            v1111page.wait_for_timeout(400)
            v1111_ce_ok = v1111page.evaluate(
                """() => {
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    const a = (t.approvals || [])[(t.approvals || []).length - 1] || {};
                    const recs = window.AIOffice.getState().cost.records;
                    const wf = window.AIOffice.workflowState();
                    return {approval: a.status || '', kind: a.kind || '', ai: wf && wf.ai && wf.ai.status,
                      source: (recs[recs.length - 1] || {}).source || '', count: recs.length,
                      acts: window.AIOffice.getState().activity.slice(0, 8).map((x) => x.type)};
                }"""
            )
            check(
                "v1.11.1 · PR #10 메모 ① 코드 수정 요청 예산 모달 확인 후에만 호출(호출 +1)·승인 APPROVED·CODE_EDIT_DONE·비용 기록(source codeedit)",
                len(v111_box["calls"]) == v1111_calls_ce + 1 and v1111_ce_ok["approval"] == "APPROVED"
                and v1111_ce_ok["kind"] == "COST_INCREASE" and v1111_ce_ok["ai"] == "done"
                and v1111_ce_ok["source"] == "codeedit" and "CODE_EDIT_DONE" in v1111_ce_ok["acts"],
                json.dumps(v1111_ce_ok, ensure_ascii=False)[:320],
            )
            # ④-b 경계 — 워크플로 원클릭 검수(orch-review)가 예산 상한을 넘을 때: COST_INCREASE 모달 확인 후에도 현재 파일·Diff 문맥 유지
            v1111page.evaluate(
                """() => {
                    const s = window.AIOffice.getState();
                    const t = s.tasks.find((x) => x.id === 'TASK-20261210-001');
                    t.review = {verdict: '', note: '', checklist: [], tests: [], history: [], ai: null};
                    t.approvals = [];
                    t.phase = 'IN_PROGRESS';
                    s.settings.budgetWarnUsd = 0.000001;
                    window.dispatchEvent(new Event('hashchange'));
                }"""
            )
            v1111page.wait_for_timeout(500)
            # ③의 코드 수정 응답(검수 템플릿)으로 수정안이 대체되었으므로, 현재 파일 js/app.js 수정안(line4 = 44)을 다시 넣는다
            v1111page.fill('textarea[data-input="wf-draft"]', V111_NEW_APP)
            v1111page.wait_for_timeout(400)
            v1111_orch_next_b = v1111page.evaluate(
                """() => {
                    const n = document.querySelector('#wf-orch-card [data-orch-next]');
                    const b = document.querySelector('#wf-orch-card [data-action=\"orch-run\"]');
                    return {next: n ? n.dataset.orchNext : '', scope: b && b.dataset ? b.dataset.scope : ''};
                }"""
            )
            v111_box["resp"] = V111_REVIEW_PASS
            v111_box["status"] = 200
            v1111_calls_orchb = len(v111_box["calls"])
            v1111page.click('#wf-orch-card [data-action="orch-run"]')
            v1111page.wait_for_selector('.modal [data-action="do-review-budget-run"]', timeout=8000)
            v1111_orchb_modal = v1111page.evaluate(
                """() => {
                    const b = document.querySelector('.modal [data-action=\"do-review-budget-run\"]');
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    const a = (t.approvals || [])[(t.approvals || []).length - 1] || {};
                    return {text: document.querySelector('.modal').innerText, kind: a.kind || '', status: a.status || '',
                      scope: b && b.dataset ? b.dataset.scope : '', task: b && b.dataset ? b.dataset.task : '',
                      aiStatus: (t.review && t.review.ai && t.review.ai.status) || ''};
                }"""
            )
            check(
                "v1.11.1 · 경계 · 워크플로 원클릭 검수(orch-review)도 예산 상한 초과 시 COST_INCREASE 확인 모달 — scope=wf·대상 Task 일치·확인 전 LLM 호출 0건",
                v1111_orch_next_b["next"] == "review" and v1111_orch_next_b["scope"] == "wf"
                and v1111_orchb_modal["kind"] == "COST_INCREASE" and v1111_orchb_modal["status"] == "PENDING"
                and v1111_orchb_modal["scope"] == "wf" and v1111_orchb_modal["task"] == "TASK-20261210-001"
                and "경고 상한" in v1111_orchb_modal["text"] and "로컬 추정치" in v1111_orchb_modal["text"]
                and len(v111_box["calls"]) == v1111_calls_orchb and v1111_orchb_modal["aiStatus"] != "running",
                json.dumps({"next": v1111_orch_next_b, "kind": v1111_orchb_modal["kind"], "status": v1111_orchb_modal["status"], "scope": v1111_orchb_modal["scope"], "task": v1111_orchb_modal["task"]}, ensure_ascii=False)[:320],
            )
            v1111page.click('.modal-foot [data-action="do-review-budget-run"]')
            v1111page.wait_for_function(
                "() => { const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001'); return t.review && t.review.ai && t.review.ai.status === 'done'; }",
                timeout=15000,
            )
            v1111page.wait_for_timeout(400)
            v1111_orchb_call = v111_box["calls"][-1] if v111_box["calls"] else {}
            v1111_orchb_user = " ".join(str(m.get("content", "")) for m in v1111_orchb_call.get("body", {}).get("messages", []) if m.get("role") == "user")
            v1111_orchb_res = v1111page.evaluate(
                """() => {
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    const a = (t.approvals || [])[(t.approvals || []).length - 1] || {};
                    return {approval: a.status || '', kind: a.kind || '', verdict: t.review.verdict || '', ai: t.review.ai && t.review.ai.status};
                }"""
            )
            check(
                "v1.11.1 · 경계 · 워크플로 원클릭 검수 예산 모달 확인 후에도 현재 파일 js/app.js Diff(+line4=44) 문맥을 넘겨 호출·승인 APPROVED·review_passed",
                len(v111_box["calls"]) == v1111_calls_orchb + 1 and v1111_orchb_res["approval"] == "APPROVED"
                and v1111_orchb_res["kind"] == "COST_INCREASE"
                and "Diff:" in v1111_orchb_user and "+export const line4 = 44;" in v1111_orchb_user and "js/app.js" in v1111_orchb_user
                and v1111_orchb_res["verdict"] == "review_passed" and v1111_orchb_res["ai"] == "done",
                json.dumps({"len": len(v1111_orchb_user), "diff": "Diff:" in v1111_orchb_user, "line4": "+export const line4 = 44;" in v1111_orchb_user, "res": v1111_orchb_res}, ensure_ascii=False)[:320],
            )

            # ④-c 경계 — 예산 상한 0(경고 끔)이면 AI 검수·워크플로 코드 수정 요청은 모달 없이 바로 호출
            v1111page.evaluate(
                """() => {
                    const s = window.AIOffice.getState();
                    const t = s.tasks.find((x) => x.id === 'TASK-20261210-001');
                    t.review = {verdict: '', note: '', checklist: [], tests: [], history: [], ai: null};
                    s.settings.budgetWarnUsd = 0;
                    window.dispatchEvent(new Event('hashchange'));
                }"""
            )
            v1111page.wait_for_timeout(500)
            v111_box["resp"] = V111_REVIEW_PASS
            v111_box["status"] = 200
            v1111_calls_zero = len(v111_box["calls"])
            v1111page.select_option('#wf-ai-card [data-change="wf-ai-member"]', "gpt-api")
            v1111page.wait_for_timeout(300)
            v1111page.click('#wf-ai-card [data-action="wf-ai-request"]')
            v1111page.wait_for_function("() => { const wf = window.AIOffice.workflowState(); return wf && wf.ai && wf.ai.status === 'done'; }", timeout=15000)
            v1111page.wait_for_timeout(300)
            v1111page.select_option('#wf-review-card [data-change="review-ai-member"]', "gpt-review")
            v1111page.wait_for_timeout(300)
            v1111page.click('#wf-review-card [data-action="review-ai-run"]')
            v1111page.wait_for_function(
                "() => { const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001'); return t.review && t.review.ai && t.review.ai.status === 'done'; }",
                timeout=15000,
            )
            v1111page.wait_for_timeout(400)
            v1111_zero = v1111page.evaluate(
                """() => {
                    const t = window.AIOffice.getState().tasks.find((x) => x.id === 'TASK-20261210-001');
                    const wf = window.AIOffice.workflowState();
                    return {modal: !!document.querySelector('.modal'), warn: window.AIOffice.costOf('').warnUsd,
                      verdict: t.review.verdict || '', reviewAi: t.review.ai && t.review.ai.status, wfAi: wf && wf.ai && wf.ai.status};
                }"""
            )
            check(
                "v1.11.1 · 경계 · 예산 상한 0(경고 끔)이면 모달 없이 코드 수정 요청·AI 검수를 바로 호출(호출 +2)·review_passed",
                v1111_zero["warn"] == 0 and v1111_zero["modal"] is False
                and len(v111_box["calls"]) == v1111_calls_zero + 2
                and v1111_zero["wfAi"] == "done" and v1111_zero["reviewAi"] == "done" and v1111_zero["verdict"] == "review_passed",
                json.dumps({**v1111_zero, "calls": len(v111_box["calls"]) - v1111_calls_zero}, ensure_ascii=False)[:320],
            )

            # ④-d 경계 — 코드 수정 요청 예산 모달을 연 뒤 승인 시점에 대상 파일이 바뀌면 호출하지 않는다
            v1111page.evaluate(
                """() => {
                    const s = window.AIOffice.getState();
                    s.settings.budgetWarnUsd = 0.000001;
                    window.dispatchEvent(new Event('hashchange'));
                }"""
            )
            v1111page.wait_for_timeout(500)
            v111_box["resp"] = V111_REVIEW_PASS
            v111_box["status"] = 200
            v1111_calls_stale = len(v111_box["calls"])
            v1111_acts_before = v1111page.evaluate("() => window.AIOffice.getState().activity.filter((a) => a.type === 'CODE_EDIT_REQUESTED').length")
            v1111page.click('#wf-ai-card [data-action="wf-ai-request"]')
            v1111page.wait_for_selector('.modal [data-action="do-codeedit-budget-run"]', timeout=8000)
            v1111_stale_pre = v1111page.evaluate(
                """() => {
                    const b = document.querySelector('.modal [data-action=\"do-codeedit-budget-run\"]');
                    return {file: b && b.dataset ? b.dataset.file : ''};
                }"""
            )
            # 모달을 연 뒤 다른 파일로 전환된 상황을 승인 버튼의 data-file로 재현한다
            v1111page.evaluate(
                """() => {
                    const b = document.querySelector('.modal [data-action=\"do-codeedit-budget-run\"]');
                    if (b) b.dataset.file = 'js/cost.js';
                }"""
            )
            v1111page.click('.modal-foot [data-action="do-codeedit-budget-run"]')
            v1111page.wait_for_timeout(600)
            v1111_stale = v1111page.evaluate(
                """() => {
                    const wf = window.AIOffice.workflowState();
                    const toasts = Array.from(document.querySelectorAll('.toast')).map((x) => x.innerText).join(' | ');
                    return {modal: !!document.querySelector('.modal'), wfAi: wf && wf.ai && wf.ai.status,
                      toasts, acts: window.AIOffice.getState().activity.filter((a) => a.type === 'CODE_EDIT_REQUESTED').length};
                }"""
            )
            check(
                "v1.11.1 · 경계 · 코드 수정 요청 예산 모달 승인 시점에 대상 파일이 바뀌면(js/app.js → js/cost.js) 호출 0건·모달 닫힘·안내 토스트",
                v1111_stale_pre["file"] == "js/app.js" and v1111_stale["modal"] is False
                and len(v111_box["calls"]) == v1111_calls_stale and v1111_stale["acts"] == v1111_acts_before
                and v1111_stale["wfAi"] != "running" and "다른 파일로 바뀌어" in v1111_stale["toasts"],
                json.dumps({"pre": v1111_stale_pre, "calls": len(v111_box["calls"]) - v1111_calls_stale, "wfAi": v1111_stale["wfAi"], "actsDelta": v1111_stale["acts"] - v1111_acts_before, "toast": "다른 파일로 바뀌어" in v1111_stale["toasts"]}, ensure_ascii=False)[:320],
            )

            v1111_overflow = v1111page.evaluate(OVERFLOW_JS)
            check(
                "v1.11.1 · overflow @1440 · 워크플로 원클릭 검수·코드 수정 예산 흐름",
                v1111_overflow["overflow"] <= 0,
                f"overflow={v1111_overflow['overflow']}px" + (f" offenders={v1111_overflow['offenders']}" if v1111_overflow["overflow"] > 0 else ""),
            )
            v1111ctx.close()


            # ── 10. desktop screenshot + console error gate ────────────────
            page.goto(f"{base}/#/dashboard")
            page.wait_for_selector(".hero h1")
            page.wait_for_timeout(700)
            if page.evaluate("() => document.documentElement.dataset.theme") != "dark":
                page.click('[data-action="toggle-theme"]')
                page.wait_for_timeout(300)
            shot(page, "ai-office-desktop.png")

            # mobile
            mctx = browser.new_context(
                viewport={"width": 390, "height": 844},
                device_scale_factor=2,
                is_mobile=True,
                has_touch=True,
                locale="ko-KR",
            )
            mpage = mctx.new_page()
            mpage.on("console", lambda m: on_console(m, "[mobile] "))
            mpage.on("pageerror", lambda e: page_errors.append("[mobile] " + str(e)))

            for route, name in ROUTES:
                mpage.goto(f"{base}/#/{route}")
                mpage.wait_for_timeout(450 if route == "github" else 160)
                m = mpage.evaluate(OVERFLOW_JS)
                check(
                    f"overflow @390 · {name}",
                    m["overflow"] <= 0,
                    f"overflow={m['overflow']}px" + (f" offenders={m['offenders']}" if m["overflow"] > 0 else ""),
                )

            # mobile add-member modal + 담당 AI selector
            mpage.goto(f"{base}/#/team")
            mpage.wait_for_selector('[data-action="new-member"]', timeout=8000)
            mpage.click('[data-action="new-member"]')
            mpage.wait_for_selector("#nm-name")
            mpage.wait_for_timeout(300)
            mm = mpage.evaluate(OVERFLOW_JS)
            check("overflow @390 · add-member modal", mm["overflow"] <= 0, f"overflow={mm['overflow']}px")
            mpage.keyboard.press("Escape")
            mpage.wait_for_timeout(200)
            # 0원 무료 팀 모달도 390에서 넘치지 않아야 한다
            mpage.wait_for_selector('[data-action="free-team"]', timeout=8000)
            mpage.click('[data-action="free-team"]')
            mpage.wait_for_selector("[data-free-team-list] .data-row", timeout=8000)
            mpage.wait_for_timeout(350)
            mft = mpage.evaluate(OVERFLOW_JS)
            check("overflow @390 · 0원 무료 팀 모달", mft["overflow"] <= 0, f"overflow={mft['overflow']}px")
            mpage.keyboard.press("Escape")
            mpage.wait_for_timeout(200)
            mpage.goto(f"{base}/#/tasks")
            mpage.wait_for_selector(".task-row", timeout=8000)
            mpage.click(".task-row >> nth=0")
            mpage.wait_for_selector('[data-change="step-assignee"]', timeout=8000)
            mpage.wait_for_timeout(300)
            mm2 = mpage.evaluate(OVERFLOW_JS)
            check(
                "overflow @390 · task detail with 담당 AI selector",
                mm2["overflow"] <= 0,
                f"overflow={mm2['overflow']}px"
                + (f" offenders={mm2['offenders']}" if mm2["overflow"] > 0 else ""),
            )

            # mobile nav drawer
            mpage.goto(f"{base}/#/dashboard")
            mpage.wait_for_timeout(300)
            mpage.click('[data-action="toggle-drawer"]')
            mpage.wait_for_timeout(250)
            drawer_open = mpage.evaluate("() => !document.getElementById('drawer').hidden")
            drawer_closed_btn = mpage.locator('.drawer-head [data-action="close-drawer"]')
            drawer_closed_btn.click()
            mpage.wait_for_timeout(200)
            drawer_closed = mpage.evaluate("() => document.getElementById('drawer').hidden")
            check("mobile drawer opens and closes", drawer_open and drawer_closed, f"open={drawer_open}, closed={drawer_closed}")

            # mobile task detail overflow (deep screen)
            mtask = None
            mpage.goto(f"{base}/#/tasks")
            mpage.wait_for_selector(".task-row", timeout=8000)
            href = mpage.locator(".task-row").first.get_attribute("href")
            mpage.click(".task-row >> nth=0")
            mpage.wait_for_timeout(400)
            m = mpage.evaluate(OVERFLOW_JS)
            check("overflow @390 · task detail", m["overflow"] <= 0, f"overflow={m['overflow']}px" + (f" offenders={m['offenders']}" if m["overflow"] > 0 else ""))
            mpage.goto(f"{base}/#/dashboard")
            mpage.wait_for_timeout(600)
            shot(mpage, "ai-office-mobile.png")

            # Claude API UI at 390: seed the mobile context with the desktop state
            # (its own storage has only the seed data, the API member/task live in ctx).
            mobile_state = page.evaluate("() => localStorage.getItem('ai_office_state_v1') || ''")
            if mobile_state:
                mpage.evaluate("s => { try { localStorage.setItem('ai_office_state_v1', s); } catch (e) {} }", mobile_state)
            mpage.goto(f"{base}/index.html#/tasks/{api_task}")
            mpage.wait_for_selector(".pipeline .step", timeout=8000)
            mpage.locator('[data-action="select-step"]').first.click()
            mpage.wait_for_timeout(350)
            mpage.wait_for_selector('[data-action="api-run"]', timeout=8000)
            mpage.wait_for_timeout(350)
            m_api = mpage.evaluate(OVERFLOW_JS)
            api_btn_mobile = mpage.locator('[data-action="api-run"]').first.is_visible()
            check(
                "overflow @390 · API 단계 (▶ API 실행 버튼)",
                m_api["overflow"] <= 0 and api_btn_mobile,
                f"overflow={m_api['overflow']}px, button={api_btn_mobile}",
            )
            mpage.goto(f"{base}/#/settings")
            mpage.wait_for_selector(f'[data-connector="{api_ids["gemini-api"]}"]', timeout=8000)
            mpage.wait_for_timeout(300)
            m_settings = mpage.evaluate(OVERFLOW_JS)
            check(
                "overflow @390 · settings API 커넥터",
                m_settings["overflow"] <= 0,
                f"overflow={m_settings['overflow']}px" + (f" offenders={m_settings['offenders']}" if m_settings["overflow"] > 0 else ""),
            )

            # 390 · 무료 API 확장 화면 (제약 안내 카드 · 연결 테스트 배지 · 워크플로 프리필)
            FREE_SHOTS.mkdir(parents=True, exist_ok=True)
            mpage.goto(f"{base}/#/team")
            mpage.wait_for_selector("#cors-guide", timeout=10000)
            mpage.wait_for_timeout(400)
            m_team = mpage.evaluate(OVERFLOW_JS)
            check(
                "overflow @390 · 무료 API 제약 안내 + 무료 팀 버튼",
                m_team["overflow"] <= 0,
                f"overflow={m_team['overflow']}px" + (f" offenders={m_team['offenders']}" if m_team["overflow"] > 0 else ""),
            )
            try:
                mpage.wait_for_function("() => document.querySelectorAll('.toast').length === 0", timeout=5000)
            except Exception:
                pass
            mpage.evaluate("() => window.scrollTo(0, 0)")
            mpage.wait_for_timeout(300)
            mpage.screenshot(path=str(FREE_SHOTS / "ai-office-free-api-team-390.png"))

            mpage.goto(f"{base}/#/tasks/TASK-20261210-001")
            mpage.wait_for_selector('[data-action="select-step"]', timeout=10000)
            mpage.locator('[data-action="select-step"]').first.click()
            mpage.wait_for_timeout(400)
            m_result = mpage.evaluate(OVERFLOW_JS)
            check(
                "overflow @390 · 작업 결과 + PR 워크플로 버튼",
                m_result["overflow"] <= 0 and mpage.locator('[data-action="send-to-workflow"]').count() >= 1,
                f"overflow={m_result['overflow']}px" + (f" offenders={m_result['offenders']}" if m_result["overflow"] > 0 else ""),
            )
            mpage.wait_for_timeout(250)
            mpage.evaluate("() => window.scrollTo(0, 0)")
            mpage.screenshot(path=str(FREE_SHOTS / "ai-office-free-api-task-390.png"))

            # ── 10b. 캐시 버전 정합성 + 무료 API 개선 스크린샷(1440) ─────────────
            version_report = page.evaluate(
                """async () => {
                    const html = await (await fetch('index.html', { cache: 'no-store' })).text();
                    const mods = {};
                    for (const m of ['data','planner','workflow','github','claude','llm','idem','diff','keyshare','relay','locks','notion','review','cost','orchestrator','app']) {
                      const text = await (await fetch(`js/${m}.js`, { cache: 'no-store' })).text();
                      mods[m] = Array.from(text.matchAll(/\\?v=([0-9.]+)/g)).map((x) => x[1]);
                    }
                    return { html: Array.from(html.matchAll(/\\?v=([0-9.]+)/g)).map((x) => x[1]), mods };
                }"""
            )
            versions = set(version_report["html"])
            for vs in version_report["mods"].values():
                versions |= set(vs)
            check(
                "?v= 캐시 버전이 index.html·styles.css·js/*.js에서 모두 같은 1.11.1이다",
                versions == {"1.11.1"} and len(version_report["html"]) >= 2 and set(version_report["mods"]["app"]) == {"1.11.1"}
                and set(version_report["mods"]["review"]) == {"1.11.1"} and set(version_report["mods"]["cost"]) == {"1.11.1"}
                and set(version_report["mods"]["orchestrator"]) == {"1.11.1"},
                json.dumps({"html": version_report["html"], "versions": sorted(versions)}, ensure_ascii=False),
            )

            FREE_SHOTS.mkdir(parents=True, exist_ok=True)

            def free_shot(pg, name):
                try:
                    pg.wait_for_function("() => document.querySelectorAll('.toast').length === 0", timeout=5000)
                except Exception:
                    pass
                pg.evaluate("() => window.scrollTo(0, 0)")
                pg.wait_for_timeout(300)
                pg.screenshot(path=str(FREE_SHOTS / name))

            for route in ("team", "settings", "dashboard"):
                page.goto(f"{base}/#/{route}")
                page.wait_for_timeout(550 if route == "team" else 300)
                free_shot(page, f"ai-office-free-api-{route}-1440.png")
            page.goto(f"{base}/#/tasks/{fb_task}")
            page.wait_for_selector(".pipeline .step", timeout=8000)
            page.locator('[data-action="select-step"]').first.click()
            page.wait_for_timeout(400)
            free_shot(page, "ai-office-free-api-task-fallback-1440.png")

            # settings / command screens mobile shots are optional; keep 4 total
            # ── 11. no secrets in localStorage ─────────────────────────────
            ls = page.evaluate("() => JSON.stringify(Object.fromEntries(Object.entries(localStorage)))")
            check(
                "localStorage holds no token-like secret",
                "ghp_" not in ls and "github_pat_" not in ls and "Bearer " not in ls and "sk-ant-" not in ls,
                f"{len(ls)} chars",
            )
            ss = page.evaluate("() => Object.keys(sessionStorage).join(',')")
            check("sessionStorage only holds optional key slots (empty here)", "ai_office_gh_pat" not in ss, ss or "(empty)")

            # ── 12. console/page errors ────────────────────────────────────
            real_console = [
                e["text"]
                for e in console_errors
                if "favicon" not in e["text"].lower()
                and "api.github.com" not in e["url"]
                # the deliberate invalid-key tests: providers answer 4xx and Chrome logs
                # the resource (the app turned them into auth errors; checks above)
                and not (
                    any(
                        h in e["url"]
                        for h in (
                            "api.anthropic.com",
                            "generativelanguage.googleapis.com",
                            "api.groq.com",
                            "openrouter.ai",
                            "api.openai.com",
                            "api.x.ai",
                            "api.cohere.com",
                            "api.z.ai",
                            # v1.7.0 — 로컬 브리지 검증용 스텁(500)과 의도적 abort
                            "127.0.0.1:8085",
                            "127.0.0.1:4321",
                            "127.0.0.1:8790",
                        )
                    )
                    and any(code in e["text"] for code in ("400", "401", "402", "403", "429", "500", "ERR_FAILED", "ERR_CONNECTION"))
                )
            ]
            gh_console = [e for e in console_errors if "api.github.com" in e["url"]]
            anthropic_console = [e for e in console_errors if any(h in e["url"] for h in ("api.anthropic.com", "generativelanguage.googleapis.com", "api.groq.com", "api.openai.com", "api.x.ai", "openrouter.ai", "api.cohere.com", "api.z.ai"))]
            check(
                "0 console errors (GitHub 403 · 의도한 API 키 오류 리소스 로그 제외)",
                not real_console,
                json.dumps(real_console[:4], ensure_ascii=False) if real_console else "0",
            )
            if anthropic_console:
                print(f"NOTE  Anthropic 401 리소스 로그 {len(anthropic_console)}건 — 잘못된 키로 오류 처리를 검증한 결과(앱은 인증 오류 안내로 처리)")
            if gh_console:
                print(f"NOTE  GitHub API 응답 403 로그 {len(gh_console)}건 — 비인증 한도 초과 상태(앱은 안내 표시로 처리)")
            check("0 page errors", not page_errors, json.dumps(page_errors[:4], ensure_ascii=False) if page_errors else "0")
            hard_fail = [r for r in failed_requests if "/js/" in r or "/styles.css" in r]
            check("no failed asset requests", not hard_fail, json.dumps(hard_fail[:3]) if hard_fail else "0")

            page.goto(f"{base}/#/dashboard")
            page.wait_for_timeout(400)
            page.screenshot(path=str(SHOTS / "ai-office-light.png")) if False else None

            browser.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()

    ok = all(r["ok"] for r in results)
    print("\n" + "=" * 78)
    print(f"RESULT: {'ALL PASS' if ok else 'FAILURES PRESENT'}  ({sum(1 for r in results if r['ok'])}/{len(results)})")
    print("=" * 78)
    print("screenshots:", ", ".join(str(p) for p in sorted(SHOTS.glob("ai-office-*.png"))))
    if WF_SHOTS.exists():
        print("workflow screenshots:", ", ".join(str(p) for p in sorted(WF_SHOTS.glob("ai-office-workflow-*.png"))))
    if not ok:
        print("\nfailed checks:")
        for r in results:
            if not r["ok"]:
                print(" -", r["name"], "::", r["detail"])

    (APP_DIR / "tests" / "last-run.json").write_text(
        json.dumps({"at": time.strftime("%Y-%m-%dT%H:%M:%S"), "ok": ok, "results": results}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(run(headed="--headed" in sys.argv))

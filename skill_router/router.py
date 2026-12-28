#!/usr/bin/env python3
"""Skill Router (1.1.0) — diff·프로젝트 구조·위험도·중복·토큰 예산으로 검수 스킬을 고른다.

설계 원칙
- Python 표준 라이브러리만 사용한다(외부 패키지 0). Termux/Windows/Linux 어디서나 돈다.
- 결정론적이다: 같은 프로젝트 스냅샷·diff·레지스트리/스코어링 버전·예산이면 같은 결과 JSON.
- 시크릿(.env 값·토큰 헤더·키)은 분석·로그 전에 [REDACTED]로 마스킹한다.
- 기존 저장소 파일은 건드리지 않는다. 이 디렉터리(skill_router/)만 읽고 쓴다.

v1.1.0 변경점
- diff 입력 크기 상한(MAX_DIFF_BYTES=2MB) 초과 시 안전 절단 + `truncated: true`.
- `--git-diff REV`에서 '-'로 시작하는 REV 거부(옵션 주입 차단) + git 호출 timeout 15초.
- 시크릿 마스킹을 subn 1회 스캔으로 줄이고 has_secret_signal의 중복 redact 제거.
- 특징 탐지: 추가(+) 코드 라인 + 추가가 없는 순수 삭제(-) 코드 라인, 주석·리소스 문자열 제외,
  문서는 검증 신호만, 정규식 사전 컴파일 + 존재 여부(search) 판정으로 오탐·시간 감소.
  추가(+) 라인이 있는 파일에서도 삭제(-) 라인의 위험 특징(RISK_FEATURES — SECURITY·AUTH 등)은
  항상 함께 판정한다(인증·암호화 코드 삭제 회귀 방지).
- `--git-diff`는 Popen으로 stdout을 MAX_DIFF_BYTES+1 바이트까지만 읽고, 넘으면 프로세스를
  종료한다(거대 diff OOM 방지).
- `--log-jsonl`/`--log-file` 쓰기 실패(OSError)는 traceback 대신 `오류:` 메시지와 exit 2.
- 누적 JSONL decision log 요약: `--metrics <log.jsonl>`, append 기록 `--log-jsonl`.

사용 예
    python3 skill_router/router.py --repo . --diff-file change.diff
    python3 skill_router/router.py --repo . --budget 4000 --log-file /tmp/decision.json
    python3 skill_router/router.py --repo . --git-diff origin/main --json
    python3 skill_router/router.py --metrics /tmp/decisions.jsonl --json
"""

import argparse
import fnmatch
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import threading
from pathlib import Path

ROUTER_VERSION = "1.1.0"
SKILL_REGISTRY_VERSION = "1.0.0"
SCORING_CONFIG_VERSION = "1.0.0"
RISK_POLICY_VERSION = "1.0.0"
OVERLAP_POLICY_VERSION = "1.0.0"
TOKEN_POLICY_VERSION = "1.0.0"
# v1.1.0: 분석 입력 크기 상한(기본 2MB)과 git 호출 제한 시간.
MAX_DIFF_BYTES = 2 * 1024 * 1024
GIT_DIFF_TIMEOUT_S = 15

DEFAULT_BUDGET = 8000
ROUTER_OVERHEAD_TOKENS = 400
MAX_SCAN_FILES = 4000
MAX_SCAN_DEPTH = 8
SKIP_DIRS = {
    ".git", ".hg", ".svn", "node_modules", "__pycache__", ".venv", "venv", "build",
    "dist", "out", ".gradle", ".idea", ".pytest_cache", ".mypy_cache", "tool-results",
}

# 스코어링 설정(버전 1.0.0). 가중치 합: Diff 0~50, Path 0~25, Map 0~15, Risk 0~15, Ext 0~5.
SCORING_CONFIG = {
    "diff_feature_max": 50,
    "diff_feature_unit": 5,
    "path_max": 25,
    "path_global_weight": 0.24,
    "path_glob_weight": 0.9,
    "project_map_max": 15,
    "project_map_type_fallback": 9,
    "risk_max": 15,
    "extension_max": 5,
    "overlap_penalty": -30,
    "confidence_divisor": 100.0,
    "primary_threshold": 60,
    "secondary_threshold": 45,
    "additional_threshold": 70,
    "low_confidence": 0.55,
}

# 특징 가중치. DiffFeatureScore = min(50, 5 × 매칭 특징 가중치 합).
FEATURE_WEIGHTS = {
    "UI": 10, "STATE": 8, "NETWORK": 10, "WEBVIEW": 8, "FILE_IO": 7, "DATABASE": 7,
    "CONCURRENCY": 9, "COROUTINE": 6, "FLOW": 6, "LIFECYCLE": 6, "SECURITY": 10,
    "AUTH": 9, "PARSER": 6, "DOWNLOAD": 9, "CACHE": 5, "BUILD": 5, "CI": 5,
    "TEST": 6, "DOCUMENTATION": 6, "CONFIG": 3, "DEPENDENCY": 6, "API": 8,
    "RESOURCE": 4,
}

FEATURE_ORDER = sorted(FEATURE_WEIGHTS, key=lambda f: (-FEATURE_WEIGHTS[f], f))

# 콘텐츠에서 특징을 찾는 패턴. 한 특징이라도 걸리면 detected feature.
FEATURE_PATTERNS = [
    ("SECURITY", r"(?i)\b(secret|passw(?:or)?d|api[_-]?key|private[_-]?key|credential|authorization|cipher|encrypt|decrypt|keystore)\b"),
    ("AUTH", r"(?i)\b(oauth|jwt|bearer|login|sign[_-]?in|logout|refresh[_-]?token|session|authenticate|auth[_-]?token)\b"),
    ("WEBVIEW", r"(?i)\b(webview|loadurl|webchromeclient|wkwebview|jsinterface)\b"),
    ("NETWORK", r"(?i)\b(okhttp|retrofit|httpurlconnection|websocket|socket|fetch|axios|requests\.|urllib|httpx|retry|timeout)\b"),
    ("DATABASE", r"(?i)\b(room|@entity|@dao|sqlite3?|select\s|insert\s+into|cursor|database|migration)\b"),
    ("CONCURRENCY", r"(?i)\b(thread\s*\(|executor|synchronized|mutex|semaphore|atomic|threading|concurrent\.futures|asyncio\.gather|parallel)\b"),
    ("COROUTINE", r"(?i)(suspend\s+fun|coroutinescope|withcontext|dispatchers\.|\blaunch\s*[({]|async\s*[({])"),
    ("FLOW", r"(?i)(\bflow\s*<|\bflow\s*\{|stateflow|sharedflow|channelflow|\.collect\s*[({])"),
    ("LIFECYCLE", r"(?i)\b(oncreate|ondestroy|onstop|onresume|onpause|oncleared|lifecycle|repeatonlifecycle)\b"),
    ("STATE", r"(?i)(mutablestate|viewmodel|viewmodelscope|\buistate\b|reducer|\bstate\s*=|@published|observable)"),
    ("UI", r"(?i)(@composable|setcontentview|findviewbyid|modifier\.|r\.layout|fragment|\bactivity\b|\bview\b|<div|<span|class=|@media|\bflex\b|\bgrid\b|stylesheet|render\s*\()"),
    ("FILE_IO", r"(?i)\b(file\s*\(|bufferedreader|fileinputstream|fileoutputstream|open\s*\(|path\s*\(|files\.|write_text|read_text|fopen|readfile|writefile)\b"),
    ("PARSER", r"(?i)\b(pars(?:e|er)|jsonobject|gson|moshi|json\.loads|json\.parse|jsondecode|pattern\.compile|regex|beautifulsoup|domparser)\b"),
    ("DOWNLOAD", r"(?i)\b(download|downloadmanager|resume|chunk|range\s+header|enqueue|inputstream)\b"),
    ("CACHE", r"(?i)\b(cache|lru|ttl|etag|memcache)\b"),
    ("API", r"(?i)(@get\b|@post\b|@query\b|@path\b|endpoint|/api/|router\.(?:get|post)|app\.(?:get|post)|apirouter|apiurl|api_url)"),
    ("BUILD", r"(?i)(compilesdk|minsdk|targetsdk|proguard|dependencies\s*\{|implementation\s*\(|plugins\s*\{|build\.gradle|assemble|bundlerelease)"),
    ("CI", r"(?i)(runs-on|actions/checkout|workflow_dispatch|on:\s*(?:push|pull_request)|npm ci|gradlew|\.github/workflows)"),
    ("TEST", r"(?i)(@test\b|assert(?:equals?|true|false|raises|in)\b|unittest|pytest|def test_|describe\s*\(|\bit\s*\(|expect\s*\()"),
    ("DEPENDENCY", r"(?i)(requires\s|dependencies\"?\s*[:=]|implementation\s*\(|api\s*\(|compile\s*\(|version\s*=|\"dependencies\"|requirements\.txt|package-lock)"),
]

# 경로/확장자에서 바로 붙는 특징(문서 전용·리소스 전용 판정에 필요).
PATH_FEATURE_RULES = [
    (r"(?i)(^|/)docs?/", ["DOCUMENTATION"]),
    (r"(?i)\.(md|mdx|txt|rst)$", ["DOCUMENTATION"]),
    (r"(?i)(^|/)readme", ["DOCUMENTATION"]),
    (r"(?i)(^|/)\.github/workflows/", ["CI", "CONFIG"]),
    (r"(?i)(^|/)(tests?|androidtest|spec)/", ["TEST"]),
    (r"(?i)\.(ya?ml|toml|ini|env|properties|json)$", ["CONFIG"]),
    (r"(?i)(\.gradle|\.kts)$", ["BUILD", "DEPENDENCY"]),
    (r"(?i)(^|/)(package\.json|requirements\.txt|pyproject\.toml)$", ["BUILD", "DEPENDENCY"]),
    (r"(?i)(^|/)androidmanifest\.xml$", ["CONFIG", "BUILD"]),
    (r"(?i)(^|/)res/(layout|menu|navigation)/", ["UI", "RESOURCE"]),
    (r"(?i)(^|/)(res|assets)/", ["RESOURCE"]),
]

DOC_EXTENSIONS = {".md", ".mdx", ".txt", ".rst", ".adoc"}
RESOURCE_DIRS = ("res/", "assets/", "drawable/", "mipmap/", "values/", "raw/")

# v1.1.0: 정규식을 모듈 로드 때 한 번만 컴파일한다(루프마다 re.compile 캐시 조회 제거).
_FEATURE_PATTERNS_COMPILED = [(feature, re.compile(pattern)) for feature, pattern in FEATURE_PATTERNS]
_PATH_FEATURE_RULES_COMPILED = [(re.compile(pattern), features) for pattern, features in PATH_FEATURE_RULES]

# v1.1.0: 문서 파일 내용에서는 '검증 명령'성 신호만 특징으로 인정한다.
# 산문·코드 예시에 나오는 OkHttp·Retry·password 같은 단어가 NETWORK/SECURITY 오탐을 만들지 않게 한다.
DOC_CONTENT_FEATURES = frozenset({"TEST", "CI", "BUILD"})

# v1.1.0: 주석 문법별 확장자 분류(주석 라인 제외용).
_C_LIKE_EXTS = {".kt", ".kts", ".java", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".go",
                ".rs", ".swift", ".c", ".h", ".cc", ".cpp", ".hpp", ".cs", ".scala", ".dart",
                ".css", ".scss", ".less", ".gradle", ".proto", ".groovy"}
_HASH_COMMENT_EXTS = {".py", ".pyw", ".sh", ".bash", ".zsh", ".rb", ".yml", ".yaml", ".toml",
                      ".ini", ".cfg", ".conf", ".properties", ".env", ".mk", ".cmake", ".pl", ".r"}
_SQL_EXTS = {".sql"}
_HTML_COMMENT_EXTS = {".html", ".htm", ".xml", ".svg", ".vue"}
_XML_TEXT_RE = re.compile(r">[^<>]*<")
_XML_DOUBLE_ATTR_RE = re.compile(r'="[^"]*"')
_XML_SINGLE_ATTR_RE = re.compile(r"='[^']*'")
_XML_COMMENT_RE = re.compile(r"<!--.*?-->")


def _is_doc_path(path):
    low = path.replace("\\", "/").lower()
    base = os.path.basename(low)
    if low.startswith("docs/") or "/docs/" in low:
        return True
    if os.path.splitext(low)[1] in DOC_EXTENSIONS:
        return True
    return base.startswith("readme") or base in ("changelog.md", "license")


def _is_resource_path(path):
    low = path.replace("\\", "/").lower()
    return any(f"/{d}" in f"/{low}" or low.startswith(d) for d in RESOURCE_DIRS)


def _strip_comments(lines, ext):
    """코드 라인에서 주석(라인·블록·`*` 연속줄)을 제거한다. 문자열 안의 //·# 는 보존한다."""
    if ext in _HASH_COMMENT_EXTS:
        line_tokens, block = ("#",), None
    elif ext in _SQL_EXTS:
        line_tokens, block = ("--",), ("/*", "*/")
    elif ext in _HTML_COMMENT_EXTS:
        line_tokens, block = (), ("<!--", "-->")
    else:  # C-like(기본)
        line_tokens, block = ("//",), ("/*", "*/")
    markers = tuple(line_tokens) + ((block[0], block[1]) if block else ())
    out = []
    in_block = False
    for line in lines:
        if in_block and block:
            end = line.find(block[1])
            if end == -1:
                continue
            line = line[end + len(block[1]):]
            in_block = False
            if not line.strip():
                continue
        stripped = line.lstrip()
        if block and (stripped.startswith("*") or stripped.startswith(block[1])):
            # 블록 주석 연속줄(* ...) · 닫는 줄. hunk가 주석 중간에서 시작해도 잡힌다.
            continue
        if not any(marker in line for marker in markers):
            # 빠른 경로: 주석 토큰이 없는 줄은 그대로 둔다(문자열 안의 //·# 처리 불필요).
            if line.strip():
                out.append(line.rstrip())
            continue
        buf = []
        quote = None
        i = 0
        n = len(line)
        while i < n:
            ch = line[i]
            if quote:
                buf.append(ch)
                if ch == "\\" and i + 1 < n:
                    buf.append(line[i + 1])
                    i += 2
                    continue
                if ch == quote:
                    quote = None
                i += 1
                continue
            if ch in ('"', "'", "`"):
                quote = ch
                buf.append(ch)
                i += 1
                continue
            if block and line.startswith(block[0], i):
                end = line.find(block[1], i + len(block[0]))
                if end == -1:
                    in_block = True
                    break
                i = end + len(block[1])
                continue
            if any(line.startswith(tok, i) for tok in line_tokens):
                break
            buf.append(ch)
            i += 1
        cleaned = "".join(buf).rstrip()
        if cleaned.strip():
            out.append(cleaned)
    return out


def _strip_xml_literals(lines):
    """리소스 XML의 텍스트 노드·속성 값(사람이 읽는 문자열)을 비운다. 태그/구조만 남긴다."""
    out = []
    for line in lines:
        cleaned = _XML_COMMENT_RE.sub("", line)
        if "<" not in cleaned and ">" not in cleaned:
            continue  # 여러 줄 텍스트 노드의 본문 줄
        cleaned = _XML_TEXT_RE.sub("><", cleaned)
        cleaned = _XML_DOUBLE_ATTR_RE.sub('=""', cleaned)
        cleaned = _XML_SINGLE_ATTR_RE.sub("=''", cleaned)
        if cleaned.strip():
            out.append(cleaned)
    return out

# 발견된 디렉터리 이름 → 역할. 프로젝트 구조를 하드코딩하지 않고 이름 표로만 매핑한다.
ROLE_DIRS = {
    "UI": {"ui", "screen", "screens", "compose", "view", "views", "layout", "widget", "widgets"},
    "STATE": {"viewmodel", "viewmodels", "state", "store", "presentation", "redux"},
    "DATA": {"repository", "repositories", "data", "datasource", "datastore", "model", "models"},
    "NETWORK": {"network", "net", "api", "remote", "http", "retrofit", "service", "services", "client"},
    "BACKGROUND": {"worker", "workers", "background", "jobs", "sync"},
    "DOWNLOAD": {"download", "downloads", "downloader"},
    "PARSER": {"parser", "parsers", "parse"},
    "DATABASE": {"database", "db", "dao", "room", "storage"},
    "TEST": {"test", "tests", "androidtest", "spec", "specs"},
    "DOCS": {"docs", "doc", "documentation"},
    "CI": {"workflows"},
    "BUILD": {"gradle", "build", "buildsrc"},
    "SOURCE": {"src", "js", "lib", "pkg", "app"},
}

DOMAIN_ROLES = {
    "ANDROID": ["UI", "STATE", "DATA", "NETWORK", "BACKGROUND", "DOWNLOAD", "PARSER", "DATABASE"],
    "UI": ["UI"],
    "STATE": ["STATE"],
    "NETWORK": ["NETWORK"],
    "EDGE": ["BACKGROUND", "NETWORK"],
    "TEST": ["TEST"],
    "DOCS": ["DOCS"],
    "PR": ["CI", "BUILD"],
    "CODE": ["SOURCE"],
    "WEB": ["UI", "SOURCE"],
    "DEBUG": [],
    "RULES": [],
    "VERIFY": ["TEST", "CI", "BUILD"],
    "SECURITY": [],
}

PROJECT_TYPE_BY_DOMAIN = {"ANDROID": "android", "EDGE": "worker", "WEB": "web", "CODE": None}

# diff 위험도 × 스킬 위험 등급 → Risk Score(0~15).
RISK_ALIGN = {
    "HIGH": {"high": 15, "medium": 8, "low": 6},
    "MEDIUM": {"high": 10, "medium": 12, "low": 5},
    "LOW": {"high": 3, "medium": 5, "low": 6},
}

SIZE_CAP = {"SMALL": 1, "MEDIUM": 2, "LARGE": 3, "DEEP": 3}
# 크기 상한(SMALL 1개)을 넘어 Secondary를 붙여도 되는 위험 특징(2단계 트리거).
# v1.1.0 fix: 추가(+) 라인이 있어도 삭제(-) 라인에서 항상 함께 판정하는 위험 특징이기도 하다.
RISK_FEATURES = {"NETWORK", "CONCURRENCY", "DOWNLOAD", "AUTH", "SECURITY", "DATABASE", "FILE_IO"}
_REMOVED_RISK_PATTERNS_COMPILED = [
    (feature, regex) for feature, regex in _FEATURE_PATTERNS_COMPILED if feature in RISK_FEATURES
]

PARTIAL_MARKERS = ("AGENTS.md", "CLAUDE.md", "README.md", "README", "CONTRIBUTING.md")


# --------------------------------------------------------------------------- 보안


# 값 치환형 패턴 — 이름/헤더는 남기고 값만 [REDACTED].
SECRET_KEY_RE = re.compile(
    r"(?i)\b([A-Za-z0-9_.\-]*(?:api[_-]?key|apikey|secret(?:[_-]?key)?|token|password|passwd|pwd|"
    r"client[_-]?secret|access[_-]?key|refresh[_-]?token|auth[_-]?token))"
    r"(\s*[:=]\s*)([\"']?)([^\s\"',;]{4,})\3"
)
AUTH_HEADER_RE = re.compile(
    r"(?i)\b(authorization\s*:\s*(?:bearer|basic|token)\s+)([A-Za-z0-9._\-+/=]{6,})"
)
BEARER_RE = re.compile(r"(?i)\b(bearer\s+)([A-Za-z0-9._\-+/=]{12,})")
# 값 자체를 지우는 토큰 패턴.
TOKEN_PATTERNS = [
    re.compile(r"\b(gh[pousr]_[A-Za-z0-9]{10,}|github_pat_[A-Za-z0-9_]{10,}|glpat-[A-Za-z0-9_\-]{8,})"),
    re.compile(r"\b(sk-[A-Za-z0-9_\-]{8,}|sk_live_[A-Za-z0-9]{8,}|xai-[A-Za-z0-9_\-]{8,}|gsk_[A-Za-z0-9]{8,})"),
    re.compile(r"\b(AIza[0-9A-Za-z_\-]{20,}|AKIA[0-9A-Z]{12,})"),
    re.compile(r"\b(eyJ[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,})"),
]
PRIVATE_KEY_RE = re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----.*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)", re.S)


def redact(text):
    """시크릿 값을 [REDACTED]로 바꾼다. (redacted_text, count) 반환.

    v1.1.0: 기존 findall(횟수 세기) + sub(치환)의 이중 스캔을 subn 1회 스캔으로 합쳤다.
    """
    if not text:
        return "", 0
    count = 0

    out, hits = PRIVATE_KEY_RE.subn("[REDACTED_PRIVATE_KEY]", text)
    count += hits

    def _keep_prefix(m):
        return f"{m.group(1)}[REDACTED]"

    out, hits = SECRET_KEY_RE.subn(
        lambda m: f"{m.group(1)}{m.group(2)}{m.group(3)}[REDACTED]{m.group(3)}", out
    )
    count += hits
    for pattern in (AUTH_HEADER_RE, BEARER_RE):
        out, hits = pattern.subn(_keep_prefix, out)
        count += hits
    for pattern in TOKEN_PATTERNS:
        out, hits = pattern.subn("[REDACTED]", out)
        count += hits
    return out, count


def has_secret_signal(text):
    """시크릿 신호 유무. redact() 한 번만 돌리고 count로 판정한다."""
    _, count = redact(text)
    return count > 0


# --------------------------------------------------------------------------- diff


def parse_diff(text):
    """unified diff → 파일별 변경 정보. 바이너리·이름변경도 파일로 센다."""
    files = {}
    order = []
    current = None

    def _new(path):
        nonlocal current
        if path not in files:
            files[path] = {
                "path": path, "added": [], "removed": [], "binary": False,
                "is_new": False, "is_deleted": False,
            }
            order.append(path)
        current = files[path]
        return current

    for raw in text.splitlines():
        if raw.startswith("diff --git "):
            parts = raw.split()
            path = parts[-1][2:] if len(parts) >= 4 and parts[-1].startswith("b/") else (parts[-1] if parts else "")
            _new(path)
        elif raw.startswith("+++ "):
            target = raw[4:].strip()
            if target == "/dev/null":
                if current:
                    current["is_deleted"] = True
            else:
                path = target[2:] if target.startswith("b/") else target
                if current is None or current["path"] != path:
                    current = _new(path)
        elif raw.startswith("--- "):
            source = raw[4:].strip()
            if source == "/dev/null" and current:
                current["is_new"] = True
        elif raw.startswith("Binary files ") and raw.endswith(" differ") and current:
            current["binary"] = True
        elif raw.startswith("+") and not raw.startswith("+++"):
            if current:
                current["added"].append(raw[1:])
        elif raw.startswith("-") and not raw.startswith("---"):
            if current:
                current["removed"].append(raw[1:])

    result = [files[p] for p in order]
    for entry in result:
        entry["changed_lines"] = len(entry["added"]) + len(entry["removed"])
    return result


def _join_entries(entries, limit=None):
    """entry의 added/removed 라인을 상한까지 합친다. (text, truncated) 반환."""
    cap = MAX_DIFF_BYTES if limit is None else limit
    parts = []
    size = 0
    for entry in entries:
        for key in ("added", "removed"):
            for line in entry.get(key, ()):
                if size + len(line) + 1 > cap:
                    room = max(0, cap - size)
                    if room:
                        parts.append(line[:room])
                    return "\n".join(parts), True
                parts.append(line)
                size += len(line) + 1
    return "\n".join(parts), False


def _snippet(lines, max_chars=None):
    """특징 탐지를 위해 diff 본문을 합친다. MAX_DIFF_BYTES 상한(안전 절단)."""
    text, _ = _join_entries(lines, limit=max_chars)
    return text


def _split_feature_entries(files):
    """파일별로 특징 탐지용 라인을 뽑는다(v1.1.0: +변경 중심, 주석·리소스 문자열 제외).

    반환: (code_entries, removed_risk_entries, doc_entries)
    - 코드 파일: 추가(+) 라인으로 모든 특징을 판정한다. 추가가 없는 순수 삭제 파일은
      삭제(-) 라인으로 모든 특징을 판정한다.
    - 추가(+) 라인이 있는 파일의 삭제(-) 라인: RISK_FEATURES(SECURITY·AUTH 등 위험 특징)만
      따로 판정한다. 예전처럼 추가 라인만 보면 보안·인증 코드 삭제를 놓치기 때문이다.
    - 코드 주석(//, #, /* */, * 연속줄, <!-- -->)은 제거한다.
    - 리소스(res/, assets/…) XML: 텍스트 노드·속성 값 문자열은 비운다.
    - 문서(.md 등): 원문을 보되 DOC_CONTENT_FEATURES(검증 명령 신호)만 적용한다.
    """
    code_entries = []
    removed_risk_entries = []
    doc_entries = []
    for entry in files:
        path = entry["path"].replace("\\", "/")
        added = entry["added"]
        removed = entry["removed"]
        lines = added if added else removed
        if not lines:
            continue
        low = path.lower()
        ext = os.path.splitext(low)[1]
        if _is_doc_path(path):
            doc_entries.append({"added": lines, "removed": []})
            continue
        is_xml_resource = _is_resource_path(path) and ext in (".xml", ".html", ".htm")
        clean_added = _strip_xml_literals(lines) if is_xml_resource else _strip_comments(lines, ext)
        code_entries.append({"added": clean_added, "removed": []})
        if added and removed:
            clean_removed = (_strip_xml_literals(removed) if is_xml_resource
                             else _strip_comments(removed, ext))
            removed_risk_entries.append({"added": clean_removed, "removed": []})
    return code_entries, removed_risk_entries, doc_entries


def _detect_features(files):
    """경로 규칙 + 콘텐츠 패턴으로 특징을 찾는다. (features, truncated) 반환.

    v1.1.0: precompiled 정규식 + search(존재 여부) 판정. 값은 존재 표시(1 이상)다.
    """
    counts = {}
    for entry in files:
        path = entry["path"].replace("\\", "/")
        for regex, features in _PATH_FEATURE_RULES_COMPILED:
            if regex.search(path):
                for feature in features:
                    counts[feature] = counts.get(feature, 0) + 1
    code_entries, removed_risk_entries, doc_entries = _split_feature_entries(files)
    truncated = False
    if code_entries:
        body, cut = _join_entries(code_entries)
        truncated = truncated or cut
        if body:
            for feature, regex in _FEATURE_PATTERNS_COMPILED:
                if regex.search(body):
                    counts[feature] = counts.get(feature, 0) + 1
    if removed_risk_entries:
        # 추가(+) 라인이 있어도 삭제(-) 라인의 위험 특징은 놓치지 않는다(보안 코드 삭제 탐지).
        removed_body, cut = _join_entries(removed_risk_entries)
        truncated = truncated or cut
        if removed_body:
            for feature, regex in _REMOVED_RISK_PATTERNS_COMPILED:
                if regex.search(removed_body):
                    counts[feature] = counts.get(feature, 0) + 1
    if doc_entries:
        doc_body, cut = _join_entries(doc_entries)
        truncated = truncated or cut
        if doc_body:
            for feature, regex in _FEATURE_PATTERNS_COMPILED:
                if feature in DOC_CONTENT_FEATURES and regex.search(doc_body):
                    counts[feature] = counts.get(feature, 0) + 1
    ordered = dict(sorted(counts.items(), key=lambda kv: (-FEATURE_WEIGHTS.get(kv[0], 0), kv[0])))
    return ordered, truncated


def detect_features(files):
    """경로 규칙 + 콘텐츠 패턴으로 특징을 찾는다. {feature: presence}."""
    counts, _ = _detect_features(files)
    return counts


def is_documentation_only(files):
    if not files:
        return False
    for entry in files:
        if not _is_doc_path(entry["path"]):
            return False
    return True


def is_resource_only(files):
    if not files:
        return False
    for entry in files:
        path = entry["path"].replace("\\", "/").lower()
        if not any(f"/{d}" in f"/{path}" or path.startswith(d) for d in RESOURCE_DIRS):
            return False
    return True


def classify_change(files, features, dependency_changed):
    lines = sum(f["changed_lines"] for f in files)
    feature_count = len(features)
    if lines <= 40 and len(files) <= 2 and feature_count <= 4:
        size = "SMALL"
    elif lines <= 200 and len(files) <= 8:
        size = "MEDIUM"
    elif lines <= 800 and len(files) <= 25:
        size = "LARGE"
    else:
        size = "DEEP"
    if dependency_changed and lines > 400 and size != "DEEP":
        size = "DEEP"
    return {"size": size, "changed_lines": lines, "changed_files": len(files),
            "feature_count": feature_count, "dependency_changed": bool(dependency_changed)}


def classify_risk(features, secret_found):
    if secret_found or {"SECURITY", "AUTH"} & set(features):
        return "HIGH"
    if {"NETWORK", "CONCURRENCY", "DATABASE", "FILE_IO", "DOWNLOAD", "DEPENDENCY"} & set(features):
        return "MEDIUM"
    return "LOW"


# --------------------------------------------------------------------------- 프로젝트 발견


def discover_project(root):
    """실제 디렉터리를 스캔해 프로젝트 유형·역할·마커를 만든다(하드코딩된 프로젝트 지도 없음)."""
    root = Path(root)
    files = []
    truncated = False

    for dirpath, dirnames, filenames in os.walk(root):
        rel_dir = os.path.relpath(dirpath, root)
        rel_dir = "" if rel_dir == "." else rel_dir.replace(os.sep, "/")
        depth = 0 if not rel_dir else rel_dir.count("/") + 1
        dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS)
        if depth >= MAX_SCAN_DEPTH:
            dirnames[:] = []
        for name in sorted(filenames):
            files.append(f"{rel_dir}/{name}" if rel_dir else name)
            if len(files) >= MAX_SCAN_FILES:
                truncated = True
                break
        if truncated:
            break

    markers = sorted(
        rel for rel in files
        if rel in PARTIAL_MARKERS or os.path.basename(rel).lower().startswith("readme")
        or os.path.basename(rel) in ("AGENTS.md", "CLAUDE.md")
    )

    role_paths = {}
    for rel in files:
        parts = rel.split("/")[:-1]
        for idx, part in enumerate(parts):
            low = part.lower()
            for role, names in ROLE_DIRS.items():
                if low in names:
                    role_paths.setdefault(role, set()).add("/".join(parts[: idx + 1]) + "/")
    # 문서 파일이 있는 디렉터리도 DOCS 역할로 본다(docs/ 폴더가 없는 저장소의 README·AI 문서).
    for rel in files:
        low = rel.lower()
        if low.endswith((".md", ".mdx", ".txt", ".rst")):
            parts = rel.split("/")[:-1]
            role_paths.setdefault("DOCS", set()).add(("/".join(parts) + "/") if parts else "./")
    roles = {role: sorted(paths) for role, paths in sorted(role_paths.items())}

    names = {os.path.basename(f).lower() for f in files}
    exts = {os.path.splitext(f)[1].lower() for f in files}
    types = []
    if any(n.endswith(".gradle") or n in ("settings.gradle", "settings.gradle.kts", "androidmanifest.xml") for n in names):
        types.append("android")
    if "index.html" in names or "styles.css" in names:
        types.append("web")
    if ".py" in exts:
        types.append("python")
    if "package.json" in names:
        types.append("node")
    if "wrangler.toml" in names or any(r.startswith(("worker/", "workers/", "functions/")) for r in files):
        types.append("worker")
    types = sorted(set(types))

    digest = hashlib.sha256("\n".join(sorted(files)).encode("utf-8")).hexdigest()[:16]
    return {
        "root_name": root.name or ".",
        "project_types": types,
        "roles": roles,
        "markers": markers[:20],
        "file_count": len(files),
        "scan_truncated": truncated,
        "snapshot_hash": digest,
    }


ROLE_FEATURES = {
    "UI": ["UI", "STATE"],
    "STATE": ["STATE"],
    "DATA": ["API"],
    "NETWORK": ["NETWORK", "API"],
    "BACKGROUND": ["CONCURRENCY", "LIFECYCLE"],
    "DOWNLOAD": ["DOWNLOAD"],
    "PARSER": ["PARSER"],
    "DATABASE": ["DATABASE"],
    "TEST": ["TEST"],
    "DOCS": ["DOCUMENTATION"],
    "CI": ["CI"],
    "BUILD": ["BUILD", "DEPENDENCY"],
    "SOURCE": ["UI", "API"],
}


def build_routing_map(project):
    """Project Routing Map — 역할 → 실제 경로·특징. 발견 결과에서만 만든다."""
    return {
        role: {"paths": paths, "features": ROLE_FEATURES.get(role, [])}
        for role, paths in project.get("roles", {}).items()
    }


# --------------------------------------------------------------------------- 스코어링


def match_path_weight(pattern, path):
    """경로 패턴 매칭 가중치: 디렉터리 1.0, 전역 0.24, 글롭 0.9, 파일명 0.9, 그 외 0."""
    p = pattern.strip().lstrip("./")
    q = path.replace("\\", "/").lstrip("./")
    if not p:
        return 0.0
    if p in ("*", "**", "all"):
        return SCORING_CONFIG["path_global_weight"]
    base = os.path.basename(q)
    if p.endswith("/"):
        seg = p.rstrip("/")
        if q == seg or q.startswith(seg + "/") or f"/{seg}/" in f"/{q}":
            return 1.0
        return 0.0
    if any(ch in p for ch in "*?["):
        if fnmatch.fnmatch(q, p) or fnmatch.fnmatch(base, p):
            return SCORING_CONFIG["path_glob_weight"] if p.startswith("*.") else 1.0
        return 0.0
    if q == p or q.endswith("/" + p):
        return 1.0
    if base.lower() == p.lower():
        return 0.9
    if f"/{p}/" in f"/{q}":
        return 0.9
    return 0.0


def _path_score(skill, files):
    patterns = skill.get("supported_paths") or []
    if not files or not patterns:
        return 0.0, False
    total = 0.0
    specific = False
    for entry in files:
        best = 0.0
        for pattern in patterns:
            weight = match_path_weight(pattern, entry["path"])
            if weight and pattern not in ("*", "**"):
                specific = True
            best = max(best, weight)
        total += best
    ratio = total / len(files)
    return round(SCORING_CONFIG["path_max"] * ratio), specific


def _extension_score(skill, files):
    exts = {os.path.splitext(f["path"])[1].lower() for f in files if os.path.splitext(f["path"])[1]}
    supported = skill.get("supported_extensions") or []
    if not exts or not supported:
        return 0
    hit = len(exts & {e.lower() for e in supported})
    return round(SCORING_CONFIG["extension_max"] * hit / len(exts))


def _project_map_score(skill, project):
    roles = project.get("roles", {})
    for role in DOMAIN_ROLES.get(skill.get("domain", ""), []):
        if role in roles:
            return SCORING_CONFIG["project_map_max"]
    wanted = PROJECT_TYPE_BY_DOMAIN.get(skill.get("domain"))
    if wanted and wanted in project.get("project_types", []):
        return SCORING_CONFIG["project_map_type_fallback"]
    return 0


PRIORITY_RANK = {"high": 0, "medium": 1, "low": 2}


def score_skills(registry, project, files, features, diff_risk):
    scored = []
    for skill in registry["skills"]:
        feature_matches = [f for f in skill["supported_features"] if f in features]
        feature_score = min(
            SCORING_CONFIG["diff_feature_max"],
            SCORING_CONFIG["diff_feature_unit"] * sum(FEATURE_WEIGHTS.get(f, 0) for f in feature_matches),
        )
        path_score, specific = _path_score(skill, files)
        map_score = _project_map_score(skill, project)
        risk_score = RISK_ALIGN[diff_risk][skill.get("risk_level", "medium")]
        ext_score = _extension_score(skill, files)
        global_path = any(p.strip() in ("*", "**") for p in skill.get("supported_paths", []))
        ext_hit = ext_score > 0
        # 후보 게이트: 경로가 맞거나, 전역 경로/확장자가 맞으면서 특징도 맞아야 한다.
        # 프로젝트 지도 점수만으로는 후보가 되지 않는다(도메인만 같다는 이유의 오탐 방지).
        candidate = bool(specific or (feature_matches and (global_path or ext_hit)))
        total = feature_score + path_score + map_score + risk_score + ext_score
        scored.append({
            "skill_id": skill["skill_id"],
            "display_name": skill.get("display_name", skill["skill_id"]),
            "domain": skill.get("domain", ""),
            "overlap_group": skill.get("overlap_group", skill["skill_id"]),
            "priority": skill.get("priority", "medium"),
            "priority_rank": PRIORITY_RANK.get(skill.get("priority", "medium"), 1),
            "risk_level": skill.get("risk_level", "medium"),
            "token_cost": int(skill.get("token_cost", 0)),
            "candidate": candidate,
            "feature_matches": feature_matches,
            "score": {
                "diff_feature": feature_score,
                "path": path_score,
                "project_map": map_score,
                "risk": risk_score,
                "extension": ext_score,
                "overlap_penalty": 0,
                "total": total,
            },
            "total": total,
        })
    return scored


# --------------------------------------------------------------------------- 선택


def _select(scored, cfg, size, risk, security_signal, blocked=None, max_skills=None):
    cap = max_skills or SIZE_CAP.get(size, 3)
    blocked = blocked or {}
    ordered = sorted(scored, key=lambda e: (-e["total"], e["priority_rank"], e["token_cost"], e["skill_id"]))
    selected = []
    skipped = {}
    overlap = []
    groups = {}
    primary = None
    # SMALL은 Primary 1개가 기본이지만, 위험 특징(NETWORK·CONCURRENCY·SECURITY 등)이 보이면
    # 전문 Secondary를 1개만 예외 허용한다(2단계 트리거). 그 1자리는 남은 후보 중 최고 점수가 가져간다.
    extra_allowed = size == "SMALL" and risk in ("MEDIUM", "HIGH") and any(
        entry["candidate"] and set(entry["feature_matches"]) & RISK_FEATURES for entry in ordered
    )
    extra_used = False

    def _select_entry(entry, reason):
        entry["selection_reason"] = reason
        selected.append(entry)
        groups[entry["overlap_group"]] = entry["skill_id"]

    for entry in ordered:
        if not entry["candidate"] or entry["skill_id"] in blocked:
            continue
        if entry["total"] >= cfg["primary_threshold"]:
            primary = entry
            break
    if primary is None and security_signal:
        security = next((e for e in ordered if e["skill_id"] == "security-review"
                         and e["candidate"] and e["skill_id"] not in blocked), None)
        if security:
            security["escalated"] = True
            primary = security
    if primary is None:
        for entry in ordered:
            if entry["candidate"]:
                skipped[entry["skill_id"]] = blocked.get(
                    entry["skill_id"], "below_primary_threshold:60"
                )
        return [], skipped, []
    if primary is not None:
        _select_entry(primary, "score_primary" if not primary.get("escalated") else "security_escalation")

    for entry in ordered:
        if any(entry is s for s in selected):
            continue
        if not entry["candidate"]:
            continue
        sid = entry["skill_id"]
        if sid in blocked:
            skipped[sid] = blocked[sid]
            continue
        escalated = security_signal and sid == "security-review"
        if entry["total"] < cfg["secondary_threshold"] and not escalated:
            skipped[sid] = f"below_secondary_threshold:{entry['total']}<{cfg['secondary_threshold']}"
            continue
        group = entry["overlap_group"]
        if group in groups:
            entry["score"]["overlap_penalty"] = cfg["overlap_penalty"]
            entry["score"]["total"] = entry["total"] + cfg["overlap_penalty"]
            skipped[sid] = f"overlap_group:{groups[group]} (동일 검수 범위, -30)"
            overlap.append({"skill": sid, "kept": groups[group], "penalty": cfg["overlap_penalty"],
                            "reason": "같은 overlap_group — 중복 호출 차단"})
            continue
        if len(selected) >= cap and not escalated:
            if extra_allowed and not extra_used and len(selected) == cap:
                extra_used = True
                entry["extra_secondary"] = True
            else:
                skipped[sid] = f"size_cap:{size}(max {cap})"
                continue
        if len(selected) >= 2 and entry["total"] < cfg["additional_threshold"] and not escalated:
            skipped[sid] = f"additional_needs_explicit_reason:{entry['total']}<{cfg['additional_threshold']}"
            continue
        if len(selected) >= 2 and risk == "LOW" and not escalated:
            skipped[sid] = "additional_needs_risk_signal"
            continue
        if escalated:
            entry["escalated"] = True
            _select_entry(entry, "security_escalation")
        else:
            _select_entry(entry, "score_secondary" if len(selected) == 1 else "score_additional")

    return selected, skipped, overlap


def _doc_policy(scored, docs_only, security_signal):
    """문서만 바뀌면 무거운 코드 검수 스킬을 후보에서 내린다(시크릿 신호는 예외)."""
    if not docs_only:
        return {}
    dropped = {}
    allowed = {"DOCS", "RULES", "PR"}
    for entry in scored:
        if not entry["candidate"] or entry["domain"] in allowed:
            continue
        if security_signal and entry["skill_id"] == "security-review":
            continue
        dropped[entry["skill_id"]] = "documentation_policy:문서만 변경 — 코드 검수 스킬 미호출"
    return dropped


def _resource_policy(scored, resource_only):
    """리소스만 바뀌고 RESOURCE를 지원하는 스킬이 없으면 코드 검수를 미호출(기본 검수로)."""
    if not resource_only:
        return {}
    dropped = {}
    for entry in scored:
        if not entry["candidate"]:
            continue
        if "RESOURCE" in entry.get("feature_matches", []):
            continue
        dropped[entry["skill_id"]] = "resource_policy:리소스만 변경 — RESOURCE 지원 스킬 없음(기본 검수)"
    return dropped


# --------------------------------------------------------------------------- 오버라이드


def parse_overrides(specs):
    parsed = []
    for spec in specs or []:
        parts = spec.split(":", 2)
        if len(parts) < 2:
            parsed.append({"raw": spec, "error": "형식 오류 — TYPE:skill[:reason]"})
            continue
        kind = parts[0].strip().upper()
        target = parts[1].strip()
        reason = parts[2].strip() if len(parts) > 2 and parts[2].strip() else ""
        if kind not in ("FORCE_SELECT", "FORCE_SKIP", "REPLACE", "ESCALATE"):
            parsed.append({"raw": spec, "error": f"알 수 없는 override 유형: {kind}"})
            continue
        if kind == "REPLACE":
            if "=" not in target:
                parsed.append({"raw": spec, "error": "REPLACE는 old=new 형식이어야 함"})
                continue
            old, new = [x.strip() for x in target.split("=", 1)]
            parsed.append({"override_type": kind, "skill": new, "replaces": old, "reason": reason})
        else:
            parsed.append({"override_type": kind, "skill": target, "reason": reason})
    return parsed


def apply_overrides(selected, scored, parsed, now, operator):
    known = {e["skill_id"]: e for e in scored}
    records = []
    for item in parsed:
        if "error" in item:
            records.append({"override_type": "INVALID", "skill": item.get("raw", ""), "reason": item["error"],
                            "operator": operator, "timestamp": now, "router_version": ROUTER_VERSION,
                            "result": "rejected"})
            continue
        kind = item["override_type"]
        sid = item["skill"]
        record = {"override_type": kind, "skill": sid, "reason": item.get("reason", ""), "operator": operator,
                  "timestamp": now, "router_version": ROUTER_VERSION, "result": "applied"}
        if kind == "REPLACE":
            old = item["replaces"]
            if old in known:
                selected[:] = [s for s in selected if s["skill_id"] != old]
                record["replaces"] = old
            if sid not in known:
                record["result"] = "rejected"
                record["reason"] = f"미등록 skill: {sid}"
                records.append(record)
                continue
        elif sid not in known:
            record["result"] = "rejected"
            record["reason"] = f"미등록 skill: {sid}"
            records.append(record)
            continue
        if kind in ("FORCE_SELECT", "REPLACE", "ESCALATE"):
            if not any(s["skill_id"] == sid for s in selected):
                entry = dict(known[sid])
                entry["score"] = dict(entry["score"])
                entry["forced"] = True
                entry["selection_reason"] = kind.lower()
                selected.append(entry)
        elif kind == "FORCE_SKIP":
            before = len(selected)
            selected[:] = [s for s in selected if s["skill_id"] != sid]
            if len(selected) == before:
                record["result"] = "noop"
                record["reason"] = record["reason"] or "이미 선택되지 않음"
        records.append(record)
    # Primary는 항상 첫 번째 — 오버라이드 뒤에도 자동 선택 순서를 유지한다.
    return selected, records


# --------------------------------------------------------------------------- 토큰 예산


def apply_budget(selected, budget, overhead):
    actions = []
    total = overhead + sum(s["token_cost"] for s in selected)
    if total <= budget:
        return selected, actions, total, False

    def _drop(sid, step, reason):
        nonlocal total
        selected[:] = [s for s in selected if s["skill_id"] != sid]
        total = overhead + sum(s["token_cost"] for s in selected)
        actions.append({"step": step, "skill": sid, "reason": reason, "estimated_tokens": total})

    # 1) Overlap — 선택 단계에서 이미 제거됨(감점 -30). 2) Low confidence
    for entry in sorted([s for s in selected[1:]], key=lambda s: (s["score"]["total"], s["skill_id"])):
        if total <= budget:
            break
        confidence = round(min(1.0, entry["score"]["total"] / SCORING_CONFIG["confidence_divisor"]), 2)
        if confidence < SCORING_CONFIG["low_confidence"]:
            _drop(entry["skill_id"], "low_confidence", f"confidence {confidence} < {SCORING_CONFIG['low_confidence']}")
    # 3) Low risk skill
    for entry in sorted([s for s in selected[1:] if s["risk_level"] == "low"], key=lambda s: (s["score"]["total"], s["skill_id"])):
        if total <= budget:
            break
        _drop(entry["skill_id"], "low_risk", "risk_level low")
    # 4) Secondary 후순위(점수 낮은 것부터)
    for entry in sorted([s for s in selected[1:]], key=lambda s: (s["score"]["total"], s["skill_id"])):
        if total <= budget:
            break
        _drop(entry["skill_id"], "secondary_demoted", f"score {entry['score']['total']} — 예산 {budget}")
    # 5) 필요한 diff만 전달
    if total > budget:
        actions.append({"step": "diff_scope_minimized", "skill": None,
                        "reason": "예산 초과 — 변경 hunk만 전달하고 전체 diff 반복 전송 금지",
                        "estimated_tokens": total})
    return selected, actions, total, total > budget


# --------------------------------------------------------------------------- 메인 라우팅


def load_registry(path=None):
    target = Path(path) if path else Path(__file__).resolve().parent / "registry.json"
    with open(target, encoding="utf-8") as fh:
        registry = json.load(fh)
    if "skills" not in registry or not isinstance(registry["skills"], list):
        raise ValueError("registry.json에 skills 배열이 없습니다")
    seen = set()
    for skill in registry["skills"]:
        for key in ("skill_id", "domain", "overlap_group", "priority", "supported_paths",
                    "supported_features", "risk_level", "token_cost", "version", "summary"):
            if key not in skill:
                raise ValueError(f"스킬 메타데이터 누락: {skill.get('skill_id', '?')} → {key}")
        if skill["skill_id"] in seen:
            raise ValueError(f"중복 skill_id: {skill['skill_id']}")
        seen.add(skill["skill_id"])
    return registry


def git_commit(repo):
    try:
        out = subprocess.run(["git", "-C", str(repo), "rev-parse", "HEAD"], capture_output=True,
                             text=True, timeout=5, check=False)
        return out.stdout.strip() or None
    except (OSError, subprocess.SubprocessError):
        return None


def _validate_rev(rev):
    """git 리비전으로 '- 옵션'이 들어오는 것을 막는다(옵션 주입·파일 쓰기 차단)."""
    if rev is not None and str(rev).startswith("-"):
        raise ValueError(f"잘못된 git 리비전입니다(‘-’로 시작 불가): {rev!r}")


def resolve_git_argv(kind, rev=None, rtk_mode="auto", rtk_available=None):
    """RTK가 있으면 압축 명령, 없으면 일반 git. RTK는 필수 의존성이 아니다."""
    if kind == "diff":
        _validate_rev(rev)
    if rtk_available is None:
        rtk_available = shutil.which("rtk") is not None
    use_rtk = rtk_available and rtk_mode != "off"
    if kind == "diff":
        argv = ["git", "diff", "--no-color", "--no-ext-diff"]
        if rev:
            argv.append(rev)
        if use_rtk:
            argv = ["rtk"] + argv
        return argv, use_rtk
    argv = ["git", "status", "--short", "--branch"]
    return (["rtk"] + argv if use_rtk else argv), use_rtk


def _run_git_diff_bounded(argv, repo, limit, wait):
    """git diff를 Popen으로 실행하고 stdout을 limit+1 바이트까지만 읽는다(OOM 방어).

    - limit을 넘으면 terminate() → (2초 안에 안 죽으면) kill()로 프로세스를 끝낸다.
    - wait초가 지나면 Timer가 프로세스를 kill()한다(읽기가 막혀 있어도 끊긴다).
    반환: (data_bytes, returncode, stderr_text, exceeded, timed_out)
    """
    proc = subprocess.Popen(argv, cwd=str(repo), stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    timed_out = threading.Event()

    def _expire():
        timed_out.set()
        proc.kill()

    timer = threading.Timer(wait, _expire)
    timer.daemon = True
    timer.start()
    try:
        data = proc.stdout.read(limit + 1)
        exceeded = len(data) > limit
        if exceeded:
            proc.terminate()
            try:
                proc.wait(timeout=2)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()
        else:
            proc.wait()
        stderr = proc.stderr.read(4096)
        code = proc.returncode
    finally:
        timer.cancel()
        proc.stdout.close()
        proc.stderr.close()
    return data, code, stderr.decode("utf-8", errors="replace").strip(), exceeded, timed_out.is_set()


def read_git_diff(repo, rev=None, rtk_mode="auto", timeout=None):
    """git diff 실행. v1.1.0: '-' 리비전 즉시 거부 + timeout(기본 15초).

    stdout은 MAX_DIFF_BYTES+1 바이트까지만 읽는다. 초과분이 있으면 프로세스를 종료하고
    읽은 부분만 돌려준다(넘친 바이트가 1개 남아 route의 truncate_diff가 truncated: true로 자른다).
    """
    _validate_rev(rev)
    wait = GIT_DIFF_TIMEOUT_S if timeout is None else timeout
    argv, used_rtk = resolve_git_argv("diff", rev=rev, rtk_mode=rtk_mode)
    data, code, err, exceeded, timed_out = _run_git_diff_bounded(argv, repo, MAX_DIFF_BYTES, wait)
    if timed_out:
        raise RuntimeError(f"git diff 시간 초과({wait}s)")
    if code != 0 and used_rtk and not exceeded:
        argv, used_rtk = resolve_git_argv("diff", rev=rev, rtk_mode="off")
        data, code, err, exceeded, timed_out = _run_git_diff_bounded(argv, repo, MAX_DIFF_BYTES, wait)
        if timed_out:
            raise RuntimeError(f"git diff 시간 초과({wait}s)")
    if code != 0 and not exceeded:
        raise RuntimeError(f"git diff 실패: {err[:300]}")
    return data.decode("utf-8", errors="replace"), used_rtk


def truncate_diff(text, max_bytes=None):
    """diff 문자열이 MAX_DIFF_BYTES를 넘으면 줄 경계에서 안전 절단한다. (text, truncated)."""
    limit = MAX_DIFF_BYTES if max_bytes is None else max_bytes
    if not text:
        return text or "", False
    raw = text.encode("utf-8", errors="ignore")
    if len(raw) <= limit:
        return text, False
    cut = raw[:limit].decode("utf-8", errors="ignore")
    nl = cut.rfind("\n")
    if nl > 0:
        cut = cut[: nl + 1]
    return cut, True


def read_diff_file(path, max_bytes=None):
    """--diff-file 읽기. MAX_DIFF_BYTES 초과 시 상한까지만 읽고 (text, truncated)."""
    target = Path(path)
    limit = MAX_DIFF_BYTES if max_bytes is None else max_bytes
    if target.stat().st_size <= limit:
        return target.read_text(encoding="utf-8", errors="replace"), False
    with open(target, "rb") as fh:
        raw = fh.read(limit)
    text = raw.decode("utf-8", errors="ignore")
    nl = text.rfind("\n")
    if nl > 0:
        text = text[: nl + 1]
    return text, True


def build_reason(result):
    feats = [f for f in FEATURE_ORDER if f in result["detected_features"]][:3]
    feature_text = "+".join(f.lower() for f in feats) if feats else "no feature"
    if not result["selected_skills"]:
        return (f"{result['change_size']} {feature_text} change — 기준(60) 넘는 스킬 없음, "
                f"basic review fallback")
    primary = result["final_result"]["primary"]
    secondary = result["final_result"]["secondary"]
    text = f"{result['change_size']} {feature_text} change — {primary}"
    if secondary:
        text += f"; {secondary[0]} added for " + ("risk/전문 영역" if result["risk_level"] != "LOW" else "coverage")
    return text


def route(repo=".", diff_text="", budget=DEFAULT_BUDGET, overrides=None, now=None, operator="cli",
          registry=None, max_skills=None, rtk_mode="auto", rtk_available=None, project=None,
          commit=None, truncated=False, max_diff_bytes=None):
    """한 번의 라우팅. 결정론적이며 입력을 바꾸지 않는다."""
    repo_path = Path(repo).resolve()
    if project is None:
        project = discover_project(repo_path)
    if registry is None:
        registry = load_registry()

    diff_text, cut = truncate_diff(diff_text or "", max_bytes=max_diff_bytes)
    truncated = bool(truncated or cut)
    redacted_diff, redaction_count = redact(diff_text)
    secret_found = redaction_count > 0
    files = parse_diff(redacted_diff)
    features, snippet_truncated = _detect_features(files)
    truncated = bool(truncated or snippet_truncated)
    if secret_found:
        features["SECURITY"] = features.get("SECURITY", 0) + 1
        features = dict(sorted(features.items(), key=lambda kv: (-FEATURE_WEIGHTS.get(kv[0], 0), kv[0])))
    change = classify_change(files, features, "DEPENDENCY" in features)
    risk = classify_risk(features, secret_found)
    security_signal = bool({"SECURITY", "AUTH"} & set(features)) or secret_found
    docs_only = is_documentation_only(files)
    resource_only = is_resource_only(files)

    scored = score_skills(registry, project, files, features, risk)
    doc_dropped = _doc_policy(scored, docs_only, security_signal)
    resource_dropped = _resource_policy(scored, resource_only)
    blocked = {**doc_dropped, **resource_dropped}
    candidates = [e for e in scored if e["candidate"]]
    selected, skipped, overlap = _select(
        scored, SCORING_CONFIG, change["size"], risk, security_signal,
        blocked=blocked, max_skills=max_skills,
    )

    parsed = parse_overrides(overrides)
    selected, override_records = apply_overrides(selected, scored, parsed, now, operator)

    overhead = ROUTER_OVERHEAD_TOKENS
    selected, budget_actions, estimated, over_budget = apply_budget(selected, budget, overhead)
    selected_ids = [s["skill_id"] for s in selected]
    primary_id = selected_ids[0] if selected_ids else None
    secondary_ids = selected_ids[1:]
    confidence_by_skill = {
        e["skill_id"]: round(min(1.0, e["score"]["total"] / SCORING_CONFIG["confidence_divisor"]), 2)
        for e in candidates
    }
    for entry in selected:
        confidence_by_skill.setdefault(
            entry["skill_id"], round(min(1.0, entry["score"]["total"] / SCORING_CONFIG["confidence_divisor"]), 2)
        )
    for action in budget_actions:
        if action.get("skill"):
            skipped[action["skill"]] = f"budget:{action['step']}"

    detected_ids = [e["skill_id"] for e in candidates]
    skipped = {k: skipped[k] for k in sorted(skipped)}
    project_map = build_routing_map(project)

    result = {
        "router_version": ROUTER_VERSION,
        "skill_registry_version": registry.get("skill_registry_version", SKILL_REGISTRY_VERSION),
        "scoring_config_version": SCORING_CONFIG_VERSION,
        "risk_policy_version": RISK_POLICY_VERSION,
        "overlap_policy_version": OVERLAP_POLICY_VERSION,
        "token_policy_version": TOKEN_POLICY_VERSION,
        "generated_at": now,
        "project": project,
        "project_map": project_map,
        "commit": commit if commit is not None else git_commit(repo_path),
        "truncated": truncated,
        "diff": {
            "sha256": hashlib.sha256(redacted_diff.encode("utf-8")).hexdigest(),
            "truncated": truncated,
            "changed_files": len(files),
            "changed_lines": change["changed_lines"],
            "redactions": redaction_count,
            "secret_signal": secret_found,
            "files": [{"path": f["path"], "added": len(f["added"]), "removed": len(f["removed"]),
                       "binary": f["binary"], "is_new": f["is_new"], "is_deleted": f["is_deleted"]}
                      for f in files],
        },
        "detected_paths": [f["path"] for f in files],
        "detected_features": features,
        "project_map_matches": {e["skill_id"]: e["score"]["project_map"] for e in candidates},
        "change_size": change["size"],
        "change": change,
        "documentation_only": docs_only,
        "resource_only": resource_only,
        "candidate_skills": detected_ids,
        "detected_skills": detected_ids,
        "selected_skills": selected_ids,
        "skipped_skills": [k for k in skipped],
        "skip_reason": skipped,
        "score_by_skill": {e["skill_id"]: e["score"] for e in candidates},
        "confidence_by_skill": {k: confidence_by_skill[k] for k in sorted(confidence_by_skill)},
        "risk_level": risk,
        "overlap_removed": overlap,
        "security_escalation": {
            "triggered": bool(security_signal and any(s.get("escalated") for s in selected)),
            "signals": [f for f in ("SECURITY", "AUTH") if f in features] + (["secret_value"] if secret_found else []),
        },
        "token_budget": {
            "budget": budget,
            "router_overhead": overhead,
            "estimated_tokens": estimated,
            "remaining_budget": max(0, budget - estimated),
            "used_pct": round(estimated / budget * 100) if budget else None,
            "over_budget": over_budget,
            "actions": budget_actions,
        },
        "estimated_tokens": estimated,
        "actual_tokens": None,
        "human_override": override_records,
        "final_result": {
            "primary": primary_id,
            "secondary": secondary_ids,
            "selected_count": len(selected_ids),
            "fallback": None if selected_ids else "basic_review",
            "reason": None,
        },
    }
    result["final_result"]["reason"] = build_reason(result)
    result["final_result"]["summary"] = (
        f"{primary_id or 'none'} primary" + (f" + {secondary_ids[0]} secondary" if secondary_ids else "")
        + f", {len(selected_ids)} skill(s) selected, {result['token_budget']['used_pct']}% token budget used"
    )
    return result


# --------------------------------------------------------------------------- 출력


def display_name(registry, skill_id):
    for skill in registry["skills"]:
        if skill["skill_id"] == skill_id:
            return skill.get("display_name", skill_id)
    return skill_id


def format_console(result, registry=None):
    registry = registry or {"skills": []}
    primary = result["final_result"]["primary"]
    secondary = result["final_result"]["secondary"]
    primary_text = display_name(registry, primary) if primary else "none"
    secondary_text = ", ".join(display_name(registry, s) for s in secondary) if secondary else "none"
    confidence = result["confidence_by_skill"].get(primary, 0.0) if primary else 0.0
    lines = [
        "Router Result",
        "",
        f"Primary: {primary_text}",
        f"Secondary: {secondary_text}",
        "",
        f"Confidence: {confidence}",
        f"Risk: {result['risk_level'].capitalize()}",
        "",
        f"Estimated Tokens: {result['estimated_tokens']:,}",
        f"Actual Tokens: {'null' if result['actual_tokens'] is None else result['actual_tokens']}",
        "",
        f"Reason: {result['final_result']['reason']}",
        "",
        f"Router: {result['final_result']['summary']}",
    ]
    if result.get("truncated"):
        lines.append(f"Truncated: diff > {MAX_DIFF_BYTES} bytes — 상한까지만 분석")
    if result["skipped_skills"]:
        counts = {}
        for reason in result["skip_reason"].values():
            key = reason.split(":")[0]
            counts[key] = counts.get(key, 0) + 1
        detail = ", ".join(f"{key} {count}" for key, count in sorted(counts.items()))
        lines.append(f"Skipped {len(result['skipped_skills'])}: {detail}")
    if result["human_override"]:
        applied = [f"{o['override_type']}:{o['skill']}" for o in result["human_override"] if o.get("result") == "applied"]
        rejected = [f"{o['override_type']}:{o['skill']}" for o in result["human_override"] if o.get("result") == "rejected"]
        if applied:
            lines.append("Override: " + ", ".join(applied))
        if rejected:
            lines.append("Override rejected: " + ", ".join(rejected))
    return "\n".join(lines)


def write_log(path, result):
    target = Path(path)
    if target.parent and not target.parent.exists():
        target.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(result, ensure_ascii=False, indent=2, sort_keys=True) + "\n"
    tmp = target.with_suffix(target.suffix + ".tmp")
    tmp.write_text(payload, encoding="utf-8")
    os.replace(tmp, target)


# --------------------------------------------------------------------------- 지표 (v1.1.0)


def append_jsonl(path, result):
    """누적 JSONL decision log에 이번 결정을 한 줄(compact JSON)로 append한다."""
    target = Path(path)
    if target.parent and not target.parent.exists():
        target.parent.mkdir(parents=True, exist_ok=True)
    line = json.dumps(result, ensure_ascii=False, sort_keys=True) + "\n"
    with open(target, "a", encoding="utf-8") as fh:
        fh.write(line)


def load_jsonl(path):
    """JSONL 파일 → (record 목록, 잘못된 줄 수). 빈 줄은 무시한다."""
    records = []
    invalid = 0
    with open(path, encoding="utf-8", errors="replace") as fh:
        for raw in fh:
            raw = raw.strip()
            if not raw:
                continue
            try:
                record = json.loads(raw)
            except json.JSONDecodeError:
                invalid += 1
                continue
            if isinstance(record, dict):
                records.append(record)
            else:
                invalid += 1
    return records, invalid


def compute_metrics(records, invalid_lines=0):
    """누적 decision log 요약. human_override는 applied 기록이 1건 이상인 결정을 센다."""
    total = len(records)
    human_overrides = 0
    token_values = []
    skill_counts = []
    overlap_total = 0
    for record in records:
        overrides = record.get("human_override") or []
        if isinstance(overrides, list) and any(
            isinstance(o, dict) and o.get("result") == "applied" for o in overrides
        ):
            human_overrides += 1
        estimated = record.get("estimated_tokens")
        if isinstance(estimated, (int, float)) and not isinstance(estimated, bool):
            token_values.append(estimated)
        selected = record.get("selected_skills")
        if isinstance(selected, list):
            skill_counts.append(len(selected))
        overlap = record.get("overlap_removed")
        if isinstance(overlap, list):
            overlap_total += len(overlap)
    return {
        "total_decisions": total,
        "human_overrides": human_overrides,
        "override_rate": round(human_overrides / total, 4) if total else 0.0,
        "avg_estimated_tokens": round(sum(token_values) / len(token_values), 1) if token_values else 0.0,
        "avg_skills_selected": round(sum(skill_counts) / len(skill_counts), 2) if skill_counts else 0.0,
        "overlap_removed_total": overlap_total,
        "invalid_lines": invalid_lines,
    }


def format_metrics(metrics):
    lines = [
        "Router Metrics",
        "",
        f"Total Decisions: {metrics['total_decisions']}",
        f"Human Overrides: {metrics['human_overrides']}",
        f"Override Rate: {metrics['override_rate'] * 100:.1f}%",
        f"Avg Estimated Tokens: {metrics['avg_estimated_tokens']:,.1f}",
        f"Avg Skills Selected: {metrics['avg_skills_selected']}",
        f"Overlap Removed Total: {metrics['overlap_removed_total']}",
    ]
    if metrics.get("invalid_lines"):
        lines.append(f"Invalid Lines: {metrics['invalid_lines']}")
    return "\n".join(lines)


def build_parser():
    parser = argparse.ArgumentParser(description="Skill Router MVP — diff 기반 검수 스킬 라우팅")
    parser.add_argument("--repo", default=".", help="프로젝트 루트(기본 .)")
    parser.add_argument("--diff-file", help="unified diff 파일")
    parser.add_argument("--git-diff", nargs="?", const="", metavar="REV",
                        help="git diff 사용(REV 생략 시 작업트리)")
    parser.add_argument("--budget", type=int, default=DEFAULT_BUDGET, help="토큰 예산(기본 8000)")
    parser.add_argument("--max-skills", type=int, default=None, help="최대 선택 스킬 수(크기 분류 무시)")
    parser.add_argument("--override", action="append", default=[],
                        metavar="SPEC", help="FORCE_SELECT:skill[:reason] · FORCE_SKIP · REPLACE:old=new · ESCALATE")
    parser.add_argument("--operator", default="cli", help="오버라이드 기록자")
    parser.add_argument("--now", default=None, help="기록 시각(결정론 재현용, 예: 2026-12-29T07:00:00+09:00)")
    parser.add_argument("--log-file", help="Decision Log JSON 경로")
    parser.add_argument("--log-jsonl", metavar="PATH",
                        help="누적 Decision Log JSONL 경로(실행마다 한 줄 append)")
    parser.add_argument("--metrics", metavar="LOG_JSONL",
                        help="누적 JSONL decision log 요약 지표 출력")
    parser.add_argument("--registry", help="registry.json 경로(기본 skill_router/registry.json)")
    parser.add_argument("--rtk", choices=["auto", "on", "off"], default="auto", help="RTK 사용 여부")
    parser.add_argument("--json", action="store_true", help="결과 JSON만 출력")
    return parser


def main(argv=None):
    args = build_parser().parse_args(argv)
    repo = Path(args.repo)
    if not repo.is_dir():
        print(f"오류: --repo 디렉터리가 없습니다: {repo}", file=sys.stderr)
        return 2
    if args.metrics:
        metrics_path = Path(args.metrics)
        if not metrics_path.is_file():
            print(f"오류: --metrics 파일이 없습니다: {metrics_path}", file=sys.stderr)
            return 2
        records, invalid = load_jsonl(metrics_path)
        metrics = compute_metrics(records, invalid)
        if args.json:
            print(json.dumps(metrics, ensure_ascii=False, indent=2, sort_keys=True))
        else:
            print(format_metrics(metrics))
        return 0
    diff_truncated = False
    if args.diff_file:
        diff_path = Path(args.diff_file)
        if not diff_path.is_file():
            print(f"오류: --diff-file이 없습니다: {diff_path}", file=sys.stderr)
            return 2
        diff_text, diff_truncated = read_diff_file(diff_path)
    else:
        try:
            diff_text, _ = read_git_diff(repo, rev=args.git_diff or None, rtk_mode=args.rtk)
        except (RuntimeError, ValueError) as exc:
            print(f"오류: {exc}", file=sys.stderr)
            return 2
    try:
        registry = load_registry(args.registry)
    except (OSError, ValueError) as exc:
        print(f"오류: 레지스트리를 읽을 수 없습니다: {exc}", file=sys.stderr)
        return 2
    parsed_overrides = parse_overrides(args.override)
    if any("error" in item for item in parsed_overrides):
        print("오류: --override 형식이 잘못됐습니다 (TYPE:skill[:reason])", file=sys.stderr)
        return 2
    known_ids = {skill["skill_id"] for skill in registry["skills"]}
    unknown = [item["skill"] for item in parsed_overrides if item.get("skill") not in known_ids]
    if unknown:
        print(f"오류: 레지스트리에 없는 skill: {', '.join(sorted(unknown))}", file=sys.stderr)
        return 2
    result = route(repo=repo, diff_text=diff_text, budget=args.budget, overrides=args.override,
                   now=args.now, operator=args.operator, registry=registry,
                   max_skills=args.max_skills, rtk_mode=args.rtk, truncated=diff_truncated)
    if args.json:
        print(json.dumps(result, ensure_ascii=False, indent=2, sort_keys=True))
    else:
        print(format_console(result, registry))
        if args.log_file:
            print(f"\nDecision Log: {args.log_file}")
        if args.log_jsonl:
            print(f"Decision Log JSONL: {args.log_jsonl}")
    for option, writer, path in (("--log-file", write_log, args.log_file),
                                 ("--log-jsonl", append_jsonl, args.log_jsonl)):
        if not path:
            continue
        try:
            writer(path, result)
        except OSError as exc:
            print(f"오류: {option} 경로에 쓸 수 없습니다: {exc}", file=sys.stderr)
            return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())

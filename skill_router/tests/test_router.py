#!/usr/bin/env python3
"""Skill Router 1단계 회귀 테스트.

실행: python3 -m unittest discover -s skill_router/tests -v
- 10종 변경 유형(UI·Network·Repository·Worker·Download·Mixed·Docs·Resource·Security·Dependency)
- 결정론·Overlap 제거·Secret Redaction·Token Budget 순서·Human Override·기존 파일 무변경
"""

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve()
SKILL_ROUTER_DIR = HERE.parents[1]
REPO_ROOT = HERE.parents[2]
sys.path.insert(0, str(SKILL_ROUTER_DIR))

import router  # noqa: E402

REG = router.load_registry()

ANDROID_FILES = {
    "settings.gradle": "rootProject.name = 'probe'\n",
    "app/build.gradle": "android { compileSdk 35 }\n",
    "app/src/main/java/com/x/ui/ReaderScreen.kt": "class ReaderScreen\n",
    "app/src/main/java/com/x/network/ApiClient.kt": "class ApiClient\n",
    "app/src/main/java/com/x/repository/UserRepository.kt": "class UserRepository\n",
    "app/src/main/java/com/x/service/SyncWorker.kt": "class SyncWorker\n",
    "app/src/main/java/com/x/download/DownloadTask.kt": "class DownloadTask\n",
    "app/src/test/java/com/x/ReaderTest.kt": "class ReaderTest\n",
    "docs/guide.md": "# guide\n",
    "README.md": "# probe\n",
}


def unified(path, added=(), removed=(), start=1):
    lines = [
        f"diff --git a/{path} b/{path}",
        f"--- a/{path}",
        f"+++ b/{path}",
        f"@@ -{start},{len(removed)} +{start},{len(added)} @@",
    ]
    lines += ["-" + line for line in removed]
    lines += ["+" + line for line in added]
    return "\n".join(lines) + "\n"


class RouterTestCase(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)
        self.repo = self._make_repo(ANDROID_FILES)

    def tearDown(self):
        self._tmp.cleanup()

    def _make_repo(self, files, name="proj"):
        root = self.tmp / name
        for rel, content in files.items():
            target = root / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(content, encoding="utf-8")
        return root

    def run_router(self, diff, **kwargs):
        kwargs.setdefault("registry", REG)
        kwargs.setdefault("now", "2026-12-29T07:00:00+09:00")
        return router.route(repo=self.repo, diff_text=diff, **kwargs)

    # 1) UI-only
    def test_ui_only_change(self):
        diff = unified(
            "app/src/main/java/com/x/ui/ReaderScreen.kt",
            added=[
                "@Composable",
                "fun Reader(viewModel: ReaderViewModel) {",
                "    Modifier.fillMaxSize()",
                "    Text(text = viewModel.uiState.value)",
                "}",
                "override fun onCreate(savedInstanceState: Bundle?) {}",
            ],
        )
        result = self.run_router(diff)
        self.assertEqual(result["selected_skills"], ["android-code-review-expert"])
        self.assertEqual(result["change_size"], "SMALL")
        self.assertEqual(result["risk_level"], "LOW")
        self.assertIn("UI", result["detected_features"])
        self.assertNotIn("code-review", result["selected_skills"])
        self.assertEqual(result["final_result"]["secondary"], [])

    # 2) Network-only
    def test_network_only_change(self):
        added = [
            "val client = OkHttpClient.Builder()",
            "    .connectTimeout(30, TimeUnit.SECONDS)",
            "    .retryOnConnectionFailure(true)",
            "    .build()",
            "val request = Request.Builder().url(\"https://api.example.com/v1/items\").build()",
            "val response = client.newCall(request).execute()",
            "val body = response.body?.string()",
            "val retry = 3",
            "val timeout = 30",
        ] + [f"val line{i} = {i}" for i in range(45)]
        diff = unified("app/src/main/java/com/x/network/ApiClient.kt", added=added)
        result = self.run_router(diff)
        self.assertEqual(result["final_result"]["primary"], "android-code-review-expert")
        self.assertIn("diagnosing-bugs", result["final_result"]["secondary"])
        self.assertEqual(result["risk_level"], "MEDIUM")
        self.assertIn("NETWORK", result["detected_features"])

    # 3) Repository
    def test_repository_change(self):
        added = [
            "val api = retrofit.create(ApiService::class.java)",
            "suspend fun load(id: String): User? = cache[id] ?: api.user(id)",
            "cache[id] = user",
            "val ttl = 60_000L",
        ] + [f"val r{i} = api.call({i})" for i in range(50)]
        diff = unified("app/src/main/java/com/x/repository/UserRepository.kt", added=added)
        result = self.run_router(diff)
        self.assertEqual(result["final_result"]["primary"], "android-code-review-expert")
        self.assertIn("CACHE", result["detected_features"])
        self.assertIn("NETWORK", result["detected_features"])
        self.assertTrue(result["selected_skills"])

    # 4) Background Worker — overlap 제거 포함
    def test_background_worker_change(self):
        added = [
            "import androidx.work.Worker",
            "class SyncWorker : Worker() {",
            "    private val mutex = Mutex()",
            "    override fun doWork(): Result {",
            "        startForeground(1, notification)",
            "        val thread = Thread { sync() }",
            "        thread.start()",
            "        synchronized(this) { counter += 1 }",
            "        return Result.success()",
            "    }",
            "    override fun onStopped() { cleanup() }",
            "}",
            "val executor = Executors.newFixedThreadPool(2)",
            "val atomic = AtomicInteger(0)",
            "val semaphore = Semaphore(1)",
            "lifecycleScope.launch { collect() }",
        ] + [f"val job{i} = Job()" for i in range(45)]
        diff = unified("app/src/main/java/com/x/service/SyncWorker.kt", added=added)
        result = self.run_router(diff)
        self.assertEqual(result["final_result"]["primary"], "android-code-review-expert")
        self.assertIn("android-quality-audit", result["skipped_skills"])
        self.assertIn("overlap_group", result["skip_reason"]["android-quality-audit"])
        self.assertEqual(len(result["overlap_removed"]), 1)
        self.assertEqual(result["overlap_removed"][0]["kept"], "android-code-review-expert")
        self.assertEqual(result["overlap_removed"][0]["penalty"], -30)

    # 5) Download / Concurrency
    def test_download_concurrency_change(self):
        added = [
            "val manager = context.getSystemService(DownloadManager::class.java)",
            "val request = DownloadManager.Request(uri)",
            "manager.enqueue(request)",
            "val input = URL(url).openStream()",
            "val executor = Executors.newFixedThreadPool(4)",
            "var resume = 0L",
            "val chunk = 8192",
            "val range = \"bytes=$resume-\"",
        ] + [f"val done{i} = chunk * {i}" for i in range(40)]
        diff = unified("app/src/main/java/com/x/download/DownloadTask.kt", added=added)
        result = self.run_router(diff)
        self.assertEqual(result["final_result"]["primary"], "android-code-review-expert")
        self.assertIn("DOWNLOAD", result["detected_features"])
        self.assertIn("CONCURRENCY", result["detected_features"])
        self.assertIn("diagnosing-bugs", result["final_result"]["secondary"])

    # 6) UI + Network mixed
    def test_ui_network_mixed_change(self):
        ui = unified(
            "app/src/main/java/com/x/ui/ReaderScreen.kt",
            added=[
                "@Composable",
                "fun Reader(viewModel: ReaderViewModel) {",
                "    Modifier.fillMaxSize()",
                "    Text(text = viewModel.uiState.value)",
                "}",
            ],
        )
        net = unified(
            "app/src/main/java/com/x/network/ApiClient.kt",
            added=[
                "val client = OkHttpClient.Builder().connectTimeout(10, SECONDS).build()",
                "val response = client.newCall(request).execute()",
                "val retry = 3",
                "val timeout = 10",
            ] + [f"val n{i} = response.code + {i}" for i in range(30)],
        )
        result = self.run_router(ui + net)
        self.assertIn("UI", result["detected_features"])
        self.assertIn("NETWORK", result["detected_features"])
        self.assertEqual(result["final_result"]["primary"], "android-code-review-expert")
        self.assertIn("diagnosing-bugs", result["final_result"]["secondary"])
        self.assertLessEqual(len(result["selected_skills"]), 2)

    # 7) Documentation-only
    def test_documentation_only_change(self):
        added = [
            "# 설치",
            "## 실행",
            "python3 -m http.server 8080",
            "## 테스트",
            "python3 -m unittest discover",
            "## 배포",
            "main push",
        ]
        diff = unified("docs/guide.md", added=added)
        result = self.run_router(diff)
        self.assertTrue(result["documentation_only"])
        self.assertEqual(result["selected_skills"], ["docs-light-review"])
        self.assertNotIn("android-code-review-expert", result["selected_skills"])
        self.assertIn("verification-before-completion", result["skipped_skills"])
        self.assertIn("documentation_policy", result["skip_reason"]["verification-before-completion"])

    # 8) Resource-only
    def test_resource_only_change(self):
        strings = unified(
            "app/src/main/res/values/strings.xml",
            added=["<resources>", "<string name=\"app_name\">Reader</string>", "</resources>"],
        )
        result = self.run_router(strings)
        self.assertTrue(result["resource_only"])
        self.assertEqual(result["selected_skills"], [])
        self.assertEqual(result["final_result"]["fallback"], "basic_review")
        self.assertIsNone(result["final_result"]["primary"])
        self.assertTrue(all("resource_policy" in reason for reason in result["skip_reason"].values()))

    # 9) Security-sensitive
    def test_security_sensitive_change(self):
        diff = unified(
            "app/src/main/java/com/x/network/AuthInterceptor.kt",
            added=[
                "class AuthInterceptor(private val session: Session) : Interceptor {",
                "    val token = session.refreshToken()",
                "    val request = chain.request().newBuilder()",
                "        .header(\"Authorization\", \"Bearer abcdef1234567890abcdef\")",
                "        .build()",
                "}",
                "private const val API_KEY = \"sk-live-9f8e7d6c5b4a\"",
                "fun login(password: String) { authenticate(password) }",
            ],
        )
        result = self.run_router(diff)
        self.assertEqual(result["risk_level"], "HIGH")
        self.assertIn("security-review", result["selected_skills"])
        self.assertGreaterEqual(result["diff"]["redactions"], 2)

    def test_security_escalation_in_documentation(self):
        diff = unified(
            "docs/setup.md",
            added=["# 설정", "OPENAI_API_KEY=sk-proj-abcdef1234567890", "끝"],
        )
        result = self.run_router(diff)
        self.assertTrue(result["documentation_only"])
        self.assertEqual(result["final_result"]["primary"], "docs-light-review")
        self.assertIn("security-review", result["selected_skills"])
        self.assertTrue(result["security_escalation"]["triggered"])

    # 10) Dependency change
    def test_dependency_change(self):
        added = [
            "plugins { id 'com.android.application' }",
            "android { compileSdk 35 }",
            "dependencies {",
            "    implementation 'androidx.core:core-ktx:1.15.0'",
            "    implementation 'com.squareup.okhttp3:okhttp:4.12.0'",
            "    implementation 'androidx.work:work-runtime-ktx:2.10.0'",
            "}",
            "val version = \"1.2.0\"",
        ] + [f"implementation 'lib{i}:{i}.0'" for i in range(12)]
        diff = unified("app/build.gradle", added=added)
        result = self.run_router(diff)
        self.assertIn("DEPENDENCY", result["detected_features"])
        self.assertEqual(result["final_result"]["primary"], "android-code-review-expert")
        self.assertIn("github_pr_merge_readiness", result["selected_skills"])

    # 결정론적 재현성
    def test_determinism(self):
        diff = unified(
            "app/src/main/java/com/x/ui/ReaderScreen.kt",
            added=["@Composable", "fun Reader() { Text(\"x\") }", "val retry = 3"],
        )
        first = self.run_router(diff)
        second = self.run_router(diff)
        self.assertEqual(json.dumps(first, sort_keys=True), json.dumps(second, sort_keys=True))
        self.assertEqual(first["diff"]["sha256"], second["diff"]["sha256"])

    # Secret Redaction
    def test_secret_redaction(self):
        secret = "sk-live-9f8e7d6c5b4a"
        diff = unified(
            "docs/setup.md",
            added=[f"API_KEY={secret}", "Authorization: Bearer abcdefghijklmnop1234"],
        )
        log_path = self.tmp / "decision.json"
        result = self.run_router(diff)
        router.write_log(log_path, result)
        payload = log_path.read_text(encoding="utf-8")
        self.assertNotIn(secret, payload)
        self.assertNotIn("abcdefghijklmnop1234", payload)
        self.assertNotIn(secret, json.dumps(result, ensure_ascii=False))
        redacted, count = router.redact(f"API_KEY={secret}\nAuthorization: Bearer abcdefghijklmnop1234")
        self.assertIn("[REDACTED]", redacted)
        self.assertGreaterEqual(count, 2)

    # Token Budget: 예산 초과 시 Secondary 후순위 제거
    def test_token_budget_reduces_secondary(self):
        added = ["@Composable", "fun Reader() {", "    Text(\"x\")", "}"]
        net = ["val client = OkHttpClient().newCall(req).execute()", "val retry = 3"]
        diff = unified("app/src/main/java/com/x/ui/ReaderScreen.kt", added=added + net * 6)
        result = self.run_router(diff, budget=2500)
        self.assertEqual(len(result["selected_skills"]), 1)
        self.assertLessEqual(result["token_budget"]["used_pct"], 100)
        steps = [action["step"] for action in result["token_budget"]["actions"]]
        self.assertIn("secondary_demoted", steps)

    def test_token_budget_removal_order(self):
        def entry(sid, cost, conf, risk):
            return {"skill_id": sid, "token_cost": cost, "risk_level": risk,
                    "score": {"total": conf * 100, "overlap_penalty": 0}}
        selected = [
            entry("primary", 1000, 1.0, "high"),
            entry("low-conf", 500, 0.50, "high"),
            entry("low-risk", 500, 0.80, "low"),
            entry("secondary", 500, 0.90, "high"),
        ]
        remaining, actions, total, over = router.apply_budget(selected, budget=1200, overhead=400)
        self.assertEqual([a["step"] for a in actions],
                         ["low_confidence", "low_risk", "secondary_demoted", "diff_scope_minimized"])
        self.assertEqual([s["skill_id"] for s in remaining], ["primary"])
        self.assertTrue(over)
        self.assertEqual(total, 1400)

    # Human Override
    def test_human_override_force_select_and_skip(self):
        diff = unified(
            "app/src/main/java/com/x/ui/ReaderScreen.kt",
            added=["@Composable", "fun Reader() { Text(\"x\") }"],
        )
        result = self.run_router(
            diff,
            overrides=["FORCE_SELECT:diagnosing-bugs:동시성 수정 포함",
                       "FORCE_SKIP:android-code-review-expert"],
        )
        self.assertEqual(result["selected_skills"], ["diagnosing-bugs"])
        kinds = {(o["override_type"], o["skill"], o["result"]) for o in result["human_override"]}
        self.assertIn(("FORCE_SELECT", "diagnosing-bugs", "applied"), kinds)
        self.assertIn(("FORCE_SKIP", "android-code-review-expert", "applied"), kinds)
        self.assertEqual(result["human_override"][0]["router_version"], router.ROUTER_VERSION)

    def test_human_override_replace(self):
        diff = unified("app/src/main/java/com/x/ui/ReaderScreen.kt", added=["@Composable", "Text(\"x\")"])
        result = self.run_router(
            diff, overrides=["REPLACE:android-code-review-expert=android-quality-audit:APK 품질 확인"]
        )
        self.assertEqual(result["selected_skills"], ["android-quality-audit"])
        self.assertEqual(result["human_override"][0]["replaces"], "android-code-review-expert")

    def test_human_override_unknown_skill_rejected(self):
        diff = unified("app/src/main/java/com/x/ui/ReaderScreen.kt", added=["Text(\"x\")"])
        result = self.run_router(diff, overrides=["FORCE_SELECT:no-such-skill:테스트"])
        self.assertEqual(result["human_override"][0]["result"], "rejected")
        self.assertNotIn("no-such-skill", result["selected_skills"])

    # 레지스트리 무결성
    def test_registry_integrity(self):
        required = {
            "team-qa-rules", "android-quality-audit", "android-code-review-expert", "code-review",
            "github_pr_merge_readiness", "web-design-guidelines", "workers-best-practices",
            "diagnosing-bugs", "tdd", "verification-before-completion", "security-review",
            "docs-light-review",
        }
        ids = [s["skill_id"] for s in REG["skills"]]
        self.assertEqual(len(ids), len(set(ids)))
        self.assertTrue(required.issubset(set(ids)))
        self.assertEqual(REG["skill_registry_version"], router.SKILL_REGISTRY_VERSION)
        for skill in REG["skills"]:
            self.assertGreater(skill["token_cost"], 0)
            self.assertIn(skill["risk_level"], ("low", "medium", "high"))

    # 콘솔 출력 형식
    def test_console_format(self):
        diff = unified("app/src/main/java/com/x/ui/ReaderScreen.kt", added=["@Composable", "Text(\"x\")"])
        result = self.run_router(diff)
        text = router.format_console(result, REG)
        for line in ("Router Result", "Primary:", "Secondary:", "Confidence:", "Risk:",
                     "Estimated Tokens:", "Actual Tokens: null", "Reason:"):
            self.assertIn(line, text)

    # 빈 diff → fallback
    def test_empty_diff(self):
        result = self.run_router("")
        self.assertEqual(result["selected_skills"], [])
        self.assertEqual(result["final_result"]["fallback"], "basic_review")
        self.assertEqual(result["change_size"], "SMALL")

    # RTK는 필수 의존성이 아니다
    def test_rtk_fallback(self):
        plain, used = router.resolve_git_argv("diff", rtk_available=False)
        self.assertEqual(plain[:2], ["git", "diff"])
        self.assertFalse(used)
        with_rtk, used_rtk = router.resolve_git_argv("diff", rtk_available=True)
        self.assertEqual(with_rtk[0], "rtk")
        self.assertTrue(used_rtk)
        off, used_off = router.resolve_git_argv("diff", rtk_available=True, rtk_mode="off")
        self.assertEqual(off[0], "git")
        self.assertFalse(used_off)

    # diff 파서: 새 파일/삭제 파일
    def test_parse_diff_new_and_deleted(self):
        text = (
            "diff --git a/docs/new.md b/docs/new.md\n--- /dev/null\n+++ b/docs/new.md\n@@ -0,0 +1,2 @@\n+a\n+b\n"
            "diff --git a/old.kt b/old.kt\n--- a/old.kt\n+++ /dev/null\n@@ -1,1 +0,0 @@\n-class Old\n"
        )
        files = router.parse_diff(text)
        self.assertEqual([f["path"] for f in files], ["docs/new.md", "old.kt"])
        self.assertTrue(files[0]["is_new"])
        self.assertTrue(files[1]["is_deleted"])

    # 기존 ai-office 파일 무변경 (skill_router/ 추가분만 untracked)
    def test_existing_files_unmodified(self):
        proc = subprocess.run(["git", "-C", str(REPO_ROOT), "status", "--porcelain"],
                              capture_output=True, text=True, check=False)
        if proc.returncode != 0:
            self.skipTest("git 저장소가 아님")
        for line in proc.stdout.splitlines():
            path = line[3:].strip()
            self.assertTrue(line.startswith("??") and path.startswith("skill_router"),
                            f"기존 파일이 수정됨: {line}")


if __name__ == "__main__":
    unittest.main()

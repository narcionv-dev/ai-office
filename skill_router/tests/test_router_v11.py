#!/usr/bin/env python3
"""Skill Router v1.1.0 신규 회귀 테스트.

실행: python3 -m unittest discover -s skill_router/tests -v
- diff 크기 상한(MAX_DIFF_BYTES) 안전 절단 · truncated: true
- --git-diff '-' 리비전 즉시 거부 · subprocess timeout 15초
- has_secret_signal/route 중복 redact 제거
- 주석·리소스 문자열 오탐 방지 · 문서 허용 특징 · 순수 삭제 파일 · +변경 중심
- --metrics 집계 · --log-jsonl 누적
"""

import contextlib
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve()
SKILL_ROUTER_DIR = HERE.parents[1]
REPO_ROOT = HERE.parents[2]
sys.path.insert(0, str(SKILL_ROUTER_DIR))

import router  # noqa: E402

REG = router.load_registry()

ANDROID_FILES = {
    "settings.gradle": "rootProject.name = 'probe'\n",
    "app/build.gradle": "android { compileSdk 35 }\n",
    "app/src/main/java/com/x/ui/HelpScreen.kt": "class HelpScreen\n",
    "app/src/main/java/com/x/network/ApiClient.kt": "class ApiClient\n",
    "app/src/main/res/values/strings.xml": "<resources>\n</resources>\n",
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


class V11Base(unittest.TestCase):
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

    def run_main(self, argv):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = router.main(argv)
        return code, out.getvalue(), err.getvalue()


# --------------------------------------------------------------------------- 버전


class VersionTest(V11Base):
    def test_router_version_is_1_1_0(self):
        self.assertEqual(router.ROUTER_VERSION, "1.1.0")
        result = self.run_router("")
        self.assertEqual(result["router_version"], "1.1.0")


# --------------------------------------------------------------------------- 크기 상한


class SizeLimitTest(V11Base):
    def test_route_truncates_over_max_diff_bytes(self):
        big = unified(
            "app/src/main/java/com/x/network/ApiClient.kt",
            added=[f"val line{i} = OkHttpClient() // {i:03d}" for i in range(120)],
        )
        self.assertGreater(len(big.encode("utf-8")), 2048)
        with mock.patch.object(router, "MAX_DIFF_BYTES", 2048):
            result = self.run_router(big)
        self.assertTrue(result["truncated"])
        self.assertTrue(result["diff"]["truncated"])

    def test_small_diff_not_truncated(self):
        diff = unified("app/src/main/java/com/x/ui/HelpScreen.kt", added=["@Composable", "Text(\"x\")"])
        result = self.run_router(diff)
        self.assertFalse(result["truncated"])
        self.assertFalse(result["diff"]["truncated"])

    def test_truncate_diff_cuts_on_line_boundary(self):
        text = "a" * 50 + "\n" + "b" * 50 + "\n" + "c" * 50 + "\n"
        cut, truncated = router.truncate_diff(text, max_bytes=70)
        self.assertTrue(truncated)
        self.assertTrue(cut.endswith("\n"))
        self.assertEqual(cut, "a" * 50 + "\n")
        same, not_cut = router.truncate_diff("short\n", max_bytes=70)
        self.assertFalse(not_cut)
        self.assertEqual(same, "short\n")

    def test_read_diff_file_truncates(self):
        path = self.tmp / "big.diff"
        path.write_text("x" * 60 + "\n" + "y" * 60 + "\n" + "z" * 60 + "\n", encoding="utf-8")
        text, truncated = router.read_diff_file(path, max_bytes=100)
        self.assertTrue(truncated)
        self.assertLessEqual(len(text.encode("utf-8")), 100)
        self.assertTrue(text.endswith("\n"))
        small = self.tmp / "small.diff"
        small.write_text("ok\n", encoding="utf-8")
        text2, truncated2 = router.read_diff_file(small, max_bytes=100)
        self.assertFalse(truncated2)
        self.assertEqual(text2, "ok\n")

    def test_snippet_cap(self):
        entries = [{"added": ["x" * 10] * 5, "removed": []}]
        snippet = router._snippet(entries, max_chars=25)
        self.assertLessEqual(len(snippet), 25)
        self.assertEqual(len(snippet), 25)

    def test_cli_diff_file_sets_truncated_flag(self):
        big = unified("app/src/main/java/com/x/network/ApiClient.kt",
                      added=[f"val line{i} = OkHttpClient()" for i in range(80)])
        path = self.tmp / "big.diff"
        path.write_text(big, encoding="utf-8")
        with mock.patch.object(router, "MAX_DIFF_BYTES", 1024):
            code, out, _ = self.run_main(["--repo", str(self.repo), "--diff-file", str(path),
                                          "--json", "--now", "2026-12-29T07:00:00+09:00"])
        self.assertEqual(code, 0)
        payload = json.loads(out)
        self.assertTrue(payload["truncated"])
        self.assertTrue(payload["diff"]["truncated"])


# --------------------------------------------------------------------------- git 안전


class GitSafetyTest(V11Base):
    def test_resolve_git_argv_rejects_dash_rev(self):
        with self.assertRaises(ValueError):
            router.resolve_git_argv("diff", rev="-p", rtk_available=False)
        with self.assertRaises(ValueError):
            router.resolve_git_argv("diff", rev="--output=/tmp/pwn", rtk_available=False)

    def test_read_git_diff_rejects_dash_without_subprocess(self):
        with mock.patch.object(router.subprocess, "Popen") as popen:
            with self.assertRaises(ValueError):
                router.read_git_diff(self.repo, rev="--output=/tmp/pwn", rtk_mode="off")
        popen.assert_not_called()

    def test_git_diff_uses_popen_and_bounded_read(self):
        fake = _FakePopenProc(out=b"")
        with mock.patch.object(router.subprocess, "Popen", return_value=fake) as popen, \
                mock.patch.object(router.threading, "Timer", wraps=threading.Timer) as timer:
            out, used = router.read_git_diff(self.repo, rev="HEAD", rtk_mode="off")
        self.assertEqual(out, "")
        self.assertFalse(used)
        self.assertIs(popen.call_args.kwargs["stdout"], subprocess.PIPE)
        self.assertIs(popen.call_args.kwargs["stderr"], subprocess.PIPE)
        fake.stdout.read.assert_called_once_with(router.MAX_DIFF_BYTES + 1)
        fake.terminate.assert_not_called()
        self.assertEqual(router.GIT_DIFF_TIMEOUT_S, 15)
        self.assertEqual(timer.call_args.args[0], 15)

    def test_git_diff_over_limit_terminates_process(self):
        fake = _FakePopenProc(out=b"a" * 17)
        with mock.patch.object(router, "MAX_DIFF_BYTES", 16), \
                mock.patch.object(router.subprocess, "Popen", return_value=fake):
            out, used = router.read_git_diff(self.repo, rev="HEAD", rtk_mode="off")
        self.assertFalse(used)
        self.assertEqual(out, "a" * 17)
        fake.stdout.read.assert_called_once_with(17)
        fake.terminate.assert_called_once()

    def test_git_diff_bounded_read_from_real_big_diff(self):
        if not shutil.which("git"):
            self.skipTest("git 없음")
        repo = self.tmp / "bigrepo"
        repo.mkdir()
        big = repo / "big.txt"
        big.write_text("old\n", encoding="utf-8")
        for args in (["init", "-q"], ["add", "."],
                     ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "init"]):
            subprocess.run(["git", "-C", str(repo), *args], capture_output=True, text=True, check=True)
        big.write_text("".join(f"line {i:05d} 0123456789abcdef\n" for i in range(4000)), encoding="utf-8")
        with mock.patch.object(router, "MAX_DIFF_BYTES", 4096):
            text, used = router.read_git_diff(repo, rtk_mode="off")
            self.assertFalse(used)
            raw = text.encode("utf-8")
            self.assertGreater(len(raw), 4096)
            self.assertLessEqual(len(raw), 4097)
            code, out, _ = self.run_main(["--repo", str(repo), "--git-diff", "--rtk", "off",
                                          "--json", "--now", "2026-12-29T07:00:00+09:00"])
        self.assertEqual(code, 0)
        payload = json.loads(out)
        self.assertTrue(payload["truncated"])
        self.assertTrue(payload["diff"]["truncated"])
        self.assertGreater(payload["diff"]["changed_lines"], 0)

    @unittest.skipIf(os.name == "nt", "POSIX 셸 스크립트 필요")
    def test_git_diff_timeout_kills_and_raises_runtime_error(self):
        bin_dir = self.tmp / "fakebin"
        bin_dir.mkdir()
        fake_git = bin_dir / "git"
        fake_git.write_text("#!/bin/sh\nexec sleep 30\n", encoding="utf-8")
        fake_git.chmod(0o755)
        env = dict(os.environ)
        env["PATH"] = str(bin_dir) + os.pathsep + env.get("PATH", "")
        start = time.monotonic()
        with mock.patch.dict(os.environ, env):
            with self.assertRaises(RuntimeError) as ctx:
                router.read_git_diff(self.repo, rev="HEAD", rtk_mode="off", timeout=0.3)
        self.assertIn("시간 초과", str(ctx.exception))
        self.assertLess(time.monotonic() - start, 5.0)

    def test_cli_rejects_dash_git_diff(self):
        code, _, err = self.run_main(["--repo", str(self.repo), "--git-diff=--output=/tmp/pwn",
                                      "--rtk", "off"])
        self.assertEqual(code, 2)
        self.assertIn("git 리비전", err)


class _FakePopenProc:
    """subprocess.Popen 대역 — stdout/stderr는 BytesIO 대신 Mock.read를 쓴다."""

    def __init__(self, out=b"", err=b"", code=0):
        self.stdout = mock.Mock()
        self.stdout.read.return_value = out
        self.stderr = mock.Mock()
        self.stderr.read.return_value = err
        self.returncode = code
        self.terminate = mock.Mock()
        self.kill = mock.Mock()
        self.wait = mock.Mock(return_value=code)


# --------------------------------------------------------------------------- redact 중복 제거


class RedactOnceTest(V11Base):
    def test_route_redacts_once(self):
        diff = unified("app/src/main/java/com/x/network/ApiClient.kt",
                       added=['private const val API_KEY = "sk-live-9f8e7d6c5b4a"'])
        with mock.patch.object(router, "redact", wraps=router.redact) as spy:
            result = self.run_router(diff)
        self.assertEqual(spy.call_count, 1)
        self.assertTrue(result["diff"]["secret_signal"])
        self.assertGreaterEqual(result["diff"]["redactions"], 1)

    def test_has_secret_signal_uses_redact_count(self):
        with mock.patch.object(router, "redact", return_value=("x", 0)) as spy:
            self.assertFalse(router.has_secret_signal("anything"))
        self.assertEqual(spy.call_count, 1)
        with mock.patch.object(router, "redact", return_value=("x", 2)) as spy:
            self.assertTrue(router.has_secret_signal("anything"))
        self.assertEqual(spy.call_count, 1)

    def test_redact_count_matches_legacy_expectation(self):
        redacted, count = router.redact(
            "API_KEY=sk-live-9f8e7d6c5b4a\nAuthorization: Bearer abcdefghijklmnop1234"
        )
        self.assertGreaterEqual(count, 2)
        self.assertNotIn("sk-live-9f8e7d6c5b4a", redacted)
        self.assertNotIn("abcdefghijklmnop1234", redacted)


# --------------------------------------------------------------------------- 오탐 방지


class FeaturePrecisionTest(V11Base):
    def test_comment_and_resource_strings_not_network_or_test(self):
        diff = unified(
            "app/src/main/java/com/x/ui/HelpScreen.kt",
            added=[
                "/**",
                " * 도움말 화면. OkHttp timeout/retry 정책은 별도 문서 참고 (unittest 로 검증).",
                " */",
                "// TODO: OkHttp retry/timeout — unittest 케이스 추가",
                "@Composable",
                "fun Help(viewModel: HelpViewModel) {",
                "    Modifier.fillMaxSize()",
                "    Text(text = viewModel.uiState.value)",
                "}",
            ],
        ) + unified(
            "app/src/main/res/values/strings.xml",
            added=["<resources>", '    <string name="retry">Retry</string>',
                   '    <string name="timeout_hint">timeout</string>', "</resources>"],
        )
        result = self.run_router(diff)
        self.assertNotIn("NETWORK", result["detected_features"])
        self.assertNotIn("TEST", result["detected_features"])
        self.assertIn("UI", result["detected_features"])
        self.assertIn("STATE", result["detected_features"])
        self.assertIn("RESOURCE", result["detected_features"])
        self.assertEqual(result["risk_level"], "LOW")
        self.assertEqual(result["selected_skills"], ["android-code-review-expert"])
        self.assertEqual(result["change_size"], "SMALL")

    def test_strip_comments_c_like_keeps_strings(self):
        lines = [
            "// OkHttp retry",
            "val x = 1 // unittest",
            "/* block okhttp",
            " * timeout",
            " */",
            'val ok = "https://api.example.com"',
            'val inline = "// not comment" // real comment',
        ]
        cleaned = router._strip_comments(lines, ".kt")
        self.assertEqual(cleaned, [
            "val x = 1",
            'val ok = "https://api.example.com"',
            'val inline = "// not comment"',
        ])

    def test_strip_comments_hash_sql_html(self):
        self.assertEqual(router._strip_comments(["# okhttp", "x = 1 # unittest", "y = '# not'"], ".py"),
                         ["x = 1", "y = '# not'"])
        self.assertEqual(router._strip_comments(["-- retry timeout", "SELECT 1"], ".sql"),
                         ["SELECT 1"])
        self.assertEqual(router._strip_comments(["<!-- okhttp -->", '<div class="retry">x</div>'], ".html"),
                         ['<div class="retry">x</div>'])

    def test_resource_xml_strings_ignored(self):
        diff = unified(
            "app/src/main/res/values/strings.xml",
            added=["<resources>",
                   '    <string name="retry">Retry timeout okhttp unittest</string>',
                   "</resources>"],
        )
        result = self.run_router(diff)
        self.assertEqual(list(result["detected_features"].keys()), ["RESOURCE"])
        self.assertTrue(result["resource_only"])
        self.assertEqual(result["selected_skills"], [])
        self.assertEqual(result["risk_level"], "LOW")

    def test_documentation_content_allowlist(self):
        diff = unified(
            "docs/guide.md",
            added=["# 안내", "OkHttp retry timeout password jwt 인증",
                   "python3 -m unittest discover", "npm ci"],
        )
        result = self.run_router(diff)
        features = result["detected_features"]
        for feature in ("NETWORK", "SECURITY", "AUTH", "UI"):
            self.assertNotIn(feature, features)
        self.assertIn("DOCUMENTATION", features)
        self.assertIn("TEST", features)
        self.assertIn("CI", features)
        self.assertTrue(result["documentation_only"])
        self.assertEqual(result["selected_skills"], ["docs-light-review"])

    def test_added_lines_only_for_non_risk_and_pure_deletion_kept(self):
        # 추가(+)가 있으면 비위험 특징은 +라인만, 위험 특징(RISK_FEATURES)은 -라인에서도 판정한다.
        mixed = unified(
            "app/src/main/java/com/x/ui/HelpScreen.kt",
            added=["@Composable", 'fun Help() { Text("도움") }'],
            removed=["val retry = 3", "val timeout = 10"],
        )
        mixed_result = self.run_router(mixed)
        self.assertIn("UI", mixed_result["detected_features"])
        self.assertIn("NETWORK", mixed_result["detected_features"])

        deletion_only = unified(
            "app/src/main/java/com/x/network/ApiClient.kt",
            removed=["val client = OkHttpClient().newCall(request)", "val retry = 3"],
        )
        deletion_result = self.run_router(deletion_only)
        self.assertIn("NETWORK", deletion_result["detected_features"])

    def test_pure_deletion_removed_lines_not_used_when_added_exists(self):
        # 비위험 특징(UI·STATE)은 +라인이 있으면 -라인을 쓰지 않는다(오탐 제거 유지).
        # 위험 특징(RISK_FEATURES)은 -라인에서도 판정한다 — 아래 회귀 테스트 참조.
        diff = unified(
            "app/src/main/java/com/x/ui/HelpScreen.kt",
            added=["val ok = 1"],
            removed=["@Composable", 'fun OldHelp() { Text("옛 도움") }',
                     "val vm: ViewModel = get()"],
        )
        result = self.run_router(diff)
        self.assertNotIn("UI", result["detected_features"])
        self.assertNotIn("STATE", result["detected_features"])
        self.assertEqual(result["risk_level"], "LOW")

    def test_removed_risk_feature_still_detected_with_added_line(self):
        # 삭제(-) 라인의 위험 특징(NETWORK 등)은 +라인이 있어도 놓치지 않는다.
        diff = unified(
            "app/src/main/java/com/x/ui/HelpScreen.kt",
            added=["val ok = 1"],
            removed=["val client = OkHttpClient().newCall(request)", "val retry = 3"],
        )
        result = self.run_router(diff)
        self.assertIn("NETWORK", result["detected_features"])
        self.assertEqual(result["risk_level"], "MEDIUM")

    def test_removed_security_auth_lines_with_unrelated_addition(self):
        # 차단 결함 회귀: 인증/보안 코드 삭제 + 무관한 1줄 추가 → risk HIGH · security-review 호출.
        diff = unified(
            "app/src/main/java/com/x/ui/HelpScreen.kt",
            added=["val ok = 1"],
            removed=[
                "session.authenticate()",
                "encrypt(payload)",
                'val cipher = Cipher.getInstance("AES")',
                "authorization = true",
            ],
        )
        result = self.run_router(diff)
        self.assertIn("SECURITY", result["detected_features"])
        self.assertIn("AUTH", result["detected_features"])
        self.assertEqual(result["risk_level"], "HIGH")
        self.assertEqual(result["final_result"]["primary"], "security-review")
        self.assertIn("security-review", result["selected_skills"])


# --------------------------------------------------------------------------- metrics / JSONL


class MetricsTest(V11Base):
    def _record(self, tokens, skills, overrides=None, overlap=None):
        return {
            "estimated_tokens": tokens,
            "selected_skills": list(skills),
            "human_override": overrides or [],
            "overlap_removed": overlap or [],
        }

    def test_compute_metrics(self):
        records = [
            self._record(1000, ["a"], overlap=[{"skill": "b"}]),
            self._record(3000, ["a", "b"], overrides=[{"override_type": "FORCE_SELECT",
                                                        "skill": "c", "result": "applied"}]),
            self._record(2000, [], overrides=[{"override_type": "FORCE_SELECT",
                                               "skill": "x", "result": "rejected"}]),
            self._record(2000, ["a"], overrides=[{"override_type": "FORCE_SKIP",
                                                  "skill": "z", "result": "noop"}]),
        ]
        metrics = router.compute_metrics(records, invalid_lines=1)
        self.assertEqual(metrics["total_decisions"], 4)
        self.assertEqual(metrics["human_overrides"], 1)
        self.assertEqual(metrics["override_rate"], 0.25)
        self.assertEqual(metrics["avg_estimated_tokens"], 2000.0)
        self.assertEqual(metrics["avg_skills_selected"], 1.0)
        self.assertEqual(metrics["overlap_removed_total"], 1)
        self.assertEqual(metrics["invalid_lines"], 1)

    def test_compute_metrics_empty(self):
        metrics = router.compute_metrics([])
        self.assertEqual(metrics["total_decisions"], 0)
        self.assertEqual(metrics["override_rate"], 0.0)
        self.assertEqual(metrics["avg_estimated_tokens"], 0.0)
        self.assertEqual(metrics["avg_skills_selected"], 0.0)
        self.assertEqual(metrics["overlap_removed_total"], 0)
        self.assertIn("Total Decisions: 0", router.format_metrics(metrics))

    def test_log_jsonl_append_and_cli_metrics(self):
        path = self.tmp / "decisions.jsonl"
        diff = unified("app/src/main/java/com/x/ui/HelpScreen.kt",
                       added=["@Composable", "fun Help() { Text(\"x\") }"])
        first = self.run_router(diff)
        second = self.run_router(
            diff, overrides=["FORCE_SELECT:diagnosing-bugs:수동 승격"],
        )
        router.append_jsonl(path, first)
        router.append_jsonl(path, second)
        with open(path, "a", encoding="utf-8") as fh:
            fh.write("not-json\n")
            fh.write("\n")
        lines = [line for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
        self.assertEqual(len(lines), 3)
        self.assertEqual(json.loads(lines[0])["router_version"], "1.1.0")

        code, out, _ = self.run_main(["--repo", str(self.repo), "--metrics", str(path), "--json"])
        self.assertEqual(code, 0)
        metrics = json.loads(out)
        self.assertEqual(metrics["total_decisions"], 2)
        self.assertEqual(metrics["human_overrides"], 1)
        self.assertEqual(metrics["override_rate"], 0.5)
        self.assertEqual(metrics["invalid_lines"], 1)
        expected_avg = round((first["estimated_tokens"] + second["estimated_tokens"]) / 2, 1)
        self.assertEqual(metrics["avg_estimated_tokens"], expected_avg)
        expected_skills = round((len(first["selected_skills"]) + len(second["selected_skills"])) / 2, 2)
        self.assertEqual(metrics["avg_skills_selected"], expected_skills)

        code, out, _ = self.run_main(["--repo", str(self.repo), "--metrics", str(path)])
        self.assertEqual(code, 0)
        for label in ("Router Metrics", "Total Decisions: 2", "Human Overrides: 1",
                      "Override Rate: 50.0%", "Avg Estimated Tokens:", "Avg Skills Selected:",
                      "Overlap Removed Total:", "Invalid Lines: 1"):
            self.assertIn(label, out)

    def test_cli_log_jsonl_writes_line_per_run(self):
        path = self.tmp / "log.jsonl"
        diff_path = self.tmp / "one.diff"
        diff_path.write_text(
            unified("app/src/main/java/com/x/ui/HelpScreen.kt", added=["@Composable", "Text(\"x\")"]),
            encoding="utf-8",
        )
        for _ in range(2):
            code, _, _ = self.run_main(["--repo", str(self.repo), "--diff-file", str(diff_path),
                                        "--log-jsonl", str(path), "--now", "2026-12-29T07:00:00+09:00"])
            self.assertEqual(code, 0)
        lines = [line for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
        self.assertEqual(len(lines), 2)
        record = json.loads(lines[0])
        self.assertIn("selected_skills", record)
        self.assertEqual(record["generated_at"], "2026-12-29T07:00:00+09:00")

    def test_cli_metrics_missing_file_returns_2(self):
        code, _, err = self.run_main(["--repo", str(self.repo),
                                      "--metrics", str(self.tmp / "nope.jsonl")])
        self.assertEqual(code, 2)
        self.assertIn("--metrics", err)

    def test_cli_log_jsonl_bad_path_returns_2_without_traceback(self):
        diff_path = self.tmp / "one.diff"
        diff_path.write_text(
            unified("app/src/main/java/com/x/ui/HelpScreen.kt", added=["val ok = 1"]),
            encoding="utf-8",
        )
        as_dir = self.tmp / "as_dir"
        as_dir.mkdir()
        blocker = self.tmp / "not_a_dir"
        blocker.write_text("x", encoding="utf-8")
        for option in ("--log-jsonl", "--log-file"):
            for target in (as_dir, blocker / "log.jsonl"):
                code, _, err = self.run_main(["--repo", str(self.repo), "--diff-file", str(diff_path),
                                              option, str(target),
                                              "--now", "2026-12-29T07:00:00+09:00"])
                self.assertEqual(code, 2)
                self.assertIn(f"오류: {option}", err)
                self.assertNotIn("Traceback", err)


if __name__ == "__main__":
    unittest.main()

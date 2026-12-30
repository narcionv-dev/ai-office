#!/usr/bin/env python3
"""Skill Router registry 스키마(registry.schema.json)·검증기(schema_validator.py) 테스트.

실행: python3 -m unittest discover -s skill_router/tests -v
- 실제 registry.json 0오류 · schema.json(Draft 2020-12) ↔ 검증기 상수 ↔ router.py 상수 일치
- 필수 필드 누락 · 중복 skill_id · enum · bool/음수 token_cost · 컨테이너 타입 · 빈 문자열
- 파일 없음·디렉터리·JSON 구문 오류·비 UTF-8 · CLI 종료 코드 0/2 · --json 출력
"""

import copy
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve()
SKILL_ROUTER_DIR = HERE.parents[1]
REPO_ROOT = HERE.parents[2]
REGISTRY_PATH = SKILL_ROUTER_DIR / "registry.json"
SCHEMA_PATH = SKILL_ROUTER_DIR / "registry.schema.json"
sys.path.insert(0, str(SKILL_ROUTER_DIR))

import router  # noqa: E402
import schema_validator as validator  # noqa: E402

REG = router.load_registry()
SCHEMA = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))


class ValidatorTestCase(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)
        self.reg = copy.deepcopy(REG)
        self.skill = self.reg["skills"][0]

    def tearDown(self):
        self._tmp.cleanup()

    def assertHasError(self, errors, *substrings):
        self.assertTrue(errors, "오류가 나와야 하는데 없습니다")
        for needle in substrings:
            self.assertTrue(any(needle in e for e in errors),
                            f"{needle!r} 포함 오류 없음: {errors}")


class ActualDataAndSchemaTest(ValidatorTestCase):
    # 실제 registry.json은 0오류로 통과
    def test_actual_registry_passes(self):
        self.assertEqual(validator.validate_registry(REG), [])
        self.assertEqual(validator.validate_registry_file(REGISTRY_PATH), [])

    # 검증기 허용 상수 = router.py 상수(단일 진실 원천)
    def test_validator_constants_match_router(self):
        self.assertEqual(set(validator.ALLOWED_FEATURES), set(router.FEATURE_WEIGHTS))
        self.assertEqual(set(validator.ALLOWED_DOMAINS), set(router.DOMAIN_ROLES))
        self.assertEqual(set(validator.ALLOWED_PRIORITIES), set(router.PRIORITY_RANK))
        for diff_risk in router.RISK_ALIGN.values():
            self.assertEqual(set(validator.ALLOWED_RISK_LEVELS), set(diff_risk))
        self.assertEqual(
            set(validator.SKILL_REQUIRED_KEYS),
            {"skill_id", "domain", "overlap_group", "priority", "supported_paths",
             "supported_features", "risk_level", "token_cost", "version", "summary"},
        )

    # JSON Schema 파일이 Draft 2020-12이고 검증기 상수·필수 키 목록과 같다
    def test_schema_file_matches_validator(self):
        self.assertEqual(SCHEMA["$schema"], "https://json-schema.org/draft/2020-12/schema")
        self.assertFalse(SCHEMA["additionalProperties"])
        self.assertEqual(SCHEMA["required"], list(validator.TOP_REQUIRED_KEYS))
        self.assertEqual(set(SCHEMA["properties"]),
                         set(validator.TOP_REQUIRED_KEYS) | set(validator.TOP_OPTIONAL_KEYS))

        skill_def = SCHEMA["$defs"]["skill"]
        self.assertFalse(skill_def["additionalProperties"])
        self.assertEqual(skill_def["required"], list(validator.SKILL_REQUIRED_KEYS))
        self.assertEqual(set(skill_def["properties"]),
                         set(validator.SKILL_REQUIRED_KEYS) | set(validator.SKILL_OPTIONAL_KEYS))
        props = skill_def["properties"]
        self.assertEqual(props["domain"]["enum"], list(validator.ALLOWED_DOMAINS))
        self.assertEqual(props["priority"]["enum"], list(validator.ALLOWED_PRIORITIES))
        self.assertEqual(props["risk_level"]["enum"], list(validator.ALLOWED_RISK_LEVELS))
        self.assertEqual(props["token_cost_source"]["enum"], list(validator.ALLOWED_TOKEN_COST_SOURCES))
        self.assertEqual(props["token_cost"]["type"], "integer")
        self.assertEqual(props["token_cost"]["minimum"], 0)
        self.assertEqual(props["skill_id"]["$ref"], "#/$defs/skill_id")
        self.assertEqual(SCHEMA["$defs"]["skill_id"]["pattern"], validator.SKILL_ID_RE.pattern)
        self.assertEqual(SCHEMA["$defs"]["feature"]["enum"], list(validator.ALLOWED_FEATURES))
        self.assertEqual(SCHEMA["$defs"]["extension"]["pattern"], validator.EXTENSION_RE.pattern)
        self.assertEqual(SCHEMA["properties"]["skills"]["items"]["$ref"], "#/$defs/skill")

    # 실제 데이터의 모든 값이 허용 상수 안에 있다
    def test_actual_registry_values_inside_allowed_constants(self):
        self.assertEqual(REG["skill_registry_version"], router.SKILL_REGISTRY_VERSION)
        self.assertGreaterEqual(len(REG["skills"]), 1)
        for skill in REG["skills"]:
            self.assertIn(skill["domain"], validator.ALLOWED_DOMAINS)
            self.assertIn(skill["priority"], validator.ALLOWED_PRIORITIES)
            self.assertIn(skill["risk_level"], validator.ALLOWED_RISK_LEVELS)
            self.assertIn(skill.get("token_cost_source"), validator.ALLOWED_TOKEN_COST_SOURCES)
            for feature in skill["supported_features"]:
                self.assertIn(feature, validator.ALLOWED_FEATURES)


class InvalidRegistryTest(ValidatorTestCase):
    # 최상위 필수 키 누락
    def test_missing_top_level_keys(self):
        for key in validator.TOP_REQUIRED_KEYS:
            data = copy.deepcopy(REG)
            del data[key]
            self.assertHasError(validator.validate_registry(data), key, "필수")

    # 최상위가 객체가 아님
    def test_top_level_not_object(self):
        for value in ([], "registry", 3, None):
            self.assertHasError(validator.validate_registry(value), "최상위", "객체")

    # 스킬 필수 키 10개 각각 누락
    def test_missing_each_required_skill_key(self):
        for key in validator.SKILL_REQUIRED_KEYS:
            data = copy.deepcopy(REG)
            del data["skills"][0][key]
            self.assertHasError(validator.validate_registry(data), f"skills[0].{key}", "필수")

    # 중복 skill_id
    def test_duplicate_skill_id(self):
        self.reg["skills"][1]["skill_id"] = self.reg["skills"][0]["skill_id"]
        self.assertHasError(validator.validate_registry(self.reg), "skills[1].skill_id", "중복", "skills[0]")

    # enum 밖의 도메인·우선순위·위험 등급·특징·토큰 출처
    def test_invalid_enum_values(self):
        self.skill["domain"] = "MOBILE"
        self.skill["priority"] = "critical"
        self.skill["risk_level"] = "extreme"
        self.skill["token_cost_source"] = "guess"
        self.skill["supported_features"].append("UNKNOWN_FEATURE")
        errors = validator.validate_registry(self.reg)
        self.assertHasError(errors, "skills[0].domain")
        self.assertHasError(errors, "skills[0].priority")
        self.assertHasError(errors, "skills[0].risk_level")
        self.assertHasError(errors, "skills[0].token_cost_source")
        self.assertHasError(errors, "skills[0].supported_features[", "UNKNOWN_FEATURE")
        self.assertGreaterEqual(len(errors), 5)

    # bool은 int가 아니다 — token_cost True/False 거부
    def test_bool_token_cost_rejected(self):
        for value in (True, False):
            data = copy.deepcopy(REG)
            data["skills"][0]["token_cost"] = value
            self.assertHasError(validator.validate_registry(data), "skills[0].token_cost", "정수", "bool")

    # 정수가 아닌 token_cost
    def test_non_integer_token_cost_rejected(self):
        for value in (12.5, "500", None, [1]):
            data = copy.deepcopy(REG)
            data["skills"][0]["token_cost"] = value
            self.assertHasError(validator.validate_registry(data), "skills[0].token_cost", "정수")

    # 음수 token_cost 거부 · 0은 허용
    def test_token_cost_bounds(self):
        self.skill["token_cost"] = -1
        self.assertHasError(validator.validate_registry(self.reg), "skills[0].token_cost", "0 이상")
        self.skill["token_cost"] = 0
        self.assertEqual(validator.validate_registry(self.reg), [])

    # 배열이어야 할 곳에 다른 타입
    def test_wrong_container_types(self):
        self.skill["supported_paths"] = "app/"
        self.skill["supported_features"] = {"UI": 1}
        self.skill["supported_extensions"] = ".kt"
        self.reg["skills"].append("not-a-dict")
        errors = validator.validate_registry(self.reg)
        self.assertHasError(errors, "skills[0].supported_paths", "배열")
        self.assertHasError(errors, "skills[0].supported_features", "배열")
        self.assertHasError(errors, "skills[0].supported_extensions", "배열")
        self.assertHasError(errors, f"skills[{len(self.reg['skills']) - 1}]", "객체")
        data = copy.deepcopy(REG)
        data["skills"] = {}
        self.assertHasError(validator.validate_registry(data), "skills", "배열")
        data["skills"] = []
        self.assertHasError(validator.validate_registry(data), "skills", "최소 1개")

    # 빈 문자열·공백 문자열
    def test_empty_string_fields(self):
        self.skill["skill_id"] = ""
        self.skill["summary"] = "   "
        self.skill["source"] = ""
        self.skill["display_name"] = " "
        self.skill["supported_paths"] = [""]
        errors = validator.validate_registry(self.reg)
        self.assertHasError(errors, "skills[0].skill_id", "비어 있지 않은")
        self.assertHasError(errors, "skills[0].summary", "비어 있지 않은")
        self.assertHasError(errors, "skills[0].source", "비어 있지 않은")
        self.assertHasError(errors, "skills[0].display_name")
        self.assertHasError(errors, "skills[0].supported_paths[0]")

    # 문자열 형식(pattern): skill_id·overlap_group·version·확장자·특징 중복
    def test_invalid_formats(self):
        self.skill["skill_id"] = "Team QA!"
        self.skill["overlap_group"] = "TeamRules"
        self.skill["version"] = "1.0"
        self.skill["supported_extensions"] = ["kt"]
        self.skill["supported_features"] = ["UI", "UI"]
        errors = validator.validate_registry(self.reg)
        self.assertHasError(errors, "skills[0].skill_id", "형식")
        self.assertHasError(errors, "skills[0].overlap_group", "형식")
        self.assertHasError(errors, "skills[0].version", "시맨틱")
        self.assertHasError(errors, "skills[0].supported_extensions[0]", "형식")
        self.assertHasError(errors, "skills[0].supported_features[1]", "중복")

    # 최상위 버전·날짜 형식
    def test_invalid_top_level_formats(self):
        self.reg["skill_registry_version"] = "v1"
        self.reg["updated_at"] = "2026-02-30"
        errors = validator.validate_registry(self.reg)
        self.assertHasError(errors, "skill_registry_version", "시맨틱")
        self.assertHasError(errors, "updated_at", "존재하지 않는 날짜")
        self.reg["updated_at"] = "2026-2-3"
        self.assertHasError(validator.validate_registry(self.reg), "updated_at", "YYYY-MM-DD")

    # 배열 최소 항목 수
    def test_array_min_items(self):
        self.skill["supported_paths"] = []
        self.skill["supported_features"] = []
        errors = validator.validate_registry(self.reg)
        self.assertHasError(errors, "skills[0].supported_paths", "최소 1개")
        self.assertHasError(errors, "skills[0].supported_features", "최소 1개")

    # additionalProperties: false — 모르는 필드 거부
    def test_unknown_fields_rejected(self):
        self.reg["extra"] = 1
        self.skill["owner"] = "someone"
        errors = validator.validate_registry(self.reg)
        self.assertHasError(errors, "최상위", "extra", "허용되지 않는")
        self.assertHasError(errors, "skills[0].owner", "허용되지 않는")

    # 선택 필드는 없어도 유효(router.py가 기본값으로 떨어짐)
    def test_optional_fields_absent_are_valid(self):
        for skill in self.reg["skills"]:
            for key in validator.SKILL_OPTIONAL_KEYS:
                skill.pop(key, None)
        self.reg.pop("updated_at", None)
        self.reg.pop("notes", None)
        self.assertEqual(validator.validate_registry(self.reg), [])
        self.skill["supported_extensions"] = []
        self.assertEqual(validator.validate_registry(self.reg), [])


class FileValidationTest(ValidatorTestCase):
    # 파일 없음
    def test_missing_file_returns_error(self):
        errors = validator.validate_registry_file(self.tmp / "nope.json")
        self.assertHasError(errors, "찾을 수 없습니다", "nope.json")

    # 디렉터리 경로
    def test_directory_path_returns_error(self):
        self.assertHasError(validator.validate_registry_file(self.tmp), "디렉터리")

    # JSON 구문 오류
    def test_malformed_json_returns_error(self):
        bad = self.tmp / "bad.json"
        bad.write_text('{"skill_registry_version": "1.0.0", "skills": [', encoding="utf-8")
        errors = validator.validate_registry_file(bad)
        self.assertHasError(errors, "JSON 구문 오류", "line")

    # UTF-8이 아닌 파일
    def test_non_utf8_file_returns_error(self):
        bad = self.tmp / "latin.json"
        bad.write_bytes(b"\xff\xfe\x00\x01")
        self.assertHasError(validator.validate_registry_file(bad), "UTF-8")

    # JSON이지만 최상위가 배열
    def test_json_array_file_returns_error(self):
        bad = self.tmp / "array.json"
        bad.write_text("[]", encoding="utf-8")
        self.assertHasError(validator.validate_registry_file(bad), "객체")

    # 내용이 잘못된 registry 파일
    def test_invalid_registry_file_returns_errors(self):
        data = copy.deepcopy(REG)
        data["skills"][0]["token_cost"] = -5
        bad = self.tmp / "invalid.json"
        bad.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        self.assertHasError(validator.validate_registry_file(bad), "token_cost", "0 이상")


class CliTest(ValidatorTestCase):
    def run_cli(self, *args, module=False, script=True):
        if module:
            cmd = [sys.executable, "-m", "skill_router.schema_validator", *args]
        else:
            cmd = [sys.executable, str(SKILL_ROUTER_DIR / "schema_validator.py"), *args]
        return subprocess.run(cmd, cwd=str(REPO_ROOT), capture_output=True, text=True, timeout=30)

    # script 직접 실행: 실제 registry → exit 0
    def test_cli_script_valid_exit_0(self):
        proc = self.run_cli(str(REGISTRY_PATH))
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertIn("OK", proc.stdout)
        self.assertIn("스킬", proc.stdout)

    # 모듈 실행(python3 -m): 실제 registry → exit 0
    def test_cli_module_valid_exit_0(self):
        proc = self.run_cli(str(REGISTRY_PATH), module=True)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertIn("OK", proc.stdout)

    # 잘못된 registry → exit 2 + 오류 메시지
    def test_cli_invalid_registry_exit_2(self):
        data = copy.deepcopy(REG)
        data["skills"][1]["skill_id"] = data["skills"][0]["skill_id"]
        bad = self.tmp / "dup.json"
        bad.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        proc = self.run_cli(str(bad))
        self.assertEqual(proc.returncode, 2)
        self.assertIn("오류:", proc.stderr)
        self.assertIn("중복", proc.stderr)

    # JSON 구문 오류 → exit 2
    def test_cli_malformed_json_exit_2(self):
        bad = self.tmp / "bad.json"
        bad.write_text("{not json", encoding="utf-8")
        proc = self.run_cli(str(bad))
        self.assertEqual(proc.returncode, 2)
        self.assertIn("JSON 구문 오류", proc.stderr)

    # 파일 없음 → exit 2
    def test_cli_missing_file_exit_2(self):
        proc = self.run_cli(str(self.tmp / "missing.json"))
        self.assertEqual(proc.returncode, 2)
        self.assertIn("찾을 수 없습니다", proc.stderr)

    # --json 출력: 유효/무효 모두 JSON 한 덩어리
    def test_cli_json_output(self):
        proc = self.run_cli(str(REGISTRY_PATH), "--json")
        self.assertEqual(proc.returncode, 0, proc.stderr)
        payload = json.loads(proc.stdout)
        self.assertTrue(payload["valid"])
        self.assertEqual(payload["error_count"], 0)
        self.assertEqual(payload["skill_count"], len(REG["skills"]))
        self.assertEqual(payload["errors"], [])

        data = copy.deepcopy(REG)
        del data["skills"][0]["summary"]
        bad = self.tmp / "nosummary.json"
        bad.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        proc = self.run_cli(str(bad), "--json", module=True)
        self.assertEqual(proc.returncode, 2)
        payload = json.loads(proc.stdout)
        self.assertFalse(payload["valid"])
        self.assertEqual(payload["error_count"], len(payload["errors"]))
        self.assertTrue(any("summary" in e for e in payload["errors"]))


if __name__ == "__main__":
    unittest.main()

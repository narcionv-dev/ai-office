#!/usr/bin/env python3
"""AI OFFICE v6-result 스키마(schemas/ai-office-v6-result.schema.json) 최소 검증 테스트.

실행: python3 -m unittest discover -s skill_router/tests -q
표준 라이브러리만 사용한다(jsonschema 등 외부 패키지 없음).
- 스키마 JSON 구문 · Draft 2020-12 · $id · required 22개 · additionalProperties:false
- role 7 · status 9 · confidence 3 enum, minLength 문자열, nullable 필드
- criteria_results/findings/conflicts/changes/tests/handoff nested 구조
- Prompt v6 OUTPUT CONTRACT 예시 JSON(샘플)이 스키마 규칙에 맞는지, 변형은 걸러지는지
"""

import copy
import json
import unittest
from pathlib import Path

HERE = Path(__file__).resolve()
REPO_ROOT = HERE.parents[2]
SCHEMA_PATH = REPO_ROOT / "schemas" / "ai-office-v6-result.schema.json"
SCHEMA = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))

REQUIRED_22 = [
    "execution_id",
    "task_id",
    "packet_id",
    "agent_id",
    "provider",
    "role",
    "prompt_version",
    "status",
    "summary",
    "criteria_results",
    "findings",
    "root_cause",
    "conflicts",
    "files_reviewed",
    "changes",
    "tests",
    "risks",
    "regression_risk",
    "recommendations",
    "remaining_issues",
    "handoff",
    "confidence",
]
ROLE_ENUM = [
    "implementation",
    "testing",
    "architecture",
    "ux_review",
    "qa",
    "alternative_analysis",
    "final_review",
]
STATUS_ENUM = [
    "success",
    "partial",
    "failed",
    "rejected",
    "waiting_user",
    "waiting_external",
    "waiting_auth",
    "timeout",
    "canceled",
]
CONFIDENCE_ENUM = ["HIGH", "MEDIUM", "LOW"]
STRING_ID_FIELDS = [
    "execution_id",
    "task_id",
    "packet_id",
    "agent_id",
    "provider",
    "prompt_version",
    "summary",
]
STRING_ARRAY_FIELDS = ["files_reviewed", "risks", "recommendations", "remaining_issues"]


def prop(name):
    return SCHEMA["properties"][name]


def _type_ok(value, expected):
    return {
        "object": isinstance(value, dict),
        "array": isinstance(value, list),
        "string": isinstance(value, str),
        "boolean": isinstance(value, bool),
        "null": value is None,
    }[expected]


def _validate(value, schema, path, errors):
    """이 스키마가 쓰는 부분집합(type/enum/minLength/required/additionalProperties/items)만 검사."""
    if "type" in schema:
        types = schema["type"] if isinstance(schema["type"], list) else [schema["type"]]
        if not any(_type_ok(value, t) for t in types):
            errors.append(f"{path}: type {types} 아님 ({type(value).__name__})")
            return
    if "enum" in schema and value not in schema["enum"]:
        errors.append(f"{path}: enum {schema['enum']} 밖 값 {value!r}")
    if isinstance(value, str) and "minLength" in schema and len(value) < schema["minLength"]:
        errors.append(f"{path}: minLength {schema['minLength']} 미만")
    if isinstance(value, dict):
        props = schema.get("properties", {})
        if schema.get("additionalProperties") is False:
            for extra in sorted(set(value) - set(props)):
                errors.append(f"{path}: 허용되지 않은 추가 key {extra!r}")
        for key in schema.get("required", []):
            if key not in value:
                errors.append(f"{path}: 필수 key 누락 {key!r}")
        for key, subschema in props.items():
            if key in value:
                _validate(value[key], subschema, f"{path}.{key}", errors)
    if isinstance(value, list) and "items" in schema:
        for index, item in enumerate(value):
            _validate(item, schema["items"], f"{path}[{index}]", errors)


def validate(instance):
    errors = []
    _validate(instance, SCHEMA, "$", errors)
    return errors


def valid_result():
    return {
        "execution_id": "EXEC-20261230-0001",
        "task_id": "TASK-20261230-001",
        "packet_id": "PKT-0001",
        "agent_id": "agent-impl-01",
        "provider": "openai",
        "role": "implementation",
        "prompt_version": "v6",
        "status": "success",
        "summary": "결과 스키마 파일을 추가하고 테스트를 통과함",
        "criteria_results": [
            {"id": "SC1", "result": "met", "evidence": "schemas/ai-office-v6-result.schema.json"},
            {"id": "SC2", "result": "not_verified", "evidence": ""},
        ],
        "findings": [
            {
                "level": "CONFIRMED",
                "statement": "JSON Schema Draft 2020-12로 검증 가능",
                "evidence": "python3 -m unittest discover -s skill_router/tests -q",
            }
        ],
        "root_cause": None,
        "conflicts": [],
        "files_reviewed": ["skill_router/registry.schema.json"],
        "changes": [
            {
                "file": "schemas/ai-office-v6-result.schema.json",
                "reason": "v6 결과 스키마 신규 추가",
                "applied": False,
                "content": None,
                "ref": "schemas/ai-office-v6-result.schema.json",
            }
        ],
        "tests": {
            "executed": [{"name": "test_v6_result_schema", "result": "passed", "evidence": "OK"}],
            "not_executed": [{"name": "e2e", "reason": "실행 환경 없음"}],
            "proposed": ["실제 Agent 응답으로 스키마 검증"],
        },
        "risks": ["경계 표시 검증은 AI OFFICE 수신 코드 담당"],
        "regression_risk": "낮음",
        "recommendations": ["수신 코드에서 boundary_id 검사 추가"],
        "remaining_issues": [],
        "handoff": {
            "next_role": "final_review",
            "reason": "최종 검토 필요",
            "required_context": ["schemas/ai-office-v6-result.schema.json"],
            "blocking_issue": None,
        },
        "confidence": "HIGH",
    }


def minimal_result():
    return {
        "execution_id": "EXEC-1",
        "task_id": "TASK-1",
        "packet_id": "PKT-1",
        "agent_id": "agent-1",
        "provider": "openai",
        "role": "qa",
        "prompt_version": "v6",
        "status": "failed",
        "summary": "검증할 자료가 없음",
        "criteria_results": [],
        "findings": [],
        "root_cause": None,
        "conflicts": [],
        "files_reviewed": [],
        "changes": [],
        "tests": {"executed": [], "not_executed": [], "proposed": []},
        "risks": [],
        "regression_risk": None,
        "recommendations": [],
        "remaining_issues": [],
        "handoff": None,
        "confidence": "LOW",
    }


class SchemaDocumentTest(unittest.TestCase):
    def test_schema_file_is_json_and_draft_2020_12(self):
        self.assertTrue(SCHEMA_PATH.is_file())
        self.assertIsInstance(SCHEMA, dict)
        self.assertEqual(SCHEMA["$schema"], "https://json-schema.org/draft/2020-12/schema")

    def test_schema_id(self):
        self.assertEqual(
            SCHEMA["$id"],
            "https://narcionv-dev.github.io/ai-office/schemas/ai-office-v6-result.schema.json",
        )

    def test_root_object_contract(self):
        self.assertEqual(SCHEMA["type"], "object")
        self.assertIs(SCHEMA["additionalProperties"], False)
        self.assertEqual(SCHEMA["required"], REQUIRED_22)
        self.assertEqual(len(REQUIRED_22), 22)
        self.assertEqual(len(set(REQUIRED_22)), 22)
        self.assertEqual(set(SCHEMA["properties"]), set(REQUIRED_22))

    def test_every_nested_object_forbids_additional_properties(self):
        checked = 0
        stack = [("$", SCHEMA)]
        while stack:
            path, node = stack.pop()
            if not isinstance(node, dict):
                continue
            if node.get("type") == "object" or (
                isinstance(node.get("type"), list) and "object" in node["type"]
            ):
                checked += 1
                self.assertIs(node.get("additionalProperties"), False, path)
                self.assertIn("properties", node, path)
            for key, child in node.items():
                if isinstance(child, dict):
                    stack.append((f"{path}.{key}", child))
                elif isinstance(child, list):
                    for index, item in enumerate(child):
                        if isinstance(item, dict):
                            stack.append((f"{path}.{key}[{index}]", item))
        self.assertGreaterEqual(checked, 9)


class FieldRulesTest(unittest.TestCase):
    def test_string_id_fields_have_min_length_1(self):
        for name in STRING_ID_FIELDS:
            with self.subTest(field=name):
                self.assertEqual(prop(name)["type"], "string")
                self.assertEqual(prop(name)["minLength"], 1)

    def test_role_enum_7(self):
        self.assertEqual(prop("role")["type"], "string")
        self.assertEqual(prop("role")["enum"], ROLE_ENUM)
        self.assertEqual(len(ROLE_ENUM), 7)

    def test_status_enum_9(self):
        self.assertEqual(prop("status")["type"], "string")
        self.assertEqual(prop("status")["enum"], STATUS_ENUM)
        self.assertEqual(len(STATUS_ENUM), 9)

    def test_confidence_enum_3(self):
        self.assertEqual(prop("confidence")["type"], "string")
        self.assertEqual(prop("confidence")["enum"], CONFIDENCE_ENUM)
        self.assertEqual(len(CONFIDENCE_ENUM), 3)

    def test_nullable_string_fields(self):
        for name in ("root_cause", "regression_risk"):
            with self.subTest(field=name):
                self.assertEqual(prop(name)["type"], ["string", "null"])

    def test_string_array_fields(self):
        for name in STRING_ARRAY_FIELDS:
            with self.subTest(field=name):
                schema = prop(name)
                self.assertEqual(schema["type"], "array")
                self.assertEqual(schema["items"], {"type": "string"})


class NestedSchemaTest(unittest.TestCase):
    def test_criteria_results(self):
        schema = prop("criteria_results")
        self.assertEqual(schema["type"], "array")
        item = schema["items"]
        self.assertEqual(item["type"], "object")
        self.assertIs(item["additionalProperties"], False)
        self.assertEqual(item["required"], ["id", "result", "evidence"])
        self.assertEqual(item["properties"]["id"]["type"], "string")
        self.assertEqual(item["properties"]["id"]["minLength"], 1)
        self.assertEqual(
            item["properties"]["result"]["enum"], ["met", "unmet", "not_verified"]
        )
        self.assertEqual(item["properties"]["evidence"]["type"], "string")

    def test_findings(self):
        item = prop("findings")["items"]
        self.assertEqual(item["type"], "object")
        self.assertIs(item["additionalProperties"], False)
        self.assertEqual(item["required"], ["level", "statement", "evidence"])
        self.assertEqual(
            item["properties"]["level"]["enum"], ["CONFIRMED", "LIKELY", "UNKNOWN"]
        )
        self.assertEqual(item["properties"]["statement"]["type"], "string")
        self.assertEqual(item["properties"]["statement"]["minLength"], 1)
        self.assertEqual(item["properties"]["evidence"]["type"], "string")

    def test_conflicts(self):
        item = prop("conflicts")["items"]
        self.assertEqual(item["type"], "object")
        self.assertIs(item["additionalProperties"], False)
        self.assertEqual(item["required"], ["type", "detail"])
        self.assertEqual(
            item["properties"]["type"]["enum"], ["requirement", "previous_result"]
        )
        self.assertEqual(item["properties"]["detail"]["type"], "string")
        self.assertEqual(item["properties"]["detail"]["minLength"], 1)

    def test_changes(self):
        item = prop("changes")["items"]
        self.assertEqual(item["type"], "object")
        self.assertIs(item["additionalProperties"], False)
        self.assertEqual(
            item["required"], ["file", "reason", "applied", "content", "ref"]
        )
        props = item["properties"]
        self.assertEqual(props["file"]["type"], "string")
        self.assertEqual(props["file"]["minLength"], 1)
        self.assertEqual(props["reason"]["type"], "string")
        self.assertEqual(props["reason"]["minLength"], 1)
        self.assertEqual(props["applied"]["type"], "boolean")
        self.assertEqual(props["content"]["type"], ["string", "null"])
        self.assertEqual(props["ref"]["type"], ["string", "null"])

    def test_tests_block(self):
        schema = prop("tests")
        self.assertEqual(schema["type"], "object")
        self.assertIs(schema["additionalProperties"], False)
        self.assertEqual(schema["required"], ["executed", "not_executed", "proposed"])
        props = schema["properties"]

        executed = props["executed"]
        self.assertEqual(executed["type"], "array")
        exec_item = executed["items"]
        self.assertEqual(exec_item["type"], "object")
        self.assertIs(exec_item["additionalProperties"], False)
        self.assertEqual(exec_item["required"], ["name", "result", "evidence"])
        self.assertEqual(exec_item["properties"]["name"]["type"], "string")
        self.assertEqual(exec_item["properties"]["name"]["minLength"], 1)
        self.assertEqual(
            exec_item["properties"]["result"]["enum"], ["passed", "failed"]
        )
        self.assertEqual(exec_item["properties"]["evidence"]["type"], "string")

        not_executed = props["not_executed"]
        self.assertEqual(not_executed["type"], "array")
        ne_item = not_executed["items"]
        self.assertEqual(ne_item["type"], "object")
        self.assertIs(ne_item["additionalProperties"], False)
        self.assertEqual(ne_item["required"], ["name", "reason"])
        self.assertEqual(ne_item["properties"]["name"]["type"], "string")
        self.assertEqual(ne_item["properties"]["name"]["minLength"], 1)
        self.assertEqual(ne_item["properties"]["reason"]["type"], "string")
        self.assertEqual(ne_item["properties"]["reason"]["minLength"], 1)

        proposed = props["proposed"]
        self.assertEqual(proposed["type"], "array")
        self.assertEqual(proposed["items"], {"type": "string"})

    def test_handoff(self):
        schema = prop("handoff")
        self.assertEqual(schema["type"], ["object", "null"])
        self.assertIs(schema["additionalProperties"], False)
        self.assertEqual(
            schema["required"],
            ["next_role", "reason", "required_context", "blocking_issue"],
        )
        props = schema["properties"]
        self.assertEqual(props["next_role"]["type"], "string")
        self.assertEqual(props["next_role"]["enum"], ROLE_ENUM)
        self.assertEqual(props["reason"]["type"], "string")
        self.assertEqual(props["reason"]["minLength"], 1)
        self.assertEqual(props["required_context"]["type"], "array")
        self.assertEqual(props["required_context"]["items"], {"type": "string"})
        self.assertEqual(props["blocking_issue"]["type"], ["string", "null"])


class SampleResultTest(unittest.TestCase):
    def test_full_valid_sample_passes(self):
        sample = valid_result()
        self.assertEqual(set(sample), set(REQUIRED_22))
        self.assertEqual(validate(sample), [])
        self.assertEqual(validate(json.loads(json.dumps(sample))), [])

    def test_minimal_sample_passes(self):
        sample = minimal_result()
        self.assertEqual(set(sample), set(REQUIRED_22))
        self.assertEqual(validate(sample), [])

    def test_invalid_samples_are_rejected(self):
        def missing_summary(r):
            del r["summary"]

        def extra_root_key(r):
            r["unknown"] = 1

        def bad_status(r):
            r["status"] = "done"

        def empty_execution_id(r):
            r["execution_id"] = ""

        def criteria_extra_key(r):
            r["criteria_results"][0]["note"] = "x"

        def criteria_bad_result(r):
            r["criteria_results"][0]["result"] = "ok"

        def criteria_empty_id(r):
            r["criteria_results"][0]["id"] = ""

        def findings_bad_level(r):
            r["findings"][0]["level"] = "confirmed"

        def findings_empty_statement(r):
            r["findings"][0]["statement"] = ""

        def conflicts_bad_type(r):
            r["conflicts"].append({"type": "other", "detail": "충돌"})

        def changes_missing_ref(r):
            del r["changes"][0]["ref"]

        def changes_applied_not_bool(r):
            r["changes"][0]["applied"] = "no"

        def changes_content_number(r):
            r["changes"][0]["content"] = 3

        def tests_missing_proposed(r):
            del r["tests"]["proposed"]

        def tests_extra_key(r):
            r["tests"]["skipped"] = []

        def tests_bad_executed_result(r):
            r["tests"]["executed"][0]["result"] = "ok"

        def tests_empty_not_executed_reason(r):
            r["tests"]["not_executed"][0]["reason"] = ""

        def tests_proposed_not_string(r):
            r["tests"]["proposed"].append(5)

        def handoff_bad_next_role(r):
            r["handoff"]["next_role"] = "manager"

        def handoff_missing_required_context(r):
            del r["handoff"]["required_context"]

        def handoff_extra_key(r):
            r["handoff"]["priority"] = "high"

        def handoff_blocking_issue_number(r):
            r["handoff"]["blocking_issue"] = 1

        def handoff_missing_reason(r):
            r["handoff"]["reason"] = ""

        def root_cause_number(r):
            r["root_cause"] = 1

        def regression_risk_list(r):
            r["regression_risk"] = []

        def files_reviewed_not_array(r):
            r["files_reviewed"] = "a.py"

        def confidence_lowercase(r):
            r["confidence"] = "high"

        cases = [
            ("missing_summary", missing_summary, "$: 필수 key 누락 'summary'"),
            ("extra_root_key", extra_root_key, "$: 허용되지 않은 추가 key 'unknown'"),
            ("bad_status", bad_status, "status"),
            ("empty_execution_id", empty_execution_id, "minLength"),
            ("criteria_extra_key", criteria_extra_key, "허용되지 않은 추가 key"),
            ("criteria_bad_result", criteria_bad_result, "$.criteria_results[0].result"),
            ("criteria_empty_id", criteria_empty_id, "$.criteria_results[0].id"),
            ("findings_bad_level", findings_bad_level, "$.findings[0].level"),
            ("findings_empty_statement", findings_empty_statement, "$.findings[0].statement"),
            ("conflicts_bad_type", conflicts_bad_type, "$.conflicts[0].type"),
            ("changes_missing_ref", changes_missing_ref, "필수 key 누락 'ref'"),
            ("changes_applied_not_bool", changes_applied_not_bool, "$.changes[0].applied"),
            ("changes_content_number", changes_content_number, "$.changes[0].content"),
            ("tests_missing_proposed", tests_missing_proposed, "필수 key 누락 'proposed'"),
            ("tests_extra_key", tests_extra_key, "허용되지 않은 추가 key 'skipped'"),
            ("tests_bad_executed_result", tests_bad_executed_result, "$.tests.executed[0].result"),
            ("tests_empty_not_executed_reason", tests_empty_not_executed_reason, "$.tests.not_executed[0].reason"),
            ("tests_proposed_not_string", tests_proposed_not_string, "$.tests.proposed[1]"),
            ("handoff_bad_next_role", handoff_bad_next_role, "$.handoff.next_role"),
            ("handoff_missing_required_context", handoff_missing_required_context, "필수 key 누락 'required_context'"),
            ("handoff_extra_key", handoff_extra_key, "허용되지 않은 추가 key 'priority'"),
            ("handoff_blocking_issue_number", handoff_blocking_issue_number, "$.handoff.blocking_issue"),
            ("handoff_missing_reason", handoff_missing_reason, "$.handoff.reason"),
            ("root_cause_number", root_cause_number, "$.root_cause"),
            ("regression_risk_list", regression_risk_list, "$.regression_risk"),
            ("files_reviewed_not_array", files_reviewed_not_array, "$.files_reviewed"),
            ("confidence_lowercase", confidence_lowercase, "$.confidence"),
        ]
        for label, mutate, needle in cases:
            with self.subTest(case=label):
                sample = valid_result()
                mutate(sample)
                errors = validate(sample)
                self.assertTrue(errors, f"{label}: 오류가 나와야 하는데 통과함")
                self.assertTrue(
                    any(needle in e for e in errors),
                    f"{label}: {needle!r} 포함 오류 없음: {errors}",
                )


if __name__ == "__main__":
    unittest.main()

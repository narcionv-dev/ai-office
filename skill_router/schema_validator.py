#!/usr/bin/env python3
"""Skill Router — registry.json 스키마 검증기 (표준 라이브러리만).

skill_router/registry.schema.json(JSON Schema Draft 2020-12)의 규칙을 외부 패키지
(jsonschema 등) 없이 Python 표준 라이브러리만으로 검사한다. Termux/Windows/Linux 공통.
허용 값(도메인·특징·우선순위·위험 등급·토큰 비용 출처)은 skill_router/router.py 상수와
registry.json 실제 데이터에서 가져왔다. router.py가 잡지 못하는 타입·중복·음수·빈 값을
PR 전에 먼저 걸러 낸다.

사용 예
    python3 -m skill_router.schema_validator skill_router/registry.json
    python3 skill_router/schema_validator.py skill_router/registry.json --json

종료 코드: 0 = 유효 · 2 = 형식 오류 / 파일 없음 / JSON 구문 오류.
"""

import argparse
import datetime
import json
import re
import sys
from pathlib import Path

SCHEMA_DRAFT = "2020-12"
SCHEMA_VERSION = "1.0.0"
DEFAULT_REGISTRY = Path(__file__).resolve().parent / "registry.json"

# router.py DOMAIN_ROLES 키와 동일(프로젝트 지도 점수에 쓰이는 도메인).
ALLOWED_DOMAINS = (
    "ANDROID", "UI", "STATE", "NETWORK", "EDGE", "TEST", "DOCS",
    "PR", "CODE", "WEB", "DEBUG", "RULES", "VERIFY", "SECURITY",
)
# router.py PRIORITY_RANK 키.
ALLOWED_PRIORITIES = ("high", "medium", "low")
# router.py RISK_ALIGN 안쪽 키.
ALLOWED_RISK_LEVELS = ("high", "medium", "low")
# router.py FEATURE_WEIGHTS 키(탐지 특징 23종).
ALLOWED_FEATURES = (
    "UI", "STATE", "NETWORK", "WEBVIEW", "FILE_IO", "DATABASE",
    "CONCURRENCY", "COROUTINE", "FLOW", "LIFECYCLE", "SECURITY", "AUTH",
    "PARSER", "DOWNLOAD", "CACHE", "BUILD", "CI", "TEST", "DOCUMENTATION",
    "CONFIG", "DEPENDENCY", "API", "RESOURCE",
)
ALLOWED_TOKEN_COST_SOURCES = ("measured", "estimate")

TOP_REQUIRED_KEYS = ("skill_registry_version", "skills")
TOP_OPTIONAL_KEYS = ("updated_at", "notes")
# router.load_registry()가 필수로 요구하는 10개 키.
SKILL_REQUIRED_KEYS = (
    "skill_id", "domain", "overlap_group", "priority", "supported_paths",
    "supported_features", "risk_level", "token_cost", "version", "summary",
)
SKILL_OPTIONAL_KEYS = ("display_name", "supported_extensions", "token_cost_source", "source")

SEMVER_RE = re.compile(r"^[0-9]+\.[0-9]+\.[0-9]+$")
DATE_RE = re.compile(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")
SKILL_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]*$")
OVERLAP_GROUP_RE = re.compile(r"^[a-z0-9][a-z0-9_-]*$")
EXTENSION_RE = re.compile(r"^\.[A-Za-z0-9][A-Za-z0-9_+-]*$")


def _type_name(value):
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "bool"
    if isinstance(value, int):
        return "int"
    if isinstance(value, float):
        return "float"
    if isinstance(value, str):
        return "str"
    if isinstance(value, list):
        return "list"
    if isinstance(value, dict):
        return "dict"
    return type(value).__name__


def _is_int(value):
    """bool은 int의 하위 타입이므로 정수 판정에서 뺀다(True/False → int 아님)."""
    return isinstance(value, int) and not isinstance(value, bool)


def _check_string(errors, path, value, pattern=None, pattern_hint=None):
    if not isinstance(value, str):
        errors.append(f"{path}: 문자열이어야 합니다 (받음: {_type_name(value)})")
        return False
    if not value.strip():
        errors.append(f"{path}: 비어 있지 않은 문자열이어야 합니다")
        return False
    if pattern is not None and not pattern.match(value):
        hint = pattern_hint or pattern.pattern
        errors.append(f"{path}: 형식이 올바르지 않습니다: {value!r} ({hint})")
        return False
    return True


def _check_enum(errors, path, value, allowed):
    if not isinstance(value, str):
        errors.append(f"{path}: 문자열이어야 합니다 (받음: {_type_name(value)})")
        return
    if value not in allowed:
        errors.append(f"{path}: 허용되지 않는 값입니다: {value!r} (허용: {', '.join(allowed)})")


def _check_semver(errors, path, value):
    _check_string(errors, path, value, SEMVER_RE, "시맨틱 버전 X.Y.Z")


def _check_date(errors, path, value):
    if not isinstance(value, str):
        errors.append(f"{path}: 문자열이어야 합니다 (받음: {_type_name(value)})")
        return
    if not DATE_RE.match(value):
        errors.append(f"{path}: YYYY-MM-DD 날짜 형식이어야 합니다: {value!r}")
        return
    try:
        datetime.date.fromisoformat(value)
    except ValueError:
        errors.append(f"{path}: 존재하지 않는 날짜입니다: {value!r}")


def _check_string_list(errors, path, value, *, min_items=0, pattern=None, pattern_hint=None,
                       unique=False, enum=None):
    if not isinstance(value, list):
        errors.append(f"{path}: 배열이어야 합니다 (받음: {_type_name(value)})")
        return
    if len(value) < min_items:
        errors.append(f"{path}: 최소 {min_items}개 항목이 필요합니다 (받음: {len(value)})")
    seen = {}
    for index, item in enumerate(value):
        item_path = f"{path}[{index}]"
        if enum is not None:
            _check_enum(errors, item_path, item, enum)
            if isinstance(item, str) and unique:
                if item in seen:
                    errors.append(f"{item_path}: 중복 항목입니다: {item!r} ({path}[{seen[item]}]와 동일)")
                else:
                    seen[item] = index
        else:
            _check_string(errors, item_path, item, pattern, pattern_hint)


def _validate_skill(errors, index, skill, seen_ids):
    prefix = f"skills[{index}]"
    for key in SKILL_REQUIRED_KEYS:
        if key not in skill:
            errors.append(f"{prefix}.{key}: 필수 필드가 없습니다")
    for key in skill:
        if key not in SKILL_REQUIRED_KEYS and key not in SKILL_OPTIONAL_KEYS:
            errors.append(f"{prefix}.{key}: 허용되지 않는 필드입니다")

    if "skill_id" in skill:
        value = skill["skill_id"]
        if isinstance(value, str) and value.strip() and SKILL_ID_RE.match(value):
            if value in seen_ids:
                errors.append(f"{prefix}.skill_id: 중복된 skill_id입니다: {value!r} (skills[{seen_ids[value]}]에서 이미 사용)")
            else:
                seen_ids[value] = index
        else:
            _check_string(errors, f"{prefix}.skill_id", value, SKILL_ID_RE, "소문자·숫자·_·- (소문자로 시작)")

    if "display_name" in skill:
        _check_string(errors, f"{prefix}.display_name", skill["display_name"])
    if "domain" in skill:
        _check_enum(errors, f"{prefix}.domain", skill["domain"], ALLOWED_DOMAINS)
    if "overlap_group" in skill:
        _check_string(errors, f"{prefix}.overlap_group", skill["overlap_group"],
                      OVERLAP_GROUP_RE, "소문자·숫자·_·- (소문자로 시작)")
    if "priority" in skill:
        _check_enum(errors, f"{prefix}.priority", skill["priority"], ALLOWED_PRIORITIES)
    if "supported_paths" in skill:
        _check_string_list(errors, f"{prefix}.supported_paths", skill["supported_paths"], min_items=1)
    if "supported_features" in skill:
        _check_string_list(errors, f"{prefix}.supported_features", skill["supported_features"],
                           min_items=1, enum=ALLOWED_FEATURES, unique=True)
    if "supported_extensions" in skill:
        _check_string_list(errors, f"{prefix}.supported_extensions", skill["supported_extensions"],
                           min_items=0, pattern=EXTENSION_RE, pattern_hint="점(.)으로 시작하는 확장자, 예: .kt")
    if "risk_level" in skill:
        _check_enum(errors, f"{prefix}.risk_level", skill["risk_level"], ALLOWED_RISK_LEVELS)
    if "token_cost" in skill:
        value = skill["token_cost"]
        if not _is_int(value):
            detail = "bool은 정수가 아닙니다" if isinstance(value, bool) else _type_name(value)
            errors.append(f"{prefix}.token_cost: 0 이상의 정수여야 합니다 (받음: {value!r}, {detail})")
        elif value < 0:
            errors.append(f"{prefix}.token_cost: 0 이상의 정수여야 합니다 (받음: {value})")
    if "token_cost_source" in skill:
        _check_enum(errors, f"{prefix}.token_cost_source", skill["token_cost_source"],
                    ALLOWED_TOKEN_COST_SOURCES)
    if "version" in skill:
        _check_semver(errors, f"{prefix}.version", skill["version"])
    if "summary" in skill:
        _check_string(errors, f"{prefix}.summary", skill["summary"])
    if "source" in skill:
        _check_string(errors, f"{prefix}.source", skill["source"])


def validate_registry(data):
    """registry.json에서 읽은 dict를 검사한다. 오류 메시지 목록을 반환(빈 목록 = 유효)."""
    errors = []
    if not isinstance(data, dict):
        return [f"최상위 값: 객체(JSON object)여야 합니다 (받음: {_type_name(data)})"]

    for key in TOP_REQUIRED_KEYS:
        if key not in data:
            errors.append(f"최상위: 필수 필드 '{key}'가 없습니다")
    for key in data:
        if key not in TOP_REQUIRED_KEYS and key not in TOP_OPTIONAL_KEYS:
            errors.append(f"최상위: 허용되지 않는 필드입니다: {key!r}")

    if "skill_registry_version" in data:
        _check_semver(errors, "skill_registry_version", data["skill_registry_version"])
    if "updated_at" in data:
        _check_date(errors, "updated_at", data["updated_at"])
    if "notes" in data:
        _check_string(errors, "notes", data["notes"])

    skills = data.get("skills")
    if "skills" in data and not isinstance(skills, list):
        errors.append(f"skills: 배열이어야 합니다 (받음: {_type_name(skills)})")
        return errors
    if isinstance(skills, list):
        if not skills:
            errors.append("skills: 최소 1개 스킬이 있어야 합니다")
        seen_ids = {}
        for index, skill in enumerate(skills):
            if not isinstance(skill, dict):
                errors.append(f"skills[{index}]: 객체여야 합니다 (받음: {_type_name(skill)})")
                continue
            _validate_skill(errors, index, skill, seen_ids)
    return errors


def _load_and_validate(path):
    """(data, errors) 반환. 파일 읽기·JSON 구문 오류면 data=None."""
    target = Path(path)
    if not target.exists():
        return None, [f"레지스트리 파일을 찾을 수 없습니다: {target}"]
    if target.is_dir():
        return None, [f"레지스트리 경로가 디렉터리입니다: {target}"]
    try:
        with open(target, encoding="utf-8") as fh:
            raw = fh.read()
    except UnicodeDecodeError as exc:
        return None, [f"레지스트리 파일이 UTF-8 텍스트가 아닙니다: {target} ({exc})"]
    except OSError as exc:
        return None, [f"레지스트리 파일을 읽을 수 없습니다: {target} ({exc})"]
    try:
        data = json.loads(raw)
    except json.JSONDecodeError as exc:
        return None, [f"JSON 구문 오류: {target} (line {exc.lineno} column {exc.colno}: {exc.msg})"]
    return data, validate_registry(data)


def validate_registry_file(path):
    """registry.json 파일을 읽어 검사한다. 파일 없음·JSON 오류도 예외 없이 오류 문자열로 반환."""
    _data, errors = _load_and_validate(path)
    return errors


def build_parser():
    parser = argparse.ArgumentParser(
        description="Skill Router registry.json 스키마 검증기 (표준 라이브러리만)")
    parser.add_argument("registry", nargs="?", default=str(DEFAULT_REGISTRY),
                        help="registry.json 경로(기본 skill_router/registry.json)")
    parser.add_argument("--json", action="store_true", help="결과를 JSON으로 출력")
    return parser


def main(argv=None):
    args = build_parser().parse_args(argv)
    target = Path(args.registry)
    data, errors = _load_and_validate(target)
    skill_count = 0
    if isinstance(data, dict) and isinstance(data.get("skills"), list):
        skill_count = len(data["skills"])
    if args.json:
        payload = {
            "path": str(target),
            "valid": not errors,
            "error_count": len(errors),
            "skill_count": skill_count,
            "errors": errors,
        }
        print(json.dumps(payload, ensure_ascii=False, indent=2, sort_keys=True))
    elif errors:
        for message in errors:
            print(f"오류: {message}", file=sys.stderr)
        print(f"검증 실패 — 오류 {len(errors)}건: {target}", file=sys.stderr)
    else:
        print(f"OK — 유효한 registry.json: {target} (스킬 {skill_count}개)")
    return 2 if errors else 0


if __name__ == "__main__":
    sys.exit(main())

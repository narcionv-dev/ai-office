# Skill Router (v1.1.0)

AI OFFICE 저장소의 검수·QA 스킬을 **diff 내용·프로젝트 구조·위험도·중복도·토큰 예산**으로 골라 주는 라우터.
파일 확장자만 보고 스킬을 고르지 않고, "이번 변경에 실제로 필요한 스킬만" 부르는 것이 목적이다.

우선순위: **검수 품질 > Critical 탐지 > 탐지 범위(Coverage) > 오탐 감소 > 토큰 절감.**
같은 품질이면 토큰이 적은 경로를 택한다.

> v1.1.0(현재): v1.0.0 위에 비차단 보안/위생 3건(크기 상한·git 옵션 주입 차단+timeout·중복 redact 제거),
> 정규식 오탐 정리(주석·리소스 문자열 제외, 문서는 검증 신호만, `+변경` 중심, 정규식 사전 컴파일·search 판정),
> 누적 JSONL 지표(`--metrics` / `--log-jsonl`)를 추가했다. 스코어링·임계치·설정 버전은 1.0.0 그대로다.

## 1. 이번 단계에서 하는 것 / 안 하는 것

| 구분 | 내용 |
| --- | --- |
| 함 (MVP) | 프로젝트 자동 탐색 · Project Routing Map 생성 · diff 특징 23종 탐지 · 가중치 스코어링 · 임계치(Primary/Secondary/Additional) · Confidence · Overlap 제거 · Detected/Selected/Skipped 분리 · 변경 규모 분류(SMALL~DEEP) · 문서/리소스 전용 정책 · 토큰 예산 최적화 · Human Override 4종 · Secret Redaction · Decision Log · RTK 선택 연동 · CLI |
| 미룸 (2단계) | Finding Fingerprint 기반 중복 통합, Accepted/Rejected 지표 자동 집계, A/B 테스트(1→5→10→20 PR), Router Accuracy 누적 평가, 단계적(Phase 1→2→3) 호출 오케스트레이션 |
| 안 함 | 기존 파일·스킬·규칙(`AI/`, `.agents/skills/`, `tests/`, 앱 코드) 삭제·수정·교체. 이 라우터는 **읽기만** 한다 |

- 외부 패키지 의존성 0. Python 3.8+ 표준 라이브러리만 쓴다(Termux/Windows/Linux 공통).
- RTK는 있으면 쓰고 없으면 일반 git으로 떨어진다. 필수 의존성이 아니다.

## 2. 파일

```
skill_router/
  registry.json        # Skill Registry 1.0.0 — 운영 스킬 12종 메타데이터
  registry.schema.json # registry.json JSON Schema (Draft 2020-12)
  schema_validator.py  # registry 스키마 검증기 · CLI (표준 라이브러리만)
  router.py            # 라우터 1.1.0 · CLI 진입점
  tests/test_router.py # 회귀 테스트 24개 (1.0.0)
  tests/test_router_v11.py # v1.1.0 신규 테스트 32개
  tests/test_schema_validator.py # 스키마·검증기 테스트 31개
  samples/*.diff       # 문서 전용 / UI+Network / Security 샘플 diff
```

## 3. 사용법

```bash
# diff 파일로 판정 (가장 단순)
python3 skill_router/router.py --repo . --diff-file skill_router/samples/docs-only.diff

# 작업 트리 / 특정 리비전
python3 skill_router/router.py --repo . --git-diff
git diff | python3 skill_router/router.py --repo . --budget 4000

# 상세 Decision Log + JSON
python3 skill_router/router.py --repo . --diff-file x.diff --log-file /tmp/decision.json --json

# 누적 JSONL Decision Log(실행마다 한 줄 append) + 누적 지표
python3 skill_router/router.py --repo . --diff-file x.diff --log-jsonl /tmp/decisions.jsonl
python3 skill_router/router.py --metrics /tmp/decisions.jsonl          # 콘솔 요약
python3 skill_router/router.py --metrics /tmp/decisions.jsonl --json   # JSON 지표

# 사람이 결정을 덮어쓰기
python3 skill_router/router.py --repo . --diff-file x.diff \
  --override 'FORCE_SELECT:security-review:API timeout이 사업 핵심' \
  --override 'FORCE_SKIP:android-quality-audit' \
  --override 'REPLACE:android-code-review-expert=android-quality-audit:APK 품질 확인'
```

출력(콘솔)은 이 형식만 쓴다.

```
Router Result

Primary: Android Code Review Expert
Secondary: Diagnosing Bugs

Confidence: 1.0
Risk: Medium

Estimated Tokens: 2,967
Actual Tokens: null

Reason: MEDIUM network+ui+state change — android-code-review-expert; diagnosing-bugs added for risk/전문 영역

Router: android-code-review-expert primary + diagnosing-bugs secondary, 2 skill(s) selected, 37% token budget used
Skipped 1: overlap_group 1
```

- `Actual Tokens`는 이 단계에서 **항상 null**이다. 추정값을 실측값으로 쓰지 않는다.
- 상세 근거(점수·제외 이유·오버라이드 기록)는 `--log-file` JSON에만 남긴다.

## 4. 판정 방식

1. **탐색**: `--repo` 아래 디렉터리를 스캔해 역할(UI·STATE·DATA·NETWORK·BACKGROUND·DOWNLOAD·PARSER·DATABASE·TEST·DOCS·CI·BUILD·SOURCE)과 프로젝트 유형(android/web/python/node/worker)을 만든다. 하드코딩된 프로젝트 지도는 없고, 이름 표(`ROLE_DIRS`)로만 매핑한다.
2. **특징 탐지**: 경로·확장자 규칙 + diff 본문 패턴으로 UI·STATE·NETWORK·WEBVIEW·FILE_IO·DATABASE·CONCURRENCY·COROUTINE·FLOW·LIFECYCLE·SECURITY·AUTH·PARSER·DOWNLOAD·CACHE·BUILD·CI·TEST·DOCUMENTATION·CONFIG·DEPENDENCY·API·RESOURCE를 찾는다. (v1.1.0부터 정규식은 모듈 로드 때 1회 컴파일하고 `search`로 존재 여부를 본다. `detected_features` 값은 존재 표시다.)
   - **코드 파일**: 추가(`+`) 라인으로 모든 특징을 매칭한다. 추가가 없는 순수 삭제 파일만 삭제(`-`) 라인을 전부 본다. 추가(`+`) 라인이 있는 파일에서도 삭제(`-`) 라인의 **위험 특징(`RISK_FEATURES` — SECURITY·AUTH·NETWORK·CONCURRENCY·DOWNLOAD·DATABASE·FILE_IO)** 은 항상 함께 판정한다(인증·암호화 코드 삭제를 놓치지 않기 위해).
   - **주석 제외**: `//`, `#`, `/* … */`, `*` 연속줄, `<!-- … -->` 주석 라인은 빼고 본다(문자열 안의 `//`·`#`는 보존).
   - **리소스 문자열 제외**: `res/`·`assets/` 아래 XML의 텍스트 노드·속성 값은 비우고 태그 구조만 본다(`strings.xml`의 "Retry" 등 오탐 방지).
   - **문서**: `.md` 등 문서 파일 내용에서는 검증 명령 성격의 `TEST`·`CI`·`BUILD`만 인정한다(산문의 `OkHttp`·`password` 등은 무시).
3. **점수**(합계 0~110):

| 항목 | 범위 | 규칙 |
| --- | --- | --- |
| Diff Feature | 0~50 | 5 × 매칭 특징 가중치 합(상한 50) |
| Path Pattern | 0~25 | 변경 파일별 최고 경로 가중치 평균 × 25 (디렉터리 1.0, 글롭 0.9, 전역 0.24) |
| Project Map | 0~15 | 스킬 도메인의 역할이 프로젝트에 있으면 15, 유형만 맞으면 9 |
| Risk | 0~15 | diff 위험도(HIGH/MEDIUM/LOW) × 스킬 위험 등급 정합표 |
| Extension | 0~5 | 지원 확장자 일치율 × 5 |
| Overlap Penalty | 0~-30 | 같은 `overlap_group`의 상위 스킬이 이미 선택됐을 때 |

4. **후보 게이트**: 경로가 맞거나, 전역 경로/확장자가 맞으면서 특징도 맞아야 후보가 된다(도메인만 같다는 이유의 오탐 차단).
5. **선택**: Primary ≥ 60, Secondary ≥ 45, Additional ≥ 70 + 위험 근거. 기본 최대 3개, 변경 규모별 상한(SMALL 1 · MEDIUM 2 · LARGE 3 · DEEP 3). SMALL이라도 NETWORK·CONCURRENCY·SECURITY 같은 위험 특징이 보이면 Secondary 1개만 예외 허용.
6. **정책**: 문서만 바뀌면 `DOCS`/`RULES`/`PR` 도메인만 후보(시크릿 신호는 예외로 `security-review` 승격). 리소스만 바뀌면 RESOURCE 지원 스킬이 없으므로 기본 검수로 떨어진다.
7. **예산**: 초과 시 Overlap → Low Confidence(<0.55) → Low Risk → Secondary 후순위 → diff hunk 축소 순으로 줄인다. Primary는 유지하고, 그래도 넘으면 `over_budget: true`로 정직하게 남긴다.
8. **버전**: `router_version` · `skill_registry_version` · `scoring_config_version` · `risk/overlap/token_policy_version`을 결과에 함께 남겨 과거 결정을 재현한다.

## 5. 안전

- `.env` 값, `API_KEY`/`TOKEN`/`PASSWORD` 대입값, `Authorization`/`Bearer` 헤더, `ghp_`·`sk-`·`AIza`·`AKIA`·JWT, PEM 개인키를 diff 분석 전에 `[REDACTED]`로 바꾼다. Decision Log에는 diff 원문을 저장하지 않는다. (v1.1.0: `subn` 1회 스캔으로 마스킹하고, `has_secret_signal`의 중복 `redact` 호출을 없애 `redaction_count > 0`을 재사용한다.)
- 시크릿 값이 보이면 `SECURITY` 특징으로 승격하고 diff 위험도를 HIGH로 올린다.
- **입력 크기 상한**: diff가 `MAX_DIFF_BYTES`(기본 2MB)를 넘으면 줄 경계에서 안전 절단하고 `truncated: true`(최상위·`diff.truncated`)를 남긴다. `_snippet`도 같은 상한을 지킨다.
- **git 안전**: `--git-diff REV`에서 `REV`가 `-`로 시작하면 즉시 거부한다(옵션 주입 차단, exit 2). git diff는 `Popen`으로 stdout을 `MAX_DIFF_BYTES + 1`바이트까지만 읽고, 넘으면 프로세스를 `terminate()`→`kill()`한다(거대 diff OOM 방지). 15초를 넘기면 프로세스를 `kill()`하고 실패 처리한다.
- **로그 쓰기 실패**: `--log-jsonl`/`--log-file` 경로가 디렉터리·권한 없음 등으로 쓸 수 없으면(`OSError`) traceback 없이 `오류: ...` 메시지와 함께 exit 2로 끝낸다.
- 같은 입력(프로젝트 스냅샷 + diff + 레지스트리/스코어링 버전 + 예산)이면 항상 같은 결과 JSON이 나온다. 시각은 `--now`로 고정할 수 있다.
- 기존 파일은 건드리지 않는다. `git status`에 `skill_router/` 추가분만 untracked로 남아야 한다(테스트로 확인).

## 6. 레지스트리

`registry.json`의 각 스킬은 `skill_id`, `domain`, `overlap_group`, `priority`, `supported_paths`, `supported_features`, `risk_level`, `token_cost`, `version`, `summary`를 가진다. `token_cost_source`가 `measured`면 원문 바이트/4 실측(예: `team-qa-rules` 2,809 B → 702), `estimate`면 보수적 추정값이다.

스킬을 추가·수정하면 `skill_registry_version`을 올린다. 같은 검수 범위의 스킬은 같은 `overlap_group`으로 묶는다(예: `android-code-review-expert` ↔ `android-quality-audit` → `android-review`).

레지스트리를 고친 뒤 스키마(Draft 2020-12)로 검증한다(표준 라이브러리만, 종료 코드 0=유효 · 2=오류).

```bash
python3 -m skill_router.schema_validator skill_router/registry.json
python3 skill_router/schema_validator.py skill_router/registry.json --json   # 실패 목록 JSON
```

## 7. 회귀 테스트

```bash
python3 -m unittest discover -s skill_router/tests -v
```

기존 24개(UI·Network·Repository·Worker·Download·Mixed·Docs·Resource·Security·Dependency 10종 + 결정론, 중복 제거, 시크릿 마스킹, 예산 감축 순서, Override, 기존 파일 무변경) + v1.1.0 신규 32개(크기 상한·`truncated`, `-` 리비전 거부·Popen 상한 읽기·timeout 15s, 중복 redact 제거, 주석/리소스 문자열/문서 오탐 방지, `+변경` 중심·순수 삭제·삭제 라인 보안 특징, `--metrics`·`--log-jsonl`·로그 경로 오류) + 스키마 검증기 31개(실제 registry 0오류, schema↔router 상수 일치, 필수 키·중복·enum·bool/음수 token_cost·타입·형식·CLI 종료 코드). 총 87개. 실패하면 병합하지 않는다.

## 8. 누적 지표 (`--metrics`)

`--log-jsonl <path>`로 쌓은 JSONL(한 줄 = Decision Log JSON 하나)을 읽어 아래를 출력한다.

| 필드 | 뜻 |
| --- | --- |
| `total_decisions` | 읽은 결정 수(빈 줄 제외) |
| `human_overrides` | `human_override`에 `result: "applied"`가 1건 이상 있는 결정 수 |
| `override_rate` | `human_overrides / total_decisions` (0~1) |
| `avg_estimated_tokens` | `estimated_tokens` 평균 |
| `avg_skills_selected` | `len(selected_skills)` 평균 |
| `overlap_removed_total` | `overlap_removed` 개수 합 |
| `invalid_lines` | JSON으로 읽지 못한 줄 수 |

## 9. 알려진 한계

- Finding Fingerprint·품질 지표·A/B는 아직 없다. 지금은 "어떤 스킬을 부를지"만 결정하고, 실제 검수 품질 비교는 2단계다.
- 특징 탐지는 정규식 기반이다. v1.1.0에서 주석·리소스 XML 문자열·문서 산문의 오탐은 정리했지만, **코드 문자열 리터럴 안의 단어**(예: `Text("Retry")`, f-string 안 `token: {token}`)는 여전히 잡힐 수 있다(탐지 범위 보존을 위해 코드 문자열은 유지).
- `truncated: true`면 상한(2MB) 이후의 변경은 분석하지 않는다. 조용히 넘기지 않고 결과에 표시한다.
- Primary가 예산보다 크면 `over_budget: true`로 남기고 Primary를 유지한다(조용히 빼지 않는다).
- 스킬 실행 자체는 하지 않는다. 이 라우터는 "무엇을 부를지"만 정하고, 호출은 상위 오케스트레이터(AI OFFICE/S21)가 맡는다.

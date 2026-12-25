# AI OFFICE 토큰 절약 규칙 (TOKEN_RULES)

`rtk` 스타일 출력 압축 + `nano-coding` 최소 변경 원칙을 실측으로 고른 팀 규칙. 기존 `AI/MASTER.md` §4 1~10은 그대로 두고, 위에 더하는 항목만 담는다.

- 출처: `NVlabs/nanolize` `nano-skill/SKILL.md`, `rtk-ai/rtk` README(rtk gain: 토큰 추정 `bytes/4`)
- 실측: 2026-12-25 · `narcionv-dev/kkabi-remote-web` `a53707b` · `tools/s21-worker` unittest 303개 · python3 3.12 · `rtk` 바이너리 미설치(아래는 의존성 0의 셸 파이프)

## 1. rtk 스타일 1줄 명령 패턴표

공통: ① 실패 줄(FAIL/ERROR, AssertionError, `BUILD FAILED`, `not ok`)이 있으면 그대로 보고에 싣는다. ② 초록이면 요약 1줄만 읽는다. ③ 압축본이 원본보다 크거나 비면 원본을 쓴다(never worse). 압축이 실패 블록을 지웠으면 원본으로 재실행한다. ④ 잘린 출력에는 원본을 다시 보는 명령(예: `git show HEAD -- <path>`)을 적는다.

### 1-1. git

| 목적 | 한 줄 명령 | 실측(원본→압축) |
| --- | --- | --- |
| 상태 | `git status --short --branch` | 136 B → 58 B (57.4%↓) |
| 최근 커밋 10개 | `git log --oneline -10` | 4,531 B → 800 B (82.3%↓) |
| 최근 커밋 5개 | `git log --oneline -5` | 1,367 B → 428 B (68.7%↓) |
| 최신 커밋 1줄 | `git log -1 --format='%h %ad %s' --date=short` | 268 B → 127 B (52.6%↓) |
| 변경 요약 | `git diff --stat` / `git diff --stat HEAD~1 HEAD` | 59,323 B → 262 B (99.6%↓) |
| 파일별 ±줄만 | `git diff --numstat HEAD~1 HEAD` | 59,323 B → 120 B (99.8%↓) |
| 커밋 요약 | `git show --stat --format='%h %s' HEAD` | 59,592 B → 379 B (99.4%↓) |
| 커밋 패치(한 파일만) | `git show HEAD -U0 -- <path>` (전체는 `git show HEAD -U0 \| head -200`) | `-U0`만은 51,463 B(13.6%↓) → `--stat` 먼저가 핵심 |

### 1-2. Python unittest (`tools/s21-worker`, 그 안에서는 `-s` 생략 가능)

```bash
# 요약 1블록 (통과 303개 → 3줄, 38 B)
python3 -m unittest discover -s tools/s21-worker -v -b 2>&1 | awk '/ \.\.\. ok$/{ok++;next} /^(FAIL|ERROR):/{print;f=1;next} /^$/{f=0} f&&/^(AssertionError|.*Error|  File)/{print;next} /^(Ran |OK|FAILED)/{print} END{printf "%d passed\n", ok}'

# 가장 짧은 버전 (요약만, 28 B)
python3 -m unittest discover -s tools/s21-worker 2>&1 | tail -n 3
```

- `-b`(stdout 버퍼링) 필수 — 없으면 테스트 print가 `... ok` 줄을 갈라 판정이 302/303으로 어긋난다(실측).
- 종료코드가 필요하면 `set -o pipefail;`을 앞에 붙인다(실패 시 exit=1).
- 실패해도 `FAIL/ERROR` 헤더·파일·줄·예외/AssertionError·`Ran/FAILED` 요약은 남는다(데모 1,163 B → 476 B, 59.1%↓).
- 실측: `-v` 37,529 B(310줄) → 38 B(3줄) **99.9%↓** · `-v` 없이 → 28 B **99.9%↓**

### 1-3. npm test (`worker/`, `node --test`) · 1-4. gradlew(`repos/*/gradlew`) — 패턴만(이 환경 node·java 없음, 실측 전)

```bash
npm test 2>&1 | grep -E "^(not ok|# (tests|pass|fail))|AssertionError|Error:" | head -40
npm run typecheck 2>&1 | tail -n 5
./gradlew testDebugUnitTest --console=plain 2>&1 | grep -E "FAILED|tests completed|BUILD (SUCCESSFUL|FAILED)|^e: " | tail -25
./gradlew assembleDebug --console=plain 2>&1 | grep -E "^e: |error:|FAILED|BUILD (SUCCESSFUL|FAILED)" | tail -20
```

### 1-5. gh(실행 확인됨)

| 목적 | 명령 | 실측 |
| --- | --- | --- |
| PR 체크 | `gh pr checks 2>&1 \| cut -f1-3` (이름·상태·시간, URL 제거) | 272 B → 88 B (67.6%↓) |
| PR 상태 1줄 | `gh pr view --json number,title,state,mergeable --jq '"#\(.number) \(.title) [\(.state)/\(.mergeable)]"'` | 88 B (1줄) |
| 최근 CI 실행 5개 | `gh run list --limit 5 --json databaseId,name,conclusion,headBranch --jq '.[] \| "\(.databaseId) \(.conclusion) \(.name) \(.headBranch)"'` | 834 B → 219 B (73.7%↓) |
| 실패 로그만 | `gh run view <run-id> --log-failed \| tail -40` | gh 기본 옵션 |

### 1-6. ai-office 검증(패턴만, 장시간)

```bash
python3 tests/verify.py 2>&1 | tail -n 5     # ALL PASS (336/336) 한 줄 확인
```

## 2. nano-coding 핵심 원칙 7줄 (원문 `nano-skill/SKILL.md` 요약)

1. **쓰기 전 설계**: 첫 줄 전에 가장 작은 완결 설계·평평한 모듈 구조로 정한다. 요청·만질 코드·호출자만 읽고 영향 범위(호출자·테스트·fixture·설정·export)가 이름 붙으면 탐색을 멈춘다.
2. **기존 저장소 수정은 관례 유지**: 기존 레이어·인터페이스·컨벤션을 지켜 diff를 좁게; 뿌리 원인은 공용 코드에서 한 번만 고친다. 새 프로젝트만 평평한 구조(depth ≤ 1, 1~3파일).
3. **요청 범위만 만든다**: 요청 없는 기능·옵션·모드·투기적 훅 금지. 모호한 요청엔 가장 작은 동작 코어. 기존 동작·공개 동작 100% 보존.
4. **1패스 1검증 후 정지**: 영향받는 곳을 한 번에 고치고, 새 비자명 로직(분기·루프·파서·경계·새 앱)에만 작은 테스트 1개. 초록이면 두 번째 패스 없이 멈추고 답은 1~2줄(생략 범위·미검증 항목)로 끝낸다.
5. **재사용 사다리**: ① 범위 생략 → ② 기존 저장소 코드 재사용 → ③ 표준 라이브러리·내장 → ④ 설치된 패키지 → ⑤ 최소 직접 코드. **단일 호출자용 클래스·래퍼·팩토리·레지스트리·DTO 금지**(두 번째 호출자가 생길 때까지), 헬퍼는 `def+호출+import < 반복 코드`일 때만(N≥2~3).
6. **grep 가능한 표 하나·한 번만 쓰는 분기**: 데이터만 다른 3개 이상 항목은 리터럴 표 하나에서 파생(검증·디스패치·help). 분기는 값/호출만 고르고 실행문은 뒤에 한 번.
7. **정확성·신뢰 경계·깔끔함**: `is None` 엄밀 비교, 모르는 값은 크게 실패, 외부 입력(파일·CLI·네트워크·텍스트)은 traceback 대신 깨끗한 프로그램 오류로, 저장 파일은 임시파일+`os.replace` 원자 교체, ≤120자·한 줄 한 문장·완전한 타입·주석은 이유 1줄.

## 3. 실측 비교표 (`kkabi-remote-web` `a53707b`, 2026-12-25 · `wc -c` 바이트, 토큰=bytes/4)

| 작업 | 원본 명령 → 압축 | 원본 B | 압축 B | 절감 |
| --- | --- | ---: | ---: | ---: |
| s21-worker 테스트 303개 | `unittest discover -v` → `-v -b \| awk` 요약 1블록 | 37,529 | 38 | **99.9%** |
| 실패 데모 (fail 1·error 1) | `unittest -v -b` → 같은 awk 파이프(실패 블록 보존) | 1,163 | 476 | 59.1% |
| 최근 커밋 10개 | `git log -10` → `git log --oneline -10` | 4,531 | 800 | **82.3%** |
| 최근 커밋 diff | `git diff HEAD~1 HEAD` → `git diff --stat HEAD~1 HEAD` | 59,323 | 262 | **99.6%** |
| 최근 커밋 전체 | `git show HEAD` → `git show --stat --format='%h %s' HEAD` | 59,592 | 379 | **99.4%** |
| PR 체크 | `gh pr checks` → `gh pr checks \| cut -f1-3` | 272 | 88 | 67.6% |
| CI 실행 목록 | `gh run list --limit 5` → `--json … --jq` | 834 | 219 | 73.7% |
| **한 사이클 합계** (`git status`+`git log -5`+`unittest -v`+`gh pr checks`) | §1 패턴 전부 | 39,304 | **612** | **98.4%** |
| 〃 + `git show HEAD`(커밋 확인 1회) | §1 패턴 전부 | 98,896 | 991 | **99.0%** |

- 실행 못 한 항목: `npm test`(node 없음), `gradlew`(java 없음), `tests/verify.py`(장시간) — 절감률은 실측 행만 사용한다.

## 4. 팀 규칙 7항 (새로 더하는 것만)

> `AI/MASTER.md`에 이미 있는 것(무빌드 정적 §4-1, `verify.py` 필수 §4-5, CHANGELOG §4-6, `git pull`·동시수정 금지 §4-8, 대규모 리팩터링 금지 §6-6, 가짜 데이터 금지 §6-3)은 반복하지 않는다.

1. **출력은 압축본만 읽는다**: 검증 명령은 §1 패턴표로 실행해 요약 1~3블록만 읽고 보고에 붙인다. 원본 출력 전체를 보고·PR·로그에 붙여 넣지 않는다.
2. **never worse / never blocks**: 압축본이 원본보다 크거나 비면 원본을 그대로 쓴다. 압축이 실패 블록을 지웠으면 원본으로 재실행한다. 잘린 출력에는 원본을 다시 보는 명령이 붙어 있어야 한다.
3. **diff는 `--stat` 먼저**: `git diff --stat` / `git show --stat --format='%h %s' HEAD`. 패치는 필요한 파일만 `git show HEAD -U0 -- <path>`. 전체 패치 통째로 읽지 않는다.
4. **1패스 1검증**: 수정 완료 → 지정 테스트 1회(§1) → 초록이면 정지. 같은 명령 반복·전 테스트 여러 번 실행 금지(`verify.py`·s21-worker `unittest`는 1회만).
5. **PR 본문 ≤ 1,500 B**: ① 결론 3줄(무엇/어디/검증) ② 변경 파일 표(±줄) ③ 제약 체크 ④ 남는 위험·미검증 1줄. (예: #30 본문 15,161 B → ~80%↓)
6. **브리프·보고도 압축**: 서브에이전트 `plan.md`는 목표·산출물 경로·제약·실측 요구 4줄 이내(최근 20개 평균 3,190 B → 1,200 B 이하 목표). 보고는 결론 먼저 → 수치 표 → 파일 경로 → 미검증, 1,500 B 이내. `log.md`는 산문 대신 표·명령·경로.
7. **코드는 nano-coding 사다리로**: 요청 범위만·기존 코드/표준 라이브러리 재사용 먼저·두 번째 호출자가 생기기 전엔 클래스·래퍼·레지스트리·새 헬퍼 금지·최소 파일 변경·기존 동작 100% 보존. `js/diff.js`(`diffLines`/`toUnifiedText`)·`js/github.js`(`scanSecrets`)·`js/workflow.js`처럼 이미 있는 helper를 먼저 찾아 재사용한다.

## 5. 메모

- 적용: `AI/MASTER.md` §4 끝 11번 1줄 참조 → 이 문서. 규칙 1~10은 수정·삭제하지 않는다.
- `rtk` 바이너리·`rtk init` 훅은 설치하지 않았다. `awk` 요약 파이프는 GNU awk/mawk 공통 문법만 쓴다(Termux `awk` 1회 확인 권장).
- 패턴만 있고 실행 실측이 없는 명령(`npm test`·`gradlew`·`verify.py`)은 실행 환경에서 1회 돌려 바이트를 채우면 표가 완성된다.

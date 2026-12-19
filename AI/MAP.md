# ai-office MAP — 1장 구조 지도

무빌드 정적 SPA (HTML5 + CSS3 + Vanilla JS ES modules, 서버·npm 없음). GitHub Pages `main` 루트 배포.
라이브: https://narcionv-dev.github.io/ai-office/ · 이 파일은 **길찾기 색인만** 담는다(규칙은 `AI/MASTER.md`, 상세는 `AI/TECHNICAL.md`).

## AI 문서 역할
- `AI/MASTER.md` 목적·역할·보호 규칙 · `AI/CURRENT_TASK.md` 최신 작업 지시/검증 · `AI/CHANGELOG.md` 버전 이력
- `AI/TECHNICAL.md` 스택·데이터 모델·주의사항 · `AI/DESIGN.md` 시각 톤 · `AI/UX.md` UX 원칙

## 핵심 파일 (줄 수 2026-12-20 기준)
| 파일 | 줄 | 역할 |
| --- | --- | --- |
| `index.html` | 128 | 앱 셸 · 상단 내비(`#/…` 11개 라우트 L63~76) · 드로어 · 모달/토스트 루트 |
| `styles.css` | 3,619 | 디자인 토큰(라이트/다크) · 카드 · 파이프라인 · 반응형 |
| `js/data.js` | 2,265 | 스키마·시드·`localStorage`(`ai_office_state_v1`) — `defaultState()` L1905 · `loadState()` L1951 · `migrate()` L1963 · `saveState()` L2047 · 12상태 `TASK_PHASE` · `memberStatus()` |
| `js/planner.js` | 545 | `planTask()` 자연어→9단계 계획 · `detectAiMentions()` |
| `js/workflow.js` | 2,069 | 상태 머신 `transitionTask` · `buildTaskCard` · QA · `requestApproval/decideApproval` · `taskLogMarkdown` · `buildCodeEditPrompt/parseCodeWorkResult` |
| `js/app.js` | 9,181 | 라우팅 `routeParts()` L423 · `render()` L456 · `boot()` L9079 · 이벤트 위임 · `loadRepo()` L7614 · `loadWorkflowDir()` L8509 |
| `js/llm.js` | 1,264 | `PROVIDERS` · `callLLM()` · 429 `fallbackCandidates` · `freeApiStatuses()` · `callCodeEditRequest()` · `callReviewRequest()` |
| `js/claude.js` | 340 | Anthropic Messages API 어댑터(`callClaude`, `testClaudeConnection`) |
| `js/github.js` | 439 | GitHub REST v3(`repoInfo/branches/commits/issues/pulls/readFile/createBranch/createPullRequest`) · `scanSecrets()` |
| `js/review.js` | 506 | 검수 체크리스트 5종 · `reviewSetVerdict` · `reviewStartRework` · `parseReviewResult` |
| `js/cost.js` | 299 | 모델 단가 `MODEL_PRICING` · `estimateCallCost` · `recordUsage` · `budgetWarnUsd/budgetCheck` |
| `js/orchestrator.js` | 336 | `ORCH_STAGES` 9단계 · `orchestrationState()` |
| `js/locks.js` | 304 | `acquireLock/releaseLock/forceReleaseLock` (localStorage 단일 브라우저 락) |
| `js/idem.js` | 220 | Idempotency-Key · `beginRun/finishRun/markUncertain` |
| `js/keyshare.js` | 194 | PIN 키 번들(AES-GCM+PBKDF2) `exportKeyBundle/importKeyBundle` |
| `js/relay.js` | 242 | Cloudflare Workers 릴레이 · `WORKER_TEMPLATE` |
| `js/notion.js` | 294 | `agendaMarkdown()` · `agendaFileName()` (회의실 정적 안건) |
| `js/diff.js` | 140 | `diffLines()/toUnifiedText()` (LCS diff) |
| `tests/verify.py` | 7,501 | Playwright 헤드리스 검증 · `tests/setup_browser_libs.py`(의존 lib) · `tests/last-run.json`(마지막 결과) |

## 주요 라우트 (`#/…`) → `app.js` 렌더 함수
| 라우트 | 함수 | 라우트 | 함수 |
| --- | --- | --- | --- |
| `#/dashboard` | `viewDashboard()` L528 | `#/github` | `viewGitHub()` L3489 |
| `#/command` | `viewCommand()` L726 | `#/meeting` | `viewMeeting()` L4889 |
| `#/projects` | `viewProjects()` L889 | `#/activity` | `viewActivity()` L4522 |
| `#/tasks` | `viewTasks()` L975 · 상세 `viewTaskDetail()` L2417 | `#/notifications` | `viewNotifications()` L4558 |
| `#/team` | `viewTeam()` L2871 | `#/settings` | `viewSettings()` L4977 |
| `#/qa` | `viewQA()` L3280 | | |

분기: `render()` L456. GitHub 워크플로 카드 `#wf-orch-card`/`#wf-review-card`, 작업 상세 `#orch-card`/`#review-card`/`#cost-card`. 연결된 AI 문서 6종: `MASTER`·`CURRENT_TASK`·`DESIGN`·`UX`·`TECHNICAL`·`CHANGELOG`.

## 저장 키
- `localStorage`: `ai_office_state_v1` (team·projects·tasks·plans·activity·notifications·docs·settings·meta + locks·approvals·review·cost)
- `sessionStorage`: `ai_office_gh_pat` · `ai_office_key_<memberId>` · `ai_office_relay_url` · `ai_office_relay_pass` (키는 절대 localStorage/백업에 넣지 않음)

## 빌드 · 테스트 · 배포 (한 줄)
- 로컬 실행: `python3 -m http.server 8080` → `http://localhost:8080` (ES 모듈이라 `file://` 불가)
- 검증: `python3 -u tests/verify.py` (헤드리스, ALL PASS 확인 · `--headed` 옵션 · lib 없으면 `tests/setup_browser_libs.py`)
- 배포: `main` push → GitHub Pages 자동 배포 (Actions 워크플로 없음)
- 캐시: `index.html`의 `?v=` 와 `js/*.js` import `?v=`를 같은 버전으로 일괄 유지(현재 `1.11.1`)

## 주의
- **실제 API만 호출** — 실패하면 그 프로바이더의 실제 오류를 표시하고 가짜 결과를 만들지 않는다.
- **승인 없이 자동 merge 없음** — `canMerge`는 항상 false, 커밋·PR·Merge는 `approvalConfirm()` 확인 모달.
- 키·토큰은 `sessionStorage`에만, 백업 JSON·`localStorage`·코드에 넣지 않는다.
- `index.html`·`js/*.js`의 `?v=` 캐시 버전을 한 값으로 같이 올린다.

## 갱신 규칙
PR에서 모듈·라우트·주요 심볼·검증/배포 방식이 바뀌면, 이 `AI/MAP.md`의 해당 1줄도 함께 갱신한다.

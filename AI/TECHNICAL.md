# AI OFFICE 기술 구조 (TECHNICAL)

저장소의 실제 코드에서 확인된 사양만 기록합니다.

---

## 1. 스택 · 실행

- HTML5 + CSS3 + **Vanilla JS ES modules**. 번들러·npm·서버 코드 없음. `file://`로는 동작하지 않는다(정적 서버 필요).
- 실행: `python3 -m http.server 8080` → `http://localhost:8080`
- 배포: GitHub Pages(`main` 루트) → `https://narcionv-dev.github.io/ai-office/`
- 캐시: `index.html`의 `styles.css?v=`·`js/app.js?v=`와 `js/*.js`의 import `?v=`를 같은 값으로 유지한다(현재 `1.11.1`).

## 2. 파일 구조

```text
ai-office/
├── index.html          앱 셸 · 상단 내비 · 드로어 · 모달/토스트 루트
├── styles.css          디자인 토큰(라이트/다크) · 카드 · 파이프라인 · 반응형
├── js/
│   ├── data.js         스키마·시드(팀·프로젝트·작업)·localStorage 저장/복원/마이그레이션
│   ├── planner.js      자연어 → 작업 계획(프로젝트·의도·우선순위·요구사항·9단계)
│   ├── workflow.js     상태 머신·AI Task Card·이전 결과 주입·QA·수정 작업 루프 · 코드 수정 요청 프롬프트·[코드 작업 결과] 파서·scopeFiles/권한 가드 (PR #9 메모 ② structured 보강)
│   ├── github.js       GitHub REST API v3 읽기/쓰기(브랜치·커밋·PR), PAT·시크릿 검사 · fileUrl
│   ├── claude.js       Anthropic Messages API 어댑터 + 키 슬롯
│   ├── llm.js          LLM 프로바이더 레지스트리·호출·연결 테스트·무료 API 상태판·로컬 브리지 · callCodeEditRequest · callReviewRequest(AI 검수)
│   ├── idem.js         Idempotency-Key 발급·실행 상태(SENDING/DONE/UNCERTAIN)·확인 안내
│   ├── keyshare.js     PIN 키 번들(WebCrypto AES-GCM + PBKDF2) 내보내기/불러오기
│   ├── relay.js        Cloudflare Workers 릴레이 설정(sessionStorage)·호출·worker.js 템플릿
│   ├── locks.js        localStorage 단일 브라우저 파일 락(획득·해제·TTL·강제 해제·충돌)
│   ├── notion.js       Notion 회의실 1단계(정적) — 안건 항목 11개·agendaMarkdown·[이름] 머리말·파일명(API·토큰 없음)
│   ├── review.js       Phase 9 검수·테스트 실행기 — 체크리스트 5종·review_passed/review_failed·테스트 스냅샷·재수정 루프·reviewGuard·[검수 결과] 파서
│   ├── cost.js         Phase 10 예상 비용 — 모델 단가표(근사)·요금제 구분·예상 토큰/비용·누적 기록·예산 상한 검사
│   ├── orchestrator.js Phase 11 통합 오케스트레이션 — 9단계 상태·다음 권장 액션·원클릭 실행 판단
│   ├── diff.js         순수 LCS 라인 diff(+N/-M, unified 텍스트)
│   └── app.js          라우팅·화면 렌더링·이벤트 위임·테마·토스트/모달
├── tests/verify.py     헤드리스 브라우저 검증(Playwright)
└── AI/*.md             협업 문서 6종
```

## 3. 데이터 모델 · 저장

| 키 | 위치 | 내용 |
| --- | --- | --- |
| `ai_office_state_v1` | localStorage | `team`·`projects`·`tasks`·`plans`·`activity`·`notifications`·`docs`·`ui`·`settings`·`meta` + v1.8.0 `locks`·`approvals`(v1.9.0에서 `defaultState()`·`migrate()`가 `state.approvals: []`·`task.approvals: []`를 항상 보장) + **v1.11.0 `cost { records[] }`·`settings.budgetWarnUsd`(기본 1)·`task.review`**. `SCHEMA_VERSION = 1` |
| `ai_office_gh_pat` | sessionStorage | GitHub PAT(탭 닫으면 삭제) |
| `ai_office_key_<memberId>` | sessionStorage | API 멤버별 키 슬롯 |
| `ai_office_relay_url` · `ai_office_relay_pass` | sessionStorage | Cloudflare Workers 릴레이 주소·팀 패스코드(둘 다 있어야 릴레이 사용) |
| `docs` | 상태 안 | 프로젝트별 `AI/*.md` 캐시(`content·sha·fetchedAt`) |

- `loadState()` → `migrate()`: 기본 상태와 병합하고, 시드 팀·프로젝트가 없으면 채우며, 프로젝트별로 **빠진 시드 프로젝트와 빠진 `docPaths`만**, 작업은 **`id`가 없는 시드 작업만** 보충한다(사용자가 고친 메모·작업·단계 결과·문서 내용은 유지).
- **v1.9.0 팀 merge · v1.10.0 삭제 존중**: `mergeSeedTeam()`·`normalizeMemberFields()`가 기존 저장 팀(SEED_TEAM 6명, Pickle 1/2 포함)을 덮어쓰지 않고 **없는 id만** 더한다. 기본 팀은 9명(기존 6 + `까비(kkabi)`·`까바(kkaba)`·`키링(kiring)`; `Muse(muse)`는 이미 시드에 있어 중복 없음). 기존 멤버에는 빠진 선택 필드(`assignedProjectIds: []`, `permissions`)만 채운다.
  **v1.10.0 (PR #8 메모 ②)** — `defaultState().meta.teamSeedMerged = true`이고, `migrate()`는 이 표시가 없는 **legacy 상태에서만 1회** `TEAM_PRESETS` 4종 중 없는 id를 merge한 뒤 표시를 남긴다. 이미 merge된 상태에서는 멤버를 더하지 않으므로 **사용자가 삭제한 기본 시드 멤버가 새로고침마다 재추가되지 않는다**.
- 저장 실패(용량 초과)는 `false`를 돌려주고 토스트로 알린다.
- 백업 JSON에는 상태만 들어가고 키는 들어가지 않는다.

### AI 멤버 선택 필드 (v1.9.0 · Phase 1)

```js
{
  assignedProjectIds: [], // 담당 프로젝트 id 배열 — 비어 있으면 전체 프로젝트
  permissions: { canRead, canWrite, canReview, canCommit, canMerge: false },
}
```

- `normalizeMemberPermissions()` — 누락 키는 기본값(읽기·작성·검수·커밋 `true`)으로 채우고 **`canMerge`는 항상 `false`로 강제**(자동 merge 금지 원칙).
- `normalizeAssignedProjectIds()` · `memberProjects(state, member)` · `memberAssignedToProject(member, projectId)`.
- 멤버 추가 모달(`newMemberModal`)/편집 모달(`memberModal`)에서 체크박스로 설정하고, 팀 카드에 담당 프로젝트·권한 배지를 표시한다.
- 4인 프리셋 상수 `TEAM_PRESETS`(까비·까바·키링·Muse)와 `AI_PRESETS` 4종이 같은 지시문을 쓴다.

### 프로젝트

```js
{ id, name, owner, repo, branch, stack, description, pagesUrl,
  memory: { purpose, keyPaths[], rules[], doNot[], design[], current },
  docPaths: ['AI/MASTER.md', ...], seed: true }
```

시드 6개: `kkabi-office`(까비오피스, `docPaths` 7종 — `AI/MARK_COLLECTION.md` 포함) · `comic-viewer-android`(만화뷰어) · `k-meme-android`(밈 키보드) · `poke-watchface`(갤럭시 워치페이스) · `ai-office`(AI OFFICE) · `narcion-spec/option-pro`(단초점 렌즈 가이드, `docPaths: []` — 까바 측 관리 저장소).

### 작업

```js
{ id, title, goal, priority, type, projectId, status, phase,
  requirements[], doNot[], acceptance[], scopeFiles[], needsMotion,
  steps: [{ index, key, name, role, optional, status, prompt, result, startedAt, completedAt,
            revisions: [{ attempt, at, comment, source, providerLabel, model, previousLength, length }],
            parallel: { mode, memberIds[], demo, at, results[], rounds[{ round, kind, entries[] }], consensus, consensusFailed } }],
  github: { stage, branch, commit, pr, history[] },
  qa: { verdict, checklist[15], personas[4], issues[] },
  approvals: [{ id, taskId, kind, status, summary, target, requestedBy, requestedAt,
                decidedBy, decidedAt, note, previousPhase }],
  phaseHistory: [{ from, to, at, source, stepIndex, actor, note }],
  review: { verdict: ''|'review_passed'|'review_failed', note,
            checklist: [{ key, status: 'PENDING'|'PASS'|'FAIL', note }],
            tests: [{ id, command, result, status: 'PASS'|'FAIL'|'UNKNOWN', by, note, at }],
            history: [{ id, verdict, at, by, actor, memberId, source, note }],
            ai: null | { status, memberId, memberName, providerLabel, model, at, idemKey, raw, parsed, error, code, ... } } }
```

- `review` — v1.11.0 (Phase 9) 검수·테스트 실행기 기록. `migrate()`·`normalizeTask()`가 기존 저장 작업에도 빈 `review` 객체를 채우고(기존 값 보존), 체크리스트 5키 정규화는 `reviewEnsure()`가 한다. `state.cost.records[]`는 API 실행·AI 검수·코드 수정 요청이 성공할 때 실제 `usage` 토큰으로 남기는 **로컬 추정 비용 기록**이다(키는 들어가지 않음).

- `phase` — v1.8.0 12상태 머신(§4.1). `approvals`·`phaseHistory`는 migrate()가 빈 배열로 채운다(기존 저장 작업 보존). v1.9.0의 `cleanupStaleApprovals()`가 새로고침으로 모달이 사라진 `PENDING` 승인을 자동 거절로 마감한다(§4.3).

- `revisions` — 단계별 피드백 재실행 이력. 재실행은 `applyRevisedResult()`가 결과만 갱신하고 **단계 순서(다음 READY)는 건드리지 않는다**
  (첫 결과면 `applyParallelResult()`가 `applyResult()`로 넘겨 다음 단계를 연다).
- `parallel` — 병렬(`mode: 'PARALLEL'`, results 1라운드) / 토론(`mode: 'DEBATE'`, rounds 3개: ANSWER→CRITIQUE→CONSENSUS).
  `demo: true` 는 모의 미리보기로, **단계 결과로 저장할 수 없다**(`par-apply` 차단).
- `qa.personas` — 모바일 페르소나 4종(`large_text`·`small_360`·`dark`·`first_visit`) 판정·메모. 기존 저장 상태에는 `qaEnsure()`가 빠진 항목만 더한다.
- 이슈: `{ problem, severity, file, description, steps, suggestedFix, createdAt }` — `steps`(재현 경로)는 수정 작업의
  `issueDigest`·`reproSteps`와 카드의 `FIX ISSUES` 섹션으로 넘어간다.

## 4. 워크플로·QA

- 9단계: 요구사항 분석 → UX 분석 → 디자인 → 개발 → QA → 모션(선택) → GitHub 저장 → 테스트 → 최종 검수.
- 단계 상태: `WAITING · READY · WORKING · WAITING FOR INPUT · COMPLETED · FAILED · SKIPPED`.
- `COPY PROMPT` → WORKING, `PASTE RESULT` → COMPLETED + 다음 단계 READY + 알림.
- **AI 발언 규칙 (v1.9.0)**: `buildTaskCard()`의 `OUTPUT FORMAT` 첫 줄이 `0) 머리말 — 응답 첫 줄은 반드시 [담당 AI 이름] 로 시작합니다`를 요구한다(기존 1)~4) 형식 유지). 단계 결과·병렬/비교 결과 표시에는 `.speaker-prefix`(`[멤버이름]`)를 렌더하되 저장된 `step.result` 원문은 바꾸지 않는다.
- `▶ API 실행`은 `connectionType: 'API'` 멤버만. Task Card 전체를 보내고 응답을 `result`에 기록, 메타(프로바이더·모델·지연·토큰)를 남긴다.
- QA 15항목 + 판정 + 이슈 → 수정 작업 생성. 카드의 PROJECT MEMORY에는 프로젝트 `rules`와 `doNot`(하지 말 것)이 함께 들어간다.
- **병렬/토론 실행** — `LLM.parallelCandidates()`가 키가 있는 무료 API 멤버를 앞에 두고 목록을 만든다.
  병렬은 선택 멤버에게 같은 카드를 `Promise.all`로 동시에 보내고(멤버당 1회), 토론은 `2N+1`회
  (1차 답변 N + 상호 비평 N + 합의안 1)를 순서대로 보낸다. 실패는 멤버별 실제 오류로만 남는다.
- **프로젝트 메모리 승격** — `promoteToProjectMemory(project, 'rules'|'doNot', text)`가 공백 정규화 후 중복을 막고 추가한다.

### 4.1 Task 12상태 머신 (v1.8.0 · Phase 3)

- `TASK_PHASE` / `TASK_PHASES`(data.js): `REQUESTED`(요청 접수) → `MEETING`(회의·분석) → `ASSIGNED`(담당 배정) →
  `IN_PROGRESS`(작업 중) → `DIFF_READY`(Diff 준비) → `REVIEWING`(검수 중) → `NEEDS_FIX`(수정 필요) →
  `WAITING_APPROVAL`(승인 대기) → `APPROVED`(승인 완료) → `PR_OPEN`(PR 생성) → `MERGED`(Merge 완료) → `DONE`(완료).
  기존 `TASK_STATUS` 5종은 그대로 남아 배지·필터·활동에 계속 쓰인다.
- `deriveTaskPhase(task)` — 완료·차단 → GitHub merge/pr → 단계 FAILED·QA FAIL → 마지막 승인(PENDING/APPROVED) →
  현재 단계(기획=MEETING, 개발·모션=IN_PROGRESS, GitHub 저장=DIFF_READY, QA·테스트·검수=REVIEWING, 대기만 있으면 ASSIGNED).
- `PHASE_TRANSITIONS` + `canTransition(from,to)` — 목표 상태별 허용 출발 상태표. `NEEDS_FIX`·`WAITING_APPROVAL`은 어디서든(게이트).
- `transitionTask(task, phase, state, meta, {auto})` — 허용되지 않은 전이는 `{ok:false, reason:'FORBIDDEN'}`(상태를 바꾸지 않음),
  성공은 `phaseHistory` + 활동 로그 `TASK_PHASE`. `opts.auto`는 파생 동기화용(표를 건너뜀).
- `syncTaskPhase(task, state, meta)` — `deriveTaskPhase`와 다를 때만 전이한다(단계 완료·실패·건너뜀, 승인 결정, GitHub 단계, QA 판정 뒤 호출).
- `setTaskPhase(task, phase, state, meta)` — 화면의 `[적용]`이 쓰는 수동 전이(허용표 적용).

### 4.2 로컬 파일 락 (`js/locks.js`, v1.8.0 · Phase 3)

- 저장: `state.locks = { [projectId]: { [path]: { taskId, memberId, stepIndex, status:'LOCK', at, renewedAt, expiresAt, note, browser:'localStorage' } } }`.
- **단일 브라우저 락** — 같은 브라우저(localStorage)의 탭끼리만 유효하고 다중 기기·팀원과는 공유되지 않는다(UI에 `LOCK_SCOPE_LABEL`로 명시).
- TTL 기본 2시간(30분·1시간·2시간·4시간·8시간 선택). `expireLocks`가 만료 항목을 정리하고,
  `lockOf`·`locksFor`·`allLocks`·`locksHeldByTask`·`isLockedByOther`·`taskLockConflicts`로 읽는다.
- 획득/해제: `acquireLock`(같은 작업이면 TTL 갱신, 다른 작업이면 `CONFLICT`) · `acquireLocksForTask`(scopeFiles) ·
  `releaseLock` · `forceReleaseLock` · `releaseLocksForTask(taskId, {stepIndex})` · `renewLock`.
- 연동: `startTask`(scopeFiles 락 + 충돌 알림) · 단계 `WORKING` 진입(markCopied·startApiStep → `acquireStepLocks`) ·
  단계 `COMPLETED/FAILED/SKIPPED`·작업 완료·작업 삭제(`releaseStepLocks`/`releaseLocksForTask`).
- 보호: 다른 작업이 쥔 파일은 작업 상세에 `🔒 락 충돌` 배지·행별 `[강제로 가져오기]`, 카드에 `LOCKED FILES` 섹션,
  워크플로에서는 textarea 읽기 전용 + 커밋 비활성 + `[락 강제 해제하고 편집]`.
- 활동 로그: `LOCK_CONFLICT`·`LOCK_RELEASED`·`LOCK_FORCE`.

### 4.3 승인 레코드 (v1.8.0 · Phase 3)

- `APPROVAL_KINDS`: `COMMIT`·`PR`·`LARGE_CHANGE`(200줄 이상 또는 삭제 50줄 이상)·`FEATURE_REMOVAL`·`COST_INCREASE`·`SECURITY`·
  `MERGE`·`DEPLOY`·`TASK_DELETE`·`STEP_SKIP`. `APPROVAL_STATUS`: `PENDING`·`APPROVED`·`REJECTED`.
- `requestApproval(state, task, meta)` → `PENDING` 레코드 + phase `WAITING_APPROVAL` + `APPROVAL_REQUESTED`·`TASK_PHASE` 기록.
  작업이 없는 커밋(직접 워크플로)은 `state.approvals[]` 원장에 남긴다.
- `decideApproval(state, task, id, decision)` → `APPROVED`면 phase `APPROVED`, `REJECTED`면 파생 재계산.
- 앱: `approvalConfirm()`이 확인 모달과 레코드를 함께 만들고, `closeModal()`이 결정 없이 닫히면 **거절**로 남긴다.
  적용 범위: 워크플로 커밋·PR(`wf-commit`), AI 문서 커밋(`doc-push`), 단계 건너뛰기(`skip-step`), 작업 삭제(`delete-task`).
- 화면: 작업 상세 **승인 이력** 카드(승인/거절/대기 수 + 종류·대상·요청/결정 시각·결정자·메모).
- **stale PENDING 정리 (v1.9.0)** — `cleanupStaleApprovals(state)`가 앱 `boot()`에서 실행되어, 승인 모달이 열린 채 새로고침돼 남은 `PENDING` 승인을 `REJECTED`(decidedBy `system`, note `승인 모달이 열린 채 새로고침되어 자동 거절(stale PENDING 정리)`)로 마감하고 `syncTaskPhase()`로 phase를 실제 기록으로 되돌린다. 활동 로그 `APPROVAL_REJECTED`도 남는다.

### 4.4 작업 로그 Markdown 내보내기 (v1.8.0 · Phase 3)

- `taskLogMarkdown(task, state, {author})` — 요약 표(프로젝트·`TASK_STATUS`·phase·진행·브랜치/커밋/PR·QA) · 목표 · 요구사항 ·
  수용 기준 · 단계 표(담당·상태·시각·재실행·결과 길이) · phase 이력 · 승인 이력 · 파일 락 · 활동 타임라인 · QA 이슈.
- `taskLogFileName(task)` → `TASK-…-log.md`. 화면의 `[Markdown 파일 저장]`은 Blob 다운로드, `[클립보드로 복사]`는 같은 문자열 복사.

### 4.5 AI 상태 6종 파생 (`memberStatus()`, v1.9.0 · Phase 1)

- `AI_STATUS = ONLINE | WORKING | WAITING | REVIEWING | ERROR | OFFLINE`, `AI_STATUS_LIST`(이름·tone·hint), `aiStatusMeta(key)`.
- **저장 필드가 아니다** — `memberStatus(state, member, opts)`가 렌더 시 파생한다(`member.status`/`aiStatus` 같은 필드를 만들지 않음).
- 우선순위: ① `enabled=false` → OFFLINE ② `apiStatus=ERROR` 또는 `apiCheck` 401/402/429 → ERROR ③ 진행 중 Task의 배정 단계 — `step.apiError`/`FAILED` → ERROR, 검수 단계(qa/test/review) WORKING·입력 대기·(READY & phase REVIEWING) → REVIEWING, WORKING → WORKING, READY·WAITING_FOR_INPUT → WAITING ④ API 멤버 호출 불가(릴레이 필요·키 없음·모델 ID 없음·미지원 엔드포인트) → OFFLINE ⑤ 그 외 → ONLINE(MANUAL은 reason에 수동 연결 명시).
  **v1.10.0 (PR #8 메모 ①)** — `activeMemberStep()`의 단계 순위가 **오류(`FAILED` 또는 `apiError`) → WORKING → 입력 대기 → READY** 순이라, 여러 Task에 단계가 걸려 있어도 오류 상태가 WORKING에 가려지지 않는다.
- 반환: `{ status, name, tone, hint, reason, memberId, memberName, taskId, taskTitle, stepIndex, stepName }`.
- `app.js`의 `memberStatusOf(m)`가 `LLM.providerOf/isApiMember/getMemberKey`·`RELAY.relayConfigured`를 `opts`로 넘겨 호출하고, `#/team` 카드·상태 요약(`#team-status-summary`)과 `#/dashboard`의 AI 상태 카드(`#ai-status-card`)에 표시한다.

### 4.6 AI 회의실 · Notion 안건 초안 (`#/meeting`, `js/notion.js`, v1.9.0 · Phase 2 1단계)

- **1단계는 정적 구조** — Notion API 실연동·토큰 입력 없음. `NOTION_STAGE_NOTICE = '수동 복사 / 2단계 API 연동 예정'`을 화면 배지·안내문·Markdown 머리말에 명시한다.
- `NOTION_STAGE`(roomName `🗣️ AI 공용 회의실` · boardName `💬 AI 토론방` · speakerRule) · `AGENDA_FIELD_KEYS` 11개/`AGENDA_FIELD_LABELS`.
- `agendaFields({ task, state, opts })` — 안건명·상태(`task.phase` 또는 `deriveTaskPhase` + `taskPhaseLabel` + TASK_STATUS)·참여 AI·담당 AI(build 단계)·검수 AI(qa/test/review 단계)·우선순위·한줄 결론(`opts.conclusion` → QA 메모 → `미정 — 회의에서 결정`)·관련 Task·관련 GitHub·변경 파일·테스트 결과.
- `agendaMarkdown({ task, state, opts })` — 첫 줄 `[작성자]`(기본 `까바`) + `# 🗣️ AI 공용 회의실 — 안건: …` + 11개 항목 표 + `## 2. AI 발언`(각 단계 결과를 `[멤버이름]` 머리말과 함께, 1600자 초과는 전문 위치 안내) + `## 3. 승인 이력`(`approvalHistory()`·`approvalTotals()` 재사용) + `## 4. 단계(phase) 이력`.
- `agendaFileName(task)` → `AGENDA-TASK-….md`. `speakerTag(name)` · `withSpeakerPrefix(text, name)`.
- 화면 `#/meeting`(상단 내비·드로어에 기존 10개 라우트를 유지한 채 추가): 프로젝트/Task 선택(`data-change="meeting-project"`·`meeting-task"`), 한줄 결론 입력, `[안건 초안 생성]`·`[클립보드로 복사]`(`meeting-copy`, 활동 로그 `NOTION_AGENDA`)·`[Markdown .md 저장]`(`meeting-download`), 11개 항목 카드(`#meeting-fields`), Markdown 미리보기(`#meeting-preview`). 작업 상세에서 `[💬 회의실 안건 초안]`으로 바로 열 수 있다.
- `planner.js`의 `detectAiMentions(input, team, projects)`는 프로젝트 이름·힌트를 지운 문장에서 AI 이름을 찾는다(팀 멤버 `까비`가 `까비오피스` 안에서 잘못 감지되지 않도록). **v1.10.0 (PR #8 메모 ③)** — 마스킹 대상 중 AI 이름/별칭과 겹치는 단어(`kkabi`)는 남기므로 `kkabi`는 까비로 감지되고 `kkabi-office`/`까비오피스`는 프로젝트로만 마스킹된다.
- **v1.10.0 (PR #8 메모 ③)** — 병렬·비교 결과 패널은 응답 첫 줄이 이미 `[멤버이름]` 머리말로 시작하면(`hasSpeakerHead()`) `.speaker-prefix`를 중복 렌더하지 않고 `.par-text[data-speaker-inline="1"]`로 표시한다. 머리말이 없는 응답에만 `.speaker-prefix`를 렌더한다.
  **v1.11.0 (PR #9 메모 ①)** — `hasSpeakerHead()`가 괄호 부가정보(`[까바]` ↔ `까바 (@kkaba1)`)와 `·` 조각 형태(`[요구사항 분석 · 까바]`, `[까바 · gpt-4o-mini]`)를 정규화해 비교하므로 이런 머리말에서도 중복 표시하지 않는다. 다른 이름(`[Pickle 2]` vs `Pickle 1`)은 여전히 일치하지 않는다.

### 4.7 코드 수정 요청 · `[코드 작업 결과]` · scopeFiles 밖 경고 (v1.10.0 · Phase 6)

- **진입점** — GitHub 「워크플로 (PR)」 탭의 수정안 카드(`wfEditor`)와 AI 카드(`#wf-ai-card`, `wfAiPanel`)에 **「🤖 이 파일 AI에게 수정 요청」** 버튼(`data-action="wf-ai-request"`). 연결 Task는 `send-to-workflow`(`wf.fromTask`·`wf.fromStep`) 또는 AI 카드의 연결 Task 선택(`data-change="wf-task"`)으로 정한다.
- **프롬프트 (`workflow.js` `buildCodeEditPrompt`)** — ① 요청 대상 파일·브랜치·프로젝트·담당 AI·연결 Task·scopeFiles·추가 지시 ② 프로젝트 기억(`project.memory`) + **`state.docs`의 `AI/MASTER.md` 등 AI 문서 캐시**(문서당 3,000자·최대 3개, 없으면 캐시 없음 명시) ③ 연결 Task의 요구사항·수용 기준·하지 말 것·scopeFiles·연결 단계 결과 ④ **`LOCKED FILES`**(`LOCKS.locksFor`, 다른 작업이 락 중인 파일) ⑤ 현재 파일 원문(최대 60,000자, 초과분은 생략 명시) ⑥ `[코드 작업 결과]` OUTPUT FORMAT. 파일 원문·기억·요구사항·락은 모두 실제 저장 값만 넣는다.
- **호출 (`llm.js` `callCodeEditRequest`)** — `providerOf`·`getMemberKey`·`resolveModel`로 API 멤버를 호출하고 시스템 지시문에 `CODE_EDIT_SYSTEM_RULE`을 붙인다. 키 없음·미지원 엔드포인트는 실제 오류로 표시하며 가짜 수정안을 만들지 않는다. `IDEM.newRunKey('codeedit')` 키를 `wf.ai.idemKey`·활동 로그에 남긴다.
- **`[코드 작업 결과]` 템플릿** — `CODE_WORK_RESULT_TAG`·`CODE_WORK_RESULT_FIELDS`(요약·수정 파일·변경 이유·전체 수정 코드 또는 패치·테스트/검증 포인트)·`CODE_WORK_RESULT_FORMAT`. `parseCodeWorkResult(text)`가 `[담당 AI]`·`[Task]`·`[수정 파일]` 헤더와 1)~5) 섹션을 파싱하고, 4) 섹션(없으면 응답 전체)의 코드 펜스를 추출해 `codeKind`를 `file`(전체 코드) 또는 `patch`(통합 diff)로 구분한다. 템플릿이 아니면 `structured:false`로 정직하게 원문을 표시한다.
  **v1.11.0 (PR #9 메모 ②)** — `structured`는 `[코드 작업 결과]` 헤더 또는 **핵심 섹션 라벨 신호**(2) `수정 파일`, 4) `전체 수정 코드`/`패치`, 또는 헤더+섹션 라벨, 1)·3) 라벨 3개 이상)가 있을 때만 true다. 일반 번호 목록(`1) … 2) …`, `1. … 2. …`)만으로는 false. `1.` 형식은 해당 자리의 라벨(요약·수정 파일·변경 이유·전체 수정 코드·테스트/검증 포인트)이 있을 때만 섹션으로 본다(`sectionLabels`에 감지된 라벨 번호).
- **편집기·Diff 자동 채움** — `parsed.codeKind === 'file'`이면 `matchFileEnding()`으로 원본의 줄바꿈 끝맺음에 맞춰 `wf.draft`에 채우고 기존 LCS Diff(`js/diff.js`)를 즉시 다시 그린다. `patch`는 자동으로 덮어쓰지 않고 패치 표시·복사만 한다(`[수정안에 넣기]` 비활성). 커밋은 자동으로 하지 않는다.
  **검수 보강** — `codeWorkSections()`는 코드 펜스(```·~~~) 안의 `1) …` 번호 줄을 섹션 경계로 보지 않는다(문서·코드 안 번호 목록 때문에 전체 코드가 잘려 자동 채워지는 것을 방지). `wf-ai-request` 응답 대기 중 다른 파일로 전환하면(`ui.wf !== wf || wf.file !== requestFile`) 이전 파일의 응답을 현재 파일 `wf.draft`에 반영하지 않고 `CODE_EDIT_DONE`(미반영)으로만 기록한다.
- **`scopeFiles` 밖 파일 경고** — `workflowScopeCheck(task, file)`이 정확 일치·디렉터리(`/`로 끝)·`*` 와일드카드로 범위를 판정하고 `outOfScope`·`label:'scopeFiles 외 파일'`을 돌려준다. 화면은 편집기 헤더·커밋 카드·AI 카드의 `.wf-scope-badge[data-scope-out]` 배지와 `.wf-scope-warn[data-scope-warning]` 공지로 표시하지만 **차단하지 않는다**. 커밋 확인 모달 문구·승인 레코드 summary에도 `scopeFiles 외 파일`을 넣어 한 번 더 확인한다.
- **권한·담당 프로젝트 가드 (PR #8 메모 ④)** — `codeEditGuard(state, member, projectId, action)`:
  - `request`: `enabled`·`memberAssignedToProject()`·`canRead`·`canWrite`
  - `review`: `canReview` (커밋 모달의 검수 AI 안내 `wfReviewerGuard`)
  - `commit`: `canCommit` (`wfCommitGuard` — AI 수정안을 만든 멤버가 권한이 없으면 커밋 버튼 비활성·게이트 오류·핸들러 차단)
  - `permissions.canMerge`는 항상 `false`이며 커밋·PR 승인 종류는 `COMMIT`·`PR`(+대규모 변경 `LARGE_CHANGE`)뿐이다. 승인은 기존 `approvalConfirm()` 확인 모달을 반드시 거치고 취소하면 거절로 기록된다.
- **활동 로그** — `CODE_EDIT_REQUESTED` · `CODE_EDIT_DONE` · `CODE_EDIT_ERROR` · `CODE_EDIT_BLOCKED`.

### 4.8 검수·테스트 실행기 (`js/review.js`, v1.11.0 · Phase 9)

- `REVIEW_VERDICT = { PASSED: 'review_passed', FAILED: 'review_failed' }`, `REVIEW_VERDICT_LABEL`, `REVIEW_CHECK_STATUS = PENDING|PASS|FAIL`.
- `REVIEW_CHECKLIST` 5종: `feature` 기능 · `security` 보안 · `test` 테스트 · `regression` 회귀 · `scope` scopeFiles 준수(hint 포함).
- `reviewEnsure(task)` — `task.review` 기본 구조(체크리스트 5키·tests[]·history[]·ai) 보장(기존 값 보존). `reviewChecklistState` · `reviewSetItem(task,key,status,note)` · `reviewAddTest(task,{command,result,status,by,note})`(최대 30개) · `reviewRemoveTest` · `reviewTotals` · `reviewSummaryLine`.
- `reviewSetVerdict(task, verdict, state, {note, actor, memberName, memberId, source})` — `task.review.verdict`·`history[]`·활동 로그(`REVIEW_PASSED`/`REVIEW_FAILED`) 기록.
  `review_failed`는 `transitionTask(task, NEEDS_FIX, state, {source:'REVIEW_FAILED'|'REVIEW_FAILED_AI'})`로 되돌리고 알림(`REVIEW_FAILED`)을 남긴다. 이전이 실패였다가 통과하면 `syncTaskPhase()`로 파생 상태로 복귀한다.
- `reviewStartRework(task, state)` — phase를 `IN_PROGRESS`로 전이(`REVIEW_REWORK`), 실패 체크 항목을 PENDING으로 초기화하고, 개발(`build`/`dev`/`implementation`/`develop`) 단계가 `COMPLETED`면 다시 `READY`로 열어(이전 result 보존, note에 재수정 안내) 재작업한다.
- `reviewGuard(state, member, projectId)` — `enabled`·`memberAssignedToProject()`·`permissions.canReview` 확인, `canMerge:false` 항상.
- `buildReviewPrompt({task, project, state, member, file, original, draft, diffText, step})` — 요청·체크리스트 기준·Task 요구사항/수용 기준/doNot/scopeFiles/scope 판정/현재 체크리스트/테스트 스냅샷/개발·QA 단계 결과·검토대상 Diff(또는 원문·수정안 발췌)·프로젝트 기억·`REVIEW_RESULT_FORMAT`(`[검수 결과]`, `[판정] review_passed|review_failed`, 1)~5) `PASS|FAIL`, `[요약]`).
- `parseReviewResult(text)` — `[판정]`·1)~5) 라벨의 PASS/FAIL·`[요약]` 파싱. `structured = [검수 결과] 헤더 || (판정 && 체크 2개 이상)`. 템플릿 외 응답은 `structured:false`, 판정을 적용하지 않는다.
- `llm.js` — `REVIEW_SYSTEM_RULE`·`callReviewRequest({member, prompt, maxTokens, idempotencyKey, forceIdempotencyHeader})`(키 없음·미지원은 실제 `LLMError`, 응답은 `callLLM` 그대로).
- 화면·동작 — 작업 상세 `#review-card` / 워크플로 `#wf-review-card`(`reviewCard(task, {scope, wf})`): 체크리스트 칩(`review-item`)·검수 메모·판정 버튼(`review-verdict`)·재수정 루프(`review-rework`)·테스트 스냅샷 추가/삭제(`review-test-add`/`review-test-remove`)·AI 검수 멤버 선택(`review-ai-member`, `ui.reviewSel`)·`review-ai-run`.
  `runReviewAi()`가 가드 → 키 확인 → 예산 상한 확인(v1.11.1: `COST.budgetCheck` 초과 시 `approvalConfirm({kinds:['COST_INCREASE'], action:'do-review-budget-run'})` 모달, 취소 시 `REJECTED`·호출 0건, 확인 `do-review-budget-run`이 `budgetApproved:true`로 재진입) → `callReviewRequest` → `parseReviewResult` → 체크 항목 `reviewSetItem` → 판정 `reviewSetVerdict(source:'AI_REVIEW')` → `COST.recordUsage(source:'review')` → 활동 `REVIEW_REQUESTED`·`REVIEW_AI_DONE`·`REVIEW_AI_UNSTRUCTURED`·`REVIEW_BLOCKED`·`REVIEW_ERROR`. 워크플로에서는 `reviewPromptContext()`로 현재 파일의 unified diff를 함께 넘긴다. 예상 비용 미리보기(`data-review-cost`) 포함.

### 4.9 예상 비용·요금제 관리 (`js/cost.js`, v1.11.0 · Phase 10)

- `COST_NOTICE`("로컬 추정치 — 실제 청구·한도는 각 프로바이더 콘솔에서 확인하세요.") · `COST_BASIS_NOTE`(문자수÷4 입력, 입력의 약 40%·최소 256·최대 `max_tokens` 출력) · `COST_KIND = free|subscription|api|local|unknown` · `COST_KIND_LABEL` · `MODEL_PRICING`(USD/1M tokens 근사: anthropic `claude-sonnet-4-20250514` 3/15, openai `gpt-4o-mini` 0.15/0.6·`gpt-4o` 2.5/10·`gpt-4.1-mini` 0.4/1.6, xai `grok-3-mini` 0.3/0.5·`grok-3` 3/15, gemini `gemini-2.5-pro` 1.25/10) · `DEFAULT_BUDGET_WARN_USD = 1`.
- `estimateTokens` · `estimateCallCost({providerId, model, provider, promptText, promptChars, maxTokens})` → `{kind, kindLabel, inputTokens, outputTokens, costUsd, priced, note}`. `billingOf()`: 로컬 브리지 → local($0), 단가표 모델 → api(단가 계산), `provider.freeTier` → free($0), providerId 없음(MANUAL) → subscription($0), 그 외 → unknown(`costUsd:null`).
- `costFromTokens` · `formatUsd`(null → '확인 필요', 0 → '$0.00') · `formatTokens`.
- `state.cost.records[]` — `recordUsage(state, {taskId, stepIndex, memberId, memberName, providerId, providerLabel, model, provider, inputTokens, outputTokens, source, ...})`가 id·at·kind·kindLabel·costUsd·estimated:true를 채워 push(최대 500개). 기록 지점: `runApiStep` 성공(실제 `usage` 토큰, source `step`) · `runReviewAi`(source `review`) · `wf-ai-request`(source `codeedit`).
- `costTotals(state, {taskId, since})` → `{count, usd, unknownCalls, byKind}`. 화면의 '세션 누적'은 앱 메모리 `ui.sessionStartedAt`(탭 로드 시각) 이후 기록이다.
- `budgetWarnUsd(state)`(0이면 비활성) · `budgetCheck(state, estimate, {taskId, since})` → `{enabled, warnUsd, soFarUsd, estimateUsd, projectedUsd, exceeded, unknownEstimate}`(추정 단가가 없으면 금액 비교 대신 누적 ≥ 상한일 때만 exceeded).
- `requestApiRun(task, step, member)` — 실행 전 `estimateCallCost` + `budgetCheck`; 초과면 `approvalConfirm({kinds:['COST_INCREASE'], action:'do-api-budget-run'})` 확인 모달(취소는 REJECTED·호출 0건, 확인 `do-api-budget-run` 후에만 `runApiStep`). 무료·로컬·구독은 $0이라 바로 실행.
- **v1.11.1 (PR #10 메모 ①)** — 같은 예산 확인 모달을 `runReviewAi()`(`do-review-budget-run`, AI 검수·오케스트레이터 `orch-review` 포함)와 워크플로 `wf-ai-request`(`budgetConfirmCodeEdit()` → `do-codeedit-budget-run`, `wfCodeEditPrompt()`·`sendWfCodeEditRequest()` 분리)에도 연결했다. 취소는 `REJECTED`·호출 0건, 확인 후에만 `LLM.callReviewRequest`·`LLM.callCodeEditRequest`를 호출한다. `budgetWarnUsd(state)`는 미설정·비숫자·음수면 기본 1 USD, 0이면 비활성이다.
- 화면 — 작업 상세 `#cost-card`(이 작업 누적·세션 누적·전체 기록, kind별 내역, 최근 기록 5건, 예산 상한 안내), 단계 카드 `[data-cost-preview]`, 설정 `#budget-card`(`[data-input="budget-warn-usd"]`·`save-budget`), 검수 카드 `[data-review-cost]`.

### 4.10 통합 오케스트레이션 파이프라인 (`js/orchestrator.js`, v1.11.0 · Phase 11)

- `ORCH_STAGES` 9단계: `plan` 기획 · `assign` 분배 · `lock` 파일 락 · `code` 코드 수정 요청 · `diff` Diff · `review` 검수 · `approval` 승인 대기 · `commit` 커밋·PR · `done` 완료. `ORCH_STAGE_STATUS = done|current|pending|blocked|skipped`.
- `orchestrationState({task, state, wf, opts:{isApiMember, hasKey}})` → `{stages[{key,label,hint,status,detail,isCurrent}], currentKey, next, pct, doneCount, total}`.
  - `plan`: 기획(requirements·ux·design) 단계 완료 여부. `assign`: `startedAt` 또는 RUNNING/DONE 또는 단계 착수 여부. `lock`: `LOCKS.locksHeldByTask`가 scopeFiles를 모두 쥐었거나 착수 후 단계 완료로 락 단계를 지났으면 done(충돌 수 detail). `code`: 개발 단계 결과 또는 워크플로 AI 수정 결과. `diff`: `wf.original !== wf.draft` 또는 `task.github.commit/pr`, 핵심 단계가 다 끝났는데 Diff가 없으면 `skipped`("단계 결과로 검수 진행").
  - `review`: `review_passed`→done, `review_failed`→blocked, 미판정→pending. `approval`: PENDING 승인 존재 시 detail, COMMIT/PR APPROVED → done. `commit`: `github.pr/commit`·stage pr/merge/release·phase PR_OPEN/MERGED → done. `done`: `task.status DONE` 또는 MERGED 기준(단계 완료만으로 파생된 phase DONE은 커밋·PR을 건너뛰지 않는다).
  - `next` — `review_failed` → `review-rework`; 미착수 PLANNED → `orch-start`; 진행 가능한 단계(READY/WORKING/WAITING_FOR_INPUT) → API 멤버+키 있으면 `api-run`(원클릭 실제 호출·예산 상한 확인 모달 유지), 아니면 `open-paste`/`copy-prompt`; 단계 종료 후 미검수 → `orch-review`; 통과 후 PR 전 → 워크플로 열기(`orch-workflow`) 또는 wf 수정안 있으면 `orch-commit`(확인 모달); PR/완료 → `none`("GitHub에서 수동 병합·자동 merge 없음").
- 화면·동작 — 작업 상세 `#orch-card`(`orchStagesHtml`·`orchNextHtml`, 9단계 칩 `[data-orch-stage]`, `[data-orch-next]`, `orch-run` 버튼), 워크플로 `#wf-orch-card`(연결 Task 상태). `actions['orch-run']`이 다음 액션을 실행하고, `orch-commit`은 `wf-commit`(= `approvalConfirm()` 커밋·PR 확인 모달)을 그대로 쓴다. 자동 merge 없음. **v1.11.1 (PR #10 메모 ②)** — `orch-run`의 `orch-review`는 `{ wf: null }` 대신 현재 워크플로 문맥(`node.dataset.scope === 'wf' ? ui.wf : ui.wf.fromTask === task.id ? ui.wf : null`)을 `runReviewAi()`에 넘겨 AI 검수 프롬프트에 현재 파일 Diff를 포함한다.

## 5. 외부 연동

- **GitHub REST v3**(`https://api.github.com`): 읽기(비인증 60회/시간), 쓰기(PAT) — `GET /git/ref/heads/{base}` → `POST /git/refs` → `PUT /contents/{path}` → `POST /pulls`. 기본 브랜치 직접 커밋 차단, 자동 merge 없음, 커밋 전 `sha` 재확인, `scanSecrets` 차단.
- **LLM API**(브라우저 직접 호출, `max_tokens`/`maxOutputTokens` 4096, 멤버 지시문은 system):

| 프로바이더 | 엔드포인트 | 기본 모델 |
| --- | --- | --- |
| Anthropic | `https://api.anthropic.com/v1/messages` | `claude-sonnet-4-20250514` |
| Google Gemini | `https://generativelanguage.googleapis.com/v1beta` | `gemini-2.5-flash` |
| Groq | `https://api.groq.com/openai/v1/chat/completions` | `openai/gpt-oss-120b` |
| OpenRouter | `https://openrouter.ai/api/v1/chat/completions` | `openrouter/free` |
| OpenAI | `https://api.openai.com/v1/chat/completions` | `gpt-4o-mini` |
| xAI (Grok) | `https://api.x.ai/v1/chat/completions` | `grok-3-mini` |
| Z.ai (GLM Flash) | `https://api.z.ai/api/paas/v4/chat/completions` | `glm-4.7-flash` |
| Cohere (Trial) | `https://api.cohere.com/v2/chat` | `command-a-03-2025` |
| ❌ NVIDIA NIM | `https://integrate.api.nvidia.com/v1/chat/completions` | (직접 호출 CORS 차단 — 릴레이로 연결) |
| ❌ HASA Open AI Service Hub | `https://open.hasa.re.kr/v1/chat/completions` | (직접 호출 CORS 차단 — 릴레이로 연결) |
| ❌ Cloudflare Workers AI | `https://api.cloudflare.com/client/v4/accounts/{id}/ai/run/...` | (직접 호출 CORS 차단 — 릴레이로 연결) |
| ❌ SambaNova | `https://api.sambanova.ai/v1/chat/completions` | (직접 호출 CORS 차단 + 402) |

- Anthropic은 `anthropic-version: 2023-06-01`·`anthropic-dangerous-direct-browser-access: true`, Gemini는 `x-goog-api-key` + `systemInstruction`/`contents`, Cohere는 v2 형식(`messages`+`max_tokens`+`stream:false`)을 이 앱이 변환, 나머지는 OpenAI 호환(`Authorization: Bearer`, OpenRouter는 `HTTP-Referer`·`X-Title`).
- ❌ 행은 `export const CONSTRAINED_PROVIDERS`에 있는 **직접 호출 제약** 목록입니다(2026-12-14 브라우저 실측). 릴레이가 설정되지 않으면 `isApiMember()`가 `false`라 호출 버튼을 만들지 않고(깨지는 버튼 없음), `#/team` 카드에 `릴레이 필요`와 이유를 보여 줍니다. 릴레이(Worker URL + 팀 패스코드)가 설정되면 같은 멤버가 API 멤버로 켜지고 OpenAI 호환 어댑터로 릴레이를 거쳐 실행됩니다(Cloudflare Workers AI는 `{ result: { response } }` 응답도 읽음).
- 429(무료 한도)는 `FALLBACK_ORDER`(Gemini → Groq → OpenRouter → Z.ai → Cohere)의 키 있는 멤버로 자동 재시도하고, `apiRun.fallbacks`·활동 로그(`API_FALLBACK`)에 남깁니다(설정 `autoFallback`, 기본 켜짐).
- 402는 `PAYMENT` 코드로 분류해 Mistral(2314)·SambaNova(PAYMENT_METHOD_REQUIRED) 함정을 문구에 포함합니다. 응답이 키를 에코해 오면 `redactKey()`가 `***`로 지운 뒤 저장합니다.

### 5.1 선택형 Cloudflare Workers 릴레이 (`js/relay.js`)

- 설정: `#/settings`·`#/team`의 `무료 릴레이` 카드 — Worker URL(`https`) + 팀 패스코드(sessionStorage만). **둘 다 있어야** `relayConfigured()`가 참.
- 요청 형식(앱 → Worker): `POST <worker url>` + `x-aioffice-passcode`, 본문 `{ target, headers, body }`.
  Worker는 `target` 호스트를 허용 목록(`ALLOWED_HOSTS`: 지원 8종 + 제약 4종)으로 확인하고, 받은 헤더·본문을 그대로 전달한 뒤 상태·본문을 CORS 헤더와 함께 돌려준다.
  키는 앱이 이 Worker로만 보내며, Worker는 `TEAM_PASSCODE`(Secret)와 비교해 거절한다.
- `llm.js`의 `postJson()`과 `claude.js`의 Claude 호출이 `relayConfigured()`일 때 `relayFetch()`로 나가고, 미설정이면 기존처럼 브라우저 직접 호출.
  Worker 자체 오류(`passcode mismatch`·호스트 불가)는 `RELAY_AUTH`, Worker 연결 실패는 `RELAY_NETWORK`로 구분한다.
- `worker.js` 템플릿은 `RELAY.WORKER_TEMPLATE`에 문자열로 들어 있고 화면에서 보기·복사한다(코드에 시크릿 없음).

### 5.2 PIN 키 번들 (`js/keyshare.js`)

- 형식: `AIOFFICE-KEY:1:<salt b64url>.<iv b64url>.<cipher b64url>` · PBKDF2-SHA256 210,000회 → AES-GCM 256, AAD `AIOFFICE-KEY:1`.
- 평문: `{ app, v, at, keys: [{ memberId, name, provider, key }] }`. PIN은 4자 이상.
- 내보내기는 sessionStorage의 키만 모으고, 불러오기는 복호화한 키를 **sessionStorage에만** 쓴다(멤버 id 우선, 없으면 같은 프로바이더의 멤버로 연결).
  PIN이 틀리거나 문자열이 깨지면 AES-GCM 복호화가 실패해 **아무 키도 저장하지 않고** 이유를 보여 준다(localStorage·백업 JSON에는 어떤 경우에도 키가 없다).

### 5.3 로컬 AI 브리지 (`js/llm.js` · `js/data.js` LOCAL_BRIDGES, v1.7.0)

- 대상: `Picklimation`(`http://127.0.0.1:8085/v1/chat/completions`) · `Modutomation`(`http://127.0.0.1:8790/v1/chat/completions`)
  · 사용자가 넣은 `로컬 브리지 (커스텀)` — 모두 OpenAI 호환 + `Authorization: Bearer <owner.key 값>`.
- `localProviderFor(endpoint)`가 loopback(`127.0.0.1`·`localhost`·`::1`)이면 포트로 브리지를 찾아 일반 프로바이더와 같은 모양으로 돌려준다.
  `providerForEndpoint()`가 이를 먼저 보고, `isApiMember()`는 로컬 브리지를 항상 API 멤버로 켠다(릴레이 조건 없음).
- **모델 ID는 코드가 만들지 않는다** — 프리셋의 `model`은 `''`이고, 비어 있으면 `callLLM`이 `NO_MODEL`로 거절한다(추측 모델명 전송 금지).
- **HTTPS 페이지 제약** — `localBridgeRisk()`가 `location`을 읽어 로컬 페이지(`ok`)와 HTTPS 페이지(`warn`)를 나눠,
  혼합 콘텐츠·Private Network Access 차단 가능성과 ① 로컬 실행(`python3 -m http.server 8080`) ② HTTPS 터널(Cloudflare Tunnel·ngrok)
  ③ 브리지 측 CORS·PNA 응답 헤더 설정을 안내한다. 우회 코드는 없고, 막히면 `NETWORK` 실제 오류로 표시된다.
- 멤버 추가는 `#/team`의 `#local-bridge` 카드(`add-local-bridge` 액션) — 같은 주소 중복과 loopback 밖 주소는 거절한다.

### 5.4 비교(Compare) 모드 (`#compare-panel`, v1.7.0)

- `W.COMPARE_LIMITS = { min: 2, max: 4 }` · `W.compareSelectionProblem(count)`로 선택을 검사한다.
- 실행: `runCompareStep()`이 같은 작업 카드를 선택 멤버에게 `Promise.allSettled`로 동시에 보내고,
  성공/거절을 `step.compare.entries[]`(`status: OK|ERROR|UNCERTAIN`, `latencyMs`·`chars`·`outputTokens`·`idempotencyKey`·`message`)로 나눠 담는다.
  한 멤버가 500·타임아웃이어도 다른 응답은 남고, 실패 칸에는 그 실제 오류만 들어간다(대신 채우지 않음).
- 화면: `#compare-panel` 그리드 + `data-cmp-metrics`(지연·글자수·토큰·HTTP) + `data-cmp-summary`(응답 수·가장 빠름·가장 긴 답변·채택).
  `[이 답변 채택]` → `W.applyCompareResult()` → `applyParallelResult(source: 'COMPARE')` + `step.compare.applied` 기록.
- `step.compare`는 선택 필드(마이그레이션 없음).

### 5.5 Idempotency-Key · uncertain 보류 (`js/idem.js`, v1.7.0)

- 형식: `aioffice-<scope>-<uuid>`(scope: `step`·`retry`·`compare`·`parallel`·`debate`·`revision`). 키는 상태(`step.idem`)에만 저장되고 비밀값이 없다.
- 상태: `SENDING → DONE | UNCERTAIN | FAILED | ABSENT`. `attempts`·`headerSent`·`code`·`message`·`settledAt`을 같이 기록한다.
- **헤더 전송 정책** — `idempotencyHeaderAllowed()`가 참인 경로(Worker 릴레이 · 로컬 브리지)에만 `Idempotency-Key` 헤더를 붙인다.
  공개 프로바이더의 CORS 허용 목록에 없는 헤더는 preflight를 깨뜨리므로 기본은 보내지 않고, 설정 `idempotencyHeader`(기본 `false`)로 직접 호출까지 확장할 수 있다.
  릴레이 경유 Anthropic 호출은 `claude.js`가 같은 조건에서 헤더를 붙인다.
- **중복 클릭 차단** — 전송 중에는 버튼이 `disabled`이고, `runApiStep`이 `IDEM.isSending(step)`을 다시 검사해 한 번 더 보내지 않는다.
- **uncertain** — `TIMEOUT`·`NETWORK`·`RELAY_NETWORK`는 결과를 쓰지 않고 `markUncertain()`으로 보류한다. 화면(`#idem-panel`)은 확인 순서 4단계,
  키 표시, `[같은 키로 재시도]`(`retryRun` — 키 유지, `attempts+1`) · `[결과 붙여넣기]` · `[전송 안 됨으로 표시]`(`markAbsent`)를 제공한다.
- 새로고침으로 끊긴 `SENDING`은 `STALE_MS`(90초) 뒤 stale로 읽어 `[전송 확인 필요로 표시]`를 보여 준다.

## 6. 검증

```bash
python3 tests/verify.py     # 로컬 서버 기동 → 헤드리스 검증 → 서버 종료
```

- 1440×900·390×844(신규 v1.5.0·v1.6.0 화면은 360×640 추가)에서 11개 라우트(`#/meeting` 포함) 가로 넘침 0px, 콘솔/페이지 오류 0건, ES 모듈 16개 로드(2026-12-19 기준 336항목).
- **v1.11.1 (PR #10 비차단 메모 3건)**: AI 검수 예산 상한 초과 모달(`COST_INCREASE` PENDING → 취소 REJECTED·호출 0건 → 확인 APPROVED 후에만 호출·`review_passed`·비용 source review), 워크플로 `#wf-orch-card` 원클릭 `orch-run` → `orch-review`가 현재 파일 js/app.js Diff(+line4=44) 문맥 포함, 워크플로 AI 코드 수정 요청 예산 모달(취소 REJECTED·호출 0건 → 확인 후에만 호출·`CODE_EDIT_DONE`·비용 source codeedit), 1440 넘침 0px·캐시 버전 `1.11.1`(총 323항목 → 332항목 → 검수 보강 4항목 336항목). `v1.11.1 검수 보강(까비)`: 워크플로 원클릭 검수(`orch-review`) 예산 상한 초과 모달 확인 후에도 wf Diff 문맥 유지, 예산 상한 0(경고 끔)이면 모달 없이 바로 호출, 코드 수정 요청 예산 모달 승인 시점에 대상 파일이 바뀌면 호출 0건.
- v1.11.0(Phase 9·10·11 + PR #9 메모 2건): `hasSpeakerHead` 괄호·`·` 조각 형태, `parseCodeWorkResult().structured` 핵심 섹션 라벨 판정, review 체크리스트 5종·테스트 스냅샷·`review_passed`/`review_failed`·`NEEDS_FIX` 전이·재수정 루프(`IN_PROGRESS`·개발 단계 READY)·[검수 결과] 파서·`reviewGuard`, 모킹된 AI 검수(프롬프트 맥락·5항목 적용·실패 전이·가드/키 없음/401 실제 오류·호출 0건), 비용 모듈(요금제 5구분·예상 토큰·단가 근사·누적·예산 검사)·실행 전 미리보기·예산 초과 확인 모달(COST_INCREASE)·설정 예산 저장, orchestrationState 9단계·다음 권장 액션·작업 상세 `#orch-card`/`#review-card`/`#cost-card`·원클릭 API 실행·워크플로 `#wf-orch-card`/`#wf-review-card`·Diff 문맥 AI 검수, 1440·390 넘침 0px(총 291항목 → 319항목 → 검수 보강 4항목 323항목).
- **v1.11.0 검수 보강(까비)**: Phase 9 검수 카드 XSS — 테스트 스냅샷 명령·결과와 템플릿 외 AI 검수 응답의 `<img onerror>`·`<script>`가 이스케이프되어 실행되지 않고 원문으로만 보이며 판정을 바꾸지 않음(`REVIEW_AI_UNSTRUCTURED`), AI 검수 진행 중 버튼 잠김·강제 재클릭 무시(실제 호출 1건, `ui.reviewRun` 가드), 파일 락 경합 — 다른 작업이 scopeFiles를 락 중이면 `충돌 1` 표시·시작 전 lock 단계 미완료·내 작업이 쥐면 `1/1` 완료.
- v1.10.0(Phase 6 + PR #8 메모 4건): `[코드 작업 결과]` 파서(전체 코드/패치)·scopeFiles 판정·`codeEditGuard`(canWrite/canReview/canCommit/담당 프로젝트/canMerge false)·`memberStatus` 오류 우선·`kkabi` 별칭 감지,
  워크플로 AI 수정 요청 카드·맥락 칩·`scopeFiles 외 파일` 경고 배지·화면 권한/커밋 가드, 모킹된 OpenAI 수정 요청 1건(원문·AI/MASTER.md 캐시·요구사항·LOCKED FILES·추가 지시·템플릿·Idempotency-Key),
  구조화 결과·편집기/Diff 자동 채움(+1/-1)·파일 링크·패치 미자동 적용, 확인 모달 경고·취소 거절·확인 후에만 브랜치/커밋/PR(merge 없음), 삭제한 시드 멤버 재추가 방지·legacy 1회 merge,
  병렬/비교 `.speaker-prefix` 중복 제거, 1440·390 AI 카드/결과 넘침 0px(총 267항목 → 287항목).
- v1.10.0 검수 보강(까비): 파서 코드 펜스 안 `1) …` 번호 줄 오인 방지, XSS 이스케이프(응답 HTML·스크립트 미실행), 401 실패 경로(가짜 수정안 없음·draft 유지·키 마스킹·`CODE_EDIT_ERROR`), 응답 대기 중 파일 전환 경합(이전 응답 미반영), `codeEditGuard` canRead 검사 → 총 291항목.
- v1.9.0(Phase 1 + Phase 2 1단계): 4인 프리셋·기존 시드 팀 보존 merge·담당 프로젝트/권한(canMerge 항상 false)·AI 상태 6종 파생(저장 필드 없음)·팀/대시보드 상태 표시·멤버 추가/편집 모달, `#/meeting` 라우트·내비 11개(기존 10개 유지)·Notion 안건 초안 11개 항목·phase/승인 이력 재사용·한줄 결론·클립보드 복사·`.md` 다운로드·프로젝트/Task 선택·카드 OUTPUT FORMAT `[이름]` 머리말·결과 표시 `.speaker-prefix`(저장 결과 원문 보존)·state/task `approvals` 초기화·stale PENDING 자동 거절·390px 회의실/팀 카드 넘침 0px.
- v1.8.0(Phase 3): 12상태 정의·시드/legacy 마이그레이션, 전이표 허용/금지, 화면 변경/재계산과 이력·활동 로그,
  락 획득 4개·충돌 비탈취·강제 인수·해제, 작업 로그 MD 클립보드/다운로드, 승인 PENDING→REJECTED/APPROVED와 phase 전이,
  승인 이력 UI, 워크플로 락 보호/강제 해제, 390px 새 카드 넘침 0px, 작업 목록 phase 배지(총 243항목 → v1.9.0에서 267항목).
- v1.7.0: 로컬 브리지 카드(프리셋·owner.key Bearer·HTTPS 제약 안내), 프리셋 → API 멤버(모델 빈값·중복/외부 주소 거절),
  `NO_MODEL` 거절(요청 0건), Bearer·모델·작업 카드 본문·`Idempotency-Key` 헤더, 전송 중 중복 클릭 차단(요청 1건), 네트워크 끊김 → `UNCERTAIN`(결과 없음·자동 재전송 없음),
  같은 키 재시도(2회차), 비교 3명 동시 질의·500 격리·지표/요약·채택·2~4명 제한, 390 넘침(총 220항목).
- v1.6.0: PIN 번들 내보내기/불러오기/잘못된 PIN 거절/`localStorage`·백업 미포함, `#/dashboard` 무료 API 상태판(키 있음·429 제한·폴백 가능),
  [팀 키 번들 불러오기] 모달, `#/tasks` 노션 `[이름]` 양식 복사(단계 결과·토론 합의안), Worker 템플릿 보기/복사,
  릴레이 저장·확인·경유 호출(엔벨로프 target·키 헤더·패스코드, 직접 호출 0), 릴레이 없이는 CORS 제한 멤버가 API가 아니고 릴레이를 넣으면 켜짐(총 203항목).
- v1.5.0: 병렬 실행(두 프로바이더 동시 호출·같은 카드·나란히 표시·답변 채택), 모의 미리보기(실제 호출 0건·적용 버튼 없음),
  토론 3라운드와 합의안, 재실행(API 실제 호출 본문에 지시·직전 결과 포함 / MANUAL 복사·붙여넣기), 메모리 승격과 중복 방지,
  페르소나 4종 판정 저장, 재현 경로 → Create Fix Task 전달.
- 핵심 흐름: 커맨드 센터 → PLAN → START → 카드 복사 → 결과 붙여넣기 → 다음 카드에 결과 주입, 새로고침 후 상태 유지.
- QA·프로젝트 추가·메모리 편집·커넥터·AI 멤버 추가/삭제·이름 감지·알림·diff 단위 검증.
- GitHub 워크플로 쓰기는 `api.github.com` **모킹**으로 검증(실제 브랜치/PR을 만들지 않음), 시크릿 차단은 요청 0건으로 확인.
- LLM: 키 없음 안내, `sessionStorage`에만 저장, 실제 Anthropic 401·Gemini 400을 인증 오류로 표시, 6개 프로바이더 요청 형식(헤더·본문·파싱) 확인. 성공 경로는 네트워크 응답만 스텁.
- 시드 프로젝트 수·버전 기대값은 `tests/verify.py`에 있다 — 시드나 버전을 바꾸면 함께 갱신한다.

## 7. 제약

- 검증 샌드박스에는 Chromium 공유 라이브러리가 없어 `tests/setup_browser_libs.py`가 `/workspace/.browserlibs/`에 풀고 `LD_LIBRARY_PATH`로 잡는다(일반 PC 불필요).
- GitHub 비인증 한도(60회/시간)를 다 쓰면 실데이터 검사 대신 "한도 초과 안내" 확인으로 대체하고 스크린샷을 남긴다.
- GitHub App 연결에는 저장소 생성·Pages 활성화·워크플로 푸시 권한이 없다 — 저장소·Pages·`.github/workflows`는 브라우저/웹 편집기로 처리한다.
- Phase 2(미구현): 스트리밍 응답, MCP 자동 실행, 이슈 생성 UI·Actions 로그·PR 병합 자동화, 서버 동기화·계정, 카드 템플릿 편집기.

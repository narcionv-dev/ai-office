# 현재 작업 지시서 (CURRENT_TASK)

작업은 **ChatGPT(기획/지시) → Muse(디자인) → 까비·까바(구현) → QA → GitHub 저장 → 테스트 → 최종 검수** 순서로 이 문서를 기준으로 전달하고 결과를 기록합니다.

---

## 최신 작업 — 2026-12-19 · v1.11.1 PR #10 비차단 메모 3건 보완 (AI 검수·코드 수정 요청 예산 상한 모달 · orch-review Diff 문맥 · README 예산 기본값 문구)

- **Task**: `ai-office` PR #10 비차단 메모 3건 보완 — ① **AI 검수 요청**과 **워크플로 AI 코드 수정 요청**(오케스트레이터 `orch-run` → `orch-review` 포함)에도 `requestApiRun`과 같은 예산 상한 `COST_INCREASE` 확인 모달 연결(취소 시 `REJECTED`·LLM 호출 0건, 확인 후에만 호출), ② 워크플로 `#wf-orch-card`의 원클릭 검수(`orch-run` → `orch-review`)가 `{ wf: null }` 대신 현재 워크플로 파일·Diff 문맥(`wf`)을 넘겨 AI 검수 프롬프트에 현재 파일 Diff 포함, ③ `README.md`의 `migrate()` 예산 기본값 설명을 실제 `budgetWarnUsd()` 접근자 동작(미설정 시 기본 1 USD, 0이면 끔)에 맞게 정정
- **Status**: 까비 검수·보강 완료 — 브랜치 `fix/v1110-review-followup`, `main` 병합·Pages 배포 예정(자동 merge 금지)
- **핵심 구현**: `js/app.js`(runReviewAi 예산 확인·`do-review-budget-run`, `wfCodeEditPrompt`·`budgetConfirmCodeEdit`·`sendWfCodeEditRequest`·`do-codeedit-budget-run`, `orch-run` wf 문맥 전달, 버전·화면 표기 v1.11.1) · `js/data.js`(프로젝트 기억 current) · `index.html` · `js/*.js`(import `?v=1.11.1`) · `README.md` · `AI/*.md`
- **검증**: `python3 -u tests/verify.py` **ALL PASS (336/336)** — 기존 323개 회귀 0 + v1.11.1 검사 9개(AI 검수 예산 모달 PENDING→취소 REJECTED·호출 0건→확인 후에만 호출·비용 기록, 워크플로 `#wf-orch-card` 원클릭 `orch-review` Diff(+line4=44) 문맥 포함, 코드 수정 요청 예산 모달 취소 REJECTED·호출 0건→확인 후에만 호출·CODE_EDIT_DONE) + 까비 검수 보강 4개(orch-review 예산 모달 확인 후 wf Diff 문맥 유지, 예산 0이면 모달 없이 바로 호출, 승인 시점 파일 변경 시 호출 0건) · 1440×900·390×844 가로 넘침 0px · 콘솔/페이지 오류 0건 · 캐시 버전 `1.11.1` 일괄(ES 모듈 16개)
- **Next**: 까비 검수·병합 후 Pages 배포 확인

---

## 2026-12-19 · v1.11.0 Phase 9·10·11 + PR #9 비차단 메모 2건 (검수·테스트 실행기 · 예상 비용·예산 상한 · 통합 오케스트레이션)

- **Task**: `ai-office` 1단계 정적 구조 네 번째 작업 — ① PR #9 메모 ① `hasSpeakerHead()` 괄호·`·` 조각 머리말 보완, 메모 ② `parseCodeWorkResult().structured` 핵심 섹션 라벨(`수정 파일`·`전체 수정 코드` 등) 확인,
  ② **Phase 9** `js/review.js`(신규): 검수 체크리스트 5종(기능·보안·테스트·회귀·scopeFiles 준수)·`review_passed`/`review_failed` 판정·테스트 명령/결과 스냅샷·`review_failed`→`NEEDS_FIX`→재수정 루프(`IN_PROGRESS`, 개발 단계 READY)·`reviewGuard`(canReview·담당 프로젝트)·`[검수 결과]` 파서·`llm.callReviewRequest` AI 자동 검수(`#review-card`·`#wf-review-card`),
  ③ **Phase 10** `js/cost.js`(신규): 실행 전 예상 토큰·비용 미리보기, 요금제 5구분(무료/구독/API/로컬/미등록), Task/세션 누적 예상 비용(`state.cost.records[]`), 예산 상한(`settings.budgetWarnUsd`)·초과 시 `COST_INCREASE` 확인 모달(`#cost-card`·`#budget-card`),
  ④ **Phase 11** `js/orchestrator.js`(신규): 기획→분배→파일 락→코드 수정→Diff→검수→승인 대기→커밋·PR→완료 9단계 상태바·다음 권장 액션·원클릭 실행(`orch-run`, API 멤버만 자동·커밋/PR/Merge는 확인 모달 유지)을 작업 상세 `#orch-card`·워크플로 `#wf-orch-card`에 통합
- **Status**: 구현·검증 완료 — 브랜치 `feat/phase9-12-orchestration`, PR 까비 검수·병합 대기(자동 merge 금지)
- **핵심 구현**: `js/review.js` · `js/cost.js` · `js/orchestrator.js`(신규) · `js/workflow.js`(파서 structured 보강) · `js/llm.js`(`callReviewRequest`·`REVIEW_SYSTEM_RULE`) · `js/data.js`(`task.review`·`cost.records`·`budgetWarnUsd` 마이그레이션) · `js/app.js`(검수·비용·오케스트레이션 카드/액션·`hasSpeakerHead`·설정 예산) · `styles.css` · `index.html`
- **검증**: `python3 -u tests/verify.py` **ALL PASS (323/323)** — v1.11.0 검사 28개 + 검수 보강 4개(까비: Phase 9 XSS 이스케이프·AI 검수 진행 중 중복 요청 차단·파일 락 경합) 추가(PR #9 메모 2건 · review 5항목/판정/재수정 루프/AI 검수 5경로 · 비용 5구분/누적/예산 모달 · 오케스트레이션 9단계/원클릭 · 워크플로 통합 · 1440·390 넘침 0px) · 캐시 버전 `1.11.0` 일괄(ES 모듈 16개) · 콘솔/페이지 오류 0건 · 스크린샷 `work/ai-office-v1110-shots/ai-office-v1110-*.png`
- **Next**: 까비 검수·병합 후 Pages 배포 확인. Notion API 실연동(2단계)·Worker KV 다중 기기 락은 이후 작업

---

## 2026-12-19 · v1.10.0 Phase 6 + PR #8 비차단 메모 4건 (이 파일 AI에게 수정 요청 · `[코드 작업 결과]` · scopeFiles 밖 경고 · 권한/담당 프로젝트 가드)

- **Task**: `ai-office` 1단계 정적 구조 세 번째 작업 — ① Phase 6: GitHub 워크플로 「이 파일 AI에게 수정 요청」(현재 파일 원문 + 프로젝트 기억·`AI/MASTER.md` 캐시 + 연결 Task 요구사항 + `LOCKED FILES` 자동 첨부 → API 멤버 호출),
  `[코드 작업 결과]` 표준 템플릿(요약·수정 파일·변경 이유·전체 수정 코드 또는 패치·테스트/검증 포인트) 구조화와 반환 코드의 편집기·LCS Diff 자동 채움(패치는 미자동 적용), `scopeFiles 외 파일` 경고 배지(차단 대신 확인),
  기존 `approvalConfirm()` 확인 모달 경계 유지(자동 커밋·자동 merge 없음), ② PR #8 메모 4건: `memberStatus()` 오류(FAILED/apiError) 우선, 삭제한 시드 멤버 재추가 방지(`meta.teamSeedMerged`), 병렬·비교 `.speaker-prefix` 중복 제거·`kkabi` 별칭 마스킹 분리, `codeEditGuard()`(canWrite/canReview/canCommit·담당 프로젝트·canMerge 항상 false)
- **Status**: 구현·검증 완료 — 브랜치 `feat/phase6-code-edit-requests`, PR 까비 검수·병합 대기(자동 merge 금지)
- **핵심 구현**: `js/workflow.js`(`CODE_WORK_RESULT_*`·`buildCodeEditPrompt`·`parseCodeWorkResult`·`matchFileEnding`·`workflowScopeCheck`·`codeEditGuard`), `js/llm.js`(`callCodeEditRequest`·`CODE_EDIT_SYSTEM_RULE`), `js/github.js`(`fileUrl`),
  `js/data.js`(`memberStatus` 오류 우선·`meta.teamSeedMerged` migrate), `js/planner.js`(`maskProjectWords` AI 별칭 보호), `js/app.js`(`wfAiPanel`·`wf-ai-request`·`wf-ai-apply`·`wf-commit` 가드·scope 경고·`hasSpeakerHead`), `styles.css`
- **검증**: `python3 -u tests/verify.py` **ALL PASS (291/291)** — v1.10.0 검사 20개 + 검수 보강 4개(파서 코드 펜스 경계·XSS 이스케이프·401 실패 경로·응답 중 파일 전환 경합, canRead 가드는 기존 검사에 포함) · 캐시 버전 `1.10.0` 일괄(ES 모듈 13개) · 1440×900·390×844 가로 넘침 0px · 콘솔/페이지 오류 0건 · 스크린샷 `work/ai-office-v1100-shots/ai-office-v1100-code-result-*.png`
- **검수 보강 (까비)**: `codeWorkSections()` 코드 펜스 안 번호 줄 오인 방지 · `wf-ai-request` 응답 중 다른 파일로 전환 시 이전 응답 미반영(CODE_EDIT_DONE 기록)
- **Next**: 까비 검수·병합 후 Pages 배포 확인. Phase 7(Diff 요약 카드)·Phase 8(PR 체크/배포 상태)·Phase 2 2단계(Notion API 실연동)는 이후 작업

---

## 2026-12-19 · v1.9.0 Phase 1 + Phase 2 1단계 (AI 멤버 관리·6종 AI 상태 · `#/meeting` AI 회의실 · `[이름]` 머리말)

- **Task**: `ai-office` 1단계 정적 구조 두 번째 작업 — ① Phase 1: 멤버 `assignedProjectIds[]`·`permissions{canRead,canWrite,canReview,canCommit,canMerge:false}` 선택 필드,
  기존 시드 팀(`Pickle 1/2` 포함) 보존 + 4인 프리셋(까비·까바·키링·Muse) 없는 id만 merge, `memberStatus()`로 렌더 시 파생하는 **AI 상태 6종**(ONLINE/WORKING/WAITING/REVIEWING/ERROR/OFFLINE)을 팀 카드·대시보드에 표시,
  ② Phase 2 1단계: `#/meeting` AI 공용 회의실(기존 10개 라우트 유지 + `💬 AI 회의실`), `js/notion.js`(신규)의 `agendaFields()`·`agendaMarkdown()`로 Notion 안건 초안 11개 항목·`task.phase`·`approvalHistory()` 재사용·한줄 결론·클립보드 복사·`.md` 저장(수동 복사 / 2단계 API 연동 예정, API·토큰 없음),
  카드 `OUTPUT FORMAT`·결과 표시에 `[이름]` 머리말 규칙,
  ③ Phase 3 비차단 정리: `defaultState()`·`migrate()` `state.approvals: []`·`task.approvals: []` 초기화 보장, `cleanupStaleApprovals()`로 새로고침 stale PENDING 자동 거절
- **Status**: 구현·검증 완료 — 브랜치 `feat/phase1-phase2-meeting`, PR 까비 검수·병합 대기(자동 merge 금지)
- **핵심 구현**: `js/notion.js`(신규) · `js/data.js`(`AI_STATUS`·`MEMBER_PERMISSIONS`·`TEAM_PRESETS`·`mergeSeedTeam`·`memberStatus`·`normalizeMemberFields`·`defaultState/migrate` approvals),
  `js/workflow.js`(`cleanupStaleApprovals`·카드 OUTPUT FORMAT `[이름]`), `js/planner.js`(프로젝트 이름 마스킹 — `까비오피스` 오감지 방지),
  `js/app.js`(팀 카드/모달 담당 프로젝트·권한·6종 상태, 대시보드 AI 상태 카드, `viewMeeting`·meeting 액션, 결과 `.speaker-prefix`), `styles.css`
- **검증**: `python3 -u tests/verify.py` **ALL PASS (267/267)** — v1.9.0 검사 22개 추가 · 캐시 버전 `1.9.0` 일괄(ES 모듈 13개, `js/notion.js` 추가) ·
  1440×900·390×844 가로 넘침 0px · 콘솔/페이지 오류 0건 · 스크린샷 `work/ai-office-v190-shots/ai-office-v190-*.png`
- **Next**: 까비 검수·병합 후 Pages 배포 확인, Notion API 실연동·Worker 다중 기기 락은 2단계 예정(QA FAIL vs PR_OPEN 우선순위는 Phase 9 때 재검토)

---

## 2026-12-19 · v1.8.0 Phase 3 (Task 12상태 머신 · 로컬 파일 락 · 승인 레코드 · 작업 로그 MD) — PR #7 병합(006476e)

- **Task**: `ai-office` 1단계 정적 구조 Phase 3 — ① `task.phase` 12상태 머신(기존 `TASK_STATUS` 5종 유지 + 파생·전이),
  ② `js/locks.js` localStorage 단일 브라우저 파일 락(TTL·강제 해제·충돌 경고·워크플로 편집/커밋 보호),
  ③ `task.approvals[]` 승인 레코드(커밋·PR·대규모 변경·삭제·건너뛰기 확인 모달과 연결, 취소는 거절),
  ④ 작업 로그 Markdown 내보내기(파일 저장·클립보드)
- **Status**: 구현·검증 완료 (`main` 병합됨)
- **검증**: `tests/verify.py` **ALL PASS (243/243)** — Phase 3 검사 21개 추가 · 캐시 버전 `1.8.0` 일괄

아래는 직전 작업(v1.7.0) 지시서입니다.

---

## 2026-12-16 · v1.7.0 로컬 브리지 · 비교(Compare) · Idempotency-Key

- **Task**: 승인된 개선 3가지를 실제 동작 코드로 적용 — ① Picklimation·Modutomation 로컬 브리지 프리셋(owner.key Bearer · 모델 ID 직접 입력),
  ② 여러 AI 나란히 비교(2~4명 · `Promise.allSettled` · 채택), ③ 실행마다 `Idempotency-Key` + 타임아웃/네트워크 끊김 시 `uncertain(전송 확인 필요)` 보류
- **Status**: 구현·검증 완료 (`main` 병합됨)
- **검증**: `tests/verify.py` **ALL PASS (220/220)** · 캐시 버전 `1.7.0` 일괄

아래는 직전 작업(v1.6.1) 지시서입니다.

---

## Task
- **2026-12-15 · v1.6.1 — 누진마크 수집·검증 공동 작업 세팅**

## Status
- `TASK-20261215-002` 시드 작업 — `RUNNING` · 1단계(요구사항 분석) `COMPLETED` · 2단계(UX 분석) `READY`

## 기준 문서
- `narcionv-dev/kkabi-office` `AI/MARK_COLLECTION.md` (PR #30 병합)

## 구현 결과
- `js/data.js`(시드 작업·프로젝트 메모리·`docPaths` 7종·`mergeSeedTasks()`), 캐시 버전 `1.6.1` 일괄
- `tests/verify.py` 새 검사 3개 (총 205)

---

## 옛 기록 — 2026-12-15 · v1.6.0 API 공유·활성화 (까바 측 구현 PR)
- **Task**: AI OFFICE API 공유·활성화
  - 원본 참고: 팀 키 공유(PIN 암호화 1줄 번들), 무료 API 상태판, 노션 토론방 양식, Cloudflare Workers 무료 릴레이

## Goal
- 브라우저 sessionStorage에만 있던 팀의 API 키를 **PIN으로 암호화한 1줄 문자열**로 다른 기기·팀원에게 넘기고,
  첫 화면에서 **무료 API의 오늘 상태**를 확인하며, CORS로 막힌 무료 API까지 **선택형 Worker 릴레이**로 쓸 수 있게 한다.
- 검수에서 나온 결과를 노션 토론방에 그대로 붙일 수 있도록 **`[이름]` 머리말 노션 양식 1클릭 복사**를 붙인다.

## Requirements
- **A1. PIN 키 번들 (`#/settings`)** — sessionStorage의 API 키들을 4자리 이상 PIN으로 암호화한
  `AIOFFICE-KEY:1:…` 1줄로 내보내기(WebCrypto AES-GCM + PBKDF2-SHA256 210,000회). 다른 기기·팀원이
  1줄 + PIN으로 불러오면 키가 **sessionStorage에만** 복원된다(`localStorage`·백업 JSON 금지).
  잘못된 PIN은 아무 키도 저장하지 않고 거절하고, 공유 주의 안내와 **[전체 키 초기화]** 를 둔다.
- **A2. 오늘의 무료 API 상태판 (`#/dashboard`)** — 무료 프로바이더별 **연결됨 / 429 제한 / 폴백 가능**을 한눈에.
  **[팀 키 번들 불러오기]** 버튼은 1줄 + PIN 입력 모달을 연다.
- **B. 노션 토론방 `[이름]` 양식 (`#/tasks`)** — 단계 결과와 토론 합의안 아래에 `[까바]` 같은 머리말이 자동으로
  들어간 노션 마크다운 1클릭 복사. 작성자명은 설정에서 바꾼다(기본 `까바`).
- **C. Cloudflare Workers 무료 릴레이 (선택)** — `#/settings`·`#/team`에 복붙용 `worker.js` 템플릿 보기·복사 +
  Worker URL·팀 패스코드 입력칸(sessionStorage). 설정이 있으면 `llm.js`·`claude.js` 호출이 릴레이로 나가고
  (CORS 제한 무료 API 포함), 없으면 기존 브라우저 직접 호출을 유지한다.

## Do Not
- API 키·GitHub PAT·팀 패스코드를 코드·문서·`localStorage`·백업 JSON에 넣기 금지 (sessionStorage만)
- 기본 브랜치 직접 커밋·PR 자동 merge 금지
- 확인되지 않은 수치·제품명·API 응답 생성 금지 — 릴레이·연결 테스트 실패는 실제 오류로 표시
- 기존 10개 라우트·화면 구조 임의 변경 금지, 기존 `ai_office_state_v1` 데이터 손상 금지
- 릴레이가 없는데 CORS 제한 API의 호출 버튼을 만들어 깨지는 흐름을 다시 넣지 않는다 (v1.4 계약 유지)

## Files to modify
- `js/keyshare.js`(신규) — `exportKeyBundle` · `importKeyBundle` · `pinProblem` · `looksLikeBundle`
- `js/relay.js`(신규) — `getRelayConfig` · `setRelayConfig` · `relayConfigured` · `relayFetch` · `testRelay` · `WORKER_TEMPLATE`
- `js/llm.js` — 릴레이 경로(`postJson`)·Worker 오류 분류·CORS 제한 프로바이더 인식(`relayProvider`)·`freeApiStatuses`
- `js/claude.js` — Anthropic 호출의 릴레이 경로
- `js/app.js` — 키 번들 카드·불러오기 모달·전체 초기화, 상태판, 릴레이 카드(설정·팀), 노션 양식 복사, 작성자명, 액션
- `js/data.js` — `settings.authorName` 기본값 `까바`
- `styles.css` — 번들·상태판·릴레이·템플릿 스타일(360px 넘침 0)
- `index.html` — 캐시 버전 `1.6.0`
- `tests/verify.py` — v1.6.0 검증 29개 추가(총 203)
- `AI/CHANGELOG.md` · `AI/CURRENT_TASK.md` · `AI/TECHNICAL.md` · `README.md`

## Acceptance Criteria
- [x] `python3 tests/verify.py` 전 항목 통과(203/203 · 1440×900·390×844·360×640 가로 넘침 0px · 콘솔/페이지 오류 0건)
- [x] PIN 내보내기 1줄이 `AIOFFICE-KEY:1:`로 시작하고 평문 키가 없으며, `localStorage`·백업 JSON에도 키가 없음
- [x] 올바른 PIN은 키를 sessionStorage에 복원하고, **잘못된 PIN은 아무 키도 저장하지 않고 거절**
- [x] `#/dashboard` 상태판이 연결됨·429 제한·폴백 가능을 마지막 연결 확인 근거로 표시
- [x] `#/tasks` 단계 결과·토론 합의안에서 `[이름]` 머리말 노션 양식이 복사되고 작성자명이 반영됨
- [x] `worker.js` 템플릿 보기·복사, Worker URL·팀 패스코드 sessionStorage 저장
- [x] 릴레이 설정 시 호출이 Worker로만 나가고(엔벨로프 target·키 헤더·패스코드, 직접 호스트 호출 0), 미설정 시 기존 직접 호출
- [x] CORS 제한 NVIDIA NIM은 릴레이 없으면 API가 아니고(호출 버튼 없음), 릴레이를 넣으면 실행됨
- [x] `?v=` 캐시 버전이 1.6.0으로 일치
- [ ] 라이브(`https://narcionv-dev.github.io/ai-office/`) 확인 — 병합·배포는 주민균 님 측 담당

## Test Result
- `cd repos/ai-office && python3 tests/verify.py` → **ALL PASS (203/203)**
  - 신규 29개: 키 번들 카드·worker 템플릿·전체 초기화·PIN 내보내기 형식·localStorage/백업 미포함·잘못된 PIN 거절·
    올바른 PIN 복원·상태판 3상태·팀 키 번들 모달·노션 단계 결과/작성자명/토론 합의안 복사·릴레이 저장/확인/템플릿 복사·
    직접 호출 유지·CORS 제한 멤버(릴레이 전/후)·NVIDIA·Gemini 릴레이 엔벨로프·390/360 넘침 4개
- 스크린샷: `/workspace/work/ai-office-v160-shots/`
  (`ai-office-v160-dashboard-1440.png`, `ai-office-v160-free-api-status-1440.png`, `ai-office-v160-key-bundle-1440.png`,
  `ai-office-v160-key-bundle-export-1440.png`, `ai-office-v160-bundle-modal-1440.png`, `ai-office-v160-relay-settings-1440.png`,
  `ai-office-v160-notion-step-1440.png`, `ai-office-v160-notion-consensus-1440.png`, `ai-office-v160-relay-only-member-1440.png`,
  `ai-office-v160-settings-1440.png`, `ai-office-v160-team-1440.png`, `ai-office-v160-dashboard-390.png`,
  `ai-office-v160-settings-390.png`, `ai-office-v160-team-390.png`, `ai-office-v160-task-390.png`)
- 실제 네트워크 대신 `page.route` 모킹으로 요청 본문·헤더·경유 여부만 검증(실제 키 없음)

## Final Result
- 브랜치 `feat/v1.6.0-api-sharing-activation`, PR `narcionv-dev/ai-office` (자동 merge 없음 — 까비 검수 후 병합)
- 병합·Pages 배포·라이브 확인은 주민균 님 측 담당

---

## 이전 완료 — v1.5.0 (2026-12-15)

### Task — 병렬·토론 모드 + 단계별 피드백 재실행 + 페르소나 QA
- **내용**: 병렬/토론 실행(ANSWER→CRITIQUE→CONSENSUS), 모의 미리보기, 단계 재실행, 프로젝트 메모리 승격,
  모바일 페르소나 4종, 재현 경로 → Create Fix Task
- **결과**: `python3 tests/verify.py` 174/174, PR 병합 `c2213ce`

## 마지막 완료 작업 (2026-12-14)

### Task — v1.4.0 무료 AI API 확장 + 실무 개선 4종
- **내용**: Z.ai GLM Flash·Cohere Trial 커넥터, CORS/인증 제약 안내 4종, 연결 테스트 200/401/402/429/CORS 배지,
  429 자동 폴백, 0원 무료 AI 팀 프리셋, 작업 결과 → `#/github` 워크플로 프리필
- **변경 파일**: `js/llm.js`, `js/data.js`, `js/app.js`, `styles.css`, `index.html`, `tests/verify.py`, `AI/*.md`
- **Test Result**: 154~155/155 통과, 병합 `bc3233d`
- **주의사항**: Z.ai CORS는 HTTP/2에서만 통과(2026-12-14 Chromium 실측)

### Task 1 — 6개 공동 프로젝트 연결 + `AI/` 문서 (2026-12-13, v1.3.2)
- **내용**: `SEED_PROJECTS` 6개, 4개 저장소에 `AI/*.md` 6종, `docPaths` 6종, `migrate()` 병합
- **주의사항**: `단초점 렌즈 가이드`(`narcion-spec/option-pro`)는 까바 측 관리 저장소라 `docPaths`를 비워 둔다

### Task 2 — GitHub 연동 고도화 (까바 PR #1, v1.3.1)
- **내용**: 파일 확인 → 수정안 → diff → 새 브랜치 커밋 → PR 생성, 시크릿 차단, 기본 브랜치 직접 커밋 금지
- **커밋**: `061222d` · **Test Result**: 130/130 통과(쓰기 경로는 `api.github.com` 모킹)

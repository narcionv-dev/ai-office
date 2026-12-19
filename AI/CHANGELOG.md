# 변경 이력 (CHANGELOG)

모든 AI(까비 · 까바 · ChatGPT · Muse · Kling)와 작업자는 변경한 뒤 아래 형식으로 이력을 남깁니다.

### 기록 형식
- **날짜**: YYYY-MM-DD
- **작업 내용**: 무엇을 추가·수정·삭제했는지
- **변경 파일**: 수정/추가된 파일 경로
- **변경 이유**: 어떤 요청·문제를 해결했는지
- **테스트 결과**: `tests/verify.py` 결과·라이브 확인
- **주의사항**: 캐시 버전·마이그레이션·남은 이슈

---

---

## 2026-12-19 (v1.11.1 — PR #10 비차단 메모 3건 보완: AI 검수·코드 수정 요청 예산 상한 모달 · orch-review Diff 문맥 · README 예산 기본값 문구, 까바)
- **날짜**: 2026-12-19
- **작업 내용**:
  - **① AI 검수·워크플로 코드 수정 요청에 예산 상한 `COST_INCREASE` 모달 연결**:
    1. `runReviewAi()` (`js/app.js`) — `reviewGuard`·키 확인 뒤 프롬프트를 만들고 `COST.estimateCallCost` + `COST.budgetCheck(state, est, {since: ui.sessionStartedAt})`로 실행 전 예상 비용을 검사한다. `check.exceeded`면 `requestApiRun()`과 같은 `approvalConfirm({kinds:['COST_INCREASE'], action:'do-review-budget-run'})` 확인 모달을 먼저 연다. 취소(`close-modal`)하면 승인 거절(`REJECTED`)로 기록되고 LLM 호출은 0건, [확인]을 누른 `do-review-budget-run`만 `runReviewAi(..., {budgetApproved:true})`로 실제 호출한다. 오케스트레이터 `orch-run` → `orch-review`도 같은 `runReviewAi()`를 타므로 함께 적용된다.
    2. 워크플로 AI 코드 수정 요청 (`wf-ai-request`) — 프롬프트 생성·가드·키 확인 뒤 `budgetConfirmCodeEdit()`가 `COST.budgetCheck`로 검사해 초과면 `approvalConfirm({kinds:['COST_INCREASE'], action:'do-codeedit-budget-run'})` 모달을 연다. 취소 시 `REJECTED`·호출 0건, 확인 `do-codeedit-budget-run`이 현재 파일이 그대로인지·가드·키를 다시 확인한 뒤 `sendWfCodeEditRequest()`로 호출한다. `wf-ai-request`의 실행부는 `wfCodeEditPrompt()`·`sendWfCodeEditRequest()`로 분리했다.
  - **② 워크플로 원클릭 검수(`orch-run` → `orch-review`) Diff 문맥 전달** — `actions['orch-run']`이 `runReviewAi(task, ..., { wf: null })` 대신 현재 워크플로 문맥(`node.dataset.scope === 'wf' ? ui.wf : ui.wf.fromTask === task.id ? ui.wf : null`)을 넘긴다. 이제 `#wf-orch-card`에서 검수를 원클릭해도 `reviewPromptContext()`가 현재 파일 `js/app.js` 원문·수정안 Diff를 AI 검수 프롬프트에 포함한다.
  - **③ README 예산 기본값 문구 정정** — `README.md` 상태 확장 문단을 실제 코드와 맞췄다: `COST.budgetWarnUsd(state)` 접근자가 미설정·숫자가 아니거나 음수면 **기본 1 USD**를 반환하고 **0이면 경고를 끔**, `migrate()`는 `settings`에 키가 없으면 `defaultState()`의 1 USD를 채우고 이미 정한 값(0 포함)은 보존한다. 예상 비용 절·상태 확장 절·워크플로 카드 절에 AI 검수·코드 수정 요청 예산 모달과 `orch-review` Diff 문맥을 명시.
  - **④ 버전** — 캐시 버스터 `?v=1.11.1` 일괄(`index.html`·`js/*.js` import), 화면 표기 `v1.11.1`(footer·설정 «이 앱에 대해»), `AIOffice.version = '1.11.1'`, `js/data.js` 프로젝트 기억 `current` 갱신.
- **변경 파일**: `js/app.js` · `js/data.js` · `index.html` · `js/{claude,cost,github,llm,locks,notion,orchestrator,planner,review,workflow}.js`(import 캐시 버전) · `tests/verify.py` · `tests/last-run.json` · `README.md` · `AI/MASTER.md` · `AI/TECHNICAL.md` · `AI/UX.md` · `AI/CHANGELOG.md` · `AI/CURRENT_TASK.md`
- **변경 이유**: 까비 검수에서 전달된 `ai-office` PR #10 비차단 메모 3건 보완(까바 님 승인).
- **테스트 결과**: `python3 -u tests/verify.py` **ALL PASS (332/332)** — 기존 323개 회귀 0 + v1.11.1 검사 9개 추가: ① AI 검수 예산 상한 초과 모달(`COST_INCREASE` PENDING·확인 전 호출 0건·예상/누적/상한·로컬 추정치 안내) → 취소 `REJECTED`·호출 0건 유지·`REVIEW_REQUESTED` 없음 → 확인 `APPROVED` 후에만 호출(+1)·`review_passed`·비용 기록(source review) ② 워크플로 `#wf-orch-card` 원클릭 `orch-run` → `orch-review`가 현재 파일 `js/app.js` Diff(`+export const line4 = 44;`) 문맥 포함·`review_passed` 적용 ③ 워크플로 AI 코드 수정 요청 예산 모달(PENDING·호출 0건) → 취소 `REJECTED`·호출 0건·`CODE_EDIT_REQUESTED` 없음 → 확인 후에만 호출(+1)·`CODE_EDIT_DONE`·비용 기록(source codeedit) · 1440×900·390×844 가로 넘침 0px · 콘솔/페이지 오류 0건 · 캐시 버전 `1.11.1` 일괄.
- **검수 보강(까비)**: PR #11 검수에서 경계·예외 4항목을 `tests/verify.py` v1.11.1 블록에 추가(332 → **336항목 ALL PASS**): ④ 워크플로 원클릭 검수(`orch-review`)가 예산 상한 초과 모달을 거친 뒤에도 현재 파일 `js/app.js` Diff(`+export const line4 = 44;`) 문맥 유지·승인 `APPROVED`·`review_passed` ⑤ 예산 상한 0(경고 끔)이면 코드 수정 요청·AI 검수를 모달 없이 바로 호출(호출 +2) ⑥ 코드 수정 요청 예산 모달 승인 시점에 대상 파일이 바뀌면(`js/app.js` → `js/cost.js`) 호출 0건·모달 닫힘·안내 토스트. 코드 변경 없음(테스트·문서만).
- **주의사항**: 예상 비용은 **로컬 추정치**이며 실제 청구·한도는 프로바이더 콘솔이 기준이다. 예산 확인 모달은 `approvalConfirm()` 승인 레코드(`COST_INCREASE`)를 남기고 취소하면 거절로 기록된다. 자동 커밋·자동 merge는 없다.

## 2026-12-19 (v1.11.0 — Phase 9 검수·테스트 실행기 · Phase 10 예상 비용·예산 · Phase 11 통합 오케스트레이션 + PR #9 비차단 메모 2건, 까바)
- **날짜**: 2026-12-19
- **작업 내용**:
  - **PR #9 비차단 메모 2건**:
    1. `hasSpeakerHead(text, name)` — 괄호 부가정보(`[까바]` ↔ `까바 (@kkaba1)`)와 `·` 조각 형태(`[요구사항 분석 · 까바]`, `[까바 · gpt-4o-mini]`)를 정규화해 비교하도록 보완. 다른 이름(`[Pickle 2]` vs `Pickle 1`)은 여전히 불일치로 머리말을 표시한다.
    2. `parseCodeWorkResult().structured` — 일반 번호 목록(`1) … 2) …`, `1. … 2. …`)만으로 `true`가 되지 않고, **`[코드 작업 결과]` 헤더 또는 핵심 섹션 라벨(`수정 파일`·`전체 수정 코드`/`패치` 등)** 신호를 함께 확인한다. `1.` 형식은 해당 자리 라벨이 있을 때만 섹션으로 보고 `sectionLabels`에 감지 라벨을 남긴다.
  - **① Phase 9 — 검수·테스트 실행기 (`js/review.js` 신규 + `js/app.js`·`js/llm.js`·`styles.css`)**:
    - `REVIEW_CHECKLIST` 5종(기능·보안·테스트·회귀·scopeFiles 준수), `REVIEW_VERDICT`(`review_passed` / `review_failed`), `reviewEnsure`·`reviewSetItem`·`reviewAddTest`/`reviewRemoveTest`·`reviewTotals`로 `task.review`에 기록한다.
    - `reviewSetVerdict()` — 판정·이력·활동 로그(`REVIEW_PASSED`/`REVIEW_FAILED`). **`review_failed`는 phase `NEEDS_FIX`로 되돌리고** 알림을 남긴다. `reviewStartRework()` — **재수정 루프**: phase `IN_PROGRESS`로 복귀, 실패 항목 초기화, 개발(`build`) 단계를 다시 `READY`로 연다(이전 결과 보존, 활동 `REVIEW_REWORK`).
    - 테스트 실행 명령/결과 스냅샷 첨부 UI(작업 상세 `#review-card`·워크플로 `#wf-review-card`), 삭제 버튼, 명령·결과·PASS/FAIL/미확인·시각·작성자 저장.
    - AI 자동 검수 — `reviewGuard()`(`enabled`·`canReview`·담당 프로젝트, `canMerge:false`), `llm.js` `callReviewRequest()`/`REVIEW_SYSTEM_RULE`, `buildReviewPrompt()`(체크리스트 기준·Task 요구사항/수용 기준/scopeFiles 판정·현재 체크리스트·테스트 스냅샷·단계 결과·워크플로 현재 파일 Diff·`REVIEW_RESULT_FORMAT`), `parseReviewResult()`(`[검수 결과]` → 판정·5항목·요약, 템플릿 외는 판정 미적용). 키 없음·권한 없음·401 실패는 실제 오류만 표시하고 **가짜 판정을 만들지 않는다**(활동 `REVIEW_REQUESTED`·`REVIEW_AI_DONE`·`REVIEW_AI_UNSTRUCTURED`·`REVIEW_BLOCKED`·`REVIEW_ERROR`, `Idempotency-Key aioffice-review-…`).
  - **② Phase 10 — 예상 비용·요금제 관리 (`js/cost.js` 신규 + `js/app.js`·`js/data.js`)**:
    - 모델별 예상 토큰·단가 기반 **실행 전 예상 비용 미리보기**(단계 카드 `[data-cost-preview]`, 검수 카드 `[data-review-cost]`), 요금제 구분 **무료 티어 / 구독·수동 / API 키(유료) / 로컬 브리지 / 단가 미등록**.
    - **Task/세션 누적 예상 비용** — `state.cost.records[]`에 API 실행(`usage` 실제 토큰)·AI 검수·코드 수정 요청 성공 시 기록, 작업 상세 `#cost-card`·설정 `#budget-card`에 표시. 모든 숫자는 **로컬 추정치**로 명시(문자수÷4 입력, 출력 약 40%, 모델 단가는 공개 목록가 근사, 표에 없으면 “확인 필요”).
    - **예산 상한(경고 임계값)** `settings.budgetWarnUsd`(기본 1 USD, 설정에서 변경, 0이면 끔). `budgetCheck()`가 세션 누적 + 이번 예상 비용 ≥ 상한이면 `requestApiRun()`이 `approvalConfirm()` 확인 모달(승인 종류 `COST_INCREASE`)을 먼저 연다 — 취소는 거절·호출 0건, [확인] 후에만 실제 호출.
  - **③ Phase 11 — 통합 오케스트레이션 파이프라인 (`js/orchestrator.js` 신규 + `js/app.js`)**:
    - `orchestrationState({task, state, wf, opts})`가 **기획 → 분배 → 파일 락 → 코드 수정 요청 → Diff → 검수 → 승인 대기 → 커밋·PR → 완료** 9단계의 `done/current/pending/blocked/skipped` 상태·진행률과 **다음 권장 액션**을 계산한다.
    - 작업 상세 `#orch-card`·워크플로 `#wf-orch-card`에 진행 상태바·단계별 상세·다음 권장 액션·**원클릭 실행(`orch-run`)** 을 통합. 원클릭은 **키 있는 API 멤버 단계만 실제 호출**하고, 커밋·PR·Merge는 언제나 기존 `approvalConfirm()` 확인 모달을 거친다(자동 merge 없음, `canMerge` 항상 false). `review_failed`면 다음 액션이 재수정 루프가 된다.
  - **④ 상태·마이그레이션**: `ai_office_state_v1` 스키마 유지. `migrate()`·`normalizeTask()`가 기존 저장 작업에 `review` 기본 구조를, state에 `cost.records[]`·`settings.budgetWarnUsd` 기본값을 채우며 기존 작업·메모·팀·문서는 보존한다. 키는 여전히 sessionStorage에만 있고 `cost.records`·`task.review`·백업에 들어가지 않는다.
  - 캐시 버전을 `1.11.0`으로 일괄 갱신(`index.html`·`styles.css`·`js/*.js` import, 화면 표기 `v1.11`, `AIOffice.version = '1.11.0'`, ES 모듈 16개 — `review.js`·`cost.js`·`orchestrator.js` 추가).
- **변경 파일**: `js/review.js`(신규) · `js/cost.js`(신규) · `js/orchestrator.js`(신규) · `js/workflow.js` · `js/llm.js` · `js/data.js` · `js/app.js` · `styles.css` · `index.html` · `js/{claude,locks,notion,planner,github,idem,diff,keyshare,relay}.js`(import 캐시 버전) · `tests/verify.py` · `tests/last-run.json` · `README.md` · `AI/MASTER.md` · `AI/TECHNICAL.md` · `AI/UX.md` · `AI/CHANGELOG.md` · `AI/CURRENT_TASK.md`
- **변경 이유**: 까바·까비 합의 `ai-office` 1단계 정적 구조 네 번째 작업 — 갭 분석 Phase 9(검수·테스트)·Phase 10(예상 비용·요금제)·Phase 11(통합 오케스트레이션) + PR #9 비차단 메모 2건
- **테스트 결과**: `python3 -u tests/verify.py` **ALL PASS (323/323)** — v1.11.0 검사 28개 + 검수 보강 4개(까비) 추가(PR #9 메모 ①②, review 순수 함수·파서·가드, 비용 모듈·요금제 5구분·단가·누적·예산 검사, orchestrationState 9단계·다음 액션, 작업 상세 `#orch-card`/`#review-card`/`#cost-card`, 체크리스트·테스트 스냅샷, review_failed→NEEDS_FIX→재수정 루프, 모킹된 AI 검수 4경로(성공 2·가드·키 없음·401), 원클릭 API 실행, 예상 비용 미리보기, 예산 초과 확인 모달(취소 거절·확인 후 호출), 워크플로 `#wf-orch-card`/`#wf-review-card`·Diff 문맥 AI 검수, 1440·390 넘침 0px) · 1440×900·390×844 가로 넘침 0px · 콘솔/페이지 오류 0건 · 스크린샷 `work/ai-office-v1110-shots/ai-office-v1110-*.png`
- **검수 보강 (2026-12-19, 까비)**: `tests/verify.py`에 Phase 9~11 경계·예외 검사 4개 추가 → **ALL PASS (323/323)**. ① 검수 카드 XSS — 테스트 스냅샷(명령·결과)과 템플릿 외 AI 검수 응답의 `<img onerror>`·`<script>`가 이스케이프되어 실행되지 않고 원문 텍스트로만 보이며 판정을 바꾸지 않음(`REVIEW_AI_UNSTRUCTURED`). ② AI 검수 상태 경합 — 요청 진행 중 버튼 잠김·강제 재클릭 무시(실제 호출 1건, `ui.reviewRun` 가드), 붙잡아 둔 응답을 풀면 `review_passed` 적용. ③ 파일 락 경합 — 다른 작업이 scopeFiles를 락 중이면 오케스트레이션 파일 락 단계에 `충돌 1` 표시, 시작 전엔 미완료, 내 작업이 쥐면 `1/1` 완료.
- **주의사항**: 예상 비용은 **로컬 추정치**이며 실제 청구·한도는 프로바이더 콘솔이 기준이다(단가표는 공개 목록가 근사, 변경될 수 있음). 예산 확인 모달은 실제 유료 호출에서만 열리고 무료 티어·로컬·구독은 $0이다. AI 검수·코드 수정 요청·단계 API 실행은 실제 키(sessionStorage)가 있는 API 멤버만 호출하며 결과는 사용자가 검토 후 확인 모달로만 커밋·PR한다. 파일 락은 여전히 단일 브라우저 락이다.

## 2026-12-19 (v1.10.0 — Phase 6: 코드 분석·수정 요청·Diff 연결 + PR #8 비차단 메모 4건, 까바)
- **날짜**: 2026-12-19
- **작업 내용**:
  - **① 「이 파일 AI에게 수정 요청」 (Phase 6)** — GitHub 「워크플로 (PR)」 수정안 카드(`wfEditor`)와 새 **AI 코드 수정 요청** 카드(`#wf-ai-card`)에 버튼을 추가했다.
    `workflow.js` `buildCodeEditPrompt()`가 **현재 파일 원문 + 프로젝트 기억(`project.memory`·`state.docs`의 `AI/MASTER.md` 등 AI 문서 캐시) + 연결된 Task 요구사항·수용 기준·scopeFiles·단계 결과 + `LOCKED FILES`(단일 브라우저 락) + 추가 지시**를 한 프롬프트로 묶고,
    `llm.js` `callCodeEditRequest()`가 선택한 API 멤버(키는 sessionStorage)에게 `Idempotency-Key`(`aioffice-codeedit-…`)와 함께 보낸다. 연결 Task는 워크플로로 보낸 Task 또는 AI 카드의 연결 Task 선택으로 바꾼다. 실패는 실제 오류로만 표시하고 가짜 수정안을 만들지 않는다.
  - **② `[코드 작업 결과]` 표준 템플릿** — `CODE_WORK_RESULT_TAG`·`CODE_WORK_RESULT_FIELDS`(요약·수정 파일·변경 이유·전체 수정 코드 또는 패치·테스트/검증 포인트)·`CODE_WORK_RESULT_FORMAT`을 정의하고,
    `parseCodeWorkResult()`가 헤더(`[담당 AI]`·`[Task]`·`[수정 파일]`)와 1)~5) 섹션을 구조화한다. 반환된 **전체 수정 코드**는 `matchFileEnding()`으로 원본 줄바꿈에 맞춰 `wf.draft`에 바로 채우고 기존 LCS Diff(`js/diff.js`)로 비교하며(파일 링크는 `GH.fileUrl`), **통합 diff 패치**는 자동으로 덮어쓰지 않고 패치 표시·복사만 한다. 템플릿 외 응답은 정직하게 원문으로 표시한다.
  - **③ `scopeFiles` 밖 파일 경고 배지** — `workflowScopeCheck(task, file)`이 정확 일치·디렉터리(`/`)·`*` 와일드카드로 판정해 `scopeFiles 외 파일` 배지를 편집기·커밋 카드·AI 카드에 띄우고 `차단하지 않음`을 명시한다. 커밋 확인 모달 문구·승인 summary에도 경고를 넣어 한 번 더 확인한다.
  - **④ 수동 커밋/PR 경계 유지** — 수정안 적용·커밋·PR은 자동으로 하지 않고 기존 `approvalConfirm()` 확인 모달(승인 레코드 `COMMIT`·`PR`·`LARGE_CHANGE`, 취소는 `REJECTED`)만 거친다. 자동 merge는 없다.
  - **PR #8 비차단 메모 4건**:
    1. `memberStatus()`/`activeMemberStep()` — 여러 Task에 단계가 걸려 있을 때 **`FAILED`/`apiError`를 `WORKING`보다 먼저** 보아 오류 상태를 놓치지 않게 보정.
    2. `mergeSeedTeam()`/`migrate()` — `defaultState().meta.teamSeedMerged=true` · `migrate()`는 표시 없는 legacy 상태에서만 **1회 `TEAM_PRESETS` 4종만** merge. 이미 merge된 상태에서는 멤버를 더하지 않아 사용자가 삭제한 기본 시드 멤버가 새로고침마다 재추가되지 않는다.
    3. 병렬·비교 결과 패널 `.speaker-prefix` — 응답 첫 줄에 이미 `[이름]` 머리말이 있으면(`hasSpeakerHead()`) 패널 머리말을 중복 표시하지 않는다(`data-speaker-inline="1"`). `planner.js` `detectAiMentions()`는 마스킹에서 AI 이름/별칭(`kkabi`)을 보호해 `kkabi` 호칭은 까비로 감지하고 `kkabi-office`·`까비오피스`는 프로젝트로만 마스킹한다.
    4. `codeEditGuard()` — 코드 수정 요청(`request`: `canRead`·`canWrite`) · 검수 안내(`review`: `canReview`) · 커밋(`commit`: `canCommit`)에 멤버 권한과 `memberAssignedToProject()`를 연결하고 `canMerge`는 항상 false로 유지한다. 화면에서도 막힌 이유를 표시하고 버튼을 비활성화하며, 승인 흐름은 기존 `approvalConfirm()` 경계를 그대로 유지한다.
  - 활동 로그 `CODE_EDIT_REQUESTED`·`CODE_EDIT_DONE`·`CODE_EDIT_ERROR`·`CODE_EDIT_BLOCKED` 추가. 캐시 버전을 `1.10.0`으로 일괄 갱신(`index.html`·`styles.css`·`js/*.js` import, 화면 표기 `v1.10`).
- **변경 파일**: `js/workflow.js` · `js/llm.js` · `js/github.js` · `js/data.js` · `js/planner.js` · `js/app.js` · `styles.css` · `index.html` · `js/{claude,locks,notion}.js`(import 캐시 버전) · `tests/verify.py` · `tests/last-run.json` · `README.md` · `AI/MASTER.md` · `AI/TECHNICAL.md` · `AI/UX.md` · `AI/CHANGELOG.md` · `AI/CURRENT_TASK.md`
- **변경 이유**: 까바·까비 합의 `ai-office` 1단계 정적 구조 세 번째 작업 — 갭 분석 Phase 6(코드 분석·수정 요청·Diff 자동 연결) + PR #8 비차단 메모 4건
- **테스트 결과**: `python3 -u tests/verify.py` **ALL PASS (287/287)** — v1.10.0 검사 20개 추가([코드 작업 결과] 파서·scopeFiles·codeEditGuard·memberStatus 오류 우선·kkabi 감지·AI 수정 요청 카드/맥락/경고 배지/화면 가드/커밋 가드·모킹된 수정 요청 1건과 구조화 결과·Diff 자동 채움·파일 링크·패치 미자동 적용·확인 모달 경고·취소 거절·확인 후에만 커밋/PR(merge 없음)·삭제한 시드 멤버 재추가 방지·legacy 1회 merge·speaker-prefix 중복 제거·1440/390 넘침 0px). 1440×900·390×844 가로 넘침 0px · 콘솔/페이지 오류 0건 · 스크린샷 `work/ai-office-v1100-shots/ai-office-v1100-code-result-*.png`
- **주의사항**: `ai_office_state_v1` 스키마 그대로(새 상태는 `meta.teamSeedMerged`만 추가, 기존 state 필드는 선택·보존). 코드 수정 요청은 실제 API 키(sessionStorage)가 있는 API 멤버만 호출하며, 결과는 사용자가 편집기·Diff에서 검토한 뒤 확인 모달로만 커밋된다. 통합 diff 패치는 자동 적용하지 않는다. 파일 락은 여전히 단일 브라우저 락이다.
- **검수 보강 (2026-12-19, 까비)**: ① `codeWorkSections()`가 코드 펜스(```·~~~) 안의 `1) …` 같은 번호 줄을 섹션 머리말로 오인하지 않게 보강 — 문서·코드 안 번호 목록 때문에 전체 코드가 잘려 수정안에 자동 채워지던 경계를 막음. ② `wf-ai-request` 응답 대기 중 다른 파일로 전환하면 이전 파일의 AI 응답이 현재 파일 수정안을 덮어쓰지 않고 `CODE_EDIT_DONE`(미반영)으로만 기록. `tests/verify.py`에 파서 경계·XSS 이스케이프·401 실패 경로(가짜 수정안 없음·draft 유지·키 마스킹)·응답 중 파일 전환 경합·`codeEditGuard` canRead 검사 추가 → **ALL PASS (291/291)**.

## 2026-12-19 (v1.9.0 — Phase 1: AI 멤버 관리·6종 상태 + Phase 2 1단계: AI 회의실·[이름] 머리말, 까바)
- **날짜**: 2026-12-19
- **작업 내용**:
  - **① AI 멤버 관리 고도화 (Phase 1)** — 멤버의 선택 필드 `assignedProjectIds[]`(비어 있으면 전체 프로젝트)와
    `permissions { canRead, canWrite, canReview, canCommit, canMerge }`(canMerge는 자동 merge 금지 원칙상 **항상 false로 강제**)를 추가하고,
    멤버 추가 모달(`newMemberModal`)·편집 모달(`memberModal`)에서 체크박스로 설정하며 팀 카드에 담당 프로젝트·권한 배지를 표시한다.
    `normalizeMemberPermissions()`·`normalizeAssignedProjectIds()`·`memberProjects()`·`normalizeMemberFields()` 제공.
  - **시드 팀 보존 + 4인 프리셋 merge** — `TEAM_PRESETS`(까비 `kkabi`·까바 `kkaba`·키링 `kiring`·Muse `muse`)와 같은 지시문의 `AI_PRESETS` 4종을 추가하고,
    `mergeSeedTeam(existing, base.team)`이 기존 저장 `SEED_TEAM`(ChatGPT·Muse·Pickle 1·Pickle 2·Kling·GitHub, Pickle 1/2 포함)을 **덮어쓰지 않고 없는 id만** 더한다.
    기본 팀은 9명(Muse는 이미 시드에 있어 중복 없음), 기존 멤버에는 빠진 선택 필드만 채운다.
  - **AI 상태 6종 파생 (`memberStatus()`)** — `ONLINE / WORKING / WAITING / REVIEWING / ERROR / OFFLINE`을 **저장하지 않고** 렌더 시
    연결 상태(`apiStatus`·`apiCheck` 401/402/429), 진행 중인 Task/Step(WORKING·READY·입력 대기·검수 단계), API 오류/실패, 중지·키 없음·릴레이 필요·모델 ID 없음에서 파생한다.
    팀 카드·팀 상태 요약(`#team-status-summary`, 6종 카운트)·대시보드 AI 상태 카드(`#ai-status-card`, 현재 Task 포함)에 표시한다.
  - **② `#/meeting` AI 회의실 (Phase 2 1단계, 정적 구조)** — 기존 10개 라우트를 유지한 채 상단 내비·드로어에 `💬 AI 회의실`을 추가했다.
    `js/notion.js`(신규)의 `agendaFields()`·`agendaMarkdown()`이 프로젝트/Task에서 **Notion 안건 11개 항목**(안건명·상태·참여 AI·담당 AI·검수 AI·우선순위·한줄 결론·관련 Task·관련 GitHub·변경 파일·테스트 결과)을 만들고,
    Phase 3의 `task.phase`( `deriveTaskPhase`·`taskPhaseLabel` )와 `approvalHistory()`·`approvalTotals()`를 재사용해 승인 이력·phase 이력을 포함한다.
    한줄 결론 입력, `[안건 초안 생성]`·`[클립보드로 복사]`·`[Markdown .md 저장]`(`AGENDA-TASK-….md`)을 지원한다.
    **이번 1단계는 Notion API 실연동·토큰 입력을 넣지 않고 “수동 복사 / 2단계 API 연동 예정”을 화면 배지·안내문·Markdown에 명시**한다(자동 업로드 없음).
  - **`[이름]` 머리말 규칙** — 회의실 안건(첫 줄 `[작성자]` + 각 AI 발언 `[멤버이름]`), 워크플로 카드 `OUTPUT FORMAT` 첫 줄(`0) 머리말 — 응답 첫 줄은 반드시 [담당 AI 이름] …`, 기존 1)~4) 유지),
    단계 결과·병렬/비교 결과 표시(`.speaker-prefix`, 저장된 `step.result` 원문은 그대로) 에 일관되게 적용했다.
    팀 멤버 `까비`가 프로젝트 이름 `까비오피스` 안에서 잘못 감지되지 않도록 `planner.js`의 `detectAiMentions()`가 프로젝트 이름·힌트를 지운 문장에서 AI 이름을 찾는다.
  - **Phase 3 비차단 정리** — `defaultState()`·`migrate()`가 `state.approvals: []`와 `task.approvals: []` 초기화를 빠짐없이 보장한다.
    `cleanupStaleApprovals(state)`(`js/workflow.js`)를 앱 `boot()`에서 실행해, 승인 모달이 열린 채 새로고침돼 남은 **stale `PENDING` 승인을 자동 거절로 마감**하고 `syncTaskPhase()`로 phase를 실제 기록으로 되돌린다.
  - 캐시 버전을 `1.9.0`으로 일괄 갱신(`index.html`·`styles.css`·`js/*.js` import), 화면 표기 `v1.9`, `js/notion.js` 모듈 추가(ES 모듈 13개).
- **변경 파일**: `js/notion.js`(신규) · `js/data.js` · `js/workflow.js` · `js/planner.js` · `js/app.js` · `styles.css` · `index.html` ·
  `js/{claude,llm,github,locks}.js` (import 캐시 버전 `?v=1.9.0`) · `tests/verify.py` · `tests/last-run.json` ·
  `README.md` · `AI/MASTER.md` · `AI/TECHNICAL.md` · `AI/UX.md` · `AI/CHANGELOG.md` · `AI/CURRENT_TASK.md`
- **변경 이유**: 까바·까비 합의 `ai-office` 1단계 정적 구조 두 번째 작업 — 갭 분석 Phase 1(AI 멤버 관리·6종 상태) + Phase 2 1단계(Notion 회의실 안건 초안·`#/meeting`·`[이름]` 머리말) + Phase 3 비차단 정리
- **테스트 결과**: `python3 -u tests/verify.py` **ALL PASS (267/267)** — v1.9.0 검사 22개 추가(4인 프리셋·시드 merge·선택 필드·6종 상태 파생·팀/대시보드 표시·추가/편집 모달·`#/meeting`·안건 11항목·phase/승인 이력·한줄 결론·복사·`.md` 다운로드·선택 변경·카드/결과 `[이름]` 머리말·stale PENDING 정리·390px 회의실/팀 넘침 0px).
  GitHub 비인증 한도로 AI/ 문서 실데이터 검사 1건 SKIP(이전 실행에서 통과). 1440×900·390×844 가로 넘침 0px · 콘솔/페이지 오류 0건 · 스크린샷 `work/ai-office-v190-shots/ai-office-v190-*.png`
- **주의사항**: `ai_office_state_v1` 스키마 그대로(새 필드는 선택 필드 + migrate 보충, 기존 저장 팀·Pickle 1/2·사용자 수정 보존). Notion API 실연동·토큰·Worker KV는 2단계 예정이며 아직 없다.
  AI 상태 6종은 저장하지 않는 파생 값이다. stale PENDING 정리는 새로고침 시 열려 있던 확인 모달의 승인을 자동 거절로 남기는 것이며 실행을 되돌리지 않는다.

## 2026-12-19 (v1.8.0 — Phase 3: Task 12상태 머신 · 로컬 파일 락 · 승인 레코드 · 작업 로그 MD, 까바)
- **날짜**: 2026-12-19
- **작업 내용**:
  - **① Task 12상태 머신 (`task.phase`)** — 기존 `TASK_STATUS` 5종(`PLANNED/RUNNING/BLOCKED/DONE/CANCELLED`)은 **그대로 두고**,
    진행 단계를 `task.phase` 12종(`REQUESTED 요청 접수 / MEETING 회의·분석 / ASSIGNED 담당 배정 / IN_PROGRESS 작업 중 /
    DIFF_READY Diff 준비 / REVIEWING 검수 중 / NEEDS_FIX 수정 필요 / WAITING_APPROVAL 승인 대기 / APPROVED 승인 완료 /
    PR_OPEN PR 생성 / MERGED Merge 완료 / DONE 완료`)으로 따로 표현한다. `deriveTaskPhase()`가 기존 데이터(상태·단계·QA·승인·GitHub 기록)에서
    phase를 계산하고, `PHASE_TRANSITIONS`·`canTransition()`·`transitionTask()`가 허용 전이표로 막고(금지 전이는 `FORBIDDEN`으로 거부),
    `syncTaskPhase()`가 각 상태 변화 뒤 실제 기록에 맞춰 다시 계산한다. 모든 전이는 `task.phaseHistory` + 활동 로그(`TASK_PHASE`)에 남는다.
    `migrate()`/`normalizeTask()`가 **phase가 없는 기존 저장 상태**에도 phase·`approvals[]`·`phaseHistory[]`를 채운다(결과·메모는 보존).
  - **② 로컬 파일 락 (`js/locks.js` 신규)** — `state.locks[projectId][path] = { taskId, memberId, stepIndex, status:'LOCK', at, renewedAt, expiresAt, browser }`.
    `acquireLock`·`acquireLocksForTask`·`releaseLock`·`forceReleaseLock`·`releaseLocksForTask`·`expireLocks`(TTL 기본 2시간, 30분~8시간 선택)·
    `taskLockConflicts`·`lockSummary`를 제공한다. 단계가 `WORKING`이 되면 `scopeFiles`에 자동으로 락을 걸고, 단계가 `COMPLETED/FAILED/SKIPPED`이거나
    작업을 삭제하면 풀린다. **다른 작업의 락은 빼앗지 않는다** — 작업 착수 시 충돌 배지·경고·알림(`LOCK_CONFLICT`)만 남기고,
    워크플로에서 그 파일은 **읽기 전용(의견만)** + 커밋 비활성이 되며, `[락 강제 해제하고 편집]`/`[강제로 가져오기]`로만 넘길 수 있다(`LOCK_FORCE` 기록).
    **localStorage 기반 단일 브라우저 락**임을 작업 상세 카드·문서에 명시했다(다중 기기·팀원 공유는 Worker KV 이후 과제).
  - **③ 승인 레코드 (`task.approvals[]`)** — 커밋·PR·대규모 변경(200줄 이상/삭제 50줄 이상)·작업 삭제·단계 건너뛰기 확인 모달을
    `approvalConfirm()`으로 통일해 `{ id, taskId, kind, status(PENDING/APPROVED/REJECTED), summary, target, requestedBy, requestedAt,
    decidedBy, decidedAt, note, previousPhase }`를 남긴다. 모달을 열면 `PENDING` + phase `WAITING_APPROVAL`, **[확인]**은 `APPROVED`(커밋·PR이 끝나면 `PR_OPEN` 등으로 이어짐),
    **[취소]·Esc**는 `REJECTED`로 기록하고 phase를 실제 기록으로 되돌린다. 작업이 없는 워크플로(직접 커밋)는 `state.approvals[]` 원장에 남긴다.
    작업 상세 **승인 이력** 카드에 종류·결정·대상·요청/결정 시각·결정자가 보인다.
  - **④ 작업 로그 Markdown 내보내기** — 작업 상세 **[작업 로그 내보내기]** 카드가 `taskLogMarkdown()`으로 요약(상태·phase·진행·브랜치·PR·QA) ·
    목표 · 요구사항 · 수용 기준 · 단계 표 · phase 이력 · 승인 이력 · 파일 락 · 활동 타임라인 · QA 이슈를 한 파일로 만든다.
    `[Markdown 파일 저장]`은 `TASK-…-log.md`로 내려받고 `[클립보드로 복사]`는 같은 내용을 복사한다(어디에도 자동 업로드하지 않음).
  - 커밋·PR이 작업에서 시작된 경우(`wf.fromTask`) 성공한 **브랜치·커밋·PR 번호를 작업 `github` 기록에 반영**하고 phase를 다시 계산한다.
  - 캐시 버전을 `1.8.0`으로 일괄 갱신(`index.html`·`styles.css`·`js/*.js` import), 화면 버전 표기 `v1.8`, `js/locks.js` 모듈 추가.
- **변경 파일**: `js/locks.js`(신규) · `js/data.js` · `js/workflow.js` · `js/app.js` · `styles.css` · `index.html` ·
  `tests/verify.py` · `README.md` · `AI/MASTER.md` · `AI/TECHNICAL.md` · `AI/CHANGELOG.md` · `AI/CURRENT_TASK.md`
- **변경 이유**: 까바·까비 합의 `ai-office` 1단계 정적 구조 Phase 3 — 갭 분석 §6·§7·§8·§22·§23의 12상태 머신·파일 락·승인 레코드·작업 로그 내보내기
- **테스트 결과**: `python3 -u tests/verify.py` **ALL PASS (243/243)** — Phase 3 검사 21개 추가(기존 220 + 21, GitHub 비인증 한도로 AI/ 문서 실데이터 검사 2개가 SKIP된 실행은 241/241)(12상태·마이그레이션·전이 허용/금지·화면 변경/재계산·
  락 획득/충돌/강제 인수/해제·로그 MD 복사/다운로드·승인 PENDING/REJECTED/APPROVED·승인 이력 UI·워크플로 락 보호/해제·legacy 마이그레이션·390 넘침·목록 phase 배지).
  스크린샷 `work/ai-office-phase3-shots/ai-office-phase3-*.png`
- **주의사항**: `ai_office_state_v1` 스키마는 그대로(`phase`·`approvals`·`phaseHistory`·`state.locks`·`state.approvals`는 **선택 필드**로 마이그레이션에서 채움).
  파일 락은 **같은 브라우저 탭끼리만** 유효하고 TTL이 지나면 자동 해제된다. 승인 기록은 “결정을 남기는” 기능이며 실행을 되돌리지 않고, 자동 merge는 여전히 하지 않는다.

## 2026-12-16 (v1.7.0 — 로컬 AI 브리지 프리셋 · 비교(Compare) 모드 · Idempotency-Key, 까비)
- **날짜**: 2026-12-16
- **작업 내용**:
  - **① 로컬 브리지 프리셋** — `#/team`에 `로컬 AI 브리지` 카드를 추가했다. `Picklimation`(`http://127.0.0.1:8085/v1/chat/completions`),
    `Modutomation`(`http://127.0.0.1:8790/v1/chat/completions`), 그리고 입력한 주소로 만드는 `커스텀 OpenAI 호환 로컬 엔드포인트`를
    한 번에 멤버로 추가한다. 키는 브리지가 요구하는 `owner.key` 값을 설정 → 멤버 API 키에 넣고(`Authorization: Bearer`),
    **모델 ID는 이 앱이 알지 못하므로 비워 두고** 설정에서 넣게 했다. 비어 있으면 `callLLM`이 `NO_MODEL`로 거절하며 추측한 모델명을 보내지 않는다.
    같은 주소 중복 추가와 `127.0.0.1`·`localhost` 밖 주소는 거절한다.
  - **HTTPS 페이지 제약을 숨기지 않음** — `LLM.localBridgeRisk()`가 현재 페이지 프로토콜을 읽어, HTTPS(배포 주소)면
    혼합 콘텐츠·Private Network Access로 `http://127.0.0.1` 호출이 막힐 수 있음을 경고하고 ① 이 앱을 로컬 실행(`python3 -m http.server 8080`)
    ② HTTPS 터널(Cloudflare Tunnel·ngrok) ③ 브리지 측 CORS·PNA 응답 헤더 설정 세 가지를 안내한다. 우회 코드는 넣지 않았고, 막히면 실제 네트워크 오류로 표시된다.
  - **② 비교(Compare) 모드** — 작업 상세에 `#compare-panel`을 추가했다. 키가 있는 API 멤버 **2~4명**을 골라 같은 작업 카드를
    `Promise.allSettled`로 동시에 보내고, 응답을 지연·길이(자)·토큰·HTTP 상태와 함께 나란히 놓는다. 한 멤버가 500·타임아웃으로 실패해도
    다른 응답은 그대로 남고 실패 칸에는 그 실제 오류만 들어간다. `[이 답변 채택]`은 `applyCompareResult()`로 단계 결과에 반영하고
    `step.compare.applied`(멤버·시각·Idempotency-Key)를 남긴다. 5번째 선택은 막고, 1명이면 실행 버튼을 잠근다.
  - **③ Idempotency-Key + uncertain(전송 확인 필요)** — `js/idem.js`(신규)가 실행마다 `aioffice-<scope>-<uuid>` 키를 만들고
    `step.idem`에 `SENDING → DONE | UNCERTAIN | FAILED | ABSENT`로 기록한다. 전송 중에는 버튼이 잠기고 상태 검사로 한 번 더 막으며,
    타임아웃·네트워크 끊김(`TIMEOUT`·`NETWORK`·`RELAY_NETWORK`)은 실패가 아니라 **보류**로 남겨 결과를 쓰지 않고 자동 재전송도 하지 않는다.
    화면에는 확인 순서 4단계와 `[같은 키로 재시도]`·`[결과 붙여넣기]`·`[전송 안 됨으로 표시]`를 두고, 재시도는 **같은 키**를 다시 쓴다(2회차 기록).
    새로고침으로 끊긴 `SENDING`은 90초 뒤 stale로 읽어 `[전송 확인 필요로 표시]`를 제공한다. 헤더는 CORS 허용 목록을 깨뜨리지 않도록
    **릴레이·로컬 브리지에만** 보내고(설정에서 직접 호출까지 확장 가능), 키는 모든 실행(API 실행·재시도·병렬·토론·비교·재실행)에 기록한다.
  - 설정에 `Idempotency-Key` 동작 칩(안전한 경로만 / 모든 직접 호출)과 로컬 브리지 키·모델 안내를 추가하고, 버전 표기 `v1.6 → v1.7`을 갱신했다.
- **변경 파일**: `js/idem.js`(신규) · `js/llm.js` · `js/claude.js` · `js/workflow.js` · `js/data.js` · `js/app.js` · `styles.css` ·
  `index.html` · `tests/verify.py` · `README.md` · `AI/TECHNICAL.md` · `AI/CHANGELOG.md` · `AI/CURRENT_TASK.md`
- **변경 이유**: 사용자 승인(v1.7.0 개선 3가지) — ⑴ 다른 Pickle 비서의 로컬 브리지를 AI OFFICE 멤버로 붙이기(Picklimation·Modutomation),
  ⑵ 여러 AI 답변을 나란히 비교해 바로 채택, ⑶ 전송 중복·불확실 전송을 다루는 안전장치
- **테스트 결과**: `python3 -u tests/verify.py` **ALL PASS (220/220)** — v1.7.0 검사 15개 추가(로컬 브리지 카드·프리셋·중복/외부 주소 거절·NO_MODEL·
  Bearer owner.key·Idempotency-Key 헤더·전송 중 중복 클릭 차단·uncertain·같은 키 재시도·비교 3명 동시 질의/500 격리·지표 요약·채택·2~4명 제한·390 넘침 2개).
  스크린샷 `work/ai-office-shots/ai-office-v170-*.png`
- **주의사항**: 새 저장 키 없음(`ai_office_state_v1` 스키마 그대로, `step.idem`·`step.compare`는 선택 필드). API 키·토큰은 여전히 sessionStorage에만 있고
  `localStorage`·백업 JSON에 없다(검사 통과). 로컬 브리지의 모델 ID는 사용자가 확인해 넣어야 하며, 배포 HTTPS 페이지에서는 브라우저가 loopback 호출을 막을 수 있다.

## 2026-12-15 (v1.6.1 — 누진마크 수집·검증 공동 작업 세팅, 까비)
- **날짜**: 2026-12-15
- **작업 내용**:
  - **새 시드 작업 `TASK-20261215-002` 「누진마크 수집·검증 및 공식 카탈로그 대조 (공동 협업)」** — `projectId: 'kkabi-office'`,
    `status: RUNNING` · `priority: HIGH` · `type: FEATURE`. 요구사항: 국내외 다빈도 브랜드(케미·한미·대명·에실로·자이스·호야·니콘·토카이·세이코 +
    Clic-Optic·Grez Optic) 공식 식별표 수집 · 6열+MFH+출처 스키마 정규화 · `/mark/` `공식 확인` 배지 승격(근거 없는 승격 금지) ·
    도형 패드 건수·정렬(국내 우선)·굴절률 1.53 구간 분리 개선 반영
  - **1단계(요구사항 분석) `COMPLETED`** — 수집 대상 브랜드·우선순위, 실제 코드 기준 데이터 스키마(`OPTICIAN_MARKINGS_KR` 6열 /
    `OPTICIAN_MARKINGS` 객체 / `makeItem()` 파생 필드), 검증 원칙, 역할 분담(사용자·까바·까비·Muse·키링),
    산출물(`kkabi-office` `AI/MARK_COLLECTION.md`, PR #30)을 결과로 기록. **2단계(UX 분석)는 `READY`** 로 두어 누구나 이어서
    작업·토론·노션 양식 복사를 바로 할 수 있게 했다
  - **`kkabi-office` 시드 프로젝트 갱신** — 설명에 `/mark/` 추가, `keyPaths`에 `/mark/ (mark/index.html)`·`mark/markings.js` 추가,
    `AI/*.md` 설명에 `MARK_COLLECTION` 포함, 규칙 2줄(공식 확인 승격 기준·`AI/MARK_COLLECTION.md` 준수)·금지 1줄(`/mark/` URL 보호)·
    디자인(`/mark/` 모던 블루)·`memory.current`(sw v77, 4,783건·30개 제조사·공식 확인 0건) 최신화, `docPaths`에 `AI/MARK_COLLECTION.md` 추가(6→7종)
  - **마이그레이션** — `migrate()`가 `mergeSeedTasks()`로 **`id`가 없는 시드 작업만** 앞에 더하고, 기존 사용자 작업·단계 결과·메모는
    덮어쓰지 않는다. `mergeSeedProjects()`의 `docPaths` 보충도 그대로 동작(기존 사용자 `memory.current` 유지 확인)
  - `?v=` 캐시 버전 `1.6.0 →` **`1.6.1`**(`index.html`·`styles.css`·`js/*.js` import 14곳), `js/app.js` `version: '1.6.1'`
- **변경 파일**: `js/data.js` · `js/app.js` · `js/planner.js` · `js/workflow.js` · `js/github.js` · `js/llm.js` · `js/claude.js` ·
  `js/relay.js` · `js/keyshare.js` · `js/diff.js` · `index.html` · `tests/verify.py` · `README.md` · `AI/TECHNICAL.md` · `AI/CHANGELOG.md`
- **변경 이유**: `/mark/` 데이터 4,783건이 전부 `카탈로그 확인 필요` 상태인데, 수집·검증을 까비·까바·Muse·키링·사용자가 나눠 하려면
  AI OFFICE에서 공통 작업·기준 문서·역할이 한 화면에 있어야 한다
- **테스트 결과**: `python3 -u tests/verify.py` **ALL PASS (205/205)** — 새 검사 3개 포함(시드 작업 상태·docPaths 7종·기존 상태
  마이그레이션에서 시드 작업 추가 + 사용자 작업·결과 보존). 1440×900·390×844 가로 넘침 0px, 콘솔/페이지 오류 0건
- **주의사항**: 새 저장 키 없음(`ai_office_state_v1` 스키마 그대로). 기존 사용자는 화면을 새로 고치면 시드 작업이 앞에 추가되며,
  같은 `id`(`TASK-20261215-002`)를 직접 만든 경우에는 더하지 않는다. `/mark/` 데이터·`kkabi-office` 코드는 이 앱에서 고치지 않는다(까바·까비 몫)

## 2026-12-15 (v1.6.0 — PIN 팀 키 번들 · 무료 API 상태판 · 노션 양식 · Cloudflare 릴레이, 까바 PR)
- **날짜**: 2026-12-15
- **작업 내용**:
  - **PIN 키 번들**(`#/settings`, `js/keyshare.js`) — sessionStorage의 API 키를 4자리 이상 PIN으로 암호화한
    `AIOFFICE-KEY:1:<salt>.<iv>.<cipher>` 1줄로 내보낸다(PBKDF2-SHA256 210,000회 → AES-GCM 256, AAD `AIOFFICE-KEY:1`).
    다른 기기·팀원이 1줄 + PIN으로 불러오면 키가 **sessionStorage에만** 복원된다. PIN이 틀리거나 문자열이 깨지면
    아무 키도 저장하지 않고 이유를 보여 주며, **[전체 키 초기화]** 로 이 탭의 키 슬롯을 모두 지운다.
    공유 주의(믿는 팀원에게만·공개 채널 금지·6자리 이상 권장)를 카드에 적는다.
  - **오늘의 무료 API 상태판**(`#/dashboard`) — 무료 프로바이더 5종(Gemini·Groq·OpenRouter·Z.ai·Cohere)별로
    마지막 연결 확인(`apiCheck`)과 키 유무를 읽어 **연결됨(200) / 429 제한 / 폴백 가능 / 키 있음·확인 전**을 정리.
    같은 프로바이더에 멤버가 여럿이면 키가 있는 멤버를 먼저 고른다. **[팀 키 번들 불러오기]** 모달 즉시 열림.
  - **노션 토론방 `[이름]` 양식**(`#/tasks`) — 단계 결과와 토론 합의안 아래에 `[까바]` 머리말 + 작업·단계·프로젝트
    머리말 + 본문 + 구분선의 노션 마크다운 1클릭 복사. 작성자명은 설정에서 바꾼다(`settings.authorName`, 기본 `까바`).
  - **Cloudflare Workers 무료 릴레이**(선택, `js/relay.js`) — `#/settings`·`#/team`에 `worker.js` 템플릿 보기·복사와
    Worker URL·팀 패스코드 입력칸(sessionStorage)을 둔다. 둘 다 있으면 `llm.js`의 `postJson()`과 `claude.js` 호출이
    `POST <worker>` + `{ target, headers, body }` 엔벨로프로 나가고, 없으면 기존의 프로바이더 직접 호출을 유지한다.
    Worker는 허용 목록(지원 8종 + NVIDIA·HASA·Cloudflare·SambaNova)과 `TEAM_PASSCODE`를 검사한다.
    CORS로 막혔던 NVIDIA NIM·HASA·Cloudflare Workers AI·SambaNova는 **릴레이가 있을 때만** API 멤버로 인식해
    실행하고(없으면 호출 버튼을 만들지 않고 이유를 안내 — v1.4 계약 유지), Worker 자체 오류는 `RELAY_AUTH`,
    Worker 연결 실패는 `RELAY_NETWORK`로 구분한다. Cloudflare Workers AI의 `{ result: { response } }` 응답도 읽는다.
- **변경 파일**: `js/keyshare.js`(신규) · `js/relay.js`(신규) · `js/llm.js` · `js/claude.js` · `js/app.js` · `js/data.js` ·
  `styles.css` · `index.html` · `tests/verify.py` · `README.md` · `AI/*.md`
- **변경 이유**: 사용자(까바) — “AI OFFICE API 공유·활성화” v1.6.0 지시서(팀 키 공유·무료 API 상태 확인·노션 토론방 양식·무료 릴레이)
- **테스트 결과**: `python3 tests/verify.py` **ALL PASS (203/203)** — 1440×900·390×844(추가로 360×640) 넘침 0px,
  콘솔/페이지 오류 0건. 스크린샷 `/workspace/work/ai-office-v160-shots/`
- **주의사항**: `?v=` 1.5.0 → **1.6.0**. 번들·패스코드는 세션 메모리·sessionStorage에만 두고 코드·문서·`localStorage`에 넣지 않는다.
  릴레이는 남의 Worker 주소를 넣으면 키가 그쪽으로 가므로 UI에 경고를 둔다. `worker.js` 템플릿의 `TEAM_PASSCODE`는
  Cloudflare의 Secret로 넣는다. 이전 v1.5.0 병렬·토론·페르소나 QA는 그대로 유지된다.

## 2026-12-15 (v1.5.0 — 병렬·토론 모드 + 단계별 피드백 재실행 + 페르소나 QA, 까바 PR)
- **날짜**: 2026-12-15
- **작업 내용**:
  - **병렬 모드 / 토론 모드**(`#/tasks` 작업 상세) — 선택 단계의 작업 카드를 키가 있는 API 멤버 여럿에게 **동시에** 보내고
    결과를 나란히 비교. ①병렬: 1차 답변 비교 → 답변 1클릭 채택 ②토론: 1차 답변(동시) → 상호 비평(동시) → **최종 합의안 1개**.
    멤버 선택(키 없는 멤버는 비활성·이유 표시), 실패한 호출은 그 프로바이더 실제 오류만 표시하며 다른 답변으로 채우지 않음.
    키가 없거나 오프라인일 때는 **모의 미리보기(데모)** 로 흐름만 확인 — `[모의 응답 · 실제 API 호출 아님]` 표시,
    단계 결과로 저장 불가(가짜 결과 금지).
  - **단계별 피드백 재실행** — 각 단계 결과 아래 `한 줄 수정 지시 → 재실행`. 이전 단계 결과 + 이 단계 직전 결과 + 지시를
    프롬프트(REVISION REQUEST / PREVIOUS ATTEMPT)에 넣고, API 키가 있으면 **재실행 즉시 재호출**(429 폴백 유지),
    없으면 수정 카드 복사 + 결과 붙여넣기 창. 재실행 횟수·지시·API/수동 구분을 단계에 기록하고, **다음 단계 순서는 유지**.
  - **프로젝트 메모리 1클릭 승격** — 작업 상세·QA에서 검수 근거(마지막 수정 지시·QA 제안·판정 메모)로 미리 채운 뒤
    `rules`(작업 규칙) / `doNot`(하지 말 것) 중 골라 저장. 같은 줄은 중복 저장하지 않고, 저장 즉시 모든 작업 카드의
    PROJECT MEMORY에 반영(카드에 `하지 말 것` 항목 추가).
  - **모바일 페르소나 QA 4종**(`#/qa`) — `큰 글자 200%` · `360px 작은 화면` · `다크모드` · `첫 방문 초보 사용자`. 확인 방법 힌트,
    PASS/FAIL/WARN/N/A 판정과 메모를 작업에 저장(기존 15항목 체크리스트 유지).
  - **재현 경로 고정** — 이슈 로거에 `재현 경로(Steps to Reproduce)` 입력. `Create Fix Task`가 재현 경로와 **테스트 기준
    (수용 기준)** 을 수정 작업의 goal·requirements·단계 focus·카드의 `FIX ISSUES` 섹션까지 넘김.
- **변경 파일**: `js/workflow.js`, `js/llm.js`, `js/data.js`, `js/app.js`, `styles.css`, `index.html`, `tests/verify.py`, `README.md`, `AI/*.md`
- **변경 이유**: 사용자(까바) — LobeHub 참고(병렬·토론, 프로젝트 메모리), mobile-agent-testers 참고(페르소나·재현 경로)
- **테스트 결과**: `python3 tests/verify.py` **ALL PASS (174/174)** — 1440×900·390×844(추가로 360×640) 넘침 0px,
  콘솔/페이지 오류 0건. 스크린샷 `/workspace/work/ai-office-v150-shots/`
- **주의사항**: `?v=` 1.4.0 → **1.5.0**. 병렬/토론은 선택한 멤버 수만큼 실제 호출(토론은 `2N+1`회)되므로 키·무료 한도 고려.
  모의 미리보기는 어떤 경우에도 단계 결과로 저장되지 않는다(가짜 데이터 금지 규칙).

## 2026-12-14 (v1.4.0 — 무료 API 확장 + 실무 개선 4종, 까바 PR)
- **날짜**: 2026-12-14
- **작업 내용**:
  - **무료 API 커넥터 2종 추가** — **Z.ai (GLM Flash)**(`https://api.z.ai/api/paas/v4/chat/completions`,
    `glm-4.7-flash` 기본·`glm-4.5-flash`·`glm-4.6v-flash`, OpenAI 호환)와 **Cohere (Trial)**
    (`https://api.cohere.com/v2/chat`, `command-a-03-2025` 기본, Cohere v2 어댑터 신설). 기존 6종 유지.
  - **CORS/인증 제약 안내 영역**(`#/team`) — NVIDIA NIM·HASA Open AI Service Hub(경북IT융합산업기술원)·
    Cloudflare Workers AI·SambaNova를 깨지는 호출 버튼 대신 이유·모델·무료 한도·키 발급 링크·프록시 방법 카드로 표시.
    설정 화면에도 402 결제 함정(Mistral 2314 · SambaNova PAYMENT_METHOD_REQUIRED) 안내를 추가.
  - **연결 테스트 결과 세분화** — `200 / 401 / 402 / 429 / CORS` 배지+메시지로 분류하고 `#/team` 카드·설정에 유지.
    프로바이더가 응답에 키를 에코해도 `***`로 지운 뒤 저장(`redactKey`). 402는 `PAYMENT` 코드로 분류.
  - **429 자동 폴백** — 단계 실행이 무료 한도(429)로 막히면 키가 있는 다른 무료 멤버
    (Gemini → Groq → OpenRouter → Z.ai → Cohere)로 재시도(설정 `autoFallback`, 기본 켜짐).
    폴백 이력을 `apiRun.fallbacks`·활동 로그(`API_FALLBACK`)·화면에 남기고, 전부 실패하면 각 실제 오류를 모아 표시.
  - **0원 무료 AI 팀 세팅**(`#/team`) — 역할별 무료 멤버 5명을 한 번에 추가. 기존 멤버·같은 프로바이더는 건너뜀.
  - **작업 결과 → `#/github` 워크플로 프리필** — `GitHub PR 워크플로로 보내기` 버튼으로 저장소·수정 의도·PR 문구가
    채워지고, 파일을 고르면 결과가 수정안 초안으로 들어가 diff까지 연결.
- **변경 파일**: `js/llm.js`, `js/data.js`, `js/app.js`, `styles.css`, `index.html`, `tests/verify.py`, `README.md`, `AI/*.md`
- **변경 이유**: 사용자(까바)와 @joomingyun7 님 피클(까비) 합의 — `@scal_kim` 무료 AI API 정리 글을 바탕으로
  무료 API 지원과 실무 흐름(연결 테스트·한도 폴백·무료 팀·PR 연결)을 고도화
- **테스트 결과**: `python3 tests/verify.py` **전 항목 통과(154~155)** — 1440×900·390×844 가로 넘침 0px,
  콘솔/페이지 오류 0건. 스크린샷 `/workspace/work/ai-office-free-api-shots/`
- **주의사항**: `?v=` 1.3.2 → **1.4.0**. CORS 판정은 2026-12-14 실측(Chromium)이며, Z.ai는 HTTP/2에서만
  preflight 통과(HTTP/1.1 강제 환경은 `CORS` 배지 안내). 키·토큰은 여전히 코드·문서·localStorage에 넣지 않음.

## 2026-12-13 (v1.3.2 — 6개 공동 프로젝트 + `AI/` 문서 연결)
- **날짜**: 2026-12-13
- **작업 내용**: 시드 프로젝트를 6개로 정리(까비오피스·만화뷰어·밈 키보드·갤럭시 워치페이스·AI OFFICE·단초점 렌즈 가이드)하고, 4개 공동 저장소에 `AI/*.md` 6종을 신설해 `docPaths`로 연결. `migrate()`가 기존 사용자 상태에 **빠진 시드 프로젝트와 빠진 `docPaths`만** 보충하도록 추가(사용자 메모·작업 유지)
- **변경 파일**: `js/data.js`, `tests/verify.py`, `README.md`, `index.html`, `js/*.js`, `AI/*.md`
- **변경 이유**: 사용자 요청 — "지금 둘이서 만들던 프로젝트도 다 올려, 만화뷰어나 이런것도 다"
- **테스트 결과**: `tests/verify.py` 전 항목 통과(넘침 0px·오류 0건), 라이브 `#/projects` 6개 표시·스크린샷
- **주의사항**: `?v=` 1.3.1 → 1.3.2. `단초점 렌즈 가이드`는 까바 측 관리 저장소라 `docPaths: []`

## 2026-12-13 (v1.3.1 — GitHub 연동 고도화, 까바 PR #1)
- **날짜**: 2026-12-13
- **작업 내용**: `#/github`에 **워크플로(PR)** 탭 — 파일 확인(루트·하위 폴더·브랜치) → 수정안(에디터·클립보드·AI 결과) → LCS diff → 새 브랜치 커밋 + PR 생성 / 기존 브랜치 커밋. 시크릿 패턴 차단, 기본 브랜치 직접 커밋 차단, 자동 merge 없음
- **변경 파일**: `js/github.js`, `js/diff.js`, `js/app.js`, `styles.css`, `tests/verify.py`
- **변경 이유**: 까바 측 제안 — GitHub 작업을 앱 안에서 끝내기
- **테스트 결과**: 130/130 통과(쓰기 경로는 API 모킹 — 실제 PR 생성 없음), 병합 `061222d`
- **주의사항**: 쓰기에는 PAT 필요(설정). 키는 `sessionStorage`에만

## 2026-12-13 (v1.3 — LLM API 커넥터 6종)
- **날짜**: 2026-12-13
- **작업 내용**: Anthropic·Gemini·Groq·OpenRouter·OpenAI·xAI 커넥터, `▶ API 실행`·`연결 테스트`, 프로바이더별 모델 datalist·발급 안내, 응답 메타 표시, 실패 시 실제 오류·재시도
- **변경 파일**: `js/claude.js`, `js/llm.js`, `js/data.js`, `js/app.js`, `tests/verify.py`
- **변경 이유**: 사용자 요청 — 클로드 API, 무료 API(Gemini·Groq·OpenRouter), 기존 AI 단체 검색 앱 설정 참고
- **테스트 결과**: LLM 검증 19개 항목 포함 통과, 병합 `e026520`
- **주의사항**: API 키는 코드에 넣지 않는다(공개 페이지) — 설정에서 직접 입력

## 2026-12-13 (v1.1 — AI 멤버 추가·프리셋)
- **날짜**: 2026-12-13
- **작업 내용**: `+ AI 멤버 추가`(원클릭 프리셋·이름만 입력·이니셜/색 자동), 커넥터 편집·삭제와 단계 재배정, `webUrl` 검증·[AI 열기 ↗]·[복사 후 열기 ↗], 커맨드 센터 이름 감지
- **변경 파일**: `js/data.js`, `js/planner.js`, `js/app.js`, `tests/verify.py`
- **변경 이유**: 사용자 요청 — 원하는 AI를 직접 추가
- **테스트 결과**: 통과, 병합 `ff12b58`
- **주의사항**: MANUAL 멤버는 API를 호출하지 않는다

## 2026-12-12 (v1.0 — 최초 MVP)
- **날짜**: 2026-12-12
- **작업 내용**: 10개 화면, 자연어 계획, 9단계 파이프라인, QA 15항목, 실제 GitHub 읽기·문서 편집, localStorage 영속화·백업
- **변경 파일**: `index.html`, `styles.css`, `js/*`, `tests/verify.py`, `README.md`
- **변경 이유**: AI 프로젝트 오케스트레이션 도구 착수
- **테스트 결과**: 헤드리스 검증 통과, Pages 배포
- **주의사항**: 캐시 버전은 화면 변경마다 올린다

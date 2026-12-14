# 현재 작업 지시서 (CURRENT_TASK)

작업은 **ChatGPT(기획/지시) → Muse(디자인) → 까비·까바(구현) → QA → GitHub 저장 → 테스트 → 최종 검수** 순서로 이 문서를 기준으로 전달하고 결과를 기록합니다.

---

## Task
- **2026-12-15 · v1.5.0 — 병렬·토론 모드 + 단계별 피드백 재실행 + 페르소나 QA** (까바 측 구현 PR)
  - 원본 참고: LobeHub(병렬·토론 실행, 프로젝트 메모리), mobile-agent-testers(모바일 페르소나 · 재현 경로)

## Goal
- 한 단계를 **여러 무료 API 멤버에게 동시에** 보내 결과를 비교하고(병렬), 서로의 답을 비평하게 한 뒤
  **합의안 1개**로 정리하는(토론) 실행 흐름을 작업 화면에 붙인다.
- 한 번 낸 결과를 **한 줄 지시로 다시 실행**해 고치고(다음 단계 순서는 유지), 검수에서 확인한 규칙·교정 사항을
  **프로젝트 메모리(rules / doNot)에 1클릭 저장**한다.
- QA에 **모바일 페르소나 4종**과 **재현 경로(Steps to Reproduce)** 를 추가하고, 수정 작업이 그대로 물려받게 한다.

## Requirements
- **A1. 병렬 모드** — 선택 단계의 작업 카드를 키가 있는 API 멤버 여럿에게 **동시에** 보내고 결과를 나란히 표시.
  멤버 선택(키 없는 멤버는 비활성), [병렬 실행]·[토론 실행]·[모의 미리보기(데모)] 버튼, 답변 채택 1클릭.
  - 토론 모드: 라운드 1 병렬 답변 → 라운드 2 상호 비평 → 라운드 3 최종 합의안(1명).
  - 실패한 호출은 그 프로바이더의 실제 오류만 그 자리에 남고, 다른 답변으로 대신 채우지 않음.
  - 키가 없거나 오프라인일 때는 **모의 미리보기**로 흐름만 확인(실제 응답 아님 표시, 단계 결과로 저장 불가).
- **A2. 429 자동 폴백·키 격리 유지** — `llm.js`의 429 폴백과 `sessionStorage` 키 슬롯 로직은 그대로.
- **B1. 단계별 피드백 재실행** — 각 단계 결과 아래 `한 줄 수정 지시 → 재실행`. 이전 단계 결과 + 이 단계 직전 결과 +
  지시를 프롬프트에 넣고, API 키가 있으면 즉시 재호출, 없으면 수정 카드 복사 + 결과 붙여넣기. 재실행 이력 표시.
- **B2. 프로젝트 메모리 1클릭 승격** — 검수(작업 상세·QA)에서 규칙/하지 말 것 중 골라 저장. 미리 채우고, 중복은 추가하지 않음.
  저장 즉시 프로젝트 메모리와 모든 작업 카드 PROJECT MEMORY에 반영.
- **C1. 모바일 페르소나 4종** — `#/qa`에 `큰 글자 200%`·`360px 작은 화면`·`다크모드`·`첫 방문 초보 사용자`
  판정(PASS/FAIL/WARN/N/A)·메모 저장. 기존 15항목 체크리스트는 유지.
- **C2. 재현 경로 고정** — 이슈 로거에 `재현 경로(Steps to Reproduce)` 입력, `Create Fix Task`가 재현 경로와
  테스트 기준(수용 기준)을 작업 설명·단계·카드(FIX ISSUES)까지 넘김.
- **D. 캐시 버전** — HTML/CSS/JS `?v=`를 **1.5.0**으로 통일. `tests/verify.py` 전 항목 통과.

## Do Not
- API 키·GitHub PAT를 코드·문서·`localStorage`·백업 JSON에 넣기 금지
- 기본 브랜치 직접 커밋·PR 자동 merge 금지
- 확인되지 않은 수치·제품명·API 응답 생성 금지 — 모의 결과를 실제 응답처럼 표시하거나 단계 결과로 저장 금지
- 기존 10개 라우트·화면 구조 임의 변경 금지, 기존 `ai_office_state_v1` 데이터(15항목 체크리스트·작업 결과) 손상 금지
- 요청 범위 밖 대규모 리팩터링·외부 프레임워크 도입 금지

## Files to modify
- `js/workflow.js` — `PARALLEL_MODES`, 비평/합의안 프롬프트, `applyRevisedResult`·`applyParallelResult`,
  카드 재실행(REVISION REQUEST)·FIX ISSUES 섹션·프로젝트 메모리 doNot, `qaPersonaSet`/`qaPersonaTotals`/`qaEnsure`
- `js/llm.js` — `parallelCandidates`(키 있음/무료 우선 정렬)
- `js/data.js` — `QA_PERSONAS`, `makeQA().personas`, `makeSteps()`의 `revisions`/`parallel`, `promoteToProjectMemory`
- `js/app.js` — 병렬·토론 패널, 재실행 폼, 메모리 승격 모달, 페르소나 QA·재현 경로 필드, 실행 함수
- `styles.css` — 병렬 카드·재실행 폼·페르소나 행(390/360 넘침 0)
- `index.html` — 캐시 버전
- `tests/verify.py` — 신규 검증 20개 항목(총 174)
- `AI/CHANGELOG.md` · `AI/CURRENT_TASK.md` · `AI/TECHNICAL.md` · `README.md`

## Acceptance Criteria
- [x] `python3 tests/verify.py` 전 항목 통과(174/174 · 1440×900·390×844 가로 넘침 0px · 콘솔/페이지 오류 0건)
- [x] 두 무료 API에 **같은 작업 카드**가 전송되고 결과가 나란히 표시됨(모킹 응답으로 요청 본문 비교)
- [x] 토론 모드가 ANSWER → CRITIQUE → CONSENSUS 3라운드를 순서대로 수행하고 합의안 1개를 남김
- [x] 기존 429 폴백·키 격리(`sessionStorage`)·시크릿 차단 유지
- [x] 재실행이 다음 단계 순서를 건드리지 않음(이미 결과가 있는 단계)
- [x] 메모리 승격이 중복 없이 rules/doNot에 저장되고 카드 PROJECT MEMORY에 반영
- [x] 페르소나 4종 판정·메모가 새로고침 뒤에도 남고 15항목 체크리스트는 그대로
- [x] `Create Fix Task`가 재현 경로·테스트 기준을 설명·단계·카드에 넣음
- [x] `?v=` 캐시 버전이 1.5.0으로 일치
- [ ] 라이브(`https://narcionv-dev.github.io/ai-office/`) 확인 — 병합·배포는 주민균 님 측 담당

## Test Result
- `cd repos/ai-office && python3 tests/verify.py` → **ALL PASS (174/174)**
  - 신규: 병렬 모드 UI·모의 미리보기(호출 0건)·두 프로바이더 동시 호출(같은 카드)·답변 채택·토론 3라운드·합의안 채택·
    재실행(API)·재실행(MANUAL)·메모리 승격/중복 방지/카드 반영·페르소나 4종 저장·재현 경로 저장·Create Fix Task 전달·
    390/360 넘침 0px·캐시 버전 1.5.0
- 스크린샷: `/workspace/work/ai-office-v150-shots/`
  (`ai-office-v150-parallel-panel-1440.png`, `ai-office-v150-parallel-demo-1440.png`, `ai-office-v150-debate-panel-1440.png`,
  `ai-office-v150-debate-1440.png`, `ai-office-v150-revision-block-1440.png`, `ai-office-v150-qa-personas-1440.png`,
  `ai-office-v150-qa-issue-form-1440.png`, `ai-office-v150-qa-persona-1440.png`, `ai-office-v150-panel-390.png`,
  `ai-office-v150-qa-personas-390.png`, `ai-office-v150-qa-persona-390.png`, `ai-office-v150-qa-issue-390.png`)
- API 호출은 실제 네트워크 대신 `page.route` 모킹으로 **요청 본문·헤더·동시 호출 수**만 검증(실제 키 없음)

## Final Result
- 브랜치 `feat/v1.5.0-parallel-debate-qa`, PR `narcionv-dev/ai-office` (자동 merge 없음 — 까비 검수 후 병합)
- 병합·Pages 배포·라이브 확인은 주민균 님 측 담당

---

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

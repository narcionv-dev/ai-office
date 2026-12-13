# 현재 작업 지시서 (CURRENT_TASK)

작업은 **ChatGPT(기획/지시) → Muse(디자인) → 까비·까바(구현) → QA → GitHub 저장 → 테스트 → 최종 검수** 순서로 이 문서를 기준으로 전달하고 결과를 기록합니다.

---

## Task
- **2026-12-14 · v1.4.0 — 무료 AI API 확장 + 실무 개선 4종** (까바 측 구현 PR)
  - 원본 참고: `@scal_kim` 스레드 — 카드 등록 없이 0원으로 쓰는 무료 AI API 정리

## Goal
- 카드 없이 쓸 수 있는 무료 AI를 **실제로 호출되는 커넥터**로 늘리고, 무료 티어에서 실제로 부딪히는 문제
  (CORS 차단 · 402 결제 함정 · 429 한도)를 화면에서 구분해 보여 주며, 한도에 닿아도 작업이 멈추지 않고
  이어지도록 한다. 작업 결과를 GitHub PR 워크플로까지 한 번에 넘겨 "AI 응답 → 커밋/PR" 왕복을 줄인다.

## Requirements
- **A1. 무료 프로바이더 커넥터** — 엔드포인트·CORS를 직접 측정하고, 브라우저에서 실제로 호출되는 것만 커넥터로 추가
  - Z.ai GLM Flash(`glm-4.7-flash` 기본·`glm-4.5-flash`·`glm-4.6v-flash`), Cohere Trial(`command-a-03-2025` 등)
  - CORS가 막힌 곳(NVIDIA NIM · HASA · Cloudflare Workers AI · SambaNova)은 깨지는 버튼 대신 제약 안내 카드
- **A2. CORS/인증 제약 안내** — `#/team`·설정에 이유·키 발급 링크·프록시 방법 표시
- **A3. 402 결제 함정** — Mistral(코드 2314)·SambaNova(PAYMENT_METHOD_REQUIRED)를 402 오류 문구와 안내에 명시
- **B1. 연결 테스트 세분화** — `200 OK / 401 / 402 / 429 / CORS`를 배지·메시지로 구분(카드에 유지)
- **B2. 429 자동 폴백** — 무료 한도 시 키 있는 다른 무료 멤버로 재시도(토글, 기본 켜짐), 이력 기록, 전부 실패 시 실제 오류만
- **B3. 0원 무료 팀 프리셋** — 역할별 무료 멤버 5명을 한 번에, 기존 멤버 보존·중복 방지
- **B4. 작업 결과 → `#/github` 워크플로** — 저장소·수정 의도·PR 문구 프리필, 파일 선택 시 결과가 수정안 초안으로

## Do Not
- API 키·GitHub PAT를 코드·문서·`localStorage`·백업 JSON에 넣기 금지
- 기본 브랜치 직접 커밋·PR 자동 merge 금지
- 확인되지 않은 수치·제품명·API 응답 생성 금지 (CORS는 실측, 실패는 실제 오류로)
- 기존 10개 라우트·화면 구조 임의 변경 금지, 기존 `ai_office_state_v1` 데이터 손상 금지
- 요청 범위 밖 대규모 리팩터링·외부 프레임워크 도입 금지

## Files to modify
- `js/llm.js` — 프로바이더 8종·CORS 제약 목록·Cohere v2 어댑터·402 분류·연결 테스트 배지·폴백 후보·키 마스킹
- `js/data.js` — `FREE_TEAM_PRESET`·`applyFreeTeamPreset`·`settings.autoFallback` 기본값
- `js/app.js` — `#/team`(무료 팀·제약 안내·배지), 설정 토글, `runApiStep` 폴백, 작업 결과 → 워크플로 프리필
- `styles.css` — 제약 카드·의도 배너·배지 미세 조정
- `index.html` — 캐시 버전
- `tests/verify.py` — 신규 검증 25개 항목(총 154~155)
- `AI/CHANGELOG.md` · `AI/CURRENT_TASK.md` · `README.md` · `AI/TECHNICAL.md`

## Acceptance Criteria
- [x] `python3 tests/verify.py` 전 항목 통과(154~155 · GitHub contents 한도 시 AI/ 문서 2개 SKIP, 앱은 빈 상태 표시 · 1440×900·390×844 넘침 0px · 콘솔/페이지 오류 0건)
- [x] 기존 `localStorage` 상태가 마이그레이션 후에도 유지(`autoFallback` 기본값만 병합)
- [x] `?v=` 캐시 버전이 `index.html`·`styles.css`·`js/*.js`에서 1.4.0으로 일치
- [x] GitHub 읽기/쓰기 경계(브랜치+PR, 자동 merge 없음, 시크릿 차단) 유지
- [ ] 라이브(`https://narcionv-dev.github.io/ai-office/`) 확인 — 병합·배포는 주민균 님 측 담당

## Test Result
- `cd repos/ai-office && python3 tests/verify.py` → **ALL PASS (154/154 — 직전 실데이터 실행 155/155)**
  - 신규: 무료 API 제약 안내 4장·402 함정 문구·CORS 주소는 API 멤버 아님·0원 무료 팀(5명 추가/중복 방지)·
    Cohere v2 요청 형식·연결 테스트 200/401/402/429/CORS 배지·키 에코 마스킹·`#/team` 배지 유지·
    429 폴백 성공/끄기·작업 결과→워크플로 프리필·캐시 버전 일치·390 화면 넘침
- 스크린샷: `/workspace/work/ai-office-free-api-shots/`
  (`ai-office-free-team-modal-1440.png`, `ai-office-free-team-1440.png`, `ai-office-cors-guide-1440.png`,
  `ai-office-conn-test-429-1440.png`, `ai-office-fallback-result-1440.png`, `ai-office-workflow-from-task-1440.png`,
  `ai-office-free-team-390.png`, `ai-office-cors-guide-390.png`, `ai-office-fallback-result-390.png`)
- 측정 근거(CORS, 2026-12-14 Chromium): Z.ai ✅(HTTP/2), Cohere ✅, Mistral ✅(단 402), NVIDIA ❌, SambaNova ❌,
  Cloudflare ❌, HASA ❌(`OPTIONS` 405)

## Final Result
- 브랜치 `feat/free-api-and-workflow-ux`, PR `narcionv-dev/ai-office` (자동 merge 없음 — 까비 검수 후 병합)
- 병합·Pages 배포·라이브 확인은 주민균 님 측 담당

---

## 마지막 완료 작업 (2026-12-13)

### Task 1 — 6개 공동 프로젝트 연결 + `AI/` 문서
- **내용**: `SEED_PROJECTS`를 6개로 정리(까비오피스·만화뷰어·밈 키보드·갤럭시 워치페이스·AI OFFICE·단초점 렌즈 가이드), 4개 저장소에 `AI/*.md` 6종 신설, `docPaths` 6종 연결. 기존 사용자 상태에 새 시드 프로젝트와 `docPaths`가 자동으로 채워지는 `migrate()` 병합 추가(사용자 메모·작업은 유지)
- **변경 파일**: `js/data.js`, `tests/verify.py`(시드 수 기대값), `README.md`, `index.html`·`js/*.js`(캐시 버전), `AI/*.md`
- **Test Result**: `tests/verify.py` 통과, 라이브 `#/projects`에서 6개 표시
- **주의사항**: `단초점 렌즈 가이드`(`narcion-spec/option-pro`)는 까바 측 관리 저장소라 `docPaths`를 비워 둔다

### Task 2 — GitHub 연동 고도화 (까바 PR #1, v1.3.1)
- **내용**: 파일 확인 → 수정안 → diff → 새 브랜치 커밋 → PR 생성, 시크릿 차단, 기본 브랜치 직접 커밋 금지
- **커밋**: `061222d`
- **Test Result**: 130/130 통과(쓰기 경로는 `api.github.com` 모킹 — 실제 브랜치/PR을 만들지 않음)

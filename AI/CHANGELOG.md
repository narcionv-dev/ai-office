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

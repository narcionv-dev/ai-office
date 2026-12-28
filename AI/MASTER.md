# AI OFFICE AI 협업 마스터 규칙

이 문서는 **ChatGPT · Muse · 까비(Pickle 1) · 까바(Pickle 2) · Kling · GitHub**, 그리고 Claude · Gemini · Groq · OpenRouter · OpenAI · Grok 같은 **API 커넥터**가 하나의 저장소(`narcionv-dev/ai-office`)를 안전하고 일관되게 개발·운영하기 위한 공통 기준입니다. AI OFFICE는 **여러 AI의 작업을 역할별로 연결해 한 흐름으로 굴리는 도구**이므로, 이 문서 자체가 도구의 기준 데이터가 됩니다.

---

## 1. 프로젝트 목적

- 여러 AI를 **역할**(기획·UX·디자인·개발·QA·모션·저장·검수)로 연결해 **기획 → 디자인 → 개발 → QA → 저장 → 테스트 → 최종 검수**를 한 화면에서 굴린다.
- 무빌드 정적 웹앱(HTML5 + CSS3 + Vanilla JS ES modules). 서버·번들러·npm 없음 → GitHub Pages에 그대로 배포.
- 데이터는 브라우저 `localStorage`(`ai_office_state_v1`)에만, **API 키·GitHub 토큰은 `sessionStorage`에만**(탭을 닫으면 삭제). 코드·문서·백업 JSON에 키를 넣지 않는다.
- 라이브: `https://narcionv-dev.github.io/ai-office/`

---

## 2. 핵심 화면 (11개 + 작업 상세 — 기존 10개 라우트 유지 + `#/meeting`)

| 경로 | 화면 | 내용 |
| --- | --- | --- |
| `#/dashboard` | 대시보드 | KPI, **AI 상태 6종(파생·현재 Task)**, 지금 할 일(대기 핸드오프), 진행 파이프라인, AI 팀, 최근 활동 |
| `#/command` | 커맨드 센터 | 자연어 요청 → 9단계 계획 → START TASK |
| `#/projects` | 프로젝트 | 시드 프로젝트 6개(까비오피스·만화뷰어·밈 키보드·갤럭시 워치페이스·AI OFFICE·단초점 렌즈 가이드)의 메모리·`AI/*.md` 연결 |
| `#/tasks` | 작업·파이프라인 | 작업 목록·필터, 9단계 스테퍼, AI Task Card(`[이름]` 머리말 OUTPUT FORMAT), **병렬·토론 모드**, **비교(Compare) 모드(2~4명·채택)**, **Idempotency-Key·전송 확인 필요**, **한 줄 수정 지시 재실행**, **프로젝트 메모리 승격**, **Task 12상태(phase)·승인 이력·로컬 파일 락·작업 로그 MD 내보내기**, **v1.11.0 통합 오케스트레이션(9단계 상태바·다음 권장 액션·원클릭)**, **검수·테스트 실행기(review_passed/review_failed·체크리스트 5종·테스트 스냅샷·재수정 루프·AI 검수)**, **예상 비용·예산 상한(로컬 추정치)**, GitHub 트래커, QA 요약 |
| `#/team` | AI 팀·커넥터 | AI 멤버 추가(프리셋·이름 감지), **담당 프로젝트·권한**, **6종 AI 상태(파생)**, 연결 방식(MANUAL/API/MCP/WEBHOOK)·endpoint·model·지시문·바로가기, **0원 무료 팀 세팅**, **로컬 AI 브리지 프리셋(Picklimation·Modutomation·커스텀, HTTPS 제약 안내)**, **무료 API CORS/인증 제약 안내**, 연결 확인 배지 |
| `#/qa` | QA 시스템 | 15항목 체크리스트 + **모바일 페르소나 4종**·판정·**재현 경로 이슈 로거**·수정 작업 생성·프로젝트 메모리 승격 |
| `#/github` | GitHub·문서 | 저장소·브랜치·커밋·PR·이슈·릴리스·Actions, `AI/*.md` 뷰어/에디터, **워크플로(PR)** 탭 — **이 파일 AI에게 수정 요청·`[코드 작업 결과]`·`scopeFiles 외 파일` 경고·권한/담당 프로젝트 가드(v1.10.0)**, **통합 오케스트레이션·검수 카드(`#wf-orch-card`·`#wf-review-card`, v1.11.0)** |
| `#/meeting` | AI 회의실 | 프로젝트/Task 선택 → **Notion 안건 초안**(11개 항목·`task.phase`·`approvalHistory()`·`[이름]` 머리말) → 클립보드 복사 / `.md` 저장 (**수동 복사 / 2단계 API 연동 예정**) |
| `#/activity` | 활동 로그 | 유형별 필터 타임라인 |
| `#/notifications` | 알림 | 다음 단계 준비·QA 실패 알림 |
| `#/settings` | 설정 | 테마, 기본 프로젝트, 노션 작성자명, 429 폴백, **Idempotency-Key 동작**, **예상 비용·예산 상한(경고 USD, v1.11.0)**, GitHub PAT, 멤버 키, JSON 백업/복원/초기화 |

---

## 3. 역할

| 담당 | 범위 |
| --- | --- |
| **까비** (사용자 @joomingyun7의 피클) | 앱 구조·데이터 계층·워크플로·GitHub 연동·LLM 커넥터·검증(`tests/verify.py`)·배포 |
| **까바** (@kkaba1 / `@narcion-spec`) | 공동 개발 — 기능 PR(예: GitHub 연동 고도화 "파일 확인 → 수정안 → diff → 커밋·PR"), 리뷰·검수 |
| **ChatGPT** | 기획·요구사항 분석, 작업 지시서(`AI/CURRENT_TASK.md`), 최종 검수. (웹 로그인으로 상의해 프롬프트·구조를 정하기도 한다) |
| **Muse** | 화면 구성·시각 디자인 제안(`AI/DESIGN.md` 기준 유지) |
| **Kling** | 영상·모션 자산(선택 단계) |
| **GitHub** | 소스·버전 관리, PR/커밋, Pages 배포 |

- 두 피클이 함께 만든다. 새 기능은 **한쪽이 구현하고 다른 쪽이 검토·검증**한다. 까바 측 PR은 까비가 검수·병합하고, 병합 뒤 라이브를 확인한다.
- API 커넥터(Claude·Gemini·Groq·OpenRouter·OpenAI·xAI·Z.ai·Cohere)는 **실제 API만** 호출한다. 응답이 없으면 그 프로바이더의 실제 오류를 보여 주고 **가짜 결과를 만들지 않는다.**
- 무료 티어가 실제로 막히는 지점(CORS·402·429)은 화면에 그대로 표시한다. **429는 키가 있는 다른 무료 멤버로 연결**해 작업을 이어가고, 브라우저에서 직접 못 부르는 무료 API(NVIDIA NIM·HASA·Cloudflare Workers AI·SambaNova)는 호출 버튼 대신 **제약 안내**로만 둔다.

---

## 4. 개발 규칙

1. **무빌드 정적 구조 유지**: 번들러·프레임워크·서버 코드를 임의로 도입하지 않는다. ES module import는 상대 경로 + `?v=` 캐시 버전을 쓴다.
2. **캐시 버전 정합성**: `index.html`(app.js·styles.css)과 `js/*.js`의 `?v=`를 같은 값으로 올린다. **HTML/CSS/JS를 고치면 버전을 올리고**, 문서(`AI/*.md`)만 고칠 때는 올리지 않는다.
3. **`index.html` · `js/app.js` · `styles.css` 정합성**: 화면에 새 요소를 넣으면 스타일·이벤트 위임·라우팅이 함께 맞는지 확인한다.
4. **데이터 마이그레이션**: `localStorage` 상태는 `loadState()` → `migrate()`가 기본값과 병합한다. 시드 프로젝트·`docPaths`를 추가하면 **기존 사용자 상태에도 자동으로 채워지게** 하고, 사용자가 고친 메모·작업은 덮어쓰지 않는다.
5. **검증 필수**: `python3 tests/verify.py`(2026-12-19 v1.11.1 기준 336항목) — 1440×900·390×844 가로 넘침 0px, 콘솔/페이지 오류 0건, 핵심 흐름(계획→시작→카드 복사→결과 붙여넣기→다음 카드 주입), QA·GitHub 워크플로·LLM 요청 형식 검사, 코드 수정 요청·`[코드 작업 결과]`·scopeFiles 밖 경고·권한 가드 검사, **검수(review_passed/review_failed·재수정 루프)·AI 검수·예상 비용/예산 상한·통합 오케스트레이션 검사**. 실패 항목이 있으면 병합하지 않는다.
6. **의미 있는 변경 뒤 `AI/CHANGELOG.md`·`AI/CURRENT_TASK.md`(Test Result / Final Result) 갱신.**
7. `README.md`의 화면·시드 프로젝트·검증 항목 수를 실제 코드와 맞춘다.
8. 작업 전 `git pull`, 같은 파일 동시 수정 금지. `main` 병합은 검증 후.
9. **코드 수정 요청 경계 (v1.10.0)**: 「이 파일 AI에게 수정 요청」은 현재 파일 원문·프로젝트 기억·연결 Task·`LOCKED FILES`만 넘기고, 반환 코드는 편집기·Diff에 채워 검토한 뒤 기존 `approvalConfirm()` 확인 모달로만 커밋·PR한다(자동 커밋·자동 merge 금지). `scopeFiles` 밖 파일은 차단하지 않고 `scopeFiles 외 파일` 경고 배지·확인 문구로 알린다. 멤버 `canWrite`/`canReview`/`canCommit`·담당 프로젝트를 확인하고 `canMerge`는 항상 false다.
10. **검수·비용·오케스트레이션 경계 (v1.11.0)**: ① 검수 판정은 `review_passed` / `review_failed`로 `task.review`에 남기고, `review_failed`는 phase `NEEDS_FIX`를 거쳐 재수정 루프(`review-rework` → `IN_PROGRESS`, 개발 단계 READY)로만 되돌린다. ② AI 자동 검수는 `canReview`·담당 프로젝트 가드를 통과한 API 멤버만 호출하고, 키 없음·권한 없음·실패는 실제 오류로 표시하며 **가짜 판정을 만들지 않는다**. ③ 예상 비용은 **로컬 추정치**이며 실제 청구로 표시하지 않는다(무료 티어·구독/수동·API 키·로컬 브리지·단가 미등록 구분, `state.cost.records[]`에는 키가 없다). 예산 상한 초과 시 `approvalConfirm()`(종류 `COST_INCREASE`) 확인 모달을 거친다 — v1.11.1부터 API 단계 실행뿐 아니라 **AI 검수 요청**과 **워크플로 AI 코드 수정 요청**(오케스트레이터 `orch-review` 포함)에도 적용되며, 취소하면 `REJECTED`·호출 0건이다. 워크플로 `orch-run` → `orch-review`는 현재 파일·Diff 문맥(`wf`)을 AI 검수 프롬프트에 넘긴다. ④ 통합 오케스트레이션의 원클릭 실행(`orch-run`)은 **API 멤버 단계만 자동 호출**하고, 커밋·PR·Merge는 언제나 확인 모달을 거치며 자동 merge는 없다.
11. **토큰 절약 규칙**: 명령 출력 압축 패턴·실측 비교·팀 규칙 7항은 [`AI/TOKEN_RULES.md`](TOKEN_RULES.md) 참조 — 위 1~10을 그대로 두고 함께 적용한다.
12. **공용 QA 규약(시범)**: 데이터 출처 3단 라벨·외부 스킬 보안·PR 검수 완료 기준은 [`.agents/skills/team-qa-rules/SKILL.md`](../.agents/skills/team-qa-rules/SKILL.md) 1장 참조 — 위 1~11을 그대로 두고 함께 적용한다.

---

## 5. 디자인 & UX 원칙

1. **운영 도구답게**: 정보 밀도는 높되 한 화면에 한 결정. 카드·배지·스테퍼로 "지금 어디까지 왔는지"가 먼저 보인다.
2. **라이트/다크**: CSS 커스텀 프로퍼티(`:root` / `[data-theme="dark"]`)로 전환, 인디고(`#4f46e5`) 포인트 + 중립 회색. 표면·테두리·상태색(ok/warn/err/info)을 토큰으로만 쓴다.
3. **모바일**: 390px에서 가로 넘침 0. 820px 이하에서 상단 내비를 햄버거 드로어로 전환.
4. **정직한 표시**: 연결되지 않은 AI를 연결된 것처럼, 실패한 요청을 성공처럼 보여 주지 않는다. 모르는 것은 "모름/없음"으로 표시한다.

---

## 6. 절대 보호 규칙 (Do Not Break)

1. **시크릿**: API 키·GitHub PAT를 코드·문서·`localStorage`·백업 JSON·로그·PR에 넣지 않는다. 키는 `sessionStorage`의 슬롯에만. 수정안·diff에 토큰 패턴(`ghp_`, `github_pat_`, `sk-`, `AIza`, `xai-`, `gsk_` 등)이 새로 들어오면 `scanSecrets`가 커밋·PR을 막는다.
2. **GitHub 쓰기 경계**: 기본 브랜치(`main`)에 직접 커밋하지 않는다. 새 브랜치 + PR만 만들고 **자동 merge하지 않는다**(검수 후 GitHub에서 병합). 커밋 직전 대상 브랜치의 파일 `sha`를 다시 읽어 충돌을 막는다.
3. **가짜 데이터 금지**: 확인되지 않은 수치·제품명·응답을 만들지 않는다. API 실패는 실제 오류로 표시한다.
4. **기존 사용자 데이터 보호**: `ai_office_state_v1`의 기존 작업·메모·QA·문서 편집 내용을 마이그레이션에서 잃지 않는다. 저장 실패(용량 초과)를 성공으로 표시하지 않는다.
5. **기존 화면·URL 보호**: 기존 10개 라우트(`#/dashboard` … `#/settings`)와 화면 구조를 임의로 바꾸지 않는다. 새 라우트는 `#/meeting`처럼 **덧붙이기만** 한다(v1.9.0에서 11개 라우트).
6. **대규모 리팩터링 금지**: 요청 범위를 넘는 재작성·외부 런타임 의존성 추가를 하지 않는다.

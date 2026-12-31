# AI OFFICE

여러 AI(ChatGPT · Muse · Pickle 1 · Pickle 2 · Kling · GitHub, 그리고 **Claude · Gemini · Groq · OpenRouter · OpenAI · Grok**)를
**역할별로 연결해** 기획 → 디자인 → 개발 → QA → 저장 → 테스트 → 최종 검수까지 한 흐름으로 굴리는
**웹 기반 AI 프로젝트 오케스트레이션 플랫폼**입니다.

- 무빌드 정적 웹앱 (HTML5 + CSS3 + Vanilla JS ES modules)
- npm / 번들러 / 서버 코드 없음 → 정적 서버나 GitHub Pages에 그대로 올리면 동작
- 데이터는 브라우저 `localStorage` (`ai_office_state_v1`)에만 저장
- API 키·GitHub 토큰은 **sessionStorage에만** (탭을 닫으면 삭제), 코드에는 절대 없음
- GitHub는 실제 `https://api.github.com`만 사용. 가짜 엔드포인트 없음
- API 멤버는 **실제 LLM API를 브라우저에서 직접 호출**합니다(Anthropic · Gemini · Groq · OpenRouter · OpenAI · xAI · Z.ai · Cohere). 실패하면 그 프로바이더의 실제 오류를 보여주고, 가짜 응답은 만들지 않습니다. 브라우저 CORS로 막히는 무료 API(NVIDIA NIM · HASA · Cloudflare Workers AI · SambaNova)는 직접 호출 대신 이유·키 링크를 안내하고, **직접 배포한 Cloudflare Workers 릴레이**를 설정하면 그 Worker를 거쳐 실행됩니다.
- 팀끼리 API 키를 나눌 때는 **PIN으로 암호화한 1줄 키 번들**(`AIOFFICE-KEY:1:…`, WebCrypto AES-GCM + PBKDF2)을 쓰고, 불러온 키도 `sessionStorage`에만 둡니다.
- **v1.11.1** — **PR #10 비차단 메모 3건** 보완: ① **AI 검수 요청**과 **워크플로 AI 코드 수정 요청**(및 오케스트레이터의 원클릭 `orch-review`)도 실행 전 예상 비용이 세션 누적 + `settings.budgetWarnUsd` 상한 이상이면 `requestApiRun()`과 같은 **확인 모달**(`approvalConfirm()`, 승인 종류 `COST_INCREASE`)을 먼저 엽니다 — 취소하면 승인 거절(`REJECTED`)로 기록하고 **LLM API 호출은 0건**, [확인] 후에만 실제 호출합니다. ② 워크플로 `#wf-orch-card`의 원클릭 검수(`orch-run` → `orch-review`)가 `{ wf: null }` 대신 **현재 워크플로 파일·Diff 문맥(`wf`)** 을 넘겨 AI 검수 프롬프트에 현재 파일 Diff가 포함됩니다. ③ `README.md`의 `migrate()` 예산 기본값 설명을 실제 `budgetWarnUsd()` 접근자 동작(미설정 시 기본 1 USD, 0이면 경고 끔)에 맞게 정정.
- **v1.11.0** — **Phase 9 검수·테스트 실행기**(`js/review.js`): 코드 수정안·PR에 대한 **검수 체크리스트**(기능·보안·테스트·회귀·scopeFiles 준수)와 **`review_passed` / `review_failed` 판정**, **테스트 실행 명령·결과 스냅샷**을 `task.review`에 기록하고, `review_failed`는 `NEEDS_FIX` → **재수정 루프(`IN_PROGRESS`, 개발 단계 READY 재오픈)** 로 잇습니다. `canReview`·담당 프로젝트 가드를 통과한 API 멤버에게 **AI 자동 검수**(`[검수 결과]` 템플릿)를 요청할 수 있고, 키 없음·실패는 실제 오류만 표시하며 가짜 판정을 만들지 않습니다.
  **Phase 10 예상 비용·요금제 관리**(`js/cost.js`): 모델별 예상 토큰·단가 기반 **실행 전 예상 비용 미리보기**와 **Task/세션 누적 예상 비용** 추적(무료 티어·구독/수동·API 키(유료)·로컬 브리지·단가 미등록 구분, **로컬 추정치** 명시), **예산 상한(경고 임계값)** 설정과 초과 시 확인 모달(승인 종류 `COST_INCREASE`).
  **Phase 11 통합 오케스트레이션 파이프라인**(`js/orchestrator.js`): 기획 → 분배 → 파일 락 → 코드 수정 요청 → Diff → 검수 → 승인 대기 → 커밋·PR → 완료의 **9단계 진행 상태바·다음 권장 액션·원클릭 실행**(API 멤버만 자동 호출, 커밋·PR·Merge는 언제나 `approvalConfirm()` 확인 모달)을 작업 상세와 GitHub 워크플로에 통합했습니다.
  **PR #9 비차단 메모 2건** 보완 — `hasSpeakerHead()`가 `[까바]`↔`까바 (@kkaba1)`, `[단계 · 까바]`, `[까바 · 모델]` 형태에서도 머리말 중복을 막고, `parseCodeWorkResult().structured`는 일반 번호 목록만으로 `true`가 되지 않고 `[코드 작업 결과]` 헤더·핵심 섹션 라벨(`수정 파일`·`전체 수정 코드` 등)을 함께 확인합니다.
- **v1.10.0** — GitHub 워크플로에 **「이 파일 AI에게 수정 요청」**을 더했습니다. 현재 파일 원문 + 프로젝트 기억(`AI/MASTER.md` 캐시 등) + 연결된 Task 요구사항 + `LOCKED FILES` 컨텍스트를 자동으로 넘겨 **`[코드 작업 결과]` 표준 템플릿**(요약·수정 파일·변경 이유·전체 수정 코드 또는 패치·테스트/검증 포인트)으로 받고, 반환된 전체 코드는 편집기·LCS Diff에 바로 채워 비교합니다(통합 diff 패치는 자동 적용하지 않음).
  연결된 Task의 `scopeFiles` 밖 파일은 **`scopeFiles 외 파일` 경고 배지**로 표시하고(차단하지 않고 커밋·PR 확인 모달에서 한 번 더 확인), 멤버 **`canRead/canWrite/canReview/canCommit`·담당 프로젝트(`assignedProjectIds`) 가드**를 코드 수정 요청·커밋 흐름에 연결했습니다(`canMerge`는 항상 false, 커밋·PR은 언제나 `approvalConfirm()` 확인 모달, 자동 커밋·자동 merge 없음).
  PR #8 비차단 메모 4건도 함께 반영했습니다 — `memberStatus()` FAILED/apiError 우선, 삭제한 기본 시드 멤버 재추가 방지(`meta.teamSeedMerged`), 병렬·비교 결과 `.speaker-prefix` 중복 제거와 `kkabi` 별칭 마스킹 분리, 권한/담당 프로젝트 가드.
- **v1.9.0** — AI 멤버에 **담당 프로젝트·권한**(`permissions`, `canMerge`는 항상 false)을 더하고, 기존 시드 팀을 보존한 채 **까비·까바·키링·Muse 4인 프리셋**을 merge하며,
  **AI 상태 6종**(`ONLINE / WORKING / WAITING / REVIEWING / ERROR / OFFLINE`)을 렌더 시 파생해 팀·대시보드에 표시합니다.
  **`#/meeting` AI 공용 회의실**에서 Task를 골라 **Notion 안건 초안**(11개 항목·`[이름]` 머리말)을 클립보드로 복사하거나 `.md`로 저장합니다(수동 복사 / 2단계 API 연동 예정).
- **v1.8.0** — Task를 **12상태(phase) 머신**으로 굴리고(기존 5상태 유지), **localStorage 단일 브라우저 파일 락**으로 같은 파일 동시 수정을 막고,
  **승인 레코드**(커밋·PR·대규모 변경·삭제·건너뛰기, 취소는 거절)를 작업에 남기며, **작업 로그를 Markdown으로 내보냅니다**.
- **v1.7.0** — 다른 Pickle 비서의 **로컬 AI 브리지**(Picklimation·Modutomation·커스텀)를 멤버로 붙이고, **비교(Compare) 모드**(2~4명 동시 질의·나란히 비교·바로 채택), **Idempotency-Key + 전송 확인 필요(uncertain)** 로 중복 전송과 불확실한 재전송을 다룹니다.

---

## 1. 실행

```bash
cd work/ai-office
python3 -m http.server 8080
# 브라우저에서 http://localhost:8080
```

ES 모듈을 쓰므로 `file://`로 직접 열면 동작하지 않습니다(정적 서버 필요).
GitHub Pages에 올릴 때는 저장소 루트에 이 폴더 내용을 그대로 두면 됩니다.

## 2. 화면

| 경로 | 화면 | 내용 |
| --- | --- | --- |
| `#/dashboard` | 대시보드 | KPI 5종, **AI 상태 6종(저장 필드 아닌 렌더 시 파생·현재 Task)**, **오늘의 무료 API 상태판(연결됨·429 제한·폴백 가능) + 팀 키 번들 불러오기**, 지금 할 일(대기 핸드오프), 진행 중 파이프라인, AI 팀 커넥터, 최근 활동 |
| `#/command` | 커맨드 센터 | 자연어 요청 → 9단계 작업 계획 → START TASK |
| `#/projects` | 프로젝트 | 6개 시드 프로젝트, 프로젝트 메모리(목적·규칙·금지·경로), 새 프로젝트 |
| `#/tasks` | 작업·파이프라인 | 작업 목록·필터(**12상태 phase 배지**), 작업 상세(9단계 스텝퍼, AI Task Card, **병렬·토론 모드**, **한 줄 수정 지시로 재실행**, **노션 [이름] 양식 복사**, **프로젝트 메모리 승격**, **v1.11.0 통합 오케스트레이션(9단계 상태바·다음 권장 액션·원클릭)**, **검수·테스트 실행기(review_passed/review_failed·재수정 루프·테스트 스냅샷·AI 검수)**, **예상 비용·예산(로컬 추정치)**, **12상태 스테퍼·승인 이력·파일 락·작업 로그 MD 내보내기**, GitHub 트래커, QA 요약) |
| `#/team` | AI 팀·커넥터 | + AI 멤버 추가(프리셋·이름만 입력), **담당 프로젝트(`assignedProjectIds`)·권한(`permissions`) 설정·카드 표시**, **6종 AI 상태(파생)·상태 요약**, 9명 기본 커넥터 구성 편집(기존 6명 + 까비·까바·키링, MANUAL/API/MCP/WEBHOOK, 상태, endpoint, model, 지시문, 바로가기 링크), **0원 무료 AI 팀 세팅**, **무료 API CORS/인증 제약 안내**, **무료 릴레이(Cloudflare Workers) 설정·worker.js 템플릿**, 연결 확인 배지 |
| `#/qa` | QA 시스템 | 15항목 체크리스트 + **모바일 페르소나 4종**, PASS/FAIL/WARNING 판정, **재현 경로(Steps to Reproduce)** 이슈 로거, Create Fix Task, 프로젝트 메모리 승격 |
| `#/github` | GitHub·문서 | 실제 저장소 개요·브랜치·커밋·PR·이슈·릴리스·Actions, `AI/*.md` 뷰어/에디터, **파일 확인 → 수정안 → diff → 커밋·PR 워크플로**, **이 파일 AI에게 수정 요청·`[코드 작업 결과]`·`scopeFiles 외 파일` 경고**, **v1.11.0 통합 오케스트레이션·검수 카드(`#wf-orch-card`·`#wf-review-card`)** |
| `#/meeting` | AI 회의실 | 프로젝트/Task를 골라 **Notion AI 공용 회의실 안건 초안**(11개 항목·단계(phase)·승인 이력·`[이름]` 발언 머리말)을 미리 보고 **클립보드 복사 / `.md` 저장** — **수동 복사 / 2단계 API 연동 예정**(토큰 입력 없음) |
| `#/activity` | 활동 로그 | 유형별 필터 타임라인 |
| `#/notifications` | 알림 | 다음 단계 준비·QA 실패 알림 |
| `#/settings` | 설정 | 테마, 기본 프로젝트, 노션 작성자명, **PIN 팀 키 번들(내보내기/불러오기/전체 초기화)**, **v1.11.0 예산 상한(경고 USD)·세션/전체 누적 예상 비용(로컬 추정치)**, GitHub PAT, 멤버 키, **무료 릴레이(Worker URL·팀 패스코드·worker.js 템플릿)**, JSON 백업/복원/초기화 |

상단 내비게이션은 기존 10개 라우트를 유지하고 `💬 AI 회의실`(`#/meeting`)을 더한 **11개 라우트**입니다(PC에서 한 줄, 820px 이하에서 햄버거 드로어로 전환).
라이트/다크 테마는 CSS 커스텀 프로퍼티로 전환합니다(상단 ◐ 버튼 또는 설정).

## 3. 파일 구조

```
work/ai-office/
├── index.html          앱 셸 · 상단 내비 · 드로어 · 모달/토스트 루트
├── styles.css          디자인 토큰(라이트/다크) · 카드 · 파이프라인 · 반응형
├── js/
│   ├── data.js         스키마, 시드 데이터(팀·프로젝트·작업), localStorage 저장/복원/백업
│   ├── planner.js      자연어 → 작업 계획(프로젝트·의도·우선순위·요구사항·9단계)
│   ├── workflow.js     상태 머신, AI Task Card 생성, 이전 AI 결과 주입, QA, 수정 작업 루프 · 코드 수정 요청 프롬프트·[코드 작업 결과] 파서·scopeFiles/권한 가드(PR #9 메모 ② structured 판정 보강)
│   ├── github.js       GitHub REST API v3 읽기/쓰기(브랜치·커밋·PR), PAT·시크릿 검사(sessionStorage) · fileUrl
│   ├── claude.js       Anthropic Messages API 어댑터(헤더·오류 분류) + 키 슬롯
│   ├── llm.js          LLM 프로바이더 레지스트리·호출·연결 테스트·429 폴백·무료 API 상태판·로컬 브리지 · callCodeEditRequest(코드 수정 요청)·callReviewRequest(AI 검수)
│   │                   (Anthropic · Gemini · Groq · OpenRouter · OpenAI · xAI · Z.ai · Cohere,
│   │                    + 직접 호출 제약 목록 NVIDIA · HASA · Cloudflare · SambaNova — 릴레이 시 API,
│   │                    + 로컬 브리지 127.0.0.1:8085 / :8790 / 커스텀)
│   ├── idem.js         Idempotency-Key 발급·실행 상태(SENDING/DONE/UNCERTAIN)·확인 안내 문구
│   ├── keyshare.js     PIN 키 번들(WebCrypto AES-GCM + PBKDF2) 암호화 내보내기/불러오기
│   ├── relay.js        Cloudflare Workers 릴레이 설정(sessionStorage)·호출·worker.js 템플릿
│   ├── locks.js        localStorage 단일 브라우저 파일 락(획득·해제·TTL·강제 해제·충돌)
│   ├── notion.js       Notion 회의실 1단계(정적) — 안건 항목 11개·agendaMarkdown·[이름] 머리말·파일명(API·토큰 없음)
│   ├── review.js       v1.11.0 Phase 9 검수·테스트 실행기 — 체크리스트 5종·review_passed/review_failed·테스트 스냅샷·재수정 루프·reviewGuard·[검수 결과] 파서
│   ├── cost.js         v1.11.0 Phase 10 예상 비용 — 모델 단가표(근사)·무료/구독/API/로컬/미등록 구분·예상 토큰·누적 기록·예산 상한 검사
│   ├── orchestrator.js v1.11.0 Phase 11 통합 오케스트레이션 — 9단계 진행 상태·다음 권장 액션·원클릭 실행 판단
│   ├── diff.js         순수 LCS 라인 diff(추가/삭제/유지, +N/-M, unified 텍스트)
│   └── app.js          라우팅, 화면 렌더링, 이벤트 위임, 테마, 토스트/모달
├── README.md
└── tests/verify.py     헤드리스 브라우저 검증 스크립트
```

## 4. 데이터 모델

### AI 멤버 (Connector)

```js
{
  id, name, provider,
  roles: ['PROJECT MANAGER', 'PLANNER', 'REVIEWER'],
  connectionType: 'MANUAL' | 'API' | 'MCP' | 'WEBHOOK',
  apiStatus: 'NOT_CONNECTED' | 'CONNECTED' | 'ERROR' | 'UNKNOWN',
  enabled, endpoint, model, instructions,
  webUrl,          // 이 AI의 웹 앱 (https만 저장·렌더링) — [AI 열기 ↗]
  accent, initials,
  custom,          // 사용자가 추가한 멤버면 true (삭제 가능)
  addedFrom: 'manual' | 'command',
  // v1.9.0 선택 필드
  assignedProjectIds: [],   // 담당 프로젝트 id 배열 — 비어 있으면 전체 프로젝트
  permissions: { canRead: true, canWrite: true, canReview: true, canCommit: true, canMerge: false },
                            // canMerge는 자동 merge 금지 원칙에 따라 항상 false로 강제
}
```

기본 9명 — 기존 시드 6명 + 4인 프리셋 중 없는 id(까비·까바·키링) merge, Muse는 이미 시드에 있어 중복 없음.

| 멤버 | 역할 | 연결 |
| --- | --- | --- |
| ChatGPT | PROJECT MANAGER / PLANNER / REVIEWER | MANUAL |
| Muse | DESIGNER | MANUAL |
| Pickle 1 | BUILDER | MANUAL |
| Pickle 2 | QA / CODE REVIEWER | MANUAL |
| Kling | MOTION / VIDEO | MANUAL (선택 단계) |
| GitHub | SOURCE CONTROL / PROJECT STORAGE | API · `https://api.github.com` |
| 까비 (`kkabi`) | PROJECT MANAGER / PLANNER / REVIEWER | MANUAL (프리셋) |
| 까바 (`kkaba`) | PROJECT MANAGER / REVIEWER | MANUAL (프리셋) |
| 키링 (`kiring`) | REVIEWER / CUSTOM | MANUAL (프리셋) |

기존 저장 상태(`localStorage`)의 팀은 **덮어쓰지 않고** 최초 1회만 `mergeSeedTeam()`이 없는 4인 프리셋 id를 더하며(Pickle 1/2 포함),
기존 멤버에는 빠진 선택 필드(`assignedProjectIds`·`permissions`)만 채웁니다.
**v1.10.0** — `meta.teamSeedMerged`로 1회 merge를 표시해 **사용자가 삭제한 기본 시드 멤버가 새로고침마다 재추가되지 않습니다**.

**MANUAL 멤버는 API로 호출하지 않습니다.** AI OFFICE는 작업 카드를 만들어 복사하게 하고,
사용자가 붙여넣은 결과를 회수해 다음 AI의 카드에 넣습니다. API 키 입력칸은
`sessionStorage`에만 저장되며 MANUAL 멤버에게는 나타나지 않습니다.

**API 멤버는 `▶ API 실행`으로 실제 호출합니다.** 엔드포인트의 호스트로 프로바이더를 구분합니다.

| 프로바이더 | 엔드포인트 | 기본 모델 | 무료 티어 |
| --- | --- | --- | --- |
| Anthropic (Claude) | `https://api.anthropic.com/v1/messages` | `claude-sonnet-4-20250514` | — |
| Google Gemini | `https://generativelanguage.googleapis.com/v1beta` | `gemini-2.5-flash` | 지원 |
| Groq | `https://api.groq.com/openai/v1/chat/completions` | `openai/gpt-oss-120b` | 지원 |
| OpenRouter | `https://openrouter.ai/api/v1/chat/completions` | `openrouter/free` | `:free` 모델 |
| OpenAI | `https://api.openai.com/v1/chat/completions` | `gpt-4o-mini` | — |
| xAI (Grok) | `https://api.x.ai/v1/chat/completions` | `grok-3-mini` | — |
| Z.ai (GLM Flash) | `https://api.z.ai/api/paas/v4/chat/completions` | `glm-4.7-flash` | `glm-4.7-flash`·`glm-4.5-flash`·`glm-4.6v-flash` |
| Cohere (Trial) | `https://api.cohere.com/v2/chat` | `command-a-03-2025` | Trial 키(20회/분·월 1,000회) |

호출 형식: Anthropic은 Messages API(`system` + `messages`, `anthropic-version: 2023-06-01`,
`anthropic-dangerous-direct-browser-access: true`), Gemini는 모델별 `generateContent`
(`x-goog-api-key`, `systemInstruction` + `contents`), 나머지는 OpenAI Chat Completions 호환
(`Authorization: Bearer`, OpenRouter는 `HTTP-Referer` · `X-Title: AI OFFICE`)입니다.
`max_tokens`/`maxOutputTokens`는 4096, 멤버의 **지시문(instructions)** 은 system으로 전달합니다.

### 무료 API 확장 (v1.4.0)

- **Z.ai (GLM Flash)** — OpenAI 호환이라 같은 어댑터를 씁니다. 무료는 `glm-4.7-flash`(기본)·`glm-4.5-flash`·`glm-4.6v-flash`
  3종이고, 브라우저 CORS는 HTTP/2에서 통과합니다(2026-12-14 Chromium 측정). HTTP/1.1을 강제하는 프록시·보안 프로그램에서는
  preflight가 막히므로 그때는 안내 문구와 함께 `CORS` 배지가 뜹니다.
- **Cohere (Trial)** — `POST /v2/chat`(Cohere 형식, `message.content[].text` 응답)을 이 앱이 직접 만들어 보냅니다.
  Trial 키는 카드 없이 무료입니다.
- **연결 테스트 상태 분류** — 테스트 결과를 `200 OK`, `401`(키 오류/만료), `402`(결제/크레딧 필요),
  `429`(요청 한도 초과), `CORS`(브라우저 직접 호출 불가)로 나눠 배지로 남기고, 그 배지는 `#/team` 카드와 설정 화면에 유지됩니다.
  응답 본문에 키 일부가 다시 찍혀 와도 `***`로 지운 뒤 저장합니다.
- **402 결제 함정** — Mistral 무료(Free) 모드는 API 사용량이 없어 `402`(코드 2314),
  SambaNova는 결제 수단·크레딧 전 모든 호출이 `402 PAYMENT_METHOD_REQUIRED`입니다. 오류 문구와 안내 카드에 그대로 적습니다.
- **429 자동 폴백** — 단계 실행이 무료 한도(429)로 막히면 키가 있는 다른 무료 멤버
  (Gemini → Groq → OpenRouter → Z.ai → Cohere)로 이어서 재시도합니다(설정에서 끄기 가능, 기본 켜짐).
  폴백 이력은 응답 메타·활동 로그·화면에 남기고, 모두 실패하면 각 프로바이더의 실제 오류를 모아 보여 줍니다.
- **0원 무료 AI 팀** — `#/team`의 한 버튼으로 역할별 무료 멤버 5명(기획 Gemini Flash · 개발 Groq GPT-OSS ·
  검수 OpenRouter Free · 문서 Z.ai GLM Flash · 요약 Cohere Command A)을 추가합니다. 기존 멤버는 지우지 않고,
  같은 프로바이더·같은 이름은 건너뜁니다.
- **CORS/인증 제약 안내** — NVIDIA NIM · HASA Open AI Service Hub(경북IT융합산업기술원) · Cloudflare Workers AI ·
  SambaNova는 브라우저에서 직접 못 부르므로 호출 버튼 대신 이유·모델·키 발급 링크·프록시 방법을 카드로 둡니다.
- **작업 결과 → GitHub PR 워크플로** — 작업 단계 결과의 `GitHub PR 워크플로로 보내기`를 누르면
  그 작업의 저장소·`#/github` 워크플로 탭으로 이동하고, 결과가 수정안 초안으로, 단계 제목이 브랜치·PR 문구로 프리필됩니다.

### 새 AI 멤버 추가 (프리셋 · 이름 감지)

`+ AI 멤버 추가` 모달에서 바로 추가합니다.

- **프리셋**: `Claude`(MANUAL) · **`Claude (API)`** · **`Gemini (무료 API)`** · **`Groq (무료 API)`** ·
  **`OpenRouter (무료 API)`** · **`OpenAI (API)`** · **`Grok xAI (API)`** · **`Z.ai GLM Flash (무료 API)`** ·
  **`Cohere (무료 Trial)`** ·
  `Gemini`(MANUAL) · `Grok`(MANUAL) · `Perplexity` · `Cursor` · **`까비` · `까바` · `키링` · `Muse`** · `직접 입력`.
  누르면 이름·Provider·역할·모델·지시문·색·링크가 채워지고, **API 프리셋은 `connectionType: 'API'`와
  엔드포인트까지** 채워 바로 호출할 수 있습니다.
- 다른 엔드포인트(사내 프록시 등)를 쓰려면 `연결 방식: API` + 지원 프로바이더 호스트를 넣으면 같은 버튼이 생깁니다.
  지원하지 않는 호스트는 `▶ API 실행` 대상이 아니며, 그 사실을 화면에 적습니다.
- **이름만 입력 + Enter**로도 즉시 추가됩니다(기본 역할 PLANNER).
- **바로가기 링크(webUrl)** 는 `http://` / `https://`만 저장·렌더링하며 `javascript:` 같은 값은 버립니다.
- 추가한 AI는 작업 상세의 **담당 AI**에서 바로 고를 수 있고, `커넥터 설정`에서 고치거나 `삭제`할 수 있습니다.
  삭제 시 그 AI가 맡던 단계는 다른 사용 중 멤버에게 넘어가고, 작업 기록·붙여넣은 결과는 그대로 남습니다.
- **커맨드 센터 이름 감지**: "Claude로 UX 검토하고 Gemini로 카피 다듬어줘"처럼 팀에 없는 AI 이름을 불러 지시하면
  `[PLAN TASK]`가 이름과 단계를 감지해 계획 카드에 표시하고, `[START TASK]` 때 그 AI를 `MANUAL` 멤버로 자동 등록해
  해당 단계 담당으로 배정합니다(이미 팀에 있으면 중복 추가 없이 배정만).
- `[AI 열기 ↗]` — 담당 AI의 `webUrl`을 새 탭으로 엽니다(작업 카드·대시보드·AI 팀 카드).
  `[복사 후 열기 ↗]` — 작업 카드를 클립보드에 넣고 같은 탭 동작으로 AI를 엽니다.

### 프로젝트

```js
{
  id, name, owner, repo, branch, stack, description,
  memory: { purpose, keyPaths[], rules[], doNot[], design[], current },
  docPaths: ['AI/MASTER.md', ...]
}
```

시드 프로젝트 6개(실제 저장소):

| 프로젝트 | 저장소 | 스택 | `AI/*.md` |
| --- | --- | --- | --- |
| 까비오피스 | `narcionv-dev/kkabi-office` | HTML · CSS · Vanilla JS (무빌드) | 7종 (`AI/MARK_COLLECTION.md` 포함) |
| 만화뷰어 | `narcionv-dev/comic-viewer-android` | Kotlin · Compose · Actions APK | 6종 |
| 밈 키보드 | `narcionv-dev/k-meme-android` | Kotlin · Compose · Actions APK | 6종 |
| 갤럭시 워치페이스 | `narcionv-dev/poke-watchface` | Watch Face Format v2 | 6종 |
| AI OFFICE | `narcionv-dev/ai-office` | HTML · CSS · Vanilla JS (무빌드) | 6종 |
| 단초점 렌즈 가이드 | `narcion-spec/option-pro` | 정적 웹 페이지 · GitHub Pages (까바 측 관리) | 없음 |

각 프로젝트의 메모리는 저장소의 실제 문서(`AI/MASTER.md`~`AI/CHANGELOG.md` 6종, README·코드)에서
확인한 내용으로 채웠습니다. 단초점 렌즈 가이드는 까바 측이 관리하는 저장소라 `docPaths`를 두지 않고
까비오피스 `/fx/`의 바로가기와 메모만 연결합니다.

기존 사용자가 이미 저장한 상태(`localStorage`)에도 `loadState()`의 `migrate()`가
**빠진 시드 프로젝트와 빠진 `docPaths`만** 보충합니다 — 사용자가 고친 메모·작업은 그대로 둡니다.

### 작업

```js
{
  id, title, goal, priority, type, projectId, status,
  requirements[], doNot[], acceptance[], scopeFiles[], needsMotion,
  steps: [ { index, key, name, role, optional, status, prompt, result, startedAt, completedAt } ],
  github: { stage, branch, commit, pr, history[] },
  qa: { verdict, checklist[15], issues[] }
  // v1.8.0+: phase(12상태)·phaseHistory[]·approvals[]
  // v1.11.0: review { verdict: ''|'review_passed'|'review_failed', note, checklist[5], tests[], history[], ai }
}
```

**상태 확장 (v1.11.0, 기존 `ai_office_state_v1` 호환; v1.11.1 예산 기본값 문구 정정)** — `settings.budgetWarnUsd`는 예산 경고 상한(USD)이며, `COST.budgetWarnUsd(state)` 접근자가 **미설정·숫자가 아니거나 음수면 기본 1 USD**를 반환하고 **0이면 경고를 끕니다**. `migrate()`는 기존 저장 상태의 `settings`에 이 키가 없으면 `defaultState()`의 기본값 1 USD를 채우고, 이미 정한 값(예: `0` = 끔)은 그대로 보존합니다. `state.cost.records[]`는 API 실행·AI 검수·코드 수정 요청의 실제 usage 토큰 기반 누적 **예상** 비용(키 없음)이고, `migrate()`는 빈 `review`·`cost.records`도 채우며 기존 작업·메모는 보존합니다.

## 5. 워크플로

```
1 요구사항 분석(ChatGPT) → 2 UX 분석(ChatGPT) → 3 디자인(Muse) → 4 개발(Pickle 1)
→ 5 QA(Pickle 2) → 6 모션/영상(Kling, 선택·건너뛰기) → 7 GitHub 저장
→ 8 테스트(Pickle 2) → 9 최종 검수(ChatGPT) → 완료
```

단계 상태 7가지:

`WAITING` · `READY` · `WORKING` · `WAITING FOR INPUT` · `COMPLETED` · `FAILED` · `SKIPPED`

- `COPY PROMPT` — 해당 단계의 AI Task Card 전체를 클립보드로 복사하고 단계를 `WORKING`으로
- `PASTE RESULT` — 붙여넣은 결과를 저장하고 `COMPLETED`, 다음 단계 `READY`, 알림 생성
- `▶ API 실행` — 담당 AI가 API 커넥터(Anthropic · Gemini · Groq · OpenRouter · OpenAI · xAI · Z.ai · Cohere)일 때만 표시.
  Task Card 전체를 실제 API로 보내고 `WORKING` 표시 → 응답을 그 단계 `result`에 자동 기록, `COMPLETED`,
  다음 단계 `READY`, 활동 로그·알림 생성. 응답 메타(프로바이더·모델·지연·토큰)를 카드 아래에 남깁니다.
  - 키가 없으면 프로바이더별 발급 안내 모달(예: Gemini는 aistudio.google.com/apikey)과 토스트를 띄우고 호출하지 않습니다.
  - 실패하면 그 프로바이더의 실제 오류(401/400 인증, 402 결제, 429 한도, 네트워크/CORS 등)를 배지와 함께 카드에 표시하고
    결과를 쓰지 않으며 단계는 `WORKING`으로 남겨 같은 버튼으로 재시도합니다.
  - **429(무료 한도)면 자동 폴백** — 키가 있는 다른 무료 멤버로 이어서 실행하고, 폴백 이력을 카드에 남깁니다.
  - 이미 결과가 있는 단계에서 다시 실행하면 덮어쓰기 확인을 먼저 묻습니다.
  - 결과 카드의 **`GitHub PR 워크플로로 보내기`** 로 `#/github` 워크플로에 초안을 넘깁니다.
- 모션이 필요 없는 작업(`needsMotion=false`)은 6단계를 자동으로 `SKIPPED` 처리
- 마지막 단계가 끝나면 작업 `DONE`

### AI Task Card

각 단계 카드에 들어가는 항목:

```
ROLE / TASK ID / PROJECT / PRIORITY
1. GOAL
2. PROJECT MEMORY   (목적·현재 상태·핵심 경로·규칙·디자인 톤)
3. REQUIREMENTS
4. DO NOT
5. SCOPE FILES
6. PREVIOUS AI RESULT  ← 이전 단계 결과가 자동 주입됨
7. 이번 단계에서 할 일
8. EXPECTED OUTPUT
9. ACCEPTANCE CRITERIA
10. OUTPUT FORMAT (요약 / 작업 내용 / 검증 / NEXT HANDOFF)
```

### QA

15항목: 기존 기능 · 새로운 기능 · 모바일 UI · PC UI · 반응형 · 버튼 · 입력 · 링크 ·
이미지 · 애니메이션 · 콘솔 오류 · 성능 · 접근성 · 기존 URL · 기존 데이터.
항목별 `PASS / FAIL / WARNING / N/A` + 메모, 종합 판정 `PASS / FAIL / WARNING`.

**모바일 페르소나 4종**: `큰 글자 200%` · `360px 작은 화면` · `다크모드` · `첫 방문 초보 사용자`.
항목마다 확인 방법을 함께 보여 주고, 체크리스트와 같은 판정·메모를 작업에 저장합니다.

이슈 로거는 `Problem · Severity · File · Description · 재현 경로(Steps to Reproduce) · Suggested Fix`를 남기고,
선택한 이슈로 **수정 작업**(`ChatGPT 분석 → Pickle 1 수정 → QA 재검증 → 최종 검수`)을 만듭니다.
재현 경로와 테스트 기준(수용 기준)은 수정 작업의 goal·requirements·단계 focus·카드의 `FIX ISSUES` 섹션까지 그대로 넘어갑니다.
검수에서 확인한 규칙·교정 사항은 **[프로젝트 메모리로 승격]** 으로 `rules` / `doNot`에 1클릭 저장됩니다(중복은 추가하지 않음).

### 병렬 모드 · 토론 모드

작업 상세의 각 단계 아래에서 같은 작업 카드를 **키가 있는 API 멤버 여러 명에게 동시에** 보냅니다.

- **병렬 모드** — 1차 답변을 열로 나란히 비교하고, 마음에 드는 답변을 1클릭으로 단계 결과로 채택
- **토론 모드** — 라운드 1 1차 답변(동시) → 라운드 2 상호 비평(동시) → 라운드 3 최종 합의안 1개
- 실패한 호출은 그 프로바이더의 실제 오류만 그 자리에 남고, 다른 답변으로 대신 채우지 않습니다.
- 키가 없거나 오프라인일 때는 **모의 미리보기(데모)** 로 흐름만 볼 수 있습니다.
  `[모의 응답 · 실제 API 호출 아님]` 로 표시되고 **단계 결과로는 저장되지 않습니다**.

### 비교(Compare) 모드 (v1.7.0)

작업 상세의 **비교(Compare) 모드** 패널에서 키가 있는 API 멤버 **2~4명**을 골라 같은 작업 카드를 `Promise.allSettled`로 동시에 보냅니다.

- 열마다 지연·글자수·토큰·HTTP 상태를 함께 보여 주고, 아래에 **응답 수 / 가장 빠름 / 가장 긴 답변 / 채택 여부**를 요약합니다.
- 한 멤버가 500·타임아웃으로 실패해도 다른 응답은 그대로 남고, 실패한 칸에는 그 **실제 오류**만 들어갑니다.
- **[이 답변 채택]** 은 `applyCompareResult()`로 단계 결과에 바로 반영하고 `step.compare.applied`(멤버·시각·Idempotency-Key)를 남깁니다.
- 5번째 선택은 막고, 1명만 고르면 실행 버튼이 잠깁니다.

### 로컬 AI 브리지 프리셋 (v1.7.0)

`#/team`의 **로컬 AI 브리지** 카드는 다른 Pickle 비서가 자기 PC에서 띄워 둔 OpenAI 호환 서버를 멤버로 붙입니다.

| 프리셋 | Endpoint | 인증 |
| --- | --- | --- |
| Picklimation | `http://127.0.0.1:8085/v1/chat/completions` | `Authorization: Bearer <owner.key 값>` |
| Modutomation | `http://127.0.0.1:8790/v1/chat/completions` | `Authorization: Bearer <owner.key 값>` |
| 커스텀 | 사용자가 넣은 `http://127.0.0.1:PORT/...` | 브리지가 요구하면 같은 방식 |

- 키(예: `owner.key`)는 설정 → 멤버 API 키에 넣고 **sessionStorage에만** 저장합니다.
- **모델 ID는 비워 둡니다** — 브리지마다 다르고 이 앱이 알 수 없어서, 비어 있으면 `NO_MODEL`로 거절하고 추측한 모델명을 보내지 않습니다.
- HTTPS(배포 주소) 페이지에서는 브라우저가 `127.0.0.1` 호출을 막을 수 있습니다(혼합 콘텐츠·Private Network Access).
  화면이 ① 이 앱을 로컬 실행(`python3 -m http.server 8080`) ② 브리지를 HTTPS 터널(Cloudflare Tunnel·ngrok)로 노출 ③ 브리지 측 CORS·PNA 응답 헤더 설정을 안내하며,
  우회하지 않고 막히면 실제 네트워크 오류로 보여 줍니다.

### Idempotency-Key · 전송 확인 필요 (uncertain, v1.7.0)

- 실행 요청마다 `aioffice-<scope>-<uuid>` 키를 만들고 `step.idem`에 남깁니다(API 실행·재시도·병렬·토론·비교·재실행).
- 전송 중에는 버튼이 잠기고 상태 검사로 한 번 더 막아 **같은 카드를 두 번 보내지 않습니다**.
- 타임아웃·네트워크 끊김(`TIMEOUT`·`NETWORK`·`RELAY_NETWORK`)은 실패가 아니라 **전송 확인 필요(UNCERTAIN)** 로 보류합니다 —
  결과를 쓰지 않고 자동 재전송도 하지 않으며, 확인 순서 4단계와 `[같은 키로 재시도]`·`[결과 붙여넣기]`·`[전송 안 됨으로 표시]`를 제공합니다.
- 헤더는 CORS 허용 목록을 깨뜨리지 않도록 **릴레이·로컬 브리지에만** 보내고(설정에서 직접 호출까지 확장 가능), 키 자체는 모든 실행에 기록합니다.
- 새로고침으로 끊긴 전송 중 상태는 90초 뒤 stale로 읽어 `[전송 확인 필요로 표시]`를 보여 줍니다.

### Task 12상태 · 파일 락 · 승인 이력 · 작업 로그 (v1.8.0)

**12상태 머신 (`task.phase`)** — 기존 `TASK_STATUS` 5종(`PLANNED/RUNNING/BLOCKED/DONE/CANCELLED`)은 그대로 두고,
진행 단계를 12종으로 따로 표현합니다: `REQUESTED 요청 접수 → MEETING 회의·분석 → ASSIGNED 담당 배정 → IN_PROGRESS 작업 중 →
DIFF_READY Diff 준비 → REVIEWING 검수 중 → NEEDS_FIX 수정 필요 → WAITING_APPROVAL 승인 대기 → APPROVED 승인 완료 →
PR_OPEN PR 생성 → MERGED Merge 완료 → DONE 완료`.

- phase는 단계·QA·승인·GitHub 기록에서 **계산(derive)** 되고, 단계 완료·실패·건너뜀, 승인 결정, GitHub 단계, QA 판정 뒤에 자동으로 다시 맞춰집니다.
- 작업 상세에서 직접 바꿀 수 있지만 **허용된 전이만** 적용되고(나머지는 선택 불가·거부), 모든 전이는 `phaseHistory`와 활동 로그에 남습니다.
- phase가 없던 기존 저장 상태는 `migrate()`가 추론해 채우고, 단계 결과·메모·승인 같은 기존 데이터는 그대로 둡니다.

**로컬 파일 락 (`js/locks.js`)** — `state.locks[projectId][path]`에 `{ taskId, memberId, stepIndex, status:'LOCK', at, expiresAt }`을 둡니다.

- 단계가 **작업 중(WORKING)** 이 되면 `scopeFiles`에 락을 걸고, 단계가 완료·실패·건너뜀이거나 작업을 삭제하면 풀립니다. TTL은 기본 2시간(30분~8시간 선택).
- 다른 작업이 쥔 파일은 **빼앗지 않습니다** — 작업 착수 시 `🔒 락 충돌` 배지·경고·알림만 남기고, GitHub 워크플로에서 그 파일은 **읽기 전용(의견만)** + 커밋 비활성이 됩니다.
  넘기려면 `[락 강제 해제하고 편집]`/`[강제로 가져오기]`를 눌러야 하고, 그 결정도 활동 로그에 남습니다.
- **localStorage 기반 단일 브라우저 락**입니다 — 이 브라우저의 탭끼리만 유효하고 다른 기기·팀원과는 공유되지 않습니다(화면에 명시).

**승인 레코드 (`task.approvals[]`)** — 커밋·PR·대규모 변경(200줄 이상/삭제 50줄 이상)·작업 삭제·단계 건너뛰기 확인 모달이
`{ kind, status, summary, target, requestedBy, requestedAt, decidedBy, decidedAt }`를 남깁니다.

- 모달을 열면 `PENDING` + phase `WAITING_APPROVAL`, **[확인]**은 `APPROVED`(커밋·PR이 끝나면 `PR_OPEN`으로), **[취소]·Esc**는 `REJECTED`로 기록되고 phase가 실제 기록으로 돌아갑니다.
- 작업 상세의 **승인 이력** 카드에서 종류·결정·대상·결정자를 확인합니다. 승인은 결정을 남기는 기능이며 실행을 되돌리지 않고, 자동 merge는 하지 않습니다.

**작업 로그 Markdown 내보내기** — 작업 상세 `[Markdown 파일 저장]`(예: `TASK-20261210-001-log.md`) 또는 `[클립보드로 복사]`.
요약(상태·phase·진행·브랜치/커밋/PR·QA) · 목표 · 요구사항 · 수용 기준 · 단계 표 · phase 이력 · 승인 이력 · 파일 락 · 활동 타임라인 · QA 이슈가 한 파일에 들어가고, 어디에도 자동 업로드하지 않습니다.

### 단계별 피드백 재실행

각 단계 결과 아래 `한 줄 수정 지시 → 재실행`. 이전 단계 결과 · 이 단계의 직전 결과 · 지시를 프롬프트에 넣어 다시 실행합니다.
API 키가 있으면 즉시 재호출(429 자동 폴백 유지), 없으면 수정 카드를 복사해 붙여넣고 결과를 회수합니다.
재실행은 **다음 단계 순서를 건드리지 않고** 이 단계 결과만 갱신하며, 횟수·지시·경로(API/수동)를 기록합니다.

### 팀 키 번들 (PIN 암호화) · 오늘의 무료 API 상태판

`#/settings`의 **팀 키 번들** 카드는 이 탭 sessionStorage에 있는 API 키를 4자리 이상 PIN으로 암호화해
`AIOFFICE-KEY:1:…` **1줄 문자열**로 내보냅니다(WebCrypto AES-GCM 256 + PBKDF2-SHA256 210,000회).
다른 기기·팀원은 그 1줄과 PIN으로 불러오고, 복호화된 키는 **sessionStorage에만** 저장됩니다
(localStorage·백업 JSON에는 어떤 경우에도 키가 들어가지 않습니다). PIN이 틀리거나 문자열이 깨지면
아무 키도 저장하지 않고 이유를 보여 줍니다. **[전체 키 초기화]** 는 이 탭의 키 슬롯을 모두 지웁니다.

`#/dashboard` 첫 화면에는 무료 프로바이더(Gemini·Groq·OpenRouter·Z.ai·Cohere)별 현재 상태가 한눈에 보입니다.

- **연결됨** — 키가 있고 마지막 연결 확인이 200 OK
- **429 제한** — 마지막 연결 확인이 무료 한도 초과(429). 다른 무료 키로 자동 폴백됩니다
- **폴백 가능** — 이 프로바이더 키는 없지만 다른 무료 키로 이어서 실행됩니다
- 상태판의 **[팀 키 번들 불러오기]** 는 1줄 + PIN 입력 모달을 바로 엽니다.

### 무료 릴레이 (Cloudflare Workers, 선택)

브라우저 직접 호출이 CORS·방화벽으로 막히는 환경을 위해, 직접 배포한 Cloudflare Worker를 경유할 수 있습니다.
`#/settings`·`#/team`의 **무료 릴레이** 카드에서 `worker.js` 템플릿을 보고 복사한 뒤 Cloudflare에 배포하고,
Worker 주소와 팀 패스코드(`TEAM_PASSCODE` Secret)를 넣으면 그때부터 호출이 Worker를 거쳐 나갑니다.
주소·패스코드는 sessionStorage에만 저장되고, **비워 두면 기존처럼 프로바이더로 직접 호출**합니다.
Worker는 허용 목록(지원 8종 + NVIDIA NIM·HASA·Cloudflare Workers AI·SambaNova)의 호스트로만 전달하며,
CORS로 막혀 있던 무료 API도 이때는 AI 팀에 멤버로 추가해 실행할 수 있습니다(릴레이가 없으면 호출 버튼을 만들지 않고 이유를 안내).

### 노션 토론방 양식 복사 · AI 회의실 (`#/meeting`, v1.9.0)

`#/tasks` 단계 결과와 토론 합의안 아래의 **[까바] 노션 양식 복사** 버튼은
`[이름]` 머리말 + 작업 ID·단계·프로젝트 머리말 + 본문 + 구분선으로 된 노션 마크다운을 클립보드에 넣습니다.
작성자명은 `#/settings`에서 바꿀 수 있습니다(`[이름]` 머리말 기본값 `까바`).

`#/meeting` **AI 회의실**은 프로젝트/Task를 골라 Notion 공용 회의실(`🗣️ AI 공용 회의실` → `💬 AI 토론방`)에 붙일 **안건 초안**을 만듭니다.
- 항목 11개: 안건명·상태(Phase 3 `task.phase`)·참여 AI·담당 AI·검수 AI·우선순위·한줄 결론·관련 Task·관련 GitHub·변경 파일·테스트 결과
- `[까바]` 작성자 머리말 + 각 AI 발언 `[멤버이름]` 머리말, Phase 3 `approvalHistory()`의 승인 이력·phase 이력 포함
- **[클립보드로 복사]** · **Markdown .md 저장**(`AGENDA-TASK-….md`) — 1단계는 정적 구조로 **수동 복사 / 2단계 API 연동 예정**(Notion API·토큰 입력 없음, 자동 업로드 없음)
- 워크플로 카드 `OUTPUT FORMAT`·결과 표시에도 `[멤버이름]` 머리말 규칙을 일관되게 적용(기존 1)~4) 카드 형식 유지)

**AI 상태 6종 (v1.9.0, v1.10.0 보정)** — `ONLINE / WORKING / WAITING / REVIEWING / ERROR / OFFLINE`을 저장하지 않고 `memberStatus(state, member)`가 렌더 시 파생합니다.
연결 상태(`apiStatus`·`apiCheck` 401/402/429), 진행 중인 Task/Step(WORKING·READY·입력 대기·검수 단계), API 오류/실패에서 계산하며 팀 카드와 대시보드에 표시합니다.
**v1.10.0** — 여러 Task에 단계가 걸려 있을 때 `FAILED`/`apiError` 단계를 `WORKING`보다 먼저 보아 오류 상태를 놓치지 않습니다.

### 검수·테스트 실행기 (v1.11.0 · Phase 9 · `js/review.js`)

- **검수 체크리스트 5종** — 기능 · 보안 · 테스트 · 회귀 · scopeFiles 준수. 각 항목을 PASS / FAIL / 미확인(PENDING)으로 기록하고, **검수 메모**와 함께 **`review_passed` / `review_failed`** 판정을 `task.review`에 남깁니다(이력·활동 로그 `REVIEW_PASSED`/`REVIEW_FAILED`).
- **테스트 실행 명령·결과 스냅샷** — 명령(`예: python3 tests/verify.py`)·결과 텍스트·PASS/FAIL/미확인을 `task.review.tests[]`에 첨부합니다(최대 30개, 삭제 가능, 활동 `REVIEW_TEST_ADDED`).
- **`review_failed` → 재수정 루프** — 판정이 실패하면 phase를 **`NEEDS_FIX`(수정 필요)** 로 되돌리고 알림을 남깁니다. **[↺ 재수정 루프 시작]** (`review-rework`)은 phase를 **`IN_PROGRESS`** 로 복귀시키고 개발(`build`) 단계를 다시 `READY`로 열어(이전 결과 보존) 같은 흐름에서 재작업합니다.
- **AI 자동 검수** — `canReview` 권한과 담당 프로젝트(`assignedProjectIds`) 가드를 통과한 API 멤버만 호출합니다(`llm.js` `callReviewRequest`, `Idempotency-Key aioffice-review-…`). 프롬프트에는 Task 요구사항·수용 기준·scopeFiles 판정·현재 체크리스트·테스트 스냅샷·개발/QA 단계 결과와(워크플로에서 요청하면) 현재 파일 Diff가 들어가고, **`[검수 결과]` 템플릿**으로 `[판정] review_passed|review_failed` · 1)~5) PASS/FAIL · `[요약]`을 받아 `parseReviewResult()`로 5항목과 판정에 자동 적용합니다.
- **정직한 실패** — 키가 없으면 `NO_KEY`, 권한이 없으면 `NO_REVIEW_PERMISSION`/`PROJECT_NOT_ASSIGNED`, 401 등은 실제 오류를 카드에 표시하고 **가짜 판정을 만들지 않습니다**(활동 `REVIEW_BLOCKED`/`REVIEW_ERROR`). 템플릿이 아닌 응답은 판정을 적용하지 않고 원문만 보여 줍니다.
- **화면** — 작업 상세 `#review-card`, GitHub 워크플로 `#wf-review-card`(현재 파일·Diff 문맥 포함). 두 곳 모두 같은 `task.review`를 기록합니다.

### 예상 비용 · 예산 상한 (v1.11.0 · Phase 10 · `js/cost.js`)

- **실행 전 예상 비용 미리보기** — API 단계 카드의 `[data-cost-preview]`, 검수 카드의 `예상 비용` 줄이 프롬프트 글자수÷4로 입력 토큰을, 입력의 약 40%(최소 256, 최대 `max_tokens`)로 출력 토큰을 어림해 예상 비용을 보여 줍니다. **모든 숫자는 로컬 추정치**이며 실제 청구·한도는 각 프로바이더 콘솔이 기준입니다.
- **요금제 구분** — `무료 티어`(Gemini Flash·Groq·OpenRouter `:free`·Z.ai Flash·Cohere Trial) · `구독/수동`(MANUAL AI) · `API 키(유료)`(단가표에 있는 모델: Claude Sonnet 4, GPT-4o mini/4o/4.1 mini, Grok 3 mini/3, Gemini 2.5 Pro 근사 단가) · `로컬 브리지`(비용 $0) · `단가 미등록`(확인 필요).
- **Task/세션 누적 예상 비용** — API 실행(실제 `usage` 토큰)·AI 검수·코드 수정 요청이 성공할 때마다 `state.cost.records[]`에 기록하고, 작업 상세 `#cost-card`가 **이 작업 누적 · 세션(이 탭을 연 뒤) 누적 · 전체 기록**과 종류별 내역을 보여 줍니다. `#/settings`의 **예상 비용 · 예산 상한** 카드에도 세션/전체 누적이 보입니다.
- **예산 상한(경고 임계값)** — `settings.budgetWarnUsd`(미설정 시 `budgetWarnUsd()` 접근자가 기본 1 USD 반환, `#/settings` `#budget-warn-usd`에서 변경, `0`이면 경고 끔). 세션 누적 + 이번 실행 예상 비용이 임계값 이상이면 **API 실행**·**AI 검수 요청**·**워크플로 AI 코드 수정 요청**(오케스트레이터의 원클릭 검수 `orch-review` 포함) 전에 **확인 모달**(승인 종류 `COST_INCREASE`, `approvalConfirm()` — 취소하면 거절 기록·LLM 호출 0건, 확인 후에만 호출)이 열립니다(v1.11.1). 무료 티어·로컬 브리지는 $0이라 바로 실행됩니다.

### 통합 오케스트레이션 파이프라인 (v1.11.0 · Phase 11 · `js/orchestrator.js`)

- **9단계 진행 상태** — `기획 → 분배 → 파일 락 → 코드 수정 요청 → Diff → 검수 → 승인 대기 → 커밋·PR → 완료`. `orchestrationState({task, state, wf, opts})`가 각 단계를 `done / current / pending / blocked / skipped`로 계산해 **진행률·상태바**(`#orch-card [data-orch-progress]`, 워크플로 `#wf-orch-card`)로 보여 줍니다.
- **다음 권장 액션** — 상황에 따라 ① 작업 시작 ② API 단계 원클릭 실행(`api-run`, 키 있는 API 멤버만) ③ MANUAL 단계 카드 복사/결과 붙여넣기 ④ 검수 실행(`orch-review`) ⑤ `review_failed`면 재수정 루프 ⑥ 검수 통과 후 워크플로 열기/커밋 확인 모달 ⑦ PR 생성 후 "GitHub에서 수동 병합(자동 merge 없음)".
- **원클릭 실행 (`orch-run`)** — API 멤버 단계만 실제 호출하고(예산 상한 확인 모달 유지), **커밋·PR·Merge는 언제나 `approvalConfirm()` 확인 모달을 거칩니다**. 자동 merge는 없습니다(`canMerge` 항상 false).
- **통합 위치** — 작업 상세 `#orch-card`(9단계 칩 + 단계별 상세), GitHub 워크플로 `#wf-orch-card`(연결 Task의 같은 상태바·다음 권장 액션).

### GitHub 워크플로 트래커

`TASK 생성 → GitHub Issue → Feature Branch → AI 작업 → Commit → Pull Request →
Automated Test → QA → Merge → Release` 10단계를 작업별로 기록합니다.
**기록용 트래커**입니다 — 실제 이슈·PR·머지는 GitHub에서 일어난 일을 적는 것이고,
AI OFFICE가 대신 만들어 주지 않습니다.

## 6. GitHub 연동

- 공개 저장소 읽기: 토큰 없이 동작 (시간당 60회 제한)
- 비공개/쓰기: 설정에서 PAT 입력 → `sessionStorage`에만 저장, 탭 닫으면 삭제
- 읽는 것: 저장소 정보, 브랜치, 커밋, 이슈, PR, 릴리스, Actions 실행, 임의 폴더(루트 포함)
- 문서: `AI/MASTER.md · CURRENT_TASK.md · DESIGN.md · UX.md · TECHNICAL.md · CHANGELOG.md`
  - GitHub에서 실제 내용을 읽어 편집, 로컬 저장, `.md` 다운로드, 클립보드 복사
  - "GitHub에 반영"은 PAT가 있을 때만, 확인 모달을 거쳐 실제 커밋을 만듭니다

### 파일 확인 → 수정안 → diff → 커밋·PR (`#/github` → `워크플로 (PR)` 탭)

1. **파일 확인** — 저장소 루트부터 폴더를 클릭해 들어가며 파일을 고릅니다(브레드크럼·`..` 상위 이동·
   파일 크기·디렉터리 우선/이름순 정렬). 브랜치 셀렉터로 기본 브랜치가 아닌 브랜치도 볼 수 있습니다.
2. **수정안 작성** — 불러온 원본을 에디터에서 직접 고치거나, `클립보드에서 붙여넣기`·
   `결과 삽입`(저장된 AI 단계 결과)으로 수정본을 넣습니다. `원본 복원`으로 언제든 되돌립니다.
3. **Diff 미리보기** — 순수 JS LCS diff(`js/diff.js`)로 `+N / -M`과 색상 구분된 unified diff를
   즉시 보여줍니다(변경 없음 안내 포함, `diff 복사`로 전체 텍스트 복사).
4. **커밋 & PR** — 새 브랜치 이름(자동 제안 `feature/update-...`)·커밋 메시지·PR 제목/본문을 넣고
   **새 브랜치 커밋 + PR 생성** 또는 **기존 브랜치에 커밋**을 실행합니다. 성공하면 커밋·PR 링크가 바로 뜹니다.

- 실제 `api.github.com` REST v3만 사용합니다: `GET /git/ref/heads/{base}` → `POST /git/refs` →
  `PUT /contents/{path}`(branch 지정) → `POST /pulls`.
- 기본 브랜치(`main`)에는 직접 커밋하지 않습니다. 새 브랜치 + PR만 열 수 있고, 이미 있는 브랜치 이름이면
  실행 전에 안내합니다. **PR은 생성까지만 하고 자동 merge하지 않습니다**(검수 후 GitHub에서 병합).
  PAT가 없으면 4단계에 안내와 `#/settings` 링크를 표시하고 버튼을 비활성화합니다.
- **시크릿 차단**: 수정본/diff에 `ghp_`, `github_pat_`, `gho_` 계열, `sk-`, `AIza`, `xai-`, `gsk_` 같은
  토큰·API 키 패턴이 새로 들어가면 경고 배너를 띄우고 커밋·PR 요청을 보내지 않습니다(`js/github.js`의 `scanSecrets`).
- 커밋 직전 대상 브랜치에서 파일 `sha`를 다시 읽어, 다른 사람의 커밋과 충돌하지 않게 합니다.
- **작업에서 바로 오기**: `#/tasks` 단계 결과의 `GitHub PR 워크플로로 보내기`를 누르면 그 작업의 저장소와
  워크플로 탭으로 이동하며, 결과가 수정안 초안(`pendingDraft`)으로, 단계 이름이 브랜치·커밋 메시지·PR 제목/본문으로
  프리필됩니다. 파일을 고르는 순간 초안이 에디터에 들어가고 diff가 바로 계산됩니다(2단계를 건너뛰지 않음).

### 이 파일 AI에게 수정 요청 · `[코드 작업 결과]` · scopeFiles 밖 경고 (v1.10.0 · Phase 6)

1. **「🤖 이 파일 AI에게 수정 요청」** — 워크플로 수정안 카드와 AI 카드에서 누르면 **현재 파일 원문 + 프로젝트 기억(`AI/MASTER.md` 등 `AI/*.md` 캐시) + 연결된 Task 요구사항·수용 기준·scopeFiles + `LOCKED FILES`(단일 브라우저 락)** 를 자동으로 묶어 API 멤버에게 보냅니다. 연결 Task는 `GitHub PR 워크플로로 보내기`로 이어지거나 AI 카드의 연결 Task 선택으로 바꿉니다.
2. **`[코드 작업 결과]` 표준 템플릿** — AI 응답을 **1) 요약 · 2) 수정 파일 · 3) 변경 이유 · 4) 전체 수정 코드 또는 패치 · 5) 테스트/검증 포인트** 로 구조화해 보여줍니다(템플릿과 다르면 정직하게 "템플릿 외 응답"으로 원문 표시).
3. **Diff 자동 채움** — 반환된 **전체 수정 코드**는 수정안 에디터와 기존 LCS Diff(`js/diff.js`)에 바로 채워 비교합니다. **통합 diff 패치**는 자동으로 덮어쓰지 않고 패치로 표시·복사만 합니다.
4. **`scopeFiles 외 파일` 경고 배지** — 연결된 Task의 `scopeFiles`에 없는 파일을 편집·요청·커밋할 때 편집기·커밋 카드·AI 카드에 경고 배지를 띄웁니다. **차단하지 않고**, 커밋·PR 확인 모달에서 한 번 더 확인합니다.
5. **권한·담당 프로젝트 가드** — 수정 요청은 `canRead`·`canWrite`와 `memberAssignedToProject()`, 커밋 요청은 `canCommit`, 검수 안내는 `canReview`를 확인합니다. `canMerge`는 항상 false이며 **수정안 적용·커밋·PR은 기존 `approvalConfirm()` 확인 모달을 반드시 거칩니다(자동 커밋·자동 merge 없음)**.
6. **PR #8 메모 반영** — 병렬·비교 결과 패널은 응답 첫 줄에 이미 `[이름]` 머리말이 있으면 `.speaker-prefix`를 중복 표시하지 않고, `detectAiMentions()`는 `kkabi`(까비 영문 별칭)와 프로젝트 이름 마스킹(`kkabi-office`·`까비오피스`)을 구분합니다.

### 워크플로 통합 오케스트레이션·검수 카드 (v1.11.0)

- 연결된 Task가 있으면 워크플로 상단 `#wf-orch-card`에 그 작업의 **9단계 진행 상태바와 다음 권장 액션(원클릭)** 이 보입니다. 연결 Task가 없으면 안내만 표시합니다.
- 수정안 아래 `#wf-review-card`는 같은 `task.review`의 **검수 체크리스트·판정·테스트 스냅샷·AI 검수**를 워크플로에서 바로 기록하게 합니다. AI 검수 프롬프트에는 **현재 파일의 원문·수정안 Diff**가 함께 들어갑니다. `#wf-orch-card`의 원클릭 검수(`orch-run` → `orch-review`)도 현재 워크플로 파일·Diff 문맥(`wf`)을 그대로 넘깁니다(v1.11.1).
- 커밋·PR 버튼과 확인 모달의 경계는 v1.10.0과 같습니다 — 자동 커밋·자동 merge 없음.

## 7. 보안 원칙

1. 코드·로그·백업 JSON에 API 키/토큰을 넣지 않습니다. 백업에는 상태만 들어갑니다.
2. 키는 `sessionStorage`(탭 단위)에만. `localStorage`에 저장하지 않습니다.
3. MANUAL 멤버는 API를 호출하지 않습니다. 연결된 것처럼 표시하지 않습니다.
4. GitHub 통신은 실제 `api.github.com`만 사용하며, 실패하면 오류와 힌트를 그대로 보여줍니다.
5. 확인되지 않은 수치·제품명을 만들어 넣지 않습니다(작업 계획의 DO NOT에도 포함).

## 8. 1차 MVP 범위 / Phase 2

**구현됨 (MVP)**

- 10개 화면(대시보드·커맨드 센터·프로젝트·작업·AI 팀·QA·GitHub·활동·알림·설정) + 작업 상세, 라우팅, 라이트/다크, 모바일 드로어
- **AI 멤버 추가/편집/삭제**: 원클릭 프리셋, 이름만 입력, 이니셜·색 자동 제안, webUrl 검증, 담당 AI 변경
- **커맨드 센터 AI 이름 감지**: 불린 AI를 찾아 MANUAL 멤버로 등록하고 단계에 배정
- 자연어 계획 생성(프로젝트·의도·우선순위·요구사항·범위 파일·9단계)
- 파이프라인 상태 머신, 카드 복사/결과 회수/이전 결과 주입/건너뛰기/실패 처리
- QA 15항목 + 판정 + 이슈 + 수정 작업 루프
- 실제 GitHub 읽기(개요·브랜치·커밋·이슈·PR·릴리스·Actions·AI 문서) 및 문서 편집
- **GitHub 쓰기 워크플로**: 파일 탐색(루트/하위 폴더) → 수정안(에디터·클립보드·AI 결과) → LCS diff →
  새 브랜치 생성 → 브랜치 커밋 → PR 생성, 기존 브랜치 커밋, 기본 브랜치 직접 커밋 차단
- localStorage 영속화, JSON 백업/복원/초기화, 활동 로그·알림

**Phase 2 (미구현, 의도적으로 남김)**

- 스트리밍 응답 수신(현재는 완성된 응답을 한 번에 받아 기록), MCP 자동 실행
- GitHub 쓰기 자동화의 나머지: 이슈 생성 UI 연동, Actions 로그 수집, PR 병합/리뷰 자동화
- 서버 측 저장/동기화(여러 기기), 사용자 계정
- 카드 템플릿 편집기, 단계 순서 커스터마이즈, 역할별 프롬프트 라이브러리
- QA 자동 측정(헤드리스 브라우저로 넘침·콘솔 오류 자동 채점)

## 9. 검증

```bash
python3 tests/verify.py      # 로컬 서버 기동 → 1440×900 / 390×844 헤드리스 검증 → 서버 종료
```

검증 항목(336개, GitHub 실데이터 경로 포함 — 비인증 한도 시 AI/ 문서 검사 SKIP): JS 모듈 로드(16개), 콘솔/페이지 오류 0건, 두 뷰포트(1440×900·390×844, 신규 UI는 360×640 추가) 가로 넘침 0px,
**v1.11.1(PR #10 비차단 메모 3건): AI 검수 예산 상한 초과 확인 모달(`COST_INCREASE` PENDING → 취소 REJECTED·호출 0건 → 확인 APPROVED 후에만 호출·비용 기록 source review) · 워크플로 AI 코드 수정 요청 예산 모달(취소 REJECTED·호출 0건 → 확인 후에만 호출·CODE_EDIT_DONE·source codeedit) · 워크플로 `#wf-orch-card` 원클릭 `orch-run` → `orch-review`가 현재 파일 js/app.js Diff(+line4=44) 문맥을 포함해 review_passed 적용 · README 예산 기본값 문구 정정 · 1440·390 넘침 0px · 검수 보강(까비) 4개: 워크플로 원클릭 검수 예산 모달 확인 후에도 wf Diff 문맥 유지 · 예산 상한 0(끔)이면 모달 없이 바로 호출 · 승인 시점에 대상 파일이 바뀌면 호출 0건 · 캐시 버전 `1.11.1` 일괄(336/336 ALL PASS)**,
**v1.11.0(Phase 9·10·11 + PR #9 메모 2건): PR #9 메모 ① hasSpeakerHead(`[까바]`↔`까바 (@kkaba1)`, `[단계 · 까바]`, `[까바 · 모델]`) · 메모 ② parseCodeWorkResult().structured(일반 번호 목록 false, `[코드 작업 결과]`/핵심 섹션 라벨 true), Phase 9 review 체크리스트 5종·테스트 스냅샷·`review_passed`/`review_failed`·`NEEDS_FIX` 전이·재수정 루프(`IN_PROGRESS`·개발 단계 READY)·[검수 결과] 파서·reviewGuard(canReview·담당 프로젝트·canMerge false) · 모킹된 AI 검수(프롬프트 체크리스트·Task·scopeFiles·스냅샷·템플릿, 5항목 PASS 적용, review_failed 전이, 가드·키 없음·401 실제 오류·호출 0건) · Phase 10 비용(유료/무료/구독/로컬/미등록 구분·예상 토큰·단가 근사·누적 집계·예산 상한 검사) · 실행 전 예상 비용 미리보기 · 예산 초과 확인 모달(`COST_INCREASE` PENDING→취소 REJECTED→확인 APPROVED 후에만 호출) · 설정 예산 저장 · Phase 11 orchestrationState 9단계·다음 권장 액션(시작/API/검수/재수정/워크플로/커밋/수동 merge) · 작업 상세 `#orch-card`·`#review-card`·`#cost-card`·원클릭 API 실행(누적 비용 기록) · 워크플로 `#wf-orch-card`·`#wf-review-card`·Diff 문맥 AI 검수 · 1440·390 넘침 0px · 검수 보강(까비): Phase 9 XSS 이스케이프(테스트 스냅샷·템플릿 외 응답)·AI 검수 진행 중 중복 요청 차단(호출 1건)·파일 락 경합(충돌 1 표시·내 락 1/1)**,
**v1.10.0(Phase 6 + PR #8 메모 4건): [코드 작업 결과] 템플릿·파서(전체 코드/패치), scopeFiles 판정(포함·밖), codeEditGuard(canWrite/canReview/canCommit/담당 프로젝트/canMerge false), memberStatus 오류 우선, kkabi 별칭 감지,
워크플로 AI 수정 요청 카드·맥락 칩·`scopeFiles 외 파일` 경고 배지, 화면 권한 가드와 커밋 가드, 모킹된 수정 요청 1건(원문·AI/MASTER.md 캐시·Task 요구사항·LOCKED FILES·추가 지시·템플릿·Idempotency-Key), 결과 5항목 구조화와 편집기·Diff 자동 채움(+1/-1), 패치 미자동 적용,
승인 모달 경고·취소 거절·확인 후에만 브랜치·커밋·PR(merge 없음), 삭제한 시드 멤버 재추가 방지·legacy 1회 merge, 병렬/비교 speaker-prefix 중복 제거, 1440·390 AI 카드/결과 넘침 0px,
**검수 보강: 코드 펜스 안 번호 줄 파서 경계, XSS 이스케이프, 401 실패 경로(가짜 수정안 없음·키 마스킹), 응답 중 파일 전환 경합 미반영, codeEditGuard canRead**,
**v1.9.0: 4인 프리셋·기존 시드 팀 보존 merge·담당 프로젝트·권한(canMerge 항상 false)·AI 상태 6종 파생(저장 필드 없음)·팀/대시보드 상태 표시·멤버 추가/편집 모달,
`#/meeting` 라우트·내비 11개·Notion 안건 초안 11개 항목·phase/승인 이력 재사용·한줄 결론·클립보드 복사·`.md` 저장·프로젝트/Task 선택·`[이름]` 머리말(카드 OUTPUT FORMAT·결과 표시)·
state/task approvals 초기화·stale PENDING 자동 거절·390px 회의실/팀 카드 넘침 0px**,
**12상태 정의·시드/legacy 마이그레이션, 전이 허용/금지, 화면에서 상태 변경/재계산과 이력·활동 로그, 로컬 락 획득 4개·충돌 비탈취·강제 인수·해제,
작업 로그 Markdown 복사·다운로드, 승인 PENDING→REJECTED/APPROVED와 phase 전이, 승인 이력 UI, 워크플로 락 보호·강제 해제, 390px 새 카드 넘침, 작업 목록 phase 배지**,
**PIN 키 번들(내보내기 1줄·올바른 PIN 복원·잘못된 PIN 거절·localStorage/백업 JSON 미포함·전체 초기화) ·
무료 API 상태판(키 있음·429 제한·폴백 가능)과 팀 키 번들 불러오기 모달 · 노션 [이름] 양식 복사(단계 결과·토론 합의안·작성자명 변경) ·
worker.js 템플릿·릴레이 저장·확인·경유 호출(직접 호스트 호출 0, CORS 제한 NVIDIA NIM 포함)**,
**로컬 브리지 프리셋(카드·프리셋 추가·모델 빈값·중복/외부 주소 거절·NO_MODEL 요청 0건·Bearer owner.key·Idempotency-Key 헤더) ·
비교(Compare) 3명 동시 질의·500 격리·지표/요약·채택·2~4명 제한 · 전송 중 중복 클릭 차단(요청 1건) ·
네트워크 끊김 → uncertain(결과 없음·자동 재전송 없음) · 같은 키 재시도(2회차)**,
**병렬 모드(두 무료 API에 같은 카드 동시 전송·나란히 표시·답변 채택) · 모의 미리보기(실제 호출 0건·적용 불가) ·
토론 모드 3라운드(ANSWER/CRITIQUE/CONSENSUS)와 합의안 · 단계 재실행(API/수동)과 다음 단계 순서 유지 ·
프로젝트 메모리 1클릭 승격(미리 채움·중복 방지·카드 반영) · 페르소나 4종 판정 저장 · 재현 경로 → Create Fix Task 전달**,
**시드 프로젝트 6개·`docPaths` 6~7종, 기존 저장 상태에 빠진 시드·docPaths·시드 작업만 채우는 마이그레이션**,
**무료 API CORS 제약 안내 4장(NVIDIA·HASA·Cloudflare·SambaNova)과 402 결제 함정 안내**,
**0원 무료 AI 팀 세팅(5명 추가·기존 유지·중복 방지)**,
커맨드 센터 → PLAN → START → 카드 복사 → 결과 붙여넣기 → 다음 카드에 결과 주입,
새로고침 후 상태 유지, QA 15항목·판정·이슈·수정 작업 생성, 프로젝트 추가/메모리 편집,
커넥터 편집, **AI 멤버 추가(프리셋·이름만 Enter·이니셜 자동)·담당 AI 변경·카드 복사+열기·링크 XSS 거부·삭제 시 단계 재배정**,
**커맨드 센터의 AI 이름 감지 → MANUAL 자동 등록 → 단계 배정**, 단계 건너뛰기/되살리기, 알림 모두 읽음,
**`js/diff.js` LCS 단위 검증**, **GitHub 워크플로: 루트/하위 폴더 탐색·원본 로드·수정안→diff(+2/-1)·원본 복원·
PAT 없음 안내·시크릿 패턴 차단(요청 0건)·브랜치 생성→커밋→PR 요청 본문·PR/커밋 링크·자동 merge 없음·
PR 브랜치 추가 커밋·기본 브랜치 커밋 차단·모바일 390px**
(쓰기 경로는 `api.github.com` 모킹으로 검증하므로 실제 브랜치/PR을 만들지 않습니다),
실제 GitHub 데이터(AI/MASTER.md 포함), 스크린샷 저장.

**LLM API 검증(추가 42개)** — `▶ API 실행`·`연결 테스트` 실동작:
6개 API 프리셋이 엔드포인트·모델 ID·모델 제안을 채우는지, 멤버가 `connectionType: 'API'`로 저장되는지,
설정 화면의 프로바이더별 모델 datalist·키 입력·테스트 버튼, 키 없이 실행하면 프로바이더별 설정 안내만 뜨고
호출·가짜 결과가 없는지, **키가 sessionStorage에만 저장되고 localStorage·백업 JSON에는 없는지**,
**실제 Anthropic 401 · Gemini 400(키 오류)을 인증 오류로 보여주는지**, 잘못된 키로 실행하면
결과 없이 `WORKING` 유지(재시도)인지, **8개 프로바이더 모두 실제 요청 형식 — 헤더(`x-api-key`/
`anthropic-version`/`anthropic-dangerous-direct-browser-access`, `x-goog-api-key`, `Bearer`, OpenRouter의
`X-Title`·`HTTP-Referer`, Cohere v2의 `messages`·`max_tokens`·`stream:false`)과 본문(model, max_tokens/maxOutputTokens, system, Task Card), 응답 파싱 —
이 맞는지**, 응답이 결과로 기록되고 다음 단계가 `READY`가 되는지, 키 삭제가 슬롯만 지우는지,
**연결 테스트 200/401/402/429/CORS를 배지로 구분하고 키가 에코되면 `***`로 지우는지**,
**429 자동 폴백이 이어서 성공하고 이력을 남기는지 · 끄면 다른 API를 부르지 않는지**,
8개 커넥터가 있는 화면의 1440/390 넘침, 키가 localStorage에 남지 않는지.

> 실 API 키가 없는 환경이므로 **성공 경로는 네트워크 응답만 스텁**(Playwright route)으로 바꿔 검증합니다.
> 앱 코드는 그대로 실제 요청을 보내며, 실패 경로는 Anthropic·Gemini의 실제 API에 잘못된 키로 호출해 확인합니다.

> 이 샌드박스에는 Chromium의 공유 라이브러리(`libnss3` 등)와 root 권한이 없어
> `tests/setup_browser_libs.py`가 Debian .deb을 `/workspace/.browserlibs/`에 풀어 두고
> `verify.py`가 `LD_LIBRARY_PATH`로 잡아 씁니다. 일반 PC에서는 필요 없는 단계입니다.
> GitHub 비인증 한도(시간당 60회)를 다 쓰면 검증 스크립트는 실데이터 대신
> "한도 초과 안내"가 뜨는지 확인하고 `ai-office-github-ratelimit.png`로 저장합니다. > S21 Termux (`s21-task-queue`) 무인 코딩 연동 확인 완료 (2026-12-31).

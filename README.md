# AI OFFICE

여러 AI(ChatGPT · Muse · Pickle 1 · Pickle 2 · Kling · GitHub)를 **역할별로 연결해**
기획 → 디자인 → 개발 → QA → 저장 → 테스트 → 최종 검수까지 한 흐름으로 굴리는
**웹 기반 AI 프로젝트 오케스트레이션 플랫폼**입니다.

- 무빌드 정적 웹앱 (HTML5 + CSS3 + Vanilla JS ES modules)
- npm / 번들러 / 서버 코드 없음 → 정적 서버나 GitHub Pages에 그대로 올리면 동작
- 데이터는 브라우저 `localStorage` (`ai_office_state_v1`)에만 저장
- API 키·GitHub 토큰은 **sessionStorage에만** (탭을 닫으면 삭제), 코드에는 절대 없음
- GitHub는 실제 `https://api.github.com`만 사용. 가짜 엔드포인트 없음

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
| `#/dashboard` | 대시보드 | KPI 5종, 지금 할 일(대기 핸드오프), 진행 중 파이프라인, AI 팀 커넥터, 최근 활동 |
| `#/command` | 커맨드 센터 | 자연어 요청 → 9단계 작업 계획 → START TASK |
| `#/projects` | 프로젝트 | 4개 시드 프로젝트, 프로젝트 메모리(목적·규칙·금지·경로), 새 프로젝트 |
| `#/tasks` | 작업·파이프라인 | 작업 목록·필터, 작업 상세(9단계 스텝퍼, AI Task Card, GitHub 트래커, QA 요약) |
| `#/team` | AI 팀·커넥터 | + AI 멤버 추가(프리셋·이름만 입력), 6명 기본 커넥터 구성 편집(MANUAL/API/MCP/WEBHOOK, 상태, endpoint, model, 지시문, 바로가기 링크) |
| `#/qa` | QA 시스템 | 15항목 체크리스트, PASS/FAIL/WARNING 판정, 이슈 로거, Create Fix Task |
| `#/github` | GitHub·문서 | 실제 저장소 개요·브랜치·커밋·PR·이슈·릴리스·Actions, `AI/*.md` 뷰어/에디터 |
| `#/activity` | 활동 로그 | 유형별 필터 타임라인 |
| `#/notifications` | 알림 | 다음 단계 준비·QA 실패 알림 |
| `#/settings` | 설정 | 테마, 기본 프로젝트, GitHub PAT, 멤버 키, JSON 백업/복원/초기화 |

상단 내비게이션은 PC에서 한 줄, 820px 이하에서 햄버거 드로어로 전환됩니다.
라이트/다크 테마는 CSS 커스텀 프로퍼티로 전환합니다(상단 ◐ 버튼 또는 설정).

## 3. 파일 구조

```
work/ai-office/
├── index.html          앱 셸 · 상단 내비 · 드로어 · 모달/토스트 루트
├── styles.css          디자인 토큰(라이트/다크) · 카드 · 파이프라인 · 반응형
├── js/
│   ├── data.js         스키마, 시드 데이터(팀·프로젝트·작업), localStorage 저장/복원/백업
│   ├── planner.js      자연어 → 작업 계획(프로젝트·의도·우선순위·요구사항·9단계)
│   ├── workflow.js     상태 머신, AI Task Card 생성, 이전 AI 결과 주입, QA, 수정 작업 루프
│   ├── github.js       GitHub REST API v3 읽기/쓰기, PAT(sessionStorage)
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
}
```

기본 6명:

| 멤버 | 역할 | 연결 |
| --- | --- | --- |
| ChatGPT | PROJECT MANAGER / PLANNER / REVIEWER | MANUAL |
| Muse | DESIGNER | MANUAL |
| Pickle 1 | BUILDER | MANUAL |
| Pickle 2 | QA / CODE REVIEWER | MANUAL |
| Kling | MOTION / VIDEO | MANUAL (선택 단계) |
| GitHub | SOURCE CONTROL / PROJECT STORAGE | API · `https://api.github.com` |

**MANUAL 멤버는 API로 호출하지 않습니다.** AI OFFICE는 작업 카드를 만들어 복사하게 하고,
사용자가 붙여넣은 결과를 회수해 다음 AI의 카드에 넣습니다. API 키 입력칸은
`sessionStorage`에만 저장되며 MANUAL 멤버에게는 나타나지 않습니다.

### 새 AI 멤버 추가 (프리셋 · 이름 감지)

`+ AI 멤버 추가` 모달에서 바로 추가합니다.

- **프리셋**: `Claude`(Anthropic, https://claude.ai) · `Gemini`(Google, https://gemini.google.com) ·
  `Grok`(xAI, https://grok.com) · `Perplexity`(https://www.perplexity.ai) · `Cursor`(https://www.cursor.com) ·
  `까바 피클`(Pickle, @kkaba1) · `직접 입력` — 누르면 이름·Provider·역할·모델·지시문·색·링크가 채워집니다.
  프리셋은 모두 `MANUAL`로 추가되어 호출을 가장하지 않습니다.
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

시드 프로젝트 4개(실제 저장소):

| 프로젝트 | 저장소 | 스택 |
| --- | --- | --- |
| 까비오피스 | `narcionv-dev/kkabi-office` | HTML · CSS · Vanilla JS (무빌드) |
| 만화뷰어 | `narcionv-dev/comic-viewer-android` | Kotlin · Compose · Actions APK |
| 밈 키보드 | `narcionv-dev/k-meme-android` | Kotlin · Compose · Actions APK |
| 갤럭시 워치페이스 | `narcionv-dev/poke-watchface` | Watch Face Format v2 |

각 프로젝트의 메모리는 저장소의 실제 문서(까비오피스는 `AI/MASTER.md`·`AI/CURRENT_TASK.md`,
나머지는 README)에서 확인한 내용으로 채웠습니다.

### 작업

```js
{
  id, title, goal, priority, type, projectId, status,
  requirements[], doNot[], acceptance[], scopeFiles[], needsMotion,
  steps: [ { index, key, name, role, optional, status, prompt, result, startedAt, completedAt } ],
  github: { stage, branch, commit, pr, history[] },
  qa: { verdict, checklist[15], issues[] }
}
```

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
이슈 로거는 `Problem · Severity · File · Description · Suggested Fix`를 남기고,
선택한 이슈로 **수정 작업**(`ChatGPT 분석 → Pickle 1 수정 → QA 재검증 → 최종 검수`)을 만듭니다.

### GitHub 워크플로 트래커

`TASK 생성 → GitHub Issue → Feature Branch → AI 작업 → Commit → Pull Request →
Automated Test → QA → Merge → Release` 10단계를 작업별로 기록합니다.
**기록용 트래커**입니다 — 실제 이슈·PR·머지는 GitHub에서 일어난 일을 적는 것이고,
AI OFFICE가 대신 만들어 주지 않습니다.

## 6. GitHub 연동

- 공개 저장소 읽기: 토큰 없이 동작 (시간당 60회 제한)
- 비공개/쓰기: 설정에서 PAT 입력 → `sessionStorage`에만 저장, 탭 닫으면 삭제
- 읽는 것: 저장소 정보, 브랜치, 커밋, 이슈, PR, 릴리스, Actions 실행, `AI/` 디렉터리
- 문서: `AI/MASTER.md · CURRENT_TASK.md · DESIGN.md · UX.md · TECHNICAL.md · CHANGELOG.md`
  - GitHub에서 실제 내용을 읽어 편집, 로컬 저장, `.md` 다운로드, 클립보드 복사
  - "GitHub에 반영"은 PAT가 있을 때만, 확인 모달을 거쳐 실제 커밋을 만듭니다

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
- localStorage 영속화, JSON 백업/복원/초기화, 활동 로그·알림

**Phase 2 (미구현, 의도적으로 남김)**

- API/MCP 자동 실행: OpenAI·Anthropic 등 API 키로 단계 자동 호출, 스트리밍 결과 수신
- 실제 GitHub 쓰기 자동화: 이슈 생성, 브랜치 생성, PR 생성, Actions 로그 수집
- 서버 측 저장/동기화(여러 기기), 사용자 계정
- 카드 템플릿 편집기, 단계 순서 커스터마이즈, 역할별 프롬프트 라이브러리
- QA 자동 측정(헤드리스 브라우저로 넘침·콘솔 오류 자동 채점)

## 9. 검증

```bash
python3 tests/verify.py      # 로컬 서버 기동 → 1440×900 / 390×844 헤드리스 검증 → 서버 종료
```

검증 항목(91개 → GitHub 비인증 한도 상태에서는 실데이터 2개를 건너뛰고 89개): JS 모듈 로드, 콘솔/페이지 오류 0건, 두 뷰포트 가로 넘침 0px,
커맨드 센터 → PLAN → START → 카드 복사 → 결과 붙여넣기 → 다음 카드에 결과 주입,
새로고침 후 상태 유지, QA 15항목·판정·이슈·수정 작업 생성, 프로젝트 추가/메모리 편집,
커넥터 편집, **AI 멤버 추가(프리셋·이름만 Enter·이니셜 자동)·담당 AI 변경·카드 복사+열기·링크 XSS 거부·삭제 시 단계 재배정**,
**커맨드 센터의 AI 이름 감지 → MANUAL 자동 등록 → 단계 배정**, 단계 건너뛰기/되살리기, 알림 모두 읽음,
실제 GitHub 데이터(AI/MASTER.md 포함), 스크린샷 저장.

> 이 샌드박스에는 Chromium의 공유 라이브러리(`libnss3` 등)와 root 권한이 없어
> `tests/setup_browser_libs.py`가 Debian .deb을 `/workspace/.browserlibs/`에 풀어 두고
> `verify.py`가 `LD_LIBRARY_PATH`로 잡아 씁니다. 일반 PC에서는 필요 없는 단계입니다.
> GitHub 비인증 한도(시간당 60회)를 다 쓰면 검증 스크립트는 실데이터 대신
> "한도 초과 안내"가 뜨는지 확인하고 `ai-office-github-ratelimit.png`로 저장합니다.

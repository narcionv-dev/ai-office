# 현재 작업 지시서 (CURRENT_TASK)

작업은 **ChatGPT(기획/지시) → Muse(디자인) → 까비·까바(구현) → QA → GitHub 저장 → 테스트 → 최종 검수** 순서로 이 문서를 기준으로 전달하고 결과를 기록합니다.

---

## Task
- (대기 중 — 다음 작업 요청 시 작성)

## Goal
- (이 작업으로 달성하려는 사용자 목표)

## Requirements
- (구체적 요구사항 1)
- (구체적 요구사항 2)

## Do Not
- API 키·GitHub PAT를 코드·문서·`localStorage`·백업 JSON에 넣기 금지
- 기본 브랜치 직접 커밋·PR 자동 merge 금지
- 확인되지 않은 수치·제품명·API 응답 생성 금지
- 기존 10개 라우트·화면 구조 임의 변경 금지
- 요청 범위 밖 대규모 리팩터링·외부 프레임워크 도입 금지

## Files to modify
- `예: js/data.js` — 스키마·시드·마이그레이션
- `예: js/app.js` — 화면·이벤트
- `예: styles.css` — 디자인 토큰·레이아웃
- `index.html` — 셸·캐시 버전
- `tests/verify.py` — 검증 항목
- `AI/CHANGELOG.md`

## Acceptance Criteria
- [ ] `python3 tests/verify.py` 전 항목 통과(1440×900·390×844 넘침 0px, 콘솔/페이지 오류 0건)
- [ ] 기존 `localStorage` 상태가 마이그레이션 후에도 유지
- [ ] `?v=` 캐시 버전이 `index.html`·`js/*.js`에서 일치
- [ ] GitHub 읽기/쓰기 경계(브랜치+PR, 자동 merge 없음, 시크릿 차단) 유지
- [ ] 라이브(`https://narcionv-dev.github.io/ai-office/`)에서 화면 확인

## Test Result
- (실행한 명령, 통과 항목 수, 스크린샷 경로를 기록)

## Final Result
- (최종 커밋 해시, 병합 PR, 라이브 확인 결과, 남은 주의사항)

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

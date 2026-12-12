# AI OFFICE 디자인 시스템 (DESIGN)

실제 `styles.css`의 디자인 토큰과 컴포넌트 규칙만 기록합니다.

---

## 1. 색 (CSS 커스텀 프로퍼티)

### 라이트 (`:root`)
- 바탕: `--bg #f4f6fa`, 글로우 `--bg-glow-1 rgba(79,70,229,0.08)` · `--bg-glow-2 rgba(14,165,233,0.07)`
- 표면: `--surface #ffffff` · `--surface-2 #f8fafc` · `--surface-3 #eef2f8` · `--surface-raised #ffffff`
- 테두리: `--border #e2e8f1` · `--border-strong #cbd5e4`
- 글자: `--text #0d1526` · `--text-2 #3f4d63` · `--muted #6d7c92`
- 포인트: `--accent #4f46e5` · `--accent-2 #2563eb` · `--accent-soft rgba(79,70,229,0.10)` · `--accent-line rgba(79,70,229,0.32)`
- 상태: `--ok #15803d` · `--warn #b45309` · `--err #c02626` · `--info #0e7490` (각각 `-soft`, `-line` 동반)

### 다크 (`[data-theme="dark"]`)
- 같은 이름의 토큰을 어두운 값으로 교체한다. 컴포넌트는 토큰만 쓰고 색을 직접 하드코딩하지 않는다.
- 전환은 상단 ◐ 버튼 또는 설정. 사용자의 선택은 상태에 저장된다.

---

## 2. 타이포그래피

- `--font-sans`: Pretendard → 시스템 산세리프(Apple SD Gothic Neo·Noto Sans KR·Malgun Gothic·Roboto)
- `--font-mono`: SFMono-Regular·ui-monospace·JetBrains Mono·D2Coding — 작업 ID(TASK-…), 커밋 해시, diff, endpoint에 사용
- 수치·표는 `tabular-nums`로 자리 흔들림을 막는다.

---

## 3. 모양·간격

- 모서리: `--radius-lg 16px` · `--radius 12px` · `--radius-sm 9px` · `--radius-xs 7px`
- 그림자: `--shadow-sm`(1px) · `--shadow`(카드) · `--shadow-pop`(모달)
- 상단 바 높이 `--header-h 60px`, 본문 최대 폭 `--maxw 1320px`.

---

## 4. 컴포넌트

- **카드**: 표면 + 테두리 + `--shadow`, 제목은 eyebrow(작은 대문자 라벨) + 큰 제목 + 설명 순.
- **배지**: 상태(`ok`·`skip`·`warn`·`err`) 색의 soft 배경 + line 테두리. `AI/*.md 6` / `문서 없음`처럼 사실만 표시.
- **파이프라인 스테퍼**: 9단계를 번호·상태색으로. 완료·진행·대기·실패·건너뜀을 색과 글자로 함께 표시(색만으로 구분하지 않음).
- **AI Task Card**: ROLE·TASK ID·PROJECT·PRIORITY 헤더, 1~10번 섹션, 복사/실행/붙여넣기 버튼.
- **diff 뷰**: 추가 `+` 초록, 삭제 `-` 빨강, 유지 회색. `+N / -M` 요약.
- **모달·토스트**: 확인이 필요한 동작(커밋·PR·초기화)은 모달, 결과는 토스트.
- **내비게이션**: PC 한 줄, 820px 이하 햄버거 드로어.

---

## 5. 레이아웃 · 반응형

- 목표: **390px·1440px 모두 가로 넘침 0px**. 표는 가로 스크롤 컨테이너 안에서만 넘친다.
- 대시보드는 KPI → 지금 할 일 → 파이프라인 → 팀 → 활동 순으로 위에서 아래로 읽힌다.
- 버튼·입력은 터치 영역을 충분히 두고, 위험 동작(삭제·초기화)은 색과 문구로 구분한다.

---

## 6. 모션

- 화면 전환·토스트·모달에 짧은 전환만. `prefers-reduced-motion`을 존중하고, 상태 변화는 애니메이션 없이도 읽혀야 한다.

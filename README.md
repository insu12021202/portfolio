# Portfolio — 여인수

Frontend Engineer · AI Product Builder 개인 포트폴리오 사이트.

빌드 단계 없는 정적 사이트입니다. HTML + CSS + 바닐라 JS만 사용하며, 어떤 정적 호스팅(GitHub Pages, S3, Netlify 등)에도 그대로 올릴 수 있습니다.

## 실행

```bash
python devserver.py
```

`http://localhost:4321` 로 접속합니다.

`python -m http.server` 대신 `devserver.py` 를 쓰는 이유는 캐시 때문입니다. 기본 서버는 캐시 관련 헤더를 보내지 않아서, CSS를 고쳐도 브라우저가 이전 파일을 계속 쓰고 화면이 그대로인 것처럼 보입니다. `devserver.py` 는 모든 응답에 `Cache-Control: no-store` 를 붙이고 `Last-Modified` 를 빼서 매 요청마다 새 파일을 내려줍니다. localhost 에만 바인딩합니다.

이미 옛 파일을 캐시한 브라우저라면 한 번은 강제 새로고침(`Ctrl` + `Shift` + `R`)이 필요합니다. 그 이후로는 일반 새로고침으로 항상 최신 파일을 받습니다.

## 구조

| 경로 | 설명 |
| --- | --- |
| `index.html` | 홈 — Hero / Selected Work / Experience / Side Projects / Capabilities / Contact |
| `work-01-inova.html` | Selected Work 05 · i-Nova — 전사 사내 LLM 챗봇 |
| `work-02-ai-workflow.html` | Selected Work 01 · 팀·개발조직 AI 개발 워크플로 표준화 |
| `work-03-ux-ai-hub.html` | Selected Work 04 · UX AI Hub — AI 활용 측정 플랫폼 |
| `work-04-campaign-report.html` | More Work · 광고 캠페인 리포트 자동화 |
| `work-05-keyword-saas.html` | 키워드 트렌드 분석 SaaS — 사용자·관리자 서비스 |
| `work-06-team-llm-wiki.html` | 팀 LLM Wiki — 지식 수집·검토·검색 |
| `ds/styles.css` | Modernist 디자인 시스템 — 토큰(색·타이포·간격·엘리베이션)과 공통 컴포넌트 클래스 |
| `page.css` | 전 페이지 공통 골격 — `.shell`, 스티키 헤더, 스크린샷, 라이트박스 |
| `styles.css` | 홈 전용 레이아웃 |
| `work.css` | 상세 페이지 전용 레이아웃 |
| `main.js` | 스크롤 스파이, 모바일 메뉴, 라이트박스 (전 페이지 공용) |
| `motif.js` | 스크린샷이 없는 자리의 캔버스 그림(`data-motif`). 화면에 보일 때만 움직이고, 한 번에 하나만 움직이며, 움직임 줄이기 설정에서는 정지 화면 |
| `assets/` | 프로젝트 스크린샷 |
| `devserver.py` | 로컬 미리보기용 정적 서버 (캐시 방지) |
| `.claude/launch.json` | 미리보기 서버 실행 설정 |

### 스타일 레이어

```
ds/styles.css   토큰과 컴포넌트 (디자인 시스템 정본 — 색·타이포는 여기서 수정)
   └ page.css   전 페이지 공통 골격
        ├ styles.css   홈
        └ work.css     상세 6종
```

상세 페이지는 `work.css`에서 `--shell: 1100px` 로 본문 폭을 좁힙니다. 홈은 기본값 1200px입니다.

`main.js` 는 7개 페이지가 함께 씁니다. 상세 페이지에는 내비게이션 링크와 모바일 메뉴가 없지만, 해당 엘리먼트가 없으면 그 기능은 그냥 동작하지 않도록 되어 있어 별도 분기가 필요 없습니다.

## 출처

Claude Design 프로젝트의 `Portfolio.dc.html` 와 `Work 01~04` 4종을 구현한 결과물입니다. 캔버스 전용 문법(`<x-dc>`, `{{바인딩}}`, `<sc-if>`, `DCLogic`, `support.js` 런타임)은 모두 표준 HTML/CSS/JS로 옮겼습니다.

- `style-hover` 속성 → CSS `:hover`
- `<sc-if>` 조건부 렌더링 → `hidden` 속성 토글
- `{{email}}` / `{{github}}` 프롭 → 리터럴 값
- `.dc.html` 파일 간 링크 → 실제 파일명(`work-01-inova.html` 등)

### 원본에서 고친 것 — 스크롤 스파이

원본은 `IntersectionObserver` 의 **교차 전환**이 일어날 때만 활성 링크를 설정했습니다. 이 방식은 앵커로 페이지에 바로 진입하는 경우(`index.html#work` — 상세 페이지의 "← 전체 프로젝트"가 전부 이 경로) 보고할 전환이 없어서 하이라이트가 엉뚱한 곳에 남습니다.

같은 밴드(뷰포트의 35%~45% 구간)를 쓰되, 스크롤마다 좌표로 직접 계산하도록 바꿨습니다. 밴드에 걸친 섹션 중 **마지막** 것을 고릅니다 — 두 섹션이 동시에 걸칠 때 사용자가 진입하고 있는 쪽은 뒤쪽이기 때문입니다.

## 문구 작성 규칙

경력 사실과 수치의 정본은 이 저장소가 아니라 `C:\Users\admin\Desktop\career-portfolio` 입니다. 문구를 고칠 때는 그 폴더의 `CLAUDE.md` §3 고정 수치표와 `03-프로젝트-카드/` 를 먼저 확인하세요. **원본 폴더는 읽기 전용으로 다룹니다.**

지켜야 할 것:

- **차단과 경고를 구분합니다.** 가드레일 위험 커밋 차단은 16건, 민감 파일 편집 경고는 46건입니다.
- **i-Nova 사용자는 두 숫자로 씁니다.** 전사 약 200명 대상 / 실사용자 약 100명. 하나로 뭉치지 않습니다.
- **캠페인 리포트 수치는 곱하지 않습니다.** "마케터 1인당 4시간"과 "사내 마케터 약 150명"은 근거 문서에 있지만 둘의 곱은 없습니다. 총 절감 시간 환산치를 만들지 않습니다.
- **팀의 Claude Code 도입 효과와 팀 표준 플러그인 효과를 합치지 않습니다.** 주간 머지 MR 추이는 두 구간으로 나눠 서술하고, 상관 관계까지만 말합니다.
- **PoC 화면과 후속 i-flow 화면을 구분합니다.** `work-04` 의 스크린샷은 2026년 i-flow 화면이며, 해당 섹션 상단의 `.provenance` 안내가 이를 밝힙니다.
- **미래 계획을 완료된 성과로 쓰지 않습니다.** 팀 LLM Wiki는 2주 시범 운영 후 적용을 확대했습니다. 개발조직 워크플로의 시범 적용 결과와 확인되지 않은 정량 성과는 제시하지 않습니다.

용어 통일: 프론트엔드 / 백엔드 (FE·BE 약어를 쓰지 않음) · 베타 · 설정 · 앱 푸시 · 통합·확장(리메이크 대신).

## 반응형 기준

데스크톱 1440px, 모바일 390px에서 확인합니다.

- 상세 페이지 히어로는 900px 이하에서 1열로 접힙니다.
- 640px 이하에서 상단 내비게이션은 `← 전체 프로젝트` 와 현재 위치(`04 / 04`)만 남기고, 다음 프로젝트 링크는 페이지 하단 페이저에만 둡니다.
- 640px 이하에서 2열 표는 각 행이 세로 카드로 바뀝니다. 표의 `<td>` 에 붙인 `data-label` 이 모바일에서 항목명으로 표시되므로, 행을 추가할 때 `data-label` 을 빠뜨리지 마세요.
- 한국어가 어절 중간에서 끊기지 않도록 `page.css` 의 `body` 에 `word-break: keep-all` 을 두고 있습니다.

## 2026-12-15 구성 갱신

Selected Work는 워크플로 표준화 → 키워드 트렌드 분석 SaaS → 팀 LLM Wiki → UX AI Hub → i-Nova 순서입니다. 기존 상세 URL은 유지하고 화면의 번호와 이전·다음 링크만 바꿨습니다. 캠페인 리포트는 More Work에서 연결합니다. 스타일 파일과 robots.txt는 유지합니다.

## 자동 검수 루프 (`harness/`)

`powershell -File harness/loop.ps1` 로 메인과 상세 6개 페이지의 글을 codex(`gpt-6.3-astra`)가 검수하고 고치는 루프를 돌립니다. 회차마다 검수자(읽기 전용 샌드박스, reasoning medium)가 `harness/rubric.md` 로 페이지별 점수와 고칠 점을 JSON으로 내고, 별도 세션의 작가(reasoning low)가 우선순위 상위 5개만 고칩니다. 가드(`harness/guard.py`, `harness/visual.py`)가 `harness/facts.md` 의 사실, `harness/banned.sha256` 의 금지어 해시(단어 자체는 레포에 두지 않음), HTML 골격·새 숫자와 1440px·390px 화면 넘침을 검사해 어긴 페이지를 되돌리고, 통과한 수정을 회차별로 커밋합니다. 모든 항목 4점 이상, 평균 2회 연속 정체, 최대 4회차 중 하나면 멈추고 사이트 전체 흐름을 한 번 더 검수합니다. 기록은 `harness/runs/NN/`(review.json·scores.json·diff.patch·guard.json·questions.json·usage.jsonl)과 `harness/runs/summary.md` 에 남습니다. 중간에 멈추거나 사용량 한도(종료 코드 75)에 걸리면 같은 명령으로 그 회차부터 이어 돕니다. 모토·프로젝트 순서·페이지 구조 같은 큰 변경은 `questions.json` 으로 빠지고, owner 답은 `harness/decisions.md` 에 적습니다. 새로 돌리려면 `harness/runs/` 와 `harness/shots/` 를 지웁니다. 일부 페이지만 따로 돌릴 때는 `harness/loop.ps1 --pages index.html work-04-campaign-report.html --runs runs-2` 처럼 대상과 기록 폴더를 줍니다(기록과 전후 스크린샷은 `harness/runs-2/` 에 남습니다). 하네스는 커밋된 상태에서 돌려야 합니다(가드가 `harness/runs/` 밖의 커밋되지 않은 변경을 되돌립니다). `harness/` 는 `.vercelignore` 로 배포에서 뺍니다. Python 3, `playwright` 패키지, 시스템 Chrome, 로그인된 codex CLI가 필요합니다.

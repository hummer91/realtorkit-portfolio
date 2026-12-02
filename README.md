# RealtorKit — 부동산 중개업소 매물 수집·고객 관리·광고 문구 도구

중개사가 관리하는 아파트 단지의 매물을 버튼 한 번으로 모아 면적별·거래 유형별 표로 보여 주고, 지난 수집과 비교해 새 매물·내려간 매물·가격 변동을 알려 줍니다.
같은 데이터로 고객의 희망 조건에 맞는 매물을 찾아 안내 글을 만들고, 매물 광고 문구 초안과 AI 후보 문구까지 한곳에서 만듭니다.

> **이 저장소는 포트폴리오용 공개본입니다.**
> 운영 중인 서비스 코드를 옮기고, 혼자서 실행되는 데모를 덧붙였습니다.
> 고객 데이터, 운영 프롬프트 원문, 내부 인프라 설정, 수집용 크롬 확장 코드는 넣지 않았습니다. 단지·매물·중개사·고객은 모두 지어낸 값입니다.

![단지 매물 표](docs/listings.webp)

## 바로 실행

```bash
npm install
npm start        # 화면 빌드 후 http://127.0.0.1:3180 (아이디 demo / 비밀번호 demo)
npm test         # node:test 317개
npm run sample   # 서버 없이 수집 3회·변동·고객 매칭·사실 검증 결과를 터미널에 출력
```

Node.js 24 이상이 필요합니다(내장 `node:sqlite` 사용). API 키나 외부 서비스는 필요 없습니다.

- **수집**: 운영에서는 중개사 PC의 크롬 확장이 네이버 부동산 페이지가 받은 응답을 서버로 보냅니다. 데모에서는 [`demo/market.js`](demo/market.js)가 같은 응답 형식으로 가상 단지 3곳의 매물을 만들고, 화면의 데모 브리지가 확장 대신 **같은 `/api/ingest` 요청**을 보냅니다. 갱신할 때마다 가상 시장이 한 칸씩 움직여 새 매물·내려간 매물·가격 인하가 생깁니다.
- **데이터 초기화**: 공개 데모는 방문자 모두가 같은 데이터를 쓰므로, 시작할 때와 1시간마다 처음 상태로 되돌립니다(`DEMO_RESET_MINUTES`, `0`이면 끄고 재시작해도 데이터를 유지).
- **AI**: 운영 서비스는 사내 AI 게이트웨이를 HTTP로 부릅니다. 데모는 같은 프로세스 안의 목 게이트웨이([`demo/routes.js`](demo/routes.js))가 게이트웨이 응답 형식 그대로 답하므로, 서버의 실제 HTTP 클라이언트·파서·사실 검증이 모두 돕니다. 목 모델은 **세 번째 요청마다 가격 하나를 일부러 바꿔**, 검증이 결과를 버리는 모습도 보여 줍니다.

## 전체 흐름

```mermaid
flowchart LR
  W[웹 화면<br/>갱신 버튼] -->|POST /api/jobs<br/>일회용 토큰 발급| S[Express 서버]
  W -->|작업 전달| X[크롬 확장<br/>공개본: 데모 브리지]
  X -->|페이지가 실제로 받은 응답만 관측| N[(네이버 부동산)]
  X -->|POST /api/ingest<br/>Bearer 토큰| S
  S --> P[공유 계약 검사·파싱<br/>겹침·총수 변동 판정]
  P --> D[(SQLite)]
  D --> L[매물 표·변동]
  D --> C[고객 조건 매칭·소식]
  C --> T[보낼 글 템플릿] --> G[AI 문장 다듬기] --> F{사실 검증}
  D --> A[광고 문구: 유사 매물·라인 표] --> G2[AI 후보 여러 개] --> F2{새 숫자·평가 표현 걸러냄}
```

1. 중개사가 **갱신**을 누르면 서버가 작업과 일회용 토큰을 만듭니다. 동시에 하나만 돌고, 30분 안에 결과가 없으면 닫힙니다.
2. 확장이 단지마다 목록 페이지를 차례로 열며 응답을 모아, 페이지마다 gzip으로 묶어 한 번에 보냅니다. 서버는 네이버에 직접 요청하지 않습니다.
3. 서버는 확장과 **같은 판정 코드**로 응답을 다시 검사하고, 받은 만큼 저장한 뒤 지난 정상 수집과 비교합니다.
4. 저장이 끝나면 고객 조건과 대조해 새 광고·가격 인하 소식을 만듭니다.

## 수집 결과 판정

네이버 목록은 수집하는 1~2분 사이에도 바뀝니다. "받은 것은 버리지 않고, 확실하지 않은 것은 확실하지 않다고 적는다"가 원칙입니다. 구현은 [`server/db.js`](server/db.js) `saveIngest`, [`server/parse/articles.js`](server/parse/articles.js), [`shared/page-overlap.js`](shared/page-overlap.js).

| 상황 | 저장하는 것 | 결과 |
|---|---|---|
| 끝 쪽까지 받고 묶음 수 = 전체 매물 수 | 전부 | `ok` |
| 받는 도중 전체 매물 수가 바뀜 | 받은 쪽 모두. 변동 폭 안이면 완료로 보고 "처음 824개 → 마지막 825개 · 바뀐 쪽 3쪽"을 남김 | `ok` · `total_drift` |
| 앞 쪽 묶음이 다음 쪽에 다시 나옴 (순서 변경) | 겹친 묶음은 통째로 빼고 처음 받은 사본 유지 | `ok` · `order_drift` |
| 같은 다음 쪽 위치 반복, 새 묶음 없는 쪽 3연속 | 앞 쪽까지 + 반복 진단 | `partial` · `repeat` |
| 2쪽 이후 응답 형식이 바뀜 | 앞 쪽까지 + 첫 실패 항목·규칙·쪽 | `partial` · `format` |
| 403·429·로그인·캡차 | 즉시 멈춤, 뒤 단지는 미시도로 기록 | `blocked` |
| 단지당 3,000묶음 또는 102쪽 상한 | 상한까지 | `partial` · `limit`/`page_limit` |

**내려간 매물**은 그 단지 수집이 `ok`이고 순서·총수 변동이 없을 때만 판정합니다. 일부만 받은 회차에서 "사라졌다"고 잘못 알리지 않기 위해서입니다.

## 설계에서 신경 쓴 부분

### 서버는 네이버에 요청하지 않는다
서버는 수집 대상 사이트에 요청을 보내지 않습니다. 중개사가 평소 쓰는 PC 크롬에서 페이지가 실제로 받은 응답만 관측하는 확장 방식이고, 확장도 API를 직접 부르거나 요청을 고치지 않습니다. 요청 간격을 두고 순차로 열며, 차단 신호가 오면 그 자리에서 멈추고 자동 재시도하지 않습니다. 서버 쪽 작업 토큰은 SHA-256 해시로만 저장하고 `timingSafeEqual`로 비교하며, 한 번 쓰면 지웁니다. 진행 중 작업은 SQLite 부분 유니크 인덱스로 하나만 허용합니다.
→ [`server/db.js`](server/db.js) `createJob`·`readIncoming`·`expireStale`

### 확장과 서버가 같은 판정 코드를 쓴다
필드 계약([`shared/article-fields.js`](shared/article-fields.js))과 겹침 판정([`shared/page-overlap.js`](shared/page-overlap.js))은 확장과 서버가 같은 파일을 import합니다. 확장이 "형식이 바뀌어 멈췄다"고 보내도 서버는 그 문구를 믿지 않고, 허용 목록의 진단 객체(항목·규칙·쪽·매물 번호)만 읽어 문구를 새로 만듭니다. 응답 원문 값이나 커서가 진단을 통해 저장되지 않습니다.

### AI는 문장만 다듬고, 사실은 서버가 검증한다
고객에게 보낼 글은 먼저 템플릿으로 만들고, AI에는 매물 사실과 템플릿 원문만 보냅니다. 돌아온 글은 [`server/message-polish/check.js`](server/message-polish/check.js)가 매물별로 가격·거래 유형·면적·동·층·링크가 글자 그대로 남았는지, 원문에 없는 숫자·단지·전화번호가 생기지 않았는지 확인하고, 하나라도 어긋나면 결과를 버리고 이유를 보여 줍니다. 광고 문구도 같은 원칙으로, 입력에 없는 숫자·평가 표현("급매" 등)·전화번호가 들어간 줄은 빼고 표시합니다([`server/ad-copy/annotate.js`](server/ad-copy/annotate.js)).

| 다듬기 통과 | 사실 검증에서 버림 |
|---|---|
| ![다듬은 글](docs/message-polish.webp) | ![가격이 바뀐 글을 버린 화면](docs/fact-check.webp) |

### 고객 개인정보는 저장 단계에서 줄인다
전화번호는 AES-256-GCM으로 암호화해 저장하고, 뒷자리 검색은 파생 키로 만든 HMAC으로만 합니다. 키가 없으면 번호 저장만 막히고, 키가 틀리거나 암호문이 손상돼도 그 번호만 "읽을 수 없음"으로 표시될 뿐 나머지 기능은 그대로입니다. 메모·상담 기록에 전화번호 모양 글자가 들어오면 거절하고, 광고 문구 프롬프트에서는 호수·전화번호를 지운 뒤 보냅니다.
→ [`server/customers/phone.js`](server/customers/phone.js), [`server/customers/validation.js`](server/customers/validation.js), [`src/ad-copy/template.js`](src/ad-copy/template.js)

### 운영 DB 스키마는 대조한 뒤에만 바꾼다
고객 기록 스키마는 `user_version`으로 단계별 이전합니다. 이전은 트랜잭션 안에서 표를 새로 만들어 옮긴 뒤 행 수·rowid·외래키를 대조하고, 하나라도 어긋나면 되돌리고 서버를 띄우지 않습니다. 실패해도 원래 DB는 그대로 남습니다.
→ [`server/customers/schema.js`](server/customers/schema.js), 고정 스키마 픽스처 [`tests/fixtures/customers/`](tests/fixtures/customers/)

## 화면

| 갱신 중 (데모 수집기) | 고객관리 — 오늘 할 일 |
|---|---|
| ![갱신 진행](docs/refresh.webp) | ![고객 홈](docs/customer-home.webp) |

| 광고 문구 — 템플릿 초안과 AI 후보 | 모바일 |
|---|---|
| ![광고 문구 후보](docs/ad-copy.webp) | ![모바일 매물 화면](docs/mobile-listings.webp) |

광고 문구 화면에서 동·호수를 넣으면 가져온 동·라인 표로 평형과 향을 채우고, 같은 동·같은 평형의 수집 매물을 참고 문구로 보여 줍니다. 데모에는 가상 라인 표([`demo/line-table.csv`](demo/line-table.csv))가 들어 있어 `103동` `1502호`처럼 넣어 볼 수 있습니다.

## 폴더 구조

| 경로 | 설명 | 출처 |
|---|---|---|
| `server/db.js` | 수집 작업, 수신 검사, 판정, 변동 비교 | 운영 코드에서 SQLite 모듈 import만 바꿈 |
| `server/sqlite.js` | Node 내장 `node:sqlite` 위의 better-sqlite3 호환 계층 | 공개본용으로 새로 작성(운영은 better-sqlite3) |
| `server/app.js` | Express 앱, 라우트 조립 | 운영 코드에서 확장 배포·백업 상태 라우트를 빼고 데모 라우트 자리를 더함 |
| `server/parse/` | 수집 응답 파서, 단지 링크 해석, 재개발 구역 파서 | 운영 코드 그대로 |
| `server/customers/` | 고객·조건·내놓은 집, 매칭, 소식, 전화번호 암호화, 스키마 이전 | 운영 코드 그대로 |
| `server/message-polish/` | 보낼 글 다듬기 요청과 사실 검증 | 운영 코드 그대로 |
| `server/ad-copy/` | 광고 문구: 템플릿, 유사 매물, 라인 표, AI 후보와 줄별 판정 | 운영 코드 그대로 |
| `server/ai-gateway/`, `server/auth/` | AI 게이트웨이 HTTP 클라이언트, scrypt 비밀번호·세션 | 운영 코드 그대로 |
| `shared/` | 확장과 서버가 함께 쓰는 수집 계약(필드, 겹침, 페이로드, 프로토콜) | 운영 코드에서 확장 전용 함수(페이지 캡처 판별, 확장 메시지 검증)와 서버 주소 목록을 뺌 |
| `src/` | 웹 화면: 매물 표, 고객관리, 광고 문구 (Vite + 바닐라 JS) | 운영 코드 그대로. `main.js`는 확장 다운로드 패널을 빼고 데모 브리지를 연결, `customer/backup-status.js`는 빈 구현으로 바꿈 |
| `src/demo-bridge.js`, `src/demo-notice.js` | 확장 대신 답하는 데모 브리지, 데모 안내 띠 | 공개본용으로 새로 작성(확장 메시지 규약을 따름) |
| `demo/` | 가상 시장, 시드, 목 AI 게이트웨이, 가상 라인 표 | 공개본용으로 새로 작성 |
| `config/` | 광고 문구 섹션·옵션, 기본 단지, AI 지시문 | `ad-copy-detail.json`·`ad-copy-fields.json`은 운영 그대로. `complexes.json`은 가상 단지로, 두 `*-style.json` 지시문은 예시로 새로 작성 |
| `tests/` | `node --test` 317개 | 27개 파일은 운영 테스트에서 옮김(단지 번호·이름·전화번호를 가상 값으로 바꾸고, 운영 진입점·백업 테스트는 뺌). `collection`·`sqlite-compat`·`demo`는 새로 작성 |
| `server.js` | 데모 진입점 (`HOST`·`PORT`·`STATE_DIRECTORY`·`DEMO_RESET_MINUTES`) | 공개본용으로 새로 작성 |
| `scripts/sample.js` | 서버 없이 주요 경로를 돌려 결과를 출력 | 공개본용으로 새로 작성 |

공개본에 없는 것: 크롬 확장(MV3, 수집 엔진), 실제 수집 응답 픽스처와 그것을 쓰는 운영 테스트, 일일 SQLite 백업과 암호화 원격 사본, 배포 스크립트·systemd 설정, 운영 프롬프트 원문, 작업 기록 문서.

## 기술 스택

운영 서비스 기준입니다.

- **서버**: Node.js 24, Express 5, SQLite(better-sqlite3 — 공개본은 `node:sqlite` 호환 계층)
- **화면**: Vite 8, 바닐라 JavaScript, 데스크톱·모바일 반응형
- **수집**: Chrome 확장(Manifest V3), 페이지별 `CompressionStream` gzip 전송
- **AI**: 여러 LLM 후보를 고르는 사내 AI 게이트웨이(HTTP), 서버 쪽 사실 검증
- **운영**: Ubuntu, systemd(서비스·백업 타이머), age 암호화 원격 백업
- **검증**: `node:test`, Playwright(실제 브라우저 확인)

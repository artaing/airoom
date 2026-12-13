# AI Room · 비서실 대시보드

웹 대시보드(비서실) · 메타 뮤즈(Meta Muse) · 피클AI를 한 채팅 큐로 연결하는 프로젝트의 **2단계 + 3단계** 프런트엔드입니다.
정적 파일만으로 동작하며 **GitHub Pages**(`main` 브랜치 루트)에 그대로 올릴 수 있습니다.

- Google 로그인(GIS) → 릴레이 서버가 발급한 **세션 토큰**으로 인증
- 상단 탭 2개: **비서실**(2단계) / **에이전트 채팅방**(3단계)
- 하단 **지시 대상** 메뉴에서 `피클AI` / `메타 뮤즈`를 명확히 구분해 선택
- 메타 뮤즈에게 보낸 메시지는 릴레이 큐(`POST /api/muse-chat/send`)로 전달되고,
  답변은 **25초마다** `GET /api/muse-chat/replies`로 확인해 표시한 즉시 `ack` 처리
- **에이전트 채팅방**은 `GET /api/agent-chat/feed`(읽기 전용)를 **28초마다** 읽어
  대기·답변·읽은 항목을 한 대화로 보여 줍니다. **정리** 버튼은 이 화면에서만 감추고 서버는 건드리지 않습니다.
- 대화 기록과 세션 토큰은 **현재 탭의 `sessionStorage`에만** 저장
- 프런트엔드 코드·설정·로그 어디에도 **공용 API 키(`RELAY_API_KEY`)를 넣지 않습니다**

> 현재 범위: 2단계(비서실) + 3단계(에이전트 채팅방).
> 메타 뮤즈 폴링 훅(4단계), 실서버 E2E(5단계)는 이번 단계에 포함되지 않습니다.

---

## 1. 파일 구성

```
index.html     로그인 화면 + 비서실·에이전트 채팅방 탭 (대화 피드, 지시 대상, 상태 카드)
styles.css     반응형 스타일 + 카카오톡형 채팅방 (모바일 / 태블릿 / 데스크톱)
app.js         로그인·세션·전송·25초 폴링·ack·설정 패널 + 3단계 28초 피드·정리 로직
config.js      공개 기본 설정 (릴레이 주소, Google Client ID)
README.md      이 문서
.nojekyll      GitHub Pages에서 Jekyll 처리 없이 그대로 서빙
tests/verify.py        정적 + JS 문법/순수 함수 검증
tests/runtime_test.py  실제 app.js 실행 검증 (DOM/릴레이 스텁)
```

`config.js`의 두 값은 **공개 정보**입니다. 브라우저의 `localStorage`에 저장되는 설정 패널 값이 있으면 그 값이 우선합니다.

| 설정 | 기본 위치 | 덮어쓰기 |
| --- | --- | --- |
| `RELAY_BASE_URL` | `config.js` | 화면 [설정] → localStorage |
| `GOOGLE_CLIENT_ID` | `config.js` (비어 있음) | 화면 [설정] → localStorage |

---

## 2. 전체 흐름

```
[브라우저]  Google 로그인 (GIS)
    │  credential(ID token)
    ▼
POST {RELAY}/api/auth/google  ──►  세션 토큰(HMAC) 발급
    │
    ├─ sessionStorage 에만 보관 (이 탭)
    ▼
POST {RELAY}/api/muse-chat/send  { message, source: "dashboard" }
    │  Authorization: Bearer <세션 토큰>  (공용 키 아님)
    ▼
[메타 뮤즈]  GET /signal → /pending → POST /reply   (공용 키, 4단계에서 연결)
    ▼
GET {RELAY}/api/muse-chat/replies   ← 25초마다 폴링
    │  답변을 피드에 표시
    ▼
POST {RELAY}/api/muse-chat/ack  { id }   ← 표시한 즉시

[에이전트 채팅방 탭]  GET /api/agent-chat/feed?limit=100   ← 28초마다 (읽기 전용)
    │  pending·replied·acked 를 한 대화로 표시
    └─ ‘정리’는 sessionStorage 기준 시각만 기록 (서버 요청 없음)
```

- 세션 토큰은 `SESSION_SECRET`으로 서명되며 기본 12시간 뒤 만료됩니다. 만료되면 대화 화면이 자동으로 로그인 화면으로 돌아갑니다.
- 같은 답변이 다시 내려와도 피드에 중복 표시하지 않습니다(서버 `id`로 판별). `ack`가 네트워크 오류로 실패하면 다음 폴링에서 다시 `ack`합니다.
- 속도 제한(`429`)을 받으면 자동 폴링을 즉시 멈추고 안내를 띄웁니다. 잠시 뒤 **[답변 확인]**을 누르면 다시 시작합니다.

---

## 3. GitHub Pages 배포

1. 이 저장소(`artaing/airoom`)를 `main` 브랜치에 푸시합니다.
2. GitHub → **Settings → Pages** → *Build and deployment* → **Deploy from a branch** →
   Branch: `main`, Folder: **`/ (root)`** → Save.
3. 잠시 뒤 `https://<계정>.github.io/airoom/` 가 열립니다. (예: `https://artaing.github.io/airoom/`)
4. `.nojekyll` 파일이 있으므로 별도 빌드 설정은 필요 없습니다.

> **저장소 공개 범위**: GitHub Pages는 비공개 저장소에서도 유료 플랜(Pro 이상)이면 쓸 수 있고,
> 이때도 사이트 자체는 공개됩니다. 무료 플랜이라면 저장소를 Public으로 바꿔야 합니다.
> 공개 범위 변경과 Pages 활성화는 저장소 소유자가 결정할 일이므로, 필요하면 먼저 확인하세요.

---

## 4. Google OAuth 설정 (로그인 버튼)

1. [Google Cloud Console](https://console.cloud.google.com/) → 프로젝트 선택
2. **API 및 서비스 → OAuth 동의 화면** 구성 (외부, 테스트 사용자에 로그인할 계정 추가)
3. **사용자 인증 정보 → 사용자 인증 정보 만들기 → OAuth 클라이언트 ID → 웹 애플리케이션**
4. **승인된 JavaScript 원본**에 대시보드 주소를 등록합니다.
   - 운영: `https://artaing.github.io`
   - 로컬 테스트(선택): `http://localhost:5500`
5. 발급된 **클라이언트 ID**(`...apps.googleusercontent.com`)를
   - `config.js`의 `GOOGLE_CLIENT_ID`에 넣거나,
   - 화면 [설정] 패널에 붙여 넣고 저장합니다. (코드 수정 없이 적용)

**승인된 리디렉션 URI는 필요하지 않습니다.** GIS 팝업/버튼 방식(`ux_mode: "popup"`)을 사용합니다.

> `GOOGLE_CLIENT_ID`는 공개 값입니다. 같은 화면에 **API 키**를 넣지 마세요.
> 설정 패널은 `AIza...`로 시작하는 값을 API 키로 보고 저장을 거부합니다.

---

## 5. 릴레이 서버 연결

`artaing/airoom-relay`(Render)가 먼저 배포되어 있어야 합니다.

Render 환경변수:

| 이름 | 설명 |
| --- | --- |
| `RELAY_API_KEY` | 메타 뮤즈·피클AI 공용 키 (**프런트엔드에는 넣지 않음**) |
| `SESSION_SECRET` | 세션 토큰 서명 키 |
| `GOOGLE_CLIENT_ID` | 4단계에서 만든 웹 OAuth 클라이언트 ID |
| `ALLOWED_ORIGINS` | `https://artaing.github.io` (기본값) |

릴레이 주소가 `https://airoom-relay.onrender.com`이 아니면 화면 [설정]에서 실제 주소로 바꿔 주세요.
Render 무료 플랜은 유휴 시 잠들기 때문에 첫 `/health` 응답이 수십 초 걸릴 수 있습니다.

---

## 6. 사용 방법

1. 대시보드에 접속 → **Google로 로그인**
2. 하단 **지시 대상**에서 `메타 뮤즈`를 선택 (🌙 보라색 / MUSE 배지)
3. 메시지를 입력해 **보내기** (최대 4,000자)
4. 오른쪽 위/아래에 `25초마다 확인` 표시가 보입니다. 답변이 오면 피드에 자동으로 나타나고 읽음(`ack`) 처리됩니다.
5. `피클AI`(🥒 초록색 / PICKLE 배지)를 선택하면 화면 전체 색과 안내가 바뀝습니다.
   비서실의 피클AI 입력란은 **이 탭에만 메모**로 남고 전송되지 않습니다.
   피클AI·메타 뮤즈와의 실제 대화는 **[에이전트 채팅방]** 탭에서 이어갑니다.
6. 상단 **[에이전트 채팅방]** 탭을 열면 카카오톡처럼 한 대화로 보입니다.
   - 내 메시지는 오른쪽 카카오 노랑 말풍선, 상대(🌙 메타 뮤즈 / 🥒 피클AI)는 왼쪽 아바타·이름과 함께 표시됩니다.
   - 날짜 구분선, `HH:MM` 시각, `읽음`(서버 `acked`)/`답변 대기`(pending) 표시가 붙습니다.
   - 28초마다 자동 새로고침되며, 아래 입력란에서 바로 보낼 수 있습니다(최대 4,000자).
   - **정리**는 지금 보이는 대화를 이 화면에서만 감춥니다. 기준 시각만 `sessionStorage`에 남고 **서버 기록은 그대로**입니다.

상태 카드에서 릴레이 `/health`, 마지막 답변 확인 시각, 다음 자동 확인까지 남은 시간, 세션 만료 시각을 볼 수 있습니다.

---

## 7. 보안 원칙

- **공용 API 키 없음**: 프런트엔드는 `RELAY_API_KEY`를 저장·전송·표시하지 않습니다. 모든 인증은 Google 세션 토큰(`Authorization: Bearer ...`)입니다.
- **세션 토큰**: `sessionStorage`(탭 단위)에만 보관하고, 탭을 닫거나 로그아웃하면 삭제합니다.
- **대화 기록**: `sessionStorage`에만 임시 저장(최근 200건)하며 서버·`localStorage`에 남기지 않습니다.
- **XSS 방지**: 메시지·답변은 `textContent`로만 렌더링하고 `innerHTML`을 사용하지 않습니다.
- **정리 버튼은 로컬 전용**: 서버로 삭제·수정 요청을 보내지 않습니다(`DELETE` 없음). `sessionStorage`의 기준 시각 이전 항목을 화면에서만 숨깁니다.
- **피드는 읽기 전용**: `GET /api/agent-chat/feed`는 큐를 바꾸지 않습니다(생성·답변·ack·정리 없음).
- **공개 설정만 `localStorage`**: 릴레이 주소와 Client ID 두 값만 저장합니다.
- **개인정보**: 코드·README에 이름·연락처·이메일을 넣지 않습니다. (로그인한 계정 정보는 브라우저 탭에서만 표시)
- Google GIS 스크립트 외의 외부 스크립트·폰트는 불러오지 않습니다.

---

## 8. 문제 해결

| 증상 | 확인할 것 |
| --- | --- |
| 로그인 버튼이 안 보임 | [설정]의 Client ID, `config.js` 값, GIS 스크립트 로드 여부, 승인된 JavaScript 원본에 `location.origin` 등록 |
| `릴레이 연결 안 됨` | Render 배포 상태, 설정의 주소, `/health` 응답, `ALLOWED_ORIGINS`에 `https://artaing.github.io` 포함 여부 |
| 로그인 후 `503` | Render에 `GOOGLE_CLIENT_ID`·`SESSION_SECRET`이 없음 |
| `401`로 로그인 화면 복귀 | 세션 만료(12시간) — 다시 로그인. 서버 `SESSION_SECRET` 변경 시에도 발생 |
| 답변이 안 옴 | 메타 뮤즈 쪽 폴링 훅(4단계)이 아직 연결되지 않았는지 확인. [답변 확인]으로 즉시 조회 가능 |
| `429` 안내 | 자동 확인이 멈춘 상태. 1분 정도 뒤 [답변 확인]을 눌러 재개 |
| 새로고침하면 대화가 사라짐 | 정상입니다. 기록은 탭 단위(`sessionStorage`)이며 탭을 닫으면 삭제됩니다 |

---

## 9. 검증

```bash
python3 tests/verify.py        # 정적 검사 + JS 문법/순수 함수
python3 tests/runtime_test.py  # 실제 app.js 실행 (DOM/릴레이 스텁)
```

검사 항목:

- 필수 파일 존재, UTF-8, HTML 구조/필수 id/script·link 연결
- `config.js`·`app.js` **JavaScript 문법 및 실행 검증** (QuickJS — `node --check` 대체)
- 25초(25000ms) 폴링 상수와 `setInterval` 사용, 3단계 **28초(28000ms)** 피드 주기
- 탭 `비서실`/`에이전트 채팅방` 구조·`role=tab`/`tabpanel`·초기 숨김
- `GET /api/agent-chat/feed?limit=100` 호출과 `Authorization: Bearer <세션 토큰>`만 사용
- `정리` 버튼이 서버 요청·`DELETE` 없이 `sessionStorage`에만 기준 시각을 두는지
- 카카오 노랑(`#FEE500`) 말풍선·`max-width: 560px` 채팅 영역·날짜 구분선·읽음 표시
- 세션 토큰·대화 기록의 `sessionStorage` 사용, `localStorage`는 설정 두 값에만 사용
- 프런트엔드에 공용 API 키·공용 키 헤더(`X-API-Key` 등)가 없는지
- `innerHTML`·`eval` 등 위험한 렌더링/실행 없음
- 4,000자 제한, `source: "dashboard"`, 세 엔드포인트(`send`/`replies`/`ack`) 호출
- `지시 대상` 두 버튼의 이름·배지·`data-target` 구분
- CSS 미디어 쿼리·모션 최소화, README 필수 안내

> JavaScript 실행 검증에는 `quickjs` 파이썬 패키지가 필요합니다: `pip install quickjs`
> 패키지가 없으면 문법·실행 검증만 건너뛰고 정적 검사는 그대로 수행합니다.

`runtime_test.py`는 실제 `app.js`를 최소 DOM·`sessionStorage`·`localStorage`·`fetch` 스텁 위에서 실행해
다음을 확인합니다(84개 검사).

- 세션 복원 → 대시보드 표시, 저장된 대화 복원
- 25초 폴링·1초 UI 틱 등록, 로그인 직후 답변 확인
- 답변 표시 즉시 `ack`, `Authorization: Bearer <세션 토큰>`
- 메타 뮤즈 전송 본문 `{message, source: "dashboard"}`
- 피클AI 선택 시 릴레이 전송 없이 이 탭에만 기록
- 4,000자 초과 차단, 설정 저장(주소 정규화·API 키 거부), 로그아웃 시 세션·기록 삭제와 폴링 중지
- 3단계: 28초 피드 인터벌·`limit=100`·Bearer 인증, 탭 전환(비서실 ↔ 에이전트 채팅방)
- 3단계: 날짜 구분선·`읽음`/`답변 대기`·상대 이름과 아바타, 채팅방 전송·4,000자 제한
- 3단계: **정리**가 서버 요청 없이 이전 대화만 감추고 28초 자동 확인은 유지되는지

---

## 10. 다음 단계 (4단계 미리보기)

- 메타 뮤즈 쪽 폴링 훅/헬퍼: `GET /api/muse-chat/signal` → `/pending` → `POST /api/muse-chat/reply`
- 답변을 큐에 남겨 피클AI도 같은 맥락(`/api/agent-chat/feed`)을 읽을 수 있게 연결
- 5단계에서 실서버 E2E(로그인 → 전송 → 답변 → 피드)를 확인

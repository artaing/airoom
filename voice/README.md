# 말로 쓰기 — 개인용 AI 음성 받아쓰기 웹앱

말하면 받아쓰고, 목적에 맞게 다듬어 원터치로 복사하는 개인용 웹앱입니다.
GitHub Pages 정적 사이트로 동작하며, 별도 서버가 없습니다.

- 주소: https://artaing.github.io/airoom/voice/
- 구성: `index.html`, `styles.css`, `app.js`, `manifest.webmanifest`, `sw.js`, `icons/`

## 기능

1. **실시간 음성 받아쓰기 (무료)**
   - 브라우저 표준 Web Speech API(`ko-KR`, `continuous`, `interimResults`)를 사용합니다.
   - 마이크 버튼을 한 번 누르면 시작, 다시 누르면 멈춥니다. 받아쓴 글은 입력 칸에서 직접 고칠 수 있습니다.
   - 받아쓴 내용은 이 브라우저에 임시 저장되어 실수로 닫아도 남아 있습니다.
2. **AI 말투 다듬기 4가지 모드**
   - `깔끔하게`: 추임새·반복 제거, 자연스러운 문장 정리
   - `카톡·문자`: 짧고 읽기 편한 메시지 톤
   - `블로그 초안`: 과한 AI 티 없이 자연스러운 문단
   - `메모·할일`: 핵심 요약과 체크리스트
3. **원터치 복사 · 공유 · 최근 기록**
   - 다듬은 결과를 버튼 한 번으로 복사하고 토스트로 확인합니다.
   - `공유` 버튼은 Web Share API로 안드로이드 공유 시트(카톡·앱)를 바로 엽니다. 공유를 취소하면 조용히 닫히고, Web Share API를 지원하지 않는 브라우저에서는 클립보드 복사로 대신합니다.
   - 최근 기록은 브라우저 `localStorage`에 최대 20건 저장되며, 개별 삭제·전체 삭제가 됩니다.
4. **API 키 설정 (`localStorage` 전용)**
   - 기본 선택: **Google Gemini (무료 키)** — [Google AI Studio](https://aistudio.google.com/apikey)에서 `API 키 만들기` → 복사 → 설정 창에 붙여넣기 → 저장
   - 그 밖에 OpenAI, OpenRouter, Anthropic Claude를 고를 수 있습니다.
   - 키가 없거나 AI 호출이 실패하면 브라우저 안에서 추임새·문장 부호·줄바꿈을 정리하는 **기본 로컬 정리**로 동작합니다.
5. **PWA**
   - Android Chrome / Samsung Internet에서 메뉴 ⋮ → **홈 화면에 추가**로 설치할 수 있습니다.
   - 라이트/다크 모드(기기 설정 따름 + 수동 전환)를 지원합니다.

## 개인정보·보안

- 이 저장소는 공개(Public) 저장소입니다. 이 폴더의 코드에는 개인정보나 실제 API 키가 들어 있지 않습니다.
- API 키와 기록은 사용자의 브라우저 `localStorage`에만 저장되며, GitHub에 올라가지 않습니다.
- AI 호출은 브라우저에서 사용자가 고른 제공자 API로 직접 전송됩니다(중간 서버 없음).
- 음성 인식은 브라우저의 Web Speech API가 처리합니다(Chrome에서는 브라우저가 음성 인식 서비스를 이용).

## 로컬 확인

정적 파일이므로 아무 정적 서버에서 열면 됩니다.

```bash
python3 -m http.server 8080 -d voice
# http://localhost:8080/
```

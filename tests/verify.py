#!/usr/bin/env python3
"""AI Room 비서실 대시보드(2단계) 검증 스크립트.

실행:
    python3 tests/verify.py

- 정적 검사: 파일 구성, HTML 구조/ID, JS 위험 패턴, 비밀값 혼입, CSS/README
- 실행 검사: QuickJS로 config.js · app.js 문법 및 순수 함수 동작 확인
  (node --check 대체. `pip install quickjs` 필요, 없으면 실행 검사만 건너뜀)
"""

from __future__ import annotations

import html.parser
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RESULTS: list[tuple[str, str, str]] = []


def record(status: str, name: str, detail: str = "") -> None:
    RESULTS.append((status, name, detail))


def check(name: str, condition, detail: str = "") -> bool:
    if condition:
        record("PASS", name)
        return True
    record("FAIL", name, detail if isinstance(detail, str) else str(detail))
    return False


def skip(name: str, detail: str = "") -> None:
    record("SKIP", name, detail)


def read(path: str) -> str:
    return (ROOT / path).read_text(encoding="utf-8")


# ─────────────────────────── 파일 구성 ───────────────────────────

REQUIRED_FILES = [
    "index.html",
    "styles.css",
    "app.js",
    "config.js",
    "README.md",
    ".nojekyll",
    "tests/verify.py",
]

for relative in REQUIRED_FILES:
    path = ROOT / relative
    if not path.is_file():
        record("FAIL", f"필수 파일: {relative}", "파일이 없습니다")
        continue
    try:
        text = path.read_text(encoding="utf-8")
    except UnicodeDecodeError:
        record("FAIL", f"UTF-8 인코딩: {relative}")
        continue
    record("PASS", f"필수 파일: {relative}", f"{len(text)}자")

if not all((ROOT / name).is_file() for name in REQUIRED_FILES):
    print("필수 파일이 없어 검사를 중단합니다.")
    for status, name, detail in RESULTS:
        print(f"[{status}] {name} {detail}")
    sys.exit(1)

html_src = read("index.html")
css_src = read("styles.css")
app_src = read("app.js")
config_src = read("config.js")
readme_src = read("README.md")

# ─────────────────────────── HTML 구조 ───────────────────────────

VOID_TAGS = {
    "area", "base", "br", "col", "embed", "hr", "img", "input",
    "link", "meta", "param", "source", "track", "wbr",
}


class PageParser(html.parser.HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.ids: list[str] = []
        self.attrs: dict[str, dict[str, str | None]] = {}
        self.stack: list[tuple[str, tuple[int, int]]] = []
        self.balance_errors: list[str] = []

    def handle_starttag(self, tag, attrs):
        self._start(tag, attrs, False)

    def handle_startendtag(self, tag, attrs):
        self._start(tag, attrs, True)

    def _start(self, tag, attrs, self_closing: bool) -> None:
        data = dict(attrs)
        element_id = data.get("id")
        if element_id:
            self.ids.append(element_id)
            self.attrs[element_id] = data
        if tag not in VOID_TAGS and not self_closing:
            self.stack.append((tag, self.getpos()))

    def handle_endtag(self, tag):
        if tag in VOID_TAGS:
            return
        if not self.stack:
            self.balance_errors.append(f"</{tag}> at {self.getpos()}: 열린 태그 없음")
            return
        opened, position = self.stack.pop()
        if opened != tag:
            self.balance_errors.append(
                f"</{tag}> at {self.getpos()}: <{opened}> (opened {position})와 불일치"
            )


parser = PageParser()
parser.feed(html_src)

check("HTML DOCTYPE", html_src.lstrip().lower().startswith("<!doctype html>"))
check("HTML lang=ko", re.search(r'<html[^>]*\blang="ko"', html_src) is not None)
check("HTML charset utf-8", re.search(r'<meta[^>]*charset="utf-8"', html_src, re.I) is not None)
check("HTML viewport", re.search(r'<meta[^>]*name="viewport"', html_src) is not None)
check("HTML title", "<title>AI Room" in html_src)
check("HTML 태그 균형", not parser.balance_errors, "; ".join(parser.balance_errors[:4]))

duplicated = sorted({value for value in parser.ids if parser.ids.count(value) > 1})
check("HTML id 중복 없음", not duplicated, f"중복: {duplicated}")

check("styles.css 연결", 'href="styles.css"' in html_src)
check("config.js 연결", 'src="config.js"' in html_src)
check("app.js 연결", 'src="app.js"' in html_src)
check("config.js가 app.js보다 먼저", html_src.find('src="config.js"') < html_src.find('src="app.js"'))
check("Google GIS 스크립트", "https://accounts.google.com/gsi/client" in html_src)
check("GIS 스크립트 defer/async", re.search(r'<script[^>]*gsi/client[^>]*(async|defer)', html_src) is not None)

scripts = re.findall(r"<script\b([^>]*)>(.*?)</script>", html_src, re.S | re.I)
inline_scripts = [body.strip() for _, body in scripts if body.strip()]
check("인라인 스크립트 없음", not inline_scripts, f"{len(inline_scripts)}개 발견")
check(
    "script src는 https 또는 상대경로",
    all(
        (re.search(r'src="([^"]+)"', attrs) is None)
        or re.search(r'src="([^"]+)"', attrs).group(1).startswith(("https://", "./", "/"))
        or not re.search(r"src=\"https?://", attrs, re.I)
        for attrs, _ in scripts
    ),
)

check(
    "인라인 이벤트 핸들러 없음",
    re.search(r"\son[a-z]+\s*=", html_src, re.I) is None,
)

# app.js가 참조하는 DOM id가 HTML에 모두 존재하는지
referenced_ids = set(re.findall(r"document\.getElementById\('([^']+)'\)", app_src))
missing_ids = sorted(referenced_ids - set(parser.ids))
check("app.js 참조 id가 모두 존재", not missing_ids, f"없음: {missing_ids}")

REQUIRED_IDS = [
    "login-view", "google-button", "login-message", "app-view", "feed",
    "composer", "message", "send-btn", "target-pickle", "target-muse",
    "poll-pill", "refresh-replies", "notice", "settings-dialog",
    "setting-relay", "setting-client", "relay-status-text", "poll-next",
    "session-email", "health-btn",
]
check("핵심 UI id 존재", all(element_id in parser.ids for element_id in REQUIRED_IDS))

pickle_attrs = parser.attrs.get("target-pickle", {})
muse_attrs = parser.attrs.get("target-muse", {})
check("피클AI 버튼 data-target", pickle_attrs.get("data-target") == "pickle")
check("메타 뮤즈 버튼 data-target", muse_attrs.get("data-target") == "muse")
check("피클AI aria-pressed", pickle_attrs.get("aria-pressed") is not None)
check("메타 뮤즈 aria-pressed", muse_attrs.get("aria-pressed") is not None)
check("피클AI 이름·배지", "피클AI" in html_src and "PICKLE" in html_src)
check("메타 뮤즈 이름·배지", "메타 뮤즈" in html_src and "MUSE" in html_src)
check("메시지 4,000자 제한(maxlength)", re.search(r'id="message"[^>]*maxlength="4000"', html_src) is not None)
check("지시 대상 라벨", "지시 대상" in html_src)
check("로그인 화면 초기 표시", re.search(r'id="login-view"', html_src) is not None)
check("대시보드 초기 숨김", re.search(r'id="app-view"[^>]*\bhidden\b', html_src) is not None)

# ─────────────────────────── 설정 파일 ───────────────────────────

check("config.js RELAY_BASE_URL", "RELAY_BASE_URL" in config_src)
check("config.js GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_ID" in config_src)
check("config.js 공개 객체", "window.AIROOM_CONFIG" in config_src)
relay_default = re.search(r'RELAY_BASE_URL:\s*"([^"]*)"', config_src)
check("기본 릴레이 주소 https", bool(relay_default) and relay_default.group(1).startswith("https://"))
client_default = re.search(r'GOOGLE_CLIENT_ID:\s*"([^"]*)"', config_src)
client_value = client_default.group(1) if client_default else "?"
check(
    "기본 Client ID는 비어 있거나 정상 형식",
    client_value == "" or bool(re.search(r"\.apps\.googleusercontent\.com$", client_value)),
    client_value,
)

# ─────────────────────────── JavaScript 문법/실행 ───────────────────────────

try:
    import quickjs  # type: ignore
except ImportError:  # pragma: no cover - optional dependency
    quickjs = None

if quickjs is None:
    skip("JS 문법 검사", "pip install quickjs 필요")
    skip("JS 순수 함수 실행 검사", "pip install quickjs 필요")
else:
    context = quickjs.Context()
    context.eval("globalThis.window = globalThis; globalThis.location = { origin: 'https://artaing.github.io' };")

    config_ok = True
    try:
        context.eval(config_src)
        record("PASS", "config.js 문법")
    except Exception as exc:  # noqa: BLE001 - quickjs 오류 표면화
        config_ok = False
        record("FAIL", "config.js 문법", str(exc))

    app_ok = True
    try:
        context.eval(app_src)
        record("PASS", "app.js 문법")
    except Exception as exc:  # noqa: BLE001
        app_ok = False
        record("FAIL", "app.js 문법", str(exc))

    if config_ok and app_ok:
        harness = r"""
        (function () {
          var A = globalThis.AIROOM;
          if (!A) return JSON.stringify({ has: false });
          var long4000 = new Array(4001).join('x');
          var long4001 = long4000 + 'x';
          return JSON.stringify({
            has: true,
            poll: String(A.POLL_INTERVAL_MS),
            max: A.MAX_CHARS,
            base_bare: A.normalizeBaseUrl('airoom-relay.onrender.com/'),
            base_full: A.normalizeBaseUrl('https://airoom-relay.onrender.com/?x=1#y'),
            base_bad: A.normalizeBaseUrl('ftp://example.com'),
            base_empty: A.normalizeBaseUrl('   '),
            vm_empty: A.validateMessage('   ').ok,
            vm_max: A.validateMessage(long4000).ok,
            vm_max_len: A.validateMessage(long4000).value.length,
            vm_over: A.validateMessage(long4001).ok,
            vm_trim: A.validateMessage('  안녕  ').value,
            payload: A.buildSendPayload('hi'),
            clock: A.formatClock('2026-12-13T13:05:00Z'),
            muse_name: A.TARGETS.muse.name,
            pickle_name: A.TARGETS.pickle.name,
            muse_badge: A.TARGETS.muse.badge,
            pickle_badge: A.TARGETS.pickle.badge,
            icons_distinct: A.TARGETS.muse.icon !== A.TARGETS.pickle.icon,
            session_key: A.STORAGE_KEYS.session,
            feed_key: A.STORAGE_KEYS.feed,
            settings_key: A.STORAGE_KEYS.settings
          });
        })();
        """
        raw = context.eval(harness)
        data = json.loads(raw)

        check("app.js 테스트 훅(AIROOM)", data.get("has") is True)
        check("폴링 주기 25000ms", data.get("poll") == "25000", str(data.get("poll")))
        check("메시지 상한 4000자", data.get("max") == 4000)
        check("릴레이 주소 정규화(스킴 보완)", data.get("base_bare") == "https://airoom-relay.onrender.com")
        check("릴레이 주소 정규화(쿼리/슬래시 제거)", data.get("base_full") == "https://airoom-relay.onrender.com")
        check("릴레이 주소 정규화(비 http 거부)", data.get("base_bad") == "")
        check("릴레이 주소 정규화(빈 값)", data.get("base_empty") == "")
        check("빈 메시지 거부", data.get("vm_empty") is False)
        check("4000자 허용", data.get("vm_max") is True and data.get("vm_max_len") == 4000)
        check("4001자 거부", data.get("vm_over") is False)
        check("메시지 앞뒤 공백 제거", data.get("vm_trim") == "안녕")
        payload = data.get("payload") or {}
        check("send 본문 {message, source: dashboard}", payload.get("source") == "dashboard" and payload.get("message") == "hi")
        check("시각 표시 HH:MM", bool(re.fullmatch(r"\d{2}:\d{2}", str(data.get("clock")))), str(data.get("clock")))
        check("지시 대상 이름 구분", data.get("muse_name") == "메타 뮤즈" and data.get("pickle_name") == "피클AI")
        check("지시 대상 배지 구분", data.get("muse_badge") == "MUSE" and data.get("pickle_badge") == "PICKLE")
        check("지시 대상 아이콘 구분", data.get("icons_distinct") is True)
        check(
            "저장 키 분리(session/feed/settings)",
            len({data.get("session_key"), data.get("feed_key"), data.get("settings_key")}) == 3,
        )

# ─────────────────────────── app.js 정적 규칙 ───────────────────────────

def section(start: str, end: str) -> str:
    left = app_src.find(start)
    right = app_src.find(end, left + 1) if left >= 0 else -1
    if left < 0:
        return ""
    return app_src[left:right if right > 0 else len(app_src)]

check("25초 상수 선언", re.search(r"POLL_INTERVAL_MS\s*=\s*25000\b", app_src) is not None)
check(
    "25초 setInterval 폴링",
    re.search(r"setInterval\(function \(\) \{\s*pollReplies\('auto'\);", app_src) is not None
    and re.search(r"\},\s*POLL_INTERVAL_MS\);", app_src) is not None,
)
check("로그인 후 폴링 시작", "startPolling();" in section("function enterApp(", "function showLogin("))
check("세션 없으면 폴링 중단", "stopPolling();" in section("function clearSession(", "function handleSessionExpired("))

for endpoint in ("/api/auth/google", "/api/muse-chat/send", "/api/muse-chat/replies", "/api/muse-chat/ack", "/health"):
    check(f"엔드포인트 사용: {endpoint}", endpoint in app_src)

check("Google ID 토큰 교환 본문", "credential: response.credential" in app_src)
check("세션 토큰만 Bearer 인증", re.search(r"headers\.Authorization = 'Bearer ' \+ state\.session\.token;", app_src) is not None)
check("Authorization 헤더 한 곳에서만", len(re.findall(r"\.Authorization\s*=", app_src)) == 1)
check("fetch credentials omit", "credentials: 'omit'" in app_src)

show_reply = section("function showReply(", "function ackReply(")
check("답변 표시 후 즉시 ack", "return ackReply(serverId);" in show_reply)
check(
    "ack는 피드 추가 뒤",
    show_reply.find("addItem('muse'") >= 0
    and show_reply.find("return ackReply(serverId);") > show_reply.find("addItem('muse'"),
)
check("답변 중복 방지", "findByServerId('muse', serverId)" in show_reply)
check("답변 정렬(시간순)", "items.sort(" in app_src)
check("429 시 자동 확인 중지", "pauseForRateLimit();" in section("function pollReplies(", "function showReply("))

check("세션 토큰 sessionStorage 저장", "writeJSON('session', STORAGE_KEYS.session, session)" in app_src)
check("대화 기록 sessionStorage 저장", "writeJSON('session', STORAGE_KEYS.feed, state.feed)" in app_src)
check("sessionStorage 사용", "window.sessionStorage" in app_src)
check("localStorage 사용", "window.localStorage" in app_src)

local_calls = re.findall(r"(?:readJSON|writeJSON|removeJSON)\('local',\s*([^)]+)\)", app_src)
check("localStorage는 설정에만 사용", bool(local_calls) and all("STORAGE_KEYS.settings" in call for call in local_calls),
      f"호출: {local_calls}")
check("토큰을 localStorage에 저장하지 않음", "localStorage.setItem" not in app_src)

check("메시지 4000자 검증", "MAX_CHARS = 4000" in app_src and "validateMessage(" in app_src)
check("대화 기록 200건 제한", "FEED_LIMIT = 200" in app_src)
check("지시 대상 상태 반영", "document.body.dataset.target = key" in app_src)
check("피클AI는 전송하지 않음", "function sendLocalMemo(" in app_src and "addItem('pickle'" in app_src)

DANGEROUS = {
    "innerHTML": r"\.innerHTML\s*=",
    "outerHTML": r"\.outerHTML\s*=",
    "insertAdjacentHTML": r"insertAdjacentHTML",
    "document.write": r"document\.write\s*\(",
    "eval": r"(?<![\w.])eval\s*\(",
    "new Function": r"new\s+Function\s*\(",
}
for label, pattern in DANGEROUS.items():
    check(f"위험 패턴 없음: {label}", re.search(pattern, app_src) is None)

check("공용 키 헤더 없음", re.search(r"['\"]X-(?:API|Office|Bridge)-Key['\"]", app_src, re.I) is None)
check("쿼리 key= 인증 없음", re.search(r"[?&]key=", app_src) is None)
check("RELAY_API_KEY 값 대입 없음", re.search(r"RELAY_API_KEY\s*[:=]\s*['\"][^'\"]+['\"]", app_src) is None)
check("콘솔에 토큰/본문 출력 없음", "console.log" not in app_src and "console.error" not in app_src)

# ─────────────────────────── CSS ───────────────────────────

check("CSS 중괄호 균형", css_src.count("{") == css_src.count("}"))
check("CSS 미디어 쿼리", "@media" in css_src)
check("CSS 모션 최소화", "prefers-reduced-motion" in css_src)
check("CSS 지시 대상 색상 분리", 'body[data-target="pickle"]' in css_src and "--muse:" in css_src and "--pickle:" in css_src)
check("CSS 대상 버튼 스타일", ".target-btn" in css_src and 'aria-pressed="true"' in css_src)
check("CSS 반응형 레이아웃", "grid-template-columns" in css_src)
check("CSS 모바일 분기", re.search(r"@media \(max-width: 720px\)", css_src) is not None)
check("CSS 토스트/피드", ".toast" in css_src and ".feed" in css_src)

# ─────────────────────────── README ───────────────────────────

for keyword in ("GitHub Pages", "Google Cloud Console", "승인된 JavaScript 원본", "RELAY_API_KEY",
                "sessionStorage", "25초", "3단계", "pip install quickjs"):
    check(f"README 언급: {keyword}", keyword in readme_src)
check("README에 공용 키 금지 안내", "공용 API 키" in readme_src)
check("README에 2단계 범위 명시", "2단계" in readme_src and "에이전트 채팅방" in readme_src)

# ─────────────────────────── 저장소 전체 비밀값 스캔 ───────────────────────────

repo_files = [
    path for path in ROOT.rglob("*")
    if path.is_file() and ".git" not in path.parts and path.name != "verify.py"
]
secret_patterns = {
    "RELAY_API_KEY 대입": r"RELAY_API_KEY\s*[:=]\s*['\"][^'\"]+['\"]",
    "Google API 키(AIza...)": r"AIza[0-9A-Za-z_\-]{30,}",
    "JWT 형태 문자열": r"eyJ[A-Za-z0-9_\-]{20,}\.",
    "40자 이상 16진수 키": r"\b[0-9a-f]{40,}\b",
    "Bearer + 긴 토큰": r"Bearer\s+[A-Za-z0-9_\-\.]{30,}",
    "개인 이메일(gmail 등)": r"@(?:gmail|naver|daum|hanmail|kakao)\.com",
    "휴대폰 번호": r"\b01[016789]-?\d{3,4}-?\d{4}\b",
}
leaks: list[str] = []
for path in repo_files:
    try:
        content = path.read_text(encoding="utf-8")
    except (UnicodeDecodeError, OSError):
        continue
    for label, pattern in secret_patterns.items():
        match = re.search(pattern, content)
        if match:
            leaks.append(f"{path.relative_to(ROOT)}: {label} ({match.group(0)[:12]}…)")
check("저장소에 비밀값/개인정보 없음", not leaks, "; ".join(leaks[:5]))

# ─────────────────────────── 결과 ───────────────────────────

status_order = {"FAIL": 0, "SKIP": 1, "PASS": 2}
for status, name, detail in RESULTS:
    suffix = f" — {detail}" if detail else ""
    print(f"[{status}] {name}{suffix}")

failures = [item for item in RESULTS if item[0] == "FAIL"]
skips = [item for item in RESULTS if item[0] == "SKIP"]
print()
print(f"총 {len(RESULTS)}개 검사 · 통과 {len(RESULTS) - len(failures) - len(skips)} · 실패 {len(failures)} · 건너뜀 {len(skips)}")
sys.exit(1 if failures else 0)

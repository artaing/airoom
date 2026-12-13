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
    # 3단계 — 상단 탭과 에이전트 채팅방
    "tab-office", "tab-agents", "panel-office", "panel-agents",
    "agent-feed", "agent-composer", "agent-message", "agent-send",
    "agent-clear", "agent-refresh", "agent-poll-pill", "agent-poll-text",
    "agent-char-count",
]
check("핵심 UI id 존재", all(element_id in parser.ids for element_id in REQUIRED_IDS))

# ── 3단계: 상단 탭 ──
check("상단 탭 2개(role=tab)", html_src.count('role="tab"') == 2)
check("탭 목록 role=tablist", 'role="tablist"' in html_src)
check(
    "탭 aria-controls 연결",
    parser.attrs.get("tab-office", {}).get("aria-controls") == "panel-office"
    and parser.attrs.get("tab-agents", {}).get("aria-controls") == "panel-agents",
)
check(
    "기본 선택 탭은 비서실",
    parser.attrs.get("tab-office", {}).get("aria-selected") == "true"
    and parser.attrs.get("tab-agents", {}).get("aria-selected") == "false",
)
check("비서실 탭 이름", ">비서실<" in html_src)
check("에이전트 채팅방 탭 이름", ">에이전트 채팅방<" in html_src)
check("비서실 패널 role=tabpanel", parser.attrs.get("panel-office", {}).get("role") == "tabpanel")
check("에이전트 패널 role=tabpanel", parser.attrs.get("panel-agents", {}).get("role") == "tabpanel")
check("에이전트 패널 초기 숨김", re.search(r'id="panel-agents"[^>]*\bhidden\b', html_src) is not None)
check("비서실 패널 초기 표시", re.search(r'id="panel-office"[^>]*\bhidden\b', html_src) is None)

# ── 3단계: 에이전트 채팅방 UI ──
check("에이전트 메시지 4,000자 제한", re.search(r'id="agent-message"[^>]*maxlength="4000"', html_src) is not None)
check("에이전트 전송 버튼",
      re.search(r'<button[^>]*type="submit"[^>]*id="agent-send"', html_src) is not None
      or re.search(r'<button[^>]*id="agent-send"[^>]*type="submit"', html_src) is not None)
check("정리 버튼", 'id="agent-clear"' in html_src and '>정리</button>' in html_src)
check(
    "정리 버튼은 화면에서만 지운다고 안내",
    re.search(r'id="agent-clear"[^>]*title="[^"]*이 화면에서만', html_src) is not None,
)
check("새로고침 버튼", 'id="agent-refresh"' in html_src)
check("28초 새로고침 표시", "28초" in html_src)
check("날짜·시간 표시 영역", 'id="agent-feed"' in html_src and 'class="agent-feed"' in html_src)
check("두 에이전트 이름 병기", "메타 뮤즈" in html_src and "피클AI" in html_src)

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
          var timelineItems = [
            { id: 'mc_a', message: '첫 지시', source: 'dashboard', status: 'replied', created_at: '2026-12-13T13:00:00Z', reply: '첫 답변', replied_at: '2026-12-13T13:00:20Z', acked: true },
            { id: 'mc_b', message: '두 번째 지시', source: 'dashboard', status: 'pending', created_at: '2026-12-13T13:05:00Z', reply: null, replied_at: null, acked: false },
            { id: 'mc_c', message: '피클에게', source: 'pickle', status: 'replied', created_at: '2026-12-13T13:06:00Z', reply: '피클 답변', replied_at: '2026-12-13T13:06:10Z', acked: false }
          ];
          var tl = A.buildAgentTimeline(timelineItems);
          return JSON.stringify({
            has: true,
            poll: String(A.POLL_INTERVAL_MS),
            feed_poll: String(A.FEED_POLL_INTERVAL_MS),
            agent_limit: A.AGENT_LIMIT,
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
            settings_key: A.STORAGE_KEYS.settings,
            clear_key: A.STORAGE_KEYS.agentClear,
            cp_dashboard: A.counterpartFor('dashboard'),
            cp_pickle: A.counterpartFor('pickle'),
            cp_pickle_upper: A.counterpartFor('PICKLE-AI'),
            cp_muse: A.counterpartFor('muse'),
            tl_len: tl.length,
            tl_roles: tl.map(function (e) { return e.role; }).join(','),
            tl_texts: tl.map(function (e) { return e.text; }).join('|'),
            clipped_len: A.clipAgentTimeline(tl, '2026-12-13T13:04:00Z').length,
            clipped_none: A.clipAgentTimeline(tl, '').length,
            clipped_all: A.clipAgentTimeline(tl, '2026-12-13T13:06:10Z').length,
            status_pending: A.agentStatus({ status: 'pending', acked: false }).text,
            status_read: A.agentStatus({ status: 'replied', acked: true }).text,
            status_replied: A.agentStatus({ status: 'replied', acked: false }).text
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

        # ── 3단계 — 28초 피드 · 대화 타임라인 순수 함수 ──
        check("에이전트 피드 주기 28000ms", data.get("feed_poll") == "28000", str(data.get("feed_poll")))
        check("피드 limit 100", data.get("agent_limit") == 100)
        check("상대 판별: dashboard → 메타 뮤즈", data.get("cp_dashboard") == "muse")
        check("상대 판별: pickle → 피클AI", data.get("cp_pickle") == "pickle")
        check("상대 판별: PICKLE-AI → 피클AI", data.get("cp_pickle_upper") == "pickle")
        check("상대 판별: muse → 메타 뮤즈", data.get("cp_muse") == "muse")
        check("타임라인: 지시/답변 5건 펼침", data.get("tl_len") == 5, str(data.get("tl_len")))
        check(
            "타임라인: 역할 순서(user/muse/user/user/pickle)",
            data.get("tl_roles") == "user,muse,user,user,pickle",
            str(data.get("tl_roles")),
        )
        check(
            "타임라인: 시간순 정렬",
            data.get("tl_texts") == "첫 지시|첫 답변|두 번째 지시|피클에게|피클 답변",
            str(data.get("tl_texts")),
        )
        check("정리: 기준 이전 항목 감춤", data.get("clipped_len") == 3, str(data.get("clipped_len")))
        check("정리: 기준 없으면 전부 표시", data.get("clipped_none") == 5)
        check("정리: 최신 시각 기준이면 전부 감춤", data.get("clipped_all") == 0)
        check("상태: 대기 중 → 답변 대기", data.get("status_pending") == "답변 대기")
        check("상태: acked → 읽음", data.get("status_read") == "읽음")
        check("상태: 답변만 온 경우 → 답변 도착", data.get("status_replied") == "답변 도착")
        check("정리 기준 저장 키(sessionStorage)", isinstance(data.get("clear_key"), str) and "airoom." in data.get("clear_key"))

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

# ── 3단계: 에이전트 채팅방 ──
check("28초 피드 상수", re.search(r"FEED_POLL_INTERVAL_MS\s*=\s*28000\b", app_src) is not None)
check(
    "28초 setInterval 새로고침",
    re.search(
        r"setInterval\(function \(\) \{\s*pollAgentFeed\('auto'\);\s*\},\s*FEED_POLL_INTERVAL_MS\);",
        app_src,
    )
    is not None,
)
check("피드 엔드포인트 사용", "/api/agent-chat/feed" in app_src)
check(
    "피드 limit 전달",
    re.search(r"api\('/api/agent-chat/feed\?limit=' \+ AGENT_LIMIT\)", app_src) is not None,
)
check("로그인 후 에이전트 폴링 시작", "startAgentPolling();" in section("function enterApp(", "function showLogin("))
check("세션 없으면 에이전트 폴링 중단", "stopAgentPolling();" in section("function clearSession(", "function handleSessionExpired("))
check("로그아웃 시 세션·기록과 함께 폴링 중단", "stopAgentPolling();" in section("function clearSession(", "function handleSessionExpired(") and "removeJSON('session', STORAGE_KEYS.agentClear)" in app_src)

clear_view = section("function clearAgentView(", "function submitAgentComposer(")
check("정리 버튼 존재", "function clearAgentView(" in app_src)
check("정리 버튼은 서버 요청 없음", clear_view and "api(" not in clear_view)
check("정리 기준 시각을 sessionStorage에 저장", "writeJSON('session', STORAGE_KEYS.agentClear" in clear_view)
check("정리 안내: 화면에서만", "이 화면에서만" in clear_view)
check("삭제 요청(DELETE) 없음", "DELETE" not in app_src)
check("탭 전환 함수", "function setView(" in app_src and "UI.panelAgents.hidden" in app_src)
check("비서실·에이전트 탭 이벤트", "UI.tabAgents.addEventListener('click'" in app_src and "UI.tabOffice.addEventListener('click'" in app_src)
check("읽음 표시 구현", "'읽음'" in app_src)
check("답변 대기 표시", "'답변 대기'" in app_src)
check("날짜 라벨 재사용", "formatDayLabel(entry.at)" in app_src)
check("에이전트 피드 textContent 렌더", "UI.agentFeed.textContent = ''" in app_src)
check("대화 타임라인 사용", "buildAgentTimeline(" in app_src and "clipAgentTimeline(" in app_src)
check("에이전트 입력 4,000자 검증", "validateMessage(UI.agentMessage.value)" in app_src)
check("에이전트 전송 본문 재사용", "buildSendPayload(check.value)" in app_src)
check("에이전트 피드 요청도 세션 토큰(api 헬퍼)", "api('/api/agent-chat/feed" in app_src)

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

# ── 3단계: 에이전트 채팅방 스타일 ──
check("CSS 카카오 노랑 #FEE500", "#FEE500" in css_src)
check(
    "CSS 에이전트 채팅 max-width 560px",
    re.search(r"\.agent-chat\s*\{[^}]*max-width:\s*560px", css_src, re.S) is not None,
)
check("CSS 채팅 영역 가운데 정렬", re.search(r"\.agent-chat\s*\{[^}]*margin:\s*0 auto", css_src, re.S) is not None)
check(
    "CSS 내 메시지 오른쪽 정렬",
    re.search(r"\.agent-msg\.is-user\s*\{[^}]*justify-content:\s*flex-end", css_src) is not None,
)
check(
    "CSS 상대 메시지 왼쪽 정렬",
    re.search(r"\.agent-msg\.is-peer\s*\{[^}]*justify-content:\s*flex-start", css_src) is not None,
)
check(
    "CSS 내 말풍선 카카오 노랑",
    re.search(r"\.agent-msg\.is-user \.agent-bubble\s*\{[^}]*background:\s*var\(--kakao\)", css_src) is not None,
)
check("CSS 상대 아바타·이름", ".agent-avatar" in css_src and ".agent-name" in css_src)
check("CSS 날짜 구분선", ".agent-day" in css_src)
check("CSS 정리 구분선", ".agent-clear-mark" in css_src)
check("CSS 피드 스크롤", re.search(r"\.agent-feed\s*\{[^}]*overflow-y:\s*auto", css_src, re.S) is not None)
check("CSS 탭 스타일", ".tab-btn" in css_src and 'aria-selected="true"' in css_src)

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

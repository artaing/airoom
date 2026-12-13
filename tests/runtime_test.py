#!/usr/bin/env python3
"""AI Room 비서실 대시보드 — 런타임(행동) 검증.

QuickJS 위에 최소 DOM/스토리지/fetch 스텁을 올리고 실제 app.js를 실행해
로그인 상태 진입 → 피드 렌더 → 전송 → 25초 폴링/ack → 지시 대상 전환 →
4,000자 제한 → 설정 저장 → 로그아웃까지 확인합니다.

실행: python3 tests/runtime_test.py   (pip install quickjs 필요)
"""

from __future__ import annotations

import html.parser
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

try:
    import quickjs  # type: ignore
except ImportError:
    print("[SKIP] quickjs가 없습니다. `pip install quickjs` 후 다시 실행하세요.")
    sys.exit(0)

html_src = (ROOT / "index.html").read_text(encoding="utf-8")
app_src = (ROOT / "app.js").read_text(encoding="utf-8")
config_src = (ROOT / "config.js").read_text(encoding="utf-8")

# index.html의 모든 id를 DOM 스텁에 만든다.
ids = re.findall(r'\bid="([^"]+)"', html_src)
assert len(ids) == len(set(ids)), "index.html에 중복 id가 있습니다"

PRELUDE = r"""
(function () {
  'use strict';
  globalThis.window = globalThis;

  function ClassList(node) { this.node = node; }
  ClassList.prototype._tokens = function () {
    return String(this.node._className || '').split(/\s+/).filter(function (t) { return t; });
  };
  ClassList.prototype.add = function () {
    var tokens = this._tokens();
    for (var i = 0; i < arguments.length; i++) {
      if (tokens.indexOf(arguments[i]) < 0) tokens.push(arguments[i]);
    }
    this.node._className = tokens.join(' ');
  };
  ClassList.prototype.remove = function () {
    var remove = Array.prototype.slice.call(arguments);
    this.node._className = this._tokens().filter(function (token) {
      return remove.indexOf(token) < 0;
    }).join(' ');
  };
  ClassList.prototype.contains = function (name) {
    return this._tokens().indexOf(name) >= 0;
  };

  function Element(tag) {
    this.tagName = String(tag || 'div').toUpperCase();
    this.id = '';
    this.children = [];
    this.parentNode = null;
    this._className = '';
    this._text = '';
    this.attributes = {};
    this.listeners = {};
    this.style = {};
    this.dataset = {};
    this.hidden = false;
    this.open = false;
    this.value = '';
    this.disabled = false;
    this.title = '';
    this.scrollTop = 0;
    this.scrollHeight = 120;
    this.classList = new ClassList(this);
  }
  Object.defineProperty(Element.prototype, 'className', {
    get: function () { return this._className; },
    set: function (value) { this._className = String(value); }
  });
  Object.defineProperty(Element.prototype, 'textContent', {
    get: function () {
      var text = this._text || '';
      for (var i = 0; i < this.children.length; i++) {
        text += this.children[i].textContent || '';
      }
      return text;
    },
    set: function (value) {
      this._text = String(value == null ? '' : value);
      this.children.length = 0;
    }
  });
  Element.prototype.appendChild = function (child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  };
  Element.prototype.remove = function () {
    if (!this.parentNode) return;
    var index = this.parentNode.children.indexOf(this);
    if (index >= 0) this.parentNode.children.splice(index, 1);
    this.parentNode = null;
  };
  Element.prototype.querySelector = function (selector) {
    var byClass = selector.charAt(0) === '.';
    var want = selector.slice(1);
    function walk(node) {
      for (var i = 0; i < node.children.length; i++) {
        var child = node.children[i];
        if (byClass) {
          if ((' ' + child._className + ' ').indexOf(' ' + want + ' ') >= 0) return child;
        } else if (child.id === want) {
          return child;
        }
        var found = walk(child);
        if (found) return found;
      }
      return null;
    }
    return walk(this);
  };
  Element.prototype.setAttribute = function (name, value) { this.attributes[name] = String(value); };
  Element.prototype.getAttribute = function (name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null;
  };
  Element.prototype.removeAttribute = function (name) { delete this.attributes[name]; };
  Element.prototype.addEventListener = function (type, handler) {
    if (!this.listeners[type]) this.listeners[type] = [];
    this.listeners[type].push(handler);
  };
  Element.prototype.focus = function () {};
  Element.prototype.select = function () {};
  Element.prototype.showModal = function () { this.open = true; };
  Element.prototype.close = function () { this.open = false; };
  Element.prototype.getBoundingClientRect = function () { return { width: 300, height: 44 }; };

  var elementMap = {};
  var idList = __IDS__;
  var body = new Element('body');
  var document = {
    readyState: 'complete',
    title: 'AI Room · 비서실 대시보드',
    body: body,
    documentElement: new Element('html'),
    listeners: {},
    getElementById: function (elementId) {
      return Object.prototype.hasOwnProperty.call(elementMap, elementId) ? elementMap[elementId] : null;
    },
    createElement: function (tag) { return new Element(tag); },
    addEventListener: function (type, handler) {
      if (!this.listeners[type]) this.listeners[type] = [];
      this.listeners[type].push(handler);
    }
  };
  idList.forEach(function (elementId) { var node = new Element('div'); node.id = elementId; elementMap[elementId] = node; });
  ['message', 'setting-relay', 'setting-client'].forEach(function (elementId) {
    elementMap[elementId].tagName = 'TEXTAREA';
  });
  ['composer', 'settings-form'].forEach(function (elementId) { elementMap[elementId].tagName = 'FORM'; });
  ['target-pickle', 'target-muse', 'send-btn', 'settings-btn', 'logout-btn'].forEach(function (elementId) {
    elementMap[elementId].tagName = 'BUTTON';
  });
  elementMap['settings-dialog'].tagName = 'DIALOG';

  function Storage() { this.data = {}; }
  Storage.prototype.getItem = function (key) {
    return Object.prototype.hasOwnProperty.call(this.data, key) ? this.data[key] : null;
  };
  Storage.prototype.setItem = function (key, value) { this.data[key] = String(value); };
  Storage.prototype.removeItem = function (key) { delete this.data[key]; };
  var sessionStorage = new Storage();
  var localStorage = new Storage();

  var calls = [];
  var acks = [];
  var confirmResult = true;
  var timeouts = [];
  var intervals = [];
  var timerId = 0;

  function respond(status, payload) {
    return Promise.resolve({
      ok: status < 400,
      status: status,
      json: function () { return Promise.resolve(payload); },
      text: function () { return Promise.resolve(payload == null ? '' : JSON.stringify(payload)); }
    });
  }

  globalThis.fetch = function (url, options) {
    options = options || {};
    var call = {
      url: String(url),
      method: options.method || 'GET',
      headers: options.headers || {},
      body: options.body || null
    };
    calls.push(call);
    var path = call.url.replace('https://relay.example', '');
    if (path.indexOf('/health') === 0) return respond(200, { ok: true, status: 'healthy' });
    if (path.indexOf('/api/auth/google') === 0) {
      return respond(200, { ok: true, token: 'login-token', expires_at: 4102444800, email: 'runtime@example.com', name: '런타임' });
    }
    if (path.indexOf('/api/muse-chat/send') === 0) {
      return respond(200, { ok: true, id: 'srv-sent', status: 'pending', created_at: '2026-12-13T13:00:00Z' });
    }
    if (path.indexOf('/api/muse-chat/replies') === 0) {
      return respond(200, { ok: true, count: globalThis.__test.replies.length, items: globalThis.__test.replies });
    }
    if (path.indexOf('/api/muse-chat/ack') === 0) {
      acks.push(JSON.parse(call.body).id);
      return respond(200, { ok: true, id: JSON.parse(call.body).id, applied: true });
    }
    return respond(404, { ok: false, detail: 'not found' });
  };

  globalThis.setTimeout = function (handler, delay) {
    var record = { id: ++timerId, handler: handler, delay: delay };
    timeouts.push(record);
    return record.id;
  };
  globalThis.clearTimeout = function (id) {
    for (var i = timeouts.length - 1; i >= 0; i--) if (timeouts[i].id === id) timeouts.splice(i, 1);
  };
  globalThis.setInterval = function (handler, delay) {
    var record = { id: ++timerId, handler: handler, delay: delay, active: true };
    intervals.push(record);
    return record.id;
  };
  globalThis.clearInterval = function (id) {
    intervals.forEach(function (record) { if (record.id === id) record.active = false; });
  };

  globalThis.confirm = function () { return confirmResult; };
  globalThis.addEventListener = function () {};
  globalThis.removeEventListener = function () {};
  globalThis.location = { origin: 'https://artaing.github.io', hash: '' };
  globalThis.navigator = { clipboard: { writeText: function () { return Promise.resolve(); } } };
  globalThis.google = {
    accounts: {
      id: {
        calls: [],
        initialize: function (options) { this.calls.push({ type: 'initialize', clientId: options.client_id }); },
        renderButton: function () { this.calls.push({ type: 'renderButton' }); },
        disableAutoSelect: function () {}
      }
    }
  };

  globalThis.__test = {
    elements: elementMap,
    sessionStorage: sessionStorage,
    localStorage: localStorage,
    calls: calls,
    acks: acks,
    replies: [],
    intervals: intervals,
    timeouts: timeouts,
    fire: function (elementId, type, event) {
      var node = elementMap[elementId];
      var handlers = (node && node.listeners[type]) || [];
      var target = event || { preventDefault: function () {}, isComposing: false, keyCode: 0 };
      for (var i = 0; i < handlers.length; i++) handlers[i](target);
    },
    setConfirm: function (value) { confirmResult = value; },
    activeIntervals: function () {
      return intervals.filter(function (record) { return record.active; }).map(function (record) { return record.delay; });
    }
  };

  globalThis.sessionStorage = sessionStorage;
  globalThis.localStorage = localStorage;
  globalThis.document = document;
})();
"""

ctx = quickjs.Context()
ctx.set_time_limit(20)
ctx.eval(PRELUDE.replace("__IDS__", json.dumps(ids)))

# 로그인 상태와 대화 기록을 미리 심는다 (sessionStorage만).
ctx.eval(
    """
    localStorage.setItem('airoom.settings.v1', JSON.stringify({ relayBaseUrl: 'https://relay.example', googleClientId: '' }));
    sessionStorage.setItem('airoom.session.v1', JSON.stringify({
      token: 'test-session-token',
      email: 'runtime@example.com',
      name: '런타임',
      picture: '',
      expires_at: 4102444800
    }));
    sessionStorage.setItem('airoom.feed.v1', JSON.stringify({
      muse: [
        { id: 'seed-u', role: 'user', text: '어제 남긴 지시', at: '2026-12-13T12:00:00Z', status: 'replied', serverId: 'srv-seed' },
        { id: 'seed-r', role: 'muse', text: '어제 지시에 대한 답변입니다.', at: '2026-12-13T12:01:00Z', status: 'reply', serverId: 'srv-seed' }
      ],
      pickle: []
    }));
    __test.replies = [{
      id: 'srv-live',
      message: '지금 확인',
      reply: '새 답변이 도착했습니다.',
      source: 'dashboard',
      status: 'replied',
      created_at: '2026-12-13T13:00:00Z',
      replied_at: '2026-12-13T13:00:10Z',
      acked: false
    }];
    """
)

ctx.eval(config_src)
ctx.eval(app_src)


def flush(rounds: int = 300) -> None:
    for _ in range(rounds):
        try:
            if not ctx.execute_pending_job():
                break
        except Exception:  # noqa: BLE001 - 잡 예외는 테스트 실패로 이어짐
            break


def js(expression: str):
    return json.loads(ctx.eval("JSON.stringify(" + expression + ")"))


flush()

RESULTS: list[tuple[bool, str, str]] = []


def check(name: str, condition, detail: str = "") -> None:
    RESULTS.append((bool(condition), name, detail if not condition else ""))


feed_text = js("__test.elements.feed.textContent")
calls = js("__test.calls")

check("세션 복원 후 대시보드 표시", js("__test.elements['app-view'].hidden") is False)
check("로그인 화면 숨김", js("__test.elements['login-view'].hidden") is True)
check("기본 지시 대상은 메타 뮤즈", js("document.body.dataset.target") == "muse")
check("저장된 대화 복원", "어제 남긴 지시" in feed_text and "어제 지시에 대한 답변입니다." in feed_text)
check("계정 표시", js("__test.elements['account-email'].textContent") == "runtime@example.com")

delays = js("__test.activeIntervals()")
check("25초 폴링 인터벌 등록", 25000 in delays, str(delays))
check("1초 UI 틱 등록", 1000 in delays, str(delays))

health_calls = [call for call in calls if call["url"].endswith("/health")]
check("/health 확인", len(health_calls) >= 1)
replies_calls = [call for call in calls if "/api/muse-chat/replies" in call["url"]]
check("로그인 직후 답변 확인", len(replies_calls) >= 1)
check("답변 확인은 Bearer 세션 토큰", bool(replies_calls) and replies_calls[0]["headers"].get("Authorization") == "Bearer test-session-token")
check("표시한 답변 즉시 ack", "srv-live" in js("__test.acks"), str(js("__test.acks")))
check("답변 피드 표시", "새 답변이 도착했습니다." in js("__test.elements.feed.textContent"))
check("세션 토큰은 localStorage에 없음", js("__test.localStorage.getItem('airoom.session.v1')") is None)

# ── 메시지 전송 (메타 뮤즈) ───────────────────────────────────────────
before = len(calls)
ctx.eval("__test.elements.message.value = '내일 일정 알려줘'; __test.fire('message', 'input'); __test.fire('composer', 'submit');")
flush()
calls = js("__test.calls")
send_calls = [call for call in calls[before:] if "/api/muse-chat/send" in call["url"]]
check("메타 뮤즈 전송 호출", len(send_calls) == 1, str(len(send_calls)))
if send_calls:
    send = send_calls[0]
    check("전송 메서드 POST", send["method"] == "POST")
    check("전송 인증은 세션 토큰", send["headers"].get("Authorization") == "Bearer test-session-token")
    body = json.loads(send["body"])
    check("전송 본문 {message, source: dashboard}", body == {"message": "내일 일정 알려줘", "source": "dashboard"}, str(body))
check("보낸 메시지 피드 표시", "내일 일정 알려줘" in js("__test.elements.feed.textContent"))
check("전송 후 입력창 비움", js("__test.elements.message.value") == "")
check("전송 후 상태 표시", "전달됨 · 답변 대기" in js("__test.elements.feed.textContent"))

# ── 피클AI 선택 ──────────────────────────────────────────────────────
ctx.eval("__test.fire('target-pickle', 'click');")
check("피클AI 선택 상태", js("document.body.dataset.target") == "pickle")
check("피클AI 안내 문구", "3단계" in js("__test.elements.notice.textContent"))
check("피클AI 입력 안내", "메모" in js("__test.elements.message.placeholder"))
check("피클AI 전송 버튼 라벨", js("__test.elements['send-label'].textContent") == "메모")

before = len(js("__test.calls"))
ctx.eval("__test.elements.message.value = '장보기 메모'; __test.fire('message', 'input'); __test.fire('composer', 'submit');")
flush()
calls = js("__test.calls")
check("피클AI는 릴레이로 전송하지 않음", len(calls) == before, f"{len(calls) - before}건 추가")
check("피클AI 메모는 이 탭에 기록", "장보기 메모" in js("__test.elements.feed.textContent"))

# ── 4,000자 제한 ─────────────────────────────────────────────────────
ctx.eval("__test.fire('target-muse', 'click');")
before = len(js("__test.calls"))
ctx.eval("__test.elements.message.value = new Array(4002).join('x'); __test.fire('message', 'input'); __test.fire('composer', 'submit');")
flush()
check("4,001자는 전송하지 않음", len(js("__test.calls")) == before)
check("길이 초과 안내", "4,000자" in js("__test.elements.toast.textContent"))

# ── 설정 저장 ────────────────────────────────────────────────────────
ctx.eval("__test.fire('settings-btn', 'click');")
check("설정 창 열림", js("__test.elements['settings-dialog'].open") is True)
ctx.eval(
    """
    __test.elements['setting-relay'].value = 'https://relay.example/';
    __test.elements['setting-client'].value = 'AIza' + 'FAKEKEY0000000000000000000000000000';
    __test.fire('settings-form', 'submit');
    """
)
check("API 키를 Client ID로 거부", "OAuth 클라이언트 ID" in js("__test.elements['settings-error'].textContent"))

ctx.eval(
    """
    __test.elements['setting-client'].value = '1234567890-abcdef.apps.googleusercontent.com';
    __test.fire('settings-form', 'submit');
    """
)
saved = js("__test.localStorage.getItem('airoom.settings.v1')")
saved = json.loads(saved) if saved else {}
check("설정 저장", saved.get("relayBaseUrl") == "https://relay.example" and saved.get("googleClientId") == "1234567890-abcdef.apps.googleusercontent.com", str(saved))
check("주소 정규화 저장(슬래시 제거)", saved.get("relayBaseUrl") == "https://relay.example")
check("설정 창 닫힘", js("__test.elements['settings-dialog'].open") is False)
check("localStorage에는 설정만", js("__test.localStorage.getItem('airoom.session.v1')") is None and js("__test.localStorage.getItem('airoom.feed.v1')") is None)

# ── 로그아웃 ─────────────────────────────────────────────────────────
ctx.eval("__test.setConfirm(true); __test.fire('logout-btn', 'click');")
flush()
check("로그아웃 시 세션 삭제", js("__test.sessionStorage.getItem('airoom.session.v1')") is None)
check("로그아웃 시 기록 삭제", js("__test.sessionStorage.getItem('airoom.feed.v1')") is None)
check("로그아웃 후 로그인 화면", js("__test.elements['login-view'].hidden") is False and js("__test.elements['app-view'].hidden") is True)
check("로그아웃 후 폴링 중지", 25000 not in js("__test.activeIntervals()"), str(js("__test.activeIntervals()")))

for passed, name, detail in RESULTS:
    print(f"[{'PASS' if passed else 'FAIL'}] {name}" + (f" — {detail}" if detail else ""))

failed = [result for result in RESULTS if not result[0]]
print()
print(f"총 {len(RESULTS)}개 검사 · 통과 {len(RESULTS) - len(failed)} · 실패 {len(failed)}")
sys.exit(1 if failed else 0)

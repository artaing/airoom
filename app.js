/* ==========================================================================
 * AI Room · 비서실 대시보드 — 2단계 + 3단계
 * Google 로그인(GIS) → 세션 토큰(sessionStorage)
 *   · 비서실 탭     : 지시 대상 선택 · 메타 뮤즈 릴레이 전송 · 25초마다 답변 확인
 *   · 에이전트 채팅방: 읽기 전용 피드(/api/agent-chat/feed) · 28초마다 새로고침
 *
 * 보안 원칙
 *   · 공용 API 키(RELAY_API_KEY)는 어디에도 쓰지 않습니다. 브라우저는 Google 세션 토큰만 씁니다.
 *   · 세션 토큰과 대화 기록은 sessionStorage(현재 탭)에만, 공개 설정만 localStorage에 둡니다.
 *   · 서버의 대화 기록은 지우지 않습니다. ‘정리’는 이 화면에서만 감춥니다.
 * ========================================================================== */
(function () {
  'use strict';

  /* ─────────────────────────── 상수 ─────────────────────────── */

  var POLL_INTERVAL_MS = 25000;   // 메타 뮤즈 답변 확인 주기 (25초)
  var FEED_POLL_INTERVAL_MS = 28000; // 에이전트 채팅방 새로고침 주기 (28초)
  var UI_TICK_MS = 1000;          // 남은 시간 표시 갱신
  var MAX_CHARS = 4000;           // 서버와 동일한 메시지 상한
  var FEED_LIMIT = 200;           // 탭에 보관하는 최근 대화 수
  var AGENT_LIMIT = 100;          // /api/agent-chat/feed limit (서버 최대 100)
  var API_TIMEOUT_MS = 30000;     // Render 무료 플랜의 첫 응답(콜드 스타트)을 기다린다
  var HEALTH_TIMEOUT_MS = 30000;

  var STORAGE_KEYS = {
    session: 'airoom.session.v1',   // sessionStorage
    feed: 'airoom.feed.v1',         // sessionStorage
    agentClear: 'airoom.agent.clear.v1', // sessionStorage: ‘정리’ 기준 시각 (화면 표시 전용)
    ui: 'airoom.ui.v1',             // sessionStorage
    settings: 'airoom.settings.v1'  // localStorage (공개 설정만)
  };

  var TARGETS = {
    muse: {
      key: 'muse',
      name: '메타 뮤즈',
      badge: 'MUSE',
      icon: '🌙',
      relay: true
    },
    pickle: {
      key: 'pickle',
      name: '피클AI',
      badge: 'PICKLE',
      icon: '🥒',
      relay: false
    }
  };

  /* ─────────────────────────── 순수 유틸 ─────────────────────────── */

  function trimText(value) {
    return String(value == null ? '' : value).trim();
  }

  function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }

  function formatNumber(value) {
    return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  /** 릴레이 주소를 안전하게 정리한다. 잘못된 값은 빈 문자열. */
  function normalizeBaseUrl(raw) {
    var value = trimText(raw);
    if (!value) return '';
    if (!/^https?:\/\//i.test(value)) {
      if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return '';
      value = 'https://' + value;
    }
    value = value.replace(/[?#].*$/, '').replace(/\/+$/, '');
    if (!/^https?:\/\/[^\s/]+(\/[^\s]*)?$/i.test(value)) return '';
    return value;
  }

  /** 메시지 길이/공백 검사 (보내기 직전 한 번 더). */
  function validateMessage(raw) {
    var value = trimText(raw);
    if (!value) {
      return { ok: false, code: 'empty', message: '메시지를 입력해 주세요.', value: '' };
    }
    if (value.length > MAX_CHARS) {
      return {
        ok: false,
        code: 'too_long',
        message: '메시지는 최대 ' + formatNumber(MAX_CHARS) + '자까지 보낼 수 있습니다.',
        value: value
      };
    }
    return { ok: true, code: '', message: '', value: value };
  }

  function pad2(number) {
    return (number < 10 ? '0' : '') + number;
  }

  /** ISO 문자열 → HH:MM (브라우저 현지 시간). */
  function formatClock(iso) {
    var date = iso ? new Date(iso) : new Date();
    if (isNaN(date.getTime())) date = new Date();
    return pad2(date.getHours()) + ':' + pad2(date.getMinutes());
  }

  var WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

  function dayKey(iso) {
    var date = new Date(iso);
    if (isNaN(date.getTime())) date = new Date();
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
  }

  function formatDayLabel(iso) {
    var date = new Date(iso);
    if (isNaN(date.getTime())) date = new Date();
    return (date.getMonth() + 1) + '월 ' + date.getDate() + '일 (' + WEEKDAYS[date.getDay()] + ')';
  }

  /** POST /api/muse-chat/send 본문. source는 항상 dashboard. */
  function buildSendPayload(text) {
    return { message: text, source: 'dashboard' };
  }

  /** 항목의 source로 상대를 고른다. 대시보드가 보낸 지시의 답은 기본이 메타 뮤즈. */
  function counterpartFor(source) {
    var value = trimText(source).toLowerCase();
    if (value.indexOf('pickle') >= 0 || value.indexOf('피클') >= 0) return 'pickle';
    return 'muse';
  }

  /** 내 메시지 옆에 붙는 상태: 읽음(acked) / 답변 도착 / 답변 대기. */
  function agentStatus(item) {
    var status = item && typeof item.status === 'string' ? item.status : '';
    var acked = !!(item && item.acked === true);
    if (status === 'pending') {
      return { text: '답변 대기', className: 'agent-status is-waiting', waiting: true, read: false };
    }
    if (acked) {
      return { text: '읽음', className: 'agent-status is-read', waiting: false, read: true };
    }
    if (status === 'replied') {
      return { text: '답변 도착', className: 'agent-status is-replied', waiting: false, read: false };
    }
    return { text: '전달됨', className: 'agent-status', waiting: false, read: false };
  }

  function entryTime(value) {
    var time = Date.parse(value);
    return isNaN(time) ? 0 : time;
  }

  /**
   * 서버 피드(pending·replied·acked 포함)를 한 줄 대화로 편다.
   * [{key, id, role: 'user'|'muse'|'pickle', text, at, status, acked}] (오래된 것 → 최신)
   */
  function buildAgentTimeline(items) {
    var entries = [];
    if (!Array.isArray(items)) return entries;
    items.forEach(function (item) {
      if (!item || typeof item !== 'object') return;
      var id = typeof item.id === 'string' ? item.id : '';
      if (!id) return;
      var createdAt = typeof item.created_at === 'string' ? item.created_at : '';
      var message = typeof item.message === 'string' ? item.message : '';
      if (message) {
        entries.push({
          key: id + ':q',
          id: id,
          role: 'user',
          text: message,
          at: createdAt,
          status: typeof item.status === 'string' ? item.status : '',
          acked: item.acked === true
        });
      }
      var reply = typeof item.reply === 'string' ? item.reply : '';
      if (reply) {
        entries.push({
          key: id + ':r',
          id: id,
          role: counterpartFor(item.source),
          text: reply,
          at: typeof item.replied_at === 'string' && item.replied_at ? item.replied_at : createdAt,
          status: 'replied',
          acked: item.acked === true
        });
      }
    });
    return entries
      .map(function (entry, index) { return { entry: entry, index: index, time: entryTime(entry.at) }; })
      .sort(function (a, b) { return a.time - b.time || a.index - b.index; })
      .map(function (row) { return row.entry; });
  }

  /** ‘정리’ 기준 시각보다 나중 것만 남긴다(화면 표시 전용, 서버는 그대로). */
  function clipAgentTimeline(entries, clearedBefore) {
    var list = Array.isArray(entries) ? entries : [];
    var boundary = entryTime(clearedBefore);
    if (!boundary) return list.slice();
    return list.filter(function (entry) { return entryTime(entry.at) > boundary; });
  }

  var AIROOM = {
    POLL_INTERVAL_MS: POLL_INTERVAL_MS,
    FEED_POLL_INTERVAL_MS: FEED_POLL_INTERVAL_MS,
    MAX_CHARS: MAX_CHARS,
    FEED_LIMIT: FEED_LIMIT,
    AGENT_LIMIT: AGENT_LIMIT,
    STORAGE_KEYS: STORAGE_KEYS,
    TARGETS: TARGETS,
    normalizeBaseUrl: normalizeBaseUrl,
    validateMessage: validateMessage,
    formatNumber: formatNumber,
    formatClock: formatClock,
    dayKey: dayKey,
    formatDayLabel: formatDayLabel,
    buildSendPayload: buildSendPayload,
    counterpartFor: counterpartFor,
    agentStatus: agentStatus,
    buildAgentTimeline: buildAgentTimeline,
    clipAgentTimeline: clipAgentTimeline
  };
  if (typeof globalThis !== 'undefined') globalThis.AIROOM = AIROOM;

  // DOM이 없는 환경(정적 검증)에서는 여기까지.
  if (typeof document === 'undefined') return;

  /* ─────────────────────────── 상태 ─────────────────────────── */

  var state = {
    view: 'office',
    target: 'muse',
    settings: { relayBaseUrl: '', googleClientId: '' },
    session: null,
    feed: { muse: [], pickle: [] },
    unread: { muse: 0, pickle: 0 },
    pollTimer: null,
    tickTimer: null,
    pollBusy: false,
    pollPaused: false,
    lastPollAt: 0,
    nextPollAt: 0,
    pollError: '',
    sendBusy: false,
    healthBusy: false,
    healthState: 'idle',
    healthCheckedAt: 0,
    seq: 0,
    toastTimer: null,
    noticeSource: '',
    agent: {
      items: [],          // 서버 피드 (원본 순서)
      clearedBefore: '',  // ‘정리’ 기준 시각 — 이보다 이전 항목은 화면에서만 감춤
      busy: false,
      sending: false,
      error: '',
      lastAt: 0,
      timer: null
    }
  };

  /* ─────────────────────────── DOM ─────────────────────────── */

  var UI = {
    toast: document.getElementById('toast'),

    loginView: document.getElementById('login-view'),
    googleButton: document.getElementById('google-button'),
    googleNote: document.getElementById('google-note'),
    loginMessage: document.getElementById('login-message'),
    loginSettings: document.getElementById('login-settings'),
    loginHealth: document.getElementById('login-health'),
    loginRelayDot: document.getElementById('login-relay-dot'),
    loginRelayText: document.getElementById('login-relay-text'),

    appView: document.getElementById('app-view'),
    relayChip: document.getElementById('relay-chip'),
    relayDot: document.getElementById('relay-dot'),
    relayChipText: document.getElementById('relay-chip-text'),
    settingsBtn: document.getElementById('settings-btn'),
    accountAvatar: document.getElementById('account-avatar'),
    accountName: document.getElementById('account-name'),
    accountEmail: document.getElementById('account-email'),
    logoutBtn: document.getElementById('logout-btn'),

    activeTargetChip: document.getElementById('active-target-chip'),
    activeIcon: document.getElementById('active-icon'),
    activeName: document.getElementById('active-name'),
    activeMode: document.getElementById('active-mode'),
    activeBadge: document.getElementById('active-badge'),
    pollPill: document.getElementById('poll-pill'),
    pollPillText: document.getElementById('poll-pill-text'),
    refreshReplies: document.getElementById('refresh-replies'),
    feed: document.getElementById('feed'),
    notice: document.getElementById('notice'),

    tabOffice: document.getElementById('tab-office'),
    tabAgents: document.getElementById('tab-agents'),
    panelOffice: document.getElementById('panel-office'),
    panelAgents: document.getElementById('panel-agents'),
    agentPollPill: document.getElementById('agent-poll-pill'),
    agentPollText: document.getElementById('agent-poll-text'),
    agentRefresh: document.getElementById('agent-refresh'),
    agentClear: document.getElementById('agent-clear'),
    agentFeed: document.getElementById('agent-feed'),
    agentNotice: document.getElementById('agent-notice'),
    agentComposer: document.getElementById('agent-composer'),
    agentMessage: document.getElementById('agent-message'),
    agentSend: document.getElementById('agent-send'),
    agentSendLabel: document.getElementById('agent-send-label'),
    agentCharCount: document.getElementById('agent-char-count'),

    composer: document.getElementById('composer'),
    targetPickle: document.getElementById('target-pickle'),
    targetMuse: document.getElementById('target-muse'),
    message: document.getElementById('message'),
    sendBtn: document.getElementById('send-btn'),
    sendLabel: document.getElementById('send-label'),
    targetHint: document.getElementById('target-hint'),
    charCount: document.getElementById('char-count'),

    relayDotSide: document.getElementById('relay-dot-side'),
    relayStatusText: document.getElementById('relay-status-text'),
    relayUrl: document.getElementById('relay-url'),
    pollLast: document.getElementById('poll-last'),
    pollNext: document.getElementById('poll-next'),
    healthBtn: document.getElementById('health-btn'),
    healthResult: document.getElementById('health-result'),
    sessionAvatar: document.getElementById('session-avatar'),
    sessionName: document.getElementById('session-name'),
    sessionEmail: document.getElementById('session-email'),
    sessionExpires: document.getElementById('session-expires'),

    settingsDialog: document.getElementById('settings-dialog'),
    settingsForm: document.getElementById('settings-form'),
    settingsClose: document.getElementById('settings-close'),
    settingRelay: document.getElementById('setting-relay'),
    settingClient: document.getElementById('setting-client'),
    currentOrigin: document.getElementById('current-origin'),
    copyOrigin: document.getElementById('copy-origin'),
    settingsError: document.getElementById('settings-error'),
    settingsReset: document.getElementById('settings-reset')
  };

  /* ─────────────────────────── 저장소 ─────────────────────────── */

  function storageFor(kind) {
    try {
      return kind === 'local' ? window.localStorage : window.sessionStorage;
    } catch (err) {
      return null;
    }
  }

  function readJSON(kind, key) {
    var store = storageFor(kind);
    if (!store) return null;
    try {
      var raw = store.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (err) {
      return null;
    }
  }

  function writeJSON(kind, key, value) {
    var store = storageFor(kind);
    if (!store) return false;
    try {
      store.setItem(key, JSON.stringify(value));
      return true;
    } catch (err) {
      return false;
    }
  }

  function removeJSON(kind, key) {
    var store = storageFor(kind);
    if (!store) return;
    try {
      store.removeItem(key);
    } catch (err) {
      /* 저장소가 막힌 브라우저에서는 조용히 넘어간다. */
    }
  }

  /* ─────────────────────────── 설정 ─────────────────────────── */

  function configObject() {
    return window.AIROOM_CONFIG && typeof window.AIROOM_CONFIG === 'object' ? window.AIROOM_CONFIG : {};
  }

  function readSettings() {
    var base = configObject();
    var saved = readJSON('local', STORAGE_KEYS.settings);
    if (!saved || typeof saved !== 'object') saved = {};
    var relaySource = hasOwn(saved, 'relayBaseUrl') ? saved.relayBaseUrl : base.RELAY_BASE_URL;
    var clientSource = hasOwn(saved, 'googleClientId') ? saved.googleClientId : base.GOOGLE_CLIENT_ID;
    return {
      relayBaseUrl: normalizeBaseUrl(relaySource),
      googleClientId: trimText(clientSource)
    };
  }

  function setSettingsError(text) {
    UI.settingsError.textContent = text || '';
  }

  function openSettings() {
    var base = configObject();
    var saved = readJSON('local', STORAGE_KEYS.settings);
    if (!saved || typeof saved !== 'object') saved = {};
    UI.settingRelay.value = hasOwn(saved, 'relayBaseUrl')
      ? String(saved.relayBaseUrl == null ? '' : saved.relayBaseUrl)
      : String(base.RELAY_BASE_URL == null ? '' : base.RELAY_BASE_URL);
    UI.settingClient.value = hasOwn(saved, 'googleClientId')
      ? String(saved.googleClientId == null ? '' : saved.googleClientId)
      : String(base.GOOGLE_CLIENT_ID == null ? '' : base.GOOGLE_CLIENT_ID);
    UI.currentOrigin.textContent = location.origin;
    setSettingsError('');
    if (typeof UI.settingsDialog.showModal === 'function') {
      if (!UI.settingsDialog.open) UI.settingsDialog.showModal();
    } else {
      UI.settingsDialog.setAttribute('open', '');
    }
    window.setTimeout(function () {
      UI.settingRelay.focus();
      UI.settingRelay.select();
    }, 40);
  }

  function closeSettings() {
    if (typeof UI.settingsDialog.close === 'function') {
      if (UI.settingsDialog.open) UI.settingsDialog.close();
    } else {
      UI.settingsDialog.removeAttribute('open');
    }
  }

  function validateClientId(client) {
    if (!client) return '';
    if (/\s/.test(client)) return 'Google Client ID에는 공백이 들어갈 수 없습니다.';
    if (/^AIza/i.test(client)) return 'Google API 키가 아니라 OAuth 클라이언트 ID(.apps.googleusercontent.com)가 필요합니다.';
    if (!/\.apps\.googleusercontent\.com$/i.test(client)) {
      return 'Google Client ID 형식이 아닙니다. 예: 000000000000-xxxx.apps.googleusercontent.com';
    }
    return '';
  }

  function saveSettingsFromForm() {
    var relayRaw = UI.settingRelay.value;
    var clientRaw = UI.settingClient.value;
    var relay = normalizeBaseUrl(relayRaw);
    if (!trimText(relayRaw)) {
      setSettingsError('릴레이 주소를 입력해 주세요. 예: https://airoom-relay.onrender.com');
      return;
    }
    if (!relay) {
      setSettingsError('릴레이 주소는 http:// 또는 https:// 로 시작하는 주소여야 합니다.');
      return;
    }
    var client = trimText(clientRaw);
    var clientError = validateClientId(client);
    if (clientError) {
      setSettingsError(clientError);
      return;
    }
    writeJSON('local', STORAGE_KEYS.settings, { relayBaseUrl: relay, googleClientId: client });
    state.settings = { relayBaseUrl: relay, googleClientId: client };
    setSettingsError('');
    closeSettings();
    renderRelay();
    if (!state.session) initGoogle();
    checkHealth({ quiet: true });
    toast('설정을 저장했습니다.', 'ok');
  }

  function resetSettingsForm() {
    removeJSON('local', STORAGE_KEYS.settings);
    state.settings = readSettings();
    var base = configObject();
    UI.settingRelay.value = String(base.RELAY_BASE_URL == null ? '' : base.RELAY_BASE_URL);
    UI.settingClient.value = String(base.GOOGLE_CLIENT_ID == null ? '' : base.GOOGLE_CLIENT_ID);
    setSettingsError('');
    renderRelay();
    if (!state.session) initGoogle();
    toast('기본값을 불러왔습니다. [저장]을 눌러 적용해 주세요.', 'info');
  }

  /* ─────────────────────────── 세션 ─────────────────────────── */

  function loadSession() {
    var session = readJSON('session', STORAGE_KEYS.session);
    if (!session || typeof session !== 'object') return null;
    if (typeof session.token !== 'string' || !trimText(session.token)) return null;
    session.token = trimText(session.token);
    if (session.expires_at && Number(session.expires_at) * 1000 <= Date.now() + 10000) return null;
    return session;
  }

  function persistSession(data) {
    var session = {
      token: String(data.token),
      email: typeof data.email === 'string' ? data.email : '',
      name: typeof data.name === 'string' ? data.name : '',
      picture: typeof data.picture === 'string' ? data.picture : '',
      expires_at: typeof data.expires_at === 'number' ? data.expires_at : 0,
      expires_at_iso: typeof data.expires_at_iso === 'string' ? data.expires_at_iso : ''
    };
    writeJSON('session', STORAGE_KEYS.session, session);
    state.session = session;
    return session;
  }

  function clearSession() {
    removeJSON('session', STORAGE_KEYS.session);
    state.session = null;
    stopPolling();
    stopAgentPolling();
  }

  function handleSessionExpired() {
    if (!state.session) return;
    clearSession();
    showLogin('세션이 만료되었습니다. 다시 로그인해 주세요.', 'info');
    toast('세션이 만료되었습니다. 다시 로그인해 주세요.', 'warn');
  }

  /* ─────────────────────────── API ─────────────────────────── */

  function ApiError(message, status, code) {
    this.name = 'ApiError';
    this.message = message;
    this.status = status || 0;
    this.code = code || '';
    if (Error.captureStackTrace) Error.captureStackTrace(this, ApiError);
  }
  ApiError.prototype = Object.create(Error.prototype);
  ApiError.prototype.constructor = ApiError;

  function statusMessage(status, detail) {
    var text = typeof detail === 'string' ? detail : '';
    if (status === 400) return text || '요청 내용이 올바르지 않습니다.';
    if (status === 401) return '세션이 만료되었습니다. 다시 로그인해 주세요.';
    if (status === 403) return '이 계정에는 이 작업을 할 권한이 없습니다.';
    if (status === 404) return '요청한 항목을 찾지 못했습니다.';
    if (status === 409) return '아직 답변되지 않은 항목입니다.';
    if (status === 429) return '요청이 너무 많습니다(429). 잠시 후 다시 시도해 주세요.';
    if (status === 500) return '릴레이 서버에서 오류가 발생했습니다.';
    if (status === 503) return '릴레이 서버 설정이 아직 끝나지 않았습니다(503).';
    return text || ('요청을 처리하지 못했습니다 (HTTP ' + status + ').');
  }

  /**
   * 릴레이 호출. 인증은 언제나 sessionStorage의 세션 토큰(Bearer)만 사용한다.
   * options.auth === false 인 경우(로그인·헬스)만 Authorization 헤더를 붙이지 않는다.
   */
  function api(path, options) {
    options = options || {};
    if (!state.settings.relayBaseUrl) {
      return Promise.reject(new ApiError('릴레이 주소가 설정되지 않았습니다.', 0, 'no_relay'));
    }
    if (options.auth !== false && !(state.session && state.session.token)) {
      return Promise.reject(new ApiError('로그인이 필요합니다.', 401, 'no_session'));
    }

    var headers = {};
    var body;
    if (hasOwn(options, 'body')) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(options.body);
    }
    if (options.auth !== false) {
      headers.Authorization = 'Bearer ' + state.session.token;
    }

    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = null;
    if (controller) {
      timer = window.setTimeout(function () {
        try { controller.abort(); } catch (err) { /* noop */ }
      }, options.timeout || API_TIMEOUT_MS);
    }

    return fetch(state.settings.relayBaseUrl + path, {
      method: options.method || 'GET',
      headers: headers,
      body: body,
      mode: 'cors',
      credentials: 'omit',
      cache: 'no-store',
      signal: controller ? controller.signal : undefined
    }).then(function (response) {
      return response.text().then(function (raw) {
        var data = null;
        try { data = raw ? JSON.parse(raw) : null; } catch (err) { data = null; }
        if (!response.ok) {
          if (response.status === 401 && options.auth !== false) handleSessionExpired();
          if (response.status === 429) {
            throw new ApiError('요청이 너무 많습니다(429). 잠시 후 다시 시도해 주세요.', 429, 'rate_limited');
          }
          var detail = data && (data.detail || data.message || data.error);
          throw new ApiError(statusMessage(response.status, detail), response.status, 'http');
        }
        return data || {};
      });
    }).catch(function (error) {
      if (error && error.name === 'AbortError') {
        throw new ApiError('서버 응답이 너무 늦습니다. 잠시 후 다시 시도해 주세요.', 0, 'timeout');
      }
      if (error instanceof ApiError) throw error;
      throw new ApiError('릴레이 서버에 연결하지 못했습니다. 주소와 CORS 설정을 확인해 주세요.', 0, 'network');
    }).then(function (data) {
      if (timer) window.clearTimeout(timer);
      return data;
    }, function (error) {
      if (timer) window.clearTimeout(timer);
      throw error;
    });
  }

  /* ─────────────────────────── 대화 기록 ─────────────────────────── */

  function validItem(item) {
    return item && typeof item === 'object' && typeof item.text === 'string' && typeof item.role === 'string';
  }

  function loadFeed() {
    var stored = readJSON('session', STORAGE_KEYS.feed);
    var feed = { muse: [], pickle: [] };
    if (stored && typeof stored === 'object') {
      ['muse', 'pickle'].forEach(function (key) {
        if (Array.isArray(stored[key])) {
          feed[key] = stored[key].filter(validItem).slice(-FEED_LIMIT);
        }
      });
    }
    state.feed = feed;
  }

  function saveFeed() {
    ['muse', 'pickle'].forEach(function (key) {
      if (state.feed[key].length > FEED_LIMIT) state.feed[key] = state.feed[key].slice(-FEED_LIMIT);
    });
    writeJSON('session', STORAGE_KEYS.feed, state.feed);
  }

  function addItem(target, data) {
    var item = {
      id: 'local-' + Date.now().toString(36) + '-' + (++state.seq),
      role: 'user',
      text: '',
      at: new Date().toISOString(),
      status: 'sent'
    };
    for (var key in data) {
      if (hasOwn(data, key)) item[key] = data[key];
    }
    state.feed[target].push(item);
    saveFeed();
    return item;
  }

  function findByServerId(target, serverId) {
    var list = state.feed[target];
    for (var i = 0; i < list.length; i += 1) {
      if (list[i] && list[i].serverId === serverId) return list[i];
    }
    return null;
  }

  function markQuestionReplied(serverId) {
    var list = state.feed.muse;
    for (var i = list.length - 1; i >= 0; i -= 1) {
      if (list[i].role === 'user' && list[i].serverId === serverId) {
        list[i].status = 'replied';
        break;
      }
    }
    saveFeed();
  }

  /* ─────────────────────────── 렌더링 ─────────────────────────── */

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function initialOf(user) {
    var source = trimText(user && (user.name || user.email));
    return source ? source.charAt(0).toUpperCase() : '?';
  }

  function fillAvatar(node, user) {
    if (!node) return;
    node.textContent = '';
    if (user && typeof user.picture === 'string' && user.picture) {
      var img = document.createElement('img');
      img.src = user.picture;
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', function () {
        node.textContent = initialOf(user);
      });
      node.appendChild(img);
    } else {
      node.textContent = initialOf(user);
    }
  }

  function renderAccount() {
    var session = state.session;
    if (!session) return;
    fillAvatar(UI.accountAvatar, session);
    fillAvatar(UI.sessionAvatar, session);
    UI.accountName.textContent = session.name || '로그인됨';
    UI.accountEmail.textContent = session.email || '';
    UI.accountEmail.title = session.email || '';
    UI.sessionName.textContent = session.name || '로그인됨';
    UI.sessionEmail.textContent = session.email || '';
    UI.sessionEmail.title = session.email || '';
    if (session.expires_at) {
      var iso = new Date(session.expires_at * 1000).toISOString();
      UI.sessionExpires.textContent = formatDayLabel(iso) + ' ' + formatClock(iso);
    } else {
      UI.sessionExpires.textContent = '—';
    }
  }

  function relayKindClass(kind) {
    if (kind === 'ok') return 'dot is-ok';
    if (kind === 'checking') return 'dot is-checking';
    if (kind === 'bad') return 'dot is-bad';
    if (kind === 'warn') return 'dot is-warn';
    return 'dot';
  }

  function renderRelay() {
    var kinds = { idle: '미확인', checking: '확인 중', ok: '정상', bad: '연결 안 됨', warn: '확인 필요' };
    var label = kinds[state.healthState] || '미확인';
    [UI.relayDot, UI.loginRelayDot, UI.relayDotSide].forEach(function (dot) {
      if (dot) dot.className = relayKindClass(state.healthState);
    });
    UI.relayChipText.textContent = '릴레이 ' + label;
    UI.relayStatusText.textContent = label;
    UI.relayUrl.textContent = state.settings.relayBaseUrl || '주소가 설정되지 않았습니다';
    UI.loginRelayText.textContent = state.settings.relayBaseUrl
      ? '릴레이 ' + label + ' · ' + state.settings.relayBaseUrl
      : '릴레이 주소가 설정되지 않았습니다 — [설정]에서 입력해 주세요';
    if (state.healthState === 'ok' && state.healthCheckedAt) {
      UI.healthResult.textContent = '마지막 확인 ' + formatClock(new Date(state.healthCheckedAt).toISOString()) + ' · /health 정상';
    } else if (state.healthState === 'bad') {
      UI.healthResult.textContent = state.healthCheckedAt
        ? '마지막 확인 ' + formatClock(new Date(state.healthCheckedAt).toISOString()) + ' · 응답 없음. 주소·CORS를 확인하세요.'
        : '릴레이에 연결하지 못했습니다. 주소를 확인해 주세요.';
    } else if (state.healthState === 'checking') {
      UI.healthResult.textContent = '릴레이 /health 를 확인하는 중…';
    } else {
      UI.healthResult.textContent = 'Render 무료 플랜은 잠들 수 있어 첫 응답이 늦을 수 있습니다.';
    }
  }

  function setRelayState(kind, checkedAt) {
    state.healthState = kind;
    if (checkedAt) state.healthCheckedAt = checkedAt;
    renderRelay();
  }

  function feedEmptyState() {
    var wrap = el('div', 'empty');
    var target = TARGETS[state.target];
    wrap.appendChild(el('div', 'empty-icon', target.icon));
    if (state.target === 'muse') {
      wrap.appendChild(el('h3', null, '메타 뮤즈의 답변을 기다리고 있어요'));
      wrap.appendChild(el('p', null, '아래에서 지시 대상을 ‘메타 뮤즈’로 두고 메시지를 보내면, 릴레이 큐를 거쳐 답이 이 피드로 돌아옵니다.'));
      var steps = el('ul', 'empty-steps');
      [
        ['1', 'Google 계정으로 로그인되어 있어야 합니다.'],
        ['2', '답변은 25초마다 자동으로 확인하고 화면에 띄웁니다.'],
        ['3', '대화 기록은 이 탭에만 임시로 저장됩니다.']
      ].forEach(function (row) {
        var li = el('li');
        li.appendChild(el('b', null, row[0]));
        li.appendChild(el('span', null, row[1]));
        steps.appendChild(li);
      });
      wrap.appendChild(steps);
    } else {
      wrap.appendChild(el('h3', null, '피클AI · 메모 공간'));
      wrap.appendChild(el('p', null, '여기 적는 글은 전송되지 않고 이 탭에만 남습니다. 피클AI·메타 뮤즈와의 대화는 [에이전트 채팅방] 탭에서 이어가세요.'));
      var steps2 = el('ul', 'empty-steps');
      [
        ['TIP', '상단 [에이전트 채팅방] 탭에서 두 에이전트와 한 대화로 볼 수 있습니다.'],
        ['TIP', '‘메타 뮤즈’를 선택하면 릴레이 큐로 바로 보낼 수 있습니다.']
      ].forEach(function (row) {
        var li = el('li');
        li.appendChild(el('b', null, row[0]));
        li.appendChild(el('span', null, row[1]));
        steps2.appendChild(li);
      });
      wrap.appendChild(steps2);
    }
    return wrap;
  }

  function daySeparator(iso) {
    var node = el('div', 'day-sep');
    node.appendChild(el('span', null, formatDayLabel(iso)));
    return node;
  }

  function statusMeta(item) {
    if (item.role !== 'user') {
      return { text: '답변', className: 'msg-status is-ok' };
    }
    if (item.status === 'sending') return { text: '보내는 중', className: 'msg-status' };
    if (item.status === 'local') return { text: '이 탭에만 저장됨', className: 'msg-status is-warn' };
    if (item.status === 'failed') return { text: '전송 실패', className: 'msg-status is-bad' };
    if (item.status === 'replied') return { text: '답변 도착', className: 'msg-status is-ok' };
    return { text: '전달됨 · 답변 대기', className: 'msg-status' };
  }

  function buildMessage(item) {
    var isUser = item.role === 'user';
    var peerKey = item.role === 'pickle' ? 'pickle' : (item.role === 'muse' ? 'muse' : state.target);
    var row = el('div', 'msg ' + (isUser ? 'is-user' : 'is-peer is-' + peerKey));
    if (isUser && item.status === 'local') row.className += ' is-local';

    if (!isUser) {
      row.appendChild(el('div', 'msg-avatar', TARGETS[peerKey] ? TARGETS[peerKey].icon : '🌙'));
    }

    var body = el('div', 'msg-body');
    if (!isUser) body.appendChild(el('div', 'msg-name', TARGETS[peerKey] ? TARGETS[peerKey].name : '메타 뮤즈'));

    var bubble = el('div', 'bubble', item.text);
    body.appendChild(bubble);

    var meta = el('div', 'msg-meta');
    meta.appendChild(el('span', 'msg-time', formatClock(item.at)));
    var status = statusMeta(item);
    var statusNode = el('span', status.className, status.text);
    if (item.status === 'failed' && item.error) statusNode.title = item.error;
    meta.appendChild(statusNode);
    if (item.status === 'sending') {
      var dots = el('span', 'pending-dots');
      dots.appendChild(document.createElement('i'));
      dots.appendChild(document.createElement('i'));
      dots.appendChild(document.createElement('i'));
      meta.appendChild(dots);
    }
    body.appendChild(meta);

    row.appendChild(body);
    return row;
  }

  function renderFeed(options) {
    options = options || {};
    var list = state.feed[state.target] || [];
    UI.feed.textContent = '';
    if (!list.length) {
      UI.feed.appendChild(feedEmptyState());
      return;
    }
    var lastDay = '';
    list.forEach(function (item) {
      var key = dayKey(item.at);
      if (key !== lastDay) {
        UI.feed.appendChild(daySeparator(item.at));
        lastDay = key;
      }
      UI.feed.appendChild(buildMessage(item));
    });
    if (options.forceScroll !== false) UI.feed.scrollTop = UI.feed.scrollHeight;
  }

  function renderUnread() {
    [['muse', UI.targetMuse], ['pickle', UI.targetPickle]].forEach(function (pair) {
      var button = pair[1];
      var count = state.unread[pair[0]] || 0;
      var badge = button.querySelector('.t-unread');
      if (count > 0) {
        if (!badge) {
          badge = el('span', 't-unread');
          button.appendChild(badge);
        }
        badge.textContent = count > 9 ? '9+' : String(count);
      } else if (badge) {
        badge.remove();
      }
    });
  }

  /* ─────────────────────────── 에이전트 채팅방 (3단계) ─────────────────────────── */

  function loadAgentClear() {
    var stored = readJSON('session', STORAGE_KEYS.agentClear);
    state.agent.clearedBefore = stored && typeof stored.before === 'string' ? stored.before : '';
  }

  function setAgentNotice(text, kind) {
    if (!text) {
      UI.agentNotice.hidden = true;
      UI.agentNotice.textContent = '';
      UI.agentNotice.className = 'notice';
      return;
    }
    UI.agentNotice.hidden = false;
    UI.agentNotice.textContent = text;
    UI.agentNotice.className = 'notice' + (kind ? ' is-' + kind : '');
  }

  function agentEmptyState() {
    var wrap = el('div', 'agent-empty');
    wrap.appendChild(el('div', 'agent-empty-icon', '💬'));
    wrap.appendChild(el('h3', null, '아직 대화가 없어요'));
    wrap.appendChild(el('p', null, '아래에 메시지를 보내면 메타 뮤즈·피클AI가 릴레이 큐를 거쳐 답하고, 그 대화가 이 화면에 한 줄로 이어집니다.'));
    return wrap;
  }

  function agentClearMark() {
    var mark = el('div', 'agent-clear-mark');
    mark.appendChild(el('span', null, '여기까지 정리함 · ' + formatClock(state.agent.clearedBefore)));
    return mark;
  }

  function buildAgentMessage(entry) {
    var isUser = entry.role === 'user';
    var target = TARGETS[entry.role] || TARGETS.muse;
    var row = el('div', 'agent-msg ' + (isUser ? 'is-user' : 'is-peer is-' + entry.role));

    if (!isUser) row.appendChild(el('div', 'agent-avatar', target.icon));

    var body = el('div', 'agent-body');
    if (!isUser) body.appendChild(el('div', 'agent-name', target.name));

    var line = el('div', 'agent-line');
    var bubble = el('div', 'agent-bubble', entry.text);
    var meta = el('div', 'agent-meta');
    meta.appendChild(el('span', 'agent-time', formatClock(entry.at)));

    if (isUser) {
      var status = agentStatus(entry);
      meta.appendChild(el('span', status.className, status.text));
      if (status.waiting) {
        var dots = el('span', 'pending-dots');
        dots.appendChild(document.createElement('i'));
        dots.appendChild(document.createElement('i'));
        dots.appendChild(document.createElement('i'));
        meta.appendChild(dots);
      }
      line.appendChild(meta);
      line.appendChild(bubble);
    } else {
      line.appendChild(bubble);
      line.appendChild(meta);
    }

    body.appendChild(line);
    row.appendChild(body);
    return row;
  }

  function renderAgentFeed(options) {
    options = options || {};
    var timeline = clipAgentTimeline(buildAgentTimeline(state.agent.items), state.agent.clearedBefore);
    UI.agentFeed.textContent = '';

    if (state.agent.clearedBefore) UI.agentFeed.appendChild(agentClearMark());

    if (!state.session || !timeline.length) {
      UI.agentFeed.appendChild(agentEmptyState());
      return;
    }

    var lastDay = '';
    timeline.forEach(function (entry) {
      var key = dayKey(entry.at);
      if (key !== lastDay) {
        var separator = el('div', 'agent-day');
        separator.appendChild(el('span', null, formatDayLabel(entry.at)));
        UI.agentFeed.appendChild(separator);
        lastDay = key;
      }
      UI.agentFeed.appendChild(buildAgentMessage(entry));
    });

    if (options.forceScroll !== false) UI.agentFeed.scrollTop = UI.agentFeed.scrollHeight;
  }

  function updateAgentCounter() {
    var length = UI.agentMessage.value.length;
    UI.agentCharCount.textContent = formatNumber(length) + ' / ' + formatNumber(MAX_CHARS);
    var className = 'char-count';
    if (length > MAX_CHARS) className += ' is-over';
    else if (length >= MAX_CHARS - 200) className += ' is-warn';
    UI.agentCharCount.className = className;
  }

  function autoGrowAgent() {
    UI.agentMessage.style.height = 'auto';
    UI.agentMessage.style.height = Math.min(UI.agentMessage.scrollHeight, 140) + 'px';
  }

  function updateAgentSendState() {
    var length = UI.agentMessage.value.length;
    UI.agentSend.disabled = state.agent.sending || !trimText(UI.agentMessage.value) || length > MAX_CHARS;
    updateAgentCounter();
  }

  /* ── 28초 새로고침 ── */

  function updateAgentPollUi() {
    UI.agentPollPill.classList.remove('is-checking', 'is-error');
    if (!state.session) {
      UI.agentPollText.textContent = '로그인 필요';
      return;
    }
    if (state.agent.busy) {
      UI.agentPollPill.classList.add('is-checking');
      UI.agentPollText.textContent = '새 대화 확인 중…';
      return;
    }
    if (state.agent.error) {
      UI.agentPollPill.classList.add('is-error');
      UI.agentPollText.textContent = '확인 실패';
      return;
    }
    UI.agentPollText.textContent = '28초마다 새로고침';
  }

  function startAgentPolling() {
    if (!state.session) return;
    stopAgentPolling();
    state.agent.timer = window.setInterval(function () {
      pollAgentFeed('auto');
    }, FEED_POLL_INTERVAL_MS);
    updateAgentPollUi();
    pollAgentFeed('start');
  }

  function stopAgentPolling() {
    if (state.agent.timer) {
      window.clearInterval(state.agent.timer);
      state.agent.timer = null;
    }
    updateAgentPollUi();
  }

  /** 읽기 전용 피드: 서버의 무엇도 바꾸지 않는다(생성·답변·ack·삭제 없음). */
  function pollAgentFeed(reason) {
    if (!state.session) return Promise.resolve();
    if (state.agent.busy) return Promise.resolve();
    state.agent.busy = true;
    updateAgentPollUi();

    return api('/api/agent-chat/feed?limit=' + AGENT_LIMIT)
      .then(function (data) {
        var items = data && Array.isArray(data.items) ? data.items : [];
        state.agent.items = items;
        state.agent.error = '';
        state.agent.lastAt = Date.now();
        setAgentNotice('', '');
        renderAgentFeed({ forceScroll: true });
      })
      .catch(function (error) {
        state.agent.error = error && error.message ? error.message : '확인 실패';
        if (error && error.status === 429) {
          stopAgentPolling();
          setAgentNotice('요청이 너무 많습니다(429). 자동 새로고침을 멈췄습니다. 잠시 뒤 [새로고침]을 눌러 주세요.', 'error');
          toast('속도 제한(429)에 걸려 자동 새로고침을 멈췄습니다.', 'error');
        } else if (error && error.status === 401) {
          stopAgentPolling();
          // api()가 세션 만료 화면으로 넘긴다.
        } else {
          setAgentNotice('새 대화를 확인하지 못했습니다 — ' + state.agent.error, 'warn');
        }
      })
      .then(function () {
        state.agent.busy = false;
        updateAgentPollUi();
        if (reason === 'manual' && !state.agent.error) toast('새 대화를 확인했습니다.', 'ok');
      });
  }

  function refreshAgentFeed() {
    if (!state.session) {
      showLogin('세션이 만료되었습니다. 다시 로그인해 주세요.', 'info');
      return;
    }
    if (state.agent.busy) {
      toast('이미 새 대화를 확인하는 중입니다.', 'info');
      return;
    }
    if (!state.agent.timer) {
      startAgentPolling();
      toast('자동 새로고침을 다시 시작했습니다.', 'ok');
      return;
    }
    pollAgentFeed('manual');
  }

  /**
   * ‘정리’ — 화면 표시만 지운다. 지금 보이던 가장 최근 항목의 시각을 sessionStorage에 두고
   * 그 이전 항목을 감춥니다. 서버로는 아무 요청도 보내지 않습니다(삭제 요청 없음, 피드 삭제 불가).
   */
  function clearAgentView() {
    var visible = clipAgentTimeline(buildAgentTimeline(state.agent.items), state.agent.clearedBefore);
    var clearedBefore = '';
    for (var index = visible.length - 1; index >= 0; index -= 1) {
      if (entryTime(visible[index].at)) {
        clearedBefore = visible[index].at;
        break;
      }
    }
    if (!clearedBefore) {
      toast('정리할 대화가 없습니다.', 'info');
      return;
    }
    state.agent.clearedBefore = clearedBefore;
    writeJSON('session', STORAGE_KEYS.agentClear, { before: clearedBefore });
    renderAgentFeed({ forceScroll: false });
    UI.agentFeed.scrollTop = 0;
    toast('이 화면에서만 정리했습니다. 서버 기록은 그대로입니다.', 'info');
  }

  function submitAgentComposer() {
    var check = validateMessage(UI.agentMessage.value);
    if (!check.ok) {
      toast(check.message, 'warn');
      UI.agentMessage.focus();
      return;
    }
    if (state.agent.sending) return;
    if (!state.session) {
      handleSessionExpired();
      return;
    }

    state.agent.sending = true;
    updateAgentSendState();
    var accepted = false;

    api('/api/muse-chat/send', { method: 'POST', body: buildSendPayload(check.value) })
      .then(function () {
        accepted = true;
        UI.agentMessage.value = '';
        autoGrowAgent();
        setAgentNotice('', '');
        toast('보냈습니다. 답변은 28초마다 확인합니다.', 'ok');
        return pollAgentFeed('sent');
      })
      .catch(function (error) {
        if (!accepted) handleApiError(error, '보내지 못했습니다');
      })
      .then(function () {
        state.agent.sending = false;
        updateAgentSendState();
      });
  }

  function updateCounter() {
    var length = UI.message.value.length;
    UI.charCount.textContent = formatNumber(length) + ' / ' + formatNumber(MAX_CHARS);
    var className = 'char-count';
    if (length > MAX_CHARS) className += ' is-over';
    else if (length >= MAX_CHARS - 200) className += ' is-warn';
    UI.charCount.className = className;
  }

  function autoGrow() {
    UI.message.style.height = 'auto';
    UI.message.style.height = Math.min(UI.message.scrollHeight, 168) + 'px';
  }

  function updateSendState() {
    var length = UI.message.value.length;
    UI.sendBtn.disabled = state.sendBusy || !trimText(UI.message.value) || length > MAX_CHARS;
    updateCounter();
  }

  function setNotice(text, kind, source) {
    state.noticeSource = text ? (source || 'general') : '';
    if (!text) {
      UI.notice.hidden = true;
      UI.notice.textContent = '';
      UI.notice.className = 'notice';
      return;
    }
    UI.notice.hidden = false;
    UI.notice.textContent = text;
    UI.notice.className = 'notice' + (kind ? ' is-' + kind : '');
  }

  function hideNoticeIfSource(source) {
    if (state.noticeSource === source) setNotice('', '', '');
  }

  function toast(text, kind) {
    UI.toast.textContent = text;
    UI.toast.className = 'toast is-visible' + (kind ? ' is-' + kind : '');
    if (state.toastTimer) window.clearTimeout(state.toastTimer);
    state.toastTimer = window.setTimeout(function () {
      UI.toast.className = 'toast';
    }, 4200);
  }

  function setLoginMessage(text, kind) {
    UI.loginMessage.textContent = text || '';
    UI.loginMessage.className = 'login-message' + (text && kind ? ' is-' + kind : '');
  }

  /* ─────────────────────────── 지시 대상 ─────────────────────────── */

  function setTarget(key, options) {
    options = options || {};
    if (!TARGETS[key]) key = 'muse';
    state.target = key;
    document.body.dataset.target = key;

    UI.targetPickle.setAttribute('aria-pressed', key === 'pickle' ? 'true' : 'false');
    UI.targetMuse.setAttribute('aria-pressed', key === 'muse' ? 'true' : 'false');

    var target = TARGETS[key];
    UI.activeIcon.textContent = target.icon;
    UI.activeName.textContent = target.name;
    UI.activeBadge.textContent = target.badge;

    if (key === 'muse') {
      UI.activeMode.textContent = '릴레이 · 25초마다 답변 확인';
      UI.message.placeholder = '메타 뮤즈에게 지시할 내용을 입력하세요';
      UI.sendLabel.textContent = '보내기';
      UI.targetHint.textContent = '메타 뮤즈에게 보냅니다 · 답변은 25초마다 자동 확인';
      if (state.view !== 'agents') document.title = 'AI Room · 메타 뮤즈';
    } else {
      UI.activeMode.textContent = '이 탭 메모 · 대화는 에이전트 채팅방';
      UI.message.placeholder = '피클AI에게 남길 메모 (이 탭에만 저장)';
      UI.sendLabel.textContent = '메모';
      UI.targetHint.textContent = '피클AI는 이 탭에만 저장 · 실제 대화는 에이전트 채팅방 탭';
      if (state.view !== 'agents') document.title = 'AI Room · 피클AI';
    }

    if (state.noticeSource !== 'error') {
      setNotice('', '', '');
      if (key === 'pickle') {
        setNotice('피클AI와의 대화는 [에이전트 채팅방] 탭에서 이어가세요. 여기 적는 글은 전송되지 않고 이 탭에만 남습니다.', 'info', 'context');
      }
    }

    state.unread[key] = 0;
    renderUnread();

    if (!options.silent) writeJSON('session', STORAGE_KEYS.ui, { target: key, view: state.view });

    renderFeed({ forceScroll: true });
    autoGrow();
    updateSendState();
  }

  /* ─────────────────────────── 전송 ─────────────────────────── */

  function submitComposer() {
    var check = validateMessage(UI.message.value);
    if (!check.ok) {
      toast(check.message, 'warn');
      UI.message.focus();
      return;
    }
    if (state.target === 'pickle') {
      sendLocalMemo(check.value);
      return;
    }
    sendToMuse(check.value);
  }

  function sendLocalMemo(text) {
    addItem('pickle', { role: 'user', text: text, status: 'local' });
    renderFeed({ forceScroll: true });
    UI.message.value = '';
    autoGrow();
    updateSendState();
    toast('이 탭에만 메모했습니다. 피클AI로 전송되지는 않습니다.', 'info');
  }

  function sendToMuse(text) {
    if (state.sendBusy) return;
    if (!state.session) {
      handleSessionExpired();
      return;
    }
    state.sendBusy = true;
    updateSendState();

    var item = addItem('muse', { role: 'user', text: text, status: 'sending' });
    if (state.target !== 'muse') setTarget('muse');
    else renderFeed({ forceScroll: true });

    api('/api/muse-chat/send', { method: 'POST', body: buildSendPayload(text) })
      .then(function (data) {
        item.status = 'sent';
        item.serverId = data && typeof data.id === 'string' ? data.id : '';
        if (data && typeof data.created_at === 'string' && data.created_at) item.at = data.created_at;
        saveFeed();
        renderFeed({ forceScroll: true });
        UI.message.value = '';
        autoGrow();
        toast('메타 뮤즈에게 전달했습니다. 답변은 25초마다 확인합니다.', 'ok');
      })
      .catch(function (error) {
        item.status = 'failed';
        item.error = error && error.message ? error.message : '전송하지 못했습니다.';
        saveFeed();
        renderFeed({ forceScroll: true });
        handleApiError(error, '전송하지 못했습니다');
      })
      .then(function () {
        state.sendBusy = false;
        updateSendState();
      });
  }

  function handleApiError(error, prefix) {
    if (!error) return;
    if (error.status === 429) {
      pauseForRateLimit();
      return;
    }
    if (error.status === 401) return; // handleSessionExpired가 화면 전환을 맡는다.
    var message = prefix ? prefix + ' — ' + error.message : error.message;
    toast(message, 'error');
  }

  /* ─────────────────────────── 답변 폴링 (25초) ─────────────────────────── */

  function updatePollUi() {
    UI.pollPill.classList.remove('is-checking', 'is-error', 'is-paused');
    if (!state.session) {
      UI.pollPillText.textContent = '로그인 필요';
    } else if (state.pollPaused) {
      UI.pollPill.classList.add('is-paused');
      UI.pollPillText.textContent = '자동 확인 일시정지';
    } else if (state.pollBusy) {
      UI.pollPill.classList.add('is-checking');
      UI.pollPillText.textContent = '답변 확인 중…';
    } else if (state.pollError) {
      UI.pollPill.classList.add('is-error');
      UI.pollPillText.textContent = '확인 실패';
    } else {
      UI.pollPillText.textContent = '25초마다 확인';
    }

    UI.pollLast.textContent = state.lastPollAt ? formatClock(new Date(state.lastPollAt).toISOString()) : '—';

    if (!state.session || state.pollPaused) {
      UI.pollNext.textContent = '—';
    } else if (state.nextPollAt) {
      var remain = Math.max(0, Math.ceil((state.nextPollAt - Date.now()) / 1000));
      UI.pollNext.textContent = remain + '초 후';
    } else {
      UI.pollNext.textContent = '—';
    }

    updateAgentPollUi();
  }

  function startPolling() {
    if (!state.session) return;
    stopPolling();
    state.pollPaused = false;
    state.pollError = '';
    state.nextPollAt = Date.now() + POLL_INTERVAL_MS;
    state.pollTimer = window.setInterval(function () {
      pollReplies('auto');
    }, POLL_INTERVAL_MS);
    state.tickTimer = window.setInterval(function () {
      updatePollUi();
    }, UI_TICK_MS);
    updatePollUi();
    pollReplies('start');
  }

  function stopPolling() {
    if (state.pollTimer) {
      window.clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
    if (state.tickTimer) {
      window.clearInterval(state.tickTimer);
      state.tickTimer = null;
    }
    state.nextPollAt = 0;
    updatePollUi();
  }

  function pauseForRateLimit() {
    if (state.pollPaused) return;
    state.pollPaused = true;
    stopPolling();
    setNotice('요청이 너무 많습니다(429). 자동 답변 확인을 멈췄습니다. 잠시 뒤 [답변 확인]을 눌러 다시 시작해 주세요.', 'error', 'error');
    toast('속도 제한(429)에 걸려 자동 확인을 멈췄습니다. 잠시 후 다시 시도해 주세요.', 'error');
  }

  function pollReplies(reason) {
    if (!state.session) return Promise.resolve();
    if (state.pollBusy || state.pollPaused) return Promise.resolve();
    state.pollBusy = true;
    state.nextPollAt = Date.now() + POLL_INTERVAL_MS;
    updatePollUi();

    return api('/api/muse-chat/replies')
      .then(function (data) {
        var items = data && Array.isArray(data.items) ? data.items.slice() : [];
        items.sort(function (a, b) {
          return new Date(a.replied_at || a.created_at || 0).getTime() - new Date(b.replied_at || b.created_at || 0).getTime();
        });
        return items.reduce(function (chain, item) {
          return chain.then(function () {
            return showReply(item);
          });
        }, Promise.resolve());
      })
      .then(function () {
        state.lastPollAt = Date.now();
        state.pollError = '';
        hideNoticeIfSource('poll');
      })
      .catch(function (error) {
        state.pollError = error && error.message ? error.message : '확인 실패';
        if (error && error.status === 429) {
          pauseForRateLimit();
        }
      })
      .then(function () {
        state.pollBusy = false;
        updatePollUi();
        if (reason === 'manual' && !state.pollPaused) {
          toast(state.pollError ? '답변을 확인하지 못했습니다.' : '답변을 확인했습니다.', state.pollError ? 'warn' : 'ok');
        }
      });
  }

  /** 답변을 피드에 표시하고, 표시한 즉시 ack한다. */
  function showReply(item) {
    if (!item || typeof item.id !== 'string' || !item.id) return Promise.resolve();
    var serverId = item.id;
    var text = typeof item.reply === 'string' ? item.reply : '';
    var at = typeof item.replied_at === 'string' && item.replied_at
      ? item.replied_at
      : (typeof item.created_at === 'string' && item.created_at ? item.created_at : new Date().toISOString());

    if (!findByServerId('muse', serverId)) {
      addItem('muse', {
        id: 'reply-' + serverId,
        serverId: serverId,
        role: 'muse',
        text: text,
        at: at,
        status: 'reply',
        question: typeof item.message === 'string' ? item.message : ''
      });
      markQuestionReplied(serverId);
      if (state.target === 'muse') {
        renderFeed({ forceScroll: true });
      } else {
        state.unread.muse += 1;
        renderUnread();
        toast('메타 뮤즈의 새 답변이 도착했습니다.', 'ok');
      }
    }

    return ackReply(serverId);
  }

  function ackReply(serverId) {
    return api('/api/muse-chat/ack', { method: 'POST', body: { id: serverId } })
      .catch(function (error) {
        if (error && error.status === 429) pauseForRateLimit();
        // 401은 전역 처리. 그 외 오류는 ack되지 않은 채 남아 다음 폴링에서 다시 시도된다.
        return null;
      });
  }

  function refreshReplies() {
    if (!state.session) {
      showLogin('세션이 만료되었습니다. 다시 로그인해 주세요.', 'info');
      return;
    }
    if (state.pollBusy) {
      toast('이미 답변을 확인하는 중입니다.', 'info');
      return;
    }
    if (state.pollPaused) {
      setNotice('', '', '');
      startPolling();
      toast('자동 확인을 다시 시작했습니다.', 'ok');
      return;
    }
    if (!state.pollTimer) startPolling();
    pollReplies('manual');
  }

  /* ─────────────────────────── 헬스 체크 ─────────────────────────── */

  function checkHealth(options) {
    options = options || {};
    if (!state.settings.relayBaseUrl) {
      setRelayState('warn');
      return Promise.resolve(false);
    }
    if (state.healthBusy) return Promise.resolve(false);
    state.healthBusy = true;
    setRelayState('checking');

    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = controller ? window.setTimeout(function () { try { controller.abort(); } catch (err) {} }, HEALTH_TIMEOUT_MS) : null;

    return fetch(state.settings.relayBaseUrl + '/health', {
      method: 'GET',
      mode: 'cors',
      credentials: 'omit',
      cache: 'no-store',
      signal: controller ? controller.signal : undefined
    }).then(function (response) {
      return response.json().then(function (data) {
        return { ok: response.ok, status: response.status, data: data };
      }).catch(function () {
        return { ok: false, status: response.status, data: null };
      });
    }).then(function (result) {
      if (result.ok && result.data && result.data.ok === true) {
        setRelayState('ok', Date.now());
        if (!options.quiet) toast('릴레이 서버가 정상입니다.', 'ok');
        return true;
      }
      setRelayState('bad', Date.now());
      if (!options.quiet) toast('릴레이가 정상 응답을 주지 않았습니다 (HTTP ' + result.status + ').', 'warn');
      return false;
    }).catch(function () {
      setRelayState('bad', Date.now());
      if (!options.quiet) toast('릴레이 서버에 연결하지 못했습니다. 설정의 주소를 확인해 주세요.', 'warn');
      return false;
    }).then(function (value) {
      state.healthBusy = false;
      if (timer) window.clearTimeout(timer);
      return value;
    });
  }

  /* ─────────────────────────── Google 로그인 ─────────────────────────── */

  function waitForGoogle(attempt) {
    if (window.google && window.google.accounts && window.google.accounts.id) return Promise.resolve(true);
    if (attempt >= 40) return Promise.resolve(false);
    return new Promise(function (resolve) {
      window.setTimeout(function () {
        resolve(waitForGoogle(attempt + 1));
      }, 200);
    });
  }

  var googleInitSeq = 0;

  function initGoogle() {
    var seq = ++googleInitSeq;
    var holder = UI.googleButton;
    holder.textContent = '';
    UI.googleNote.hidden = true;

    var clientId = state.settings.googleClientId;
    if (!clientId) {
      UI.googleNote.hidden = false;
      UI.googleNote.textContent = 'Google Client ID가 아직 없습니다. [릴레이 · Client ID 설정]에서 웹 OAuth 클라이언트 ID를 넣어 주세요.';
      return;
    }

    waitForGoogle(0).then(function (ready) {
      if (seq !== googleInitSeq) return;
      if (!ready) {
        UI.googleNote.hidden = false;
        UI.googleNote.textContent = 'Google 로그인 스크립트를 불러오지 못했습니다. 네트워크를 확인한 뒤 새로고침해 주세요.';
        return;
      }
      var width = Math.floor(UI.googleButton.getBoundingClientRect().width || 300);
      width = Math.max(200, Math.min(300, width));
      try {
        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: onGoogleCredential,
          auto_select: false,
          cancel_on_tap_outside: true,
          ux_mode: 'popup',
          locale: 'ko'
        });
        window.google.accounts.id.renderButton(holder, {
          type: 'standard',
          theme: 'outline',
          size: 'large',
          text: 'signin_with',
          shape: 'pill',
          logo_alignment: 'left',
          locale: 'ko',
          width: width
        });
      } catch (err) {
        UI.googleNote.hidden = false;
        UI.googleNote.textContent = 'Google 로그인을 초기화하지 못했습니다. Client ID와 승인된 JavaScript 원본을 확인해 주세요.';
      }
    });
  }

  function onGoogleCredential(response) {
    if (!response || typeof response.credential !== 'string' || !response.credential) {
      setLoginMessage('Google 로그인 응답이 비어 있습니다. 다시 시도해 주세요.', 'error');
      return;
    }
    setLoginMessage('Google 계정을 확인하는 중…', 'info');

    api('/api/auth/google', {
      method: 'POST',
      auth: false,
      body: { credential: response.credential }
    }).then(function (data) {
      if (!data || data.ok !== true || typeof data.token !== 'string' || !data.token) {
        throw new ApiError('릴레이가 세션 토큰을 주지 않았습니다.', 0, 'no_token');
      }
      persistSession({
        token: data.token,
        email: data.email,
        name: data.name,
        picture: data.picture,
        expires_at: data.expires_at,
        expires_at_iso: data.expires_at_iso
      });
      setLoginMessage('', 'info');
      enterApp();
    }).catch(function (error) {
      setLoginMessage(loginErrorMessage(error), 'error');
    });
  }

  function loginErrorMessage(error) {
    if (!error) return '로그인하지 못했습니다.';
    if (error.code === 'no_relay') return '릴레이 주소가 설정되지 않았습니다. [설정]에서 입력해 주세요.';
    if (error.code === 'network') return '릴레이 서버에 연결하지 못했습니다. 주소와 Render 배포 상태를 확인해 주세요.';
    if (error.code === 'timeout') return '릴레이 서버 응답이 너무 늦습니다. 잠시 후 다시 시도해 주세요. (무료 플랜은 첫 요청이 느릴 수 있습니다.)';
    if (error.status === 401) return 'Google 계정 확인에 실패했습니다. 이 릴레이의 Client ID로 발급된 계정인지 확인해 주세요.';
    if (error.status === 403) return '이 Google 계정은 릴레이 허용 목록에 없습니다. (ALLOWED_GOOGLE_EMAILS)';
    if (error.status === 503) return '릴레이 서버에 GOOGLE_CLIENT_ID 또는 SESSION_SECRET 환경변수가 없습니다. Render 설정을 확인해 주세요.';
    if (error.status === 429) return '요청이 너무 많습니다(429). 잠시 후 다시 시도해 주세요.';
    return error.message || '로그인하지 못했습니다.';
  }

  /* ─────────────────────────── 화면 전환 ─────────────────────────── */

  function viewTitle() {
    if (state.view === 'agents') return 'AI Room · 에이전트 채팅방';
    return state.target === 'pickle' ? 'AI Room · 피클AI' : 'AI Room · 메타 뮤즈';
  }

  /** 상단 탭: office(비서실) / agents(에이전트 채팅방). 화면 상태만 바꾼다. */
  function setView(view, options) {
    options = options || {};
    state.view = view === 'agents' ? 'agents' : 'office';
    document.body.dataset.view = state.view;
    var agents = state.view === 'agents';

    [[UI.tabOffice, !agents], [UI.tabAgents, agents]].forEach(function (pair) {
      var tab = pair[0];
      if (!tab) return;
      tab.setAttribute('aria-selected', pair[1] ? 'true' : 'false');
      tab.setAttribute('tabindex', pair[1] ? '0' : '-1');
    });

    UI.panelOffice.hidden = agents;
    UI.panelAgents.hidden = !agents;
    document.title = viewTitle();

    if (!options.silent) writeJSON('session', STORAGE_KEYS.ui, { target: state.target, view: state.view });

    if (agents) {
      renderAgentFeed({ forceScroll: true });
      updateAgentPollUi();
    }
  }

  function enterApp() {
    state.session = state.session || loadSession();
    if (!state.session) {
      showLogin('세션이 없습니다. 다시 로그인해 주세요.', 'info');
      return;
    }
    loadFeed();
    loadAgentClear();
    var savedUi = readJSON('session', STORAGE_KEYS.ui);
    if (savedUi && TARGETS[savedUi.target]) state.target = savedUi.target;

    UI.loginView.hidden = true;
    UI.appView.hidden = false;
    document.body.classList.add('is-signed-in');

    renderAccount();
    renderRelay();
    setTarget(state.target, { silent: true });
    setView(savedUi && savedUi.view === 'agents' ? 'agents' : 'office', { silent: true });
    updateSendState();
    updateAgentSendState();
    updatePollUi();
    startPolling();
    startAgentPolling();
    checkHealth({ quiet: true });
  }

  function showLogin(message, kind) {
    stopPolling();
    stopAgentPolling();
    state.session = null;
    UI.appView.hidden = true;
    UI.loginView.hidden = false;
    document.body.classList.remove('is-signed-in');
    document.title = 'AI Room · 비서실 대시보드';
    renderRelay();
    setLoginMessage(message || '', kind || 'info');
    initGoogle();
    checkHealth({ quiet: true });
  }

  function logout() {
    var count = state.feed.muse.length + state.feed.pickle.length;
    if (count > 0 && !window.confirm('로그아웃하면 이 탭의 대화 기록도 함께 지워집니다. 계속할까요?')) return;
    try {
      if (window.google && window.google.accounts && window.google.accounts.id) {
        window.google.accounts.id.disableAutoSelect();
      }
    } catch (err) {
      /* noop */
    }
    clearSession();
    removeJSON('session', STORAGE_KEYS.feed);
    removeJSON('session', STORAGE_KEYS.ui);
    removeJSON('session', STORAGE_KEYS.agentClear);
    state.feed = { muse: [], pickle: [] };
    state.unread = { muse: 0, pickle: 0 };
    state.agent.items = [];
    state.agent.clearedBefore = '';
    state.agent.error = '';
    showLogin('로그아웃했습니다. 세션과 이 탭의 기록을 지웠습니다.', 'info');
  }

  /* ─────────────────────────── 이벤트 ─────────────────────────── */

  function bindEvents() {
    UI.targetPickle.addEventListener('click', function () { setTarget('pickle'); });
    UI.targetMuse.addEventListener('click', function () { setTarget('muse'); });

    UI.composer.addEventListener('submit', function (event) {
      event.preventDefault();
      submitComposer();
    });

    UI.message.addEventListener('input', function () {
      autoGrow();
      updateSendState();
    });

    UI.message.addEventListener('keydown', function (event) {
      if (event.key !== 'Enter' || event.shiftKey) return;
      if (event.isComposing || event.keyCode === 229) return; // 한글 조합 중 Enter는 무시
      event.preventDefault();
      submitComposer();
    });

    UI.refreshReplies.addEventListener('click', refreshReplies);

    // 상단 탭 · 에이전트 채팅방
    function openView(view) {
      setView(view);
      (view === 'agents' ? UI.tabAgents : UI.tabOffice).focus();
    }
    UI.tabOffice.addEventListener('click', function () { setView('office'); });
    UI.tabAgents.addEventListener('click', function () { setView('agents'); });
    [UI.tabOffice, UI.tabAgents].forEach(function (tab) {
      tab.addEventListener('keydown', function (event) {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        openView(state.view === 'office' ? 'agents' : 'office');
      });
    });

    UI.agentComposer.addEventListener('submit', function (event) {
      event.preventDefault();
      submitAgentComposer();
    });
    UI.agentMessage.addEventListener('input', function () {
      autoGrowAgent();
      updateAgentSendState();
    });
    UI.agentMessage.addEventListener('keydown', function (event) {
      if (event.key !== 'Enter' || event.shiftKey) return;
      if (event.isComposing || event.keyCode === 229) return; // 한글 조합 중 Enter는 무시
      event.preventDefault();
      submitAgentComposer();
    });
    UI.agentRefresh.addEventListener('click', refreshAgentFeed);
    UI.agentClear.addEventListener('click', clearAgentView);
    UI.healthBtn.addEventListener('click', function () { checkHealth({ quiet: false }); });
    UI.relayChip.addEventListener('click', function () { checkHealth({ quiet: false }); });
    UI.loginHealth.addEventListener('click', function () { checkHealth({ quiet: false }); });

    UI.settingsBtn.addEventListener('click', openSettings);
    UI.loginSettings.addEventListener('click', openSettings);
    UI.settingsClose.addEventListener('click', closeSettings);
    UI.settingsForm.addEventListener('submit', function (event) {
      event.preventDefault();
      saveSettingsFromForm();
    });
    UI.settingsReset.addEventListener('click', resetSettingsForm);
    UI.settingsDialog.addEventListener('click', function (event) {
      if (event.target === UI.settingsDialog) closeSettings();
    });

    UI.copyOrigin.addEventListener('click', function () {
      var text = location.origin;
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(text).then(function () {
          toast('주소를 복사했습니다.', 'ok');
        }).catch(function () {
          toast('복사하지 못했습니다. 주소를 직접 선택해 주세요.', 'warn');
        });
      } else {
        toast('복사하지 못했습니다. 주소를 직접 선택해 주세요.', 'warn');
      }
    });

    UI.logoutBtn.addEventListener('click', logout);

    window.addEventListener('online', function () {
      if (state.session && !state.pollPaused) pollReplies('online');
      if (state.session && state.agent.timer) pollAgentFeed('online');
    });
  }

  /* ─────────────────────────── 시작 ─────────────────────────── */

  function init() {
    state.settings = readSettings();
    bindEvents();
    UI.currentOrigin.textContent = location.origin;

    var stored = readJSON('session', STORAGE_KEYS.session);
    var session = loadSession();
    if (stored && !session) removeJSON('session', STORAGE_KEYS.session);
    state.session = session;

    renderRelay();
    updateSendState();
    updateAgentSendState();
    updatePollUi();

    if (session) {
      enterApp();
    } else {
      showLogin(stored ? '세션이 만료되었습니다. 다시 로그인해 주세요.' : '', stored ? 'info' : 'info');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

/* 말로 쓰기 — 개인용 AI 음성 받아쓰기 웹앱
 * 모든 데이터(텍스트·설정·API 키)는 이 브라우저의 localStorage에만 저장됩니다.
 */
(() => {
  'use strict';

  // ---------- 상수 ----------
  const STORE = {
    settings: 'voice.settings.v1',
    history: 'voice.history.v1',
    theme: 'voice.theme.v1',
    draft: 'voice.draft.v1',
  };
  const MAX_HISTORY = 20;
  const SpeechRecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;

  const PROVIDERS = {
    gemini: {
      label: 'Google Gemini',
      short: 'Gemini',
      model: 'gemini-2.5-flash',
      placeholder: 'AIza로 시작하는 키',
      keyUrl: 'https://aistudio.google.com/apikey',
      keyHint: '무료 티어로 쓸 수 있어요. 키는 이 브라우저에만 저장돼요.',
    },
    openai: {
      label: 'OpenAI',
      short: 'OpenAI',
      model: 'gpt-4o-mini',
      placeholder: 'sk-...',
      keyUrl: 'https://platform.openai.com/api-keys',
      keyHint: 'OpenAI Platform에서 만든 API 키를 붙여넣으세요.',
    },
    openrouter: {
      label: 'OpenRouter',
      short: 'OpenRouter',
      model: 'google/gemini-2.0-flash-001',
      placeholder: 'sk-or-...',
      keyUrl: 'https://openrouter.ai/keys',
      keyHint: 'OpenRouter에서 만든 API 키를 붙여넣으세요.',
    },
    anthropic: {
      label: 'Anthropic Claude',
      short: 'Claude',
      model: 'claude-3-5-haiku-latest',
      placeholder: 'sk-ant-...',
      keyUrl: 'https://console.anthropic.com/settings/keys',
      keyHint: 'Anthropic Console에서 만든 API 키를 붙여넣으세요.',
    },
    none: {
      label: '기본 정리 (로컬)',
      short: '로컬',
      model: '',
      placeholder: '',
      keyUrl: '',
      keyHint: '',
    },
  };

  const MODES = {
    clean: {
      label: '깔끔하게',
      system: "너는 한국어 음성 받아쓰기 도우미야. 받아쓴 말을 원래 의미와 화자의 말투를 살려 깔끔한 글로 정리해. '어, 음, 그, 약간, 뭐' 같은 추임새와 반복, 군더더기를 빼고, 말이 끊긴 곳은 자연스럽게 이어 완전한 문장으로 만들어. 맞춤법과 문장 부호를 고치고, 내용을 덧붙이거나 과장하지 마. 결과 텍스트만 출력해.",
      local: localClean,
    },
    kakao: {
      label: '카톡·문자',
      system: "너는 한국어 메신저 문장 도우미야. 받아쓴 내용을 카카오톡이나 문자로 바로 보낼 수 있게 짧고 읽기 쉬운 메시지 톤으로 다듬어. 핵심은 빠뜨리지 말고 문장은 짧게 끊어 줄바꿈으로 읽기 편하게 해. 이모지는 내용에 어울릴 때만 0~2개 써. 설명이나 인사말 없이 보낼 메시지 본문만 출력해.",
      local: localKakao,
    },
    blog: {
      label: '블로그 초안',
      system: "너는 한국어 블로그 글 도우미야. 음성으로 말한 내용을 블로그 글 초안으로 정리해. 과한 미사여구, 상투적인 AI 문체, 기계적인 나열은 피하고 말한 사람의 경험과 말투가 살아 있는 자연스러운 문단으로 써. 말하지 않은 내용을 지어내거나 과장하지 마. 제목이나 설명 없이 본문만, 문단은 줄바꿈으로 나눠서 출력해.",
      local: localBlog,
    },
    memo: {
      label: '메모·할일',
      system: "너는 한국어 메모 정리 도우미야. 음성으로 말한 내용에서 핵심만 뽑아 메모와 할 일 목록으로 정리해. 할 일은 '- [ ] '로 시작하는 체크리스트로, 나머지는 '- '로 시작하는 짧은 항목으로 써. 필요할 때만 짧은 제목을 첫 줄에 붙여. 결과 외의 설명은 출력하지 마.",
      local: localMemo,
    },
  };

  const FILLER_WORDS = ['으음', '어어', '음음', '아아', '있잖아', '뭐랄까', '약간', '저기', '어', '음', '아', '그', '뭐'];
  const TODO_RE = /(해야|하기|할 것|할것|할 일|할일|필요|예정|까지|확인|사야|가야|보내야|전화|예약|신청|챙기|준비)/;

  const ICON_COPY = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
  const ICON_TRASH = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>';

  // ---------- DOM ----------
  const $ = (id) => document.getElementById(id);
  const els = {};
  let settings = null;
  let history = [];
  let listening = false;
  let manualStop = false;
  let recognition = null;
  let restartTimer = null;
  let busy = false;
  let currentResult = null;
  let toastTimer = null;
  let deferredInstallPrompt = null;
  let draftTimer = null;

  // ---------- 유틸 ----------
  function readJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }
  function writeJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* 저장 공간 부족 등은 조용히 무시 */ }
  }
  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }
  function pad2(n) { return String(n).padStart(2, '0'); }

  // ---------- 설정 ----------
  function loadSettings() {
    const raw = readJSON(STORE.settings, null);
    const valid = raw && typeof raw === 'object' ? raw : {};
    const provider = PROVIDERS[valid.provider] ? valid.provider : 'gemini';
    return {
      provider,
      keys: valid.keys && typeof valid.keys === 'object' ? { ...valid.keys } : {},
      models: valid.models && typeof valid.models === 'object' ? { ...valid.models } : {},
    };
  }
  function persistSettings() { writeJSON(STORE.settings, settings); }
  function getKey(provider) {
    return String((settings.keys && settings.keys[provider]) || '').trim();
  }
  function getModel(provider) {
    const custom = String((settings.models && settings.models[provider]) || '').trim();
    return custom || (PROVIDERS[provider] ? PROVIDERS[provider].model : '');
  }
  function activeProviderInfo() {
    const p = settings.provider;
    if (!p || p === 'none' || !PROVIDERS[p]) return { available: false, provider: 'none', key: '' };
    const key = getKey(p);
    return { available: !!key, provider: p, key };
  }
  function updateProviderBadge() {
    const info = activeProviderInfo();
    els.providerBadge.textContent = info.available
      ? `${PROVIDERS[info.provider].short} 사용 중`
      : '기본 정리 (로컬)';
  }

  // ---------- 로컬 정리 (API 키가 없거나 AI 호출 실패 시) ----------
  function cleanTranscript(raw) {
    if (!raw) return '';
    let s = String(raw).replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ');
    const fillerRe = new RegExp(
      '(^|[\\s,.!?~…])(?:' + FILLER_WORDS.join('|') + ')(?=$|[\\s,.!?~…])[,.!?~…]*[ \\t]*',
      'g'
    );
    let prev;
    do {
      prev = s;
      s = s.replace(fillerRe, '$1');
      s = s.replace(/(^|\s)([가-힣A-Za-z0-9]+)(?:\s+\2)+(?=\s|$|[.,!?])/g, '$1$2');
    } while (s !== prev);

    const lines = s.split('\n').map((line) => {
      let t = line.replace(/\s+/g, ' ').trim();
      if (!t) return '';
      t = t.replace(/^[,.;:!?~\s]+/, '').replace(/^\.+/, '').trim();
      if (!t) return '';
      t = t.replace(/\s+([,.!?])/g, '$1');
      if (!/[.!?…~]$/.test(t)) t += '.';
      return t;
    }).filter(Boolean);

    return lines.join('\n');
  }

  function splitSentences(text) {
    const out = [];
    const lines = String(text).split(/\n+/);
    for (const line of lines) {
      const matches = line.match(/[^.!?]+[.!?]*/g) || [];
      for (const m of matches) {
        const t = m.trim();
        if (t) out.push(t);
      }
    }
    return out;
  }

  function localClean(raw) {
    const cleaned = cleanTranscript(raw);
    return cleaned || String(raw || '').trim();
  }

  function localKakao(raw) {
    const cleaned = cleanTranscript(raw);
    const sentences = splitSentences(cleaned);
    if (!sentences.length) return String(raw || '').trim();
    return sentences.map((s) => s.replace(/\.$/, '')).join('\n');
  }

  function localBlog(raw) {
    const cleaned = cleanTranscript(raw);
    const sentences = splitSentences(cleaned);
    if (sentences.length <= 1) return cleaned || String(raw || '').trim();
    const paras = [];
    for (let i = 0; i < sentences.length; i += 3) {
      paras.push(sentences.slice(i, i + 3).join(' '));
    }
    return paras.join('\n\n');
  }

  function localMemo(raw) {
    const cleaned = cleanTranscript(raw);
    const sentences = splitSentences(cleaned).map((s) => s.replace(/\.$/, '')).filter(Boolean);
    if (!sentences.length) return String(raw || '').trim();
    const notes = [];
    const todos = [];
    for (const s of sentences) (TODO_RE.test(s) ? todos : notes).push(s);
    const lines = [];
    if (notes.length) {
      lines.push('메모');
      notes.forEach((s) => lines.push('- ' + s));
    }
    if (todos.length) {
      if (notes.length) lines.push('');
      lines.push('할 일');
      todos.forEach((s) => lines.push('- [ ] ' + s));
    }
    return lines.join('\n');
  }

  // ---------- AI 호출 ----------
  class AIError extends Error {
    constructor(message, status) {
      super(message);
      this.name = 'AIError';
      this.status = status || 0;
    }
  }

  async function parseJsonResponse(res) {
    const text = await res.text();
    if (!text) return {};
    try { return JSON.parse(text); } catch (e) { return { raw: text }; }
  }

  function apiErrorFrom(data, status) {
    if (data && data.error) {
      if (typeof data.error === 'string') return new AIError(data.error, status);
      if (typeof data.error.message === 'string') return new AIError(data.error.message, status);
    }
    return new AIError('API 오류 (' + status + ')', status);
  }

  async function callGemini(text, system, key, model) {
    const cleanModel = String(model || '').replace(/^models\//, '');
    const url = 'https://generativelanguage.googleapis.com/v1beta/models/' +
      encodeURIComponent(cleanModel) + ':generateContent';
    const body = {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text }] }],
      generationConfig: { temperature: 0.35, maxOutputTokens: 2048 },
    };
    if (/^gemini-2\.5-flash/.test(cleanModel)) {
      body.generationConfig.thinkingConfig = { thinkingBudget: 0 };
    }
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(body),
    });
    const data = await parseJsonResponse(res);
    if (!res.ok) throw apiErrorFrom(data, res.status);
    const candidate = data && data.candidates && data.candidates[0];
    const out = ((candidate && candidate.content && candidate.content.parts) || [])
      .map((p) => p.text || '').join('').trim();
    if (!out) {
      const reason = (candidate && candidate.finishReason) ||
        (data && data.promptFeedback && data.promptFeedback.blockReason);
      throw new AIError(reason ? '결과를 만들지 못했어요 (' + reason + ')' : '빈 결과를 받았어요', 0);
    }
    return out;
  }

  function extractChatContent(data) {
    const msg = data && data.choices && data.choices[0] && data.choices[0].message;
    const content = msg ? msg.content : '';
    if (typeof content === 'string') return content.trim();
    if (Array.isArray(content)) {
      return content.map((c) => (typeof c === 'string' ? c : (c && c.text) || '')).join('').trim();
    }
    return '';
  }

  async function callOpenAICompatible(url, extraHeaders, text, system, key, model) {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + key,
        ...extraHeaders,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: text },
        ],
      }),
    });
    const data = await parseJsonResponse(res);
    if (!res.ok) throw apiErrorFrom(data, res.status);
    const out = extractChatContent(data);
    if (!out) throw new AIError('빈 결과를 받았어요', 0);
    return out;
  }

  async function callAnthropic(text, system, key, model) {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model,
        max_tokens: 2048,
        system,
        messages: [{ role: 'user', content: text }],
      }),
    });
    const data = await parseJsonResponse(res);
    if (!res.ok) throw apiErrorFrom(data, res.status);
    const out = ((data && data.content) || [])
      .filter((c) => c && c.type === 'text')
      .map((c) => c.text || '').join('').trim();
    if (!out) throw new AIError('빈 결과를 받았어요', 0);
    return out;
  }

  async function callAI(text, modeKey, provider, key, model) {
    const system = MODES[modeKey].system;
    if (provider === 'gemini') return callGemini(text, system, key, model);
    if (provider === 'openai') {
      return callOpenAICompatible('https://api.openai.com/v1/chat/completions', {}, text, system, key, model);
    }
    if (provider === 'openrouter') {
      return callOpenAICompatible('https://openrouter.ai/api/v1/chat/completions', {
        'HTTP-Referer': 'https://artaing.github.io/airoom/voice/',
        'X-Title': 'Voice Note',
      }, text, system, key, model);
    }
    if (provider === 'anthropic') return callAnthropic(text, system, key, model);
    throw new AIError('지원하지 않는 AI 제공자예요', 0);
  }

  function friendlyAIError(err, provider) {
    const p = PROVIDERS[provider] ? PROVIDERS[provider].short : 'AI';
    const status = err && err.status;
    const rawMsg = err && err.message ? String(err.message) : '';
    if (/api key not valid|api_key_invalid|invalid api key/i.test(rawMsg)) {
      return `${p} API 키가 올바르지 않아요. 설정에서 키를 확인해 주세요.`;
    }
    if (status === 401 || status === 403) return `${p} API 키가 올바르지 않아요. 설정에서 키를 확인해 주세요.`;
    if (status === 429) return `${p} 사용 한도에 걸렸어요. 잠시 뒤 다시 시도해 주세요.`;
    if (status === 404) return `${p} 모델을 찾을 수 없어요. 설정에서 모델 이름을 확인해 주세요.`;
    if (status >= 500) return `${p} 서버가 잠시 불안정해요. 잠시 뒤 다시 시도해 주세요.`;
    if (err instanceof TypeError) return `${p}에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.`;
    const msg = rawMsg ? rawMsg.slice(0, 140) : '알 수 없는 오류';
    return `${p} 호출 실패: ${msg}`;
  }

  // ---------- 토스트 ----------
  function toast(message, ms) {
    if (!els.toast) return;
    els.toast.textContent = message;
    els.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.remove('show'), ms || 2200);
  }

  // ---------- 클립보드 ----------
  function legacyCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, ta.value.length);
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    if (!ok) throw new Error('copy failed');
  }

  async function copyText(text, okMessage) {
    if (!text) return;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        legacyCopy(text);
      }
      toast(okMessage || '복사했어요 ✓');
    } catch (e) {
      try {
        legacyCopy(text);
        toast(okMessage || '복사했어요 ✓');
      } catch (e2) {
        toast('복사하지 못했어요. 길게 눌러 직접 복사해 주세요.');
      }
    }
  }

  // ---------- 공유 (Web Share API) ----------
  async function shareText(text) {
    if (!text) return;
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ text });
      } catch (e) {
        if (e && e.name === 'AbortError') return; // 사용자가 공유 시트를 취소: 조용히 무시
        copyText(text, '공유를 열지 못해 복사했어요 ✓');
      }
      return;
    }
    copyText(text, '이 브라우저는 공유를 지원하지 않아 복사했어요 ✓');
  }

  // ---------- 테마 ----------
  function getThemePref() {
    try {
      const v = localStorage.getItem(STORE.theme);
      return (v === 'light' || v === 'dark' || v === 'auto') ? v : 'auto';
    } catch (e) { return 'auto'; }
  }
  function applyTheme(pref) {
    const root = document.documentElement;
    if (pref === 'auto') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', pref);
    const label = pref === 'auto' ? '자동' : pref === 'light' ? '라이트' : '다크';
    els.themeBtn.title = '테마: ' + label;
    els.themeBtn.setAttribute('aria-label', '테마 바꾸기 (현재: ' + label + ')');
    const metaLight = document.querySelector('meta[name="theme-color"][media*="light"]');
    const metaDark = document.querySelector('meta[name="theme-color"][media*="dark"]');
    if (pref === 'light') {
      if (metaLight) metaLight.setAttribute('content', '#f3f4f8');
    } else if (pref === 'dark') {
      if (metaDark) metaDark.setAttribute('content', '#0b0d12');
    }
  }
  function cycleTheme() {
    const order = ['auto', 'light', 'dark'];
    const cur = getThemePref();
    const next = order[(order.indexOf(cur) + 1) % order.length];
    try { localStorage.setItem(STORE.theme, next); } catch (e) { /* ignore */ }
    applyTheme(next);
    toast('테마: ' + (next === 'auto' ? '기기 설정 따름' : next === 'light' ? '라이트' : '다크'), 1400);
  }

  // ---------- 받아쓰기 (Web Speech API) ----------
  function setListeningUI(on) {
    document.body.classList.toggle('is-listening', on);
    els.micBtn.classList.toggle('listening', on);
    els.micBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    els.micBtn.setAttribute('aria-label', on ? '받아쓰기 멈추기' : '음성 받아쓰기 시작');
    els.micLabel.textContent = on ? '말하는 중… 누르면 멈춰요' : '누르고 말하기';
    syncListenStatus();
  }

  function syncListenStatus() {
    if (listening) {
      els.listenStatus.textContent = '듣고 있어요… 말을 마치면 마이크를 한 번 더 눌러 멈춰요';
      return;
    }
    if (!SpeechRecognitionCtor) {
      els.listenStatus.textContent = '이 브라우저에서는 음성 인식을 쓸 수 없어요. 직접 입력하거나 크롬·삼성 인터넷에서 열어 주세요';
      return;
    }
    els.listenStatus.textContent = els.transcript.value.trim()
      ? '받아쓰기 끝! 내용을 직접 고치거나 아래에서 마음에 맞게 다듬어 보세요'
      : '마이크를 누르면 받아쓰기를 시작해요';
  }

  function saveDraftSoon() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      try {
        const v = els.transcript.value;
        if (v) localStorage.setItem(STORE.draft, v);
        else localStorage.removeItem(STORE.draft);
      } catch (e) { /* ignore */ }
    }, 300);
  }

  function appendFinal(text) {
    const piece = String(text || '').trim();
    if (!piece) return;
    const cur = els.transcript.value;
    const needsSpace = cur && !/\s$/.test(cur);
    els.transcript.value = cur + (needsSpace ? ' ' : '') + piece;
    els.transcript.scrollTop = els.transcript.scrollHeight;
    saveDraftSoon();
  }

  function handleRecognitionResult(event) {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const res = event.results[i];
      const txt = res[0] ? res[0].transcript : '';
      if (res.isFinal) appendFinal(txt);
      else interim += txt;
    }
    if (interim.trim()) {
      els.interim.textContent = interim.trim();
      els.interim.hidden = false;
    } else {
      els.interim.textContent = '';
      els.interim.hidden = true;
    }
  }

  function handleRecognitionError(event) {
    const code = event && event.error;
    if (!code || code === 'aborted') return;
    if (code === 'no-speech') return; // 계속 듣는 상태 유지 (onend에서 자동 재시작)
    if (code === 'not-allowed' || code === 'service-not-allowed') {
      stopListening();
      toast('마이크 권한이 필요해요. 주소창 옆 사이트 설정에서 마이크를 허용해 주세요.', 4000);
      return;
    }
    if (code === 'audio-capture') {
      stopListening();
      toast('마이크를 찾을 수 없어요. 연결을 확인해 주세요.', 3500);
      return;
    }
    if (code === 'network') {
      stopListening();
      toast('음성 인식 서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.', 3500);
      return;
    }
    stopListening();
    toast('음성 인식 오류가 났어요 (' + code + ')', 3000);
  }

  function handleRecognitionEnd() {
    if (listening && !manualStop) {
      // 안드로이드 크롬은 잠깐 조용하면 자동으로 끝나므로, 계속 듣는 동안 다시 시작한다.
      clearTimeout(restartTimer);
      restartTimer = setTimeout(() => {
        if (!listening || manualStop) return;
        if (!startNewRecognition()) {
          finishListening();
          toast('음성 인식을 계속하지 못했어요. 마이크를 다시 눌러 주세요.');
        }
      }, 160);
      return;
    }
    finishListening();
  }

  function startNewRecognition() {
    try {
      const rec = new SpeechRecognitionCtor();
      rec.lang = 'ko-KR';
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      rec.onresult = handleRecognitionResult;
      rec.onerror = handleRecognitionError;
      rec.onend = handleRecognitionEnd;
      recognition = rec;
      rec.start();
      return true;
    } catch (e) {
      return false;
    }
  }

  function startListening() {
    if (!SpeechRecognitionCtor) {
      toast('이 브라우저는 음성 인식을 지원하지 않아요. 크롬이나 삼성 인터넷에서 열어 주세요.', 3500);
      els.transcript.focus();
      return;
    }
    if (!window.isSecureContext) {
      toast('음성 인식은 HTTPS 주소에서만 동작해요.', 3000);
      return;
    }
    if (listening) return;
    manualStop = false;
    clearTimeout(restartTimer);
    if (!startNewRecognition()) {
      toast('음성 인식을 시작하지 못했어요. 잠시 뒤 다시 눌러 주세요.', 3000);
      return;
    }
    listening = true;
    setListeningUI(true);
  }

  function finishListening() {
    listening = false;
    manualStop = false;
    clearTimeout(restartTimer);
    els.interim.textContent = '';
    els.interim.hidden = true;
    setListeningUI(false);
  }

  function stopListening() {
    manualStop = true;
    listening = false;
    clearTimeout(restartTimer);
    try { if (recognition) recognition.stop(); } catch (e) { /* ignore */ }
    finishListening();
  }

  function toggleMic() {
    if (listening) stopListening();
    else startListening();
  }

  // ---------- 결과 ----------
  function showResult(data) {
    currentResult = data;
    els.resultCard.hidden = false;
    els.resultMeta.textContent = data.meta;
    els.resultMeta.classList.toggle('warn', data.meta.indexOf('⚠️') === 0);
    els.result.textContent = data.text;
    document.querySelectorAll('.mode-btn').forEach((b) => {
      b.classList.toggle('current', b.dataset.mode === data.mode);
    });
    try { els.resultCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) { /* ignore */ }
  }

  function setBusy(on, modeKey) {
    busy = on;
    els.modeStatus.hidden = !on;
    document.querySelectorAll('.mode-btn').forEach((b) => {
      b.classList.toggle('busy', on && b.dataset.mode === modeKey);
      b.disabled = on;
    });
  }

  async function handleMode(modeKey) {
    const mode = MODES[modeKey];
    if (!mode || busy) return;
    const input = els.transcript.value.trim();
    if (!input) {
      toast('먼저 마이크로 말하거나 글로 입력해 주세요.');
      els.transcript.focus();
      return;
    }
    if (listening) stopListening();
    setBusy(true, modeKey);

    const info = activeProviderInfo();
    let resultText = '';
    let meta = '';
    try {
      if (info.available) {
        const model = getModel(info.provider);
        try {
          resultText = await callAI(input, modeKey, info.provider, info.key, model);
          meta = `${mode.label} · ${PROVIDERS[info.provider].short} (${model})`;
        } catch (err) {
          const reason = friendlyAIError(err, info.provider);
          resultText = mode.local(input);
          meta = `⚠️ ${reason} 기본 정리로 대신했어요.`;
        }
      } else {
        resultText = mode.local(input);
        meta = '기본 정리 (로컬) · 설정에서 Google Gemini 무료 키를 넣으면 AI가 더 자연스럽게 다듬어요.';
      }
    } catch (err) {
      resultText = mode.local(input);
      meta = '⚠️ 정리 중 문제가 생겨 기본 정리로 대신했어요.';
    } finally {
      setBusy(false);
    }

    resultText = String(resultText || '').trim();
    if (!resultText) {
      toast('다듬은 결과가 비어 있어요. 입력을 조금 더 넣어 보세요.');
      return;
    }
    showResult({ mode: modeKey, text: resultText, source: input, meta });
    addHistory({ mode: modeKey, text: resultText, source: input, createdAt: Date.now() });
  }

  // ---------- 최근 기록 ----------
  function loadHistory() {
    const raw = readJSON(STORE.history, []);
    if (!Array.isArray(raw)) return [];
    return raw.filter((it) => it && typeof it === 'object' && typeof it.text === 'string' && it.text)
      .slice(0, MAX_HISTORY)
      .map((it) => ({
        id: typeof it.id === 'string' ? it.id : uid(),
        mode: MODES[it.mode] ? it.mode : 'clean',
        text: it.text,
        source: typeof it.source === 'string' ? it.source : '',
        createdAt: typeof it.createdAt === 'number' ? it.createdAt : Date.now(),
      }));
  }
  function persistHistory() { writeJSON(STORE.history, history); }

  function addHistory(entry) {
    history.unshift({
      id: uid(),
      mode: entry.mode,
      text: entry.text,
      source: entry.source || '',
      createdAt: entry.createdAt || Date.now(),
    });
    if (history.length > MAX_HISTORY) history = history.slice(0, MAX_HISTORY);
    persistHistory();
    renderHistory();
  }

  function deleteHistoryItem(id) {
    history = history.filter((it) => it.id !== id);
    persistHistory();
    renderHistory();
    toast('기록을 지웠어요', 1400);
  }

  function formatTime(ts) {
    const d = new Date(ts);
    const now = new Date();
    const ampm = d.getHours() < 12 ? '오전' : '오후';
    const h = d.getHours() % 12 || 12;
    const hm = `${ampm} ${h}:${pad2(d.getMinutes())}`;
    const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
    if (sameDay) return hm;
    const y = d.getFullYear() !== now.getFullYear() ? `${d.getFullYear()}. ` : '';
    return `${y}${d.getMonth() + 1}월 ${d.getDate()}일 ${hm}`;
  }

  function buildHistoryItem(item) {
    const li = document.createElement('li');
    li.className = 'history-item';
    li.dataset.id = item.id;

    const top = document.createElement('div');
    top.className = 'h-top';

    const modeEl = document.createElement('span');
    modeEl.className = 'h-mode';
    modeEl.textContent = MODES[item.mode] ? MODES[item.mode].label : '정리';

    const timeEl = document.createElement('time');
    timeEl.className = 'h-time';
    timeEl.textContent = formatTime(item.createdAt);

    const actions = document.createElement('div');
    actions.className = 'h-actions';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'h-btn';
    copyBtn.title = '복사';
    copyBtn.setAttribute('aria-label', '이 기록 복사');
    copyBtn.innerHTML = ICON_COPY;
    copyBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      copyText(item.text, '기록을 복사했어요 ✓');
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'h-btn del';
    delBtn.title = '삭제';
    delBtn.setAttribute('aria-label', '이 기록 삭제');
    delBtn.innerHTML = ICON_TRASH;
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      deleteHistoryItem(item.id);
    });

    actions.append(copyBtn, delBtn);
    top.append(modeEl, timeEl, actions);

    const textEl = document.createElement('p');
    textEl.className = 'history-text';
    textEl.textContent = item.text;
    textEl.title = '눌러서 펼치기';
    textEl.addEventListener('click', () => li.classList.toggle('expanded'));

    li.append(top, textEl);
    return li;
  }

  function renderHistory() {
    els.historyList.textContent = '';
    els.historyEmpty.hidden = history.length > 0;
    els.clearHistoryBtn.disabled = history.length === 0;
    els.clearHistoryBtn.hidden = history.length === 0;
    for (const item of history) els.historyList.appendChild(buildHistoryItem(item));
  }

  // ---------- 설정 UI ----------
  function selectedProviderInForm() {
    const r = els.settingsDialog.querySelector('input[name="provider"]:checked');
    return r ? r.value : 'gemini';
  }

  function refreshProviderOptionStyles() {
    els.settingsDialog.querySelectorAll('input[name="provider"]').forEach((r) => {
      const opt = r.closest('.provider-option');
      if (opt) opt.classList.toggle('selected', r.checked);
    });
  }

  function renderKeyFields() {
    const p = selectedProviderInForm();
    if (p === 'none') {
      els.keyFields.hidden = true;
      return;
    }
    els.keyFields.hidden = false;
    const info = PROVIDERS[p];
    els.geminiGuide.hidden = p !== 'gemini';
    els.apiKey.value = getKey(p);
    els.apiKey.type = 'password';
    els.toggleKeyBtn.textContent = '보기';
    els.apiKey.placeholder = info.placeholder || 'API 키를 붙여넣으세요';
    els.modelInput.value = String((settings.models && settings.models[p]) || '').trim();
    els.modelInput.placeholder = info.model || '';

    els.keyHint.textContent = '';
    if (p === 'gemini') {
      els.keyHint.textContent = info.keyHint;
    } else {
      els.keyHint.appendChild(document.createTextNode('키 발급: '));
      const a = document.createElement('a');
      a.href = info.keyUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.className = 'hint-link';
      a.textContent = info.keyUrl.replace(/^https:\/\//, '');
      els.keyHint.appendChild(a);
      els.keyHint.appendChild(document.createTextNode(' — ' + info.keyHint));
    }
  }

  function renderSettingsForm() {
    const p = settings.provider || 'gemini';
    els.settingsDialog.querySelectorAll('input[name="provider"]').forEach((r) => {
      r.checked = (r.value === p);
    });
    refreshProviderOptionStyles();
    renderKeyFields();
  }

  function openSettings() {
    renderSettingsForm();
    if (typeof els.settingsDialog.showModal === 'function') {
      if (!els.settingsDialog.open) els.settingsDialog.showModal();
    } else {
      els.settingsDialog.setAttribute('open', '');
    }
    document.body.classList.add('modal-open');
  }

  function closeSettings() {
    if (typeof els.settingsDialog.close === 'function') {
      if (els.settingsDialog.open) els.settingsDialog.close();
    } else {
      els.settingsDialog.removeAttribute('open');
    }
    document.body.classList.remove('modal-open');
  }

  function saveSettingsFromForm() {
    const p = selectedProviderInForm();
    const next = {
      provider: p,
      keys: { ...settings.keys },
      models: { ...settings.models },
    };
    if (p !== 'none') {
      const key = els.apiKey.value.replace(/\s+/g, '');
      if (key) next.keys[p] = key; else delete next.keys[p];
      const model = els.modelInput.value.trim().replace(/^models\//, '');
      if (model) next.models[p] = model; else delete next.models[p];
    }
    settings = next;
    persistSettings();
    updateProviderBadge();
    closeSettings();
    if (p === 'none') toast('API 키 없이 기본 정리로 설정했어요');
    else if (!getKey(p)) toast('저장했어요. 키를 넣기 전까지는 기본 정리로 동작해요', 3000);
    else toast(PROVIDERS[p].short + ' 키를 저장했어요 ✓');
  }

  function forgetCurrentProviderKey() {
    const p = selectedProviderInForm();
    if (p === 'none') return;
    delete settings.keys[p];
    persistSettings();
    updateProviderBadge();
    renderKeyFields();
    toast(PROVIDERS[p].short + ' 키를 지웠어요', 1600);
  }

  // ---------- 설치(PWA) ----------
  function setupInstall() {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      els.installBtn.hidden = false;
    });
    els.installBtn.addEventListener('click', async () => {
      if (!deferredInstallPrompt) return;
      try {
        deferredInstallPrompt.prompt();
        await deferredInstallPrompt.userChoice;
      } catch (e) { /* ignore */ }
      deferredInstallPrompt = null;
      els.installBtn.hidden = true;
    });
    window.addEventListener('appinstalled', () => {
      els.installBtn.hidden = true;
      deferredInstallPrompt = null;
      toast('홈 화면에 추가했어요 ✓');
    });
  }

  // ---------- 초기화 ----------
  function cacheEls() {
    [
      'installBtn', 'themeBtn', 'settingsBtn', 'clearInputBtn', 'transcript', 'interim',
      'listenStatus', 'modeStatus', 'providerBadge', 'modeGrid', 'resultCard', 'resultTitle',
      'useResultBtn', 'shareBtn', 'copyBtn', 'resultMeta', 'result', 'clearHistoryBtn', 'historyList',
      'historyEmpty', 'micBtn', 'micLabel', 'toast', 'settingsDialog', 'closeSettingsBtn',
      'apiKey', 'toggleKeyBtn', 'keyFields', 'geminiGuide', 'keyHint', 'modelInput',
      'saveSettingsBtn', 'forgetKeyBtn',
    ].forEach((id) => { els[id] = $(id); });
  }

  function bindEvents() {
    // 마이크
    els.micBtn.addEventListener('click', toggleMic);

    // 받아쓰기 입력
    els.transcript.addEventListener('input', () => {
      saveDraftSoon();
      syncListenStatus();
    });
    els.clearInputBtn.addEventListener('click', () => {
      if (listening) stopListening();
      if (!els.transcript.value) { els.transcript.focus(); return; }
      els.transcript.value = '';
      try { localStorage.removeItem(STORE.draft); } catch (e) { /* ignore */ }
      els.resultCard.hidden = true;
      currentResult = null;
      document.querySelectorAll('.mode-btn').forEach((b) => b.classList.remove('current'));
      syncListenStatus();
      els.transcript.focus();
    });

    // 모드
    els.modeGrid.addEventListener('click', (e) => {
      const btn = e.target.closest('.mode-btn');
      if (!btn) return;
      handleMode(btn.dataset.mode);
    });

    // 결과
    els.copyBtn.addEventListener('click', () => {
      if (currentResult && currentResult.text) copyText(currentResult.text, '복사했어요 ✓');
    });
    els.shareBtn.addEventListener('click', () => {
      if (currentResult && currentResult.text) shareText(currentResult.text);
    });
    els.useResultBtn.addEventListener('click', () => {
      if (!currentResult || !currentResult.text) return;
      if (listening) stopListening();
      els.transcript.value = currentResult.text;
      saveDraftSoon();
      syncListenStatus();
      try { els.transcript.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { /* ignore */ }
      els.transcript.focus();
      toast('받아쓰기 칸으로 옮겼어요. 더 고쳐서 다시 다듬어 보세요', 2200);
    });

    // 최근 기록
    els.clearHistoryBtn.addEventListener('click', () => {
      if (!history.length) return;
      if (!window.confirm('최근 기록을 모두 지울까요?')) return;
      history = [];
      persistHistory();
      renderHistory();
      toast('최근 기록을 모두 지웠어요', 1600);
    });

    // 테마·설정
    els.themeBtn.addEventListener('click', cycleTheme);
    els.settingsBtn.addEventListener('click', openSettings);
    els.closeSettingsBtn.addEventListener('click', closeSettings);
    els.settingsDialog.addEventListener('click', (e) => {
      if (e.target === els.settingsDialog) closeSettings();
    });
    els.settingsDialog.addEventListener('close', () => {
      document.body.classList.remove('modal-open');
    });
    els.settingsDialog.addEventListener('change', (e) => {
      if (e.target && e.target.name === 'provider') {
        refreshProviderOptionStyles();
        renderKeyFields();
      }
    });
    els.toggleKeyBtn.addEventListener('click', () => {
      const show = els.apiKey.type === 'password';
      els.apiKey.type = show ? 'text' : 'password';
      els.toggleKeyBtn.textContent = show ? '숨기기' : '보기';
    });
    els.saveSettingsBtn.addEventListener('click', saveSettingsFromForm);
    els.forgetKeyBtn.addEventListener('click', forgetCurrentProviderKey);

    // 페이지 이탈 시 정리
    window.addEventListener('pagehide', () => {
      if (listening) stopListening();
      clearTimeout(restartTimer);
      clearTimeout(draftTimer);
    });
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => { /* 오프라인 지원 실패해도 앱은 동작 */ });
    });
  }

  function init() {
    cacheEls();
    settings = loadSettings();
    history = loadHistory();

    // 초안 복원
    try {
      const draft = localStorage.getItem(STORE.draft);
      if (draft) els.transcript.value = draft;
    } catch (e) { /* ignore */ }

    applyTheme(getThemePref());
    updateProviderBadge();
    renderHistory();
    syncListenStatus();
    bindEvents();
    setupInstall();
    registerServiceWorker();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

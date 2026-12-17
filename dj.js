(function () {
  const $ = (s) => document.querySelector(s);
  const socket = io();

  const state = {
    code: null,
    name: '',
    pin: null,
    open: true,
    fire: 0,
    fireDirty: false,
    announce: null,
    contest: null,
    requests: {},
    history: null,
    hosts: 0,
    maxHosts: 0,
    bans: 0,
    sortBy: localStorage.getItem('djSort') || 'queue',
  };
  const storeKey = 'djEvent';

  const soundOn = localStorage.getItem('djSound') !== '0';
  $('#sound-toggle').checked = soundOn;
  $('#sound-toggle').addEventListener('change', () => {
    localStorage.setItem('djSound', $('#sound-toggle').checked ? '1' : '0');
  });

  let audioCtx = null;
  function beep() {
    if (!$('#sound-toggle').checked) return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.frequency.value = 880;
      o.type = 'sine';
      g.gain.setValueAtTime(0.12, audioCtx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.5);
      o.connect(g); g.connect(audioCtx.destination);
      o.start(); o.stop(audioCtx.currentTime + 0.5);
    } catch (e) { /* ticho */ }
  }

  function flash() {
    document.body.classList.remove('gflash'); void document.body.offsetWidth; document.body.classList.add('gflash');
  }

  /* ---------- Připojení / event ---------- */
  function enter(ev, silent) {
    state.code = ev.code;
    state.name = ev.name;
    state.pin = ev.pin || null;
    if (ev.theme) { myTheme = ev.theme; applyTheme(ev.theme); }
    else { const p = themePref(); if (p) { myTheme = p; applyTheme(p); } }
    applyState(ev);
    document.title = state.name + ' · DJ';
    showMain();
    updateHeader();
    pwaRegister();
    syncPush();
    if (!silent) history.replaceState(null, '', '/dj?code=' + state.code);
    try {
      const saved = JSON.parse(localStorage.getItem(storeKey)) || {};
      saved.code = state.code; saved.name = state.name; saved.pin = state.pin;
      localStorage.setItem(storeKey, JSON.stringify(saved));
    } catch { /* ignore */ }
  }

  function submitJoin(code, name, pin, silent) {
    socket.emit('dj:join', { code, name, pin, session: authToken() || undefined }, (res) => {
      if (!res.ok) {
        if (res.needPin) {
          pendingPin = { code, name };
          if (silent) showSetup();
          $('#pin-modal').hidden = false; $('#pin-input').value = ''; $('#pin-input').focus();
        } else {
          $('#dj-setup-err').textContent = srvCsToEn(res.error);
          $('#dj-setup-err').hidden = false;
        }
        return;
      }
      $('#dj-setup-err').hidden = true;
      $('#pin-modal').hidden = true;
      enter({ ...res.event, pin: res.pin }, silent);
    });
  }
  let pendingPin = null;
  $('#pin-submit').addEventListener('click', () => {
    const pin = $('#pin-input').value.trim();
    if (!pendingPin) return;
    socket.emit('dj:join', { ...pendingPin, pin }, (res) => {
      if (!res.ok) {
        $('#pin-err').textContent = srvCsToEn(res.error);
        $('#pin-err').hidden = false;
        return;
      }
      $('#pin-err').hidden = true;
      $('#pin-modal').hidden = true;
      enter({ ...res.event, pin: res.pin }, true);
    });
  });
  $('#pin-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#pin-submit').click(); });

  $('#dj-setup-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const code = $('#dj-code').value.trim().toUpperCase();
    const name = $('#dj-name').value.trim();
    const pin = $('#dj-pin').value.trim();
    $('#dj-code').value = code;
    submitJoin(code, name, pin, false);
  });

  /* ---------- DJ účet ---------- */
  let account = null;
  let mine = [];
  let authMode = 'login';
  function authToken() { try { return localStorage.getItem('djSession'); } catch { return null; } }
  function setAuthToken(v) { try { if (v) localStorage.setItem('djSession', v); else localStorage.removeItem('djSession'); } catch {} }
  function renderMine() {
    const list = $('#dj-mine-list');
    if (!mine.length) {
      list.innerHTML = '<p class="muted">' + t('dj_mine_empty') + '</p>';
      return;
    }
    list.innerHTML = mine.map((ev) =>
      `<button class="mine-item" data-mine="${esc(ev.code)}">${esc(ev.name)} <em>#${esc(ev.code)}</em></button>`).join('');
  }
  function renderAuth() {
    const logged = !!account;
    $('#dj-auth-form').hidden = logged;
    $('#dj-auth-ok').hidden = !logged;
    $('#auth-err').hidden = true;
    if (logged) {
      $('#dj-auth-name').textContent = account;
      renderMine();
    } else {
      $('#auth-name-field').hidden = authMode !== 'register';
      $('#auth-submit').textContent = authMode === 'register' ? t('dj_auth_register_btn') : t('dj_auth_submit');
    }
  }
  function tryAuth() {
    if (!authToken()) return renderAuth();
    socket.emit('dj:me', { session: authToken() }, (res) => {
      if (res && res.ok) { account = res.name; mine = res.events || []; }
      renderAuth();
    });
  }
  function setAuthMode(m) {
    authMode = m;
    $('#auth-tab-login').classList.toggle('active', m === 'login');
    $('#auth-tab-reg').classList.toggle('active', m === 'register');
    renderAuth();
  }
  $('#auth-tab-login').addEventListener('click', () => setAuthMode('login'));
  $('#auth-tab-reg').addEventListener('click', () => setAuthMode('register'));
  $('#dj-auth-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const login = $('#auth-login').value.trim().toLowerCase();
    const password = $('#auth-pass').value;
    const name = $('#auth-name').value.trim();
    if (!login || !password) return;
    const act = authMode === 'register' ? 'dj:register' : 'dj:login';
    socket.emit(act, { login, name, password }, (res) => {
      if (!res.ok) {
        $('#auth-err').textContent = srvCsToEn(res.error);
        $('#auth-err').hidden = false;
        return;
      }
      setAuthToken(res.session);
      account = res.name;
      mine = res.events || [];
      renderAuth();
    });
  });
  $('#auth-logout').addEventListener('click', () => {
    socket.emit('dj:logout', { session: authToken() || undefined });
    setAuthToken(null);
    account = null;
    mine = [];
    renderAuth();
  });
  document.addEventListener('click', (e) => {
    const mineBtn = e.target.closest('[data-mine]');
    if (!mineBtn) return;
    submitJoin(mineBtn.getAttribute('data-mine'), '', '', true);
  });

  socket.on('connect', () => {
    const saved = (() => { try { return JSON.parse(localStorage.getItem(storeKey)); } catch { return null; } })();
    const qcode = (qs('code') || '').toUpperCase().trim();
    if (qcode && qcode !== (saved && saved.code)) {
      submitJoin(qcode, '', '', true);
    } else if (saved && saved.code) {
      submitJoin(saved.code, saved.name, saved.pin || '', true);
    } else {
      showSetup();
    }
    tryAuth();
  });

  function showSetup() {
    $('#dj-setup').hidden = false;
    $('#dj-main').hidden = true;
    renderAuth();
  }
  function showMain() {
    $('#dj-setup').hidden = true;
    $('#dj-main').hidden = false;
    render();
  }

  /* ---------- Stav ze serveru ---------- */
  function applyState(ev) {
    state.open = ev.open !== false;
    state.hosts = ev.hosts || 0;
    state.maxHosts = ev.maxHosts || 0;
    state.bans = ev.banCount || 0;
    state.fire = ev.fire || 0;
    state.announce = ev.announce || null;
    state.rules = ev.rules || { limitPerHour: 3, blocked: [] };
    state.contest = ev.contest || null;
    state.requests = {};
    (ev.requests || []).forEach((r) => { state.requests[r.id] = r; });
    render();
  }
  const onUpdate = (r) => {
    const prev = state.requests[r.id] && state.requests[r.id].status;
    state.requests[r.id] = r;
    render();
    if (prev && prev !== r.status) {
      if (r.status === 'accepted' || r.status === 'playing') flashCard(r.id, 'flash-accept');
      else if (r.status === 'rejected') flashCard(r.id, 'flash-reject');
    }
  };

  socket.on('request:new', (r) => { state.requests[r.id] = r; beep(); flash(); render(); });
  socket.on('request:update', onUpdate);
  socket.on('request:delete', ({ id }) => { delete state.requests[id]; render(); });
  socket.on('hosts:count', ({ hosts }) => { state.hosts = hosts; state.maxHosts = Math.max(state.maxHosts, hosts); render(); });
  socket.on('event:open', ({ open }) => { state.open = open; render(); });
  socket.on('floorfire', ({ count }) => { state.fire = count; fireBurst(); render(); });
  socket.on('announce', (a) => { state.announce = a; render(); });
  socket.on('rules', (r) => { state.rules = r; });
  socket.on('contest', (c) => { state.contest = c; if (c && $('#contest-modal').hidden === false) renderContestModal(); render(); });
  socket.on('contest:vote', ({ nick, title }) => {
    const cc = $('#contest-count');
    if (cc) { cc.classList.remove('pop'); void cc.offsetWidth; cc.classList.add('pop'); }
    toast(t('contest_vote_toast', { nick: nick || t('contest_anon'), title: title || '' }));
    render();
  });
  socket.on('host:nick', ({ hostId, name }) => {
    Object.values(state.requests).forEach((r) => {
      if (r.hostId === hostId) { r.nick = name; state.requests[r.id] = r; }
    });
    render();
  });
  socket.on('bans:count', ({ count }) => { state.bans = count || 0; render(); });

  function updateHeader() {
    $('#dj-event-name').textContent = state.name || 'DJ';
    $('#copy-link').textContent = state.code ? state.code + ' · ' + state.name : '…';
    $('#hosts-pill').textContent = '👥 ' + state.hosts;
    $('#songs-pill').textContent = '🎵 ' + Object.keys(state.requests).length;
    $('#fire-pill').textContent = '🔥 ' + state.fire;
    const b = $('#bans-count');
    b.textContent = state.bans || 0;
    b.hidden = !(state.bans > 0);
    const cc = $('#contest-count');
    const cv = state.contest && Array.isArray(state.contest.songs)
      ? state.contest.songs.reduce((a, s) => a + (s.votes || 0), 0)
      : 0;
    cc.textContent = cv;
    cc.hidden = !(state.contest && state.contest.active && cv > 0);
    const pc = $('#pin-chip');
    if (state.pin) {
      pc.hidden = false;
      pc.textContent = t('pin_chip') + ' ' + state.pin;
    } else {
      pc.hidden = true;
    }
    const ot = $('#open-toggle');
    ot.classList.toggle('closed', !state.open);
    ot.textContent = state.open ? t('open_ev') : t('closed_ev');
  }

  window.addEventListener('langchange', () => {
    updateHeader();
    render();
    renderAuth();
    if ($('#theme-modal').hidden === false) renderThemeGrid();
    if ($('#stats-modal').hidden === false) openStatsModal();
    if ($('#bans-modal').hidden === false) openBansModal();
  });

  /* ---------- 🔥 pálení parketu ---------- */
  function fireBurst() {
    const pill = $('#fire-pill');
    pill.classList.remove('pop'); void pill.offsetWidth; pill.classList.add('pop');
  }

  /* ---------- Sdílení: kopie + QR ---------- */
  let cachedPublic = undefined;
  async function publicLink(force) {
    if (!force && cachedPublic !== undefined) return cachedPublic;
    try {
      const r = await fetch('/public-url');
      cachedPublic = r.ok ? ((await r.text()).trim() || null) : null;
    } catch { cachedPublic = null; }
    return cachedPublic;
  }
  function hostLink() { return location.origin + '/host?code=' + state.code; }
  async function shareLink() {
    const p = await publicLink(false);
    return p ? p + '/host?code=' + state.code : hostLink();
  }

  $('#copy-link').addEventListener('click', copyLink);
  $('#qr-copy').addEventListener('click', copyLink);
  $('#pin-chip').addEventListener('click', async () => {
    if (!state.pin) return;
    try {
      await navigator.clipboard.writeText(state.pin);
      const old = $('#pin-chip').textContent;
      $('#pin-chip').textContent = t('pin_copied');
      setTimeout(() => { $('#pin-chip').textContent = old; }, 1500);
    } catch { toast(state.pin); }
  });

  async function copyLink() {
    if (!state.code) return;
    const link = await shareLink();
    try {
      await navigator.clipboard.writeText(link);
      const el = activeCopyEl();
      const old = el.textContent;
      el.textContent = t('copied');
      el.title = link;
      setTimeout(() => { el.textContent = old; }, 1500);
    } catch {
      prompt(t('copy_prompt'), link);
    }
  }
  function activeCopyEl() { return document.activeElement && document.activeElement.id === 'qr-copy' ? $('#qr-copy') : $('#copy-link'); }

  $('#btn-qr').addEventListener('click', async () => {
    if (!state.code) return;
    cachedPublic = undefined;
    const link = await shareLink();
    const local = hostLink();
    $('#qr-link').textContent = link;
    $('#qr-local').textContent = link !== local ? local : '';
    $('#qr-img').src = 'https://api.qrserver.com/v1/create-qr-code/?size=420x420&margin=8&data=' + encodeURIComponent(link);
    $('#qr-modal').hidden = false;
  });

  /* ---------- Otevřeno / uzavřeno ---------- */
  $('#open-toggle').addEventListener('click', () => {
    socket.emit('dj:open', { open: !state.open }, (res) => {
      if (res && res.ok) { state.open = res.open; render(); }
    });
  });

  /* ---------- Téma obrazovky ---------- */
  let myTheme = null;
  function themePref() { try { return JSON.parse(localStorage.getItem('djTheme')); } catch { return null; } }
  function setThemePref(th) { try { localStorage.setItem('djTheme', JSON.stringify(th)); } catch {} }
  function renderThemeGrid() {
    const grid = $('#theme-grid');
    grid.innerHTML = THEMES.map((th) => `
      <button class="theme-item ${myTheme && myTheme.accent === th.accent && (!myTheme.preset || myTheme.preset === th.id) ? 'active' : ''}"
              data-theme="${th.id}" type="button">
        <span class="theme-dot" style="background:${th.accent};color:${th.accent}"></span>
        <span>${esc(t('theme_' + th.id))}</span>
      </button>`).join('');
    $('#theme-accent').value = (myTheme && myTheme.accent) || DEFAULT_THEME.accent;
  }
  function pushTheme(th) {
    myTheme = th;
    applyTheme(th);
    setThemePref(th);
    if (state.code) socket.emit('dj:theme', { code: state.code, theme: th });
  }
  socket.on('theme', (th) => { myTheme = th; applyTheme(th); });
  function openThemeModal() {
    renderThemeGrid();
    $('#theme-modal').hidden = false;
  }
  $('#btn-theme').addEventListener('click', openThemeModal);
  document.addEventListener('click', (e) => {
    const item = e.target.closest('[data-theme]');
    if (!item) return;
    const th = THEMES.find((x) => x.id === item.getAttribute('data-theme'));
    if (th) { pushTheme({ preset: th.id, accent: th.accent }); renderThemeGrid(); }
  });
  $('#theme-accent').addEventListener('input', (e) => {
    pushTheme({ accent: e.target.value, preset: null });
    renderThemeGrid();
  });
  $('#theme-reset').addEventListener('click', () => {
    const d = THEMES[0];
    pushTheme({ preset: d.id, accent: d.accent });
    renderThemeGrid();
  });

  /* ---------- Statistiky + historie ---------- */
  function openStatsModal() {
    socket.emit('dj:history', null, (res) => {
      state.history = (res && res.history) || null;
      $('#stats-body').innerHTML = renderStats();
      $('#stats-modal').hidden = false;
    });
  }
  $('#btn-stats').addEventListener('click', openStatsModal);

  /* ---------- Banovaní hosté ---------- */
  function banReasonTxt(reason) {
    if (reason === 'ručně DJem') return t('ban_manual');
    if (String(reason || '').startsWith('automatický ban (') || String(reason || '').startsWith('auto-ban (')) {
      const m = String(reason).match(/\((\d+)/);
      return t('ban_auto', { n: m ? m[1] : '?' });
    }
    return reason || '';
  }
  function renderBans(list) {
    const body = $('#bans-body');
    if (!list || !list.length) {
      body.innerHTML = '<p class="empty">' + t('bans_empty') + '</p>';
      return;
    }
    body.innerHTML = list.map((b) => `
      <div class="ban-row">
        <div class="ban-info">
          <strong>${esc(b.nick || 'Host')}</strong>
          ${banReasonTxt(b.reason) ? `<span class="sub">${esc(banReasonTxt(b.reason))}${b.at ? ' · ' + fmtTime(b.at) : ''}</span>` : ''}
          ${b.words && b.words.length ? `<span class="sub ban-words"><span class="ban-words-label">${t('ban_words')}</span> ${esc(b.words.map((w) => '„' + w + '“').join(', '))}</span>` : ''}
        </div>
        <button class="btn btn-ghost" data-unban="${esc(b.hostId)}">${t('ban_unban')}</button>
      </div>`).join('');
  }
  function openBansModal() {
    $('#bans-modal').hidden = false;
    $('#bans-body').innerHTML = '<p class="empty">…</p>';
    socket.emit('dj:bans', null, (res) => {
      renderBans(res && res.ok ? res.bans : []);
    });
  }
  $('#btn-bans').addEventListener('click', openBansModal);
  document.addEventListener('click', (e) => {
    const u = e.target.closest('[data-unban]');
    if (!u) return;
    const hostId = u.getAttribute('data-unban');
    socket.emit('dj:unban', { hostId }, () => openBansModal());
  });
  $('#btn-announce').addEventListener('click', () => {
    $('#announce-text').value = state.announce ? state.announce.text : '';
    $('#announce-err').hidden = true;
    $('#announce-modal').hidden = false;
  });
  $('#announce-send').addEventListener('click', () => {
    const text = $('#announce-text').value.trim();
    socket.emit('dj:announce', { code: state.code, text }, (res) => {
      if (res && res.ok) $('#announce-modal').hidden = true;
      else {
        $('#announce-err').textContent = (res && res.error) || 'Chyba.';
        $('#announce-err').hidden = false;
      }
    });
  });
  $('#announce-clear').addEventListener('click', () => {
    socket.emit('dj:announce', { code: state.code, text: '' }, () => { $('#announce-modal').hidden = true; });
  });

  /* ---------- Soutěž Skladba večera ---------- */
  $('#btn-contest').addEventListener('click', () => {
    renderContestModal();
    $('#contest-modal').hidden = false;
  });

  function renderContestModal(err) {
    const c = state.contest;
    const body = $('#contest-body');
    const errHtml = err ? `<p class="err">⚠️ ${esc(err)}</p>` : '';
    if (!c || !c.active) {
      const pool = Object.values(state.requests).filter((r) => r.status === 'accepted' || r.status === 'playing');
      const canOpen = pool.length >= 2;
      body.innerHTML = `
        ${c && c.winner ? `
          <div class="contest-winner">
            <div class="cw-label">${t('cw_winner')}</div>
            <div class="cw-title">${esc(c.winner.title)}</div>
            ${c.winner.nick ? `<div class="cw-nick">${t('cw_for')} <b>${esc(c.winner.nick)}</b></div>` : ''}
            <div class="cw-votes">${c.winner.votes} ${t('cw_votes')}</div>
          </div>` : ''}
        ${errHtml}
        <p class="muted small">${canOpen ? t('contest_modal_empty') : t('contest_need', { n: pool.length })}</p>
        <button class="btn btn-primary" id="contest-open" type="button"${canOpen ? '' : ' disabled'}>${t('contest_open_btn')}</button>`;
      const b = $('#contest-open');
      if (b) b.addEventListener('click', () => {
        b.disabled = true;
        socket.emit('dj:contest', { code: state.code, action: 'open' }, (res) => {
          b.disabled = false;
          if (res && res.ok) { state.contest = res.contest; renderContestModal(); }
          else renderContestModal((res && res.error) || t('contest_err'));
        });
      });
      return;
    }
    body.innerHTML = `
      ${errHtml}
      <p class="muted small">${t('contest_modal_hint')}</p>
      <div class="contest-list">
        ${c.songs.map((s) => `
          <div class="contest-row static">
            <span class="contest-no">${esc(s.votes || 0)}</span>
            <span class="contest-title">${esc(s.title)}</span>
          </div>`).join('')}
      </div>
      <button class="btn btn-danger" id="contest-close" type="button">${t('contest_close_btn')}</button>`;
    const cb = $('#contest-close');
    if (cb) cb.addEventListener('click', () => {
      cb.disabled = true;
      socket.emit('dj:contest', { code: state.code, action: 'close' }, (res) => {
        cb.disabled = false;
        if (res && res.ok) { state.contest = res.contest; renderContestModal(); }
        else renderContestModal((res && res.error) || t('contest_err'));
      });
    });
  }

  function renderStats() {
    const all = Object.values(state.requests);    const total = all.length;
    const accepted = all.filter((r) => r.status === 'accepted' || r.status === 'playing').length;
    const played = all.filter((r) => r.status === 'played').length;
    const rejected = all.filter((r) => r.status === 'rejected').length;
    const pending = all.filter((r) => r.status === 'pending').length;
    const decided = accepted + played + rejected;
    const rate = decided ? Math.round(((accepted + played) / decided) * 100) : 0;
    const counts = {};
    all.forEach((r) => {
      if (r.status === 'rejected') return;
      const k = r.title.toLowerCase();
      counts[k] = counts[k] || { t: r.title, n: 0 };
      counts[k].n++;
    });
    const top = Object.values(counts).sort((a, b) => b.n - a.n).slice(0, 5);
    const h = state.history;
    const histHtml = h ? `
      <h3 class="stats-title">${t('hist_title')}</h3>
      <div class="hist-chips">
        <span>🎧 ${t('hist_played')}: <b>${h.allCount}</b></span>
        ${h.allTop && h.allTop.length ? `<span>👑 ${t('hist_top')}: <b>${esc(h.allTop[0].title)}</b> ×${h.allTop[0].n}</span>` : ''}
      </div>
      ${h.nights && h.nights.length ? `
        <ul class="top-list hist-list">
          ${h.nights.slice().reverse().map((n) => `
            <li class="hist-row">
              <span class="hist-day">${esc(n.day)}</span>
              <span>🎧 ${n.played}</span>
              <span>📮 ${n.requests}</span>
              <span>👥 ${n.hosts}</span>
              ${n.top && n.top.length ? `<em>${esc(n.top.map((x) => x.title + ' ×' + x.n).join(', '))}</em>` : ''}
            </li>`).join('')}
        </ul>` : `<p class="empty">${t('hist_no_data')}</p>`}
    ` : '';
    return `
      <div class="stat-grid">
        <div class="stat"><b>${total}</b><span>${t('stat_total')}</span></div>
        <div class="stat"><b>${accepted + played}</b><span>${t('stat_accepted')}</span></div>
        <div class="stat"><b>${rejected}</b><span>${t('stat_rejected')}</span></div>
        <div class="stat"><b>${pending}</b><span>${t('stat_pending')}</span></div>
        <div class="stat"><b>${rate}%</b><span>${t('stat_rate')}</span></div>
        <div class="stat"><b>${state.maxHosts}</b><span>${t('stat_maxhosts')}</span></div>
      </div>
      <h3 class="stats-title">${t('top_songs')}</h3>
      ${top.length
        ? `<ol class="top-list">${top.map((x, i) => `<li><span>#${i + 1}</span> ${esc(x.t)} <em>×${x.n}</em></li>`).join('')}</ol>`
        : '<p class="empty">—</p>'}
      ${histHtml}`;
  }

  /* ---------- Akce ---------- */
  document.querySelectorAll('.modal-close, .modal').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.hasAttribute('data-close') || e.target === el) {
        el.hidden = true;
      }
    });
  });

  $('#btn-clear').addEventListener('click', () => {
    const ids = Object.values(state.requests)
      .filter((r) => r.status === 'rejected' || r.status === 'played')
      .map((r) => r.id);
    ids.forEach((id) => socket.emit('dj:delete', { code: state.code, id }));
  });

  $('#btn-logout').addEventListener('click', () => {
    if (!confirm(t('logout_confirm'))) return;
    try { localStorage.removeItem(storeKey); } catch { /* ignore */ }
    try { socket.close(); } catch { /* ignore */ }
    location.href = '/';
  });

  $('#demo-btn').addEventListener('click', () => {
    if (state.code) socket.emit('dj:demo', { code: state.code });
  });

  function decide(id, action) { socket.emit('dj:decide', { code: state.code, id, action }); }
  function playIt(id) { socket.emit('dj:play', { code: state.code, id }); if (navigator.vibrate) navigator.vibrate(15); }
  function nowIt(id) { socket.emit('dj:nowplaying', { code: state.code, id }); }
  function del(id) { socket.emit('dj:delete', { code: state.code, id }); }

  /* ---------- Render ---------- */
  function sortSetlist(items) {
    return [...items].sort((a, b) => a.queueIndex - b.queueIndex);
  }

  function votesHtml(r) {
    if (!r.votes) return '';
    return `<div class="votes">
      <span class="v-up">👍 <b>${r.votes.up || 0}</b></span>
      <span class="v-down">👎 <b>${r.votes.down || 0}</b></span>
    </div>`;
  }

  function flashCard(id, cls) {
    const el = document.querySelector('[data-id="' + CSS.escape(id) + '"]');
    if (!el) return;
    el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls);
  }

  function requestCard(r, inQueue) {
    const auto = r.autoMatch ? `<div class="auto-match">${t('auto_match')} ${esc(r.autoMatch.title)}${r.autoMatch.artist ? ' · ' + esc(r.autoMatch.artist) : ''}</div>` : '';
    const nickLine = r.nick ? `<div class="dj-nick"><span class="nick-chip">${esc(r.nick)}</span>${r.msg ? `<span class="msg-chip">💬 ${esc(r.msg)}</span>` : ''}</div>` : (r.msg ? `<div class="dj-nick"><span class="msg-chip">💬 ${esc(r.msg)}</span></div>` : '');
    const realHost = !String(r.hostId || '').startsWith('demo');
    if (inQueue) {
      return `
      <article class="req-card dj-card">
        <div class="dj-card-main">
          <strong>${esc(r.title)}</strong>
          ${r.artist ? `<span class="sub">${esc(r.artist)}</span>` : ''}
          ${nickLine}
          <div class="dj-meta">
            <span class="time-in">${fmtTime(r.requestedAt)}</span>
            ${realHost ? `<button class="ban-btn" data-act="${esc(r.id)}" data-kind="ban" title="${t('ban_title')}">🚫</button>` : ''}
          </div>
          ${votesHtml(r)}
          ${auto}
        </div>
        <div class="dj-actions">
          <button class="act act-yes" data-act="${esc(r.id)}" data-kind="accept">✓<small>${t('act_accept')}</small></button>
          <button class="act act-no" data-act="${esc(r.id)}" data-kind="reject">✕<small>${t('act_reject')}</small></button>
        </div>
      </article>`;
    }
    const playing = r.status === 'playing';
    return `
      <article class="req-card dj-card setcard ${playing ? 'nowplaying' : ''}" data-id="${esc(r.id)}">
        <span class="drag-handle" title="Přetáhni nahoru / dolů" aria-label="Přetáhni">⠿</span>
        <span class="play-no">${esc(r.queueIndex)}</span>
        <div class="dj-card-main">
          <strong>${esc(r.title)}</strong>
          ${r.artist ? `<span class="sub">${esc(r.artist)}</span>` : ''}
          ${nickLine}
          ${votesHtml(r)}
        </div>
        <div class="setcard-right">
          <div class="setcard-btns">
            <button class="act ${playing ? 'act-led' : 'act-now'}" data-act="${esc(r.id)}" data-kind="now" ${playing ? 'disabled' : ''}>▶<small>${playing ? t('act_playing') : t('act_play')}</small></button>
            <button class="act act-played" data-act="${esc(r.id)}" data-kind="play">✓<small>${t('act_played')}</small></button>
          </div>
        </div>
        ${playing ? `<span class="eqwave">${eqHtml()}</span>` : ''}
      </article>`;
  }

  function eqHtml() {
    return Array.from({ length: 22 }, () => '<i></i>').join('');
  }

  let dragging = false, renderLater = false;
  function render() {
    if (dragging) { renderLater = true; return; }
    const all = Object.values(state.requests);
    const pending = all.filter((r) => r.status === 'pending').sort((a, b) => b.votes?.up - a.votes?.up || a.requestedAt - b.requestedAt);
    const accepted = all.filter((r) => r.status === 'accepted' || r.status === 'playing');
    const done = all.filter((r) => r.status === 'rejected' || r.status === 'played');

    updateHeader();

    $('#pending-list').innerHTML = pending.length
      ? pending.map((r) => requestCard(r, true)).join('')
      : '<p class="empty">' + t('queue_empty') + '</p>';

    const sorted = sortSetlist(accepted);
    $('#setlist').innerHTML = sorted.length
      ? sorted.map((r) => requestCard(r, false)).join('')
      : '<p class="empty">' + t('setlist_empty') + '</p>';

    $('#done-count').textContent = done.length;
    $('#done-list').innerHTML = done
      .map((r) => `
        <article class="req-card dj-card done-card" data-id="${esc(r.id)}">
          <div class="dj-card-main">
            <strong>${esc(r.title)}</strong>
            <span class="sub">${esc(r.artist || '')} · ${statusLabel(r.status)}</span>
          </div>
          <button class="act act-del" data-act="${esc(r.id)}" data-kind="del">${t('lbl_delete')}</button>
        </article>`)
      .join('');
  }

  /* ---------- Delegované události ---------- */
  document.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]');
    if (act) {
      const id = act.getAttribute('data-act');
      const kind = act.getAttribute('data-kind');
      if (kind === 'accept') decide(id, 'accept');
      else if (kind === 'reject') decide(id, 'reject');
      else if (kind === 'play') playIt(id);
      else if (kind === 'now') nowIt(id);
      else if (kind === 'del') del(id);
      else if (kind === 'ban') {
        const r = state.requests[id];
        if (r && confirm(t('ban_confirm'))) {
          const reason = (prompt(t('ban_prompt')) || '').trim();
          socket.emit('dj:ban', { code: state.code, hostId: r.hostId, reason });
        }
      }
      return;
    }
  });

  /* ---------- Pravidla večera ---------- */
  $('#btn-rules').addEventListener('click', () => {
    const r = state.rules || { limitPerHour: 3, blocked: [] };
    $('#rules-limit').value = r.limitPerHour;
    $('#rules-blocked').value = (r.blocked || []).join('\n');
    $('#rules-modal').hidden = false;
  });
  $('#rules-save').addEventListener('click', () => {
    const limit = parseInt($('#rules-limit').value, 10);
    const blocked = $('#rules-blocked').value.split(/\n|;/).map((x) => x.trim()).filter(Boolean);
    socket.emit('dj:rules', { limitPerHour: Number.isNaN(limit) ? 3 : limit, blocked }, (res) => {
      if (res && res.ok) {
        state.rules = res.rules;
        $('#rules-modal').hidden = true;
        toast(t('rules_saved'));
      } else toast('Chyba, zkus to znovu.');
    });
  });

  /* ---------- Export setlistu ---------- */
  function exportRows() {
    const all = Object.values(state.requests);
    const played = all.filter((r) => r.status === 'played').sort((a, b) => (a.playedAt || 0) - (b.playedAt || 0));
    const playing = all.filter((r) => r.status === 'playing');
    const queued = all.filter((r) => r.status === 'accepted').sort((a, b) => a.queueIndex - b.queueIndex);
    const label = { played: 'Odehráno', playing: 'Hraje', accepted: 'Ve frontě' };
    return [...played, ...playing, ...queued].map((r, i) => ({ n: i + 1, st: label[r.status], r }));
  }
  function csvCell(v) {
    let s = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // ochrana proti vzorcům v Excelu (texty píšou hosté)
    return '"' + s.replace(/"/g, '""') + '"';
  }
  $('#btn-export').addEventListener('click', () => {
    const n = exportRows().length;
    $('#export-count').textContent = n ? '🎵 ' + n : t('export_empty');
    $('#export-csv').disabled = !n; $('#export-copy').disabled = !n;
    $('#export-modal').hidden = false;
  });
  $('#export-csv').addEventListener('click', () => {
    const head = t('export_cols').split(';').map(csvCell).join(';');
    const lines = exportRows().map(({ n, st, r }) => [n, st, r.title, r.artist || '', r.bpm || '', r.nick || '',
      r.requestedAt ? fmtTime(r.requestedAt) : '', r.playedAt ? fmtTime(r.playedAt) : ''].map(csvCell).join(';'));
    const blob = new Blob(['\uFEFF' + [head, ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'setlist-' + (state.code || 'event') + '-' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
  $('#export-copy').addEventListener('click', async () => {
    const text = exportRows().map(({ n, r }) => n + '. ' + r.title + (r.artist ? ' – ' + r.artist : '')).join('\n');
    try { await navigator.clipboard.writeText(text); }
    catch {
      const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch { /* ignore */ }
      ta.remove();
    }
    toast(t('export_copied'));
  });

  /* ---------- Oznámení o nových žádostech ---------- */
  function pushOn() {
    return localStorage.getItem('djPush') === '1' && 'Notification' in window && Notification.permission === 'granted';
  }
  function renderPushBtn() { $('#btn-push').classList.toggle('on', pushOn()); }
  function syncPush() {
    renderPushBtn();
    if (pushOn() && state.code) enablePush(socket, 'dj', state.code); // po restartu serveru se odběr obnoví
  }
  $('#btn-push').addEventListener('click', async () => {
    if (pushOn()) {
      const sub = await currentPushSub();
      if (sub) { socket.emit('push:unsubscribe', { subscription: sub.toJSON() }); try { await sub.unsubscribe(); } catch { /* ignore */ } }
      localStorage.setItem('djPush', '0');
      renderPushBtn();
      toast(t('push_off'));
      return;
    }
    const r = await enablePush(socket, 'dj', state.code);
    if (!r.ok) { toast(pushErrorText(r.error)); return; }
    localStorage.setItem('djPush', '1');
    renderPushBtn();
    toast(t('push_dj_on'));
  });

  /* ---------- Přetahování karet v setlistu ---------- */
  (function setupDrag() {
    const list = $('#setlist');
    let card = null, startY = 0, moved = false, scrollTimer = null, lastY = 0;

    function cards() { return [...list.querySelectorAll('.setcard')]; }

    function finish(commit) {
      clearInterval(scrollTimer); scrollTimer = null;
      if (!card) return;
      card.classList.remove('dragging');
      document.body.classList.remove('is-dragging');
      const ids = cards().map((c) => c.getAttribute('data-id'));
      card = null; dragging = false;
      if (commit && moved) socket.emit('dj:reorder', { ids });
      if (renderLater) { renderLater = false; render(); }
    }

    function onMove(e) {
      if (!card) return;
      lastY = e.clientY;
      const others = cards().filter((c) => c !== card);
      let before = null;
      for (const c of others) {
        const b = c.getBoundingClientRect();
        if (e.clientY < b.top + b.height / 2) { before = c; break; }
      }
      const cur = card.nextElementSibling;
      const target = before || null;
      if (target !== cur && !(target === null && cur === null)) {
        if (Math.abs(e.clientY - startY) > 4) moved = true;
        list.insertBefore(card, target);
      }
    }

    list.addEventListener('pointerdown', (e) => {
      const h = e.target.closest('.drag-handle');
      if (!h) return;
      card = h.closest('.setcard');
      if (!card) return;
      e.preventDefault();
      dragging = true; moved = false; startY = lastY = e.clientY;
      card.classList.add('dragging');
      document.body.classList.add('is-dragging');
      try { h.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      scrollTimer = setInterval(() => {
        if (lastY < 80) window.scrollBy(0, -12);
        else if (lastY > window.innerHeight - 80) window.scrollBy(0, 12);
      }, 16);
    });
    list.addEventListener('pointermove', onMove);
    list.addEventListener('pointerup', () => finish(true));
    list.addEventListener('pointercancel', () => finish(false));
  })();

  /* ---------- Řazení setlistu ---------- */
  document.querySelectorAll('.sort-toggle button').forEach((b) => {
    b.addEventListener('click', () => {
      document.querySelectorAll('.sort-toggle button').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      state.sortBy = b.getAttribute('data-sort');
      localStorage.setItem('djSort', state.sortBy);
      render();
    });
  });

  render();
})();
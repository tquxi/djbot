(function () {
  const $ = (s) => document.querySelector(s);
  const socket = io();

  let myCode = (qs('code') || '').toUpperCase().trim();
  let myName = '';
  let myNick = localStorage.getItem('hostNick') || '';
  let joined = false;
  const myId = clientId();
  let myPub = null; // veřejné ID, pod kterým server posílá moje žádosti
  const myRequests = new Map();   // jen moje
  const allRequests = new Map();  // všechno (pro frontu parketu)
  const myVotes = (() => { try { return JSON.parse(localStorage.getItem('hostVotes') || '{}'); } catch { return {}; } })();
  let announce = null;
  let contest = null;
  let fire = 0;
  let myOffenses = 0;
  const contestVotedKey = () => 'contestVoted_' + myCode;
  let banned = false;

  const connDot = $('#conn-state');
  const connText = $('#conn-text');
  function setConn(ok, text) {
    connDot.classList.toggle('ok', ok);
    connText.textContent = text;
  }

  socket.on('connect', () => {
    setConn(true, t('online'));
    if (myCode) {
      if (myNick) joinEvent(myCode, true);
      else {
        $('#join-code').value = myCode;
        showScreen('join');
        $('#join-nick').focus();
      }
    }
  });
  socket.on('disconnect', () => setConn(false, t('connecting')));

  window.addEventListener('langchange', () => {
    setNick(myNick);
    renderChips();
    renderContest();
    fireCooldown();
    renderAll();
  });

  function renderChips() {
    const txt = t('dancer_chip', { name: myName, code: myCode });
    const chip1 = $('#event-chip');
    chip1.textContent = txt;
    chip1.hidden = false;
    const chip2 = $('#event-chip-2');
    chip2.hidden = false;
    chip2.className = 'event-chip hero';
    chip2.innerHTML = `<span class="hero-badge">🎧</span>
      <span><b>${esc(myName)}</b>
      <span class="sub">${myNick ? esc(myNick) + ' · ' : ''}#${esc(myCode)}</span></span>`;
  }

  function screens() { return ['join', 'request', 'status']; }
  function showScreen(name) {
    if (banned) return;
    screens().forEach((s) => ($('#screen-' + s).hidden = s !== name));
    window.scrollTo({ top: 0 });
  }

  function saveVotes() {
    localStorage.setItem('hostVotes', JSON.stringify(myVotes));
  }

  /* ---------- Připojení ---------- */
  function joinEvent(code, auto) {
    const nick = myNick || $('#join-nick').value.trim() || undefined;
    socket.emit('host:join', { code, clientId: myId, nick }, (res) => {
      if (res && res.banned) { showBanned(res.reason || res.error); return; }
      if (!res || !res.ok) {
        $('#join-err').textContent = srvCsToEn((res && res.error) || 'Nepovedlo se připojit.');
        $('#join-err').hidden = false;
        showScreen('join');
        return;
      }
      $('#join-err').hidden = true;
      myCode = res.event.code;
      myPub = res.me;
      myName = res.event.name;
      joined = true;
      applyHostTheme(res.event.theme || null);
      setNick(res.myNick);
      myOffenses = res.offenses || 0;
      announce = res.event.announce || null;
      contest = res.event.contest || null;
      rules = res.event.rules || rules;
      fire = res.event.fire || 0;
      if (res.nickBanned) { showBanned(res.nickErr || 'Byl jsi vyhozen.'); return; }
      if (res.nickErr) toast(res.nickErr);
      setClosedBanner(res.event.open !== undefined ? !res.event.open : false);
      renderContest();
      (res.floor || []).forEach((r) => allRequests.set(r.id, r));
      (res.requests || []).forEach((r) => {
        myRequests.set(r.id, r);
        allRequests.set(r.id, r);
      });
      $('#event-chip').hidden = false;
      $('#event-chip-2').hidden = false;
      renderChips();
      $('#profile-chip').hidden = false;
      $('#floor-section').hidden = false;
      if (history.replaceState) history.replaceState(null, '', '/host?code=' + myCode);
      pwaRegister();
      renderPushBtn();
      if (pushIsOn()) enablePush(socket, 'host', myCode); // obnoví odběr po restartu serveru
      showScreen('request');
      renderAnnounce();
      renderOffenses();
      renderAll();
    });
  }

  $('#join-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (banned) return;
    const nick = $('#join-nick').value.trim();
    const code = $('#join-code').value.trim().toUpperCase();
    if (!nick) { $('#join-err').textContent = t('join_err_nick'); $('#join-err').hidden = false; $('#join-nick').focus(); return; }
    if (!code) { $('#join-err').textContent = t('join_err_code'); $('#join-err').hidden = false; return; }
    saveNick(nick);
    joinEvent(code, false);
  });

  if (myNick) $('#join-nick').value = myNick;

  /* ---------- Skener QR kódu (místo zadávání kódu) ---------- */
  const scanBtn = $('#scan-qr');
  const scannerWrap = $('#scanner-wrap');
  const scanVideo = $('#qr-video');
  let scannerStream = null;
  let scanAborted = true;
  const scanCanvas = document.createElement('canvas');
  const scanCtx = scanCanvas.getContext('2d');

  // Detektor: nativní BarcodeDetector (Chrome/Android) nebo jsQR (iPhone/Safari)
  async function bdFactory() {
    try {
      if ('BarcodeDetector' in window) {
        const bd = new window.BarcodeDetector({ formats: ['qr_code'] });
        const sup = await bd.getSupportedFormats();
        if (Array.isArray(sup) && sup.includes('qr_code')) return bd;
      }
    } catch { /* padneme na jsQR */ }
    return window.jsQR ? { jsqr: true } : null;
  }
  const hasBd = (bd) => !!(bd && !bd.jsqr && bd.detect);

  function stopScanner() {
    scanAborted = true;
    scannerWrap.hidden = true;
    scanBtn.dataset.on = '';
    scanBtn.querySelector('.lbl').textContent = t('qr_scan_btn');
    if (scannerStream) { scannerStream.getTracks().forEach((tr) => tr.stop()); scannerStream = null; }
    scanVideo.srcObject = null;
  }

  scanBtn.addEventListener('click', async () => {
    if (scanBtn.dataset.on) { stopScanner(); return; }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { toast(t('qr_no_camera')); return; }
    const bd = await bdFactory();
    if (!bd) { toast(t('qr_unsupported')); return; }
    try {
      scannerStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } } });
      scanVideo.srcObject = scannerStream;
      await scanVideo.play();
      scanAborted = false;
      scannerWrap.hidden = false;
      scanBtn.dataset.on = '1';
      scanBtn.querySelector('.lbl').textContent = t('qr_stop');
      setTimeout(() => tickScan(bd), 400);
    } catch (e) {
      if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) toast(t('qr_denied'));
      else toast(t('qr_camera_err'));
    }
  });

  function decodeQrRaw() {
    if (!window.jsQR || scanVideo.readyState < 2 || !scanVideo.videoWidth) return null;
    const scale = Math.min(1, 480 / scanVideo.videoWidth);
    scanCanvas.width = Math.round(scanVideo.videoWidth * scale);
    scanCanvas.height = Math.round(scanVideo.videoHeight * scale);
    scanCtx.drawImage(scanVideo, 0, 0, scanCanvas.width, scanCanvas.height);
    try {
      const q = window.jsQR(scanCtx.getImageData(0, 0, scanCanvas.width, scanCanvas.height).data, scanCanvas.width, scanCanvas.height);
      return q && q.data ? String(q.data) : null;
    } catch { return null; }
  }

  function handleRaw(raw) {
    if (!raw) return false;
    const m = raw.match(/[?&]code=([0-9A-Za-z]+)/i) || raw.match(/^([A-Za-z0-9]{3,4})$/);
    const code = m ? m[1].toUpperCase() : null;
    if (!code) return false;
    $('#join-code').value = code;
    myCode = code;
    stopScanner();
    toast(t('qr_found'));
    $('#join-nick').focus();
    return true;
  }

  async function tickScan(bd) {
    if (scanAborted || scannerWrap.hidden) return;
    try {
      if (hasBd(bd)) {
        const codes = await bd.detect(scanVideo);
        const c = codes && codes.find((x) => x && x.rawValue);
        if (c && handleRaw(String(c.rawValue))) return;
      } else {
        const raw = decodeQrRaw();
        if (raw && handleRaw(raw)) return;
      }
    } catch { /* zkusíme znovu */ }
    setTimeout(() => tickScan(bd), hasBd(bd) ? 300 : 180);
  }

  (async () => {
    const bd = await bdFactory();
    if (bd) scanBtn.hidden = false;
    document.querySelector('.qr-or').hidden = !bd;
  })();

  /* ---------- Osobní téma hosta (může si ho přebarvit) ---------- */
  let lastEventTheme = null;
  let hostTheme = (() => { try { return JSON.parse(localStorage.getItem('hostTheme')); } catch { return null; } })();

  function applyHostTheme(th) {
    lastEventTheme = th || null;
    const base = lastEventTheme || {};
    const r = themeResolve(base) || {};
    const eff = {
      accent: (hostTheme && hostTheme.accent) || base.accent,
      glow1: r.glow1,
      glow2: r.glow2,
    };
    applyTheme(eff);
  }

  const themePop = $('#host-theme-pop');
  const hostThemeBtn = $('#host-theme-btn');
  hostThemeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    themePop.hidden = !themePop.hidden;
    if (!themePop.hidden) renderHostThemeRow();
  });
  document.addEventListener('click', (e) => {
    if (!themePop.hidden && !e.target.closest('#host-theme-pop') && !e.target.closest('#host-theme-btn')) themePop.hidden = true;
  });
  function renderHostThemeRow() {
    $('#host-theme-row').innerHTML = THEMES.map((th) => {
      const active = !!(hostTheme && hostTheme.preset === th.id);
      return `<button class="theme-dot ${active ? 'active' : ''}" data-host-theme="${esc(th.id)}" type="button" title="${esc(t('theme_' + th.id))}" style="background:${th.accent};color:${th.accent}"></button>`;
    }).join('');
  }
  document.addEventListener('click', (e) => {
    const dot = e.target.closest('[data-host-theme]');
    if (!dot) return;
    const th = THEMES.find((x) => x.id === dot.getAttribute('data-host-theme'));
    if (!th) return;
    hostTheme = { preset: th.id, accent: th.accent };
    localStorage.setItem('hostTheme', JSON.stringify(hostTheme));
    applyHostTheme(lastEventTheme);
    renderHostThemeRow();
  });
  $('#host-theme-reset').addEventListener('click', () => {
    hostTheme = null;
    localStorage.removeItem('hostTheme');
    applyHostTheme(lastEventTheme);
    themePop.hidden = true;
  });

  function setClosedBanner(closed) {
    $('#closed-banner').hidden = !closed;
  }

  /* ---------- Profil (přezdívka) ---------- */
  function saveNick(nick) {
    myNick = nick;
    localStorage.setItem('hostNick', nick);
  }

  function setNick(name) {
    if (name) { myNick = name; localStorage.setItem('hostNick', name); }
    $('#profile-chip').textContent = t('profile_chip', { nick: myNick || t('prof_idle') });
  }

  $('#profile-chip').addEventListener('click', () => {
    const nick = prompt(t('profile_prompt'), myNick || '');
    if (nick === null || !nick.trim()) return;
    socket.emit('host:profile', { code: myCode, nick: nick.trim() }, (res) => {
      if (res && res.ok) {
        setNick(res.nick);
        myOffenses = 0;
        renderOffenses();
      } else if (res && res.error) {
        if (res.banned) showBanned(res.error);
        else {
          if (res.offenses) { myOffenses = res.offenses; renderOffenses(); }
          toast(srvCsToEn(res.error));
        }
      }
    });
  });

  /* ---------- Vzkazy/ohlášení DJe ---------- */
  function renderAnnounce() {
    const b = $('#announce-banner');
    if (announce) {
      b.innerHTML = '📢 <b>DJ:</b> ' + esc(announce.text);
      b.hidden = false;
    } else b.hidden = true;
  }
  socket.on('announce', (a) => { announce = a; renderAnnounce(); });

  function renderOffenses() {
    const el = $('#offenses-warn');
    if (myOffenses <= 0) { el.hidden = true; return; }
    const left = Math.max(0, 3 - myOffenses);
    el.hidden = false;
    el.textContent = myOffenses >= 2
      ? t('warn_off2')
      : t('warn_off1', { n: myOffenses });
  }
  socket.on('you:banned', ({ reason }) => showBanned(reason));

  function banReasonTxt(reason) {
    const s = String(reason || '').trim();
    if (!s) return '';
    if (s === 'ručně DJem') return t('banned_manual');
    if (/automatický ban|auto-ban|nevhodný obsah|inappropriate/i.test(s)) {
      const m = s.match(/\((\d+)/);
      return t('banned_auto', { n: m ? m[1] : '?' });
    }
    return s;
  }

  function showBanned(reason) {
    banned = true;
    const txt = banReasonTxt(reason);
    $('#banned-text').innerHTML = txt
      ? `<span class="banned-label">${t('banned_label')}</span> ${esc(txt)}`
      : esc(t('banned_text'));
    $('#banned-modal').hidden = false;
  }

  /* ---------- Žádost o skladbu ---------- */
  $('#request-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (banned) return;
    const title = $('#req-title').value.trim();
    const artist = $('#req-artist').value.trim();
    const msg = $('#req-msg').value.trim();
    if (!title) { $('#req-err').textContent = t('required_title'); $('#req-err').hidden = false; return; }

    const btn = $('#req-submit');
    btn.disabled = true;
    $('#req-submit .btn-label').textContent = t('sending');
    $('#req-err').hidden = true;
    $('#req-hint').textContent = '';

    socket.emit('host:request', { code: myCode, title, artist, msg, clientId: myId, nick: myNick || undefined }, (res) => {
      btn.disabled = false;
      $('#req-submit .btn-label').textContent = t('send_btn');
      if (!res || !res.ok) {
        $('#req-err').textContent = srvCsToEn((res && res.error) || 'Nepovedlo se odeslat.');
        $('#req-err').hidden = false;
        if (res && res.offenses) { myOffenses = res.offenses; renderOffenses(); }
        if (res && res.banned) { showBanned(res.reason || res.error); }
        return;
      }
      $('#req-msg').value = '';
      $('#req-title').value = '';
      $('#req-artist').value = '';
      if (navigator.vibrate) navigator.vibrate(30);
      addAll(res.request);
      addMine(res.request);
      showScreen('status');
      $('#req-hint').textContent = t('sent_ok');
    });
  });

  $('#add-more').addEventListener('click', () => showScreen('request'));

  /* ---------- GDPR: smazat moje data ---------- */
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#forget-btn') || banned) return;
    if (!confirm(t('forget_confirm'))) return;
    socket.emit('host:forget', {}, (res) => {
      if (res && res.ok) {
        localStorage.removeItem('hostNick');
        localStorage.removeItem('hostVotes');
        localStorage.removeItem('pushState_' + myCode);
        localStorage.removeItem(contestVotedKey());
        myRequests.clear();
        allRequests.clear();
        myNick = '';
        announce = null;
        contest = null;
        myOffenses = 0;
        renderAll();
        renderOffenses();
        renderContest();
        setNick('');
        $('#closed-banner').hidden = true;
        $('#announce-banner').hidden = true;
        $('#event-chip').hidden = true;
        $('#event-chip-2').hidden = true;
        $('#profile-chip').hidden = true;
        $('#floor-section').hidden = true;
        toast(t('forget_done'));
        showScreen('join');
      } else {
        toast(srvCsToEn((res && res.error) || 'Nepovedlo se smazat.'));
      }
    });
  });

  /* ---------- 🔥 Pálení parketu ---------- */
  const fireBtn = $('#fire-btn');
  let fireCd = 0;
  function fireCooldown() {
    const left = Math.max(0, Math.ceil((fireCd - Date.now()) / 1000));
    fireBtn.classList.toggle('cooling', left > 0);
    fireBtn.disabled = left > 0;
    $('#fire-hint').textContent = left > 0
      ? t('fire_cool', { s: left })
      : t('fire_idle', { n: fire });
  }
  fireBtn.addEventListener('click', () => {
    if (banned || fireCd > Date.now()) return;
    fireBtn.disabled = true;
    socket.emit('host:fire', {}, (res) => {
      fireBtn.disabled = false;
      if (res && res.ok) {
        fireCd = Date.now() + 10000;
        if (navigator.vibrate) navigator.vibrate([40, 30, 40]);
        flashFire();
        fireBurst();
        fire = res.count;
        toast(t('fire_sent', { n: res.count }));
      } else if (res && res.error) {
        toast(srvCsToEn(res.error));
      }
      fireCooldownTick();
    });
  });
  function fireCooldownTick() { fireCooldown(); setTimeout(fireCooldownTick, 300); }
  function flashFire() {
    fireBtn.classList.remove('pop'); void fireBtn.offsetWidth; fireBtn.classList.add('pop');
  }
  function fireBurst() {
    const wrap = $('#fire-burst');
    if (!wrap) return;
    wrap.innerHTML = '';
    const n = 8 + Math.floor(Math.random() * 5);
    for (let i = 0; i < n; i++) {
      const s = document.createElement('span');
      s.className = 'flame';
      s.textContent = '🔥';
      s.style.left = (12 + Math.random() * 76) + 'vw';
      s.style.animationDelay = (Math.random() * 0.35) + 's';
      s.style.fontSize = (26 + Math.random() * 26) + 'px';
      wrap.appendChild(s);
    }
    wrap.hidden = false;
    wrap.classList.remove('show'); void wrap.offsetWidth; wrap.classList.add('show');
    clearTimeout(wrap._t);
    wrap._t = setTimeout(() => { wrap.hidden = true; }, 1700);
  }
  socket.on('floorfire', ({ count }) => { fire = count; flashFire(); });
  fireCooldownTick();

  /* ---------- Soutěž Skladba večera ---------- */
  function renderContest() {
    const sec = $('#contest-section');
    if (!contest) { sec.hidden = true; return; }
    sec.hidden = false;
    const c = contest;
    const votedSince = localStorage.getItem(contestVotedKey());
    const myVoted = votedSince && String(c.startedAt || '') === votedSince;

    if (c.active) {
      const songs = c.songs || [];
      $('#contest-body').innerHTML = `
        <p class="muted small">${t('contest_hint')}</p>
        <div class="contest-list">
          ${songs.map((s) => `
            <button class="contest-row ${myVoted ? 'voted' : ''}" data-contest-id="${esc(s.id)}" ${myVoted ? 'disabled' : ''}>
              <span class="contest-no">${esc(s.votes || 0)}</span>
              <span class="contest-title">${esc(s.title)}</span>
              ${myVoted ? '<span class="contest-check">' + t('contest_voted') + '</span>' : ''}
            </button>`).join('')}
        </div>`;
    } else if (c.winner) {
      $('#contest-body').innerHTML = `
        <div class="contest-winner">
          <div class="cw-label">${t('cw_winner')}</div>
          <div class="cw-title">${esc(c.winner.title)}</div>
          ${c.winner.nick ? `<div class="cw-nick">${t('cw_for')} <b>${esc(c.winner.nick)}</b></div>` : ''}
          <div class="cw-votes">${esc(c.winner.votes)} ${t('cw_votes')}</div>
        </div>`;
    } else {
      sec.hidden = true;
    }
  }
  socket.on('contest', (c) => { contest = c; renderContest(); });

  document.addEventListener('click', (e) => {
    const row = e.target.closest('[data-contest-id]');
    if (!row || !contest || !contest.active) return;
    const id = row.getAttribute('data-contest-id');
    socket.emit('host:contestvote', { code: myCode, id }, (res) => {
      if (res && res.ok) {
        localStorage.setItem(contestVotedKey(), String(contest.startedAt));
        contest = res.contest;
        renderContest();
      } else if (res && res.error) {
        alert(srvCsToEn(res.error));
      }
    });
  });

  /* ---------- Real-time ---------- */
  function addAll(r) { allRequests.set(r.id, r); }
  function addMine(r) { if (r.hostId === myPub) { myRequests.set(r.id, r); pulse(r.id); } }

  socket.on('request:new', (r) => {
    addAll(r);
    const isMine = r.hostId === myPub;
    if (isMine) { myRequests.set(r.id, r); }
    renderAll();
    if (isMine) pulse(r.id);
  });
  socket.on('request:update', (r) => {
    addAll(r);
    let myFlash = null;
    if (r.hostId === myPub) {
      const prev = myRequests.get(r.id);
      myRequests.set(r.id, r);
      if (prev && r.status !== prev.status) {
        if (r.status === 'accepted' || r.status === 'playing') { celebrate(); myFlash = 'flash-accept'; }
        else if (r.status === 'rejected') myFlash = 'flash-reject';
        notifyStatus('D123 · ' + statusLabel(r.status), r.title);
      }
    }
    renderAll();
    if (myFlash) {
      const el = document.getElementById('my-' + r.id);
      if (el) { el.classList.remove(myFlash); void el.offsetWidth; el.classList.add(myFlash); }
    }
  });
  socket.on('theme', (th) => { applyHostTheme(th); });

  /* ---------- Konfeti – oslava, že to DJ vzal ---------- */
  function celebrate() {
    const wrap = document.createElement('div');
    wrap.className = 'confetti';
    document.body.appendChild(wrap);
    const colors = ['#ff5252', '#ffb300', '#39ff88', '#38bdf8', '#a855f7', '#f5c542'];
    for (let i = 0; i < 26; i++) {
      const piece = document.createElement('i');
      const c = colors[i % colors.length];
      piece.style.background = c;
      piece.style.left = (Math.random() * 1600 - 800) + 'px';
      piece.style.setProperty('--dx', (Math.random() * 300 - 150) + 'px');
      piece.style.setProperty('--rot', Math.round(Math.random() * 900 - 450) + 'deg');
      piece.style.animationDelay = (Math.random() * 0.25) + 's';
      wrap.appendChild(piece);
    }
    setTimeout(() => wrap.remove(), 2200);
  }
  socket.on('request:delete', ({ id }) => {
    allRequests.delete(id);
    myRequests.delete(id);
    renderAll();
  });
  socket.on('event:open', ({ open }) => setClosedBanner(!open));

  /* ---------- Teď hraje / další ---------- */
  function renderNow() {
    const bar = $('#now-bar');
    if (!bar) return;
    const act = [...allRequests.values()];
    const playing = act.find((r) => r.status === 'playing');
    const next = act.filter((r) => r.status === 'accepted').sort((a, b) => a.queueIndex - b.queueIndex).slice(0, 2);
    if (!joined || (!playing && !next.length)) { bar.hidden = true; return; }
    const line = (tag, r, cls) => `<div class="now-row ${cls}"><span class="now-tag">${tag}</span><span class="now-song"><b>${esc(r.title)}</b>${r.artist ? ' · ' + esc(r.artist) : ''}</span></div>`;
    bar.hidden = false;
    bar.innerHTML = (playing ? line('▶ ' + t('now_playing'), playing, 'live') : '')
      + next.map((r, i) => line(i === 0 ? t('next_up') : t('then_up'), r, '')).join('');
  }

  /* ---------- Pravidla DJe + našeptávač interpretů ---------- */
  let rules = { limitPerHour: 3, blocked: [] };
  socket.on('rules', (r) => { rules = r || rules; checkBlocked(); });
  function normTxt(s) {
    return ' ' + String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim() + ' ';
  }
  function blockedHit(title, artist) {
    const hay = normTxt(artist + ' ' + title);
    return (rules.blocked || []).find((w) => { const k = normTxt(w); return k.trim() && hay.includes(k); }) || null;
  }
  function checkBlocked() {
    const hit = blockedHit($('#req-title').value, $('#req-artist').value);
    const w = $('#req-warn');
    w.hidden = !hit;
    if (hit) w.textContent = '⛔ ' + t('blocked_warn', { w: hit });
  }
  let ARTISTS = null, ARTISTS_N = null;
  async function loadArtists() {
    if (ARTISTS) return;
    try {
      const r = await fetch('/artists.json');
      ARTISTS = await r.json();
    } catch { ARTISTS = []; }
    ARTISTS_N = ARTISTS.map(normTxt);
  }
  function suggest(q) {
    const nq = normTxt(q).trim();
    if (nq.length < 2 || !ARTISTS) return [];
    const starts = [], has = [];
    ARTISTS_N.forEach((n, i) => {
      if (n.trim().startsWith(nq)) starts.push(i);
      else if (n.includes(' ' + nq)) has.push(i);
    });
    return [...starts, ...has].slice(0, 6).map((i) => ARTISTS[i]);
  }
  const acList = $('#artist-ac');
  function hideAc() { acList.hidden = true; acList.innerHTML = ''; }
  $('#req-artist').addEventListener('focus', loadArtists);
  $('#req-artist').addEventListener('input', () => {
    checkBlocked();
    const list = suggest($('#req-artist').value);
    if (!list.length) { hideAc(); return; }
    acList.innerHTML = list.map((n) => `<li role="option" data-name="${esc(n)}">${esc(n)}</li>`).join('');
    acList.hidden = false;
  });
  $('#req-title').addEventListener('input', checkBlocked);
  $('#req-artist').addEventListener('blur', () => setTimeout(hideAc, 150));
  acList.addEventListener('pointerdown', (e) => {
    const li = e.target.closest('li');
    if (!li) return;
    e.preventDefault(); // ať pole neztratí fokus dřív, než se jméno doplní
    $('#req-artist').value = li.getAttribute('data-name');
    hideAc();
    checkBlocked();
  });

  /* ---------- Oznámení hostovi ---------- */
  const pushKey = () => 'pushState_' + myCode;
  function pushIsOn() {
    try { return localStorage.getItem(pushKey()) === '1' && 'Notification' in window && Notification.permission === 'granted'; } catch { return false; }
  }
  function renderPushBtn() {
    const b = $('#push-btn');
    if (!b) return;
    const possible = ('Notification' in window && 'serviceWorker' in navigator) || isIOS();
    b.hidden = !possible;
    b.textContent = pushIsOn() ? t('push_host_on') : t('push_host_btn');
    b.classList.toggle('on', pushIsOn());
  }
  $('#push-btn').addEventListener('click', async () => {
    if (pushIsOn()) {
      const sub = await currentPushSub();
      if (sub) { socket.emit('push:unsubscribe', { subscription: sub.toJSON() }); try { await sub.unsubscribe(); } catch { /* ignore */ } }
      try { localStorage.setItem(pushKey(), '0'); } catch { /* ignore */ }
      renderPushBtn(); toast(t('push_off'));
      return;
    }
    const r = await enablePush(socket, 'host', myCode);
    if (!r.ok) { toast(pushErrorText(r.error)); return; }
    try { localStorage.setItem(pushKey(), '1'); } catch { /* ignore */ }
    renderPushBtn(); toast(t('notif_on'));
  });

  /* ---------- Hlasování ---------- */
  function vote(id, dir) {
    socket.emit('host:vote', { code: myCode, id, dir }, (res) => {
      if (res && res.ok) {
        if (res.myVote) myVotes[id] = res.myVote;
        else delete myVotes[id];
        saveVotes();
        addAll(res.request);
        if (res.request.hostId === myPub) myRequests.set(res.request.id, res.request);
        renderAll();
      }
    });
  }

  document.addEventListener('click', (e) => {
    const v = e.target.closest('[data-vote]');
    if (!v) return;
    const id = v.getAttribute('data-vote-id');
    const dir = v.getAttribute('data-vote') === 'up' ? 1 : -1;
    if (id) vote(id, dir);
  });

  function myVoteFor(id) { return myVotes[id] || 0; }

  function pulse(id) {
    const el = document.getElementById('my-' + id);
    if (el) { el.classList.remove('pulse'); void el.offsetWidth; el.classList.add('pulse'); }
  }

  /* ---------- Render ---------- */
  function renderAll() {
    renderNow();
    renderMine();
    renderFloor();
    renderBadges();
  }

  function renderBadges() {
    const box = $('#badges-box');
    const arr = [...myRequests.values()];
    const played = arr.filter((r) => r.status === 'played').length;
    const hit = played >= 2;
    if (arr.length === 0) { box.hidden = true; return; }
    box.hidden = false;
    box.innerHTML = `
      <div class="stat-chip">${t('req_count', { n: arr.length })}</div>
      <div class="stat-chip">${t('played_count', { n: played })}</div>
      ${hit ? '<div class="stat-chip badge">' + t('badge_hit') + '</div>' : ''}
      ${played === 1 ? '<div class="stat-chip badge">' + t('badge_og') + '</div>' : ''}`;
  }

  function renderMine() {
    const box = $('#my-requests');
    if (myRequests.size === 0) {
      box.innerHTML = '<p class="empty">' + t('my_req_empty') + '</p>';
      return;
    }
    const arr = [...myRequests.values()].sort((a, b) => b.requestedAt - a.requestedAt);
    box.innerHTML = arr.map((r) => {
      const cls = r.status === 'accepted' ? 'st-accepted'
        : r.status === 'rejected' ? 'st-rejected'
        : r.status === 'played' ? 'st-played'
        : r.status === 'playing' ? 'st-playing'
        : 'st-pending';
      return `
      <article class="req-card ${r.status === 'playing' ? 'nowplaying' : ''}" id="my-${esc(r.id)}">
        <div class="req-head">
          <strong>${esc(r.title)}</strong>
          ${r.artist ? `<span class="sub">${esc(r.artist)}</span>` : ''}
          ${r.msg ? `<div class="req-msg">💬 ${esc(r.msg)}</div>` : ''}
        </div>
        <div class="status ${cls}">
          ${r.status === 'playing' ? '▶' : r.status === 'accepted' ? '✓' : r.status === 'rejected' ? '✕' : ''} ${statusLabel(r.status)}
          ${r.status === 'played' ? ' · ' + fmtTime(r.playedAt) : ''}
        </div>
        ${r.status === 'playing' ? `<span class="eqwave">${eqHtml()}</span>` : ''}
      </article>`;
    }).join('');
  }

  function eqHtml() {
    return Array.from({ length: 22 }, () => '<i></i>').join('');
  }

  function renderFloor() {
    const box = $('#floor-list');
    const active = [...allRequests.values()]
      .filter((r) => r.status === 'pending' || r.status === 'accepted' || r.status === 'playing')
      .sort((a, b) => (b.votes?.up || 0) - (a.votes?.up || 0) || a.requestedAt - b.requestedAt);
    if (active.length === 0) {
      box.innerHTML = '<p class="empty">' + t('floor_empty') + '</p>';
      return;
    }
    box.innerHTML = active.map((r) => {
      const mine = r.hostId === myPub;
      const myV = myVoteFor(r.id);
      const upN = r.votes?.up || 0;
      const downN = r.votes?.down || 0;
      const live = r.status === 'playing';
      return `
      <article class="req-card floor-card ${mine ? 'mine' : ''} ${live ? 'nowplaying' : ''}">
        <div class="floor-main">
          <strong>${esc(r.title)}</strong>
          ${r.artist ? `<span class="sub">${esc(r.artist)}</span>` : ''}
          <div class="floor-meta">
            ${mine ? `<span class="mine-chip">${t('employ')}</span>` : ''}
            ${live ? `<span class="chip-live">${t('playing_chip')}</span>` : ''}
            ${r.nick ? `<span class="nick-chip">${esc(r.nick)}</span>` : ''}
            ${r.msg ? `<span class="msg-chip">💬 ${esc(r.msg)}</span>` : ''}
          </div>
        </div>
        <div class="vote-btns">
          <button class="vote ${myV === 1 ? 'on up' : ''}" data-vote="up" data-vote-id="${esc(r.id)}">👍 <b>${upN}</b></button>
          <button class="vote ${myV === -1 ? 'on down' : ''}" data-vote="down" data-vote-id="${esc(r.id)}">👎 <b>${downN}</b></button>
        </div>
        ${live ? `<span class="eqwave">${eqHtml()}</span>` : ''}
      </article>`;
    }).join('');
  }

  /* ---------- Inicializace ---------- */
  if (myCode) $('#join-code').value = myCode;
  setNick(myNick);
  renderAll();
})();
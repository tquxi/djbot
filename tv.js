(function () {
  const $ = (s) => document.querySelector(s);
  const socket = io();

  const code = (qs('code') || '').toUpperCase().trim();
  const state = { name: 'DJ', hosts: 0, fire: 0, announce: null, contest: null, requests: {} };

  socket.on('connect', () => {
    if (code) socket.emit('view:join', { code }, (res) => {
      if (res.ok) { applyState(res.event); applyTheme(res.event.theme || null); }
    });
  });

  socket.on('theme', (th) => { applyTheme(th); });

  socket.on('request:new', (r) => { state.requests[r.id] = r; render(); });
  socket.on('request:update', (r) => { state.requests[r.id] = r; render(); });
  socket.on('request:delete', ({ id }) => { delete state.requests[id]; render(); });
  socket.on('hosts:count', ({ hosts }) => { state.hosts = hosts; render(); });
  socket.on('floorfire', ({ count }) => { state.fire = count; render(); });
  socket.on('announce', (a) => { state.announce = a; render(); });
  socket.on('contest', (c) => { state.contest = c; render(); });

  function applyState(ev) {
    state.name = ev.name;
    state.hosts = ev.hosts || 0;
    state.fire = ev.fire || 0;
    state.announce = ev.announce || null;
    state.contest = ev.contest || null;
    state.requests = {};
    (ev.requests || []).forEach((r) => { state.requests[r.id] = r; });
window.addEventListener('langchange', render);
  render();
  }

  function render() {
    const all = Object.values(state.requests);
    $('#tv-name').textContent = state.name;
    $('#tv-hostcount').textContent = '👥 ' + state.hosts;

    const fireB = $('#tv-fire');
    fireB.hidden = state.fire === 0;
    fireB.textContent = '🔥 ' + state.fire;

    const annB = $('#tv-announce');
    if (state.announce) { annB.textContent = '📢 ' + state.announce.text; annB.hidden = false; }
    else annB.hidden = true;

    const ctB = $('#tv-contest');
    if (state.contest) {
      const c = state.contest;
      if (c.active) {
        ctB.textContent = t('tv_contest_running');
        ctB.hidden = false;
      } else if (c.winner) {
        ctB.textContent = t('tv_contest_winner', { title: c.winner.title, votes: c.winner.votes }) + (c.winner.nick ? ' (' + t('cw_for') + ' ' + c.winner.nick + ')' : '');
        ctB.hidden = false;
      } else ctB.hidden = true;
    } else ctB.hidden = true;

    const playing = all.find((r) => r.status === 'playing') || null;
    const now = $('#tv-now');
    const nickEl = $('#tv-nick');
    if (playing) {
      now.classList.remove('hold');
      $('#tv-title').textContent = playing.title;
      $('#tv-artist').textContent = playing.artist || '';
      if (playing.nick || playing.msg) {
        nickEl.hidden = false;
        nickEl.innerHTML = (playing.nick ? t('tv_ask') + ' ' + esc(playing.nick) : '') +
          (playing.msg ? '<span class="msg">💬 ' + esc(playing.msg) + '</span>' : '');
      } else nickEl.hidden = true;
      const bpmB = $('#tv-bpm');
      if (playing.bpm) { bpmB.textContent = playing.bpm + ' BPM'; bpmB.hidden = false; }
      else bpmB.hidden = true;
    } else {
      now.classList.add('hold');
      $('#tv-title').textContent = '—';
      $('#tv-artist').textContent = t('tv_preparing');
      nickEl.hidden = true;
      $('#tv-bpm').hidden = true;
    }

    const queue = all
      .filter((r) => r.status === 'accepted')
      .sort((a, b) => (a.bpm || 9999) - (b.bpm || 9999));
    $('#tv-queue').innerHTML = queue.length
      ? queue.map((r) => `
        <div class="tv-row">
          <span class="no">${esc(r.queueIndex)}</span>
          <span>${esc(r.title)}${r.nick ? ` <span class="tv-nick">· ${esc(r.nick)}</span>` : ''}</span>
          <span class="meta">${r.artist ? esc(r.artist) + ' · ' : ''}${r.bpm ? r.bpm + ' BPM' : '—'}</span>
        </div>`).join('')
      : '<div class="tv-row"><span>' + t('tv_nothing') + '</span></div>';
  }

  render();
})();
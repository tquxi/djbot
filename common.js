function qs(name) {
  return new URLSearchParams(window.location.search).get(name);
}

function clientId() {
  let id = localStorage.getItem('hostClientId');
  if (!id) {
    id = (crypto.randomUUID && crypto.randomUUID()) ||
      (Math.random().toString(36).slice(2) + Date.now().toString(36));
    localStorage.setItem('hostClientId', id);
  }
  return id;
}

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtTime(ts) {
  return new Date(ts).toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' });
}

function bpmLabel(r) {
  if (r.bpm) return r.bpm;
  if (r.bpmSource === 'auto') return 'hledám…';
  return '?';
}

/* ---------- PWA / notifikace ---------- */
function isSecureCtx() {
  return typeof window !== 'undefined' && (window.isSecureContext === true);
}

function toast(msg) {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.className = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('show'), 5000);
}

function pushErrorText(err) {
  if (err === 'unsupported' || err === 'nepodporováno') {
    return isSecureCtx()
      ? 'Tento prohlížeč notifikace nepodporuje.'
      : 'Notifikace vyžadují HTTPS. Připoj se přes veřejný odkaz (QR/tunel), na http://LAN to prohlížeč blokuje.';
  }
  if (err === 'ios-install') return 'iPhone: nejdřív dej Sdílet → Přidat na plochu, otevři D123 z ikony na ploše a zapni oznámení tam.';
  if (err === 'server') return 'Server oznámení nepřijal. Zkus to za chvíli znovu.';
  if (err === 'vapid') return 'Notifikace: chybí klíč serveru. Restartuj server.';
  if (err === 'NotAllowedError' || err === 'PermissionDeniedError') {
    return 'Oprávnění k notifikacím jsi odepřel. Odemkni je v nastavení prohlížeče (🔒 vedle adresy) a zkus to znovu.';
  }
  if (err === 'AbortError' || err === 'TimeoutError') return 'Notifikace se nepodařilo zapnout, zkus to znovu.';
  return 'Notifikace se nepodařilo zapnout (' + err + ').';
}

async function pwaRegister() {
  try {
    if ('serviceWorker' in navigator) await navigator.serviceWorker.register('/sw.js');
  } catch (e) { /* podpora SW chybí – jen snímek v prohlížeči */ }
}

async function fetchVapidKey() {
  try {
    const r = await fetch('/vapid-public');
    const j = await r.json();
    return (j && j.key) || null;
  } catch { return null; }
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

async function pushSupported() {
  return !!(navigator.serviceWorker && 'PushManager' in window && 'Notification' in window);
}

async function currentPushSub() {
  try {
    const reg = await navigator.serviceWorker.ready;
    return reg.pushManager.getSubscription();
  } catch { return null; }
}

async function askNotifPermission() {
  try {
    return (await Notification.requestPermission()) === 'granted';
  } catch { return false; }
}

async function subscribePush({ code, role, clientId }) {
  try {
    if (!(await pushSupported())) return { ok: false, error: 'unsupported' };
    const vapid = await fetchVapidKey();
    if (!vapid) return { ok: false, error: 'vapid' };
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapid),
      });
    }
    return { ok: true, sub };
  } catch (e) {
    return { ok: false, error: String((e && e.name) || e) };
  }
}

function isIOS() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}
function isStandalone() {
  return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
}

/* Zapne oznámení: povolení → přihlášení k odběru → registrace na serveru. Volat z kliknutí. */
async function enablePush(socket, role, code) {
  try {
    if (isIOS() && !isStandalone()) return { ok: false, error: 'ios-install' };
    if (!(await pushSupported())) return { ok: false, error: 'unsupported' };
    if (!(await askNotifPermission())) return { ok: false, error: 'NotAllowedError' };
    await pwaRegister();
    const r = await Promise.race([
      subscribePush({ code, role }),
      new Promise((res) => setTimeout(() => res({ ok: false, error: 'TimeoutError' }), 8000)),
    ]);
    if (!r.ok) return r;
    return await new Promise((resolve) => {
      socket.emit('push:subscribe', { code, role, subscription: r.sub.toJSON() }, (ack) => {
        resolve(ack && ack.ok ? { ok: true } : { ok: false, error: 'server' });
      });
    });
  } catch (e) {
    return { ok: false, error: String((e && e.name) || e) };
  }
}

async function notifyStatus(title, body) {
  try {
    const reg = await navigator.serviceWorker.ready;
    if (document.visibilityState === 'hidden' || !document.hasFocus()) {
      reg.showNotification(title, {
        body, icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', tag: 'live',
      });
    }
  } catch { /* stránka v popředí / bez SW */ }
}

const STATUS_LABEL = {
  pending: 'Čeká na schválení',
  accepted: 'Přijato',
  rejected: 'Zamítnuto',
  played: 'Odehráno',
  playing: 'Teď hraje',
};

/* ---------- Jazyky (cs/en) ---------- */
const I18N = {
  // rozcestník
  site_title: { cs: 'Club D123 · žádosti o skladby', en: 'Club D123 · song requests' },
  landing_d123: { cs: 'Club D123', en: 'Club D123' },
  enter_18: { cs: 'Vstup od 18 let · pošli si skladbu DJovi přímo z mobilu.', en: '18+ only · request a song straight to the DJ.' },
  i_am_host: { cs: 'Jsem host', en: "I'm a guest" },
  host_desc: { cs: 'Chci poslat žádost o skladbu a sledovat její stav.', en: 'Request a song and follow its status.' },
  i_am_dj: { cs: 'Jsem DJ', en: "I'm the DJ" },
  dj_desc: { cs: 'Schvalování žádostí, BPM a setlist.', en: 'Approve requests, BPM and setlist.' },
  landing_hint: { cs: 'Pro připojení hostů sdílej odkaz z DJ obrazovky.', en: 'Share the DJ screen link to connect guests.' },
  tv_link: { cs: 'TV obrazovka pro displej v podniku', en: 'TV screen for the venue display' },
  // host
  host_title: { cs: 'Club D123 · skladby pro DJe', en: 'Club D123 · songs for the DJ' },
  join_head: { cs: 'Máš kód eventu od DJe? Zadej ho a představ se.', en: 'Got the event code from the DJ? Enter it and say hi.' },
  nick_label: { cs: 'Tvoje přezdívka (volitelné)', en: 'Your nickname (optional)' },
  nick_place: { cs: 'např. Marek', en: 'e.g. Marek' },
  code_label: { cs: 'Kód eventu', en: 'Event code' },
  code_place: { cs: 'KÓD · např. 7F2K', en: 'CODE · e.g. 7F2K' },
  join_btn: { cs: 'Připojit se', en: 'Join' },
  closed_banner: { cs: '🎧 DJ má momentálně uzavřeno. Skladby půjdou posílat, jakmile otevře.', en: '🎧 The DJ is closed right now. Requests will work once they open.' },
  req_head: { cs: 'Co bys chtěl slyšet? DJ to uvidí hned.', en: 'What do you want to hear? The DJ sees it right away.' },
  title_label: { cs: 'Název skladby *', en: 'Song title *' },
  title_place: { cs: 'např. Sandstorm', en: 'e.g. Sandstorm' },
  artist_label: { cs: 'Interpret', en: 'Artist' },
  artist_place: { cs: 'např. Darude', en: 'e.g. Darude' },
  msg_label: { cs: 'Co bys DJovi vzkázal? (nepovinné)', en: 'A message for the DJ (optional)' },
  msg_place: { cs: 'např. Tohle je pro Katku!', en: "e.g. This one's for Katka!" },
  send_btn: { cs: 'Poslat DJovi', en: 'Send to DJ' },
  sending: { cs: 'Odesílám…', en: 'Sending…' },
  new_request: { cs: 'Nová žádost', en: 'New request' },
  required_title: { cs: 'Název skladby je povinný.', en: 'Song title is required.' },
  join_err_code: { cs: 'Zadej kód eventu.', en: 'Enter the event code.' },
  sent_ok: { cs: 'Žádost v pořádku. Sleduj stav níže.', en: 'Request sent. Watch its status below.' },
  employ: { cs: 'vy', en: 'you' },
  my_requests: { cs: 'Moje žádosti', en: 'My requests' },
  my_req_empty: { cs: 'Zatím jsi nic neposlal.', en: "You haven't sent anything yet." },
  add_more: { cs: '+ Přidat další skladbu', en: '+ Add another song' },
  floor_title: { cs: 'Fronta · hlasuj', en: 'Queue · vote' },
  floor_hint: { cs: 'Skladba s nejvíce 👍 má největší šanci zahrát DJ.', en: 'The song with the most 👍 is most likely to be played.' },
  floor_empty: { cs: 'Zatím tu nic není – buď první se svojí skladbou!', en: 'Nothing here yet – be the first with your song!' },
  playing_chip: { cs: '▶ hraje', en: '▶ playing' },
  fire_title: { cs: 'Vyhypepovat píseň', en: 'Hype up the song' },
  fire_idle: { cs: 'Celkem {n}× 🔥 – klikni a nadchni tanečníky pro zrovna hrající song.', en: '{n}× 🔥 total – tap to hype up the song that is playing.' },
  fire_cool: { cs: 'Hype jede… počkej {s} s', en: 'Hyping… wait {s} s' },
  req_count: { cs: '{n} žádostí', en: '{n} requests' },
  played_count: { cs: '{n} odehráno', en: '{n} played' },
  badge_hit: { cs: '🏆 Hitmaker parketu', en: '🏆 Hitmaker of the floor' },
  badge_og: { cs: '🔥 Ostřílený tanečník', en: '🔥 Seasoned dancer' },
  st_pending: { cs: 'Čeká na schválení', en: 'Awaiting approval' },
  st_accepted: { cs: 'Přijato', en: 'Accepted' },
  st_rejected: { cs: 'Zamítnuto', en: 'Rejected' },
  st_played: { cs: 'Odehráno', en: 'Played' },
  st_playing: { cs: 'Teď hraje', en: 'Now playing' },
  banned_head: { cs: '🚫 S tebou je konec', en: '🚫 You are out' },
  banned_label: { cs: 'Důvod vyhození:', en: 'Ban reason:' },
  banned_manual: { cs: 'Vyhodil tě DJ osobně.', en: 'Kicked by the DJ personally.' },
  banned_auto: { cs: 'Automatický ban po {n}× nevhodném obsahu.', en: 'Auto-ban after {n}× inappropriate content.' },
  ban_prompt: { cs: 'Proč ho vyhazuješ? (host to uvidí)', en: 'Why are you kicking them? (the guest will see it)' },
  ban_manual: { cs: 'ručně DJem', en: 'manual by DJ' },
  banned_text: { cs: 'Tvůj přístup k akci byl zakázán.', en: 'Your access to this event was revoked.' },
  banned_help: { cs: 'Pokud myslíš, že jde o omyl, najdi DJe osobně u pultu.', en: 'If you think this is a mistake, talk to the DJ in person.' },
  prof_idle: { cs: 'představ se', en: 'say hi' },
  prof_edit: { cs: ' · upravit', en: ' · edit' },
  profile_prompt: { cs: 'Tvoje přezdívka (max 20 znaků):', en: 'Your nickname (max 20 chars):' },
  notif_bar: { cs: '🔔 Dáme ti vědět, až DJ tvůj song pustí.', en: "🔔 We'll let you know when the DJ plays your song." },
  notif_btn: { cs: 'Povolit', en: 'Enable' },
  connecting: { cs: 'Připojování…', en: 'Connecting…' },
  online: { cs: 'On-line', en: 'Online' },
  contest_title: { cs: '🏆 Skladba večera', en: '🏆 Song of the evening' },
  contest_hint: { cs: 'Co má dnes večer vyhrát? Jeden hlas na osobu.', en: 'What should win tonight? One vote per person.' },
  contest_voted: { cs: '✓ hlasoval jsi', en: '✓ you voted' },
  cw_winner: { cs: '🏆 Vítěz večera', en: '🏆 Winner of the evening' },
  cw_votes: { cs: '{n} hlasů', en: '{n} votes' },
  cw_for: { cs: 'záskal pro:', en: 'requested by:' },
  warn_off1: { cs: '⚠️ Pozor: {n}× ti neprošel nevhodný text. Další problémy → ban.', en: '⚠️ Warning: {n}× inappropriate text blocked. More trouble → ban.' },
  warn_off2: { cs: '⚠️ Poslední varování! Ještě 1 přestupek a vyhodíme tě.', en: '⚠️ Last warning! One more offence and you are kicked.' },
  // DJ
  dj_screen: { cs: 'DJ obrazovka', en: 'DJ screen' },
  dj_desc: { cs: 'Vytvoř si vlastní event nebo se připoj k existujícímu.', en: 'Create your own event or join an existing one.' },
  dj_name_label: { cs: 'Jméno / název eventu', en: 'Name / event title' },
  dj_name_place: { cs: 'např. D123 Šumperk – so 22.8.', en: 'e.g. D123 Šumperk – Sat 22.8.' },
  dj_code_label: { cs: 'Kód eventu', en: 'Event code' },
  dj_code_hint: { cs: '(nech prázdné pro náhodný kód)', en: '(leave blank for a random one)' },
  dj_code_place: { cs: 'např. 7F2K', en: 'e.g. 7F2K' },
  dj_pin_label: { cs: 'PIN (heslo DJ obrazovky)', en: 'PIN (DJ screen password)' },
  dj_pin_place: { cs: '4 číslice', en: '4 digits' },
  dj_enter_btn: { cs: 'Otevřít / vytvořit event', en: 'Open / create event' },
  dj_auth_hint: { cs: 'Přihlas se, ať ti eventy zůstanou uložené i po restartu počítače.', en: 'Sign in so your events stay saved even after a computer restart.' },
  dj_auth_login: { cs: 'Přihlásit se', en: 'Sign in' },
  dj_auth_register: { cs: 'Vytvořit účet', en: 'Create account' },
  dj_auth_name: { cs: 'Jméno / přezdívka', en: 'Name / nickname' },
  dj_auth_login_label: { cs: 'Účet (login nebo e-mail)', en: 'Account (login or e-mail)' },
  dj_auth_pass: { cs: 'Heslo', en: 'Password' },
  dj_auth_submit: { cs: 'Přihlásit se', en: 'Sign in' },
  dj_auth_register_btn: { cs: 'Vytvořit účet', en: 'Create account' },
  dj_auth_logout: { cs: 'Odhlásit se', en: 'Sign out' },
  dj_auth_mine: { cs: 'Moje eventy', en: 'My events' },
  dj_mine_empty: { cs: 'Zatím nemáš žádné eventy…', en: 'No events yet…' },
  theme_btn_title: { cs: 'Téma a barvy obrazovky', en: 'Screen theme & colors' },
  theme_title: { cs: '🎨 Téma obrazovky', en: '🎨 Screen theme' },
  theme_hint: { cs: 'Barvy se aplikují na DJ obrazovku, TV i telefony hostů v reálném čase.', en: 'Colors apply to the DJ screen, TV, and guests\' phones in real time.' },
  theme_custom: { cs: 'Vlastní barva:', en: 'Custom color:' },
  theme_reset: { cs: 'Vrátit Club D123', en: 'Reset to Club D123' },
  theme_club: { cs: 'Club D123', en: 'Club D123' },
  theme_neon: { cs: 'Neon party', en: 'Neon party' },
  theme_ocean: { cs: 'Oceán', en: 'Ocean' },
  theme_vip: { cs: 'VIP fialová', en: 'VIP purple' },
  theme_gold: { cs: 'Zlatá', en: 'Gold' },
  theme_sunset: { cs: 'Západ slunce', en: 'Sunset' },
  theme_aurora: { cs: 'Aurora', en: 'Aurora' },
  theme_ice: { cs: 'Ledový', en: 'Ice' },
  theme_ember: { cs: 'Žhavé uhlíky', en: 'Ember' },
  dj_code_enter_hint: { cs: 'Kód pro hosty a zároveň přihlášení DJa.', en: 'Code for guests and your DJ login at once.' },
  dj_pin_form_btn: { cs: 'Přihlásit se', en: 'Sign in' },
  dj_pin_prompt: { cs: 'Tento event je chráněný PINem. Zadej PIN DJ obrazovky:', en: 'This event is PIN-protected. Enter the DJ screen PIN:' },
  pin_chip: { cs: 'PIN:', en: 'PIN:' },
  pin_copied: { cs: 'PIN zkopírován ✓ (neposílej hostům!)', en: 'PIN copied ✓ (don\'t share it!)' },
  open_toggle_title: { cs: 'Příjem žádostí hostů', en: 'Accept guest requests' },
  hosts_title: { cs: 'Připojení hosté', en: 'Connected guests' },
  clear_btn_title: { cs: 'Smazat zamítnuté/odehrané', en: 'Clear rejected/played' },
  contest_btn_title: { cs: 'Soutěž Skladba večera', en: 'Song of the evening contest' },
  qr_btn_title: { cs: 'QR kód – připojení hostů', en: 'QR code – connect guests' },
  sound_btn_title: { cs: 'Zvuk na novou žádost', en: 'Sound for new requests' },
  demo_btn_title: { cs: 'Zkušební žádost, abys vyzkoušel tok bez druhého zařízení', en: 'Test request to try the flow without a second device' },
  stat_btn_title: { cs: 'Statistiky noci', en: 'Night stats' },
  pin_chip_title: { cs: 'PIN DJ obrazovky – neposílej hostům', en: 'DJ screen PIN – keep it secret' },
  queue_title: { cs: 'Fronta nových žádostí', en: 'New requests queue' },
  demo_btn: { cs: '+ Demo žádost', en: '+ Demo request' },
  queue_empty: { cs: 'Žádné nové žádosti. Čekám…', en: 'No new requests. Waiting…' },
  setlist_title: { cs: 'Setlist · přijaté', en: 'Setlist · accepted' },
  setlist_empty: { cs: 'Přijaté skladby se objeví tady.', en: 'Accepted songs will show up here.' },
  sort_bpm: { cs: 'BPM ↑', en: 'BPM ↑' },
  sort_order: { cs: 'Pořadí', en: 'Order' },
  done_sum: { cs: 'Zamítnuté / odehrané', en: 'Rejected / played' },
  stats_title: { cs: 'Statistiky noci', en: 'Night stats' },
  hist_title: { cs: 'Historie a rekordy', en: 'History & records' },
  act_accept: { cs: 'Přijmout', en: 'Approve' },
  act_reject: { cs: 'Zamítnout', en: 'Reject' },
  act_play: { cs: 'Hrát', en: 'Play' },
  act_playing: { cs: 'Hraje', en: 'Playing' },
  act_played: { cs: 'Odehráno', en: 'Played' },
  ban_title: { cs: 'Vyhodit hosta z eventu', en: 'Remove guest from event' },
  lbl_rules: { cs: 'Pravidla', en: 'Rules' },
  rules_btn_title: { cs: 'Pravidla večera: limit žádostí a seznam „nehraju“', en: 'Rules: request limit and “won’t play” list' },
  rules_title: { cs: '📋 Pravidla večera', en: '📋 Rules for tonight' },
  rules_limit_label: { cs: 'Max. žádostí na hosta za hodinu (0 = bez limitu)', en: 'Max requests per guest per hour (0 = no limit)' },
  rules_blocked_label: { cs: 'Tohle nehraju (jedna položka na řádek – interpret nebo skladba)', en: 'I won’t play (one per line – artist or song)' },
  rules_blocked_ph: { cs: 'např.\nRytmus\nMacarena', en: 'e.g.\nRytmus\nMacarena' },
  rules_blocked_hint: { cs: 'Host to uvidí hned při psaní a žádost se ani neodešle.', en: 'Guests see it while typing and the request is not sent.' },
  rules_save: { cs: 'Uložit pravidla', en: 'Save rules' },
  rules_saved: { cs: 'Pravidla uložená ✓', en: 'Rules saved ✓' },
  lbl_export: { cs: 'Export', en: 'Export' },
  export_btn_title: { cs: 'Export setlistu', en: 'Export setlist' },
  export_title: { cs: '💾 Export setlistu', en: '💾 Export setlist' },
  export_hint: { cs: 'Odehrané, hrající i přijaté skladby v pořadí.', en: 'Played, playing and accepted songs in order.' },
  export_csv: { cs: 'Stáhnout tabulku (CSV, otevře se v Excelu)', en: 'Download table (CSV, opens in Excel)' },
  export_copy: { cs: 'Zkopírovat seznam jako text', en: 'Copy list as text' },
  export_empty: { cs: 'Zatím není co exportovat.', en: 'Nothing to export yet.' },
  export_copied: { cs: 'Seznam zkopírován ✓', en: 'List copied ✓' },
  export_cols: { cs: 'Pořadí;Stav;Skladba;Interpret;BPM;Host;Žádost v;Odehráno v', en: 'No.;Status;Song;Artist;BPM;Guest;Requested at;Played at' },
  push_dj_on: { cs: 'Oznámení zapnutá ✓ Nové žádosti ti přijdou i se zavřenou stránkou.', en: 'Notifications on ✓ New requests will reach you even with the page closed.' },
  now_playing: { cs: 'Teď hraje', en: 'Now playing' },
  next_up: { cs: 'Další', en: 'Next' },
  then_up: { cs: 'Potom', en: 'Then' },
  blocked_warn: { cs: 'DJ tohle dnes nehraje: „{w}“', en: 'The DJ won’t play this tonight: “{w}”' },
  push_host_btn: { cs: '🔔 Dát mi vědět, až DJ moji píseň pustí', en: '🔔 Tell me when the DJ plays my song' },
  push_host_on: { cs: '✓ Oznámení zapnutá (klepni pro vypnutí)', en: '✓ Notifications on (tap to turn off)' },
  bans_btn_title: { cs: 'Banovaní hosté (odbanování)', en: 'Banned guests (unban)' },
  bans_title: { cs: '🚫 Banovaní hosté', en: '🚫 Banned guests' },
  bans_empty: { cs: 'Zatím nikdo není banutý.', en: 'Nobody is banned yet.' },
  ban_unban: { cs: 'Odbanovat', en: 'Unban' },
  ban_manual: { cs: 'ručně DJem', en: 'manual ban by the DJ' },
  ban_auto: { cs: 'automatický ban ({n}× nevhodný obsah)', en: 'auto-ban ({n}× inappropriate content)' },
  ban_words: { cs: 'Nevhodná slova:', en: 'Inappropriate words:' },
  ban_confirm: { cs: 'Vyhodit tohoto hosta z eventu? Jeho žádosti zůstanou, ale dál už nic nepošle.', en: 'Remove this guest from the event? Their requests stay, but they cannot send more.' },
  share_title: { cs: 'Sdílej s hosty', en: 'Share with guests' },
  copy_link: { cs: 'Zkopírovat odkaz', en: 'Copy link' },
  copied: { cs: 'Zkopírováno ✓', en: 'Copied ✓' },
  copy_prompt: { cs: 'Odkaz pro hosty (zkopíruj):', en: 'Guest link (copy):' },
  open_ev: { cs: '● Otevřeno', en: '● Open' },
  closed_ev: { cs: '○ Uzavřeno', en: '○ Closed' },
  push_on: { cs: 'Notifikace zapnuté ✓ Nové žádosti ti přijdou, i když máš prohlížeč zavřený.', en: 'Notifications on ✓ New requests arrive even with the browser closed.' },
  push_off: { cs: 'Notifikace vypnuté.', en: 'Notifications off.' },
  announce_title: { cs: '📢 Hláška hostům', en: '📢 Announcement to guests' },
  announce_hint: { cs: 'Zobrazí se hostům i na TV obrazovce a rozešle se jim notifikace.', en: 'Shown to guests, on the TV screen and sent as a notification.' },
  announce_text_label: { cs: 'Text hlášky', en: 'Announcement text' },
  announce_place: { cs: 'např. Připojte se k pultu…', en: 'e.g. Join us at the booth…' },
  announce_send: { cs: 'Poslat hostům', en: 'Send to guests' },
  announce_clear: { cs: 'Smazat aktuální hlášku', en: 'Clear current announcement' },
  contest_open_btn: { cs: 'Otevřít soutěž', en: 'Open contest' },
  contest_close_btn: { cs: 'Ukončit a vyhlásit vítěze', en: 'Close & reveal the winner' },
  contest_modal_hint: { cs: 'Hosté hlasují. Skladba s nejvíce hlasy vyhraje.', en: 'Guests vote. The song with the most votes wins.' },
  contest_modal_empty: { cs: 'Do soutěže půjdou přijaté skladby (aspoň 2) – vybere je DJ.', en: 'Accepted songs (at least 2) join the contest – the DJ picks them.' },
  contest_need: { cs: 'Pro soutěž je potřeba aspoň 2 přijaté skladby. Momentálně jich je {n}. Přijmi aspoň 2 skladby a zkus to znovu.', en: 'The contest needs at least 2 accepted songs. There are currently {n}. Accept at least 2 songs and try again.' },
  contest_err: { cs: 'Soutěž se nepodařilo spustit. Zkus to znovu.', en: 'The contest could not be started. Try again.' },
  contest_vote_toast: { cs: '🎤 {nick} hlasoval: {title}', en: '🎤 {nick} voted: {title}' },
  contest_anon: { cs: 'Host', en: 'Guest' },
  fire_pill_title: { cs: 'Vyhypepování písně za poslední 2 minuty', en: 'Song hype in the last 2 minutes' },
  fire_sent: { cs: 'Nadšení roste! Celkem {n}× 🔥', en: 'Hyped! {n}× total 🔥' },
  push_btn_hint: { cs: 'Notifikace na nové žádosti', en: 'Notifications for new requests' },
  prob_hint: { cs: 'Hlásit problém / zmeškané žádosti víš kde?', en: '' },
  bpm_edit_hint: { cs: 'Zadej BPM (20–240):', en: 'Enter BPM (20–240):' },
  // TV
  now_playing: { cs: 'Teď hraje', en: 'Now playing' },
  tv_preparing: { cs: 'DJ připravuje další skladbu', en: 'The DJ is preparing the next song' },
  tv_up_next: { cs: 'Na řadě', en: 'Up next' },
  tv_ask: { cs: 'Žádá:', en: 'Requested by:' },
  tv_nothing: { cs: '— zatím nic —', en: '— nothing yet —' },
  tv_contest_running: { cs: '🏆 Skladba večera běží – hlasuj v aplikaci!', en: '🏆 Song of the evening is live – vote in the app!' },
  tv_contest_winner: { cs: '🏆 Skladba večera: {title} · {votes} hlasů', en: '🏆 Song of the evening: {title} · {votes} votes' },
  // statistiky
  auto_match: { cs: 'dle Deezer:', en: 'via Deezer:' },
  privacy_note: { cs: 'Odesláním žádosti souhlasíš se zpracováním přezdívky a vzkazů —', en: 'By sending a request you agree to the processing of your nickname and messages —' },
  privacy_link: { cs: 'ochrana osobních údajů', en: 'privacy notice' },
  forget_btn: { cs: '🗑 Smazat moje data', en: '🗑 Delete my data' },
  forget_confirm: { cs: 'Opravdu smazat všechny tvoje údaje (přezdívku, žádosti, vzkazy i notifikace)? Tuto akci nejde vrátit.', en: 'Really delete all your data (nickname, requests, messages and notifications)? This cannot be undone.' },
  forget_done: { cs: 'Tvoje data byla smazána.', en: 'Your data has been deleted.' },
  dancer_chip: { cs: 'Tanečník: {name} · kód {code}', en: 'Dancer: {name} · code {code}' },
  profile_chip: { cs: '🎤 {nick} · upravit', en: '🎤 {nick} · edit' },
  notif_on: { cs: 'Notifikace zapnuté: dáme ti vědět, jakmile DJ tvůj song pustí.', en: 'Notifications on: we will ping you once the DJ plays your song.' },
  stat_total: { cs: 'žádostí celkem', en: 'total requests' },
  stat_accepted: { cs: 'přijato', en: 'accepted' },
  stat_rejected: { cs: 'zamítnuto', en: 'rejected' },
  stat_pending: { cs: 've frontě', en: 'in queue' },
  stat_rate: { cs: 'přijatost', en: 'acceptance' },
  stat_maxhosts: { cs: 'max. hostů', en: 'max guests' },
  top_songs: { cs: 'Nejžadovanější skladby', en: 'Most requested songs' },
  hist_played: { cs: 'odehráno', en: 'played' },
  hist_top: { cs: 'Nejvíc hrané', en: 'Most played' },
  hist_no_data: { cs: 'Zatím žádná historie.', en: 'No history yet.' },
  hist_alltime: { cs: 'Všechny časy', en: 'All time' },
  hist_night: { cs: 'noc', en: 'night' },
  no_hist: { cs: 'Zatím žádná historie.', en: 'No history yet.' },
  // common tlačítka
  lang_tooltip: { cs: 'Language: English', en: 'Jazyk: Čeština' },
  // DJ hlavička: popisky tlačítek + celkem skladeb + bany
  songs_title: { cs: 'Celkový počet skladeb (všechny žádosti)', en: 'Total songs (all requests)' },
  lbl_push: { cs: 'Notif.', en: 'Notify' },
  lbl_announce: { cs: 'Hláška', en: 'Shout' },
  lbl_contest: { cs: 'Soutěž', en: 'Contest' },
  lbl_qr: { cs: 'QR kód', en: 'QR code' },
  lbl_bans: { cs: 'Bany', en: 'Bans' },
  lbl_stats: { cs: 'Statistiky', en: 'Stats' },
  lbl_theme: { cs: 'Téma', en: 'Theme' },
  lbl_clear: { cs: 'Uklidit', en: 'Clear' },
  lbl_delete: { cs: 'Smazat', en: 'Delete' },
  lbl_logout: { cs: 'Odhlásit', en: 'Leave' },
  logout_title: { cs: 'Odhlásit se z eventu a vrátit se na rozcestník', en: 'Leave the event and go back to the start' },
  logout_confirm: { cs: 'Opravdu se odhlásit? Uložený event se smaže a vrátíš se na rozcestník.', en: 'Really leave? Your saved event will be cleared and you will be taken back.' },
  // Host: připojení přes QR + povinná přezdívka
  nick_label_req: { cs: 'Tvoje přezdívka *', en: 'Your nickname *' },
  join_err_nick: { cs: 'Napiš přezdívku, jak tě má DJ oslovovat.', en: 'Enter your nickname so the DJ knows you.' },
  qr_or: { cs: 'nebo naskenuj QR kód od DJe', en: 'or scan the DJ’s QR code' },
  qr_scan_btn: { cs: '📷 Naskenovat QR kód', en: '📷 Scan QR code' },
  qr_stop: { cs: '✕ Zastavit skenování', en: '✕ Stop scanning' },
  qr_scan_hint: { cs: 'Namiř foťák na QR kód z DJ obrazovky. Kód se vyplní sám.', en: 'Point your camera at the DJ screen QR code. It fills itself in.' },
  qr_no_camera: { cs: 'Prohlížeč neumožňuje přístup k foťáku. Zadej kód ručně.', en: 'This browser cannot access the camera. Type the code manually.' },
  qr_unsupported: { cs: 'Tento telefon/browser nepodporuje čtečku QR. Zadej kód ručně.', en: 'This phone/browser does not support QR scanning. Type the code manually.' },
  qr_camera_err: { cs: 'Nepovedlo se spustit foťák. Zadej kód ručně.', en: 'Could not start the camera. Type the code manually.' },
  qr_denied: { cs: 'Bez povoleného foťáku nejde QR načíst. Povol foťák v prohlížeči a zkus to znovu, nebo zadej kód ručně.', en: 'QR needs camera access. Allow the camera in your browser and retry, or type the code manually.' },
  qr_found: { cs: 'QR rozpoznán ✓ Kód je vyplněný.', en: 'QR detected ✓ Code filled in.' },
};

function statusLabel(status) {
  return { pending: t('st_pending'), accepted: t('st_accepted'), rejected: t('st_rejected'), played: t('st_played'), playing: t('st_playing') }[status] || status;
}

let LANG = localStorage.getItem('lang') || 'cs';
function t(key, vars) {
  let s = (I18N[key] && I18N[key][LANG]) || (I18N[key] && I18N[key].cs) || key;
  if (vars) Object.entries(vars).forEach(([k, v]) => { s = s.split('{' + k + '}').join(String(v == null ? '' : v)); });
  return s;
}

/* ---------- Témata obrazovky (barvy atd.) ---------- */
const THEMES = [
  { id: 'club',  accent: '#d33d69', glow1: 'rgba(124,58,237,0.22)', glow2: 'rgba(57,255,136,0.10)', name: { cs: 'Club D123', en: 'Club D123' } },
  { id: 'neon',  accent: '#39ff88', glow1: 'rgba(57,255,136,0.22)', glow2: 'rgba(0,229,255,0.16)', name: { cs: 'Neon party', en: 'Neon party' } },
  { id: 'ocean', accent: '#38bdf8', glow1: 'rgba(56,189,248,0.24)', glow2: 'rgba(99,102,241,0.18)', name: { cs: 'Oceán', en: 'Ocean' } },
  { id: 'vip',   accent: '#a855f7', glow1: 'rgba(168,85,247,0.26)', glow2: 'rgba(59,130,246,0.16)', name: { cs: 'VIP fialová', en: 'VIP purple' } },
  { id: 'gold',  accent: '#f5c542', glow1: 'rgba(245,197,66,0.20)', glow2: 'rgba(255,140,0,0.12)', name: { cs: 'Zlatá', en: 'Gold' } },
  { id: 'sunset', accent: '#ff7e5f', glow1: 'rgba(255,126,95,0.24)', glow2: 'rgba(255,99,132,0.20)', name: { cs: 'Západ slunce', en: 'Sunset' } },
  { id: 'aurora', accent: '#34d399', glow1: 'rgba(52,211,153,0.24)', glow2: 'rgba(34,211,238,0.18)', name: { cs: 'Aurora', en: 'Aurora' } },
  { id: 'ice', accent: '#7dd3fc', glow1: 'rgba(125,211,252,0.24)', glow2: 'rgba(165,180,252,0.16)', name: { cs: 'Ledový', en: 'Ice' } },
  { id: 'ember', accent: '#fb923c', glow1: 'rgba(251,146,60,0.26)', glow2: 'rgba(239,68,68,0.18)', name: { cs: 'Žhavé uhlíky', en: 'Ember' } },
];
const DEFAULT_THEME = { accent: '#d33d69', glow1: 'rgba(124,58,237,0.22)', glow2: 'rgba(57,255,136,0.10)' };

function hexToRgb(hex) {
  const h = String(hex || '').replace('#', '');
  if (h.length !== 6) return null;
  const n = parseInt(h, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}
function rgba(hex, a) {
  const c = hexToRgb(hex);
  return c ? `rgba(${c.r},${c.g},${c.b},${a})` : '';
}
function themeResolve(th) {
  if (!th) return null;
  const p = THEMES.find((x) => x.id === th.preset) || {};
  return {
    accent: th.accent || p.accent || DEFAULT_THEME.accent,
    glow1: p.glow1 || DEFAULT_THEME.glow1,
    glow2: p.glow2 || DEFAULT_THEME.glow2,
  };
}
function applyTheme(th) {
  const r = themeResolve(th) || DEFAULT_THEME;
  const el = document.documentElement.style;
  el.setProperty('--accent', r.accent);
  el.setProperty('--accent-dim', rgba(r.accent, 0.16));
  el.setProperty('--glow1', r.glow1);
  el.setProperty('--glow2', r.glow2);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', r.accent);
}
function setLang(l) {
  LANG = l === 'en' ? 'en' : 'cs';
  localStorage.setItem('lang', LANG);
  document.documentElement.lang = LANG;
  applyI18n();
  window.dispatchEvent(new CustomEvent('langchange'));
}
function srvCsToEn(cs) {
  if (LANG !== 'en') return cs;
  if (!cs) return cs;
  if (cs.startsWith('Zkus to za')) { const m = cs.match(/(\d+)/); return 'Wait ' + (m ? m[1] + ' s' : 'a few seconds') + '.'; }
  if (cs.startsWith('DJ tohle dnes nehraje')) return 'The DJ won’t play this tonight. Try something else.';
  if (cs.startsWith('Limit je')) { const m = cs.match(/(\d+)\D+(\d+)/); return 'Limit: ' + (m ? m[1] : '') + ' requests per hour. Try again in ' + (m ? m[2] : '') + ' min.'; }
  if (cs.startsWith('Už máš')) { const m = cs.match(/(\d+)/); return 'You already have ' + (m ? m[1] : '') + ' active requests (max 3 + setlist).'; }
  const map = {
    'Musíš se připojit jako host.': 'You need to join as a guest first.',
    'Zadej PIN k tomuto eventu.': 'Enter the PIN for this event.',
    'Špatný PIN.': 'Wrong PIN.',
    'Tvůj přístup k akci byl zakázán. Najdi DJe osobně.': 'Your access to this event was revoked. Talk to the DJ in person.',
    'Vstup je uzavřen před polovinou hostů.': 'Entry is closed before midnight.',
    'Nejsi připojen k žádnému eventu.': 'You are not connected to any event.',
    'Nejsi DJ.': 'You are not the DJ.',
    'Event neexistuje.': 'Event does not exist.',
    'Špatný kód.': 'Wrong code.',
    'BPM musí být číslo 20–240.': 'BPM must be a number between 20 and 240.',
    'Název skladby je povinný.': 'Song title is required.',
    'Text je moc dlouhý.': 'Text is too long.',
    'Skladba takhle je nevyplněná.': 'Song is not filled in.',
    'Účet musí mít 3–64 znaků (písmena, číslice, . _ @ + -).': 'Account must be 3–64 characters (letters, digits, . _ @ + -).',
    'Heslo musí mít aspoň 5 znaků.': 'Password must be at least 5 characters.',
    'Účet už existuje. Zkus se přihlásit.': 'Account already exists. Try signing in.',
    'Špatný účet nebo heslo.': 'Wrong account or password.',
  };
  return map[cs] || cs;
}
function applyI18n() {
  document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.getAttribute('data-i18n')); });
  document.querySelectorAll('[data-i18n-ph]').forEach((el) => { el.setAttribute('placeholder', t(el.getAttribute('data-i18n-ph'))); });
  document.querySelectorAll('[data-i18n-title]').forEach((el) => { el.setAttribute('title', t(el.getAttribute('data-i18n-title'))); });
}
function langFlag() {
  return LANG === 'en' ? '🇨🇿' : '🇬🇧';
}
function nextLang() {
  return LANG === 'en' ? 'cs' : 'en';
}
window.addEventListener('DOMContentLoaded', () => {
  const btn = document.getElementById('lang-toggle');
  if (btn) {
    btn.textContent = langFlag();
    btn.title = t('lang_tooltip');
    btn.addEventListener('click', () => setLang(nextLang()));
  }
  applyI18n();
  startEqualizer();
});

/* Equalizér na kartě právě hrající skladby: vysoké, nesymetrické, plynulé výšky */
function startEqualizer() {
  const rnd = (a, b) => a + Math.random() * (b - a);
  const init = (el) => {
    const n = el.children.length || 22;
    if (el.children.length === 0) {
      el.innerHTML = Array.from({ length: n }, () => '<i></i>').join('');
    }
    el._cur = Array.from({ length: n }, () => rnd(8, 30));
    el._tgt = Array.from({ length: n }, () => rnd(8, 30));
  };
  const tick = () => {
    document.querySelectorAll('.eqwave:not([data-eq="1"])').forEach((el) => {
      el.setAttribute('data-eq', '1');
      init(el);
    });
    document.querySelectorAll('.eqwave[data-eq="1"]').forEach((el) => {
      const bars = el.children;
      const n = bars.length;
      if (el._cur.length !== n) { init(el); }
      // jeden nebo dva bary občas vystřelí vysoko (asymetrický peak)
      if (Math.random() < 0.35) {
        el._tgt[(Math.random() * n) | 0] = rnd(70, 98);
      }
      // náhodně pár barů "přehodí"
      const k = 2 + ((Math.random() * 3) | 0);
      for (let j = 0; j < k; j++) {
        el._tgt[(Math.random() * n) | 0] = rnd(10, 88);
      }
      // plynulý přechod (bez cukání) + glow na vysokých
      for (let i = 0; i < n; i++) {
        el._cur[i] += (el._tgt[i] - el._cur[i]) * 0.32;
        const h = el._cur[i];
        bars[i].style.height = h.toFixed(1) + '%';
        bars[i].style.boxShadow = h > 55
          ? `0 0 ${6 + (h - 55) * 0.12}px rgba(57,255,136,${0.25 + (h - 55) * 0.008})`
          : 'none';
      }
    });
  };
  tick();
  setInterval(tick, 170);
}
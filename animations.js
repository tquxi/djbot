function waveMarkup(n) {
  return Array.from({ length: n }, (_, i) => `<i style="animation-delay:${(-i * 0.078).toFixed(2)}s"></i>`).join('');
}

const cards = [
  { num: '1', name: 'Skleněný lesk (glass shine)', cls: 'glare', desc: 'Po celé kartě šikmo periodicky přejede jemný skleněný záblesk.', html: '' },
  { num: '2', name: 'Rotující čtverečky po obvodu', cls: 'borderflow', desc: 'Světlé segmenty obíhají důstojně celým obvodem karty dokola.', html: '' },
  { num: '3', name: 'Dýchající záře (breath)', cls: 'breath', desc: 'Celá karta se jemně nadechuje a vydechuje zeleným svitem, žádný pohyb obsahu.', html: '' },
  { num: '4', name: 'Vlnitá řada čtverečků dole (equalizér)', cls: 'eqrow', desc: 'Po spodním okraji běží vlnitá řada zelených čtverečků (klasický equalizér).', html: '<span class="wave">' + waveMarkup(18) + '</span>' },
  { num: '5', name: 'Spodní ukazatel průběhu', cls: 'progress', desc: 'Po spodním okraji teče barevný progress bar (zelená→žlutá) jako stav skladby.', html: '<span class="prog"></span>' },
  { num: '6', name: 'Marquee řádek čtverečků (jeden řádek, loop)', cls: 'marquee', desc: 'Jeden řádek čtverečků běží zleva doprava a vrací se znovu (pás světel).', html: '<span class="mq"></span>' },
  { num: '7', name: 'Cinemický waveform (generovaný signál)', cls: 'waveform', desc: 'Černá karta, tenké bary, velký centrální peak, glow a částice – podle tvého detailního popisu.', html: '<canvas></canvas>', wave: true }
];

function pixHtml() {
  return '<span class="pix">' + Array.from({ length: 36 }, (_, i) => `<i style="animation-delay:${(Math.random() * 1.6).toFixed(2)}s"></i>`).join('') + '</span>';
}
function morseHtml() {
  return '<span class="ms">' + Array.from({ length: 12 }, (_, i) => `<i style="animation-delay:${((i * 0.35) % 4.5).toFixed(2)}s"></i>`).join('') + '</span>';
}

cards.push(
  { num: '8', name: 'Duhový rámeček (mění barvy)', cls: 'hue', desc: 'Rámeček a vnitřní linka se plynule přebarvují zelená→žlutá→pink→modrá→zelená.', html: '' },
  { num: '9', name: 'Spotlight ze středu', cls: 'spot', desc: 'Ze středu karty pulzuje kuželové světlo (jako reflektor).', html: '' },
  { num: '10', name: 'Rotující retro deska', cls: 'vinyl', desc: 'V pravém rohu se točí vinylová deska se zeleným středem, zbytek karty klidný.', html: '<div class="record"><i></i></div>' },
  { num: '11', name: 'Puls srdce (ECG linie)', cls: 'ecg', desc: 'Po spodku karty běží zelená EKG linka s pravidelným pulsem (jako beat).', html: '<svg class="ecg-svg" viewBox="0 0 300 26" preserveAspectRatio="none"><path class="ecg-path" d="M0 13"></path></svg>' },
  { num: '12', name: 'Pulsující čip "Teď hraje"', cls: 'pbtn', desc: 'Aktivní čip ■▶ Teď hraje se roztahuje a svítí.', html: '' },
  { num: '13', name: 'Jemný text glow titulku', cls: 'tglow', desc: 'Název skladby jemně dýchá září, zbytek karty nehybný.', html: '' },
  { num: '14', name: 'Obrys se kreslí dokola', cls: 'draw', desc: 'Zelený obrys karty se neustále kreslí po obvodu (pero dokola).', html: '<svg class="draw-svg" viewBox="0 0 300 96" preserveAspectRatio="none"><rect class="draw-r" x="2" y="2" width="296" height="92" rx="12"></rect></svg>' },
  { num: '15', name: 'Vertikální plnění odspodu', cls: 'vfill', desc: 'Odspodu nahoru každou chvíli proběhne zářivá vlna a vyhasne.', html: '' },
  { num: '16', name: 'Pomalý mírný strobo', cls: 'strobe', desc: 'Velmi jemné záblesky jasu karty po vzoru stroboskopu (neagresivní).', html: '' },
  { num: '17', name: 'Poskakující ikona hraje', cls: 'bounce', desc: 'Ikona ■▶ Teď hraje poskakuje jako v hudebním přehrávači.', html: '' },
  { num: '18', name: 'Rotující duhový okraj', cls: 'gbot', desc: 'Duha se otáčí okolo celé karty (rozdíl od č. 8: točí se, ne přebarvuje).', html: '' },
  { num: '19', name: 'Radar sweep', cls: 'radar', desc: 'V rohu karty se točí radarový paprsek s tečkou.', html: '<div class="rad"></div>' },
  { num: '20', name: 'LED pás po spodku (více barev)', cls: 'leds', desc: 'Po spodním okraji běží dvě vrstvy barevných LED teček různou rychlostí.', html: '' },
  { num: '21', name: 'Pixelová mřížka v rohu', cls: 'pix', desc: 'V rohu bliká 6×6 pixelová mřížka jako na vintage klubu.', html: pixHtml() },
  { num: '22', name: 'Sonar vlny ze středu', cls: 'sonar', desc: 'Ze středu se šíří rozbíhající se kruhové vlny.', html: '' },
  { num: '23', name: 'Zelený inkblot dýchá', cls: 'blot', desc: 'Za obsahem karty dýchá rozostřená zelená skvrna.', html: '' },
  { num: '24', name: 'Morse signál teček', cls: 'morse', desc: 'Po spodku bliká řada teček morseova kódu.', html: morseHtml() },
  { num: '25', name: 'Jemné naklánění karty', cls: 'wobble', desc: 'Celá karta se úplně lehce houpe z jedné strany na druhou.', html: '' },
  { num: '26', name: 'Beat metronom tečka', cls: 'beat', desc: 'Pod nadpisem bliká tečka přesně s rytmem (double-flash beat).', html: '<span class="beat"></span>' },
  { num: '27', name: 'Posun odstínu pozadí', cls: 'tint', desc: 'Pozadí karty se plynule přelévá zelená→modrá→fialová.', html: '' }
);

function renderCards() {
  const grid = document.getElementById('grid');
  grid.innerHTML = cards.map((c) =>
    '<div class="item">' +
      '<div class="card ' + c.cls + '" id="card-' + c.num + '">' +
        '<div>' +
          '<strong>Opéra · Midnight Sun</strong>' +
          '<span class="sub">Datizh · 123 BPM</span>' +
          '<span class="st">▶ Teď hraje</span>' +
        '</div>' +
        c.html +
      '</div>' +
      '<h3>' + c.num + ' · ' + c.name + '</h3>' +
      '<p>' + c.desc + '</p>' +
    '</div>').join('');
}

function startWaveform() {
  const cv = document.querySelector('#card-7 canvas');
  if (!cv) return;
  const ctx = cv.getContext('2d');
  let wp = 0, bp = 0, sigma = 0.08, gain = 0.55, last = performance.now();
  const resize = () => {
    const r = cv.parentElement.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = Math.max(2, Math.round(r.width * dpr));
    cv.height = Math.max(2, Math.round(r.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();
  window.addEventListener('resize', resize);
  const N = 120;
  const seed = Math.random() * 1e9;
  const hash = (a) => { const x = Math.sin(a) * 43758.5453; return x - Math.floor(x); };
  const parts = [];
  for (let i = 0; i < 26; i++) {
    parts.push({ x: hash(seed + i) * 1.06 - 0.03, y: hash(seed + i * 7 + 1), sp: 0.15 + hash(seed + i * 13 + 2) * 0.35, s: hash(seed + i * 31 + 3) });
  }
  const loop = (now) => {
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;
    wp += dt * 1.6; bp += dt * 2.3;
    const beat = Math.min(1, Math.pow(Math.max(0, Math.sin(bp)), 16) + Math.pow(Math.max(0, Math.sin(bp * 0.43 + 2.4)), 10) * 0.6);
    sigma += (0.035 + (1 - beat) * 0.055 - sigma) * Math.min(1, dt * 3.2);
    gain += (0.5 + beat * 0.5 - gain) * Math.min(1, dt * 2.6);
    const W = cv.width, H = Math.max(1, cv.height), mid = H * 0.5, maxH = H * 0.78;
    ctx.clearRect(0, 0, W, H);
    const step = W / N, bw = Math.max(1, step * 0.42);
    for (let i = 0; i < N; i++) {
      const u = (i + 0.5) / N;
      const main = Math.exp(-Math.pow(u - 0.5, 2) / (2 * sigma * sigma));
      const r =
        0.20 * Math.sin(u * 15 + wp) * Math.exp(-Math.pow(u - 0.16, 2) / 0.014)
        + 0.15 * Math.sin(u * 21 - wp * 1.1) * Math.exp(-Math.pow(u - 0.8, 2) / 0.012)
        + 0.10 * Math.sin(u * 13 + wp * 0.8) * Math.exp(-Math.pow(u - 0.63, 2) / 0.010);
      const h = Math.max(0, Math.min(1, r * 0.55 + main * gain)) * maxH;
      const x = i * step, alpha = 0.22 + 0.78 * Math.min(1, h / maxH);
      const y0 = mid - h * 0.5;
      if (h > 1.5) {
        ctx.save();
        ctx.shadowColor = 'rgba(205,231,255,0.85)';
        ctx.shadowBlur = 2 + h * 0.45;
        ctx.fillStyle = 'rgba(226,241,255,' + alpha + ')';
        ctx.fillRect(x, y0, bw, h);
        ctx.restore();
      } else {
        ctx.fillStyle = 'rgba(226,241,255,' + alpha + ')';
        ctx.fillRect(x, y0, bw, h);
      }
    }
    ctx.save();
    ctx.fillStyle = 'rgba(150,170,190,1)';
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      ctx.globalAlpha = 0.05 + p.s * 0.10;
      ctx.fillRect(p.x * W, mid + Math.sin(wp * p.sp + p.s * 11) * H * 0.2 + (p.y - 0.5) * H * 0.4, 1, 1);
    }
    ctx.restore();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

function startEcg() {
  const svg = document.querySelector('#card-11 svg');
  if (!svg) return;
  const path = svg.querySelector('.ecg-path');
  let off = 0, last2 = performance.now();
  const mid = 13, P = 90;
  const f = (x) => {
    const r = ((x + off) % P + P) % P;
    if (r < 28) return mid;
    if (r < 32) return mid - 1.5 * (r - 28) * 0.4;
    if (r < 34) return mid - 1.6;
    if (r < 38) return mid + 3.5;
    if (r < 42) return mid - 5;
    if (r < 46) return mid + 1.8;
    return mid;
  };
  const loop = (now) => {
    const dt = Math.min(0.05, (now - last2) / 1000 || 0.016);
    last2 = now;
    off += dt * 26;
    const W = svg.viewBox.baseVal.width;
    let d = 'M0 ' + mid;
    for (let x = 0; x <= W; x += 2) d += 'L' + x + ' ' + f(x);
    path.setAttribute('d', d);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

renderCards();
startWaveform();
startEcg();

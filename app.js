'use strict';
const $ = id => document.getElementById(id), SR = 48000, TAU = Math.PI * 2;
const INK = '#1c2620', RUST = '#a83c17', SOFT = '#465248', GROUND = '#cbd1c3';
const PIGMENT = ['#24489b', '#a83c17', '#1f6640', '#79306a', '#946200', '#0b6d78', '#c2416f', '#4d5148'];
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const clock = s => { s = Math.floor(s + 1e-6); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const clockMs = s => Math.floor(s / 60) + ':' + (s % 60).toFixed(2).padStart(5, '0');
const secs = s => s < 10 ? s.toFixed(2) + ' s' : s.toFixed(1) + ' s';

let INDEX, view = null;               // view: null | 'home' | place state object
function fit(cv) {                    // size a canvas to its box, return a ctx in CSS pixels
  const r = cv.getBoundingClientRect(), d = Math.min(devicePixelRatio || 1, 2);
  const w = Math.round(r.width * d), h = Math.round(r.height * d);
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  const g = cv.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, r.width, r.height);
  return [g, r.width, r.height];
}

/* ---------- sound ---------- */
let ac, voice = null;
function audio() { return ac || (ac = new AudioContext({ sampleRate: SR, latencyHint: 'interactive' })); }
// Browsers keep a page silent until its first click or key press. Any one counts, so the
// click that opens a place also turns the sound on, and hovering plays from then on.
function wake() { if (audio().state !== 'running') ac.resume().then(kick, () => { }); }
for (const e of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) addEventListener(e, wake, true);
// copy [a,b) of the place with 2 ms fades, so loops and files never click
function cut(P, a, b) {
  const n = b - a, f = Math.min(96, n >> 2), out = [];
  for (let c = 0; c < 2; c++) {
    const d = P.buf.getChannelData(c).slice(a, b);
    for (let i = 0; i < f; i++) { const k = i / f; d[i] *= k; d[n - 1 - i] *= k; }
    out.push(d);
  }
  return out;
}
function level(P, a, b) {             // preview gain only; downloads keep the recorded level
  if (!$('even').checked) return 1;
  let e = 0, pk = 0; const i0 = Math.floor(a / P.bl), i1 = Math.max(i0 + 1, Math.ceil(b / P.bl));
  for (let i = i0; i < i1 && i < P.pk.length; i++) { e += P.ms[i]; pk = Math.max(pk, P.pk[i]); }
  return Math.min(0.12 / Math.sqrt(e / (i1 - i0) + 1e-12), 0.8 / (pk + 1e-6), 40);
}
function stop() {
  if (!voice) return; const v = voice, t = ac.currentTime; voice = null;
  if (ac.state !== 'running') { v.src.disconnect(); return; }   // still silent: don't let it queue up
  v.g.gain.cancelScheduledValues(t); v.g.gain.setValueAtTime(v.vol, t); v.g.gain.linearRampToValueAtTime(0, t + .015); v.src.stop(t + .02);
}
function play(P, a, b, semi, key) {
  stop(); wake(); const [l, r] = cut(P, a, b), bf = ac.createBuffer(2, l.length, SR);
  bf.copyToChannel(l, 0); bf.copyToChannel(r, 1);
  const src = ac.createBufferSource(), g = ac.createGain(), rate = 2 ** (semi / 12), t = ac.currentTime, vol = level(P, a, b);
  src.buffer = bf; src.loop = true; src.playbackRate.value = rate;
  g.gain.setValueAtTime(vol, t);
  src.connect(g).connect(ac.destination); src.start(t);
  voice = { src, g, vol, rate, t, phase: 0, dur: (b - a) / SR, key };
}
const progress = () => voice ? ((voice.phase + (ac.currentTime - voice.t) * voice.rate) / voice.dur) % 1 : 0;
function retune(semi) {
  if (!voice) return; const now = ac.currentTime;
  voice.phase = (voice.phase + (now - voice.t) * voice.rate) % voice.dur; voice.t = now;
  voice.rate = 2 ** (semi / 12); voice.src.playbackRate.setValueAtTime(voice.rate, now);
}

/* ---------- WAV export ---------- */
function resample(x, ratio) {         // windowed sinc, band-limited when pitching up
  const fc = Math.min(1, 1 / ratio), half = 24 / fc, OS = 512, n = Math.floor(x.length / ratio), out = new Float32Array(n);
  const K = new Float32Array(24 * OS + 2);
  for (let i = 0; i <= 24 * OS; i++) { const t = i / OS, w = .42 + .5 * Math.cos(Math.PI * t / 24) + .08 * Math.cos(TAU * t / 24); K[i] = (t ? Math.sin(Math.PI * t) / (Math.PI * t) : 1) * w * fc; }
  for (let i = 0; i < n; i++) {
    const c = i * ratio, a = Math.max(0, Math.ceil(c - half)), b = Math.min(x.length - 1, Math.floor(c + half)); let s = 0;
    for (let j = a; j <= b; j++) { const u = Math.abs(j - c) * fc * OS, k = u | 0; s += x[j] * (K[k] + (K[k + 1] - K[k]) * (u - k)); }
    out[i] = s;
  }
  return out;
}
function wav24(ch) {
  const n = ch[0].length, v = new DataView(new ArrayBuffer(44 + n * 6)), str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 6, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, SR, true); v.setUint32(28, SR * 6, true); v.setUint16(32, 6, true); v.setUint16(34, 24, true); str(36, 'data'); v.setUint32(40, n * 6, true);
  for (let i = 0, o = 44; i < n; i++) for (let c = 0; c < 2; c++, o += 3) { const s = clamp(Math.round(ch[c][i] * 8388608), -8388608, 8388607); v.setUint16(o, s & 0xffff, true); v.setInt8(o + 2, s >> 16); }
  return v.buffer;
}
function renderEdit(P, e) { let ch = cut(P, e.a, e.b); if (e.semi) ch = ch.map(c => resample(c, 2 ** (e.semi / 12))); return wav24(ch); }

/* ---------- front page: the take as a ring around the head ---------- */
const home = { hover: -1, geo: null }, walk = new Audio(); walk.preload = 'none'; walk.src = 'audio/full.m4a';
const ang = t => t / INDEX.total * TAU - Math.PI / 2;
function drawHome() {
  const [g, w, h] = fit($('ring')), small = innerWidth <= 760, m = Math.min(w, h), R = m * (small ? .36 : .315), H = m * (small ? .1 : .085), cx = w / 2, cy = h / 2;
  home.geo = { cx, cy, R, H };
  const N = INDEX.left.length, now = walk.currentTime, live = !walk.paused || now > 0;
  INDEX.places.forEach((p, k) => {
    const a = Math.ceil(p.start / INDEX.total * N), b = Math.min(N, Math.floor((p.start + p.dur) / INDEX.total * N)), gap = .008;
    const on = home.hover === k || (home.hover < 0 && live && now >= p.start && now < p.start + p.dur);
    const A = ang(p.start) + gap, B = ang(p.start + p.dur) - gap, at = i => A + (B - A) * (i - a) / (b - a - 1);
    g.beginPath();
    for (let i = a; i < b; i++) { const r = R + 2 + INDEX.left[i] * H; g.lineTo(cx + Math.cos(at(i)) * r, cy + Math.sin(at(i)) * r); }
    for (let i = b - 1; i >= a; i--) { const r = R - 2 - INDEX.right[i] * H; g.lineTo(cx + Math.cos(at(i)) * r, cy + Math.sin(at(i)) * r); }
    g.closePath(); g.fillStyle = on ? RUST : INK; g.fill();
    g.beginPath(); g.arc(cx, cy, R, A, B); g.strokeStyle = GROUND; g.lineWidth = 1.5; g.stroke();
    $('places').children[k].classList.toggle('on', on);
  });
  // the head from above: nose up, one ear each side, ears swell with their channel
  const i = Math.min(N - 1, Math.floor(now / INDEX.total * N)), k = walk.paused ? .25 : 1, hr = R - H - m * .035;
  g.strokeStyle = SOFT; g.lineWidth = 1.5; g.beginPath();
  g.ellipse(cx, cy, hr * .84, hr * .96, 0, -Math.PI / 2 + .13, Math.PI * 1.5 - .13);
  g.lineTo(cx, cy - hr * 1.05); g.closePath(); g.stroke();
  for (const [s, v] of [[-1, INDEX.left[i]], [1, INDEX.right[i]]]) { g.beginPath(); g.ellipse(cx + s * hr * .87, cy, hr * (.035 + .06 * v * k), hr * (.12 + .08 * v * k), 0, 0, TAU); g.fillStyle = walk.paused ? SOFT : RUST; g.fill(); }
  if (live) { const t = ang(now); g.beginPath(); g.moveTo(cx + Math.cos(t) * (R - H - 4), cy + Math.sin(t) * (R - H - 4)); g.lineTo(cx + Math.cos(t) * (R + H + 6), cy + Math.sin(t) * (R + H + 6)); g.strokeStyle = INK; g.lineWidth = 2.5; g.stroke(); }
  $('walktime').textContent = clock(now) + ' / ' + clock(INDEX.total); $('walk').textContent = walk.paused ? (now ? 'Keep playing' : 'Play the whole take') : 'Pause';
  if (!small) [...$('places').children].forEach((el, k) => {
    const p = INDEX.places[k], t = ang(p.start + p.dur / 2), r = R + H + 22, x = Math.cos(t), y = Math.sin(t);
    el.style.left = cx + x * r + 'px'; el.style.top = cy + y * r + 'px'; el.style.transform = `translate(${x < 0 ? '-100%' : '0'},${-50 + y * 40}%)`; el.style.textAlign = x < 0 ? 'right' : 'left';
  });
}
function ringHit(e) {
  const r = $('ring').getBoundingClientRect(), { cx, cy, R, H } = home.geo, x = e.clientX - r.left - cx, y = e.clientY - r.top - cy, d = Math.hypot(x, y);
  if (d < R - H - 8 || d > R + H + 10) return -1;
  const t = ((Math.atan2(y, x) + Math.PI / 2 + TAU) % TAU) / TAU * INDEX.total; return INDEX.places.findIndex(p => t >= p.start && t < p.start + p.dur);
}
function homeEvents() {
  INDEX.places.forEach((p, k) => {
    const a = document.createElement('a'); a.href = '#/' + p.slug; a.textContent = p.name;
    const s = document.createElement('small'); s.className = 'num'; s.textContent = clock(p.start) + ' to ' + clock(p.start + p.dur); a.append(s);
    a.onpointerenter = a.onfocus = () => { home.hover = k; drawHome(); }; a.onpointerleave = a.onblur = () => { home.hover = -1; drawHome(); };
    $('places').append(a);
  });
  const c = $('ring');
  c.onpointermove = e => { const k = ringHit(e); c.style.cursor = k < 0 ? '' : 'pointer'; if (k !== home.hover) { home.hover = k; drawHome(); } };
  c.onpointerleave = () => { home.hover = -1; drawHome(); };
  c.onclick = e => { const k = ringHit(e); if (k >= 0) location.hash = '#/' + INDEX.places[k].slug; };
  $('walk').onclick = () => walk.paused ? walk.play() : walk.pause();
  walk.onplay = tick; walk.onpause = walk.onended = () => { if (view === 'home') drawHome(); };
}
function tick() { if (view !== 'home' || walk.paused) return; drawHome(); requestAnimationFrame(tick); }

/* ---------- a place ---------- */
const cache = new Map(), set = { density: 50, min: 2 };
let edits = {}; try { edits = JSON.parse(localStorage.getItem('whisky-flats-edits')) || {}; } catch { }
const saveEdits = () => { try { localStorage.setItem('whisky-flats-edits', JSON.stringify(edits)); } catch { } };
const ekey = (P, s) => `${P.slug}:${s.a}-${s.b}`;
const editOf = (P, s) => edits[ekey(P, s)] || { a: s.a, b: s.b, semi: 0 };

async function loadPlace(slug, say) {
  if (cache.has(slug)) return cache.get(slug);
  const get = async u => { const r = await fetch(u); if (!r.ok) throw Error(`${u} returned ${r.status}`); return r; };
  const [data, res] = await Promise.all([get(`data/${slug}.json`).then(r => r.json()), get(`audio/${slug}.flac`)]);
  const size = +res.headers.get('Content-Length') || 0, parts = [], rd = res.body.getReader(); let got = 0;
  for (; ;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; say(size ? `Loading ${Math.round(got / size * 100)}%` : 'Loading'); }
  say('Unpacking the audio');
  const buf = await audio().decodeAudioData(await new Blob(parts).arrayBuffer());
  const P = { ...data, buf, look: new Map(data.segs.map(s => [s[0] + ',' + s[1], s])), bl: 240, meta: INDEX.places.find(p => p.slug === slug) };
  P.n = Math.min(P.n, buf.length); const nb = Math.ceil(P.n / P.bl), L = buf.getChannelData(0), R = buf.getChannelData(1);
  P.pk = new Float32Array(nb); P.ms = new Float32Array(nb); P.pl = new Float32Array(nb); P.pr = new Float32Array(nb);
  for (let i = 0; i < nb; i++) {
    let e = 0, l = 0, r = 0; const z = Math.min(P.n, (i + 1) * P.bl);
    for (let j = i * P.bl; j < z; j++) { const a = L[j], b = R[j]; e += a * a + b * b; l = Math.max(l, Math.abs(a)); r = Math.max(r, Math.abs(b)); }
    P.ms[i] = e / 2 / (z - i * P.bl); P.pl[i] = l; P.pr[i] = r; P.pk[i] = Math.max(l, r);
  }
  cache.set(slug, P); if (cache.size > 2) cache.delete(cache.keys().next().value);   // decoded audio is large
  return P;
}

// Density 100 = every transient is a cut. Lower switches cuts off and neighbours merge.
function slices(P) {
  const ord = P.orders[INDEX.minLens[set.min].toFixed(2).replace(/0$/, '')];   // keys look like 0.05, 0.2, 1.0
  const lo = Math.min(ord.length, Math.max(3, Math.round(P.n / SR / 12))), c = Math.round(lo * (ord.length / lo) ** (set.density / 100));
  const act = [-1, ...ord.slice(0, c).sort((a, b) => a - b), P.pos.length], at = i => i < 0 ? 0 : i >= P.pos.length ? P.n : P.pos[i];
  return act.slice(1).map((v, i) => { const u = act[i], s = P.look.get(u + ',' + v); return { a: at(u), b: at(v), u: s[2], v: s[3], c: s[4] }; });
}
function glyph(P, s) {                // the sample's own envelope wrapped round a circle, clockwise from the top
  const K = 30, e = []; let top = 1e-6;
  for (let i = 0; i < K; i++) {
    const a = Math.floor((s.a + (s.b - s.a) * i / K) / P.bl), b = Math.max(a + 1, Math.floor((s.a + (s.b - s.a) * (i + 1) / K) / P.bl)); let m = 0;
    for (let j = a; j < b && j < P.ms.length; j++) m = Math.max(m, P.ms[j]); e.push(m = Math.sqrt(m)); top = Math.max(top, m);
  }
  const p = new Path2D(); e.forEach((m, i) => { const r = .5 + .62 * (m / top) ** .7, t = (i + .5) / K * TAU - Math.PI / 2; p.lineTo(Math.cos(t) * r, Math.sin(t) * r); }); p.closePath(); return p;
}
function layout(P, animate) {
  const st = $('stage'), W = st.offsetWidth, H = st.offsetHeight, S = P.items, n = S.length;
  const med = S.map(s => s.b - s.a).sort((a, b) => a - b)[n >> 1], base = clamp(Math.sqrt(W * H / n) * .25, 4.5, 40), pad = Math.min(56, W * .08);
  const span = k => { const v = S.map(s => s[k]), lo = Math.min(...v); return [lo, Math.max(...v) - lo || 1]; }, [u0, uw] = span('u'), [v0, vw] = span('v');
  for (const s of S) { s.r = base * clamp(((s.b - s.a) / med) ** .33, .7, 1.8); s.tx = pad + (s.u - u0) / uw * (W - 2 * pad); s.ty = pad + (s.v - v0) / vw * (H - 2 * pad); }
  const X = S.map(s => s.tx), Y = S.map(s => s.ty);
  for (let it = 0; it < 50; it++) for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      let dx = X[j] - X[i]; const q = (S[i].r + S[j].r) * 1.1 + 1; if (dx > q || dx < -q) continue;
      let dy = Y[j] - Y[i]; if (dy > q || dy < -q) continue; let d = Math.hypot(dx, dy); if (d >= q) continue;
      if (d < .01) { dx = Math.cos(i * 2.4 + j); dy = Math.sin(i * 2.4 + j); d = 1; }
      const f = (q - d) / d * .5; X[i] -= dx * f; Y[i] -= dy * f; X[j] += dx * f; Y[j] += dy * f;
    }
    X[i] = clamp(X[i], S[i].r * 1.2 + 4, W - S[i].r * 1.2 - 4); Y[i] = clamp(Y[i], S[i].r * 1.2 + 4, H - S[i].r * 1.2 - 4);
  }
  const old = P.prev || [];
  S.forEach((s, i) => {               // new slices grow out of the one they were split from
    let o = null; if (animate) { const mid = (s.a + s.b) / 2; o = old.find(q => q.a <= mid && mid < q.b); }
    s.fx = o ? o.x : X[i]; s.fy = o ? o.y : Y[i]; s.x = s.fx; s.y = s.fy; s.tx = X[i]; s.ty = Y[i]; s.big = 1;
  });
  P.box = W + 'x' + H; P.t0 = animate && !calm ? performance.now() : -1e9;
}
function recut(P) {
  P.prev = P.items; const keep = P.hover; P.items = slices(P); P.items.forEach(s => s.path = glyph(P, s)); P.hover = null; if (keep) stop();
  const d = P.items.map(s => (s.b - s.a) / SR).sort((a, b) => a - b);
  $('densityOut').textContent = set.density + '%'; $('minlenOut').textContent = INDEX.minLens[set.min] + ' s';
  $('count').textContent = `${d.length} samples, typically ${secs(d[d.length >> 1])}`;
  layout(P, !!P.prev); drawStrip(P); kick();   // after the text, which can change the map's height
}
function drawMap(P) {
  const [g, W, H] = fit($('map')), k = clamp((performance.now() - P.t0) / 380, 0, 1), e = 1 - (1 - k) ** 3, foc = P.open || P.hover; let busy = k < 1;
  for (const s of P.items) {
    s.x = s.fx + (s.tx - s.fx) * e; s.y = s.fy + (s.ty - s.fy) * e;
    const want = s === foc ? Math.max(1.55, 17 / s.r) : 1; s.big += (want - s.big) * (calm ? 1 : .28); if (Math.abs(want - s.big) > .01) busy = true;
  }
  const one = s => {
    const z = s.r * s.big; g.save(); g.translate(s.x, s.y); g.scale(z, z); g.globalAlpha = P.open && s !== foc ? .45 : 1; g.fillStyle = PIGMENT[s.c]; g.fill(s.path);
    if (edits[ekey(P, s)]) { g.beginPath(); g.arc(0, 0, 1.22, 0, TAU); g.lineWidth = 1.5 / z; g.strokeStyle = INK; g.stroke(); }
    g.restore();
  };
  P.items.forEach(s => s !== foc && one(s));
  if (foc) {
    one(foc); const z = foc.r * foc.big;
    if (voice) { const t = progress() * TAU - Math.PI / 2; g.beginPath(); g.moveTo(foc.x, foc.y); g.lineTo(foc.x + Math.cos(t) * z * 1.3, foc.y + Math.sin(t) * z * 1.3); g.strokeStyle = INK; g.lineWidth = 2.5; g.lineCap = 'round'; g.stroke(); }
    const tip = $('tip'); tip.hidden = !!P.open; tip.textContent = ac.state === 'running' ? `${clockMs(P.meta.start + foc.a / SR)}, ${secs((foc.b - foc.a) / SR)}` : 'Your browser is muting this page until you click';
    const tw = tip.offsetWidth; tip.style.left = clamp(foc.x - tw / 2, 4, W - tw - 4) + 'px'; tip.style.top = (foc.y + z * 1.3 + 34 > H ? foc.y - z * 1.3 - 32 : foc.y + z * 1.3 + 6) + 'px';
  } else $('tip').hidden = true;
  return busy || !!voice;
}
function bars(g, P, a, b, x0, x1, h, colour, gain) {     // left ear up, right ear down
  g.fillStyle = colour; const px = (b - a) / (x1 - x0), m = h / 2;
  for (let x = Math.floor(x0); x < x1; x++) {
    const i = Math.floor((a + (x - x0) * px) / P.bl), j = Math.max(i + 1, Math.floor((a + (x + 1 - x0) * px) / P.bl)); let l = 0, r = 0;
    for (let q = Math.max(0, i); q < j && q < P.pk.length; q++) { l = Math.max(l, P.pl[q]); r = Math.max(r, P.pr[q]); }
    const u = Math.max(.6, Math.min(1, l * gain) ** .6 * (m - 1)), d = Math.max(.6, Math.min(1, r * gain) ** .6 * (m - 1)); g.fillRect(x, m - u, 1, u + d);
  }
}
function drawStrip(P) {
  if ($('mapdock').hidden) return; const [g, W, H] = fit($('strip')), s95 = [...P.pk].sort((a, b) => a - b)[Math.floor(P.pk.length * .995)];
  for (const s of P.items) {
    const x0 = s.a / P.n * W, x1 = s.b / P.n * W;
    if (s === P.hover) { g.fillStyle = GROUND; g.fillRect(x0, 0, Math.max(2, x1 - x0), H); }
    bars(g, P, s.a, s.b, x0, x1, H, PIGMENT[s.c], 1 / s95);
    if (s.a && P.items.length < W / 5) { g.fillStyle = INK; g.globalAlpha = .45; g.fillRect(x0, 0, 1, H); g.globalAlpha = 1; }
  }
}
let raf = 0;
function kick() { if (!raf) raf = requestAnimationFrame(frame); }
function frame() { raf = 0; const P = view; if (!P || !P.items) return; const busy = drawMap(P); if (P.open) drawWave(P); if (busy) kick(); }

function hover(P, s) {
  if (P.hover === s) return; P.hover = s; $('map').style.cursor = s ? 'pointer' : '';
  if (!P.open) { if (s) { const e = editOf(P, s); play(P, e.a, e.b, e.semi, s); } else stop(); drawStrip(P); }
  kick();
}
function hit(P, x, y) { let best = null, bd = 1e9; for (const s of P.items) { const d = Math.hypot(s.x - x, s.y - y) / (s.r * (s === P.hover ? 1.4 : 1.15) + 2); if (d < 1 && d < bd) { bd = d; best = s; } } return best; }

/* ---------- editing one sample ---------- */
function openSample(P, s) {
  P.open = s; P.hover = null; P.e = { ...editOf(P, s) }; frameWave(P); $('mapdock').hidden = true; $('editor').hidden = false;
  play(P, P.e.a, P.e.b, P.e.semi, s); showEdit(P);
}
function closeSample(P) { if (!P.open) return; P.open = null; stop(); $('editor').hidden = true; $('mapdock').hidden = false; drawStrip(P); kick(); }
function frameWave(P) { const { a, b } = P.e, pad = Math.max(.15 * SR, (b - a) * .35); P.w0 = Math.max(0, Math.round(a - pad)); P.w1 = Math.min(P.n, Math.round(b + pad)); }
function showEdit(P) {
  const { a, b, semi } = P.e, s = P.open, W = P.w1 - P.w0, len = (b - a) / SR;
  $('hs').style.left = (a - P.w0) / W * 100 + '%'; $('he').style.left = (b - P.w0) / W * 100 + '%';
  for (const [h, v, lo, hi] of [[$('hs'), a, 0, b], [$('he'), b, a, P.n]]) { h.setAttribute('aria-valuemin', (lo / SR).toFixed(3)); h.setAttribute('aria-valuemax', (hi / SR).toFixed(3)); h.setAttribute('aria-valuenow', (v / SR).toFixed(3)); }
  const t = P.meta.start; $('trim').textContent = `${clockMs(t + a / SR)} to ${clockMs(t + b / SR)}, ${(len / 2 ** (semi / 12)).toFixed(2)} s long`;
  $('semi').textContent = (semi > 0 ? '+' : semi < 0 ? '\u2212' : '') + Math.abs(semi) + ' st'; $('down').disabled = semi <= -24; $('up').disabled = semi >= 24;
  const same = a === s.a && b === s.b && !semi; $('reset').disabled = same; if (same) delete edits[ekey(P, s)]; else edits[ekey(P, s)] = { a, b, semi };
  saveEdits(); $('toggle').textContent = voice ? 'Stop' : 'Play'; kick();
}
function drawWave(P) {
  const [g, W, H] = fit($('wave')), { a, b } = P.e, w = P.w1 - P.w0, xa = (a - P.w0) / w * W, xb = (b - P.w0) / w * W;
  g.fillStyle = GROUND; g.fillRect(xa, 0, xb - xa, H);
  let pk = 1e-4; for (let i = Math.floor(P.w0 / P.bl); i < P.w1 / P.bl; i++) pk = Math.max(pk, P.pk[i] || 0);
  const L = P.buf.getChannelData(0), R = P.buf.getChannelData(1), m = H / 2, px = w / W, step = Math.max(1, Math.floor(px / 60));
  for (let x = 0; x < W; x++) {
    let l = 0, r = 0; for (let i = Math.floor(P.w0 + x * px), z = Math.min(P.n, i + Math.max(1, px)); i < z; i += step) { l = Math.max(l, Math.abs(L[i])); r = Math.max(r, Math.abs(R[i])); }
    const u = Math.max(.6, l / pk * (m - 2)), d = Math.max(.6, r / pk * (m - 2)); g.fillStyle = x >= xa && x <= xb ? PIGMENT[P.open.c] : '#8b9685'; g.fillRect(x, m - u, 1, u + d);
  }
  if (voice) { g.fillStyle = INK; g.fillRect(xa + progress() * (xb - xa) - 1, 0, 2, H); }
}
let lastPlay = 0;
function setTrim(P, which, v, final) {
  const m = .02 * SR; v = Math.round(v); if (which === 'a') P.e.a = clamp(v, 0, P.e.b - m); else P.e.b = clamp(v, P.e.a + m, P.n);
  if (final || performance.now() - lastPlay > 140) { lastPlay = performance.now(); play(P, P.e.a, P.e.b, P.e.semi, P.open); }
  if (final) { const w = P.w1 - P.w0; if (P.e.a - P.w0 < w * .03 || P.w1 - P.e.b < w * .03 || P.e.b - P.e.a < w * .15) frameWave(P); }
  showEdit(P);
}
function semi(P, d) { const s = clamp(P.e.semi + d, -24, 24); if (s === P.e.semi) return; P.e.semi = s; retune(s); showEdit(P); }
function download(P) {
  const e = P.e, t = P.meta.start + e.a / SR, n = v => String(v).padStart(2, '0');
  const name = `whisky-flats_${P.slug}_${n(Math.floor(t / 60))}m${n((t % 60).toFixed(2))}s${e.semi ? `_${e.semi > 0 ? '+' : ''}${e.semi}st` : ''}.wav`;
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([renderEdit(P, e)], { type: 'audio/wav' })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

function placeEvents() {
  const c = $('map'), live = f => e => view && view.items && f(view, e), xy = e => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  c.onpointermove = live((P, e) => { if (e.pointerType !== 'touch') hover(P, hit(P, ...xy(e))); });
  c.onpointerleave = live(P => hover(P, null));
  c.onclick = live((P, e) => { const s = hit(P, ...xy(e)); if (s) { if (s !== P.open) openSample(P, s); } else closeSample(P); });
  const st = $('strip'), at = (P, e) => { const r = st.getBoundingClientRect(), t = (e.clientX - r.left) / r.width * P.n; return P.items.find(s => t >= s.a && t < s.b) || null; };
  st.style.cursor = 'pointer'; st.onpointermove = live((P, e) => { if (e.pointerType !== 'touch') hover(P, at(P, e)); }); st.onpointerleave = live(P => hover(P, null)); st.onclick = live((P, e) => { const s = at(P, e); if (s) openSample(P, s); });
  $('density').value = set.density; $('minlen').max = INDEX.minLens.length - 1; $('minlen').value = set.min;
  $('density').oninput = live(P => { set.density = +$('density').value; recut(P); }); $('minlen').oninput = live(P => { set.min = +$('minlen').value; recut(P); });
  for (const [id, k] of [['hs', 'a'], ['he', 'b']]) {
    const h = $(id); let off = null; const pos = (P, e) => { const r = $('wavebox').getBoundingClientRect(); return P.w0 + (e.clientX - off - r.left) / r.width * (P.w1 - P.w0); };
    h.onpointerdown = live((P, e) => { h.setPointerCapture(e.pointerId); const r = h.getBoundingClientRect(); off = e.clientX - (r.left + r.width / 2); });
    h.onpointermove = live((P, e) => { if (off !== null) setTrim(P, k, clamp(pos(P, e), P.w0, P.w1)); });
    h.onpointerup = h.onpointercancel = live((P, e) => { if (off === null) return; const v = clamp(pos(P, e), P.w0, P.w1); off = null; setTrim(P, k, v, true); });
    h.onkeydown = live((P, e) => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (!d) return; e.preventDefault(); e.stopPropagation(); setTrim(P, k, P.e[k] + d * SR * (e.shiftKey ? .01 : .001), true); });
  }
  $('up').onclick = live(P => semi(P, 1)); $('down').onclick = live(P => semi(P, -1)); $('dl').onclick = live(download); $('close').onclick = live(closeSample);
  $('toggle').onclick = live(P => { voice ? stop() : play(P, P.e.a, P.e.b, P.e.semi, P.open); showEdit(P); });
  $('reset').onclick = live(P => { P.e = { a: P.open.a, b: P.open.b, semi: 0 }; frameWave(P); play(P, P.e.a, P.e.b, 0, P.open); showEdit(P); });
  addEventListener('keydown', live((P, e) => {
    if (e.key === 'Escape') { P.open ? closeSample(P) : hover(P, null); return; }
    if (P.open && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); semi(P, e.key === 'ArrowUp' ? 1 : -1); return; }
    if (e.target !== c) return; const cur = P.open || P.hover, i = P.items.indexOf(cur), d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (d) { e.preventDefault(); const s = P.items[(i + d + P.items.length) % P.items.length]; P.open ? openSample(P, s) : hover(P, s); }
    if (e.key === 'Enter' && P.hover && !P.open) openSample(P, P.hover);
  }));
}

/* ---------- moving between pages ---------- */
let visit = 0;
async function route() {
  const slug = location.hash.replace(/^#\/?/, ''), k = INDEX.places.findIndex(p => p.slug === slug), me = ++visit;
  if (view && view.items) { closeSample(view); view.hover = null; } if (ac) stop();
  $('home').hidden = k >= 0; $('place').hidden = k < 0;
  if (k < 0) { view = 'home'; document.title = 'whisky flats'; home.hover = -1; drawHome(); return; }
  walk.pause(); view = null; const p = INDEX.places[k], a = INDEX.places[k - 1], b = INDEX.places[k + 1], st = $('status');
  document.title = `${p.name}, whisky flats`; $('pname').textContent = p.name; $('ptime').textContent = `${clock(p.start)} to ${clock(p.start + p.dur)}`;
  for (const [el, q, w] of [[$('prev'), a, 'Previous: '], [$('next'), b, 'Next: ']]) { el.hidden = !q; if (q) { el.href = '#/' + q.slug; el.textContent = w + q.name; } }
  fit($('map')); fit($('strip')); $('tip').hidden = true; $('count').textContent = ''; st.className = ''; st.textContent = 'Loading';
  try {
    const P = await loadPlace(slug, t => { if (me === visit) st.textContent = t; }); if (me !== visit) return;
    st.textContent = ''; view = P; P.items = P.prev = P.hover = P.open = null; recut(P);
  } catch (e) { console.error(e); if (me === visit) st.textContent = `This place didn't load (${e.message}). Reload the page to try again.`; }
}
let rz;
new ResizeObserver(() => { clearTimeout(rz); rz = setTimeout(() => {
  if (view === 'home') drawHome();
  else if (view && view.items) { const s = $('stage'), b = s.offsetWidth + 'x' + s.offsetHeight; if (b !== view.box) layout(view, false); drawStrip(view); kick(); }
}, 60); }).observe($('stage'));
addEventListener('resize', () => { if (view === 'home') drawHome(); });
(async () => { INDEX = await (await fetch('data/index.json')).json(); homeEvents(); placeEvents(); addEventListener('hashchange', route); await route(); document.fonts.ready.then(() => view === 'home' && drawHome()); })();

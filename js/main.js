/* Emojiverse (לשעבר כובש) – ממשק, ציור, קלט ולולאת משחק. נכתב מאפס. */
(function () {
  'use strict';
  // המשחק לא צריך שום רכיב חיצוני: מבטלים וידג'ט תגובות שהאחסון מזריק לדף (בלי רשת, בלי מעקב)
  window.__flypodCommentsLoaded = true;
  var $ = function (id) { return document.getElementById(id); };

  // ---------- הגדרות ושיאים ----------
  var DEFAULTS = { name: '', avatar: 0, diff: 'normal', bots: 6, size: 100, fps: 60, dpr: 2, joy: false, ctrl: 'point', v: 6, emoji: '', mini: true, vib: true, sens: 'medium', fx: 'full', smode: 'normal', speed: 'normal', traps: 'off' };
  var S = load('kovesh.settings', DEFAULTS);
  if ((S.v || 0) < 4) { S.ctrl = S.joy ? 'joy' : 'point'; if (S.fps < 60) S.fps = 60; S.v = 4; save('kovesh.settings', S); } // מעבר ל-v4
  if ((S.v || 0) < 6) { S.emoji = ''; S.v = 6; save('kovesh.settings', S); } // v6: דמויות אימוג'י – הבחירה הישנה => אקראי
  var BEST = load('kovesh.best', { pct: 0, kills: 0 });
  function load(k, def) {
    try { var v = JSON.parse(localStorage.getItem(k)); return Object.assign({}, def, v || {}); } catch (e) { return Object.assign({}, def); }
  }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }

  var EXTRA_COLORS = ['#c98a96', '#8e9bb3', '#c2b48a'];   // פסטל נורדי נוסף לבוטים כפולים
  var BOT_NAMES = ['שועל', 'נמר', 'ינשוף', 'דב', 'זאב', 'צבי', 'נשר', 'תנין', 'פנתר', 'דולפין'];
  var TICK_MS = 1000 / 60;        // 60 צעדי לוגיקה בשנייה (קבוע), רק בזמן משחק פעיל
  var RESPAWN_TICKS = 180;        // ~3 שניות
  // זום: אורך אלכסון המסך ביחידות עולם. מתחיל קרוב (≈44 רוחבי שובל) ומתרחק בהדרגה ככל שהשטח גדל.
  var VIEW_DIAG_MIN = 36, VIEW_DIAG_MAX = 52, viewDiag = VIEW_DIAG_MIN;

  // ---------- מצב ----------
  var canvas = $('game'), ctx = canvas.getContext('2d', { alpha: false });
  var mini = $('minimap'), mctx = mini.getContext('2d');
  var g = null, me = null, state = 'menu';
  var mode = 'solo', MPH = null, match = null; // מצב רשת: solo / host / client (ראו js/mp.js)
  var W = 0, H = 0, DPR = 1, unitPx = 20;
  var rafId = 0, lastFrame = 0, acc = 0, lastHud = 0;
  var paths = [], layer = null, layerCtx = null, layerX = 0, layerY = 0, dirtyWorld = null;
  var mm = null, mmCtx = null, mmImg = null, mmData = null, mmDirty = false;
  var rgb = [], trailCss = [], darkCss = [], fillCss = [], lineCss = [];
  var camX = 0, camY = 0, effects = [], avatarURLs = [], lastBoardKey = '', startBest = { pct: 0, kills: 0 }, keysHeld = {};
  var livesStart = 0;        // v9.13 מצב חיים: מספר החיים בהתחלה (0 = רגיל/סיבובים)
  var livesEnd = null;       // { at: צעד סיום, winners:[ids], tie } – אחרי שהוכרע
  var spectId = 0, lastLivesKey = '';
  var pits = new Pits();
  var packs = new Packs();   // v9.5 חבילות הפתעה
  var items = new Items(), itemsOn = false, lastItemsKey = '', itemFx = [], booms = [], shownItem = null;   // v9.21 מצב מלכודת

  // ---------- תפריט ----------
  function seg(id, key, parse) {
    var el = $(id);
    function paint() { [].forEach.call(el.children, function (b) { b.classList.toggle('on', String(S[key]) === b.dataset.v); }); }
    el.addEventListener('click', function (e) { var b = e.target.closest('button'); if (!b) return; S[key] = parse ? parse(b.dataset.v) : b.dataset.v; paint(); save('kovesh.settings', S); });
    paint();
  }
  seg('diffSeg', 'diff'); seg('botsSeg', 'bots', Number); seg('sizeSeg', 'size', Number); seg('fpsSeg', 'fps', Number); seg('dprSeg', 'dpr', Number); seg('sensSeg', 'sens'); seg('ctrlSeg', 'ctrl'); seg('fxSeg', 'fx'); seg('soloModeSeg', 'smode'); seg('speedSeg', 'speed'); seg('trapSeg', 'traps');
  $('nameInput').value = S.name;
  $('miniChk').checked = S.mini; $('vibChk').checked = S.vib;

  /* בוחר אימוג'י: 🎲 אקראי (ברירת מחדל) + רשימה. נשמר ב-localStorage */
  function buildAvatarPick() {
    var el = $('avatarPick'); el.innerHTML = '';
    [''].concat(Emoji.LIST).forEach(function (e) {
      var b = document.createElement('button'); b.type = 'button';
      b.className = 'emo' + (e === (S.emoji || '') ? ' on' : '') + (e ? '' : ' rnd');
      b.textContent = e || '🎲 אקראי'; b.setAttribute('aria-label', e || 'אקראי');
      b.addEventListener('click', function () { S.emoji = e; save('kovesh.settings', S); buildAvatarPick(); });
      el.appendChild(b);
    });
  }
  buildAvatarPick();
  function showBest() {
    var t = 'שיא: ' + BEST.pct.toFixed(1) + '% שטח · ' + BEST.kills + ' הריגות';
    $('best').textContent = t; $('overBest').textContent = t;
  }
  showBest();

  /* v9: רמת אפקטים בפועל – "מופחת" אוטומטית כשמצב חיסכון 30FPS או כשהמערכת מבקשת פחות תנועה */
  var reducedMotion = false; try { reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}
  function fxLevel() { if (S.fx === 'off') return 'off'; if (S.fx === 'reduced' || S.fps === 30 || reducedMotion) return 'reduced'; return 'full'; }
  function buzz(ms) { if (S.vib && navigator.vibrate) try { navigator.vibrate(ms); } catch (e) {} }
  function fxDeath(v, killer, reason, box) {
    FX.level = fxLevel();
    var t = v.trail && v.trail.length ? v.trail : (v.lastTrail || []);
    FX.death({ reason: reason, x: v.x, y: v.y, color: v.color, emoji: v.emoji, outline: lineCss[v.id], trail: t,
      killer: killer ? { x: killer.x, y: killer.y, color: killer.color } : null, cutX: killer && reason === 'trail' ? killer.x : null, cutY: killer && reason === 'trail' ? killer.y : null,
      box: box, byMe: killer === me && v !== me }, performance.now());
    if (killer === me && v !== me) buzz(30);
  }
  function fxCapture(p, cells, taken, victimId, box) {
    FX.level = fxLevel();
    var gp = cells / g.owner.length * 100, tp = taken / g.owner.length * 100, vic = victimId ? g.players[victimId - 1] : null;
    var kd = FX.capture({ x: p.x, y: p.y, cells: cells, taken: taken, takenPct: tp, gainPct: gp, color: lineCss[p.id] || p.color, fill: p.color, victimColor: vic ? vic.color : null, box: box }, performance.now());
    if (kd === 'big' && p === me) buzz(20);
    return kd;
  }

  function show(id) {
    [].forEach.call(document.querySelectorAll('section.screen'), function (el) { el.classList.toggle('hidden', el.id !== id); });
  }
  $('playBtn').onclick = startGame;
  $('settingsBtn').onclick = function () { show('settings'); };
  $('helpBtn').onclick = function () { show('help'); };
  $('helpBack').onclick = function () { show('menu'); };
  $('settingsBack').onclick = function () {
    S.mini = $('miniChk').checked; S.vib = $('vibChk').checked;
    save('kovesh.settings', S); show('menu');
  };
  $('resetBest').onclick = function () { if (confirm('לאפס את השיאים?')) { BEST = { pct: 0, kills: 0 }; save('kovesh.best', BEST); showBest(); } };
  $('nameInput').addEventListener('change', function () { S.name = this.value.trim(); save('kovesh.settings', S); });
  $('resumeBtn').onclick = resume;
  $('quitBtn').onclick = toMenu;
  $('againBtn').onclick = startGame;
  $('menuBtn').onclick = toMenu;
  $('pauseBtn').addEventListener('pointerdown', function (e) { e.stopPropagation(); pause(); });

  // התקנה כאפליקציה
  var installEvt = null;
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); installEvt = e; $('installBtn').classList.remove('hidden'); });
  $('installBtn').onclick = function () { if (installEvt) { installEvt.prompt(); installEvt = null; $('installBtn').classList.add('hidden'); } };

  // ---------- התחלת משחק ----------
  function hexRgb(h) { var n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; }
  function mix(c, d, t) { return [Math.round(c[0] + (d[0] - c[0]) * t), Math.round(c[1] + (d[1] - c[1]) * t), Math.round(c[2] + (d[2] - c[2]) * t)]; }
  var SLATE = [46, 52, 64];
  // הגברת רוויה (HSL) לשובל
  function saturate(c, sm, lm) {
    var r = c[0] / 255, g2 = c[1] / 255, b = c[2] / 255, mx = Math.max(r, g2, b), mn = Math.min(r, g2, b), l = (mx + mn) / 2, h = 0, s = 0, d = mx - mn;
    if (d) { s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
      h = mx === r ? (g2 - b) / d + (g2 < b ? 6 : 0) : mx === g2 ? (b - r) / d + 2 : (r - g2) / d + 4; h /= 6; }
    s = Math.min(1, s * sm); l = l * lm;
    function f(t) { var q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q; t = (t + 1) % 1;
      return t < 1 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; }
    return [Math.round(f(h + 1 / 3) * 255), Math.round(f(h) * 255), Math.round(f(h - 1 / 3) * 255)];
  }
  function css(c, a) { return a == null ? 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')' : 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')'; }

  function startGame() {
    mode = 'solo'; match = null; $('timer').classList.add('hidden');
    livesStart = S.smode === '3' || S.smode === '5' ? Lives.norm(S.smode) : 0;
    itemsOn = Items.norm(S.traps) === 'on';
    S.name = $('nameInput').value.trim(); save('kovesh.settings', S);
    g = new Game({ size: S.size, speed: Game.speedFor(S.speed) });   // v9.18/v9.25: רגיל / אקסטרים (id: fast)
    startBest = { pct: BEST.pct, kills: BEST.kills };
    var myAv = 0, myCol = Avatars.list[myAv].color;   // צבעי השטח – פלטת הפסטל הנורדי
    var myEmo = Emoji.valid(S.emoji) ? S.emoji : Emoji.randomFree([]), usedEmo = [myEmo];
    me = g.addPlayer({ name: S.name || 'אני', avatar: myAv, color: myCol, emoji: myEmo });
    var freeAv = []; for (var i = 0; i < Avatars.list.length; i++) if (i !== myAv) freeAv.push(i);
    shuffle(freeAv);
    var names = BOT_NAMES.slice(); shuffle(names);
    var extra = EXTRA_COLORS.slice();
    for (var b = 0; b < S.bots; b++) {
      var av = freeAv[b % freeAv.length];
      // דמות שחוזרת פעמיים מקבלת צבע אחר
      var col = b < freeAv.length ? Avatars.list[av].color : extra.shift();
      var be = Emoji.randomFree(usedEmo); usedEmo.push(be);
      g.addPlayer({ name: names[b], isBot: true, avatar: av, color: col, emoji: be });
    }
    styleAll();
    if (livesStart) Lives.init(g.players, livesStart);
    g.spawn(me, { x: g.W / 2, y: g.W / 2 });
    for (var k = 1; k < g.players.length; k++) g.spawn(g.players[k]);
    beginPlay();
  }
  function styleAll() {
    rgb = [[0, 0, 0]]; trailCss = ['']; darkCss = ['']; fillCss = ['']; lineCss = [''];
    avatarURLs = [null];
    g.players.forEach(stylePlayer);
  }
  function stylePlayer(p) {
    var c = hexRgb(p.color);
    rgb[p.id] = c; fillCss[p.id] = p.color;
    trailCss[p.id] = css(saturate(c, 1.45, 0.9), 0.9);                 // אותו גוון, רווי יותר
    darkCss[p.id] = css(mix(c, SLATE, 0.3), 0.55);                     // צל רך
    lineCss[p.id] = css(mix(c, SLATE, p === me ? 0.45 : 0.25));        // קו מתאר כהה יותר באותו גוון
    avatarURLs[p.id] = Emoji.dataURL(p.emoji, 64, p.color, lineCss[p.id]);
    p.blinkAt = performance.now() + 1000 + Math.random() * 3000;
  }
  function beginPlay() {
    paths = [];
    setupMinimap();
    effects = []; FX.clear(); camX = me.x; camY = me.y; layer = null;
    packs.reset(); pits.reset(); g.pitSystem = pits;
    packs.setReveal(Packs.revealForSpeed(match ? match.speed : S.speed));
    if (livesStart) packs.setLives(livesStart);
    packs.setItems(itemsOn);
    items.reset(); g.itemSystem = itemsOn && mode !== 'client' ? items : null; lastItemsKey = ''; itemFx = []; booms = []; updateItemBtn(true);
    livesEnd = null; spectId = 0; lastLivesKey = '';
    $('hud').classList.toggle('lives', !!livesStart);
    updateLivesHud();
    clearPackVisual();
    $('hudAvatar').src = avatarURLs[me.id];
    $('feed').innerHTML = ''; lastBoardKey = '';
    $('minimap').classList.toggle('hidden', !S.mini);
    var pfx = $('packFx'); if (pfx) pfx.classList.add('hidden');
    resize();
    show(null); $('hud').classList.remove('hidden');
    joySetup(); keysHeld = {};
    state = 'play'; acc = 0; lastFrame = 0;
    // סולו/מארח: זורעים חבילה-שתיים בהתחלה
    if (mode !== 'client') {
      var n0 = Math.min(Packs.maxFor(g.W), 2);
      for (var i = 0; i < n0; i++) packs.spawnOne(g);
      if (itemsOn) { packs.seedTrapLoots(g); packs.seedBombLoots(g); }   // v9.23/v9.27: מלכודות ופצצות איסוף בנוסף לקופסאות
      packs.events.length = 0;
      pits.seed(g, packs);
    }
    updateHud(true);
    if (g.SPEED > Game.BASE_SPEED) feed('🚀 מצב אקסטרים – כולם זזים מהר יותר');
    if (itemsOn) feed('🪤 מצב מלכודת – 🎁 יכולה להכיל מלכודת או פצצה');
    startLoop();
  }
  /* משחק רשת. cfg: { mode:'host'|'client', size, roster:[{name,avatar,color,isBot}], myId, diff, roundMs }
     במארח: סימולציה מלאה. בלקוח: משחק "מראה" שמתעדכן מתמונות המצב (בלי step). */
  function startMatch(cfg) {
    livesStart = cfg.lives ? Lives.norm(cfg.lives) : 0;
    itemsOn = Items.norm(cfg.traps) === 'on';
    mode = cfg.mode; match = { diff: cfg.diff || 'easy', roundMs: cfg.roundMs, endTick: 0, msLeft: cfg.roundMs, lives: livesStart, speed: Game.normSpeed(cfg.speed), traps: itemsOn ? 'on' : 'off' };
    g = new Game({ size: cfg.size, speed: Game.speedFor(cfg.speed) });   // v9.18: המארח קובע; הלקוח מקבל ב-start
    cfg.roster.forEach(function (r) { g.addPlayer(r); });
    me = g.players[cfg.myId - 1];
    styleAll();
    if (livesStart) Lives.init(g.players, livesStart);
    if (mode === 'host') {
      var n = g.players.length;
      for (var k = 0; k < n; k++) { var a = k / n * Math.PI * 2; g.spawn(g.players[k], g.findSpawn() || { x: g.W / 2 + Math.cos(a) * g.W * 0.3, y: g.W / 2 + Math.sin(a) * g.W * 0.3 }); }
      // מצב חיים: אין שעון – רק תקרת בטיחות שקטה של 15 דקות
      match.endTick = g.tickNo + (livesStart ? Lives.SAFETY_TICKS : Math.round(cfg.roundMs / TICK_MS));
    }
    $('timer').classList.toggle('hidden', !!livesStart);
    beginPlay();
    return g;
  }
  /* הצטרפות באמצע סיבוב (מארח) או עדכון רשימה (לקוח) */
  function addMatchPlayer(r, spawn) {
    var p = g.addPlayer(r); stylePlayer(p);
    if (livesStart) Lives.initPlayer(p, livesStart);   // מצטרף באמצע: מספר החיים ההתחלתי
    if (spawn) g.spawn(p);
    return p;
  }
  function endRound() {
    if (mode === 'solo') return;
    state = 'results'; stopLoop(); touchId = null; $('joyBase').classList.add('hidden');
  }
  function shuffle(a) { for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; }

  // מפה קטנה: תמונה ברזולוציית הרשת, מתעדכנת רק בתאים שהשתנו
  function setupMinimap() {
    var G = g.G;
    mm = document.createElement('canvas'); mm.width = mm.height = G; mmCtx = mm.getContext('2d');
    mmImg = mmCtx.createImageData(G, G); mmData = mmImg.data;
    for (var i = 0, n = G * G; i < n; i++) mmPaint(i);
    mmCtx.putImageData(mmImg, 0, 0);
    g.dirtyCells.length = 0;
  }
  function mmPaint(i) {
    var o = i * 4, w = g.owner[i];
    if (w) { var c = rgb[w]; mmData[o] = c[0]; mmData[o + 1] = c[1]; mmData[o + 2] = c[2]; mmData[o + 3] = 255; }
    else mmData[o + 3] = 0;
  }

  // עדכון צורות השטח – רק לשחקנים שהשטח שלהם השתנה
  function flushTerrain() {
    var changed = false;
    for (var id = 1; id <= g.players.length; id++) {
      if (!g.dirtyOwners[id]) continue;
      g.dirtyOwners[id] = 0; changed = true;
      paths[id] = g.counts[id] > 0 ? Terrain.build(g.owner, g.G, g.CELL, id) : null;
    }
    if (g.dirtyCells.length) {
      for (var k = 0; k < g.dirtyCells.length; k++) mmPaint(g.dirtyCells[k]);
      g.dirtyCells.length = 0; mmDirty = true;
    }
    if (changed && g.dirtyBox) {
      var b = g.dirtyBox, C = g.CELL;
      // אזור מלוכלך ביחידות עולם (עם שוליים להחלקה, צל וקו מתאר)
      var r = [b[0] * C - 2, b[1] * C - 2, (b[2] + 1) * C + 2, (b[3] + 1) * C + 2];
      dirtyWorld = dirtyWorld ? [Math.min(dirtyWorld[0], r[0]), Math.min(dirtyWorld[1], r[1]), Math.max(dirtyWorld[2], r[2]), Math.max(dirtyWorld[3], r[3])] : r;
    }
    g.dirtyBox = null;
  }

  // ---------- לולאה ----------
  function startLoop() { if (!rafId) { lastFrame = 0; rafId = requestAnimationFrame(frame); } }
  function stopLoop() { if (rafId) cancelAnimationFrame(rafId); rafId = 0; }
  function frame(now) {
    rafId = 0;
    if (state !== 'play' && state !== 'dying') return;      // אין עבודה ברקע בתפריטים
    rafId = requestAnimationFrame(frame);
    var interval = 1000 / S.fps;
    if (lastFrame && now - lastFrame < interval - 2) return;  // מגבלת פריימים
    var dt = lastFrame ? Math.min(250, now - lastFrame) : 0;
    lastFrame = now;
    updateItemBtn(false);
    if (mode === 'client') {   // לקוח: אין סימולציה – מיקומים מאינטרפולציה של תמונות המצב
      clientKeys();
      if (MPH) MPH.clientFrame(now);
      flushTerrain(); updateZoom(dt); render(0, now);
      if (now - lastHud > 400) { lastHud = now; updateHud(false); }
      return;
    }
    acc += dt;
    var ticks = 0;
    while (acc >= TICK_MS && ticks < 6 && (state === 'play' || state === 'dying')) { tick(); acc -= TICK_MS; ticks++; }
    if (ticks) flushTerrain();
    if (!g) return;
    updateZoom(dt);
    render(Math.min(1, acc / TICK_MS), now);
    if (now - lastHud > 400) { lastHud = now; updateHud(false); }
  }

  function clientKeys() {
    if (!me || !me.alive) return;
    var vx = (keysHeld.ArrowRight ? 1 : 0) - (keysHeld.ArrowLeft ? 1 : 0), vy = (keysHeld.ArrowDown ? 1 : 0) - (keysHeld.ArrowUp ? 1 : 0);
    if (vx || vy) steer(Math.atan2(vy, vx));
    var t = (keysHeld.KeyD ? 1 : 0) - (keysHeld.KeyA ? 1 : 0);
    if (t) steer(me.h + t * 0.6);
  }
  function tick() {
    var ps = g.players;
    // מקלדת
    if (me.alive) {
      var vx = (keysHeld.ArrowRight ? 1 : 0) - (keysHeld.ArrowLeft ? 1 : 0), vy = (keysHeld.ArrowDown ? 1 : 0) - (keysHeld.ArrowUp ? 1 : 0);
      if (vx || vy) me.target = Math.atan2(vy, vx);
      me.turnInput = (keysHeld.KeyD ? 1 : 0) - (keysHeld.KeyA ? 1 : 0);
    }
    for (var k = 0; k < ps.length; k++) if (ps[k].alive && ps[k].isBot && (g.tickNo + ps[k].id) % g.AI_EVERY === 0) AI.think(g, ps[k], match ? match.diff : S.diff);
    g.step();
    if (itemsOn && items.events.length) { var iev = items.events.splice(0); for (var ie = 0; ie < iev.length; ie++) handleItemEvent(iev[ie]); }
    for (var e = 0; e < g.events.length; e++) handleEvent(g.events[e]);
    g.events.length = 0;
    if (!g) return;
    // v9.20 שליט היקום: מי שכבש את כל המפה – המשחק/הסיבוב נגמר מיד (סולו/מארח; הלקוח מקבל תוצאות)
    if (mode !== 'client' && state === 'play' && !g.rulerId) { var R = g.ruler(); if (R) { declareRuler(R); if (state !== 'play' && state !== 'dying') return; } }
    // v9.5: חבילות הפתעה (מארח/סולו)
    if (mode !== 'client') {
      var pev = packs.tick(g);
      for (var pi = 0; pi < pev.length; pi++) handlePackEvent(pev[pi]);
    }
    for (k = 0; k < ps.length; k++) {
      var p = ps[k];
      // מצב חיים: חוזרים רק אם נשארו חיים (וגם האדם בסולו); מצב רגיל – בדיוק כמו קודם
      if (!g.rulerId && !p.alive && !p.gone && (p.isBot || mode === 'host' || (livesStart && mode === 'solo')))
        Lives.respawnStep(g, p, !!livesStart, RESPAWN_TICKS, performance.now());
    }
    if (livesStart && state === 'play') checkLivesEnd();
    if (mode === 'host' && itemsOn && MPH && MPH.onItems) {   // v9.21: מצב פריטים לאורחים – רק כשמשהו השתנה
      var ns = items.netState(g);
      if (ns.key !== lastItemsKey || itemFx.length) { lastItemsKey = ns.key; if (itemFx.length) ns.msg.fx = itemFx; itemFx = []; MPH.onItems(ns.msg); }
    }
    if (mode === 'host') {
      match.msLeft = Math.max(0, (match.endTick - g.tickNo) * TICK_MS);
      if (MPH) MPH.onTick();
      if (g && state === 'play' && MPH) {
        if (livesEnd && g.tickNo >= livesEnd.at) MPH.roundOver();
        else if (g.tickNo >= match.endTick) {
          if (livesStart && !livesEnd) livesEnd = { at: g.tickNo, winners: Lives.safetyWinners(g.players, function (q) { return Awards.roundPeak(q.bestPct, g.pct(q)); }).map(function (q) { return q.id; }), safety: true };
          MPH.roundOver();
        }
      }
    }
  }

  function handleEvent(ev) {
    if (ev.type === 'capture') {
      if (ev.cells > 0) fxCapture(ev.player, ev.cells, ev.taken || 0, ev.victim, ev.box);
      if (mode === 'host' && MPH) MPH.onEvent(ev);
      return;
    }
    if (ev.type === 'death') {
      var v = ev.victim;
      if (livesStart && mode !== 'client') { if (ev.reason === 'left') v.lives = 0; else Lives.onDeath(v, g.tickNo); pushLives(); }
      fxDeath(v, ev.killer, ev.reason, ev.box);
      if (mode === 'host' && MPH) MPH.onEvent(ev);
      if (v === me && mode === 'solo' && Lives.soloGameOver(me, !!livesStart)) { gameOver(ev); return; }
      if (v === me) { myDeath(ev); return; }
      if (livesStart && v.lives <= 0 && ev.reason !== 'left') { feed(nm(v) + ' הודח/ה 💀'); return; }
      if (ev.reason === 'pit') { feed(nm(v) + ' נפל/ה לבור מלכודת 🌋'); return; }
      if (ev.reason === 'bomb') { feed(bombText(v, ev.killer)); return; }
      if (ev.reason === 'trap') { feed(trapText(v, ev.killer)); return; }
      if (ev.reason === 'left') { feed(nm(v) + ' עזב/ה את המשחק'); return; }
      if (ev.reason === 'enclosed') { feed(nm(v) + ' נכלא/ה בשטח של ' + (ev.killer === me ? 'אותך' : nm(ev.killer)) + (ev.killer === me ? '! ⚔️' : '')); return; }
      if (ev.killer === me) feed('הבסת את ' + nm(v) + '! ⚔️');
      else if (ev.killer) feed(nm(ev.killer) + ' הביס את ' + nm(v));
    }
  }
  function myDeath(ev) {
    buzz(150);
    var reasons = { wall: 'קצה המפה', self: 'השובל שלך', head: 'ראש בראש', trail: 'חצו לך את השובל', territory: 'השטח נכבש', enclosed: 'נכלאת בשטח', pit: 'נפלת לבור מלכודת 🌋', bomb: 'פצצה 💣', trap: 'מלכודת 🪤' };
    var why = (reasons[ev.reason] || '') + (ev.killer ? ' – ' + nm(ev.killer) : '');
    me.diedAt = performance.now();
    if (livesStart && (me.lives || 0) <= 0) { feed('הודחת! (' + why + ') · צופים עד הסוף'); updateLivesHud(); return; }
    feed('נפסלת (' + why + ') · חוזרים בעוד 3 שניות');
    updateLivesHud();
  }

  /* ---------- v9.13 מצב חיים ---------- */
  function checkLivesEnd() {
    if (livesEnd || mode === 'client') return;
    var r = Lives.matchOver(g.players);
    if (!r.over) return;
    livesEnd = { at: g.tickNo + Lives.END_DELAY, winners: r.winners.map(function (p) { return p.id; }), tie: r.tie };
    if (mode === 'solo') {
      if (livesEnd.winners.indexOf(me.id) >= 0) soloWin();
    }
  }
  function pushLives() { if (mode === 'host' && MPH && MPH.onLives) MPH.onLives(); lastLivesKey = ''; }
  /* לקוח: מספרי החיים מהמארח */
  function applyLives(n, list) {
    if (!g) return;
    if (n && !livesStart) livesStart = Lives.norm(n);
    for (var i = 0; i < g.players.length && i < (list || []).length; i++) g.players[i].lives = +list[i] || 0;
    lastLivesKey = '';
    updateLivesHud();
  }
  function spectTarget() {
    var t = spectId ? g.players[spectId - 1] : null;
    if (t && t.alive) return t;
    t = null;
    for (var k = 0; k < g.players.length; k++) { var q = g.players[k]; if (q.alive && q !== me && (!t || g.counts[q.id] > g.counts[t.id])) t = q; }
    spectId = t ? t.id : 0;
    return t;
  }
  function updateLivesHud() {
    var ml = $('myLives'), lm = $('lifeMsg');
    if (!livesStart || !g || !me) { if (ml) ml.classList.add('hidden'); if (lm) lm.classList.add('hidden'); return; }
    var n = me.lives || 0;
    ml.classList.remove('hidden'); ml.textContent = Lives.hearts(n, livesStart);
    var txt = '';
    if (!me.alive && state === 'play') {
      if (n <= 0) txt = 'הודחת · צופים במשחק 👀';
      else { var left = Math.max(1, Math.ceil(3 - (performance.now() - (me.diedAt || 0)) / 1000)); txt = 'חוזר בעוד ' + left + '… ' + Lives.hearts(n, livesStart); }
    }
    lm.textContent = txt; lm.classList.toggle('hidden', !txt);
  }
  function nm(p) { return (p.emoji ? p.emoji + ' ' : '') + p.name; }
  function feed(msg) {
    var el = document.createElement('div'); el.textContent = msg;
    var f = $('feed'); f.insertBefore(el, f.firstChild);
    while (f.children.length > 3) f.removeChild(f.lastChild);
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 2500);
  }

  /* v9.5: חבילות הפתעה – טוסט, ספירה לאחור, אפקטים חזותיים מקומיים */
  function handlePackEvent(ev) {
    if (mode === 'host' && MPH && MPH.onPack) MPH.onPack(ev);
    if (ev.type === 'pick') {
      var fx = Packs.effect(ev.effectId), who = g.players[ev.playerId - 1];
      if (ev.effectId === 'life') { lifePicked(who); pushLives(); return; }
      if (Packs.isItem(ev.effectId)) { itemPicked(who, fx); return; }
      if (who === me && fx) showPackPickup(fx);
    } else if (ev.type === 'end' && +ev.playerId === me.id) {
      clearPackVisual();
      var pfx = $('packFx'); if (pfx) pfx.classList.add('hidden');
    }
  }
  function lifePicked(who) {
    if (!who) return;
    feed(who === me ? 'קיבלת חיים נוספים ❤️' : nm(who) + ' קיבל/ה חיים נוספים ❤️');
    if (who === me) { buzz(25); var ml = $('myLives'); if (ml) { ml.classList.remove('pop'); void ml.offsetWidth; ml.classList.add('pop'); } }
    lastLivesKey = ''; updateLivesHud();
  }
  function showPackPickup(fx) {
    feed(fx.emoji + ' ' + fx.name);
    applyPackVisual(fx);
    var el = $('packFx'); if (!el) return;
    el.classList.remove('hidden');
    $('packFxIcon').textContent = fx.emoji;
    $('packFxName').textContent = fx.name;
    updatePackHud();
  }
  function applyPackVisual(fx) {
    clearPackVisual();
    if (!fx) return;
    if (fx.visual === 'invert') canvas.style.filter = 'invert(1) hue-rotate(180deg)';
    // wide מטופל ב-updateZoom
  }
  function clearPackVisual() {
    canvas.style.filter = '';
  }
  function updatePackHud() {
    var a = packs.activeOf(me && me.id);
    var el = $('packFx');
    if (!el) return;
    if (!a) { el.classList.add('hidden'); clearPackVisual(); return; }
    var fx = Packs.effect(a.effectId);
    var sec = Math.ceil(packs.remaining(me.id, g.tickNo, g.DT));
    $('packFxIcon').textContent = fx ? fx.emoji : '🎁';
    $('packFxName').textContent = fx ? fx.name : '';
    $('packFxSec').textContent = sec + ' שנ\'';
    el.classList.remove('hidden');
  }
  function onPackNet(ev) {
    // אירועי רשת מהמארח (לקוח)
    if (ev.a === 'spawn') packs.clientSpawn(ev.id, ev.x, ev.y, ev.k, ev.e);
    else if (ev.a === 'pick' && ev.e === 'life') { packs.clientPick(g, ev.id, ev.pid, ev.e); lifePicked(g.players[ev.pid - 1]); }
    else if (ev.a === 'pick' && Packs.isItem(ev.e)) { var ifx = packs.clientPick(g, ev.id, ev.pid, ev.e); itemPicked(g.players[ev.pid - 1], ifx); }
    else if (ev.a === 'pick') {
      var fx = packs.clientPick(g, ev.id, ev.pid, ev.e);
      if (ev.pid === me.id && fx) showPackPickup(fx);
    } else if (ev.a === 'end') {
      packs.clientEnd(g, ev.pid);
      if (ev.pid === me.id) { clearPackVisual(); var pfx = $('packFx'); if (pfx) pfx.classList.add('hidden'); }
    } else if (ev.a === 'sync') packs.applySync(ev.list || []);
  }

  /* ---------- v9.21 מצב מלכודת: פריטים ---------- */
  function itemPicked(who, fx) {
    if (!who || !fx) return;
    if (who === me) { feed('קיבלת ' + fx.emoji + ' ' + fx.name + ' · לחצו על הכפתור כדי להטיל'); buzz(25); updateItemBtn(true); }
  }
  function bombText(v, killer) {
    if (killer && killer !== v) return killer === me ? '💣 פוצצת את ' + nm(v) + '! ⚔️' : '💣 ' + nm(killer) + ' פוצץ/ה את ' + nm(v);
    return v === me ? '💣 עפת מהפצצה של עצמך' : '💣 ' + nm(v) + ' עף/ה מהפצצה של עצמו/ה';
  }
  function trapText(v, killer) {
    if (killer && killer !== v) return killer === me ? '🪤 ' + nm(v) + ' עלה/תה על המלכודת שלך! ⚔️' : '🪤 ' + nm(v) + ' עלה/תה על מלכודת של ' + nm(killer);
    return v === me ? '🪤 עלית על המלכודת של עצמך' : '🪤 ' + nm(v) + ' עלה/תה על המלכודת של עצמו/ה';
  }
  function useItem(kind) {
    if (state !== 'play' || !g || !me || !me.alive) return;   // מותר להטיל גם כשקפואים
    Items.adopt(me);
    var k = kind === 'bomb' || kind === 'trap' ? kind : (me.traps ? 'trap' : me.bomb ? 'bomb' : null);
    if (k === 'trap' && !me.traps) return;
    if (k === 'bomb' && !me.bomb) return;
    if (!k) return;
    if (mode === 'client') {
      if (MPH && MPH.onUse) MPH.onUse(k);
      if (k === 'trap') me.traps--;
      else me.bomb--;
      Items.sync(me);
      updateItemBtn(true); return;   // המארח מחליט ומשדר
    }
    useItemFor(me.id, k);
  }
  function useItemFor(pid, kind) {
    if (!itemsOn || mode === 'client' || !g) return null;
    var p = g.players[pid - 1], it = items.drop(g, p, kind);
    if (it && p === me) updateItemBtn(true);
    return it;
  }
  function handleItemEvent(ev) {
    if (ev.type === 'boom') {
      addBoom(ev.x, ev.y);
      if (mode === 'host') itemFx.push({ a: 'boom', x: Math.round(ev.x * 100) / 100, y: Math.round(ev.y * 100) / 100, o: ev.ownerId });
      var o = g.players[ev.ownerId - 1];
      if (o === me && !ev.victims.length && ev.cells) feed('💣 הפצצה מחקה שטח של יריבים');
    } else if (ev.type === 'drop' && ev.playerId === me.id) buzz(15);
  }
  function addBoom(x, y) { if (fxLevel() !== 'off') booms.push({ x: x, y: y, t0: performance.now() }); }
  /* לקוח: מצב הפריטים מהמארח */
  function onItemsNet(m) {
    if (!g || mode !== 'client') return;
    items.applyNet(g, m, performance.now(), TICK_MS);
    (m.fx || []).forEach(function (f) {
      if (f.a === 'boom') addBoom(f.x, f.y);

    });
    updateItemBtn(true);
  }
  function isFrozen(p) { return mode === 'client' ? !!(p.frozenMs && performance.now() < p.frozenMs) : Items.frozen(p, g.tickNo); }
  var itemBtn = $('itemBtn'), bombBtn = $('bombBtn');
  function updateItemBtn(force) {
    var play = state === 'play' && g && me && me.alive && itemsOn;
    if (play) Items.adopt(me);
    var n = play ? Items.traps(me) : 0, nb = play ? Items.bombs(me) : 0;
    var key = (n ? 't' + n : '') + (nb ? 'b' + nb : '');
    if (key === shownItem && !force) return;
    shownItem = key;
    var badge = $('itemN'), icon = $('itemIcon'), bBadge = $('bombN');
    if (itemBtn) {
      if (!n) { itemBtn.classList.add('hidden'); if (badge) badge.classList.add('hidden'); }
      else {
        if (icon) icon.textContent = '🪤';
        itemBtn.setAttribute('aria-label', 'הטל מלכודת' + (n > 1 ? ' ×' + n : ''));
        itemBtn.classList.remove('hidden');
        if (badge) {
          if (n > 1) { badge.textContent = String(n); badge.classList.remove('hidden'); }
          else badge.classList.add('hidden');
        }
      }
    }
    if (bombBtn) {
      if (!nb) { bombBtn.classList.add('hidden'); if (bBadge) bBadge.classList.add('hidden'); }
      else {
        bombBtn.setAttribute('aria-label', 'הטל פצצה' + (nb > 1 ? ' ×' + nb : ''));
        bombBtn.classList.remove('hidden');
        if (bBadge) {
          if (nb > 1) { bBadge.textContent = String(nb); bBadge.classList.remove('hidden'); }
          else bBadge.classList.add('hidden');
        }
      }
    }
  }
  if (itemBtn) itemBtn.addEventListener('pointerdown', function (e) { e.preventDefault(); e.stopPropagation(); useItem('trap'); });
  if (bombBtn) bombBtn.addEventListener('pointerdown', function (e) { e.preventDefault(); e.stopPropagation(); useItem('bomb'); });
  /* ציור: מלכודת שהונחה (⚠️ + טבעת אדומה רכה), 💣 עם ספירה ועיגול טווח, פיצוץ – טבעת רכה מתרחבת בלי הבהוב */
  var EMOJI_FONT = '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
  function drawItems(over, cw, ch, vx0, vy0, vw, vh) {
    var lvl = fxLevel(), list = items.list, k, nowMs = performance.now();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (k = 0; k < list.length; k++) {
      var it = list[k], mine = me && it.o === me.id, pad = Items.BLAST_R + 1;
      var wx = camX + g.wd(it.x - camX), wy = camY + g.wd(it.y - camY);
      var xo = images(wx - pad, wx + pad, vx0, vx0 + vw), yo = images(wy - pad, wy + pad, vy0, vy0 + vh);
      for (var a = 0; a < yo.length; a++) for (var b = 0; b < xo.length; b++) {
        var sx = (wx + xo[b] - vx0) * unitPx, sy = (wy + yo[a] - vy0) * unitPx;
        if (it.k === 'trap') {
          if (over) continue;
          // v9.24: מלכודת שהונחה – בסיס וטבעת אדומים רכים עם ⚠️, בלי הבהוב (מופחת: סטטי)
          var pulse = fxLevel() === 'full' ? 0.5 + 0.5 * Math.sin(nowMs / 420) : 0.65;
          var rr = Items.TRAP_R * unitPx;
          var al = 0.22 + 0.14 * pulse;
          var gr = ctx.createRadialGradient(sx, sy, 0, sx, sy, rr * 1.15);
          gr.addColorStop(0, 'rgba(191,97,106,' + al.toFixed(3) + ')');
          gr.addColorStop(0.7, 'rgba(191,97,106,' + (al * 0.55).toFixed(3) + ')');
          gr.addColorStop(1, 'rgba(191,97,106,0)');
          ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(sx, sy, rr * 1.15, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = 'rgba(191,97,106,' + (0.5 + 0.28 * pulse).toFixed(3) + ')';
          ctx.lineWidth = Math.max(2, unitPx * (0.12 + 0.05 * pulse));
          ctx.beginPath(); ctx.arc(sx, sy, rr, 0, Math.PI * 2); ctx.stroke();
          ctx.fillStyle = '#000'; ctx.font = Math.round(unitPx * 1.8) + 'px ' + EMOJI_FONT; ctx.fillText('⚠️', sx, sy);
        } else {
          var left = Items.left(it, g.tickNo, nowMs, g.DT), R = Items.BLAST_R * unitPx;
          if (!over) {   // אזור הסכנה מתחת לדמויות: מילוי עדין שמתחזק בהדרגה ככל שהפתיל מתקצר (בלי הבהוב)
            var f = 1 - Math.min(1, left / (Items.FUSE_TICKS * g.DT));
            ctx.fillStyle = 'rgba(214,96,77,' + (0.07 + 0.13 * f).toFixed(3) + ')';
            ctx.beginPath(); ctx.arc(sx, sy, R, 0, Math.PI * 2); ctx.fill();
            ctx.strokeStyle = 'rgba(191,97,106,.7)'; ctx.lineWidth = Math.max(1.5, unitPx * 0.08);
            ctx.setLineDash([unitPx * 0.4, unitPx * 0.3]); ctx.stroke(); ctx.setLineDash([]);
            continue;
          }
          ctx.fillStyle = '#000'; ctx.font = Math.round(unitPx * 1.5) + 'px ' + EMOJI_FONT; ctx.fillText('💣', sx, sy);
          var n = Math.max(1, Math.ceil(left));
          var fp = Math.round(Math.max(14 * DPR, unitPx * 0.95));
          ctx.font = '800 ' + fp + 'px system-ui,sans-serif';
          ctx.lineWidth = Math.max(3, fp * 0.22); ctx.strokeStyle = 'rgba(255,255,255,.92)'; ctx.strokeText(String(n), sx, sy - unitPx * 1.35);
          ctx.fillStyle = '#bf616a'; ctx.fillText(String(n), sx, sy - unitPx * 1.35);
        }
      }
    }
    if (!over) return;
    // פיצוצים: טבעת רכה + הילה כתומה שדועכת (0.7 שנ'; מופחת – טבעת אחת קצרה)
    var DUR = lvl === 'full' ? 700 : 450;
    for (k = booms.length - 1; k >= 0; k--) {
      var bm = booms[k], t = (nowMs - bm.t0) / DUR;
      if (t >= 1 || t < 0) { booms.splice(k, 1); continue; }
      var e = 1 - (1 - t) * (1 - t), bx = (camX + g.wd(bm.x - camX) - vx0) * unitPx, by = (camY + g.wd(bm.y - camY) - vy0) * unitPx;
      var rr = Items.BLAST_R * unitPx * (0.35 + 0.75 * e), al = (1 - t) * 0.55;
      if (lvl === 'full') {
        var gr = ctx.createRadialGradient(bx, by, 0, bx, by, rr);
        gr.addColorStop(0, 'rgba(255,214,140,' + al.toFixed(3) + ')'); gr.addColorStop(0.7, 'rgba(235,150,100,' + (al * 0.6).toFixed(3) + ')'); gr.addColorStop(1, 'rgba(235,150,100,0)');
        ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(bx, by, rr, 0, Math.PI * 2); ctx.fill();
      }
      ctx.strokeStyle = 'rgba(208,135,112,' + al.toFixed(3) + ')'; ctx.lineWidth = Math.max(2, unitPx * 0.18);
      ctx.beginPath(); ctx.arc(bx, by, rr, 0, Math.PI * 2); ctx.stroke();
    }
  }
  function drawFrozenMark(hx, hy, size) {
    ctx.save(); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#000'; ctx.font = Math.round(size * 0.45) + 'px ' + EMOJI_FONT;
    ctx.fillText('🪤', hx + size * 0.42, hy + size * 0.38);
    ctx.restore();
  }

  // ---------- ציור ----------
  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, S.dpr || 2);
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    updateZoom(0);
    if (drag) drag.setCenter(W / 2, H / 2);
    Avatars.clear(); Emoji.clear();
    layer = null;
    if (state === 'paused' || state === 'over') render(1, performance.now());
  }
  window.addEventListener('resize', function () { if (g) resize(); });

  /* זום רך: היעד תלוי באחוז השטח (מדרגות של 5%), התקרבות/התרחקות בקבוע זמן ~0.4 שנ' */
  function updateZoom(dtMs) {
    var pct = me && g ? g.pct(me) : 0, f = Math.min(1, Math.floor(pct / 5) * 5 / 40);
    var target = VIEW_DIAG_MIN + (VIEW_DIAG_MAX - VIEW_DIAG_MIN) * f;
    // v9.5: שדה ראייה רחב – זום החוצה זמני לאוסף בלבד
    var a = me && packs.activeOf(me.id), fx = a && Packs.effect(a.effectId);
    if (fx && fx.visual === 'wide') target += 18;
    viewDiag = dtMs ? viewDiag + (target - viewDiag) * Math.min(1, dtMs / 400) : target;
    var px = Math.max(12, Math.hypot(W, H) / viewDiag) * DPR;
    if (Math.abs(px - unitPx) > 0.03 * unitPx || (!dtMs && px !== unitPx)) { unitPx = px; layer = null; } // מדרגות של 3% – פחות ציורים מחדש של השכבה
  }
  function lerp(a, b, t) { return a + (b - a) * t; }

  /* שכבת רקע+שטח בגודל המסך + שוליים. מצוירת מחדש רק כשהמצלמה יוצאת מהשוליים
     או כשהשטח משתנה (ואז רק באזור שהשתנה). */
  function renderLayer(x0, y0, x1, y1) {
    var c = layerCtx, N = g.W;
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    if (x0 != null) {
      var sx = (x0 - layerX) * unitPx, sy = (y0 - layerY) * unitPx;
      c.beginPath(); c.rect(Math.floor(sx), Math.floor(sy), Math.ceil((x1 - x0) * unitPx) + 2, Math.ceil((y1 - y0) * unitPx) + 2); c.clip();
    }
    // טורוס: אין "מחוץ למפה" ואין גבול – רקע אחיד ורשת רציפה (4 מחלק את כל גדלי המפה)
    c.fillStyle = '#f4f6fa'; c.fillRect(0, 0, layer.width, layer.height);
    c.setTransform(unitPx, 0, 0, unitPx, -layerX * unitPx, -layerY * unitPx);
    var LW = layer.width / unitPx, LH = layer.height / unitPx;
    var gx0 = Math.floor(layerX / 4) * 4, gy0 = Math.floor(layerY / 4) * 4, gx1 = layerX + LW, gy1 = layerY + LH;
    c.strokeStyle = '#e3e8f0'; c.lineWidth = 0.08; c.beginPath();
    for (var x = gx0; x <= gx1; x += 4) { c.moveTo(x, layerY); c.lineTo(x, gy1); }
    for (var y = gy0; y <= gy1; y += 4) { c.moveTo(layerX, y); c.lineTo(gx1, y); }
    c.stroke();
    // עותקי המפה (היסטים של W) שנוגעים בשכבה; הצורות עצמן עשויות לבלוט עד ~W מחוץ ל-[0,W)
    var k0x = Math.floor(layerX / N) - 1, k1x = Math.floor((layerX + LW) / N) + 1;
    var k0y = Math.floor(layerY / N) - 1, k1y = Math.floor((layerY + LH) / N) + 1;
    var id, kx, ky;
    c.lineJoin = 'round';
    for (ky = k0y; ky <= k1y; ky++) for (kx = k0x; kx <= k1x; kx++) {
      c.save(); c.translate(kx * N, ky * N);
      // צל רך מתחת לכל שטח
      c.translate(0, 0.28);
      for (id = 1; id < paths.length; id++) if (paths[id]) {
        c.save();
        // Clip in unshifted tile coordinates; shadow itself remains offset by 0.28.
        if (paths[id].clip) { c.beginPath(); c.rect(0, -0.28, N, N); c.clip(); }
        c.fillStyle = darkCss[id]; c.fill(paths[id].fill, 'evenodd'); c.restore();
      }
      c.translate(0, -0.28);
      for (id = 1; id < paths.length; id++) if (paths[id]) {
        c.save();
        if (paths[id].clip) { c.beginPath(); c.rect(0, 0, N, N); c.clip(); }
        c.fillStyle = fillCss[id]; c.fill(paths[id].fill, 'evenodd');
        c.lineWidth = id === me.id ? 0.32 : 0.17;           // השטח שלי בולט יותר  // cook2: קו מתאר ברור יותר
        c.strokeStyle = lineCss[id]; c.stroke(paths[id].stroke); c.restore();
      }
      c.restore();
    }
    c.restore();
  }
  function trailBox(t) { var b = [t[0], t[1], t[0], t[1]]; for (var i = 2; i < t.length; i += 2) { if (t[i] < b[0]) b[0] = t[i]; if (t[i] > b[2]) b[2] = t[i]; if (t[i + 1] < b[1]) b[1] = t[i + 1]; if (t[i + 1] > b[3]) b[3] = t[i + 1]; } return b; }
  /* העותקים (היסטים בכפולות W) של מלבן עולם [x0,x1] שנחתכים עם [a0,a1] */
  function images(x0, x1, a0, a1) {
    var N = g.W, out = [];
    for (var k = Math.floor((a0 - x1) / N); k <= Math.ceil((a1 - x0) / N); k++) if (x1 + k * N > a0 && x0 + k * N < a1) out.push(k * N);
    return out;
  }

  var frames = 0;
  function render(alpha, now) {
    if (!g) return;
    frames++;
    var cw = canvas.width, ch = canvas.height;
    // מיקום מוצג: מהמצב האחרון קדימה לפי הכיוון העדכני ביותר (כולל קלט שהגיע אחרי הצעד האחרון)
    var ps = g.players, k, p, maxTurn = g.TURN * g.DT, baseStep = g.SPEED * g.DT;
    for (k = 0; k < ps.length; k++) {
      p = ps[k]; if (!p.alive) continue;
      if (mode !== 'client' && Items.frozen(p, g.tickNo)) { p.rh = p.h; p.rx = p.x; p.ry = p.y; continue; }   // v9.21 🪤 קפוא/ה
      var step = baseStep * (p.speedMul || 1);
      var mt = p.ice ? maxTurn * Game.ICE_TURN : maxTurn;
      var dh = Game.angDiff(p.target, p.h); if (dh > mt) dh = mt; else if (dh < -mt) dh = -mt;
      p.rh = p.h + dh * alpha;
      var mvh = p.ice && p.mh != null && mode !== 'client' ? p.mh : p.rh;   // v9.19 🧊: התנועה בכיוון המחליק (לקוח: רק תמונות המארח)
      p.rx = p.x + Math.cos(mvh) * step * alpha; p.ry = p.y + Math.sin(mvh) * step * alpha;
    }
    // מצלמה רציפה: נעה בהפרש העטוף הקצר, כך שבחציית תפר אין קפיצה (camX יכול לצאת מ-[0,W))
    if (me.alive) { camX += g.wd(me.rx - camX); camY += g.wd(me.ry - camY); }
    else if (livesStart && (me.lives || 0) <= 0) {   // מודח: המצלמה עוקבת בעדינות אחרי שחקן שעוד במשחק
      var sp = spectTarget();
      if (sp) { camX += g.wd(sp.rx - camX) * 0.08; camY += g.wd(sp.ry - camY) * 0.08; }
    }
    var vx0 = camX - cw / 2 / unitPx, vy0 = camY - ch / 2 / unitPx, vw = cw / unitPx, vh = ch / unitPx;
    var margin = 8;
    if (!layer || vx0 < layerX || vy0 < layerY || vx0 + vw > layerX + layer.width / unitPx || vy0 + vh > layerY + layer.height / unitPx) {
      if (!layer) { layer = document.createElement('canvas'); layer.width = Math.ceil(cw + 2 * margin * unitPx); layer.height = Math.ceil(ch + 2 * margin * unitPx); layerCtx = layer.getContext('2d', { alpha: false }); }
      layerX = vx0 - margin; layerY = vy0 - margin;
      renderLayer(); dirtyWorld = null;
    } else if (dirtyWorld) {
      var d = dirtyWorld, LW2 = layer.width / unitPx, LH2 = layer.height / unitPx; dirtyWorld = null;
      // האזור המלוכלך (ב-[0,W)) מצויר מחדש בכל עותק שלו שנראה בשכבה – עובד גם מעבר לתפר
      var ix = images(d[0], d[2], layerX, layerX + LW2), iy = images(d[1], d[3], layerY, layerY + LH2);
      for (var a = 0; a < iy.length; a++) for (var b2 = 0; b2 < ix.length; b2++)
        renderLayer(d[0] + ix[b2], d[1] + iy[a], d[2] + ix[b2], d[3] + iy[a]);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(layer, Math.round((layerX - vx0) * unitPx), Math.round((layerY - vy0) * unitPx));
    // v9: אפקטים – שלב "מתחת" (גל כיבוש, פעימת כליאה) לפני השובלים, כדי לא להסתיר אותם
    var fdt = lastRender ? Math.min(0.05, (now - lastRender) / 1000) : 0; lastRender = now;
    FX.update(fdt);
    fxView.camX = camX; fxView.camY = camY; fxView.vx0 = vx0; fxView.vy0 = vy0; fxView.vw = vw; fxView.vh = vh; fxView.unitPx = unitPx;
    FX.draw(ctx, fxView, now, 'under', Emoji);

    // שובלים – קווים מעוגלים
    ctx.setTransform(unitPx, 0, 0, unitPx, -vx0 * unitPx, -vy0 * unitPx);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.lineWidth = 0.8;
    var lv = localVisual(), ghostA = lv && lv.id === 'ghost' ? 1 - lv.k : 1;   // v9.19 👻: השובל שלי שקוף לי בלבד
    for (k = 0; k < ps.length; k++) {
      p = ps[k];
      if (!p.alive || !p.trail.length) continue;
      if (p === me && ghostA < 0.02) continue;
      ctx.globalAlpha = p === me ? ghostA : 1;
      var t = p.trail, tl = t.length, lx = t[tl - 2], ly = t[tl - 1];
      // הראש "פרוש" ביחס לנקודה האחרונה; השובל כולו מוזז כך שהראש בעותק הקרוב למצלמה
      var hx0 = lx + g.wd(p.x - lx), hy0 = ly + g.wd(p.y - ly), hx1 = hx0 + (p.rx - p.x), hy1 = hy0 + (p.ry - p.y);
      var sx = camX + g.wd(hx1 - camX) - hx1, sy = camY + g.wd(hy1 - camY) - hy1;
      var tb = trailBox(t), bx0 = Math.min(tb[0], hx1) + sx, bx1 = Math.max(tb[2], hx1) + sx, by0 = Math.min(tb[1], hy1) + sy, by1 = Math.max(tb[3], hy1) + sy;
      // עותקים נוספים (±W) רק אם הם נראים – כך השובל נראה משני צדי התפר
      var ox = images(bx0, bx1, vx0 - 1, vx0 + vw + 1), oy = images(by0, by1, vy0 - 1, vy0 + vh + 1);
      ctx.beginPath();
      for (var a2 = 0; a2 < oy.length; a2++) for (var b3 = 0; b3 < ox.length; b3++) {
        var X = sx + ox[b3], Y = sy + oy[a2];
        ctx.moveTo(t[0] + X, t[1] + Y);
        for (var i = 2; i < tl; i += 2) ctx.lineTo(t[i] + X, t[i + 1] + Y);
        ctx.lineTo(hx0 + X, hy0 + Y); ctx.lineTo(hx1 + X, hy1 + Y);
      }
      // cook2: מתאר כהה דק מתחת לשובל – קריא יותר על רקע בהיר ועל שטחים (שני stroke לאותו נתיב, בלי shadowBlur)
      ctx.strokeStyle = lineCss[p.id] || trailCss[p.id]; ctx.lineWidth = 1.12; ctx.stroke();
      ctx.strokeStyle = trailCss[p.id]; ctx.lineWidth = 0.78; ctx.stroke();
      ctx.lineWidth = 0.8;
    }
    ctx.globalAlpha = 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    // v9.5/v9.25: חבילות הפתעה כ-🎁 בכל המצבים; ❤️ ומלכודות איסוף גלויות (לא במפה הקטנה)
    if (packs.packs.length) {
      var reveal = !!packs.reveal, reducedPacks = fxLevel() !== 'full';
      for (k = 0; k < packs.packs.length; k++) {
        var pk = packs.packs[k];
        var pwx = camX + g.wd(pk.x - camX), pwy = camY + g.wd(pk.y - camY), ppad = 2.4;
        var pxo = images(pwx - ppad, pwx + ppad, vx0, vx0 + vw), pyo = images(pwy - ppad, pwy + ppad, vy0, vy0 + vh);
        for (var pa = 0; pa < pyo.length; pa++) for (var pb = 0; pb < pxo.length; pb++) {
          var phx = (pwx + pxo[pb] - vx0) * unitPx, phy = (pwy + pyo[pa] - vy0) * unitPx;
          if (phx < -40 || phy < -40 || phx > cw + 40 || phy > ch + 40) continue;
          Packs.draw(ctx, phx, phy, unitPx, now || 0, pk, { reveal: reveal, reduced: reducedPacks });
        }
      }
    }

    // Persistent hazards are separate from packs and always drawn above captured land.
    for (k = 0; k < pits.pits.length; k++) {
      var hole = pits.pits[k], hp = 1.8;
      var hx = camX + g.wd(hole.x - camX), hy = camY + g.wd(hole.y - camY);
      for (var iy = Math.ceil((vy0 - hy - hp) / g.W); iy <= Math.floor((vy0 + vh - hy + hp) / g.W); iy++)
        for (var ix = Math.ceil((vx0 - hx - hp) / g.W); ix <= Math.floor((vx0 + vw - hx + hp) / g.W); ix++)
          Pits.draw(ctx, (hx + ix * g.W - vx0) * unitPx, (hy + iy * g.W - vy0) * unitPx,
            unitPx, now || 0, hole.id, fxLevel() !== 'full');
    }

    if (items.list.length) drawItems(false, cw, ch, vx0, vy0, vw, vh);

    // דמויות
    var size = Math.round(unitPx * 1.9);
    var fontPx = Math.round(Math.max(11 * DPR, unitPx * 0.5));
    ctx.font = '700 ' + fontPx + 'px system-ui,sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    for (k = 0; k < ps.length; k++) {
      p = ps[k];
      if (!p.alive) continue;
      // העותק הקרוב למצלמה, ועוד עותקים אם השחקן ליד תפר ונראה פעמיים (מפה קטנה/מסך רחב)
      var wx = camX + g.wd(p.rx - camX), wy = camY + g.wd(p.ry - camY), pad = 2 * size / unitPx;
      var px2 = images(wx - pad, wx + pad, vx0, vx0 + vw), py2 = images(wy - pad, wy + pad, vy0, vy0 + vh);
      var prot = livesStart && p.protMs && now < p.protMs;   // v9.13: הגנה אחרי חזרה – הבהוב + טבעת
      for (var a3 = 0; a3 < py2.length; a3++) for (var b4 = 0; b4 < px2.length; b4++) {
        var hx = (wx + px2[b4] - vx0) * unitPx, hy = (wy + py2[a3] - vy0) * unitPx;
        if (prot) {
          ctx.globalAlpha = Math.floor(now / 130) % 2 ? 0.45 : 1;
          ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.lineWidth = Math.max(2, unitPx * 0.14);
          ctx.beginPath(); ctx.arc(hx, hy, size * 0.62, 0, Math.PI * 2); ctx.stroke();
        }
        Emoji.draw(ctx, p.emoji, p.color, lineCss[p.id], hx, hy, size, p.rh);
        if (prot) ctx.globalAlpha = 1;
        ctx.lineWidth = Math.max(2, fontPx * 0.3); ctx.strokeStyle = 'rgba(255,255,255,.85)';
        ctx.strokeText(p.name, hx, hy - size * 0.62);
        ctx.fillStyle = '#3b4252'; ctx.fillText(p.name, hx, hy - size * 0.62);
        if (isFrozen(p)) drawFrozenMark(hx, hy, size);
      }
    }
    if (items.list.length || booms.length) drawItems(true, cw, ch, vx0, vy0, vw, vh);   // 💣 וספירה – מעל הדמויות
    // v9: אפקטים – שלב "מעל" (פסילות, טקסט צף, חלקיקים)
    FX.draw(ctx, fxView, now, 'over', Emoji);
    var shade = !!(lv && (lv.id === 'dark' || lv.id === 'radar'));
    if (shade) drawShade(lv, now, cw, ch, vx0, vy0);
    if (shade !== miniFogged) { miniFogged = shade; mini.style.visibility = shade ? 'hidden' : ''; }   // המפה הקטנה לא עוקפת את הערפל
  }
  var miniFogged = false;
  /* v9.19: אפקט חזותי מקומי של החבילה הפעילה שלי + עוצמת מעבר רכה (0→1→0) */
  function localVisual() {
    var a = me && me.alive && packs.activeOf(me.id), fx = a && Packs.effect(a.effectId);
    if (!fx || !fx.visual || fx.visual === 'invert' || fx.visual === 'wide') return null;
    // מארח/סולו לפי צעדי הסימולציה (נעצר בהשהיה); לקוח לפי השעון
    var left = mode === 'client' ? (a.untilMs || 0) - Date.now() : (a.until - g.tickNo) * g.DT * 1000;
    var fin = fx.visual === 'dark' ? 1500 : 500, el = fx.duration * 1000 - left;
    var k = Math.max(0, Math.min(1, el / fin, left / fin));
    k = k * k * (3 - 2 * k);   // smoothstep – בלי קפיצות ובלי הבהוב
    return { id: fx.visual, k: k, el: el };
  }
  /* 🔦 החשכה / 📡 רדאר: מעבר רדיאלי אחד על כל המסך, עם חור סביב הראש שלי */
  function drawShade(lv, now, cw, ch, vx0, vy0) {
    var hx = (camX + g.wd(me.rx - camX) - vx0) * unitPx, hy = (camY + g.wd(me.ry - camY) - vy0) * unitPx;
    var far = Math.hypot(cw, ch), r0, r1, col, alpha;
    if (lv.id === 'dark') {
      r0 = unitPx * 2.2; r1 = unitPx * 9; col = '8,10,20'; alpha = 0.86 * lv.k;
    } else {
      // רדאר: ערפל צפוף, נראות ~7 יח' סביבי; כל 2.5 שנ' פינג שמתרחב לכל המסך וחוזר (0.9 שנ', עקומת סינוס רכה)
      // v9.23: השוליים בצבע השטח שלי (לא שחור); בלי טבעת תכלת
      var cyc = (lv.el % 2500) / 900, ping = cyc < 1 ? Math.sin(Math.PI * cyc) : 0;
      r0 = unitPx * 4 + ping * far; r1 = r0 + unitPx * 3;
      var rc = (me && rgb[me.id]) || SLATE;
      col = rc[0] + ',' + rc[1] + ',' + rc[2];
      alpha = 0.95 * lv.k;
    }
    if (alpha < 0.01) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    var gr = ctx.createRadialGradient(hx, hy, r0, hx, hy, r1);
    gr.addColorStop(0, 'rgba(' + col + ',0)'); gr.addColorStop(1, 'rgba(' + col + ',' + alpha.toFixed(3) + ')');
    ctx.fillStyle = gr; ctx.fillRect(0, 0, cw, ch);
  }
  var lastRender = 0, fxView = { camX: 0, camY: 0, vx0: 0, vy0: 0, vw: 0, vh: 0, unitPx: 1, wd: function (d) { return g.wd(d); } };

  function updateHud(force) {
    if (!g) return;
    if (match) { var sec = Math.ceil((match.msLeft || 0) / 1000); $('timer').textContent = Math.floor(sec / 60) + ':' + ('0' + sec % 60).slice(-2); }
    $('pct').textContent = g.pct(me).toFixed(1) + '%';
    $('kills').textContent = '⚔️ ' + me.kills;
    updatePackHud();
    var list, ranked;
    if (livesStart) {
      // מצב חיים: כל מי שבמשחק, כולל מודחים (בסוף הדירוג)
      ranked = g.players.filter(function (p) { return !p.gone; }).sort(function (a, b) {
        var ao = (a.lives || 0) <= 0, bo = (b.lives || 0) <= 0;
        return (ao - bo) || (g.counts[b.id] - g.counts[a.id]);
      });
      updateLivesHud();
    } else {
      ranked = g.players.filter(function (p) { return p.alive && !p.gone; }).sort(function (a, b) { return g.counts[b.id] - g.counts[a.id]; });
    }
    // v9.33: לוח קומפקטי – 3 המובילים, ואם אני לא ביניהם גם השורה שלי עם הדירוג שלי
    list = ranked.slice(0, 3);
    var myRank = ranked.indexOf(me);
    if (myRank >= 3) list = list.concat([me]);
    var inGame = g.players.filter(function (p) { return !p.gone; });
    var total = inGame.length;
    var left = livesStart ? inGame.filter(function (p) { return (p.lives || 0) > 0; }).length : inGame.filter(function (p) { return p.alive; }).length;
    var leftTxt = 'נשארו ' + left + '/' + total;
    var key = leftTxt + '|' + list.map(function (p) { return p.id + ':' + g.pct(p).toFixed(1) + (livesStart ? ':' + p.lives + (p.alive ? 'a' : 'd') : ''); }).join(',');
    if (key !== lastBoardKey || force) {
      lastBoardKey = key;
      // v9: נקודת צבע השטח ליד כל שם (נבנה ב-DOM: ה-CSP חוסם style בתוך HTML)
      var board = $('board'); board.textContent = '';
      list.forEach(function (p) {
        var li = document.createElement('li'); if (p === me) li.className = 'me';
        var rk = document.createElement('span'); rk.className = 'rk'; rk.textContent = (ranked.indexOf(p) + 1) + '.';
        li.appendChild(rk);
        var dot = document.createElement('span'); dot.className = 'cdot'; dot.style.background = p.color; dot.style.borderColor = lineCss[p.id] || p.color;
        var em = document.createElement('span'); em.className = 'emo-s'; em.textContent = p.emoji;
        var pc = document.createElement('span'); pc.className = 'p'; pc.textContent = g.pct(p).toFixed(1) + '%';
        li.appendChild(dot); li.appendChild(em); li.appendChild(document.createTextNode(p.name)); li.appendChild(pc);
        if (livesStart) {
          var out = (p.lives || 0) <= 0;
          if (out) { var lv = document.createElement('span'); lv.className = 'lv'; lv.textContent = '💀'; li.appendChild(lv); }   // v9.33: בלי לבבות בכל שורה
          if (out) { li.classList.add('out'); pc.textContent = ''; }
          else if (!p.alive) li.classList.add('wait');
        }
        li.style.borderInlineStartColor = lineCss[p.id] || p.color;
        board.appendChild(li);
      });
      var rest = document.createElement('li'); rest.className = 'rest'; rest.textContent = leftTxt;
      board.appendChild(rest);
    }
    if (S.mini) {
      if (mmDirty) { mmCtx.putImageData(mmImg, 0, 0); mmDirty = false; }
      var mw = mini.width;
      mctx.clearRect(0, 0, mw, mw); mctx.imageSmoothingEnabled = true;
      // v7: מפה ממורכזת עליי – תמונת השטחים נפרשת (4 עותקים) ומוזזת כך שאני תמיד באמצע.
      // אין שחקנים במפה בכלל (לא אימוג'י ולא נקודות) – רק שטחים, וצלב עדין במרכז.
      var ox2 = ((0.5 - (camX / g.W)) % 1 + 1) % 1 * mw, oy2 = ((0.5 - (camY / g.W)) % 1 + 1) % 1 * mw;
      for (var ty = -1; ty <= 0; ty++) for (var tx = -1; tx <= 0; tx++) mctx.drawImage(mm, ox2 + tx * mw, oy2 + ty * mw, mw, mw);
      var mc = mw / 2;
      mctx.beginPath();
      mctx.moveTo(mc - 6, mc); mctx.lineTo(mc - 2, mc); mctx.moveTo(mc + 2, mc); mctx.lineTo(mc + 6, mc);
      mctx.moveTo(mc, mc - 6); mctx.lineTo(mc, mc - 2); mctx.moveTo(mc, mc + 2); mctx.lineTo(mc, mc + 6);
      // cook2: הילה לבנה מתחת לצלב – נראה גם מעל שטח צבעוני
      mctx.strokeStyle = 'rgba(255,255,255,.9)'; mctx.lineWidth = 3.2; mctx.stroke();
      mctx.strokeStyle = 'rgba(46,52,64,.8)'; mctx.lineWidth = 1.4; mctx.beginPath();
      mctx.moveTo(mc - 6, mc); mctx.lineTo(mc - 2, mc); mctx.moveTo(mc + 2, mc); mctx.lineTo(mc + 6, mc);
      mctx.moveTo(mc, mc - 6); mctx.lineTo(mc, mc - 2); mctx.moveTo(mc, mc + 2); mctx.lineTo(mc, mc + 6); mctx.stroke();
    }
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  // ---------- השהיה / סיום ----------
  function pause(why) {
    if (mode === 'client') { if (state === 'play') show('paused'); return; }   // לקוח: תפריט בלבד, המשחק ממשיך אצל המארח
    if (state !== 'play') return;
    state = 'paused'; stopLoop(); show('paused');
    if (mode === 'host' && MPH) MPH.onPause(why || 'btn');
  }
  function resume() {
    if (mode === 'client') { if (state === 'play') show(MPH && MPH.overlay() ? 'netmsg' : null); return; }
    if (state !== 'paused') return;
    show(null); state = 'play'; acc = 0; startLoop();
    if (mode === 'host' && MPH) MPH.onResume();
  }
  function toMenu() {
    clearPackVisual(); packs.reset(); items.reset(); itemsOn = false; booms = []; updateItemBtn(true);
    if (mode !== 'solo' && MPH) MPH.leave();
    mode = 'solo'; match = null; $('timer').classList.add('hidden');
    livesStart = 0; livesEnd = null; $('hud').classList.remove('lives');
    state = 'menu'; stopLoop(); g = null;
    $('hud').classList.add('hidden'); $('joyBase').classList.add('hidden');
    ctx.fillStyle = '#eceff4'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    showBest(); show('menu');
  }
  function gameOver(ev) {
    if (livesStart && state !== 'play') return;   // כבר הוכרע (ניצחון) – לא דורסים
    clearPackVisual(); packs.reset(); items.reset(); if (me) Items.clear(me); updateItemBtn(true);
    state = 'dying';
    if (S.vib && navigator.vibrate) try { navigator.vibrate(180); } catch (e) {}
    var kills = me.kills, best = me.bestPct;
    if (best > BEST.pct) BEST.pct = best;
    if (kills > BEST.kills) BEST.kills = kills;
    save('kovesh.best', BEST);
    var reasons = { self: 'נגעת בשובל של עצמך', head: 'התנגשות ראש בראש', trail: 'מישהו חצה את השובל שלך', territory: 'כל השטח שלך נכבש', enclosed: 'נכלאת בתוך לולאה', pit: 'נפלת לבור מלכודת 🌋', bomb: 'עפת מפצצה 💣', trap: 'עלית על מלכודת ⚠️' };
    var r = reasons[ev.reason] || '';
    if (ev.killer) r += ' – ' + nm(ev.killer);
    $('overReason').textContent = r;
    $('overAvatar').src = Emoji.dataURL(me.emoji, 160, me.color, lineCss[me.id]);
    $('overPct').textContent = best.toFixed(1) + '%';
    $('overKills').textContent = kills;
    $('overTitle').textContent = (best > startBest.pct || kills > startBest.kills) ? 'שיא חדש! 🏆' : (livesStart ? 'הודחת!' : 'נפסלת!');
    if (livesStart) $('overReason').textContent = 'נגמרו החיים' + (r ? ' · ' + r : '');
    $('overCard').classList.remove('win'); $('overCard').classList.remove('ruler');
    if (ev.reason === 'ruler') {   // v9.20: בוט כבש את כל המפה
      $('overTitle').textContent = '👑 שליט היקום: ' + ev.killer.name;
      $('overReason').textContent = rulerText(ev.killer);
      $('overCard').classList.add('ruler');
    }
    showBest();
    // ממשיכים לצייר רגע קט בשביל האפקט, ואז עוצרים הכול
    setTimeout(function () {
      if (state !== 'dying') return;
      state = 'over'; stopLoop(); show('over'); $('joyBase').classList.add('hidden');
    }, 900);
  }

  /* v9.20 שליט היקום: עוצרים חזרות לחיים ומסיימים. מצב חיים – המנצח הוא השליט */
  function declareRuler(R) {
    g.rulerId = R.id;
    if (livesStart) livesEnd = { at: g.tickNo, winners: [R.id], ruler: R.id };
    feed('👑 ' + nm(R) + ' – שליט/ת היקום!');
    if (mode === 'host') { if (MPH) MPH.roundOver(); return; }
    if (R === me) soloWin(R);
    else gameOver({ reason: 'ruler', killer: R });
  }
  function rulerText(R) { return (R.emoji ? R.emoji + ' ' : '') + (R === me ? 'כבשת' : R.name + ' כבש/ה') + ' את כל המפה'; }

  /* v9.13 סולו במצב חיים: נשארת אחרון/ה עם חיים – ניצחון. v9.20: ruler = ניצחון ב-100% */
  function soloWin(ruler) {
    clearPackVisual();
    state = 'dying';
    buzz(60);
    var kills = me.kills, best = me.bestPct;
    if (best > BEST.pct) BEST.pct = best;
    if (kills > BEST.kills) BEST.kills = kills;
    save('kovesh.best', BEST);
    $('overTitle').textContent = ruler ? '👑 שליט היקום' : 'ניצחת! 🏆';
    $('overReason').textContent = ruler ? rulerText(me) : 'נשארת אחרון/ה בזירה · ' + Lives.hearts(me.lives, livesStart);
    $('overAvatar').src = Emoji.dataURL(me.emoji, 160, me.color, lineCss[me.id]);
    $('overPct').textContent = best.toFixed(1) + '%';
    $('overKills').textContent = kills;
    $('overCard').classList.add('win');
    $('overCard').classList.toggle('ruler', !!ruler);
    showBest();
    setTimeout(function () {
      if (state !== 'dying') return;
      packs.reset(); items.reset(); updateItemBtn(true);
      state = 'over'; stopLoop(); show('over'); $('joyBase').classList.add('hidden');
    }, 1200);
  }

  // חיסכון בסוללה: כשהדף מוסתר – עוצרים הכול ומשהים
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      if (mode === 'client') return;                 // לקוח: המארח ממשיך; אצלנו rAF נעצר לבד
      if (state === 'play') pause('bg');
      if (state === 'dying') { state = 'over'; show('over'); }
      stopLoop();
    }
  });
  window.addEventListener('pagehide', function () { if (state === 'play' && mode !== 'client') pause('bg'); });

  // ---------- קלט ----------
  // חיצים: כיוון מוחלט (כולל אלכסונים, 8 כיוונים); A/D: סיבוב שמאלה/ימינה כל עוד לוחצים
  var HOLD = { ArrowRight: 1, ArrowLeft: 1, ArrowUp: 1, ArrowDown: 1, KeyA: 1, KeyD: 1 };
  window.addEventListener('keydown', function (e) {
    if (e.target && e.target.tagName === 'INPUT') { if (e.key === 'Enter' && state === 'menu') startGame(); return; }
    if (e.code === 'KeyP' || e.key === 'Escape') { if (state === 'play') pause(); else if (state === 'paused') resume(); e.preventDefault(); return; }
    if (e.key === 'Enter' && mode === 'solo' && (state === 'over' || state === 'menu' && !$('menu').classList.contains('hidden'))) { startGame(); return; }
    if (e.code === 'Space' && state === 'play') { e.preventDefault(); if (!e.repeat) useItem(); return; }   // v9.28: מלכודת אם יש, אחרת פצצה
    if ((e.code === 'KeyB' || e.key === 'b' || e.key === 'B') && state === 'play') { e.preventDefault(); if (!e.repeat) useItem('bomb'); return; }   // v9.28: פצצה
    var c = HOLD[e.code] ? e.code : (HOLD[e.key] ? e.key : null);
    if (c && state === 'play') { keysHeld[c] = true; e.preventDefault(); }
  });
  window.addEventListener('keyup', function (e) { delete keysHeld[e.code]; delete keysHeld[e.key]; });
  window.addEventListener('blur', function () { keysHeld = {}; });

  // גרירה יחסית (ברירת מחדל) / ג'ויסטיק צף – ראו js/input.js. הקלט מוחל מיד על כיוון המטרה,
  // והציור משתמש בכיוון העדכני ביותר, כך שאין המתנה לצעד הבא.
  var touchId = null, joyBase = $('joyBase'), joyKnob = $('joyKnob'), drag = new DragInput(S.sens, S.ctrl);
  function joyRest() {
    joyBase.style.left = (W - 95) + 'px'; joyBase.style.top = (H - 110) + 'px';
    joyKnob.style.transform = ''; joyBase.classList.remove('active');
  }
  function isJoy() { return S.ctrl === 'joy'; }
  function joySetup() { drag.set(S.sens, S.ctrl); drag.setCenter(W / 2, H / 2); joyBase.classList.toggle('hidden', !isJoy()); if (isJoy()) joyRest(); }
  function steer(a) { if (a != null && me && me.alive) { me.target = a; if (mode === 'client' && MPH) MPH.onSteer(a); } }
  function onDown(e) {
    if (state !== 'play' || touchId !== null) return;
    e.preventDefault();
    touchId = e.pointerId; steer(drag.down(e.clientX, e.clientY));
    try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    if (isJoy()) { joyBase.style.left = e.clientX + 'px'; joyBase.style.top = e.clientY + 'px'; joyKnob.style.transform = ''; joyBase.classList.add('active'); }
  }
  function onMove(e) {
    if (state !== 'play') return;
    // עכבר במצב הצבעה: מכוון גם בלי לחיצה (ריחוף)
    if (touchId === null && e.pointerType === 'mouse' && S.ctrl === 'point') { steer(drag.aim(e.clientX, e.clientY)); return; }
    if (e.pointerId !== touchId) return;
    e.preventDefault();
    var list = e.getCoalescedEvents ? e.getCoalescedEvents() : null;
    if (!list || !list.length) list = [e];
    var a = null;
    for (var i = 0; i < list.length; i++) { var r = drag.move(list[i].clientX, list[i].clientY); if (r != null) a = r; }
    steer(a);
    if (isJoy()) joyKnob.style.transform = 'translate(' + drag.kx + 'px,' + drag.ky + 'px)';
  }
  function endTouch(e) { if (e.pointerId !== touchId) return; touchId = null; drag.up(); if (isJoy()) joyRest(); } // הכיוון האחרון נשמר
  canvas.addEventListener('pointerdown', onDown, { passive: false });
  canvas.addEventListener('pointermove', onMove, { passive: false });
  canvas.addEventListener('pointerup', endTouch);
  canvas.addEventListener('pointercancel', endTouch);
  canvas.addEventListener('touchstart', function (e) { e.preventDefault(); }, { passive: false }); // מונע גלילה/זום של הדפדפן
  canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  // ---------- Service Worker (עבודה בלי אינטרנט) ----------
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    // עדכונים: בדיקה בכל פתיחה/חזרה לאפליקציה; כשגרסה חדשה משתלטת – רענון אוטומטי בתפריט, או הודעה קטנה באמצע משחק
    var hadCtrl = !!navigator.serviceWorker.controller, swReg = null;
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(function (r) { swReg = r; try { r.update(); } catch (e) {} }, function () {});
    });
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && swReg) try { swReg.update(); } catch (e) {} });
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (!hadCtrl) { hadCtrl = true; return; }                       // התקנה ראשונה – אין מה לרענן
      var last = +(sessionStorage.getItem('ev.reloadAt') || 0);
      if (Date.now() - last < 15000) return;                          // הגנה מלולאת רענונים
      function go() { try { sessionStorage.setItem('ev.reloadAt', String(Date.now())); } catch (e) {} location.reload(); }
      var busy = state === 'play' || state === 'paused' || state === 'dying' || mode !== 'solo' || (window.__koveshNet && window.__koveshNet.role);
      if (!busy) return go();
      var t = $('updToast'); t.classList.remove('hidden'); t.onclick = go;
    });
  }

  // ממשק למודול הרשת (js/mp.js)
  window.KoveshCore = {
    attach: function (h) { MPH = h; },
    settings: S, save: function () { save('kovesh.settings', S); },
    startMatch: startMatch, addMatchPlayer: addMatchPlayer, endRound: endRound, toMenu: toMenu, show: show, feed: feed,
    effect: function () {},
    fxDeath: fxDeath, fxCapture: fxCapture,
    myDeath: myDeath, nm: nm, stopLoop: stopLoop, startLoop: function () { if (state === 'play') startLoop(); },
    setState: function (st) { state = st; }, resize: resize,
    get game() { return g; }, get me() { return me; }, get state() { return state; }, get mode() { return mode; }, get match() { return match; },
    get pits() { return pits; }, get packs() { return packs; }, onPackNet: onPackNet, clearPackVisual: clearPackVisual,
    get items() { return items; }, get itemsOn() { return itemsOn; }, onItemsNet: onItemsNet, useItemFor: useItemFor, bombText: bombText, trapText: trapText,
    get livesStart() { return livesStart; }, get livesEnd() { return livesEnd; }, applyLives: applyLives,
    TICK_MS: TICK_MS
  };
  // חשיפה לבדיקות אוטומטיות בלבד
  window.__evBooted = true;
  window.__kovesh = { get frames() { return frames; }, get game() { return g; }, get me() { return me; }, get state() { return state; }, get cam() { return [camX, camY]; }, get fx() { return FX; }, get pits() { return pits; }, get packs() { return packs; }, get items() { return items; }, get itemsOn() { return itemsOn; }, useItem: function (k) { useItem(k); }, get booms() { return booms; }, get livesStart() { return livesStart; }, get livesEnd() { return livesEnd; }, declareRuler: function (p) { declareRuler(p); }, fxDeath: function (v, k, r, b) { fxDeath(v, k, r, b); }, fxCapture: function (p, c, t, vi, b) { return fxCapture(p, c, t, vi, b); }, start: startGame, pause: pause };
})();

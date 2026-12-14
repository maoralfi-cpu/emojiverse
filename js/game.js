/* Emojiverse (לשעבר כובש) – לוגיקת משחק בתנועה חופשית 360° (ללא DOM). נכתב מאפס.
   v7: העולם הוא טורוס (W×W יחידות, בלי קצוות): מי שיוצא מימין נכנס משמאל, וכך גם למעלה/למטה.
   - מיקומי שחקנים תמיד בתחום [0,W). השטח נשמר ברשת עדינה (CELL יחידות לתא) עם אינדקסים מודולו G.
   - נקודות השובל נשמרות "פרושות" (רציפות, בלי קפיצה של W בתפר), כך שכל מקטע קצר.
   - כל מרחק/הפרש מחושב לפי הדרך הקצרה ביותר על הטורוס (wd). מקטע של שובל מוזז לעותק
     הקרוב ביותר לנקודה הנבדקת לפני בדיקת ההתנגשות. */
(function (root) {
  'use strict';
  var TAU = Math.PI * 2;

  function Game(opts) {
    opts = opts || {};
    this.W = opts.size || 100;
    this.CELL = 0.5;
    this.G = Math.round(this.W / this.CELL);
    this.SPEED = opts.speed || Game.BASE_SPEED;    // יחידות לשנייה (v9.18: במצב מהיר ×FAST_MUL; הסיבוב והשובל העצמי נגזרים מכאן)
    this.DT = 1 / 60;                   // צעד לוגיקה (60 בשנייה, כמו קצב המסך)
    this.TURN_PER_UNIT = 0.7;           // סיבוב מקסימלי לכל יחידת דרך (רדיוס סיבוב מינימלי ≈1.43 יח' ≈ 1.8 רוחבי שובל)
    this.TURN = opts.turn || this.SPEED * this.TURN_PER_UNIT; // ≈6.8 רד'/ש' (~390°/ש') במהירות ברירת המחדל
    this.AI_EVERY = 2;                  // הבוטים חושבים כל צעד שני (30 בשנייה) – חוסך מעבד
    this.HIT = 0.5;                     // מרחק פגיעה בשובל
    this.HEADON = 1.2;                  // מרחק התנגשות ראש בראש
    this.SPAWN_R = 3.2;
    this.SPAWN_CLEAR = 6;               // v8: מרווח מינימלי (מעבר לרדיוס ההתחלתי) משטח/שובל זר
    this.SPAWN_HEAD = 15;               // v8: מרווח מינימלי מראש של שחקן אחר
    this.SELF_SKIP = Math.max(4, Math.ceil(1.6 / (this.SPEED * this.DT))); // מקטעים אחרונים (~1.6 יח') שלא נבדקים בשובל העצמי
    this.STAMP_R = 0.55;                // עובי השובל כשהוא הופך לשטח
    var n = this.G * this.G;
    this.owner = new Uint8Array(n);
    this.players = [];
    this.counts = new Int32Array(32);
    this.dirtyCells = [];               // לתמונת המפה הקטנה
    this.dirtyOwners = new Uint8Array(32);
    this.dirtyBox = null;               // [x0,y0,x1,y1] בתאים
    this.events = [];
    this.tickNo = 0;
    this.rand = opts.rand || Math.random;
    this._mark = new Int32Array(n); this._gen = 0; this._lost = new Uint8Array(64); this._queue = new Int32Array(n);
  }
  Game.TAU = TAU;
  /* v9.18 מצב מהיר: כל הדמויות (שחקן, בוטים, שחקני אונליין) זזות פי FAST_MUL. קצב הסיבוב גדל באותו יחס,
     כך שרדיוס הסיבוב (וההרגשה של הפניות) נשאר זהה. ⚡/🐢 עדיין מכפילים את המהירות הבסיסית. */
  Game.BASE_SPEED = 9.75;
  Game.FAST_MUL = 1.5;
  Game.normSpeed = function (s) { return s === 'fast' ? 'fast' : 'normal'; };
  Game.speedFor = function (s) { return Game.normSpeed(s) === 'fast' ? Game.BASE_SPEED * Game.FAST_MUL : Game.BASE_SPEED; };
  var P = Game.prototype;

  /* הפרש קצר ביותר על מעגל באורך W */
  function wrapDelta(d, W) { d = d % W; if (d > W / 2) d -= W; else if (d < -W / 2) d += W; return d; }
  function mod(a, n) { a = a % n; return a < 0 ? a + n : a; }
  Game.wrapDelta = wrapDelta; Game.mod = mod;
  P.wd = function (d) { return wrapDelta(d, this.W); };
  P.wrap = function (v) { return mod(v, this.W); };
  /* מרחק (בריבוע) על הטורוס */
  P.dist2 = function (ax, ay, bx, by) { var dx = wrapDelta(bx - ax, this.W), dy = wrapDelta(by - ay, this.W); return dx * dx + dy * dy; };

  function angDiff(a, b) { var d = (a - b) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; }
  Game.angDiff = angDiff;
  var ICE_TURN = 0.45, ICE_GRIP = 0.04;   // v9.19: קרח – פנייה איטית, כיוון התנועה נגרר אחרי הדמות. v9.31: חלקלק יותר (היה 0.55 / 0.09) – 45% מקצב הפנייה, ~4% מהפער בכל צעד
  Game.ICE_TURN = ICE_TURN; Game.ICE_GRIP = ICE_GRIP;
  function segDist2(px, py, ax, ay, bx, by) {
    var dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy, t = l ? ((px - ax) * dx + (py - ay) * dy) / l : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    var ex = ax + dx * t - px, ey = ay + dy * t - py;
    return ex * ex + ey * ey;
  }
  Game.segDist2 = segDist2;
  /* מרחק (בריבוע) בין שני מקטעים – בדיקה "סוחפת" שמונעת מעבר דרך שובל במהירות גבוהה */
  function segSegDist2(ax, ay, bx, by, cx, cy, dx, dy) {
    var d1x = bx - ax, d1y = by - ay, d2x = dx - cx, d2y = dy - cy;
    var den = d1x * d2y - d1y * d2x;
    // v9.20: מקטעים מקבילים/על אותו קו (תנועה ישרה לאורך השובל) – רעש עיגול ב-den הקטן גרם ל"חיתוך" מדומה
    // ולפסילה 'self' בלי סיבה. במקרה כזה מסתפקים במרחקי הקצוות (מדויקים גם לקווים חופפים).
    if (den * den > 1e-12 * (d1x * d1x + d1y * d1y) * (d2x * d2x + d2y * d2y)) {
      var t = ((cx - ax) * d2y - (cy - ay) * d2x) / den, u = ((cx - ax) * d1y - (cy - ay) * d1x) / den;
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return 0;
    }
    return Math.min(segDist2(ax, ay, cx, cy, dx, dy), segDist2(bx, by, cx, cy, dx, dy), segDist2(cx, cy, ax, ay, bx, by), segDist2(dx, dy, ax, ay, bx, by));
  }
  Game.segSegDist2 = segSegDist2;

  P.cellAt = function (x, y) {
    var G = this.G;
    return mod(Math.floor(y / this.CELL), G) * G + mod(Math.floor(x / this.CELL), G);
  };
  P.ownerAt = function (x, y) { return this.owner[this.cellAt(x, y)]; };
  P.inBounds = function () { return true; };   // אין קצוות

  P.setOwner = function (i, id) {
    var o = this.owner[i];
    if (o === id) return;
    if (o) { this.counts[o]--; this.dirtyOwners[o] = 1; if (id) this._lost[o] = 1; }
    if (id) { this.counts[id]++; this.dirtyOwners[id] = 1; }
    this.owner[i] = id;
    this.dirtyCells.push(i);
    var G = this.G, x = i % G, y = (i - x) / G, b = this.dirtyBox;
    if (!b) this.dirtyBox = [x, y, x, y];
    else { if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y; }
  };

  P.addPlayer = function (info) {
    var id = this.players.length + 1;
    var p = {
      id: id, name: info.name || ('P' + id), isBot: !!info.isBot, avatar: info.avatar || 0, emoji: info.emoji || '🙂', color: info.color || '#888', key: info.key || '',
      x: 0, y: 0, px: 0, py: 0, h: 0, ph: 0, target: 0, turnInput: 0,
      trail: [], tb: [0, 0, 0, 0], alive: false, kills: 0, bestPct: 0, respawnAt: 0, ai: null, deaths: 0, homeX: 0, homeY: 0, speedMul: 1, traps: 0, bomb: 0, item: null, itemN: 0
    };
    this.players.push(p);
    return p;
  };

  /* v8: הולדה בטוחה (עם עטיפה). דוגמים מועמדים ומודדים לכל אחד את המרחק לשטח זר, לשובלים ולראשים.
     נדרש: שטח/שובל ≥ SPAWN_R + SPAWN_CLEAR, ראש ≥ SPAWN_HEAD. אם אין מועמד כזה (מפה צפופה) –
     בוחרים את המועמד עם המרווח היחסי הגדול ביותר. תמיד מחזיר נקודה. */
  P.findSpawn = function (exceptId) {
    var W = this.W, R = this.SPAWN_R, C = this.CELL, G = this.G, o = this.owner, k, i;
    var needT = R + this.SPAWN_CLEAR, needH = this.SPAWN_HEAD;
    // שטח זר בדגימה גסה (כל 4 תאים = 2 יח'), שובלים כל נקודה שנייה, ראשים
    var terr = [], trails = [], heads = [];
    for (var cy = 0; cy < G; cy += 4) for (var cx = 0; cx < G; cx += 4) { var w = o[cy * G + cx]; if (w && w !== exceptId) terr.push((cx + 0.5) * C, (cy + 0.5) * C); }
    for (k = 0; k < this.players.length; k++) {
      var q = this.players[k];
      if (!q.alive || q.id === exceptId) continue;
      heads.push(q.x, q.y);
      for (i = 0; i < q.trail.length; i += 4) trails.push(q.trail[i], q.trail[i + 1]);
    }
    var self = this;
    function minD2(arr, x, y, stop) {
      var best = Infinity;
      for (var j = 0; j < arr.length; j += 2) { var d = self.dist2(x, y, arr[j], arr[j + 1]); if (d < best) { best = d; if (best < stop) return best; } }
      return best;
    }
    var bestScore = -Infinity, bx = W / 2, by = W / 2;
    for (var attempt = 0; attempt < 160; attempt++) {
      var x = this.rand() * W, y = this.rand() * W;
      if (this.pitSystem && this.pitSystem.dangerAt(this, x, y, R + 3)) continue;
      // ציון = המרווח היחסי הגרוע מבין שלושת הסוגים (≥1 = עומד בדרישה)
      var stop = bestScore > 0 ? 0 : -1;
      var st = Math.sqrt(Math.min(minD2(terr, x, y, -1), minD2(trails, x, y, -1))) - 1.5 /* דגימה גסה */;
      var score = Math.min(st / needT, Math.sqrt(minD2(heads, x, y, -1)) / needH);
      if (score > bestScore) { bestScore = score; bx = x; by = y; if (score >= 1.6) break; }
    }
    this.lastSpawnScore = bestScore;
    if (bestScore === -Infinity) return null;
    return { x: bx, y: by };
  };
  P.areaFree = function (x, y, r) {
    var C = this.CELL, G = this.G;
    var x0 = Math.floor((x - r) / C), x1 = Math.floor((x + r) / C), y0 = Math.floor((y - r) / C), y1 = Math.floor((y + r) / C);
    for (var cy = y0; cy <= y1; cy++) for (var cx = x0; cx <= x1; cx++) {
      var dx = (cx + 0.5) * C - x, dy = (cy + 0.5) * C - y;
      if (dx * dx + dy * dy <= r * r && this.owner[mod(cy, G) * G + mod(cx, G)]) return false;
    }
    return true;
  };
  /* מרווח מינימלי מכל שחקן ושובל – לפי מרחק על הטורוס */
  P.nearAnything = function (x, y, d) {
    var W = this.W;
    for (var k = 0; k < this.players.length; k++) {
      var q = this.players[k];
      if (!q.alive) continue;
      if (Math.abs(wrapDelta(q.x - x, W)) < d && Math.abs(wrapDelta(q.y - y, W)) < d) return true;
      var t = q.trail;
      for (var i = 0; i < t.length; i += 2) if (Math.abs(wrapDelta(t[i] - x, W)) < d && Math.abs(wrapDelta(t[i + 1] - y, W)) < d) return true;
    }
    return false;
  };

  /* מטביע עיגול של תאים כשטח של id */
  P.stamp = function (x, y, r, id, onlyFree, mask) {
    var C = this.CELL, G = this.G;
    var x0 = Math.floor((x - r) / C), x1 = Math.floor((x + r) / C), y0 = Math.floor((y - r) / C), y1 = Math.floor((y + r) / C);
    for (var cy = y0; cy <= y1; cy++) for (var cx = x0; cx <= x1; cx++) {
      var dx = (cx + 0.5) * C - x, dy = (cy + 0.5) * C - y;
      if (dx * dx + dy * dy > r * r) continue;
      var ci = mod(cy, G) * G + mod(cx, G);
      if (onlyFree && this.owner[ci] && this.owner[ci] !== id) continue;   // הולדה לא דורסת שטח של אחרים
      if (mask) mask[ci] = 1;                                                // v9.14: עקבות השובל (לבדיקת לולאה)
      this.setOwner(ci, id);
    }
  };

  P.spawn = function (p, at) {
    at = at || this.findSpawn(p.id);
    if (!at || (this.pitSystem && this.pitSystem.dangerAt(this, at.x, at.y, this.SPAWN_R + 3))) return false;
    if (this.counts[p.id] > 0) { var o0 = this.owner; for (var j0 = 0; j0 < o0.length; j0++) if (o0[j0] === p.id) this.setOwner(j0, 0); }
    this.stamp(at.x, at.y, this.SPAWN_R, p.id, true);
    at = { x: mod(at.x, this.W), y: mod(at.y, this.W) };
    p.x = p.px = p.homeX = at.x; p.y = p.py = p.homeY = at.y;
    p.h = p.ph = p.target = this.rand() * TAU; p.turnInput = 0;
    p.trail = []; p.alive = true; p.ai = null; p.anchor = this.cellAt(at.x, at.y);
    return true;
  };

  P.setTarget = function (p, a) { p.target = a; };

  P.kill = function (p, killer, reason) {
    if (!p.alive) return;
    // v9.13 מצב חיים: הגנה קצרה אחרי חזרה לחיים (invulnUntil מוגדר רק במצב חיים). עזיבה ואובדן כל השטח – תמיד.
    // v9.14: גם נכלא/ה (הקפה שהושלמה) – תמיד נפסל, גם בזמן ההגנה. ההגנה רק מפני התנגשויות זולות.
    if (p.invulnUntil && this.tickNo < p.invulnUntil && reason !== 'left' && reason !== 'territory' && reason !== 'enclosed') return;
    p.alive = false; p.deaths++; p.item = null; p.itemN = 0; p.traps = 0; p.bomb = 0; p.frozenUntil = 0; p.lastTrail = p.trail; p.trail = [];   // v9: השובל האחרון נשמר לאפקט "שבירה"
    if (this.counts[p.id] > 0) {
      var o = this.owner, n = o.length;
      for (var j = 0; j < n; j++) if (o[j] === p.id) this.setOwner(j, 0);
    }
    if (killer && killer !== p) killer.kills++;
    this.events.push({ type: 'death', victim: p, killer: killer && killer !== p ? killer : null, reason: reason, box: reason === 'territory' ? this._capBox : null });
  };

  /* מרחק מינימלי (בריבוע) מנקודה לשובל של q. skip = כמה מקטעים אחרונים לדלג; live = לכלול את המקטע אל הראש */
  P.trailDist2 = function (q, x, y, skip, live) {
    var t = q.trail, n = t.length / 2, best = Infinity, W = this.W;
    if (!n) return best;
    var last = n - 1 - skip;
    for (var i = 0; i < last; i++) {
      var ax = t[2 * i], ay = t[2 * i + 1];
      // הנקודה מועתקת לעותק הקרוב ביותר לתחילת המקטע
      var d = segDist2(ax + wrapDelta(x - ax, W), ay + wrapDelta(y - ay, W), ax, ay, t[2 * i + 2], t[2 * i + 3]);
      if (d < best) best = d;
    }
    if (live && skip === 0) {
      var lx = t[2 * n - 2], ly = t[2 * n - 1];
      var d2 = segDist2(lx + wrapDelta(x - lx, W), ly + wrapDelta(y - ly, W), lx, ly, lx + wrapDelta(q.x - lx, W), ly + wrapDelta(q.y - ly, W));
      if (d2 < best) best = d2;
    }
    return best;
  };

  /* מרחק מינימלי (בריבוע) ממקטע התנועה a→b לשובל של q */
  /* a→b = מקטע התנועה (b כבר "פרוש" ביחס ל-a). לכל מקטע שובל מזיזים את a→b לעותק הקרוב אליו */
  P.trailSegDist2 = function (q, ax, ay, bx, by, skip, live) {
    var t = q.trail, n = t.length / 2, best = Infinity, W = this.W;
    if (!n) return best;
    var last = n - 1 - skip;
    for (var i = 0; i < last; i++) {
      var cx = t[2 * i], cy = t[2 * i + 1];
      var sx = cx + wrapDelta(ax - cx, W) - ax, sy = cy + wrapDelta(ay - cy, W) - ay;
      var d = segSegDist2(ax + sx, ay + sy, bx + sx, by + sy, cx, cy, t[2 * i + 2], t[2 * i + 3]);
      if (d < best) { best = d; if (!d) return 0; }
    }
    if (live && skip === 0) {
      var lx = t[2 * n - 2], ly = t[2 * n - 1];
      var ox = lx + wrapDelta(ax - lx, W) - ax, oy = ly + wrapDelta(ay - ly, W) - ay;
      var d2 = segSegDist2(ax + ox, ay + oy, bx + ox, by + oy, lx, ly, lx + wrapDelta(q.x - lx, W), ly + wrapDelta(q.y - ly, W));
      if (d2 < best) best = d2;
    }
    return best;
  };

  /* v9.6 כיבוש על טורוס (Qix): אין "בחוץ" מובטח. השובל מוטבע כשטח; אחר כך מחלקים את כל
     התאים שאינם של השחקן לרכיבי קשירות (4 שכנים, עם עטיפה). כל רכיב בגודל המקסימלי נשאר
     "חוץ" (בתיקו – כולם בחוץ); כל השאר מתמלאים, גם אם יש בהם ראש יריב (v9.9). לולאה היקפית אחת => רכיב אחד => רק השובל.
     שני רצועות מצטלבות => רכיב אחד דרך העטיפה => בלי מילוי ובלי קפיצות. חור בסופגנייה
     שנחצה בקו => שני רכיבים קטנים => שניהם מתמלאים. */
  P.capture = function (p) {
    var id = p.id, t = p.trail, C = this.CELL, G = this.G, k;
    var step = C * 0.5;
    // v8: ראשים של כל השאר לפני הכיבוש (תא עטוף + הבעלים הקודם) – לבדיקת "נכלא"
    var heads = [], onMine = false;
    for (k = 0; k < this.players.length; k++) { var hq = this.players[k]; if (hq !== p && hq.alive) { var hc = this.cellAt(hq.x, hq.y); heads.push(hq, hc, this.owner[hc]); if (this.owner[hc] === id) onMine = true; } }
    // v9.15: פולשים עם שובל פתוח שעדיין לא "נבלעו" בשטח של הכובש (לפחות תא אחד בשובל/בראש לא שלו)
    var open = [];
    for (k = 0; k < this.players.length; k++) { var oq = this.players[k]; if (oq !== p && oq.alive && oq.trail.length && !this.swallowed(oq, id)) open.push(oq); }
    // v9.14: מישהו עומד על שטח שכבר היה של הכובש – שומרים מצב קודם ואת עקבות השובל לבדיקת "בתוך הלולאה"
    var loop = onMine && t.length >= 4 ? { pre: this.owner.slice(), wall: new Uint8Array(this.owner.length), sx: t[0], sy: t[1], ex: t[t.length - 2], ey: t[t.length - 1] } : null;
    for (k = 0; k + 3 < t.length; k += 2) {
      var ax = t[k], ay = t[k + 1], bx = t[k + 2], by = t[k + 3];
      var len = Math.hypot(bx - ax, by - ay), m = Math.max(1, Math.ceil(len / step));
      for (var s = 0; s <= m; s++) this.stamp(ax + (bx - ax) * s / m, ay + (by - ay) * s / m, this.STAMP_R, id, false, loop && loop.wall);
    }
    p.trail = [];
    var comps = this.components(id);
    if (comps.count <= 1) { this.enclosed(p, heads, loop, open); this.events.push({ type: 'capture', player: p, cells: 0 }); return 0; }
    var maxSz = 0; for (k = 0; k < comps.count; k++) if (comps.size[k] > maxSz) maxSz = comps.size[k];
    var owner = this.owner, mark = this._mark, base = comps.base, n = owner.length;
    var gained = 0, victims = [], taken = 0, vc = {};
    var bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity, W = this.W;
    for (var j = 0; j < n; j++) {
      var c = mark[j] - base;
      if (c < 0 || owner[j] === id) continue;
      if (comps.size[c] >= maxSz) continue;         // exterior, including ALL tied-largest components
      var prev = owner[j];
      this.setOwner(j, id); gained++;
      // v9: תיבה תוחמת (פרושה ליד הכובש) ותאים שנלקחו מאחרים – לאפקטים
      var cx = (j % G + 0.5) * C, cy = (Math.floor(j / G) + 0.5) * C;
      cx = p.x + wrapDelta(cx - p.x, W); cy = p.y + wrapDelta(cy - p.y, W);
      if (cx < bx0) bx0 = cx; if (cx > bx1) bx1 = cx; if (cy < by0) by0 = cy; if (cy > by1) by1 = cy;
      if (prev) { taken++; vc[prev] = (vc[prev] || 0) + 1; if (victims.indexOf(prev) < 0) victims.push(prev); }
    }
    this._capBox = gained ? [bx0 - C, by0 - C, bx1 + C, by1 + C] : null;
    var mainVictim = 0; for (var vk in vc) if (!mainVictim || vc[vk] > vc[mainVictim]) mainVictim = +vk;
    this.enclosed(p, heads, loop, open);
    for (k = 0; k < victims.length; k++) {
      var vp = this.players[victims[k] - 1];
      if (vp.alive && this.counts[vp.id] <= 0) this.kill(vp, p, 'territory');
    }
    this.events.push({ type: 'capture', player: p, cells: gained, taken: taken, victim: mainVictim, box: this._capBox });
    this._capBox = null;
    return gained;
  };
  /* v8: מי שהראש שלו נמצא בתא שהפך עכשיו לשל הכובש – נכלא ונפסל (גם אם יש לו שטח במקום אחר).
     v9.9: filled smaller pockets eliminate their occupants; largest exterior is never filled.
     אם הראש נמצא על תא שהשובל עצמו הטביע – התא כבר של הכובש, והיריב נכלא כרגיל. */
  P.enclosed = function (p, heads, loop, open) {
    var inside = null;
    for (var k = 0; k < heads.length; k += 3) {
      var q = heads[k], c = heads[k + 1];
      if (!q.alive || this.owner[c] !== p.id) continue;
      if (heads[k + 2] !== p.id) { this.kill(q, p, 'enclosed'); continue; }
      // v9.14: הראש כבר עמד על שטח של הכובש (למשל רצועה/חצי-אי שלו) – נכלא רק אם הוא בתוך הלולאה שנסגרה עכשיו.
      // מי שמסתובב על השטח של הכובש רחוק מהלולאה – לא נפגע.
      if (!loop) continue;
      if (!inside) inside = this.loopInterior(p.id, loop);
      if (inside(c)) this.kill(q, p, 'enclosed');
    }
    // v9.15: פולש עם שובל פתוח (יצא מהשטח שלו ועוד לא סגר). אם אחרי הכיבוש הראש וכל השובל שלו
    // נמצאים בשטח של הכובש – השורש של השובל נבלע והוא כלוא בתוך השטח, מנותק מהשטח שלו. נכלא ונפסל.
    // רק אם הכיבוש הזה גרם לזה (לפני הכיבוש לפחות תא אחד לא היה של הכובש) – מי שסתם הולך על השטח לא נפגע.
    open = open || [];
    for (var j = 0; j < open.length; j++) if (open[j].alive && this.swallowed(open[j], p.id)) this.kill(open[j], p, 'enclosed');
  };
  /* v9.15: האם הראש של q וכל נקודות השובל שלו נמצאים בתאים של id */
  P.swallowed = function (q, id) {
    var o = this.owner, t = q.trail;
    if (o[this.cellAt(q.x, q.y)] !== id) return false;
    for (var i = 0; i < t.length; i += 2) if (o[this.cellAt(t[i], t[i + 1])] !== id) return false;
    return true;
  };
  /* v9.14: פנים הלולאה שנסגרה זה עתה. הלולאה = עקבות השובל + הדרך הקצרה ביותר בתוך השטח הקודם של הכובש
     מנקודת הסיום חזרה לנקודת היציאה. מחלקים את שאר המפה (כולל השטח הקודם) לרכיבים (4 שכנים, עוטף);
     הרכיב הגדול ביותר הוא "חוץ" (בתיקו – כולם בחוץ, כמו במילוי). מחזיר פונקציה cell => בפנים? */
  P.loopInterior = function (id, L) {
    var G = this.G, n = G * G, pre = L.pre, wall = L.wall, C = this.CELL;
    function near(x, y) {
      var cx = Math.floor(x / C), cy = Math.floor(y / C);
      for (var r = 0; r <= 3; r++) for (var dy = -r; dy <= r; dy++) for (var dx = -r; dx <= r; dx++) {
        var i = mod(cy + dy, G) * G + mod(cx + dx, G); if (pre[i] === id) return i;
      }
      return -1;
    }
    if (!this._liPar || this._liPar.length !== n) { this._liPar = new Int32Array(n); this._liComp = new Int32Array(n); }   // נשמרים בין קריאות
    var S = near(L.sx, L.sy), E = near(L.ex, L.ey), q = this._queue, par = this._liPar.fill(-1), i, x, y, nb, k;
    if (S >= 0 && E >= 0) {
      var qh = 0, qt = 0; par[S] = S; q[qt++] = S;
      while (qh < qt && par[E] < 0) {
        i = q[qh++]; x = i % G; y = (i - x) / G;
        for (k = 0; k < 4; k++) {
          nb = k === 0 ? y * G + (x ? x - 1 : G - 1) : k === 1 ? y * G + (x < G - 1 ? x + 1 : 0) : k === 2 ? (y ? y - 1 : G - 1) * G + x : (y < G - 1 ? y + 1 : 0) * G + x;
          if (pre[nb] === id && par[nb] < 0) { par[nb] = i; q[qt++] = nb; }
        }
      }
      if (par[E] >= 0) { for (i = E; i !== S; i = par[i]) wall[i] = 2; wall[S] = 2; }
    }
    var comp = this._liComp.fill(-1), size = [], max = 0;
    for (var s0 = 0; s0 < n; s0++) {
      if (wall[s0] || comp[s0] >= 0) continue;
      var cid = size.length, h = 0, tq = 0, sz = 0; comp[s0] = cid; q[tq++] = s0;
      while (h < tq) {
        i = q[h++]; x = i % G; y = (i - x) / G; sz++;
        for (k = 0; k < 4; k++) {
          nb = k === 0 ? y * G + (x ? x - 1 : G - 1) : k === 1 ? y * G + (x < G - 1 ? x + 1 : 0) : k === 2 ? (y ? y - 1 : G - 1) * G + x : (y < G - 1 ? y + 1 : 0) * G + x;
          if (!wall[nb] && comp[nb] < 0) { comp[nb] = cid; q[tq++] = nb; }
        }
      }
      size.push(sz);
      if (sz > max) max = sz;
    }
    return function (c) { return !wall[c] && comp[c] >= 0 && size[comp[c]] < max; };
  };
  /* רכיבי קשירות של התאים שאינם של id (4 שכנים, עוטף). mark[i] = base + מס' רכיב */
  P.components = function (id) {
    var G = this.G, owner = this.owner, n = owner.length, mark = this._mark, q = this._queue;
    if (this._gen > 0x70000000) { mark.fill(0); this._gen = 0; }   // מניעת גלישת Int32 במשחקים ארוכים
    var base = this._gen + 1, count = 0, size = [];
    for (var s0 = 0; s0 < n; s0++) {
      if (owner[s0] === id || mark[s0] >= base) continue;
      var cid = base + count, qh = 0, qt = 0, sz = 0;
      mark[s0] = cid; q[qt++] = s0;
      while (qh < qt) {
        var i = q[qh++], x = i % G, y = (i - x) / G, nb; sz++;
        nb = y * G + (x ? x - 1 : G - 1); if (owner[nb] !== id && mark[nb] < base) { mark[nb] = cid; q[qt++] = nb; }
        nb = y * G + (x < G - 1 ? x + 1 : 0); if (owner[nb] !== id && mark[nb] < base) { mark[nb] = cid; q[qt++] = nb; }
        nb = (y ? y - 1 : G - 1) * G + x; if (owner[nb] !== id && mark[nb] < base) { mark[nb] = cid; q[qt++] = nb; }
        nb = (y < G - 1 ? y + 1 : 0) * G + x; if (owner[nb] !== id && mark[nb] < base) { mark[nb] = cid; q[qt++] = nb; }
      }
      size.push(sz); count++;
    }
    this._gen = base + count;
    return { count: count, size: size, base: base };
  };

  /* צעד לוגיקה אחד */
  P.step = function () {
    this.tickNo++;
    var ps = this.players, k, p, dt = this.DT, maxTurn = this.TURN * dt, v = this.SPEED * dt;
    var moving = [];
    for (k = 0; k < ps.length; k++) {
      p = ps[k];
      if (!p.alive) continue;
      p.px = p.x; p.py = p.y; p.ph = p.h;
      // v9.21 🪤 קפוא/ה במלכודת: בלי תנועה ובלי פנייה; השובל נשאר פתוח
      if (p.frozenUntil && this.tickNo < p.frozenUntil) { p.ux = p.x; p.uy = p.y; p.dead = null; continue; }
      var mt = p.ice ? maxTurn * ICE_TURN : maxTurn;   // v9.19 🧊 קרח: פנייה איטית יותר
      if (p.turnInput) p.target = p.h + p.turnInput * mt * 1.01;
      var d = angDiff(p.target, p.h);
      if (d > mt) d = mt; else if (d < -mt) d = -mt;
      p.h += d;
      if (p.h > Math.PI) p.h -= TAU; else if (p.h < -Math.PI) p.h += TAU;
      // 🧊 קרח: כיוון התנועה (mh) נגרר אחרי כיוון הדמות – החלקה/אינרציה בפניות
      var mv = p.h;
      if (p.ice) { if (p.mh == null) p.mh = p.h; p.mh += angDiff(p.h, p.mh) * ICE_GRIP; mv = p.mh; }
      else p.mh = p.h;
      var sv = v * (p.speedMul || 1);   // v9.5: חבילות הפתעה – האצה/האטה
      p.x += Math.cos(mv) * sv; p.y += Math.sin(mv) * sv;
      p.ux = p.px + Math.cos(mv) * sv; p.uy = p.py + Math.sin(mv) * sv;   // סוף מקטע התנועה, לא עטוף
      p.x = mod(p.x, this.W); p.y = mod(p.y, this.W);                       // עטיפה: אין קיר
      p.dead = null;
      moving.push(p);
    }
    // Pits precede other collisions/capture; a dead head cannot close a trail this tick.
    if (this.pitSystem) {
      this.pitSystem.tick(this);
      for (k = moving.length - 1; k >= 0; k--) if (!moving[k].alive) moving.splice(k, 1);
    }
    // v9.21 מצב מלכודת: מלכודות (קפיאה) ופצצות (פיצוץ) – רק בסולו/מארח
    if (this.itemSystem) {
      this.itemSystem.tick(this);
      for (k = moving.length - 1; k >= 0; k--) if (!moving[k].alive) moving.splice(k, 1);
    }
    // ראש בראש
    var H2 = this.HEADON * this.HEADON;
    for (var a = 0; a < moving.length; a++) for (var b = a + 1; b < moving.length; b++) {
      var A = moving[a], B = moving[b];
      if (A.dead || B.dead) continue;
      if (this.dist2(A.x, A.y, B.x, B.y) > H2) continue;
      var aHome = this.ownerAt(A.x, A.y) === A.id, bHome = this.ownerAt(B.x, B.y) === B.id;
      if (aHome && bHome) continue;
      if (aHome) B.dead = { killer: A, reason: 'head' };
      else if (bHome) A.dead = { killer: B, reason: 'head' };
      else if (A.trail.length > B.trail.length) A.dead = { killer: B, reason: 'head' };
      else if (B.trail.length > A.trail.length) B.dead = { killer: A, reason: 'head' };
      else { A.dead = { killer: B, reason: 'head' }; B.dead = { killer: A, reason: 'head' }; }
    }
    // פגיעה בשובלים (מרחק נקודה-מקטע)
    var hit2 = this.HIT * this.HIT, trailKills = [];
    for (k = 0; k < moving.length; k++) {
      p = moving[k];
      if (p.dead) continue;
      for (var j = 0; j < ps.length; j++) {
        var q = ps[j];
        if (!q.alive || !q.trail.length) continue;
        if (!this.boxNear(q, p, this.HIT + 0.5)) continue;
        if (q === p) {
          if (this.trailSegDist2(p, p.px, p.py, p.ux, p.uy, this.SELF_SKIP, false) < hit2) { p.dead = { killer: null, reason: 'self' }; break; }
        } else if (this.trailSegDist2(q, p.px, p.py, p.ux, p.uy, 0, true) < hit2) trailKills.push([q, p]);
      }
    }
    for (k = 0; k < moving.length; k++) { p = moving[k]; if (p.dead) this.kill(p, p.dead.killer, p.dead.reason); }
    for (k = 0; k < trailKills.length; k++) if (trailKills[k][1].alive) this.kill(trailKills[k][0], trailKills[k][1], 'trail');
    // שובל / כיבוש
    for (k = 0; k < moving.length; k++) {
      p = moving[k];
      if (!p.alive) continue;
      var home = this.ownerAt(p.x, p.y) === p.id;
      if (home) {
        if (p.trail.length) { var tl0 = p.trail.length; p.trail.push(p.trail[tl0 - 2] + this.wd(p.x - p.trail[tl0 - 2]), p.trail[tl0 - 1] + this.wd(p.y - p.trail[tl0 - 1])); this.capture(p); }
      } else {
        if (!p.trail.length) {
          p.trail.push(p.px, p.py); p.tb = [p.px, p.py, p.px, p.py];
          // v8: עוגן = התא שלי שממנו השובל יצא (המיקום הקודם, או שכן שלו)
          p.anchor = this.ownCellNear(p, p.px, p.py);
        }
        // נקודה חדשה "פרושה" ביחס לקודמת – השובל רציף גם כשחוצים את התפר
        var tl = p.trail.length, nx = p.trail[tl - 2] + this.wd(p.x - p.trail[tl - 2]), ny = p.trail[tl - 1] + this.wd(p.y - p.trail[tl - 1]);
        p.trail.push(nx, ny);
        var t = p.tb; if (nx < t[0]) t[0] = nx; if (ny < t[1]) t[1] = ny; if (nx > t[2]) t[2] = nx; if (ny > t[3]) t[3] = ny;
      }
    }
    this.pruneIslands();
    for (k = 0; k < ps.length; k++) { p = ps[k]; if (p.alive) { var pc = this.pct(p); if (pc > p.bestPct) p.bestPct = pc; } }
  };

  P.ownCellNear = function (p, x, y) {
    var C = this.CELL, G = this.G, cx = Math.floor(x / C), cy = Math.floor(y / C);
    for (var r = 0; r <= 2; r++) for (var dy = -r; dy <= r; dy++) for (var dx = -r; dx <= r; dx++) {
      var i = mod(cy + dy, G) * G + mod(cx + dx, G); if (this.owner[i] === p.id) return i;
    }
    return -1;
  };
  /* v8: איים. לכל שחקן שאיבד תאים בצעד הזה – משאירים רק את רכיב העוגן (4 שכנים, עוטף):
     בבית – הרכיב שמתחת לראש; בחוץ עם שובל – הרכיב שממנו השובל יצא. אם העוגן נכבש – הרכיב הגדול.
     כל שאר החלקים חוזרים להיות ניטרליים. */
  P.pruneIslands = function () {
    var lost = this._lost, removed = 0;
    for (var id = 1; id < lost.length; id++) {
      if (!lost[id]) continue;
      lost[id] = 0;
      var p = this.players[id - 1];
      if (p && this.counts[id] > 0) removed += this.pruneOne(p);
    }
    return removed;
  };
  P.pruneOne = function (p) {
    var id = p.id, o = this.owner, G = this.G, n = o.length, mark = this._mark, q = this._queue;
    var a = -1;
    if (!p.alive) a = -1;
    else if (!p.trail.length) { a = this.cellAt(p.x, p.y); if (o[a] !== id) a = this.ownCellNear(p, p.x, p.y); }
    else a = p.anchor != null && p.anchor >= 0 && o[p.anchor] === id ? p.anchor : -1;
    var self = this;
    function fill(s0, m) {
      var qh = 0, qt = 0; mark[s0] = m; q[qt++] = s0;
      while (qh < qt) {
        var i = q[qh++], x = i % G, y = (i - x) / G, nb;
        nb = y * G + (x ? x - 1 : G - 1); if (o[nb] === id && mark[nb] !== m) { mark[nb] = m; q[qt++] = nb; }
        nb = y * G + (x < G - 1 ? x + 1 : 0); if (o[nb] === id && mark[nb] !== m) { mark[nb] = m; q[qt++] = nb; }
        nb = (y ? y - 1 : G - 1) * G + x; if (o[nb] === id && mark[nb] !== m) { mark[nb] = m; q[qt++] = nb; }
        nb = (y < G - 1 ? y + 1 : 0) * G + x; if (o[nb] === id && mark[nb] !== m) { mark[nb] = m; q[qt++] = nb; }
      }
      return qt;
    }
    var keep;
    if (a >= 0) {
      keep = ++this._gen;
      if (fill(a, keep) === this.counts[id]) return 0;          // רכיב אחד – אין איים
    } else {
      // אין עוגן: הרכיב הגדול ביותר
      var base = this._gen + 1, best = 0, c = 0;
      for (var s0 = 0; s0 < n; s0++) if (o[s0] === id && mark[s0] < base) { var sz = fill(s0, base + c); if (sz > best) { best = sz; keep = base + c; } c++; }
      this._gen = base + c;
      if (c <= 1) return 0;
    }
    var removed = 0;
    for (var j = 0; j < n; j++) if (o[j] === id && mark[j] !== keep) { this.setOwner(j, 0); removed++; }
    this.events.push({ type: 'island', player: p, cells: removed });
    return removed;
  };

  /* סינון מהיר: האם מקטע התנועה של p קרוב לתיבה התוחמת של השובל של q (עם עטיפה) */
  P.boxNear = function (q, p, ext) {
    var tb = q.tb, W = this.W;
    var x0 = Math.min(tb[0], tb[0] + this.wd(q.x - tb[0])), x1 = Math.max(tb[2], tb[0] + this.wd(q.x - tb[0]));
    var y0 = Math.min(tb[1], tb[1] + this.wd(q.y - tb[1])), y1 = Math.max(tb[3], tb[1] + this.wd(q.y - tb[1]));
    if (x1 - x0 + 2 * ext >= W / 2 || y1 - y0 + 2 * ext >= W / 2) return true;   // שובל ארוך – בודקים הכול
    var cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    var ax = cx + this.wd(p.px - cx), ay = cy + this.wd(p.py - cy), bx = ax + (p.ux - p.px), by = ay + (p.uy - p.py);
    return !(Math.max(ax, bx) < x0 - ext || Math.min(ax, bx) > x1 + ext || Math.max(ay, by) < y0 - ext || Math.min(ay, by) > y1 + ext);
  };

  P.pct = function (p) { return 100 * this.counts[p.id] / (this.G * this.G); };
  /* v9.20 שליט היקום: שחקן חי שמחזיק ≥99.9% מהמפה (סעיף 22). מחזיר את השחקן או null */
  Game.RULER_FRAC = 0.999;
  P.ruler = function () {
    var need = Math.ceil(Game.RULER_FRAC * this.G * this.G);
    for (var k = 0; k < this.players.length; k++) { var p = this.players[k]; if (p.alive && !p.gone && this.counts[p.id] >= need) return p; }
    return null;
  };

  /* חיפוש התא הקרוב ביותר בשטח של השחקן (טבעות מתרחבות). מחזיר נקודה בעולם או null */
  P.nearestOwn = function (p, maxR) {
    var G = this.G, C = this.CELL, cx = Math.floor(p.x / C), cy = Math.floor(p.y / C), o = this.owner, id = p.id;
    maxR = Math.min(maxR || G, G >> 1);
    var best = null;
    for (var r = 1; r <= maxR; r++) {
      var bd = Infinity; best = null;
      for (var i = -r; i <= r; i++) {
        var pts = [[cx + i, cy - r], [cx + i, cy + r], [cx - r, cy + i], [cx + r, cy + i]];
        for (var k = 0; k < 4; k++) {
          var x = pts[k][0], y = pts[k][1];
          var wx = mod(x, G), wy = mod(y, G);
          if (o[wy * G + wx] === id) { var d = i * i; if (d < bd) { bd = d; best = [x, y]; } }
        }
      }
      // נקודה "פרושה" ליד השחקן (עלולה להיות מחוץ ל-[0,W) – משתמשים בהפרש עטוף)
      if (best) return { x: (best[0] + 0.5) * C, y: (best[1] + 0.5) * C };
    }
    return null;
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Game;
  else root.Game = Game;
})(this);

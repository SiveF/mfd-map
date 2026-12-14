/* map/mobile/drive.js - DRIVE: limmet mellan GPS, vagnatet (roadnet.js), fartmodellen (rdev.js) och kartan.
     const D = MapDrive(view, { tilejson, dem: { url }, P, fmtKm(m) -> text })
     const D = MapDrive(view, { ..., onRoad() })   onRoad: aktiv vag matchad (vagnamnet kan ha bytts)
     D.fix(gps.pos())      -> hamtar mittrutan, matchar aktiv vag, sedan grannrutorna och RDEV/DEND i egna slingor
     D.setRdev(b) / D.rdev(), D.setRange(m) / D.range() (RDEV:s langd framat), D.setDend(b) / D.dend(), D.roadName() -> 'ref  namn' | '', D.clear()
   Lagren 'rdev' och 'dend' laggs till i vyn dar MapDrive skapas (under ortnamnen).
   ponytail: allt kor i appens trad (vald losning). Mellan varje vektorruta som laggs in i grafen
   lamnas tradens tur (setTimeout 0); Web Worker om det anda hackar. */
(function(root){
  'use strict';
  var Z = 14, EXT = 4096;
  var AHEAD_M = 750;            // RDEV ritas sa har langt fram (D.setRange, OPTN RNG)
  var TAIL_M = 150;             // provas 150 m langre an det som ritas (sikten krymper till 0 dar provet slutar);
                                // tar datan slut (ruta saknas) ritas inte de sista 150 m
  var STEP_M = 10;              // prov var 10:e m
  var DEM_Z = 15;               // z15 (ca 5 m/px) racker for kron; z16 ar fyra ganger sa manga rutor
  var VT_TILES = 60;            // egen vektorcache (appens delas av lagren)
  var GRAPH_TILES = 300;        // fler rutor i grafen = borja om (minne pa iOS)
  var RDEV_MAX_AGE_MS = 10000;  // aldre RDEV ritas inte (en hojd eller ruta som drojer: hellre inget an fel)
  var UNPAVED_IF_EMPTY = { minor: 1, tertiary: 1, service: 1, track: 1 };   // okand belaggning = grus pa dessa
  var LEVEL = { bridge: 1, tunnel: 1 };   // bro/tunnel: hojddatan ser marken under/over vagen - rak hojd i stallet
  var PT_CACHE = 4000;          // hojd + skog per avrundad punkt
  var PT_ROUND = 16;            // enheter (ca 5 m) - avrundningen i cachen
  var DEND_ZOOM = 13, DEND_PX = 30;
  var DEND_MIN_M = 50;          // kortare aterv.gard (uppfartsstump) ritas inte - siffran sager inget
  var DEND_CACHE = 2000;        // resultat per korsning, overlever ny graf och ny aktiv vag (bara D.clear tommer)

  var tick = function(v){ return new Promise(function(r){ setTimeout(r, 0, v); }); };

  // Stracka (m) som far ritas av provet pts (G.ahead over ahead + TAIL_M). Hela provet: ahead. Slutar det tidigt
  // vid en klippt kantnod (grannrutan saknas, vagen fortsatter) ritas inte sista TAIL_M - sikten ar falskt kort dar.
  // Bara en riktig aterv.gard (slutnoden har ingen annan kant och ar inte klippt) behaller sin laga fart: dar maste
  // man stanna. Annat stopp (klippt, eller promenaden har gatt alla kanter, t.ex. runt en namngiven rondell) = trimma.
  function drawLen(G, pts, ahead){
    var last = pts[pts.length - 1];
    if (ahead == null) ahead = AHEAD_M;
    if (!last) return 0;
    if (last.s >= ahead + TAIL_M - 1e-6) return ahead;
    // slutnoden = den ande av sista kanten som ligger langst fram i fardriktningen (forra provet -> sista)
    var e = G.edges[last.edge], A = G.nodes.get(e.a), B = G.nodes.get(e.b), q = pts[pts.length - 2] || last;
    var fwd = function(n){ return (n.X - last.X) * (last.X - q.X) + (n.Y - last.Y) * (last.Y - q.Y); };
    var n = fwd(A) > fwd(B) ? A : B, dead = n.edges.length === 1 && !n.clip;
    return Math.max(0, Math.min(ahead, dead ? last.s : last.s - TAIL_M));
  }

  function gravel(e){ return e.surface === 'unpaved' || (!e.surface && !!UNPAVED_IF_EMPTY[e.cls]); }

  // bro/tunnel (lev[i]): hojden gar rakt mellan narmaste kanda vaghojd fore och efter; bara ena sidan = den hojden.
  // Ingen kand hojd pa nagon sida = null (ritas inte). Ingen skog pa en bro eller i en tunnel.
  function levelBrunnels(prof, lev){
    for (var i = 0; i < prof.length; i++){
      if (!lev[i]) continue;
      var j = i; while (j < prof.length && lev[j]) j++;      // i..j-1 = bron
      var a = prof[i - 1], b = prof[j], za = a && a.z != null ? a.z : null, zb = b && b.z != null ? b.z : null;
      for (var k = i; k < j; k++){
        var t = a && b ? (prof[k].s - a.s) / (b.s - a.s) : 0;
        prof[k].z = za != null && zb != null ? za + (zb - za) * t : za != null ? za : zb;
        prof[k].wood = false;
      }
      i = j - 1;
    }
    return prof;
  }

  // forsta prov i rd att rita: prov med kortare stracka an bilen kort sedan rd:s start (matchad position X,Y
  // projicerad pa provlinjen) hoppas over, inget ritas bakom bilen. -1 = rd for gammalt, rita inget.
  function rdStart(rd, X, Y, now){
    if (!rd || !(now - rd.t <= RDEV_MAX_AGE_MS)) return -1;
    var p = rd.pts, bd = Infinity, trav = 0, i;
    for (i = 0; i + 1 < p.length; i++){
      var dx = p[i + 1].X - p[i].X, dy = p[i + 1].Y - p[i].Y, l2 = dx * dx + dy * dy;
      var t = l2 ? Math.max(0, Math.min(1, ((X - p[i].X) * dx + (Y - p[i].Y) * dy) / l2)) : 0;
      var d = Math.hypot(X - p[i].X - dx * t, Y - p[i].Y - dy * t);
      if (d < bd){ bd = d; trav = p[i].s + (p[i + 1].s - p[i].s) * t; }
    }
    for (i = 0; i < p.length && p[i].s < trav - 1e-6; i++);
    return i;
  }

  // jamn-udda punkt-i-polygon over alla ringar (halen ar egna ringar)
  function inRings(rings, x, y){
    var inside = false;
    rings.forEach(function(r){
      for (var i = 0, j = r.length - 2; i + 1 < r.length; j = i, i += 2){
        var xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
      }
    });
    return inside;
  }

  // DEND for en korsning j ({ key, edge, k = cachenyckel }). Svaret cachas bara nar det inte beror pa en ruta
  // som inte gick att hamta (offline: prova igen senare) eller pa ett avbrott. maxM, maxTiles och
  // tillbaka-till-aktiva-vagen ar bestamda svar och cachas.
  async function dendSearch(cache, G, j, act, load, alive){
    var failed = false;
    var need = function(tx, ty){
      if (!alive()) return Promise.resolve(false);
      return load(tx, ty).then(function(ok){ if (!ok && alive()) failed = true; return ok; });
    };
    var r = await root.MapRoadNet.deadEnd(G, j.key, j.edge, act, need, { alive: alive });
    if (!failed && alive()){
      cache.set(j.k, r);
      if (cache.size > DEND_CACHE) cache.delete(cache.keys().next().value);
    }
    return r;
  }

  function MapDrive(view, o){
    var RN = root.MapRoadNet, vt = root.MapVT(o.tilejson, Z, VT_TILES);
    var G, M, nTiles, gen = 0, dGen = 0;
    var on = { rdev: false, dend: false }, at = null, road = null, rd = null, lastPos = null;
    var want = null, busy = false, aBusy = false, aAgain = false, dBusy = false, dAgain = false, dj = [], dcache = new Map();
    var pcache = new Map(), woodOf = new WeakMap();

    function reset(){ G = RN.graph(); M = RN.matcher(G); nTiles = 0; at = null; road = null; rd = null; gen++; dendReset(); }
    function dendReset(){ dGen++; dj = []; }                // avbryter sokningen; resultaten ligger kvar
    reset();

    // vektorruta in i grafen. true = finns (aven tom), false = gick inte att hamta
    function load(tx, ty){
      if (G.hasTile(tx, ty)) return Promise.resolve(true);
      var G0 = G;
      return vt.get(Z, tx, ty).then(function(t){
        if (G0 === G && !G.hasTile(tx, ty)){
          // MVT-lagren avkodas forst nar de efterfragas - addTile laser bara redan avkodade
          if (t) ['transportation', 'transportation_name'].forEach(function(n){ root.MapMvt.features(t, n); });
          G.addTile(tx, ty, t); nTiles++;
        }
        return tick(G0 === G);
      }, function(){ return false; });
    }

    // ---- skog och hojd per punkt ----
    function woods(tile){
      var w = woodOf.get(tile);
      if (!w){
        w = root.MapMvt.features(tile, 'landcover').filter(function(f){ return f.type === 3 && f.props.class === 'wood'; }).map(function(f){
          var b = [Infinity, Infinity, -Infinity, -Infinity];
          f.rings.forEach(function(r){ for (var i = 0; i + 1 < r.length; i += 2){
            b[0] = Math.min(b[0], r[i]); b[1] = Math.min(b[1], r[i + 1]); b[2] = Math.max(b[2], r[i]); b[3] = Math.max(b[3], r[i + 1]); } });
          return { b: b, rings: f.rings };
        });
        woodOf.set(tile, w);
      }
      return w;
    }
    function inWood(tile, X, Y, tx, ty){
      if (!tile) return false;
      var w = woods(tile), k = (tile.landcover ? tile.landcover.extent : EXT) / EXT, x = (X - tx * EXT) * k, y = (Y - ty * EXT) * k;
      return w.some(function(f){ return x >= f.b[0] && x <= f.b[2] && y >= f.b[1] && y <= f.b[3] && inRings(f.rings, x, y); });
    }
    // { z, wood } eller null (hojd eller ruta saknas: punkten ritas inte, och provas igen nasta fix)
    function pointData(X, Y){
      var key = Math.round(X / PT_ROUND) + ',' + Math.round(Y / PT_ROUND), c = pcache.get(key);
      if (c) return Promise.resolve(c);
      var ll = RN.toLonLat(X, Y), tx = Math.floor(X / EXT), ty = Math.floor(Y / EXT);
      return Promise.all([root.MapDem.sample(o.dem.url, DEM_Z, ll.lat, ll.lon), vt.get(Z, tx, ty)]).then(function(r){
        if (r[0] == null || !isFinite(r[0])) return null;
        c = { z: r[0], wood: inWood(r[1], X, Y, tx, ty) };
        pcache.set(key, c);
        if (pcache.size > PT_CACHE) pcache.delete(pcache.keys().next().value);
        return c;
      }, function(){ return null; });
    }

    // ---- RDEV ----
    async function rdevCalc(a, lat){
      var ah = AHEAD_M, pts = G.ahead(a, ah + TAIL_M, STEP_M), lim = drawLen(G, pts, ah), mpu = RN.metersPerUnit(lat), tl = {};
      pts.forEach(function(p){ tl[Math.floor(p.X / EXT) + ',' + Math.floor(p.Y / EXT)] = 1; });
      // klass och belaggning fore forsta await: D.clear() kan byta grafen medan vi vantar
      var cls = pts.map(function(p){ return G.edges[p.edge].cls; });
      var lev = pts.map(function(p){ return !!LEVEL[G.edges[p.edge].brunnel]; });
      var grv = pts.map(function(p){ return gravel(G.edges[p.edge]); });
      for (var t in tl){                                   // skogen avkodas en ruta per macrotask, inte alla i utspridningen
        var xy = t.split(','), tile = await vt.get(Z, +xy[0], +xy[1]).catch(function(){ return null; });
        if (tile && !woodOf.has(tile)){ woods(tile); await tick(); }
      }
      var q = await Promise.all(pts.map(function(p){ return pointData(p.X, p.Y); }));
      var prof = levelBrunnels(pts.map(function(p, i){ return { x: p.X * mpu, y: p.Y * mpu, s: p.s, z: q[i] ? q[i].z : null, wood: !!(q[i] && q[i].wood) }; }), lev);
      return { pts: pts.map(function(p){ var l = RN.toLonLat(p.X, p.Y); return { lon: l.lon, lat: l.lat, s: p.s, X: p.X, Y: p.Y }; }),
               g: root.MapRdev.geom(prof, cls), gravel: grv, lim: lim };
    }

    // ---- en fix i taget; kommer fler medan vi raknar galler bara den senaste ----
    async function step(p){
      var my = gen, g = RN.toGlobal(p.lon, p.lat), tx = Math.floor(g.X / EXT), ty = Math.floor(g.Y / EXT);
      if (nTiles > GRAPH_TILES){ reset(); my = gen; }
      await load(tx, ty);                                  // mittrutan forst: vagnamnet direkt
      if (my !== gen) return;
      at = M.update({ X: g.X, Y: g.Y, heading: p.moving === false ? null : p.heading });   // still = ingen kurs
      var r = M.road();
      if (r !== road){ road = r; dendReset(); }
      if (o.onRoad) o.onRoad();
      view.redraw();
      aheadRun();
      if (on.dend) dendRun();
    }
    // grannrutorna och RDEV i egen slinga (som DEND): en ruta eller hojd som drojer haller aldrig upp matchningen
    async function aheadStep(){
      var my = gen, p = lastPos;
      if (!p) return;
      var g = RN.toGlobal(p.lon, p.lat), tx = Math.floor(g.X / EXT), ty = Math.floor(g.Y / EXT);
      for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++){
        await load(tx + dx, ty + dy);
        if (my !== gen) return;
      }
      if (on.dend) dendRun();
      if (!on.rdev || !at || !at.known){ rd = null; view.redraw(); return; }   // okand riktning: ingen RDEV
      var res = await rdevCalc(at, p.lat);
      if (my !== gen || !on.rdev) return;
      res.t = Date.now(); rd = res;
      view.redraw();
    }
    async function aheadRun(){
      if (aBusy){ aAgain = true; return; }
      aBusy = true;
      try { do { aAgain = false; await aheadStep(); } while (aAgain); }
      finally { aBusy = false; }
    }
    async function run(){
      busy = true;
      try { while (want){ var p = want; want = null; await step(p); } }
      finally { busy = false; }
    }

    // ---- DEND ----
    // vyns ruta i z14-enheter (vriden vy: hornens yttergrans), skalad s ganger kring mitten
    function viewBox(s){
      var c = [[0, 0], [view.w, 0], [0, view.h], [view.w, view.h]].map(function(q){
        var l = view.toLonLat(q[0], q[1]); return RN.toGlobal(l.lon, l.lat); });
      var X0 = Math.min.apply(null, c.map(function(q){ return q.X; })), X1 = Math.max.apply(null, c.map(function(q){ return q.X; }));
      var Y0 = Math.min.apply(null, c.map(function(q){ return q.Y; })), Y1 = Math.max.apply(null, c.map(function(q){ return q.Y; }));
      var cx = (X0 + X1) / 2, cy = (Y0 + Y1) / 2, hx = (X1 - X0) / 2 * s, hy = (Y1 - Y0) / 2 * s;
      return { X0: cx - hx, X1: cx + hx, Y0: cy - hy, Y1: cy + hy };
    }
    function inBox(n, b){ return n.X >= b.X0 && n.X <= b.X1 && n.Y >= b.Y0 && n.Y <= b.Y1; }
    async function dendStep(){
      var my = dGen;
      if (!on.dend || !at || view.zoom < DEND_ZOOM) return;
      // aktiva vagen i en dubbelt sa stor ruta: kedjans ande vid vyns kant ar ingen sidovag
      var box = viewBox(1), act = G.chain(at, viewBox(2)), e = G.edges[at.edge], A = G.nodes.get(e.a), B = G.nodes.get(e.b);
      var car = RN.toGlobal(lastPos.lon, lastPos.lat), dx = (B.X - A.X) * at.dir, dy = (B.Y - A.Y) * at.dir, dl = Math.hypot(dx, dy) || 1;
      var ahead = function(n){ var s = ((n.X - car.X) * dx + (n.Y - car.Y) * dy) / dl; return s >= 0 ? s : 1e12 - s; };   // framat forst
      // cachenyckel ur nodnycklar (globala koordinater) - samma i varje graf: korsning > sidovagens forsta nod
      dj = RN.junctions(G, act).filter(function(j){ return inBox(G.nodes.get(j.key), box); })
        .map(function(j){ var f = G.edges[j.edge]; j.k = j.key + '>' + (f.a === j.key ? f.b : f.a); return j; })
        .sort(function(a, b){ return ahead(G.nodes.get(a.key)) - ahead(G.nodes.get(b.key)); });
      var alive = function(){ return my === dGen; };
      for (var i = 0; i < dj.length; i++){
        if (dcache.has(dj[i].k)) continue;
        await dendSearch(dcache, G, dj[i], act, load, alive);
        if (my !== dGen) return;
        view.redraw();
        if (dAgain) return;                                // ny fix: ny lista, narmast forst
      }
    }
    async function dendRun(){
      if (dBusy){ dAgain = true; return; }
      dBusy = true;
      try { do { dAgain = false; await dendStep(); } while (dAgain); }
      finally { dBusy = false; }
    }

    // ---- lagren ----
    view.addLayer({ id: 'rdev', visible: true, status: '', draw: function(ctx, v){
      if (!on.rdev || !rd || !at || !at.known) return;
      var e = G.edges[at.edge], A = G.nodes.get(e.a), B = G.nodes.get(e.b);
      var i0 = rdStart(rd, A.X + (B.X - A.X) * at.t, A.Y + (B.Y - A.Y) * at.t, Date.now());
      if (i0 < 0) return;
      var ps = rd.pts.map(function(p){ return v.toScreen(p.lon, p.lat); });
      var sp = lastPos && lastPos.speed > 0 ? lastPos.speed : 0;   // farten nu: fargen foljer gasen direkt
      ctx.save();
      ctx.lineCap = 'square';
      [[9, null], [7, true]].forEach(function(pass){                 // forst 1 px svart kant, sedan farg
        ctx.lineWidth = pass[0];
        for (var i = i0; i + 1 < ps.length && rd.pts[i + 1].s <= rd.lim + 1e-6; i++){
          if (rd.g[i] == null) continue;                              // okand hojd inom sikten: rita inget
          ctx.strokeStyle = pass[1] ? root.MapRdev.color(root.MapRdev.force(sp, rd.g[i]), o.P, rd.gravel[i]) : o.P.bg;
          ctx.beginPath(); ctx.moveTo(ps[i].x, ps[i].y); ctx.lineTo(ps[i + 1].x, ps[i + 1].y); ctx.stroke();
        }
      });
      ctx.restore();
    } });
    view.addLayer({ id: 'dend', visible: true, status: '', draw: function(ctx, v){
      if (!on.dend || v.zoom < DEND_ZOOM) return;
      ctx.save();
      ctx.font = '17px ViperDisplay'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
      dj.forEach(function(j){
        var r = dcache.get(j.k), e = G.edges[j.edge];
        if (!r || !r.dead || r.len < DEND_MIN_M || !e) return;
        var n = G.nodes.get(j.key), m = G.nodes.get(e.a === j.key ? e.b : e.a);
        var a = RN.toLonLat(n.X, n.Y), b = RN.toLonLat(m.X, m.Y), p = v.toScreen(a.lon, a.lat), q = v.toScreen(b.lon, b.lat);
        var ux = q.x - p.x, uy = q.y - p.y, l = Math.hypot(ux, uy);
        if (!l) return;
        ux /= l; uy /= l;
        // ponytail: strecket gar rakt langs sidovagens forsta kant, foljer inte kurvor inom 30 px
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x + ux * DEND_PX, p.y + uy * DEND_PX);
        ctx.lineWidth = 7; ctx.strokeStyle = o.P.bg; ctx.stroke();
        ctx.lineWidth = 5; ctx.strokeStyle = o.P.magenta; ctx.stroke();
        var t = o.fmtKm(r.len), tx = p.x + ux * (DEND_PX + 14), ty = p.y + uy * (DEND_PX + 14);
        ctx.lineWidth = 4; ctx.strokeStyle = o.P.bg; ctx.strokeText(t, tx, ty);
        ctx.fillStyle = o.P.magenta; ctx.fillText(t, tx, ty);
      });
      ctx.restore();
    } });

    var D = {
      fix: function(pos){
        if (!pos) return;
        lastPos = want = pos;
        if (!busy) run();
      },
      setRdev: function(b){ on.rdev = !!b; if (!on.rdev) rd = null; else if (lastPos) D.fix(lastPos); view.redraw(); },
      rdev: function(){ return on.rdev; },
      setRange: function(m){ AHEAD_M = m; if (on.rdev && lastPos) aheadRun(); },
      range: function(){ return AHEAD_M; },
      setDend: function(b){ on.dend = !!b; if (!on.dend) dendReset(); else dendRun(); view.redraw(); },
      dend: function(){ return on.dend; },
      roadName: function(){
        var e = at && G.edges[at.edge];
        return e ? [e.ref, e.name].filter(Boolean).join('  ') : '';
      },
      clear: function(){ want = lastPos = null; reset(); dcache.clear(); view.redraw(); },   // ny graf: avbryter allt, frigor minnet
    };
    return D;
  }
  MapDrive.drawLen = drawLen;
  MapDrive.dendSearch = dendSearch;
  MapDrive.rdStart = rdStart;
  MapDrive.levelBrunnels = levelBrunnels;
  MapDrive.gravel = gravel;
  MapDrive.VT_Z = Z; MapDrive.DEM_Z = DEM_Z;    // OFFL sparar vagar och hojd pa just dessa nivaer

  root.MapDrive = MapDrive;
})(typeof window !== 'undefined' ? window : globalThis);

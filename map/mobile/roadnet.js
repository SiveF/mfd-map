/* map/mobile/roadnet.js - DRIVE: vagnat ur vektorrutor (OpenMapTiles-lagret transportation).
   Koordinater: z14-varldspixlar x 4096 (heltal i noder). Nodnyckel = 'X,Y'.
     MapRoadNet.drivable(props), .toGlobal(lon, lat), .toLonLat(X, Y), .metersPerUnit(lat)
     MapRoadNet.graph() -> G: addTile(tx, ty, tile), hasTile(tx, ty), road(edge), nodes, edges
   Linjer klipps vid rutans kant och far en kantnod dar (samma punkt i bada rutorna). Kantnod = clip:true
   sa lange nagon ruta som delar punkten saknas: vagen fortsatte i en ruta vi inte har, ingen aterv.gard.
   ponytail: namn kopplas bara nar BADA kantandarna ligger pa samma namnlinje. */
(function(root){
  var Z = 14, EXT = 4096, N = Math.pow(2, Z) * EXT;
  var BAD_CLASS = { path: 1, footway: 1, cycleway: 1, steps: 1, bridleway: 1, pier: 1, rail: 1, transit: 1, ferry: 1, aerialway: 1 };
  var BORDER_SNAP = 8;   // enheter (ca 1-5 m): kantnoder pa samma rutkant inom detta slas ihop
  var BAD_SERVICE = { driveway: 1, parking_aisle: 1 };
  // enheter (ca 0,6 m): vagande sa nara en annan vag = korsning vars gemensamma horn rutan forenklade bort
  // (riktig z14-ruta i Jonkoping: 115 av 207 vagandar). Kanten delas dar och andan kopplas dit.
  var JOIN_UNITS = 2;

  function drivable(p){
    p = p || {};
    return !!p.class && !BAD_CLASS[p.class] && !(p.class === 'service' && BAD_SERVICE[p.service]);
  }
  function toGlobal(lon, lat){
    var s = Math.sin(lat * Math.PI / 180);
    return { X: (lon + 180) / 360 * N, Y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * N };
  }
  function toLonLat(X, Y){
    return { lon: X / N * 360 - 180, lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * Y / N))) * 180 / Math.PI };
  }
  function metersPerUnit(lat){ return 40075016.686 * Math.cos(lat * Math.PI / 180) / N; }
  function key(X, Y){ return X + ',' + Y; }

  function graph(){
    var G = { nodes: new Map(), edges: [] }, tiles = {}, pairs = new Map(), lines = {};   // tiles: ruta -> dess kantindex
    function pairKey(a, b){ return a < b ? a + '|' + b : b + '|' + a; }
    // punkt pa en rutkant: lagg den pa en befintlig kantnod pa samma kant inom BORDER_SNAP
    // (rutorna avrundar sina klippningar var for sig)
    function snap(c){
      var v = c[0] % EXT === 0, ln = v ? 'x' + c[0] : c[1] % EXT === 0 ? 'y' + c[1] : null, along = v ? c[1] : c[0];
      if (!ln) return c;
      var best = (lines[ln] || []).filter(function(o){ return Math.abs(o - along) <= BORDER_SNAP; })
        .sort(function(o, q){ return Math.abs(o - along) - Math.abs(q - along); })[0];
      return best === undefined ? c : v ? [c[0], best] : [best, c[1]];
    }
    function node(X, Y, clip){
      var k = key(X, Y), n = G.nodes.get(k);
      if (!n){
        G.nodes.set(k, n = { X: X, Y: Y, edges: [], clip: false });
        var ln = X % EXT === 0 ? 'x' + X : Y % EXT === 0 ? 'y' + Y : null;
        if (ln) (lines[ln] = lines[ln] || []).push(X % EXT === 0 ? Y : X);
      }
      if (clip) n.clip = true;
      return n;
    }
    G.hasTile = function(tx, ty){ return !!tiles[tx + ',' + ty]; };
    G.road = function(e){ return e.name || e.ref ? (e.name || '') + '|' + (e.ref || '') : ''; };
    G.addTile = function(tx, ty, tile){
      var x0 = tx * EXT, y0 = ty * EXT, x1 = x0 + EXT, y1 = y0 + EXT, i;
      var mine = tiles[tx + ',' + ty] = [], touched = {};
      function feats(name){
        var L = tile && tile[name];
        return L && L.feats ? L.feats.filter(function(f){ return f.rings && (f.type === 2 || f.type === undefined); }) : [];
      }
      function pts(f){ return f.rings.map(function(r){
        var o = []; for (var j = 0; j + 1 < r.length; j += 2) o.push([Math.round(x0 + r[j]), Math.round(y0 + r[j + 1])]); return o; }); }
      var names = feats('transportation_name').map(function(f){
        var s = {}; pts(f).forEach(function(r){ r.forEach(function(p){ s[key(p[0], p[1])] = 1; }); });
        return { set: s, name: (f.props || {}).name || '', ref: (f.props || {}).ref || '' };
      });
      function inside(p){ return p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1; }
      // Liang-Barsky: p-q klippt mot rutan -> [t0, t1] eller null
      function clipT(p, q){
        var t0 = 0, t1 = 1, d = [q[0] - p[0], q[1] - p[1]], lo = [x0, y0], hi = [x1, y1];
        for (var c = 0; c < 2; c++){
          if (d[c] === 0){ if (p[c] < lo[c] || p[c] > hi[c]) return null; continue; }
          var ta = (lo[c] - p[c]) / d[c], tb = (hi[c] - p[c]) / d[c];
          if (ta > tb){ var t = ta; ta = tb; tb = t; }
          t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
          if (t0 > t1) return null;
        }
        return [t0, t1];
      }
      var border = {};                                      // grannvagens knutar vi rort vid rutans kant
      feats('transportation').forEach(function(f){
        var pr = f.props || {};
        if (!drivable(pr)) return;
        pts(f).forEach(function(r){
          for (var j = 0; j + 1 < r.length; j++){
            var p = r[j], q = r[j + 1];
            if (p[0] === q[0] && p[1] === q[1]) continue;
            var ka = key(p[0], p[1]), kb = key(q[0], q[1]);
            var nm = names.find(function(s){ return s.set[ka] && s.set[kb]; });
            if (p[0] > q[0] || (p[0] === q[0] && p[1] > q[1])){ var sw = p; p = q; q = sw; }   // samma klippning i bada rutorna
            var tt = clipT(p, q);
            if (!tt) continue;                              // helt utanfor (bufferten)
            var c0 = [Math.round(p[0] + (q[0] - p[0]) * tt[0]), Math.round(p[1] + (q[1] - p[1]) * tt[0])],
                c1 = [Math.round(p[0] + (q[0] - p[0]) * tt[1]), Math.round(p[1] + (q[1] - p[1]) * tt[1])];
            var o0 = !inside(p), o1 = !inside(q);           // andpunkt i bufferten: vagen fortsatter utanfor rutan
            c0 = snap(c0); c1 = snap(c1);
            if (o0) border[key(c0[0], c0[1])] = 1;
            if (o1) border[key(c1[0], c1[1])] = 1;
            var pk = pairKey(key(c0[0], c0[1]), key(c1[0], c1[1]));
            if (c0[0] === c1[0] && c0[1] === c1[1]) continue;
            if (pairs.has(pk)){
              var old = G.edges[pairs.get(pk)];
              if (nm && !old.name && !old.ref){ old.name = nm.name; old.ref = nm.ref; }
              continue;
            }
            var a = node(c0[0], c0[1], o0), b = node(c1[0], c1[1], o1);
            var lat = toLonLat(0, (c0[1] + c1[1]) / 2).lat;
            var edge = { a: key(c0[0], c0[1]), b: key(c1[0], c1[1]), len: Math.hypot(c0[0] - c1[0], c0[1] - c1[1]) * metersPerUnit(lat),
                         cls: pr.class, surface: pr.surface || '', name: nm ? nm.name : '', ref: nm ? nm.ref : '', brunnel: pr.brunnel || '' };
            var idx = G.edges.length; G.edges.push(edge); pairs.set(pk, idx); mine.push(idx);
            a.edges.push(idx); b.edges.push(idx); touched[edge.a] = touched[edge.b] = 1;
          }
        });
      });
      // kantnod: klippt bara sa lange nagon ruta som delar punkten saknas
      Object.keys(border).forEach(function(k){
        var n = G.nodes.get(k); if (!n) return;
        var xs = n.X % EXT ? [Math.floor(n.X / EXT)] : [n.X / EXT - 1, n.X / EXT],
            ys = n.Y % EXT ? [Math.floor(n.Y / EXT)] : [n.Y / EXT - 1, n.Y / EXT];
        n.clip = xs.some(function(x){ return ys.some(function(y){ return !G.hasTile(x, y); }); });
      });
      // vagande (grad 1, ej klippt) inom JOIN_UNITS fran en kant som inte ror den eller dess granne: korsning
      // ponytail: bara rutans egna kanter (en ande vid rutkanten mot grannrutans vag kopplas inte); andar x kanter med boxfilter
      Object.keys(touched).forEach(function(k){
        var n = G.nodes.get(k);
        if (n.edges.length !== 1 || n.clip) return;
        var own = G.edges[n.edges[0]], nb = own.a === k ? own.b : own.a, hit = null;
        for (var m = 0; m < mine.length; m++){
          var e = G.edges[mine[m]];
          if (e.a === k || e.b === k || e.a === nb || e.b === nb) continue;
          var A = G.nodes.get(e.a), B = G.nodes.get(e.b);
          if (Math.min(A.X, B.X) - JOIN_UNITS > n.X || Math.max(A.X, B.X) + JOIN_UNITS < n.X ||
              Math.min(A.Y, B.Y) - JOIN_UNITS > n.Y || Math.max(A.Y, B.Y) + JOIN_UNITS < n.Y) continue;
          var dx = B.X - A.X, dy = B.Y - A.Y, l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, ((n.X - A.X) * dx + (n.Y - A.Y) * dy) / l2)) : 0;
          var d = Math.hypot(n.X - A.X - dx * t, n.Y - A.Y - dy * t);
          if (d <= JOIN_UNITS && (!hit || d < hit.d)) hit = { i: mine[m], d: d, X: Math.round(A.X + dx * t), Y: Math.round(A.Y + dy * t) };
        }
        if (!hit) return;
        var j = split(hit.i, hit.X, hit.Y);
        if (j !== k) add(n, G.nodes.get(j), own);         // kort kant med sidovagens egenskaper
      });
      function elen(A, B){ return Math.hypot(A.X - B.X, A.Y - B.Y) * metersPerUnit(toLonLat(0, (A.Y + B.Y) / 2).lat); }
      function add(A, B, props){
        var e = Object.assign({}, props, { a: key(A.X, A.Y), b: key(B.X, B.Y), len: elen(A, B) }), idx = G.edges.length;
        G.edges.push(e); pairs.set(pairKey(e.a, e.b), idx); mine.push(idx); A.edges.push(idx); B.edges.push(idx);
      }
      // dela kant ei i heltalspunkten X,Y: a-b blir a-k (samma index) + k-b. -> nodnyckel k
      function split(ei, X, Y){
        var e = G.edges[ei], k = key(X, Y);
        if (k === e.a || k === e.b) return k;
        var n = node(X, Y, false), B = G.nodes.get(e.b);
        B.edges.splice(B.edges.indexOf(ei), 1);
        add(n, B, e);
        e.b = k; e.len = elen(G.nodes.get(e.a), n); n.edges.push(ei); pairs.set(pairKey(e.a, k), ei);
        return k;
      }
    };
    // ---- aktiv vag och vagen framat ----
    function bearing(ax, ay, bx, by){ return Math.atan2(bx - ax, -(by - ay)) * 180 / Math.PI; }   // kompass: 0 = norr (-Y), 90 = ost
    function angDiff(a, b){ return Math.abs(((a - b) % 360 + 540) % 360 - 180); }
    function ends(e){ return [G.nodes.get(e.a), G.nodes.get(e.b)]; }
    // narmaste punkt pa kanter inom maxM (valfritt filter), bara kanter vars riktning ligger inom 45 grader fran kursen
    // Letar bara i 3x3 rutor runt punkten (kantindex per ruta).
    // ponytail: maxM over en ruta (ca 1,3 km) ser inte langre an grannrutorna; storre ring om nagon behover det
    function best(X, Y, maxM, h, ok){
      var mpu = metersPerUnit(toLonLat(X, Y).lat), res = null, r = maxM / mpu, tx = Math.floor(X / EXT), ty = Math.floor(Y / EXT), ix = [];
      for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) ix = ix.concat(tiles[(tx + dx) + ',' + (ty + dy)] || []);
      ix.forEach(function(i){
        var e = G.edges[i];
        var nn = ends(e), A = nn[0], B = nn[1];
        if (Math.min(A.X, B.X) - r > X || Math.max(A.X, B.X) + r < X || Math.min(A.Y, B.Y) - r > Y || Math.max(A.Y, B.Y) + r < Y) return;
        if (ok && !ok(e)) return;
        var dx = B.X - A.X, dy = B.Y - A.Y, l2 = dx * dx + dy * dy;
        var t = l2 ? Math.max(0, Math.min(1, ((X - A.X) * dx + (Y - A.Y) * dy) / l2)) : 0;
        var d = Math.hypot(X - (A.X + dx * t), Y - (A.Y + dy * t)) * mpu;
        if (d > maxM || (res && d >= res.dist)) return;
        var dir = 1;
        if (h != null){
          var th = bearing(A.X, A.Y, B.X, B.Y);
          if (angDiff(th, h) <= 45) dir = 1; else if (angDiff(th + 180, h) <= 45) dir = -1; else return;
        }
        res = { edge: i, t: t, dist: d, dir: dir };
      });
      return res;
    }
    G.nearest = function(X, Y, maxM, h, ok){ return best(X, Y, maxM, h, ok); };   // ok = valfritt kantfilter
    function pointAt(e, t){ var nn = ends(e); return { X: nn[0].X + (nn[1].X - nn[0].X) * t, Y: nn[0].Y + (nn[1].Y - nn[0].Y) * t }; }
    // en promenad: kanter vi redan gatt (aldrig tva ganger), startvagens namn och senaste vagnamn (ej tomt) vi sett,
    // och fardriktningen senast vi var pa vart och ett av dem (hs, h)
    function walk(ei){ var r = G.road(G.edges[ei]); return { used: new Set([ei]), start: r, rd: r, hs: null, h: null }; }
    // nasta oanvanda kant efter att ha kort ei i riktning dir. OMT saknar rondellflagga, sa i tur och ordning:
    // 1) startvagens namn (aktiva vagen - ut ur rondellen, aven en namngiven), 2) senaste namn (efter en namnlos
    // lank), 3) minst vinkelandring. null = slut. 1 och 2 bara at samma hall (inom 90 grader) som vi senast korde pa
    // det namnet: en dubbelfilig vag som slutar i en rondell har sin andra korbana tillbaka - dit vander vi aldrig.
    // ponytail: byter vagen namn i rondellen kan promenaden ga varvet runt och stanna; drawLen trimmar det.
    function next(ei, dir, w){
      var e = G.edges[ei], nk = dir === 1 ? e.b : e.a, n = G.nodes.get(nk), from = G.nodes.get(dir === 1 ? e.a : e.b);
      var th = bearing(from.X, from.Y, n.X, n.Y), c = [];
      if (G.road(e)){ w.rd = G.road(e); w.h = th; }
      if (w.start && G.road(e) === w.start) w.hs = th;
      var rd = w.rd;
      n.edges.forEach(function(j){
        if (j === ei || w.used.has(j)) return;
        var f = G.edges[j], d = f.a === nk ? 1 : -1, o = G.nodes.get(d === 1 ? f.b : f.a);
        var bo = bearing(n.X, n.Y, o.X, o.Y);
        c.push({ edge: j, dir: d, same: G.road(f) === rd && (w.h == null || angDiff(bo, w.h) <= 90), turn: angDiff(bo, th),
                 own: !!w.start && G.road(f) === w.start && angDiff(bo, w.hs) <= 90 });
      });
      var own = c.filter(function(x){ return x.own; });
      if (own.length) c = own;
      else if (c.some(function(x){ return x.same; })) c = c.filter(function(x){ return x.same; });
      c.sort(function(x, y){ return x.turn - y.turn; });
      if (c[0]) w.used.add(c[0].edge);
      return c[0] || null;   // inga oanvanda grannar: aterv.gard, eller klippt kantnod (grannrutan saknas) - sokaren kollar n.clip
    }
    G.ahead = function(at, lengthM, stepM){
      var out = [], ei = at.edge, dir = at.dir, e = G.edges[ei], s = 0, base = 0, w = walk(ei);   // base = stracka (m) till kantens start i farden
      var mine = dir === 1 ? e.len * at.t : e.len * (1 - at.t);                      // redan tillryggalagt pa kanten
      base = -mine;
      for (var n = 0; s <= lengthM + 1e-9; n++, s = n * stepM){
        while (s > base + e.len + 1e-9){
          var nx = next(ei, dir, w);
          if (!nx) return out;
          base += e.len; ei = nx.edge; dir = nx.dir; e = G.edges[ei];
        }
        var u = Math.max(0, Math.min(1, (s - base) / e.len)), p = pointAt(e, dir === 1 ? u : 1 - u);
        out.push({ X: p.X, Y: p.Y, s: s, edge: ei });
      }
      return out;
    };
    G.chain = function(at, box){
      var set = new Set(), seen = {};
      function inBox(n){ return n.X >= box.X0 && n.X <= box.X1 && n.Y >= box.Y0 && n.Y <= box.Y1; }
      [1, -1].forEach(function(sgn){
        var ei = at.edge, dir = sgn, w = walk(ei);
        for (;;){
          var e = G.edges[ei], nk = dir === 1 ? e.b : e.a, n = G.nodes.get(nk);
          if (seen[ei + ':' + dir] || !inBox(n)) break;
          seen[ei + ':' + dir] = 1; set.add(nk);
          var nx = next(ei, dir, w); if (!nx) break;
          ei = nx.edge; dir = nx.dir;
        }
      });
      return set;
    };
    return G;
  }

  // aktiv vag: byter vag (annat namn) forst nar en annan vag varit narmast 3 fixar i rad; inom 25 m annars null efter 3 fixar
  // known = riktningen kommer fran en kurs (eller arvs av aktiv vag). Utan kurs ar dir 1 bara ost/syd - okand.
  function matcher(G){
    var cur = null, miss = 0, other = null, cnt = 0;
    function rd(r){ return G.road(G.edges[r.edge]); }
    return {
      update: function(f){
        var mine = cur ? rd(cur) : null, onMine = function(e){ return G.road(e) === mine; };
        var cand = f.heading == null && cur ? null : G.nearest(f.X, f.Y, 25, f.heading);
        if (f.heading == null && cur){                       // stillastaende, ingen kurs: stanna pa aktiv vag
          var s = G.nearest(f.X, f.Y, 25, null, onMine);
          if (s){ miss = 0; cur = { edge: s.edge, t: s.t, dir: cur.dir, known: cur.known }; return cur; }
          cand = G.nearest(f.X, f.Y, 25, null);
        }
        if (!cand){ if (++miss >= 3) cur = null; return cur; }
        miss = 0;
        var keep = cur && rd(cand) !== mine ? G.nearest(f.X, f.Y, 25, f.heading, onMine) : null;
        if (keep){                                           // annan vag narmast, men aktiva vagen ar kvar inom 25 m
          var r = rd(cand);
          cnt = other === r ? cnt + 1 : 1; other = r;
          if (cnt < 3) { cur = { edge: keep.edge, t: keep.t, dir: keep.dir, known: f.heading != null }; return cur; }
        }
        other = null; cnt = 0;
        cur = { edge: cand.edge, t: cand.t, dir: cand.dir, known: f.heading != null };
        return cur;
      },
      road: function(){ return cur ? rd(cur) : null; }
    };
  }

  // grenar av aktiva vagen: kanter fran dess noder som inte ligger inom den (bada andar i act)
  // ponytail: en sidovag som ar EN kant mellan tva aktiva noder ser ut som aktiva vagen; kedjan ar kort sa det spelar ingen roll
  function junctions(G, act){
    var out = [];
    act.forEach(function(k){
      var n = G.nodes.get(k);
      if (n) n.edges.forEach(function(ei){ var e = G.edges[ei]; if (!(act.has(e.a) && act.has(e.b))) out.push({ key: k, edge: ei }); });
    });
    return out;
  }
  // aterv.gard: Dijkstra pa vagstracka fran fromKey via firstEdge. Aldrig tillbaka via aktiva noder (act = loop = ingen aterv.).
  // Klippt kantnod: hamta ALLA grannrutor som saknas (kanten kan ligga pa bada sidor om en rutgrans) via need(tx, ty).
  // Lamnar tradens tur (setTimeout 0) var YIELD_POPS:e nod, aven nar alla rutor redan finns.
  // ponytail: kon sorteras vid varje steg (taket for hur stor sokningen kan bli utan att hacka); binar heap om den blir seg
  var YIELD_POPS = 300;
  function deadEnd(G, fromKey, firstEdge, act, need, opt){
    opt = Object.assign({ maxM: 10000, maxTiles: 150 }, opt);
    var dist = new Map(), done = new Set([fromKey]), q = [], tiles = 0, far = 0, pops = 0, no = { dead: false, len: 0 };
    function push(ei, from, d){
      var e = G.edges[ei], to = e.a === from ? e.b : e.a, nd = d + e.len;
      if (done.has(to) || (dist.has(to) && dist.get(to) <= nd)) return;
      dist.set(to, nd); q.push([nd, to]);
    }
    push(firstEdge, fromKey, 0);
    return (async function(){
      while (q.length){
        q.sort(function(a, b){ return a[0] - b[0]; });
        var t = q.shift(), k = t[1], d = t[0];
        if (++pops % YIELD_POPS === 0) await new Promise(function(r){ setTimeout(r, 0); });
        if (opt.alive && !opt.alive()) return no;                 // avbruten (ny aktiv vag) - kolla vid varje paus
        if (done.has(k)) continue;
        if (d > opt.maxM || act.has(k)) return no;
        done.add(k); far = Math.max(far, d);
        var n = G.nodes.get(k);
        if (n.clip){
          var xs = n.X % EXT ? [Math.floor(n.X / EXT)] : [n.X / EXT - 1, n.X / EXT],
              ys = n.Y % EXT ? [Math.floor(n.Y / EXT)] : [n.Y / EXT - 1, n.Y / EXT], miss = [];
          xs.forEach(function(x){ ys.forEach(function(y){ if (!G.hasTile(x, y)) miss.push([x, y]); }); });
          for (var i = 0; i < miss.length; i++){
            if (tiles >= opt.maxTiles || !(await need(miss[i][0], miss[i][1]))) return no;
            if (opt.alive && !opt.alive()) return no;
            tiles++;
          }
        }
        n.edges.forEach(function(ei){ push(ei, k, d); });
      }
      return { dead: true, len: far };
    })();
  }

  root.MapRoadNet = { Z: Z, EXT: EXT, drivable: drivable, toGlobal: toGlobal, toLonLat: toLonLat, metersPerUnit: metersPerUnit, graph: graph, matcher: matcher, deadEnd: deadEnd, junctions: junctions };
})(typeof window !== 'undefined' ? window : globalThis);

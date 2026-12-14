/* RDEV: krafterna pa bilen langs vagen framfor, i nuvarande fart. Ren fysik, inget vagnat, ingen DOM.
   Indata: prov var 10:e m (x,y i meter, s = stracka, z = hojd eller null, wood = skog vid vagen).
     MapRdev.geom(prof, cls) -> [{ R, S } | null]   R = kurvradie (m), S = sikt (m); null = hojd saknas inom sikten
     MapRdev.force(v, g)     -> g-kraft: storsta av sidokraften v2/R och bromsen som kravs for att stanna inom sikten
     MapRdev.color(g, P, grus) -> 0 g gron, 0.4 g gul, 0.8 g rod; grus: 0.25 g gul, 0.5 g rod (halften sa bra grepp) */
(function(root){
  'use strict';

  // ---- konstanter ----
  var G = 9.81;                 // m/s2
  var REACT_S = 1.5;            // reaktionstid (s) innan inbromsningen borjar
  var EYE = 1.1;                // ogonhojd over vagen (m)
  var OBJ = 0.6;                // hinderhojd (m)
  var SMOOTH_M = 40;            // kurvradien mats over 40 m sa att en svag bojd i generaliserad linje inte blir rod
  var STEP_M = 10;              // provavstand (m)
  var WIDTH = { motorway: 11, trunk: 9, primary: 8, secondary: 7, tertiary: 6, minor: 5, service: 4, track: 3 };   // m, for skogen i kurvan
  var YELLOW_G = 0.4, RED_G = 0.8;
  var GRAVEL = 0.5 / 0.8;       // grus: friktion 0.5 mot asfaltens 0.8 - samma kraft ar narmare gransen

  // cirkelradie genom i-h, i, i+h (h = SMOOTH_M/2 i provsteg); rak, nollangd eller kant => Infinity
  function radius(pts, i){
    var h = Math.round(SMOOTH_M / 2 / STEP_M), a = pts[i - h], b = pts[i], c = pts[i + h];
    if (!a || !b || !c) return Infinity;
    var ab = Math.hypot(b.x - a.x, b.y - a.y), bc = Math.hypot(c.x - b.x, c.y - b.y), ca = Math.hypot(a.x - c.x, a.y - c.y);
    var cross = Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
    var R = ab * bc * ca / (2 * cross);
    return isFinite(R) && R > 0 ? R : Infinity;
  }

  // sista index fran i dar siktlinjen fortfarande ar fri (forsta blockering stoppar), eller {j, hole}
  function reach(prof, i, halfW){
    var p0 = prof[i], eye = p0.z + EYE, maxSlope = -Infinity, woods = [], j = i + 1;
    for (; j < prof.length; j++){
      var pj = prof[j], pk = prof[j - 1];
      if (pj.z == null) return { j: j - 1, hole: true };
      var ds = pj.s - p0.s;
      if (j - 1 > i){   // marken k = j-1 blir hinder for alla senare mal
        maxSlope = Math.max(maxSlope, (pk.z - eye) / (pk.s - p0.s));
        if (pk.wood) woods.push(j - 1);
      }
      if ((pj.z + OBJ - eye) / ds < maxSlope) break;
      var cx = pj.x - p0.x, cy = pj.y - p0.y, cl = Math.hypot(cx, cy), blocked = false;
      for (var w = 0; w < woods.length && !blocked; w++){   // kordan lamnar vagen forbi skog
        var q = prof[woods[w]], d = cl > 0 ? Math.abs(cx * (q.y - p0.y) - cy * (q.x - p0.x)) / cl : 0;
        if (d > halfW + 2) blocked = true;
      }
      if (blocked) break;
    }
    return { j: j - 1, hole: false };
  }

  function sight(prof, i, halfW){ return prof[reach(prof, i, halfW).j].s - prof[i].s; }

  // kurvradie och sikt per punkt (beror inte pa farten); null dar hojd saknas inom sikten
  function geom(prof, cls){
    return prof.map(function(p, i){
      if (p.z == null) return null;
      var r = reach(prof, i, (WIDTH[cls[i]] || WIDTH.minor) / 2);
      return r.hole ? null : { R: radius(prof, i), S: prof[r.j].s - p.s };
    });
  }

  function latG(v, R){ return v * v / (R * G); }
  // v*REACT_S + v2/(2a) = S  =>  a = v2 / (2(S - v*REACT_S)); hinner man inte ens reagera = Infinity
  function brakeG(v, S){ var free = S - v * REACT_S; return v <= 0 ? 0 : free > 0 ? v * v / (2 * free) / G : Infinity; }
  function force(v, g){ return Math.max(latG(v, g.R), brakeG(v, g.S)); }

  function color(g, P, gravel){
    if (gravel) g /= GRAVEL;
    var rgb = root.MapMarks.rgbOf, R = rgb(P.red), Y = rgb(P.yellow), Gn = rgb(P.green), a, b, t;
    if (g >= RED_G) return 'rgb(' + R.join(',') + ')';
    if (g <= YELLOW_G){ a = Gn; b = Y; t = g / YELLOW_G; }
    else { a = Y; b = R; t = (g - YELLOW_G) / (RED_G - YELLOW_G); }
    return 'rgb(' + a.map(function(v, k){ return Math.round(v + (b[k] - v) * t); }).join(',') + ')';
  }

  root.MapRdev = { G: G, REACT_S: REACT_S, EYE: EYE, OBJ: OBJ, SMOOTH_M: SMOOTH_M, WIDTH: WIDTH, YELLOW_G: YELLOW_G, RED_G: RED_G, GRAVEL: GRAVEL,
                   radius: radius, sight: sight, geom: geom, latG: latG, brakeG: brakeG, force: force, color: color };
})(typeof window !== 'undefined' ? window : globalThis);

/* RDEV: fartmodell for vagen framfor bilen. Ren fysik, inget vagnat, ingen DOM.
   Indata: prov var 10:e m (x,y i meter, s = stracka, z = hojd eller null, wood = skog vid vagen). */
(function(root){
  'use strict';

  // ---- konstanter ----
  var CONF = 0.7;               // DRIVE_CONF: tillit till modellen (0..1), hojer grepp och kortar reaktionstid
  var G = 9.81;                 // m/s2
  var MU = { paved: 0.8, unpaved: 0.5 };   // friktion asfalt / grus
  var EYE = 1.1;                // ogonhojd over vagen (m)
  var OBJ = 0.6;                // hinderhojd (m)
  var SMOOTH_M = 40;            // kurvradien mats over 40 m sa att en svag bojd i generaliserad linje inte blir rod
  var STEP_M = 10;              // provavstand (m)
  var VMAX_KMH = 110, VMAX_MOTORWAY_KMH = 130;   // tak
  var WIDTH = { motorway: 11, trunk: 9, primary: 8, secondary: 7, tertiary: 6, minor: 5, service: 4, track: 3 };   // m, grus -1
  var RED_KMH = 30, YELLOW_KMH = 60, GREEN_KMH = 90;

  function mu(unpaved){ return unpaved ? MU.unpaved : MU.paved; }
  function latAcc(unpaved, conf){ return G * mu(unpaved) * (0.3 + 0.5 * conf); }
  function brakeAcc(unpaved, conf){ return G * mu(unpaved) * (0.4 + 0.5 * conf); }
  function reaction(conf){ return 2.5 - 1.5 * conf; }   // s

  // cirkelradie genom i-h, i, i+h (h = SMOOTH_M/2 i provsteg); rak, nollangd eller kant => Infinity
  function radius(pts, i){
    var h = Math.round(SMOOTH_M / 2 / STEP_M), a = pts[i - h], b = pts[i], c = pts[i + h];
    if (!a || !b || !c) return Infinity;
    var ab = Math.hypot(b.x - a.x, b.y - a.y), bc = Math.hypot(c.x - b.x, c.y - b.y), ca = Math.hypot(a.x - c.x, a.y - c.y);
    var cross = Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
    var R = ab * bc * ca / (2 * cross);
    return isFinite(R) && R > 0 ? R : Infinity;
  }

  function curveSpeed(R, unpaved, conf){ return Math.sqrt(latAcc(unpaved, conf) * R); }   // Infinity vid rak

  // v*tr + v2/(2a) = S  =>  v = a * (sqrt(tr2 + 2S/a) - tr)
  function stopSpeed(S, unpaved, conf){
    var a = brakeAcc(unpaved, conf), tr = reaction(conf);
    return a * (Math.sqrt(tr * tr + 2 * Math.max(0, S) / a) - tr);
  }

  function widthOf(cls, unpaved){ return (WIDTH[cls] || WIDTH.minor) - (unpaved ? 1 : 0); }
  function widthCap(cls, unpaved, conf){ return (15 + 13 * widthOf(cls, unpaved)) * (0.6 + 0.4 * conf) / 3.6; }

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

  // fart (m/s) per punkt = min(kurva, sikt, bredd, tak); null dar hojd saknas inom siktstrackan
  function speeds(prof, cls, surface, conf){
    return prof.map(function(p, i){
      if (p.z == null) return null;
      var un = surface[i] === 'unpaved', halfW = widthOf(cls[i], un) / 2, r = reach(prof, i, halfW);
      if (r.hole) return null;
      var cap = (cls[i] === 'motorway' ? VMAX_MOTORWAY_KMH : VMAX_KMH) / 3.6;
      return Math.min(curveSpeed(radius(prof, i), un, conf), stopSpeed(prof[r.j].s - p.s, un, conf), widthCap(cls[i], un, conf), cap);
    });
  }

  // rod <= 30 km/h, gul 60, gron >= 90, linjar tonning emellan
  function color(kmh, P){
    var rgb = root.MapMarks.rgbOf, R = rgb(P.red), Y = rgb(P.yellow), Gn = rgb(P.green), a, b, t;
    if (kmh <= RED_KMH) return 'rgb(' + R.join(',') + ')';
    if (kmh >= GREEN_KMH) return 'rgb(' + Gn.join(',') + ')';
    if (kmh <= YELLOW_KMH){ a = R; b = Y; t = (kmh - RED_KMH) / (YELLOW_KMH - RED_KMH); }
    else { a = Y; b = Gn; t = (kmh - YELLOW_KMH) / (GREEN_KMH - YELLOW_KMH); }
    return 'rgb(' + a.map(function(v, k){ return Math.round(v + (b[k] - v) * t); }).join(',') + ')';
  }

  root.MapRdev = { CONF: CONF, G: G, MU: MU, EYE: EYE, OBJ: OBJ, SMOOTH_M: SMOOTH_M, VMAX_KMH: VMAX_KMH, VMAX_MOTORWAY_KMH: VMAX_MOTORWAY_KMH,
                   WIDTH: WIDTH, latAcc: latAcc, brakeAcc: brakeAcc, reaction: reaction, radius: radius, curveSpeed: curveSpeed,
                   stopSpeed: stopSpeed, widthCap: widthCap, sight: sight, speeds: speeds, color: color };
})(typeof window !== 'undefined' ? window : globalThis);

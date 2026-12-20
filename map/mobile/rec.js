/* =====================================================================
   map/mobile/rec.js  -  RTE: spela in korda vagar (DRIVING). Ingen UI har.

     const r = MapRec({ get(k), set(k, v) -> bool, del(k) })     lagringen (localStorage i appen)
     r.state()      -> 'off' | 'rec' | 'done' (stoppad men inte sparad an)
     r.start(), r.fix(gps.pos()), r.stop()
     r.save(name, stars) -> rutten | null (lagringen full, inget forlorat), r.discard()
     r.list()       -> [{ id, name, stars (0 = inget betyg, annars 1-5), t, len (m), pts }], nyast forst
     r.update(id, name, stars) -> bool, r.remove(id)
     r.cur()        -> pagaende inspelning | null
     MapRec.line(rutt) -> [[lat, lon], ...]

   pts = heltal i 1e-5 grader (~1 m), forst punkten och sedan skillnader: ~0,8 kB per km.
   Pagaende inspelning sparas var SAVE_N:e punkt, sa den overlever att iOS stanger appen.
   Rutterna ligger bara pa telefonen.
   ponytail: luckor (skarmen slackt, tunnel) blir raka streck och raknas in i langden.
   ponytail: allt ligger i localStorage (~5 MB, flera hundra mil). IndexedDB om det blir fullt.
   ===================================================================== */
(function(root){
  const KEY = 'mfdMapMobile:routes', KEY_REC = 'mfdMapMobile:rec';
  const STEP_M = 10, MAX_ACC = 50, SAVE_N = 10, E = 1e5;

  function dist(a, b){                                 // plan raknat, punkterna ligger nara varandra
    const k = Math.PI / 180 * 6371008.8;
    return Math.hypot((b[0] - a[0]) * k, (b[1] - a[1]) * k * Math.cos((a[0] + b[0]) / 2 * Math.PI / 180));
  }
  function line(r){
    const out = [];
    let y = 0, x = 0;
    for(let i = 0; i + 1 < r.pts.length; i += 2) out.push([(y += r.pts[i]) / E, (x += r.pts[i + 1]) / E]);
    return out;
  }

  function MapRec(st){
    const read = function(k){ try{ return JSON.parse(st.get(k)); }catch(e){ return null; } };
    let routes = read(KEY), cur = read(KEY_REC), last = null;
    if(!Array.isArray(routes)) routes = [];
    if(!cur || !Array.isArray(cur.pts)) cur = null;
    else if(cur.pts.length) last = line(cur).pop();
    const keep = function(){ return st.set(KEY_REC, JSON.stringify(cur)); };
    // Andringen galler bara om den gick att spara.
    const commit = function(next){ if(!st.set(KEY, JSON.stringify(next))) return false; routes = next; return true; };
    const drop = function(){ cur = last = null; st.del(KEY_REC); };

    return {
      state: function(){ return !cur ? 'off' : cur.done ? 'done' : 'rec'; },
      cur: function(){ return cur; },
      list: function(){ return routes; },
      start: function(){ if(!cur){ cur = { t: Date.now(), len: 0, pts: [] }; last = null; keep(); } },
      fix: function(p){
        if(!cur || cur.done || !p || p.acc > MAX_ACC) return;
        const q = [Math.round(p.lat * E) / E, Math.round(p.lon * E) / E];
        const d = last ? dist(last, q) : 0;
        if(last && d < STEP_M) return;                 // star still: GPS-bruset ska inte bli langd
        cur.pts.push(Math.round((q[0] - (last ? last[0] : 0)) * E), Math.round((q[1] - (last ? last[1] : 0)) * E));
        cur.len += d; last = q;
        if(cur.pts.length / 2 % SAVE_N === 1) keep();
      },
      stop: function(){
        if(!cur || cur.done) return;
        if(cur.pts.length < 4){ drop(); return; }      // ingen stracka
        cur.done = true; keep();
      },
      save: function(name, stars){
        const r = { id: cur.t.toString(36), name: name, stars: stars, t: cur.t, len: Math.round(cur.len), pts: cur.pts };
        if(!commit([r].concat(routes))) return null;
        drop();
        return r;
      },
      discard: drop,
      update: function(id, name, stars){
        return commit(routes.map(function(r){ return r.id === id ? Object.assign({}, r, { name: name, stars: stars }) : r; }));
      },
      remove: function(id){ return commit(routes.filter(function(r){ return r.id !== id; })); },
    };
  }
  MapRec.line = line;
  root.MapRec = MapRec;
})(typeof window !== 'undefined' ? window : globalThis);

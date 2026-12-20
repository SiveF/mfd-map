/* =====================================================================
   map/mobile/app.js  -  TELEFONAPPEN (limmet). Visar kartan och det som
   planerats pa datorn. Kartmotorn (MapView, lager, MapLists, MapDraw, MapMarks)
   ar samma som datorns; har finns bara knappmeny, paneler, vald punkt och import.

   Importerad data ANDRAS ALDRIG: MapStore nedan laser ur exporten (EXPT pa datorn hamtas
   sjalv fran gisten, se pull; IMPT tar en fil), och en ny import
   ersatter den i sin helhet. Det enda som skapas pa telefonen ar SKCH och de egna valen
   (karta, lager, vilken lista som visas) - de ligger for sig i KEY_SKETCH och KEY_UI och
   gar aldrig tillbaka till datorn.
   Fel gar till MapDiag och visas bara pa DIAG (OPTN blir gul), som pa datorn.
   ===================================================================== */
(function(){
  const S = window.MAP_SOURCES, P = MapMarks.palette(), rgbOf = MapMarks.rgbOf;
  const $ = function(id){ return document.getElementById(id); };
  const KEY_DATA = 'mfdMapMobile:data', KEY_UI = 'mfdMapMobile:ui', KEY_SKETCH = 'mfdMapMobile:sketch', KEY_MARKS = 'mfdMapMobile:marks';
  const TOUCH_PX = 24, MAX_FILE = 4e6, HOLD_MS = 2000;  // traffyta for fingret, exportfilens tak, ERSE
  const SK_COLORS = [['white', 'WHT'], ['red', 'RED'], ['yellow', 'YEL'], ['green', 'GRN'], ['blue', 'BLU'], ['magenta', 'MAG']];

  // Lagre tak an datorn: iOS stanger sidan om den tar for mycket minne. Rymmer det som
  // syns pa en telefon aven vriden (~25 rutor), en DEM-ruta ar ~1 MB.
  Object.assign(MapLayers.limits, { rasterTiles: 120, demTiles: 40, demProducts: 30, contourSS: 2 });
  const VT_TILES = 80;

  // Bara det som kan handa pa telefonen, pa engelska. Datorns katalog i diag.js rors inte.
  MapDiag.CATALOG.splice(0, MapDiag.CATALOG.length,
    ['JS-01', 'Script error'], ['JS-02', 'Unhandled async error'], ['RES-01', 'File failed to load'], ['FONT-01', 'Font failed to load'],
    ['TILE-01', 'Lantmäteriet: login missing or wrong (OPTN)'], ['TILE-02', 'Map tiles or elevation data unavailable'], ['STOR-02', 'Stored data is corrupt'], ['CRD-02', 'GOTO: invalid coordinate'],
    ['IMP-01', 'Import failed, previous data kept'], ['SYN-01', 'Could not fetch export from computer, previous data kept'], ['SKC-01', 'Sketch could not be saved'], ['RTE-01', 'Route could not be saved, storage full'], ['GPS-01', 'No GPS position'],
    ['LOS-01', 'LOS: no elevation data'], ['LOS-02', 'LOS: trees or buildings missing']);

  // localStorage kan kasta (privat lage, full lagring).
  const ls = {
    get: function(k){ try{ return localStorage.getItem(k); }catch(e){ return null; } },
    set: function(k, v){ try{ localStorage.setItem(k, v); return true; }catch(e){ return false; } },
    del: function(k){ try{ localStorage.removeItem(k); }catch(e){} },
  };

  // ---- Importerad data + MapStore for MapLists/MapDraw. Bara skissen sparas, for sig. ----
  let data = null;
  try{ const t = ls.get(KEY_DATA); if(t) data = MapExport.parse(t); }
  catch(e){ MapDiag.raise('IMP-01', 'stored data: ' + e.message); }
  function marks(){
    try{ const m = JSON.parse(ls.get(KEY_MARKS)); return Array.isArray(m) ? m : []; }catch(e){ return []; }
  }
  window.MapStore = function(name){
    if(name === 'lists') return { load: function(cb){
      // Importens listor, sist MARKS (telefonens egna punkter, ligger kvar efter ny import).
      const l = data ? JSON.parse(JSON.stringify(data.lists)) : { lists: [], active: null };
      const points = marks();
      if(points.length) l.lists.push({ id: 'marks', name: 'MARKS', points: points });
      cb(l.lists.length ? JSON.stringify(l) : '');
    }, save: function(){} };
    return {
      load: function(cb){
        let sketch = [];
        try{ sketch = JSON.parse(ls.get(KEY_SKETCH)) || []; }catch(e){ MapDiag.raise('SKC-01', e.message); }
        cb(JSON.stringify(Object.assign({ oleats: [] }, data && data.drawings, { sketch: sketch })));
      },
      save: function(t){
        if(ls.set(KEY_SKETCH, JSON.stringify(JSON.parse(t).sketch))) MapDiag.clear('SKC-01');
        else MapDiag.raise('SKC-01', 'storage full');
      },
    };
  };

  // ---- Telefonens egna val ----
  let ui = {};
  try{ ui = JSON.parse(ls.get(KEY_UI)) || {}; }catch(e){ ui = {}; }
  let unit = ui.unit || (data && data.dist) || 'km', ang = ui.ang || (data && data.ang) || 'deg', fmt = ui.fmt || (data && data.fmt) || 'dd';
  let base = ui.base || 'strt', dim = ui.dim || 10, layrOpen = false;
  MapGpkg.diskTiles = 4000;                              // ~100 MB sparade kartrutor
  if(ui.lm) MapGpkg.setToken(ui.lm);                     // Lantmateriet-inloggningen, bara pa telefonen
  let ori = ui.ori || 'nup', skCol = ui.skCol || 'white';   // NUP / GPS / FREE, skissens farg
  // DRIVING (OPTN): kartan foljer bilen, positionen och harkorset pa 70 % av hojden. RNG = RDEV:s langd framat.
  let driving = !!ui.driving;
  const DRIVE_Y = 0.70;
  const RANGES = [250, 500, 750, 1000, 1500];
  const start = ui.lon != null ? ui : (data && data.view) || { lat: 62, lon: 16, zoom: 4, rot: 0 };
  const fmtDist = function(m){ return MapMarks.fmtDist(m, unit); };
  const fmtAng = function(az){ return MapMarks.fmtAng(az, ang).replace(/\D/g, ''); };   // bara siffrorna

  // ---- Kartan (ritordning = ordningen har, samma som pa datorn) ----
  const view = MapView($('m-map'), { bg: P.bg, lat: start.lat, lon: start.lon, zoom: start.zoom, minZoom: 2, maxZoom: 19,
                                     dpr: Math.min(2, window.devicePixelRatio || 1) });
  view.setRotation(ori === 'nup' ? 0 : start.rot || 0);

  // Skarmlage (OPTN). iOS kan inte lasa det fran en webbapp (screen.orientation.lock saknas),
  // sa appen vrider sig sjalv 90 grader nar telefonens lage inte ar det valda.
  let screenMode = ui.screen || 'auto', turn = 0;
  function applyScreen(){
    const w = window.innerWidth, h = window.innerHeight, port = h >= w, app = $('m-app');
    turn = screenMode === 'auto' || (screenMode === 'port') === port ? 0 : port ? 90 : 270;
    app.classList.toggle('rot90', turn === 90);
    app.classList.toggle('rot270', turn === 270);
    app.classList.toggle('land', turn ? port : !port);
    app.style.cssText = !turn ? '' : 'inset:auto;left:0;top:0;width:' + h + 'px;height:' + w + 'px;transform-origin:0 0;transform:' +
      (turn === 90 ? 'translate(' + w + 'px,0) rotate(90deg)' : 'translate(0,' + h + 'px) rotate(-90deg)');
    view.resize();
  }
  applyScreen();
  window.addEventListener('resize', applyScreen);

  // Telefonen har bara SAT, TOPO (Lantmateriet) och STRT - datorn har alla. Ordningen = knappens i MAP-menyn.
  const BASE_LABEL = { sat: 'SAT', lm: 'TOPO', strt: 'STRT' }, PHONE_BASES = Object.keys(BASE_LABEL);
  const bases = S.bases.map(function(g){ return { head: g.head, maps: g.maps.filter(function(m){ return PHONE_BASES.indexOf(m.id) >= 0; }) }; })
    .filter(function(g){ return g.maps.length; });
  const MAPS = {};
  bases.forEach(function(g){ g.maps.forEach(function(m){ MAPS[m.id] = m; }); });
  const baseLayers = MapLayers.bases(view, MAPS, S.dem, rgbOf(P.white), rgbOf(P.bg));
  const tileStatus = MapLayers.tileStatus(MapDiag, function(l){ const m = MAPS[l.id.replace(/\d+$/, '')]; return m ? m.short : l.id; });
  if(!MAPS[base]) base = base === 'lmgr' ? 'lm' : 'strt';   // lmgr: fanns till 2026-12
  function applyBase(){
    const d = 0.06 + (dim - 1) / 9 * 0.94;   // alla rasterkartor
    Object.keys(baseLayers).forEach(function(id){ baseLayers[id].forEach(function(l){ l.visible = id === base; l.dim = d; }); });
    view.redraw();
  }

  const vt = MapVT(S.vtiles.tilejson, S.vtiles.maxZoom, VT_TILES);
  const ML = MapMarks.mapLayers(vt, P, S.dem, function(){ return null; });   // kurvor: AUTO efter zoom
  // Datorns ovriga lager i samma ordning (map/app.js). TOPO 3D och TREES under vattnet.
  const tint = P.tint, greenA = function(a){ return 'rgba(' + rgbOf(P.green).join(',') + ',' + a + ')'; };
  const topo3d = view.addLayer(MapLayers.dem(Object.assign({ id: 'topo3d', mode: 'shade', visible: false,
    light: rgbOf(P.white), dark: rgbOf(P.bg) }, S.dem)));
  // BORDERS: datorn laser Natural Earth ur map/data/ (publiceras aldrig) - har OpenFreeMaps granser.
  const borders = MapLayers.vtLines(vt, { id: 'borders', layer: 'boundary', visible: false,
    styles: function(p){ return p.maritime ? null : p.admin_level <= 2 ? 'land' : p.admin_level <= 4 ? 'region' : null; },
    style: { land: { stroke: tint(.75), width: 1.5 }, region: { stroke: tint(.28), width: 1 } } });
  const bordersC = view.addLayer(MapLayers.cached([borders], { id: 'bordersC' }));
  const trees = MapLayers.vtLines(vt, { id: 'trees', layer: 'landcover', visible: false,
    styles: function(p){ return p.class === 'wood' ? 'wood' : null; }, style: { wood: { fill: greenA(.16) } } });
  const treesC = view.addLayer(MapLayers.cached([trees], { id: 'treesC' }));
  const waterC = view.addLayer(MapLayers.cached([ML.water], { id: 'waterC' }));
  // LOS: det som syns fran punkten = gul overlagg (map/terrain.js), samma varden som datorn utom
  // start 750 m och taket: maxTiles 5 (datorn 11), iOS stanger sidan om den tar for mycket minne.
  const los = MapTerrain.los(view, { url: S.dem.url, z: 13, maxTiles: 5, eye: 2, vt: vt,
    radius: 750, minRadius: 300, maxRadius: 40000, grabPx: TOUCH_PX,
    ring: P.yellow, outline: P.bg, fmt: fmtDist,
    chm: 'https://data.source.coop/tge-labs/meta-chm-v2/chm/{q}.tif',
    buildings: { get km(){ return Math.min(3, los.radius() / 1000); }, defaultH: 8 },   // bara rutorna som behovs
    surface: function(){ return true; },
    onWarn: function(t){ if(t) MapDiag.raise('LOS-02', t.replace('träd', 'trees').replace('hus', 'buildings')); else MapDiag.clear('LOS-02'); },
    color: rgbOf(P.yellow), alpha: 90, onState: function(st){
      if(st === 'fail') MapDiag.raise('LOS-01'); else if(st === 'ok') MapDiag.clear('LOS-01');
      refreshBar();
    } });
  view.addLayer(ML.topoLines);
  // ROAD utan gult/rott: de fargerna betyder RDEV pa telefonen. De stora vagarna skiljs at med bredden.
  ['primary', 'trunk', 'motorway'].forEach(function(k){ ML.roads.style[k].stroke = P.white; });
  const roadsC = view.addLayer(MapLayers.cached([ML.roads], { id: 'roadsC' }));
  const grid = view.addLayer(MapLayers.grid({ id: 'grid', stroke: tint(.22), visible: false }));
  const mgrs = view.addLayer(MapLayers.mgrs({ id: 'mgrs', stroke: tint(.3), index: tint(.6), label: P.white, outline: P.bg, visible: false }));
  // RTE: vald rutt och pagaende inspelning (streckad), bara i DRIVING. Under RDEV/DEND, blatt = valt som for punkter.
  const rec = MapRec(ls);
  const routeSel = function(){ return rec.list().find(function(r){ return r.id === ui.rteId; }) || null; };
  let rteKey = '', rteLine = [];                       // den valda rutten avkodad en gang
  view.addLayer({ id: 'rte', visible: true, status: '', draw: function(ctx, v){
    if(!driving) return;
    const s = routeSel(), cur = rec.cur();
    if(rteKey !== (s ? s.id : '')){ rteKey = s ? s.id : ''; rteLine = s ? MapRec.line(s) : []; }
    const stroke = function(pts, dash){
      if(pts.length < 2) return;
      ctx.beginPath();
      pts.forEach(function(q, i){ const p = v.toScreen(q[1], q[0]); if(i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); });
      ctx.setLineDash([]); ctx.lineWidth = 8; ctx.strokeStyle = P.bg; ctx.stroke();
      ctx.setLineDash(dash); ctx.lineWidth = 5; ctx.strokeStyle = P.blue; ctx.stroke();
    };
    ctx.save();
    ctx.lineJoin = 'round';
    stroke(rteLine, []);
    if(cur) stroke(MapRec.line(cur), [12, 8]);
    ctx.restore();
  } });
  // DRIVE: RDEV och DEND under ortnamnen. Km med en decimal under 10, annars heltal, ingen enhet.
  const fmtKm = function(m){ const k = m / 1000; return k < 9.95 ? k.toFixed(1) : String(Math.round(k)); };
  const drive = MapDrive(view, { tilejson: S.vtiles.tilejson, dem: S.dem, P: P, fmtKm: fmtKm, onRoad: function(){ renderHud(); } });
  view.addLayer(ML.names);
  const OVERLAYS = {
    names:     { label: 'NAME', l: ML.names, set: function(v){ ML.names.visible = v; } },
    roads:     { label: 'ROAD', l: ML.roads, set: function(v){ ML.roads.visible = v; roadsC.invalidate(); } },
    water:     { label: 'WATR', l: ML.water, set: function(v){ ML.water.visible = v; waterC.invalidate(); } },
    topolines: { label: 'TOPO', l: ML.topoLines, set: function(v){ ML.topoLines.visible = v; } },
    topo3d:    { label: '3D',   l: topo3d, set: function(v){ topo3d.visible = v; } },
    borders:   { label: 'BRDR', l: borders, set: function(v){ borders.visible = v; bordersC.invalidate(); } },
    trees:     { label: 'TREE', l: trees, set: function(v){ trees.visible = v; treesC.invalidate(); } },
    grid:      { label: 'GRID', l: grid, set: function(v){ grid.visible = v; } },
    mgrs:      { label: 'MGRS', l: mgrs, set: function(v){ mgrs.visible = v; } },
  };
  const ovOn = ui.ov || { names: true, roads: true, water: true, borders: true };
  Object.keys(OVERLAYS).forEach(function(k){ OVERLAYS[k].set(!!ovOn[k]); });

  let lists = null;
  view.addLayer(MapMarks.routeLayer(function(){ return lists; }, P, { dist: fmtDist, ang: fmtAng }));
  view.addLayer(MapMarks.pointsLayer(function(){ return lists; }, P));
  const draw = MapDraw(view, { outline: P.bg,
    colors: { white: P.white, red: P.red, yellow: P.yellow, green: P.green, blue: P.blue, magenta: P.magenta },
    lists: function(){ return lists ? lists.all() : []; },
    upks: function(id){ return lists ? lists.upks(id) : []; } });
  // Harkorset i kartans mitt (koordinaten overst galler dar; DRIVING: 70 % ner), utanfor det en liten vit pil mot norr
  // och, nar kartan flyttats fran min position, ett gront streck mot positionen och en bla pil mot aktiva punkten. 1 px svart runt allt.
  // DRIVING: 70 % ned medan kartan ar last mot GPS, annars mitten.
  const crosshair = function(){ return { x: view.w / 2, y: view.h * (driving && ori === 'gps' ? DRIVE_Y : 0.5) }; };
  // Last mot GPS: positionen ligger dar harkorset skulle vara, sa det goms (RLR behover det).
  view.addLayer({ id: 'center', visible: true, status: '', draw: function(ctx, v){
    if(draw.sketching()) return;
    const c = crosshair(), x = c.x, y = c.y, g = gps.pos(), locked = ori === 'gps' && !!g && !ruler.active();
    // Streck uppat fran mitten, mellan radierna r0 och r1.
    const bar = function(r0, r1, w, col){
      ctx.fillStyle = P.bg; ctx.fillRect(-w / 2 - 1, -r1 - 1, w + 2, r1 - r0 + 2);
      ctx.fillStyle = col; ctx.fillRect(-w / 2, -r1, w, r1 - r0);
    };
    ctx.save();
    ctx.translate(x, y);
    if(!locked) for(let i = 0; i < 4; i++){ bar(3, 16, 1.5, P.white); ctx.rotate(Math.PI / 2); }
    const s = g && v.toScreen(g.lon, g.lat);
    if(s && Math.hypot(s.x - x, s.y - y) > 38){
      ctx.save();
      ctx.rotate(Math.atan2(s.x - x, y - s.y));
      bar(24, 38, 2, P.green);
      ctx.restore();
    }
    // Aktiva punkten utanfor harkorset: liten bla pil at dess hall (samma bla som i texten overst).
    const a = sel.get(), t = a && v.toScreen(a.lon, a.lat);
    if(t && Math.hypot(t.x - x, t.y - y) > 38){
      ctx.save();
      ctx.rotate(Math.atan2(t.x - x, y - t.y));
      ctx.beginPath(); ctx.moveTo(0, -36); ctx.lineTo(4, -27); ctx.lineTo(-4, -27); ctx.closePath();
      ctx.lineJoin = 'round'; ctx.lineWidth = 2; ctx.strokeStyle = P.bg; ctx.stroke();
      ctx.fillStyle = P.blue; ctx.fill();
      ctx.restore();
    }
    if(locked){ ctx.restore(); return; }
    ctx.rotate(v.rot);
    ctx.beginPath(); ctx.moveTo(0, -34); ctx.lineTo(3, -24); ctx.lineTo(-3, -24); ctx.closePath();
    ctx.lineJoin = 'round'; ctx.lineWidth = 2; ctx.strokeStyle = P.bg; ctx.stroke();
    ctx.fillStyle = P.white; ctx.fill();
    ctx.restore();
  } });

  // ---- Vald punkt ----
  let selName = '';                                    // namn pa en vald punkt utanfor listan
  const upksOnMap = function(){
    const out = [], seen = new Set();
    draw.state().on.forEach(function(id){
      const ol = draw.state().oleats.find(function(x){ return x.id === id; });
      if(ol && ol.upk && !seen.has(ol.upk)){ seen.add(ol.upk); lists.upks(ol.upk).forEach(function(u){ out.push(u); }); }
    });
    return out;
  };
  // Narmaste punkt inom fingrets traffyta. Listpunkter gar fore UPK-prickar vid lika avstand.
  function hitAt(p){
    let best = null, bd = TOUCH_PX;
    const test = function(q, res){
      const s = view.toScreen(q.lon, q.lat), d = Math.hypot(s.x - p.x, s.y - p.y);
      if(d <= bd){ bd = d; best = res; }
    };
    upksOnMap().forEach(function(u){ test(u, { upk: u }); });
    const l = lists.current();
    if(l) l.points.forEach(function(pt){ test(pt, { pt: pt }); });
    return best;
  }
  const atCrosshair = function(){ const c = crosshair(); return view.toLonLat(c.x, c.y); };
  // Tryck pa en punkt = valj den. Annars: finns en aktiv punkt avmarkeras den, annars hamnar
  // en ny vid harkorset, inte under fingret.
  // Samma beslut for musklick (pointSelect) och fingertryck (MapTouch).
  function pick(p){
    const h = hitAt(p);
    if(h && h.pt) lists.select(h.pt);
    else if(h){ selName = 'UPK ' + h.upk.label; sel.set(h.upk, 'upk'); }
    else if(sel.get()) sel.clear();
    else{ selName = ''; sel.set(atCrosshair()); }
    return true;
  }
  const sel = MapTools.pointSelect(view, { color: P.blue, outline: P.bg,
    marker: function(){ return !lists.selected(); },
    pick: pick,
    onChange: function(pt, src){
      if(src !== 'list' && lists.selected()) lists.select(null, true);
      if(los.active()) los.set(null);                  // som pa datorn: ny punkt (eller ingen) = LOS av
      renderHud();
    } });
  lists = MapLists({ onChange: function(){ view.redraw(); },
                     onSelect: function(pt){ sel.set(pt, 'list'); } });

  const gps = MapGps(view, { color: P.green, outline: P.bg,
    onFix: function(){ MapDiag.clear('GPS-01'); if(driving) drive.fix(gps.pos()); rec.fix(gps.pos()); renderHud(); refreshBar(); },
    onError: function(t){ MapDiag.raise('GPS-01', t); refreshBar(); },
    compassTurn: function(){ return (window.orientation != null ? window.orientation : screen.orientation ? screen.orientation.angle : 0) + turn; },
    anchor: function(){ return driving ? DRIVE_Y : 0.5; } });

  // MARK: punkt pa GPS-positionen (inte harkorset), namn = HHMM, i listan MARKS som blir aktiv.
  function markHere(){
    const g = gps.pos();
    if(!g) return;
    const d = new Date(), z = function(n){ return (n < 10 ? '0' : '') + n; };
    const m = marks();
    m.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7), name: z(d.getHours()) + z(d.getMinutes()), lat: g.lat, lon: g.lon, fmt: fmt });
    if(!ls.set(KEY_MARKS, JSON.stringify(m))) return;
    lists.load();
    const st = lists.state();
    st.active = st.lists.findIndex(function(l){ return l.id === 'marks'; });
    ui.listId = 'marks';
    saveUi(); refreshBar(); view.redraw();
  }

  // NUP: norr upp, gar inte att vrida. GPS: foljer positionen och riktningen (om GPS ar pa), tva
  // fingrar zoomar bara. FREE: allt gar. Flyttar man kartan i GPS-laget hamnar man i FREE.
  function setOri(m){
    ori = m;
    if(m === 'nup') view.setRotation(0);
    gps.setFollow(m === 'gps');
    refreshBar(); saveUi();
  }
  const release = function(){ if(ori === 'gps') setOri('free'); };
  gps.setFollow(ori === 'gps');

  // RLR: som pa datorn, men pekaren ar harkorset. Finns en aktiv punkt borjar linjalen dar,
  // annan ande foljer harkorset tills man trycker. Andarna gar att dra.
  const ruler = MapTools.ruler(view, { color: P.white, outline: P.bg, label: function(a, b){
    const g = MapCoords.inverse(a.lat, a.lon, b.lat, b.lon);
    return fmtDist(g.dist) + '   ' + fmtAng(g.az);
  } });
  function setRuler(on){
    view.pointer = on ? crosshair() : null;
    ruler.set(on, on ? sel.get() : null);
  }

  // DRIVING pa: GPS pa (knapptrycket i OPTN), SKCH/RLR/LOS av, GPS-lage. Av: foregaende lage, GPS lamnas pa.
  function setDriving(b){
    driving = ui.driving = b;
    if(b){
      gps.setOn(true);
      draw.setSketch(false); setRuler(false);
      if(los.active()) los.set(null);
      ui.preOri = ori;
      setOri('gps');
    }
    else{
      drive.clear(); setOri(ui.preOri || 'nup');
      rec.stop();                                      // RTE finns bara i DRIVING: spara nu
      if(rec.state() === 'done') openSave(null);
    }
    saveUi(); refreshBar(); renderHud(); view.redraw();
  }

  MapTouch(view, {
    tap: function(p){
      if(draw.sketching() || offl) return;
      if(ruler.active()) ruler.click(crosshair()); else pick(p);
    },
    grab: function(p){
      if(offl) return offl.job ? null : offlGrab(p);
      return draw.sketching() || ruler.active() || los.active() ? view.grabAt(p) : null; },
    moved: release,
    lock: function(){ return { noRot: ori !== 'free', noPan: ori === 'gps' }; },
    anchor: function(){ return driving ? crosshair() : null; },
    local: function(x, y){ return MapTouch.unturn(turn, window.innerWidth, window.innerHeight, x, y); },
    bar: $('m-bar'),
    edges: function(){ return !panel && !draw.sketching() && !offl; },
  });

  // ---- Overst, kompass, skala, laddning ----
  // Koordinaten tar 75 % av overkanten. Storleken raknas bara nar textens langd eller bredden andras,
  // annars skulle den hoppa med varje siffra.
  const fitCtx = document.createElement('canvas').getContext('2d');
  let fitKey = '';
  function fitCenter(el, t){
    const w = el.clientWidth, key = (driving ? t : t.length) + '/' + w;   // vagnamn: bokstavernas bredd varierar
    if(key === fitKey || !w) return;
    fitKey = key;
    fitCtx.font = '100px ViperDisplay';
    el.style.fontSize = Math.min(34, Math.floor(75 * w / fitCtx.measureText(t.replace(/\d/g, '8')).width)) + 'px';
    $('m-stage').style.setProperty('--m-center-h', el.offsetHeight + 'px');
  }
  function renderHud(){
    // DRIVING: aktiva vagens namn i stallet for koordinaterna, ingen egen position
    const t = driving ? drive.roadName() : MapCoords.format(fmt, view.lat, view.lon), g = !driving && gps.pos(), a = sel.get(), pt = lists.selected();
    const name = pt ? pt.name : selName;
    $('m-center').textContent = t;
    fitCenter($('m-center'), t);
    $('m-pos').textContent = g ? MapCoords.format(fmt, g.lat, g.lon) : '';
    $('m-sel').textContent = a ? MapCoords.format(fmt, a.lat, a.lon) + (name ? '\n' + name : '') : '';
  }
  $('map-compass').addEventListener('click', function(){ release(); view.setRotation(0); });
  // Kartleverantorer och krediter, visas pa MAP-sidan.
  const credits = function(){
    const a = MAPS[base].attribution;
    return (/Esri/.test(a) ? 'Powered by Esri · ' : '') + a + (ML.water.visible || ML.roads.visible || ML.names.visible || borders.visible || trees.visible ? ' · OpenFreeMap © OpenMapTiles © OpenStreetMap' : '');
  };
  view.onChange(function(v){
    renderHud();
    if(ruler.active()) v.pointer = crosshair();        // skarmen kan ha andrat storlek
    const deg = v.rot * 180 / Math.PI;
    $('map-compass').hidden = !driving && Math.abs(Math.sin(v.rot / 2)) < 0.0025;   // norr upp (inom ~0,3 grader); DRIVING: alltid
    $('map-compass-rot').setAttribute('transform', 'rotate(' + deg + ')');
    $('map-compass-up').textContent = fmtAng((360 - deg) % 360);
    // Nederkantens langd i meter, tva vardesiffror.
    $('map-scale-txt').textContent = String(Number(MapScale.meters(v.zoom, v.toLonLat(v.w / 2, v.h).lat, v.w).toPrecision(2)));
    let done = 0, total = 0;
    v.layers.forEach(function(l){
      if(l.visible && l.loading){ done += l.loading.done; total += l.loading.total; }
    });
    $('m-load').hidden = done >= total;
    if(total) $('m-load-bar').style.width = Math.floor(done / total * 100) + '%';
    tileStatus(v.layers);
  });

  // ---- Slots: 6 i bottenmarginalen, 6 utmed vanster kant (overst forst). Utan label = tom. ----
  // drive = slotten i DRIVING (ersatter label/on/act). ERSE/UNDO ar tomma dar: skissen ar av.
  const inSketch = function(t){ return function(){ return draw.sketching() ? t : ''; }; };
  const slotNow = function(d){ return driving && d.drive || d; };
  const SLOTS = [
    { label: 'MAP', panel: 'map' },
    { label: 'NAV', panel: 'nav', also: 'goto',
      // Vit = spelar in (langden over knappen), gul = inspelningen ar inte sparad an
      drive: { label: 'RTE', panel: 'rte', also: 'rsave', on: function(){ return rec.state() === 'rec'; },
        warn: function(){ return rec.state() === 'done'; },
        note: function(){ return rec.state() === 'rec' ? fmtDist(rec.cur().len) : ''; } } },
    {},
    {},
    { label: 'GPS', on: function(){ return gps.on(); },
      // Felmarginal | sekunder sedan senaste fix.
      note: function(){
        if(!gps.on()) return '';
        const g = gps.pos();
        return g ? Math.round(g.acc) + ' | ' + Math.max(0, Math.round((Date.now() - g.t) / 1000)) : '-- | --';
      },
      act: function(){ gps.setOn(!gps.on()); if(!gps.on() && driving) drive.clear(); renderHud(); view.redraw(); } },
    { label: 'OPTN', panel: 'optn', also: 'diag', warn: function(){ return MapDiag.active().length > 0; } },
    { side: true, label: function(){ return ori.toUpperCase(); },
      act: function(){ setOri({ nup: 'gps', gps: 'free', free: 'nup' }[ori]); },
      drive: { label: function(){ return ori.toUpperCase(); }, act: function(){ setOri(ori === 'gps' ? 'free' : 'gps'); } } },
    { side: true, label: 'SKCH', on: function(){ return draw.sketching(); },
      drive: { label: 'MARK', act: markHere },
      act: function(){
        const b = !draw.sketching();
        draw.setSketch(b);
        if(b){ showPanel(null); sel.clear(); setRuler(false); release(); }   // kartan ska ligga still under fingret
      } },
    { side: true, label: 'RLR', on: function(){ return ruler.active(); },
      drive: { label: 'RDEV', on: function(){ return drive.rdev(); }, act: function(){ drive.setRdev(ui.rdev = !drive.rdev()); } },
      act: function(){
        const b = !ruler.active();
        if(b) draw.setSketch(false);
        setRuler(b);
      } },
    // LOS utgar fran aktiva punkten, finns ingen hamnar en ny vid harkorset.
    // Under SKCH ar samma slot skissens farg: tryck = nasta, texten har fargen.
    { side: true, color: function(){ return draw.sketching() ? P[skCol] : ''; },
      label: function(){ return draw.sketching() ? SK_COLORS.find(function(c){ return c[0] === skCol; })[1] : 'LOS'; },
      on: function(){ return los.active(); },
      drive: { label: 'DEND', on: function(){ return drive.dend(); }, act: function(){ drive.setDend(ui.dend = !drive.dend()); } },
      act: function(){
        if(draw.sketching()){
          const i = SK_COLORS.findIndex(function(c){ return c[0] === skCol; });
          skCol = SK_COLORS[(i + 1) % SK_COLORS.length][0];
          draw.setColor(skCol);
        }
        else if(los.active()) los.set(null);
        else{
          if(!sel.get()){ selName = ''; sel.set(atCrosshair()); }
          los.set(sel.get());
        }
      } },
    { side: true, label: inSketch('ERSE'), hold: function(){ draw.clearSketch(); } },
    { side: true, label: inSketch('UNDO'), act: function(){ draw.popSketch(); } },
  ];
  let panel = null;
  function button(parent, label, sub, cls, act){
    const b = document.createElement('button');
    b.className = 'm-btn' + (cls ? ' ' + cls : '');
    const t = document.createElement('span'); t.textContent = label; b.appendChild(t);
    const s = document.createElement('small'); s.textContent = sub || ''; b.appendChild(s);
    if(act) b.addEventListener('click', act);
    parent.appendChild(b);
    return b;
  }
  SLOTS.forEach(function(d){
    d.el = document.createElement('button');
    d.el.className = 'm-slot';
    d.el.appendChild(document.createElement('span'));
    d.el.appendChild(document.createElement('small'));
    d.el.addEventListener('click', function(){
      const s = slotNow(d);
      if(s.panel) showPanel(panel === s.panel ? null : s.panel); else if(s.act) s.act();
      saveUi(); refreshBar();
    });
    if(d.hold){
      let t = null;
      const stop = function(){ clearTimeout(t); $('m-erase').hidden = true; };
      // preventDefault: annars tar iOS over ett langt tryck och fingret avbryts.
      const go = function(ev){
        ev.preventDefault();
        clearTimeout(t);
        $('m-erase').hidden = false;
        t = setTimeout(function(){ d.hold(); stop(); }, HOLD_MS);
      };
      d.el.addEventListener('touchstart', go, { passive: false });
      d.el.addEventListener('mousedown', go);
      ['touchend', 'touchcancel', 'mouseup', 'mouseleave'].forEach(function(e){ d.el.addEventListener(e, stop); });
    }
    $(d.side ? 'm-side' : 'm-bar').appendChild(d.el);
  });
  function refreshBar(){
    $('m-app').classList.toggle('drive', driving);     // storre traffytor (mobile.css)
    SLOTS.forEach(function(d){
      const s = slotNow(d);
      const label = typeof s.label === 'function' ? s.label() : s.label || '';
      const open = !!s.panel && (panel === s.panel || panel === s.also);
      if(d.el.firstChild.textContent !== label) d.el.firstChild.textContent = label;
      d.el.style.visibility = label ? '' : 'hidden';
      d.el.classList.toggle('empty', !label);
      d.el.style.color = s.color ? s.color() : '';
      d.el.lastChild.textContent = s.note ? s.note() : '';
      d.el.classList.toggle('current', open);
      d.el.classList.toggle('on', !!s.on && s.on());
      d.el.classList.toggle('warn', !open && !!s.warn && s.warn());
    });
  }
  setInterval(refreshBar, 1000);                       // tiden sedan senaste fix
  MapDiag.onChange(function(){ refreshBar(); if(panel === 'diag') renderPanel(); });

  // ---- OFFL: rita en rektangel, rutorna i den sparas for kartan utan nat (mobile/offline.js) ----
  // Alla baskartor (TOPO bara med inloggning) + de lager som ar pa, niva 0 och sa djupt
  // som ryms under taket. Taket galler per kalla, sa fler kallor gar lika djupt.
  const OFFL_CAP = 5000;        // rutor per kalla och rektangel, ~100-200 MB
  let offl = null;                                     // { a, b: hornen (lon/lat), job }
  const offlText = function(t){ $('m-offl').textContent = t; $('m-offl').hidden = !t; };
  const cncl = document.createElement('button');
  cncl.id = 'm-cncl'; cncl.className = 'm-slot';
  cncl.appendChild(document.createElement('span')).textContent = 'CNCL';
  cncl.addEventListener('click', function(){ setOffl(false); });
  $('m-bar').appendChild(cncl);
  function setOffl(on){
    if(offl && offl.job) offl.job.cancel();
    offl = on ? { a: null, b: null, job: null } : null;
    $('m-app').classList.toggle('offl', on);
    offlText('');
    showPanel(on ? null : 'optn');
    view.redraw();
  }
  function offlGrab(p){
    offl.a = offl.b = view.toLonLat(p.x, p.y);
    offlText('');
    return { move: function(q){ offl.b = view.toLonLat(q.x, q.y); }, up: offlSave };
  }
  function offlSources(){
    const out = [];
    Object.keys(MAPS).forEach(function(id){
      (MAPS[id].layers || []).forEach(function(l){
        if(!l.gpkg) out.push(MapOffline.raster(l));
        else if(MapGpkg(l.gpkg).ready()) out.push(MapOffline.gpkg(l.gpkg, l.maxZoom));
      });
    });
    // Vagar och hojddata sparas alltid, pa de nivaer DRIVING laser (inte kartans Z).
    const fixed = function(z){ return function(s){ s.fixed = z; return s; }; };
    out.push(MapOffline.dem(S.dem.url, S.dem.maxZoom).then(fixed(MapDrive.DEM_Z)));
    out.push(MapOffline.vt(S.vtiles.tilejson, S.vtiles.maxZoom).then(fixed(MapDrive.VT_Z)));
    return Promise.all(out);
  }
  function offlSave(){
    const o = offl, a = o.a, b = o.b;
    const box = { w: Math.min(a.lon, b.lon), e: Math.max(a.lon, b.lon), s: Math.min(a.lat, b.lat), n: Math.max(a.lat, b.lat) };
    offlSources().then(function(srcs){
      if(offl !== o) return;
      const Z = MapOffline.depth(srcs, box, OFFL_CAP * srcs.length);
      // De djupaste sparade rutorna far inte bli grovre an kartan nu.
      if(Z < Math.round(view.zoom)){ o.a = o.b = null; offlText('TOO BIG'); view.redraw(); return; }
      o.job = MapOffline.save(srcs, box, Z, function(d, t){ if(offl === o) offlText('Z' + Z + '  ' + d + '/' + t); });
      o.job.done.then(function(r){
        if(offl !== o) return;
        o.job = null;
        offlText(r.full ? 'FULL' : r.fail ? 'FAIL ' + r.fail : 'SAVED');
        if(!r.full && !r.fail) setTimeout(function(){ if(offl === o && !o.job) setOffl(false); }, 1500);
      });
    }, function(){ if(offl === o){ o.a = o.b = null; offlText('OFFLINE'); view.redraw(); } });
  }
  view.addLayer({ id: 'offl', visible: true, status: '', draw: function(ctx, v){
    if(!offl || !offl.a) return;
    const a = offl.a, b = offl.b;
    const ps = [[a.lon, a.lat], [b.lon, a.lat], [b.lon, b.lat], [a.lon, b.lat]].map(function(q){ return v.toScreen(q[0], q[1]); });
    ctx.save();
    ctx.beginPath(); ps.forEach(function(p, i){ if(i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); }); ctx.closePath();
    ctx.lineWidth = 4; ctx.strokeStyle = P.bg; ctx.stroke();
    ctx.lineWidth = 2; ctx.strokeStyle = P.white; ctx.stroke();
    ctx.restore();
  } });

  // ---- Paneler ----
  // MAP och NAV ar lador: den svarta marginalen vaxer uppat och kartan syns. GOTO ligger overst, dar
  // tangentbordet inte tacker faltet. OPTN och DIAG tacker hela skarmen.
  const DRAWER = { map: 'drawer', nav: 'drawer', rte: 'drawer', goto: 'drawer top', rsave: 'drawer top' };
  function showPanel(name){ panel = name; layrOpen = selOpen = false; renderPanel(); refreshBar(); }
  function renderPanel(){
    const el = $('m-panel');
    el.hidden = !panel;
    el.className = DRAWER[panel] || '';
    $('m-app').classList.toggle('menu', !!DRAWER[panel]);   // kartans knappar till vanster goms
    $('m-dim').hidden = panel !== 'map';
    $('m-dim-val').textContent = dim;
    if(!panel) return;
    const top = el.scrollTop;
    el.innerHTML = '';
    PANELS[panel](el);
    el.scrollTop = top;
  }
  // Skalstocken star ovanpa ladan, aven nar telefonen vrids
  if(window.ResizeObserver) new ResizeObserver(function(){
    $('m-lower').style.bottom = DRAWER[panel] === 'drawer' ? $('m-panel').offsetHeight + 'px' : '';
  }).observe($('m-panel'));
  const setDim = function(d){ dim = Math.max(1, Math.min(10, dim + d)); applyBase(); again(); };
  $('m-dim-up').addEventListener('click', function(){ setDim(1); });
  $('m-dim-dn').addEventListener('click', function(){ setDim(-1); });
  // RTE: sparformularet, for en ny inspelning (r = null) eller en sparad rutt (EDIT)
  let selOpen = false, draft = null;                   // draft: { id, name, stars, len, sure }
  function openSave(r){
    if(r) draft = { id: r.id, name: r.name, stars: r.stars, len: r.len };
    else if(!draft || draft.id || draft.t !== rec.cur().t){
      const t = new Date(rec.cur().t), z = function(n){ return String(n).padStart(2, '0'); };
      draft = { id: null, t: rec.cur().t, len: rec.cur().len, stars: 0,
                name: t.getFullYear() + '-' + z(t.getMonth() + 1) + '-' + z(t.getDate()) + ' ' + z(t.getHours()) + z(t.getMinutes()) };
    }
    draft.sure = false;
    showPanel('rsave');
  }
  function saveRoute(){
    const name = draft.name.trim() || 'ROUTE';
    const ok = draft.id ? rec.update(draft.id, name, draft.stars) : rec.save(name, draft.stars);
    if(!ok){ MapDiag.raise('RTE-01'); return; }        // gul OPTN, formularet star kvar
    MapDiag.clear('RTE-01');
    draft = null;
    showPanel(null); view.redraw();
  }
  const again = function(){ saveUi(); renderPanel(); refreshBar(); };
  const textEl = function(parent, cls, text){ const d = document.createElement('div'); d.className = cls; d.textContent = text; parent.appendChild(d); return d; };
  const rowsEl = function(parent, cls){ const d = document.createElement('div'); d.className = cls || 'm-rows'; parent.appendChild(d); return d; };

  // Batteri: finns bara i webblasare med Battery API. Safari pa iPhone har det inte.
  let battery = null;
  if(navigator.getBattery) navigator.getBattery().then(function(b){
    battery = b;
    b.addEventListener('dischargingtimechange', function(){ if(panel === 'optn') renderPanel(); });
  }, function(){});
  function batteryLeft(){
    if(!battery) return '--:--';
    if(battery.charging || !isFinite(battery.dischargingTime)) return 'CHRG';
    const m = Math.round(battery.dischargingTime / 60);
    return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  }

  const choice = function(on){ return on ? 'current' : ''; };   // valt alternativ = vit ram
  const toggle = function(on){ return on ? 'on' : ''; };        // av/pa = vit fyllning runt texten
  const PANELS = {
    map: function(el){
      // LAYR: lagren ovanfor knapparna, sa att knapparna star kvar nar ladan vaxer
      if(layrOpen){
        const c = rowsEl(el, 'm-grid');
        Object.keys(OVERLAYS).forEach(function(k){
          const o = OVERLAYS[k];
          button(c, o.label, '', toggle(o.l.visible), function(){ o.set(!o.l.visible); view.redraw(); again(); });
        });
        const st = draw.state();
        if(st.oleats.length){
          textEl(el, 'm-head', 'OLEAT');
          const r = rowsEl(el, 'm-grid2');
          st.oleats.forEach(function(ol){
            button(r, ol.name, '', toggle(st.on.indexOf(ol.id) >= 0), function(){ draw.toggleOleat(ol.id); ui.on = draw.activeSet().on; again(); });
          });
        }
        textEl(el, 'm-credit', credits());
      }
      const keys = rowsEl(el, 'm-keys');
      button(keys, BASE_LABEL[base], '', '', function(){
        base = PHONE_BASES[(PHONE_BASES.indexOf(base) + 1) % PHONE_BASES.length]; applyBase(); again();
      });
      button(keys, 'LAYR', '', toggle(layrOpen), function(){ layrOpen = !layrOpen; again(); });
      for(let i = 0; i < 4; i++) button(keys, '').disabled = true;   // lediga platser, fylls senare
    },
    nav: function(el){
      const top = rowsEl(el, 'm-grid');
      button(top, 'GOTO', '', '', function(){ showPanel('goto'); });
      button(top, 'IMPT', '', '', function(){ $('m-file').click(); });
      const st = lists.state();
      if(!st.lists.length) return;
      textEl(el, 'm-head', 'LIST');
      const r = rowsEl(el, 'm-grid2');
      const pickList = function(i){
        st.active = i; ui.listId = i == null ? null : st.lists[i].id;
        lists.select(null);
        // Som pa datorn: en lista med lankade oleater slar pa dem.
        const ids = i == null ? [] : lists.linked(st.lists[i]).filter(draw.has);
        if(ids.length){ draw.setActiveSet({ on: ids }); ui.on = ids; }
        again();
      };
      button(r, 'NONE', '', choice(st.active == null), function(){ pickList(null); });
      st.lists.forEach(function(l, i){
        button(r, l.name, '', choice(st.active === i), function(){ pickList(i); });
      });
      const cur = lists.current();
      if(!cur) return;
      textEl(el, 'm-head', 'POINTS');
      const rows = rowsEl(el);
      cur.points.forEach(function(pt, i){
        const b = document.createElement('button');
        b.className = 'm-btn m-pt ' + choice(pt === lists.selected());
        b.addEventListener('click', function(){
          release();
          view.setCenter(pt.lon, pt.lat, view.zoom < 11 ? 13 : view.zoom);
          lists.select(pt);
          showPanel(null);
        });
        textEl(b, 'm-no', (pt.rte ? '(' + pt.rte + ') ' : '') + (i + 1));
        textEl(b, '', pt.name);
        textEl(b, 'm-crd', MapCoords.format(fmt, pt.lat, pt.lon));
        rows.appendChild(b);
      });
    },
    // SEL: sparade rutter, tryck = visa/dolj pa kartan. REC: spela in, tryck igen = stoppa och spara.
    rte: function(el){
      if(selOpen){
        const rows = rowsEl(el), cur = routeSel();
        if(!rec.list().length) textEl(rows, 'm-none', 'NO ROUTES');
        rec.list().forEach(function(r){
          const b = document.createElement('button');
          b.className = 'm-btn m-pt ' + choice(r === cur);
          b.addEventListener('click', function(){
            ui.rteId = r === cur ? null : r.id;
            if(r !== cur && ori !== 'gps'){ const p = MapRec.line(r)[0]; view.setCenter(p[1], p[0], view.zoom); }
            view.redraw(); again();
          });
          textEl(b, 'm-no', r.stars ? r.stars + '/5' : '-');
          textEl(b, '', r.name);
          textEl(b, 'm-crd', fmtDist(r.len));
          rows.appendChild(b);
          if(r === cur) button(rows, 'EDIT', '', '', function(){ openSave(r); });
        });
      }
      const keys = rowsEl(el, 'm-keys m-two'), st = rec.state();
      button(keys, 'SEL', '', toggle(selOpen), function(){ selOpen = !selOpen; again(); });
      button(keys, st === 'done' ? 'SAVE' : 'REC', '', st === 'done' ? 'warn' : toggle(st === 'rec'), function(){
        if(st === 'off'){ gps.setOn(true); rec.start(); rec.fix(gps.pos()); showPanel(null); return; }
        rec.stop();
        if(rec.state() === 'done') openSave(null); else showPanel(null);   // kortare an 10 m: inget att spara
        view.redraw();
      });
    },
    rsave: function(el){
      const f = document.createElement('form'), inp = document.createElement('input');
      inp.className = 'm-input'; inp.placeholder = 'NAME'; inp.value = draft.name; inp.maxLength = 40;
      inp.setAttribute('enterkeyhint', 'done'); inp.setAttribute('autocorrect', 'off'); inp.spellcheck = false;
      inp.addEventListener('input', function(){ draft.name = inp.value; });
      f.addEventListener('submit', function(ev){ ev.preventDefault(); inp.blur(); });
      f.appendChild(inp); el.appendChild(f);
      textEl(el, 'm-value', fmtDist(draft.len));
      const g = rowsEl(el, 'm-stars');
      [1, 2, 3, 4, 5].forEach(function(n){
        button(g, String(n), '', choice(draft.stars === n), function(){ draft.stars = draft.stars === n ? 0 : n; again(); });
      });
      const r = rowsEl(el, 'm-grid2');
      button(r, 'SAVE', '', '', saveRoute);
      button(r, draft.sure ? 'SURE' : 'DEL', '', draft.sure ? 'warn' : '', function(){   // tva tryck raderar
        if(!draft.sure){ draft.sure = true; again(); return; }
        if(!draft.id) rec.discard(); else if(!rec.remove(draft.id)){ MapDiag.raise('RTE-01'); return; }
        draft = null; showPanel(null); view.redraw();
      });
    },
    goto: function(el){
      const f = document.createElement('form'), inp = document.createElement('input');
      f.className = 'm-form';
      inp.className = 'm-input'; inp.placeholder = 'COORD'; inp.setAttribute('enterkeyhint', 'go');
      inp.setAttribute('autocapitalize', 'characters'); inp.setAttribute('autocorrect', 'off'); inp.spellcheck = false;
      f.appendChild(inp);
      f.addEventListener('submit', function(ev){
        ev.preventDefault();
        const t = inp.value.trim();
        if(!t) return;
        const p = MapCoords.parseAny(t, fmt);
        if(!p){ MapDiag.raise('CRD-02', t); return; }      // syns som gul OPTN, texten star kvar
        MapDiag.clear('CRD-02');
        inp.blur();
        release();
        view.setCenter(p.lon, p.lat, view.zoom < 11 ? 13 : view.zoom);
        selName = '';
        sel.set(p);
        showPanel(null);
      });
      el.appendChild(f);
      button(f, 'GO', '', '', function(){ f.requestSubmit ? f.requestSubmit() : f.dispatchEvent(new Event('submit', { cancelable: true })); }).type = 'button';
      inp.focus();
    },
    optn: function(el){
      // DRIVING overst, RNG (RDEV:s langd framat, m) bara nar det ar pa
      const dr = rowsEl(el, 'm-grid');
      button(dr, 'DRV', '', toggle(driving), function(){ setDriving(!driving); again(); });
      if(driving){
        const rng = function(d){
          const k = Math.max(0, Math.min(RANGES.length - 1, RANGES.indexOf(drive.range()) + d));
          drive.setRange(ui.range = RANGES[k]); again();
        };
        button(dr, 'RNG', String(drive.range()));
        button(dr, '▼', '', '', function(){ rng(-1); });
        button(dr, '▲', '', '', function(){ rng(1); });
      }
      button(dr, 'OFFL', '', '', function(){ setOffl(true); });
      const c = rowsEl(el, 'm-grid');
      c.style.marginTop = '14px';
      MapCoords.FORMATS.forEach(function(x){
        button(c, x.short || x.label, '', choice(x.id === fmt), function(){ fmt = x.id; again(); renderHud(); });
      });
      textEl(el, 'm-head', 'ANGLE');
      const a = rowsEl(el, 'm-grid');
      [['deg', 'DEG'], ['mil', 'MIL']].forEach(function(x){
        button(a, x[1], '', choice(x[0] === ang), function(){ ang = x[0]; again(); view.redraw(); });
      });
      textEl(el, 'm-head', 'SCREEN');
      const sc = rowsEl(el, 'm-grid');
      [['auto', 'AUTO'], ['port', 'PORT'], ['land', 'LAND']].forEach(function(x){
        button(sc, x[1], '', choice(x[0] === screenMode), function(){ screenMode = x[0]; applyScreen(); again(); });
      });
      textEl(el, 'm-head', 'LANTMÄTERIET' + (MapGpkg.hasToken() ? ' - SAVED' : ''));
      const lm = document.createElement('form');
      lm.className = 'm-form m-login';
      const lmIn = function(form, hint, type){
        const i = document.createElement('input');
        i.className = 'm-input'; i.placeholder = hint; i.type = type; i.spellcheck = false;
        i.setAttribute('autocapitalize', 'off'); i.setAttribute('autocorrect', 'off');
        form.appendChild(i);
        return i;
      };
      const lmU = lmIn(lm, 'USER', 'text'), lmP = lmIn(lm, 'PASSWORD', 'password');
      lm.addEventListener('submit', function(ev){
        ev.preventDefault();
        if(!lmU.value || !lmP.value) return;
        ui.lm = MapGpkg.token(lmU.value.trim(), lmP.value);
        MapGpkg.setToken(ui.lm); saveUi(); again();
      });
      el.appendChild(lm);
      const lmRow = rowsEl(el, 'm-grid');
      button(lmRow, 'SAVE', '', '', function(){ lm.requestSubmit ? lm.requestSubmit() : lm.dispatchEvent(new Event('submit', { cancelable: true })); });
      if(ui.lm) button(lmRow, 'CLR', '', '', function(){ delete ui.lm; MapGpkg.setToken(''); saveUi(); again(); });
      textEl(el, 'm-head', 'COMPUTER' + (ui.sync ? ' - LINKED' : ''));
      const sy = document.createElement('form');
      sy.className = 'm-form m-login';
      const syC = lmIn(sy, 'CODE FROM COMPUTER OPTN', 'text');
      sy.addEventListener('submit', function(ev){
        ev.preventDefault();
        if(!syC.value.trim()) return;
        try{ ui.sync = MapExport.parseCode(syC.value); }
        catch(e){ MapDiag.raise('SYN-01', e.message); showPanel('diag'); return; }
        delete ui.syncTag; delete ui.syncAt;
        saveUi(); pull(true);
      });
      el.appendChild(sy);
      const syRow = rowsEl(el, 'm-grid');
      button(syRow, 'SAVE', '', '', function(){ sy.requestSubmit ? sy.requestSubmit() : sy.dispatchEvent(new Event('submit', { cancelable: true })); });
      if(ui.sync){
        button(syRow, 'SYNC', '', '', function(){ pull(true); });
        button(syRow, 'CLR', '', '', function(){ delete ui.sync; delete ui.syncTag; delete ui.syncAt; MapDiag.clear('SYN-01'); saveUi(); again(); });
      }
      textEl(el, 'm-head', 'BATTERY');
      textEl(el, 'm-value', batteryLeft());
      button(rowsEl(el, 'm-grid'), 'DIAG', '', MapDiag.active().length ? 'warn' : '', function(){ showPanel('diag'); }).style.marginTop = '14px';
    },
    // Bara aktiva fel, felen ar sallsynta och skarmen smal.
    diag: function(el){
      const r = rowsEl(el);
      MapDiag.render(r);
      r.querySelectorAll('.dg-row:not(.dg-fail)').forEach(function(x){ x.remove(); });
      r.querySelectorAll('.dg-st').forEach(function(x){ x.textContent = 'FAIL'; });
      if(!r.children.length) textEl(r, 'm-none', 'NO FAULTS');
    },
  };

  // ---- Import: filen kontrolleras HELT innan nagot ersatts. ----
  function importFail(t){ MapDiag.raise('IMP-01', t); showPanel('diag'); }
  $('m-file').addEventListener('change', function(){
    const f = this.files[0];
    this.value = '';
    if(!f) return;
    if(f.size > MAX_FILE){ importFail('file too large (' + Math.round(f.size / 1e6) + ' MB)'); return; }
    f.text().then(applyImport).catch(function(e){ importFail(e.message); });
  });
  function applyImport(t){
    const d = MapExport.parse(t);
    if(!ls.set(KEY_DATA, t)) throw new Error('storage full');
    MapDiag.clear('IMP-01');
    data = d;
    delete ui.listId; delete ui.on;
    unit = d.dist || unit; ang = d.ang || ang; fmt = d.fmt || fmt;
    lists.select(null, true); sel.clear();
    lists.load(); draw.load();
    release();
    if(d.view){ view.setCenter(d.view.lon, d.view.lat, d.view.zoom); view.setRotation(ori === 'nup' ? 0 : d.view.rot || 0); }
    showPanel(null); saveUi();
  }

  // ---- EXPT fran datorn: krypterad fil i en hemlig gist. Hamtas nar appen oppnas eller
  // kommer tillbaka. Utan nat hander inget (bara SYNC-knappen visar det som fel).
  // ponytail: GitHub tillater 60 anrop/h per IP utan inloggning, och det delas med andra pa
  // samma mobiloperator-IP. 304 (ETag) raknas inte. Hamta via raw-adressen om SYN-01 blir vanligt.
  let pulling = false;
  async function pull(manual){
    if(!ui.sync || pulling) return;
    pulling = true;
    try{
      const h = { Accept: 'application/vnd.github+json' };
      if(ui.syncTag) h['If-None-Match'] = ui.syncTag;
      const r = await fetch('https://api.github.com/gists/' + ui.sync.gist, { headers: h, cache: 'no-store' });
      if(r.status !== 304){
        if(!r.ok) throw new Error(r.status === 404 ? 'not found, check the code' : 'GitHub answered ' + r.status);
        const g = await r.json();
        if(g.updated_at !== ui.syncAt){
          const f = Object.values(g.files)[0];
          applyImport(await MapExport.unseal(f.truncated ? await (await fetch(f.raw_url)).text() : f.content, ui.sync.key));
          ui.syncAt = g.updated_at;
        }
        ui.syncTag = r.headers.get('ETag') || '';
        saveUi();
      }
      MapDiag.clear('SYN-01');
      if(manual) showPanel(null);
    }catch(e){
      if(manual || !(e instanceof TypeError)) MapDiag.raise('SYN-01', e.message);     // TypeError = inget nat
      if(manual) showPanel('diag');
    }finally{ pulling = false; }
  }

  // Telefonens val sparas nar man gor nagot och nar appen lamnas (iOS stanger utan varning).
  function saveUi(){
    const ov = {};
    Object.keys(OVERLAYS).forEach(function(k){ ov[k] = OVERLAYS[k].l.visible; });
    ls.set(KEY_UI, JSON.stringify(Object.assign(ui, { unit: unit, ang: ang, fmt: fmt, base: base, dim: dim, ov: ov, ori: ori, skCol: skCol, screen: screenMode,
      lon: view.lon, lat: view.lat, zoom: view.zoom, rot: view.rot })));
  }
  document.addEventListener('visibilitychange', function(){ if(document.hidden) saveUi(); else pull(); });
  window.addEventListener('pagehide', saveUi);
  // Skarmen slacks inte medan appen syns (Wake Lock, iOS 16.4+, i hemskarmsappen 18.4+).
  // Laset slapps av iOS nar sidan doljs: be om det igen nar den syns och vid tryck.
  let wake = null;
  const keepAwake = function(){
    if(!navigator.wakeLock || document.hidden || (wake && !wake.released)) return;
    navigator.wakeLock.request('screen').then(function(w){ wake = w; }).catch(function(){});
  };
  keepAwake();
  document.addEventListener('visibilitychange', keepAwake);
  document.addEventListener('touchend', keepAwake, { passive: true });

  // ---- Start ----
  applyBase();
  lists.load(); draw.load();
  draw.setColor(skCol);
  if(ui.listId !== undefined){
    const st = lists.state(), i = st.lists.findIndex(function(l){ return l.id === ui.listId; });
    st.active = i < 0 ? null : i;
  }
  if(ui.on) draw.setActiveSet({ on: ui.on });
  // Sparat DRIVING: GPS pa direkt (som setDriving), RDEV/DEND som de var
  if(RANGES.indexOf(ui.range) >= 0) drive.setRange(ui.range);
  drive.setRdev(!!ui.rdev); drive.setDend(!!ui.dend);
  if(driving) gps.setOn(true);
  refreshBar();
  applyScreen();                                       // knappmenyn finns nu - kartan far ratt hojd
  pull();
  // Canvastext anvander fonten forst nar den ar laddad.
  if(document.fonts && document.fonts.load) document.fonts.load('18px ViperDisplay').then(function(){ fitKey = ''; renderHud(); ML.names.invalidate(); view.redraw(); });
  // Service worker bara pa en riktig https-adress - lokalt skulle den ge gamla filer under utveckling.
  if('serviceWorker' in navigator && window.isSecureContext && !/^(localhost|127\.)/.test(location.hostname)){
    navigator.serviceWorker.register('sw.js').catch(function(e){ MapDiag.raise('RES-01', 'sw.js: ' + e.message); });
  }
  window.MAPM = { view: view, lists: lists, draw: draw, sel: sel, gps: gps, ruler: ruler, los: los, ML: ML, drive: drive, showPanel: showPanel, hitAt: hitAt };
})();

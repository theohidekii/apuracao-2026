(function () {
  'use strict';

  var GEO = window.UF_GEO;
  // rótulos das abas de cargo (interface, não são dados de eleição)
  var CARGOS = { presidente: { rotulo: 'Presidente' }, governadores: { rotulo: 'Governadores' }, senado: { rotulo: 'Senado' }, deputados: { rotulo: 'Deputados' } };
  var CADEIRAS = { SP: 70, MG: 53, RJ: 46, BA: 39, RS: 31, PR: 30, PE: 25, CE: 22, MA: 18, PA: 17, GO: 17, SC: 16, PB: 12, ES: 10, PI: 10, AL: 9, AM: 8, RN: 8, MT: 8, DF: 8, MS: 8, SE: 8, RO: 8, TO: 8, AC: 8, AP: 8, RR: 8 };
  // estados pequenos do litoral leste: o rótulo sai do mapa, numa caixa à direita, ligado por uma linha
  var FORA = ['RN', 'PB', 'PE', 'AL', 'SE', 'ES', 'RJ'];

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var el = function (tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var norm = function (s) { return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); };
  var ini = function (nome) {
    var p = nome.replace(/^(Veterinário|Escritor|Coronel)\s+/i, '').split(/\s+/);
    return (p[0][0] + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
  };

  // ---------- estado ----------
  var S = { ano: 2026, turno: 1, D: null, carregando: false, cargo: 'presidente', vista: 'municipios', hoverM: null, cand: null, uf: null, hover: null, exterior: false, dragging: false };
  var W = 0, H = 0, phone = false;
  var box = { x: 0, y: 0, w: 0, h: 0 };          // área do mapa em px
  var view = { k: 1, x: 0, y: 0 }, base = 1, bounds;  // vista em coordenadas do mapa
  var anim = null;

  // ---------- geometria ----------
  var states = GEO.map(function (g) {
    var path = new Path2D(), best = null, bestA = -1, sb = [1e9, 1e9, -1e9, -1e9];
    g.p.forEach(function (poly) {
      poly.forEach(function (ring, i) {
        ring.forEach(function (pt, j) {
          j ? path.lineTo(pt[0], pt[1]) : path.moveTo(pt[0], pt[1]);
          if (pt[0] < sb[0]) sb[0] = pt[0]; if (pt[1] < sb[1]) sb[1] = pt[1]; if (pt[0] > sb[2]) sb[2] = pt[0]; if (pt[1] > sb[3]) sb[3] = pt[1];
        });
        path.closePath();
      });
      var a = Math.abs(area(poly[0]));
      if (a > bestA) { bestA = a; best = poly[0]; }
    });
    // municípios do estado: um caminho por município (hover e clique) e um só para todos (linhas finas)
    var all = new Path2D(), muns = (window.MUN_GEO[g.uf] || []).map(function (m) {
      var p = new Path2D(), mb = [1e9, 1e9, -1e9, -1e9];
      m[2].forEach(function (r) {
        for (var i = 0; i < r.length; i += 2) {
          i ? p.lineTo(r[i], r[i + 1]) : p.moveTo(r[0], r[1]);
          if (r[i] < mb[0]) mb[0] = r[i]; if (r[i] > mb[2]) mb[2] = r[i]; if (r[i + 1] < mb[1]) mb[1] = r[i + 1]; if (r[i + 1] > mb[3]) mb[3] = r[i + 1];
        }
        p.closePath();
      });
      all.addPath(p);
      return { code: m[0], nome: m[1], path: p, b: mb };
    });
    return { uf: g.uf, nome: g.nome, reg: g.reg, path: path, c: centroid(best), muns: muns, all: all, b: sb };
  });
  var byUf = {}; states.forEach(function (s) { byUf[s.uf] = s; });
  function area(r) { var a = 0; for (var i = 0, n = r.length; i < n; i++) { var p = r[i], q = r[(i + 1) % n]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; }
  function centroid(r) {
    var a = area(r), cx = 0, cy = 0;
    for (var i = 0, n = r.length; i < n; i++) { var p = r[i], q = r[(i + 1) % n], f = p[0] * q[1] - q[0] * p[1]; cx += (p[0] + q[0]) * f; cy += (p[1] + q[1]) * f; }
    return [cx / (6 * a), cy / (6 * a)];
  }
  (function () {
    var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    GEO.forEach(function (g) { g.p.forEach(function (poly) { poly[0].forEach(function (pt) { x0 = Math.min(x0, pt[0]); x1 = Math.max(x1, pt[0]); y0 = Math.min(y0, pt[1]); y1 = Math.max(y1, pt[1]); }); }); });
    bounds = { x0: x0, y0: y0, x1: x1, y1: y1 };
  })();
  var bBrasil = bounds, bMundo = { x0: -180 * Math.cos(14 * Math.PI / 180), x1: 180 * Math.cos(14 * Math.PI / 180), y0: -83, y1: 60 };
  // ajustes finos de posição dos rótulos dentro do mapa
  var AJUSTE = { MA: [0, 0], PA: [0, 0], GO: [0, 0], ES: [0, 0] };

  // ---------- DOM ----------
  var app = $('#app'), hud, cv, ctx, ov, octx, lbls, tip, mapwrap, zoomUp, zoomDown;
  var dpr = Math.min(window.devicePixelRatio || 1, 2);

  function build() {
    app.innerHTML = '';
    hud = el('div', 'hud');
    hud.innerHTML =
      '<header class="hudtop">' +
        '<div class="brand"><b>Apuração 2026</b><span>Resultados · eleições de 2026</span></div>' +
        '<div class="switch" role="group" aria-label="Cargo"></div>' +
        '<button class="sbtn" aria-label="Buscar estado"><svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.6" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M10.5 10.5L14 14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg><span>Buscar</span><kbd>Ctrl K</kbd></button>' +
        '<div class="status">' +
          '<span class="live"><i></i><span class="lt">Conectando aos resultados…</span></span>' +
          '<button class="expill exbtn" aria-pressed="false" aria-label="Ver os votos do exterior"><svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.3"><circle cx="8" cy="8" r="6.2"/><path d="M1.8 8h12.4M8 1.8c2 2 3 4 3 6.2s-1 4.2-3 6.2c-2-2-3-4-3-6.2s1-4.2 3-6.2z"/></svg><span>Exterior</span></button>' +
          '<button class="btn shb" aria-label="Compartilhar esta vista" title="Compartilhar esta vista"><svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 10.5V2M5 4.8L8 2l3 2.8M3.5 8v5h9V8"/></svg></button>' +
          '<button class="btn tvb" aria-label="Tela cheia" title="Tela cheia"><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 5V1.5H5M9 1.5h3.5V5M12.5 9v3.5H9M5 12.5H1.5V9"/></svg><span class="lbl">Tela cheia</span></button>' +
        '</div>' +
      '</header>' +
      '<div class="maptop"></div>' +
      '<div class="mapwrap"><canvas class="map"></canvas><canvas class="ov"></canvas><div class="lbls"></div><div class="tip"></div></div>' +
      '<div class="zoomctl"><button class="zi" aria-label="Aproximar"><svg width="12" height="12" viewBox="0 0 12 12"><path d="M6 1.5v9M1.5 6h9" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></button><button class="zo" aria-label="Afastar"><svg width="12" height="12" viewBox="0 0 12 12"><path d="M1.5 6h9" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></button></div>' +
      '<aside class="col l"></aside><aside class="col r"></aside>';
    app.appendChild(hud);

    cv = $('canvas.map', hud); ctx = cv.getContext('2d'); ov = $('canvas.ov', hud); octx = ov.getContext('2d');
    lbls = $('.lbls', hud); tip = $('.tip', hud); mapwrap = $('.mapwrap', hud);
    zoomUp = $('.zi', hud); zoomDown = $('.zo', hud);

    // abas de cargo
    var sw = $('.switch', hud);
    Object.keys(CARGOS).forEach(function (k) {
      var b = el('button', '', CARGOS[k].rotulo); b.dataset.k = k; b.setAttribute('aria-pressed', String(k === S.cargo));
      b.onclick = function () { setCargo(k); }; sw.appendChild(b);
    });

    buildMapTop(); wire();
  }

  function buildMapTop() {
    var mt = $('.maptop', hud);
    mt.innerHTML = '<div class="crumb"><button class="cr">Brasil</button><i>›</i><span>Exterior</span></div><div class="seg2" role="group" aria-label="O mapa mostra"></div><div class="seg2 turno" role="group" aria-label="Turno"></div><div class="legend"></div>';
    $('.cr', mt).onclick = toggleExterior;
    var tseg = $('.turno', mt);
    [1, 2].forEach(function (t) {
      var b = el('button', '', t + 'º turno'); b.dataset.t = t; b.setAttribute('aria-pressed', String(S.turno === t));
      b.onclick = function () { S.turno = t; S.uf = null; syncTurno(); recarregar(); }; tseg.appendChild(b);
    });
    var seg = $('.seg2', mt);
    [['municipios', 'Municípios'], ['estados', 'Estados'], ['vantagem', 'Vantagem'], ['apurado', 'Apurado']].forEach(function (v) {
      var b = el('button', '', v[1]); b.dataset.v = v[0]; b.setAttribute('aria-pressed', String(S.vista === v[0]));
      b.onclick = function () { setVista(v[0]); }; seg.appendChild(b);
    });
    var cb = el('button', 'cb', 'Candidato<svg class="caret" width="9" height="9" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 3.5L5 6.5L8 3.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>');
    cb.setAttribute('aria-pressed', 'false'); cb.setAttribute('aria-haspopup', 'listbox'); cb.title = 'O mapa de um candidato: onde ele tem mais votos';
    cb.onclick = function (e) {
      e.stopPropagation();
      var old = $('.list', seg); if (old) { old.remove(); return; }
      var l = el('div', 'list'); l.setAttribute('role', 'listbox');
      var sc = histScope(), lst = sc && sc.res ? sc.res.lista.slice(0, 15) : [];
      if (!lst.length) { l.appendChild(el('div', 'empty', 'Selecione um estado para ver o mapa de um candidato')); }
      lst.forEach(function (c) {
        var nome = HIST.bonito(c.nm);
        var b = el('button', '', avatar(nome, c.partido, 22, 8, c.sq) + '<span>' + esc(nome) + '</span>');
        b.onclick = function () { escolherCand(c); l.remove(); };
        l.appendChild(b);
      });
      seg.appendChild(l);
    };
    seg.appendChild(cb);
    document.addEventListener('click', function () { var l = $('.seg2 .list', hud); if (l) l.remove(); });
    renderLegend();
  }

  function renderLegend() {
    var lg = $('.legend', hud); if (!lg) return;
    lg.innerHTML = legendaHist();
  }

  function syncSeg() {
    $$('.seg2:not(.anos):not(.turno) > button', hud).forEach(function (b) {
      if (b.classList.contains('cb')) b.setAttribute('aria-pressed', String(S.vista === 'candidato'));
      else b.setAttribute('aria-pressed', String(S.vista === b.dataset.v));
    });
    renderLegend(); draw();
  }
  function syncTurno() {
    var t2 = $('.turno button[data-t="2"]', hud); t2.disabled = !S.t2 || S.cargo === 'senado' || S.cargo === 'deputados';
    if (t2.disabled && S.turno === 2) S.turno = 1;
    $$('.turno button', hud).forEach(function (b) { b.setAttribute('aria-pressed', String(S.turno === +b.dataset.t)); });
  }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  // ---------- cartão lateral ----------
  function setCargo(k) {
    S.cargo = k; S.uf = null;
    $$('.switch button', hud).forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.k === k)); });
    syncTurno(); S.cand = null; if (S.vista === 'candidato') S.vista = 'municipios'; syncSeg();
    renderCard(); renderLegend(); flyHome(); recarregar();
  }
  function setVista(v) { S.vista = v; syncSeg(); }

  // ---------- layout ----------
  function layout() {
    W = innerWidth; H = innerHeight; phone = W < 1000;
    hud.className = 'hud' + (phone ? ' phone' : '') + ' hist' + (modoExt() ? ' ext' : '');
    hud.style.width = W + 'px'; hud.style.height = H + 'px';
    var m = 20, lw = 336;
    hud.style.setProperty('--lw', lw + 'px');
    var col = $('.col', hud);
    var mt = $('.maptop', hud);
    if (phone) {
      box = { x: 0, y: 100, w: W, h: H - 100 - 16 };
      mt.style.cssText = 'left:' + m + 'px;top:100px;';
      col.style.cssText = 'left:' + m + 'px;right:' + m + 'px;bottom:84px;';
      var cr2 = $('.col.r', hud); if (cr2) cr2.style.cssText = 'left:' + m + 'px;right:' + m + 'px;bottom:' + 20 + 'px;';
      $('.zoomctl', hud).style.cssText = 'left:' + m + 'px;top:' + (H - 96) + 'px';
    } else {
      var left = m + lw + 20;
      box = { x: left, y: 100, w: W - left - m - (modoExt() ? lw + 20 : 0), h: H - 100 - 24 };
      mt.style.cssText = 'left:' + left + 'px;top:72px;';
      col.style.cssText = 'left:' + m + 'px;top:72px;bottom:20px;width:' + lw + 'px;';
      var cr = $('.col.r', hud); if (cr) cr.style.cssText = 'right:' + m + 'px;top:72px;bottom:20px;width:' + lw + 'px;';
      $('.zoomctl', hud).style.cssText = 'left:' + (left + 4) + 'px;top:' + (H - 28) + 'px';
    }
    mapwrap.style.cssText = 'left:' + box.x + 'px;top:' + box.y + 'px;width:' + box.w + 'px;height:' + box.h + 'px;';
    cv.width = Math.round(box.w * dpr); cv.height = Math.round(box.h * dpr);
    cv.style.width = box.w + 'px'; cv.style.height = box.h + 'px';
    ov.width = cv.width; ov.height = cv.height; ov.style.width = cv.style.width; ov.style.height = cv.style.height;
    cache.view = null;                       // o bitmap em cache tinha outro tamanho
    recalcBase();
    var home = homeView();
    if (!anim) { view = home; }
    draw();
  }
  function recalcBase() {
    var bw = bounds.x1 - bounds.x0, bh = bounds.y1 - bounds.y0;
    base = Math.min((box.w - 24) / bw, (box.h - 24) / bh);
  }
  function homeView() {
    var padR = 0, bw = bounds.x1 - bounds.x0, bh = bounds.y1 - bounds.y0;
    return { k: 1, x: (box.w - padR - bw * base) / 2 - bounds.x0 * base, y: (box.h - bh * base) / 2 - bounds.y0 * base };
  }
  // converte coordenada do mapa em pixel da área do mapa
  function toScreen(p) { return [p[0] * base * view.k + view.x, p[1] * base * view.k + view.y]; }
  function toWorld(sx, sy) { return [(sx - view.x) / (base * view.k), (sy - view.y) / (base * view.k)]; }

  // ---------- desenho em duas camadas ----------
  // base (canvas.map): preenchimento + linhas de 5.571 municípios; cara, então só é refeita quando os dados/estado mudam
  //                    ou quando o zoom/arraste termina. Durante o gesto, mostra-se o último resultado como bitmap (quase de graça).
  // overlay (canvas.ov): destaque do mouse, estado selecionado, cidades do exterior e linhas dos rótulos; barato, refeito a cada quadro.
  var cache = { cv: null, view: null }, movendo = false, tCheio = 0, pend = { base: false, ov: false, raf: 0 };
  function draw() { movendo = false; clearTimeout(tCheio); pedir(true); }              // dados ou estado mudaram: redesenho completo
  function drawMov() { movendo = true; pedir(true); agendaCheio(140); }                  // zoom/arraste: bitmap em cache e, ao parar, redesenho completo
  function drawOv() { pedir(false); }                                                    // hover: só a camada de cima
  function drawAgora() { movendo = false; clearTimeout(tCheio); pend.base = pend.ov = true; if (pend.raf) { cancelAnimationFrame(pend.raf); pend.raf = 0; } quadro(); }
  function agendaCheio(ms) { clearTimeout(tCheio); tCheio = setTimeout(function () { movendo = false; pedir(true); }, ms); }
  function pedir(base) {                                                                // junta vários pedidos num só quadro
    if (base) pend.base = true; pend.ov = true;
    if (document.hidden) { quadro(); return; }                                          // aba oculta não recebe requestAnimationFrame
    if (!pend.raf) pend.raf = requestAnimationFrame(quadro);
  }
  function quadro() {
    pend.raf = 0; if (!ctx) return;
    if (pend.base) { pend.base = false; if (movendo && cache.view) bitmap(); else renderBase(); }
    if (pend.ov) { pend.ov = false; renderOv(); }
  }
  function renderBase() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, box.w, box.h);
    if (modoExt()) baseExt(); else baseBrasil();
    if (!cache.cv) cache.cv = document.createElement('canvas');                         // guarda o resultado para o próximo gesto
    if (cache.cv.width !== cv.width || cache.cv.height !== cv.height) { cache.cv.width = cv.width; cache.cv.height = cv.height; }
    var c = cache.cv.getContext('2d'); c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, cache.cv.width, cache.cv.height); c.drawImage(cv, 0, 0);
    cache.view = { k: view.k, x: view.x, y: view.y };
  }
  // reaproveita o último desenho completo, movido e escalado para a vista atual
  function bitmap() {
    var s = view.k / cache.view.k, dx = view.x - cache.view.x * s, dy = view.y - cache.view.y * s;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.drawImage(cache.cv, dx * dpr, dy * dpr, cache.cv.width * s, cache.cv.height * s);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function vistaMunicipal() { return S.vista === 'municipios' || S.vista === 'candidato' || S.vista === 'vantagem' || S.vista === 'apurado'; }

  function baseBrasil() {
    var sc = base * view.k, mun = vistaMunicipal();
    ctx.save(); ctx.translate(view.x, view.y); ctx.scale(sc, sc);
    states.forEach(function (s) { ctx.fillStyle = S.uf === s.uf ? '#2a2825' : '#201e1b'; ctx.fill(s.path); });
    if (S.D) states.forEach(function (s) { fillsFor(s).forEach(function (f) { ctx.fillStyle = f.color; ctx.fill(f.path); }); });
    if (mun) {
      // divisões municipais: linhas finas, mais nítidas conforme o zoom
      ctx.lineWidth = Math.max(.35, .6 / Math.sqrt(view.k)) / sc;
      ctx.strokeStyle = S.D && S.vista !== 'apurado' ? 'rgba(15,14,13,' + Math.min(.6, .3 + view.k * .04) + ')' : 'rgba(250,250,249,' + Math.min(.16, .06 + view.k * .012) + ')';
      states.forEach(function (s) { ctx.stroke(s.all); });
    }
    ctx.lineWidth = (S.D ? 1.4 : 1.1) / sc; ctx.strokeStyle = S.D ? 'rgba(250,250,249,.62)' : 'rgba(250,250,249,.34)';
    states.forEach(function (s) { ctx.stroke(s.path); });
    if (S.uf) { ctx.lineWidth = 1.8 / sc; ctx.strokeStyle = 'rgba(250,250,249,.7)'; ctx.stroke(byUf[S.uf].path); }
    ctx.restore();
  }

  function renderOv() {
    octx.setTransform(dpr, 0, 0, dpr, 0, 0); octx.clearRect(0, 0, box.w, box.h);
    if (modoExt()) { ovExt(); return; }
    var sc = base * view.k, mun = vistaMunicipal();
    octx.save(); octx.translate(view.x, view.y); octx.scale(sc, sc);
    if (mun && S.hoverM) {
      var hm = byUf[S.hoverM.uf].muns[S.hoverM.i];
      octx.fillStyle = 'rgba(250,250,249,.16)'; octx.fill(hm.path);
      octx.lineWidth = 1.3 / sc; octx.strokeStyle = 'rgba(250,250,249,.75)'; octx.stroke(hm.path);
    } else if (S.hover && !mun) {
      octx.fillStyle = 'rgba(250,250,249,.05)'; octx.fill(byUf[S.hover].path);
      octx.lineWidth = 1.5 / sc; octx.strokeStyle = 'rgba(250,250,249,.45)'; octx.stroke(byUf[S.hover].path);
    }
    octx.restore();
    drawLabels();
  }

  var lblEls = {};
  function posLbl(e, l, t) { l = Math.round(l * 10) / 10; t = Math.round(t * 10) / 10; if (e._l !== l || e._t !== t) { e._l = l; e._t = t; e.style.left = l + 'px'; e.style.top = t + 'px'; } }
  function drawLabels() {
    var outs = FORA.filter(function () { return !phone || true; });
    var ys = {}; var fixedY = {};
    // posições das caixas externas: coluna à direita do mapa
    var xr = 0;
    states.forEach(function (s) { var p = toScreen(s.c); xr = Math.max(xr, p[0]); });
    var right = Math.min(box.w - 56, Math.max.apply(null, states.map(function (s) { return s.uf === 'RN' || s.uf === 'PB' || s.uf === 'PE' || s.uf === 'AL' || s.uf === 'SE' ? toScreen(s.c)[0] : 0; })) + 46);
    var order = ['RN', 'PB', 'PE', 'AL', 'SE'];
    var y0 = toScreen(byUf.RN.c)[1] - 6;
    order.forEach(function (u, i) { ys[u] = y0 + i * 26 + 8; });
    ys.ES = toScreen(byUf.ES.c)[1] + 2; ys.RJ = Math.max(toScreen(byUf.RJ.c)[1] + 14, ys.ES + 28);
    var lastY = ys.RJ + 30;
    var boxes = [];

    states.forEach(function (s) {
      var e = lblEls[s.uf];
      if (!e) { e = lblEls[s.uf] = el('div', 'lbl', s.uf); lbls.appendChild(e); e.dataset.uf = s.uf; e.addEventListener('click', function () { selectUf(s.uf); }); }
      var out = FORA.indexOf(s.uf) >= 0 && view.k < 2.2;
      var p = toScreen(s.c);
      var inView = p[0] > -20 && p[0] < box.w + 20 && p[1] > -20 && p[1] < box.h + 20;
      var dsp = inView || out ? '' : 'none'; if (e._d !== dsp) { e._d = dsp; e.style.display = dsp; }
      if (e._box !== out) { e._box = out; e.classList.toggle('box', out); }
      var hot = S.hover === s.uf || S.uf === s.uf; if (e._hot !== hot) { e._hot = hot; e.classList.toggle('hot', hot); }
      if (out) { posLbl(e, right, ys[s.uf]); boxes.push([p, ys[s.uf], right]); }
      else posLbl(e, p[0], p[1]);
    });
    // caixa do exterior
    var ex = lblEls.__ext;
    if (!ex) {
      ex = lblEls.__ext = el('div', 'lbl box gl', '<svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.3"><circle cx="8" cy="8" r="6.2"/><path d="M1.8 8h12.4M8 1.8c2 2 3 4 3 6.2s-1 4.2-3 6.2c-2-2-3-4-3-6.2s1-4.2 3-6.2z"/></svg>');
      ex.title = 'Votos do exterior'; ex.addEventListener('click', function () { toggleExterior(); }); lbls.appendChild(ex);
    }
    posLbl(ex, right, lastY + 12); if (ex._hot !== S.exterior) { ex._hot = S.exterior; ex.classList.toggle('hot', S.exterior); }
    var dx2 = view.k < 2.2 ? '' : 'none'; if (ex._d !== dx2) { ex._d = dx2; ex.style.display = dx2; }

    // linhas de ligação
    octx.save();
    octx.setTransform(dpr, 0, 0, dpr, 0, 0);
    octx.strokeStyle = 'rgba(250,250,249,.28)'; octx.lineWidth = 1;
    if (view.k < 2.2) boxes.forEach(function (b) {
      octx.beginPath(); octx.moveTo(b[0][0], b[0][1]);
      octx.lineTo(b[2] - 14, b[1]); octx.lineTo(b[2], b[1]); octx.stroke();
    });
    octx.restore();
  }

  // ---------- vista: zoom e navegação ----------
  function clampK(k) { return Math.max(1, Math.min(14, k)); }
  function zoomAt(sx, sy, f, instant) {
    var nk = clampK(view.k * f); f = nk / view.k;
    var nx = sx - (sx - view.x) * f, ny = sy - (sy - view.y) * f;
    setView({ k: nk, x: nx, y: ny }, instant);
  }
  function clampView(v) {
    if (v.k <= 1.001) return homeView();
    var x0 = bounds.x0 * base * v.k + v.x, x1 = bounds.x1 * base * v.k + v.x, y0 = bounds.y0 * base * v.k + v.y, y1 = bounds.y1 * base * v.k + v.y, m = 80;
    if (x1 < m) v.x += m - x1; if (x0 > box.w - m) v.x -= x0 - (box.w - m);
    if (y1 < m) v.y += m - y1; if (y0 > box.h - m) v.y -= y0 - (box.h - m);
    return v;
  }
  function setView(v, instant) {
    v = clampView(v);
    if (instant) { anim = null; view = v; updateZoomBtns(); drawMov(); return; }
    var from = { k: view.k, x: view.x, y: view.y }, t0 = performance.now(), dur = 520;
    var id = anim = {};
    (function step(t) {
      if (anim !== id) return;
      var p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 4);
      view = { k: from.k + (v.k - from.k) * e, x: from.x + (v.x - from.x) * e, y: from.y + (v.y - from.y) * e };
      drawMov();
      if (p < 1) requestAnimationFrame(step); else { anim = null; updateZoomBtns(); agendaCheio(40); }
    })(t0);
  }
  function flyHome() { setView(homeView()); }
  function updateZoomBtns() { zoomUp.disabled = view.k >= 14; zoomDown.disabled = view.k <= 1.001; }

  function selectUf(uf) {
    if (S.uf === uf) { S.uf = null; renderCard(); flyHome(); return; }
    S.uf = uf; renderCard(); observaUf(uf); drawAgora();      // o destaque do estado aparece já, antes do zoom animado
    // enquadra o estado
    var s = byUf[uf], x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    GEO.filter(function (g) { return g.uf === uf; })[0].p.forEach(function (poly) { poly[0].forEach(function (pt) { x0 = Math.min(x0, pt[0]); x1 = Math.max(x1, pt[0]); y0 = Math.min(y0, pt[1]); y1 = Math.max(y1, pt[1]); }); });
    var k = clampK(Math.min((box.w * .7) / ((x1 - x0) * base), (box.h * .7) / ((y1 - y0) * base)));
    var cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    setView({ k: k, x: box.w / 2 - cx * base * k, y: box.h / 2 - cy * base * k });
  }

  function hit(sx, sy) {
    var w = toWorld(sx, sy), sc = base * view.k, px = sx * dpr, py = sy * dpr, found = null;
    S.hoverMNext = null;
    octx.save(); octx.setTransform(dpr, 0, 0, dpr, 0, 0); octx.translate(view.x, view.y); octx.scale(sc, sc);
    for (var i = 0; i < states.length; i++) {
      var s = states[i], b = s.b;
      if (w[0] < b[0] || w[0] > b[2] || w[1] < b[1] || w[1] > b[3]) continue;             // fora da caixa do estado: nem testa
      if (!octx.isPointInPath(s.path, px, py)) continue;
      found = s.uf;
      for (var j = 0; j < s.muns.length; j++) {
        var mb = s.muns[j].b;
        if (w[0] < mb[0] || w[0] > mb[2] || w[1] < mb[1] || w[1] > mb[3]) continue;       // só os municípios cuja caixa contém o ponto
        if (octx.isPointInPath(s.muns[j].path, px, py)) { S.hoverMNext = { uf: s.uf, i: j }; break; }
      }
      break;
    }
    octx.restore();
    return found;
  }

  // ---------- eventos ----------
  var ptrs = {}, drag = null;
  function wire() {
    cv.addEventListener('pointerdown', function (e) {
      try { cv.setPointerCapture(e.pointerId); } catch (err) { /* ponteiro já encerrado */ }
      var r = cv.getBoundingClientRect(); ptrs[e.pointerId] = { x: e.clientX - r.left, y: e.clientY - r.top };
      drag = { sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, moved: false, dist: pinchDist() };
    });
    cv.addEventListener('pointermove', function (e) {
      var r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      if (ptrs[e.pointerId]) {
        ptrs[e.pointerId] = { x: x, y: y };
        var ids = Object.keys(ptrs);
        if (ids.length === 2 && drag) {
          var d = pinchDist(); if (drag.dist) { var mid = pinchMid(); zoomAt(mid[0], mid[1], d / drag.dist, true); } drag.dist = d; drag.moved = true; return;
        }
        if (drag && (Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) > 4)) {
          drag.moved = true; cv.classList.add('grabbing'); anim = null; tip.classList.remove('on');
          setView({ k: view.k, x: drag.vx + e.clientX - drag.sx, y: drag.vy + e.clientY - drag.sy }, true);
          return;
        }
      }
      if (modoExt()) { var cd = hitCity(x, y); if (cd !== S.hoverC) { S.hoverC = cd; drawOv(); } cv.style.cursor = cd ? 'pointer' : ''; showTipExt(cd, x, y); return; }
      var h = hit(x, y), m = S.hoverMNext, mk = m ? m.uf + m.i : '', ok = S.hoverM ? S.hoverM.uf + S.hoverM.i : '';
      if (h !== S.hover || mk !== ok) { S.hover = h; S.hoverM = m; drawOv(); }
      showTip(h, x, y);
    });
    function up(e) {
      var r = cv.getBoundingClientRect(); delete ptrs[e.pointerId]; cv.classList.remove('grabbing');
      if (drag && !drag.moved && e.type === 'pointerup' && modoExt()) { var cc = hitCity(e.clientX - r.left, e.clientY - r.top); if (cc) focaPais(cc.cc); }
      else if (drag && !drag.moved && e.type === 'pointerup') { var h = hit(e.clientX - r.left, e.clientY - r.top); if (h) selectUf(h); else if (S.uf) { S.uf = null; renderCard(); flyHome(); } }
      if (!Object.keys(ptrs).length) drag = null;
    }
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('pointerleave', function () { S.hover = null; S.hoverM = null; S.hoverC = null; tip.classList.remove('on'); tipKey = ''; drawOv(); });
    cv.addEventListener('wheel', function (e) {
      e.preventDefault(); var r = cv.getBoundingClientRect();
      zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * (e.ctrlKey ? .01 : .0018)), true);
    }, { passive: false });
    zoomUp.onclick = function () { zoomAt(box.w / 2, box.h / 2, 1.6); };
    zoomDown.onclick = function () { zoomAt(box.w / 2, box.h / 2, 1 / 1.6); };

    $('.sbtn', hud).onclick = openSearch;
    $('.exbtn', hud).onclick = toggleExterior;
    $('.shb', hud).onclick = function () {
      var url = location.href;
      (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(function () { toast('Link copiado'); }, function () { toast('Não foi possível copiar o link'); });
    };
    $('.tvb', hud).onclick = function () {
      if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen && document.documentElement.requestFullscreen();
    };
    addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openSearch(); }
      else if (e.key === 'Escape') { var s = $('.scrim', hud); if (s) s.remove(); else if (S.exterior) toggleExterior(); else if (S.uf) { S.uf = null; renderCard(); flyHome(); } }
    });
    addEventListener('resize', layout);
  }
  function pinchDist() { var k = Object.keys(ptrs); if (k.length < 2) return 0; var a = ptrs[k[0]], b = ptrs[k[1]]; return Math.hypot(a.x - b.x, a.y - b.y); }
  function pinchMid() { var k = Object.keys(ptrs), a = ptrs[k[0]], b = ptrs[k[1]]; return [(a.x + b.x) / 2, (a.y + b.y) / 2]; }

  var tipKey = '';
  function showTip(uf, x, y) {
    if (!uf) { tip.classList.remove('on'); tipKey = ''; return; }
    var s = byUf[uf];
    var m = S.hoverM && byUf[S.hoverM.uf].muns[S.hoverM.i];
    var kt = uf + '|' + (m ? m.code : '') + '|' + (S.D ? S.D.idg || S.D.turno : '');
    if (kt === tipKey && tip.classList.contains('on')) { posTip(x, y); return; }          // mesmo lugar: só acompanha o mouse
    tipKey = kt;
    if (!S.D) {
      tip.innerHTML = '<div class="ph"><i class="uft big">' + uf + '</i><div><b>' + esc(m ? m.nome : s.nome) + '</b><span>Carregando…</span></div></div>';
      posTip(x, y); return;
    }
    var rr = m && S.D.mun[m.code] ? S.D.mun[m.code] : (S.D.uf[uf] || null);
    tip.innerHTML = rr ? popHtml(uf, m ? m.nome : s.nome, m ? s.nome + ' · 100% das seções' : '100% das seções', rr.lista, rr.total)
      : '<div class="ph"><i class="uft big">' + uf + '</i><div><b>' + esc(m ? m.nome : s.nome) + '</b><span>Sem disputa neste cargo</span></div></div>';
    posTip(x, y);
  }

  // ---------- busca ----------
  function openSearch() {
    if ($('.scrim', hud)) return;
    var items = states.map(function (s) { return { t: s.nome, s: s.uf, k: 'Estado', run: function () { selectUf(s.uf); } }; });
    var scrim = el('div', 'scrim'), pal = el('div', 'pal');
    pal.innerHTML = '<input type="text" placeholder="Buscar estado" aria-label="Buscar estado" autocomplete="off" spellcheck="false"><div class="res"></div>';
    scrim.appendChild(pal); hud.appendChild(scrim);
    var inp = $('input', pal), res = $('.res', pal), sel = 0, list = [];
    function render() {
      var q = norm(inp.value.trim());
      list = items.filter(function (i) { return !q || norm(i.t).indexOf(q) >= 0 || norm(i.s).indexOf(q) >= 0; }).slice(0, 30);
      sel = Math.min(sel, Math.max(0, list.length - 1));
      res.innerHTML = list.length ? '' : '<div class="empty">Nada encontrado</div>';
      list.forEach(function (i, n) {
        var b = el('button', n === sel ? 'sel' : '', '<span>' + esc(i.t) + '</span><small>' + i.k + ' · ' + esc(i.s) + '</small>');
        b.onclick = function () { scrim.remove(); i.run(); }; res.appendChild(b);
      });
    }
    inp.addEventListener('input', function () { sel = 0; render(); });
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(list.length - 1, sel + 1); render(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); render(); }
      else if (e.key === 'Enter' && list[sel]) { scrim.remove(); list[sel].run(); }
    });
    scrim.addEventListener('mousedown', function (e) { if (e.target === scrim) scrim.remove(); });
    render(); inp.focus();
  }

  var toastT;
  function toast(msg) {
    var t = $('.toast', hud); if (t) t.remove();
    t = el('div', 'toast', esc(msg)); hud.appendChild(t);
    clearTimeout(toastT); toastT = setTimeout(function () { t.remove(); }, 2400);
  }


  // ========== resultados (lidos do Supabase) ==========
  function pct(v) { return v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function pct1(v) { return v.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }); }
  function nv(v) { return Math.round(v).toLocaleString('pt-BR'); }
  var CHAVE_CARGO = { presidente: 'Presidente', governadores: 'Governador', senado: 'Senador', deputados: 'Deputado federal' };

  function setBrand() {
    $('.brand span', hud).textContent = 'Resultados · eleições de 2026';
    if (AOVIVO.ligado && AOVIVO.gerado) return statusVivo();
    $('.live .lt', hud).textContent = 'Resultados de 2026';
    $('.live', hud).classList.remove('on');
  }

  function recarregar() {
    var cargo = S.cargo, turno = S.turno; S.carregando = true; S.erroDados = false; S.D = null; renderCard(); draw();
    HIST.carregar(cargo, turno).then(function (D) {
      if (cargo !== S.cargo || turno !== S.turno) return;
      aplicaBuffer(D, cargo, turno);
      S.D = D; S.carregando = false; resetPinturas(); renderCard(); renderLegend(); draw();
      if (S.exterior && modoExt()) renderExt();
    }, function () { S.carregando = false; S.erroDados = true; renderCard(); });
  }

  // escopo atual: Brasil, UF selecionada ou exterior
  function histScope() {
    var D = S.D; if (!D) return null;
    if (S.uf) return { res: D.uf[S.uf] || null, nome: byUf[S.uf].nome };
    return { res: D.br, nome: 'Brasil' };
  }

  function escolherCand(c) {
    if (S.cargo !== 'presidente' && !S.uf) { toast('Selecione um estado para ver o mapa de um candidato'); return; }
    S.cand = { n: c.n, nm: c.nm, partido: c.partido }; S.vista = 'candidato'; syncSeg();
  }

  // ----- pinturas do mapa: um Path2D por cor, recalculado quando muda cargo, turno, vista ou candidato -----
  function resetPinturas() { tipKey = ''; states.forEach(function (s) { s._k = null; }); maxCand = 0; }
  function chaveAtual() { return [S.cargo, S.turno, S.vista, S.cand ? S.cand.n : '', S.uf || ''].join('|'); }
  var maxCand = 0, maxChave = '';
  // intensidade da cor: 4 degraus (até 10 · 25 · 45 · mais pontos); na vista Vantagem, contínua
  function tom(margem, vista) { return vista === 'vantagem' ? .3 + .7 * Math.min(1, margem / 50) : HIST.NIVEL_T[HIST.nivel(margem)]; }
  function fillsFor(s) {
    var key = chaveAtual(), D = S.D;
    if (s._k === key) return s.fills;
    var by = {}, add = function (cor, p) { (by[cor] || (by[cor] = new Path2D())).addPath(p); };
    var vista = S.vista, porEstado = vista === 'estados' || !D.temMun || !s.muns.some(function (m) { return D.mun[m.code]; }), r, v;
    if (vista === 'candidato' && S.cand) {
      if (S.cargo === 'presidente' || S.uf === s.uf) {
        var cor = HIST.corPartido(S.cand.partido), peso = function (x) {
          if (!x) return null; for (var i = 0; i < x.lista.length; i++) if (x.lista[i].n === S.cand.n) return x.lista[i].votos / x.total; return 0;
        };
        if (maxChave !== key) {   // maior fatia do candidato no mapa: calibra a escala de cores
          maxChave = key; maxCand = 0;
          states.forEach(function (x) { if (S.cargo === 'presidente' || S.uf === x.uf) x.muns.forEach(function (m) { var w = peso(D.mun[m.code]); if (w > maxCand) maxCand = w; }); });
        }
        if (D.temMun) s.muns.forEach(function (m) { var w = peso(D.mun[m.code]); if (w != null) add(HIST.mix(cor, .18 + .82 * Math.min(1, w / (maxCand || 1))), m.path); });
        else { v = peso(D.uf[s.uf]); if (v != null) add(HIST.mix(cor, .18 + .82 * v), s.path); }
      }
    } else if (vista !== 'apurado') {
      if (porEstado) { r = D.uf[s.uf]; if (r) add(HIST.mix(HIST.corPartido(r.venc.partido), tom(r.margem, vista)), s.path); }
      else s.muns.forEach(function (m) {
        var x = D.mun[m.code]; if (!x) return;
        add(HIST.mix(HIST.corPartido(x.venc.partido), tom(x.margem, vista)), m.path);
      });
    }
    s._k = key; s.fills = Object.keys(by).map(function (c) { return { color: c, path: by[c] }; });
    return s.fills;
  }

  function legendaHist() {
    var D = S.D; if (!D) return '<span>Carregando…</span>';
    if (modoExt()) return legendaExt();
    if (S.vista === 'candidato' && S.cand) return '<span><i style="background:' + HIST.corPartido(S.cand.partido) + '"></i>Votos em ' + esc(HIST.bonito(S.cand.nm)) + ' (mais forte = maior fatia)</span>';
    if (S.vista === 'apurado') return '<span>100% das seções apuradas</span>';
    var cont = {}, porEstado = S.vista === 'estados' || !D.temMun;
    var fonte = porEstado ? D.uf : D.mun;
    Object.keys(fonte).forEach(function (k) { if (k === 'ZZ' || !fonte[k]) return; var n = HIST.bonito(fonte[k].venc.nm) + '|' + fonte[k].venc.partido; cont[n] = (cont[n] || 0) + 1; });
    var top = Object.keys(cont).sort(function (a, b) { return cont[b] - cont[a]; }).slice(0, 2);
    var h = top.map(function (n) { var p = n.split('|'); return '<span><i style="background:' + HIST.corPartido(p[1]) + '"></i>' + esc(p[0].split(' ').slice(-1)[0]) + ' <b class="tn">' + nv(cont[n]) + '</b></span>'; }).join('');
    h += '<span>' + (porEstado ? 'estados' : 'municípios') + '</span>';
    if (S.vista !== 'vantagem' || true) h += '<span class="ramp">' + HIST.NIVEL_T.map(function (t) { return '<i style="background:' + HIST.mix('#FAFAF9', t * .8) + '"></i>'; }).join('') + '<em>até 10 · 25 · 45 · mais pontos</em></span>';
    return h;
  }

  // ----- cartão lateral -----
  function foto(sq) { return sq ? '<img src="assets/fotos/' + sq + '.jpeg" alt="" loading="lazy" decoding="async" onerror="this.remove()">' : ''; }
  function avatar(nome, partido, tam, ini2, sq) {
    var cor = HIST.corPartido(partido);
    return '<span class="av" style="width:' + tam + 'px;height:' + tam + 'px;--c:' + cor + ';--on:' + HIST.sobre(cor) + ';--ini:' + ini2 + 'px"><span class="ini">' + ini(nome) + '</span>' + foto(sq) + '</span>';
  }
  function selo(partido) { var cor = HIST.corPartido(partido); return '<i class="pb" style="background:' + cor + ';color:' + HIST.sobre(cor) + '">' + esc(partido) + '</i>'; }

  // ---------- situação dos candidatos (2026 traz o status do TSE; 2022 deduzimos pela regra do cargo) ----------
  function eleitoSt(x) { return !!(x && x.st && /^eleito/i.test(x.st)); }
  function segundoSt(x) { return !!(x && x.st && /^2/.test(x.st)); }
  function vagasCargo() { return S.cargo === 'senado' ? 2 : 1; }
  // resumo de uma disputa estadual: quem foi eleito, quem foi ao 2º turno e a folga entre o último dentro e o primeiro fora
  function disputa(r) {
    var L = r.lista, k = vagasCargo(), tem = !!L[0].st, eleito, segundo;
    if (tem) { eleito = eleitoSt(L[0]); segundo = segundoSt(L[0]); }
    else { eleito = S.turno === 2 || k === 2 || r.pct > 50 || S.cargo !== 'governadores'; segundo = !eleito; }
    return { eleito: eleito, segundo: segundo, folga: (L[k - 1].votos - (L[k] ? L[k].votos : 0)) / r.total * 100, k: k };
  }
  function pctFino(v, folga) { return folga < 2 ? pct(v) : pct1(v); }

  // ---------- Governadores e Senado sem estado escolhido: resumo, chips e disputas mais apertadas ----------
  function visaoEstados(col, html) {
    var k = vagasCargo(), itens = [];
    states.forEach(function (s) {
      var r = S.D.uf[s.uf]; if (!r) return;
      var d = disputa(r); itens.push({ s: s, r: r, d: d });
    });
    var eleitos = itens.filter(function (i) { return i.d.eleito; }).length, seg = itens.filter(function (i) { return i.d.segundo; }).length;
    var resumo = S.cargo === 'senado'
      ? '<b>' + (itens.length * k) + '</b> eleitos · ' + itens.length + ' estados'
      : '<b>' + eleitos + '</b> eleitos' + (seg ? ' · <b>' + seg + '</b> no 2º&nbsp;turno' : '');
    var porPorte = itens.slice().sort(function (a, b) { return b.r.total - a.r.total; });
    var chips = porPorte.map(function (i) {
      var c1 = HIST.corPartido(i.r.venc.partido), c2 = i.r.vice ? HIST.corPartido(i.r.vice.partido) : c1;
      var fundo = i.d.segundo ? 'linear-gradient(135deg,' + c1 + ' 50%,' + c2 + ' 50%)' : c1;
      return '<button class="uchip" data-uf="' + i.s.uf + '" style="background:' + fundo + ';color:' + HIST.sobre(c1) + '" title="' + esc(i.s.nome) + '">' + i.s.uf + '</button>';
    }).join('');
    var ord = itens.slice().sort(function (a, b) { return a.d.folga - b.d.folga; });
    html += '<div class="sum">' + resumo + '</div><div class="uchips">' + chips + '</div>' +
      '<div class="dhd"><span>' + (S.cargo === 'senado' ? 'Disputas, das mais apertadas' : 'Disputas, das mais apertadas') + '</span><span class="pager"><button class="pg" data-d="-1" aria-label="Página anterior">‹</button><span class="pn tn"></span><button class="pg" data-d="1" aria-label="Próxima página">›</button></span></div>' +
      '<div class="disps"></div></section>';
    col.innerHTML = html;
    var por = 6, pag = 0, total = Math.ceil(ord.length / por);
    function desenha() {
      var h = ord.slice(pag * por, pag * por + por).map(function (i) {
        var L = i.r.lista, n = k === 2 ? 3 : 2, tag = S.cargo === 'senado' ? (k === 2 ? '2 vagas' : 'eleito') : (i.d.segundo ? '2º turno' : 'eleito');
        var lin = L.slice(0, n).map(function (x, j) {
          var dentro = j < k, cor = HIST.corPartido(x.partido), nm = HIST.bonito(x.nm);
          return '<span class="dr' + (dentro || i.d.segundo && j < 2 ? '' : ' dim') + '">' + avatar(nm, x.partido, 30, 9, x.sq).replace('class="av"', 'class="av round ring"') + '<b>' + esc(nm) + '</b><em class="tn" style="color:' + cor + '">' + pctFino(x.votos / i.r.total * 100, i.d.folga) + '%</em></span>';
        }).join('');
        return '<button class="disp" data-uf="' + i.s.uf + '"><span class="dl"><i class="uft big" style="background:' + HIST.corPartido(L[0].partido) + ';color:' + HIST.sobre(HIST.corPartido(L[0].partido)) + '">' + i.s.uf + '</i><small>' + tag + '</small></span><span class="dc">' + lin + '</span></button>';
      }).join('');
      $('.disps', col).innerHTML = h; $('.pn', col).textContent = (pag + 1) + '/' + total;
      $$('.pg', col).forEach(function (b) { b.disabled = (+b.dataset.d < 0 && pag === 0) || (+b.dataset.d > 0 && pag >= total - 1); });
      $$('.disp', col).forEach(function (b) { b.onclick = function () { selectUf(b.dataset.uf); }; });
    }
    $$('.pg', col).forEach(function (b) { b.onclick = function () { pag = Math.max(0, Math.min(total - 1, pag + +b.dataset.d)); desenha(); }; });
    $$('.uchip', col).forEach(function (b) { b.onclick = function () { selectUf(b.dataset.uf); }; });
    desenha();
  }

  // ---------- Deputados: sem estado, o mais votado de cada um; com estado, os eleitos ----------
  function visaoDeputados(col, html, sc) {
    if (!sc.res) {
      var rows = states.slice().sort(function (a, b) { return a.nome.localeCompare(b.nome, 'pt-BR'); }), n = 0;
      var lin = rows.map(function (s) {
        var r = S.D.uf[s.uf]; if (!r) return ''; n++;
        var x = r.venc, nm = HIST.bonito(x.nm), cor = HIST.corPartido(x.partido);
        return '<button class="row3" data-uf="' + s.uf + '"><span class="uft">' + s.uf + '</span>' + avatar(nm, x.partido, 32, 10, x.sq).replace('class="av"', 'class="av round ring"') + '<span class="rn"><b>' + esc(nm) + '</b><small>' + selo(x.partido) + '</small></span><span class="rv tn" style="color:' + cor + '">' + nv(x.votos) + '</span></button>';
      }).join('');
      col.innerHTML = html + '<div class="sentbox"><h2 class="sent">Mais votado em cada estado</h2></div><div class="rows">' + lin + '</div>' +
        '<div class="kv"><div><span>Estados</span><b class="tn">' + n + '</b></div><div><span>Eleição</span><b>' + HIST.ELEICAO[S.turno] + '</b></div></div></section>';
      $$('.row3', col).forEach(function (b) { b.onclick = function () { selectUf(b.dataset.uf); }; });
      return;
    }
    var r = sc.res, L = r.lista, comSt = !!L[0].st, vagas = comSt ? L.filter(eleitoSt).length : (CADEIRAS[S.uf] || 8);
    var a = r.venc, ca = HIST.corPartido(a.partido);
    html += '<div class="sentbox"><h2 class="sent"><b style="color:' + ca + '">' + esc(HIST.bonito(a.nm)) + '</b> é o mais votado</h2></div>' +
      '<div class="kv"><div><span>Eleitos</span><b class="tn">' + vagas + ' deputados</b></div><div><span>Votos nominais</span><b class="tn">' + nv(r.total) + '</b></div><div><span>Eleição</span><b>' + HIST.ELEICAO[S.turno] + '</b></div></div>' +
      '<div class="dlist">' + L.slice(0, vagas + 6).map(function (x, i) {
        var nm = HIST.bonito(x.nm), dentro = comSt ? eleitoSt(x) : i < vagas;
        return '<div class="drow2' + (dentro ? '' : ' dim') + '">' + avatar(nm, x.partido, 34, 10, x.sq).replace('class="av"', 'class="av round ring"') + '<span class="dn"><b>' + esc(nm) + '</b><small>' + selo(x.partido) + ' ' + x.n + (dentro ? ' · eleito' : '') + '</small></span><span class="dv tn">' + nv(x.votos) + '<small>' + pct1(x.votos / r.total * 100) + '%</small></span></div>';
      }).join('') + '</div></section>';
    col.innerHTML = html;
  }

  function renderCard() {
    var col = $('.col', hud), sc = histScope();
    var tag = S.turno + 'º turno de ' + S.ano;
    var scopeNome = sc ? sc.nome : (S.uf ? byUf[S.uf].nome : 'Brasil');
    var html = '<section class="card hero enter"><div class="kick"><span>' + esc(CHAVE_CARGO[S.cargo] + ' · ' + scopeNome) + '</span><span class="chip"><i></i>' + tag + '</span></div>';
    if (S.erroDados) { col.innerHTML = html + '<div class="sentbox"><h2 class="sent wait">Não foi possível carregar estes resultados</h2></div></section>'; return; }
    if (S.carregando || !S.D) { col.innerHTML = html + '<div class="sentbox"><h2 class="sent wait">Carregando os resultados de ' + S.ano + '…</h2></div></section>'; return; }

    if (S.cargo === 'deputados') return visaoDeputados(col, html, sc);
    if (!sc.res && !S.exterior && S.cargo !== 'presidente') return visaoEstados(col, html);
    if (!sc.res) { col.innerHTML = html + '<div class="sentbox"><h2 class="sent wait">Sem votos do exterior para este cargo</h2></div></section>'; return; }

    var r = sc.res, a = r.venc, b = r.vice, ca = HIST.corPartido(a.partido), nomeA = HIST.bonito(a.nm);
    var frase, d = S.cargo !== 'presidente' && !S.exterior ? disputa(r) : null;
    if (S.cargo === 'senado' && S.ano === 2026 && b) frase = '<b style="color:' + ca + '">' + esc(nomeA) + '</b> e <b style="color:' + HIST.corPartido(b.partido) + '">' + esc(HIST.bonito(b.nm)) + '</b> são eleitos';
    else if (!b || r.pct > 50 || S.turno === 2 || (d && d.eleito)) frase = '<b style="color:' + ca + '">' + esc(nomeA) + '</b> ' + ((r.pct > 50 || (d && d.eleito) || S.turno === 2) ? 'vence' : 'lidera');
    else if (S.cargo === 'presidente' || S.cargo === 'governadores') frase = '<b style="color:' + ca + '">' + esc(nomeA) + '</b> e <b style="color:' + HIST.corPartido(b.partido) + '">' + esc(HIST.bonito(b.nm)) + '</b> vão ao 2º&nbsp;turno';
    else frase = '<b style="color:' + ca + '">' + esc(nomeA) + '</b> é o mais votado';
    html += '<div class="sentbox"><h2 class="sent">' + frase + '</h2></div>';

    function lider(x, lado) {
      var cor = HIST.corPartido(x.partido);
      return '<div class="leader ' + lado + ' clk" role="button" tabindex="0" data-n="' + x.n + '"><div class="who">' + avatar(HIST.bonito(x.nm), x.partido, 52, 16, x.sq) + '<div><div class="nm">' + esc(HIST.bonito(x.nm)) + '</div><span class="pm">' + selo(x.partido) + ' ' + x.n + '</span></div></div><div class="fig">' + pct(x.votos / r.total * 100) + '<sup style="color:' + cor + '">%</sup></div><div class="votes tn">' + nv(x.votos) + ' votos</div></div>';
    }
    html += b ? '<div class="leaders">' + lider(a, '') + lider(b, 'r') + '</div>' +
      '<div class="goal"><div class="gb" role="img"><i style="width:' + (a.votos / r.total * 100) + '%;background:' + ca + '"></i><i style="width:' + (b.votos / r.total * 100) + '%;background:' + HIST.corPartido(b.partido) + '"></i><span class="fifty"></span></div></div>'
      : '<div class="leaders">' + lider(a, '') + '</div>';
    html += '<div class="kv"><div><span>Diferença</span><b class="tn">' + (b ? pct(r.margem) + ' pontos · ' + (r.difVotos >= 1e6 ? pct1(r.difVotos / 1e6) + ' milhões' : nv(r.difVotos)) + ' de votos' : '—') + '</b></div><div><span>Votos nominais</span><b class="tn">' + nv(r.total) + '</b></div><div><span>Eleição</span><b>' + HIST.ELEICAO[S.turno] + '</b></div></div>';

    var outros = r.lista.slice(2, 14);
    if (outros.length) {
      html += '<div class="others">' + outros.map(function (x) {
        var nm = HIST.bonito(x.nm);
        return '<div class="crow clk" role="button" tabindex="0" data-n="' + x.n + '">' + avatar(nm, x.partido, 28, 8, x.sq).replace('class="av"', 'class="av round"') + '<div class="who"><div class="nm">' + esc(nm) + '</div><span class="pm">' + selo(x.partido) + ' ' + x.n + '</span></div><div class="val tn">' + pct1(x.votos / r.total * 100) + '%</div></div>';
      }).join('') + '</div>';
      if (r.lista.length > 14) html += '<div class="more">Mais ' + (r.lista.length - 14) + ' candidaturas somam ' + pct1(r.lista.slice(14).reduce(function (t, x) { return t + x.votos; }, 0) / r.total * 100) + '%</div>';
    }
    col.innerHTML = html + '</section>';
    $$('.clk', col).forEach(function (e) {
      var go = function () { var x = r.lista.filter(function (y) { return y.n === e.dataset.n; })[0]; if (x) escolherCand(x); };
      e.onclick = go; e.onkeydown = function (ev) { if (ev.key === 'Enter') go(); };
    });
  }

  // candidatos a Presidente e eleitorado: lidos do banco (a tela inicial e o seletor "Candidato" usam)
  var ACRO = { PT: 1, PL: 1, PSTU: 1, PCB: 1, PCO: 1, DC: 1, UP: 1, PSD: 1, PP: 1, MDB: 1, PDT: 1, PSB: 1, PSDB: 1, PV: 1, PSOL: 1, PTB: 1, PRTB: 1, PMB: 1, PRD: 1 };
  function montaCand(lista) {
    return lista.map(function (c) {
      var cor = HIST.corPartido(c.partido);
      return { n: c.n, nome: HIST.bonito(c.nm), nm: c.nm, partido: c.partido, sigla: ACRO[c.partido] ? c.partido : HIST.bonito(c.partido), sq: c.sq, cor: cor, on: HIST.sobre(cor) };
    });
  }
  // ========== popup do município e visão Exterior ==========
  var EXT = null, WORLD = null, KX = Math.cos(14 * Math.PI / 180);
  function modoExt() { return !!(S.exterior && S.cargo === 'presidente' && EXT); }

  // cartão do popup: os dois primeiros colocados, com foto
  function popHtml(chip, nome, sub, lista, total) {
    var linhas = [lista[0], lista[1]].filter(Boolean).map(function (x) {
      var cor = HIST.corPartido(x.partido), nm = HIST.bonito(x.nm);
      return '<div class="pr">' + avatar(nm, x.partido, 36, 11, x.sq).replace('class="av"', 'class="av round ring"') + '<div class="pn"><b>' + esc(nm) + '</b><span class="pm" style="color:' + cor + '">' + esc(x.partido) + ' ' + x.n + '</span></div><em class="tn">' + pct1(x.votos / total * 100) + '%</em></div>';
    }).join('');
    return '<div class="ph"><i class="uft big">' + esc(chip) + '</i><div><b>' + esc(nome) + '</b><span>' + esc(sub) + '</span></div></div>' + linhas;
  }

  // ----- carga e entrada/saída do modo Exterior -----
  function carregaExt() {
    if (EXT) return Promise.resolve(EXT);
    return HIST.sb('exterior_cidades?select=cod,nome,pais,cc,lat,lon,eleitores,secoes,total,lista&order=eleitores.desc').then(function (d) {
      d.forEach(function (c) { c.x = c.lon * KX; c.y = -c.lat; });
      EXT = d; return d;
    });
  }
  function mundoPath() {
    if (WORLD) return WORLD;
    var p = new Path2D();
    window.MUNDO.forEach(function (c) { c.p.forEach(function (r) { for (var i = 0; i < r.length; i += 2) i ? p.lineTo(r[i], r[i + 1]) : p.moveTo(r[0], r[1]); p.closePath(); }); });
    return WORLD = p;
  }
  function mudaLimites() { bounds = modoExt() ? bMundo : bBrasil; layout(); view = homeView(); draw(); updateZoomBtns(); }

  function toggleExterior() {
    if (S.cargo !== 'presidente') { toast('Fora do Brasil, só se vota para presidente'); return; }
    if (S.exterior) { S.exterior = false; sairExt(); return; }
    S.exterior = true; $('.exbtn', hud).setAttribute('aria-pressed', 'true');
    carregaExt().then(function () { if (!S.exterior) return; entrarExt(); }, function () { S.exterior = false; $('.exbtn', hud).setAttribute('aria-pressed', 'false'); toast('Não foi possível carregar o exterior'); });
  }
  function entrarExt() { hud.classList.add('ext'); S.uf = null; S.hoverC = null; renderExt(); renderLegend(); mudaLimites(); }
  function sairExt() {
    $('.exbtn', hud).setAttribute('aria-pressed', 'false'); hud.classList.remove('ext'); S.hoverC = null;
    $('.col.r', hud).innerHTML = ''; tip.classList.remove('on'); renderLegend(); mudaLimites();
  }

  // ----- desenho do mundo + cidades -----
  function raioCidade(c) {
    if (!EXT.emax) EXT.emax = Math.max.apply(null, EXT.map(function (x) { return x.eleitores; }));
    return (2.4 + 9.5 * Math.sqrt(c.eleitores / EXT.emax)) * (1 + .16 * Math.log2(view.k));
  }
  // base do exterior: o mundo e o Brasil por estado (caro: só refeito ao parar o gesto)
  function baseExt() {
    var sc = base * view.k;
    ctx.save(); ctx.translate(view.x, view.y); ctx.scale(sc, sc);
    var w = mundoPath();
    ctx.fillStyle = '#1d1b18'; ctx.fill(w);
    ctx.lineWidth = .7 / sc; ctx.strokeStyle = 'rgba(250,250,249,.1)'; ctx.stroke(w);
    states.forEach(function (s) { var r = S.D.uf[s.uf]; if (r) { ctx.fillStyle = HIST.mix(HIST.corPartido(r.venc.partido), HIST.NIVEL_T[HIST.nivel(r.margem)]); ctx.fill(s.path); } });
    ctx.lineWidth = .9 / sc; ctx.strokeStyle = 'rgba(250,250,249,.4)'; states.forEach(function (s) { ctx.stroke(s.path); });
    ctx.restore();
  }
  // cidades e nomes: 186 círculos, refeitos a cada quadro
  function ovExt() {
    var ordem = EXT.ordem || (EXT.ordem = EXT.slice().sort(function (a, b) { return b.eleitores - a.eleitores; })), usados = [];
    octx.save(); octx.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (var i = ordem.length - 1; i >= 0; i--) {
      var c = ordem[i], p = toScreen([c.x, c.y]); if (p[0] < -20 || p[0] > box.w + 20 || p[1] < -20 || p[1] > box.h + 20) continue;
      var r = raioCidade(c), cor = HIST.corPartido(c.lista[0].partido);
      octx.beginPath(); octx.arc(p[0], p[1], r, 0, 6.2832); octx.fillStyle = cor; octx.globalAlpha = .82; octx.fill(); octx.globalAlpha = 1;
      octx.lineWidth = 1; octx.strokeStyle = 'rgba(15,14,13,.55)'; octx.stroke();
      if (S.hoverC === c) { octx.lineWidth = 2; octx.strokeStyle = '#FAFAF9'; octx.beginPath(); octx.arc(p[0], p[1], r + 1.5, 0, 6.2832); octx.stroke(); }
    }
    octx.font = '600 11px Geist, sans-serif'; octx.textBaseline = 'middle'; octx.lineJoin = 'round';
    ordem.forEach(function (c, i) {
      if (i > 11 && view.k < 2.4) return;
      var p = toScreen([c.x, c.y]); if (p[0] < 0 || p[0] > box.w || p[1] < 0 || p[1] > box.h) return;
      var r = raioCidade(c), tw = octx.measureText(c.nome).width, x = p[0] + r + 4, y = p[1];
      for (var j = 0; j < usados.length; j++) { var u = usados[j]; if (x < u[0] + u[2] && x + tw > u[0] && y - 7 < u[1] + 14 && y + 7 > u[1]) return; }
      usados.push([x, y - 7, tw]);
      octx.lineWidth = 3; octx.strokeStyle = 'rgba(15,14,13,.9)'; octx.strokeText(c.nome, x, y);
      octx.fillStyle = '#FAFAF9'; octx.fillText(c.nome, x, y);
    });
    octx.restore();
    Object.keys(lblEls).forEach(function (k) { if (lblEls[k]._d !== 'none') { lblEls[k]._d = 'none'; lblEls[k].style.display = 'none'; } });
  }
  function hitCity(sx, sy) {
    var best = null, bd = 1e9;
    EXT.forEach(function (c) { var p = toScreen([c.x, c.y]), d = Math.hypot(p[0] - sx, p[1] - sy); if (d <= raioCidade(c) + 3 && d < bd) { bd = d; best = c; } });
    return best;
  }
  function focaPais(cc) {
    var cs = EXT.filter(function (c) { return c.cc === cc; }); if (!cs.length) return;
    var x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    cs.forEach(function (c) { x0 = Math.min(x0, c.x); x1 = Math.max(x1, c.x); y0 = Math.min(y0, c.y); y1 = Math.max(y1, c.y); });
    var dx = Math.max(x1 - x0, 6), dy = Math.max(y1 - y0, 4), k = clampK(Math.min(box.w * .5 / (dx * base), box.h * .5 / (dy * base)));
    setView({ k: Math.min(k, 9), x: box.w / 2 - (x0 + x1) / 2 * base * Math.min(k, 9), y: box.h / 2 - (y0 + y1) / 2 * base * Math.min(k, 9) });
  }

  function showTipExt(c, x, y) {
    if (!c) { tip.classList.remove('on'); tipKey = ''; return; }
    if (tipKey === 'c' + c.cod && tip.classList.contains('on')) { posTip(x, y); return; }
    tipKey = 'c' + c.cod;
    tip.innerHTML = popHtml(c.cc, c.nome, c.pais + ' · ' + nv(c.eleitores) + ' eleitores', c.lista, c.total);
    posTip(x, y);
  }
  function posTip(x, y) {
    tip.classList.add('on');
    var w = tip.offsetWidth || 260, h = tip.offsetHeight || 180;
    tip.style.left = Math.max(8, Math.min(x + 18, box.w - w - 8)) + 'px';
    tip.style.top = Math.max(8, Math.min(y - h / 2, box.h - h - 8)) + 'px';
  }

  // ----- painel do Exterior (à direita) -----
  function renderExt() {
    var p = $('.col.r', hud); if (!modoExt()) { p.innerHTML = ''; return; }
    var tot = {}, T = 0, eleit = 0, secs = 0, paises = {};
    EXT.forEach(function (c) {
      eleit += c.eleitores; secs += c.secoes; T += c.total;
      var g = paises[c.cc] || (paises[c.cc] = { cc: c.cc, pais: c.pais, cid: 0, el: 0, T: 0, v: {} });
      g.cid++; g.el += c.eleitores; g.T += c.total;
      c.lista.forEach(function (x) { var k = x.n + '|' + x.partido; (tot[k] = tot[k] || { x: x, v: 0 }).v += x.votos; (g.v[k] = g.v[k] || { x: x, v: 0 }).v += x.votos; });
    });
    var top = Object.keys(tot).map(function (k) { return tot[k]; }).sort(function (a, b) { return b.v - a.v; });
    var linhas = top.slice(0, 3).map(function (t) {
      var nm = HIST.bonito(t.x.nm), cor = HIST.corPartido(t.x.partido);
      return '<div class="xr">' + avatar(nm, t.x.partido, 32, 10, t.x.sq).replace('class="av"', 'class="av round ring"') + '<div class="pn"><b>' + esc(nm) + '</b><span class="pm" style="color:' + cor + '">' + esc(t.x.partido) + ' ' + t.x.n + '</span></div><em class="tn">' + pct1(t.v / T * 100) + '%</em></div>';
    }).join('');
    var lista = Object.keys(paises).map(function (k) { return paises[k]; }).sort(function (a, b) { return b.el - a.el; });
    var rows = lista.map(function (g) {
      var w = Object.keys(g.v).map(function (k) { return g.v[k]; }).sort(function (a, b) { return b.v - a.v; })[0], cor = HIST.corPartido(w.x.partido), nm = HIST.bonito(w.x.nm);
      return '<button class="pais" data-cc="' + g.cc + '"><i class="cc" style="background:' + cor + ';color:' + HIST.sobre(cor) + '">' + esc(g.cc) + '</i><span class="pt"><b>' + esc(g.pais) + '</b><small>' + g.cid + (g.cid > 1 ? ' cidades' : ' cidade') + ' · ' + (g.el >= 1e5 ? Math.round(g.el / 1000) + ' mil' : nv(g.el)) + ' eleitores</small></span>' +
        avatar(nm, w.x.partido, 24, 8, w.x.sq).replace('class="av"', 'class="av round ring"') + '<em class="tn" style="color:' + cor + '">' + pct1(w.v / g.T * 100) + '%</em></button>';
    }).join('');
    p.innerHTML = '<section class="card exc enter"><div class="exh"><span class="gl"><svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.1"><circle cx="8" cy="8" r="6.2"/><path d="M1.8 8h12.4M8 1.8c2 2 3 4 3 6.2s-1 4.2-3 6.2c-2-2-3-4-3-6.2s1-4.2 3-6.2z"/></svg></span><div><h3>Exterior</h3><span>100% das seções · ' + Math.round(eleit / 1000) + ' mil eleitores</span></div><button class="xc" aria-label="Fechar o exterior"><svg width="14" height="14" viewBox="0 0 14 14"><path d="M2.5 2.5l9 9M11.5 2.5l-9 9" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></button></div>' +
      '<div class="xt"><span>Presidente no exterior</span><span class="chip done"><i></i>Apurado</span></div>' + linhas +
      '<div class="xt p2"><span>Por país</span><span class="f3">' + lista.length + ' países</span></div><div class="paises">' + rows + '</div><p class="xf">Fora do Brasil, só se vota para presidente.</p></section>';
    $('.xc', p).onclick = toggleExterior;
    $$('.pais', p).forEach(function (b) { b.onclick = function () { focaPais(b.dataset.cc); }; });
  }
  function legendaExt() {
    var c = {}; EXT.forEach(function (x) { var k = x.lista[0].partido; c[k] = (c[k] || 0) + 1; });
    var top = Object.keys(c).sort(function (a, b) { return c[b] - c[a]; }).slice(0, 2);
    return top.map(function (k) { return '<span><i style="background:' + HIST.corPartido(k) + '"></i>' + esc(k) + ' <b class="tn">' + c[k] + '</b></span>'; }).join('') + '<span>cidades</span><span class="f3">tamanho = eleitores</span>';
  }


  // ========== ao vivo: relay do TSE por SSE ==========
  // Cada arquivo novo do TSE chega aqui como um evento; os dados em memória são atualizados no lugar e a tela se refaz.
  var AOVIVO = { base: null, ligado: false, gerado: null, secoes: null, auto: false, buf: {}, sujas: {}, timer: null };
  var CARGO_APP = { presidente: 'presidente', governador: 'governadores', senador: 'senado', 'deputado-federal': 'deputados' };
  var CARGO_RELAY = { presidente: 'presidente', governadores: 'governador', senado: 'senador', deputados: 'deputado-federal' };

  function iniciarAoVivo() {
    if (!window.EventSource) { setBrand(); return; }
    var bases = location.port === '8787' ? [''] : ['', 'http://localhost:8787'];     // mesma origem ou relay local
    (function tenta(i) {
      if (i >= bases.length) { setBrand(); return; }                                // sem relay: segue com os arquivos estáticos
      fetch(bases[i] + '/api/saude').then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(function (j) { if (!j || !j.ok) throw 0; conecta(bases[i]); }, function () { tenta(i + 1); });
    })(0);
  }
  function conecta(base) {
    AOVIVO.base = base;
    var es = new EventSource(base + '/api/stream');
    es.onopen = function () { AOVIVO.ligado = true; statusVivo(); sincroniza(base); };    // também ao reconectar: recupera o que se perdeu
    es.onerror = function () { AOVIVO.ligado = false; statusVivo(); };              // o EventSource reconecta sozinho
    es.addEventListener('atualizacao', function (e) { recebe(JSON.parse(e.data)); });
    es.addEventListener('eleicao', function (e) {
      var ev = JSON.parse(e.data);
      if (ev.anterior) { toast(ev.turno + 'º turno disponível'); S.t2 = S.t2 || ev.turno === 2; syncTurno(); }
    });
  }

  // retrato atual do relay: sem isso, quem abre a página depois do primeiro ciclo só veria dados quando o TSE publicasse algo novo
  function sincroniza(base) {
    var pedidos = Object.keys(CARGO_APP).join(',');
    fetch(base + '/api/estado?cargos=' + pedidos).then(function (r) { return r.json(); }).then(function (est) {
      Object.keys(est.cargos || {}).forEach(function (cargo) {
        var por = est.cargos[cargo];
        Object.keys(por).forEach(function (esc) {
          var r = por[esc]; if (!r || !r.lista) return;
          recebe({ tipo: 'escopo', cargo: cargo, escopo: esc, cod: null, turno: r.turno, idg: r.idg, gerado: r.gerado, secoes: r.secoes, eleitorado: r.eleitorado, lista: r.lista });
        });
      });
    }).catch(function () {});
  }

  // guarda o evento mais recente de cada arquivo; aplica já se o conjunto de dados daquele cargo está carregado
  function recebe(ev) {
    var cargo = CARGO_APP[ev.cargo]; if (!cargo) return;
    AOVIVO.gerado = AOVIVO.gerado || ev.gerado;
    if (ev.cargo === 'presidente' && ev.tipo === 'escopo' && ev.escopo === 'br') { AOVIVO.secoes = ev.secoes; AOVIVO.gerado = ev.gerado; }   // a hora que vale é a do arquivo do Brasil
    var chave = ev.turno + cargo, b = AOVIVO.buf[chave] || (AOVIVO.buf[chave] = {});
    b[ev.tipo + ':' + ev.escopo + ':' + (ev.cod || '')] = ev;
    var D = HIST.obter(cargo, ev.turno);
    if (D) aplicaEntre(D, [ev]);
    if (cargo === S.cargo && ev.turno === S.turno && pintaMudou(D, ev)) AOVIVO.sujas[String(ev.escopo).toUpperCase()] = true;     // só esta UF precisa refazer as cores
    statusVivo(); agendaTela();
  }
  function aplicaEntre(D, evs) { var mudou = false; evs.forEach(function (e) { if (HIST.aplicarEvento(D, e)) mudou = true; }); return mudou; }
  // depois de carregar um conjunto de dados, aplica o que já chegou do relay
  function aplicaBuffer(D, cargo, turno) { var b = AOVIVO.buf[turno + cargo]; if (b) aplicaEntre(D, Object.keys(b).map(function (k) { return b[k]; })); }

  // Refaz as cores (Path2D por cor) só dos estados que receberam dado novo. Antes cada lote reconstruía os 27 (~5.571 municípios).
  // O Brasil ('BR') e o exterior não têm pintura própria no mapa. No mapa por candidato a escala depende de todos, então refaz tudo.
  // O total do estado só mexe nas cores no mapa por estado (ou onde o estado ainda não tem municípios); no mapa por município,
  // quem pinta é o arquivo de cada município. Evita reconstruir as cores de um estado inteiro à toa.
  function pintaMudou(D, ev) {
    if (!D || ev.tipo === 'municipio') return true;
    var uf = String(ev.escopo).toUpperCase(), s = byUf[uf];
    if (!s) return false;                                                // Brasil ou exterior: sem pintura própria
    return S.vista === 'estados' || !D.temMun || !s.muns.some(function (m) { return D.mun[m.code]; });
  }
  function invalidaSujas() {
    var ks = Object.keys(AOVIVO.sujas); AOVIVO.sujas = {}; tipKey = '';
    if (S.vista === 'candidato') { resetPinturas(); return; }
    ks.forEach(function (k) { if (byUf[k]) byUf[k]._k = null; });
  }
  function agendaTela() {   // vários arquivos chegam juntos: redesenha uma vez só
    clearTimeout(AOVIVO.timer);
    AOVIVO.timer = setTimeout(function () {
      if (!S.D) return;
      invalidaSujas(); renderCard(); renderLegend(); if (modoExt()) renderExt(); draw();
    }, 250);
  }
  function statusVivo() {
    var lt = $('.live .lt', hud), live = $('.live', hud); if (!lt) return;
    if (AOVIVO.ligado && AOVIVO.gerado) {
      var h = /(\d\d):(\d\d):\d\d$/.exec(AOVIVO.gerado || ''), txt = 'Ao vivo' + (h ? ' · atualizado às ' + h[1] + 'h' + h[2] : '') + (AOVIVO.secoes != null ? ' · ' + pct1(AOVIVO.secoes).replace(',0', '') + '% das seções' : '');
      lt.textContent = txt; live.classList.add('on');
    } else { setBrand(); live.classList.remove('on'); }
  }
  // quando alguém abre uma UF, o relay passa a acompanhar os municípios dela
  function observaUf(uf) {
    if (!AOVIVO.base && AOVIVO.base !== '' || S.cargo === 'deputados') return;
    fetch(AOVIVO.base + '/api/uf/' + CARGO_RELAY[S.cargo] + '/' + uf.toLowerCase()).catch(function () {});
  }

  // ---------- início ----------
  // o site já abre nos resultados do 1º turno: carrega do banco e o relay (se estiver ligado) atualiza em seguida
  build();
  layout();
  updateZoomBtns();
  setBrand(); syncTurno(); syncSeg();
  recarregar();
  iniciarAoVivo();
})();

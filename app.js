/* 제주 바람·파도 — jeju-wind
 * 100% free live data: Open-Meteo Forecast (14d hourly) + Marine (up to 10d hourly)
 * Leaflet dark map + canvas wind particles + canvas heatmap + point detail sheet
 */
(function () {
  'use strict';

  /* =========================================================
   *  Config
   * ========================================================= */
  var GRID_LATS = [32.95, 33.11, 33.27, 33.43, 33.59, 33.75];
  var GRID_LONS = [125.90, 126.225, 126.55, 126.875, 127.20];
  var NLAT = GRID_LATS.length, NLON = GRID_LONS.length;
  var GRID_N = NLAT * NLON;                // 30 grid points
  var SPOTS = window.JEJU_GEO.spots;       // 12 named points
  var SPOT_N = SPOTS.length;
  var ALL_N = GRID_N + SPOT_N;             // 42 points in one batched call
  var KT = 1.943844;
  var FC_HOURLY = 'wind_speed_10m,wind_direction_10m,wind_gusts_10m,temperature_2m,precipitation,precipitation_probability,weather_code';
  var MA_HOURLY = 'wave_height,wave_direction,wave_period,swell_wave_height,swell_wave_direction,swell_wave_period,sea_surface_temperature';

  var DOW = ['일', '월', '화', '수', '목', '금', '토'];
  var COMPASS8 = ['북', '북동', '동', '남동', '남', '남서', '서', '북서'];
  var WMO = {
    0: ['☀️', '맑음'], 1: ['🌤️', '대체로 맑음'], 2: ['⛅', '구름 조금'], 3: ['☁️', '흐림'],
    45: ['🌫️', '안개'], 48: ['🌫️', '짙은 안개'], 51: ['🌦️', '약한 이슬비'], 53: ['🌦️', '이슬비'], 55: ['🌦️', '강한 이슬비'],
    56: ['🌧️', '어는 이슬비'], 57: ['🌧️', '어는 이슬비'], 61: ['🌧️', '약한 비'], 63: ['🌧️', '비'], 65: ['🌧️', '강한 비'],
    66: ['🌧️', '어는 비'], 67: ['🌧️', '어는 비'], 71: ['🌨️', '약한 눈'], 73: ['🌨️', '눈'], 75: ['🌨️', '강한 눈'], 77: ['🌨️', '눈'],
    80: ['🌦️', '소나기'], 81: ['🌧️', '소나기'], 82: ['⛈️', '강한 소나기'], 85: ['🌨️', '소나기 눈'], 86: ['🌨️', '소나기 눈'],
    95: ['⛈️', '뇌우'], 96: ['⛈️', '뇌우·우박'], 99: ['⛈️', '뇌우·우박']
  };
  var WMO_UNKNOWN = ['🛰️', '장기 추세'];
  function wmoInfo(code) {
    if (code === 255 || code == null) return WMO_UNKNOWN;
    return WMO[code] || WMO_UNKNOWN;
  }

  /* Palettes: stops are [fraction 0..1+, [r,g,b,a]] mapped against the variable domain */
  var PALETTES = {
    /* Windy-style wind ramp by knots: 0-5 deep blue, 5-10 cyan/teal, 10-15 green, 15-20 yellow, 20-30+ orange/red/magenta */
    wind: [[0, [42, 38, 118, 0.34]], [0.086, [26, 82, 196, 0.44]], [0.171, [0, 162, 236, 0.50]], [0.257, [0, 206, 190, 0.54]], [0.343, [86, 218, 82, 0.58]], [0.429, [206, 230, 44, 0.62]], [0.514, [255, 200, 0, 0.66]], [0.600, [255, 130, 0, 0.70]], [0.686, [255, 50, 10, 0.74]], [0.857, [230, 0, 82, 0.78]], [1.03, [168, 0, 202, 0.82]]],
    gust: [[0, [42, 38, 118, 0.32]], [0.129, [26, 82, 196, 0.42]], [0.257, [0, 162, 236, 0.48]], [0.386, [0, 206, 190, 0.52]], [0.514, [86, 218, 82, 0.56]], [0.643, [206, 230, 44, 0.60]], [0.772, [255, 195, 0, 0.64]], [0.90, [255, 120, 0, 0.68]], [1.025, [255, 40, 10, 0.74]], [1.15, [230, 0, 82, 0.78]]],
    wave: [[0, [30, 50, 110, 0.08]], [0.06, [30, 80, 190, 0.28]], [0.16, [0, 150, 230, 0.40]], [0.30, [0, 205, 170, 0.46]], [0.50, [240, 215, 50, 0.52]], [0.70, [255, 130, 0, 0.58]], [1.0, [230, 30, 80, 0.66]]],
    period: [[0, [40, 60, 140, 0.12]], [0.25, [0, 150, 220, 0.38]], [0.50, [0, 205, 150, 0.46]], [0.75, [250, 215, 40, 0.52]], [1.0, [255, 90, 40, 0.60]]],
    temp: [[0, [70, 0, 160, 0.42]], [0.135, [45, 90, 220, 0.42]], [0.27, [0, 175, 235, 0.42]], [0.405, [0, 205, 150, 0.42]], [0.54, [150, 225, 60, 0.42]], [0.676, [255, 215, 0, 0.45]], [0.81, [255, 140, 0, 0.50]], [0.946, [240, 50, 30, 0.54]], [1.0, [150, 0, 60, 0.58]]],
    sst: [[0, [50, 40, 160, 0.42]], [0.18, [30, 110, 220, 0.42]], [0.36, [0, 190, 225, 0.42]], [0.55, [90, 225, 130, 0.45]], [0.73, [255, 205, 0, 0.48]], [0.91, [255, 90, 30, 0.52]], [1.09, [200, 0, 60, 0.56]]],
    prob: [[0, [40, 60, 120, 0.0]], [0.20, [60, 120, 220, 0.16]], [0.45, [0, 170, 235, 0.36]], [0.65, [80, 110, 240, 0.50]], [0.85, [170, 70, 230, 0.60]], [1.0, [240, 70, 160, 0.68]]],
    precip: [[0, [40, 60, 120, 0.0]], [0.005, [90, 160, 240, 0.22]], [0.05, [30, 120, 240, 0.42]], [0.20, [40, 70, 220, 0.54]], [0.50, [110, 40, 220, 0.62]], [0.80, [220, 40, 190, 0.70]], [1.0, [255, 60, 90, 0.76]]]
  };

  var VARS = {
    wind_speed: { layer: 'wind', label: '풍속', src: 'fc', key: 'ws', dir: 'wd', palette: 'wind', domain: [0, 30], wind: true, ticksMs: [0, 5, 10, 15, 20, 25, 30], ticksKt: [0, 10, 20, 30, 40, 50] },
    wind_gust: { layer: 'wind', label: '돌풍', src: 'fc', key: 'wg', dir: 'wd', palette: 'gust', domain: [0, 40], wind: true, ticksMs: [0, 8, 16, 24, 32, 40], ticksKt: [0, 15, 30, 45, 60, 75] },
    wave_height: { layer: 'wave', label: '파고', src: 'ma', key: 'wh', dir: 'wdir', palette: 'wave', domain: [0, 5], unit: 'm', ticks: [0, 1, 2, 3, 4, 5] },
    swell_height: { layer: 'wave', label: '너울', src: 'ma', key: 'sh', dir: 'sdir', palette: 'wave', domain: [0, 5], unit: 'm', ticks: [0, 1, 2, 3, 4, 5] },
    wave_period: { layer: 'wave', label: '파주기', src: 'ma', key: 'wp', palette: 'period', domain: [2, 14], unit: 's', ticks: [2, 4, 6, 8, 10, 12, 14] },
    sst: { layer: 'wave', label: '수온', src: 'ma', key: 'sst', palette: 'sst', domain: [8, 30], unit: '°C', ticks: [8, 12, 16, 20, 24, 28] },
    temp: { layer: 'temp', label: '기온', src: 'fc', key: 't2', palette: 'temp', domain: [-5, 32], unit: '°C', ticks: [-5, 0, 5, 10, 15, 20, 25, 30] },
    precip_prob: { layer: 'temp', label: '강수확률', src: 'fc', key: 'pp', palette: 'prob', domain: [0, 100], unit: '%', ticks: [0, 20, 40, 60, 80, 100] },
    precip: { layer: 'temp', label: '강수량', src: 'fc', key: 'pr', palette: 'precip', domain: [0, 20], unit: 'mm', ticks: [0, 1, 4, 10, 20] }
  };
  var LAYER_DEFAULT = { wind: 'wind_speed', wave: 'wave_height', temp: 'temp' };
  var LAYER_SUBS = { wind: ['wind_speed', 'wind_gust'], wave: ['wave_height', 'swell_height', 'wave_period', 'sst'], temp: ['temp', 'precip_prob', 'precip'] };

  /* =========================================================
   *  State & DOM
   * ========================================================= */
  var state = { hour: 0, varKey: 'wind_speed', units: 'ms', playing: false, detail: null, sheetTab: 'hourly', mapReady: false };

  function $(id) { return document.getElementById(id); }
  var loaderEl, loaderText, retryBtn, sheetEl, shName, shSub, shNow, shList, shHint, shClose;
  var timeMain, timeSub, dockNow, hourSlider, dayPills, playBtn, legendTitle, legendNote, legendBar, legendTicks;
  var layerRow, subRow, unitToggle, refreshBtn, toastEl, brandSub, dockEl, layerWrap, topbarEl, sheetTabsEl, longBadge;

  var data = null;
  var map = null;
  var heatCanvas, particleCanvas, heatCanvas2d = null, particleCtx = null;
  var pickMarker = null;
  var badges = [];
  var coastOutline = null;

  /* =========================================================
   *  Small helpers
   * ========================================================= */
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }

  function parseParts(s) {
    return { y: +s.slice(0, 4), mo: +s.slice(5, 7), d: +s.slice(8, 10), h: +s.slice(11, 13) };
  }
  function dayOfWeek(s) {
    var p = s.slice(0, 10).split('-');
    return DOW[new Date(+p[0], +p[1] - 1, +p[2]).getDay()];
  }
  function fmtHM(s) { return s.slice(11, 16); }
  function fmtMD(s) { return (+s.slice(5, 7)) + '/' + (+s.slice(8, 10)); }
  function fmtMDD(s) { return fmtMD(s) + ' (' + dayOfWeek(s) + ')'; }
  function fmtFull(s) {
    var p = parseParts(s);
    return p.mo + '월 ' + p.d + '일 (' + dayOfWeek(s) + ') ' + fmtHM(s);
  }
  function fmtShort(s) { return fmtMD(s) + ' ' + (+s.slice(11, 13)) + '시'; }

  function dirName(deg) {
    if (deg == null || isNaN(deg)) return '–';
    var i = Math.round(deg / 45) % 8;
    if (i < 0) i += 8;
    return COMPASS8[i];
  }
  function arrowHTML(deg, cls) {
    if (deg == null || !isFinite(deg)) return '';
    return '<span class="' + (cls || 'arr') + '" style="display:inline-block;transform:rotate(' + ((deg + 180) % 360).toFixed(0) + 'deg)">▲</span>';
  }
  function haversine(lat1, lon1, lat2, lon2) {
    var R = 6371, toRad = Math.PI / 180;
    var dLat = (lat2 - lat1) * toRad, dLon = (lon2 - lon1) * toRad;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  /* Formatting */
  function windParts(ms) {
    var kt = state.units === 'kt';
    if (ms == null || isNaN(ms)) return { n: '–', u: '' };
    if (kt) {
      var k = ms * KT;
      return { n: k >= 10 ? k.toFixed(0) : k.toFixed(1), u: 'kt' };
    }
    return { n: ms.toFixed(1), u: 'm/s' };
  }
  function fmtVar(varKey, raw) {
    if (raw == null || isNaN(raw)) return { n: '–', u: '' };
    switch (varKey) {
      case 'wind_speed': case 'wind_gust': return windParts(raw);
      case 'wave_height': case 'swell_height': return { n: raw.toFixed(1), u: 'm' };
      case 'wave_period': return { n: raw.toFixed(1), u: 's' };
      case 'sst': return { n: raw.toFixed(1), u: '°C' };
      case 'temp': return { n: raw.toFixed(1), u: '°C' };
      case 'precip_prob': return { n: Math.round(raw) + '', u: '%' };
      case 'precip': return { n: raw < 0.05 ? '0' : raw < 1 ? raw.toFixed(1) : raw.toFixed(0), u: 'mm' };
    }
    return { n: '–', u: '' };
  }
  function fmtOpt(v, dec, unit) { return (v == null || isNaN(v)) ? '–' : v.toFixed(dec) + unit; }

  function toast(msg, ms) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { toastEl.classList.remove('show'); }, ms || 2800);
  }

  /* =========================================================
   *  Palettes → LUT / gradient
   * ========================================================= */
  function paletteAt(stops, t) {
    if (t <= stops[0][0]) return stops[0][1];
    var last = stops[stops.length - 1];
    if (t >= last[0]) return last[1];
    for (var i = 0; i < stops.length - 1; i++) {
      var a = stops[i], b = stops[i + 1];
      if (t >= a[0] && t <= b[0]) {
        var f = (t - a[0]) / ((b[0] - a[0]) || 1);
        return [a[1][0] + (b[1][0] - a[1][0]) * f, a[1][1] + (b[1][1] - a[1][1]) * f, a[1][2] + (b[1][2] - a[1][2]) * f, a[1][3] + (b[1][3] - a[1][3]) * f];
      }
    }
    return last[1];
  }
  var lutCache = {};
  function getLUT(varKey) {
    if (lutCache[varKey]) return lutCache[varKey];
    var stops = PALETTES[VARS[varKey].palette];
    var lut = new Uint8ClampedArray(256 * 4);
    for (var i = 0; i < 256; i++) {
      var c = paletteAt(stops, i / 255);
      lut[i * 4] = c[0]; lut[i * 4 + 1] = c[1]; lut[i * 4 + 2] = c[2]; lut[i * 4 + 3] = c[3] * 0.92 * 255;
    }
    lutCache[varKey] = lut;
    return lut;
  }
  function paletteGradientCss(varKey) {
    var stops = PALETTES[VARS[varKey].palette];
    var parts = [];
    for (var i = 0; i < stops.length; i++) {
      var c = stops[i][1];
      var p = clamp(stops[i][0], 0, 1) * 100;
      parts.push('rgba(' + Math.round(c[0]) + ',' + Math.round(c[1]) + ',' + Math.round(c[2]) + ',' + Math.max(0.28, c[3]).toFixed(2) + ') ' + p.toFixed(1) + '%');
    }
    return 'linear-gradient(90deg,' + parts.join(',') + ')';
  }
  /* particle colours: Windy-style glowing white streamlines, brighter when faster */
  var P_COLOR_LUT = (function () {
    var arr = [];
    for (var i = 0; i < 64; i++) {
      var f = i / 63;
      var a = 0.30 + f * 0.52;
      arr.push('rgba(238,247,255,' + a.toFixed(2) + ')');
    }
    return arr;
  })();

  /* =========================================================
   *  Map
   * ========================================================= */
  function initMap() {
    map = L.map('map', {
      center: [33.36, 126.53],
      zoom: 10,
      minZoom: 8,
      maxZoom: 13,
      zoomSnap: 0.25,
      zoomDelta: 0.5,
      maxBounds: L.latLngBounds([32.3, 124.6], [34.4, 128.6]),
      maxBoundsViscosity: 0.7,
      zoomControl: false,
      attributionControl: true,
      preferCanvas: true
    });
    map.attributionControl.setPrefix(false);
    L.control.zoom({ position: 'topright' }).addTo(map);

    /* Label-free dark basemap. (CartoDB dark_nolabels now returns "API KEY REQUIRED" watermark tiles without a key,
       so we keep Esri Dark Gray Base without its reference layer and draw our own crisp Korean labels.) */
    var esriAttr = 'Tiles &copy; <a href="https://www.esri.com/" target="_blank" rel="noopener">Esri</a> · Data <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a>';
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', {
      minZoom: 8, maxZoom: 18, attribution: esriAttr
    }).addTo(map);

    /* Crisp Jeju coastline: soft outer glow + bright shoreline stroke (works even if tiles are slow/offline) */
    var glowStyle = { color: '#4fc3ff', weight: 6, opacity: 0.15, fill: false, interactive: false };
    var coastStyle = { color: 'rgba(175,232,255,0.95)', weight: 1.7, opacity: 0.95, fillColor: '#6fc8ff', fillOpacity: 0.045, interactive: false };
    var isletGlow = { color: '#4fc3ff', weight: 3.5, opacity: 0.13, fill: false, interactive: false };
    var isletStyle = { color: 'rgba(175,232,255,0.85)', weight: 1.1, opacity: 0.9, fillColor: '#6fc8ff', fillOpacity: 0.045, interactive: false };
    if (window.JEJU_GEO.island && window.JEJU_GEO.island[0]) {
      coastOutline = L.polygon(window.JEJU_GEO.island[0], glowStyle).addTo(map);
      coastOutline = L.polygon(window.JEJU_GEO.island[0], coastStyle).addTo(map);
    }
    (window.JEJU_GEO.islets || []).forEach(function (ring) {
      L.polygon(ring, isletGlow).addTo(map);
      L.polygon(ring, isletStyle).addTo(map);
    });

    /* Subtle Korean geographic labels (basemap tiles carry no labels of their own) */
    var geoLabels = [
      { lat: 33.3617, lon: 126.5292, html: '▲ 한라산 1,947m', cls: 'geo-label' },
      { lat: 33.040, lon: 126.58, html: '제주 남부 해역', cls: 'geo-label sea' }
    ];
    geoLabels.forEach(function (g) {
      L.marker([g.lat, g.lon], {
        icon: L.divIcon({ className: 'geo-wrap', html: '<div class="' + g.cls + '">' + g.html + '</div>', iconSize: [0, 0], iconAnchor: [0, 0] }),
        interactive: false, keyboard: false, zIndexOffset: -1000
      }).addTo(map);
    });

    /* dedicated panes for our canvases (under markers, above tiles) */
    map.createPane('heatPane'); map.getPane('heatPane').style.zIndex = 250; map.getPane('heatPane').style.pointerEvents = 'none';
    map.createPane('particlePane'); map.getPane('particlePane').style.zIndex = 300; map.getPane('particlePane').style.pointerEvents = 'none';

    heatCanvas = L.DomUtil.create('canvas', 'jw-canvas');
    particleCanvas = L.DomUtil.create('canvas', 'jw-canvas');
    [heatCanvas, particleCanvas].forEach(function (c) {
      c.style.position = 'absolute'; c.style.left = '0'; c.style.top = '0'; c.style.pointerEvents = 'none';
    });
    map.getPane('heatPane').appendChild(heatCanvas);
    map.getPane('particlePane').appendChild(particleCanvas);
    heatCanvas2d = heatCanvas.getContext('2d');

    pickMarker = L.circleMarker([33.36, 126.53], { radius: 7, color: '#ffffff', weight: 2.5, fillColor: '#38d5ff', fillOpacity: 0.95, interactive: false, pane: 'markerPane' });

    map.on('move zoom', function () { positionCanvases(); scheduleHeat(); scheduleBadgeLayout(); });
    map.on('moveend zoomend resize', function () { positionCanvases(); scheduleHeat(); scheduleBadgeLayout(); });
    map.on('click', function (e) {
      openCoordDetail(e.latlng.lat, e.latlng.lng);
    });

    state.mapReady = true;
  }

  function positionCanvases() {
    if (!map || !heatCanvas) return;
    var tl = map.containerPointToLayerPoint([0, 0]);
    L.DomUtil.setPosition(heatCanvas, tl);
    L.DomUtil.setPosition(particleCanvas, tl);
  }

  function fitJeju() {
    var size = map.getSize();
    var isMobile = size.x < 760;
    var padTop = 128, padBottom = isMobile ? 198 : 210;
    var bounds = L.latLngBounds([33.075, 126.10], [33.62, 127.03]);
    map.fitBounds(bounds, {
      paddingTopLeft: L.point(14, padTop),
      paddingBottomRight: L.point(14, padBottom),
      animate: false
    });
  }

  /* =========================================================
   *  Data loading
   * ========================================================= */
  function buildCoords() {
    var coords = [];
    for (var a = 0; a < NLAT; a++) for (var b = 0; b < NLON; b++) coords.push({ lat: GRID_LATS[a], lon: GRID_LONS[b] });
    for (var i = 0; i < SPOT_N; i++) coords.push({ lat: SPOTS[i].lat, lon: SPOTS[i].lon });
    return coords;
  }
  function forecastUrl(coords) {
    var la = coords.map(function (c) { return c.lat.toFixed(4); }).join(',');
    var lo = coords.map(function (c) { return c.lon.toFixed(4); }).join(',');
    var el = coords.map(function () { return '10'; }).join(',');
    return 'https://api.open-meteo.com/v1/forecast?latitude=' + la + '&longitude=' + lo + '&hourly=' + FC_HOURLY + '&forecast_days=14&timezone=Asia%2FSeoul&wind_speed_unit=ms&elevation=' + el;
  }
  function marineUrl(coords) {
    var la = coords.map(function (c) { return c.lat.toFixed(4); }).join(',');
    var lo = coords.map(function (c) { return c.lon.toFixed(4); }).join(',');
    return 'https://marine-api.open-meteo.com/v1/marine?latitude=' + la + '&longitude=' + lo + '&hourly=' + MA_HOURLY + '&forecast_days=10&timezone=Asia%2FSeoul';
  }
  /* 15–30일 구간: GFS 앙상블(control: suffix 없는 기본 필드) 720시간 스티치 */
  function ensembleUrl(coords) {
    var la = coords.map(function (c) { return c.lat.toFixed(4); }).join(',');
    var lo = coords.map(function (c) { return c.lon.toFixed(4); }).join(',');
    var el = coords.map(function () { return '10'; }).join(',');
    return 'https://ensemble-api.open-meteo.com/v1/ensemble?latitude=' + la + '&longitude=' + lo + '&hourly=wind_speed_10m,wind_direction_10m,temperature_2m,precipitation&forecast_days=30&models=gfs_seamless&timezone=Asia%2FSeoul&wind_speed_unit=ms&elevation=' + el;
  }
  function ensemblePointUrl(lat, lon) {
    return 'https://ensemble-api.open-meteo.com/v1/ensemble?latitude=' + lat.toFixed(4) + '&longitude=' + lon.toFixed(4) + '&hourly=wind_speed_10m,wind_direction_10m,temperature_2m,precipitation&forecast_days=30&models=gfs_seamless&timezone=Asia%2FSeoul&wind_speed_unit=ms&elevation=10';
  }
  function fetchJson(url, timeoutMs) {
    var ctl = new AbortController();
    var t = setTimeout(function () { ctl.abort(); }, timeoutMs || 30000);
    return fetch(url, { signal: ctl.signal, cache: 'no-store' }).then(function (r) {
      clearTimeout(t);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }, function (err) { clearTimeout(t); throw err; });
  }
  function toF32(arr) {
    var o = new Float32Array(arr.length);
    for (var i = 0; i < arr.length; i++) { var v = arr[i]; o[i] = (v == null) ? NaN : +v; }
    return o;
  }
  function processFcPoint(h) {
    return {
      ws: toF32(h.wind_speed_10m), wd: toF32(h.wind_direction_10m), wg: toF32(h.wind_gusts_10m),
      t2: toF32(h.temperature_2m), pr: toF32(h.precipitation), pp: toF32(h.precipitation_probability),
      wc: Uint8Array.from(h.weather_code || [], function (v) { return v == null ? 0 : v; })
    };
  }
  function processMaPoint(h) {
    return {
      wh: toF32(h.wave_height), wdir: toF32(h.wave_direction), wp: toF32(h.wave_period),
      sh: toF32(h.swell_wave_height), sdir: toF32(h.swell_wave_direction), sp: toF32(h.swell_wave_period),
      sst: toF32(h.sea_surface_temperature)
    };
  }

  var FC_GRID = { lats: GRID_LATS, lons: GRID_LONS, nlat: NLAT, nlon: NLON };

  function marineLastValid() {
    var res = {};
    if (!data.ma) return res;
    var keys = ['wh', 'wp', 'sh', 'sp', 'sst'], times = data.ma.times;
    for (var ki = 0; ki < keys.length; ki++) {
      var k = keys[ki], last = -1;
      for (var h = 0; h < times.length; h++) {
        var valid = 0;
        for (var i = 0; i < GRID_N; i++) { var v = data.ma.points[i][k][h]; if (v === v) valid++; }
        if (valid >= Math.max(3, GRID_N * 0.15)) last = h;
      }
      res[k] = last;
    }
    return res;
  }

  function kstNowString() {
    var s = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' }); // 'YYYY-MM-DD HH:MM:SS'
    var d = s.slice(0, 10), hm = s.slice(11, 16);
    var h = +hm.slice(0, 2), m = +hm.slice(3, 5);
    if (m >= 50) { h += 1; if (h >= 24) h = 0; }
    return d + 'T' + pad2(h) + ':00';
  }
  function findNowHour() {
    var s = kstNowString();
    var idx = data.times.indexOf(s);
    if (idx >= 0) return idx;
    for (var i = 0; i < data.times.length; i++) if (data.times[i] >= s) return i;
    return 0;
  }

  var fieldCache = new Map();
  var uvCache = new Map();
  var pointCache = new Map();

  function loadAll(isRefresh) {
    if (!isRefresh) showLoader(true, '제주 전역 바람·파도 데이터를 불러오는 중…');
    if (refreshBtn) refreshBtn.classList.add('spinning');
    var coords = buildCoords();
    var fcReq = fetchJson(forecastUrl(coords), 35000);
    var maReq = fetchJson(marineUrl(coords), 35000).catch(function (err) { console.warn('marine fetch failed', err); return null; });

    return Promise.all([fcReq, maReq]).then(function (res) {
      var fcRaw = res[0], maRaw = res[1];
      var fcList = Array.isArray(fcRaw) ? fcRaw : [fcRaw];
      if (fcList.length !== coords.length) throw new Error('예보 응답 개수가 맞지 않습니다 (' + fcList.length + '/' + coords.length + ')');
      var times = fcList[0].hourly.time;
      var fcPoints = fcList.map(function (p) { return processFcPoint(p.hourly); });

      var ma = null;
      if (maRaw) {
        var maList = Array.isArray(maRaw) ? maRaw : [maRaw];
        if (maList.length === coords.length) {
          ma = { times: maList[0].hourly.time, points: maList.map(function (p) { return processMaPoint(p.hourly); }) };
        }
      }
      fieldCache.clear(); uvCache.clear(); pointCache.clear();

      data = { times: times, fc: fcPoints, ma: ma, maMap: ma ? new Map(ma.times.map(function (t, i) { return [t, i]; })) : null, maLast: null, fcLast: null, ensStatus: 'pending', splitHour: times.length, _ensRetried: false };
      data.maLast = marineLastValid();
      data.fcLast = computeFcLast();
      data.nowIdx = findNowHour();

      if (refreshBtn) refreshBtn.classList.remove('spinning');
      afterLoad(isRefresh);
    }).catch(function (err) {
      console.error('load failed', err);
      if (refreshBtn) refreshBtn.classList.remove('spinning');
      showLoaderError(err);
    });
  }

  function afterLoad(isRefresh) {
    state.hour = data.nowIdx;
    hourSlider.max = String(data.times.length - 1);
    hourSlider.value = String(state.hour);
    var pct0 = data.times.length > 1 ? (state.hour / (data.times.length - 1)) * 100 : 0;
    hourSlider.style.setProperty('--p', pct0.toFixed(2) + '%');
    updateBrand();
    var tabD = $('tabDaily'); if (tabD) tabD.textContent = '일별 (' + Math.round(data.times.length / 24) + '일)';

    if (!isRefresh) {
      fitJeju();
      initBadges();
    } else {
      setDetail(null);
    }
    buildDayPills();
    buildSubChips();
    updateLayerChips();
    updateTimeUI();
    updateLegend();
    updateLayoutVars();
    resizeCanvases();
    updateBadges();
    startParticlesLoop();
    showLoader(false);
    setTimeout(function () { loadEnsemble(!!isRefresh); }, 300);
    if (!data.ma) toast('파도 예보를 불러오지 못해 바람·기온만 표시합니다', 3800);
    else if (data.maLast.wh >= 0 && data.maLast.wh < data.ma.times.length - 1) {
      var lastT = data.ma.times[data.maLast.wh];
      var days = Math.floor((data.maLast.wh + 1) / 24);
      if (days < 10) console.info('marine coverage ends', lastT);
    }
  }

  function updateBrand() {
    if (!data) return;
    var parts = [Math.round(data.times.length / 24) + '일 ' + data.times.length + '시간'];
    if (data.ma) parts.push('파도 ' + Math.round(data.ma.times.length / 24) + '일');
    if (data.ensStatus === 'loading') parts.push('중장기 불러오는 중…');
    else if (data.ensStatus === 'failed') parts.push('중장기 없음');
    else if (data.ensStatus === 'ready') parts.push('15일~ 앙상블');
    parts.push('Open-Meteo');
    brandSub.textContent = parts.join(' · ');
  }

  function computeFcLast() {
    var res = {}, keys = ['ws', 'wd', 'wg', 't2', 'pr', 'pp'], T = data.times.length;
    for (var ki = 0; ki < keys.length; ki++) {
      var k = keys[ki], last = -1;
      for (var h = T - 1; h >= 0; h--) {
        var valid = 0;
        for (var i = 0; i < GRID_N; i++) { var v = data.fc[i][k][h]; if (v === v) valid++; }
        if (valid >= Math.max(3, GRID_N * 0.15)) { last = h; break; }
      }
      res[k] = last;
    }
    return res;
  }

  /* 15–30일 장기 앙상블은 화면이 뜬 뒤 백그라운드로 불러와 이어 붙인다.
     Open-Meteo 무료 한도를 아끼기 위해 같은 날 시작하는 30일 앙상블은 IndexedDB 에 3시간 캐시한다. */
  function ensCacheKey() { return 'ens720:' + (data && data.times ? data.times[0] : ''); }

  function idbOpen() {
    return new Promise(function (resolve, reject) {
      if (!window.indexedDB) { reject(new Error('no indexedDB')); return; }
      var rq = indexedDB.open('jeju-wind', 1);
      rq.onupgradeneeded = function () { if (!rq.result.objectStoreNames.contains('ens')) rq.result.createObjectStore('ens'); };
      rq.onsuccess = function () { resolve(rq.result); };
      rq.onerror = function () { reject(rq.error || new Error('idb error')); };
    });
  }
  function idbGet(key) {
    return idbOpen().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction('ens', 'readonly');
        var rq = tx.objectStore('ens').get(key);
        rq.onsuccess = function () { resolve(rq.result || null); db.close(); };
        rq.onerror = function () { reject(rq.error); db.close(); };
      });
    });
  }
  function idbSet(key, val) {
    return idbOpen().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction('ens', 'readwrite');
        tx.objectStore('ens').put(val, key);
        tx.oncomplete = function () { resolve(true); db.close(); };
        tx.onerror = function () { reject(tx.error); db.close(); };
      });
    });
  }

  function extractEnsemble(list) {
    var times = list[0].hourly.time, H = times.length, points = [];
    for (var i = 0; i < list.length; i++) {
      var h = list[i].hourly;
      points.push({
        ws: ensF32(h.wind_speed_10m, H), wd: ensF32(h.wind_direction_10m, H),
        t2: ensF32(h.temperature_2m, H), pr: ensF32(h.precipitation, H)
      });
    }
    return { times: times, packed: points };
  }
  function ensF32(arr, H) {
    var o = new Float32Array(H);
    for (var k = 0; k < H; k++) { var v = arr ? arr[k] : null; o[k] = (v == null) ? NaN : +v; }
    return o;
  }

  function loadEnsemble(force) {
    if (!data) return Promise.resolve();
    data.ensStatus = 'loading';
    updateBrand();
    var curData = data;
    var key = ensCacheKey();
    var start = data.times[0];

    function useCache() {
      return idbGet(key).then(function (c) {
        if (data !== curData || !c) return false;
        if (c.start !== start || !c.times || c.times.length < 720 || !c.points || c.points.length !== ALL_N) return false;
        if (!force && (Date.now() - c.stamp) > 3 * 3600 * 1000) return false;
        mergeEnsemble({ times: c.times, packed: c.points });
        return true;
      }, function () { return false; });
    }
    function fetchNet() {
      var coords = buildCoords();
      return fetchJson(ensembleUrl(coords), 90000).then(function (raw) {
        if (data !== curData) return true;
        var list = Array.isArray(raw) ? raw : [raw];
        if (list.length !== coords.length) throw new Error('앙상블 응답 개수가 맞지 않습니다 (' + list.length + '/' + coords.length + ')');
        var norm = extractEnsemble(list);
        idbSet(key, { stamp: Date.now(), start: start, times: norm.times, points: norm.packed }).catch(function () {});
        mergeEnsemble(norm);
        return true;
      });
    }

    var chain = force ? fetchNet().catch(function () { return useCache(); })
      : useCache().then(function (hit) { if (!hit) return fetchNet(); });
    return chain.catch(function (err) {
      if (data !== curData) return;
      console.warn('ensemble fetch failed', err);
      if (data.ensStatus === 'loading') {
        data.ensStatus = 'failed';
        updateBrand();
        toast('중장기 앙상블(15~30일)을 불러오지 못해 14일까지 표시합니다', 3800);
        if (!data._ensRetried) {
          data._ensRetried = true;
          setTimeout(function () { if (data === curData) loadEnsemble(false); }, 25000);
        }
      }
    });
  }

  function mergeEnsemble(norm) {
    var baseH = data.times.length; // 지금은 14일 = 336시간
    var ensTimes = norm.times;
    var idxMap = new Map();
    for (var j = 0; j < ensTimes.length; j++) idxMap.set(ensTimes[j], j);
    var newTimes = data.times.slice();
    for (var h = baseH; h < ensTimes.length; h++) newTimes.push(ensTimes[h]);
    var N = newTimes.length;
    if (N <= baseH) throw new Error('앙상블 시간 범위가 비어 있습니다');
    var mapIdx = new Int32Array(N); mapIdx.fill(-1);
    for (var h2 = baseH; h2 < N; h2++) { var ej = idxMap.get(newTimes[h2]); if (ej !== undefined) mapIdx[h2] = ej; }

    for (var i = 0; i < ALL_N; i++) {
      var p = data.fc[i];
      var ep = norm.packed[i];
      var nws = new Float32Array(N), nwd = new Float32Array(N), nwg = new Float32Array(N), nt2 = new Float32Array(N), npr = new Float32Array(N), npp = new Float32Array(N);
      nwg.fill(NaN); npp.fill(NaN);
      var nwc = new Uint8Array(N); nwc.fill(255);
      nws.set(p.ws); nwd.set(p.wd); nwg.set(p.wg); nt2.set(p.t2); npr.set(p.pr); npp.set(p.pp); nwc.set(p.wc);
      for (var h3 = baseH; h3 < N; h3++) {
        var m = mapIdx[h3]; if (m < 0) continue;
        var a = ep.ws[m]; if (a === a) nws[h3] = a;
        var b = ep.wd[m]; if (b === b) nwd[h3] = b;
        var c = ep.t2[m]; if (c === c) nt2[h3] = c;
        var d = ep.pr[m]; if (d === d) npr[h3] = d;
      }
      data.fc[i] = { ws: nws, wd: nwd, wg: nwg, t2: nt2, pr: npr, pp: npp, wc: nwc };
    }
    data.times = newTimes;
    data.splitHour = baseH;
    data.ensStatus = 'ready';
    data.fcLast = computeFcLast();
    fieldCache.clear(); uvCache.clear(); pointCache.clear();

    hourSlider.max = String(N - 1);
    dayGroups = dayGroupsOf();
    buildDayPills();
    var tabD = $('tabDaily'); if (tabD) tabD.textContent = '일별 (' + Math.round(N / 24) + '일)';
    updateBrand();
    updateTimeUI();
    updateLegend();
    scheduleHeat();
    updateBadges();
    if (state.detail) {
      if (state.detail.spotIdx < 0 && !state.detail.loading && !state.detail.error) {
        openCoordDetail(state.detail.lat, state.detail.lon);
      } else {
        renderDetail();
      }
    }
  }

  function showLoader(show, text) {
    if (text) loaderText.textContent = text;
    if (show) { retryBtn.hidden = true; loaderEl.classList.remove('hidden'); }
    else loaderEl.classList.add('hidden');
  }
  function showLoaderError(err) {
    loaderEl.classList.remove('hidden');
    loaderText.textContent = '데이터를 불러오지 못했습니다. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.';
    retryBtn.hidden = false;
    console.error(err);
  }

  function marineHourIndex(hour) {
    if (!data || !data.ma) return -1;
    var h = (hour == null) ? state.hour : hour;
    var t = data.times[h];
    var i = data.maMap.get(t);
    return i === undefined ? -1 : i;
  }

  /* =========================================================
   *  Field sampling
   * ========================================================= */
  function getField(varKey, hour) {
    if (!data) return null;
    var vdef = VARS[varKey];
    var ck = varKey + ':' + hour;
    if (fieldCache.has(ck)) return fieldCache.get(ck);
    var out = null;
    if (vdef.src === 'fc') {
      var values = new Float32Array(GRID_N), valid = 0;
      for (var i = 0; i < GRID_N; i++) {
        var v = data.fc[i][vdef.key][hour];
        values[i] = v;
        if (v === v) valid++;
      }
      if (valid > 0) out = { values: values, grid: FC_GRID };
    } else {
      var mi = marineHourIndex(hour);
      if (mi >= 0 && data.ma) {
        var mv = new Float32Array(GRID_N), mvalid = 0;
        for (var j = 0; j < GRID_N; j++) {
          var w = data.ma.points[j][vdef.key][mi];
          mv[j] = w;
          if (w === w) mvalid++;
        }
        if (mvalid >= Math.max(3, GRID_N * 0.15)) out = { values: mv, grid: FC_GRID };
      }
    }
    if (fieldCache.size > 120) fieldCache.clear();
    fieldCache.set(ck, out);
    return out;
  }

  function sampleGrid(values, lat, lon) {
    var fy = (lat - GRID_LATS[0]) / (GRID_LATS[1] - GRID_LATS[0]);
    fy = fy < 0 ? 0 : fy > NLAT - 1 ? NLAT - 1 : fy;
    var fx = (lon - GRID_LONS[0]) / (GRID_LONS[1] - GRID_LONS[0]);
    fx = fx < 0 ? 0 : fx > NLON - 1 ? NLON - 1 : fx;
    var y0 = fy | 0, x0 = fx | 0;
    var y1 = y0 + 1 < NLAT ? y0 + 1 : y0, x1 = x0 + 1 < NLON ? x0 + 1 : x0;
    var ty = fy - y0, tx = fx - x0;
    var i00 = y0 * NLON + x0, i10 = y0 * NLON + x1, i01 = y1 * NLON + x0, i11 = y1 * NLON + x1;
    var v00 = values[i00], v10 = values[i10], v01 = values[i01], v11 = values[i11];
    if (v00 === v00 && v10 === v10 && v01 === v01 && v11 === v11) {
      return (v00 * (1 - tx) + v10 * tx) * (1 - ty) + (v01 * (1 - tx) + v11 * tx) * ty;
    }
    var s = 0, wsum = 0, ww;
    if (v00 === v00) { ww = (1 - tx) * (1 - ty); s += v00 * ww; wsum += ww; }
    if (v10 === v10) { ww = tx * (1 - ty); s += v10 * ww; wsum += ww; }
    if (v01 === v01) { ww = (1 - tx) * ty; s += v01 * ww; wsum += ww; }
    if (v11 === v11) { ww = tx * ty; s += v11 * ww; wsum += ww; }
    return wsum > 0 ? s / wsum : NaN;
  }

  function getUV(hour) {
    var c = uvCache.get(hour);
    if (c) return c;
    var u = new Float32Array(GRID_N), v = new Float32Array(GRID_N);
    for (var i = 0; i < GRID_N; i++) {
      var p = data.fc[i], sp = p.ws[hour], d = p.wd[hour];
      if (sp === sp && d === d) {
        var r = d * Math.PI / 180;
        u[i] = -sp * Math.sin(r);
        v[i] = -sp * Math.cos(r);
      }
    }
    c = { u: u, v: v };
    if (uvCache.size > 40) uvCache.clear();
    uvCache.set(hour, c);
    return c;
  }

  /* =========================================================
   *  Heatmap canvas
   * ========================================================= */
  var heatOff = document.createElement('canvas');
  var heatOffCtx = heatOff.getContext('2d');
  var rowLat = [], colLon = [];
  var heatQueued = false;

  function scheduleHeat() {
    if (heatQueued) return;
    heatQueued = true;
    requestAnimationFrame(function () { heatQueued = false; drawHeat(); });
  }

  function addRingPath(ctx, ring) {
    for (var i = 0; i < ring.length; i++) {
      var pt = map.latLngToContainerPoint([ring[i][0], ring[i][1]]);
      if (i === 0) ctx.moveTo(pt.x, pt.y); else ctx.lineTo(pt.x, pt.y);
    }
    ctx.closePath();
  }

  function drawHeat() {
    if (!data || !heatCanvas || !heatCanvas2d) return;
    var size = map.getSize();
    var W = size.x, H = size.y;
    if (!W || !H) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (heatCanvas.width !== Math.round(W * dpr) || heatCanvas.height !== Math.round(H * dpr)) {
      heatCanvas.width = Math.round(W * dpr);
      heatCanvas.height = Math.round(H * dpr);
      heatCanvas.style.width = W + 'px';
      heatCanvas.style.height = H + 'px';
    }
    var ctx = heatCanvas2d;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    var vdef = VARS[state.varKey];
    var field = getField(state.varKey, state.hour);
    if (!field) return;
    var values = field.values;

    var step = 5;
    var cw = Math.max(2, Math.ceil(W / step)), ch = Math.max(2, Math.ceil(H / step));
    if (heatOff.width !== cw || heatOff.height !== ch) { heatOff.width = cw; heatOff.height = ch; }
    rowLat.length = ch; colLon.length = cw;
    var j, i;
    for (j = 0; j < ch; j++) rowLat[j] = map.containerPointToLatLng([W / 2, (j + 0.5) * step]).lat;
    for (i = 0; i < cw; i++) colLon[i] = map.containerPointToLatLng([(i + 0.5) * step, H / 2]).lng;

    var img = heatOffCtx.createImageData(cw, ch);
    var buf = img.data;
    var lut = getLUT(state.varKey);
    var lat0 = GRID_LATS[0], lon0 = GRID_LONS[0];
    var dLat = GRID_LATS[1] - GRID_LATS[0], dLon = GRID_LONS[1] - GRID_LONS[0];
    var maxY = NLAT - 1, maxX = NLON - 1;
    var dom0 = vdef.domain[0], invSpan = 1 / (vdef.domain[1] - vdef.domain[0]);

    var ry0 = new Int32Array(ch), ry1 = new Int32Array(ch), rty = new Float32Array(ch);
    for (j = 0; j < ch; j++) {
      var fy = (rowLat[j] - lat0) / dLat; fy = fy < 0 ? 0 : fy > maxY ? maxY : fy;
      var y0 = Math.floor(fy);
      ry0[j] = y0; ry1[j] = y0 + 1 <= maxY ? y0 + 1 : y0; rty[j] = fy - y0;
    }
    var cx0 = new Int32Array(cw), cx1 = new Int32Array(cw), ctxs = new Float32Array(cw);
    for (i = 0; i < cw; i++) {
      var fx = (colLon[i] - lon0) / dLon; fx = fx < 0 ? 0 : fx > maxX ? maxX : fx;
      var x0 = Math.floor(fx);
      cx0[i] = x0; cx1[i] = x0 + 1 <= maxX ? x0 + 1 : x0; ctxs[i] = fx - x0;
    }

    var p = 0;
    for (j = 0; j < ch; j++) {
      var base0 = ry0[j] * NLON, base1 = ry1[j] * NLON;
      var ty = rty[j], ty1 = 1 - ty;
      for (i = 0; i < cw; i++) {
        var tx = ctxs[i], tx1 = 1 - tx;
        var v00 = values[base0 + cx0[i]], v10 = values[base0 + cx1[i]];
        var v01 = values[base1 + cx0[i]], v11 = values[base1 + cx1[i]];
        var val;
        if (v00 === v00 && v10 === v10 && v01 === v01 && v11 === v11) {
          val = (v00 * tx1 + v10 * tx) * ty1 + (v01 * tx1 + v11 * tx) * ty;
        } else {
          var s = 0, ws = 0, ww;
          if (v00 === v00) { ww = tx1 * ty1; s += v00 * ww; ws += ww; }
          if (v10 === v10) { ww = tx * ty1; s += v10 * ww; ws += ww; }
          if (v01 === v01) { ww = tx1 * ty; s += v01 * ww; ws += ww; }
          if (v11 === v11) { ww = tx * ty; s += v11 * ww; ws += ww; }
          val = ws > 0 ? s / ws : NaN;
        }
        if (val === val) {
          var t = (val - dom0) * invSpan;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          var k = ((t * 255) | 0) << 2;
          buf[p] = lut[k]; buf[p + 1] = lut[k + 1]; buf[p + 2] = lut[k + 2]; buf[p + 3] = lut[k + 3];
        }
        p += 4;
      }
    }
    heatOffCtx.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(heatOff, 0, 0, cw, ch, 0, 0, cw * step, ch * step);

    /* Wave layer: keep sea only — erase land (Jeju main island + islets) */
    if (vdef.layer === 'wave') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = '#000';
      ctx.beginPath();
      if (window.JEJU_GEO.island && window.JEJU_GEO.island[0]) addRingPath(ctx, window.JEJU_GEO.island[0]);
      (window.JEJU_GEO.islets || []).forEach(function (ring) { addRingPath(ctx, ring); });
      ctx.fill('evenodd');
      ctx.globalCompositeOperation = 'source-over';
    }
  }

  /* =========================================================
   *  Wind flow particles
   * ========================================================= */
  var particles = [];
  var pW = 0, pH = 0, lastFrameTs = 0, rafStarted = false;

  function adjustParticleCount() {
    var target = Math.max(320, Math.min(2000, Math.round(pW * pH / 600)));
    while (particles.length < target) particles.push(spawnParticle(true));
    if (particles.length > target) particles.length = target;
  }
  function spawnParticle(anywhere) {
    var pad = 26;
    var x = Math.random() * (pW + pad * 2) - pad, y = Math.random() * (pH + pad * 2) - pad;
    var ll = map.containerPointToLatLng([x, y]);
    return { lat: ll.lat, lng: ll.lng, px: x, py: y, life: anywhere ? 0.5 + Math.random() * 2.9 : 1.1 + Math.random() * 2.3 };
  }
  function sampleUV(lat, lon, uv) {
    var fy = (lat - GRID_LATS[0]) / (GRID_LATS[1] - GRID_LATS[0]);
    fy = fy < 0 ? 0 : fy > NLAT - 1 ? NLAT - 1 : fy;
    var fx = (lon - GRID_LONS[0]) / (GRID_LONS[1] - GRID_LONS[0]);
    fx = fx < 0 ? 0 : fx > NLON - 1 ? NLON - 1 : fx;
    var y0 = fy | 0, x0 = fx | 0;
    var y1 = y0 + 1 < NLAT ? y0 + 1 : y0, x1 = x0 + 1 < NLON ? x0 + 1 : x0;
    var ty = fy - y0, tx = fx - x0;
    var i00 = y0 * NLON + x0, i10 = y0 * NLON + x1, i01 = y1 * NLON + x0, i11 = y1 * NLON + x1;
    var uu = uv.u, vv = uv.v;
    var u = (uu[i00] * (1 - tx) + uu[i10] * tx) * (1 - ty) + (uu[i01] * (1 - tx) + uu[i11] * tx) * ty;
    var v = (vv[i00] * (1 - tx) + vv[i10] * tx) * (1 - ty) + (vv[i01] * (1 - tx) + vv[i11] * tx) * ty;
    return [u, v];
  }

  function startParticlesLoop() {
    if (rafStarted) return;
    rafStarted = true;
    requestAnimationFrame(particleFrame);
  }

  function particleFrame(ts) {
    requestAnimationFrame(particleFrame);
    if (!data || !particleCtx || !pW || !pH) { lastFrameTs = ts; return; }
    var dt = lastFrameTs ? Math.min(0.05, (ts - lastFrameTs) / 1000) : 0.016;
    lastFrameTs = ts;
    if (dt <= 0) return;

    var ctx = particleCtx;
    /* fade previous trails */
    ctx.globalCompositeOperation = 'destination-out';
    var fade = 1 - Math.pow(0.925, dt * 60);
    ctx.fillStyle = 'rgba(0,0,0,' + fade.toFixed(3) + ')';
    ctx.fillRect(0, 0, pW, pH);
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    var uv = getUV(state.hour);
    var zoom = map.getZoom();
    var SPEED = 560 * Math.pow(2, 10 - zoom); // stylised m per (m/s) per second, constant on screen
    var M_DEG_LAT = 110540, rad = Math.PI / 180;
    for (var i = 0; i < particles.length; i++) {
      var p = particles[i];
      var w = sampleUV(p.lat, p.lng, uv);
      var u = w[0], v = w[1];
      if (u !== u && v !== v) { particles[i] = spawnParticle(false); continue; }
      var sp = Math.sqrt(u * u + v * v);
      p.lat += (v * SPEED * dt) / M_DEG_LAT;
      p.lng += (u * SPEED * dt) / (111320 * Math.max(0.2, Math.cos(p.lat * rad)));
      p.life -= dt;
      var pt = map.latLngToContainerPoint([p.lat, p.lng]);
      var nx = pt.x, ny = pt.y;
      if (p.life <= 0 || nx < -30 || nx > pW + 30 || ny < -30 || ny > pH + 30) {
        particles[i] = spawnParticle(false);
        continue;
      }
      ctx.strokeStyle = P_COLOR_LUT[clamp(Math.round(sp / 30 * 63), 0, 63)];
      ctx.lineWidth = sp > 14 ? 1.7 : sp > 7 ? 1.35 : 1.05;
      ctx.beginPath();
      ctx.moveTo(p.px, p.py);
      ctx.lineTo(nx, ny);
      ctx.stroke();
      p.px = nx; p.py = ny;
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  /* =========================================================
   *  Canvases resize
   * ========================================================= */
  function resizeCanvases() {
    if (!map) return;
    var size = map.getSize();
    var W = size.x, H = size.y;
    if (!W || !H) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    pW = W; pH = H;
    particleCanvas.width = Math.round(W * dpr);
    particleCanvas.height = Math.round(H * dpr);
    particleCanvas.style.width = W + 'px';
    particleCanvas.style.height = H + 'px';
    particleCtx = particleCanvas.getContext('2d');
    particleCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    positionCanvases();
    adjustParticleCount();
    drawHeat();
  }

  /* =========================================================
   *  Point badges
   * ========================================================= */
  function initBadges() {
    badges = [];
    SPOTS.forEach(function (spot, i) {
      var icon = L.divIcon({ className: 'badge-wrap', html: '<div class="jw-badge" data-i="' + i + '"></div>', iconSize: [0, 0], iconAnchor: [0, 0] });
      var m = L.marker([spot.lat, spot.lon], { icon: icon, interactive: true, keyboard: false, riseOnHover: false, zIndexOffset: Math.round(600 - spot.prio * 30) });
      m.on('click', function (e) {
        if (e && e.originalEvent) L.DomEvent.stopPropagation(e.originalEvent);
        openSpotDetail(i);
      });
      m.addTo(map);
      var el = m.getElement().querySelector('.jw-badge');
      (function (idx, elem) {
        elem.addEventListener('click', function (ev) { ev.stopPropagation(); openSpotDetail(idx); });
      })(i, el);
      badges.push({ spot: spot, idx: i, marker: m, el: el, lastKey: '' });
    });
    updateBadges();
  }

  function badgeValue(idx) {
    var vdef = VARS[state.varKey];
    var pi = GRID_N + idx;
    if (vdef.src === 'fc') {
      var pt = data.fc[pi];
      var raw = pt[vdef.key][state.hour];
      var dir = vdef.dir ? pt[vdef.dir][state.hour] : null;
      return { raw: raw, dir: dir, fmt: fmtVar(state.varKey, raw) };
    }
    var mi = marineHourIndex();
    if (mi < 0 || !data.ma) return { raw: NaN, dir: null, fmt: fmtVar(state.varKey, NaN) };
    var mp = data.ma.points[pi];
    var mraw = mp[vdef.key][mi];
    var mdir = vdef.dir ? mp[vdef.dir][mi] : null;
    return { raw: mraw, dir: mdir, fmt: fmtVar(state.varKey, mraw) };
  }

  function updateBadges() {
    if (!data || !badges.length) return;
    var vdef = VARS[state.varKey];
    var layer = vdef.layer;
    var hour = state.hour;
    for (var i = 0; i < badges.length; i++) {
      var b = badges[i];
      var val = badgeValue(b.idx);
      var key = state.varKey + '|' + hour + '|' + state.units + '|' + val.fmt.n;
      if (b.lastKey !== key) {
        var arrow = (val.dir != null && val.dir === val.dir)
          ? '<span class="b-arrow" style="transform:rotate(' + ((val.dir + 180) % 360).toFixed(0) + 'deg)">▲</span>'
          : '<span class="b-dot"></span>';
        b.el.innerHTML = '<span class="b-name">' + b.spot.name + '</span>' + arrow + '<span class="b-val">' + val.fmt.n + '</span>' + (val.fmt.u ? '<span class="b-unit">' + val.fmt.u + '</span>' : '');
        b.lastKey = key;
      }
      b.el.classList.toggle('l-wave', layer === 'wave');
      b.el.classList.toggle('l-temp', layer === 'temp');
      b.el.classList.toggle('active', !!(state.detail && state.detail.spotIdx === b.idx));
    }
    layoutBadges();
  }

  var badgeQueued = false;
  function scheduleBadgeLayout() {
    if (badgeQueued) return;
    badgeQueued = true;
    requestAnimationFrame(function () { badgeQueued = false; layoutBadges(); });
  }

  function layoutBadges() {
    if (!data || !badges.length) return;
    var size = map.getSize();
    var W = size.x, H = size.y;
    var rootStyles = getComputedStyle(document.documentElement);
    var topSafe = parseFloat(rootStyles.getPropertyValue('--top-h')) || 136;
    var dockH = parseFloat(rootStyles.getPropertyValue('--dock-h')) || 196;
    var dockTop = H - dockH;
    var i;
    for (i = 0; i < badges.length; i++) badges[i].el.classList.remove('hidden-badge');
    var order = badges.slice().sort(function (a, b) { return SPOTS[a.idx].prio - SPOTS[b.idx].prio; });
    var placed = [];
    for (var k = 0; k < order.length; k++) {
      var b = order[k];
      var p = map.latLngToContainerPoint([b.spot.lat, b.spot.lon]);
      var w = b.el.offsetWidth || 78, h = b.el.offsetHeight || 22;
      var box = { x1: p.x - w / 2 - 3, x2: p.x + w / 2 + 3, y1: p.y - h - 10, y2: p.y + 6 };
      var inView = p.x >= 6 && p.x <= W - 6 && box.y1 >= topSafe + 2 && box.y2 <= dockTop - 2;
      var collide = !inView;
      if (!collide) {
        for (var q = 0; q < placed.length; q++) {
          var o = placed[q];
          if (box.x1 < o.x2 && box.x2 > o.x1 && box.y1 < o.y2 && box.y2 > o.y1) { collide = true; break; }
        }
      }
      if (collide) b.el.classList.add('hidden-badge');
      else placed.push(box);
    }
  }

  function markActiveBadge(idx) {
    for (var i = 0; i < badges.length; i++) badges[i].el.classList.toggle('active', i === idx);
  }

  /* =========================================================
   *  Timeline UI
   * ========================================================= */
  function dayGroupsOf() {
    var groups = [];
    for (var i = 0; i < data.times.length; i++) {
      var key = data.times[i].slice(0, 10);
      var g = groups[groups.length - 1];
      if (!g || g.key !== key) { g = { key: key, start: i, end: i }; groups.push(g); }
      g.end = i;
    }
    return groups;
  }
  var dayGroups = [];

  function buildDayPills() {
    dayGroups = dayGroupsOf();
    var html = '';
    for (var gi = 0; gi < dayGroups.length; gi++) {
      var g = dayGroups[gi];
      var label;
      if (gi === 0) label = '오늘';
      else if (gi === 1) label = '내일';
      else label = '<b>' + (+g.key.slice(8, 10)) + '일</b>(' + dayOfWeek(g.key) + ')';
      var longCls = (data.splitHour && g.start >= data.splitHour) ? ' long' : '';
      html += '<button class="pill' + longCls + '" data-gi="' + gi + '">' + label + '</button>';
    }
    dayPills.innerHTML = html;
    updateDayPillsActive(true);
  }

  function updateDayPillsActive(instant) {
    if (!dayGroups.length) return;
    var cur = 0;
    for (var gi = 0; gi < dayGroups.length; gi++) {
      if (state.hour >= dayGroups[gi].start && state.hour <= dayGroups[gi].end) { cur = gi; break; }
    }
    var pills = dayPills.querySelectorAll('.pill');
    for (var i = 0; i < pills.length; i++) {
      var on = (+pills[i].dataset.gi) === cur;
      pills[i].classList.toggle('active', on);
      if (on) {
        var el = pills[i];
        var left = el.offsetLeft, right = left + el.offsetWidth;
        if (left < dayPills.scrollLeft + 4) dayPills.scrollTo({ left: Math.max(0, left - 12), behavior: instant ? 'auto' : 'smooth' });
        else if (right > dayPills.scrollLeft + dayPills.clientWidth - 4) dayPills.scrollTo({ left: right - dayPills.clientWidth + 16, behavior: instant ? 'auto' : 'smooth' });
      }
    }
  }

  function setHour(idx) {
    if (!data) return;
    idx = clamp(Math.round(idx), 0, data.times.length - 1);
    state.hour = idx;
    hourSlider.value = String(idx);
    var pct = data.times.length > 1 ? (idx / (data.times.length - 1)) * 100 : 0;
    hourSlider.style.setProperty('--p', pct.toFixed(2) + '%');
    updateDayPillsActive();
    updateTimeUI();
    updateLegend();
    scheduleHeat();
    updateBadges();
    if (state.detail && !state.detail.loading && !state.detail.error) renderDetail();
  }

  function updateTimeUI() {
    if (!data) return;
    var t = data.times[state.hour];
    timeMain.textContent = fmtFull(t);
    var diff = state.hour - data.nowIdx;
    var sub;
    if (diff === 0) sub = '지금 (현재 시간)';
    else {
      var ad = Math.abs(diff), amt = ad >= 24 ? Math.floor(ad / 24) + '일' + (ad % 24 ? ' ' + (ad % 24) + '시간' : '') : ad + '시간';
      sub = '지금부터 ' + amt + (diff > 0 ? ' 후' : ' 전');
    }
    timeSub.textContent = sub + ' · Open-Meteo';
    if (longBadge) longBadge.hidden = !(data.splitHour && state.hour >= data.splitHour);
    updateDockNow();
  }

  function updateDockNow() {
    var vdef = VARS[state.varKey];
    var best = -Infinity, name = null, fmt = null;
    for (var i = 0; i < SPOTS.length; i++) {
      var b = badgeValue(i);
      if (b.raw === b.raw && b.raw > best) { best = b.raw; name = SPOTS[i].name; fmt = b.fmt; }
    }
    if (name && fmt) dockNow.innerHTML = '<b>' + fmt.n + ' ' + fmt.u + '</b>' + name + ' 최대 ' + vdef.label;
    else dockNow.innerHTML = '<b>–</b>' + vdef.label + ' 자료 없음';
  }

  function updateLegend() {
    if (!data) return;
    var vdef = VARS[state.varKey];
    var unitLabel = vdef.wind ? (state.units === 'kt' ? 'kt' : 'm/s') : vdef.unit;
    legendTitle.textContent = vdef.label + ' (' + unitLabel + ')';
    legendBar.style.background = paletteGradientCss(state.varKey);

    var ticks, pos;
    if (vdef.wind) {
      var span = vdef.domain[1] - vdef.domain[0];
      if (state.units === 'kt') {
        ticks = vdef.ticksKt;
        pos = ticks.map(function (k) { return (k / KT - vdef.domain[0]) / span; });
      } else {
        ticks = vdef.ticksMs;
        pos = ticks.map(function (k) { return (k - vdef.domain[0]) / span; });
      }
    } else {
      ticks = vdef.ticks;
      pos = ticks.map(function (k) { return (k - vdef.domain[0]) / (vdef.domain[1] - vdef.domain[0]); });
    }
    var html = '';
    for (var i = 0; i < ticks.length; i++) {
      var p = clamp(pos[i], 0, 1) * 100;
      var style;
      if (p < 3) style = 'left:' + p.toFixed(1) + '%;transform:none';
      else if (p > 97) style = 'left:' + p.toFixed(1) + '%;transform:translateX(-100%)';
      else style = 'left:' + p.toFixed(1) + '%;transform:translateX(-50%)';
      html += '<span style="' + style + '">' + ticks[i] + '</span>';
    }
    legendTicks.innerHTML = html;

    var note = '';
    if (vdef.src === 'ma') {
      if (!data.ma) {
        note = '파도 데이터를 불러오지 못했습니다';
      } else {
        var lastIdx = data.maLast[vdef.key];
        var mh = marineHourIndex();
        var lastTxt = lastIdx >= 0 ? fmtShort(data.ma.times[lastIdx]) : '';
        if (mh < 0 || lastIdx < 0 || mh > lastIdx) note = '이 시간 파도 예보 없음 · ' + lastTxt + '까지';
        else note = '파도 예보 ~ ' + lastTxt + ' (10일)';
      }
    } else {
      var flast = data.fcLast ? data.fcLast[vdef.key] : -1;
      if (flast >= 0 && state.hour > flast) note = vdef.label + ' 예보는 ' + fmtShort(data.times[flast]) + '까지';
    }
    legendNote.textContent = note;
  }

  function buildSubChips() {
    var layer = VARS[state.varKey].layer;
    var subs = LAYER_SUBS[layer];
    var html = '';
    for (var i = 0; i < subs.length; i++) {
      html += '<button class="subchip' + (subs[i] === state.varKey ? ' active' : '') + '" data-var="' + subs[i] + '">' + VARS[subs[i]].label + '</button>';
    }
    subRow.innerHTML = html;
    unitToggle.classList.toggle('hide', layer !== 'wind');
  }

  function updateLayerChips() {
    var layer = VARS[state.varKey].layer;
    var chips = layerRow.querySelectorAll('.chip');
    for (var i = 0; i < chips.length; i++) chips[i].classList.toggle('active', chips[i].dataset.layer === layer);
  }

  function setVar(k, skipLegend) {
    if (!data || !VARS[k]) return;
    state.varKey = k;
    updateLayerChips();
    buildSubChips();
    updateLegend();
    scheduleHeat();
    updateBadges();
    updateDockNow();
    if (state.detail && !state.detail.loading && !state.detail.error) renderDetail();
  }
  function setLayer(layer) { setVar(LAYER_DEFAULT[layer]); }
  function setUnits(u) {
    if (state.units === u) return;
    state.units = u;
    var btns = unitToggle.querySelectorAll('button');
    for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('active', btns[i].dataset.u === u);
    updateLegend();
    updateBadges();
    updateDockNow();
    if (state.detail && !state.detail.loading && !state.detail.error) renderDetail();
  }

  /* Play / pause */
  var playTimer = null;
  function startPlay() {
    if (!data) return;
    state.playing = true;
    playBtn.textContent = '⏸';
    playBtn.classList.add('playing');
    playBtn.setAttribute('aria-label', '시간별 일시정지');
    playTimer = setInterval(function () {
      var n = state.hour + 1;
      if (n >= data.times.length) n = 0;
      setHour(n);
    }, 620);
  }
  function stopPlay() {
    state.playing = false;
    clearInterval(playTimer); playTimer = null;
    if (playBtn) {
      playBtn.textContent = '▶';
      playBtn.classList.remove('playing');
      playBtn.setAttribute('aria-label', '시간별 재생');
    }
  }
  function togglePlay() { if (state.playing) stopPlay(); else startPlay(); }

  /* =========================================================
   *  Detail sheet
   * ========================================================= */
  function setDetail(d) {
    state.detail = d;
    if (d) {
      sheetEl.classList.add('open');
      sheetEl.setAttribute('aria-hidden', 'false');
      if (pickMarker) {
        pickMarker.setLatLng([d.lat, d.lon]);
        if (!map.hasLayer(pickMarker)) pickMarker.addTo(map);
      }
      renderDetail(true);
    } else {
      sheetEl.classList.remove('open');
      sheetEl.setAttribute('aria-hidden', 'true');
      if (pickMarker && map.hasLayer(pickMarker)) map.removeLayer(pickMarker);
    }
    updateBadges();
  }

  function openSpotDetail(i) {
    if (!data) return;
    var spot = SPOTS[i];
    var pi = GRID_N + i;
    stopPlay();
    setDetail({ name: spot.name, lat: spot.lat, lon: spot.lon, spotIdx: i, loading: false, error: null, fc: data.fc[pi], ma: data.ma ? data.ma.points[pi] : null });
    markActiveBadge(i);
  }

  function openCoordDetail(lat, lon) {
    if (!data) return;
    stopPlay();
    var near = -1, best = 1e9;
    for (var i = 0; i < SPOTS.length; i++) {
      var dd = haversine(lat, lon, SPOTS[i].lat, SPOTS[i].lon);
      if (dd < best) { best = dd; near = i; }
    }
    if (best < 1.6) { openSpotDetail(near); return; }
    markActiveBadge(-1);
    var key = lat.toFixed(4) + ',' + lon.toFixed(4);
    var base = { name: '선택한 위치', lat: lat, lon: lon, spotIdx: -1, loading: true, error: null, fc: null, ma: null };
    setDetail(base);
    var p = pointCache.get(key);
    if (p) { setDetail(Object.assign({}, base, { loading: false, fc: p.fc, ma: p.ma })); return; }
    fetchPoint(lat, lon).then(function (pt) {
      pointCache.set(key, pt);
      if (pointCache.size > 30) { pointCache.delete(pointCache.keys().next().value); }
      if (!state.detail || state.detail.lat !== lat || state.detail.lon !== lon) return;
      setDetail(Object.assign({}, base, { loading: false, fc: pt.fc, ma: pt.ma }));
    }).catch(function (err) {
      console.error('point fetch failed', err);
      if (!state.detail || state.detail.lat !== lat || state.detail.lon !== lon) return;
      setDetail(Object.assign({}, base, { loading: false, error: '이 위치의 예보를 불러오지 못했습니다. 잠시 후 다시 눌러 주세요.' }));
    });
  }

  function alignFc(h) {
    var idx = new Map();
    for (var i = 0; i < h.time.length; i++) idx.set(h.time[i], i);
    var N = data.times.length;
    function al(arr) {
      var o = new Float32Array(N); o.fill(NaN);
      if (!arr) return o;
      for (var t = 0; t < N; t++) {
        var j = idx.get(data.times[t]);
        if (j !== undefined && arr[j] != null) o[t] = +arr[j];
      }
      return o;
    }
    var wc = new Uint8Array(N); wc.fill(255);
    for (var t2 = 0; t2 < N; t2++) {
      var j2 = idx.get(data.times[t2]);
      if (j2 !== undefined && h.weather_code && h.weather_code[j2] != null) wc[t2] = h.weather_code[j2];
    }
    return { ws: al(h.wind_speed_10m), wd: al(h.wind_direction_10m), wg: al(h.wind_gusts_10m), t2: al(h.temperature_2m), pr: al(h.precipitation), pp: al(h.precipitation_probability), wc: wc };
  }
  function alignEnsembleFc(h) {
    var idx = new Map();
    for (var i = 0; i < h.time.length; i++) idx.set(h.time[i], i);
    var N = data.times.length;
    function al(arr) {
      var o = new Float32Array(N); o.fill(NaN);
      if (!arr) return o;
      for (var t = 0; t < N; t++) {
        var j = idx.get(data.times[t]);
        if (j !== undefined && arr[j] != null) o[t] = +arr[j];
      }
      return o;
    }
    return { ws: al(h.wind_speed_10m), wd: al(h.wind_direction_10m), t2: al(h.temperature_2m), pr: al(h.precipitation) };
  }
  function alignMa(h) {
    if (!data.ma) return null;
    var times = data.ma.times, N = times.length;
    var idx = new Map();
    for (var i = 0; i < h.time.length; i++) idx.set(h.time[i], i);
    function al(arr) {
      var o = new Float32Array(N); o.fill(NaN);
      if (!arr) return o;
      for (var t = 0; t < N; t++) {
        var j = idx.get(times[t]);
        if (j !== undefined && arr[j] != null) o[t] = +arr[j];
      }
      return o;
    }
    return { wh: al(h.wave_height), wdir: al(h.wave_direction), wp: al(h.wave_period), sh: al(h.swell_wave_height), sdir: al(h.swell_wave_direction), sp: al(h.swell_wave_period), sst: al(h.sea_surface_temperature) };
  }
  function fetchPoint(lat, lon) {
    var latS = lat.toFixed(4), lonS = lon.toFixed(4);
    var fUrl = 'https://api.open-meteo.com/v1/forecast?latitude=' + latS + '&longitude=' + lonS + '&hourly=' + FC_HOURLY + '&forecast_days=14&timezone=Asia%2FSeoul&wind_speed_unit=ms&elevation=10';
    var mUrl = 'https://marine-api.open-meteo.com/v1/marine?latitude=' + latS + '&longitude=' + lonS + '&hourly=' + MA_HOURLY + '&forecast_days=10&timezone=Asia%2FSeoul';
    var fReq = fetchJson(fUrl, 25000);
    var mReq = fetchJson(mUrl, 25000).catch(function (e) { console.warn('point marine failed', e); return null; });
    var eReq = fetchJson(ensemblePointUrl(lat, lon), 45000).catch(function (e) { console.warn('point ensemble failed', e); return null; });
    return Promise.all([fReq, mReq, eReq]).then(function (res) {
      var f = res[0], m = res[1], e = res[2];
      if (!f || !f.hourly || !f.hourly.time) throw new Error('잘못된 응답');
      var fc = alignFc(f.hourly);
      if (e && e.hourly && e.hourly.time) {
        var ef = alignEnsembleFc(e.hourly);
        for (var i = 0; i < fc.ws.length; i++) {
          if (!(fc.ws[i] === fc.ws[i]) && ef.ws[i] === ef.ws[i]) fc.ws[i] = ef.ws[i];
          if (!(fc.wd[i] === fc.wd[i]) && ef.wd[i] === ef.wd[i]) fc.wd[i] = ef.wd[i];
          if (!(fc.t2[i] === fc.t2[i]) && ef.t2[i] === ef.t2[i]) fc.t2[i] = ef.t2[i];
          if (!(fc.pr[i] === fc.pr[i]) && ef.pr[i] === ef.pr[i]) fc.pr[i] = ef.pr[i];
        }
      }
      return { fc: fc, ma: (m && m.hourly && m.hourly.time) ? alignMa(m.hourly) : null };
    });
  }

  function ncard(label, numNode, unit, sub, arrowDeg) {
    var arrow = (arrowDeg != null && isFinite(arrowDeg)) ? arrowHTML(arrowDeg) : '';
    return '<div class="ncard"><div class="nl">' + label + '</div><div class="nv">' + numNode + (unit ? '<span class="u">' + unit + '</span>' : '') + arrow + '</div><div class="ns">' + sub + '</div></div>';
  }

  function detailFc(d) { return (d.spotIdx >= 0) ? data.fc[d.spotIdx + GRID_N] : d.fc; }
  function detailMa(d) { return (d.spotIdx >= 0) ? (data.ma ? data.ma.points[d.spotIdx + GRID_N] : null) : d.ma; }

  function renderDetail(fresh) {
    var d = state.detail;
    if (!d) return;
    shName.textContent = d.name;
    var coordTxt = Math.abs(d.lat).toFixed(2) + '°N ' + Math.abs(d.lon).toFixed(2) + '°E';
    if (d.loading) shSub.textContent = coordTxt + ' · 불러오는 중…';
    else if (d.spotIdx >= 0) shSub.textContent = coordTxt + ' · 제주 주요 지점';
    else shSub.textContent = coordTxt + ' · 지도에서 선택한 위치';

    var stabs = sheetTabsEl.querySelectorAll('.stab');
    for (var si = 0; si < stabs.length; si++) stabs[si].classList.toggle('active', stabs[si].dataset.tab === state.sheetTab);

    if (d.loading) {
      shNow.innerHTML = '';
      shHint.textContent = '';
      shList.innerHTML = '<div class="sh-loading"><div class="spinner"></div><div>이 위치의 바람·파도 예보를 불러오는 중…</div></div>';
      return;
    }
    if (d.error) {
      shNow.innerHTML = '';
      shHint.textContent = '';
      shList.innerHTML = '<div class="sh-error">' + d.error + '</div>';
      return;
    }

    var hour = state.hour;
    var mi = marineHourIndex();
    var maAll = detailMa(d);
    var ma = (maAll && mi >= 0) ? maAll : null;
    var fc = detailFc(d);
    var ws = fc.ws[hour], wg = fc.wg[hour], wd = fc.wd[hour], t2 = fc.t2[hour], pp = fc.pp[hour], pr = fc.pr[hour], wc = fc.wc[hour];
    var wh = ma ? ma.wh[mi] : NaN, wdir = ma ? ma.wdir[mi] : NaN, wp = ma ? ma.wp[mi] : NaN;
    var sh = ma ? ma.sh[mi] : NaN, sdir = ma ? ma.sdir[mi] : NaN, sp = ma ? ma.sp[mi] : NaN, sst = ma ? ma.sst[mi] : NaN;

    var w = windParts(ws), g = windParts(wg);
    var wmo = wmoInfo(wc);
    var noMa = (maAll && mi < 0) ? '이 시간 파도 예보 없음' : '파도 자료 없음';
    var waveSub = ma ? dirName(wdir) + '에서' : noMa;
    var swellSub = ma ? dirName(sdir) + '에서 · ' + fmtOpt(sp, 0, 's') : noMa;
    shNow.innerHTML =
      ncard('💨 바람', w.n, w.u, dirName(wd) + '풍', wd) +
      ncard('🌪️ 돌풍', g.n, g.u, '최대 순간풍속', null) +
      ncard('🌊 파고', fmtOpt(wh, 1, 'm'), '', waveSub, wdir) +
      ncard('🌊 너울', fmtOpt(sh, 1, 'm'), '', swellSub, sdir) +
      ncard('⏱️ 파주기', fmtOpt(wp, 1, 's'), '', '파도 주기', null) +
      ncard('🌡️ 수온', fmtOpt(sst, 1, '°C'), '', '해수면 온도', null) +
      ncard('🌡️ 기온', fmtOpt(t2, 1, '°C'), '', wmo[0] + ' ' + wmo[1], null) +
      ncard('💧 강수', fmtOpt(pp, 0, '%'), '', fmtOpt(pr, 1, 'mm'), null);

    var scrollTop = shList.scrollTop;
    if (state.sheetTab === 'hourly') {
      var longNow = data.splitHour && hour >= data.splitHour;
      shHint.textContent = longNow ? '중장기 앙상블 · 추세 참고' : '선택 시간부터 24시간';
      var rows = '';
      var end = Math.min(data.times.length - 1, hour + 23);
      for (var i = hour; i <= end; i++) rows += hourlyRowHTML(fc, maAll, i, i === hour);
      shList.innerHTML = rows;
    } else {
      shHint.textContent = Math.round(data.times.length / 24) + '일 · 일별 최대값';
      shList.innerHTML = dailyHTML(fc, maAll);
    }
    if (fresh) shList.scrollTop = 0; else shList.scrollTop = scrollTop;
  }

  function hourlyRowHTML(fc, maAll, idx, isNow) {
    var t = data.times[idx];
    var mi = marineHourIndex(idx);
    var ma = (maAll && mi >= 0) ? maAll : null;
    var w = windParts(fc.ws[idx]), g = windParts(fc.wg[idx]);
    var arrow = arrowHTML(fc.wd[idx]);
    var wh = ma ? ma.wh[mi] : NaN, sh = ma ? ma.sh[mi] : NaN, wp = ma ? ma.wp[mi] : NaN, sst = ma ? ma.sst[mi] : NaN;
    var prob = fc.pp[idx], precip = fc.pr[idx], temp = fc.t2[idx];
    var drop = (prob === prob) ? '💧' + fmtOpt(prob, 0, '%') : '💧' + fmtOpt(precip, 1, 'mm');
    var l2 = ma
      ? '🌊 ' + fmtOpt(wh, 1, 'm') + ' · 너울 ' + fmtOpt(sh, 1, 'm') + ' · ' + fmtOpt(wp, 1, 's') + ' · 수온 ' + fmtOpt(sst, 1, '°') + ' · 🌡 ' + fmtOpt(temp, 1, '°') + ' · ' + drop
      : '🌊 – · 🌡 ' + fmtOpt(temp, 1, '°') + ' · ' + drop;
    return '<div class="hr' + (isNow ? ' now' : '') + '">' +
      '<div class="hr-time"><b>' + fmtHM(t) + '</b><span>' + fmtMD(t) + ' (' + dayOfWeek(t) + ')</span></div>' +
      '<div class="hr-main">' +
      '<div class="l1">💨 <b>' + w.n + '</b><i>' + w.u + '</i> ' + arrow + ' <em>돌풍 ' + g.n + ' ' + g.u + '</em></div>' +
      '<div class="l2">' + l2 + '</div>' +
      '</div></div>';
  }

  function dailyHTML(fc, maAll) {
    var groups = dayGroups.length ? dayGroups : dayGroupsOf();
    var out = '';
    for (var gi = 0; gi < groups.length; gi++) {
      var g = groups[gi];
      var maxW = -Infinity, maxWdir = NaN, maxG = -Infinity, minT = Infinity, maxT = -Infinity, sumP = 0, sumPValid = false, maxP = -Infinity, ppValid = false;
      var wcCount = {};
      for (var i = g.start; i <= g.end; i++) {
        var wv = fc.ws[i]; if (wv === wv && wv > maxW) { maxW = wv; maxWdir = fc.wd[i]; }
        var gv = fc.wg[i]; if (gv === gv && gv > maxG) maxG = gv;
        var tv = fc.t2[i]; if (tv === tv) { if (tv < minT) minT = tv; if (tv > maxT) maxT = tv; }
        var pv = fc.pr[i]; if (pv === pv) { sumP += pv; sumPValid = true; }
        var ppv = fc.pp[i]; if (ppv === ppv) { ppValid = true; if (ppv > maxP) maxP = ppv; }
        var c = fc.wc[i]; if (c !== 255) wcCount[c] = (wcCount[c] || 0) + 1;
      }
      var wc = -1, best = 0;
      for (var kk in wcCount) { if (wcCount[kk] > best) { best = wcCount[kk]; wc = +kk; } }
      var wmo = wc < 0 ? WMO_UNKNOWN : wmoInfo(wc);
      var maxWh = NaN, maxSh = NaN, maxSp = NaN, sumSst = 0, cntSst = 0, hasMa = false;
      if (maAll) {
        for (var j = g.start; j <= g.end; j++) {
          var mi = marineHourIndex(j);
          if (mi < 0) continue;
          var a = maAll.wh[mi]; if (a === a) { hasMa = true; if (!(a <= maxWh)) maxWh = a; }
          var b = maAll.sh[mi]; if (b === b && !(b <= maxSh)) maxSh = b;
          var p2 = maAll.wp[mi]; if (p2 === p2 && !(p2 <= maxSp)) maxSp = p2;
          var st = maAll.sst[mi]; if (st === st) { sumSst += st; cntSst++; }
        }
      }
      var wmax = isFinite(maxW) ? windParts(maxW) : { n: '–', u: '' };
      var gmax = isFinite(maxG) ? windParts(maxG) : { n: '–', u: '' };
      var badgeTag = gi === 0 ? '<span class="dr-today">오늘</span>' : gi === 1 ? '<span class="dr-today">내일</span>' : ((data.splitHour && g.start >= data.splitHour) ? '<span class="dr-long">중장기 앙상블</span>' : '');
      out += '<div class="dr">' +
        '<div class="dr-head"><b>' + fmtMDD(g.key) + '</b><span class="wmo">' + wmo[0] + '</span><span class="dr-sum">' + wmo[1] + '</span>' + badgeTag + '</div>' +
        '<div class="dr-grid">' +
        '<span>💨 최대 <b>' + wmax.n + ' ' + wmax.u + '</b>' + (isFinite(maxWdir) ? ' <span class="dim">' + dirName(maxWdir) + '풍</span>' : '') + '</span>' +
        '<span>돌풍 <b>' + (isFinite(maxG) ? gmax.n + ' ' + gmax.u : '–') + '</b></span>' +
        (hasMa ? '<span>🌊 파고 <b>' + maxWh.toFixed(1) + 'm</b></span><span>너울 <b>' + maxSh.toFixed(1) + 'm</b></span><span>주기 <b>' + maxSp.toFixed(0) + 's</b></span><span>수온 <b>' + (cntSst ? (sumSst / cntSst).toFixed(1) : '–') + '°</b></span>' : '') +
        '<span>🌡 <b>' + (isFinite(minT) ? minT.toFixed(0) + '~' + maxT.toFixed(0) + '°' : '–') + '</b></span>' +
        '<span>💧 <b>' + (ppValid ? Math.round(maxP) + '%' : '–') + '</b>' + (sumPValid ? ' · ' + sumP.toFixed(1) + 'mm' : '') + '</span>' +
        '</div></div>';
    }
    return out;
  }

  function updateLayoutVars() {
    var root = document.documentElement;
    var dockH = dockEl.offsetHeight;
    var topH = layerWrap.getBoundingClientRect().bottom;
    root.style.setProperty('--dock-h', Math.round(dockH) + 'px');
    root.style.setProperty('--top-h', Math.round(topH + 8) + 'px');
  }

  /* =========================================================
   *  UI binding
   * ========================================================= */
  function bindUI() {
    layerRow.addEventListener('click', function (e) {
      var b = e.target.closest('.chip');
      if (!b) return;
      setLayer(b.dataset.layer);
    });
    subRow.addEventListener('click', function (e) {
      var b = e.target.closest('.subchip');
      if (!b) return;
      setVar(b.dataset.var);
    });
    unitToggle.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-u]');
      if (!b) return;
      setUnits(b.dataset.u);
    });
    playBtn.addEventListener('click', togglePlay);
    hourSlider.addEventListener('input', function () {
      stopPlay();
      setHour(+hourSlider.value);
    });
    dayPills.addEventListener('click', function (e) {
      var b = e.target.closest('.pill');
      if (!b) return;
      stopPlay();
      var g = dayGroups[+b.dataset.gi];
      if (!g) return;
      var hod = state.hour % 24;
      setHour(Math.min(g.end, g.start + hod));
    });
    refreshBtn.addEventListener('click', function () {
      if (!data) { loadAll(false); return; }
      stopPlay();
      loadAll(true);
    });
    retryBtn.addEventListener('click', function () { loadAll(false); });

    shClose.addEventListener('click', function () { stopPlay(); setDetail(null); markActiveBadge(-1); });
    sheetTabsEl.addEventListener('click', function (e) {
      var b = e.target.closest('.stab');
      if (!b) return;
      state.sheetTab = b.dataset.tab;
      renderDetail(true);
    });

    var resizeT = null;
    window.addEventListener('resize', function () {
      clearTimeout(resizeT);
      resizeT = setTimeout(function () {
        updateLayoutVars();
        resizeCanvases();
        scheduleBadgeLayout();
      }, 120);
    });
    window.addEventListener('orientationchange', function () {
      setTimeout(function () { updateLayoutVars(); resizeCanvases(); scheduleBadgeLayout(); }, 350);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { stopPlay(); setDetail(null); markActiveBadge(-1); }
      else if (e.key === ' ' && !e.target.closest('input,button')) { e.preventDefault(); togglePlay(); }
      else if (e.key === 'ArrowRight' && e.target !== hourSlider) { stopPlay(); setHour(state.hour + 1); }
      else if (e.key === 'ArrowLeft' && e.target !== hourSlider) { stopPlay(); setHour(state.hour - 1); }
    });
  }

  /* =========================================================
   *  Boot
   * ========================================================= */
  function boot() {
    loaderEl = $('loader'); loaderText = $('loaderText'); retryBtn = $('retryBtn');
    sheetEl = $('sheet'); shName = $('shName'); shSub = $('shSub'); shNow = $('shNow'); shList = $('shList'); shHint = $('shHint'); shClose = $('shClose');
    sheetTabsEl = sheetEl.querySelector('.sheet-tabs');
    timeMain = $('timeMain'); timeSub = $('timeSub'); dockNow = $('dockNow');
    hourSlider = $('hourSlider'); dayPills = $('dayPills'); playBtn = $('playBtn');
    legendTitle = $('legendTitle'); legendNote = $('legendNote'); legendBar = $('legendBar'); legendTicks = $('legendTicks');
    layerRow = $('layerRow'); subRow = $('subRow'); unitToggle = $('unitToggle');
    refreshBtn = $('refreshBtn'); toastEl = $('toast'); brandSub = $('brandSub'); longBadge = $('longBadge');
    dockEl = $('dock'); layerWrap = $('layerWrap'); topbarEl = $('topbar');

    initMap();
    bindUI();
    updateLayoutVars();
    loadAll(false);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();

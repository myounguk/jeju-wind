/* Dive Weather — 다이빙 바다·기상예보 지도 (jeju-wind)
 * 100% free, API-key-free live data:
 *   - Open-Meteo Forecast API (14일 1시간 간격, 지면/850hPa/500hPa 바람·기온·구름·강수·기압)
 *   - Open-Meteo Ensemble API (gfs_seamless control, 15~30일 720시간 스티치, IndexedDB 캐시)
 *   - Open-Meteo Marine API (파도·너울·파주기·수온, 최대 10일)
 *   - Open-Meteo Air Quality API (PM10·PM2.5, 5일)
 *   - Open-Meteo Geocoding API (위치 검색)
 *   - RainViewer 공개 레이더 타일 (최근 2시간, LIVE)
 * Leaflet dark map + Windy-style wind particles + heatmap + isobars + dynamic 5×4 viewport grid
 */
(function () {
  'use strict';

  /* =========================================================
   *  Config
   * ========================================================= */
  var KT = 1.943844;
  var FC_HOURLY = 'wind_speed_10m,wind_direction_10m,wind_gusts_10m,temperature_2m,precipitation,precipitation_probability,weather_code,cloud_cover,pressure_msl,wind_speed_850hPa,wind_direction_850hPa,wind_speed_500hPa,wind_direction_500hPa';
  var MA_HOURLY = 'wave_height,wave_direction,wave_period,swell_wave_height,swell_wave_direction,swell_wave_period,sea_surface_temperature,sea_level_height_msl';
  var FC_DAILY = 'sunrise,sunset';
  var AQ_HOURLY = 'pm10,pm2_5';
  var FC_KEYS = ['ws', 'wd', 'wg', 't2', 'pr', 'pp', 'cc', 'msl', 'ws850', 'wd850', 'ws500', 'wd500'];
  var GRID_ROWS = 4, GRID_COLS = 5; // dynamic viewport grid: 4×5 = 20 points
  var VIEW_DEBOUNCE_MS = 320;        /* moveend/zoomend 뒤 새 뷰포트 격자를 받기까지의 디바운스 (기존 900ms) */
  var HEAT_FEATHER = 0.12;           /* 히트맵 가장자리 페더링: 격자 폭의 12% 여백 동안 alpha 1→0 */
  var HEAT_FEATHER_VIEW_MIN = 0.06;  /* 화면이 격자보다 훨씬 넓을 때(축소 직후) 최소 페더링 = 화면 폭의 6% */
  var WIDE_TTL = 15 * 60 * 1000;     /* 동아시아 배경 저해상도 격자 캐시 15분 */
  var WIDE_BOUNDS = { south: 24.0, north: 44.0, west: 116.0, east: 142.0 }; /* 한반도·일본·중국 동부·대만·오키나와 5×4 = 20점 */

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

  /* Palettes: stops are [fraction of domain, [r,g,b,a]] */
  /* 🍃 Windy-style ramp (m/s): 0~3 보라/파랑(잔잔) → 4~9 청록/초록(보통) → 10~14 연두/노랑 → 15~20 주황/빨강(강풍) → 23+ 자홍/보라 */
  var WINDY_WIND_RAMP = [
    [0, [92, 88, 196, 0.60]], [3, [64, 110, 214, 0.66]], [4, [42, 158, 208, 0.68]], [6, [34, 190, 160, 0.70]],
    [8, [48, 190, 104, 0.72]], [9, [86, 200, 72, 0.73]], [11, [150, 214, 54, 0.74]], [14, [226, 222, 40, 0.76]],
    [17, [255, 170, 26, 0.78]], [20, [248, 92, 20, 0.80]], [23, [226, 38, 44, 0.82]], [26, [198, 38, 130, 0.84]],
    [30, [146, 58, 200, 0.86]], [36, [118, 76, 218, 0.88]]
  ];
  function windyStops(domainMax) {
    return WINDY_WIND_RAMP.map(function (s) { return [s[0] / domainMax, s[1].slice()]; });
  }
  /* 🌊 Windy-style wave ramp (m): 0~0.4 잔잔한 보라/파랑 → 0.8~1.6 청록/초록 → 2~2.4 연두/노랑 → 2.9~3.4 주황/빨강 → 4+ 자홍 */
  var WINDY_WAVE_RAMP = [
    [0, [92, 100, 200, 0.50]], [0.4, [56, 120, 216, 0.62]], [0.8, [36, 166, 206, 0.68]], [1.2, [36, 190, 150, 0.70]],
    [1.6, [60, 196, 96, 0.72]], [2.0, [140, 212, 56, 0.74]], [2.4, [232, 218, 40, 0.76]], [2.9, [255, 164, 26, 0.78]],
    [3.4, [244, 84, 22, 0.80]], [4.0, [224, 34, 52, 0.82]], [4.6, [190, 40, 120, 0.84]], [5.0, [140, 58, 190, 0.86]], [5.6, [118, 76, 218, 0.88]]
  ];
  function waveStops(domainMax) {
    return WINDY_WAVE_RAMP.map(function (s) { return [s[0] / domainMax, s[1].slice()]; });
  }
  var PALETTES = {
    wind: windyStops(30),
    gust: windyStops(40),
    wave: waveStops(5),
    period: [[0, [92, 88, 196, 0.55]], [0.25, [36, 150, 214, 0.68]], [0.50, [40, 190, 140, 0.72]], [0.75, [238, 218, 44, 0.78]], [1.0, [245, 90, 30, 0.82]]],
    temp: [[0, [70, 0, 160, 0.42]], [0.135, [45, 90, 220, 0.42]], [0.27, [0, 175, 235, 0.42]], [0.405, [0, 205, 150, 0.42]], [0.54, [150, 225, 60, 0.42]], [0.676, [255, 215, 0, 0.45]], [0.81, [255, 140, 0, 0.50]], [0.946, [240, 50, 30, 0.54]], [1.0, [150, 0, 60, 0.58]]],
    sst: [[0, [50, 40, 160, 0.42]], [0.18, [30, 110, 220, 0.42]], [0.36, [0, 190, 225, 0.42]], [0.55, [90, 225, 130, 0.45]], [0.73, [255, 205, 0, 0.48]], [0.91, [255, 90, 30, 0.52]], [1.09, [200, 0, 60, 0.56]]],
    cloud: [[0, [190, 205, 225, 0.0]], [0.25, [195, 212, 235, 0.14]], [0.5, [215, 228, 242, 0.30]], [0.75, [238, 245, 252, 0.44]], [1.0, [255, 255, 255, 0.58]]],
    prob: [[0, [40, 60, 120, 0.0]], [0.20, [60, 120, 220, 0.16]], [0.45, [0, 170, 235, 0.36]], [0.65, [80, 110, 240, 0.50]], [0.85, [170, 70, 230, 0.60]], [1.0, [240, 70, 160, 0.68]]],
    precip: [[0, [40, 60, 120, 0.0]], [0.005, [90, 160, 240, 0.22]], [0.05, [30, 120, 240, 0.42]], [0.20, [40, 70, 220, 0.54]], [0.50, [110, 40, 220, 0.62]], [0.80, [220, 40, 190, 0.70]], [1.0, [255, 60, 90, 0.76]]],
    acc: [[0, [40, 60, 120, 0.0]], [0.02, [90, 160, 240, 0.22]], [0.08, [30, 120, 240, 0.42]], [0.20, [40, 70, 220, 0.56]], [0.40, [110, 40, 220, 0.64]], [0.70, [220, 40, 190, 0.72]], [1.0, [255, 60, 90, 0.78]]],
    aq: [[0, [0, 180, 120, 0.10]], [0.20, [0, 200, 120, 0.30]], [0.40, [255, 215, 0, 0.44]], [0.55, [255, 140, 0, 0.52]], [0.73, [240, 40, 40, 0.60]], [0.87, [160, 0, 160, 0.66]], [1.0, [120, 0, 60, 0.72]]],
    aq10: [[0, [0, 180, 120, 0.08]], [0.20, [0, 200, 120, 0.26]], [0.40, [255, 215, 0, 0.42]], [0.55, [255, 140, 0, 0.50]], [0.73, [240, 40, 40, 0.58]], [0.87, [160, 0, 160, 0.64]], [1.0, [120, 0, 60, 0.70]]]
  };

  var VARS = {
    wind_speed: { layer: 'wind', label: '풍속', chip: '풍속', src: 'fc', key: 'ws', dirKey: 'wd', palette: 'wind', domain: [0, 30], wind: true, ticksMs: [0, 5, 10, 15, 20, 25, 30], ticksKt: [0, 10, 20, 30, 40, 50] },
    wind_gust: { layer: 'wind', label: '돌풍', chip: '돌풍', src: 'fc', key: 'wg', dirKey: 'wd', palette: 'gust', domain: [0, 40], wind: true, ticksMs: [0, 8, 16, 24, 32, 40], ticksKt: [0, 15, 30, 45, 60, 75] },
    wave_height: { layer: 'wave', label: '파고', chip: '파고', src: 'ma', key: 'wh', dirKey: 'wdir', palette: 'wave', domain: [0, 5], unit: 'm', ticks: [0, 1, 2, 3, 4, 5] },
    swell_height: { layer: 'wave', label: '너울', chip: '너울', src: 'ma', key: 'sh', dirKey: 'sdir', palette: 'wave', domain: [0, 5], unit: 'm', ticks: [0, 1, 2, 3, 4, 5] },
    wave_period: { layer: 'wave', label: '파주기', chip: '파주기', src: 'ma', key: 'wp', palette: 'period', domain: [2, 14], unit: 's', ticks: [2, 4, 6, 8, 10, 12, 14] },
    sst: { layer: 'wave', label: '수온', chip: '수온', src: 'ma', key: 'sst', palette: 'sst', domain: [8, 30], unit: '°C', ticks: [8, 12, 16, 20, 24, 28] },
    temp: { layer: 'temp', label: '기온', chip: '기온', src: 'fc', key: 't2', palette: 'temp', domain: [-5, 32], unit: '°C', ticks: [-5, 0, 5, 10, 15, 20, 25, 30] },
    cloud: { layer: 'temp', label: '구름량', chip: '구름량', src: 'fc', key: 'cc', palette: 'cloud', domain: [0, 100], unit: '%', ticks: [0, 20, 40, 60, 80, 100] },
    precip_prob: { layer: 'temp', label: '강수확률', chip: '강수확률', src: 'fc', key: 'pp', palette: 'prob', domain: [0, 100], unit: '%', ticks: [0, 20, 40, 60, 80, 100] },
    precip: { layer: 'temp', label: '강수량', chip: '강수량', src: 'fc', key: 'pr', palette: 'precip', domain: [0, 20], unit: 'mm', ticks: [0, 1, 4, 10, 20] },
    precip_acc: { layer: 'temp', label: '24h 누적강수', chip: '24h 누적강수', src: 'fc', key: 'pr', palette: 'acc', domain: [0, 50], unit: 'mm', ticks: [0, 5, 10, 20, 30, 50] },
    pm25: { layer: 'aq', label: '초미세먼지 PM2.5', chip: 'PM2.5', src: 'aq', key: 'pm25', palette: 'aq', domain: [0, 75], unit: 'µg/m³', ticks: [0, 15, 30, 55, 75] },
    pm10: { layer: 'aq', label: '미세먼지 PM10', chip: 'PM10', src: 'aq', key: 'pm10', palette: 'aq10', domain: [0, 150], unit: 'µg/m³', ticks: [0, 30, 60, 90, 120, 150] }
  };
  var LAYER_DEFAULT = { wind: 'wind_speed', wave: 'wave_height', temp: 'temp', aq: 'pm25' };
  var LAYER_SUBS = { wind: ['wind_speed', 'wind_gust'], wave: ['wave_height', 'swell_height', 'wave_period', 'sst'], temp: ['temp', 'cloud', 'precip_prob', 'precip', 'precip_acc'], aq: ['pm25', 'pm10'] };
  var ALT_INFO = {
    '10m': { label: '지면 10m', ws: 'ws', wd: 'wd' },
    '850hPa': { label: '1.5km 850hPa', ws: 'ws850', wd: 'wd850' },
    '500hPa': { label: '5.5km 500hPa', ws: 'ws500', wd: 'wd500' }
  };

  /* Named places: 12 Jeju diving spots + major Korean / East Asian cities */
  var JEJU_SPOTS = window.JEJU_GEO.spots;
  /* 🗺️ 서귀포 세부 다이빙 포인트 38곳 (좌표·수심·난이도·입수방식: mapdata.js) */
  var DIVE_POINTS = window.JEJU_GEO.divePoints || [];
  var DIVE_POINT_MAP = {};
  for (var dpi0 = 0; dpi0 < DIVE_POINTS.length; dpi0++) DIVE_POINT_MAP[DIVE_POINTS[dpi0].id] = DIVE_POINTS[dpi0];
  var DIVE_POINT_ZOOM = 12.5;        /* 제주(서귀포·성산) 세부 포인트: 이 줌 이상에서 이름표 표시 */
  var DIVE_POINT_ZOOM_BOHOL = 10.25; /* 🇵🇭 보홀 14곳은 넓은 권역이라 더 멀리서도 이름표 표시 */
  var DIVE_POINT_MIN_ZOOM = 9;   /* zoom < 9: 대륙·아시아 뷰에서는 세부 포인트를 숨긴다 */
  var DIVE_ZONES = ['all', '범섬', '문섬', '섶섬', '연안', '성산'];
  var BOHOL_DIVE_ZONES = ['all', '팡라오 로컬', '발리카삭', '파밀라칸', '팡라오 북부'];
  /* 🇵🇭 보홀 (팡라오·발리카삭·파밀라칸) — 세부 다이빙 포인트 14곳 */
  var BOHOL_CENTER = [9.555, 123.80];
  var BOHOL_FIT_BOUNDS = [[9.488, 123.679], [9.623, 123.935]];
  function ptRegion(p) { return (p && p.region === 'bohol') ? 'bohol' : 'jeju'; }
  function regionDivePoints(reg) {
    var out = [];
    for (var rdi = 0; rdi < DIVE_POINTS.length; rdi++) if (ptRegion(DIVE_POINTS[rdi]) === reg) out.push(DIVE_POINTS[rdi]);
    return out;
  }
  var JEJU_DIVE_POINTS = regionDivePoints('jeju');
  var BOHOL_DIVE_POINTS = regionDivePoints('bohol');
  function diveZonesFor(reg) { return reg === 'bohol' ? BOHOL_DIVE_ZONES : DIVE_ZONES; }
  function isBoholCoord(lat, lon) { return lat >= 8.8 && lat <= 10.3 && lon >= 122.6 && lon <= 125.0; }
  function isBoholView() {
    if (!map) return false;
    var c = map.getCenter();
    return isBoholCoord(c.lat, c.lng);
  }
  function viewRegion() {
    if (!map) return 'jeju';
    if (isBoholView()) return 'bohol';
    if (isJejuView()) return 'jeju';
    return 'kr';
  }
  var THEME_KEY = 'jejuWind.theme.v1';
  var BASE_URL_DARK = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}';
  var BASE_URL_LIGHT = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}';
  var EXTRA_PLACES = [
    { id: 'seoul', name: '서울', lat: 37.5665, lon: 126.9780, prio: 13 },
    { id: 'busan', name: '부산', lat: 35.1796, lon: 129.0756, prio: 14 },
    { id: 'tokyo', name: '도쿄', lat: 35.6762, lon: 139.6503, prio: 15 },
    { id: 'osaka', name: '오사카', lat: 34.6937, lon: 135.5023, prio: 16 },
    { id: 'shanghai', name: '상하이', lat: 31.2304, lon: 121.4737, prio: 17 },
    { id: 'taipei', name: '타이베이', lat: 25.0330, lon: 121.5654, prio: 18 },
    { id: 'okinawa', name: '오키나와', lat: 26.2124, lon: 127.6809, prio: 19 },
    { id: 'incheon', name: '인천', lat: 37.4563, lon: 126.7052, prio: 20 },
    { id: 'daegu', name: '대구', lat: 35.8714, lon: 128.6014, prio: 21 },
    { id: 'gwangju', name: '광주', lat: 35.1595, lon: 126.8526, prio: 22 },
    { id: 'gangneung', name: '강릉', lat: 37.7519, lon: 128.8761, prio: 23 },
    { id: 'daejeon', name: '대전', lat: 36.3504, lon: 127.3848, prio: 24 },
    { id: 'yeosu', name: '여수', lat: 34.7604, lon: 127.6622, prio: 25 },
    { id: 'ulleung', name: '울릉도', lat: 37.4844, lon: 130.9054, prio: 26 },
    { id: 'pohang', name: '포항', lat: 36.0190, lon: 129.3435, prio: 27 },
    { id: 'ulsan', name: '울산', lat: 35.5384, lon: 129.3114, prio: 28 },
    { id: 'suwon', name: '수원', lat: 37.2636, lon: 127.0286, prio: 29 },
    { id: 'jeonju', name: '전주', lat: 35.8242, lon: 127.1480, prio: 30 },
    { id: 'cheongju', name: '청주', lat: 36.6424, lon: 127.4890, prio: 31 },
    { id: 'changwon', name: '창원', lat: 35.2280, lon: 128.6811, prio: 32 },
    { id: 'mokpo', name: '목포', lat: 34.8118, lon: 126.3922, prio: 33 }
  ];
  var CATALOG = JEJU_SPOTS.map(function (s) { return { id: s.id, name: s.name, lat: s.lat, lon: s.lon, prio: s.prio, kind: 'jeju' }; })
    .concat(EXTRA_PLACES.map(function (c) { return { id: c.id, name: c.name, lat: c.lat, lon: c.lon, prio: c.prio, kind: 'city' }; }));

  /* Korean → Latin aliases so Open-Meteo geocoding finds major cities when typed in Hangul */
  var GEO_ALIASES = {
    '서울': 'Seoul', '부산': 'Busan', '제주': 'Jeju', '제주도': 'Jeju', '서귀포': 'Seogwipo', '인천': 'Incheon', '대구': 'Daegu', '대전': 'Daejeon',
    '광주': 'Gwangju', '울산': 'Ulsan', '수원': 'Suwon', '춘천': 'Chuncheon', '강릉': 'Gangneung', '속초': 'Sokcho', '양양': 'Yangyang', '여수': 'Yeosu',
    '목포': 'Mokpo', '포항': 'Pohang', '경주': 'Gyeongju', '울릉도': 'Ulleung', '독도': 'Dokdo', '안동': 'Andong', '전주': 'Jeonju', '청주': 'Cheongju',
    '천안': 'Cheonan', '창원': 'Changwon', '김해': 'Gimhae', '거제': 'Geoje', '통영': 'Tongyeong', '순천': 'Suncheon', '완도': 'Wando', '진도': 'Jindo',
    '성산': 'Seongsan', '중문': 'Jungmun', '협재': 'Hyeopjae', '한림': 'Hallim', '애월': 'Aewol', '조천': 'Jocheon', '구좌': 'Gujwa', '표선': 'Pyoseon',
    '남원': 'Namwon', '대정': 'Daejeong', '한경': 'Hangyeong', '추자도': 'Chuja', '가파도': 'Gapa', '마라도': 'Marado', '우도': 'Udo',
    '도쿄': 'Tokyo', '오사카': 'Osaka', '오키나와': 'Okinawa', '교토': 'Kyoto', '후쿠오카': 'Fukuoka', '삿포로': 'Sapporo', '나고야': 'Nagoya', '히로시마': 'Hiroshima',
    '나하': 'Naha', '상하이': 'Shanghai', '베이징': 'Beijing', '타이베이': 'Taipei', '홍콩': 'Hong Kong', '싱가포르': 'Singapore', '하노이': 'Hanoi', '방콕': 'Bangkok',
    '마닐라': 'Manila', '세부': 'Cebu', '괌': 'Guam', '사이판': 'Saipan', '시드니': 'Sydney', '뉴욕': 'New York', '로스앤젤레스': 'Los Angeles', '파리': 'Paris',
    '런던': 'London', '하와이': 'Honolulu', '호놀룰루': 'Honolulu', '블라디보스토크': 'Vladivostok'
  };

  var FAV_KEY = 'jejuwind.favs';
  var RADAR_GRADIENT = 'linear-gradient(90deg, rgba(120,210,255,.18) 0%, #63c7ff 8%, #38d5ff 16%, #37e07a 34%, #ffe14a 52%, #ff9a3d 68%, #ff3b3b 82%, #e03bd6 92%, #8a2be2 100%)';

  /* =========================================================
   *  State & DOM
   * ========================================================= */
  var state = {
    hour: 0, wantHour: null, varKey: 'wind_speed', units: 'ms', playing: false,
    alt: '10m', radarOn: false, particlesOn: true, isobarsOn: false,
    divePtsOn: false, diveZone: 'all', theme: 'light', legendNote: '', viewRegion: 'jeju',
    detail: null, sheetTab: 'hourly', detailTab: 'dive', _detailKey: null,
    radar: { frames: [], idx: 0, live: true, loaded: false, loading: false, host: '', latestPast: 0, playing: false }
  };

  function $(id) { return document.getElementById(id); }
  var loaderEl, loaderText, retryBtn, sheetEl, shName, shSub, shNow, shList, shRows, shHint, shClose, shFav;
  var shDive, shDiveKey, shDiveInfo, shTide, diveSec, diveList, diveSecNote, shMeta;
  var shDtabs, shState, shPanelDive, shPanelTide, shPanelForecast;
  var divePtsBtn, divePtsSec, divePtsList, divePtsNote, diveZoneChips;
  var khoaStatus, khoaKeyInput, khoaSaveBtn, khoaClearBtn;
  var timeMain, timeSub, dockNow, hourSlider, dayPills, playBtn, legendTitle, legendNote, legendBar, legendTicks;
  var layerRow, subRow, unitToggle, refreshBtn, toastEl, brandSub, dockEl, layerWrap, topbarEl, sheetTabsEl, longBadge;
  var radarBar, radarLiveBtn, radarInfo;
  var drawer, drawerBackdrop, drawerClose, drawerRadar, dUnitSeg, altSeg, swParticles, swIsobars;
  var searchModal, searchInput, searchClose, searchResults, searchStatus, favList, searchBtn, menuBtn;
  var themeSeg, btnTheme, brandTitle, regionSeg;
  var radarLayer = null;
  var baseLayer = null, osmLayer = null, lineLayer = null, detailMode = false;
  var coastLayers = [];

  var data = null;
  var map = null;
  var heatCanvas, particleCanvas, isobarCanvas, heatCtx = null, particleCtx = null, isobarCtx = null;
  var pickMarker = null;
  var badges = [];
  var diveMarkers = [];
  var diveLayoutQueued = false;
  var lastDiveLayout = { total: 0, visible: 0, labels: 0, hiddenLabels: [], hiddenPoints: [], overlaps: 0, zoom: 0 };
  var dayGroups = [];
  var fieldCache = new Map();
  var uvCache = new Map();
  var pointCache = new Map();
  var viewCache = new Map(); // sig → { stamp, fc, ma, aq } (viewport grid responses, TTL 15분)
  var VIEW_CACHE_TTL = 15 * 60 * 1000;
  var wideData = null, wideStamp = 0, wideLoading = false, wideAbort = null, widePromise = null, wideArmed = false;
  var wideFieldCache = new Map();
  var provSig = '';
  var viewAbort = null, ensAbort = null, pointAbort = null, pointSeq = 0;
  var isMapMoving = false;
  var viewTimer = null, viewSeq = 0, ensTimer = null, viewReadySeq = 0;
  var radarTimer = null, playTimer = null;
  var searchTimer = null, searchSeq = 0;

  /* =========================================================
   *  Small helpers
   * ========================================================= */
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function clampf(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function round4(x) { return Math.round(x * 1e4) / 1e4; }
  function escHtml(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  function parseParts(s) { return { y: +s.slice(0, 4), mo: +s.slice(5, 7), d: +s.slice(8, 10), h: +s.slice(11, 13) }; }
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
  function kstStamp(unixSec) {
    var s = new Date(unixSec * 1000).toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' });
    return s.slice(0, 10) + 'T' + s.slice(11, 16);
  }
  function kstNowString() {
    var s = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' });
    var d = s.slice(0, 10), hm = s.slice(11, 16);
    var h = +hm.slice(0, 2), m = +hm.slice(3, 5);
    if (m >= 50) { h += 1; if (h >= 24) h = 0; }
    return d + 'T' + pad2(h) + ':00';
  }
  function findNowHourIn(times) {
    var s = kstNowString();
    var idx = times.indexOf(s);
    if (idx >= 0) return idx;
    for (var i = 0; i < times.length; i++) if (times[i] >= s) return i;
    return 0;
  }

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

  function windParts(ms) {
    var kt = state.units === 'kt';
    if (ms == null || isNaN(ms)) return { n: '–', u: '' };
    if (kt) {
      var k = ms * KT;
      return { n: k >= 10 ? k.toFixed(0) : k.toFixed(1), u: 'kt' };
    }
    return { n: ms.toFixed(1), u: 'm/s' };
  }

  /* =========================================================
   *  🏝️ 육지 vs 바다 판별
   *  - 세부 다이빙 포인트(38곳)는 항상 바다
   *  - 제주 본섬 안쪽(제주시·서귀포·한라산 등 육지)은 육지 (우도·마라도 같은 섬은 바다)
   *  - 그 밖의 좌표는 Open-Meteo Marine API 해양 값(파고·너울·수온·해수면)이
   *    모두 null이면 육지로 본다
   * ========================================================= */
  var JEJU_LAND_RING = (window.JEJU_GEO && window.JEJU_GEO.island && window.JEJU_GEO.island[0]) || null;
  function pointInRing(lat, lon, ring) {
    var inside = false;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      var la1 = ring[i][0], lo1 = ring[i][1], la2 = ring[j][0], lo2 = ring[j][1];
      if (((la1 > lat) !== (la2 > lat)) && (lon < (lo2 - lo1) * (lat - la1) / (la2 - la1) + lo1)) inside = !inside;
    }
    return inside;
  }
  function isJejuLand(lat, lon) {
    return !!(JEJU_LAND_RING && lat === lat && lon === lon && pointInRing(lat, lon, JEJU_LAND_RING));
  }
  /* 해양 데이터 배열(파고·너울·수온·해수면)이 모두 null(NaN)이면 육지로 판단 */
  function maCoreAllNull(ma) {
    if (!ma) return false;
    var keys = ['wh', 'sh', 'sst', 'sl'], seen = false;
    for (var k = 0; k < keys.length; k++) {
      var arr = ma[keys[k]];
      if (!arr || !arr.length) continue;
      seen = true;
      for (var i = 0; i < arr.length; i++) { var v = arr[i]; if (v === v) return false; }
    }
    return seen;
  }
  /* Open-Meteo Marine 원본 hourly: wave_height·swell_wave_height·sea_surface_temperature·sea_level_height_msl 모두 null인지 */
  function hourlyMarineAllNull(h) {
    if (!h) return false;
    var keys = ['wave_height', 'swell_wave_height', 'sea_surface_temperature', 'sea_level_height_msl'], seen = false;
    for (var k = 0; k < keys.length; k++) {
      var arr = h[keys[k]];
      if (!arr || !arr.length) continue;
      seen = true;
      for (var i = 0; i < arr.length; i++) { if (arr[i] != null) return false; }
    }
    return seen;
  }
  /* 섬·해양 지점인지: 주요 도시(내륙)는 제외, 제주 본섬 육지는 제외, 해양 값이 모두 null이면 육지 */
  function isSeaSpotPlace(place, maPoint) {
    if (!place) return false;
    if (place.kind === 'city') return false;
    if (isJejuLand(place.lat, place.lon)) return false;
    if (maPoint && maCoreAllNull(maPoint)) return false;
    return true;
  }
  /* 현재 상세 위치가 육지인지 (세부 다이빙 포인트는 언제나 바다) */
  function detailIsLand(d) {
    if (!d) return false;
    if (d.divePoint) return false;
    if (isJejuLand(d.lat, d.lon)) return true;
    if (d.placeId) {
      var kind = null;
      for (var i = 0; data && data.places && i < data.places.length; i++) {
        var pp = data.places[i].place;
        if (pp.id === d.placeId) { kind = pp.kind; break; }
      }
      if (kind === 'city') return true;
      var ma = detailMa(d);
      if (ma && maCoreAllNull(ma)) return true;
      return false;
    }
    if (d.seaFlag === true) return false;
    if (d.seaFlag === false) return true;
    return false;
  }
  function fmtVar(varKey, raw) {
    if (raw == null || isNaN(raw)) return { n: '–', u: '' };
    switch (varKey) {
      case 'wind_speed': case 'wind_gust': return windParts(raw);
      case 'wave_height': case 'swell_height': return { n: raw.toFixed(1), u: 'm' };
      case 'wave_period': return { n: raw.toFixed(1), u: 's' };
      case 'sst': return { n: raw.toFixed(1), u: '°C' };
      case 'temp': return { n: raw.toFixed(1), u: '°C' };
      case 'cloud': return { n: Math.round(raw) + '', u: '%' };
      case 'precip_prob': return { n: Math.round(raw) + '', u: '%' };
      case 'precip': return { n: raw < 0.05 ? '0' : raw < 1 ? raw.toFixed(1) : raw.toFixed(0), u: 'mm' };
      case 'precip_acc': return { n: raw < 0.05 ? '0' : raw < 10 ? raw.toFixed(1) : raw.toFixed(0), u: 'mm' };
      case 'pm25': case 'pm10': return { n: Math.round(raw) + '', u: 'µg' };
    }
    return { n: '–', u: '' };
  }
  function fmtOpt(v, dec, unit) { return (v == null || isNaN(v)) ? '–' : v.toFixed(dec) + unit; }

  /* =========================================================
   *  🤿 스쿠버 다이빙 적합도 (Dive Index)
   *  현재 선택 시각의 풍속·돌풍·파고·너울로 초보 다이버 입수 적합도를 판정.
   *  파도/너울 데이터가 없는 11~30일 장기 구간은 바람(풍속·돌풍) 기준으로 판정.
   * ========================================================= */
  var DIVE_TH = {
    good: { wave: 0.8, swell: 0.6, wind: 6, gust: 9 },
    mid: { wave: 1.3, swell: 1.0, wind: 9, gust: 13 }
  };
  var DIVE_LV = {
    good: { emoji: '🟢', name: '좋음', tag: '입수 무난', msg: '잔잔해서 초보 다이버도 입수하기 좋은 날이에요' },
    mid: { emoji: '🟡', name: '보통', tag: '포인트·컨디션 확인', msg: '약간 출렁임이 있어요 · 바람 막는 포인트와 강사 안내를 확인하세요' },
    bad: { emoji: '🔴', name: '주의', tag: '입수 비추천', msg: '파도나 바람이 강해요 · 초보 다이버 입수는 피하는 편이 안전해요' }
  };
  var DIVE_SAFETY = '※ 예보 기반 참고용이며, 실제 입수 가능 여부는 당일 현지 다이빙샵·강사 판단을 우선해 주세요.';
  /* 서랍 다이빙 포인트 목록: 제주 연안 지점 우선순위 */
  var DIVE_SPOT_IDS = ['beomseom', 'munseom', 'seopseom', 'jiguido', 'seogwipo', 'jungmun', 'marado', 'udo', 'gimnyeong', 'seongsan', 'gosan', 'hyeopjae'];
  /* 서귀포 남쪽 포인트: 북풍 계열이 막아 주고 남풍 계열이 정면으로 들어옴 */
  var DIVE_SOUTH_IDS = { beomseom: 1, munseom: 1, seopseom: 1, jiguido: 1, seogwipo: 1, jungmun: 1, marado: 1 };

  function diveNum(v) { return (v == null) ? NaN : +v; }
  function divePass(v, lim) { return v !== v ? true : (v <= lim + 1e-6); }
  function diveSuitTip(sst) {
    if (sst !== sst) return '';
    if (sst < 18) return '드라이슈트·7mm 권장';
    if (sst < 22) return '5mm+후드베스트';
    return '3~5mm';
  }
  function isSouthJeju(placeId, lat, lon) {
    if (placeId) return !!DIVE_SOUTH_IDS[placeId];
    return lat === lat && lon === lon && lat >= 33.05 && lat <= 33.32 && lon >= 126.15 && lon <= 126.72;
  }
  function diveEvaluate(fc, maAll, times, hour, ctx) {
    if (!fc || !times || !times.length) return null;
    var h = clamp(Math.round(hour), 0, times.length - 1);
    var t = times[h];
    var ws = fc.ws ? diveNum(fc.ws[h]) : NaN;
    var wd = fc.wd ? diveNum(fc.wd[h]) : NaN;
    var wg = fc.wg ? diveNum(fc.wg[h]) : NaN;
    var mi = maIdxForTime(t);
    var maOk = !!(maAll && mi >= 0);
    var wh = maOk && maAll.wh ? diveNum(maAll.wh[mi]) : NaN;
    var sh = maOk && maAll.sh ? diveNum(maAll.sh[mi]) : NaN;
    var sst = maOk && maAll.sst ? diveNum(maAll.sst[mi]) : NaN;
    var wdir = maOk && maAll.wdir ? diveNum(maAll.wdir[mi]) : NaN;
    var sdir = maOk && maAll.sdir ? diveNum(maAll.sdir[mi]) : NaN;
    var sp = maOk && maAll.sp ? diveNum(maAll.sp[mi]) : NaN;
    var seaOk = (wh === wh) || (sh === sh);
    if (ws !== ws && wg !== wg && !seaOk) return null;
    var windOnly = !seaOk;
    var level;
    if (divePass(wh, DIVE_TH.good.wave) && divePass(sh, DIVE_TH.good.swell) && divePass(ws, DIVE_TH.good.wind) && divePass(wg, DIVE_TH.good.gust)) level = 'good';
    else if (divePass(wh, DIVE_TH.mid.wave) && divePass(sh, DIVE_TH.mid.swell) && divePass(ws, DIVE_TH.mid.wind) && divePass(wg, DIVE_TH.mid.gust)) level = 'mid';
    else level = 'bad';
    var note = '';
    if (windOnly) {
      var maLastT = (data && data.ma && data.ma.times && data.ma.times.length) ? data.ma.times[data.ma.times.length - 1] : null;
      var beyond = maLastT ? (t > maLastT) : (h >= 240);
      note = beyond ? '파도 예보 없음(10일 초과)' : '파도 자료 없음';
    }
    var dv = { level: level, ws: ws, wd: wd, wg: wg, wh: wh, sh: sh, sst: sst, wdir: wdir, sdir: sdir, sp: sp, windOnly: windOnly, note: note, tIdx: h, t: t };
    dv.suit = diveSuitTip(sst);
    dv.dirText = diveDirText(dv, ctx);
    return dv;
  }
  function diveDirText(dv, ctx) {
    var windName = (dv.wd === dv.wd) ? dirName(dv.wd) : null;
    var waveDeg = (dv.wdir === dv.wdir) ? dv.wdir : dv.sdir;
    var waveName = (waveDeg === waveDeg) ? dirName(waveDeg) : null;
    var parts = [];
    if (windName) {
      if (isSouthJeju(ctx && ctx.placeId, ctx ? ctx.lat : NaN, ctx ? ctx.lon : NaN)) {
        if (windName === '북' || windName === '북서' || windName === '북동') parts.push(windName + '풍이라 서귀포 남쪽(범섬·문섬)은 비교적 막혀요');
        else if (windName === '남' || windName === '남서' || windName === '남동') parts.push(windName + '풍이라 서귀포 남쪽 포인트가 바람을 정면으로 받아요');
        else parts.push(windName + '풍이라 서귀포 남쪽은 옆바람이에요 · 포인트별 차이를 확인하세요');
      } else {
        parts.push('바람은 ' + windName + '쪽에서 불어요');
      }
      if (waveName) parts.push('파도는 ' + waveName + '쪽에서 밀려와요');
    } else if (waveName) {
      parts.push('파도는 ' + waveName + '쪽에서 밀려와요 · 바람 방향은 확인 중');
    } else {
      parts.push('바람·파도 방향 확인');
    }
    return parts.join(' · ');
  }
  function diveLevelTitle(dv) {
    var lv = DIVE_LV[dv.level];
    return '다이빙 적합도 ' + lv.emoji + ' ' + lv.name + (dv.windOnly ? ' (' + dv.note + '·바람 기준)' : '');
  }
  function diveCardHTML(dv, tStr) {
    var lv = DIVE_LV[dv.level];
    var longNote = dv.windOnly ? '<div class="dive-longnote">⚠️ ' + escHtml(dv.note) + ' · 바람 기준으로 판정했어요</div>' : '';
    return '<div class="dive-top"><span class="dive-title">🤿 다이빙 적합도</span>' +
      '<span class="dive-when">' + escHtml(fmtMDD(tStr) + ' ' + fmtHM(tStr)) + ' 기준</span></div>' +
      '<div class="dive-verdict"><span class="dive-badge">' + lv.emoji + ' ' + lv.name + ' · ' + lv.tag + '</span></div>' +
      '<div class="dive-msg">' + escHtml(lv.msg) + '</div>' + longNote +
      '<div class="dive-aux"><div class="daux-row">🧭 ' + escHtml(dv.dirText) + '</div></div>' +
      '<div class="dive-safety">' + escHtml(DIVE_SAFETY) + '</div>';
  }
  function setDiveCard(dv, tStr) {
    if (!shDive) return;
    if (!dv) { shDive.hidden = true; shDive.innerHTML = ''; shDive.className = 'dive-card'; return; }
    shDive.hidden = false;
    shDive.className = 'dive-card lv-' + dv.level;
    shDive.innerHTML = diveCardHTML(dv, tStr);
  }
  /* 다이빙 탭 핵심 4개 수치(파고·너울·바람·수온) 2×2 큰 카드 */
  function dkCardHTML(cls, label, num, unit, sub, arrowDeg) {
    var arrow = (arrowDeg != null && isFinite(arrowDeg)) ? arrowHTML(arrowDeg) : '';
    return '<div class="dk-card ' + cls + '"><div class="dk-label">' + label + '</div>' +
      '<div class="dk-val">' + num + (unit ? '<span class="u">' + unit + '</span>' : '') + arrow + '</div>' +
      '<div class="dk-sub">' + escHtml(sub || '') + '</div></div>';
  }
  function diveKeyHTML(dv) {
    var hasWh = dv.wh === dv.wh, hasSh = dv.sh === dv.sh, hasWs = dv.ws === dv.ws, hasSst = dv.sst === dv.sst;
    var wdir = (dv.wdir === dv.wdir) ? dv.wdir : dv.sdir;
    var waveSub = hasWh ? ((wdir === wdir) ? dirName(wdir) + '에서 밀려와요' : '파향 확인 중') : (dv.windOnly ? '파도 예보 없음(10일 초과)' : '파도 자료 없음');
    var swellSub = hasSh ? (((dv.sdir === dv.sdir) ? dirName(dv.sdir) + '에서' : '너울 방향 –') + ((dv.sp === dv.sp) ? ' · 주기 ' + Math.round(dv.sp) + '초' : '')) : (dv.windOnly ? '파도 예보 없음' : '너울 자료 없음');
    var windSub = hasWs ? (((dv.wd === dv.wd) ? dirName(dv.wd) + '풍' : '풍향 –') + ((dv.wg === dv.wg) ? ' · 돌풍 ' + dv.wg.toFixed(1) + ' m/s' : '')) : '바람 자료 없음';
    var sstSub = hasSst ? (dv.suit || '해수면 온도') : (dv.windOnly ? '10일 초과 예보 없음' : '수온 자료 없음');
    return dkCardHTML('wave', '🌊 파고', hasWh ? dv.wh.toFixed(1) : '–', hasWh ? 'm' : '', waveSub, hasWh ? dv.wdir : null) +
      dkCardHTML('wave', '🌊 너울', hasSh ? dv.sh.toFixed(1) : '–', hasSh ? 'm' : '', swellSub, hasSh ? dv.sdir : null) +
      dkCardHTML('wind', '💨 바람', hasWs ? dv.ws.toFixed(1) : '–', hasWs ? 'm/s' : '', windSub, hasWs ? dv.wd : null) +
      dkCardHTML('sst', '🌡️ 수온', hasSst ? dv.sst.toFixed(1) : '–', hasSst ? '°C' : '', sstSub, null);
  }
  function setDiveKey(dv) {
    if (!shDiveKey) return;
    if (!dv) { shDiveKey.hidden = true; shDiveKey.innerHTML = ''; return; }
    shDiveKey.hidden = false;
    shDiveKey.innerHTML = diveKeyHTML(dv);
  }
  /* 🇵🇭 보홀 다이빙 포인트 상세: 권역·이동시간·볼거리·실전 메모 */
  function boholDiveInfoHTML(dp) {
    return '<div class="dinfo-top"><span class="dinfo-flag">🇵🇭 보홀 · ' + escHtml(dp.zone) + '</span></div>' +
      (dp.boat ? '<div class="dinfo-row"><span class="dinfo-k">🚤 이동</span><span class="dinfo-v">' + escHtml(dp.boat) + '</span></div>' : '') +
      (dp.highlights ? '<div class="dinfo-row"><span class="dinfo-k">🐠 볼거리</span><span class="dinfo-v">' + escHtml(dp.highlights) + '</span></div>' : '') +
      (dp.tip ? '<div class="dinfo-tip">💡 ' + escHtml(dp.tip) + '</div>' : '');
  }
  function setDiveInfo(dp) {
    if (!shDiveInfo) return;
    if (!dp || ptRegion(dp) !== 'bohol') { shDiveInfo.hidden = true; shDiveInfo.innerHTML = ''; return; }
    shDiveInfo.hidden = false;
    shDiveInfo.innerHTML = boholDiveInfoHTML(dp);
  }
  /* 🇵🇭 보홀: 한국 KHOA 물때는 제주 해역 전용 — 시도하지 않고 안내 문구만 보여 준다 */
  function showBoholTideNote() {
    if (!shTide) return;
    shTide.hidden = false;
    shTide.className = 'tide-card bohol-tide';
    shTide.innerHTML = '<div class="tide-top"><span class="tide-title">🌊 물때 · 조석</span><span class="tide-src bohol">🇵🇭 보홀 해역</span></div>' +
      '<div class="tide-long">한국 KHOA 물때는 제주 해역 전용 · 보홀은 바람·파도·수온 기준</div>' +
      '<div class="tide-note">국립해양조사원(KHOA) 조석예보는 제주 관측소 전용이라 보홀에서는 불러오지 않아요. 입수 판단은 위의 바람·파도·너울·수온 예보와 현지 다이빙샵 안내를 기준으로 해 주세요.</div>';
  }
  function renderDiveList() {
    if (!diveSec || !diveList) return;
    if (!data) { diveSec.hidden = true; return; }
    var html = '', shown = 0, anyLong = false;
    for (var i = 0; i < DIVE_SPOT_IDS.length; i++) {
      var pl = placeById(DIVE_SPOT_IDS[i]);
      if (!pl) continue;
      var fc = data.points[pl.pIdx];
      var ma = data.ma ? data.ma.points[pl.pIdx] : null;
      if (!isSeaSpotPlace(pl.place, ma)) continue; /* 육지(제주시·서귀포 등)의 주요 지점은 물때·들물/날물을 다이빙 목록에서 뺀다 */
      var dv = diveEvaluate(fc, ma, data.times, state.hour, { placeId: pl.place.id, lat: pl.place.lat, lon: pl.place.lon });
      if (!dv) continue;
      shown++;
      if (dv.windOnly) anyLong = true;
      var lv = DIVE_LV[dv.level];
      var val = dv.wh === dv.wh ? '🌊 ' + dv.wh.toFixed(1) + 'm' : (dv.ws === dv.ws ? '💨 ' + dv.ws.toFixed(1) + 'm/s' : '');
      var active = (state.detail && state.detail.placeId === pl.place.id) ? ' active' : '';
      html += '<button class="ditem lv-' + dv.level + active + '" data-place="' + escHtml(pl.place.id) + '" title="' + escHtml(diveLevelTitle(dv)) + '">' +
        '<span class="dlight" aria-hidden="true">' + lv.emoji + '</span><span class="dname">' + escHtml(pl.place.name) + '</span><span class="dval">' + val + '</span></button>';
    }
    if (!shown) { diveSec.hidden = true; diveList.innerHTML = ''; return; }
    diveSec.hidden = false;
    diveList.innerHTML = html;
    if (diveSecNote) {
      diveSecNote.textContent = fmtShort(data.times[state.hour]) + ' 기준' + (anyLong ? ' · 일부 파도 예보 없음(10일 초과)' : '') + ' · 탭하면 상세';
    }
  }

  /* =========================================================
   *  🗺️ 서귀포 세부 다이빙 포인트 (38곳)
   *  기본 줌(<12.5)에서는 숨김 · 상단 🤿 토글 또는 zoom>=12.5에서 표시
   * ========================================================= */
  function divePointById(id) { return DIVE_POINT_MAP[id] || null; }

  function initDivePoints() {
    if (!map || diveMarkers.length) return;
    diveMarkers = [];
    for (var i = 0; i < DIVE_POINTS.length; i++) {
      var dp = DIVE_POINTS[i];
      var html = '<div class="jw-divept lv-' + escHtml(dp.levelClass) + '" data-id="' + escHtml(dp.id) + '" data-region="' + ptRegion(dp) + '">' +
        '<span class="dp-dot" aria-hidden="true"></span>' +
        '<span class="dp-label">' + escHtml(dp.label) + '</span></div>';
      var icon = L.divIcon({ className: 'divept-wrap', html: html, iconSize: [0, 0], iconAnchor: [0, 0] });
      var m = L.marker([dp.lat, dp.lon], { icon: icon, interactive: true, keyboard: false, riseOnHover: false, pane: 'diveptPane', zIndexOffset: 800 + i });
      m.addTo(map);
      var wrapEl = m.getElement();
      var el = wrapEl ? wrapEl.querySelector('.jw-divept') : null;
      if (el) {
        (function (id, node) {
          node.addEventListener('click', function (ev) { ev.stopPropagation(); openDivePointDetail(id); });
        })(dp.id, el);
      }
      diveMarkers.push({ dp: dp, idx: i, marker: m, el: el, wrapEl: wrapEl, lab: el ? el.querySelector('.dp-label') : null });
    }
  }

  function diveRegionInView() {
    if (!map || map.getZoom() < DIVE_POINT_MIN_ZOOM) return null; /* zoom < 9 또는 제주·보홀 밖(전국 뷰)에서는 토글이 켜져 있어도 점을 숨긴다 */
    var vr = viewRegion();
    return (vr === 'bohol' || vr === 'jeju') ? vr : null;
  }
  function diveLabelZoomFor(reg) { return reg === 'bohol' ? DIVE_POINT_ZOOM_BOHOL : DIVE_POINT_ZOOM; }

  function updateDivePointMode() {
    if (!map) return;
    var cont = map.getContainer();
    var z = map.getZoom();
    var reg = diveRegionInView();
    var zoomOn = !!reg && z >= diveLabelZoomFor(reg);
    var minOk = !!reg;
    var on = minOk && (zoomOn || !!state.divePtsOn);
    cont.classList.toggle('divepts-on', on);
    cont.classList.toggle('divepts-labels', zoomOn);
    cont.classList.toggle('divefocus', zoomOn);
    cont.classList.toggle('divepts-toofar', !minOk);
    cont.classList.toggle('divepts-bohol', on && reg === 'bohol');
    for (var di = 0; di < diveMarkers.length; di++) {
      var dm = diveMarkers[di];
      if (dm.el) dm.el.classList.toggle('off-region', !reg || ptRegion(dm.dp) !== reg);
    }
    if (divePtsBtn) {
      divePtsBtn.classList.toggle('active', !!state.divePtsOn);
      divePtsBtn.setAttribute('aria-pressed', state.divePtsOn ? 'true' : 'false');
    }
    if (zoomOn) scheduleDivePointLayout();
    else {
      for (var i = 0; i < diveMarkers.length; i++) {
        var el = diveMarkers[i].el;
        if (!el) continue;
        el.classList.remove('hidden-dp', 'hidden-dplab');
        if (diveMarkers[i].lab) { diveMarkers[i].lab.style.left = ''; diveMarkers[i].lab.style.top = ''; }
      }
      var tot = reg === 'bohol' ? BOHOL_DIVE_POINTS.length : (reg === 'jeju' ? JEJU_DIVE_POINTS.length : 0);
      lastDiveLayout = { total: tot, visible: 0, labels: 0, hiddenLabels: [], hiddenPoints: [], overlaps: 0, zoom: z };
    }
  }

  function toggleDivePoints(force) {
    var nv = (typeof force === 'boolean') ? force : !state.divePtsOn;
    if (nv === state.divePtsOn) return;
    state.divePtsOn = nv;
    updateDivePointMode();
    var reg = viewRegion() === 'bohol' ? 'bohol' : 'jeju';
    var label = reg === 'bohol' ? ('보홀 다이빙 포인트 ' + BOHOL_DIVE_POINTS.length + '곳') : ('세부 다이빙 포인트 ' + JEJU_DIVE_POINTS.length + '곳');
    var z = map ? map.getZoom() : 0;
    var lz = diveLabelZoomFor(reg);
    if (nv) {
      if (z < DIVE_POINT_MIN_ZOOM) toast('🤿 ' + label + ' · 지도를 확대하면 보여요', 2600);
      else if (reg === 'bohol') toast(z >= lz ? '🤿 ' + label + '을 표시합니다' : '🤿 ' + label + ' · 보홀 권역을 확대하면 이름이 보여요', 2600);
      else toast(z >= lz ? '🤿 ' + label + '을 표시합니다' : '🤿 ' + label + ' · 서귀포·성산을 확대하면 이름이 보여요', 2600);
      if (z >= lz) scheduleDivePointLayout();
    } else {
      toast('세부 다이빙 포인트 표시를 껐어요', 1800);
    }
  }

  function scheduleDivePointLayout() {
    if (diveLayoutQueued) return;
    diveLayoutQueued = true;
    requestAnimationFrame(function () { diveLayoutQueued = false; layoutDivePoints(); });
  }

  /* 라벨이 서로·다른 점과 겹치지 않도록 8방향으로 배치하고, 자리가 없으면 라벨만 숨긴다. */
  function layoutDivePoints() {
    if (!map || !diveMarkers.length) return;
    var z = map.getZoom();
    var reg = diveRegionInView();
    if (!reg) return;
    if (z < diveLabelZoomFor(reg)) return;
    var size = map.getSize(), W = size.x, H = size.y;
    var rootStyles = getComputedStyle(document.documentElement);
    var topSafe = parseFloat(rootStyles.getPropertyValue('--top-h')) || 136;
    var dockH = parseFloat(rootStyles.getPropertyValue('--dock-h')) || 196;
    var dockTop = H - dockH;
    var LAB_H = 15;
    var i, j;
    var items = [];
    for (i = 0; i < diveMarkers.length; i++) {
      var dm = diveMarkers[i];
      if (!dm.el) continue;
      if (ptRegion(dm.dp) !== reg) { dm.el.classList.add('hidden-dp'); dm._vis = false; continue; }
      dm.el.classList.remove('hidden-dp', 'hidden-dplab');
      if (dm.lab) { dm.lab.style.left = ''; dm.lab.style.top = ''; }
      var pt = map.latLngToContainerPoint([dm.dp.lat, dm.dp.lon]);
      dm._pt = pt;
      dm._w = (dm.lab && dm.lab.offsetWidth) ? dm.lab.offsetWidth : (dm.dp.label.length * 10 + 8);
      if (dm.lab && dm.lab.offsetHeight) LAB_H = dm.lab.offsetHeight;
      dm._vis = pt.x >= 2 && pt.x <= W - 2 && pt.y >= topSafe - 2 && pt.y <= dockTop + 2;
      items.push(dm);
    }
    var dotBoxes = [], hiddenPoints = [], order = [];
    for (i = 0; i < items.length; i++) {
      var it = items[i], p = it._pt;
      if (!it._vis) { it.el.classList.add('hidden-dp'); hiddenPoints.push(it.dp.id); continue; }
      dotBoxes.push({ x1: p.x - 5, y1: p.y - 5, x2: p.x + 5, y2: p.y + 5 });
      order.push(it);
    }
    /* 밀집한 곳부터 먼저 자리를 잡아 라벨이 최대한 많이 보이도록 */
    for (i = 0; i < order.length; i++) {
      var nb = 0;
      for (j = 0; j < order.length; j++) {
        if (i === j) continue;
        if (Math.abs(order[i]._pt.x - order[j]._pt.x) < 46 && Math.abs(order[i]._pt.y - order[j]._pt.y) < 24) nb++;
      }
      order[i]._nb = nb;
    }
    order.sort(function (a, b) { return b._nb - a._nb || a.idx - b.idx; });
    function hit(b, list) {
      for (var k = 0; k < list.length; k++) {
        var o = list[k];
        if (b.x1 < o.x2 + 1 && b.x2 > o.x1 - 1 && b.y1 < o.y2 + 1 && b.y2 > o.y1 - 1) return true;
      }
      return false;
    }
    function inSafe(b) { return b.x1 >= 3 && b.x2 <= W - 3 && b.y1 >= topSafe + 2 && b.y2 <= dockTop - 2; }
    var labelBoxes = [], hiddenLabels = [];
    for (i = 0; i < order.length; i++) {
      var o = order[i], px = o._pt.x, py = o._pt.y, w = o._w;
      var h = LAB_H;
      var places = [];
      var radii = reg === 'bohol' ? [6, 14, 24, 34, 46, 60, 76, 94] : [6, 14, 22, 30];
      for (var ri = 0; ri < radii.length; ri++) {
        var r = radii[ri];
        places.push(
          [r, -h / 2], [-w - r, -h / 2],
          [r, -h - r * 0.75], [-w - r, -h - r * 0.75],
          [r, r * 0.75], [-w - r, r * 0.75],
          [-w / 2, -h - r], [-w / 2, r]
        );
      }
      var chosen = null;
      for (var c = 0; c < places.length; c++) {
        var box = { x1: px + places[c][0], y1: py + places[c][1], x2: px + places[c][0] + w, y2: py + places[c][1] + LAB_H };
        if (!inSafe(box)) continue;
        if (hit(box, dotBoxes) || hit(box, labelBoxes)) continue;
        chosen = { box: box, dx: places[c][0], dy: places[c][1] };
        break;
      }
      if (!chosen) { o.el.classList.add('hidden-dplab'); hiddenLabels.push(o.dp.id); continue; }
      if (o.lab) { o.lab.style.left = chosen.dx.toFixed(1) + 'px'; o.lab.style.top = chosen.dy.toFixed(1) + 'px'; }
      labelBoxes.push(chosen.box);
    }
    var overlaps = 0;
    for (i = 0; i < labelBoxes.length; i++) for (j = i + 1; j < labelBoxes.length; j++) if (hit(labelBoxes[i], [labelBoxes[j]])) overlaps++;
    lastDiveLayout = { total: reg === 'bohol' ? BOHOL_DIVE_POINTS.length : JEJU_DIVE_POINTS.length, visible: order.length, labels: labelBoxes.length, hiddenLabels: hiddenLabels, hiddenPoints: hiddenPoints, overlaps: overlaps, zoom: z, W: W, H: H, region: reg };
  }

  function markActiveDivePoint(id) {
    for (var i = 0; i < diveMarkers.length; i++) {
      var on = !!id && diveMarkers[i].dp.id === id;
      if (diveMarkers[i].el) diveMarkers[i].el.classList.toggle('active', on);
    }
  }

  /* 지금 세부 다이빙 포인트가 지도에 보이는 상태인가 (zoom>=12.5 또는 🤿 토글 ON) */
  function divePointsShown() {
    if (!map) return false;
    var z = map.getZoom();
    var reg = diveRegionInView();
    if (!reg) return false; /* 멀리 축소했을 때·제주/보홀 밖에서는 점을 그리지 않는다 */
    return !!(state.divePtsOn || z >= diveLabelZoomFor(reg));
  }

  /* 탭한 지점에서 가장 가까운 '보이는' 세부 다이빙 포인트(점 또는 이름표)를 화면 픽셀 거리로 찾는다.
     지도 탭이 주요 지점(범섬 등)으로 넘어가기 전에 세부 포인트를 항상 우선 매칭하기 위한 것. */
  function nearestDivePointAt(latlng, radiusPx) {
    if (!map || !divePointsShown() || !diveMarkers.length) return null;
    var p = map.latLngToContainerPoint(latlng);
    var crect = map.getContainer().getBoundingClientRect();
    var rad = (radiusPx == null) ? 24 : radiusPx;
    var best = null, bestD = 1e9;
    for (var i = 0; i < diveMarkers.length; i++) {
      var dm = diveMarkers[i];
      if (!dm || !dm.el) continue;
      if (dm.el.classList.contains('hidden-dp') || dm.el.classList.contains('off-region')) continue;
      if (getComputedStyle(dm.el).display === 'none') continue;
      var c = map.latLngToContainerPoint([dm.dp.lat, dm.dp.lon]);
      var dx0 = p.x - c.x, dy0 = p.y - c.y;
      var d = Math.sqrt(dx0 * dx0 + dy0 * dy0);
      if (dm.lab && !dm.el.classList.contains('hidden-dplab')) {
        var lr = dm.lab.getBoundingClientRect();
        if (lr.width > 0 && lr.height > 0) {
          var x1 = lr.left - crect.left, y1 = lr.top - crect.top, x2 = lr.right - crect.left, y2 = lr.bottom - crect.top;
          var dx = p.x < x1 ? x1 - p.x : (p.x > x2 ? p.x - x2 : 0);
          var dy = p.y < y1 ? y1 - p.y : (p.y > y2 ? p.y - y2 : 0);
          var dLab = Math.sqrt(dx * dx + dy * dy);
          if (dLab < d) d = dLab;
        }
      }
      if (d <= rad && d < bestD) { bestD = d; best = dm.dp; }
    }
    return best;
  }

  function currentDiveListRegion() { return viewRegion() === 'bohol' ? 'bohol' : 'jeju'; }

  function renderDivePtsList() {
    if (!divePtsList) return;
    var reg = currentDiveListRegion();
    var zones = diveZonesFor(reg);
    var zone = state.diveZone || 'all';
    if (zones.indexOf(zone) < 0) { zone = 'all'; state.diveZone = 'all'; }
    /* 권역 칩: 제주(범섬·문섬·섶섬·연안·성산) ↔ 보홀(팡라오 로컬·발리카삭·파밀라칸·팡라오 북부) */
    if (diveZoneChips) {
      if (diveZoneChips.dataset.region !== reg) {
        var chHtml = '';
        for (var zi = 0; zi < zones.length; zi++) {
          var zz = zones[zi];
          chHtml += '<button class="dzchip' + (zz === zone ? ' active' : '') + '" data-zone="' + escHtml(zz) + '" role="tab">' + escHtml(zz === 'all' ? '전체' : zz) + '</button>';
        }
        diveZoneChips.innerHTML = chHtml;
        diveZoneChips.dataset.region = reg;
      } else {
        var chips = diveZoneChips.querySelectorAll('.dzchip');
        for (var c = 0; c < chips.length; c++) chips[c].classList.toggle('active', chips[c].dataset.zone === zone);
      }
    }
    var activeId = (state.detail && state.detail.divePoint) ? state.detail.divePoint.id : null;
    var list = regionDivePoints(reg);
    var html = '', shown = 0, lastZone = null;
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      if (zone !== 'all' && p.zone !== zone) continue;
      if (reg === 'bohol' && zone === 'all' && p.zone !== lastZone) {
        lastZone = p.zone;
        var zn = 0;
        for (var zc = 0; zc < list.length; zc++) if (list[zc].zone === p.zone) zn++;
        html += '<div class="dpt-group">' + escHtml(p.zone) + ' <em>' + zn + '곳</em></div>';
      }
      shown++;
      html += '<button class="dpt-item lv-' + escHtml(p.levelClass) + (activeId === p.id ? ' active' : '') + '" data-id="' + escHtml(p.id) + '" data-zone="' + escHtml(p.zone) + '">' +
        '<span class="dpt-dot" aria-hidden="true"></span><span class="dpt-name">' + escHtml(p.name) + '</span>' +
        '<span class="dpt-meta">' + escHtml(p.depth) + ' · ' + escHtml(p.level) + '</span><span class="dchev">›</span></button>';
    }
    divePtsList.innerHTML = html;
    if (divePtsNote) divePtsNote.textContent = (zone === 'all' ? list.length : shown) + '곳 · 탭하면 이동';
    if (divePtsBtn) divePtsBtn.title = reg === 'bohol' ? '보홀 다이빙 포인트 14곳 표시' : '서귀포·성산 세부 다이빙 포인트 55곳 표시';
  }

  /* =========================================================
   *  🌊 물때 · 만조·간조 & 일출·일몰
   *  Marine API sea_level_height_msl(10일) + Forecast API daily sunrise/sunset
   *  극값은 인접 3점 2차 포물선 보간으로 분 단위 시각을 구한다.
   * ========================================================= */
  var TIDE_DISCLAIMER = '※ 무료 해양 모델 예측 기준이라 공식 물때표와 15~20분 차이가 있을 수 있어요.';
  var TIDE_LONG_MSG = '파도·만조 예보는 10일까지 제공돼요 (음력 물때만 표시)';

  /* 한국 표준 8물식: 1일=8물 … 6일=13물, 7일=조금, 8일=무시, 9일=1물 … 13일=5물, 15일=7물 … */
  function koreanTideName(day) {
    if (day === 7 || day === 22) return '조금';
    if (day === 8 || day === 23) return '무시';
    var n;
    if (day <= 6) n = day + 7;
    else if (day <= 14) n = day - 8;
    else if (day <= 21) n = day - 8;
    else n = day - 23;
    return n + '물';
  }
  function lunarDateFor(dateStr) {
    try {
      if (typeof Intl === 'undefined' || !Intl.DateTimeFormat) return null;
      var d = new Date(dateStr + 'T12:00:00+09:00');
      if (isNaN(d.getTime())) return null;
      var parts = new Intl.DateTimeFormat('ko-KR-u-ca-chinese', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric' }).formatToParts(d);
      var mo = 0, dy = 0;
      for (var i = 0; i < parts.length; i++) {
        if (parts[i].type === 'month') mo = parseInt(parts[i].value, 10);
        else if (parts[i].type === 'day') dy = parseInt(parts[i].value, 10);
      }
      if (mo > 0 && dy > 0) return { month: mo, day: dy };
    } catch (e) {}
    return null;
  }
  function lunarBadgeText(lunar) {
    if (!lunar) return '';
    return '음력 ' + lunar.month + '.' + lunar.day + ' · ' + koreanTideName(lunar.day);
  }
  function fmtMinutesOfDay(mins) {
    var total = Math.round(mins);
    if (total < 0) total = 0;
    total %= 1440;
    return pad2(Math.floor(total / 60)) + ':' + pad2(total % 60);
  }
  function fmtDur(mins) {
    mins = Math.max(0, Math.round(mins || 0));
    var h = Math.floor(mins / 60), m = mins % 60;
    if (h <= 0) return m + '분';
    return h + '시간' + (m ? ' ' + m + '분' : '');
  }

  /* 전체 해수면 시계열에서 극댓값(만조)·극솟값(간조) 목록 추출 + 2차 포물선 보간 */
  function extractTideExtrema(maTimes, sl) {
    var out = [];
    if (!maTimes || !sl || sl.length < 3) return out;
    var n = Math.min(maTimes.length, sl.length);
    for (var k = 1; k < n - 1; k++) {
      var y0 = sl[k - 1], y1 = sl[k], y2 = sl[k + 1];
      if (!(y0 === y0 && y1 === y1 && y2 === y2)) continue;
      var type = null;
      if (y1 > y0 && y1 >= y2) type = 'high';
      else if (y1 < y0 && y1 <= y2) type = 'low';
      if (!type) continue;
      var denom = y0 - 2 * y1 + y2;
      var off = denom !== 0 ? 0.5 * (y0 - y2) / denom : 0;
      if (!(off === off)) off = 0;
      if (off > 0.5) off = 0.5; else if (off < -0.5) off = -0.5;
      var hour = +maTimes[k].slice(11, 13);
      var mins = Math.round((hour + off) * 60);
      if (mins < 0) mins = 0; else if (mins > 1439) mins = 1439;
      out.push({ type: type, k: k, date: maTimes[k].slice(0, 10), minutes: mins, hhmm: fmtMinutesOfDay(mins), hourFloat: hour + off, value: y1, offset: off });
    }
    return out;
  }
  function tideExtremaForDate(extrema, dateStr) {
    var out = [];
    for (var i = 0; i < extrema.length; i++) if (extrema[i].date === dateStr) out.push(extrema[i]);
    return out;
  }
  /* 선택 시각 직전→다음 극값 사이에서 들물(밀물)/날물(썰물) 판정 */
  function tideFlowAt(maTimes, sl, extrema, idx) {
    if (!maTimes || !sl || !extrema || idx < 0) return null;
    var tAbs = idx * 60;
    var prev = null, next = null;
    for (var i = 0; i < extrema.length; i++) {
      var e = extrema[i];
      var a = e.k * 60 + e.offset * 60;
      if (a <= tAbs + 1e-6) prev = e; else { next = e; break; }
    }
    var rising = null;
    if (next) rising = (next.type === 'high');
    else {
      var v0 = sl[idx], v1 = sl[idx + 1];
      if (v0 === v0 && v1 === v1) rising = v1 > v0;
      else if (prev) rising = (prev.type === 'low');
    }
    if (rising == null) return null;
    var untilMin = next ? Math.max(0, Math.round((next.k * 60 + next.offset * 60) - tAbs)) : null;
    return { rising: rising, prev: prev, next: next, untilMin: untilMin, label: rising ? '들물' : '날물', sub: rising ? '밀물' : '썰물' };
  }
  function sunTimesFor(fc, dateStr) {
    if (!fc || !fc.sr || !fc.ss) return null;
    for (var i = 0; i < fc.sr.length; i++) {
      var s = fc.sr[i];
      if (s && s.slice(0, 10) === dateStr) return { sunrise: s.slice(11, 16), sunset: fc.ss[i] ? fc.ss[i].slice(11, 16) : '' };
    }
    return null;
  }
  /* 하루 해수면 곡선 SVG 스파크라인 (만조·간조 점 + 선택 시각 표시) */
  function tideSparkSvg(pts, extDay, selMinutes) {
    if (!pts || pts.length < 2) return '';
    var W = 340, H = 36, padX = 10, padY = 5;
    var mn = Infinity, mx = -Infinity;
    for (var j = 0; j < pts.length; j++) { if (pts[j].v < mn) mn = pts[j].v; if (pts[j].v > mx) mx = pts[j].v; }
    for (var e0 = 0; e0 < (extDay ? extDay.length : 0); e0++) {
      var ev0 = extDay[e0].value;
      if (ev0 === ev0) { if (ev0 < mn) mn = ev0; if (ev0 > mx) mx = ev0; }
    }
    var span = mx - mn;
    if (!(span > 1e-6)) span = 1;
    var minH = pts[0].h, hours = pts[pts.length - 1].h - minH;
    if (!(hours > 0)) hours = 23;
    function xOfHour(h) { return padX + (Math.max(0, Math.min(hours, h - minH)) / hours) * (W - padX * 2); }
    function yOfVal(v) { return padY + (1 - (v - mn) / span) * (H - padY * 2); }
    var line = '', firstX = '', lastX = '';
    for (var p = 0; p < pts.length; p++) {
      var x = xOfHour(pts[p].h).toFixed(1), y = yOfVal(pts[p].v).toFixed(1);
      if (p === 0) { line = 'M' + x + ' ' + y; firstX = x; } else line += ' L' + x + ' ' + y;
      lastX = x;
    }
    var area = line + ' L' + lastX + ' ' + H + ' L' + firstX + ' ' + H + ' Z';
    var dots = '';
    for (var e = 0; e < (extDay ? extDay.length : 0); e++) {
      var ex = extDay[e];
      var eh = (ex.hourFloat != null) ? ex.hourFloat : (ex.minutes / 60);
      var cx = xOfHour(eh).toFixed(1);
      var cy = yOfVal(ex.value).toFixed(1);
      dots += '<circle class="ts-dot ' + ex.type + '" cx="' + cx + '" cy="' + cy + '" r="3.2"/>';
    }
    var nowMark = '';
    if (selMinutes != null && selMinutes === selMinutes) {
      var nx = xOfHour(Math.min(23, selMinutes / 60)).toFixed(1);
      nowMark = '<line class="ts-now" x1="' + nx + '" y1="2" x2="' + nx + '" y2="' + (H - 2) + '"/>';
    }
    return '<svg class="tide-spark" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" aria-hidden="true">' +
      '<path class="ts-area" d="' + area + '"/>' +
      '<path class="ts-line" d="' + line + '"/>' + dots + nowMark + '</svg>';
  }
  function buildTideSpark(maTimes, sl, dateStr, extDay, selMinutes) {
    if (!maTimes || !sl) return '';
    var pts = [];
    for (var i = 0; i < maTimes.length && i < sl.length; i++) {
      if (maTimes[i].slice(0, 10) !== dateStr) continue;
      var v = sl[i]; if (!(v === v)) continue;
      pts.push({ h: +maTimes[i].slice(11, 13), v: v });
    }
    return tideSparkSvg(pts, extDay, selMinutes);
  }
  /* KHOA 공식 만조·간조 4점 사이를 코사인 곡선으로 이어 하루 해수면 곡선 스파크라인을 그린다. */
  function buildKhoaSpark(extDay, selMinutes) {
    if (!extDay || !extDay.length) return '';
    var vals = [];
    for (var i = 0; i < extDay.length; i++) { var v = extDay[i].value; if (v === v) vals.push(v); }
    if (vals.length < 2) return '';
    var mn = Math.min.apply(null, vals), mx = Math.max.apply(null, vals);
    var cps = [];
    var first = extDay[0], last = extDay[extDay.length - 1];
    cps.push({ t: first.minutes - 372, v: first.type === 'low' ? mx : mn });
    for (var j = 0; j < extDay.length; j++) {
      var e = extDay[j];
      cps.push({ t: e.minutes, v: (e.value === e.value) ? e.value : (e.type === 'high' ? mx : mn) });
    }
    cps.push({ t: last.minutes + 372, v: last.type === 'high' ? mn : mx });
    var pts = [];
    for (var h = 0; h < 24; h++) {
      var m = h * 60, val = cps[0].v;
      for (var k = 0; k < cps.length - 1; k++) {
        var a = cps[k], b = cps[k + 1];
        if (m >= a.t && m <= b.t) {
          var f = (b.t - a.t) ? (m - a.t) / (b.t - a.t) : 0;
          val = (a.v + b.v) / 2 + ((a.v - b.v) / 2) * Math.cos(Math.PI * f);
          break;
        }
      }
      pts.push({ h: h, v: val });
    }
    return tideSparkSvg(pts, extDay, selMinutes);
  }

  /* =========================================================
   *  🏛️ 국립해양조사원(KHOA) 공식 조석예보 (공공데이터포털)
   *  API 키는 사용자 브라우저 localStorage에만 저장하고 공개 코드에는 넣지 않는다.
   *  키가 없거나 해외·오류·자료 없음이면 Open-Meteo 무료 모델로 자동 대체한다.
   * ========================================================= */
  var KHOA_KEY_LS = 'jejuWind.khoaKey.v1';
  var KHOA_URL = 'https://apis.data.go.kr/1192136/tideFcstHghLw/GetTideFcstHghLwApiService';
  var KHOA_STATIONS = [
    { code: 'DT_0010', name: '서귀포', lat: 33.240, lon: 126.562 },
    { code: 'DT_0004', name: '제주', lat: 33.527, lon: 126.543 },
    { code: 'DT_0022', name: '성산포', lat: 33.475, lon: 126.928 },
    { code: 'DT_0023', name: '모슬포', lat: 33.214, lon: 126.251 },
    { code: 'DT_0021', name: '추자도', lat: 33.962, lon: 126.300 }
  ];
  var KHOA_MAX_KM = 60;
  var KHOA_TTL = 30 * 60 * 1000;
  var khoaCache = new Map();
  var khoaPending = {};

  function getKhoaKey() {
    try { return (localStorage.getItem(KHOA_KEY_LS) || '').trim(); } catch (e) { return ''; }
  }
  function updateKhoaUI() {
    if (!khoaStatus) return;
    var has = !!getKhoaKey();
    khoaStatus.textContent = has ? '공식 물때 사용 중' : '무료 모델 사용 중';
    khoaStatus.className = 'khoa-status' + (has ? ' on' : '');
    if (khoaKeyInput) {
      khoaKeyInput.value = '';
      khoaKeyInput.placeholder = has ? '저장됨 · 바꾸려면 새 키 입력' : '공공데이터포털 인증키 붙여넣기';
    }
    if (khoaClearBtn) khoaClearBtn.disabled = !has;
  }
  function saveKhoaKey(v) {
    v = String(v == null ? '' : v).trim();
    try {
      if (v) localStorage.setItem(KHOA_KEY_LS, v);
      else localStorage.removeItem(KHOA_KEY_LS);
    } catch (e) {}
    khoaCache.clear();
    for (var k in khoaPending) { if (Object.prototype.hasOwnProperty.call(khoaPending, k)) delete khoaPending[k]; }
    updateKhoaUI();
  }
  /* URL 해시 #khoaKey=... 로 들어오면 자동 저장 후 주소창에서 즉시 제거 */
  function consumeKhoaHash() {
    try {
      var h = location.hash || '';
      if (h.indexOf('khoaKey=') < 0) return false;
      var parts = h.replace(/^#/, '').split('&');
      var saved = false;
      for (var i = 0; i < parts.length; i++) {
        if (parts[i].indexOf('khoaKey=') === 0) {
          var v = parts[i].slice(8);
          try { v = decodeURIComponent(v); } catch (e) {}
          v = (v || '').trim();
          if (v) { saveKhoaKey(v); saved = true; }
        }
      }
      try { history.replaceState(null, '', location.pathname + location.search); } catch (e2) { location.hash = ''; }
      return saved;
    } catch (e) { return false; }
  }
  function khoaStationFor(lat, lon) {
    if (lat !== lat || lon !== lon) return null;
    if (isBoholCoord(lat, lon)) return null; /* 🇵🇭 보홀: 한국 KHOA 조석예보 대상 아님 */
    if (lat < 32.0 || lat > 39.5 || lon < 124.0 || lon > 132.0) return null;
    var best = null, bd = Infinity;
    for (var i = 0; i < KHOA_STATIONS.length; i++) {
      var s = KHOA_STATIONS[i];
      var d = haversine(lat, lon, s.lat, s.lon);
      if (d < bd) { bd = d; best = s; }
    }
    return (best && bd <= KHOA_MAX_KM) ? best : null;
  }
  function khoaCacheKey(st, dateStr) { return st.code + '|' + dateStr; }
  function khoaReqDate(dateStr) { return dateStr.replace(/-/g, ''); }
  function khoaKeyForQuery(k) { return /%[0-9A-Fa-f]{2}/.test(k) ? k : encodeURIComponent(k); }
  function parseKhoaTide(raw, dateStr, station) {
    var root = (raw && raw.response) ? raw.response : raw;
    var body = root && root.body;
    if (!body && root && root.items) body = root;
    var it = body && body.items && body.items.item;
    var items = [];
    if (Array.isArray(it)) items = it; else if (it) items = [it];
    var ext = [], stName = station ? station.name : '';
    for (var i = 0; i < items.length; i++) {
      var r = items[i];
      if (!r) continue;
      var dt = String(r.predcDt == null ? '' : r.predcDt).trim();
      if (dt.slice(0, 10) !== dateStr) continue;
      var hm = dt.slice(11, 16);
      var hh = parseInt(hm.slice(0, 2), 10), mm = parseInt(hm.slice(3, 5), 10);
      if (!(hh >= 0 && hh < 24 && mm >= 0 && mm < 60)) continue;
      var sc = String(r.extrSe == null ? '' : r.extrSe).trim();
      var type = (sc === '1' || sc === '3') ? 'high' : ((sc === '2' || sc === '4') ? 'low' : null);
      if (!type) continue;
      var lvl = (r.predcTdlvVl == null || r.predcTdlvVl === '') ? NaN : +r.predcTdlvVl;
      ext.push({ type: type, date: dateStr, minutes: hh * 60 + mm, hhmm: pad2(hh) + ':' + pad2(mm), value: lvl, levelCm: lvl, source: 'khoa' });
      if (r.obsvtrNm) stName = String(r.obsvtrNm).trim();
    }
    ext.sort(function (a, b) { return a.minutes - b.minutes; });
    return { extrema: ext, stationName: stName };
  }
  function fetchKhoaTide(station, dateStr, onDone) {
    var key = getKhoaKey();
    if (!key) { if (onDone) onDone(); return; }
    var ck = khoaCacheKey(station, dateStr);
    if (khoaPending[ck]) return;
    khoaPending[ck] = true;
    var url = KHOA_URL + '?serviceKey=' + khoaKeyForQuery(key) + '&obsCode=' + encodeURIComponent(station.code) +
      '&reqDate=' + encodeURIComponent(khoaReqDate(dateStr)) + '&type=json&numOfRows=10&pageNo=1';
    fetchJson(url, 12000).then(function (raw) {
      var root = (raw && raw.response) ? raw.response : raw;
      var rc = root && root.header && root.header.resultCode;
      var parsed = parseKhoaTide(raw, dateStr, station);
      if (rc != null && String(rc) !== '00') khoaCache.set(ck, { stamp: Date.now(), status: 'error' });
      else if (!parsed.extrema.length) khoaCache.set(ck, { stamp: Date.now(), status: 'empty' });
      else khoaCache.set(ck, { stamp: Date.now(), status: 'ok', extrema: parsed.extrema, stationName: parsed.stationName });
      delete khoaPending[ck];
      if (onDone) onDone();
    }, function (err) {
      console.warn('KHOA tide fetch failed (falling back to Open-Meteo model)', err);
      khoaCache.set(ck, { stamp: Date.now(), status: 'error' });
      delete khoaPending[ck];
      if (onDone) onDone();
    });
  }
  function khoaFlowAt(ext, selMinutes) {
    if (!ext || !ext.length) return null;
    var prev = null, next = null;
    for (var i = 0; i < ext.length; i++) {
      if (ext[i].minutes <= selMinutes) prev = ext[i]; else { next = ext[i]; break; }
    }
    var rising;
    if (next) rising = (next.type === 'high');
    else rising = !!(prev && prev.type === 'low');
    var untilMin = next ? Math.max(0, next.minutes - selMinutes) : null;
    return { rising: rising, prev: prev, next: next, untilMin: untilMin, label: rising ? '들물' : '날물', sub: rising ? '밀물' : '썰물' };
  }
  function applyKhoaToTide(td, khoa, tStr) {
    if (!td || !khoa || !khoa.extrema || !khoa.extrema.length) return td;
    var selMinutes = (+tStr.slice(11, 13)) * 60 + (+tStr.slice(14, 16));
    td.khoa = { stationName: khoa.stationName, extrema: khoa.extrema };
    td.extrema = khoa.extrema;
    td.noSea = false; td.long = false;
    td.flow = khoaFlowAt(khoa.extrema, selMinutes);
    td.spark = buildKhoaSpark(khoa.extrema, selMinutes);
    return td;
  }
  function khoaMaybeRender() {
    var d = state.detail;
    if (!d || d.loading || d.error) return;
    if (detailIsLand(d)) return;
    if (isBoholCoord(d.lat, d.lon)) return; /* 보홀은 KHOA 물때를 쓰지 않는다 */
    var times = detailTimes(d);
    if (!times || !times.length) return;
    var hour = Math.min(state.hour, times.length - 1);
    var tStr = times[hour];
    var td = tideEvaluate(detailFc(d), detailMa(d), times, hour, tStr);
    if (!td) return;
    if (!td.long) {
      var st = khoaStationFor(d.lat, d.lon);
      var hit = st ? khoaCache.get(khoaCacheKey(st, td.date)) : null;
      if (hit && hit.status === 'ok' && (Date.now() - hit.stamp <= KHOA_TTL)) applyKhoaToTide(td, hit, tStr);
    }
    setTideCard(td);
  }
  function tideEvaluate(fc, maAll, times, hour, tStr) {
    var maTimes = (data && data.ma && data.ma.times) ? data.ma.times : null;
    var dateStr = tStr.slice(0, 10);
    var lunar = lunarDateFor(dateStr);
    var sun = sunTimesFor(fc, dateStr);
    var td = { date: dateStr, lunar: lunar, tideName: lunar ? koreanTideName(lunar.day) : null, sun: sun, long: false, noSea: false, extrema: [], flow: null, spark: '' };
    var sl = maAll && maAll.sl ? maAll.sl : null;
    var hasDate = !!(maTimes && maTimes.indexOf(dateStr + 'T00:00') >= 0);
    if (!hasDate) { td.long = true; return td; }
    if (!sl || !sl.length) { td.noSea = true; return td; }
    var extAll = extractTideExtrema(maTimes, sl);
    td.extrema = tideExtremaForDate(extAll, dateStr);
    var tIdx = maTimes.indexOf(tStr);
    if (tIdx < 0) tIdx = maTimes.indexOf(dateStr + 'T00:00') + (+tStr.slice(11, 13));
    td.flow = tideFlowAt(maTimes, sl, extAll, tIdx);
    var hh = +tStr.slice(11, 13), mm = +tStr.slice(14, 16);
    td.spark = buildTideSpark(maTimes, sl, dateStr, td.extrema, hh * 60 + mm);
    return td;
  }
  function tideSunLine(sun) {
    if (!sun || !sun.sunrise) return '';
    return '<div class="tide-sun">🌅 일출 ' + escHtml(sun.sunrise) + (sun.sunset ? ' · 🌇 일몰 ' + escHtml(sun.sunset) : '') + '</div>';
  }
  function tideCardHTML(td) {
    var srcBadge = td.khoa ? '<span class="tide-src">🏛️ 국립해양조사원 공식</span>' : '';
    var badge = td.lunar
      ? '<span class="tide-lunar" title="' + escHtml('음력 ' + td.lunar.month + '월 ' + td.lunar.day + '일 · ' + koreanTideName(td.lunar.day)) + '">' + escHtml(lunarBadgeText(td.lunar)) + '</span>'
      : '<span class="tide-lunar dim">음력 물때 정보 없음</span>';
    var head = '<div class="tide-top"><span class="tide-title">🌊 물때 · 만조·간조</span>' + srcBadge + badge + '</div>';
    var noteTxt = td.khoa
      ? '국립해양조사원 공식 조석예보 기준 (가장 가까운 관측소: ' + td.khoa.stationName + ')'
      : TIDE_DISCLAIMER;
    var note = '<div class="tide-note">' + escHtml(noteTxt) + '</div>';
    if (td.long) {
      return head + '<div class="tide-long">' + escHtml(TIDE_LONG_MSG) + '</div>' + tideSunLine(td.sun) + note;
    }
    if (td.noSea || !td.extrema.length) {
      var msg = td.noSea ? '이 위치의 만조·간조 예보가 없어요 (음력 물때만 표시)' : '이 날짜는 뚜렷한 만조·간조가 없어요';
      return head + '<div class="tide-long">' + escHtml(msg) + '</div>' + tideSunLine(td.sun) + note;
    }
    var chips = '';
    for (var i = 0; i < td.extrema.length; i++) {
      var e = td.extrema[i];
      chips += '<span class="tchip ' + e.type + '"><i class="tdot"></i>' + (e.type === 'high' ? '만조' : '간조') + ' <b>' + escHtml(e.hhmm) + '</b></span>';
    }
    var flowHtml = '';
    if (td.flow) {
      var f = td.flow;
      var nextTxt = '';
      if (f.next) {
        var dayTag = (f.next.date !== td.date) ? '내일 ' : '';
        nextTxt = '<span class="tflow-next">' + escHtml('다음 ' + dayTag + (f.next.type === 'high' ? '만조' : '간조') + ' ' + f.next.hhmm + ' · ' + fmtDur(f.untilMin) + ' 후') + '</span>';
      }
      flowHtml = '<div class="tide-flow"><span class="tflow ' + (f.rising ? 'rising' : 'falling') + '">' + (f.rising ? '🔼' : '🔽') + ' ' + f.label + '</span>' + nextTxt + '</div>';
    }
    return head +
      '<div class="tide-chips">' + chips + '</div>' +
      (td.spark ? '<div class="tide-sparkwrap">' + td.spark + '</div>' : '') +
      flowHtml + tideSunLine(td.sun) + note;
  }
  function setTideCard(td) {
    if (!shTide) return;
    if (!td) { shTide.hidden = true; shTide.innerHTML = ''; shTide.className = 'tide-card'; return; }
    shTide.hidden = false;
    shTide.className = 'tide-card' + (td.long || td.noSea ? ' long' : '');
    shTide.innerHTML = tideCardHTML(td);
  }

  function accSum(arr, hour) {
    if (!arr || !arr.length) return NaN;
    var s = 0, n = 0, end = Math.min(arr.length - 1, hour + 23);
    for (var i = hour; i <= end; i++) { var v = arr[i]; if (v === v) { s += v; n++; } }
    return n >= Math.min(6, end - hour + 1) ? s : NaN;
  }

  function windAt(fc, idx) {
    if (!fc) return { sp: NaN, dir: NaN };
    var a = ALT_INFO[state.alt] || ALT_INFO['10m'];
    var spArr = fc[a.ws], dArr = fc[a.wd];
    return { sp: spArr ? spArr[idx] : NaN, dir: dArr ? dArr[idx] : NaN };
  }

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
    /* ☀️ 라이트 모드: Windy처럼 색 구분은 선명하게 유지하되 alpha를 약간 낮춰(×0.90, 최대 0.76) 눈부심을 덜어낸다.
       🌙 다크 모드: 색을 꽉 채워(×1.04, 최대 0.92) 어두운 타일 위에서도 선명하게. */
    var light = isLightTheme();
    var cacheKey = varKey + (light ? '|light' : '|dark');
    if (lutCache[cacheKey]) return lutCache[cacheKey];
    var stops = PALETTES[VARS[varKey].palette];
    var lut = new Uint8ClampedArray(256 * 4);
    for (var i = 0; i < 256; i++) {
      var c = paletteAt(stops, i / 255);
      var r = c[0], g = c[1], b = c[2], a = c[3];
      if (light) {
        a = Math.min(0.76, a * 0.90);
      } else {
        a = Math.min(0.92, a * 1.04);
      }
      lut[i * 4] = Math.round(r); lut[i * 4 + 1] = Math.round(g); lut[i * 4 + 2] = Math.round(b); lut[i * 4 + 3] = a * 255;
    }
    lutCache[cacheKey] = lut;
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
  /* Windy-style streamlines: 반투명 흰색(다크)/연회색-흰색(라이트·상세지도) 유선, 풍속이 셀수록 더 밝고 긴 줄기 */
  var P_COLOR_LUT = (function () {
    var arr = [];
    for (var i = 0; i < 64; i++) {
      var f = i / 63;
      arr.push('rgba(255,255,255,' + (0.32 + f * 0.56).toFixed(2) + ')');
    }
    return arr;
  })();
  var P_DARK_LUT = (function () {
    var arr = [];
    for (var i = 0; i < 64; i++) {
      var f = i / 63;
      arr.push('rgba(247,250,255,' + (0.42 + f * 0.50).toFixed(2) + ')');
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
      minZoom: 3,
      maxZoom: 15,
      zoomSnap: 0.25,
      zoomDelta: 0.5,
      worldCopyJump: true,
      zoomControl: false,
      attributionControl: true,
      preferCanvas: true
    });
    map.attributionControl.setPrefix(false);
    L.control.zoom({ position: 'topright' }).addTo(map);

    /* Label-free basemap (CartoDB dark_nolabels now needs an API key; Esri Gray Base is key-free).
       🌙 dark theme: Esri Dark Gray Base · ☀️ light theme: Esri Light Gray Base (밝고 깔끔한 지도). */
    var esriAttr = 'Tiles &copy; <a href="https://www.esri.com/" target="_blank" rel="noopener">Esri</a> · Weather <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a> · Radar <a href="https://www.rainviewer.com/" target="_blank" rel="noopener">RainViewer</a>';
    baseLayer = L.tileLayer(isLightTheme() ? BASE_URL_LIGHT : BASE_URL_DARK, {
      minZoom: 3, maxZoom: 18, attribution: esriAttr
    }).addTo(map);

    /* 🗺️ 해안선·국경선 라인워크: 히트맵보다 위(255)에 같은 Esri Light Gray 타일을 multiply로 겹쳐
       바람 색 위에서도 해안선·국경선이 선명한 어두운 얇은 선으로 칼같이 드러나게 한다. */
    map.createPane('linePane');
    var linePane = map.getPane('linePane');
    linePane.style.zIndex = 255; linePane.style.pointerEvents = 'none';
    lineLayer = L.tileLayer(BASE_URL_LIGHT, { minZoom: 3, maxZoom: 18, pane: 'linePane', opacity: 1 }).addTo(map);

    /* Panes (bottom → top) */
    map.createPane('detailPane'); map.getPane('detailPane').style.zIndex = 210; map.getPane('detailPane').style.pointerEvents = 'none';
    map.createPane('radarPane'); map.getPane('radarPane').style.zIndex = 220; map.getPane('radarPane').style.pointerEvents = 'none';
    map.createPane('heatPane'); map.getPane('heatPane').style.zIndex = 250; map.getPane('heatPane').style.pointerEvents = 'none';
    /* 제주 전용 해안선 전용 팬 — 제주 뷰(jeju-focus)일 때만 CSS로 표시/숨김 */
    map.createPane('coastPane'); map.getPane('coastPane').style.zIndex = 420; map.getPane('coastPane').style.pointerEvents = 'none';
    map.createPane('particlePane'); map.getPane('particlePane').style.zIndex = 300; map.getPane('particlePane').style.pointerEvents = 'none';
    map.createPane('isobarPane'); map.getPane('isobarPane').style.zIndex = 320; map.getPane('isobarPane').style.pointerEvents = 'none';
    map.createPane('diveptPane'); map.getPane('diveptPane').style.zIndex = 640; /* 주요 지점 배지(markerPane 600)보다 항상 위 */

    /* Windy-style Outdoor detail map at zoom >= 12: free OpenStreetMap tiles (roads, terrain, Korean town labels).
       Added to the map only while detailMode is on, so no OSM tile requests happen at wide zoom. */
    osmLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      pane: 'detailPane', minZoom: 12, maxZoom: 19, maxNativeZoom: 19, opacity: 1, crossOrigin: false,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'
    });

    heatCanvas = L.DomUtil.create('canvas', 'jw-canvas');
    particleCanvas = L.DomUtil.create('canvas', 'jw-canvas');
    isobarCanvas = L.DomUtil.create('canvas', 'jw-canvas');
    [heatCanvas, particleCanvas, isobarCanvas].forEach(function (c) {
      c.style.position = 'absolute'; c.style.left = '0'; c.style.top = '0'; c.style.pointerEvents = 'none';
    });
    map.getPane('heatPane').appendChild(heatCanvas);
    map.getPane('particlePane').appendChild(particleCanvas);
    map.getPane('isobarPane').appendChild(isobarCanvas);
    heatCtx = heatCanvas.getContext('2d');
    isobarCtx = isobarCanvas.getContext('2d');

    /* Crisp Jeju coastline: soft outer glow + shoreline. Colors follow the theme
       (dark: glowing cyan on dark tiles · light: deep navy/slate on bright tiles). */
    var cs0 = coastStylesFor(state.theme);
    coastLayers = [];
    /* 제주 전용 외곽선: coastPane에 그려 제주 뷰(zoom>=9 & 제주 영역)일 때만 CSS로 표시 */
    function addCoast(ring, st, kind) {
      var opts = {};
      for (var kk in st) opts[kk] = st[kk];
      opts.pane = 'coastPane';
      return L.polygon(ring, opts).addTo(map);
    }
    if (window.JEJU_GEO.island && window.JEJU_GEO.island[0]) {
      coastLayers.push({ kind: 'glow', layer: addCoast(window.JEJU_GEO.island[0], cs0.glow, 'glow') });
      coastLayers.push({ kind: 'coast', layer: addCoast(window.JEJU_GEO.island[0], cs0.coast, 'coast') });
    }
    (window.JEJU_GEO.islets || []).forEach(function (ring) {
      coastLayers.push({ kind: 'isletGlow', layer: addCoast(ring, cs0.isletGlow, 'isletGlow') });
      coastLayers.push({ kind: 'islet', layer: addCoast(ring, cs0.islet, 'islet') });
    });

    /* Subtle Korean geographic labels around Jeju */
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

    pickMarker = L.circleMarker([33.36, 126.53], { radius: 7, color: '#ffffff', weight: 2.5, fillColor: '#38d5ff', fillOpacity: 0.95, interactive: false, pane: 'markerPane' });

    initDivePoints();

    map.on('movestart zoomstart', function () {
      isMapMoving = true;
      suspendCanvasLayers();
    });
    map.on('move zoom', function () {
      positionCanvases();
      if (!isMapMoving) { scheduleHeat(); scheduleIsobar(); scheduleBadgeLayout(); scheduleDivePointLayout(); }
    });
    map.on('moveend zoomend', function () {
      setZoomFar();
      if (isMapMoving) {
        isMapMoving = false; /* zoomend fires before moveend: resume exactly once when motion ends */
        resumeCanvasLayers();
      }
      positionCanvases();
      scheduleHeat(); scheduleIsobar(); scheduleBadgeLayout(); scheduleDivePointLayout();
      if (data && state.mapReady) {
        /* 새 뷰포트 데이터가 오기 전이라도 화면에 보여야 할 도시 배지를 먼저 띄운다 */
        syncProvisionalBadges();
        scheduleViewLoad(VIEW_DEBOUNCE_MS);
      }
    });
    map.on('click', function (e) {
      /* 세부 다이빙 포인트가 보일 때는 주요 지점(범섬 등)보다 세부 포인트를 항상 우선 연다 */
      var ndp = nearestDivePointAt(e.latlng, 26);
      if (ndp) { openDivePointDetail(ndp.id); return; }
      openCoordDetail(e.latlng.lat, e.latlng.lng, null, null);
    });
    state.mapReady = true;
    window.__jw = {
      map: map,
      get data() { return data; },
      get state() { return state; },
      get isMoving() { return isMapMoving; },
      get detailMode() { return detailMode; },
      get layers() { return { base: baseLayer, osm: osmLayer, radar: radarLayer, line: lineLayer }; },
      get canvases() { return { heat: heatCanvas, particle: particleCanvas, isobar: isobarCanvas }; },
      get wideReady() { return wideIsFresh(); },
      get wideData() { return wideData; },
      get provBadges() { var o = []; for (var pi = 0; pi < badges.length; pi++) if (badges[pi].prov) o.push(badges[pi].place.id); return o; },
      get viewDebounceMs() { return VIEW_DEBOUNCE_MS; },
      get viewCacheSize() { return viewCache.size; },
      get particleCount() { return particles.length; },
      diveEvaluate: diveEvaluate,
      detailIsLand: detailIsLand,
      nearestDivePointAt: nearestDivePointAt,
      isSeaSpotPlace: isSeaSpotPlace,
      tideEvaluate: tideEvaluate,
      extractTideExtrema: extractTideExtrema,
      lunarDateFor: lunarDateFor,
      koreanTideName: koreanTideName,
      khoaStationFor: khoaStationFor,
      parseKhoaTide: parseKhoaTide,
      hasKhoaKey: function () { return !!getKhoaKey(); },
      khoaCacheSize: function () { return khoaCache.size; },
      openCoordDetail: openCoordDetail,
      openDivePointDetail: openDivePointDetail,
      jumpToDivePoint: jumpToDivePoint,
      toggleDivePoints: toggleDivePoints,
      divePointById: divePointById,
      get divePoints() { return DIVE_POINTS; },
      get diveMarkers() { return diveMarkers; },
      get diveLayout() { return lastDiveLayout; },
      get theme() { return state.theme; },
      setTheme: setTheme,
      get jejuFocus() { return map.getContainer().classList.contains('jeju-focus'); },
      get boholFocus() { return map.getContainer().classList.contains('bohol-focus'); },
      get region() { return viewRegion(); },
      isJejuView: isJejuView,
      isBoholView: isBoholView,
      viewRegion: viewRegion,
      setRegion: setRegion,
      fitKorea: fitKorea,
      fitJeju: fitJeju,
      fitBohol: fitBohol,
      get jejuDivePoints() { return JEJU_DIVE_POINTS; },
      get boholDivePoints() { return BOHOL_DIVE_POINTS; },
      lutAlpha: function (varKey) {
        var l = getLUT(varKey || state.varKey);
        var mn = 255, mx = 0, sum = 0, chroma = 0, n = l.length / 4;
        for (var i = 0; i < l.length; i += 4) {
          if (l[i + 3] < mn) mn = l[i + 3]; if (l[i + 3] > mx) mx = l[i + 3]; sum += l[i + 3];
          chroma += Math.max(l[i], l[i + 1], l[i + 2]) - Math.min(l[i], l[i + 1], l[i + 2]);
        }
        return { min: +(mn / 255).toFixed(3), max: +(mx / 255).toFixed(3), avg: +(sum / n / 255).toFixed(3), chroma: +(chroma / n / 255).toFixed(3) };
      },
      divePointMinZoom: DIVE_POINT_MIN_ZOOM
    };
    map.getContainer().classList.toggle('theme-light', isLightTheme());
  }

  /* =========================================================
   *  ☀️ Light / 🌙 Dark theme
   *  기본 = ☀️ 라이트 (localStorage jejuWind.theme.v1 미설정 시 light, 'dark' 저장 시만 dark 유지)
   *  전환: 상단 원터치 #btnTheme(☀️/🌙) ↔ ☰ drawer 상단 #themeSeg 양방향 동기화
   * ========================================================= */
  function isLightTheme() { return state.theme !== 'dark'; }
  function readSavedTheme() {
    try {
      var t = localStorage.getItem(THEME_KEY);
      if (t === 'dark') return 'dark';
    } catch (e) {}
    return 'light';
  }
  function coastStylesFor(theme) {
    var light = theme === 'light';
    /* 해안선은 라이트·다크 모두 흰 케이싱 + 어두운 얇은 선으로 통일해 육지와 바다를 칼같이 구분 */
    return {
      glow: light ? { color: '#ffffff', weight: 5, opacity: 0.55, fill: false, interactive: false }
                  : { color: '#ffffff', weight: 5, opacity: 0.30, fill: false, interactive: false },
      coast: light ? { color: 'rgba(10,26,48,0.96)', weight: 1.6, opacity: 1, fillColor: '#2a5b96', fillOpacity: 0.05, interactive: false }
                   : { color: 'rgba(8,18,34,0.95)', weight: 1.6, opacity: 1, fillColor: '#6fc8ff', fillOpacity: 0.045, interactive: false },
      isletGlow: light ? { color: '#ffffff', weight: 3, opacity: 0.45, fill: false, interactive: false }
                       : { color: '#ffffff', weight: 3, opacity: 0.25, fill: false, interactive: false },
      islet: light ? { color: 'rgba(10,26,48,0.94)', weight: 1.15, opacity: 1, fillColor: '#2a5b96', fillOpacity: 0.05, interactive: false }
                   : { color: 'rgba(8,18,34,0.92)', weight: 1.15, opacity: 1, fillColor: '#6fc8ff', fillOpacity: 0.045, interactive: false }
    };
  }
  function updateThemeUI() {
    var light = state.theme !== 'dark';
    document.documentElement.setAttribute('data-theme', light ? 'light' : 'dark');
    document.documentElement.classList.toggle('theme-light', light);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', light ? '#eef3f8' : '#070d18');
    var sb = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
    if (sb) sb.setAttribute('content', light ? 'default' : 'black-translucent');
    if (themeSeg) {
      var btns = themeSeg.querySelectorAll('.tseg-btn');
      for (var i = 0; i < btns.length; i++) {
        var on = btns[i].dataset.theme === state.theme;
        btns[i].classList.toggle('active', on);
        btns[i].setAttribute('aria-selected', on ? 'true' : 'false');
      }
    }
    if (btnTheme) {
      var nextLabel = light ? '다크 모드로 전환' : '라이트 모드로 전환';
      btnTheme.textContent = light ? '☀️' : '🌙';
      btnTheme.setAttribute('data-theme-current', light ? 'light' : 'dark');
      btnTheme.setAttribute('aria-label', nextLabel);
      btnTheme.title = nextLabel;
    }
  }
  function applyThemeToMap() {
    var light = isLightTheme();
    if (map) map.getContainer().classList.toggle('theme-light', light);
    if (baseLayer) baseLayer.setUrl(light ? BASE_URL_LIGHT : BASE_URL_DARK);
    var cs = coastStylesFor(state.theme);
    for (var i = 0; i < coastLayers.length; i++) {
      var c = coastLayers[i];
      var st = c.kind === 'glow' ? cs.glow : c.kind === 'coast' ? cs.coast : c.kind === 'isletGlow' ? cs.isletGlow : cs.islet;
      c.layer.setStyle(st);
    }
    if (pickMarker) pickMarker.setStyle({ color: light ? '#0b1b33' : '#ffffff' });
    if (map && data) { scheduleHeat(); scheduleIsobar(); resetParticles(); }
  }
  function setTheme(theme, opts) {
    var t = theme === 'light' ? 'light' : 'dark';
    var changed = t !== state.theme;
    state.theme = t;
    try { localStorage.setItem(THEME_KEY, t); } catch (e) {}
    updateThemeUI();
    if (map) applyThemeToMap();
    if (changed && !(opts && opts.silent)) toast(t === 'light' ? '☀️ 라이트 모드로 전환했어요' : '🌙 다크 모드로 전환했어요', 1800);
    return t;
  }
  function initTheme() {
    state.theme = readSavedTheme();
    updateThemeUI();
  }

  /* Zoom >= 12: bright OpenStreetMap detail layer on, Esri dark base faded out, heatmap softened.
     Zoom < 12: Esri dark base + full heatmap + glowing white particles. */
  function updateDetailMode(on) {
    if (!map || detailMode === on) return;
    detailMode = on;
    var cont = map.getContainer();
    cont.classList.toggle('detail-on', on);
    if (on) {
      if (baseLayer) baseLayer.setOpacity(0);
      if (osmLayer && !map.hasLayer(osmLayer)) {
        osmLayer.setOpacity(0);
        osmLayer.addTo(map);
        requestAnimationFrame(function () { if (detailMode && osmLayer) osmLayer.setOpacity(1); });
      } else if (osmLayer) {
        osmLayer.setOpacity(1);
      }
    } else {
      if (baseLayer) baseLayer.setOpacity(1);
      if (osmLayer && map.hasLayer(osmLayer)) map.removeLayer(osmLayer);
    }
  }
  function setZoomFar() {
    if (!map) return;
    var z = map.getZoom();
    var far = z < 7.25;
    map.getContainer().classList.toggle('zoomfar', far);
    updateJejuFocus();
    updateDetailMode(z >= 12);
    updateDivePointMode();
  }

  /* =========================================================
   *  🇰🇷 전국 / 🏝️ 제주 뷰 모드
   *  zoom >= 9 이고 화면 중심이 제주 영역이면 '제주 모드(jeju-focus)':
   *    제주 외곽선·지명(한라산/제주 남부 해역)·세부 다이빙 포인트 표시, 타이틀 'Dive Weather · 제주'
   *  그 밖(전국 뷰, korea-view):
   *    제주 외곽선·지명 숨김, 타이틀 'Dive Weather · 전국', 주요 도시 배지 + 전국 최대 풍속 요약
   * ========================================================= */
  var JEJU_VIEW_MIN_ZOOM = 9;
  var KOREA_BOUNDS = [[33.0, 125.4], [38.72, 131.2]]; /* 제주~울릉도 포함 대한민국 전체 */
  function isJejuView() {
    if (!map) return false;
    if (map.getZoom() < JEJU_VIEW_MIN_ZOOM - 1e-6) return false;
    var c = map.getCenter();
    return c.lat >= 32.5 && c.lat <= 34.5 && c.lng >= 125.2 && c.lng <= 128.1;
  }
  function updateJejuFocus() {
    if (!map) return;
    var cont = map.getContainer();
    var bf = isBoholView();
    var jf = !bf && isJejuView();
    var vr = bf ? 'bohol' : (jf ? 'jeju' : 'kr');
    cont.classList.toggle('jeju-focus', jf);
    cont.classList.toggle('bohol-focus', bf);
    cont.classList.toggle('korea-view', !jf && !bf);
    if (brandTitle) {
      var title = bf ? 'Dive Weather · 보홀' : (jf ? 'Dive Weather · 제주' : 'Dive Weather · 전국');
      if (brandTitle.textContent !== title) brandTitle.textContent = title;
      var docTitle = title + ' — 무료 실시간 해양기상 지도';
      if (document.title !== docTitle) document.title = docTitle;
    }
    if (regionSeg) {
      var rb = regionSeg.querySelectorAll('button[data-region]');
      for (var i = 0; i < rb.length; i++) {
        var on = rb[i].dataset.region === vr;
        rb[i].classList.toggle('active', on);
        rb[i].setAttribute('aria-selected', on ? 'true' : 'false');
      }
    }
    if (state.viewRegion !== vr) {
      state.viewRegion = vr;
      renderDivePtsList();
    }
    scheduleBadgeLayout();
  }
  function mapPadForFit() {
    var size = map.getSize();
    var top = layerWrap ? Math.ceil(layerWrap.getBoundingClientRect().bottom) + 10 : 150;
    var bottom = dockEl ? Math.ceil(dockEl.getBoundingClientRect().height) + 16 : 210;
    if (top + bottom > size.y - 110) bottom = Math.max(110, size.y - top - 110);
    return { top: top, bottom: bottom };
  }
  function fitJeju(opts) {
    if (!map) return;
    var pad = mapPadForFit();
    var bounds = L.latLngBounds([33.075, 126.10], [33.62, 127.03]);
    map.fitBounds(bounds, {
      paddingTopLeft: L.point(14, pad.top),
      paddingBottomRight: L.point(14, pad.bottom),
      animate: false
    });
    var minZ = (opts && opts.minZoom) || 9;
    if (map.getZoom() < minZ - 1e-6) map.setView(bounds.getCenter(), minZ, { animate: false });
    setZoomFar();
  }
  function fitKorea() {
    if (!map) return;
    var pad = mapPadForFit();
    map.fitBounds(L.latLngBounds(KOREA_BOUNDS[0], KOREA_BOUNDS[1]), {
      paddingTopLeft: L.point(10, pad.top),
      paddingBottomRight: L.point(10, pad.bottom),
      animate: false
    });
    if (map.getZoom() > 7.75) map.setZoom(7.75, { animate: false });
    setZoomFar();
  }
  /* 🇵🇭 보홀: 팡라오·발리카삭·파밀라칸 14곳이 한 화면에 모두 들어오는 범위(약 zoom 11) */
  function fitBohol(opts) {
    if (!map) return;
    var pad = mapPadForFit();
    var bounds = L.latLngBounds(BOHOL_FIT_BOUNDS[0], BOHOL_FIT_BOUNDS[1]);
    map.fitBounds(bounds, {
      paddingTopLeft: L.point(8, pad.top),
      paddingBottomRight: L.point(8, pad.bottom),
      animate: false
    });
    var maxZ = (opts && opts.maxZoom) || 12;
    if (map.getZoom() > maxZ + 1e-6) map.setView(bounds.getCenter(), maxZ, { animate: false });
    setZoomFar();
  }
  function setRegion(region) {
    if (!map) return;
    closeDrawer();
    stopPlay(); stopRadarPlay();
    setDetail(null); markActiveBadge(null);
    state.diveZone = 'all'; /* 지역을 바꾸면 레이어 서랍의 권역 필터도 전체로 */
    if (region === 'bohol') {
      fitBohol();
      toggleDivePoints(true);
      updateJejuFocus();
      updateDivePointMode();
      toast('🇵🇭 보홀 상세 보기 · 팡라오·발리카삭·파밀라칸 다이빙 포인트 14곳', 2400);
    } else if (region === 'jeju') {
      fitJeju({ minZoom: 10 });
      toggleDivePoints(true);
      updateJejuFocus();
      updateDivePointMode();
      toast('🏝️ 제주 상세 보기 · 제주 외곽선과 연안 다이빙 포인트까지 표시합니다', 2200);
    } else {
      fitKorea();
      updateJejuFocus();
      updateDivePointMode();
      toast('🇰🇷 대한민국 전국 보기', 1800);
    }
    renderDivePtsList();
  }

  function positionCanvases() {
    if (!map || !heatCanvas) return;
    var tl = map.containerPointToLayerPoint([0, 0]);
    L.DomUtil.setPosition(heatCanvas, tl);
    L.DomUtil.setPosition(particleCanvas, tl);
    L.DomUtil.setPosition(isobarCanvas, tl);
  }

  function clearMapCanvas(canvas, ctx) {
    if (!canvas || !ctx) return;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
  }
  /* Called on movestart/zoomstart: wipe trails and hide overlay layers so the map never smears or ghosts. */
  function suspendCanvasLayers() {
    clearMapCanvas(heatCanvas, heatCtx);
    clearMapCanvas(particleCanvas, particleCtx);
    clearMapCanvas(isobarCanvas, isobarCtx);
    if (heatCanvas) heatCanvas.style.visibility = 'hidden';
    if (particleCanvas) particleCanvas.style.visibility = 'hidden';
    if (isobarCanvas) isobarCanvas.style.visibility = 'hidden';
    lastFrameTs = 0;
  }
  /* Called on moveend/zoomend: re-sync canvas size/origin, respawn particles inside the new viewport, redraw. */
  function resumeCanvasLayers() {
    if (heatCanvas) heatCanvas.style.visibility = '';
    if (particleCanvas) particleCanvas.style.visibility = '';
    if (isobarCanvas) isobarCanvas.style.visibility = '';
    resizeCanvases();
    resetParticles();
    lastFrameTs = 0;
  }

  /* =========================================================
   *  Data URLs / fetch
   * ========================================================= */
  function forecastUrl(coords) {
    var la = coords.map(function (c) { return c.lat.toFixed(4); }).join(',');
    var lo = coords.map(function (c) { return c.lon.toFixed(4); }).join(',');
    var el = coords.map(function () { return '10'; }).join(',');
    return 'https://api.open-meteo.com/v1/forecast?latitude=' + la + '&longitude=' + lo + '&hourly=' + FC_HOURLY + '&daily=' + FC_DAILY + '&forecast_days=14&timezone=Asia%2FSeoul&wind_speed_unit=ms&elevation=' + el;
  }
  function marineUrl(coords) {
    var la = coords.map(function (c) { return c.lat.toFixed(4); }).join(',');
    var lo = coords.map(function (c) { return c.lon.toFixed(4); }).join(',');
    return 'https://marine-api.open-meteo.com/v1/marine?latitude=' + la + '&longitude=' + lo + '&hourly=' + MA_HOURLY + '&forecast_days=10&timezone=Asia%2FSeoul';
  }
  function airQualityUrl(coords) {
    var la = coords.map(function (c) { return c.lat.toFixed(4); }).join(',');
    var lo = coords.map(function (c) { return c.lon.toFixed(4); }).join(',');
    return 'https://air-quality-api.open-meteo.com/v1/air-quality?latitude=' + la + '&longitude=' + lo + '&hourly=' + AQ_HOURLY + '&forecast_days=5&timezone=Asia%2FSeoul';
  }
  function ensembleUrl(coords) {
    var la = coords.map(function (c) { return c.lat.toFixed(4); }).join(',');
    var lo = coords.map(function (c) { return c.lon.toFixed(4); }).join(',');
    var el = coords.map(function () { return '10'; }).join(',');
    return 'https://ensemble-api.open-meteo.com/v1/ensemble?latitude=' + la + '&longitude=' + lo + '&hourly=wind_speed_10m,wind_direction_10m,temperature_2m,precipitation&forecast_days=30&models=gfs_seamless&timezone=Asia%2FSeoul&wind_speed_unit=ms&elevation=' + el;
  }
  function ensemblePointUrl(lat, lon) {
    return 'https://ensemble-api.open-meteo.com/v1/ensemble?latitude=' + lat.toFixed(4) + '&longitude=' + lon.toFixed(4) + '&hourly=wind_speed_10m,wind_direction_10m,temperature_2m,precipitation&forecast_days=30&models=gfs_seamless&timezone=Asia%2FSeoul&wind_speed_unit=ms&elevation=10';
  }

  function fetchJson(url, timeoutMs, outerSignal) {
    var ctl = new AbortController();
    if (outerSignal && outerSignal.aborted) {
      var ae = new Error('Aborted'); ae.name = 'AbortError';
      return Promise.reject(ae);
    }
    var onOuter = null;
    if (outerSignal) {
      onOuter = function () { try { ctl.abort(); } catch (e) {} };
      outerSignal.addEventListener('abort', onOuter, { once: true });
    }
    function cleanup() {
      clearTimeout(t);
      if (outerSignal && onOuter) outerSignal.removeEventListener('abort', onOuter);
    }
    var t = setTimeout(function () { ctl.abort(); }, timeoutMs || 30000);
    return fetch(url, { signal: ctl.signal, cache: 'no-store' }).then(function (r) {
      if (!r.ok) {
        cleanup();
        var err = new Error('HTTP ' + r.status);
        err.status = r.status;
        throw err;
      }
      return r.json().then(function (j) { cleanup(); return j; }, function (e) { cleanup(); throw e; });
    }, function (err) { cleanup(); throw err; });
  }

  /* Promise.allSettled equivalent: one failed sub-request must never reject the whole batch. */
  function allSettled(list) {
    return Promise.all(list.map(function (p) {
      return Promise.resolve(p).then(function (v) { return { ok: true, value: v }; }, function (e) { return { ok: false, reason: e }; });
    }));
  }

  function toF32(arr) {
    if (!arr) return new Float32Array(0);
    var o = new Float32Array(arr.length);
    for (var i = 0; i < arr.length; i++) { var v = arr[i]; o[i] = (v == null) ? NaN : +v; }
    return o;
  }
  function newFcPoint(h, daily) {
    var wc = new Uint8Array(0);
    if (h.weather_code) { wc = new Uint8Array(h.weather_code.length); for (var i = 0; i < wc.length; i++) { var v = h.weather_code[i]; wc[i] = (v == null) ? 255 : v; } }
    return {
      ws: toF32(h.wind_speed_10m), wd: toF32(h.wind_direction_10m), wg: toF32(h.wind_gusts_10m),
      t2: toF32(h.temperature_2m), pr: toF32(h.precipitation), pp: toF32(h.precipitation_probability), wc: wc,
      cc: toF32(h.cloud_cover), msl: toF32(h.pressure_msl),
      ws850: toF32(h.wind_speed_850hPa), wd850: toF32(h.wind_direction_850hPa),
      ws500: toF32(h.wind_speed_500hPa), wd500: toF32(h.wind_direction_500hPa),
      sr: (daily && daily.sunrise && daily.sunrise.length) ? daily.sunrise.slice() : null,
      ss: (daily && daily.sunset && daily.sunset.length) ? daily.sunset.slice() : null
    };
  }
  function newMaPoint(h) {
    return {
      wh: toF32(h.wave_height), wdir: toF32(h.wave_direction), wp: toF32(h.wave_period),
      sh: toF32(h.swell_wave_height), sdir: toF32(h.swell_wave_direction), sp: toF32(h.swell_wave_period),
      sst: toF32(h.sea_surface_temperature), sl: toF32(h.sea_level_height_msl)
    };
  }
  function newAqPoint(h) { return { pm10: toF32(h.pm10), pm25: toF32(h.pm2_5) }; }

  /* =========================================================
   *  Dynamic viewport grid + view loading
   * ========================================================= */
  function computeView() {
    var b = map.getBounds();
    var sw = b.getSouthWest(), ne = b.getNorthEast();
    var south = sw.lat, north = ne.lat, west = sw.lng, east = ne.lng;
    if (east - west >= 350) { west = -180; east = 180; }
    else {
      if (west < -180) { west += 360; east += 360; }
      if (east > 180) { west -= 360; east -= 360; }
      west = Math.max(-180, west); east = Math.min(180, east);
    }
    south = Math.max(-80, south); north = Math.min(80, north);
    if (north - south < 0.02) { var cl = (north + south) / 2; south = cl - 0.01; north = cl + 0.01; }
    if (east - west < 0.02) { var cg = (east + west) / 2; west = cg - 0.01; east = cg + 0.01; }
    var padLat = (north - south) * 0.08, padLon = (east - west) * 0.08;
    var s2 = Math.max(-80, south - padLat), n2 = Math.min(80, north + padLat);
    var w2 = Math.max(-180, west - padLon), e2 = Math.min(180, east + padLon);
    var lats = [], lons = [], i;
    for (i = 0; i < GRID_ROWS; i++) lats.push(round4(s2 + (n2 - s2) * i / (GRID_ROWS - 1)));
    for (i = 0; i < GRID_COLS; i++) lons.push(round4(w2 + (e2 - w2) * i / (GRID_COLS - 1)));

    var pLat = (north - south) * 0.05, pLon = (east - west) * 0.05;
    var places = CATALOG.filter(function (p) {
      return p.lat >= south - pLat && p.lat <= north + pLat && p.lon >= west - pLon && p.lon <= east + pLon;
    });
    places.sort(function (a, b2) { return a.prio - b2.prio; });
    var coords = [];
    for (var a = 0; a < GRID_ROWS; a++) for (var b3 = 0; b3 < GRID_COLS; b3++) coords.push({ lat: lats[a], lon: lons[b3] });
    var gridN = coords.length;
    places.forEach(function (p) { coords.push({ lat: p.lat, lon: p.lon }); });
    var sig = lats.map(function (x) { return x.toFixed(3); }).join(',') + '|' + lons.map(function (x) { return x.toFixed(3); }).join(',') + '|' + places.map(function (p) { return p.id; }).join(',');
    return {
      lats: lats, lons: lons, nlat: GRID_ROWS, nlon: GRID_COLS, gridN: gridN, coords: coords, places: places, sig: sig,
      bounds: { south: south, north: north, west: west, east: east },
      cover: { south: s2, north: n2, west: w2, east: e2 }
    };
  }

  /* A small pan/zoom that stays inside the loaded grid (padded 8%) and adds no new places needs no network fetch. */
  function isCoveredByData(v) {
    if (!data || !data.cover) return false;
    var cov = data.cover, b = v.bounds;
    if (b.south < cov.south + 1e-6 || b.north > cov.north - 1e-6 || b.west < cov.west + 1e-6 || b.east > cov.east - 1e-6) return false;
    for (var i = 0; i < v.places.length; i++) {
      var id = v.places[i].id, found = false;
      for (var j = 0; j < data.places.length; j++) { if (data.places[j].place.id === id) { found = true; break; } }
      if (!found) return false;
    }
    return true;
  }

  function viewCacheGet(sig) {
    var e = viewCache.get(sig);
    if (!e) return null;
    if (Date.now() - e.stamp > VIEW_CACHE_TTL) { viewCache.delete(sig); return null; }
    return e;
  }
  function viewCacheSet(sig, fcRaw, maRaw, aqRaw) {
    viewCache.delete(sig);
    viewCache.set(sig, { stamp: Date.now(), fc: fcRaw, ma: maRaw, aq: aqRaw });
    while (viewCache.size > 6) viewCache.delete(viewCache.keys().next().value);
  }

  function scheduleViewLoad(delay) {
    clearTimeout(viewTimer);
    viewTimer = setTimeout(function () { loadView(false, false); }, delay == null ? VIEW_DEBOUNCE_MS : delay);
  }

  function setViewLoading(on) {
    if (!brandSub) return;
    document.body.dataset.viewLoading = on ? '1' : '0';
    if (on && data) {
      brandSub.textContent = '이 지역 데이터 불러오는 중…';
      /* 이전 화면의 최대 풍속(예: 우도)이 새 지역(전국)에서 남아 있지 않도록 불러오는 중 표시 */
      if (dockNow && !state.radarOn) dockNow.innerHTML = '<b>…</b>화면 데이터 불러오는 중';
    } else {
      updateBrand();
      updateDockNow();
    }
  }

  function marineLastValidOf(nd) {
    var res = {};
    if (!nd.ma) return res;
    var keys = ['wh', 'wp', 'sh', 'sp', 'sst'], times = nd.ma.times, gn = nd.gridN;
    for (var ki = 0; ki < keys.length; ki++) {
      var k = keys[ki], last = -1;
      for (var h = 0; h < times.length; h++) {
        var valid = 0;
        for (var i = 0; i < gn; i++) { var v = nd.ma.points[i][k][h]; if (v === v) valid++; }
        if (valid >= Math.max(2, gn * 0.25)) last = h;
      }
      res[k] = last;
    }
    return res;
  }
  function aqLastValidOf(nd) {
    var res = {};
    if (!nd.aq) return res;
    var keys = ['pm10', 'pm25'], times = nd.aq.times, gn = nd.gridN;
    for (var ki = 0; ki < keys.length; ki++) {
      var k = keys[ki], last = -1;
      for (var h = 0; h < times.length; h++) {
        var valid = 0;
        for (var i = 0; i < gn; i++) { var v = nd.aq.points[i][k][h]; if (v === v) valid++; }
        if (valid >= Math.max(2, gn * 0.25)) last = h;
      }
      res[k] = last;
    }
    return res;
  }
  function computeFcLastOf(nd) {
    var res = {}, keys = ['ws', 'wd', 'wg', 't2', 'pr', 'pp', 'cc', 'msl', 'ws850', 'wd850', 'ws500', 'wd500'];
    var T = nd.times.length, gn = nd.gridN;
    for (var ki = 0; ki < keys.length; ki++) {
      var k = keys[ki], last = -1;
      for (var h = T - 1; h >= 0; h--) {
        var valid = 0;
        for (var i = 0; i < gn; i++) { var arr = nd.points[i][k]; var v = arr ? arr[h] : NaN; if (v === v) valid++; }
        if (valid >= Math.max(2, gn * 0.25)) { last = h; break; }
      }
      res[k] = last;
    }
    return res;
  }

  function buildViewData(fcRaw, maRaw, aqRaw, v) {
    var coords = v.coords;
    var fcList = Array.isArray(fcRaw) ? fcRaw : [fcRaw];
    if (fcList.length !== coords.length) throw new Error('예보 응답 개수가 맞지 않습니다 (' + fcList.length + '/' + coords.length + ')');
    if (!fcList[0] || !fcList[0].hourly || !fcList[0].hourly.time) throw new Error('예보 응답 형식이 올바르지 않습니다');
    var times = fcList[0].hourly.time;
    var fcPoints = fcList.map(function (p) { return newFcPoint(p.hourly || {}, p.daily || null); });
    var ma = null;
    if (maRaw) {
      var maList = Array.isArray(maRaw) ? maRaw : [maRaw];
      if (maList.length === coords.length && maList[0] && maList[0].hourly && maList[0].hourly.time) ma = { times: maList[0].hourly.time, points: maList.map(function (p) { return newMaPoint(p.hourly || {}); }) };
    }
    var aq = null;
    if (aqRaw) {
      var aqList = Array.isArray(aqRaw) ? aqRaw : [aqRaw];
      if (aqList.length === coords.length && aqList[0] && aqList[0].hourly && aqList[0].hourly.time) aq = { times: aqList[0].hourly.time, points: aqList.map(function (p) { return newAqPoint(p.hourly || {}); }) };
    }
    var nd = {
      times: times, points: fcPoints, gridLats: v.lats, gridLons: v.lons, nlat: v.nlat, nlon: v.nlon, gridN: v.gridN,
      places: v.places.map(function (pl, i) { return { place: pl, pIdx: v.gridN + i }; }),
      ma: ma, aq: aq, viewSig: v.sig, cover: v.cover, ready: true,
      ensStatus: 'pending', splitHour: times.length, maLast: null, fcLast: null, aqLast: null,
      _ensRetried: false, _maMap: null, _aqMap: null
    };
    nd._maMap = ma ? new Map(ma.times.map(function (t, i) { return [t, i]; })) : null;
    nd._aqMap = aq ? new Map(aq.times.map(function (t, i) { return [t, i]; })) : null;
    nd.maLast = marineLastValidOf(nd);
    nd.aqLast = aqLastValidOf(nd);
    nd.fcLast = computeFcLastOf(nd);
    return nd;
  }

  function loadView(isInitial, force) {
    if (!map) return;
    var v = computeView();
    if (!force) {
      if (data && data.viewSig === v.sig) return;
      if (data && isCoveredByData(v)) return; // small pan/zoom still inside the loaded grid — no refetch
    }
    var seq = ++viewSeq;
    clearTimeout(ensTimer);
    if (ensAbort) { try { ensAbort.abort(); } catch (e) {} ensAbort = null; }
    if (viewAbort) { try { viewAbort.abort(); } catch (e) {} viewAbort = null; }
    /* 축소·이동으로 새 격자를 받는 동안 예전 격자 바깥을 채울 동아시아 배경 격자가 없으면 지금이라도 받아 둔다 */
    if (!wideIsFresh() && !wideLoading) ensureWideGrid(false);

    /* 15-minute in-memory cache of viewport grid responses keyed by rounded bounds signature. */
    var cached = force ? null : viewCacheGet(v.sig);
    if (cached) {
      try {
        var ndc = buildViewData(cached.fc, cached.ma, cached.aq, v);
        applyViewData(ndc, isInitial, false);
        return;
      } catch (ec) { console.warn('cached view invalid', ec); viewCache.delete(v.sig); }
    }

    if (isInitial && !data) showLoader(true, '바람·파도 데이터를 불러오는 중…');
    else setViewLoading(true);

    var ctl = new AbortController();
    viewAbort = ctl;
    var sig = ctl.signal;
    var coords = v.coords;
    var fcReq = fetchJson(forecastUrl(coords), 40000, sig);
    var maReq = fetchJson(marineUrl(coords), 40000, sig);
    var aqReq = fetchJson(airQualityUrl(coords), 30000, sig);

    /* v1/forecast is primary; marine / air-quality failing (or 429) must not kill the forecast layer. */
    allSettled([fcReq, maReq, aqReq]).then(function (res) {
      if (seq !== viewSeq) return; // superseded by a newer view load — ignore silently
      if (viewAbort === ctl) viewAbort = null;
      if (ctl.signal.aborted) return;
      var fcRes = res[0], maRes = res[1], aqRes = res[2];
      if (!fcRes.ok) throw fcRes.reason || new Error('forecast failed');
      var fcRaw = fcRes.value;
      var maRaw = maRes.ok ? maRes.value : null;
      var aqRaw = aqRes.ok ? aqRes.value : null;
      if (!maRes.ok) console.warn('marine fetch failed (forecast still shown)', maRes.reason);
      if (!aqRes.ok) console.warn('air-quality fetch failed (forecast still shown)', aqRes.reason);
      var nd = buildViewData(fcRaw, maRaw, aqRaw, v);
      if (maRaw && aqRaw) viewCacheSet(v.sig, fcRaw, maRaw, aqRaw); // only cache complete responses
      applyViewData(nd, isInitial, force);
    }).catch(function (err) {
      if (seq !== viewSeq) return; // superseded — never show an error banner for an aborted fetch
      if (viewAbort === ctl) viewAbort = null;
      if (ctl.signal.aborted) return; // superseded by a newer view load — silent, no error banner
      console.error('view load failed', err);
      setViewLoading(false);
      if (!data) showLoaderError(err);
      else toast('이 지역 예보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.', 3200);
    });
  }

  function applyViewData(nd, isInitial, forceEns) {
    data = nd;
    data.nowIdx = findNowHourIn(nd.times);
    if (state.wantHour == null) state.wantHour = data.nowIdx;
    state.hour = clamp(state.wantHour, 0, nd.times.length - 1);
    fieldCache.clear(); uvCache.clear(); pointCache.clear();
    hourSlider.max = String(nd.times.length - 1);
    hourSlider.value = String(state.hour);
    setSliderPct(state.hour);
    document.body.dataset.viewSig = nd.viewSig;
    document.body.dataset.viewReady = String(++viewReadySeq);

    var tabD = $('tabDaily'); if (tabD) tabD.textContent = '일별 (' + Math.round(nd.times.length / 24) + '일)';
    dayGroups = dayGroupsOf();
    buildDayPills();
    setBadges(nd.places);
    buildSubChips(); updateLayerChips(); updateDrawerUI();
    updateBrand();
    updateTimeUI(); updateLegend(); updateLayoutVars();
    resizeCanvases();
    updateBadges();
    updateDockNow();

    if (state.detail) {
      if (state.detail.placeId) {
        var still = nd.places.some(function (pl) { return pl.place.id === state.detail.placeId; });
        if (!still) setDetail(null); else renderDetail();
      } else if (!state.detail.loading && !state.detail.error) {
        var dd = state.detail;
        if (dd.interpolated) {
          var interp2 = interpolatePointDetail(dd.lat, dd.lon);
          if (interp2) {
            var baseFc = interp2.fc, baseMa = interp2.ma, baseTimes = interp2.times;
            var pc2 = pointCache.get(dd.lat.toFixed(4) + ',' + dd.lon.toFixed(4));
            if (dd.pointLoaded && pc2) {
              baseFc = mergePointFc(baseFc, pc2.fc);
              baseMa = mergePointMa(baseMa, pc2.ma);
              if (pc2.times && pc2.times.length > baseTimes.length) baseTimes = pc2.times.slice();
              if (pc2.ens) {
                baseFc = applyEnsembleToDetailFc(baseFc, pc2.ens.ens, pc2.ens.times, pc2.ens.split);
                baseTimes = pc2.ens.times.slice();
              }
            }
            dd.fc = baseFc; dd.ma = baseMa; dd.times = baseTimes;
          }
        }
        renderDetail();
      }
    }
    setViewLoading(false);
    showLoader(false);

    clearTimeout(ensTimer);
    var cur = data;
    ensTimer = setTimeout(function () { if (data === cur) loadEnsemble(!!forceEns); }, isInitial ? 400 : 1200);
    /* 앱 시작 후 여유 시점(앙상블 요청과 겹치지 않게 1.6초 뒤)에 동아시아 배경 격자를 미리 받아 둔다 */
    if (isInitial && !wideArmed) {
      wideArmed = true;
      setTimeout(function () { if (!wideIsFresh() && !wideLoading) ensureWideGrid(false); }, 1600);
    }
  }

  /* =========================================================
   *  15–30일 앙상블 (IndexedDB 캐시, 3시간 TTL)
   * ========================================================= */
  /* IndexedDB 캐시 v2: 구조 변경(해수면·일출일몰 추가)으로 구버전 캐시를 버리고 새 저장소를 쓴다. */
  var IDB_NAME = 'jeju-wind', IDB_VER = 2, IDB_STORE = 'ens2';
  function ensCacheKeyFor(d) { return 'ens720:v2:' + d.times[0] + ':' + d.viewSig; }

  function idbOpen() {
    return new Promise(function (resolve, reject) {
      if (!window.indexedDB) { reject(new Error('no indexedDB')); return; }
      var rq = indexedDB.open(IDB_NAME, IDB_VER);
      rq.onupgradeneeded = function () {
        var db = rq.result;
        try { if (db.objectStoreNames.contains('ens')) db.deleteObjectStore('ens'); } catch (e) {}
        if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
      };
      rq.onsuccess = function () { resolve(rq.result); };
      rq.onerror = function () { reject(rq.error || new Error('idb error')); };
    });
  }
  function idbGet(key) {
    return idbOpen().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(IDB_STORE, 'readonly');
        var rq = tx.objectStore(IDB_STORE).get(key);
        rq.onsuccess = function () { resolve(rq.result || null); db.close(); };
        rq.onerror = function () { reject(rq.error); db.close(); };
      });
    });
  }
  function idbSet(key, val) {
    return idbOpen().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(val, key);
        tx.oncomplete = function () { resolve(true); db.close(); };
        tx.onerror = function () { reject(tx.error); db.close(); };
      });
    });
  }
  function ensF32(arr, H) {
    var o = new Float32Array(H);
    for (var k = 0; k < H; k++) { var v = arr ? arr[k] : null; o[k] = (v == null) ? NaN : +v; }
    return o;
  }
  function extractEnsemble(list) {
    var times = list[0].hourly.time, H = times.length, points = [];
    for (var i = 0; i < list.length; i++) {
      var h = list[i].hourly;
      points.push({ ws: ensF32(h.wind_speed_10m, H), wd: ensF32(h.wind_direction_10m, H), t2: ensF32(h.temperature_2m, H), pr: ensF32(h.precipitation, H) });
    }
    return { times: times, packed: points };
  }

  function loadEnsemble(force) {
    if (!data) return Promise.resolve();
    if (ensAbort) { try { ensAbort.abort(); } catch (e) {} }
    var ectl = new AbortController();
    ensAbort = ectl;
    data.ensStatus = 'loading';
    updateBrand();
    var curData = data;
    var key = ensCacheKeyFor(data);
    var start = data.times[0];
    var wantPts = data.points.length;

    function useCache() {
      return idbGet(key).then(function (c) {
        if (data !== curData || !c) return false;
        if (c.ver !== IDB_VER) return false;
        if (c.start !== start || !c.times || c.times.length < 720 || !c.points || c.points.length !== wantPts) return false;
        if (!force && (Date.now() - c.stamp) > 3 * 3600 * 1000) return false;
        mergeEnsemble({ times: c.times, packed: c.points });
        return true;
      }, function () { return false; });
    }
    function fetchNet() {
      // rebuild coords in same order as data.points (grid then places)
      var c2 = [];
      for (var a = 0; a < data.nlat; a++) for (var b = 0; b < data.nlon; b++) c2.push({ lat: data.gridLats[a], lon: data.gridLons[b] });
      data.places.forEach(function (pl) { c2.push({ lat: pl.place.lat, lon: pl.place.lon }); });
      return fetchJson(ensembleUrl(c2), 90000, ectl.signal).then(function (raw) {
        if (data !== curData) return true;
        var list = Array.isArray(raw) ? raw : [raw];
        if (list.length !== c2.length) throw new Error('앙상블 응답 개수가 맞지 않습니다 (' + list.length + '/' + c2.length + ')');
        var norm = extractEnsemble(list);
        idbSet(key, { ver: IDB_VER, stamp: Date.now(), start: start, times: norm.times, points: norm.packed }).catch(function () {});
        mergeEnsemble(norm);
        return true;
      });
    }

    var chain = force ? fetchNet().catch(function () { return useCache(); })
      : useCache().then(function (hit) { if (!hit) return fetchNet(); });
    return chain.catch(function (err) {
      if (data !== curData) return;
      if (ectl.signal.aborted) return; // superseded — silent
      console.warn('ensemble fetch failed (14-day forecast still shown)', err);
      if (data.ensStatus === 'loading') {
        data.ensStatus = 'failed';
        updateBrand();
        /* 15~30일 앙상블 실패·429는 조용히 14일까지 표시 (오류 배너 없음) */
        if (!data._ensRetried) {
          data._ensRetried = true;
          setTimeout(function () { if (data === curData) loadEnsemble(false); }, 25000);
        }
      }
    });
  }

  function mergeEnsemble(norm) {
    var baseH = data.times.length; // 14일 = 336시간
    var ensTimes = norm.times;
    var idxMap = new Map();
    for (var j = 0; j < ensTimes.length; j++) idxMap.set(ensTimes[j], j);
    var newTimes = data.times.slice();
    for (var h = baseH; h < ensTimes.length; h++) newTimes.push(ensTimes[h]);
    var N = newTimes.length;
    if (N <= baseH) throw new Error('앙상블 시간 범위가 비어 있습니다');
    var mapIdx = new Int32Array(N); mapIdx.fill(-1);
    for (var h2 = baseH; h2 < N; h2++) { var ej = idxMap.get(newTimes[h2]); if (ej !== undefined) mapIdx[h2] = ej; }

    var pts = data.points;
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i], ep = norm.packed[i];
      var np = {};
      for (var ki = 0; ki < FC_KEYS.length; ki++) {
        var kk = FC_KEYS[ki];
        var arr = new Float32Array(N); arr.fill(NaN);
        if (p[kk] && p[kk].length) arr.set(p[kk]);
        np[kk] = arr;
      }
      var nwc = new Uint8Array(N); nwc.fill(255);
      if (p.wc && p.wc.length) nwc.set(p.wc);
      for (var h3 = baseH; h3 < N; h3++) {
        var m = mapIdx[h3]; if (m < 0) continue;
        var a = ep.ws[m]; if (a === a) np.ws[h3] = a;
        var b = ep.wd[m]; if (b === b) np.wd[h3] = b;
        var c = ep.t2[m]; if (c === c) np.t2[h3] = c;
        var d = ep.pr[m]; if (d === d) np.pr[h3] = d;
      }
      np.wc = nwc;
      np.sr = p.sr || null;
      np.ss = p.ss || null;
      pts[i] = np;
    }
    data.times = newTimes;
    data.splitHour = baseH;
    data.ensStatus = 'ready';
    data.fcLast = computeFcLastOf(data);
    fieldCache.clear(); uvCache.clear();

    state.hour = clamp(state.wantHour != null ? state.wantHour : state.hour, 0, N - 1);
    hourSlider.max = String(N - 1);
    if (!state.radarOn) { hourSlider.value = String(state.hour); setSliderPct(state.hour); }
    var tabD = $('tabDaily'); if (tabD) tabD.textContent = '일별 (' + Math.round(N / 24) + '일)';
    dayGroups = dayGroupsOf();
    buildDayPills();
    updateBrand();
    updateTimeUI(); updateLegend();
    scheduleHeat(); scheduleIsobar();
    updateBadges(); updateDockNow();
    if (state.detail) {
      var dd = state.detail;
      if (!dd.placeId && dd.interpolated && !dd.loading && !dd.error) {
        var interpE = interpolatePointDetail(dd.lat, dd.lon);
        if (interpE) {
          var fE = interpE.fc, mE = interpE.ma;
          if (dd.pointLoaded) {
            var pcE = pointCache.get(dd.lat.toFixed(4) + ',' + dd.lon.toFixed(4));
            if (pcE) { fE = mergePointFc(fE, pcE.fc); mE = mergePointMa(mE, pcE.ma); }
          }
          dd.fc = fE; dd.ma = mE; dd.times = interpE.times;
        }
      }
      renderDetail();
    }
  }

  /* =========================================================
   *  동아시아 배경 저해상도 격자 (축소 순간 빈 틈·십자 경계선 방지)
   *  - 앱 시작 후 여유 시점(또는 첫 축소 시)에 5×4=20점을 1회 받아 15분 캐시
   *  - 현재 뷰포트 격자(제주 등) 바깥 영역은 이 격자로 부드럽게 채우고,
   *    현재 격자 가장자리는 12% 페더링으로 투명하게 이어 준다.
   *  - 축소 직후 새 뷰포트 데이터가 오기 전에도 주요 도시 배지가
   *    서귀포·제주시만 남지 않도록, 아직 없는 지점은 이 격자값(또는 …)으로
   *    임시 배지(provisional)를 즉시 띄운다.
   * ========================================================= */
  function wideViewSpec() {
    var lats = [], lons = [], i;
    for (i = 0; i < GRID_ROWS; i++) lats.push(round4(WIDE_BOUNDS.south + (WIDE_BOUNDS.north - WIDE_BOUNDS.south) * i / (GRID_ROWS - 1)));
    for (i = 0; i < GRID_COLS; i++) lons.push(round4(WIDE_BOUNDS.west + (WIDE_BOUNDS.east - WIDE_BOUNDS.west) * i / (GRID_COLS - 1)));
    var coords = [];
    for (var a = 0; a < GRID_ROWS; a++) for (var b = 0; b < GRID_COLS; b++) coords.push({ lat: lats[a], lon: lons[b] });
    return { lats: lats, lons: lons, nlat: GRID_ROWS, nlon: GRID_COLS, gridN: coords.length, coords: coords, places: [], sig: 'wide-east-asia', bounds: WIDE_BOUNDS, cover: WIDE_BOUNDS };
  }
  function wideIsFresh() { return !!wideData && (Date.now() - wideStamp) < WIDE_TTL; }
  function ensureWideGrid(force) {
    if (!force && wideIsFresh()) return Promise.resolve(wideData);
    if (wideLoading && widePromise) return widePromise;
    var v = wideViewSpec();
    var ctl = new AbortController();
    wideAbort = ctl;
    wideLoading = true;
    var reqs = [
      fetchJson(forecastUrl(v.coords), 40000, ctl.signal),
      fetchJson(marineUrl(v.coords), 40000, ctl.signal),
      fetchJson(airQualityUrl(v.coords), 30000, ctl.signal)
    ];
    widePromise = allSettled(reqs).then(function (res) {
      wideLoading = false; widePromise = null;
      if (wideAbort === ctl) wideAbort = null;
      if (ctl.signal.aborted) return wideData;
      var fcRes = res[0], maRes = res[1], aqRes = res[2];
      if (!fcRes.ok) throw fcRes.reason || new Error('wide forecast failed');
      var nd = buildViewData(fcRes.value, maRes.ok ? maRes.value : null, aqRes.ok ? aqRes.value : null, v);
      nd.ensStatus = 'wide';
      wideData = nd; wideStamp = Date.now();
      wideFieldCache.clear();
      onWideDataReady();
      return nd;
    }).catch(function (err) {
      wideLoading = false; widePromise = null;
      if (wideAbort === ctl) wideAbort = null;
      if (ctl.signal.aborted) return null;
      console.warn('wide background grid failed', err);
      return null;
    });
    return widePromise;
  }
  function onWideDataReady() {
    if (!map) return;
    if (!state.radarOn) scheduleHeat();
    /* 임시 배지가 떠 있으면 광역 격자값으로 즉시 채운다 */
    for (var i = 0; i < badges.length; i++) {
      if (badges[i].prov) { updateBadges(); break; }
    }
  }
  function buildFieldFromNd(nd, getter, minValid) {
    if (!nd) return null;
    var gn = nd.gridN, values = new Float32Array(gn), valid = 0, i, v;
    for (i = 0; i < gn; i++) {
      v = getter(nd.points[i], i);
      values[i] = v;
      if (v === v) valid++;
    }
    if (valid < (minValid == null ? 2 : minValid)) return null;
    return { values: values, grid: { lats: nd.gridLats, lons: nd.gridLons, nlat: nd.nlat, nlon: nd.nlon } };
  }
  function maIndexFor(nd, hour) {
    if (!nd || !nd.ma || !nd._maMap) return -1;
    var t = nd.times[hour];
    var i = nd._maMap.get(t);
    return i === undefined ? -1 : i;
  }
  function aqIndexFor(nd, hour) {
    if (!nd || !nd.aq || !nd._aqMap) return -1;
    var t = nd.times[hour];
    var i = nd._aqMap.get(t);
    return i === undefined ? -1 : i;
  }
  function wideFieldFor(varKey, hour) {
    if (!wideData || hour == null) return null;
    var ck = 'wide|' + varKey + '|' + state.alt + '|' + hour;
    if (wideFieldCache.has(ck)) return wideFieldCache.get(ck);
    var vdef = VARS[varKey], out = null;
    if (vdef.src === 'fc') {
      var keys = fcFieldKeys(varKey);
      if (keys) out = buildFieldFromNd(wideData, function (pt) {
        if (varKey === 'precip_acc') return accSum(pt.pr, hour);
        var arr = pt[keys.key]; return arr ? arr[hour] : NaN;
      }, 2);
    } else if (vdef.src === 'ma') {
      var mi = maIndexFor(wideData, hour);
      if (mi >= 0 && wideData.ma) out = buildFieldFromNd(wideData, function (pt, i) { var mp = wideData.ma.points[i]; return mp ? mp[vdef.key][mi] : NaN; }, 2);
    } else if (vdef.src === 'aq') {
      var qi = aqIndexFor(wideData, hour);
      if (qi >= 0 && wideData.aq) out = buildFieldFromNd(wideData, function (pt, i) { var ap = wideData.aq.points[i]; return ap ? ap[vdef.key][qi] : NaN; }, 2);
    }
    if (wideFieldCache.size > 160) wideFieldCache.clear();
    wideFieldCache.set(ck, out);
    return out;
  }
  function wideDirAt(varKey, lat, lon, hour) {
    if (!wideData) return null;
    var vdef = VARS[varKey];
    var dirKey = vdef.dirKey || null, src = vdef.src;
    if (varKey === 'wind_speed') { var a = ALT_INFO[state.alt] || ALT_INFO['10m']; dirKey = a.wd; src = 'fc'; }
    else if (varKey === 'wind_gust') { if (state.alt !== '10m') return null; dirKey = 'wd'; src = 'fc'; }
    if (!dirKey) return null;
    var ck = 'wdir|' + src + '|' + dirKey + '|' + hour;
    var f;
    if (wideFieldCache.has(ck)) f = wideFieldCache.get(ck);
    else {
      if (src === 'ma') {
        var mi = maIndexFor(wideData, hour);
        f = (mi >= 0 && wideData.ma) ? buildFieldFromNd(wideData, function (pt, i) { var mp = wideData.ma.points[i]; return mp ? mp[dirKey][mi] : NaN; }, 2) : null;
      } else {
        f = buildFieldFromNd(wideData, function (pt) { var arr = pt[dirKey]; return arr ? arr[hour] : NaN; }, 2);
      }
      if (wideFieldCache.size > 160) wideFieldCache.clear();
      wideFieldCache.set(ck, f);
    }
    if (!f) return null;
    var dv = sampleFieldAt(f, lat, lon);
    return dv === dv ? dv : null;
  }

  /* =========================================================
   *  Field sampling (dynamic grid)
   * ========================================================= */
  function fcFieldKeys(varKey, alt) {
    var vdef = VARS[varKey];
    var al = alt || state.alt;
    if (varKey === 'wind_speed') { var a = ALT_INFO[al] || ALT_INFO['10m']; return { key: a.ws, dirKey: a.wd }; }
    if (varKey === 'wind_gust') { if (al !== '10m') return null; return { key: 'wg', dirKey: 'wd' }; }
    if (varKey === 'precip_acc') { return { key: 'pr', dirKey: null }; }
    return { key: vdef.key, dirKey: vdef.dirKey || null };
  }

  function marineHourIndex(hour) {
    if (!data || !data.ma) return -1;
    var h = (hour == null) ? state.hour : hour;
    var t = data.times[h];
    var i = data._maMap.get(t);
    return i === undefined ? -1 : i;
  }
  function aqHourIndex(hour) {
    if (!data || !data.aq) return -1;
    var h = (hour == null) ? state.hour : hour;
    var t = data.times[h];
    var i = data._aqMap.get(t);
    return i === undefined ? -1 : i;
  }
  function maIdxForTime(t) {
    if (!data || !data.ma) return -1;
    var i = data._maMap.get(t);
    return i === undefined ? -1 : i;
  }

  function getField(varKey, hour) {
    if (!data) return null;
    var vdef = VARS[varKey];
    var ck = varKey + '|' + state.alt + '|' + hour;
    if (fieldCache.has(ck)) return fieldCache.get(ck);
    var out = null, gn = data.gridN, i, v, valid;
    var grid = { lats: data.gridLats, lons: data.gridLons, nlat: data.nlat, nlon: data.nlon };
    if (vdef.src === 'fc') {
      var keys = fcFieldKeys(varKey);
      if (keys) {
        var values = new Float32Array(gn); valid = 0;
        if (varKey === 'precip_acc') {
          for (i = 0; i < gn; i++) { v = accSum(data.points[i].pr, hour); values[i] = v; if (v === v) valid++; }
        } else {
          for (i = 0; i < gn; i++) { var arr = data.points[i][keys.key]; v = arr ? arr[hour] : NaN; values[i] = v; if (v === v) valid++; }
        }
        if (valid >= Math.max(2, gn * 0.25)) out = { values: values, grid: grid };
      }
    } else if (vdef.src === 'ma') {
      var mi = marineHourIndex(hour);
      if (mi >= 0 && data.ma) {
        var mv = new Float32Array(gn); valid = 0;
        for (i = 0; i < gn; i++) { var mp = data.ma.points[i]; v = mp ? mp[vdef.key][mi] : NaN; mv[i] = v; if (v === v) valid++; }
        if (valid >= Math.max(2, gn * 0.25)) out = { values: mv, grid: grid };
      }
    } else if (vdef.src === 'aq') {
      var qi = aqHourIndex(hour);
      if (qi >= 0 && data.aq) {
        var av = new Float32Array(gn); valid = 0;
        for (i = 0; i < gn; i++) { var ap = data.aq.points[i]; v = ap ? ap[vdef.key][qi] : NaN; av[i] = v; if (v === v) valid++; }
        if (valid >= Math.max(2, gn * 0.25)) out = { values: av, grid: grid };
      }
    }
    if (fieldCache.size > 200) fieldCache.clear();
    fieldCache.set(ck, out);
    return out;
  }

  function getRawFcField(key, hour) {
    if (!data) return null;
    var ck = 'raw:' + key + ':' + hour;
    if (fieldCache.has(ck)) return fieldCache.get(ck);
    var out = null, gn = data.gridN, values = new Float32Array(gn), valid = 0;
    for (var i = 0; i < gn; i++) { var arr = data.points[i][key]; var v = arr ? arr[hour] : NaN; values[i] = v; if (v === v) valid++; }
    if (valid >= Math.max(2, gn * 0.25)) out = { values: values, grid: { lats: data.gridLats, lons: data.gridLons, nlat: data.nlat, nlon: data.nlon } };
    fieldCache.set(ck, out);
    return out;
  }

  function sampleFieldAt(field, lat, lon) {
    if (!field) return NaN;
    var g = field.grid, values = field.values;
    var nlat = g.nlat, nlon = g.nlon, lats = g.lats, lons = g.lons;
    var fy = (lat - lats[0]) / (lats[1] - lats[0]); fy = fy < 0 ? 0 : fy > nlat - 1 ? nlat - 1 : fy;
    var fx = (lon - lons[0]) / (lons[1] - lons[0]); fx = fx < 0 ? 0 : fx > nlon - 1 ? nlon - 1 : fx;
    var y0 = fy | 0, x0 = fx | 0;
    var y1 = y0 + 1 < nlat ? y0 + 1 : y0, x1 = x0 + 1 < nlon ? x0 + 1 : x0;
    var ty = fy - y0, tx = fx - x0;
    var i00 = y0 * nlon + x0, i10 = y0 * nlon + x1, i01 = y1 * nlon + x0, i11 = y1 * nlon + x1;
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
    var ck = state.alt + ':' + hour;
    if (uvCache.has(ck)) return uvCache.get(ck);
    if (!data) return { u: new Float32Array(0), v: new Float32Array(0) };
    var a = ALT_INFO[state.alt] || ALT_INFO['10m'];
    var gn = data.gridN;
    var u = new Float32Array(gn), v = new Float32Array(gn);
    for (var i = 0; i < gn; i++) {
      var p = data.points[i];
      var spArr = p[a.ws], dArr = p[a.wd];
      var sp = spArr ? spArr[hour] : NaN, d = dArr ? dArr[hour] : NaN;
      if (sp === sp && d === d) { var r = d * Math.PI / 180; u[i] = -sp * Math.sin(r); v[i] = -sp * Math.cos(r); }
    }
    var out = { u: u, v: v };
    if (uvCache.size > 80) uvCache.clear();
    uvCache.set(ck, out);
    return out;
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

  /* 격자 하나의 픽셀별 샘플링 좌표와 가장자리 페더링 계수(0..1)를 준비한다.
     경계 안쪽은 1, 경계 밖으로 나가면 격자 폭의 12%(최소 화면 폭 6%) 여백 동안 1→0. */
  function prepHeatLayer(g, cw, ch) {
    var nlat = g.nlat, nlon = g.nlon;
    var latBot = g.lats[0], latTop = g.lats[nlat - 1], lonLeft = g.lons[0], lonRight = g.lons[nlon - 1];
    var fLat = Math.max((latTop - latBot) * HEAT_FEATHER, viewLatSpan * HEAT_FEATHER_VIEW_MIN, 1e-6);
    var fLon = Math.max((lonRight - lonLeft) * HEAT_FEATHER, viewLonSpan * HEAT_FEATHER_VIEW_MIN, 1e-6);
    var dLat = g.lats[1] - g.lats[0], dLon = g.lons[1] - g.lons[0];
    var maxY = nlat - 1, maxX = nlon - 1;
    var ry0 = new Int32Array(ch), ry1 = new Int32Array(ch), rty = new Float32Array(ch), rfy = new Float32Array(ch);
    var cy0 = new Int32Array(cw), cy1 = new Int32Array(cw), ctxs = new Float32Array(cw), cfx = new Float32Array(cw);
    var jj, ii;
    for (jj = 0; jj < ch; jj++) {
      var lat = rowLat[jj];
      var fy = (lat - latBot) / dLat; fy = fy < 0 ? 0 : fy > maxY ? maxY : fy;
      var y0 = Math.floor(fy);
      ry0[jj] = y0; ry1[jj] = y0 + 1 <= maxY ? y0 + 1 : y0; rty[jj] = fy - y0;
      var dy = lat > latTop ? (lat - latTop) / fLat : lat < latBot ? (latBot - lat) / fLat : 0;
      var by = dy >= 1 ? 0 : 1 - dy;
      rfy[jj] = by * by * (3 - 2 * by); /* smoothstep 1→0 */
    }
    for (ii = 0; ii < cw; ii++) {
      var lon = colLon[ii];
      var fx = (lon - lonLeft) / dLon; fx = fx < 0 ? 0 : fx > maxX ? maxX : fx;
      var x0 = Math.floor(fx);
      cy0[ii] = x0; cy1[ii] = x0 + 1 <= maxX ? x0 + 1 : x0; ctxs[ii] = fx - x0;
      var dx = lon > lonRight ? (lon - lonRight) / fLon : lon < lonLeft ? (lonLeft - lon) / fLon : 0;
      var bx = dx >= 1 ? 0 : 1 - dx;
      cfx[ii] = bx * bx * (3 - 2 * bx);
    }
    return { nlon: nlon, values: null, ry0: ry0, ry1: ry1, rty: rty, rfy: rfy, cy0: cy0, cy1: cy1, ctxs: ctxs, cfx: cfx };
  }
  function bilinearHeatAt(L, i, j) {
    var nlon = L.nlon, values = L.values;
    var b0 = L.ry0[j] * nlon, b1 = L.ry1[j] * nlon;
    var tx = L.ctxs[i], ty = L.rty[j], tx1 = 1 - tx, ty1 = 1 - ty;
    var x0 = L.cy0[i], x1 = L.cy1[i];
    var v00 = values[b0 + x0], v10 = values[b0 + x1], v01 = values[b1 + x0], v11 = values[b1 + x1];
    if (v00 === v00 && v10 === v10 && v01 === v01 && v11 === v11) return (v00 * tx1 + v10 * tx) * ty1 + (v01 * tx1 + v11 * tx) * ty;
    var s = 0, ws = 0, ww;
    if (v00 === v00) { ww = tx1 * ty1; s += v00 * ww; ws += ww; }
    if (v10 === v10) { ww = tx * ty1; s += v10 * ww; ws += ww; }
    if (v01 === v01) { ww = tx1 * ty; s += v01 * ww; ws += ww; }
    if (v11 === v11) { ww = tx * ty; s += v11 * ww; ws += ww; }
    return ws > 0 ? s / ws : NaN;
  }

  var viewLatSpan = 1, viewLonSpan = 1;

  function drawHeat() {
    if (!data || !heatCanvas || !heatCtx) return;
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
    var ctx = heatCtx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (state.radarOn) return;

    var vdef = VARS[state.varKey];
    var field = getField(state.varKey, state.hour);
    var wfield = wideData ? wideFieldFor(state.varKey, state.hour) : null;
    if (!field && !wfield) return;

    var step = 5;
    var cw = Math.max(2, Math.ceil(W / step)), ch = Math.max(2, Math.ceil(H / step));
    if (heatOff.width !== cw || heatOff.height !== ch) { heatOff.width = cw; heatOff.height = ch; }
    rowLat.length = ch; colLon.length = cw;
    var j, i;
    for (j = 0; j < ch; j++) rowLat[j] = map.containerPointToLatLng([W / 2, (j + 0.5) * step]).lat;
    for (i = 0; i < cw; i++) colLon[i] = map.containerPointToLatLng([(i + 0.5) * step, H / 2]).lng;
    viewLatSpan = Math.abs(rowLat[0] - rowLat[ch - 1]) || 1e-6;
    viewLonSpan = Math.abs(colLon[cw - 1] - colLon[0]) || 1e-6;

    var L = field ? prepHeatLayer(field.grid, cw, ch) : null;
    if (L) L.values = field.values;
    var Lw = wfield ? prepHeatLayer(wfield.grid, cw, ch) : null;
    if (Lw) Lw.values = wfield.values;

    var img = heatOffCtx.createImageData(cw, ch);
    var buf = img.data;
    var lut = getLUT(state.varKey);
    var dom0 = vdef.domain[0], invSpan = 1 / (vdef.domain[1] - vdef.domain[0]);
    var p = 0;
    for (j = 0; j < ch; j++) {
      for (i = 0; i < cw; i++) {
        /* 1) 현재 뷰포트 격자 (경계 밖은 페더링으로 투명) */
        var aL = 0, rL = 0, gL = 0, bL = 0;
        if (L) {
          var fl = L.cfx[i] < L.rfy[j] ? L.cfx[i] : L.rfy[j];
          if (fl > 0) {
            var valL = bilinearHeatAt(L, i, j);
            if (valL === valL) {
              var tL = (valL - dom0) * invSpan; tL = tL < 0 ? 0 : tL > 1 ? 1 : tL;
              var kL = ((tL * 255) | 0) << 2;
              rL = lut[kL]; gL = lut[kL + 1]; bL = lut[kL + 2]; aL = (lut[kL + 3] / 255) * fl;
            }
          }
        }
        /* 2) 동아시아 광역 배경 격자 (가장 아래 레이어) */
        var aW = 0, rW = 0, gW = 0, bW = 0;
        if (Lw) {
          var fw = Lw.cfx[i] < Lw.rfy[j] ? Lw.cfx[i] : Lw.rfy[j];
          if (fw > 0) {
            var valW = bilinearHeatAt(Lw, i, j);
            if (valW === valW) {
              var tW = (valW - dom0) * invSpan; tW = tW < 0 ? 0 : tW > 1 ? 1 : tW;
              var kW = ((tW * 255) | 0) << 2;
              rW = lut[kW]; gW = lut[kW + 1]; bW = lut[kW + 2]; aW = (lut[kW + 3] / 255) * fw;
            }
          }
        }
        if (aL > 0 || aW > 0) {
          /* 세부 격자를 위에, 광역 격자를 아래에 표준 alpha 합성 (경계 단절 없음) */
          var outA = aL + aW * (1 - aL);
          if (outA > 0) {
            var wW = aW * (1 - aL);
            buf[p] = Math.round((rL * aL + rW * wW) / outA);
            buf[p + 1] = Math.round((gL * aL + gW * wW) / outA);
            buf[p + 2] = Math.round((bL * aL + bW * wW) / outA);
            buf[p + 3] = Math.round(outA * 255);
          }
        }
        p += 4;
      }
    }
    heatOffCtx.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(heatOff, 0, 0, cw, ch, 0, 0, cw * step, ch * step);

    /* Wave layer: keep sea only around Jeju — erase island + islets */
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
   *  Pressure isobars (marching squares)
   * ========================================================= */
  var isoQueued = false;
  function scheduleIsobar() {
    if (isoQueued) return;
    isoQueued = true;
    requestAnimationFrame(function () { isoQueued = false; drawIsobars(); });
  }
  function roundRectPath(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function marchingSquares(F, cols, rows, L, step) {
    var segs = [];
    for (var r = 0; r < rows - 1; r++) {
      for (var c = 0; c < cols - 1; c++) {
        var i = r * cols + c;
        var tl = F[i], tr = F[i + 1], bl = F[i + cols], br = F[i + cols + 1];
        if (tl !== tl || tr !== tr || bl !== bl || br !== br) continue;
        var bits = (tl >= L ? 1 : 0) | (tr >= L ? 2 : 0) | (br >= L ? 4 : 0) | (bl >= L ? 8 : 0);
        if (bits === 0 || bits === 15) continue;
        var x0 = c * step, y0 = r * step, x1 = x0 + step, y1 = y0 + step;
        var topX = x0 + step * ((L - tl) / (tr - tl));
        var botX = x0 + step * ((L - bl) / (br - bl));
        var leftY = y0 + step * ((L - tl) / (bl - tl));
        var rightY = y0 + step * ((L - tr) / (br - tr));
        var T = [clampf(topX, x0, x1), y0], B = [clampf(botX, x0, x1), y1], Lf = [x0, clampf(leftY, y0, y1)], R = [x1, clampf(rightY, y0, y1)];
        function push(a, b) { segs.push([a[0], a[1], b[0], b[1]]); }
        var centerHigh = ((tl + tr + bl + br) / 4) >= L;
        switch (bits) {
          case 1: push(Lf, T); break;
          case 2: push(T, R); break;
          case 3: push(Lf, R); break;
          case 4: push(R, B); break;
          case 5: if (centerHigh) { push(T, R); push(Lf, B); } else { push(Lf, T); push(R, B); } break;
          case 6: push(T, B); break;
          case 7: push(Lf, B); break;
          case 8: push(Lf, B); break;
          case 9: push(T, B); break;
          case 10: if (centerHigh) { push(Lf, T); push(R, B); } else { push(T, R); push(Lf, B); } break;
          case 11: push(R, B); break;
          case 12: push(Lf, R); break;
          case 13: push(T, R); break;
          case 14: push(Lf, T); break;
        }
      }
    }
    return segs;
  }
  function drawIsobars() {
    if (!isobarCanvas || !isobarCtx) return;
    var size = map.getSize();
    var W = size.x, H = size.y;
    if (!W || !H) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (isobarCanvas.width !== Math.round(W * dpr) || isobarCanvas.height !== Math.round(H * dpr)) {
      isobarCanvas.width = Math.round(W * dpr);
      isobarCanvas.height = Math.round(H * dpr);
      isobarCanvas.style.width = W + 'px';
      isobarCanvas.style.height = H + 'px';
    }
    var ctx = isobarCtx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (!state.isobarsOn || !data) return;
    var mslField = getRawFcField('msl', state.hour);
    if (!mslField) return;

    var step = 6;
    var cols = Math.ceil(W / step) + 1, rows = Math.ceil(H / step) + 1;
    var F = new Float32Array(cols * rows);
    var minP = Infinity, maxP = -Infinity, r, c;
    var rowLats = new Float32Array(rows), colLons = new Float32Array(cols);
    for (r = 0; r < rows; r++) rowLats[r] = map.containerPointToLatLng([W / 2, r * step]).lat;
    for (c = 0; c < cols; c++) colLons[c] = map.containerPointToLatLng([c * step, H / 2]).lng;
    for (r = 0; r < rows; r++) {
      for (c = 0; c < cols; c++) {
        var pv = sampleFieldAt(mslField, rowLats[r], colLons[c]);
        F[r * cols + c] = pv;
        if (pv === pv) { if (pv < minP) minP = pv; if (pv > maxP) maxP = pv; }
      }
    }
    if (!(maxP > minP) || minP === Infinity) return;
    var range = maxP - minP;
    var interval = range > 44 ? 8 : range > 18 ? 4 : 2;
    var first = Math.ceil(minP / interval) * interval;
    var levels = [];
    for (var lv = first; lv < maxP; lv += interval) {
      var segs = marchingSquares(F, cols, rows, lv, step);
      if (segs.length) levels.push({ lv: lv, segs: segs });
    }
    if (!levels.length) return;
    var brightIso = detailMode || isLightTheme();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = brightIso ? 'rgba(20,40,92,0.60)' : 'rgba(205,228,255,0.62)';
    ctx.lineWidth = 1.25;
    for (var li = 0; li < levels.length; li++) {
      var sg = levels[li].segs;
      ctx.beginPath();
      for (var k = 0; k < sg.length; k++) { ctx.moveTo(sg[k][0], sg[k][1]); ctx.lineTo(sg[k][2], sg[k][3]); }
      ctx.stroke();
    }
    ctx.font = '700 10px -apple-system, "Apple SD Gothic Neo", sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (var lj = 0; lj < levels.length; lj++) {
      var lvl = levels[lj].lv, sgs = levels[lj].segs;
      var best = -1, bestD = Infinity;
      for (var q = 0; q < sgs.length; q++) {
        var mx = (sgs[q][0] + sgs[q][2]) / 2, my = (sgs[q][1] + sgs[q][3]) / 2;
        var dd = Math.abs(mx - W / 2) + Math.abs(my - H * 0.42);
        if (dd < bestD) { bestD = dd; best = q; }
      }
      if (best < 0) continue;
      var lx = (sgs[best][0] + sgs[best][2]) / 2, ly = (sgs[best][1] + sgs[best][3]) / 2;
      var txt = String(Math.round(lvl));
      var tw = ctx.measureText(txt).width;
      ctx.fillStyle = brightIso ? 'rgba(255,255,255,0.82)' : 'rgba(6,12,22,0.74)';
      roundRectPath(ctx, lx - tw / 2 - 4, ly - 7, tw + 8, 14, 4); ctx.fill();
      ctx.fillStyle = brightIso ? 'rgba(14,28,64,0.95)' : 'rgba(226,240,255,0.94)';
      ctx.fillText(txt, lx, ly + 0.5);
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
    if (!data) return [NaN, NaN];
    var lats = data.gridLats, lons = data.gridLons, nlat = data.nlat, nlon = data.nlon;
    var fy = (lat - lats[0]) / (lats[1] - lats[0]); fy = fy < 0 ? 0 : fy > nlat - 1 ? nlat - 1 : fy;
    var fx = (lon - lons[0]) / (lons[1] - lons[0]); fx = fx < 0 ? 0 : fx > nlon - 1 ? nlon - 1 : fx;
    var y0 = fy | 0, x0 = fx | 0;
    var y1 = y0 + 1 < nlat ? y0 + 1 : y0, x1 = x0 + 1 < nlon ? x0 + 1 : x0;
    var ty = fy - y0, tx = fx - x0;
    var i00 = y0 * nlon + x0, i10 = y0 * nlon + x1, i01 = y1 * nlon + x0, i11 = y1 * nlon + x1;
    var uu = uv.u, vv = uv.v;
    if (!uu.length) return [NaN, NaN];
    var u = (uu[i00] * (1 - tx) + uu[i10] * tx) * (1 - ty) + (uu[i01] * (1 - tx) + uu[i11] * tx) * ty;
    var v = (vv[i00] * (1 - tx) + vv[i10] * tx) * (1 - ty) + (vv[i01] * (1 - tx) + vv[i11] * tx) * ty;
    return [u, v];
  }

  function startParticlesLoop() {
    if (rafStarted) return;
    rafStarted = true;
    requestAnimationFrame(particleFrame);
  }
  function clearParticleCanvas() {
    if (particleCtx && pW && pH) particleCtx.clearRect(0, 0, pW, pH);
  }
  function resetParticles() {
    particles.length = 0;
    clearMapCanvas(particleCanvas, particleCtx);
    if (pW && pH) adjustParticleCount(); // respawn all particles inside the new viewport
  }

  function particleFrame(ts) {
    requestAnimationFrame(particleFrame);
    if (!data || !particleCtx || !pW || !pH) { lastFrameTs = 0; return; }
    if (isMapMoving) { lastFrameTs = 0; return; } // paused while dragging/zooming — no trails, no ghosting
    var dt = lastFrameTs ? Math.min(0.05, (ts - lastFrameTs) / 1000) : 0.016;
    lastFrameTs = ts;
    if (dt <= 0) return;
    if (!state.particlesOn) return;

    var ctx = particleCtx;
    ctx.globalCompositeOperation = 'destination-out';
    var fade = 1 - Math.pow(0.952, dt * 60);
    ctx.fillStyle = 'rgba(0,0,0,' + fade.toFixed(3) + ')';
    ctx.fillRect(0, 0, pW, pH);
    /* Windy-style streamlines: 반투명 흰색/연회색 유선을 source-over로 그린다.
       밝은 배경(☀️ 라이트 / 상세 OSM 지도)에서는 아래에 엷은 어두운 케이싱을 한 번 더 그려 밝은 타일 위에서도 보이게. */
    var bright = detailMode || isLightTheme();
    ctx.globalCompositeOperation = 'source-over';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    var uv = getUV(state.hour);
    var zoom = map.getZoom();
    var SPEED = 1500 * Math.pow(2, 10 - zoom);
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
      var ci = clamp(Math.round(sp / 30 * 63), 0, 63);
      var lw = sp > 14 ? (bright ? 1.7 : 1.55) : sp > 7 ? (bright ? 1.35 : 1.25) : (bright ? 1.05 : 1.0);
      if (bright) {
        /* 엷은 남색 케이싱: 회색 지도·밝은 OSM 타일 위에서도 흰 유선이 또렷하게 */
        ctx.strokeStyle = 'rgba(24,46,86,0.17)';
        ctx.lineWidth = lw + 0.9;
        ctx.beginPath();
        ctx.moveTo(p.px, p.py);
        ctx.lineTo(nx, ny);
        ctx.stroke();
        ctx.strokeStyle = P_DARK_LUT[ci];
      } else {
        ctx.strokeStyle = P_COLOR_LUT[ci];
      }
      ctx.lineWidth = lw;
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
    scheduleIsobar();
  }

  /* =========================================================
   *  Point badges
   * ========================================================= */
  function setBadges(placeEntries) {
    badges.forEach(function (b) { if (map.hasLayer(b.marker)) map.removeLayer(b.marker); });
    badges = [];
    provSig = '';
    placeEntries.forEach(function (pl, idx) {
      var place = pl.place;
      var icon = L.divIcon({ className: 'badge-wrap', html: '<div class="jw-badge ' + (place.kind === 'jeju' ? 'jw-badge-jeju' : 'jw-badge-city') + '" data-i="' + idx + '" data-place="' + place.id + '"></div>', iconSize: [0, 0], iconAnchor: [0, 0] });
      var m = L.marker([place.lat, place.lon], { icon: icon, interactive: true, keyboard: false, riseOnHover: false, zIndexOffset: Math.round(600 - place.prio * 15) });
      m.on('click', function (e) { if (e && e.originalEvent) L.DomEvent.stopPropagation(e.originalEvent); openPlaceDetail(place.id); });
      m.addTo(map);
      var el = m.getElement().querySelector('.jw-badge');
      (function (id, elem) { elem.addEventListener('click', function (ev) { ev.stopPropagation(); openPlaceDetail(id); }); })(place.id, el);
      badges.push({ place: place, idx: idx, pIdx: pl.pIdx, marker: m, el: el, lastKey: '' });
    });
  }

  /* 축소·이동 직후 새 뷰포트 데이터가 오기 전까지, 화면에 보여야 할 지점 중
     현재 data에 없는 곳은 동아시아 배경 격자값(없으면 …)으로 임시 배지로 바로 띄운다.
     새 데이터가 도착하면 setBadges()가 임시 배지를 포함해 전부 실제 배지로 교체한다. */
  function openProvisionalPlace(place) {
    if (placeById(place.id)) openPlaceDetail(place.id);
    else openCoordDetail(place.lat, place.lon, place.name, null);
  }
  function addProvisionalBadge(place) {
    var idx = badges.length;
    var icon = L.divIcon({ className: 'badge-wrap', html: '<div class="jw-badge jw-badge-prov ' + (place.kind === 'jeju' ? 'jw-badge-jeju' : 'jw-badge-city') + '" data-i="' + idx + '" data-place="' + place.id + '"></div>', iconSize: [0, 0], iconAnchor: [0, 0] });
    var m = L.marker([place.lat, place.lon], { icon: icon, interactive: true, keyboard: false, riseOnHover: false, zIndexOffset: Math.round(600 - place.prio * 15) });
    m.on('click', function (e) { if (e && e.originalEvent) L.DomEvent.stopPropagation(e.originalEvent); openProvisionalPlace(place); });
    m.addTo(map);
    var el = m.getElement().querySelector('.jw-badge');
    (function (p0, elem) { elem.addEventListener('click', function (ev) { ev.stopPropagation(); openProvisionalPlace(p0); }); })(place, el);
    badges.push({ place: place, idx: idx, pIdx: -1, marker: m, el: el, lastKey: '', prov: true });
  }
  function syncProvisionalBadges() {
    if (!map || !data) return;
    var v = computeView();
    var want = v.places.slice(), missing = [], i;
    for (i = 0; i < want.length; i++) { if (!placeById(want[i].id)) missing.push(want[i]); }
    missing.sort(function (a, b) { return a.prio - b.prio; });
    var sig = missing.map(function (p) { return p.id; }).join(',');
    if (sig === provSig) return;
    provSig = sig;
    var kept = [];
    for (i = 0; i < badges.length; i++) {
      var b = badges[i];
      if (b.prov) { if (map.hasLayer(b.marker)) map.removeLayer(b.marker); }
      else kept.push(b);
    }
    badges = kept;
    for (i = 0; i < badges.length; i++) badges[i].idx = i;
    for (i = 0; i < missing.length; i++) addProvisionalBadge(missing[i]);
    updateBadges();
  }
  function placeById(id) {
    if (!data) return null;
    for (var i = 0; i < data.places.length; i++) if (data.places[i].place.id === id) return data.places[i];
    return null;
  }
  function badgeVarKey() { return state.radarOn ? 'wind_speed' : state.varKey; }

  function badgeValue(idx, varKey, hour) {
    if (hour == null) hour = state.hour;
    if (varKey == null) varKey = badgeVarKey();
    var vdef = VARS[varKey];
    var b = badges[idx];
    if (!b) return { raw: NaN, dir: null, fmt: fmtVar(varKey, NaN) };
    if (b.prov) {
      /* 임시 배지: 동아시아 배경 격자에서 보간한 값, 아직 안 받았으면 '…' */
      if (!wideData) return { raw: NaN, dir: null, fmt: { n: '…', u: '' } };
      var wf = wideFieldFor(varKey, hour);
      var wraw = wf ? sampleFieldAt(wf, b.place.lat, b.place.lon) : NaN;
      var wdir = wraw === wraw ? wideDirAt(varKey, b.place.lat, b.place.lon, hour) : null;
      return { raw: wraw, dir: wdir, fmt: fmtVar(varKey, wraw) };
    }
    var pIdx = b.pIdx;
    if (vdef.src === 'fc') {
      var keys = fcFieldKeys(varKey);
      if (!keys) return { raw: NaN, dir: null, fmt: fmtVar(varKey, NaN) };
      var pt = data.points[pIdx];
      if (!pt) return { raw: NaN, dir: null, fmt: fmtVar(varKey, NaN) };
      var raw = (varKey === 'precip_acc') ? accSum(pt.pr, hour) : (pt[keys.key] ? pt[keys.key][hour] : NaN);
      var dir = keys.dirKey && pt[keys.dirKey] ? pt[keys.dirKey][hour] : null;
      return { raw: raw, dir: dir, fmt: fmtVar(varKey, raw) };
    }
    if (vdef.src === 'ma') {
      var mi = marineHourIndex(hour);
      if (mi < 0 || !data.ma) return { raw: NaN, dir: null, fmt: fmtVar(varKey, NaN) };
      var mp = data.ma.points[pIdx];
      if (!mp) return { raw: NaN, dir: null, fmt: fmtVar(varKey, NaN) };
      var mraw = mp[vdef.key][mi];
      var mdir = vdef.dirKey ? mp[vdef.dirKey][mi] : null;
      return { raw: mraw, dir: mdir, fmt: fmtVar(varKey, mraw) };
    }
    if (vdef.src === 'aq') {
      var qi = aqHourIndex(hour);
      if (qi < 0 || !data.aq) return { raw: NaN, dir: null, fmt: fmtVar(varKey, NaN) };
      var ap = data.aq.points[pIdx];
      if (!ap) return { raw: NaN, dir: null, fmt: fmtVar(varKey, NaN) };
      var araw = ap[vdef.key][qi];
      return { raw: araw, dir: null, fmt: fmtVar(varKey, araw) };
    }
    return { raw: NaN, dir: null, fmt: fmtVar(varKey, NaN) };
  }

  function updateBadges() {
    if (!data || !badges.length) { renderDiveList(); return; }
    var vk = badgeVarKey();
    var vdef = VARS[vk];
    var layer = vdef.layer;
    var hour = state.hour;
    for (var i = 0; i < badges.length; i++) {
      var b = badges[i];
      var val = badgeValue(i, vk, hour);
      var dive = (!b.prov && b.place.kind === 'jeju' && isSeaSpotPlace(b.place, data.ma ? data.ma.points[b.pIdx] : null))
        ? diveEvaluate(data.points[b.pIdx], data.ma ? data.ma.points[b.pIdx] : null, data.times, hour, { placeId: b.place.id, lat: b.place.lat, lon: b.place.lon })
        : null;
      var key = vk + '|' + state.alt + '|' + hour + '|' + state.units + '|' + val.fmt.n + '|' + (val.dir === val.dir ? Math.round(val.dir) : '-') + '|' + (dive ? dive.level : '');
      if (b.lastKey !== key) {
        var arrow = (val.dir != null && val.dir === val.dir)
          ? '<span class="b-arrow" style="transform:rotate(' + ((val.dir + 180) % 360).toFixed(0) + 'deg)">▲</span>'
          : '<span class="b-dot"></span>';
        b.el.innerHTML = (dive ? '<span class="b-dive lv-' + dive.level + '"></span>' : '') + '<span class="b-name">' + escHtml(b.place.name) + '</span><i class="b-brk"></i>' + arrow + '<span class="b-val">' + val.fmt.n + '</span>' + (val.fmt.u ? '<span class="b-unit">' + val.fmt.u + '</span>' : '');
        if (dive) b.el.title = diveLevelTitle(dive); else b.el.removeAttribute('title');
        b.lastKey = key;
      }
      b.el.classList.toggle('l-wave', layer === 'wave');
      b.el.classList.toggle('l-temp', layer === 'temp');
      b.el.classList.toggle('l-aq', layer === 'aq');
      b.el.classList.toggle('active', !!(state.detail && state.detail.placeId === b.place.id));
    }
    layoutBadges();
    renderDiveList();
  }

  var badgeQueued = false;
  function scheduleBadgeLayout() {
    if (badgeQueued) return;
    badgeQueued = true;
    requestAnimationFrame(function () { badgeQueued = false; layoutBadges(); });
  }
  /* 🇰🇷 전국 뷰 밀집 도시 배치 후보: (dx, dy) 순서로 겹치지 않는 자리를 찾는다.
     같은 위도 이웃(서울·인천 등)은 좌우로, 남북 이웃은 위로 올리고 리더선을 점까지 연결한다. */
  var KOREA_BADGE_OFFSETS = (function () {
    var out = [], dys = [0, 34, 68, 102], dxs = [0, -46, 46, -92, 92];
    for (var i = 0; i < dys.length; i++) for (var j = 0; j < dxs.length; j++) out.push({ dx: dxs[j], dy: dys[i] });
    return out;
  })();
  function resetBadgeOffset(el) {
    el.style.removeProperty('--bdx'); el.style.removeProperty('--bdy'); el.style.removeProperty('--blen'); el.style.removeProperty('--brot');
  }
  function setBadgeOffset(el, dx, dy) {
    el.style.setProperty('--bdx', dx + 'px');
    el.style.setProperty('--bdy', dy + 'px');
  }
  function layoutBadges() {
    if (!data || !badges.length) return;
    var size = map.getSize();
    var W = size.x, H = size.y;
    var rootStyles = getComputedStyle(document.documentElement);
    var topSafe = parseFloat(rootStyles.getPropertyValue('--top-h')) || 136;
    var dockH = parseFloat(rootStyles.getPropertyValue('--dock-h')) || 196;
    var dockTop = H - dockH;
    var jf = isJejuView();
    var i;
    for (i = 0; i < badges.length; i++) {
      var be = badges[i].el;
      be.classList.remove('hidden-badge');
      resetBadgeOffset(be);
      /* 전국 뷰에서는 제주 세부 지점 배지(우도·범섬 등)는 숨기고 제주시·서귀포만 표시 */
      var kh = !jf && badges[i].place.kind === 'jeju' && badges[i].place.id !== 'jeju' && badges[i].place.id !== 'seogwipo';
      be.classList.toggle('korea-hide', kh);
    }
    var order = badges.slice().sort(function (a, b) { return a.place.prio - b.place.prio; });
    var placed = [];
    /* 제주 뷰에서는 기존처럼 겹치면 숨김, 전국 뷰에서만 오프셋 배치로 촘촘한 주요 도시를 함께 표시 */
    var cands = jf ? [{ dx: 0, dy: 0 }] : KOREA_BADGE_OFFSETS;
    for (var k = 0; k < order.length; k++) {
      var b = order[k];
      if (b.el.classList.contains('korea-hide')) { b.inView = false; continue; }
      var p = map.latLngToContainerPoint([b.place.lat, b.place.lon]);
      var w = b.el.offsetWidth || 64, h = b.el.offsetHeight || 26;
      /* 현재 화면(상단바·하단독 사이 지도 영역)에 들어온 지점인지 — 최대 풍속 요약의 범위 */
      b.inView = p.x >= 4 && p.x <= W - 4 && p.y >= topSafe + 4 && p.y <= dockTop - 2;
      var chosen = null;
      for (var ci = 0; ci < cands.length; ci++) {
        var off = cands[ci];
        var cx = p.x + off.dx, cy = p.y - off.dy;
        /* 텍스트 라벨은 점 위 4px에 붙는다(translate -100% - 4px). 오프셋 dy는 라벨을 위로 올린다 */
        var box = { x1: cx - w / 2 - 3, x2: cx + w / 2 + 3, y1: cy - h - 6, y2: cy - 1 };
        var inView = cx >= 6 + w / 2 - 2 && cx <= W - 6 - w / 2 + 2 && box.y1 >= topSafe + 2 && box.y2 <= dockTop - 2;
        if (!inView) continue;
        var collide = false;
        for (var q = 0; q < placed.length; q++) {
          var o = placed[q];
          if (box.x1 < o.x2 && box.x2 > o.x1 && box.y1 < o.y2 && box.y2 > o.y1) { collide = true; break; }
        }
        if (!collide) { chosen = off; placed.push(box); break; }
      }
      if (!chosen) b.el.classList.add('hidden-badge');
      else if (chosen.dx !== 0 || chosen.dy !== 0) setBadgeOffset(b.el, chosen.dx, chosen.dy);
    }
    if (!state.radarOn) updateDockNow();
  }
  function markActiveBadge(id) {
    for (var i = 0; i < badges.length; i++) badges[i].el.classList.toggle('active', badges[i].place.id === id);
  }

  /* =========================================================
   *  Timeline & dock UI
   * ========================================================= */
  function dayGroupsOf() { return dayGroupsFor(data.times); }
  function dayGroupsFor(times) {
    var groups = [];
    for (var i = 0; i < times.length; i++) {
      var key = times[i].slice(0, 10);
      var g = groups[groups.length - 1];
      if (!g || g.key !== key) { g = { key: key, start: i, end: i }; groups.push(g); }
      g.end = i;
    }
    return groups;
  }
  function buildDayPills() {
    if (!data) return;
    dayGroups = dayGroupsOf();
    var split = data.splitHour || data.times.length;
    var html = '';
    for (var gi = 0; gi < dayGroups.length; gi++) {
      var g = dayGroups[gi];
      var label;
      if (gi === 0) label = '오늘';
      else if (gi === 1) label = '내일';
      else label = '<b>' + (+g.key.slice(8, 10)) + '일</b>(' + dayOfWeek(g.key) + ')';
      var longCls = (g.start >= split) ? ' long' : '';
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
  function setSliderPct(val, max) {
    var m = max == null ? (data ? data.times.length - 1 : 1) : max;
    var pct = m > 0 ? (val / m) * 100 : 0;
    hourSlider.style.setProperty('--p', pct.toFixed(2) + '%');
  }
  function setHour(idx) {
    if (!data) return;
    idx = clamp(Math.round(idx), 0, data.times.length - 1);
    state.hour = idx;
    state.wantHour = idx;
    hourSlider.value = String(idx);
    setSliderPct(idx);
    updateDayPillsActive();
    updateTimeUI();
    updateLegend();
    scheduleHeat();
    scheduleIsobar();
    updateBadges();
    updateDockNow();
    if (state.detail && !state.detail.loading && !state.detail.error) renderDetail();
  }
  var lastTimeSubBase = '';
  function composeTimeSub(base) {
    if (base != null) lastTimeSubBase = base;
    if (!timeSub) return;
    var note = state.legendNote ? ' · ' + state.legendNote : '';
    timeSub.textContent = lastTimeSubBase + ' · Open-Meteo' + note;
  }
  function updateTimeUI() {
    if (!data) return;
    if (state.radarOn) { updateRadarUI(); return; }
    dayPills.classList.remove('hide');
    radarBar.hidden = true;
    var t = data.times[state.hour];
    timeMain.textContent = fmtFull(t);
    var diff = state.hour - data.nowIdx;
    var sub;
    if (diff === 0) sub = '지금 (현재 시간)';
    else {
      var ad = Math.abs(diff), amt = ad >= 24 ? Math.floor(ad / 24) + '일' + (ad % 24 ? ' ' + (ad % 24) + '시간' : '') : ad + '시간';
      sub = '지금부터 ' + amt + (diff > 0 ? ' 후' : ' 전');
    }
    composeTimeSub(sub);
    if (longBadge) longBadge.hidden = !(data.splitHour && state.hour >= data.splitHour);
  }

  function updateBrand() {
    if (!data) return;
    var parts = [Math.round(data.times.length / 24) + '일 ' + data.times.length + '시간'];
    if (data.ensStatus === 'loading') parts.push('중장기 …');
    else if (data.ensStatus === 'ready') parts.push('앙상블');
    else if (data.ensStatus === 'failed') parts.push('14일만');
    if (data.ma) parts.push('파도 ' + Math.round(data.ma.times.length / 24) + '일');
    brandSub.textContent = parts.join(' · ');
    document.body.dataset.ensStatus = data.ensStatus || '';
  }

  function updateDockNow() {
    if (!data || state.radarOn) return;
    var vk = state.varKey;
    var vdef = VARS[vk];
    var label = vdef.label;
    if (vk === 'wind_speed' && state.alt !== '10m') label = ALT_INFO[state.alt].label + ' 풍속';
    if (vk === 'wind_gust' && state.alt !== '10m') { dockNow.innerHTML = '<b>–</b>고도별 돌풍 없음'; return; }
    var best = -Infinity, name = null, fmt = null;
    /* 현재 화면에 보이는(지리적으로 뷰 안에 들어온) 지점만으로 최대값 요약 — 제주 밖이면 전국 주요 지점, 제주 확대 시 제주 지점 기준 */
    var anyIn = false;
    for (var i0 = 0; i0 < badges.length; i0++) { if (badges[i0].inView !== false) { anyIn = true; break; } }
    for (var i = 0; i < badges.length; i++) {
      if (anyIn && badges[i].inView === false) continue;
      var b = badgeValue(i, vk, state.hour);
      if (b.raw === b.raw && b.raw > best) { best = b.raw; name = badges[i].place.name; fmt = b.fmt; }
    }
    if (name && fmt) {
      dockNow.innerHTML = '<b>' + fmt.n + ' ' + fmt.u + '</b>' + escHtml(name) + ' 최대 ' + escHtml(label);
    } else {
      var field = getField(vk, state.hour);
      var c = map.getCenter();
      var v = field ? sampleFieldAt(field, c.lat, c.lng) : NaN;
      var f2 = fmtVar(vk, v);
      dockNow.innerHTML = f2.n === '–' ? '<b>–</b>' + escHtml(label) + ' 자료 없음' : '<b>' + f2.n + ' ' + f2.u + '</b>지도 중심 ' + escHtml(label);
    }
  }

  /* Weather play / pause */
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
    if (playBtn && !state.radarOn) {
      playBtn.textContent = '▶';
      playBtn.classList.remove('playing');
      playBtn.setAttribute('aria-label', '시간별 재생');
    }
  }
  function togglePlay() { if (state.playing) stopPlay(); else startPlay(); }

  /* =========================================================
   *  RainViewer radar
   * ========================================================= */
  function radarTicksHTML() {
    var ticks = [10, 20, 30, 40, 50, 60, 70];
    var html = '';
    for (var i = 0; i < ticks.length; i++) {
      var p = (ticks[i] / 70) * 100;
      var style;
      if (p > 97) style = 'left:' + p.toFixed(1) + '%;transform:translateX(-100%)';
      else if (p < 3) style = 'left:' + p.toFixed(1) + '%;transform:none';
      else style = 'left:' + p.toFixed(1) + '%;transform:translateX(-50%)';
      html += '<span style="' + style + '">' + ticks[i] + '</span>';
    }
    return html;
  }
  function fetchRadar() {
    if (state.radar.loaded || state.radar.loading) return Promise.resolve();
    state.radar.loading = true;
    return fetchJson('https://api.rainviewer.com/public/weather-maps.json', 20000).then(function (j) {
      state.radar.loading = false;
      var host = j.host || 'https://tilecache.rainviewer.com';
      var r = j.radar || {};
      var frames = [];
      (r.past || []).forEach(function (f) { frames.push({ time: f.time, path: f.path, nowcast: false }); });
      (r.nowcast || []).forEach(function (f) { frames.push({ time: f.time, path: f.path, nowcast: true }); });
      if (!frames.length) throw new Error('레이더 프레임 없음');
      state.radar.host = host;
      state.radar.frames = frames;
      state.radar.latestPast = Math.max(0, (r.past || []).length - 1);
      state.radar.loaded = true;
      state.radar.idx = state.radar.latestPast;
      /* RainViewer 공개 타일은 z<=7 만 실제 데이터 제공 → z=7 타일을 확대해 사용 */
      if (!radarLayer) radarLayer = L.tileLayer('', { pane: 'radarPane', opacity: 0.82, tileSize: 256, minZoom: 3, maxZoom: 12, maxNativeZoom: 7 });
      if (state.radarOn) applyRadarFrame();
    }).catch(function (err) {
      state.radar.loading = false;
      console.warn('radar fetch failed', err);
      if (state.radarOn) toast('레이더 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.', 3000);
      updateRadarUI();
    });
  }
  function radarFrameUrl(fr) { return state.radar.host + fr.path + '/256/{z}/{x}/{y}/4/1_1.png'; }
  function applyRadarFrame() {
    var r = state.radar;
    if (!r.loaded || !radarLayer) return;
    r.idx = clamp(r.idx, 0, r.frames.length - 1);
    var fr = r.frames[r.idx];
    radarLayer.setUrl(radarFrameUrl(fr), false);
    if (!map.hasLayer(radarLayer)) radarLayer.addTo(map);
    updateRadarUI();
  }
  function enterRadar() {
    if (!data) return;
    stopPlay(); stopRadarPlay();
    state.radarOn = true;
    state.radar.live = true;
    updateLayerChips(); buildSubChips(); updateDrawerUI();
    drawHeat(); scheduleIsobar();
    updateBadges();
    if (state.radar.loaded) { state.radar.idx = state.radar.latestPast; state.radar.live = true; applyRadarFrame(); }
    else { updateRadarUI(); fetchRadar(); }
    updateLayoutVars();
  }
  function exitRadar() {
    if (!state.radarOn) return;
    stopRadarPlay();
    state.radarOn = false;
    if (radarLayer && map.hasLayer(radarLayer)) map.removeLayer(radarLayer);
    updateLayerChips(); buildSubChips(); updateDrawerUI();
    if (data) {
      hourSlider.max = String(data.times.length - 1);
      hourSlider.value = String(state.hour);
      setSliderPct(state.hour);
    }
    updateTimeUI(); updateLegend(); drawHeat(); scheduleIsobar(); updateBadges(); updateDockNow();
    updateLayoutVars();
  }
  function updateRadarUI() {
    if (!state.radarOn) return;
    var r = state.radar;
    dayPills.classList.add('hide');
    radarBar.hidden = false;
    if (longBadge) longBadge.hidden = true;
    if (!r.loaded) {
      timeMain.textContent = r.loading ? '레이더 불러오는 중…' : '레이더 정보 없음';
      timeSub.textContent = 'RainViewer · 최근 2시간';
      legendTitle.textContent = '🌧️ 날씨 레이더';
      legendNote.textContent = '';
      legendBar.style.background = RADAR_GRADIENT;
      legendTicks.innerHTML = radarTicksHTML();
      radarInfo.textContent = r.loading ? '레이더 정보를 불러오는 중…' : '레이더를 불러오지 못했습니다';
      radarLiveBtn.classList.toggle('active', false);
      dockNow.innerHTML = '<b>—</b>강수 레이더';
      return;
    }
    var fr = r.frames[r.idx];
    var stamp = kstStamp(fr.time);
    timeMain.textContent = fmtFull(stamp) + (fr.nowcast ? ' (예측)' : '');
    timeSub.textContent = (r.live ? '실시간 레이더' : '레이더 탐색') + ' · 최근 2시간 · RainViewer';
    legendTitle.textContent = '🌧️ 날씨 레이더 (강수강도)';
    legendNote.textContent = '최근 2시간 · ' + r.frames.length + '프레임';
    legendBar.style.background = RADAR_GRADIENT;
    legendTicks.innerHTML = radarTicksHTML();
    hourSlider.max = String(r.frames.length - 1);
    hourSlider.value = String(r.idx);
    setSliderPct(r.idx, r.frames.length - 1);
    radarLiveBtn.classList.toggle('active', !!r.live);
    radarInfo.textContent = (r.idx + 1) + ' / ' + r.frames.length + ' · ' + (fr.nowcast ? '단기예측' : '관측') + ' · ' + fmtHM(stamp) + ' KST';
    dockNow.innerHTML = '<b>' + (r.live ? '● LIVE' : '수동 탐색') + '</b>최근 2시간 강수 레이더';
  }
  function startRadarPlay() {
    var r = state.radar;
    if (!r.loaded || !state.radarOn) return;
    stopPlay();
    r.live = false;
    r.playing = true;
    playBtn.textContent = '⏸';
    playBtn.classList.add('playing');
    playBtn.setAttribute('aria-label', '레이더 일시정지');
    radarTimer = setInterval(function () {
      var rr = state.radar;
      if (!rr.loaded) return;
      rr.idx = (rr.idx + 1) % rr.frames.length;
      applyRadarFrame();
    }, 700);
  }
  function stopRadarPlay() {
    if (radarTimer) { clearInterval(radarTimer); radarTimer = null; }
    state.radar.playing = false;
    if (playBtn) {
      playBtn.textContent = '▶';
      playBtn.classList.remove('playing');
      playBtn.setAttribute('aria-label', '시간별 재생');
    }
  }

  /* =========================================================
   *  Layer controls, legend, drawer
   * ========================================================= */
  function updateLegend() {
    if (!data) return;
    if (state.radarOn) { updateRadarUI(); return; }
    var vdef = VARS[state.varKey];
    var layer = vdef.layer;
    var unitLabel = vdef.wind ? (state.units === 'kt' ? 'kt' : 'm/s') : vdef.unit;
    var title = vdef.label + ' (' + unitLabel + ')';
    if (layer === 'wind' && state.alt !== '10m') title = vdef.label + ' · ' + ALT_INFO[state.alt].label + ' (' + unitLabel + ')';
    legendTitle.textContent = title;
    legendBar.style.background = paletteGradientCss(state.varKey);

    var ticks, pos;
    if (vdef.wind) {
      var span = vdef.domain[1] - vdef.domain[0];
      if (state.units === 'kt') { ticks = vdef.ticksKt; pos = ticks.map(function (k) { return (k / KT - vdef.domain[0]) / span; }); }
      else { ticks = vdef.ticksMs; pos = ticks.map(function (k) { return (k - vdef.domain[0]) / span; }); }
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
      if (!data.ma) note = '파도 데이터를 불러오지 못했습니다';
      else {
        var lastIdx = data.maLast[vdef.key];
        var mh = marineHourIndex();
        var lastTxt = lastIdx >= 0 ? fmtShort(data.ma.times[lastIdx]) : '';
        if (mh < 0 || lastIdx < 0 || mh > lastIdx) note = '이 시간 파도 예보 없음 · ' + lastTxt + '까지';
        else note = '파도 예보 ~ ' + lastTxt + ' (10일)';
      }
    } else if (vdef.src === 'aq') {
      if (!data.aq) note = '대기질 데이터를 불러오지 못했습니다';
      else {
        var alast = data.aqLast[vdef.key];
        var qi = aqHourIndex();
        var atxt = alast >= 0 ? fmtShort(data.aq.times[alast]) : '';
        if (qi < 0 || alast < 0 || qi > alast) note = '이 시간 대기질 예보 없음 · ' + atxt + '까지';
        else note = '대기질 예보 ~ ' + atxt + ' (5일)';
      }
    } else {
      var keys = fcFieldKeys(state.varKey);
      if (!keys) note = '고도별 돌풍 데이터는 없습니다';
      else {
        var flast = data.fcLast ? data.fcLast[keys.key] : -1;
        if (flast >= 0 && state.hour > flast) {
          var nm = vdef.label;
          if (layer === 'wind' && state.alt !== '10m') nm = ALT_INFO[state.alt].label + ' 바람';
          note = nm + ' 예보는 ' + fmtShort(data.times[flast]) + '까지';
        }
      }
    }
    legendNote.textContent = note;
    state.legendNote = note;
    composeTimeSub(null);
  }

  function updateSubRowFade() {
    if (!subRow) return;
    var over = subRow.scrollWidth > subRow.clientWidth + 1;
    subRow.classList.toggle('is-scroll', over);
  }
  function buildSubChips() {
    if (state.radarOn) { subRow.innerHTML = ''; unitToggle.classList.add('hide'); updateSubRowFade(); return; }
    var layer = VARS[state.varKey].layer;
    var subs = LAYER_SUBS[layer];
    var html = '';
    for (var i = 0; i < subs.length; i++) html += '<button class="subchip' + (subs[i] === state.varKey ? ' active' : '') + '" data-var="' + subs[i] + '">' + VARS[subs[i]].chip + '</button>';
    subRow.innerHTML = html;
    subRow.scrollLeft = 0;
    unitToggle.classList.toggle('hide', layer !== 'wind');
    updateLayoutVars();
    updateSubRowFade();
  }
  function updateLayerChips() {
    var layer = state.radarOn ? 'radar' : VARS[state.varKey].layer;
    var chips = layerRow.querySelectorAll('.chip');
    for (var i = 0; i < chips.length; i++) {
      var dl = chips[i].dataset.layer;
      chips[i].classList.toggle('active', state.radarOn ? dl === 'radar' : dl === layer);
    }
  }
  function setVar(k) {
    if (!data || !VARS[k]) return;
    if (state.radarOn) exitRadar();
    state.varKey = k;
    updateLayerChips();
    buildSubChips();
    updateDrawerUI();
    updateLegend();
    scheduleHeat();
    scheduleIsobar();
    updateBadges();
    updateDockNow();
    if (state.detail && !state.detail.loading && !state.detail.error) renderDetail();
  }
  function setLayer(layer) {
    if (layer === 'radar') { enterRadar(); return; }
    if (state.radarOn) exitRadar();
    setVar(LAYER_DEFAULT[layer]);
  }
  function setUnits(u) {
    if (state.units === u) return;
    state.units = u;
    var btns = unitToggle.querySelectorAll('button');
    for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('active', btns[i].dataset.u === u);
    updateDrawerUI();
    updateLegend();
    updateBadges();
    updateDockNow();
    if (state.detail && !state.detail.loading && !state.detail.error) renderDetail();
  }
  function setAlt(a) {
    if (!ALT_INFO[a] || state.alt === a) return;
    if (state.radarOn) exitRadar();
    state.alt = a;
    if (VARS[state.varKey].layer !== 'wind') state.varKey = 'wind_speed';
    updateLayerChips();
    buildSubChips();
    updateDrawerUI();
    updateLegend();
    scheduleHeat();
    updateBadges();
    updateDockNow();
    if (state.detail && !state.detail.loading && !state.detail.error) renderDetail();
  }

  function buildDrawerChips() {
    var groups = drawer.querySelectorAll('.dchips');
    for (var g = 0; g < groups.length; g++) {
      var layer = groups[g].dataset.group;
      var subs = LAYER_SUBS[layer] || [];
      var html = '';
      for (var i = 0; i < subs.length; i++) html += '<button class="dchip" data-var="' + subs[i] + '">' + VARS[subs[i]].chip + '</button>';
      groups[g].innerHTML = html;
    }
  }
  function updateDrawerUI() {
    if (!drawer) return;
    var chips = drawer.querySelectorAll('.dchip');
    for (var i = 0; i < chips.length; i++) chips[i].classList.toggle('active', !state.radarOn && chips[i].dataset.var === state.varKey);
    if (drawerRadar) drawerRadar.classList.toggle('active', !!state.radarOn);
    var ub = dUnitSeg.querySelectorAll('button');
    for (var j = 0; j < ub.length; j++) ub[j].classList.toggle('active', ub[j].dataset.u === state.units);
    var ab = altSeg.querySelectorAll('button');
    for (var k = 0; k < ab.length; k++) ab[k].classList.toggle('active', ab[k].dataset.alt === state.alt);
    if (swParticles) swParticles.checked = !!state.particlesOn;
    if (swIsobars) swIsobars.checked = !!state.isobarsOn;
  }
  function openDrawer() {
    if (!drawer) return;
    updateDrawerUI();
    updateKhoaUI();
    renderDivePtsList();
    drawer.classList.add('open');
    drawer.setAttribute('aria-hidden', 'false');
    drawerBackdrop.hidden = false;
  }
  function closeDrawer() {
    if (!drawer) return;
    drawer.classList.remove('open');
    drawer.setAttribute('aria-hidden', 'true');
    drawerBackdrop.hidden = true;
  }

  /* =========================================================
   *  Detail sheet
   * ========================================================= */
  /* 3탭(🤿 다이빙 · 🌊 물때 · 📊 예보) 표시 즉시 전환 · 육지에서는 예보만 */
  function applyDetailTab() {
    var d = state.detail;
    var land = d ? detailIsLand(d) : false;
    var tab = land ? 'forecast' : (state.detailTab || 'dive');
    if (tab !== 'dive' && tab !== 'tide' && tab !== 'forecast') tab = 'forecast';
    state.detailTab = tab;
    if (shDtabs) {
      shDtabs.hidden = land;
      var btns = shDtabs.querySelectorAll('.dtab');
      for (var i = 0; i < btns.length; i++) {
        var on = btns[i].dataset.dtab === tab;
        btns[i].classList.toggle('active', on);
        btns[i].setAttribute('aria-selected', on ? 'true' : 'false');
      }
    }
    if (shPanelDive) shPanelDive.hidden = (tab !== 'dive');
    if (shPanelTide) shPanelTide.hidden = (tab !== 'tide');
    if (shPanelForecast) shPanelForecast.hidden = (tab !== 'forecast');
    return tab;
  }
  function showSheetState(kind, msg) {
    if (!shState) return;
    shState.hidden = false;
    if (kind === 'loading') shState.innerHTML = '<div class="sh-loading"><div class="spinner"></div><div>이 위치의 바람·파도 예보를 불러오는 중…</div></div>';
    else shState.innerHTML = '<div class="sh-error">' + escHtml(msg || '') + '</div>';
  }
  function hideSheetState() {
    if (!shState) return;
    shState.hidden = true;
    shState.innerHTML = '';
  }
  function setDetail(d) {
    state.detail = d;
    markActiveDivePoint(d && d.divePoint ? d.divePoint.id : null);
    if (divePtsList) renderDivePtsList();
    if (!d || d.placeId) {
      /* closing the sheet or switching to a named place cancels any in-flight single-point request */
      if (pointAbort) { try { pointAbort.abort(); } catch (e) {} pointAbort = null; }
    }
    if (d) {
      var dk = d.divePoint ? ('dp:' + d.divePoint.id) : (d.placeId ? ('pl:' + d.placeId) : ('pt:' + d.lat.toFixed(4) + ',' + d.lon.toFixed(4)));
      if (!(sheetEl.classList.contains('open') && state._detailKey === dk)) {
        /* 새로 열거나 다른 지점을 누르면 기본 탭(다이빙 · 육지는 예보)과 시간별 탭으로 초기화 */
        state.detailTab = 'dive';
        state.sheetTab = 'hourly';
      }
      state._detailKey = dk;
      sheetEl.classList.add('open');
      sheetEl.setAttribute('aria-hidden', 'false');
      if (pickMarker) {
        pickMarker.setLatLng([d.lat, d.lon]);
        if (!map.hasLayer(pickMarker)) pickMarker.addTo(map);
      }
      renderDetail(true);
      updateFavBtn();
    } else {
      state._detailKey = null;
      sheetEl.classList.remove('open');
      sheetEl.setAttribute('aria-hidden', 'true');
      if (pickMarker && map.hasLayer(pickMarker)) map.removeLayer(pickMarker);
      updateFavBtn();
    }
    updateBadges();
    clearTimeout(setDetail._t);
    setDetail._t = setTimeout(function () { updateLayoutVars(); }, 320);
  }

  function openPlaceDetail(id) {
    if (!data) return;
    var pl = placeById(id);
    if (!pl) return;
    var p = pl.place;
    stopPlay(); stopRadarPlay();
    setDetail({ name: p.name, lat: p.lat, lon: p.lon, placeId: id, kind: p.kind, loading: false, error: null, fc: null, ma: null });
    markActiveBadge(id);
  }
  function detailFc(d) {
    if (d.placeId) { var pl = placeById(d.placeId); return pl ? data.points[pl.pIdx] : null; }
    return d.fc;
  }
  function detailMa(d) {
    if (d.placeId) { var pl = placeById(d.placeId); return (pl && data.ma) ? data.ma.points[pl.pIdx] : null; }
    return d.ma;
  }
  function detailTimes(d) { return d.placeId ? data.times : (d.times || data.times); }

  var DETAIL_FC_KEYS = ['ws', 'wd', 'wg', 't2', 'pr', 'pp', 'cc', 'msl', 'ws850', 'wd850', 'ws500', 'wd500'];
  var DETAIL_MA_KEYS = ['wh', 'wdir', 'wp', 'sh', 'sdir', 'sp', 'sst', 'sl'];

  function gridWeightsFor(lat, lon) {
    if (!data || !data.gridLats || !data.gridLons || !data.points || !data.points.length) return null;
    var nlat = data.nlat, nlon = data.nlon, lats = data.gridLats, lons = data.gridLons;
    if (!(nlat > 1) || !(nlon > 1)) return null;
    var fy = (lat - lats[0]) / (lats[1] - lats[0]); fy = fy < 0 ? 0 : fy > nlat - 1 ? nlat - 1 : fy;
    var fx = (lon - lons[0]) / (lons[1] - lons[0]); fx = fx < 0 ? 0 : fx > nlon - 1 ? nlon - 1 : fx;
    var y0 = fy | 0, x0 = fx | 0;
    var y1 = y0 + 1 < nlat ? y0 + 1 : y0, x1 = x0 + 1 < nlon ? x0 + 1 : x0;
    var ty = fy - y0, tx = fx - x0;
    return [
      { i: y0 * nlon + x0, w: (1 - tx) * (1 - ty) },
      { i: y0 * nlon + x1, w: tx * (1 - ty) },
      { i: y1 * nlon + x0, w: (1 - tx) * ty },
      { i: y1 * nlon + x1, w: tx * ty }
    ];
  }
  function bilinearFromGrid(pts, key, h, wts) {
    var s = 0, wsum = 0;
    for (var k = 0; k < wts.length; k++) {
      var w = wts[k].w; if (!w) continue;
      var p = pts[wts[k].i]; var a = p ? p[key] : null;
      var v = (a && h < a.length) ? a[h] : NaN;
      if (v === v) { s += v * w; wsum += w; }
    }
    return wsum > 0 ? s / wsum : NaN;
  }

  /* Instant (0ms) bilinear forecast for a tapped point from the loaded viewport grid — never fails. */
  function interpolatePointDetail(lat, lon) {
    if (!data || !data.times || !data.points || !data.points.length) return null;
    var wts = gridWeightsFor(lat, lon);
    if (!wts) return null;
    var N = data.times.length, i, h, valid = 0;
    var fc = {};
    for (var ki = 0; ki < DETAIL_FC_KEYS.length; ki++) {
      var key = DETAIL_FC_KEYS[ki];
      var arr = new Float32Array(N);
      for (h = 0; h < N; h++) { var v = bilinearFromGrid(data.points, key, h, wts); arr[h] = v; if (v === v) valid++; }
      fc[key] = arr;
    }
    var nearIdx = wts[0].i, bestW = wts[0].w;
    for (i = 1; i < wts.length; i++) if (wts[i].w > bestW) { bestW = wts[i].w; nearIdx = wts[i].i; }
    var wc = new Uint8Array(N); wc.fill(255);
    var np = data.points[nearIdx];
    if (np && np.wc) { var lim = Math.min(N, np.wc.length); for (h = 0; h < lim; h++) wc[h] = np.wc[h]; }
    fc.wc = wc;
    fc.sr = (np && np.sr) ? np.sr : null;
    fc.ss = (np && np.ss) ? np.ss : null;

    var ma = null;
    if (data.ma && data.ma.times && data.ma.points && data.ma.points.length) {
      ma = {};
      var M = data.ma.times.length;
      for (var mk = 0; mk < DETAIL_MA_KEYS.length; mk++) {
        var mkey = DETAIL_MA_KEYS[mk];
        var marr = new Float32Array(M);
        for (var mh = 0; mh < M; mh++) marr[mh] = bilinearFromGrid(data.ma.points, mkey, mh, wts);
        ma[mkey] = marr;
      }
    }
    if (!valid) return null;
    return { fc: fc, ma: ma, times: data.times.slice() };
  }

  /* Point values take precedence where valid; grid-interpolated values fill any gaps. */
  function mergePointFc(baseFc, pointFc) {
    if (!pointFc) return baseFc;
    if (!baseFc) return pointFc;
    var N = Math.max(baseFc.ws ? baseFc.ws.length : 0, pointFc.ws ? pointFc.ws.length : 0);
    var out = {};
    for (var ki = 0; ki < DETAIL_FC_KEYS.length; ki++) {
      var k = DETAIL_FC_KEYS[ki];
      var a = baseFc[k], b = pointFc[k];
      var arr = new Float32Array(N);
      for (var i = 0; i < N; i++) {
        var bv = (b && i < b.length) ? b[i] : NaN;
        if (bv === bv) arr[i] = bv;
        else arr[i] = (a && i < a.length) ? a[i] : NaN;
      }
      out[k] = arr;
    }
    var wc = new Uint8Array(N); wc.fill(255);
    for (var j = 0; j < N; j++) {
      var pw = (pointFc.wc && j < pointFc.wc.length) ? pointFc.wc[j] : 255;
      if (pw !== 255) wc[j] = pw;
      else if (baseFc.wc && j < baseFc.wc.length) wc[j] = baseFc.wc[j];
    }
    out.wc = wc;
    out.sr = (pointFc.sr && pointFc.sr.length) ? pointFc.sr : (baseFc.sr || null);
    out.ss = (pointFc.ss && pointFc.ss.length) ? pointFc.ss : (baseFc.ss || null);
    return out;
  }
  function mergePointMa(baseMa, pointMa) {
    if (!pointMa) return baseMa;
    if (!baseMa) return pointMa;
    var N = baseMa.wh.length, out = {};
    for (var ki = 0; ki < DETAIL_MA_KEYS.length; ki++) {
      var k = DETAIL_MA_KEYS[ki];
      var a = baseMa[k], b = pointMa[k];
      var arr = new Float32Array(N);
      for (var i = 0; i < N; i++) {
        var bv = (b && i < b.length) ? b[i] : NaN;
        if (bv === bv) arr[i] = bv;
        else arr[i] = (a && i < a.length) ? a[i] : NaN;
      }
      out[k] = arr;
    }
    return out;
  }
  /* Overlay 15~30일 ensemble values onto the detail forecast for hours >= split (days 15+). */
  function applyEnsembleToDetailFc(fc, ens, times, split) {
    if (!ens || !fc) return fc;
    var N = Math.max(fc.ws ? fc.ws.length : 0, ens.ws ? ens.ws.length : 0, times ? times.length : 0);
    var out = {};
    for (var ki = 0; ki < DETAIL_FC_KEYS.length; ki++) {
      var k = DETAIL_FC_KEYS[ki];
      var a = fc[k], e = ens[k];
      var arr = new Float32Array(N);
      for (var i = 0; i < N; i++) {
        var ev = (e && i < e.length) ? e[i] : NaN;
        if (ev === ev && i >= split) arr[i] = ev;
        else arr[i] = (a && i < a.length) ? a[i] : NaN;
      }
      out[k] = arr;
    }
    var wc = new Uint8Array(N); wc.fill(255);
    if (fc.wc) for (var j = 0; j < Math.min(N, fc.wc.length); j++) wc[j] = fc.wc[j];
    out.wc = wc;
    out.sr = fc.sr || null;
    out.ss = fc.ss || null;
    return out;
  }

  /* Ensemble for a tapped point is fetched lazily: only when the user actually looks at days 15~30. */
  function maybeFetchPointEnsemble(d) {
    if (!d || d.placeId || d.loading || d.error || !data) return;
    var split = data.splitHour || 336;
    var needEns = (state.sheetTab === 'daily') || (state.hour >= split && data.times.length > split);
    if (!needEns) return;
    if (d.ensState === 'loading' || d.ensState === 'ready' || d.ensState === 'failed') return;
    d.ensState = 'loading';
    var lat = d.lat, lon = d.lon, key = lat.toFixed(4) + ',' + lon.toFixed(4);
    if (!pointAbort || pointAbort.signal.aborted) pointAbort = new AbortController();
    var sig = pointAbort.signal;
    fetchJson(ensemblePointUrl(lat, lon), 45000, sig).then(function (raw) {
      if (state.detail !== d) return;
      if (sig.aborted) return;
      if (!raw || !raw.hourly || !raw.hourly.time) throw new Error('invalid point ensemble');
      var baseTimes = d.times && d.times.length ? d.times : data.times;
      var target = raw.hourly.time.length > baseTimes.length ? raw.hourly.time.slice() : baseTimes.slice();
      var ens = alignEnsembleTo(raw.hourly, target);
      var sp = data.splitHour || 336;
      d.fc = applyEnsembleToDetailFc(d.fc, ens, target, sp);
      d.times = target;
      d.ensState = 'ready';
      var pc = pointCache.get(key);
      if (pc) {
        pc.ens = { ens: ens, times: target, split: sp };
        if (!pc.times || target.length > pc.times.length) pc.times = target.slice();
        if (!pc.ma && d.ma) pc.ma = d.ma;
      }
      renderDetail(false);
    }).catch(function (err) {
      if (state.detail !== d) return;
      if (sig.aborted) return;
      console.warn('point ensemble failed (keeping current forecast)', err);
      d.ensState = 'failed'; /* silent — interpolated/point forecast stays visible */
    });
  }

  function openCoordDetail(lat, lon, preferredName, divePoint) {
    if (!data) return;
    stopPlay(); stopRadarPlay();
    /* 세부 다이빙 포인트가 보일 때는 지도 탭 근접 탐색에서도 주요 지점(범섬·문섬 등)보다 세부 포인트를 우선 매칭 */
    if (!divePoint && !preferredName && divePointsShown()) {
      var ndp = nearestDivePointAt({ lat: lat, lng: lon }, 26);
      if (ndp) { openDivePointDetail(ndp.id); return; }
    }
    if (!divePoint) {
      var near = -1, best = 1e9;
      var zNow = map ? map.getZoom() : 0;
      for (var i = 0; i < CATALOG.length; i++) {
        /* 세부 포인트 포커스(zoom>=12.5) 중에는 주요 지점 배지가 숨겨져 있으므로 주요 지점으로 튀지 않는다 */
        if (CATALOG[i].kind === 'jeju' && zNow >= DIVE_POINT_ZOOM) continue;
        var dd = haversine(lat, lon, CATALOG[i].lat, CATALOG[i].lon);
        if (dd < best) { best = dd; near = i; }
      }
      if (near >= 0 && best < 1.6 && placeById(CATALOG[near].id)) { openPlaceDetail(CATALOG[near].id); return; }
    }
    markActiveBadge(null);
    markActiveDivePoint(divePoint ? divePoint.id : null);

    var key = lat.toFixed(4) + ',' + lon.toFixed(4);
    if (pointAbort) { try { pointAbort.abort(); } catch (e) {} pointAbort = null; }
    var ctl = new AbortController();
    pointAbort = ctl;
    var seq = ++pointSeq;

    /* 1) Render the bilinearly interpolated forecast from the loaded grid immediately (0ms, never fails). */
    var interp = interpolatePointDetail(lat, lon);
    var base = {
      name: preferredName || '선택한 위치', lat: lat, lon: lon, placeId: null, kind: 'custom',
      divePoint: divePoint || null,
      loading: !interp, error: null,
      fc: interp ? interp.fc : null, ma: interp ? interp.ma : null, times: interp ? interp.times : null,
      interpolated: !!interp, pointLoaded: false, ensState: 'idle',
      seaFlag: divePoint ? true : (isJejuLand(lat, lon) ? false : undefined)
    };

    var cached = pointCache.get(key);
    if (cached) {
      base.fc = mergePointFc(base.fc, cached.fc);
      base.ma = mergePointMa(base.ma, cached.ma);
      if (cached.seaFlag === true || cached.seaFlag === false) base.seaFlag = cached.seaFlag;
      base.loading = false; base.error = null; base.pointLoaded = true;
      if (cached.times && (!base.times || cached.times.length > base.times.length)) base.times = cached.times.slice();
      if (cached.ens) {
        base.fc = applyEnsembleToDetailFc(base.fc, cached.ens.ens, cached.ens.times, cached.ens.split);
        base.times = cached.ens.times.slice();
        base.ensState = 'ready';
      }
      setDetail(base);
      return;
    }

    setDetail(base);

    /* 2) Refine in the background with single-point forecast + marine (allSettled; failure stays silent). */
    fetchPoint(lat, lon, ctl.signal).then(function (pt) {
      if (seq !== pointSeq) return;
      pointCache.set(key, pt);
      if (pointCache.size > 30) pointCache.delete(pointCache.keys().next().value);
      if (ctl.signal.aborted) return;
      var d = state.detail;
      if (!d || d.placeId || Math.abs(d.lat - lat) > 1e-9 || Math.abs(d.lon - lon) > 1e-9) return;
      d.fc = mergePointFc(d.fc, pt.fc);
      d.ma = mergePointMa(d.ma, pt.ma);
      if (pt.seaFlag === true || pt.seaFlag === false) d.seaFlag = pt.seaFlag;
      if (pt.times && (!d.times || pt.times.length > d.times.length)) d.times = pt.times;
      d.loading = false; d.error = null; d.pointLoaded = true;
      renderDetail(false);
    }).catch(function (err) {
      if (seq !== pointSeq) return;
      if (ctl.signal.aborted) return; // superseded — silent
      console.warn('point fetch failed (keeping grid-interpolated forecast)', err);
      var d = state.detail;
      if (!d || d.placeId || Math.abs(d.lat - lat) > 1e-9 || Math.abs(d.lon - lon) > 1e-9) return;
      d.loading = false;
      if (d.fc) { d.error = null; d.pointFailed = true; renderDetail(false); }
      else { d.error = '이 위치의 예보를 불러오지 못했습니다. 잠시 후 다시 눌러 주세요.'; renderDetail(true); }
    });
  }

  function openDivePointDetail(id) {
    if (!data) return;
    var dp = divePointById(id);
    if (!dp) return;
    openCoordDetail(dp.lat, dp.lon, dp.name, dp);
  }

  /* 🎯 다이빙 포인트를 탭했을 때 적절한 확대 수준: 보홀 섬(발리카삭·파밀라칸) 13 · 팡라오 로컬/북부 13.5 · 제주 13 */
  function divePointFocusZoom(dp) {
    if (ptRegion(dp) === 'bohol') return (dp.zone === '발리카삭' || dp.zone === '파밀라칸') ? 13 : 13.5;
    return 13;
  }

  function jumpToDivePoint(id) {
    var dp = divePointById(id);
    if (!dp || !map) return;
    closeSearch(); closeDrawer();
    stopPlay(); stopRadarPlay();
    if (state.radarOn) exitRadar();
    var wantReg = ptRegion(dp);
    /* 다른 지역 포인트를 검색·목록에서 찾았을 때는 먼저 그 지역으로 뷰를 옮긴 뒤 확대한다 */
    if (wantReg === 'bohol' && !isBoholView()) {
      state.divePtsOn = true;
      fitBohol();
      updateJejuFocus();
      updateDivePointMode();
    } else if (wantReg === 'jeju' && !isJejuView()) {
      state.divePtsOn = true;
      fitJeju({ minZoom: 10 });
      updateJejuFocus();
      updateDivePointMode();
    }
    state.divePtsOn = true;
    var z = Math.max(map.getZoom(), divePointFocusZoom(dp));
    map.flyTo([dp.lat, dp.lon], z, { duration: 0.9 });
    openDivePointDetail(id);
    if (state.detail && state.detail.divePoint) renderDivePtsList();
  }

  /* 🗺️ 레이어 서랍의 권역(존) 선택: 지도를 그 권역의 다이빙 포인트 묶음에 바로 맞춘다 (전체 = 지역 전체) */
  function flyToDiveZone(zone) {
    if (!map) return;
    closeSearch(); closeDrawer();
    stopPlay(); stopRadarPlay();
    if (state.radarOn) exitRadar();
    var reg = currentDiveListRegion();
    var list = regionDivePoints(reg);
    var pts = [];
    for (var i = 0; i < list.length; i++) if (zone === 'all' || list[i].zone === zone) pts.push(list[i]);
    if (!pts.length) return;
    state.divePtsOn = true;
    if (zone === 'all') {
      if (reg === 'bohol') fitBohol(); else fitJeju({ minZoom: 10 });
      updateJejuFocus();
      updateDivePointMode();
      toast('🤿 ' + (reg === 'bohol' ? '보홀' : '제주') + ' 다이빙 포인트 ' + pts.length + '곳 전체 보기', 1900);
      return;
    }
    updateDivePointMode();
    var pad = mapPadForFit();
    var bounds = L.latLngBounds(pts.map(function (p) { return [p.lat, p.lon]; }));
    map.flyToBounds(bounds, {
      paddingTopLeft: L.point(16, pad.top),
      paddingBottomRight: L.point(16, pad.bottom),
      maxZoom: 14,
      duration: 0.85
    });
    toast('🤿 ' + zone + ' ' + pts.length + '곳으로 이동', 1900);
  }

  function alignFcTo(h, targetTimes) {
    var idx = new Map();
    for (var i = 0; i < h.time.length; i++) idx.set(h.time[i], i);
    var N = targetTimes.length;
    function al(arr) {
      var o = new Float32Array(N); o.fill(NaN);
      if (!arr) return o;
      for (var t = 0; t < N; t++) { var j = idx.get(targetTimes[t]); if (j !== undefined && arr[j] != null) o[t] = +arr[j]; }
      return o;
    }
    var wc = new Uint8Array(N); wc.fill(255);
    for (var t2 = 0; t2 < N; t2++) {
      var j2 = idx.get(targetTimes[t2]);
      if (j2 !== undefined && h.weather_code && h.weather_code[j2] != null) wc[t2] = h.weather_code[j2];
    }
    return { ws: al(h.wind_speed_10m), wd: al(h.wind_direction_10m), wg: al(h.wind_gusts_10m), t2: al(h.temperature_2m), pr: al(h.precipitation), pp: al(h.precipitation_probability), wc: wc, cc: al(h.cloud_cover), msl: al(h.pressure_msl), ws850: al(h.wind_speed_850hPa), wd850: al(h.wind_direction_850hPa), ws500: al(h.wind_speed_500hPa), wd500: al(h.wind_direction_500hPa) };
  }
  function alignEnsembleTo(h, targetTimes) {
    var idx = new Map();
    for (var i = 0; i < h.time.length; i++) idx.set(h.time[i], i);
    var N = targetTimes.length;
    function al(arr) {
      var o = new Float32Array(N); o.fill(NaN);
      if (!arr) return o;
      for (var t = 0; t < N; t++) { var j = idx.get(targetTimes[t]); if (j !== undefined && arr[j] != null) o[t] = +arr[j]; }
      return o;
    }
    return { ws: al(h.wind_speed_10m), wd: al(h.wind_direction_10m), t2: al(h.temperature_2m), pr: al(h.precipitation) };
  }
  function alignMaTo(h, times) {
    if (!times) return null;
    var N = times.length;
    var idx = new Map();
    for (var i = 0; i < h.time.length; i++) idx.set(h.time[i], i);
    function al(arr) {
      var o = new Float32Array(N); o.fill(NaN);
      if (!arr) return o;
      for (var t = 0; t < N; t++) { var j = idx.get(times[t]); if (j !== undefined && arr[j] != null) o[t] = +arr[j]; }
      return o;
    }
    return { wh: al(h.wave_height), wdir: al(h.wave_direction), wp: al(h.wave_period), sh: al(h.swell_wave_height), sdir: al(h.swell_wave_direction), sp: al(h.swell_wave_period), sst: al(h.sea_surface_temperature), sl: al(h.sea_level_height_msl) };
  }
  /* Single-point forecast + marine only (no ensemble here), allSettled so marine 429 cannot kill forecast. */
  function fetchPoint(lat, lon, signal) {
    var latS = lat.toFixed(4), lonS = lon.toFixed(4);
    var fUrl = 'https://api.open-meteo.com/v1/forecast?latitude=' + latS + '&longitude=' + lonS + '&hourly=' + FC_HOURLY + '&daily=' + FC_DAILY + '&forecast_days=14&timezone=Asia%2FSeoul&wind_speed_unit=ms&elevation=10';
    var mUrl = 'https://marine-api.open-meteo.com/v1/marine?latitude=' + latS + '&longitude=' + lonS + '&hourly=' + MA_HOURLY + '&forecast_days=10&timezone=Asia%2FSeoul';
    var fReq = fetchJson(fUrl, 25000, signal);
    var mReq = fetchJson(mUrl, 25000, signal);
    return allSettled([fReq, mReq]).then(function (res) {
      var f = res[0].ok ? res[0].value : null;
      var m = res[1].ok ? res[1].value : null;
      if (!res[1].ok) console.warn('point marine failed (grid-interpolated waves kept)', res[1].reason);
      if (!f || !f.hourly || !f.hourly.time) {
        if (!res[0].ok) throw res[0].reason || new Error('point forecast failed');
        throw new Error('잘못된 응답');
      }
      var target = (data && data.times) ? data.times.slice() : f.hourly.time.slice();
      var fc = alignFcTo(f.hourly, target);
      if (f.daily) { fc.sr = f.daily.sunrise || null; fc.ss = f.daily.sunset || null; }
      var ma = null;
      if (m && m.hourly && m.hourly.time && data && data.ma) ma = alignMaTo(m.hourly, data.ma.times);
      var seaFlag;
      if (res[1].ok && m && m.hourly && m.hourly.time) seaFlag = !hourlyMarineAllNull(m.hourly);
      return { fc: fc, ma: ma, times: target, seaFlag: seaFlag };
    });
  }

  function ncard(label, numNode, unit, sub, arrowDeg) {
    var arrow = (arrowDeg != null && isFinite(arrowDeg)) ? arrowHTML(arrowDeg) : '';
    return '<div class="ncard"><div class="nl">' + label + '</div><div class="nv">' + numNode + (unit ? '<span class="u">' + unit + '</span>' : '') + arrow + '</div><div class="ns">' + sub + '</div></div>';
  }

  function renderDetail(fresh) {
    var d = state.detail;
    if (!d) return;
    shName.textContent = d.name;
    var coordTxt = Math.abs(d.lat).toFixed(2) + '°' + (d.lat >= 0 ? 'N' : 'S') + ' ' + Math.abs(d.lon).toFixed(2) + '°' + (d.lon >= 0 ? 'E' : 'W');
    if (d.loading) shSub.textContent = coordTxt + ' · 불러오는 중…';
    else if (d.divePoint) shSub.textContent = coordTxt + (ptRegion(d.divePoint) === 'bohol' ? ' · 보홀 다이빙 포인트' : ' · 세부 다이빙 포인트');
    else if (d.placeId) shSub.textContent = coordTxt + (d.kind === 'jeju' ? ' · 제주 주요 지점' : ' · 주요 도시');
    else shSub.textContent = coordTxt + ' · 지도에서 선택한 위치';
    if (shMeta) {
      if (d.divePoint) {
        var dpMeta = d.divePoint;
        shMeta.hidden = false;
        shMeta.innerHTML = (ptRegion(dpMeta) === 'bohol' ? '<span class="mchip zone">🇵🇭 ' + escHtml(dpMeta.zone) + '</span>' : '') +
          '<span class="mchip">' + escHtml(dpMeta.area) + '</span>' +
          '<span class="mchip">수심 ' + escHtml(dpMeta.depth) + '</span>' +
          '<span class="mchip lv-' + escHtml(dpMeta.levelClass) + '">' + escHtml(dpMeta.level) + '</span>' +
          '<span class="mchip entry">' + escHtml(dpMeta.entry) + ' 입수</span>' +
          (dpMeta.note ? '<span class="mchip">' + escHtml(dpMeta.note) + '</span>' : '');
      } else {
        shMeta.hidden = true;
        shMeta.innerHTML = '';
      }
    }

    var stabs = sheetTabsEl.querySelectorAll('.stab');
    for (var si = 0; si < stabs.length; si++) stabs[si].classList.toggle('active', stabs[si].dataset.tab === state.sheetTab);

    if (d.loading) {
      setDiveInfo(null); setDiveCard(null); setDiveKey(null); setTideCard(null);
      shNow.innerHTML = ''; shHint.textContent = ''; shRows.innerHTML = '';
      showSheetState('loading');
      applyDetailTab();
      return;
    }
    if (d.error) {
      setDiveInfo(null); setDiveCard(null); setDiveKey(null); setTideCard(null);
      shNow.innerHTML = ''; shHint.textContent = ''; shRows.innerHTML = '';
      showSheetState('error', d.error);
      applyDetailTab();
      return;
    }
    hideSheetState();

    if (!d.placeId) maybeFetchPointEnsemble(d); /* lazy: only when days 15~30 are actually viewed */

    /* 🏝️ 육지(제주시·서귀포·내륙 탭 등)는 해양 데이터가 없어 다이빙·물때 대신 예보만 보여 준다 */
    var land = detailIsLand(d);
    var times = detailTimes(d);
    var hour = state.hour;
    if (hour > times.length - 1) { hour = times.length - 1; }
    var tStr = times[hour];
    var mi = maIdxForTime(tStr);
    var maAll = land ? null : detailMa(d);
    var ma = (maAll && mi >= 0) ? maAll : null;
    var fc = detailFc(d);
    if (!fc) return;
    var wnd = windAt(fc, hour);
    var altOn = state.alt !== '10m';
    var wg = altOn ? NaN : fc.wg[hour];
    var t2 = fc.t2[hour], pp = fc.pp[hour], pr = fc.pr[hour], wc = fc.wc[hour];
    var wh = ma ? ma.wh[mi] : NaN, wdir = ma ? ma.wdir[mi] : NaN, wp = ma ? ma.wp[mi] : NaN;
    var sh = ma ? ma.sh[mi] : NaN, sdir = ma ? ma.sdir[mi] : NaN, sp = ma ? ma.sp[mi] : NaN, sst = ma ? ma.sst[mi] : NaN;

    /* 🤿 다이빙 적합도 카드 + 핵심 4개 수치 2×2 카드 (바다·다이빙 포인트만) */
    var boholLoc = isBoholCoord(d.lat, d.lon);
    var dv = land ? null : diveEvaluate(fc, maAll, times, hour, { placeId: d.placeId, lat: d.lat, lon: d.lon });
    setDiveInfo(d.divePoint);
    setDiveCard(dv, tStr);
    setDiveKey(dv);
    /* 🌊 물때 · 만조·간조 & 일출·일몰 카드 (바다·다이빙 포인트만)
       🇵🇭 보홀은 한국 KHOA 물때를 시도하지 않고 안내 문구만 표시 */
    var tideTd = land ? null : tideEvaluate(fc, maAll, times, hour, tStr);
    if (tideTd && !tideTd.long && !boholLoc) {
      var khoaSt = khoaStationFor(d.lat, d.lon);
      if (khoaSt && getKhoaKey()) {
        var kck = khoaCacheKey(khoaSt, tideTd.date);
        var khit = khoaCache.get(kck);
        var kfresh = khit && (Date.now() - khit.stamp <= KHOA_TTL);
        if (kfresh) {
          if (khit.status === 'ok') applyKhoaToTide(tideTd, khit, tStr);
        } else {
          fetchKhoaTide(khoaSt, tideTd.date, function () { khoaMaybeRender(); });
        }
      }
    }
    if (!land && boholLoc) showBoholTideNote();
    else setTideCard(tideTd);

    var w = windParts(wnd.sp), g = windParts(wg);
    var wmo = wmoInfo(wc);
    var noMa = (maAll && mi < 0) ? '이 시간 파도 예보 없음' : '파도 자료 없음';
    var waveSub = ma ? dirName(wdir) + '에서' : noMa;
    var swellSub = ma ? dirName(sdir) + '에서 · ' + fmtOpt(sp, 0, 's') : noMa;
    var windSub = altOn ? ALT_INFO[state.alt].label + ' 풍속' : dirName(wnd.dir) + '풍';
    shNow.innerHTML =
      ncard('💨 바람', w.n, w.u, windSub, wnd.dir) +
      ncard('🌪️ 돌풍', g.n, g.u, altOn ? '고도에서는 미제공' : '최대 순간풍속', null) +
      (land ? '' :
        ncard('🌊 파고', fmtOpt(wh, 1, 'm'), '', waveSub, wdir) +
        ncard('🌊 너울', fmtOpt(sh, 1, 'm'), '', swellSub, sdir) +
        ncard('⏱️ 파주기', fmtOpt(wp, 1, 's'), '', '파도 주기', null) +
        ncard('🌡️ 수온', fmtOpt(sst, 1, '°C'), '', '해수면 온도', null)) +
      ncard('🌡️ 기온', fmtOpt(t2, 1, '°C'), '', wmo[0] + ' ' + wmo[1], null) +
      ncard('💧 강수', fmtOpt(pp, 0, '%'), '', fmtOpt(pr, 1, 'mm'), null);

    var scrollTop = shList.scrollTop;
    if (state.sheetTab === 'hourly') {
      var split = times.length >= 720 ? 336 : 1e9;
      shHint.textContent = hour >= split ? '중장기 앙상블 · 추세 참고' : '선택 시간부터 24시간';
      var rows = '';
      var end = Math.min(times.length - 1, hour + 23);
      for (var i = hour; i <= end; i++) rows += hourlyRowHTML(fc, maAll, i, i === hour, times, land);
      shRows.innerHTML = rows;
    } else {
      shHint.textContent = Math.round(times.length / 24) + '일 · 일별 최대값';
      shRows.innerHTML = dailyHTML(fc, maAll, times);
    }
    applyDetailTab();
    if (fresh) shList.scrollTop = 0; else shList.scrollTop = scrollTop;
  }

  function hourlyRowHTML(fc, maAll, idx, isNow, times, land) {
    var t = times[idx];
    var mi = maIdxForTime(t);
    var ma = (maAll && mi >= 0) ? maAll : null;
    var wnd = windAt(fc, idx);
    var w = windParts(wnd.sp);
    var g = windParts(state.alt === '10m' ? fc.wg[idx] : NaN);
    var arrow = arrowHTML(wnd.dir);
    var wh = ma ? ma.wh[mi] : NaN, sh = ma ? ma.sh[mi] : NaN, wp = ma ? ma.wp[mi] : NaN, sst = ma ? ma.sst[mi] : NaN;
    var prob = fc.pp[idx], precip = fc.pr[idx], temp = fc.t2[idx];
    var drop = (prob === prob) ? '💧' + fmtOpt(prob, 0, '%') : '💧' + fmtOpt(precip, 1, 'mm');
    var l2 = land
      ? '🌡 ' + fmtOpt(temp, 1, '°') + ' · ' + drop
      : (ma
        ? '🌊 ' + fmtOpt(wh, 1, 'm') + ' · 너울 ' + fmtOpt(sh, 1, 'm') + ' · ' + fmtOpt(wp, 1, 's') + ' · 수온 ' + fmtOpt(sst, 1, '°') + ' · 🌡 ' + fmtOpt(temp, 1, '°') + ' · ' + drop
        : '🌊 – · 🌡 ' + fmtOpt(temp, 1, '°') + ' · ' + drop);
    return '<div class="hr' + (isNow ? ' now' : '') + '">' +
      '<div class="hr-time"><b>' + fmtHM(t) + '</b><span>' + fmtMD(t) + ' (' + dayOfWeek(t) + ')</span></div>' +
      '<div class="hr-main">' +
      '<div class="l1">💨 <b>' + w.n + '</b><i>' + w.u + '</i> ' + arrow + ' <em>돌풍 ' + g.n + (g.u ? ' ' + g.u : '') + '</em></div>' +
      '<div class="l2">' + l2 + '</div>' +
      '</div></div>';
  }

  function dailyHTML(fc, maAll, times) {
    var groups = dayGroupsFor(times);
    var split = times.length >= 720 ? 336 : 1e9;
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
        var c = fc.wc ? fc.wc[i] : 255; if (c !== 255) wcCount[c] = (wcCount[c] || 0) + 1;
      }
      var wc = -1, best = 0;
      for (var kk in wcCount) { if (wcCount[kk] > best) { best = wcCount[kk]; wc = +kk; } }
      var wmo = wc < 0 ? WMO_UNKNOWN : wmoInfo(wc);
      var maxWh = NaN, maxSh = NaN, maxSp = NaN, sumSst = 0, cntSst = 0, hasMa = false;
      if (maAll) {
        for (var j = g.start; j <= g.end; j++) {
          var mi = maIdxForTime(times[j]);
          if (mi < 0) continue;
          var a = maAll.wh[mi]; if (a === a) { hasMa = true; if (!(a <= maxWh)) maxWh = a; }
          var b = maAll.sh[mi]; if (b === b && !(b <= maxSh)) maxSh = b;
          var p2 = maAll.wp[mi]; if (p2 === p2 && !(p2 <= maxSp)) maxSp = p2;
          var st = maAll.sst[mi]; if (st === st) { sumSst += st; cntSst++; }
        }
      }
      var wmax = isFinite(maxW) ? windParts(maxW) : { n: '–', u: '' };
      var gmax = isFinite(maxG) ? windParts(maxG) : { n: '–', u: '' };
      var badgeTag = gi === 0 ? '<span class="dr-today">오늘</span>' : gi === 1 ? '<span class="dr-today">내일</span>' : (g.start >= split ? '<span class="dr-long">중장기 앙상블</span>' : '');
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

  /* =========================================================
   *  Favorites (localStorage) & Search (Open-Meteo Geocoding)
   * ========================================================= */
  function loadFavs() {
    try {
      var a = JSON.parse(localStorage.getItem(FAV_KEY) || '[]');
      return Array.isArray(a) ? a.filter(function (f) { return f && isFinite(f.lat) && isFinite(f.lon) && f.name; }) : [];
    } catch (e) { return []; }
  }
  function saveFavs(list) { try { localStorage.setItem(FAV_KEY, JSON.stringify(list)); } catch (e) {} }
  function isFavPoint(lat, lon) {
    var list = loadFavs();
    for (var i = 0; i < list.length; i++) if (Math.abs(list[i].lat - lat) < 0.02 && Math.abs(list[i].lon - lon) < 0.02) return true;
    return false;
  }
  function updateFavBtn() {
    if (!shFav) return;
    var d = state.detail;
    var on = !!d && isFavPoint(d.lat, d.lon);
    shFav.textContent = on ? '★' : '☆';
    shFav.classList.toggle('on', on);
    shFav.setAttribute('aria-label', on ? '즐겨찾기 해제' : '즐겨찾기 저장');
  }
  function toggleFavCurrent() {
    var d = state.detail;
    if (!d || d.loading || d.error) return;
    var list = loadFavs(), i;
    for (i = 0; i < list.length; i++) {
      if (Math.abs(list[i].lat - d.lat) < 0.02 && Math.abs(list[i].lon - d.lon) < 0.02) break;
    }
    if (i < list.length) {
      var nm = list[i].name; list.splice(i, 1); saveFavs(list);
      toast('즐겨찾기에서 삭제했습니다: ' + nm, 2200);
    } else {
      var name = (d.name && d.name !== '선택한 위치') ? d.name : '위치 ' + Math.abs(d.lat).toFixed(2) + '°' + (d.lat >= 0 ? 'N' : 'S') + ' ' + Math.abs(d.lon).toFixed(2) + '°' + (d.lon >= 0 ? 'E' : 'W');
      list.unshift({ name: name, lat: +d.lat.toFixed(4), lon: +d.lon.toFixed(4) });
      saveFavs(list);
      toast('⭐ 즐겨찾기에 저장했습니다: ' + name, 2400);
    }
    updateFavBtn();
    if (!searchModal.hidden) renderFavs();
  }
  function geocode(name) {
    var u = 'https://geocoding-api.open-meteo.com/v1/search?name=' + encodeURIComponent(name) + '&count=8&language=ko&format=json';
    return fetchJson(u, 15000).then(function (j) { return (j && j.results) || []; }, function () { return []; });
  }
  function diveSearchMatches(q) {
    var qq = String(q || '').replace(/\s+/g, '').toLowerCase();
    if (!qq) return [];
    var out = [];
    for (var i = 0; i < DIVE_POINTS.length; i++) {
      var p = DIVE_POINTS[i];
      var hay = (p.name + ' ' + p.label + ' ' + p.area + ' ' + p.zone + (ptRegion(p) === 'bohol' ? ' 보홀 bohol' : '')).replace(/\s+/g, '').toLowerCase();
      if (hay.indexOf(qq) === -1) continue;
      var nm = p.name.replace(/\s+/g, '').toLowerCase();
      var lb = p.label.replace(/\s+/g, '').toLowerCase();
      var score = (nm.indexOf(qq) === 0) ? 0 : ((lb.indexOf(qq) === 0) ? 1 : 2);
      out.push({ kind: 'divept', id: p.id, score: score, idx: i });
    }
    out.sort(function (a, b) { return a.score - b.score || a.idx - b.idx; });
    return out;
  }
  function renderSearchAll(local, remote) {
    var rows = [], i;
    for (i = 0; i < local.length; i++) {
      var p = divePointById(local[i].id);
      if (!p) continue;
      rows.push({ kind: 'divept', id: p.id, name: p.name, sub: (ptRegion(p) === 'bohol' ? '🇵🇭 보홀 ' + p.zone + ' · ' : '') + p.area + ' · ' + p.depth + ' · ' + p.level + ' · ' + p.entry });
    }
    for (i = 0; i < remote.length; i++) {
      var r = remote[i];
      var sub = [(r.admin1 && r.admin1 !== r.name ? r.admin1 : ''), r.country || r.country_code || ''].filter(Boolean).join(' · ');
      rows.push({ kind: 'geo', lat: +r.latitude, lon: +r.longitude, name: r.name, sub: sub });
    }
    searchResults._results = rows;
    searchResults.innerHTML = rows.map(function (r2, idx) {
      var icon = r2.kind === 'divept' ? '🤿' : '📍';
      return '<button class="srow' + (r2.kind === 'divept' ? ' srow-dive' : '') + '" data-i="' + idx + '"><span class="si2">' + icon + '</span><span class="st1"><b>' + escHtml(r2.name) + '</b><span>' + escHtml(r2.sub) + '</span></span><span class="dchev">›</span></button>';
    }).join('');
  }
  function doSearch(q) {
    q = (q || '').trim();
    var seq = ++searchSeq;
    if (!q) { searchResults.innerHTML = ''; searchStatus.textContent = ''; searchResults._results = []; return; }
    var local = diveSearchMatches(q);
    renderSearchAll(local, []);
    searchStatus.textContent = local.length ? ('다이빙 포인트 ' + local.length + '곳 · 다른 위치도 찾는 중…') : '검색 중…';
    var alias = GEO_ALIASES[q];
    var queries = [q];
    if (alias && alias.toLowerCase() !== q.toLowerCase()) queries.push(alias);
    Promise.all(queries.map(geocode)).then(function (lists) {
      if (seq !== searchSeq) return;
      var seen = {}, merged = [];
      lists.forEach(function (rs) {
        rs.forEach(function (r) {
          var key = (+r.latitude).toFixed(2) + ',' + (+r.longitude).toFixed(2);
          if (seen[key]) return; seen[key] = 1; merged.push(r);
        });
      });
      var hasHangul = function (s2) { return /[가-힣]/.test(s2 || ''); };
      merged.sort(function (a, b) {
        var ha = hasHangul(a.name) ? 1 : 0, hb = hasHangul(b.name) ? 1 : 0;
        if (ha !== hb) return hb - ha;
        return (b.population || 0) - (a.population || 0);
      });
      var remote = merged.slice(0, 10);
      renderSearchAll(local, remote);
      if (!local.length && !remote.length) { searchStatus.textContent = '검색 결과가 없습니다. 다른 이름(영문 등)으로 시도해 보세요.'; return; }
      var parts = [];
      if (local.length) parts.push('다이빙 포인트 ' + local.length + '곳');
      if (remote.length) parts.push('지역 ' + remote.length + '곳');
      searchStatus.textContent = parts.join(' · ') + '을 찾았습니다';
    });
  }
  function renderFavs() {
    var list = loadFavs();
    if (!list.length) {
      favList.innerHTML = '<div class="fav-empty">아직 즐겨찾기가 없습니다.<br>지도에서 지점을 누르고 상세 시트의 ☆를 눌러 저장하세요.</div>';
      return;
    }
    favList.innerHTML = list.map(function (f, i) {
      return '<div class="srow fav-item" data-i="' + i + '" role="button" tabindex="0"><span class="si2">⭐</span><span class="st1"><b>' + escHtml(f.name) + '</b><span>' + Math.abs(f.lat).toFixed(2) + '°' + (f.lat >= 0 ? 'N' : 'S') + ' ' + Math.abs(f.lon).toFixed(2) + '°' + (f.lon >= 0 ? 'E' : 'W') + '</span></span><button class="sdel" data-i="' + i + '" aria-label="즐겨찾기 삭제" title="삭제">✕</button></div>';
    }).join('');
  }
  function openSearch() {
    searchModal.hidden = false;
    renderFavs();
    setTimeout(function () { try { searchInput.focus(); } catch (e) {} }, 30);
    if (searchInput.value && searchInput.value.trim()) doSearch(searchInput.value);
  }
  function closeSearch() { searchModal.hidden = true; }
  function jumpTo(lat, lon, name) {
    closeSearch(); closeDrawer();
    stopPlay(); stopRadarPlay();
    if (state.radarOn) exitRadar();
    map.flyTo([lat, lon], 9, { duration: 0.9 });
    openCoordDetail(lat, lon, name || null);
  }

  /* =========================================================
   *  Layout vars
   * ========================================================= */
  function updateLayoutVars() {
    var root = document.documentElement;
    if (dockEl) root.style.setProperty('--dock-h', Math.round(dockEl.offsetHeight) + 'px');
    if (layerWrap) root.style.setProperty('--top-h', Math.round(layerWrap.getBoundingClientRect().bottom + 4) + 'px');
    updateSubRowFade();
  }

  /* =========================================================
   *  Loader
   * ========================================================= */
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
    playBtn.addEventListener('click', function () {
      if (state.radarOn) { if (state.radar.playing) stopRadarPlay(); else startRadarPlay(); }
      else togglePlay();
    });
    hourSlider.addEventListener('input', function () {
      var v = +hourSlider.value;
      if (state.radarOn) {
        var r = state.radar;
        if (!r.loaded) return;
        stopRadarPlay();
        r.live = (v === r.latestPast);
        r.idx = clamp(v, 0, r.frames.length - 1);
        applyRadarFrame();
      } else {
        stopPlay();
        setHour(v);
      }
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
    radarLiveBtn.addEventListener('click', function () {
      var r = state.radar;
      if (!r.loaded) return;
      stopRadarPlay();
      r.live = true;
      r.idx = r.latestPast;
      applyRadarFrame();
    });
    refreshBtn.addEventListener('click', function () {
      if (!data) { loadView(true, true); return; }
      stopPlay(); stopRadarPlay();
      setDetail(null);
      loadView(false, true);
    });
    retryBtn.addEventListener('click', function () { loadView(true, true); });

    shClose.addEventListener('click', function () { stopPlay(); setDetail(null); markActiveBadge(null); });
    shFav.addEventListener('click', toggleFavCurrent);
    sheetTabsEl.addEventListener('click', function (e) {
      var b = e.target.closest('.stab');
      if (!b) return;
      state.sheetTab = b.dataset.tab;
      renderDetail(true);
    });
    if (shDtabs) shDtabs.addEventListener('click', function (e) {
      var b = e.target.closest('.dtab');
      if (!b) return;
      if (state.detail && detailIsLand(state.detail)) return;
      state.detailTab = b.dataset.dtab || 'dive';
      applyDetailTab();
      if (shList) shList.scrollTop = 0;
    });

    /* drawer */
    menuBtn.addEventListener('click', openDrawer);
    if (btnTheme) btnTheme.addEventListener('click', function () { setTheme(isLightTheme() ? 'dark' : 'light'); });
    if (regionSeg) regionSeg.addEventListener('click', function (e) {
      var rb = e.target.closest('button[data-region]');
      if (rb) setRegion(rb.dataset.region);
    });
    if (divePtsBtn) divePtsBtn.addEventListener('click', function () { toggleDivePoints(); });
    drawerClose.addEventListener('click', closeDrawer);
    drawerBackdrop.addEventListener('click', closeDrawer);
    drawerRadar.addEventListener('click', function () { closeDrawer(); enterRadar(); });
    drawer.addEventListener('click', function (e) {
      var tbtn = e.target.closest('#themeSeg .tseg-btn');
      if (tbtn) { setTheme(tbtn.dataset.theme || 'light'); return; }
      var zchip = e.target.closest('.dzchip');
      if (zchip) {
        state.diveZone = zchip.dataset.zone || 'all';
        renderDivePtsList();
        flyToDiveZone(state.diveZone);
        return;
      }
      var dpt = e.target.closest('.dpt-item');
      if (dpt) {
        var dpid = dpt.dataset.id;
        if (dpid) jumpToDivePoint(dpid);
        return;
      }
      var ditem = e.target.closest('.ditem');
      if (ditem) {
        var pid = ditem.dataset.place;
        if (data && placeById(pid)) { openPlaceDetail(pid); closeDrawer(); }
        return;
      }
      var chip = e.target.closest('.dchip');
      if (chip) {
        setVar(chip.dataset.var);
        if (window.innerWidth < 760) closeDrawer();
        return;
      }
      var ub = e.target.closest('#dUnitSeg button');
      if (ub) { setUnits(ub.dataset.u); return; }
      var ab = e.target.closest('#altSeg button');
      if (ab) { setAlt(ab.dataset.alt); return; }
    });
    swParticles.addEventListener('change', function () {
      state.particlesOn = !!swParticles.checked;
      if (!state.particlesOn) clearParticleCanvas();
      lastFrameTs = 0;
    });
    swIsobars.addEventListener('change', function () {
      state.isobarsOn = !!swIsobars.checked;
      scheduleIsobar();
    });

    /* 🏛️ 국립해양조사원 공식 물때 키 (이 폰 localStorage에만 저장) */
    function applyKhoaKeyFromInput() {
      var v = khoaKeyInput ? khoaKeyInput.value.trim() : '';
      if (!v) { toast('공공데이터포털 인증키를 입력해 주세요.', 2200); return; }
      saveKhoaKey(v);
      toast('국립해양조사원 공식 물때 키를 이 폰에 저장했어요.', 2400);
      if (state.detail && !state.detail.loading && !state.detail.error) renderDetail(false);
    }
    if (khoaSaveBtn) khoaSaveBtn.addEventListener('click', applyKhoaKeyFromInput);
    if (khoaKeyInput) khoaKeyInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); applyKhoaKeyFromInput(); }
    });
    if (khoaClearBtn) khoaClearBtn.addEventListener('click', function () {
      if (!getKhoaKey()) { toast('저장된 공식 물때 키가 없어요.', 1800); return; }
      saveKhoaKey('');
      toast('저장된 공식 물때 키를 삭제했어요. 무료 모델로 표시합니다.', 2400);
      if (state.detail && !state.detail.loading && !state.detail.error) renderDetail(false);
    });

    /* search + favorites */
    searchBtn.addEventListener('click', openSearch);
    searchClose.addEventListener('click', closeSearch);
    searchModal.addEventListener('click', function (e) { if (e.target === searchModal) closeSearch(); });
    searchInput.addEventListener('input', function () {
      clearTimeout(searchTimer);
      var q = searchInput.value;
      searchTimer = setTimeout(function () { doSearch(q); }, 320);
    });
    searchInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        var first = searchResults.querySelector('.srow');
        if (first) first.click();
      }
    });
    searchResults.addEventListener('click', function (e) {
      var row = e.target.closest('.srow');
      if (!row) return;
      var r = (searchResults._results || [])[+row.dataset.i];
      if (!r) return;
      if (r.kind === 'divept') jumpToDivePoint(r.id);
      else jumpTo(r.lat, r.lon, r.name);
    });
    favList.addEventListener('click', function (e) {
      var del = e.target.closest('.sdel');
      var list = loadFavs();
      if (del) {
        var i = +del.dataset.i;
        if (list[i]) { var nm = list[i].name; list.splice(i, 1); saveFavs(list); renderFavs(); updateFavBtn(); toast('즐겨찾기에서 삭제했습니다: ' + nm, 2000); }
        return;
      }
      var item = e.target.closest('.fav-item');
      if (item) {
        var f = list[+item.dataset.i];
        if (f) jumpTo(f.lat, f.lon, f.name);
      }
    });

    var resizeT = null;
    window.addEventListener('resize', function () {
      clearTimeout(resizeT);
      resizeT = setTimeout(function () {
        updateLayoutVars();
        resizeCanvases();
        scheduleBadgeLayout();
        scheduleDivePointLayout();
      }, 120);
    });
    window.addEventListener('orientationchange', function () {
      setTimeout(function () { updateLayoutVars(); resizeCanvases(); scheduleBadgeLayout(); scheduleDivePointLayout(); }, 350);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (!searchModal.hidden) { closeSearch(); return; }
        if (drawer.classList.contains('open')) { closeDrawer(); return; }
        stopPlay(); stopRadarPlay(); setDetail(null); markActiveBadge(null);
        return;
      }
      if (e.target && e.target.closest && e.target.closest('input,button,textarea')) return;
      if (e.key === ' ') { e.preventDefault(); if (state.radarOn) { if (state.radar.playing) stopRadarPlay(); else startRadarPlay(); } else togglePlay(); }
      else if (!state.radarOn && e.key === 'ArrowRight') { stopPlay(); setHour(state.hour + 1); }
      else if (!state.radarOn && e.key === 'ArrowLeft') { stopPlay(); setHour(state.hour - 1); }
    });
  }

  /* =========================================================
   *  Boot
   * ========================================================= */
  function boot() {
    loaderEl = $('loader'); loaderText = $('loaderText'); retryBtn = $('retryBtn');
    sheetEl = $('sheet'); shName = $('shName'); shSub = $('shSub'); shMeta = $('shMeta'); shNow = $('shNow'); shList = $('shList'); shRows = $('shRows'); shHint = $('shHint'); shClose = $('shClose'); shFav = $('shFav'); shDive = $('shDive'); shDiveKey = $('shDiveKey'); shTide = $('shTide'); shDiveInfo = $('shDiveInfo');
    shDtabs = $('shDtabs'); shState = $('shState'); shPanelDive = $('shPanelDive'); shPanelTide = $('shPanelTide'); shPanelForecast = $('shPanelForecast');
    divePtsBtn = $('divePtsBtn'); divePtsSec = $('divePtsSec'); divePtsList = $('divePtsList'); divePtsNote = $('divePtsNote'); diveZoneChips = $('diveZoneChips');
    sheetTabsEl = sheetEl.querySelector('.sheet-tabs');
    timeMain = $('timeMain'); timeSub = $('timeSub'); dockNow = $('dockNow');
    hourSlider = $('hourSlider'); dayPills = $('dayPills'); playBtn = $('playBtn');
    legendTitle = $('legendTitle'); legendNote = $('legendNote'); legendBar = $('legendBar'); legendTicks = $('legendTicks');
    layerRow = $('layerRow'); subRow = $('subRow'); unitToggle = $('unitToggle');
    refreshBtn = $('refreshBtn'); toastEl = $('toast'); brandSub = $('brandSub'); longBadge = $('longBadge');
    dockEl = $('dock'); layerWrap = $('layerWrap'); topbarEl = $('topbar');
    radarBar = $('radarBar'); radarLiveBtn = $('radarLiveBtn'); radarInfo = $('radarInfo');
    drawer = $('drawer'); drawerBackdrop = $('drawerBackdrop'); drawerClose = $('drawerClose'); drawerRadar = $('drawerRadar');
    diveSec = $('diveSec'); diveList = $('diveList'); diveSecNote = $('diveSecNote');
    dUnitSeg = $('dUnitSeg'); altSeg = $('altSeg'); swParticles = $('swParticles'); swIsobars = $('swIsobars');
    searchModal = $('searchModal'); searchInput = $('searchInput'); searchClose = $('searchClose');
    searchResults = $('searchResults'); searchStatus = $('searchStatus'); favList = $('favList');
    searchBtn = $('searchBtn'); menuBtn = $('menuBtn');
    khoaStatus = $('khoaStatus'); khoaKeyInput = $('khoaKeyInput'); khoaSaveBtn = $('khoaSaveBtn'); khoaClearBtn = $('khoaClearBtn');
    themeSeg = $('themeSeg');
    btnTheme = $('btnTheme');
    brandTitle = topbarEl ? topbarEl.querySelector('.brand h1') : $('brandTitle');
    regionSeg = $('regionSeg');

    initTheme();
    consumeKhoaHash();
    updateKhoaUI();
    initMap();
    buildDrawerChips();
    renderDivePtsList();
    bindUI();
    updateLayoutVars();
    fitJeju();
    updateDivePointMode();
    loadView(true, false);
    startParticlesLoop();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();

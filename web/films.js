// Shared film catalogue for every tab: seller films, example films and the ones this phone measured.
// hex = colour seen at 15, 25, 45, 75 and 110 degrees off the mirror reflection.
(function (root) {
  'use strict';
  var STORE = 'wrapviz.films.v1', SEL = 'wrapviz.selected.v1';

  function mixHex(a, b, t) {
    var out = '#';
    for (var i = 1; i < 7; i += 2) {
      var v = Math.round(parseInt(a.substr(i, 2), 16) * (1 - t) + parseInt(b.substr(i, 2), 16) * t).toString(16).toUpperCase();
      out += v.length < 2 ? '0' + v : v;
    }
    return out;
  }
  // highlight / body / shade colours read off the seller's roll swatches, spread over the five angles
  function fromSwatch(code, name, hi, mid, lo) {
    return { code: code, name: name, group: 'KENTEER PET 글로시 메탈릭', type: '메탈릭', approx: true,
      hex: [hi, mixHex(hi, mid, 0.5), mid, mixHex(mid, lo, 0.6), lo], sparkle: 0.5, flakes: 85 };
  }
  var SELLER = [
    fromSwatch('KCW-2153', '미드나이트 퍼플', '#B07AF0', '#3A1E78', '#120A2A'),
    fromSwatch('KCW-2157', '핑크 마젠타', '#F06AB0', '#C4267E', '#6E1147'),
    fromSwatch('KCW-2158', '실버', '#E6E8EA', '#A9ADB1', '#5E6266'),
    fromSwatch('KCW-2159', '민트 틸', '#7FE8D6', '#2FB3A0', '#116A60'),
    fromSwatch('KCW-2160', '블랙 퍼플', '#B58AD8', '#3A2748', '#120D18'),
    fromSwatch('KCW-2161', '골드', '#F4C95A', '#C98F16', '#6E4A08'),
    fromSwatch('KCW-2162', '블랙 그린', '#8FE0C4', '#1F4A40', '#0B1614'),
    fromSwatch('KCW-2163', '블루', '#6E8CF0', '#2438B4', '#10195E'),
    fromSwatch('KCW-2164', '다크 틸 그린', '#7FD6B8', '#1C5A4C', '#0A2019'),
    fromSwatch('KCW-2165', '미드나이트 네이비', '#AFC4F2', '#1B2450', '#0A0D1E'),
    fromSwatch('KCW-2166', '네이비 블루', '#5E78E0', '#1A2670', '#0A0F30'),
    fromSwatch('KCW-2167', '다크 와인', '#E88AB0', '#5A1E30', '#1E0A10'),
    fromSwatch('KCW-2168', '차콜 블랙', '#A8AAAC', '#3A3B3D', '#121213'),
    fromSwatch('KCW-2169', '레드', '#F0705A', '#B8281C', '#5A100C'),
    fromSwatch('KCW-2170', '다크 퍼플', '#9A72D0', '#2E1E50', '#100B1E')
  ];
  var EXAMPLES = [
    { code: 'EX-CS01', name: '퍼플 틸 시프트', type: '컬러시프트', hex: ['#9A45D6', '#6A4BD0', '#3566CC', '#0E93BE', '#12ADA2'], sparkle: 0.55, flakes: 80 },
    { code: 'EX-CS02', name: '에메랄드 골드 시프트', type: '컬러시프트', hex: ['#E0C84A', '#A4CC4C', '#42B86C', '#18927C', '#0F6E7A'], sparkle: 0.45, flakes: 85 },
    { code: 'EX-PL01', name: '루즈 핑크 펄', type: '펄', hex: ['#FFD3DE', '#F9B9C9', '#EF9FB4', '#DB8AA0', '#C1788D'], sparkle: 0.28, flakes: 110 },
    { code: 'EX-PL02', name: '샴페인 골드 펄', type: '펄', hex: ['#F8EAC6', '#E5D09C', '#C6AA70', '#9E8653', '#786640'], sparkle: 0.38, flakes: 105 },
    { code: 'EX-SD01', name: '솔리드 화이트', type: '솔리드', hex: ['#F4F4F0', '#F2F2EE', '#EFEFEB', '#EAEAE6', '#E4E4E0'], sparkle: 0, flakes: 80 }
  ].map(function (f) { f.group = '예시 (실제 제품 아님)'; return f; });

  function validHex(h) { return typeof h === 'string' && /^#[0-9a-fA-F]{6}$/.test(h); }
  function valid(f) { return f && typeof f.name === 'string' && Array.isArray(f.hex) && f.hex.length >= 1 && f.hex.length <= 5 && f.hex.every(validHex); }
  var custom = [];
  try { var saved = JSON.parse(localStorage.getItem(STORE)); if (Array.isArray(saved)) custom = saved.filter(valid); } catch (e) { /* no storage here */ }
  custom.forEach(function (f) { f.group = '내가 측정하거나 추가한 색'; });
  var listeners = [], selKey = null;
  try { selKey = localStorage.getItem(SEL); } catch (e) { /* ignore */ }

  function key(f) { return (f.code || 'c') + '|' + f.name; }
  function all() { return SELLER.concat(EXAMPLES, custom); }
  function lin(h) { return [1, 3, 5].map(function (i) { var c = parseInt(h.substr(i, 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }); }
  /** Stretch 1 to 5 colours over the five angle slots, as linear RGB. */
  function five(hexes) {
    var cols = hexes.map(lin), out = [];
    for (var i = 0; i < 5; i++) {
      if (cols.length === 1) { out.push(cols[0]); continue; }
      var pos = i / 4 * (cols.length - 1), k = Math.min(Math.floor(pos), cols.length - 2), f = pos - k;
      out.push([0, 1, 2].map(function (c) { return cols[k][c] + (cols[k + 1][c] - cols[k][c]) * f; }));
    }
    return out;
  }
  function toHex(c) {
    return '#' + c.map(function (v) {
      v = Math.max(0, Math.min(1, v));
      var e = Math.round((v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255).toString(16).toUpperCase();
      return e.length < 2 ? '0' + e : e;
    }).join('');
  }
  function emit() { listeners.forEach(function (fn) { try { fn(); } catch (e) { /* one tab failing must not stop the others */ } }); }

  root.WrapFilms = {
    all: all, key: key, five: five, toHex: toHex, validHex: validHex,
    selected: function () { var a = all(); for (var i = 0; i < a.length; i++) if (key(a[i]) === selKey) return a[i]; return a[0]; },
    select: function (f) { selKey = key(f); try { localStorage.setItem(SEL, selKey); } catch (e) { /* ignore */ } emit(); },
    add: function (f) {
      if (!valid(f)) return false;
      f.group = '내가 측정하거나 추가한 색';
      custom.push(f);
      try { localStorage.setItem(STORE, JSON.stringify(custom)); } catch (e) { /* kept for this visit only */ }
      emit();
      return true;
    },
    remove: function (f) {
      var i = custom.indexOf(f);
      if (i < 0) return;
      custom.splice(i, 1);
      try { localStorage.setItem(STORE, JSON.stringify(custom)); } catch (e) { /* ignore */ }
      emit();
    },
    isCustom: function (f) { return custom.indexOf(f) >= 0; },
    onChange: function (fn) { listeners.push(fn); }
  };
})(window);

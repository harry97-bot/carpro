// Catalogue tab: film codes on one side, the rotating car on the other; pressing a code paints the car.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var F = window.WrapFilms, ANGLES = [15, 25, 45, 75, 110];
  var stage = window.WrapCar ? window.WrapCar.init($('view')) : null;
  if (!stage) { $('view').style.display = 'none'; $('noGl').style.display = 'block'; }
  var gloss = 1, shown = null;

  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function push() {
    var f = F.selected();
    if (!stage || !f) return;
    stage.setPaint({ cols: F.five(f.hex), sparkle: parseInt($('kSpark').value, 10) / 100, flakes: 70 + 1.5 * parseInt($('kGrain').value, 10), gloss: gloss });
  }
  function showSelected() {
    var f = F.selected();
    if (!f) return;
    if (shown !== F.key(f)) {
      shown = F.key(f);
      $('kSpark').value = Math.round((f.sparkle || 0) * 100);
      $('kGrain').value = Math.round(Math.max(0, Math.min(100, ((f.flakes || 80) - 40) / 0.9)));
    }
    $('selName').textContent = f.name;
    $('selCode').textContent = (f.code || '직접 추가한 색') + (f.approx ? ' · 판매자 사진 기준 근사색' : '');
    $('selType').textContent = f.type || '측정 색';
    $('nowName').textContent = (f.code ? f.code + ' ' : '') + f.name;
    var box = $('angles');
    box.textContent = '';
    F.five(f.hex).forEach(function (c, i) {
      var d = el('div'), sw = el('b'), hx = F.toHex(c);
      sw.style.background = hx;
      d.appendChild(sw); d.appendChild(el('span', 'num', ANGLES[i] + '°')); d.appendChild(el('code', null, hx));
      box.appendChild(d);
    });
    Array.prototype.forEach.call(document.querySelectorAll('#films button.film'), function (b) { b.setAttribute('aria-pressed', b.dataset.key === shown ? 'true' : 'false'); });
    push();
  }
  function renderList() {
    var wrap = $('films'), groups = {}, order = [];
    wrap.textContent = '';
    F.all().forEach(function (f) { if (!groups[f.group]) { groups[f.group] = []; order.push(f.group); } groups[f.group].push(f); });
    order.forEach(function (g) {
      wrap.appendChild(el('h3', null, g));
      var ul = el('ul');
      groups[g].forEach(function (f) {
        var li = el('li'), b = el('button', 'film'), bar = el('div', 'bar');
        b.type = 'button'; b.dataset.key = F.key(f); b.setAttribute('aria-pressed', 'false');
        bar.style.background = f.hex.length > 1 ? 'linear-gradient(100deg, ' + f.hex.join(', ') + ')' : f.hex[0];
        b.appendChild(bar); b.appendChild(el('span', 'nm', f.name)); b.appendChild(el('span', 'cd', (f.code || '추가한 색') + ' · ' + (f.type || '측정 색')));
        b.addEventListener('click', function () { F.select(f); });
        li.appendChild(b);
        if (F.isCustom(f)) {
          var del = el('button', 'del', '삭제');
          del.type = 'button';
          del.addEventListener('click', function () { F.remove(f); });
          li.appendChild(del);
        }
        ul.appendChild(li);
      });
      wrap.appendChild(ul);
    });
  }

  ['kSpark', 'kGrain'].forEach(function (id) { $(id).addEventListener('input', push); });
  [['fGloss', 1], ['fSatin', 0.45], ['fMatte', 0.08]].forEach(function (p) {
    $(p[0]).addEventListener('click', function () {
      gloss = p[1];
      ['fGloss', 'fSatin', 'fMatte'].forEach(function (id) { $(id).setAttribute('aria-pressed', id === p[0] ? 'true' : 'false'); });
      push();
    });
  });
  function setAuto(v) { if (stage) stage.setAuto(v); $('btnAuto').setAttribute('aria-pressed', v ? 'true' : 'false'); $('btnAuto').textContent = v ? '자동 회전' : '회전 멈춤'; }
  $('btnAuto').addEventListener('click', function () { setAuto($('btnAuto').getAttribute('aria-pressed') !== 'true'); });
  $('btnLeft').addEventListener('click', function () { if (stage) stage.rotate(-Math.PI / 8); setAuto(false); });
  $('btnRight').addEventListener('click', function () { if (stage) stage.rotate(Math.PI / 8); setAuto(false); });
  if (stage) stage.onUser = function () { setAuto(false); };
  document.addEventListener('keydown', function (e) {
    if (!stage || window.WrapUI.current() !== 'catalog' || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    if (e.key === 'ArrowLeft') { stage.rotate(-Math.PI / 16); setAuto(false); }
    if (e.key === 'ArrowRight') { stage.rotate(Math.PI / 16); setAuto(false); }
  });
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) setAuto(false);

  $('btnAdd').addEventListener('click', function () {
    var raw = $('paste').value.trim(), msg = $('addMsg'), data = null;
    msg.textContent = '';
    if (!raw) { msg.textContent = '붙여 넣은 내용이 없습니다.'; return; }
    var brace = raw.lastIndexOf('{');
    try { data = JSON.parse(brace >= 0 ? raw.slice(brace) : raw); } catch (e) { data = null; }
    if (!data) { var found = raw.match(/#[0-9a-fA-F]{6}/g); if (found) data = { hex: found.slice(0, 5) }; }
    if (!data || !Array.isArray(data.hex) || !data.hex.length || data.hex.length > 5 || !data.hex.every(F.validHex)) {
      msg.textContent = '색 코드를 읽지 못했습니다. HEX가 1~5개 들어 있는지 확인하세요.';
      return;
    }
    var f = {
      name: ($('addName').value.trim() || '추가한 색').slice(0, 40) + ' ' + new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }),
      hex: data.hex.map(function (h) { return h.toUpperCase(); }),
      sparkle: typeof data.sparkle === 'number' ? Math.max(0, Math.min(1, data.sparkle)) : 0.3,
      flakes: typeof data.flakes === 'number' ? Math.max(40, Math.min(130, data.flakes)) : 80,
      type: typeof data.type === 'string' ? data.type.slice(0, 20) : '측정 색'
    };
    F.add(f); F.select(f);
    $('paste').value = ''; $('addName').value = '';
    msg.textContent = '목록에 추가하고 차에 입혔습니다.';
  });

  F.onChange(function () { renderList(); showSelected(); });
  renderList();
  showSelected();
})();

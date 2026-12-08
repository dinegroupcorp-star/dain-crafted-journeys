/* 오후 2시 — 상권 착지 페이지 「지금 열린 곳」 카운터
 * window.OWHOO2_AREA.stores[].h = 일(0)~토(6) 영업시간 [오픈, 마감, 휴무, 브레이크오픈, 브레이크마감] (분)
 */
(function () {
  var A = window.OWHOO2_AREA;
  if (!A || !A.stores) return;
  var DAY = ['일', '월', '화', '수', '목', '금', '토'];
  function hm(m) { if (m === 1440) return '24:00'; m = ((m % 1440) + 1440) % 1440; return ('0' + Math.floor(m / 60)).slice(-2) + ':' + ('0' + (m % 60)).slice(-2); }
  function kst() {
    try { return new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Seoul' })); }
    catch (e) { return new Date(); }
  }
  var now = kst();
  var day = now.getDay();
  var t = now.getHours() * 60 + now.getMinutes();

  function stateOf(h) {
    var e = h[day];
    var prev = h[(day + 6) % 7];
    // 어제 영업이 자정을 넘겨 이어지는 경우
    if (prev && !prev[2] && prev[0] != null && prev[1] != null) {
      var pc = prev[1] <= prev[0] ? prev[1] + 1440 : prev[1];
      if (pc > 1440 && t < pc - 1440) return { code: 'open', text: '영업중 · ' + hm(pc) + '까지' };
    }
    if (!e || e[2]) return { code: 'closed', text: '오늘 휴무' };
    if (e[0] == null || e[1] == null) return { code: 'none', text: '시간 미확인' };
    var o = e[0], c = e[1] <= e[0] ? e[1] + 1440 : e[1];
    if (t < o) return { code: 'before', text: hm(o) + ' 오픈' };
    if (t >= c) return { code: 'after', text: '영업 종료' };
    if (e[3] != null && e[4] != null) {
      var bo = e[3], bc = e[4] <= e[3] ? e[4] + 1440 : e[4];
      if (t >= bo && t < bc) return { code: 'break', text: '브레이크 ' + hm(bo) + '~' + hm(bc) };
    }
    return { code: 'open', text: '영업중 · ' + hm(c) + '까지' };
  }

  var openCount = 0;
  var items = A.stores.map(function (s) { return { s: s, st: stateOf(s.h) }; });
  items.forEach(function (it) {
    if (it.st.code === 'open') openCount++;
    var el = document.querySelector('[data-live="' + it.s.i + '"]');
    if (el) { el.className = 'live live--' + it.st.code; el.textContent = it.st.text; }
  });
  var cnt = document.getElementById('liveCount');
  if (cnt) cnt.textContent = openCount + '곳';
  var when = document.getElementById('liveWhen');
  if (when) when.textContent = (now.getMonth() + 1) + '월 ' + now.getDate() + '일 (' + DAY[day] + ') ' +
    ('0' + now.getHours()).slice(-2) + ':' + ('0' + now.getMinutes()).slice(-2) + ' 기준';

  // 지금 열린 곳을 카드 목록 맨 위로 (같은 순서 안에서만)
  var list = document.querySelector('.list');
  if (list && openCount > 0) {
    var cards = Array.prototype.slice.call(list.children);
    var rank = {};
    items.forEach(function (it) { rank[it.s.i] = it.st.code === 'open' ? 0 : 1; });
    cards.sort(function (a, b) {
      var ia = +a.querySelector('[data-live]').getAttribute('data-live');
      var ib = +b.querySelector('[data-live]').getAttribute('data-live');
      return rank[ia] - rank[ib];
    });
    cards.forEach(function (c) { list.appendChild(c); });
  }
})();

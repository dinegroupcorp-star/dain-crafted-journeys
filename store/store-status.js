/* 오후 2시 — 매장 상세(정적 페이지) 「지금 문 열었나요?」 제보 위젯
 * · store_status / report_store_status RPC 를 anon 키로 호출한다 (표는 RLS 로 닫혀 있고 함수만 열려 있다)
 * · 기기 ID 는 localStorage 에 만든 익명 값 — 서버가 기기별 쿨타임(10분)·하루 5회를 건다
 */
(function () {
  var ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imhhb25lYXR2d2lsaXd1ZXV1bmRzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYyNjg5NjksImV4cCI6MjExMTg0NDk2OX0.pKqhfY6Sc-6uV2ARlUKTDjzzR1lUQR0wM_EtRQ3ZpcQ';
  var BASE = 'https://haoneatvwiliwueuunds.supabase.co/rest/v1/rpc/';
  var box = document.getElementById('storeStatus');
  if (!box) return;
  var storeId = +(document.body.getAttribute('data-store') || 0);
  if (!storeId) return;
  var nowEl = document.getElementById('statusNow');
  var noteEl = document.getElementById('statusNote');
  var btns = box.querySelectorAll('[data-report]');

  function deviceId() {
    try {
      var v = localStorage.getItem('owhoo2.device');
      if (!v) {
        v = 'd-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
        localStorage.setItem('owhoo2.device', v);
      }
      return v;
    } catch (e) { return null; }
  }

  function ago(iso) {
    var t = new Date(iso).getTime();
    var m = Math.max(0, Math.round((Date.now() - t) / 60000));
    if (m < 1) return '방금';
    if (m < 60) return m + '분 전';
    var h = Math.round(m / 60);
    if (h < 24) return h + '시간 전';
    return Math.round(h / 24) + '일 전';
  }

  function rpc(fn, body) {
    return fetch(BASE + fn, {
      method: 'POST',
      headers: { apikey: ANON, Authorization: 'Bearer ' + ANON, 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }

  function render(s) {
    if (!s) { nowEl.textContent = '최근 제보가 아직 없어요. 첫 제보를 남겨 주세요.'; return; }
    var parts = [];
    if (s.owner_status === 'normal') parts.push('<b>점주 확인</b> · 오늘 정상영업 (' + s.owner_checked_on + ')');
    else if (s.owner_status === 'closed') parts.push('<b>점주 확인</b> · 오늘 휴무 (' + s.owner_checked_on + ')');
    else if (s.owner_status === 'no_break') parts.push('<b>점주 확인</b> · 브레이크 없이 영업 (' + s.owner_checked_on + ')');
    if (s.last_status) {
      var t0 = ago(s.last_report_at);
      parts.push((s.last_status === 'open' ? '<b>방금 \'영업중\' 확인됨</b>' : '<b>방금 \'문 닫힘\' 제보됨</b>') +
        (t0 && t0 !== '방금' ? ' · ' + t0 : ''));
    }
    var counts = [];
    if (s.open_count_6h) counts.push('영업중 ' + s.open_count_6h + '명');
    if (s.closed_count_6h) counts.push('휴무 ' + s.closed_count_6h + '명');
    if (counts.length) parts.push('최근 6시간 제보 · ' + counts.join(' · '));
    nowEl.innerHTML = parts.length ? parts.join('<br>') : '최근 6시간 제보가 없어요. 지금 상태를 알려 주세요.';
  }

  function load() {
    rpc('store_status', { p_store_ids: [storeId] })
      .then(function (rows) { render(rows && rows[0]); })
      .catch(function () { nowEl.textContent = '최근 제보를 불러오지 못했어요.'; });
  }

  Array.prototype.forEach.call(btns, function (b) {
    b.addEventListener('click', function () {
      var status = b.getAttribute('data-report');
      Array.prototype.forEach.call(btns, function (x) { x.disabled = true; });
      rpc('report_store_status', { p_store_id: storeId, p_status: status, p_device: deviceId(), p_reporter: 'guest' })
        .then(function (res) {
          Array.prototype.forEach.call(btns, function (x) { x.disabled = false; });
          if (res && res.ok) {
            noteEl.textContent = status === 'open' ? '고마워요! 「지금 열려 있어요」로 반영했어요.' : '고마워요! 「문 닫혀 있어요」로 반영했어요.';
            load();
          } else if (res && res.reason === 'cooldown') {
            noteEl.textContent = '방금 제보했어요. ' + Math.ceil((res.retry_after_sec || 600) / 60) + '분 뒤에 다시 알려 주세요.';
          } else if (res && res.reason === 'daily_limit') {
            noteEl.textContent = '오늘은 이 매장에 여러 번 제보했어요. 내일 다시 알려 주세요.';
          } else {
            noteEl.textContent = '지금은 제보를 받을 수 없어요. 잠시 뒤 다시 시도해 주세요.';
          }
        })
        .catch(function () {
          Array.prototype.forEach.call(btns, function (x) { x.disabled = false; });
          noteEl.textContent = '제보를 저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.';
        });
    });
  });

  load();
})();

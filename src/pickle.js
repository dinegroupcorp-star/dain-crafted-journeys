/* ═══════════════════════════════════════════════════════════════════
   오후 2시 — 피클 톤 리뉴얼 시안 1안 (보조 스크립트)
   -------------------------------------------------------------------
   owhoo2-pickle.css 와 함께 로드한다. 하는 일은 세 가지뿐:
     1) <html> 에 .pk-tone 클래스 부착 (CSS 스코프)
     2) 사장님 센터의 '과잉 친절' 문구를 짧게 정리 (설명 2~3줄 → 한 줄)
     3) 제목 앞 이모지(🔑 📊 🎟️ 🎁 ✓ 등)를 걷어낸다
   데이터·동작·저장 로직은 전혀 건드리지 않는다. (순수 표시 레이어)
   ═══════════════════════════════════════════════════════════════════ */
(function () {
  var root = document.documentElement;
  root.classList.add('pk-tone');

  var EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\uFE0F\u200D]/gu;

  function stripEmoji(s) {
    return String(s || '').replace(EMOJI, '').replace(/\s+/g, ' ').trim();
  }

  /* 사장님 센터 설명문 — 원문 → 한 줄 카피 */
  var DESC = [
    ['오늘 영업 여부만 눌러 주세요', '누르면 손님 화면에 바로 표시돼요.'],
    ['어렵게 생각 마세요', '하나만 골라도 손님이 바로 봐요.'],
    ['요일마다 영업·휴무와 브레이크타임을 정할 수 있어요', '지금 영업중 표시도 이 시간으로 계산돼요.'],
    ['손님 이름·연락처는 보이지 않아요', '이름·연락처 없이 받은 수·쓴 수만 숫자로 보여요.'],
    ['손님이 보여준 쿠폰 번호를 넣으면', '쿠폰 번호를 넣으면 사용 처리돼요.'],
    ['사진은 매장 카드와 상세 화면에', '손님 화면의 매장 카드에 바로 보여요.']
  ];

  /* 혜택 칩 라벨 — 짧게 */
  var CHIP = [
    ['웰컴 타파스/기본안주 1종', '웰컴 타파스 1종'],
    ['낮 시간(14~17시) 10% 할인', '낮 10% 할인']
  ];

  function textNodeClean(el) {
    if (!el) return;
    var changed = false;
    for (var i = 0; i < el.childNodes.length; i++) {
      var n = el.childNodes[i];
      if (n.nodeType === 3) {
        var before = n.nodeValue;
        var after = before.replace(EMOJI, '');
        /* 이모지를 걷어낸 자리의 앞 공백 정리 */
        if (after !== before) after = after.replace(/^\s+/, '');
        if (after !== before) { n.nodeValue = after; changed = true; }
      }
    }
    return changed;
  }

  function tidy() {
    /* 제목·라벨 이모지 제거 */
    document.querySelectorAll('.obCardTitle, .obPreviewBenefit, .ownerBarInfo b, .obApplied, .obBeer .beerJoinText b').forEach(textNodeClean);
    document.querySelectorAll('.obApplied').forEach(function (el) {
      el.childNodes.forEach(function (n) {
        if (n.nodeType === 3 && n.nodeValue.indexOf('✓') >= 0) n.nodeValue = n.nodeValue.replace(/✓\s*/g, '');
      });
    });

    /* 상단 캡션 */
    var kick = document.querySelector('.ownerKicker');
    if (kick && kick.textContent !== '사장님 센터') kick.textContent = '사장님 센터';

    var sub = document.querySelector('#ownerHeadSub');
    if (sub && sub.textContent.indexOf('✓') >= 0) sub.textContent = sub.textContent.replace(/✓\s*/g, '');

    /* 혜택 칩 라벨 */
    document.querySelectorAll('.obChip b').forEach(function (b) {
      var t = b.textContent.trim();
      for (var i = 0; i < CHIP.length; i++) {
        if (t === CHIP[i][0]) { b.textContent = CHIP[i][1]; break; }
      }
    });

    /* 카드 설명문 한 줄로 */
    document.querySelectorAll('.obCardDesc').forEach(function (p) {
      var t = p.textContent.trim();
      for (var i = 0; i < DESC.length; i++) {
        if (t.indexOf(DESC[i][0]) === 0 && t !== DESC[i][1]) { p.textContent = DESC[i][1]; break; }
      }
    });
  }

  // 사장님 센터는 탭 전환·저장 때마다 다시 그려지므로 변경을 감시해 정리한다.
  var queued = false;
  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(function () { queued = false; tidy(); });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', schedule);
  } else {
    schedule();
  }

  var obs = new MutationObserver(function (muts) {
    for (var i = 0; i < muts.length; i++) {
      if (muts[i].addedNodes.length) { schedule(); return; }
    }
  });
  var ownerBody = document.getElementById('ownerBody');
  if (ownerBody) obs.observe(ownerBody, { childList: true, subtree: true });
  var ownerHead = document.querySelector('.ownerHead');
  if (ownerHead) obs.observe(ownerHead, { childList: true, subtree: true, characterData: true });
})();

/* 영업시간 파싱·상태 계산
 * "11:30 ~ 21:30", "12:00 ~ 02:00", "18:00 ~ 23:30 (휴무 월·일)", "00:00 ~ 24:00"
 * 브레이크: "평일 15:00 ~ 17:00 / 주말 14:30 ~ 17:30" 에서 해당 요일에 맞는 구간만 사용.
 */
const DAY = ['일', '월', '화', '수', '목', '금', '토'];

export function hm(min) {
  if (min === 1440) return '24:00';
  const m = ((min % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  return String(h).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
}

function clockToMin(t) {
  const m = /^(\d{1,2}):(\d{2})$/.exec((t || '').trim());
  if (!m) return null;
  return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
}

/** "HH:MM ~ HH:MM (휴무 월·일)" → {open, close, closed:{월:true}} */
export function parseHours(str) {
  const raw = (str || '').trim();
  const out = { open: null, close: null, closed: {}, raw };
  const closedPart = /휴무\s*\(?([^)]*)\)?/.exec(raw);
  if (closedPart) {
    closedPart[1].split(/[^일월화수목금토]+/).forEach((d) => {
      if (DAY.includes(d)) out.closed[d] = true;
    });
  }
  const range = /(\d{1,2}:\d{2})\s*[~\-–]\s*(\d{1,2}:\d{2})/.exec(raw);
  if (range) {
    out.open = clockToMin(range[1]);
    let close = clockToMin(range[2]);
    if (close === null) close = null;
    else if (close === 0) close = 1440;               // 24:00 / 00:00 모두 자정 종료
    else if (close <= out.open) close += 1440;        // 자정 넘김
    out.close = close;
  }
  return out;
}

/** "평일 15:00 ~ 17:00 / 주말 15:00 ~ 17:00" → 해당 요일 구간 */
export function parseBreak(str, day) {
  const raw = (str || '').trim();
  if (!raw || raw === '없음') return null;
  const weekend = day === 0 || day === 6;
  const parts = raw.split('/').map((s) => s.trim()).filter(Boolean);
  for (const part of parts) {
    const isWeekend = /주말/.test(part);
    const isWeekday = /평일/.test(part);
    if ((isWeekend && !weekend) || (isWeekday && weekend)) continue;
    const m = /(\d{1,2}:\d{2})\s*[~\-–]\s*(\d{1,2}:\d{2})/.exec(part);
    if (!m) continue;
    const open = clockToMin(m[1]);
    let close = clockToMin(m[2]);
    if (close <= open) close += 1440;
    return { open, close };
  }
  return null;
}

export function dayHours(store, day) {
  // 요일별 예외(hoursMon/Tue/Wed/Thu/Fri/Sat/Sun) → 주말 → 평일 순으로 사용
  if (day === 1 && store.hoursMon) return store.hoursMon;
  if (day === 2 && store.hoursTue) return store.hoursTue;
  if (day === 3 && store.hoursWed) return store.hoursWed;
  if (day === 4 && store.hoursThu) return store.hoursThu;
  if (day === 0 && store.hoursSun) return store.hoursSun;
  if (day === 6 && store.hoursSat) return store.hoursSat;
  if (day === 5 && store.hoursFri) return store.hoursFri;
  const weekend = day === 0 || day === 6;
  return weekend ? (store.hoursWeekend || store.hoursWeekday) : (store.hoursWeekday || store.hoursWeekend);
}

/** 화면 표시용 영업시간 줄 (예: 금·토 11:00~24:00 / 일~목 11:00~23:00) */
export function hoursLines(store) {
  if (store.hoursLines && store.hoursLines.length) return store.hoursLines;
  return [
    { days: '평일', time: store.hoursWeekday || '—' },
    { days: '주말', time: store.hoursWeekend || '—' },
  ];
}

/**
 * 기준 시각의 상태
 * code: open | break | before | after | dayoff
 */
export function statusAt(store, date) {
  const day = date.getDay();
  const dn = DAY[day];
  const h = parseHours(dayHours(store, day));
  if (h.closed[dn] || h.open == null) {
    return { code: 'dayoff', label: '휴무', detail: dn + '요일 정기휴무', open: h.open, close: h.close };
  }
  const t = date.getHours() * 60 + date.getMinutes();
  const inHours = h.close > 1440 ? (t >= h.open || t < h.close - 1440) : (t >= h.open && t < h.close);
  const brk = parseBreak(store.breakWeekday && day < 6 ? store.breakWeekday : store.breakWeekend, day);
  if (!inHours) {
    // 전날 영업이 자정을 넘겨 이어지는 경우(예: 금 18:00~02:00 → 토 00:30)
    const prevDay = (day + 6) % 7;
    const ph = parseHours(dayHours(store, prevDay));
    const prevClosed = ph.closed[DAY[prevDay]] || ph.open == null;
    if (!prevClosed && ph.close > 1440 && t < ph.close - 1440) {
      return {
        code: 'open',
        label: '지금 영업중',
        detail: hm(ph.close) + '까지 · 전일 영업',
        open: ph.open,
        close: ph.close,
        carryover: true,
      };
    }
    if (t < h.open) {
      return { code: 'before', label: hm(h.open) + ' 오픈', detail: hm(h.open) + ' ~ ' + hm(h.close), open: h.open, close: h.close };
    }
    return { code: 'after', label: '영업 종료', detail: '오늘 ' + hm(h.close) + '까지', open: h.open, close: h.close };
  }
  if (brk && (t >= brk.open && t < brk.close)) {
    return { code: 'break', label: '브레이크', detail: '브레이크 ' + hm(brk.open) + '~' + hm(brk.close), open: h.open, close: h.close, brk };
  }
  return {
    code: 'open',
    label: '지금 영업중',
    detail: hm(h.close) + '까지' + (brk ? ' · 브레이크 ' + hm(brk.open) + '~' + hm(brk.close) : ' · 브레이크 없음'),
    open: h.open,
    close: h.close,
    brk,
  };
}

export function hasBreakToday(store, day) {
  const raw = day === 0 || day === 6 ? store.breakWeekend : store.breakWeekday;
  return !!parseBreak(raw || (day === 0 || day === 6 ? store.breakWeekend : store.breakWeekday), day);
}

export function dayLabel(date) {
  const d = date.getFullYear() + '.' + String(date.getMonth() + 1).padStart(2, '0') + '.' + String(date.getDate()).padStart(2, '0');
  return d + ' (' + DAY[date.getDay()] + ') ' + String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0');
}

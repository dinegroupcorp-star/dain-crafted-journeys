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

/** 점주가 요일별로 정한 브레이크(store.breakByDay = {0:{open,close}|null, ...}) → 해당 요일 구간 */
export function breakByDayFor(store, day) {
  const bd = store && store.breakByDay;
  if (!bd || !Object.prototype.hasOwnProperty.call(bd, day)) return undefined;
  const v = bd[day];
  if (!v) return null;
  if (typeof v === 'object') {
    const open = clockToMin(v.open);
    let close = clockToMin(v.close);
    if (open == null || close == null) return null;
    if (close <= open) close += 1440;
    return { open, close };
  }
  return parseBreak(String(v), day);
}

/** 해당 요일의 브레이크 구간 (요일별 설정 → 평일/주말 문자열 순) */
export function breakFor(store, day) {
  const byDay = breakByDayFor(store, day);
  if (byDay !== undefined) return byDay;
  const raw = day === 0 || day === 6 ? store.breakWeekend : store.breakWeekday;
  return parseBreak(raw, day);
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
  const brk = breakFor(store, day);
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
  return !!breakFor(store, day);
}

/* ───────────── 점주가 정한 요일별 영업시간(hours_json) 표시 도우미 ───────────── */
const DAY_PROP = { sun: 'hoursSun', mon: 'hoursMon', tue: 'hoursTue', wed: 'hoursWed', thu: 'hoursThu', fri: 'hoursFri', sat: 'hoursSat' };
const DAY_INDEX = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
const DAY_KO = { mon: '월', tue: '화', wed: '수', thu: '목', fri: '금', sat: '토', sun: '일' };
export const HOURS_ORDER = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
export const HOURS_DAY = [
  { k: 'mon', ko: '월' }, { k: 'tue', ko: '화' }, { k: 'wed', ko: '수' }, { k: 'thu', ko: '목' },
  { k: 'fri', ko: '금' }, { k: 'sat', ko: '토' }, { k: 'sun', ko: '일' },
];

/** {"closed":false,"open":"12:00","close":"22:00"} → "12:00 ~ 22:00" (휴무면 '휴무') */
export function hoursTextOf(v) {
  if (!v) return '';
  if (v.closed) return '휴무';
  return (v.open || '') + ' ~ ' + (v.close || '');
}

/** hours_json → 상세 화면용 줄 [{days:'월~목', time:'12:00 ~ 01:00'}] */
export function hoursLinesFrom(hj) {
  const groups = [];
  HOURS_ORDER.forEach((k) => {
    const v = hj[k] || {};
    const sig = JSON.stringify([!!v.closed, v.open || '', v.close || '', v.break_start || '', v.break_end || '']);
    const last = groups[groups.length - 1];
    if (last && last.sig === sig) last.days.push(k);
    else groups.push({ sig: sig, days: [k], v: v });
  });
  return groups.map((g) => {
    const v = g.v;
    const days = g.days.map((k) => DAY_KO[k]).join('·');
    let time = hoursTextOf(v) || '—';
    if (!v.closed && v.break_start && v.break_end) time += ' (브레이크 ' + v.break_start + '~' + v.break_end + ')';
    return { days: days, time: time };
  });
}

/** 매장 객체에 hours_json 을 적용한다(앱·점주 센터 공통) */
export function applyHoursToStore(s, hj) {
  if (!hj || typeof hj !== 'object') return false;
  s.hoursJson = hj;
  s.breakByDay = {};
  HOURS_ORDER.forEach((k) => {
    const v = hj[k];
    if (!v) return;
    const txt = hoursTextOf(v);
    if (txt) s[DAY_PROP[k]] = txt;
    if (!v.closed && v.break_start && v.break_end) {
      s.breakByDay[DAY_INDEX[k]] = { open: v.break_start, close: v.break_end };
    }
  });
  s.hoursLines = hoursLinesFrom(hj);
  const wd = hoursTextOf(hj.mon);
  const we = hoursTextOf(hj.sat);
  if (wd) s.hoursWeekday = wd;
  if (we) s.hoursWeekend = we;
  s.breakRaw = Object.keys(s.breakByDay).length ? '점주 설정' : '없음';
  return true;
}

/** Storage 경로 → 공개 URL (매장 사진) */
export function photoUrl(path, base) {
  if (!path) return '';
  if (/^https?:/i.test(path)) return path;
  const root = String(base || '').trim().replace(/\/+$/, '');
  if (!root) return path;
  return root + '/storage/v1/object/public/store-photos/' + path.split('/').map(encodeURIComponent).join('/');
}

export function dayLabel(date) {
  const d = date.getFullYear() + '.' + String(date.getMonth() + 1).padStart(2, '0') + '.' + String(date.getDate()).padStart(2, '0');
  return d + ' (' + DAY[date.getDay()] + ') ' + String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0');
}

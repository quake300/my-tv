// 편성표 수집. 결과: { 채널번호: [[시작ms, 끝ms, 제목], ...] }
export const KBS = { 11: 1, 12: 2, 81: 22, 14: 34, N93: 50, N94: 51, N96: 52, 21: 301, 22: 302, 23: 303, 24: 304, 25: 305, 26: 306, I92: 307 };
export const SBS = { SBS: 5, CNBC: 35, Power: 321, Love: 322 }; // CNBC는 SBS Biz의 옛 이름
export const MBC = { TV: 6, FM: 311, FM4U: 312, CHAM: 313 }; // FM은 표준FM, CHAM은 올댓뮤직
export const NAVER = {};
const HEAD = { 'EBS 라디오': 'EBS교육방송' }; // 찾는 말과 결과 제목이 다른 채널
export const SRC = [KBS, SBS, MBC, NAVER].map(o => Object.keys(o)).join(); // 받는 채널이 바뀌면 저장해 둔 편성표를 바로 다시 받는다
const HOUR = 3600000, DAY = 24 * HOUR;

export const kstDay = ms => new Date(ms + 9 * HOUR).toISOString().slice(0, 10).replaceAll('-', '');
// 방송사는 자정 이후를 24~30시로 적기도 해서 Date 문자열로 바로 바꾸지 않는다.
export const at = (day, hhmm) => {
  const t = String(hhmm).replace(':', '');
  return Date.parse(`${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}T00:00:00+09:00`) + (+t.slice(0, 2) * 60 + +t.slice(2, 4)) * 60000;
};
export const fresh = (e, now) => e?.src === SRC && e.day === kstDay(now) && Math.abs(now - e.at) < (e.failed.length && !e.blocked ? HOUR / 6 : 3 * HOUR);
const clean = s => String(s ?? '').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

// 시작순 정렬, 같은 시작은 하나만, 앞 방송은 다음 방송 시작에서 끝낸다.
export function tidy(list) {
  const m = new Map();
  for (const [s, e, t] of list) if (Number.isFinite(s) && Number.isFinite(e) && clean(t) && !m.has(s)) m.set(s, [s, e, clean(t)]);
  const a = [...m.values()].sort((x, y) => x[0] - y[0]);
  a.forEach((p, i) => { if (a[i + 1]) p[1] = Math.min(p[1], a[i + 1][0]); });
  return a.filter(p => p[1] > p[0]);
}
// 새 편성의 첫 방송 전 구간(받기 실패, 자정 직후)은 이전 수집분 중 오늘에 걸친 것으로 메운다.
export function carry(neu = [], old = [], from) {
  const first = neu[0]?.[0] ?? Infinity;
  const keep = old.filter(p => p[1] >= from && p[0] < first).map(([s, e, t]) => [s, Math.min(e, first), t]);
  const last = keep.at(-1);
  if (last?.[1] === from && first - from < 2 * HOUR) last[1] = first; // 네이버 마지막 방송은 끝을 몰라 24시로 적어 둔 것이라 다음 방송까지 잇는다
  return [...keep.filter(p => p[1] > p[0]), ...neu];
}
export function parseNaver(html, name, day) {
  if (!clean(html.replace(/<[^>]+>/g, ' ')).includes(name + ' 편성정보')) throw Error(name + ' 편성정보 없음');
  const a = html.split('<li class="list').slice(1).map(x => [x.match(/class="time">(\d\d:\d\d)</)?.[1], x.match(/class="pr_title">([\s\S]*?)<\/div>/)?.[1].replace(/<[^>]+>/g, '')]).filter(x => x[0] && x[1]);
  if (!a.length) throw Error(name + ' 편성 0건');
  return tidy(a.map(([s, t], i) => [at(day, s), at(day, a[i + 1]?.[0] ?? '24:00'), t]));
}
async function get(url, type) {
  const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw Error(r.status + ' ' + url.slice(0, 60));
  return r[type]();
}
// gap: 네이버 요청 사이 간격(ms). 시험에서만 0으로 준다
export async function loadEpg(now = Date.now(), prev, gap = 400) {
  const day = kstDay(now), days = [kstDay(now - 6 * HOUR), day].filter((d, i, a) => a.indexOf(d) === i); // 새벽에는 전날 편성의 24시 이후분도 필요
  const again = prev?.src === SRC && prev.day === day && prev.failed.length && now - prev.full < 3 * HOUR ? prev.failed : null; // 일부만 실패했으면 그 방송사만 다시 받는다
  const out = {}, failed = [], from = at(day, '0000');
  // 네이버는 한 번에 하나씩 받고, 막히면(403·429) 이번 회차의 나머지는 보내지 않는다. 오늘 편성을 이미 받은 채널은 다시 받지 않는다
  let line = Promise.resolve(), blocked = false;
  const naver = url => line = line.catch(() => {}).then(async () => {
    if (blocked) throw Error('네이버 차단 중');
    await new Promise(r => setTimeout(r, gap));
    try { return await get(url, 'text'); } catch (e) { blocked = /^(403|429) /.test(e.message); throw e; }
  });
  const have = (n, name) => prev?.day === day && !prev.failed.includes(name) && prev.ch[n]?.some(p => p[0] >= from);
  const jobs = [
    ['KBS', async () => {
      const j = await get(`https://static.api.kbs.co.kr/mediafactory/v1/schedule/weekly?rtype=json&local_station_code=00&channel_code=${Object.keys(KBS)}&program_planned_date_from=${days[0]}&program_planned_date_to=${day}`, 'json');
      for (const [code, n] of Object.entries(KBS)) out[n] = tidy(j.filter(d => d.channel_code === code).flatMap(d => d.schedules.map(s => [at(d.program_planned_date, s.program_planned_start_time), at(d.program_planned_date, s.program_planned_end_time), s.programming_table_title || s.program_title])));
    }],
    ...Object.entries(SBS).map(([file, n]) => [file, async () => {
      const l = await Promise.all(days.map(async d => (await get(`https://static.cloud.sbs.co.kr/schedule/${+d.slice(0, 4)}/${+d.slice(4, 6)}/${+d.slice(6)}/${file}.json`, 'json')).map((x, i, a) => [at(d, x.start_time), at(d, x.end_time || a[i + 1]?.start_time || '2900'), x.title])));
      out[n] = tidy(l.flat());
    }]),
    ...Object.entries(MBC).map(([k, n]) => [k === 'TV' ? 'MBC' : 'MBC ' + k, async () => {
      out[n] = tidy((await get(`https://control.imbc.com/Schedule/${k === 'TV' ? 'TV' : 'Radio'}?sType=${k}`, 'json')).map(x => {
        const d = (x.ScheduleDay || x.BroadDate).replaceAll('-', ''), s = at(d, x.StartTime), e = at(d, x.EndTime);
        return [s, e < s ? e + DAY : e, x.Title]; // 자정에 끝나는 방송은 끝을 0000으로 적는다
      }));
    }]),
    ...Object.entries(NAVER).filter(([n, name]) => !have(n, name)).map(([n, name]) => [name, async () => { out[n] = parseNaver(await naver('https://m.search.naver.com/search.naver?query=' + encodeURIComponent(name + ' 편성표')), HEAD[name] ?? name, day); }]),
  ].filter(j => !again || again.includes(j[0]));
  let i = 0;
  await Promise.all(Array.from({ length: 6 }, async () => { while (i < jobs.length) { const [name, f] = jobs[i++]; try { await f(); } catch (e) { failed.push(name); console.log('편성표 실패:', name, e.message); } } }));
  const ch = {};
  for (const n of new Set([...Object.keys(prev?.ch ?? {}), ...Object.keys(out)])) ch[n] = carry(out[n], prev?.ch[n], from);
  return { src: SRC, day, at: now, full: again ? prev.full : now, ch, failed, blocked };
}

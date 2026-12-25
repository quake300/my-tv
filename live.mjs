// node live.mjs <파일> : 유튜브 채널별 현재 라이브 번호를 적는다. 못 받은 채널은 이전 번호를 남기고, 방송이 끝난 채널은 지운다
import { readFile, writeFile } from 'node:fs/promises';
const file = process.argv[2] ?? 'live.json';
const YT = JSON.parse(await readFile(new URL('yt.json', import.meta.url), 'utf8'));
const old = await readFile(file, 'utf8').then(JSON.parse).catch(() => ({})), out = {};
let ok = 0;
for (const [handle, id] of Object.entries(YT)) {
  try {
    const t = await (await fetch(`https://www.youtube.com/@${handle}/live`, { headers: { 'accept-language': 'ko' }, signal: AbortSignal.timeout(15000) })).text();
    // 보통은 /live가 시청 페이지로 넘어가고 canonical에 라이브 번호가 있다.
    // 봇 확인(LOGIN_REQUIRED) 화면이 끼어도 페이지 속 ytInitialData(currentVideoEndpoint)에는 라이브 번호가 남는다.
    const canon = /"isLiveNow":true/.test(t) && t.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})"/)?.[1];
    const cur = t.match(/"currentVideoEndpoint":\{[\s\S]*?"watchEndpoint":\{"videoId":"([\w-]{11})"/)?.[1];
    // 이 영상의 조회수 칸만 본다(추천 영상의 라이브 표시, 예정 방송의 '대기 중'은 제외).
    const view = t.match(/"videoViewCountRenderer":\{[\s\S]*?"entityKey"/)?.[0] ?? '';
    const vid = canon || (cur && view.includes('"isLive":true') && !/대기|waiting/.test(view) && cur);
    if (vid) { out[id] = vid; ok++; continue; }
    // 라이브가 없으면 /live가 채널 홈으로 간다: 끝난 방송 번호를 남기지 않는다
    if (t.includes('<link rel="canonical" href="https://www.youtube.com/channel/' + id + '"')) continue;
  } catch {}
  if (old[id]) out[id] = old[id];
}
console.log(`라이브 ${ok}/${Object.keys(YT).length}`);
if (!ok) process.exit(1); // 모두 실패하면 기존 파일을 그대로 둔다
await writeFile(file, JSON.stringify(out, null, 1) + '\n');

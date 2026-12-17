// 신한카드 마이샵 파트너 가맹점번호 실시간 조회
// - 조회: /merchant/api/v1.0/shop/merchant-number.ajax (로그인 세션 필요, 이 브라우저의 쿠키 사용)
// - 세션이 없으면 네이버 간편로그인으로 자동 재로그인 (비밀번호 입력 없음, 이 브라우저의 네이버 로그인 상태 사용)
// - 최근 3시간 안에 조회했다면 5분마다 세션 유지 확인
const BASE = 'https://myshoppartner.shinhancard.com';
const CALLBACK = BASE + '/bfm/BFMFM002N/BFMFM00220R0101.shc';
const LOGIN_PAGE = BASE + '/bfm/BFMFM002N/BFMFM00201R01.shc';
const NAVER_CLIENT_ID = 'lWPUCxe85YCG7xVgpkqY';
const HDR = { Accept: 'application/json, text/javascript, */*; q=0.01', 'X-Requested-With': 'XMLHttpRequest' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function isLoggedIn() {
  try {
    const r = await fetch(BASE + '/bfm/COMMON/BFMFMLOGINYN.ajax', { credentials: 'include', cache: 'no-store', headers: HDR });
    const j = await r.json();
    return j && j.mbw_json && j.mbw_json.mbw_message && j.mbw_json.mbw_message.isLogin === 'Y';
  } catch (e) { return false; }
}

async function api(bizNo, key) {
  const url = BASE + '/merchant/api/v1.0/shop/merchant-number.ajax?nxtQyKey=' + encodeURIComponent(key || '') + '&etkN=' + bizNo;
  const r = await fetch(url, { credentials: 'include', cache: 'no-store', headers: HDR });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) {}
  const auth = r.status === 401 || r.status === 403 || /사용자ID가 유효하지/.test(text) || (r.redirected && /BFMFM002N|login/i.test(r.url));
  return { status: r.status, json, text, auth };
}

async function fetchAll(bizNo) {
  const records = [];
  let key = '', head = null;
  const seen = new Set();
  for (let i = 0; i < 30; i++) {
    const res = await api(bizNo, key);
    if (res.auth) return { auth: true };
    if (!res.json || !Array.isArray(res.json.records)) throw new Error('신한 응답 형식이 바뀌었어요 (HTTP ' + res.status + ')');
    head = head || res.json;
    records.push(...res.json.records);
    key = res.json.nxtQyKey || '';
    if (!key || seen.has(key)) break;
    seen.add(key);
  }
  return { auth: false, head, records };
}

function waitTabComplete(tabId, ms) {
  return new Promise((resolve) => {
    const t = setTimeout(done, ms);
    function done() { clearTimeout(t); chrome.tabs.onUpdated.removeListener(fn); resolve(); }
    function fn(id, info) { if (id === tabId && info.status === 'complete') done(); }
    chrome.tabs.onUpdated.addListener(fn);
    chrome.tabs.get(tabId).then((tab) => { if (tab.status === 'complete') done(); }).catch(done);
  });
}

// 마이샵 콜백 페이지 안에서 실행: 네이버 SDK와 같은 방식으로 state를 저장하고 네이버 인증으로 이동
function startNaverLogin(clientId, callbackUrl) {
  const K = 'com.naver.nid.oauth.state_token';
  let st = localStorage.getItem(K);
  if (!st) { st = crypto.randomUUID(); localStorage.setItem(K, st); }
  location.href = 'https://nid.naver.com/oauth2.0/authorize?response_type=token&client_id=' + clientId +
    '&state=' + encodeURIComponent(st) + '&redirect_uri=' + encodeURIComponent(callbackUrl) + '&version=js-2.0.0&svctype=1';
}

let reloginTask = null;
function relogin(progress) {
  if (!reloginTask) reloginTask = doRelogin(progress).finally(() => { reloginTask = null; });
  return reloginTask;
}

async function doRelogin(progress) {
  progress('신한 자동 로그인 중 (네이버 간편로그인)...');
  const tab = await chrome.tabs.create({ url: CALLBACK, active: false });
  try {
    await waitTabComplete(tab.id, 15000);
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: startNaverLogin, args: [NAVER_CLIENT_ID, CALLBACK] });
    const t0 = Date.now();
    let onNaverSince = 0;
    while (Date.now() - t0 < 30000) {
      await sleep(1000);
      if (await isLoggedIn()) { await chrome.storage.local.set({ lastLogin: Date.now() }); return { ok: true }; }
      const cur = await chrome.tabs.get(tab.id).catch(() => null);
      if (!cur) return { ok: false, message: '자동 로그인 창이 닫혔어요. 다시 조회해 주세요.' };
      const u = cur.url || cur.pendingUrl || '';
      if (/nid\.naver\.com\/nidlogin|nid\.naver\.com\/login/.test(u)) {
        onNaverSince = onNaverSince || Date.now();
        if (Date.now() - onNaverSince > 4000) return { ok: false, needLogin: true, message: '네이버 로그인이 풀려 있어요. 네이버에 한 번 로그인하면 다시 자동으로 조회돼요.' };
      }
    }
    return { ok: false, message: '신한 자동 로그인이 30초 안에 끝나지 않았어요.' };
  } finally {
    chrome.tabs.remove(tab.id).catch(() => {});
  }
}

function toResult(head, records) {
  const st = head && head.rvPgsSuNm ? ' · 신한 접수상태: ' + head.rvPgsSuNm : '';
  if (!records.length) return { status: 'not_registered', message: '신한 실시간 조회 0건' + st };
  const merchants = records.map((r) => ({
    name: r.mctNm || '',
    no: r.mctN || '',
    date: r.apvD || '',
    cancelled: !!String(r.tmpDd || '').trim(),
    cancelDate: String(r.tmpDd || '').trim(),
    inactive: r.chk !== undefined && r.chk !== 'Y',
    kind: r.mctKd || '',
  }));
  merchants.sort((a, b) => (a.cancelled - b.cancelled) || String(b.date).localeCompare(String(a.date)));
  return { status: 'registered', merchants, message: '신한 실시간 조회 ' + merchants.length + '건' + st, live: true };
}

async function lookup(bizNo, progress) {
  if (!/^\d{10}$/.test(bizNo)) return { status: 'error', message: '사업자번호 10자리가 아니에요' };
  try {
    let r = await fetchAll(bizNo);
    if (r.auth) {
      const lg = await relogin(progress);
      if (!lg.ok) return { status: 'error', needLogin: !!lg.needLogin, message: lg.message };
      progress('신한 조회 중...');
      r = await fetchAll(bizNo);
      if (r.auth) return { status: 'error', message: '자동 로그인 후에도 신한이 조회를 거절했어요.' };
    }
    await chrome.storage.local.set({ lastUse: Date.now() });
    return toResult(r.head, r.records);
  } catch (e) {
    return { status: 'error', message: String((e && e.message) || e) };
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'shinhan-lookup') return;
  port.onMessage.addListener(async (m) => {
    const bizNo = String((m && m.bizNo) || '').replace(/[^0-9]/g, '');
    const progress = (message) => { try { port.postMessage({ kind: 'progress', message }); } catch (e) {} };
    const result = await lookup(bizNo, progress);
    try { port.postMessage({ kind: 'result', result }); } catch (e) {}
  });
});

// card-lookup 페이지가 열리면 미리 로그인 상태를 준비
chrome.runtime.onMessage.addListener((m) => {
  if (m && m.kind === 'warmup') {
    chrome.storage.local.set({ lastUse: Date.now() });
    isLoggedIn().then((ok) => { if (!ok) relogin(() => {}).catch(() => {}); });
  }
});

// 최근 3시간 안에 쓴 경우에만 5분마다 세션 유지
chrome.alarms.create('keepalive', { periodInMinutes: 5 });
chrome.alarms.onAlarm.addListener(async (a) => {
  if (a.name !== 'keepalive') return;
  const { lastUse = 0 } = await chrome.storage.local.get('lastUse');
  if (Date.now() - lastUse < 3 * 60 * 60 * 1000) await isLoggedIn();
});

// 현대카드 가입일: bizhub는 클라우드 서버 접속을 막아서, 이 PC에서 직접 조회한다 (로그인 불필요)
async function hyundaiLookup(bizNo) {
  const r = await fetch('https://bizhub.hyundaicard.com/me/csa/im/apiCSAIM1103_01pop.do', {
    method: 'POST', cache: 'no-store', credentials: 'omit',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json, text/javascript, */*; q=0.01' },
    body: 'popCono=' + bizNo + '&popCorpjno1=&popCorpjno2=',
    signal: AbortSignal.timeout(10000),
  });
  const t = (await r.text()).trim();
  let j = null; try { j = JSON.parse(t.slice(Math.max(0, t.search(/[\[{]/)))); } catch (e) {}
  const to = j && j.bdy && j.bdy.result && j.bdy.result.ha38261001TO;
  if (!to) return { status: 'error', message: (j && j.hdr && j.hdr.rsltMsg) || '현대 bizhub 응답 형식이 바뀌었어요 (HTTP ' + r.status + ')' };
  const grid = Array.isArray(to.gridpgt1) ? to.gridpgt1 : [];
  if (!grid.length) return { status: 'not_registered' };
  const merchants = grid.map((g) => ({
    name: String(g.mrchKorNm || ''),
    no: g.mcno && g.mcno.length > 3 ? g.mcno.slice(0, 3) + '-' + g.mcno.slice(3) : String(g.mcno || ''),
    date: String(g.mrchEntrDd || ''),
    cancelled: false,
    owner: String(g.mrchRpteNm || ''),
  }));
  merchants.sort((a, b) => b.date.localeCompare(a.date));
  return { status: 'registered', merchants };
}

chrome.runtime.onMessage.addListener((m, s, reply) => {
  if (!m || m.kind !== 'hyundai' || !/^\d{10}$/.test(String(m.bizNo || ''))) return false;
  if (!s.url || new URL(s.url).origin !== 'https://card-lookup-theta.vercel.app') return false;
  hyundaiLookup(m.bizNo).then(reply, (e) => reply({ status: 'error', message: '현대 bizhub 조회 실패: ' + ((e && e.message) || e) }));
  return true;
});

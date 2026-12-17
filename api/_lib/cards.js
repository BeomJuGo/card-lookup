// 카드사별 공개 "가맹점번호 조회" 연동
// 각 함수는 { status, merchants?, message? } 를 반환한다.
//   status: registered | not_registered | unavailable | error
//   merchant: { name, no, date(YYYYMMDD 또는 원문), cancelled, owner? }
import { fetchWithTimeout, Session, UA, readText, parseJsonLoose, form, clean, digits } from './http.js';

const FORM = 'application/x-www-form-urlencoded; charset=UTF-8';
const baseHeaders = (extra = {}) => ({ 'User-Agent': UA, 'Accept-Language': 'ko-KR,ko;q=0.9', ...extra });
const done = (merchants) =>
  merchants.length ? { status: 'registered', merchants: sortMerchants(merchants) } : { status: 'not_registered' };

// 정상 가맹점을 먼저, 그 안에서는 가입일 최신순
function sortMerchants(list) {
  const seen = new Set();
  const uniq = list.filter((m) => (seen.has(m.no) ? false : seen.add(m.no)));
  return uniq.sort((a, b) => (a.cancelled - b.cancelled) || digits(b.date).localeCompare(digits(a.date)));
}

const stripTags = (s) => clean(String(s).replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&'));

// ───────────────────────── BC카드 ─────────────────────────
// merchant.bccard.com 간편조회 > 가맹점번호 조회 (HTML 조각 응답)
async function bc(bizNo) {
  const out = [];
  let regDate = '';
  for (let page = 0; page < 10; page++) {
    const res = await fetchWithTimeout('https://merchant.bccard.com/app/merchant/merchant/StoreListInq', {
      method: 'POST',
      headers: baseHeaders({ 'Content-Type': FORM, 'X-Requested-With': 'XMLHttpRequest' }),
      body: form({ subjNo: bizNo, merNo: '', regDate }),
    });
    if (!res.ok) throw new Error('BC 응답 ' + res.status);
    const html = await readText(res);
    const items = html.split(/<div class="item">/).slice(1);
    for (const it of items) {
      const name = stripTags((it.match(/<p class="text">([\s\S]*?)<\/p>/) || [])[1] || '');
      const dd = (label) => {
        const m = it.match(new RegExp('<dt>\\s*' + label + '\\s*</dt>\\s*<dd>([\\s\\S]*?)</dd>'));
        return m ? stripTags(m[1]) : '';
      };
      const no = dd('가맹점번호');
      const closeDate = dd('해지일자');
      if (no) out.push({ name, no, date: dd('가입일자'), cancelled: !!digits(closeDate) });
    }
    const nextKey = (html.match(/id="nextKey" value="([^"]*)"/) || [])[1] || '';
    if (items.length < 50 || !nextKey) break;
    regDate = nextKey;
  }
  return done(out);
}

// ───────────────────────── 롯데카드 ─────────────────────────
// merchant.lottecard.co.kr 가맹점번호 조회 (JSON 안에 HTML 테이블)
async function lotte(bizNo) {
  const out = [];
  let command = '';
  for (let page = 0; page < 10; page++) {
    const res = await fetchWithTimeout('https://merchant.lottecard.co.kr/app/LMSVCFA_V101.lc', {
      method: 'POST',
      headers: baseHeaders({ 'Content-Type': FORM, 'X-Requested-With': 'XMLHttpRequest' }),
      body: form({ rs0Bzno: bizNo, command, search: '' }),
    });
    if (!res.ok) throw new Error('롯데 응답 ' + res.status);
    const j = parseJsonLoose(await readText(res));
    if (j.Status && j.Status.code !== 0) throw new Error(j.Status.message || '롯데 조회 오류');
    const content = String(j.Content || '');
    const rows = content.match(/<tr[^>]*>[\s\S]*?<\/tr>/g) || [];
    for (const r of rows) {
      const tds = (r.match(/<td[^>]*>[\s\S]*?<\/td>/g) || []).map(stripTags);
      if (tds.length >= 4 && /\d/.test(tds[0])) {
        out.push({ no: tds[0], name: tds[1], date: tds[2], cancelled: tds[3].includes('해지') });
      }
    }
    if (!(j.Param && j.Param.dePcRc === 'Y' && j.Param.psNtKey)) break;
    command = j.Param.psNtKey;
  }
  return done(out);
}

// ───────────────────────── 삼성카드 ─────────────────────────
// samsungcard.com 가맹점 번호 조회 (JSON). mrcStc 30=정상, 60=해지
async function samsung(bizNo) {
  const out = [];
  let body = { bzrno: bizNo };
  let total = 0;
  for (let page = 0; page < 8; page++) {
    const res = await fetchWithTimeout('https://www.samsungcard.com/service/SHPMCO0202S02', {
      method: 'POST',
      headers: baseHeaders({ 'Content-Type': 'application/json; charset=UTF-8', Accept: 'application/json' }),
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error('삼성 응답 ' + res.status);
    const j = await res.json();
    if (j.common && j.common.procsRsDvC && j.common.procsRsDvC !== '0') {
      throw new Error((j.message && j.message.msgKrnCn) || '삼성 조회 오류');
    }
    const grid = j.grid || [];
    for (const g of grid) {
      out.push({ name: g.mrcNm || g.mrcSnbdNm, no: g.mrcno, date: g.mrcCntrDt, cancelled: g.mrcStc !== '30', owner: g.dlgpsNm });
    }
    total = Number(j.totInqrCt || 0);
    if (grid.length < 10 || out.length >= total || !j.no1NextKeyCn) break;
    body = {
      bzrno: bizNo,
      crtlPgeNo: j.crtlPgeNo,
      no1NextKeyCn: j.no1NextKeyCn,
      no2NextKeyCn: j.no2NextKeyCn,
      no3NextKeyCn: j.no3NextKeyCn,
      totInqrCt: j.totInqrCt,
    };
  }
  const r = done(out);
  if (total > out.length) r.message = `전체 ${total}건 중 ${out.length}건만 표시`;
  return r;
}

// ───────────────────────── 현대카드 ─────────────────────────
// bizhub.hyundaicard.com 가맹점 번호조회 팝업 API.
// 웹페이지는 키보드보안(NOS) 설치를 요구하지만 API 자체는 단순 POST로 응답한다.
// bizhub가 해외/데이터센터 IP에서 막히는 경우를 대비해 www.hyundaicard.com 의
// '홍보물 신청' 가맹점 조회 API(가맹점명·번호만 제공)를 동시에 호출해 대체한다.
async function hyundai(bizNo) {
  const viaWww = hyundaiWww(bizNo);
  viaWww.catch(() => {});
  let e1;
  try {
    return await hyundaiBizhub(bizNo);
  } catch (e) {
    e1 = e;
  }
  try {
    const r = await viaWww;
    // www 경로는 가입일을 주지 않는다 → 이유를 함께 표시
    if (r.status === 'registered') r.message = '가입일 미표시: 현대 가맹점 사이트가 서버 접속을 막고 있어요. 개인용 확장을 설치하면 가입일이 표시돼요.';
    return r;
  } catch (e2) {
    throw new Error(`현대카드 서버 연결 실패 (${errCode(e1)} / ${errCode(e2)})`);
  }
}

const errCode = (e) => (e && e.cause && (e.cause.code || e.cause.message)) || (e && (e.name === 'AbortError' ? '시간 초과' : e.message)) || String(e);

async function hyundaiWww(bizNo) {
  const res = await fetchWithTimeout(
    'https://www.hyundaicard.com/cpu/ug/apiCPUUG4001_0301.hc',
    {
      method: 'POST',
      headers: baseHeaders({
        'Content-Type': FORM,
        'X-Requested-With': 'XMLHttpRequest',
        Accept: 'application/json, text/javascript, */*; q=0.01',
        Origin: 'https://www.hyundaicard.com',
        Referer: 'https://www.hyundaicard.com/cpu/ug/CPUUG4001_03.hc',
      }),
      body: form({ brno: bizNo }),
    },
    9000,
  );
  const j = parseJsonLoose(await readText(res));
  const b = j && j.bdy;
  if (!b || !Array.isArray(b.mrchList)) throw new Error((j && j.hdr && j.hdr.rsltMsg) || '현대(www) 응답 형식 오류');
  // 이 API는 '정상' 가맹점만 돌려준다 (해지 제외, 가입일 없음)
  return done(
    b.mrchList.map((g) => ({
      name: g.mrchKorNm,
      no: g.mcno && g.mcno.length > 3 ? `${g.mcno.slice(0, 3)}-${g.mcno.slice(3)}` : g.mcno,
      date: '',
      cancelled: false,
    })),
  );
}

async function hyundaiBizhub(bizNo) {
  const call = async (sess) => {
    const res = await sess.fetch('https://bizhub.hyundaicard.com/me/csa/im/apiCSAIM1103_01pop.do', {
      method: 'POST',
      headers: {
        'Content-Type': FORM,
        'X-Requested-With': 'XMLHttpRequest',
        Accept: 'application/json, text/javascript, */*; q=0.01',
        Origin: 'https://bizhub.hyundaicard.com',
        Referer: 'https://bizhub.hyundaicard.com/me/main.do',
      },
      body: form({ popCono: bizNo, popCorpjno1: '', popCorpjno2: '' }),
    });
    const text = await readText(res);
    return parseJsonLoose(text);
  };
  const sess = new Session();
  sess.timeout = 2500; // bizhub는 클라우드(Vercel 서울 포함) 접속을 막는다. 짧게 기다린 뒤 www로 대체 (가입일은 브라우저 확장이 표시)
  let j;
  try {
    j = await call(sess);
  } catch (e) {
    if (e && (e.name === 'AbortError' || e.cause)) throw e; // 네트워크 차단이면 재시도하지 않음
    // 세션 쿠키가 필요한 경우를 대비해 메인 페이지를 먼저 열고 재시도
    await sess.fetch('https://bizhub.hyundaicard.com/me/main.do');
    j = await call(sess);
  }
  const to = j && j.bdy && j.bdy.result && j.bdy.result.ha38261001TO;
  if (!to) {
    const msg = (j && j.hdr && j.hdr.rsltMsg) || '현대 응답 형식이 바뀌었습니다';
    throw new Error(msg);
  }
  const grid = to.gridpgt1 || [];
  return done(
    grid.map((g) => ({
      name: g.mrchKorNm,
      no: g.mcno && g.mcno.length > 3 ? `${g.mcno.slice(0, 3)}-${g.mcno.slice(3)}` : g.mcno,
      date: g.mrchEntrDd,
      cancelled: false,
      owner: g.mrchRpteNm,
    })),
  );
}

// ───────────────────────── 우리카드 ─────────────────────────
// pc.wooricard.com 가맹점번호 조회 (모바일용 D1610 전문: 가입일·상태 포함)
// MCH_STCD_1: 0 정상, 1 정지, 2 해지
async function woori(bizNo) {
  const out = [];
  let total = 0;
  for (let page = 1; page <= 10; page++) {
    const res = await fetchWithTimeout('https://pc.wooricard.com/dcpc/yh1/mcd/mcd14/getListMchNo.pwkjson', {
      method: 'POST',
      headers: baseHeaders({ 'Content-Type': 'application/json; charset=UTF-8', 'Proworks-Body': 'Y', Accept: 'application/json' }),
      body: JSON.stringify({ eaiSendVo: { eaiReqMap: JSON.stringify({ BZNO_10: bizNo, PAGE_NO_3: page }) } }),
    });
    if (!res.ok) throw new Error('우리 응답 ' + res.status);
    const j = await res.json();
    if (j.elHeader && j.elHeader.resSuc === false) throw new Error('우리 조회 오류 ' + (j.elHeader.resCode || ''));
    const m = j.eaiResMap || (j.eaiResVo && j.eaiResVo.eaiResMap) || findKey(j, 'eaiResMap') || {};
    const rows = m.R1610 || [];
    for (const r of rows) {
      out.push({
        name: r.MCH_NM_100,
        no: r.MCH_NO_9,
        date: r.OPN_ENT_DT_8,
        cancelled: r.MCH_STCD_1 === '2',
        suspended: r.MCH_STCD_1 === '1',
      });
    }
    total = Number(m.TOT_CN_5 || 0);
    if (!rows.length || out.length >= total) break;
  }
  return done(out);
}

function findKey(obj, key, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 4) return null;
  if (obj[key]) return obj[key];
  for (const v of Object.values(obj)) {
    const r = findKey(v, key, depth + 1);
    if (r) return r;
  }
  return null;
}

// ───────────────────────── 하나카드 ─────────────────────────
// hanacard.co.kr 가맹점번호조회 (EUC-KR JSON)
async function hana(bizNo) {
  const out = [];
  let nextKey = '';
  for (let page = 0; page < 10; page++) {
    const res = await fetchWithTimeout('https://www.hanacard.co.kr/OMA25000000M.ajax', {
      method: 'POST',
      headers: baseHeaders({
        'Content-Type': 'application/x-www-form-urlencoded;charset=euc-kr',
        'X-Requested-With': 'XMLHttpRequest',
        Accept: 'application/json, text/javascript, */*; q=0.01',
      }),
      body: form({ BZNO: bizNo, AMM_NEXT_KEY: nextKey }),
    });
    if (!res.ok) throw new Error('하나 응답 ' + res.status);
    const j = parseJsonLoose(await readText(res, 'euc-kr'));
    const dm = j.dataMap || {};
    if (dm.RESPONSE_MESSAGE) throw new Error(dm.RESPONSE_MESSAGE);
    const rows = (dm._BeginLoop_A && dm._BeginLoop_A.data) || [];
    for (const r of rows) {
      out.push({ name: r.MC_NM, no: r.MCNO, date: r.CON_DT, cancelled: !!digits(r.RSG_DT) });
    }
    if (dm.AMM_EOF_SWITCH !== 'Y' || !dm.AMM_NEXT_KEY) break;
    nextKey = dm.AMM_NEXT_KEY;
  }
  return done(out);
}

// ───────────────────────── NH농협카드 ─────────────────────────
// nhbizcard.nonghyup.com 가맹점번호조회 (HTML 조각 응답, 사업자번호만 필요)
async function nh(bizNo) {
  const out = [];
  for (let page = 1; page <= 10; page++) {
    const body =
      page === 1
        ? { io_cd_sujnbr: bizNo, io_cd_bosjmdnbr: '', bzno: `${bizNo.slice(0, 3)}-${bizNo.slice(3, 5)}-${bizNo.slice(5)}` }
        : { io_cd_bosjmdnbr: '', io_cd_sujnbr: bizNo, io_cd_rqtpagnbr: String(page) };
    const res = await fetchWithTimeout('https://nhbizcard.nonghyup.com/imme0001r.act', {
      method: 'POST',
      headers: baseHeaders({
        'Content-Type': FORM,
        'X-Requested-With': 'XMLHttpRequest',
        serviceType: 'frag',
        Origin: 'https://nhbizcard.nonghyup.com',
        Referer: 'https://nhbizcard.nonghyup.com/imme0.menu',
      }),
      body: form(body),
    });
    if (!res.ok) throw new Error('농협 응답 ' + res.status);
    const html = await readText(res);
    const tbody = (html.match(/<tbody id="tableBody">([\s\S]*?)<\/tbody>/) || [])[1];
    if (tbody === undefined) {
      if (page === 1) throw new Error('농협 응답 형식이 바뀌었습니다');
      break;
    }
    const rows = tbody.match(/<tr[^>]*>[\s\S]*?<\/tr>/g) || [];
    let added = 0;
    for (const r of rows) {
      const tds = (r.match(/<td[^>]*>[\s\S]*?<\/td>/g) || []).map(stripTags);
      if (tds.length >= 3 && /\d{6,}/.test(tds[0])) {
        const st = tds[4] || '';
        out.push({
          no: tds[0],
          name: tds[1],
          date: tds[2],
          owner: tds[3],
          cancelled: /해지|폐업|탈회/.test(st),
          suspended: /정지/.test(st),
        });
        added++;
      }
    }
    if (!added || !/btn-more/.test(html)) break;
  }
  return done(out);
}

// ───────────────────────── KB국민카드 ─────────────────────────
// 1순위: 가맹점번호조회(CXERFMGC0009). 2026-12 기준 다시 열림. 로그인 없이 가맹점번호·가맹점명·가입승인일·해지일·소재지를 준다.
// 2순위: 막히면 이메일신용판매 내역서신청(CXERFMGC0010)의 [가맹점번호조회] 팝업(CXERFCMC0001). 가맹점명·번호만 준다.
async function kbMain(bizNo, why) {
  // 조회 화면을 먼저 열어 세션 쿠키를 받은 뒤 조회해야 결과가 온다
  const s = new Session();
  await s.fetch('https://biz.kbcard.com/CXERFMGC0009.cms', { headers: { Accept: 'text/html' } });
  const getPage = async (page) => {
    const res = await s.fetch('https://biz.kbcard.com/CXERFMGC0009.cms?mainCC=a&isNoFrame=Y', {
      method: 'POST',
      headers: baseHeaders({
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
        Referer: 'https://biz.kbcard.com/CXERFMGC0009.cms',
      }),
      body: form({ pageCount: String(page), 사업자번호: bizNo, 사업자번호1: bizNo.slice(0, 3), 사업자번호2: bizNo.slice(3, 5), 사업자번호3: bizNo.slice(5) }),
    });
    return readText(res, 'euc-kr');
  };
  const parse = (html) => {
    const body = (html.match(/<tbody>([\s\S]*?)<\/tbody>/) || [])[1] || '';
    const rows = [];
    for (const m of body.matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
      const tds = [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((x) => stripTags(x[1]));
      const no = (tds[0] || '').replace(/[^0-9]/g, '');
      if (!no) continue;
      const cancelDate = (tds[3] || '').trim();
      rows.push({ name: tds[1] || '', no, date: tds[2] || '', cancelled: !!cancelDate, cancelDate, address: tds[4] || '' });
    }
    return rows;
  };
  const first = await getPage(1);
  if (!/class="tblH"/.test(first)) { why.reason = stripTags(first).slice(0, 80) || '빈 응답'; return null; } // 막힘 또는 형식 변경 → 대체 경로
  const total = Number((first.match(/<strong>\s*(\d+)\s*<\/strong>\s*건/) || first.match(/<strong>\s*(\d+)\s*<\/strong>/) || [])[1] || 0);
  const out = parse(first);
  const pages = Math.ceil(total / 10);
  if (pages > 15) { why.reason = '총 ' + total + '건이라 전체 목록 경로 사용'; return null; } // 너무 많으면 한 번에 다 주는 대체 경로 사용 (가입일 없음)
  for (let p = 2; p <= pages; p += 5) {
    const batch = [];
    for (let q = p; q < p + 5 && q <= pages; q++) batch.push(getPage(q));
    for (const html of await Promise.all(batch)) out.push(...parse(html));
  }
  return out;
}

async function kbPopup(bizNo) {
  const res = await fetchWithTimeout('https://biz.kbcard.com/CXERFCMC0001.cms?mainCC=a&isNoFrame=Y', {
    method: 'POST',
    headers: baseHeaders({
      'Content-Type': 'application/x-www-form-urlencoded',
      'X-Requested-With': 'XMLHttpRequest',
      Referer: 'https://biz.kbcard.com/CXERFMGC0010.cms',
    }),
    body: form({ BIZID: bizNo, BIZID1: bizNo.slice(0, 3), BIZID2: bizNo.slice(3, 5), BIZID3: bizNo.slice(5) }),
  });
  const html = await readText(res, 'euc-kr');
  if (!/class="tblH"|id="sessionFL"|popMbrmchNumberSet/.test(html)) return null;
  const out = [];
  for (const m of html.matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
    const no = (m[1].match(/popMbrmchNumberSet\('(\d+)'\)/) || [])[1];
    if (!no) continue;
    const tds = [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((x) => stripTags(x[1]));
    out.push({ name: tds[1] || '', no, date: '', cancelled: false });
  }
  return out;
}

async function kb(bizNo) {
  let list = null;
  const why = {};
  try { list = await kbMain(bizNo, why); } catch (e) { why.reason = String((e && e.message) || e); }
  if (list) return done(list);
  list = await kbPopup(bizNo);
  if (list) {
    const r = done(list);
    if (r.status === 'registered') r.message = '가입일·해지일 없이 가맹점번호만 표시' + (why.reason ? ' (' + why.reason + ')' : '');
    return r;
  }
  return {
    status: 'error',
    message: 'KB국민카드 응답 형식이 바뀌었어요. <a href="https://biz.kbcard.com/CXERFMGC0009.cms" target="_blank" rel="noopener">직접 조회</a>',
  };
}

// ───────────────────────── 신한카드 ─────────────────────────
// 2026-08-04 가맹점 홈페이지가 '마이샵 파트너'로 통합되면서
// 가맹점번호 조회가 로그인(대표자 본인인증) 전용 메뉴로 바뀜 → 비로그인 조회 불가.
async function shinhan() {
  return {
    status: 'unavailable',
    message:
      '신한카드는 2026-08-04부터 가맹점번호 조회가 <a href="https://myshoppartner.shinhancard.com/" target="_blank" rel="noopener">마이샵 파트너</a> 로그인 전용이에요. 1544-7000 또는 VAN 가맹점 관리 화면에서 확인하세요.',
  };
}

export const CARDS = {
  bc: { name: '비씨', fn: bc },
  lotte: { name: '롯데', fn: lotte },
  samsung: { name: '삼성', fn: samsung },
  hyundai: { name: '현대', fn: hyundai },
  kb: { name: '국민', fn: kb },
  woori: { name: '우리', fn: woori },
  hana: { name: '하나', fn: hana },
  shinhan: { name: '신한', fn: shinhan },
  nh: { name: '농협', fn: nh },
};

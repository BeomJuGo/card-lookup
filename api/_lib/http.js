// 공용 HTTP 헬퍼: 쿠키 유지, 타임아웃, EUC-KR 디코딩
export const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export class Session {
  constructor() {
    this.cookies = new Map();
  }
  cookieHeader() {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  }
  store(res) {
    const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const c of list) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      if (i > 0) this.cookies.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
  }
  async fetch(url, opts = {}) {
    const headers = { 'User-Agent': UA, 'Accept-Language': 'ko-KR,ko;q=0.9', ...(opts.headers || {}) };
    if (this.cookies.size) headers.Cookie = this.cookieHeader();
    let res = await fetchWithTimeout(url, { ...opts, headers, redirect: 'manual' }, this.timeout);
    this.store(res);
    // 수동 리다이렉트 (쿠키 유지)
    let hops = 0;
    while ([301, 302, 303, 307, 308].includes(res.status) && hops < 5) {
      const loc = new URL(res.headers.get('location'), url).toString();
      const h = { 'User-Agent': UA, 'Accept-Language': 'ko-KR,ko;q=0.9' };
      if (this.cookies.size) h.Cookie = this.cookieHeader();
      res = await fetchWithTimeout(loc, { headers: h, redirect: 'manual' }, this.timeout);
      this.store(res);
      url = loc;
      hops++;
    }
    return res;
  }
}

export async function fetchWithTimeout(url, opts = {}, ms) {
  ms = ms || 12000;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

export async function readText(res, encoding) {
  const buf = await res.arrayBuffer();
  let enc = encoding;
  if (!enc) {
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    enc = /euc-kr|ks_c_5601|cp949/.test(ct) ? 'euc-kr' : 'utf-8';
  }
  return new TextDecoder(enc).decode(buf);
}

export function parseJsonLoose(text) {
  // 앞쪽 공백/개행 제거, 문자열 안 제어문자 정리
  const s = text.trim().replace(/[\u0000-\u001f]+/g, ' ');
  const i = s.search(/[\[{]/);
  return JSON.parse(i > 0 ? s.slice(i) : s);
}

export function form(obj) {
  return new URLSearchParams(obj).toString();
}

export const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
export const digits = (s) => String(s ?? '').replace(/[^0-9]/g, '');

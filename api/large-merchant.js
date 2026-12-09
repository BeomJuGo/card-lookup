// 여신금융협회 공시포털 대형가맹점 명단 조회 (법인만 공시됨)
import { fetchWithTimeout, UA, digits } from './_lib/http.js';

export default async function handler(req, res) {
  const bizNo = digits(req.query.bizNo);
  if (bizNo.length !== 10) return res.status(400).json({ error: '사업자번호 10자리를 입력해 주세요' });
  try {
    const url =
      'https://gongsi.crefia.or.kr/portal/creditcard/creditcardDisclosureDetail15Ajax?cgcMode=15&searchkey=1&searchValue=' +
      bizNo;
    const r = await fetchWithTimeout(url, { headers: { 'User-Agent': UA, AJAX: 'true', Accept: 'application/json' } });
    const list = await r.json();
    const hit = Array.isArray(list) ? list.find((x) => digits(x.buzNo) === bizNo) : null;
    res.setHeader('Cache-Control', 's-maxage=86400, stale-while-revalidate=86400');
    return res.status(200).json({ bizNo, isLargeMerchant: !!hit, name: hit ? hit.merNm : null });
  } catch (e) {
    return res.status(200).json({ bizNo, isLargeMerchant: false, name: null, error: String(e.message || e) });
  }
}

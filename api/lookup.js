// GET /api/lookup?card=bc&bizNo=1234567890  → 카드사 1곳 조회
// GET /api/lookup?bizNo=1234567890          → 8개 카드사 전체 조회 (원본 사이트와 같은 형태)
import { CARDS } from './_lib/cards.js';
import { digits } from './_lib/http.js';

async function runOne(id, bizNo) {
  const t0 = Date.now();
  const c = CARDS[id];
  try {
    const r = await c.fn(bizNo);
    return { card: c.name, id, ...r, elapsedMs: Date.now() - t0 };
  } catch (e) {
    return { card: c.name, id, status: 'error', message: String((e && e.message) || e), elapsedMs: Date.now() - t0 };
  }
}

export default async function handler(req, res) {
  const q = req.method === 'POST' ? { ...req.query, ...(req.body || {}) } : req.query;
  const bizNo = digits(q.bizNo);
  if (bizNo.length !== 10) return res.status(400).json({ error: '사업자번호 10자리를 입력해 주세요' });

  res.setHeader('Cache-Control', 's-maxage=600, stale-while-revalidate=3600');
  const card = String(q.card || '').toLowerCase();
  if (card) {
    if (!CARDS[card]) return res.status(400).json({ error: '알 수 없는 카드사: ' + card });
    return res.status(200).json(await runOne(card, bizNo));
  }
  const results = await Promise.all(Object.keys(CARDS).map((id) => runOne(id, bizNo)));
  return res.status(200).json({ bizNo, results });
}

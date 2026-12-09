// card-lookup 페이지와 확장 백그라운드 사이의 중계 (card-lookup-theta.vercel.app 에서만 실행)
document.documentElement.dataset.shinhanLive = 'ready';
try { chrome.runtime.sendMessage({ kind: 'warmup' }); } catch (e) {}

window.addEventListener('message', (e) => {
  if (e.source !== window || e.origin !== location.origin) return;
  const d = e.data;
  if (!d || d.type !== 'card-lookup:shinhan-lookup' || typeof d.id !== 'string') return;
  const bizNo = String(d.bizNo || '').replace(/[^0-9]/g, '');
  const reply = (type, payload) => window.postMessage({ type, id: d.id, ...payload }, location.origin);
  let port;
  try { port = chrome.runtime.connect({ name: 'shinhan-lookup' }); }
  catch (err) { reply('card-lookup:shinhan-result', { result: { status: 'error', message: '확장 프로그램을 새로고침해 주세요 (' + err.message + ')' } }); return; }
  let done = false;
  port.onMessage.addListener((m) => {
    if (m.kind === 'progress') reply('card-lookup:shinhan-progress', { message: m.message });
    if (m.kind === 'result') { done = true; reply('card-lookup:shinhan-result', { result: m.result }); port.disconnect(); }
  });
  port.onDisconnect.addListener(() => {
    if (!done) reply('card-lookup:shinhan-result', { result: { status: 'error', message: '확장 연결이 끊겼어요. 다시 조회해 주세요.' } });
  });
  port.postMessage({ bizNo });
});

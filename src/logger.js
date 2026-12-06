const SESSION_KEY = 'lab.session.v1';

export function readSaved(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}
export function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Private browsing can limit storage. */ }
}

export function createLogger() {
  const previous = readSaved(SESSION_KEY);
  const session = previous?.version === 1 && Array.isArray(previous.events) ? previous :
    {version:1, id:crypto.randomUUID(), events:[]};
  let idle = 0, frozen = false;
  let count = session.events.filter(e => e.type === 'freeze_30s').length;
  function log(type, detail = {}) {
    session.events.push({type, at:new Date().toISOString(), ...detail});
    save(SESSION_KEY, session);
  }
  function recordMemo(code, label) {
    // 기존 분석 파일에서 사용하는 한글 tag 값도 그대로 기록한다.
    log('facilitator_tag', {tag:label, code});
  }
  function tick(dt) {
    idle += dt;
    if (idle >= 30 - 1e-8 && !frozen) {
      frozen = true; count++;
      log('freeze_30s', {seconds:30});
    }
  }
  function download() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(session, null, 2)], {type:'application/json'}));
    const link = document.createElement('a');
    link.href = url; link.download = '연구소_익명행동기록.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return {log,recordMemo,tick,download,activity() {idle = 0; frozen = false;},
    get frozen() {return frozen;}, get count() {return count;}, get events() {return session.events;}};
}

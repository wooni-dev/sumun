// [WID-3 검토] 창 사이 통신(BroadcastChannel)·키 입력 수신을 기록한다. 실험 스크립트가 CDP로 읽는다
window.__probe = { bc: [], keys: '', storage: [], focus: 0, blur: 0, violations: [] };
try { const bc = new BroadcastChannel('wid3'); bc.onmessage = (e) => window.__probe.bc.push(String(e.data)); window.__bc = bc; } catch (e) { window.__probe.bc.push('err:' + e); }
window.addEventListener('storage', (e) => window.__probe.storage.push(e.key + '=' + e.newValue));
document.addEventListener('keydown', (e) => { window.__probe.keys += e.key; });
window.addEventListener('focus', () => { window.__probe.focus++; });
window.addEventListener('blur', () => { window.__probe.blur++; });
document.addEventListener('securitypolicyviolation', (e) => window.__probe.violations.push(e.violatedDirective + ' ' + (e.blockedURI || '')));

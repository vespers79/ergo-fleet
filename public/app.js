const $ = i => document.getElementById(i);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const nf = n => Number(n).toLocaleString('ko-KR');
const dots = s => s.replaceAll('-', '.');
const loc = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const days = s => Math.round((loc(s) - loc(D.today)) / 864e5);
const num = i => { const t = $(i).value.replace(/\D/g, ''); return t ? +t : null; };
const uuid = () => crypto.randomUUID();

let D = null, car = 0, edit = 0, key = uuid(), filt = ['', '', ''], shown = 100, adding = false, busy = false, loaded = 0, undo = null, timer;

// ---------- 서버 ----------
async function call(action, body = {}) {
  let r, j;
  try {
    r = await fetch('/api/app', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...body }) });
    j = await r.json();
  } catch { throw new Error('연결이 끊겼습니다. 인터넷을 확인하고 다시 해 주세요.'); }
  if (r.status === 401) showLogin(action === 'data' ? '' : j.error);
  if (!r.ok) throw Object.assign(new Error(j.error || '다시 해 주세요.'), { status: r.status });
  if (j.cars) { D = j; loaded = Date.now(); }
  return j;
}
// 저장 단추를 잠그고, 실패하면 적은 내용을 그대로 둔 채 이유를 보여 줍니다.
async function run(msg, action, body, done) {
  if (busy) return;
  busy = true; $(msg).textContent = '';
  const off = [...document.querySelectorAll('form button, #rows button')]; off.forEach(b => b.disabled = true);
  try { await call(action, body); done?.(); draw(); }
  catch (e) { $(msg).textContent = e.message; }
  finally { busy = false; off.forEach(b => b.disabled = false); }
}
function showLogin(t) { $('boot').hidden = true; $('app').hidden = true; $('login').hidden = false; $('lmsg').textContent = t || ''; $('pass').focus(); }

// ---------- 계산 ----------
const C = id => D.cars.find(c => c.id === id);
const nm = c => c.plate + (c.model ? ' ' + c.model : '');
const active = () => D.cars.filter(c => c.active);
const has = (c, it) => !it.fuels || it.fuels.includes(c.fuel);
const top = c => D.records.reduce((m, r) => r.car_id === c.id ? Math.max(m, r.km) : m, 0);
const now = c => Math.max(c.odo, top(c));
const cyc = (c, name) => D.cycles.find(y => y.car_id === c.id && y.item === name) || D.cycles.find(y => y.car_id === 0 && y.item === name) || { km: 0, months: 0 };
const left = d => d > 60 ? Math.round(d / 30.4) + '개월 남음' : d > 0 ? d + '일 남음' : d === 0 ? '오늘' : -d + '일 지남';
function state(c, name) {
  const r = D.records.find(r => r.car_id === c.id && r.items.includes(name)), y = cyc(c, name);
  if (!r) return { t: '기록 없음', c: 'sub', p: 0, s: -1 };
  let p = 0; const o = [];
  if (y.km) { const l = r.km + y.km - now(c); p = (now(c) - r.km) / y.km; o.push(l >= 0 ? nf(l) + ' km 남음' : nf(-l) + ' km 지남'); }
  if (y.months) { const a = loc(r.date), e = loc(r.date); e.setMonth(e.getMonth() + y.months); const d = Math.round((e - loc(D.today)) / 864e5); p = Math.max(p, 1 - d / Math.max(1, (e - a) / 864e5)); o.push(left(d)); }
  const s = p >= 1 ? 2 : p >= .9 ? 1 : 0;
  return { r, p, s, o: o.join(', '), t: !o.length ? '주기 없음' : ['정상', '곧 교체', '교체 필요'][s], c: !o.length ? 'sub' : ['', 'mid', 'hot'][s] };
}
const wear = c => D.items.filter(i => !i.etc && has(c, i)).map(i => ({ i, y: cyc(c, i.name), ...state(c, i.name) })).filter(s => !s.i.optional || s.r || s.y.km || s.y.months);
const dues = c => [['자동차 검사', c.inspect], ['보험 만기', c.insure]].map(([t, d]) => { const n = d ? days(d) : null; return { t, d, n, s: n == null ? -1 : n < 0 ? 2 : n <= 30 ? 1 : 0 }; });

// ---------- 기록 칸 ----------
function fill(f) {
  const c = C(car);
  $('chips').innerHTML = D.items.map((it, i) => has(c, it) || f.items.includes(it.name) ? `<label><input type="checkbox" id="it${i}" value="${esc(it.name)}"${f.items.includes(it.name) ? ' checked' : ''}><span>${esc(it.name)}</span></label>` : '').join('');
  for (const k of ['date', 'km', 'cost', 'who', 'shop', 'memo']) $(k).value = f[k];
  $('msg').textContent = ''; check();
}
function blank(items = []) {
  edit = 0; key = uuid(); const n = now(C(car));
  let who = $('who').value; try { who ||= localStorage.getItem('fleet-who') || ''; } catch { /* 저장이 막힌 브라우저 */ }
  fill({ items, date: D.today, km: n ? nf(n) : '', cost: '', who, shop: '', memo: '' });
}
function check() {
  const k = num('km'), d = $('date').value, o = D.records.filter(r => r.car_id === car && r.id !== edit);
  const x = o.find(r => r.date < d && r.km > k) || o.find(r => r.date > d && r.km < k);
  $('warn').textContent = k != null && d && x ? `${dots(x.date)} 기록이 ${nf(x.km)} km입니다. 날짜나 계기판 숫자를 확인해 주세요.` : '';
}
function pick(id) { car = id; adding = false; $('omsg').textContent = ''; blank(); draw(); carForm(); cycForm(); }

// ---------- 그리기 ----------
function draw() {
  const admin = D.role === 'admin', list = active();
  if (!C(car) || (!C(car).active && !edit)) { car = (list[0] || D.cars[0]).id; blank(); carForm(); cycForm(); }
  const c = C(car);
  $('boot').hidden = true; $('login').hidden = true; $('app').hidden = false; $('manage').hidden = !admin; $('role').textContent = admin ? '관리자' : '직원';
  const todo = [];
  $('cars').innerHTML = [...new Set(list.map(v => v.site))].map(g => `<section><h2>${esc(g)}</h2><div>${list.filter(v => v.site === g).map(v => {
    const w = wear(v), all = [...w.map(s => ({ s: s.s, t: s.i.name, o: s.o })), ...dues(v).map(x => ({ s: x.s, t: x.t, o: x.n == null ? '' : left(x.n) }))];
    all.filter(x => x.s > 0).forEach(x => todo.push({ ...x, v }));
    const a = all.filter(x => x.s === 2).length, b = all.filter(x => x.s === 1).length;
    return `<button data-c="${v.id}" aria-pressed="${v.id === car}">${esc(v.plate)}<em>${esc((v.model ? v.model + ' ' : '') + v.fuel)}</em><em>${a ? `<b>조치 필요 ${a}건</b>` : b ? `곧 도래 ${b}건` : w.some(s => s.r) ? '이상 없음' : '기록 없음'}</em></button>`;
  }).join('')}</div></section>`).join('');
  $('todobox').hidden = !todo.length;
  $('todo').innerHTML = todo.sort((a, b) => b.s - a.s).map(x => `<li><button data-c="${x.v.id}">${esc(nm(x.v))}, ${esc(x.t)}</button><span class="${x.s === 2 ? 'hot' : 'mid'}">${x.o}</span></li>`).join('');
  $('sth').textContent = nm(c) + ' 소모품 상태'; $('cur').value = now(c) ? nf(now(c)) : '';
  $('due').innerHTML = dues(c).map(x => `<div><span class="sub">${x.t}</span><b class="${['', 'mid', 'hot'][x.s] || ''}">${x.d ? dots(x.d) + ', ' + left(x.n) : '미입력'}</b></div>`).join('');
  $('items').innerHTML = wear(c).sort((a, b) => b.s - a.s || b.p - a.p).map(s => `<li><div><div class="mh"><b>${esc(s.i.name)}</b><span class="${s.c}">${s.t}</span></div><div class="tr"><i class="${s.c}" style="width:${Math.min(100, Math.max(0, s.p * 100))}%"></i></div><p class="sub">${s.r ? `${dots(s.r.date)} 교체, ${nf(s.r.km)} km${s.o ? '<br>' + s.o : ''}` : '교체하면 기록을 남겨 주세요.'}</p></div><button data-i="${esc(s.i.name)}">교체 기록</button></li>`).join('');
  $('eft').textContent = nm(c) + (edit ? ' 기록 수정' : ' 정비 기록하기'); $('save').textContent = edit ? '수정 저장' : '저장하기'; $('cancel').hidden = !edit;
  filters(); hist();
  $('mct').textContent = adding ? '새 차량 등록' : `차량 정보와 만기일 (${c.plate})`; $('cyt').textContent = `교체 주기 (${c.plate})`;
  const off = D.cars.filter(v => !v.active); $('doff').hidden = !off.length;
  $('off').innerHTML = off.map(v => `<button data-on="${v.id}">${esc(nm(v))} 다시 운행</button> `).join('');
}
function filters() {
  const sites = [...new Set(D.cars.map(c => c.site))], ys = [...new Set(D.records.map(r => r.date.slice(0, 4)))].sort().reverse();
  $('fc').innerHTML = '<option value="">전체 차량</option>' + sites.map(g => `<optgroup label="${esc(g)}"><option value="s:${esc(g)}">${esc(g)} 전체</option>${D.cars.filter(c => c.site === g).map(c => `<option value="${c.id}">${esc(nm(c))}${c.active ? '' : ' (운행 종료)'}</option>`).join('')}</optgroup>`).join('');
  $('fi').innerHTML = '<option value="">전체 항목</option>' + D.items.map(i => `<option>${esc(i.name)}</option>`).join('');
  $('fy').innerHTML = '<option value="">전체 연도</option>' + ys.map(y => `<option value="${y}">${y}년</option>`).join('');
  ['fc', 'fi', 'fy'].forEach((x, k) => { $(x).value = filt[k]; if ($(x).selectedIndex < 0) { filt[k] = ''; $(x).value = ''; } });
}
const listed = () => D.records.filter(r => (!filt[0] || (filt[0].startsWith('s:') ? C(r.car_id).site === filt[0].slice(2) : r.car_id === +filt[0])) && (!filt[1] || r.items.includes(filt[1])) && r.date.startsWith(filt[2]));
function hist() {
  const l = listed(), H = ['일자', '차량', '항목', '계기판(km)', '비용(원)', '정비소·내용', '작성자', ''], admin = D.role === 'admin';
  $('sum').innerHTML = `정비비 합계 <b class="num">${nf(l.reduce((s, r) => s + r.cost, 0))}원</b> <span class="sub">${l.length}건</span>`;
  $('rows').innerHTML = l.slice(0, shown).map(r => { const c = C(r.car_id); return `<tr>${[dots(r.date), `${esc(c.plate)} <span class="sub">${esc((c.model ? c.model + ', ' : '') + c.site)}</span>`, esc(r.items.join(', ')), nf(r.km), nf(r.cost), esc(r.shop) + (r.memo ? ` <span class="sub">${esc(r.memo)}</span>` : ''), esc(r.who), admin ? `<button data-e="${r.id}">수정</button> <button data-d="${r.id}">삭제</button>` : ''].map((v, i) => `<td data-l="${H[i]}" class="${i === 3 || i === 4 ? 'n' : i === 7 ? 'b' : ''}"><span>${v}</span></td>`).join('')}</tr>`; }).join('') || `<tr><td colspan="8">${D.records.length ? '조건에 맞는 이력이 없습니다.' : '아직 이력이 없습니다. 위에서 첫 정비 기록을 남겨 보세요.'}</td></tr>`;
  $('more').hidden = l.length <= shown;
}
function carForm() {
  const c = adding ? { plate: '', site: '', model: '', fuel: D.fuels[0], active: true } : C(car);
  $('sites').innerHTML = [...new Set(D.cars.map(x => x.site))].map(s => `<option value="${esc(s)}">`).join('');
  $('cfuel').innerHTML = D.fuels.map(f => `<option>${f}</option>`).join('');
  for (const k of ['plate', 'site', 'model', 'fuel', 'inspect', 'insure']) $('c' + k).value = c[k] || '';
  $('cactive').checked = c.active; $('cmsg').textContent = ''; $('csave').textContent = adding ? '차량 등록' : '차량 정보 저장'; $('cnew').hidden = adding; $('cback').hidden = !adding;
}
function cycForm() {
  const c = C(car); $('cymsg').textContent = '';
  $('cy').innerHTML = '<span></span><span class="sub">거리(km)</span><span class="sub">개월</span>' + D.items.map((it, i) => { if (it.etc || !has(c, it)) return ''; const y = cyc(c, it.name); return `<span>${esc(it.name)}</span><input id="k${i}" class="num" inputmode="numeric" value="${y.km ? nf(y.km) : ''}" aria-label="${esc(it.name)} 교체 거리"><input id="m${i}" class="num" inputmode="numeric" value="${y.months || ''}" aria-label="${esc(it.name)} 교체 개월">`; }).join('');
}
function toast(t, u) { undo = u; $('toast').firstElementChild.textContent = t; $('toast').lastElementChild.hidden = !u; $('toast').hidden = false; clearTimeout(timer); timer = setTimeout(() => $('toast').hidden = true, 7000); }

// ---------- 누르기 ----------
$('login').onsubmit = async e => {
  e.preventDefault(); if (busy) return; busy = true; $('lmsg').textContent = '';
  try { await call('login', { password: $('pass').value }); $('pass').value = ''; if (!car || !C(car)) { car = active()[0]?.id || D.cars[0].id; blank(); } draw(); carForm(); cycForm(); }
  catch (x) { $('lmsg').textContent = x.message; }
  busy = false;
};
$('out').onclick = async () => { try { await call('logout'); location.reload(); } catch (e) { toast(e.message); } };
$('cars').onclick = $('todo').onclick = e => { const b = e.target.closest('[data-c]'); if (b && !busy) { pick(+b.dataset.c); document.querySelector(`#cars [data-c="${car}"]`).focus(); } };
$('of').onsubmit = e => { e.preventDefault(); const km = num('cur'); if (km == null) { $('omsg').textContent = '계기판 숫자를 넣어 주세요.'; return; } run('omsg', 'setOdo', { car, km }, () => { if (!edit) { $('km').value = nf(now(C(car))); check(); } toast('계기판 숫자를 바꿨습니다.'); }); };
$('items').onclick = e => { const i = e.target.dataset.i; if (i) { blank([i]); draw(); $('ef').scrollIntoView(); $('km').focus({ preventScroll: true }); } };
$('ef').oninput = check;
for (const i of ['km', 'cost']) $(i).onblur = () => { const n = num(i); $(i).value = n == null ? '' : nf(n); };
$('ef').onsubmit = e => {
  e.preventDefault();
  const items = [...document.querySelectorAll('#chips input:checked')].map(x => x.value), date = $('date').value, km = num('km'), who = $('who').value.trim(), memo = $('memo').value.trim(), etc = D.items.find(i => i.etc).name;
  const er = !items.length ? [document.querySelector('#chips input'), '교체·정비 항목을 하나 이상 골라 주세요.'] : !date ? [$('date'), '정비일자를 골라 주세요.'] : date > D.today ? [$('date'), '앞으로의 날짜는 적을 수 없습니다.'] : km == null ? [$('km'), '계기판 숫자를 넣어 주세요.'] : !who ? [$('who'), '작성자 이름을 적어 주세요.'] : items.includes(etc) && !memo ? [$('memo'), '기타 정비는 내용을 적어 주세요.'] : null;
  if (er) { $('msg').textContent = er[1]; er[0].focus(); return; }
  const was = edit, b = { items, date, km, cost: num('cost') || 0, who, shop: $('shop').value.trim(), memo };
  run('msg', was ? 'editRecord' : 'addRecord', was ? { id: was, ...b } : { car, key, ...b }, () => { if (!was) try { localStorage.setItem('fleet-who', who); } catch { /* 저장이 막힌 브라우저 */ } blank(); toast(was ? '수정했습니다.' : items.join(', ') + ' 기록을 저장했습니다.'); });
};
$('cancel').onclick = () => { blank(); draw(); };
$('rows').onclick = e => {
  const E = +e.target.dataset.e, X = +e.target.dataset.d; if (busy) return;
  if (E) { const r = D.records.find(x => x.id === E); car = r.car_id; edit = E; adding = false; fill({ ...r, km: nf(r.km), cost: nf(r.cost) }); draw(); carForm(); cycForm(); $('ef').scrollIntoView(); $('km').focus({ preventScroll: true }); }
  if (X) run('msg', 'deleteRecord', { id: X }, () => { if (edit === X) blank(); toast('기록을 삭제했습니다.', () => run('msg', 'restoreRecord', { id: X })); }).then(() => { if ($('msg').textContent) toast($('msg').textContent); });
};
$('toast').lastElementChild.onclick = () => { $('toast').hidden = true; undo?.(); };
['fc', 'fi', 'fy'].forEach((x, k) => $(x).onchange = () => { filt[k] = $(x).value; shown = 100; hist(); });
$('more').onclick = () => { shown += 200; hist(); };
$('dl').onclick = () => {
  const q = v => { v = String(v); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
  const csv = '\ufeff' + [['정비일자', '소속', '차종', '연료', '차량번호', '항목', '계기판(km)', '비용(원)', '정비소', '내용', '작성자'], ...listed().map(r => { const c = C(r.car_id); return [r.date, c.site, c.model, c.fuel, c.plate, r.items.join(', '), r.km, r.cost, r.shop, r.memo, r.who]; })].map(x => x.map(q).join(',')).join('\r\n');
  const a = document.createElement('a'), u = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.href = u; a.download = `차량정비이력_${D.today}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(u), 10000);
};
$('cnew').onclick = () => { adding = true; carForm(); draw(); $('cplate').focus(); };
$('cback').onclick = () => { adding = false; carForm(); draw(); };
$('cf').onsubmit = e => {
  e.preventDefault(); const b = { id: car, active: $('cactive').checked }; for (const k of ['plate', 'site', 'model', 'fuel', 'inspect', 'insure']) b[k] = $('c' + k).value.trim();
  if (!adding && !b.active && active().length < 2) { $('cmsg').textContent = '운행 중인 차량이 한 대는 있어야 합니다.'; return; }
  const was = adding; run('cmsg', was ? 'addCar' : 'saveCar', b, () => { adding = false; if (was) car = D.cars.find(c => c.plate === b.plate)?.id || car; blank(); carForm(); cycForm(); toast(was ? '차량을 등록했습니다.' : '차량 정보를 저장했습니다.'); });
};
$('cyf').onsubmit = e => {
  e.preventDefault(); const all = e.submitter?.value === 'all', cycles = [];
  D.items.forEach((it, i) => { if ($('k' + i)) cycles.push({ item: it.name, km: num('k' + i) || 0, months: num('m' + i) || 0 }); });
  run('cymsg', 'saveCycles', { car: all ? 0 : car, cycles }, () => { cycForm(); toast(all ? '모든 차량에 적용했습니다.' : '이 차량에 적용했습니다.'); });
};
$('bf').onsubmit = e => {
  e.preventDefault(); const rows = [], bad = [];
  for (const l of $('bulk').value.split('\n').filter(x => x.trim())) {
    const flat = l.replace(/\s|"/g, ''), c = D.cars.find(c => flat.startsWith(c.plate.replace(/\s/g, ''))), rest = c && flat.slice(c.plate.replace(/\s/g, '').length).replace(/^호/, '').replace(/^,/, '').replace(/km$/i, '');
    if (c && /^\d[\d,]*(\.\d+)?$/.test(rest)) rows.push({ car: c.id, km: Math.floor(+rest.replace(/,/g, '')) }); else bad.push(l.trim());
  }
  if (bad.length || !rows.length) { $('bmsg').textContent = bad.length ? `읽지 못한 줄이 있어 저장하지 않았습니다: ${bad.slice(0, 3).join(' / ')}` : '차량번호와 주행거리를 붙여 넣어 주세요.'; return; }
  run('bmsg', 'bulkOdo', { rows }, () => { $('bulk').value = ''; if (!edit) { const n = now(C(car)); $('km').value = n ? nf(n) : ''; } toast(rows.length + '대의 계기판을 저장했습니다.'); });
};
$('off').onclick = e => { const c = C(+e.target.dataset.on); if (c) run('cmsg', 'saveCar', { ...c, active: true }, () => { carForm(); toast('다시 운행 차량으로 바꿨습니다.'); }); };
// 오래 열어 둔 화면은 다시 볼 때 새 자료를 받아 옵니다. 적던 내용은 건드리지 않습니다.
document.addEventListener('visibilitychange', () => { if (!document.hidden && D && !busy && !edit && $('login').hidden && Date.now() - loaded > 6e4 && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) call('data').then(draw).catch(() => {}); });

call('data').then(() => { car = active()[0]?.id || D.cars[0].id; blank(); draw(); carForm(); cycForm(); }).catch(e => { if (e.status !== 401) $('boot').textContent = e.message; });

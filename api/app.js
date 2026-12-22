import { db, tx } from '../lib/db.js';
import { ITEMS, FUELS } from '../lib/config.js';
import { configError, roleFor, issue, clear, readRole } from '../lib/auth.js';

class Bad extends Error { constructor(msg, code = 400) { super(msg); this.code = code; } }
const today = () => new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 10); // 한국 날짜
const NAMES = ITEMS.map(i => i.name), ETC = ITEMS.find(i => i.etc).name;

const int = (v, label, max, min = 0) => {
  if (!Number.isInteger(v) || v < min || v > max) throw new Bad(`${label} 숫자를 확인해 주세요.`);
  return v;
};
const str = (v, label, max, need) => {
  const s = typeof v === 'string' ? v.replace(/\0/g, '').trim() : '';
  if (need && !s) throw new Bad(`${label} 칸을 채워 주세요.`);
  if (s.length > max) throw new Bad(`${label}은(는) ${max}자까지 적을 수 있습니다.`);
  return s;
};
const day = (v, label, need) => {
  if (!v && !need) return null;
  const d = new Date(`${v}T00:00:00Z`);
  if (!/^\d{4}-\d\d-\d\d$/.test(v || '') || isNaN(d) || d.toISOString().slice(0, 10) !== v || v < '1990' || v > '2100') throw new Bad(`${label} 날짜를 확인해 주세요.`);
  return v;
};
const id = v => int(v, '번호', 2147483647, 1);
const KM = 2000000;

function record(b) {
  const items = [...new Set(Array.isArray(b.items) ? b.items : [])];
  if (!items.length || items.some(i => !NAMES.includes(i))) throw new Bad('교체·정비 항목을 하나 이상 골라 주세요.');
  const r = { date: day(b.date, '정비일자', true), km: int(b.km, '계기판', KM), items, cost: int(b.cost, '비용', 1e9), who: str(b.who, '작성자', 20, true), shop: str(b.shop, '정비소', 40), memo: str(b.memo, '내용', 200) };
  if (r.date > today()) throw new Bad('앞으로의 날짜는 적을 수 없습니다.');
  if (items.includes(ETC) && !r.memo) throw new Bad('기타 정비는 내용을 적어 주세요.');
  return r;
}
const car = b => {
  if (!FUELS.includes(b.fuel)) throw new Bad('연료를 골라 주세요.');
  return [str(b.plate, '차량번호', 20, true), str(b.site, '소속', 30, true), str(b.model, '차종', 30), b.fuel, day(b.inspect, '검사 만기'), day(b.insure, '보험 만기'), b.active !== false];
};
const hit = (r, msg = '이미 바뀌었거나 없는 자료입니다. 화면을 새로 고쳐 주세요.') => { if (!r.rowCount) throw new Bad(msg, 409); };

async function data(p, role) {
  const [cars, records, cycles] = await Promise.all([
    p.query('select * from fleet_cars order by id'),
    p.query('select id, car_id, date, km, items, cost, who, shop, memo from fleet_records where deleted_at is null order by date desc, km desc, id desc'),
    p.query('select * from fleet_cycles'),
  ]);
  return { role, today: today(), items: ITEMS, fuels: FUELS, cars: cars.rows, records: records.rows, cycles: cycles.rows };
}

const STAFF = {
  data: async () => {},
  async addRecord(p, b) {
    const r = record(b);
    if (!/^[0-9a-f-]{36}$/i.test(b.key || '')) throw new Bad('화면을 새로 고친 뒤 다시 저장해 주세요.');
    if (!(await p.query('select 1 from fleet_cars where id=$1 and active', [id(b.car)])).rowCount) throw new Bad('차량을 다시 골라 주세요.');
    // 같은 내용이 두 번 전송되어도 한 번만 저장됩니다.
    await p.query('insert into fleet_records (key,car_id,date,km,items,cost,who,shop,memo) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict (key) do nothing', [b.key, b.car, r.date, r.km, r.items, r.cost, r.who, r.shop, r.memo]);
  },
  async setOdo(p, b, role) {
    const km = int(b.km, '계기판', KM);
    const q = await p.query(`update fleet_cars c set odo=$2 where id=$1 and $2 >= coalesce((select max(km) from fleet_records where car_id=c.id and deleted_at is null),0) and ($3 or $2 >= odo)`, [id(b.car), km, role === 'admin']);
    hit(q, '지금 기록된 숫자보다 작게 바꿀 수 없습니다. 잘못된 숫자는 관리자에게 알려 주세요.');
  },
};
const ADMIN = {
  async editRecord(p, b) {
    const r = record(b);
    hit(await p.query('update fleet_records set date=$2,km=$3,items=$4,cost=$5,who=$6,shop=$7,memo=$8,updated_at=now() where id=$1 and deleted_at is null', [id(b.id), r.date, r.km, r.items, r.cost, r.who, r.shop, r.memo]));
  },
  async deleteRecord(p, b) { hit(await p.query('update fleet_records set deleted_at=now() where id=$1 and deleted_at is null', [id(b.id)])); },
  async restoreRecord(p, b) { hit(await p.query('update fleet_records set deleted_at=null where id=$1 and deleted_at is not null', [id(b.id)])); },
  async addCar(p, b) { await p.query('insert into fleet_cars (plate,site,model,fuel,inspect,insure,active) values ($1,$2,$3,$4,$5,$6,$7)', car(b)); },
  async saveCar(p, b) { hit(await p.query('update fleet_cars set plate=$1,site=$2,model=$3,fuel=$4,inspect=$5,insure=$6,active=$7 where id=$8', [...car(b), id(b.id)])); },
  async saveCycles(p, b) {
    const one = b.car ? id(b.car) : 0, list = Array.isArray(b.cycles) ? b.cycles : [];
    const rows = list.map(c => {
      if (!NAMES.includes(c.item) || c.item === ETC) throw new Bad('항목을 확인해 주세요.');
      return [one, c.item, int(c.km, c.item, KM), int(c.months, c.item, 240)];
    });
    await tx(async c => {
      if (one && !(await c.query('select 1 from fleet_cars where id=$1', [one])).rowCount) throw new Bad('차량을 다시 골라 주세요.');
      for (const r of rows) {
        // 전체에 적용하면 차량별로 따로 정한 같은 항목의 주기는 지웁니다.
        if (!one) await c.query('delete from fleet_cycles where car_id<>0 and item=$1', [r[1]]);
        await c.query('insert into fleet_cycles values ($1,$2,$3,$4) on conflict (car_id,item) do update set km=excluded.km, months=excluded.months', r);
      }
    });
  },
  async bulkOdo(p, b) {
    const rows = (Array.isArray(b.rows) ? b.rows : []).slice(0, 500).map(r => [id(r.car), int(r.km, '계기판', KM)]);
    await tx(async c => { for (const r of rows) await c.query('update fleet_cars set odo=$2 where id=$1', r); });
  },
};

async function login(p, req, res, b) {
  const ip = String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || 'local').split(',')[0].trim();
  await p.query("delete from fleet_login_fails where at < now() - interval '10 minutes'");
  // 먼저 한 건을 적고 세므로 동시에 여러 번 시도해도 제한을 넘지 못합니다.
  await p.query('insert into fleet_login_fails (ip) values ($1)', [ip]);
  if (+(await p.query('select count(*) n from fleet_login_fails where ip=$1', [ip])).rows[0].n > 10) throw new Bad('여러 번 틀려 잠시 막았습니다. 10분 뒤에 다시 해 주세요.', 429);
  const role = roleFor(typeof b.password === 'string' ? b.password.slice(0, 200) : '');
  if (!role) throw new Bad('비밀번호가 맞지 않습니다.', 401);
  await p.query('delete from fleet_login_fails where ip=$1', [ip]);
  res.setHeader('Set-Cookie', issue(role));
  return role;
}

export default async function handler(req, res) {
  const send = (code, body) => {
    res.statusCode = code;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(body));
  };
  try {
    if (req.method !== 'POST' || !/^application\/json/i.test(req.headers['content-type'] || '')) throw new Bad('잘못된 요청입니다.', 405);
    let b;
    try { b = req.body; } catch { /* 아래에서 처리 */ }
    if (!b || typeof b !== 'object') throw new Bad('잘못된 요청입니다.');
    const err = configError();
    if (err) throw new Bad(err, 503);
    if (b.action === 'logout') { res.setHeader('Set-Cookie', clear()); return send(200, {}); }

    let role = readRole(req);
    if (b.action !== 'login' && !role) throw new Bad('비밀번호를 넣고 들어와 주세요.', 401);
    const p = await db();
    if (b.action === 'login') role = await login(p, req, res, b);
    else if (Object.hasOwn(STAFF, b.action)) await STAFF[b.action](p, b, role);
    else if (Object.hasOwn(ADMIN, b.action)) {
      if (role !== 'admin') throw new Bad('관리자만 할 수 있습니다.', 403);
      await ADMIN[b.action](p, b);
    } else throw new Bad('잘못된 요청입니다.');
    send(200, await data(p, role));
  } catch (e) {
    if (e instanceof Bad) return send(e.code, { error: e.message });
    if (e.code === '23505') return send(409, { error: '이미 등록된 차량번호입니다.' });
    console.error(e);
    send(500, { error: '저장소에 연결하지 못했습니다. 잠시 뒤 다시 해 주세요.' });
  }
}

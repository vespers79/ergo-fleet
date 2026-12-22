import pg from 'pg';
import { ITEMS, FIRST_CARS } from './config.js';

pg.types.setTypeParser(1082, v => v); // 날짜는 'YYYY-MM-DD' 글자 그대로 씁니다.

// 연결할 때 이름을 다르게 정했어도 찾을 수 있게 합니다.
export function dbUrl() {
  const e = process.env, ok = v => /^postgres(ql)?:\/\//.test(v || '');
  if (ok(e.DATABASE_URL)) return e.DATABASE_URL;
  if (ok(e.POSTGRES_URL)) return e.POSTGRES_URL;
  const k = Object.keys(e).filter(k => ok(e[k])).sort((a, b) => /UNPOOLED|NON_POOLING/.test(a) - /UNPOOLED|NON_POOLING/.test(b))[0];
  return k ? e[k] : '';
}

let pool, ready;

export async function tx(fn) {
  const c = await pool.connect();
  try {
    await c.query('begin');
    const r = await fn(c);
    await c.query('commit');
    return r;
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

export async function db() {
  if (!pool) {
    pool = new pg.Pool({ connectionString: dbUrl(), max: 3, idleTimeoutMillis: 10000, connectionTimeoutMillis: 15000 });
    pool.on('error', e => console.error('db pool', e.message));
  }
  ready ??= setup().catch(e => { ready = null; throw e; });
  await ready;
  return pool;
}

function setup() {
  return tx(async c => {
    await c.query('select pg_advisory_xact_lock(726475)');
    if ((await c.query("select to_regclass('fleet_login_fails') t")).rows[0].t) return;
    await c.query(`
      create table fleet_cars (
        id serial primary key, plate text not null unique, site text not null,
        model text not null default '', fuel text not null, odo int not null default 0,
        inspect date, insure date, active boolean not null default true);
      create table fleet_records (
        id serial primary key, key uuid not null unique, car_id int not null references fleet_cars(id),
        date date not null, km int not null, items text[] not null, cost int not null default 0,
        who text not null, shop text not null default '', memo text not null default '',
        created_at timestamptz not null default now(), updated_at timestamptz, deleted_at timestamptz);
      create table fleet_cycles (
        car_id int not null, item text not null, km int not null, months int not null,
        primary key (car_id, item));
      create table fleet_login_fails (ip text not null, at timestamptz not null default now());
    `);
    for (const v of FIRST_CARS) await c.query('insert into fleet_cars (plate, site, model, fuel) values ($1,$2,$3,$4)', v);
    for (const i of ITEMS) if (!i.etc) await c.query('insert into fleet_cycles values (0,$1,$2,$3)', [i.name, i.km, i.months]);
  });
}

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { dbUrl } from './db.js';

const DAYS = 30, NAME = 'fleet';
const hash = s => createHash('sha256').update(s).digest();
const same = (a, b) => timingSafeEqual(hash(a), hash(b));
const pw = () => ({ staff: process.env.STAFF_PASSWORD || '', admin: process.env.ADMIN_PASSWORD || '' });
// 비밀번호를 바꾸면 모든 로그인이 풀립니다.
const sign = t => createHmac('sha256', hash(JSON.stringify([pw(), dbUrl()]))).update(t).digest('base64url');

export function configError() {
  const { staff, admin } = pw();
  if (!dbUrl()) return '데이터베이스가 연결되지 않았습니다. Vercel의 Storage에서 연결한 뒤 다시 배포해 주세요.';
  if (staff.length < 6) return 'STAFF_PASSWORD를 6자 이상으로 등록한 뒤 다시 배포해 주세요.';
  if (admin.length < 10) return 'ADMIN_PASSWORD를 10자 이상으로 등록한 뒤 다시 배포해 주세요.';
  if (staff === admin) return 'STAFF_PASSWORD와 ADMIN_PASSWORD를 서로 다르게 등록해 주세요.';
  return '';
}

export function roleFor(input) {
  const p = pw(), a = same(input, p.admin), s = same(input, p.staff);
  return a ? 'admin' : s ? 'staff' : null;
}

const cookie = (v, age) => `${NAME}=${v}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;
export const clear = () => cookie('', 0);
export function issue(role) {
  const t = `${role}.${Date.now() + DAYS * 864e5}`;
  return cookie(`${t}.${sign(t)}`, DAYS * 86400);
}
export function readRole(req) {
  const m = (req.headers.cookie || '').match(/(?:^|;\s*)fleet=(staff|admin)\.(\d+)\.([\w-]+)/);
  if (!m || +m[2] < Date.now() || !same(m[3], sign(`${m[1]}.${m[2]}`))) return null;
  return m[1];
}

export const HOTEL = Object.freeze({
  name: '树洞旅馆',
  address: '世界树1号',
  floors: 3,
  roomsPerFloor: 99,
  totalRooms: 297
});

export const DEFAULT_ADMIN_PASSWORD = 'admin123456';
export const ADMIN_NAME = 'admin';

export const ROLES = Object.freeze([
  { key: 'guest', label: '旅客', emoji: '🧳', group: 'guest', desc: '来树洞住一晚的旅人' },
  { key: 'frontdesk', label: '前台', emoji: '🛎️', group: 'staff', desc: '在大堂迎接每一位住客' },
  { key: 'housekeeping', label: '保洁', emoji: '🧹', group: 'staff', desc: '让每一间房干净松软' },
  { key: 'waiter', label: '服务员', emoji: '🍽️', group: 'staff', desc: '把热茶与晚安送到房间' },
  { key: 'maintenance', label: '维修', emoji: '🔧', group: 'staff', desc: '修好树屋的每根枝桠' },
  { key: 'administration', label: '行政', emoji: '📋', group: 'staff', desc: '让旅馆日常井井有条' },
  { key: 'finance', label: '财务', emoji: '💰', group: 'staff', desc: '照看树洞的小金库' },
  { key: 'security', label: '安保', emoji: '🛡️', group: 'staff', desc: '守夜人与树屋的门' },
  { key: 'food', label: '餐饮', emoji: '🍲', group: 'staff', desc: '厨房里飘出的热汤香' },
  { key: 'butler', label: '管家', emoji: '🎩', group: 'staff', desc: '照顾住客的细碎愿望' },
  { key: 'gardener', label: '园丁', emoji: '🌿', group: 'staff', desc: '照料世界树与花园' },
  { key: 'events', label: '活动策划', emoji: '🎪', group: 'staff', desc: '把每个夜晚变成节日' },
  { key: 'deputy', label: '副店长', emoji: '🗝️', group: 'staff', desc: '除店长外的值班负责人' }
]);

export const ROLE_MAP = new Map(ROLES.map((role) => [role.key, role]));

export function normalizeName(value) {
  return String(value == null ? '' : value).trim().toLowerCase();
}

export function cleanName(value) {
  return String(value == null ? '' : value).trim();
}

export function validateName(value) {
  const name = cleanName(value);
  if (!name) return { ok: false, message: '请填写名称。' };
  if (name.length > 20) return { ok: false, message: '名称请控制在 20 个字符以内。' };
  if (normalizeName(name) === ADMIN_NAME) return { ok: false, message: '「admin」是管理员保留名，请换一个名称。' };
  return { ok: true, value: name };
}

export function validatePassword(value) {
  const password = String(value == null ? '' : value);
  if (password.length < 6) return { ok: false, message: '密码至少需要 6 位。' };
  if (password.length > 128) return { ok: false, message: '密码请控制在 128 位以内。' };
  return { ok: true, value: password };
}

export function parseRoom(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!/^[1-3](0[1-9]|[1-9][0-9])$/.test(raw)) return null;
  const room = Number.parseInt(raw, 10);
  const floor = Math.floor(room / 100);
  return { room, floor, label: String(room) };
}

export function validateRole(value) {
  const role = String(value == null ? '' : value).trim();
  if (!ROLE_MAP.has(role)) return { ok: false, message: '请选择一个有效的职位身份。' };
  return { ok: true, value: role };
}

export function isValidRoleKey(value) {
  return ROLE_MAP.has(String(value || ''));
}

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createToken, verifyToken, tokenTtlSeconds } from './src/auth.js';
import {
  openDatabase,
  ensureAdmin,
  getOrCreateTokenSecret,
  getAdminPasswordHash,
  setAdminPassword,
  adminUsesDefaultPassword,
  findUserByNameKey,
  findUserById,
  findUserByRoom,
  listUsers,
  countUsers,
  createUser,
  updateUserPassword,
  checkoutUser,
  listCheckouts,
  closeDatabase
} from './src/db.js';
import {
  HOTEL,
  ROLES,
  ROLE_MAP,
  DEFAULT_ADMIN_PASSWORD,
  ADMIN_NAME,
  cleanName,
  normalizeName,
  validateName,
  validatePassword,
  validateRole,
  parseRoom
} from './src/roles.js';
import { verifyPassword, newId } from './src/auth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const DB_PATH = process.env.HOTEL_DB
  ? path.resolve(process.env.HOTEL_DB)
  : path.join(DATA_DIR, 'hotel.sqlite');
const PORT = Number.parseInt(process.env.PORT || '3000', 10);
const HOST = process.env.HOST || '127.0.0.1';
const MAX_BODY = 64 * 1024;

fs.mkdirSync(DATA_DIR, { recursive: true });
const db = openDatabase(DB_PATH);
ensureAdmin(db, process.env.ADMIN_PASSWORD || DEFAULT_ADMIN_PASSWORD);
const tokenSecret = getOrCreateTokenSecret(db);
const rateBuckets = new Map();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2'
};

function applyHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; " +
    "img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; " +
    "connect-src 'self'; font-src 'self' data:"
  );
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Length', Buffer.byteLength(body));
  res.end(body);
}

function fail(res, status, message) {
  sendJson(res, status, { error: message });
}

function requestIp(req) {
  return String(req.socket.remoteAddress || 'unknown').replace(/^::ffff:/, '');
}

function checkRateLimit(req, bucket, limit = 40, windowMs = 10 * 60 * 1000) {
  const now = Date.now();
  const key = `${bucket}:${requestIp(req)}`;
  const current = rateBuckets.get(key);
  if (!current || current.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  current.count += 1;
  if (current.count > limit) return false;
  return true;
}

function cleanupRateBuckets() {
  const now = Date.now();
  for (const [key, value] of rateBuckets) {
    if (value.resetAt <= now) rateBuckets.delete(key);
  }
}
setInterval(cleanupRateBuckets, 5 * 60 * 1000).unref();

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) {
      const error = new Error('请求内容过大。');
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  const raw = Buffer.concat(chunks).toString('utf8');
  try {
    return JSON.parse(raw);
  } catch (error) {
    const err = new Error('请求格式不正确。');
    err.status = 400;
    throw err;
  }
}

function bearerToken(req) {
  const header = String(req.headers.authorization || '');
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1] : '';
}

function authenticate(req) {
  const payload = verifyToken(bearerToken(req), tokenSecret);
  if (!payload) return null;
  if (payload.typ === 'admin') return { type: 'admin', admin: { name: ADMIN_NAME } };
  if (payload.typ === 'traveler' && payload.sub) {
    const row = findUserById(db, payload.sub);
    if (!row) return null;
    return { type: 'traveler', user: row };
  }
  return null;
}

function requireAdmin(req, res) {
  const auth = authenticate(req);
  if (!auth) {
    fail(res, 401, '登录已过期，请重新登录。');
    return null;
  }
  if (auth.type !== 'admin') {
    fail(res, 403, '只有管理员可以访问该接口。');
    return null;
  }
  return auth;
}

function requireTraveler(req, res) {
  const auth = authenticate(req);
  if (!auth) {
    fail(res, 401, '登录已过期，请重新登录。');
    return null;
  }
  if (auth.type !== 'traveler') {
    fail(res, 403, '该接口仅限住客访问。');
    return null;
  }
  return auth;
}

function statsFor(users) {
  const employees = users.filter((user) => user.role !== 'guest').length;
  const guests = users.filter((user) => user.role === 'guest').length;
  return {
    totalUsers: users.length,
    availableRooms: Math.max(0, HOTEL.totalRooms - users.length),
    employees,
    guests
  };
}

function publicMeta() {
  return {
    hotel: HOTEL,
    roles: ROLES,
    admin: { name: ADMIN_NAME },
    tokenTtlSeconds: tokenTtlSeconds()
  };
}

async function handleApi(req, res, url) {
  const { pathname, searchParams } = url;
  const method = req.method || 'GET';

  if (method === 'GET' && pathname === '/api/health') {
    return sendJson(res, 200, {
      ok: true,
      hotel: HOTEL.name,
      time: new Date().toISOString()
    });
  }

  if (method === 'GET' && pathname === '/api/meta') {
    return sendJson(res, 200, publicMeta());
  }

  if (method === 'GET' && /^\/api\/rooms\/[^/]+$/.test(pathname)) {
    const raw = decodeURIComponent(pathname.slice('/api/rooms/'.length));
    const room = parseRoom(raw);
    if (!room) return fail(res, 400, '房号应为 101–399，且后两位为 01–99。');
    const occupant = findUserByRoom(db, room.room);
    return sendJson(res, 200, {
      room: room.label,
      floor: room.floor,
      occupied: Boolean(occupant),
      available: !occupant
    });
  }

  if (method === 'POST' && pathname === '/api/auth/register') {
    if (!checkRateLimit(req, 'register', 30)) return fail(res, 429, '操作太频繁，请稍后再试。');
    const body = await readJson(req);
    const nameCheck = validateName(body.name);
    if (!nameCheck.ok) return fail(res, 400, nameCheck.message);
    const passwordCheck = validatePassword(body.password);
    if (!passwordCheck.ok) return fail(res, 400, passwordCheck.message);
    const roleCheck = validateRole(body.role);
    if (!roleCheck.ok) return fail(res, 400, roleCheck.message);
    const room = parseRoom(body.room);
    if (!room) return fail(res, 400, '房号不正确：只有 1–3 层，格式为 101–399。');
    const name = nameCheck.value;
    const nameKey = normalizeName(name);
    if (findUserByNameKey(db, nameKey)) return fail(res, 409, '这个名称已经被登记过了，换一个吧。');
    if (findUserByRoom(db, room.room)) return fail(res, 409, '这间房已经住进了一位住客，请换一间。');
    let user;
    try {
      user = createUser(db, {
        id: newId(),
        name,
        nameKey,
        password: passwordCheck.value,
        room: room.room,
        floor: room.floor,
        role: roleCheck.value,
        createdAt: new Date().toISOString()
      });
    } catch (error) {
      const message = String(error && error.message || '');
      if (message.includes('users.name_key')) return fail(res, 409, '这个名称已经被登记过了，换一个吧。');
      if (message.includes('users.room')) return fail(res, 409, '这间房已经住进了一位住客，请换一间。');
      throw error;
    }
    const token = createToken({ sub: user.id, typ: 'traveler' }, tokenSecret);
    return sendJson(res, 201, { token, type: 'traveler', user });
  }

  if (method === 'POST' && pathname === '/api/auth/login') {
    if (!checkRateLimit(req, 'login', 60)) return fail(res, 429, '登录尝试太频繁，请稍后再试。');
    const body = await readJson(req);
    const mode = body.mode === 'admin' ? 'admin' : 'traveler';
    const name = cleanName(body.name);
    const password = String(body.password == null ? '' : body.password);
    if (!name || !password) return fail(res, 400, '请填写名称和密码。');

    if (mode === 'admin') {
      if (normalizeName(name) !== ADMIN_NAME) return fail(res, 401, '管理员账号或密码不正确。');
      const adminHash = getAdminPasswordHash(db);
      if (!adminHash || !verifyPassword(password, adminHash)) return fail(res, 401, '管理员账号或密码不正确。');
      const token = createToken({ sub: ADMIN_NAME, typ: 'admin' }, tokenSecret);
      return sendJson(res, 200, { token, type: 'admin', admin: { name: ADMIN_NAME } });
    }

    const row = findUserByNameKey(db, normalizeName(name));
    if (!row || !verifyPassword(password, row.password_hash)) return fail(res, 401, '名称或密码不正确，再试一次吧。');
    const token = createToken({ sub: row.id, typ: 'traveler' }, tokenSecret);
    return sendJson(res, 200, { token, type: 'traveler', user: publicUserSafe(row) });
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    return sendJson(res, 200, { ok: true });
  }

  if (method === 'GET' && pathname === '/api/me') {
    const auth = authenticate(req);
    if (!auth) return fail(res, 401, '登录已过期，请重新登录。');
    if (auth.type === 'admin') return sendJson(res, 200, { type: 'admin', admin: auth.admin });
    return sendJson(res, 200, { type: 'traveler', user: publicUserSafe(auth.user) });
  }

  if (pathname === '/api/admin/overview' && method === 'GET') {
    const auth = requireAdmin(req, res);
    if (!auth) return;
    const users = listUsers(db);
    const checkouts = listCheckouts(db, 100);
    return sendJson(res, 200, {
      hotel: HOTEL,
      users,
      checkouts,
      stats: { ...statsFor(users), checkedOut: checkouts.length },
      adminPasswordIsDefault: adminUsesDefaultPassword(db),
      occupiedRooms: users.length,
      totalRooms: HOTEL.totalRooms
    });
  }

  if (pathname === '/api/admin/checkouts' && method === 'GET') {
    const auth = requireAdmin(req, res);
    if (!auth) return;
    return sendJson(res, 200, { checkouts: listCheckouts(db, 100) });
  }

  if (pathname === '/api/admin/users' && method === 'GET') {
    const auth = requireAdmin(req, res);
    if (!auth) return;
    const query = String(searchParams.get('q') || '').trim().toLowerCase();
    const role = String(searchParams.get('role') || 'all');
    let users = listUsers(db);
    if (query) users = users.filter((user) => user.nameKey.includes(query) || user.room.includes(query));
    if (role && role !== 'all') users = users.filter((user) => user.role === role);
    return sendJson(res, 200, { users, count: users.length });
  }

  if (pathname === '/api/admin/password' && method === 'PATCH') {
    const auth = requireAdmin(req, res);
    if (!auth) return;
    const body = await readJson(req);
    const passwordCheck = validatePassword(body.newPassword);
    if (!passwordCheck.ok) return fail(res, 400, passwordCheck.message);
    setAdminPassword(db, passwordCheck.value);
    return sendJson(res, 200, { ok: true });
  }

  const checkoutMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/checkout$/);
  if (checkoutMatch && method === 'POST') {
    const auth = requireAdmin(req, res);
    if (!auth) return;
    const id = decodeURIComponent(checkoutMatch[1]);
    const checkout = checkoutUser(db, id);
    if (!checkout) return fail(res, 404, '住客不存在或已经退房。');
    return sendJson(res, 200, { ok: true, checkout });
  }

  const userPasswordMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/password$/);
  if (userPasswordMatch && method === 'PATCH') {
    const auth = requireAdmin(req, res);
    if (!auth) return;
    const id = decodeURIComponent(userPasswordMatch[1]);
    const user = findUserById(db, id);
    if (!user) return fail(res, 404, '账户不存在。');
    const body = await readJson(req);
    const passwordCheck = validatePassword(body.newPassword);
    if (!passwordCheck.ok) return fail(res, 400, passwordCheck.message);
    updateUserPassword(db, id, passwordCheck.value);
    return sendJson(res, 200, { ok: true });
  }

  return fail(res, 404, '接口不存在。');
}

function publicUserSafe(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    nameKey: row.name_key,
    room: String(row.room),
    floor: row.floor,
    role: row.role,
    createdAt: row.created_at
  };
}

async function serveStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return fail(res, 405, 'Method Not Allowed');
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch (error) {
    return fail(res, 400, 'Bad Request');
  }
  if (pathname === '/' || pathname === '') pathname = '/index.html';
  const filePath = path.resolve(PUBLIC_DIR, `.${pathname}`);
  const relative = path.relative(PUBLIC_DIR, filePath);
  if (relative.startsWith('..') || path.isAbsolute(relative)) return fail(res, 403, 'Forbidden');
  let stat;
  try {
    stat = await fs.promises.stat(filePath);
  } catch (error) {
    return fail(res, 404, '页面不存在。');
  }
  if (!stat.isFile()) return fail(res, 404, '页面不存在。');
  const ext = path.extname(filePath).toLowerCase();
  res.statusCode = 200;
  res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
  res.setHeader('Content-Length', stat.size);
  res.setHeader('Cache-Control', 'no-cache');
  if (req.method === 'HEAD') return res.end();
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) fail(res, 500, '读取文件失败。');
    else res.destroy();
  });
  stream.pipe(res);
}

async function handleRequest(req, res) {
  applyHeaders(res);
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  if (url.pathname.startsWith('/api/')) {
    try {
      await handleApi(req, res, url);
    } catch (error) {
      const status = error && error.status ? error.status : 500;
      if (status >= 500) console.error('[api]', error);
      if (!res.headersSent) fail(res, status, status >= 500 ? '服务器内部错误。' : error.message);
      else res.destroy();
    }
    return;
  }
  try {
    await serveStatic(req, res, url);
  } catch (error) {
    console.error('[static]', error);
    if (!res.headersSent) fail(res, 500, '服务器内部错误。');
    else res.destroy();
  }
}

function lanUrls(port) {
  const urls = [];
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) urls.push(`http://${entry.address}:${port}/`);
    }
  }
  return urls;
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((error) => {
    console.error('[server]', error);
    if (!res.headersSent) fail(res, 500, '服务器内部错误。');
    else res.destroy();
  });
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`端口 ${PORT} 已被占用，请设置 PORT 环境变量或关闭占用进程。`);
  } else {
    console.error('服务器启动失败：', error);
  }
  closeDatabase(db);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log('');
  console.log('  树洞旅馆 · 后端服务已启动');
  console.log(`  数据文件：${DB_PATH}`);
  console.log(`  本机地址：http://127.0.0.1:${PORT}/`);
  if (HOST === '0.0.0.0') {
    const urls = lanUrls(PORT);
    if (urls.length) {
      console.log('  局域网地址：');
      urls.forEach((url) => console.log(`    ${url}`));
    }
  } else {
    console.log('  若需手机访问，将 HOST 设为 0.0.0.0 后重启。');
  }
  console.log(`  管理员账号：${ADMIN_NAME}`);
  if (adminUsesDefaultPassword(db)) {
    console.log('  管理员初始密码：admin123456（首次登录后请尽快修改）');
  } else {
    console.log('  管理员密码：已在数据库中设置（非初始密码）');
  }
  console.log('');
});

function shutdown(signal) {
  console.log(`\n收到 ${signal}，正在关闭服务...`);
  server.close(() => {
    closeDatabase(db);
    process.exit(0);
  });
  setTimeout(() => {
    closeDatabase(db);
    process.exit(0);
  }, 3000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

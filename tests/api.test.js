import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SERVER_DIR = resolve(__dirname, '..');

function freePort() {
  return new Promise((resolvePort, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = address && typeof address === 'object' ? address.port : 0;
      probe.close(() => resolvePort(port));
    });
  });
}

async function waitForHealth(baseUrl) {
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      const response = await fetch(baseUrl + '/api/health');
      if (response.ok) return;
    } catch (error) {
      // server still starting
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 100));
  }
  throw new Error('server did not become healthy');
}

async function request(baseUrl, path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(baseUrl + path, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined
  });
  const contentType = response.headers.get('content-type') || '';
  const text = await response.text();
  let data = text;
  if (contentType.includes('application/json')) {
    try { data = JSON.parse(text); } catch (error) { data = {}; }
  }
  return { status: response.status, data, headers: response.headers };
}

test('treehole hotel backend end-to-end', async (t) => {
  const tempDir = mkdtempSync(join(tmpdir(), 'treehole-hotel-test-'));
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [join(SERVER_DIR, 'server.js')], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      HOTEL_DB: join(tempDir, 'hotel.sqlite'),
      ADMIN_PASSWORD: 'admin123456',
      TOKEN_SECRET: 'test-token-secret-0123456789'
    },
    stdio: 'ignore'
  });

  try {
    await waitForHealth(baseUrl);

    let response = await request(baseUrl, '/api/health');
    assert.equal(response.status, 200);
    assert.equal(response.data.ok, true);

    response = await request(baseUrl, '/api/meta');
    assert.equal(response.status, 200);
    assert.ok(response.data.roles.some((role) => role.key === 'waiter'));

    response = await request(baseUrl, '/');
    assert.equal(response.status, 200);
    assert.match(response.data || '', /树洞旅馆/);
    assert.match(response.headers.get('content-security-policy') || '', /script-src 'self'/);

    response = await request(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { name: '晚风', password: 'wind666', room: '103', role: 'waiter' }
    });
    assert.equal(response.status, 201);
    assert.equal(response.data.user.room, '103');
    assert.equal(response.data.user.role, 'waiter');
    assert.ok(response.data.token);
    assert.equal(JSON.stringify(response.data).includes('password_hash'), false);

    response = await request(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { name: '晚风', password: 'other666', room: '104', role: 'guest' }
    });
    assert.equal(response.status, 409);

    response = await request(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { name: '白露', password: 'dew666', room: '103', role: 'guest' }
    });
    assert.equal(response.status, 409);

    response = await request(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { name: '错误', password: '123456', room: '400', role: 'guest' }
    });
    assert.equal(response.status, 400);

    response = await request(baseUrl, '/api/rooms/103');
    assert.equal(response.status, 200);
    assert.equal(response.data.occupied, true);

    response = await request(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { name: '白露', password: 'dew666', room: '201', role: 'guest' }
    });
    assert.equal(response.status, 201);
    const secondUser = response.data.user;

    response = await request(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { mode: 'traveler', name: '晚风', password: 'wind666' }
    });
    assert.equal(response.status, 200);
    const travelerToken = response.data.token;

    response = await request(baseUrl, '/api/me', {
      headers: { Authorization: 'Bearer ' + travelerToken }
    });
    assert.equal(response.status, 200);
    assert.equal(response.data.user.name, '晚风');

    response = await request(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { mode: 'admin', name: 'admin', password: 'admin123456' }
    });
    assert.equal(response.status, 200);
    let adminToken = response.data.token;

    response = await request(baseUrl, '/api/admin/overview', {
      headers: { Authorization: 'Bearer ' + adminToken }
    });
    assert.equal(response.status, 200);
    assert.equal(response.data.stats.totalUsers, 2);
    assert.equal(response.data.stats.availableRooms, 295);
    const user = response.data.users.find((item) => item.name === '晚风');

    response = await request(baseUrl, '/api/admin/users/' + encodeURIComponent(user.id) + '/password', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + adminToken },
      body: { newPassword: 'newpass' }
    });
    assert.equal(response.status, 200);

    response = await request(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { mode: 'traveler', name: '晚风', password: 'wind666' }
    });
    assert.equal(response.status, 401);

    response = await request(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { mode: 'traveler', name: '晚风', password: 'newpass' }
    });
    assert.equal(response.status, 200);

    response = await request(baseUrl, '/api/admin/users/' + encodeURIComponent(secondUser.id) + '/checkout', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + travelerToken }
    });
    assert.equal(response.status, 403);

    response = await request(baseUrl, '/api/admin/users/' + encodeURIComponent(secondUser.id) + '/checkout', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + adminToken }
    });
    assert.equal(response.status, 200);
    assert.equal(response.data.checkout.name, '白露');

    response = await request(baseUrl, '/api/admin/overview', {
      headers: { Authorization: 'Bearer ' + adminToken }
    });
    assert.equal(response.status, 200);
    assert.equal(response.data.stats.totalUsers, 1);
    assert.equal(response.data.stats.availableRooms, 296);
    assert.equal(response.data.checkouts.length, 1);
    assert.equal(response.data.checkouts[0].name, '白露');

    response = await request(baseUrl, '/api/rooms/201');
    assert.equal(response.status, 200);
    assert.equal(response.data.available, true);

    response = await request(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { mode: 'traveler', name: '白露', password: 'dew666' }
    });
    assert.equal(response.status, 401);

    response = await request(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { name: '新客', password: 'newguest6', room: '201', role: 'guest' }
    });
    assert.equal(response.status, 201);

    response = await request(baseUrl, '/api/admin/checkouts', {
      headers: { Authorization: 'Bearer ' + adminToken }
    });
    assert.equal(response.status, 200);
    assert.equal(response.data.checkouts.length, 1);
    assert.equal(response.data.checkouts[0].room, '201');

    response = await request(baseUrl, '/api/admin/password', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer ' + adminToken },
      body: { newPassword: 'adminnew' }
    });
    assert.equal(response.status, 200);

    response = await request(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { mode: 'admin', name: 'admin', password: 'admin123456' }
    });
    assert.equal(response.status, 401);

    response = await request(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { mode: 'admin', name: 'admin', password: 'adminnew' }
    });
    assert.equal(response.status, 200);
    adminToken = response.data.token;

    response = await request(baseUrl, '/api/admin/overview', {
      headers: { Authorization: 'Bearer ' + adminToken }
    });
    assert.equal(response.status, 200);
    assert.equal(response.data.adminPasswordIsDefault, false);

    response = await request(baseUrl, '/api/admin/overview');
    assert.equal(response.status, 401);

    response = await request(baseUrl, '/api/admin/overview', {
      headers: { Authorization: 'Bearer ' + travelerToken }
    });
    assert.equal(response.status, 403);
  } finally {
    child.kill();
    await new Promise((resolveWait) => setTimeout(resolveWait, 150));
    rmSync(tempDir, { recursive: true, force: true });
  }
});

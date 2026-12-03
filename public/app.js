(function () {
  'use strict';

  var API_BASE = '/api';
  var TOKEN_KEY = 'treehole-hotel-token-v1';
  var HOTEL = { name: '树洞旅馆', address: '世界树1号', floors: 3, roomsPerFloor: 99, totalRooms: 297 };

  var ROLE_DEFS = [
    { key: 'guest', label: '旅客', emoji: '🧳', desc: '来树洞住一晚的旅人', tone: 'coral' },
    { key: 'frontdesk', label: '前台', emoji: '🛎️', desc: '在大堂迎接每一位住客', tone: 'amber' },
    { key: 'housekeeping', label: '保洁', emoji: '🧹', desc: '让每一间房干净松软', tone: 'moss' },
    { key: 'waiter', label: '服务员', emoji: '🍽️', desc: '把热茶与晚安送到房间', tone: 'rose' },
    { key: 'maintenance', label: '维修', emoji: '🔧', desc: '修好树屋的每根枝桠', tone: 'blue' },
    { key: 'administration', label: '行政', emoji: '📋', desc: '让旅馆日常井井有条', tone: 'slate' },
    { key: 'finance', label: '财务', emoji: '💰', desc: '照看树洞的小金库', tone: 'amber' },
    { key: 'security', label: '安保', emoji: '🛡️', desc: '守夜人与树屋的门', tone: 'slate' },
    { key: 'food', label: '餐饮', emoji: '🍲', desc: '厨房里飘出的热汤香', tone: 'coral' },
    { key: 'butler', label: '管家', emoji: '🎩', desc: '照顾住客的细碎愿望', tone: 'rose' },
    { key: 'gardener', label: '园丁', emoji: '🌿', desc: '照料世界树与花园', tone: 'teal' },
    { key: 'events', label: '活动策划', emoji: '🎪', desc: '把每个夜晚变成节日', tone: 'lav' },
    { key: 'deputy', label: '副店长', emoji: '🗝️', desc: '除店长外的值班负责人', tone: 'lav' }
  ];
  var ROLE_MAP = {};
  ROLE_DEFS.forEach(function (role) { ROLE_MAP[role.key] = role; });

  var token = readToken();
  var remoteMode = false;
  var modeReady = false;
  var currentUser = null;
  var currentAdmin = false;
  var adminUsers = [];
  var adminCheckouts = [];
  var adminPasswordIsDefault = false;
  var authMode = 'traveler';
  var travelerMode = 'login';
  var adminTab = 'overview';
  var pendingPasswordTarget = null;
  var pendingCheckoutTarget = null;
  var toastTimer = null;
  var roomCheckTimer = null;
  var roomCheckSeq = 0;
  var selectedRole = null;

  var LOCAL_DB_KEY = 'treehole-hotel-v1';
  var LOCAL_SESSION_KEY = 'treehole-hotel-session-v1';
  var DEFAULT_ADMIN_PASSWORD = 'admin123456';
  var localDB = null;

  var viewRoot = document.getElementById('viewRoot');
  var modeTabs = document.getElementById('modeTabs');
  var modalRoot = document.getElementById('modalRoot');
  var toastEl = document.getElementById('toast');

  // ---------------------------------------------------------------- storage + api
  function readToken() {
    try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (error) { return ''; }
  }
  function setToken(value) {
    token = value || '';
    try {
      if (token) localStorage.setItem(TOKEN_KEY, token);
      else localStorage.removeItem(TOKEN_KEY);
    } catch (error) { /* localStorage may be unavailable */ }
  }
  function clearToken() { setToken(''); }

  // ---------------------------------------------------------------- local mode data
  function createLocalId() {
    return 'local-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function defaultLocalDB() {
    return { adminPassword: DEFAULT_ADMIN_PASSWORD, users: [], history: [] };
  }

  function saveLocalDB() {
    try {
      localStorage.setItem(LOCAL_DB_KEY, JSON.stringify(localDB));
    } catch (error) {
      toast('本机存储不可用，修改可能无法保留。', 'error');
    }
  }

  function readLocalDB() {
    if (localDB) return localDB;
    var parsed = null;
    try {
      var raw = localStorage.getItem(LOCAL_DB_KEY);
      if (raw) parsed = JSON.parse(raw);
    } catch (error) { parsed = null; }
    if (!parsed || !Array.isArray(parsed.users)) parsed = defaultLocalDB();
    if (!parsed.adminPassword) parsed.adminPassword = DEFAULT_ADMIN_PASSWORD;
    var changed = false;
    if (!Array.isArray(parsed.history)) { parsed.history = []; changed = true; }
    parsed.users.forEach(function (user) {
      if (!user.id) { user.id = createLocalId(); changed = true; }
      if (!user.nameKey) { user.nameKey = normName(user.name); changed = true; }
      if (typeof user.floor !== 'number') { user.floor = roomFloor(user.room); changed = true; }
      if (!user.createdAt) { user.createdAt = new Date().toISOString(); changed = true; }
    });
    localDB = parsed;
    if (changed) saveLocalDB();
    return localDB;
  }

  function localPublicUser(user) {
    if (!user) return null;
    return {
      id: user.id,
      name: user.name,
      nameKey: user.nameKey,
      room: String(user.room),
      floor: user.floor,
      role: user.role || null,
      createdAt: user.createdAt
    };
  }

  function localFindByNameKey(nameKey) {
    return readLocalDB().users.find(function (user) { return user.nameKey === nameKey; }) || null;
  }

  function localFindById(id) {
    return readLocalDB().users.find(function (user) { return user.id === id; }) || null;
  }

  function localOverview() {
    var db = readLocalDB();
    var users = db.users.slice().sort(function (a, b) { return parseInt(a.room, 10) - parseInt(b.room, 10); }).map(localPublicUser);
    var checkouts = (db.history || []).slice().sort(function (a, b) {
      return String(b.checkedOutAt).localeCompare(String(a.checkedOutAt));
    });
    return {
      users: users,
      checkouts: checkouts,
      adminPasswordIsDefault: db.adminPassword === DEFAULT_ADMIN_PASSWORD
    };
  }

  function localCheckoutUser(id) {
    var db = readLocalDB();
    var index = db.users.findIndex(function (user) { return user.id === id; });
    if (index < 0) throw new Error('住客不存在或已经退房。');
    var user = db.users[index];
    var record = {
      id: 'checkout-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      userId: user.id,
      name: user.name,
      nameKey: user.nameKey,
      room: String(user.room),
      floor: user.floor,
      role: user.role,
      checkInAt: user.createdAt,
      checkedOutAt: new Date().toISOString()
    };
    db.history.unshift(record);
    db.users.splice(index, 1);
    saveLocalDB();
    return record;
  }

  function localRoom(room) {
    var number = String(room);
    var occupant = readLocalDB().users.find(function (user) { return String(user.room) === number; });
    return {
      room: number,
      floor: roomFloor(number),
      occupied: Boolean(occupant),
      available: !occupant
    };
  }

  function localLogin(mode, name, password) {
    var db = readLocalDB();
    if (mode === 'admin') {
      if (normName(name) !== 'admin' || password !== db.adminPassword) {
        throw new Error('管理员账号或密码不正确。');
      }
      return { type: 'admin', admin: { name: 'admin' } };
    }
    var user = localFindByNameKey(normName(name));
    if (!user || user.password !== password) throw new Error('名称或密码不正确，再试一次吧。');
    return { type: 'traveler', user: localPublicUser(user) };
  }

  function localRegister(payload) {
    var db = readLocalDB();
    if (localFindByNameKey(normName(payload.name))) throw new Error('这个名称已经被登记过了，换一个吧。');
    if (db.users.some(function (user) { return String(user.room) === String(payload.room); })) {
      throw new Error('这间房已经住进了一位住客，请换一间。');
    }
    var user = {
      id: createLocalId(),
      name: payload.name,
      nameKey: normName(payload.name),
      password: payload.password,
      room: String(payload.room),
      floor: roomFloor(payload.room),
      role: payload.role,
      createdAt: new Date().toISOString()
    };
    db.users.push(user);
    saveLocalDB();
    return localPublicUser(user);
  }

  function localUpdateUserPassword(id, password) {
    var user = localFindById(id);
    if (!user) throw new Error('账户不存在。');
    user.password = password;
    saveLocalDB();
  }

  function localUpdateAdminPassword(password) {
    readLocalDB().adminPassword = password;
    saveLocalDB();
  }

  function readLocalSession() {
    try {
      var raw = sessionStorage.getItem(LOCAL_SESSION_KEY);
      if (!raw) return null;
      var session = JSON.parse(raw);
      if (!session || (session.type !== 'admin' && session.type !== 'traveler')) return null;
      return session;
    } catch (error) { return null; }
  }

  function writeLocalSession(session) {
    try {
      if (session) sessionStorage.setItem(LOCAL_SESSION_KEY, JSON.stringify(session));
      else sessionStorage.removeItem(LOCAL_SESSION_KEY);
    } catch (error) { /* ignore */ }
  }

  async function detectRemoteMode() {
    remoteMode = false;
    if (location.protocol === 'file:') return;
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, 1200);
    try {
      var response = await fetch(API_BASE + '/health', { signal: controller.signal, cache: 'no-store' });
      if (response.ok) {
        var data = await response.json();
        remoteMode = Boolean(data && data.ok === true);
      }
    } catch (error) {
      remoteMode = false;
    } finally {
      clearTimeout(timer);
    }
  }

  function updateModeBadge() {
    var badge = document.getElementById('syncBadge');
    if (!badge) return;
    if (!modeReady) {
      badge.className = 'sync-badge is-checking';
      badge.textContent = '检测中…';
      badge.title = '正在检测数据来源';
      return;
    }
    if (remoteMode) {
      badge.className = 'sync-badge is-remote';
      badge.textContent = '服务器同步';
      badge.title = '数据保存在后端 SQLite，支持多设备共享';
    } else {
      badge.className = 'sync-badge is-local';
      badge.textContent = '本机模式';
      badge.title = '数据保存在当前浏览器 localStorage';
    }
  }

  async function checkRoom(room) {
    if (remoteMode) return api('/rooms/' + encodeURIComponent(room));
    return localRoom(room);
  }

  async function api(path, options) {
    var opts = options || {};
    var headers = {};
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = 'Bearer ' + token;
    var response;
    try {
      response = await fetch(API_BASE + path, {
        method: opts.method || 'GET',
        headers: headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        credentials: 'same-origin'
      });
    } catch (error) {
      var networkError = new Error('无法连接后端服务，请确认 server.js 已启动。');
      networkError.status = 0;
      throw networkError;
    }
    var data = {};
    try { data = await response.json(); } catch (error) { data = {}; }
    if (!response.ok) {
      var apiError = new Error(data.error || '请求失败，请稍后再试。');
      apiError.status = response.status;
      throw apiError;
    }
    return data;
  }

  // ---------------------------------------------------------------- helpers
  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function normName(value) { return String(value || '').trim().toLowerCase(); }
  function trimName(value) { return String(value || '').trim(); }
  function roomFloor(room) { return Math.floor(parseInt(room, 10) / 100) || 0; }
  function validRoom(room) {
    var text = String(room == null ? '' : room).trim();
    if (!/^[1-3](0[1-9]|[1-9][0-9])$/.test(text)) return false;
    var number = parseInt(text, 10);
    return number >= 101 && number <= 399;
  }
  function roleOf(user) { return user && user.role ? ROLE_MAP[user.role] : null; }
  function formatDate(iso) {
    if (!iso) return '—';
    try {
      var date = new Date(iso);
      if (isNaN(date.getTime())) return '—';
      return date.getFullYear() + '年' + (date.getMonth() + 1) + '月' + date.getDate() + '日 ' +
        String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0');
    } catch (error) { return '—'; }
  }
  function icon(name) {
    var icons = {
      user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="8" r="3.4"/><path d="M5.5 20c.7-4 3.1-6 6.5-6s5.8 2 6.5 6"/></svg>',
      lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><rect x="5" y="10" width="14" height="10" rx="3"/><path d="M8 10V7.5a4 4 0 0 1 8 0V10"/><path d="M12 14v2"/></svg>',
      room: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M4 20V8l8-4 8 4v12"/><path d="M9 20v-5h6v5M8 10h.01M16 10h.01"/></svg>',
      badge: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="5" width="16" height="14" rx="3"/><circle cx="9" cy="11" r="2"/><path d="M6.2 17c.5-2 1.5-3 2.8-3s2.3 1 2.8 3M14 10h4M14 13h3"/></svg>',
      eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z"/><circle cx="12" cy="12" r="2.7"/></svg>',
      eyeOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M3 3l18 18M10.6 6.2A10.7 10.7 0 0 1 12 6c6 0 9.5 6 9.5 6a16 16 0 0 1-3.1 3.9M6.2 7.6C3.9 9.3 2.5 12 2.5 12s3.5 6 9.5 6c1.1 0 2.1-.2 3.1-.5"/><path d="M9.9 10.2a2.7 2.7 0 0 0 3.9 3.8"/></svg>',
      arrow: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h15M13 6l6 6-6 6"/></svg>',
      logout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M10 5H5v14h5M14 8l4 4-4 4M9 12h9"/></svg>',
      tree: '<svg viewBox="0 0 32 32" fill="none"><path d="M16 4c-5 0-9 3.6-9 8.2 0 2.1 1 3.8 2.6 5.1V27h12.8v-9.7c1.6-1.3 2.6-3 2.6-5.1C25 7.6 21 4 16 4Z" fill="#dcebd7" stroke="#2f5540" stroke-width="1.7" stroke-linejoin="round"/><path d="M12.2 27v-5.2c0-1.4 1.1-2.5 2.5-2.5h2.6c1.4 0 2.5 1.1 2.5 2.5V27M16 9v5M13.2 11.5h5.6" stroke="#2f5540" stroke-width="1.5" stroke-linecap="round"/></svg>',
      search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 4.5 4.5"/></svg>',
      close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>'
    };
    return icons[name] || '';
  }
  function toast(message, type) {
    toastEl.textContent = message;
    toastEl.className = 'toast is-show' + (type === 'error' ? ' is-error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.className = 'toast'; }, 2800);
  }
  function scrollTopSoon() {
    setTimeout(function () {
      try { window.scrollTo({ top: 0, behavior: 'smooth' }); }
      catch (error) { window.scrollTo(0, 0); }
    }, 30);
  }
  function authError(message) {
    var el = document.getElementById('authError');
    if (el) el.textContent = message || '';
  }
  function setError(el, message) { if (el) el.textContent = message || ''; }
  function setBusy(form, busy, label) {
    if (!form) return;
    var button = form.querySelector('button[type="submit"]');
    if (!button) return;
    if (busy) {
      if (!button.dataset.original) button.dataset.original = button.innerHTML;
      button.disabled = true;
      button.textContent = label || '请稍候…';
    } else {
      button.disabled = false;
      if (button.dataset.original) {
        button.innerHTML = button.dataset.original;
        delete button.dataset.original;
      }
    }
  }
  function updateModeTabs() {
    var loggedIn = !!currentUser || currentAdmin;
    modeTabs.style.display = loggedIn ? 'none' : '';
    modeTabs.querySelectorAll('[data-mode]').forEach(function (tab) {
      var active = tab.getAttribute('data-mode') === authMode;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', String(active));
    });
    document.body.classList.toggle('logged-in', loggedIn);
    document.body.classList.toggle('admin-mode', currentAdmin);
  }

  // ---------------------------------------------------------------- auth screens
  function renderAuth() {
    var html = authMode === 'admin' ? adminAuthHTML() : travelerAuthHTML();
    viewRoot.innerHTML = html;
    updateModeTabs();
    updateModeBadge();
    var roomInput = document.getElementById('regRoom');
    if (roomInput) updateRoomStatus(roomInput.value);
    if (document.getElementById('regRole')) updateRoleHint();
  }

  function travelerAuthHTML() {
    var isLogin = travelerMode === 'login';
    return '<div class="auth-view">' +
      '<div class="auth-head">' +
        '<span class="eyebrow">TRAVELER CHECK-IN</span>' +
        '<h1>' + (isLogin ? '欢迎回到树洞' : '给自己一间树屋') + '</h1>' +
        '<p>' + (isLogin ? '刷一下房卡，回到你在世界树上的小房间。' : '留下名字、房号、职位和密码，就能领取一张树洞房卡。') + '</p>' +
      '</div>' +
      '<div class="segmented" role="tablist" aria-label="旅客登录或注册">' +
        '<button type="button" class="segment-btn ' + (isLogin ? 'is-active' : '') + '" data-traveler-mode="login" role="tab" aria-selected="' + isLogin + '">登 录</button>' +
        '<button type="button" class="segment-btn ' + (!isLogin ? 'is-active' : '') + '" data-traveler-mode="register" role="tab" aria-selected="' + !isLogin + '">注册入住</button>' +
      '</div>' +
      (isLogin ? loginFormHTML() : registerFormHTML()) +
      '<div class="auth-bottom-note">树洞旅馆 · 世界树1号 · 单人单间</div>' +
      '</div>';
  }

  function loginFormHTML() {
    return '<form class="form" id="loginForm" novalidate>' +
      '<div class="field"><label for="loginName">旅客名称</label><div class="input-wrap"><span class="field-icon">' + icon('user') + '</span><input id="loginName" name="name" autocomplete="username" placeholder="请输入注册时的名称" maxlength="20"></div></div>' +
      '<div class="field"><label for="loginPassword">密码</label><div class="input-wrap"><span class="field-icon">' + icon('lock') + '</span><input id="loginPassword" name="password" type="password" autocomplete="current-password" placeholder="至少六位" maxlength="64"><button type="button" class="pwd-toggle" data-toggle-password="loginPassword" aria-label="显示密码">' + icon('eye') + '</button></div></div>' +
      '<div class="form-error" id="authError" role="alert"></div>' +
      '<button type="submit" class="primary-btn">刷房卡 · 登录 ' + icon('arrow') + '</button>' +
      '<p class="auth-foot">还没有房间？<button type="button" data-traveler-mode="register">办理入住</button></p>' +
      '</form>';
  }

  function roleOptionsHTML() {
    var guest = ROLE_DEFS.filter(function (role) { return role.key === 'guest'; });
    var staff = ROLE_DEFS.filter(function (role) { return role.key !== 'guest'; });
    function opts(list) {
      return list.map(function (role) {
        return '<option value="' + role.key + '">' + role.emoji + ' ' + role.label + '</option>';
      }).join('');
    }
    return '<option value="">请选择职位身份</option>' +
      '<optgroup label="旅客">' + opts(guest) + '</optgroup>' +
      '<optgroup label="旅馆员工">' + opts(staff) + '</optgroup>';
  }

  function registerFormHTML() {
    return '<form class="form" id="registerForm" novalidate>' +
      '<div class="quick-hints"><span>名称唯一</span><span>密码 ≥ 6 位</span><span>房号 101–399</span><span>单人单间</span><span>职位固定</span></div>' +
      '<div class="field"><label for="regName">名称 <span>登录时使用</span></label><div class="input-wrap"><span class="field-icon">' + icon('user') + '</span><input id="regName" name="name" autocomplete="username" placeholder="给自己取个名字" maxlength="20"></div></div>' +
      '<div class="field"><label for="regRoom">房间号 <span>自选一间空房</span></label><div class="input-wrap"><span class="field-icon">' + icon('room') + '</span><input id="regRoom" name="room" inputmode="numeric" autocomplete="off" placeholder="例如 103" maxlength="3"></div><div class="room-status" id="roomStatus">楼层为第一位：1–3 层，101–399</div></div>' +
      '<div class="field"><label for="regRole">职位身份 <span>注册后不可更改</span></label><div class="select-wrap"><span class="field-icon">' + icon('badge') + '</span><select id="regRole" name="role" aria-describedby="regRoleHint">' + roleOptionsHTML() + '</select><span class="select-arrow">▾</span></div><div class="role-select-hint" id="regRoleHint">选择后，工牌上会显示你的职位</div></div>' +
      '<div class="field"><label for="regPassword">密码 <span>至少六位</span></label><div class="input-wrap"><span class="field-icon">' + icon('lock') + '</span><input id="regPassword" name="password" type="password" autocomplete="new-password" placeholder="至少六位，不设其他要求" maxlength="64"><button type="button" class="pwd-toggle" data-toggle-password="regPassword" aria-label="显示密码">' + icon('eye') + '</button></div></div>' +
      '<div class="form-error" id="authError" role="alert"></div>' +
      '<button type="submit" class="primary-btn">办理入住 · 领取房卡 ' + icon('arrow') + '</button>' +
      '<p class="auth-foot">已经有房卡？<button type="button" data-traveler-mode="login">去登录</button></p>' +
      '<div class="hint-card"><h4>入住小提示</h4><ul class="hint-list">' +
        '<li>名称 1–20 个字符，作为登录账号不能重复；注册后不可改名。</li>' +
        '<li>密码至少 6 位，不要求大小写、数字或符号。</li>' +
        '<li>房号第一位是楼层，仅有 1–3 层：101–199 / 201–299 / 301–399。</li>' +
        '<li>每层 99 间，单人单间；一间房只能登记一位住客。</li>' +
        '<li>注册时选择一个职位，工牌会显示该职位；一位住客只能有一个职位，注册后不可更改。</li>' +
        '<li>可选职位：旅客、保洁、服务员、前台、维修、行政、财务、安保、餐饮、管家、园丁、活动策划、副店长；店长不在自助登记范围内。</li>' +
      '</ul></div>' +
      '</form>';
  }

  function adminAuthHTML() {
    return '<div class="auth-view">' +
      '<div class="auth-head">' +
        '<span class="eyebrow">ADMIN DESK</span>' +
        '<h1>管理员通道</h1>' +
        '<p>查看树洞旅馆的入住情况，管理所有账户的密码。</p>' +
      '</div>' +
      '<form class="form" id="adminForm" novalidate>' +
        '<div class="field"><label for="adminAccount">管理员账号</label><div class="input-wrap"><span class="field-icon">' + icon('tree') + '</span><input id="adminAccount" name="account" value="admin" readonly autocomplete="username"></div></div>' +
        '<div class="field"><label for="adminPassword">密码</label><div class="input-wrap"><span class="field-icon">' + icon('lock') + '</span><input id="adminPassword" name="password" type="password" autocomplete="current-password" placeholder="请输入管理员密码" maxlength="64"><button type="button" class="pwd-toggle" data-toggle-password="adminPassword" aria-label="显示密码">' + icon('eye') + '</button></div></div>' +
        '<div class="form-error" id="authError" role="alert"></div>' +
        '<button type="submit" class="primary-btn">进入管理员后台 ' + icon('arrow') + '</button>' +
      '</form>' +
      '<div class="auth-bottom-note">树洞旅馆 · 世界树1号 · 管理员通道</div>' +
      '</div>';
  }

  // ---------------------------------------------------------------- registration helpers
  function updateRoomStatus(value) {
    var el = document.getElementById('roomStatus');
    if (!el) return;
    var room = String(value == null ? '' : value).trim();
    if (!room) {
      el.textContent = '楼层为第一位：1–3 层，101–399';
      el.className = 'room-status';
      return;
    }
    if (!validRoom(room)) {
      el.textContent = '房号应为 101–399，且后两位为 01–99';
      el.className = 'room-status is-bad';
      return;
    }
    var floor = roomFloor(room);
    el.textContent = room + ' · ' + floor + ' 层 · 检查空房…';
    el.className = 'room-status';
    clearTimeout(roomCheckTimer);
    var seq = ++roomCheckSeq;
    roomCheckTimer = setTimeout(function () {
      checkRoom(room).then(function (data) {
        if (seq !== roomCheckSeq) return;
        if (data.occupied) {
          el.textContent = room + ' 已有住客，请换一间空房';
          el.className = 'room-status is-bad';
        } else {
          el.textContent = room + ' · ' + data.floor + ' 层 · 空房可登记';
          el.className = 'room-status is-ok';
        }
      }).catch(function (error) {
        if (seq !== roomCheckSeq) return;
        if (error.status === 400) {
          el.textContent = error.message;
          el.className = 'room-status is-bad';
        } else {
          el.textContent = room + ' · ' + floor + ' 层 · 提交时确认空房';
          el.className = 'room-status';
        }
      });
    }, 260);
  }

  function updateRoleHint() {
    var select = document.getElementById('regRole');
    var hint = document.getElementById('regRoleHint');
    if (!select || !hint) return;
    var role = ROLE_MAP[select.value];
    if (role) {
      hint.textContent = role.emoji + ' ' + role.label + ' · ' + role.desc + ' · 注册后不可更改';
      hint.className = 'role-select-hint is-set';
    } else {
      hint.textContent = '选择后，工牌上会显示你的职位';
      hint.className = 'role-select-hint';
    }
  }

  // ---------------------------------------------------------------- traveler flow
  async function handleLogin(form) {
    var name = trimName(form.querySelector('#loginName').value);
    var password = form.querySelector('#loginPassword').value;
    if (!name || !password) return authError('请填写名称和密码。');
    authError('');
    setBusy(form, true, '登录中…');
    try {
      if (remoteMode) {
        var data = await api('/auth/login', { method: 'POST', body: { mode: 'traveler', name: name, password: password } });
        setToken(data.token);
        currentUser = data.user;
      } else {
        var localUser = localLogin('traveler', name, password).user;
        writeLocalSession({ type: 'traveler', nameKey: localUser.nameKey });
        currentUser = localUser;
      }
      currentAdmin = false;
      authMode = 'traveler';
      renderTraveler(currentUser);
      scrollTopSoon();
      toast('欢迎回到树洞，' + currentUser.name + '。');
    } catch (error) {
      authError(error.message);
    } finally {
      if (form.isConnected) setBusy(form, false);
    }
  }

  async function handleRegister(form) {
    var name = trimName(form.querySelector('#regName').value);
    var room = String(form.querySelector('#regRoom').value || '').trim();
    var roleKey = form.querySelector('#regRole').value;
    var password = form.querySelector('#regPassword').value;
    if (!name) return authError('请先留下你的名称。');
    if (name.length > 20) return authError('名称请控制在 20 个字符以内。');
    if (normName(name) === 'admin') return authError('「admin」是管理员保留名，请换一个名称。');
    if (!validRoom(room)) return authError('房号不正确：只有 1–3 层，格式为 101–399。');
    if (!ROLE_MAP[roleKey]) return authError('请选择一个职位身份，工牌上会显示它。');
    if (!password || password.length < 6) return authError('密码至少需要 6 位。');
    authError('');
    setBusy(form, true, '办理入住中…');
    try {
      var data;
      if (remoteMode) {
        data = await api('/auth/register', {
          method: 'POST',
          body: { name: name, room: room, role: roleKey, password: password }
        });
        setToken(data.token);
        currentUser = data.user;
      } else {
        currentUser = localRegister({ name: name, room: room, role: roleKey, password: password });
        writeLocalSession({ type: 'traveler', nameKey: currentUser.nameKey });
      }
      currentAdmin = false;
      authMode = 'traveler';
      renderTraveler(currentUser);
      scrollTopSoon();
      toast('入住成功，工牌已生成。');
    } catch (error) {
      authError(error.message);
      if (error.status === 409 && /房/.test(error.message)) updateRoomStatus(room);
    } finally {
      if (form.isConnected) setBusy(form, false);
    }
  }

  async function handleAdminLogin(form) {
    var password = form.querySelector('#adminPassword').value;
    if (!password) return authError('请输入管理员密码。');
    authError('');
    setBusy(form, true, '验证中…');
    try {
      if (remoteMode) {
        var data = await api('/auth/login', { method: 'POST', body: { mode: 'admin', name: 'admin', password: password } });
        setToken(data.token);
      } else {
        localLogin('admin', 'admin', password);
        writeLocalSession({ type: 'admin' });
      }
      currentAdmin = true;
      currentUser = null;
      authMode = 'admin';
      var loaded = await loadAdmin();
      if (loaded) {
        scrollTopSoon();
        toast('管理员已进入后台。');
      }
    } catch (error) {
      authError(error.message);
    } finally {
      if (form.isConnected) setBusy(form, false);
    }
  }

  function logout() {
    clearToken();
    writeLocalSession(null);
    currentUser = null;
    currentAdmin = false;
    adminUsers = [];
    adminCheckouts = [];
    adminPasswordIsDefault = false;
    authMode = 'traveler';
    travelerMode = 'login';
    adminTab = 'overview';
    closeModal();
    renderAuth();
    scrollTopSoon();
    toast('已退出登录，树洞的门还为你留着。');
  }

  // ---------------------------------------------------------------- traveler dashboard
  function renderTraveler(user) {
    var role = roleOf(user);
    currentUser = user;
    currentAdmin = false;
    updateModeTabs();
    updateModeBadge();
    var passLabel = role && role.key !== 'guest' ? 'STAFF PASS' : 'TRAVELER PASS';
    var roleBlock = '';
    if (!role) {
      roleBlock = remoteMode
        ? '<div class="hint-card" style="margin-top:0">职位信息缺失，请联系管理员处理。</div>'
        : rolePickerHTML(user);
    }
    var info = '<div class="dash-view">' +
      '<div class="dash-head"><div>' +
        '<span class="eyebrow">' + passLabel + '</span>' +
        '<h1>' + esc(user.name) + '，欢迎回来</h1>' +
        '<p>房间已经为你留好。今天也要在世界树上做个好梦。</p>' +
      '</div><button type="button" class="logout-btn" data-logout>' + icon('logout') + '退出登录</button></div>' +
      '<div class="pass-grid">' +
        (role ? idBadgeHTML(user, role) : pendingBadgeHTML(user)) +
        roomCardHTML(user, role) +
      '</div>' +
      roleBlock +
      '<div class="info-card"><div class="section-title"><h3>入住信息</h3><span>CHECK-IN DETAILS</span></div><div class="info-grid">' +
        '<div class="info-item"><span>名称 / NAME</span><b>' + esc(user.name) + '</b></div>' +
        '<div class="info-item"><span>房间号 / ROOM</span><b>' + esc(user.room) + '</b></div>' +
        '<div class="info-item"><span>楼层 / FLOOR</span><b>' + user.floor + ' 层</b></div>' +
        '<div class="info-item"><span>身份 / ROLE</span><b>' + (role ? role.label : '待登记') + '</b></div>' +
        '<div class="info-item"><span>入住类型 / TYPE</span><b>单人单间</b></div>' +
        '<div class="info-item"><span>登记时间 / SINCE</span><b>' + esc(formatDate(user.createdAt)) + '</b></div>' +
        '<div class="info-item"><span>旅馆 / HOTEL</span><b>' + HOTEL.name + '</b></div>' +
        '<div class="info-item"><span>地址 / ADDRESS</span><b>' + HOTEL.address + '</b></div>' +
      '</div></div>' +
      '<div class="panel-foot-note">树洞旅馆 · 世界树1号 · 单人单间 · ' + (remoteMode ? '服务器数据' : '本机数据') + '</div>' +
      '</div>';
    viewRoot.innerHTML = info;
    if (!role && !remoteMode) bindLocalRoleSelection(user);
  }

  function avatarFrameHTML(content) {
    return '<div class="avatar-frame"><div class="badge-photo">' + content + '</div>' +
      '<img class="avatar-frame-img" src="./assets/avatar-frame.webp" alt="" aria-hidden="true" draggable="false"></div>';
  }

  function idBadgeHTML(user, role) {
    return '<article class="id-badge role-tone-' + role.tone + '">' +
      '<div class="lanyard-slot"></div>' +
      '<div class="badge-head"><span class="mini-tree">' + icon('tree') + '</span><b>树洞旅馆</b><span>IDENTITY PASS</span></div>' +
      '<div class="badge-body">' + avatarFrameHTML(role.emoji) + '<div class="badge-person"><small>NAME / 姓名</small><h3>' + esc(user.name) + '</h3><span class="role-pill">' + role.emoji + ' ' + role.label + '</span></div></div>' +
      '<div class="badge-meta"><span>NO. TH-' + esc(user.room) + '</span><span>世界树1号</span></div>' +
      '<div class="barcode" aria-hidden="true"></div>' +
      '</article>';
  }

  function pendingBadgeHTML(user) {
    return '<article class="id-badge badge-pending">' +
      '<div class="lanyard-slot"></div>' +
      '<div class="badge-head"><span class="mini-tree">' + icon('tree') + '</span><b>树洞旅馆</b><span>IDENTITY PASS</span></div>' +
      '<div class="badge-body">' + avatarFrameHTML('?') + '<div class="badge-person"><small>NAME / 姓名</small><h3>' + esc(user.name) + '</h3><span class="role-pill">身份待登记</span></div></div>' +
      '<div class="badge-meta"><span>NO. TH-' + esc(user.room) + '</span><span>世界树1号</span></div>' +
      '<div class="barcode" aria-hidden="true"></div>' +
      '</article>';
  }

  function roomCardHTML(user, role) {
    return '<article class="room-card">' +
      '<div class="room-card-top"><b>树洞旅馆</b><span class="card-chip"></span></div>' +
      '<div class="room-main"><small>ROOM</small><div class="room-number">' + esc(user.room) + '</div><p>' + user.floor + 'F · 单人单间 · ' + (role && role.key !== 'guest' ? '员工房卡' : '旅客房卡') + '</p></div>' +
      '<div class="room-bottom"><b>' + esc(user.name) + '</b><span>KEY CARD</span></div>' +
      '</article>';
  }

  function rolePickerHTML() {
    var cards = ROLE_DEFS.map(function (role) {
      return '<button type="button" class="role-option role-tone-' + role.tone + '" data-role="' + role.key + '">' +
        '<span class="role-emoji">' + role.emoji + '</span>' +
        '<span class="role-text"><b>' + role.label + '</b><small>' + role.desc + '</small></span>' +
        '<span class="role-check">✓</span></button>';
    }).join('');
    return '<section class="role-section"><div class="role-intro"><div><h3>补登记你的身份</h3><p>检测到旧版本地账户还没有职位。每个名称只能登记一次，确认后不可更改。</p></div><span class="role-pill" style="background:#eef4e8;color:#4f7049">仅一次</span></div>' +
      '<div class="role-grid" id="roleGrid">' + cards + '</div>' +
      '<div class="role-actions"><button type="button" class="primary-btn" id="confirmRole" disabled>确认身份</button><span class="role-msg" id="roleMsg">选一个最像你的身份</span></div>' +
      '</section>';
  }

  function bindLocalRoleSelection(user) {
    selectedRole = null;
    var grid = document.getElementById('roleGrid');
    var button = document.getElementById('confirmRole');
    var message = document.getElementById('roleMsg');
    if (!grid || !button) return;
    grid.addEventListener('click', function (event) {
      var option = event.target.closest('[data-role]');
      if (!option) return;
      selectedRole = option.getAttribute('data-role');
      grid.querySelectorAll('[data-role]').forEach(function (item) { item.classList.toggle('is-selected', item === option); });
      var role = ROLE_MAP[selectedRole];
      button.disabled = false;
      if (message) message.innerHTML = '已选择 <b>' + role.label + '</b>，确认后不可更改';
    });
    button.addEventListener('click', function () {
      if (!selectedRole) return;
      var record = localFindById(user.id);
      if (!record) { toast('本地账户不存在。', 'error'); return; }
      if (record.role) { toast('身份已经登记过了。', 'error'); return; }
      record.role = selectedRole;
      saveLocalDB();
      currentUser = localPublicUser(record);
      selectedRole = null;
      renderTraveler(currentUser);
      scrollTopSoon();
      toast('身份登记完成，工牌已生成。');
    });
  }

  // ---------------------------------------------------------------- admin dashboard
  async function loadAdmin() {
    try {
      var data = remoteMode ? await api('/admin/overview') : localOverview();
      adminUsers = Array.isArray(data.users) ? data.users : [];
      adminCheckouts = Array.isArray(data.checkouts) ? data.checkouts : [];
      adminPasswordIsDefault = Boolean(data.adminPasswordIsDefault);
      currentAdmin = true;
      currentUser = null;
      renderAdmin();
      return true;
    } catch (error) {
      if (error.status === 401 || error.status === 403) {
        clearToken();
        writeLocalSession(null);
        currentAdmin = false;
        currentUser = null;
        renderAuth();
      }
      toast(error.message, 'error');
      return false;
    }
  }

  function renderAdmin() {
    updateModeTabs();
    updateModeBadge();
    if (adminTab !== 'overview' && adminTab !== 'accounts' && adminTab !== 'history') adminTab = 'overview';
    var users = adminUsers.slice().sort(function (a, b) { return parseInt(a.room, 10) - parseInt(b.room, 10); });
    var employees = users.filter(function (user) { return user.role && user.role !== 'guest'; }).length;
    var guests = users.filter(function (user) { return user.role === 'guest'; }).length;
    var available = Math.max(0, HOTEL.totalRooms - users.length);
    var floorsHtml = '';
    if (!users.length) {
      floorsHtml = '<div class="empty-state"><span class="empty-emoji">🌱</span>树洞还空着，等待第一位住客办理入住。</div>';
    } else {
      for (var floor = 1; floor <= HOTEL.floors; floor++) {
        var floorUsers = users.filter(function (user) { return user.floor === floor; });
        floorsHtml += '<div class="floor-group"><div class="floor-head"><span class="floor-pill">' + floor + 'F</span><b>' + (floor * 100 + 1) + ' – ' + (floor * 100 + 99) + '</b><span>' + floorUsers.length + ' 间入住</span></div>';
        if (!floorUsers.length) {
          floorsHtml += '<div class="empty-state" style="padding:12px"><span class="empty-emoji">🌙</span>这一层还很安静，暂时没有住客。</div>';
        } else {
          floorsHtml += floorUsers.map(function (user) {
            var role = roleOf(user);
            return '<div class="occupant-row">' +
              '<span class="room-badge">' + esc(user.room) + '</span>' +
              '<div class="occupant-main"><b>' + esc(user.name) + '</b><span>' + esc(formatDate(user.createdAt)) + '</span></div>' +
              '<span class="occupant-role">' + (role ? role.label : '待登记') + '</span>' +
              '<span class="row-actions">' +
                '<button type="button" class="small-btn" data-change-password data-target="user" data-key="' + esc(user.id) + '">改密</button>' +
                '<button type="button" class="small-btn is-checkout" data-checkout data-id="' + esc(user.id) + '">退房</button>' +
              '</span>' +
              '</div>';
          }).join('');
        }
        floorsHtml += '</div>';
      }
    }

    var accountRows = users.map(function (user) {
      var role = roleOf(user);
      var roleLabel = role ? role.label : '待登记';
      return '<div class="account-row" data-name="' + esc(user.nameKey) + '" data-room="' + esc(user.room) + '" data-role="' + esc(user.role || 'none') + '">' +
        '<span class="room-badge">' + esc(user.room) + '</span>' +
        '<div class="account-main"><b>' + esc(user.name) + '</b><span>' + user.floor + ' 层 · ' + roleLabel + ' · ' + esc(formatDate(user.createdAt)) + '</span></div>' +
        '<span class="account-role">' + roleLabel + '</span>' +
        '<button type="button" class="small-btn" data-change-password data-target="user" data-key="' + esc(user.id) + '">改密</button>' +
        '</div>';
    }).join('');

    var overviewHtml = '<section class="room-section"><div class="section-title"><h3>已入住房间</h3><span>OCCUPIED ROOMS · ' + users.length + '</span></div>' + floorsHtml + '</section>';
    var accountsHtml;
    if (!users.length) {
      accountsHtml = '<section class="room-section"><div class="section-title"><h3>账户管理</h3><span>ACCOUNTS · 0</span></div><div class="empty-state"><span class="empty-emoji">🪪</span>还没有账户，先去注册第一位住客吧。</div></section>';
    } else {
      var roleFilterOptions = '<option value="all">全部职位</option>' +
        ROLE_DEFS.map(function (role) { return '<option value="' + role.key + '">' + role.emoji + ' ' + role.label + '</option>'; }).join('') +
        '<option value="none">待登记</option>';
      accountsHtml = '<section class="room-section"><div class="section-title"><h3>账户管理</h3><span>ACCOUNTS · ' + users.length + '</span></div>' +
        '<div class="admin-tools"><label class="search-box">' + icon('search') + '<input id="adminSearch" type="search" placeholder="搜索姓名或房号" autocomplete="off"></label>' +
        '<select id="adminRoleFilter" class="admin-select" aria-label="按职位筛选">' + roleFilterOptions + '</select></div>' +
        '<div class="account-summary" id="accountSummary">共 ' + users.length + ' 位住客</div>' +
        '<div class="account-list" id="adminAccountList">' + accountRows + '</div>' +
        '<div class="account-empty" id="accountEmpty">没有找到匹配的住客，换个关键词试试。</div>' +
        '</section>';
    }

    var checkoutRows = adminCheckouts.map(function (item) {
      var role = ROLE_MAP[item.role];
      return '<div class="account-row history-row">' +
        '<span class="room-badge">' + esc(item.room) + '</span>' +
        '<div class="account-main"><b>' + esc(item.name) + '</b><span>' + (role ? role.label : '—') + ' · 入住 ' + esc(formatDate(item.checkInAt)) + ' · 退房 ' + esc(formatDate(item.checkedOutAt)) + '</span></div>' +
        '<span class="account-role">已退房</span>' +
        '</div>';
    }).join('');
    var historyHtml = '<section class="room-section"><div class="section-title"><h3>退房记录</h3><span>CHECK-OUTS · ' + adminCheckouts.length + '</span></div>' +
      (adminCheckouts.length
        ? '<div class="account-list">' + checkoutRows + '</div>'
        : '<div class="empty-state"><span class="empty-emoji">🧳</span>还没有退房记录。办理退房后会保留入住与退房时间。</div>') +
      '</section>';

    viewRoot.innerHTML = '<div class="dash-view">' +
      '<div class="dash-head"><div><span class="eyebrow">ADMIN CONSOLE</span><h1>管理员后台</h1><p>' + HOTEL.name + ' · ' + HOTEL.address + ' · 共 ' + HOTEL.floors + ' 层 ' + HOTEL.totalRooms + ' 间房</p></div><button type="button" class="logout-btn" data-logout>' + icon('logout') + '退出</button></div>' +
      (adminPasswordIsDefault ? '<div class="admin-banner">🔔 <span>管理员仍在使用<b>初始密码</b>，建议尽快修改。</span></div>' : '') +
      '<div class="stats-grid">' +
        '<div class="stat-card"><span class="stat-icon">🏡</span><b>' + users.length + '</b><span>在住人数</span></div>' +
        '<div class="stat-card"><span class="stat-icon">🛏️</span><b>' + available + '</b><span>空房</span></div>' +
        '<div class="stat-card"><span class="stat-icon">🧑‍🍳</span><b>' + employees + '</b><span>员工住客</span></div>' +
        '<div class="stat-card"><span class="stat-icon">🧳</span><b>' + guests + '</b><span>旅客住客</span></div>' +
      '</div>' +
      '<div class="admin-account"><div><h3>管理员账户 · admin</h3><p>所有账户密码均可在这里修改；修改后立即生效。</p></div><button type="button" class="small-btn" data-change-password data-target="admin">修改密码</button></div>' +
      '<div class="admin-tabs" role="tablist" aria-label="后台栏目">' +
        '<button type="button" class="admin-tab ' + (adminTab === 'overview' ? 'is-active' : '') + '" data-admin-tab="overview" role="tab" aria-selected="' + (adminTab === 'overview') + '">入住总览<span class="admin-tab-count">' + users.length + '</span></button>' +
        '<button type="button" class="admin-tab ' + (adminTab === 'accounts' ? 'is-active' : '') + '" data-admin-tab="accounts" role="tab" aria-selected="' + (adminTab === 'accounts') + '">账户管理<span class="admin-tab-count">' + users.length + '</span></button>' +
        '<button type="button" class="admin-tab ' + (adminTab === 'history' ? 'is-active' : '') + '" data-admin-tab="history" role="tab" aria-selected="' + (adminTab === 'history') + '">退房记录<span class="admin-tab-count">' + adminCheckouts.length + '</span></button>' +
      '</div>' +
      (adminTab === 'overview' ? overviewHtml : adminTab === 'accounts' ? accountsHtml : historyHtml) +
      '<div class="panel-foot-note">' + (remoteMode ? '账户与密码保存在服务器数据库；' : '账户与密码保存在当前浏览器；') + '仅管理员可提交修改。</div>' +
      '</div>';
  }

  function filterAdminAccounts() {
    var input = document.getElementById('adminSearch');
    var roleSelect = document.getElementById('adminRoleFilter');
    var rows = document.querySelectorAll('#adminAccountList .account-row');
    if (!rows.length) return;
    var query = trimName(input ? input.value : '').toLowerCase();
    var role = roleSelect ? roleSelect.value : 'all';
    var visible = 0;
    Array.prototype.forEach.call(rows, function (row) {
      var name = (row.getAttribute('data-name') || '').toLowerCase();
      var room = row.getAttribute('data-room') || '';
      var rowRole = row.getAttribute('data-role') || 'none';
      var matchText = !query || name.indexOf(query) >= 0 || room.indexOf(query) >= 0;
      var matchRole = role === 'all' || rowRole === role;
      var show = matchText && matchRole;
      row.hidden = !show;
      if (show) visible++;
    });
    var summary = document.getElementById('accountSummary');
    if (summary) summary.textContent = '显示 ' + visible + ' / 共 ' + rows.length + ' 位住客';
    var empty = document.getElementById('accountEmpty');
    if (empty) empty.classList.toggle('is-show', visible === 0);
  }

  // ---------------------------------------------------------------- password modal
  function openPasswordModal(targetId, isAdmin) {
    var user = isAdmin ? null : adminUsers.find(function (item) { return item.id === targetId; });
    if (!isAdmin && !user) { toast('账户不存在。', 'error'); return; }
    pendingPasswordTarget = isAdmin ? { admin: true } : { admin: false, id: targetId };
    var title = isAdmin ? '修改管理员密码' : '修改「' + esc(user.name) + '」的密码';
    var sub = isAdmin ? '修改后请使用新密码进入管理员后台。' : '该账户下次登录需使用新密码。';
    modalRoot.innerHTML = '<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="modalTitle">' +
      '<button type="button" class="modal-close" data-close-modal aria-label="关闭">×</button>' +
      '<h2 id="modalTitle">' + title + '</h2><p>' + sub + '</p>' +
      '<form class="form" id="passwordForm" novalidate>' +
        '<div class="field"><label for="newPassword">新密码 <span>至少六位</span></label><div class="input-wrap"><span class="field-icon">' + icon('lock') + '</span><input id="newPassword" name="newPassword" type="password" autocomplete="new-password" placeholder="至少六位" maxlength="64"><button type="button" class="pwd-toggle" data-toggle-password="newPassword" aria-label="显示密码">' + icon('eye') + '</button></div></div>' +
        '<div class="field"><label for="confirmPassword">确认新密码</label><div class="input-wrap"><span class="field-icon">' + icon('lock') + '</span><input id="confirmPassword" name="confirmPassword" type="password" autocomplete="new-password" placeholder="再输入一次" maxlength="64"><button type="button" class="pwd-toggle" data-toggle-password="confirmPassword" aria-label="显示密码">' + icon('eye') + '</button></div></div>' +
        '<div class="form-error" id="modalError" role="alert"></div>' +
        '<div class="modal-actions"><button type="button" class="ghost-btn" data-close-modal>取消</button><button type="submit" class="primary-btn">保存新密码</button></div>' +
      '</form></div>';
    modalRoot.classList.add('is-open');
    document.body.style.overflow = 'hidden';
    setTimeout(function () {
      var input = document.getElementById('newPassword');
      if (input) input.focus();
    }, 80);
  }

  function closeModal() {
    modalRoot.classList.remove('is-open');
    modalRoot.innerHTML = '';
    document.body.style.overflow = '';
    pendingPasswordTarget = null;
    pendingCheckoutTarget = null;
  }

  function openCheckoutModal(userId) {
    var user = adminUsers.find(function (item) { return item.id === userId; });
    if (!user) { toast('住客不存在或已经退房。', 'error'); return; }
    var role = roleOf(user);
    pendingCheckoutTarget = { id: userId };
    modalRoot.innerHTML = '<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="modalTitle">' +
      '<button type="button" class="modal-close" data-close-modal aria-label="关闭">×</button>' +
      '<h2 id="modalTitle">办理退房</h2>' +
      '<p>确认让这位住客退房吗？退房后房间会重新变为空房。</p>' +
      '<div class="checkout-summary"><span class="checkout-room">' + esc(user.room) + '</span><b>' + esc(user.name) + '</b> · ' + (role ? role.emoji + ' ' + role.label : '待登记') + '<br>入住时间：' + esc(formatDate(user.createdAt)) + '<br>房间释放、账户停用，退房记录会保留。</div>' +
      '<form class="form" id="checkoutForm" novalidate>' +
        '<div class="form-error" id="checkoutError" role="alert"></div>' +
        '<div class="modal-actions"><button type="button" class="ghost-btn" data-close-modal>取消</button><button type="submit" class="primary-btn is-danger">确认退房</button></div>' +
      '</form></div>';
    modalRoot.classList.add('is-open');
    document.body.style.overflow = 'hidden';
  }

  async function handleCheckout(form) {
    if (!pendingCheckoutTarget) return;
    var errorEl = document.getElementById('checkoutError');
    setError(errorEl, '');
    setBusy(form, true, '办理中…');
    try {
      if (remoteMode) {
        await api('/admin/users/' + encodeURIComponent(pendingCheckoutTarget.id) + '/checkout', { method: 'POST' });
      } else {
        localCheckoutUser(pendingCheckoutTarget.id);
      }
      closeModal();
      await loadAdmin();
      toast('已办理退房，房间已释放，记录已保存。');
    } catch (error) {
      setError(errorEl, error.message);
      if (form.isConnected) setBusy(form, false);
    }
  }

  async function handlePasswordSave(form) {
    var password = form.querySelector('#newPassword').value;
    var confirm = form.querySelector('#confirmPassword').value;
    var errorEl = document.getElementById('modalError');
    if (!password || password.length < 6) { setError(errorEl, '密码至少需要 6 位。'); return; }
    if (password !== confirm) { setError(errorEl, '两次输入的密码不一致。'); return; }
    if (!pendingPasswordTarget) return;
    setError(errorEl, '');
    setBusy(form, true, '保存中…');
    try {
      if (pendingPasswordTarget.admin) {
        if (remoteMode) {
          await api('/admin/password', { method: 'PATCH', body: { newPassword: password } });
        } else {
          localUpdateAdminPassword(password);
        }
        closeModal();
        await loadAdmin();
        toast('管理员密码已更新。');
      } else {
        if (remoteMode) {
          await api('/admin/users/' + encodeURIComponent(pendingPasswordTarget.id) + '/password', {
            method: 'PATCH',
            body: { newPassword: password }
          });
        } else {
          localUpdateUserPassword(pendingPasswordTarget.id, password);
        }
        closeModal();
        await loadAdmin();
        toast('账户密码已更新。');
      }
    } catch (error) {
      setError(errorEl, error.message);
      if (form.isConnected) setBusy(form, false);
    }
  }

  // ---------------------------------------------------------------- events
  document.getElementById('modeTabs').addEventListener('click', function (event) {
    var tab = event.target.closest('[data-mode]');
    if (!tab || currentUser || currentAdmin) return;
    authMode = tab.getAttribute('data-mode');
    travelerMode = 'login';
    renderAuth();
  });

  viewRoot.addEventListener('click', function (event) {
    var modeBtn = event.target.closest('[data-traveler-mode]');
    if (modeBtn) {
      travelerMode = modeBtn.getAttribute('data-traveler-mode');
      renderAuth();
      return;
    }
    var adminTabBtn = event.target.closest('[data-admin-tab]');
    if (adminTabBtn) {
      adminTab = adminTabBtn.getAttribute('data-admin-tab');
      renderAdmin();
      return;
    }
    var toggle = event.target.closest('[data-toggle-password]');
    if (toggle) {
      var input = document.getElementById(toggle.getAttribute('data-toggle-password'));
      if (input) {
        var showing = input.type === 'text';
        input.type = showing ? 'password' : 'text';
        toggle.innerHTML = icon(showing ? 'eye' : 'eyeOff');
        toggle.setAttribute('aria-label', showing ? '显示密码' : '隐藏密码');
      }
      return;
    }
    if (event.target.closest('[data-logout]')) { logout(); return; }
    var checkoutBtn = event.target.closest('[data-checkout]');
    if (checkoutBtn) {
      openCheckoutModal(checkoutBtn.getAttribute('data-id'));
      return;
    }
    var pwdBtn = event.target.closest('[data-change-password]');
    if (pwdBtn) {
      var targetType = pwdBtn.getAttribute('data-target');
      openPasswordModal(pwdBtn.getAttribute('data-key'), targetType === 'admin');
      return;
    }
    if (event.target.closest('[data-close-modal]')) { closeModal(); return; }
  });

  viewRoot.addEventListener('submit', function (event) {
    event.preventDefault();
    var form = event.target;
    if (form.id === 'loginForm') { authError(''); handleLogin(form); }
    else if (form.id === 'registerForm') { authError(''); handleRegister(form); }
    else if (form.id === 'adminForm') { authError(''); handleAdminLogin(form); }
  });

  viewRoot.addEventListener('input', function (event) {
    if (event.target.closest('#registerForm') || event.target.closest('#loginForm') || event.target.closest('#adminForm')) authError('');
    if (event.target.id === 'regRoom') updateRoomStatus(event.target.value);
    if (event.target.id === 'adminSearch') filterAdminAccounts();
  });

  viewRoot.addEventListener('change', function (event) {
    if (event.target.id === 'regRole') {
      updateRoleHint();
      authError('');
    }
    if (event.target.id === 'adminRoleFilter') filterAdminAccounts();
  });

  modalRoot.addEventListener('click', function (event) {
    if (event.target === modalRoot || event.target.closest('[data-close-modal]')) { closeModal(); return; }
    var toggle = event.target.closest('[data-toggle-password]');
    if (toggle) {
      var input = document.getElementById(toggle.getAttribute('data-toggle-password'));
      if (input) {
        var showing = input.type === 'text';
        input.type = showing ? 'password' : 'text';
        toggle.innerHTML = icon(showing ? 'eye' : 'eyeOff');
      }
    }
  });

  modalRoot.addEventListener('submit', function (event) {
    event.preventDefault();
    if (event.target.id === 'passwordForm') handlePasswordSave(event.target);
    if (event.target.id === 'checkoutForm') handleCheckout(event.target);
  });

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') closeModal();
  });

  // ---------------------------------------------------------------- boot
  async function boot() {
    viewRoot.innerHTML = '<div class="auth-view"><div class="auth-head"><span class="eyebrow">AVALON TREEHOLE INN</span><h1>正在推开树洞的门…</h1><p>正在确认使用服务器数据还是本机数据。</p></div><div class="hint-card">首次加载需要一点点时间。</div></div>';
    updateModeTabs();
    updateModeBadge();

    await detectRemoteMode();
    modeReady = true;
    updateModeBadge();
    renderAuth();

    if (remoteMode) {
      if (!token) return;
      try {
        var me = await api('/me');
        if (me.type === 'admin') {
          currentAdmin = true;
          currentUser = null;
          await loadAdmin();
        } else {
          currentUser = me.user;
          currentAdmin = false;
          renderTraveler(currentUser);
        }
      } catch (error) {
        if (error.status === 401) clearToken();
        currentUser = null;
        currentAdmin = false;
        renderAuth();
        if (error.status !== 401) toast(error.message, 'error');
      }
      return;
    }

    var localSession = readLocalSession();
    if (!localSession) return;
    if (localSession.type === 'admin') {
      currentAdmin = true;
      currentUser = null;
      await loadAdmin();
      return;
    }
    var localUser = localFindByNameKey(localSession.nameKey);
    if (!localUser) {
      writeLocalSession(null);
      renderAuth();
      return;
    }
    currentUser = localPublicUser(localUser);
    currentAdmin = false;
    renderTraveler(currentUser);
  }

  boot();
})();

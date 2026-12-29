'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');
const db = require('./lib/db');
const game = require('./lib/game');
const chat = require('./lib/chat');
const { HttpError } = db;

const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const APP_NAME = '科技喵桌游';
const VERSION = 'V1.0.0';

db.load();

// ---------- SSE 实时通道 ----------
const clients = new Set(); // { res, username, roomId }
const closeTimers = new Map();
const DISCONNECT_GRACE_MS = 12000; // 关闭网页/软件后 12 秒自动退房，刷新页面不会误退

function cancelCloseTimer(user, roomId) {
  if (roomId) {
    const k = user + '|' + roomId;
    if (closeTimers.has(k)) { clearTimeout(closeTimers.get(k)); closeTimers.delete(k); }
  } else {
    for (const [k, t] of closeTimers) {
      if (k.startsWith(user + '|')) { clearTimeout(t); closeTimers.delete(k); }
    }
  }
}
function scheduleCloseCheck(client) {
  if (!client.roomId) return;
  cancelCloseTimer(client.username, client.roomId);
  const k = client.username + '|' + client.roomId;
  closeTimers.set(k, setTimeout(() => {
    closeTimers.delete(k);
    const r = db.get().rooms[client.roomId];
    if (!r) return;
    if ([...clients].some(c => c.username === client.username && c.roomId === client.roomId)) return;
    const otherOnline = [...clients].some(c => c.roomId === client.roomId &&
      r.players.some(p => !p.isBot && p.username === c.username));
    game.disconnectCleanup(client.username, client.roomId, otherOnline);
  }, DISCONNECT_GRACE_MS));
}

function sendSse(client, event, data) {
  try {
    client.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch (_) {
    clients.delete(client);
  }
}

const turnTimers = new Map();
function armTurnTimer(roomId) {
  const old = turnTimers.get(roomId);
  if (old) clearTimeout(old);
  turnTimers.delete(roomId);
  const r = db.get().rooms[roomId];
  if (!r || r.status !== 'playing') { if (r) r.turnDeadline = 0; return; }
  const sec = Math.max(0, Math.floor(Number(db.get().settings.turnTimeout) || 0));
  if (sec < 5) { r.turnDeadline = 0; return; }
  const ms = sec * 1000;
  r.turnToken = (r.turnToken || 0) + 1;
  const token = r.turnToken;
  r.turnDeadline = Date.now() + ms;
  const stateKey = `${r.state.turn}|${r.game.phase || ''}|${r.log.length}`;
  const t = setTimeout(() => {
    turnTimers.delete(roomId);
    const cur = db.get().rooms[roomId];
    if (!cur || cur.status !== 'playing' || cur.turnToken !== token) return;
    if (`${cur.state.turn}|${cur.game.phase || ''}|${cur.log.length}` !== stateKey) return;
    try { game.timeoutAct(roomId); } catch (e) { console.error('[timeout]', e.message); }
  }, ms);
  turnTimers.set(roomId, t);
}

function emit(event, data, filter) {
  if (event === 'room' && data && data.roomId) armTurnTimer(data.roomId);
  if (event === 'rooms') {
    for (const id of [...turnTimers.keys()]) {
      if (!db.get().rooms[id]) { clearTimeout(turnTimers.get(id)); turnTimers.delete(id); }
    }
  }
  for (const c of clients) {
    if (filter && !filter(c)) continue;
    // 聊天按会话定向推送：私聊仅双方可见，房间消息仅房间成员可见
    if (event === 'chat') {
      let target;
      try { target = chat.normTarget(data.target || (data.roomId === 'LOBBY' ? 'LOBBY' : data.roomId ? 'ROOM:' + data.roomId : 'LOBBY')); }
      catch (_) { continue; }
      if (!chat.canAccess(target, c.username)) continue;
    }
    // 房间视图必须按接收者逐人脱敏，避免手牌/身份/资源泄露
    if (event === 'room') {
      const r = db.get().rooms[data.roomId];
      if (!r) continue;
      sendSse(c, 'room', { roomId: data.roomId, view: game.getView(r, c.username) });
    } else sendSse(c, event, data);
  }
}

function emitWallet(u) {
  emit('wallet', { username: u.username, coins: u.coins }, c => c.username === u.username);
}

game.attachEmitter(emit);
broadcastState();
setInterval(() => { try { chat.settleExpired(); } catch (_) {} }, 3600000).unref();

function broadcastState() {
  emit('catalog', { games: game.GAMES, products: db.get().products, settings: db.get().settings });
  emit('rooms', game.listRooms());
  emit('chat', { target: 'LOBBY', roomId: 'LOBBY', msg: null, history: db.get().lobbyChat.slice(-100) });
}

function syncClientRoom(username, roomId) {
  for (const c of clients) {
    if (c.username === username) {
      c.roomId = roomId || null;
      sendSse(c, 'room-hint', { roomId: c.roomId });
    }
  }
}

function tokenOf(req) {
  const h = req.headers['x-token'];
  if (h) return String(h);
  const q = url.parse(req.url, true).query;
  return q.token ? String(q.token) : '';
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > 8 * 1024 * 1024) { reject(new HttpError(413, '请求体过大（最大 8 MB）')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (_) { reject(new HttpError(400, 'JSON 格式错误')); }
    });
    req.on('error', reject);
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon'
};

function serveStatic(res, pathname) {
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const file = path.resolve(PUBLIC_DIR, rel);
  if (!file.startsWith(PUBLIC_DIR + path.sep) && file !== path.join(PUBLIC_DIR, 'index.html')) {
    return sendJson(res, 403, { error: '禁止访问' });
  }
  fs.readFile(file, (err, data) => {
    if (err) return sendJson(res, 404, { error: '页面不存在' });
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
                         'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

function serveUpload(res, pathname) {
  const name = pathname.slice('/uploads/'.length);
  if (!/^[a-f0-9]{24}\.[a-z0-9]{1,8}$/.test(name)) return sendJson(res, 404, { error: '文件不存在' });
  const ext = path.extname(name).toLowerCase();
  fs.readFile(path.join(chat.UPLOAD_DIR, name), (err, data) => {
    if (err) return sendJson(res, 404, { error: '文件不存在' });
    const isImg = ['.png', '.jpg', '.jpeg', '.gif', '.webp'].includes(ext);
    res.writeHead(200, {
      'Content-Type': chat.FILE_MIME[ext] || 'application/octet-stream',
      'Content-Disposition': `${isImg ? 'inline' : 'attachment'}; filename="${name}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'public, max-age=3600'
    });
    res.end(data);
  });
}

// ---------- 管理员辅助 ----------
function adminOverview() {
  const d = db.get();
  return {
    settings: d.settings,
    products: d.products,
    users: Object.values(d.users).map(db.publicUser),
    outwardCodes: d.outwardCodes,
    inwardCodes: d.inwardCodes,
    rooms: game.listRooms()
  };
}

function createOutwardCodes(body) {
  const rewardType = body.rewardType === 'skin' ? 'skin' : 'coins';
  const count = Math.max(1, Math.min(50, Math.floor(Number(body.count) || 1)));
  const maxUses = Math.max(1, Math.min(1000, Math.floor(Number(body.maxUses) || 1)));
  const days = Math.max(0, Math.min(365, Math.floor(Number(body.days) || 0)));
  const rewardValue = rewardType === 'skin'
    ? String(body.rewardValue || '')
    : Math.floor(Number(body.rewardValue));
  if (rewardType === 'coins' && (!Number.isFinite(rewardValue) || rewardValue < 1 || rewardValue > 100000)) {
    throw new HttpError(400, '小白币奖励需在 1-100000 之间');
  }
  if (rewardType === 'skin' && !db.get().products.some(p => p.id === rewardValue)) {
    throw new HttpError(400, '皮肤不存在');
  }
  const codes = [];
  const expiresAt = days > 0 ? Date.now() + days * 86400000 : 0;
  for (let i = 0; i < count; ++i) {
    const c = {
      code: db.randomCode('TM-OUT'), rewardType, rewardValue,
      maxUses, used: 0, claimedBy: [], expiresAt, enabled: true, createdAt: Date.now()
    };
    db.get().outwardCodes.push(c);
    codes.push(c.code);
  }
  db.save();
  return { codes };
}

// ---------- 路由 ----------
async function route(req, res, parsed) {
  const method = req.method.toUpperCase();
  const pathname = decodeURIComponent(parsed.pathname);
  const token = tokenOf(req);
  const body = (method === 'POST' || method === 'PUT') ? await readBody(req) : {};

  // 公开信息
  if (method === 'GET' && pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, app: APP_NAME, version: VERSION, voice: true, realtime: 'sse' });
  }
  if (method === 'GET' && pathname === '/api/catalog') {
    return sendJson(res, 200, {
      app: APP_NAME, version: VERSION,
      games: game.GAMES, products: db.get().products, settings: db.get().settings
    });
  }
  if (method === 'GET' && pathname === '/api/games') {
    return sendJson(res, 200, game.GAMES);
  }
  if (method === 'GET' && pathname === '/api/changelog') {
    return sendJson(res, 200, {
      version: VERSION, app: APP_NAME,
      items: ['用户名注册登录与小白币经济', '皮肤商城与账户设置', '向外/向内兑换码与管理员面板',
              '微信式气泡聊天与自动语音', '联机房间、服务端 AI 与隐藏信息脱敏']
    });
  }

  // 账户
  if (method === 'POST' && pathname === '/api/auth/register') {
    const r = db.register(body.username, body.password);
    broadcastState();
    return sendJson(res, 200, r);
  }
  if (method === 'POST' && pathname === '/api/auth/login') {
    return sendJson(res, 200, db.login(body.username, body.password));
  }
  if (method === 'GET' && pathname === '/api/auth/me') {
    return sendJson(res, 200, { user: db.publicUser(db.requireUser(token)) });
  }
  if (method === 'POST' && pathname === '/api/account/settings') {
    const u = db.requireUser(token);
    if (body.skin !== undefined) {
      const p = db.get().products.find(x => x.id === body.skin);
      if (!p || !u.ownedSkins.includes(p.id)) throw new HttpError(400, '尚未拥有该皮肤');
      u.skin = body.skin;
    }
    if (body.newPassword) {
      if (String(body.newPassword).length < 4 || String(body.newPassword).length > 64) {
        throw new HttpError(400, '新密码需 4-64 个字符');
      }
      u.salt = require('crypto').randomBytes(16).toString('hex');
      u.passHash = db.hashPassword(String(body.newPassword), u.salt);
    }
    db.save();
    return sendJson(res, 200, { user: db.publicUser(u) });
  }
  if (method === 'POST' && pathname === '/api/account/signin') {
    const u = db.requireUser(token);
    const today = new Date().toISOString().slice(0, 10);
    if (u.lastSigninDate === today) throw new HttpError(400, '今天已经签到过了，明天再来');
    u.lastSigninDate = today;
    const bonus = Number(db.get().settings.dailyBonus) || 0;
    db.changeCoins(u, bonus, '每日签到');
    db.save();
    return sendJson(res, 200, { user: db.publicUser(u), bonus });
  }

  // 商城 / 兑换码
  if (method === 'GET' && pathname === '/api/shop') {
    db.requireUser(token);
    return sendJson(res, 200, { products: db.get().products });
  }
  if (method === 'POST' && pathname === '/api/shop/buy') {
    const u = db.requireUser(token);
    return sendJson(res, 200, { user: db.buyProduct(u, body.productId) });
  }
  if (method === 'GET' && pathname === '/api/codes') {
    const u = db.requireUser(token);
    return sendJson(res, 200, {
      myCodes: db.get().inwardCodes.filter(c => c.creator === u.username),
      outwardCodes: db.get().outwardCodes.filter(c => c.enabled).map(c => ({
        code: c.code, rewardType: c.rewardType, maxUses: c.maxUses, used: c.used, expiresAt: c.expiresAt
      }))
    });
  }
  if (method === 'POST' && pathname === '/api/codes/create-inward') {
    const u = db.requireUser(token);
    return sendJson(res, 200, db.createInwardCode(u, body.rewardType, body.value, body.amount));
  }
  if (method === 'POST' && pathname === '/api/codes/redeem') {
    const u = db.requireUser(token);
    return sendJson(res, 200, db.redeemCode(u, body.code));
  }

  // 管理员
  if (method === 'GET' && pathname === '/api/admin/overview') {
    db.requireAdmin(token);
    return sendJson(res, 200, adminOverview());
  }
  if (method === 'POST' && pathname === '/api/admin/settings') {
    db.requireAdmin(token);
    const s = db.get().settings;
    for (const k of ['signupBonus', 'dailyBonus', 'gameReward', 'roomCost', 'participateReward', 'leavePenalty', 'turnTimeout']) {
      if (body[k] !== undefined) {
        const max = k === 'turnTimeout' ? 180 : 100000;
        const n = Math.floor(Number(body[k]));
        if (!Number.isFinite(n) || n < 0 || n > max) throw new HttpError(400, `数值需在 0-${max}`);
        s[k] = n;
      }
    }
    db.save(); broadcastState();
    return sendJson(res, 200, { settings: s });
  }
  if (method === 'POST' && pathname === '/api/admin/products') {
    db.requireAdmin(token);
    const d = db.get();
    if (body.action === 'create') {
      if (!body.id || !/^[a-z0-9_]{2,24}$/.test(body.id)) throw new HttpError(400, '商品 ID 需为小写字母/数字/下划线');
      if (d.products.some(p => p.id === body.id)) throw new HttpError(400, '商品 ID 已存在');
      const p = {
        id: body.id, name: String(body.name || body.id).slice(0, 30),
        price: Math.max(0, Math.floor(Number(body.price) || 0)),
        desc: String(body.desc || '').slice(0, 100), enabled: true,
        theme: body.theme || d.products[0].theme
      };
      d.products.push(p);
      db.save(); broadcastState();
      return sendJson(res, 200, { product: p });
    }
    const p = d.products.find(x => x.id === body.id);
    if (!p) throw new HttpError(404, '商品不存在');
    if (body.action === 'delete') {
      if (p.id === 'default') throw new HttpError(400, '默认皮肤不能删除');
      d.products = d.products.filter(x => x.id !== p.id);
      for (const u of Object.values(d.users)) {
        u.ownedSkins = u.ownedSkins.filter(s => s !== p.id);
        if (u.skin === p.id) u.skin = 'default';
      }
    } else {
      if (body.price !== undefined) p.price = Math.max(0, Math.floor(Number(body.price)));
      if (body.name !== undefined) p.name = String(body.name).slice(0, 30);
      if (body.desc !== undefined) p.desc = String(body.desc).slice(0, 100);
      if (body.enabled !== undefined) p.enabled = !!body.enabled;
      if (body.theme && typeof body.theme === 'object') {
        for (const k of ['bg', 'panel', 'primary', 'accent', 'text', 'bubble']) {
          if (body.theme[k]) p.theme[k] = String(body.theme[k]).slice(0, 32);
        }
      }
    }
    db.save(); broadcastState();
    return sendJson(res, 200, { products: d.products });
  }
  if (method === 'POST' && pathname === '/api/admin/codes/outward') {
    db.requireAdmin(token);
    const r = createOutwardCodes(body);
    return sendJson(res, 200, r);
  }
  if (method === 'POST' && pathname === '/api/admin/codes/toggle') {
    db.requireAdmin(token);
    const c = db.get().outwardCodes.find(x => x.code === String(body.code || '').toUpperCase());
    if (!c) throw new HttpError(404, '兑换码不存在');
    c.enabled = body.enabled === undefined ? !c.enabled : !!body.enabled;
    db.save();
    return sendJson(res, 200, { code: c });
  }
  if (method === 'POST' && pathname === '/api/admin/users') {
    db.requireAdmin(token);
    const u = db.get().users[db.keyOf(body.username)];
    if (!u) throw new HttpError(404, '用户不存在');
    if (body.coins !== undefined) {
      const n = Math.floor(Number(body.coins));
      if (!Number.isFinite(n) || n < 0 || n > 10000000) throw new HttpError(400, '小白币数值不合法');
      db.changeCoins(u, n - (u.coins || 0), '管理员调整');
    }
    if (body.banned !== undefined) u.banned = !!body.banned;
    if (body.role !== undefined && u.username !== db.ADMIN_USERNAME) u.role = body.role === 'admin' ? 'admin' : 'user';
    db.save();
    return sendJson(res, 200, { user: db.publicUser(u) });
  }
  if (method === 'POST' && pathname === '/api/admin/password') {
    const u = db.requireAdmin(token);
    const np = String(body.newPassword || '');
    if (np.length < 4 || np.length > 64) throw new HttpError(400, '新密码需 4-64 个字符');
    u.salt = require('crypto').randomBytes(16).toString('hex');
    u.passHash = db.hashPassword(np, u.salt);
    db.save();
    return sendJson(res, 200, { ok: true });
  }

  // 房间与聊天（需登录）
  if (pathname === '/api/events' && method === 'GET') {
    const u = db.requireUser(token);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    cancelCloseTimer(u.username);
    const client = { res, username: u.username, roomId: null };
    clients.add(client);
    sendSse(client, 'hello', {
      app: APP_NAME, version: VERSION, username: u.username,
      games: game.GAMES, products: db.get().products, settings: db.get().settings,
      rooms: game.listRooms(), lobbyChat: db.get().lobbyChat.slice(-100),
      conversations: chat.conversations(u)
    });
    const hb = setInterval(() => { try { res.write(': ping\n\n'); } catch (_) {} }, 20000);
    req.on('close', () => { clearInterval(hb); clients.delete(client); scheduleCloseCheck(client); });
    return;
  }
  if (method === 'POST' && pathname === '/api/voice/frame') {
    const u = db.requireUser(token);
    const roomId = String(body.roomId || '');
    const pcm = String(body.pcm || '');
    if (!roomId || !pcm || pcm.length > 20000) throw new HttpError(400, '语音帧无效');
    emit('voice', { roomId, from: u.username, pcm },
         c => c.username !== u.username && c.roomId === roomId);
    return sendJson(res, 200, { ok: true });
  }

  const u = db.requireUser(token);
  if (method === 'GET' && pathname === '/api/chat/conversations') {
    return sendJson(res, 200, chat.conversations(u));
  }
  if (method === 'GET' && pathname === '/api/chat/history') {
    return sendJson(res, 200, chat.history(parsed.query.target || 'LOBBY', u));
  }
  if (method === 'POST' && pathname === '/api/chat/send') {
    const r = chat.sendText(u, body.target, body.text);
    emit('chat', { target: r.target, msg: r.msg });
    return sendJson(res, 200, r);
  }
  if (method === 'POST' && pathname === '/api/chat/upload') {
    const r = chat.uploadAndSend(u, body.target, body);
    emit('chat', { target: r.target, msg: r.msg });
    return sendJson(res, 200, r);
  }
  if (method === 'POST' && pathname === '/api/chat/redpacket') {
    const r = chat.sendRedpacket(u, body.target, body);
    emit('chat', { target: r.target, msg: r.msg });
    emitWallet(r.user);
    return sendJson(res, 200, r);
  }
  if (method === 'POST' && pathname === '/api/chat/redpacket/claim') {
    const r = chat.claimRedpacket(u, body.packetId);
    emit('chat', { target: r.target, msg: r.msg });
    emitWallet(r.user);
    return sendJson(res, 200, r);
  }
  if (method === 'GET' && pathname === '/api/rooms') return sendJson(res, 200, game.listRooms());
  if (method === 'POST' && pathname === '/api/rooms') {
    const v = game.createRoom(u, body.gameId, body.name, !!body.tutorial);
    syncClientRoom(u.username, v.id);
    return sendJson(res, 200, v);
  }
  if (method === 'GET' && pathname === '/api/lobby/chat') {
    return sendJson(res, 200, db.get().lobbyChat.slice(-100));
  }
  if (method === 'POST' && pathname === '/api/lobby/chat') {
    return sendJson(res, 200, game.lobbyChat(u, body.text));
  }

  const m = pathname.match(/^\/api\/rooms\/([A-Za-z0-9_-]+)(?:\/(join|leave|delete|start|action|chat|bots|tutorial|tutorial\/restart))?$/);
  if (m) {
    const roomId = m[1], sub = m[2] || '';
    if (method === 'GET' && !sub) {
      const v = game.getView(game.roomOf(roomId), u.username);
      syncClientRoom(u.username, roomId);
      return sendJson(res, 200, v);
    }
    if (method === 'POST' && sub === 'join') {
      const v = game.joinRoom(u, roomId);
      syncClientRoom(u.username, roomId);
      return sendJson(res, 200, v);
    }
    if (method === 'POST' && sub === 'leave') {
      const v = game.leaveRoom(u, roomId);
      syncClientRoom(u.username, null);
      return sendJson(res, 200, v);
    }
    if (method === 'POST' && sub === 'delete') {
      const r = game.deleteRoom(u, roomId);
      for (const c of clients) if (c.username === u.username && c.roomId === roomId) c.roomId = null;
      return sendJson(res, 200, r);
    }
    if (method === 'POST' && sub === 'start') return sendJson(res, 200, game.startGame(u, roomId));
    if (method === 'POST' && sub === 'tutorial') {
      const v = game.startTutorial(u, roomId);
      syncClientRoom(u.username, roomId);
      return sendJson(res, 200, v);
    }
    if (method === 'POST' && sub === 'tutorial/restart') {
      const v = game.restartTutorial(u, roomId);
      syncClientRoom(u.username, roomId);
      return sendJson(res, 200, v);
    }
    if (method === 'POST' && sub === 'action') return sendJson(res, 200, game.act(u, roomId, body));
    if (method === 'POST' && sub === 'chat') return sendJson(res, 200, game.roomChat(u, roomId, body.text));
    if (method === 'POST' && sub === 'bots') return sendJson(res, 200, game.addBot(u, roomId));
  }
  throw new HttpError(404, '未知接口');
}

const server = http.createServer(async (req, res) => {
  try {
    const parsed = url.parse(req.url, true);
    if (req.method === 'GET' && parsed.pathname.startsWith('/uploads/')) {
      return serveUpload(res, decodeURIComponent(parsed.pathname));
    }
    if (req.method === 'GET' && !parsed.pathname.startsWith('/api/')) {
      return serveStatic(res, parsed.pathname);
    }
    await route(req, res, parsed);
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    if (status === 500) console.error('[server]', err);
    if (!res.headersSent) {
      sendJson(res, status, { error: err.message || '服务器内部错误' });
    }
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[${APP_NAME}] ${VERSION} 已启动：http://${HOST}:${PORT}`);
  console.log(`[${APP_NAME}] 管理员账号：${db.ADMIN_USERNAME} / ${db.ADMIN_PASSWORD}（仅服务端日志与本地密码文件显示，登录后可在管理员面板修改密码）`);
});

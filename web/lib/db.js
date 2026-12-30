'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_FILE = process.env.BG_DB_FILE || path.join(DATA_DIR, 'db.json');
const ADMIN_USERNAME = '40kjm';
const ADMIN_PASSWORD_FILE = process.env.BG_ADMIN_PASSWORD_FILE || path.join(DATA_DIR, 'admin_password.txt');
function loadAdminPassword() {
  const env = (process.env.BG_ADMIN_PASSWORD || '').trim();
  if (env) return env;
  try {
    const v = fs.readFileSync(ADMIN_PASSWORD_FILE, 'utf8').trim();
    if (v) return v;
  } catch (_) {}
  const generated = crypto.randomBytes(9).toString('hex');
  try {
    fs.mkdirSync(path.dirname(ADMIN_PASSWORD_FILE), { recursive: true });
    fs.writeFileSync(ADMIN_PASSWORD_FILE, generated, { mode: 0o600 });
  } catch (_) {}
  return generated;
}
const ADMIN_PASSWORD = loadAdminPassword();

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const DEFAULT_SKINS = [
  { id: 'default', name: '科技喵·航天深空', price: 0, desc: '默认主题，深空电光蓝', enabled: true,
    theme: { bg: '#070d1a', panel: '#0f1a30', primary: '#2596ff', accent: '#22e6ff', text: '#e7f3ff', bubble: '#254fa8' } },
  { id: 'neon', name: '霓虹机甲', price: 120, desc: '暗夜霓虹，赛博喵感', enabled: true,
    theme: { bg: '#090a18', panel: '#161230', primary: '#a855f7', accent: '#22d3ee', text: '#f0ebff', bubble: '#4a2a8f' } },
  { id: 'sakura', name: '樱花喵', price: 180, desc: '柔和粉樱，轻松对局', enabled: true,
    theme: { bg: '#1b1018', panel: '#301c2a', primary: '#f472b6', accent: '#fb923c', text: '#fff0f6', bubble: '#7b3360' } },
  { id: 'ocean', name: '深海蓝调', price: 260, desc: '静谧深海，专注思考', enabled: true,
    theme: { bg: '#061920', panel: '#0a2832', primary: '#14b8a6', accent: '#38bdf8', text: '#e6fbff', bubble: '#155e63' } },
  { id: 'gold', name: '曜金典藏', price: 520, desc: '鎏金质感，尊享标识', enabled: true,
    theme: { bg: '#151108', panel: '#241d10', primary: '#f5b942', accent: '#fde68a', text: '#fff8e6', bubble: '#6b5019' } }
];

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 32).toString('hex');
}
function randomToken() { return crypto.randomBytes(24).toString('hex'); }
function randomCode(prefix) {
  return prefix + '-' + crypto.randomBytes(4).toString('hex').toUpperCase() +
         '-' + crypto.randomBytes(2).toString('hex').toUpperCase();
}
function codeHashOf(code) {
  return crypto.createHash('sha256').update('techmeow-code:' + String(code).trim().toUpperCase()).digest('hex');
}
function codeMaskOf(code) {
  const s = String(code).trim().toUpperCase();
  return s.slice(0, 7) + '****-' + s.slice(-4);
}
function normName(name) { return String(name || '').trim(); }
function keyOf(username) { return normName(username).toLowerCase(); }

function seed() {
  const salt = crypto.randomBytes(16).toString('hex');
  const db = {
    version: 1,
    settings: { signupBonus: 100, dailyBonus: 20, roomCost: 10, gameReward: 15,
      participateReward: 3, leavePenalty: 20, turnTimeout: 30, inwardFee: 0 },
    products: JSON.parse(JSON.stringify(DEFAULT_SKINS)),
    users: {},
    tokens: {},
    outwardCodes: [],
    inwardCodes: [],
    lobbyChat: [],
    dmChats: {},
    redpackets: {},
    rooms: {}
  };
  const adminSalt = crypto.randomBytes(16).toString('hex');
  db.users[keyOf(ADMIN_USERNAME)] = {
    id: crypto.randomBytes(8).toString('hex'),
    username: ADMIN_USERNAME,
    salt: adminSalt,
    passHash: hashPassword(ADMIN_PASSWORD, adminSalt),
    coins: 2000,
    ownedSkins: ['default'],
    skin: 'default',
    role: 'admin',
    banned: false,
    games: 0,
    wins: 0,
    lastSigninDate: '',
    createdAt: Date.now()
  };
  return db;
}

function normalizeCode(c, kind) {
  const out = Object.assign({}, c);
  const raw = out.code ? String(out.code).trim().toUpperCase() : '';
  if (!out.codeHash && raw) out.codeHash = codeHashOf(raw);
  if (!out.codeMask && raw) out.codeMask = codeMaskOf(raw);
  if (!out.codeMask) out.codeMask = 'TM-****-****';
  delete out.code;
  delete out.codeText;
  if (!out.id) out.id = crypto.randomBytes(6).toString('hex');
  if (!out.claimedBy || !Array.isArray(out.claimedBy)) {
    out.claimedBy = out.redeemedBy ? [out.redeemedBy] : [];
  }
  if (out.used === undefined && out.redeemedBy) out.used = 1;
  delete out.redeemedBy;
  delete out.redeemedAt;
  if (out.claimMode !== 'once_all' && out.claimMode !== 'once_per_user') {
    // 旧数据：管理员发行的向外码为每人限领一次；玩家生成的向内码为全服仅一人一次
    out.claimMode = kind === 'inward' ? 'once_per_user' : 'once_all';
  }
  const max = Math.max(1, Math.min(1000, Math.floor(Number(out.maxUses) || 1)));
  out.maxUses = out.claimMode === 'once_all' ? 1 : max;
  out.used = Math.max(0, Math.floor(Number(out.used) || 0));
  if (out.enabled === undefined) out.enabled = true;
  if (!out.createdAt) out.createdAt = Date.now();
  if (out.expiresAt === undefined) out.expiresAt = 0;
  if (kind === 'outward' && !out.creator) out.creator = '';
  return out;
}

// 迁移旧版兑换码：明文哈希化、按「向内=码换积分 / 向外=积分换码」重新归档
function migrateCodes(d) {
  const inward = [], outward = [];
  for (const c of (d.outwardCodes || [])) {
    if (c.codeHash || c.claimMode) { outward.push(c); continue; }
    if (c.creator) outward.push(c); else inward.push(c);
  }
  for (const c of (d.inwardCodes || [])) {
    if (c.codeHash || c.claimMode) { inward.push(c); continue; }
    if (c.creator) outward.push(c); else inward.push(c);
  }
  d.inwardCodes = inward.map(c => normalizeCode(c, 'inward'));
  d.outwardCodes = outward.map(c => normalizeCode(c, 'outward'));
}

function publicCode(c) {
  if (!c) return null;
  return {
    id: c.id,
    codeMask: c.codeMask,
    creator: c.creator || '',
    rewardType: c.rewardType,
    rewardValue: c.rewardValue,
    claimMode: c.claimMode,
    maxUses: c.claimMode === 'once_all' ? 1 : (c.maxUses || 1),
    used: c.used || 0,
    enabled: c.enabled !== false,
    expiresAt: c.expiresAt || 0,
    createdAt: c.createdAt || 0,
    claimedBy: (c.claimedBy || []).slice()
  };
}

function migrateAdmin(d) {
  const key = keyOf(ADMIN_USERNAME);
  const old = d.users['admin'];
  let u = d.users[key];
  if (!u) {
    u = old ? Object.assign({}, old, { id: old.id || crypto.randomBytes(8).toString('hex') }) : {
      id: crypto.randomBytes(8).toString('hex'),
      coins: 2000, ownedSkins: ['default'], skin: 'default',
      banned: false, games: 0, wins: 0, lastSigninDate: '', createdAt: Date.now()
    };
    d.users[key] = u;
  }
  delete d.users['admin'];
  u.username = ADMIN_USERNAME;
  u.role = 'admin';
  u.banned = false;
  u.salt = crypto.randomBytes(16).toString('hex');
  u.passHash = hashPassword(ADMIN_PASSWORD, u.salt);
  // 清理旧管理员令牌
  for (const t of Object.keys(d.tokens || {})) {
    if (keyOf(d.tokens[t].username) === 'admin') delete d.tokens[t];
  }
  save();
}

let db;
function load() {
  try {
    if (fs.existsSync(DB_FILE)) {
      db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
      if (!db.users || !db.products || !db.settings) throw new Error('结构不完整');
      if (db.settings.leavePenalty === undefined) db.settings.leavePenalty = 20;
      if (db.settings.roomCost === undefined) db.settings.roomCost = 10;
      if (db.settings.participateReward === undefined) db.settings.participateReward = 3;
      if (db.settings.turnTimeout === undefined) db.settings.turnTimeout = 30;
      if (!db.dmChats || typeof db.dmChats !== 'object') db.dmChats = {};
      if (!db.redpackets || typeof db.redpackets !== 'object') db.redpackets = {};
      if (!Array.isArray(db.inwardCodes)) db.inwardCodes = [];
      if (!Array.isArray(db.outwardCodes)) db.outwardCodes = [];
      migrateCodes(db);
      migrateAdmin(db);
      return db;
    }
  } catch (e) {
    console.error('[db] 存档读取失败，已重建：', e.message);
    try { fs.renameSync(DB_FILE, DB_FILE + '.broken.' + Date.now()); } catch (_) {}
  }
  db = seed();
  save();
  return db;
}

function save() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmp, DB_FILE);
}

function get() { return db; }

function publicUser(u) {
  if (!u) return null;
  return {
    username: u.username,
    coins: u.coins,
    ownedSkins: u.ownedSkins.slice(),
    skin: u.skin,
    role: u.role,
    banned: !!u.banned,
    games: u.games || 0,
    wins: u.wins || 0,
    coinsLog: (u.coinsLog || []).slice(0, 20),
    createdAt: u.createdAt || 0
  };
}

function changeCoins(u, delta, reason) {
  if (!u) return 0;
  const d = Math.floor(Number(delta)) || 0;
  u.coins = Math.max(0, (Number(u.coins) || 0) + d);
  u.coinsLog = u.coinsLog || [];
  u.coinsLog.unshift({ delta: d, reason: String(reason || '小白币变动'), ts: Date.now() });
  if (u.coinsLog.length > 60) u.coinsLog.length = 60;
  return u.coins;
}

function register(username, password, allowAdmin = false) {
  const name = normName(username);
  if (name.length < 2 || name.length > 20 || /[\s<>:"/\\|?*]/.test(name)) {
    throw new HttpError(400, '用户名需 2-20 个字符，且不能包含空格或特殊符号');
  }
  if (typeof password !== 'string' || password.length < 4 || password.length > 64) {
    throw new HttpError(400, '密码需 4-64 个字符');
  }
  const k = keyOf(name);
  if (k === keyOf(ADMIN_USERNAME) && !allowAdmin) throw new HttpError(409, '该用户名已被占用');
  if (db.users[k]) throw new HttpError(409, '用户名已存在，请换一个');
  const salt = crypto.randomBytes(16).toString('hex');
  const u = {
    id: crypto.randomBytes(8).toString('hex'),
    username: name,
    salt,
    passHash: hashPassword(password, salt),
    coins: Number(db.settings.signupBonus) || 0,
    ownedSkins: ['default'],
    skin: 'default',
    role: 'user',
    banned: false,
    games: 0,
    wins: 0,
    lastSigninDate: '',
    createdAt: Date.now()
  };
  db.users[k] = u;
  const token = randomToken();
  db.tokens[token] = { username: name, createdAt: Date.now() };
  save();
  return { token, user: publicUser(u) };
}

function login(username, password) {
  const k = keyOf(username);
  const u = db.users[k];
  if (!u || u.passHash !== hashPassword(String(password || ''), u.salt)) {
    throw new HttpError(401, '用户名或密码错误');
  }
  if (u.banned) throw new HttpError(403, '该账号已被管理员禁用');
  const token = randomToken();
  db.tokens[token] = { username: u.username, createdAt: Date.now() };
  save();
  return { token, user: publicUser(u) };
}

function userByToken(token) {
  if (!token) return null;
  const t = db.tokens[token];
  if (!t) return null;
  const u = db.users[keyOf(t.username)];
  if (!u || u.banned) return null;
  return u;
}

function requireUser(token) {
  const u = userByToken(token);
  if (!u) throw new HttpError(401, '请先登录');
  return u;
}

function requireAdmin(token) {
  const u = requireUser(token);
  if (u.role !== 'admin') throw new HttpError(403, '需要管理员权限');
  return u;
}

function productById(id) {
  const p = db.products.find(x => x.id === id);
  if (!p || !p.enabled) throw new HttpError(404, '商品不存在或已下架');
  return p;
}

function buyProduct(u, productId) {
  const p = productById(productId);
  if (u.ownedSkins.includes(p.id)) throw new HttpError(400, '你已经拥有该皮肤');
  if (u.coins < p.price) throw new HttpError(400, `小白币不足，需要 ${p.price}，当前 ${u.coins}`);
  changeCoins(u, -p.price, '购买皮肤：' + p.name);
  u.ownedSkins.push(p.id);
  u.skin = p.id;
  save();
  return publicUser(u);
}

function parseClaimMode(mode) {
  return mode === 'once_all' ? 'once_all' : 'once_per_user';
}

function parseReward(rewardType, value) {
  if (rewardType === 'coins') {
    const n = Math.floor(Number(value));
    if (!Number.isFinite(n) || n < 1 || n > 100000) throw new HttpError(400, '小白币数额需在 1-100000 之间');
    return n;
  }
  if (rewardType === 'skin') {
    const id = String(value || '');
    const p = productById(id);
    if (p.price === 0) throw new HttpError(400, '免费皮肤不能生成兑换码');
    return id;
  }
  throw new HttpError(400, '兑换码类型仅支持小白币或皮肤');
}

function issueCode(kind, creator, rewardType, rewardValue, claimMode, maxUses, days) {
  const code = randomCode(kind === 'inward' ? 'TM-IN' : 'TM-OUT');
  const c = {
    id: crypto.randomBytes(6).toString('hex'),
    codeHash: codeHashOf(code),
    codeMask: codeMaskOf(code),
    creator: creator || '',
    rewardType, rewardValue, claimMode,
    maxUses: claimMode === 'once_all' ? 1 : maxUses,
    used: 0, claimedBy: [],
    expiresAt: days > 0 ? Date.now() + days * 86400000 : 0,
    enabled: true, createdAt: Date.now()
  };
  db[kind === 'inward' ? 'inwardCodes' : 'outwardCodes'].push(c);
  return { code, record: publicCode(c) };
}

// 向外兑换码：玩家消耗自己的小白币或皮肤生成码，发给别人兑换（用积分换码）
function createOutwardCode(u, opts) {
  const o = opts || {};
  const rewardType = o.rewardType === 'skin' ? 'skin' : 'coins';
  const count = Math.max(1, Math.min(10, Math.floor(Number(o.amount) || 1)));
  const claimMode = parseClaimMode(o.claimMode);
  const rewardValue = parseReward(rewardType, o.value);
  let maxUses = claimMode === 'once_all' ? 1 : Math.max(1, Math.min(1000, Math.floor(Number(o.maxUses) || 1)));
  let cost = 0;
  if (rewardType === 'coins') {
    cost = rewardValue * count * maxUses;
    if (cost > 100000000) throw new HttpError(400, '总面额过大');
    if (u.coins < cost) throw new HttpError(400, `小白币不足，需要 ${cost}，当前 ${u.coins}`);
    changeCoins(u, -cost, `生成向外兑换码 ×${count}（${claimMode === 'once_all' ? '所有人限一次' : '每人限一次×' + maxUses}）`);
  } else {
    if (claimMode !== 'once_all' || count !== 1) {
      throw new HttpError(400, '皮肤兑换码只能生成 1 张，且仅限所有人领取一次');
    }
    const p = productById(rewardValue);
    if (!u.ownedSkins.includes(p.id)) throw new HttpError(400, '你尚未拥有该皮肤');
    u.ownedSkins = u.ownedSkins.filter(s => s !== p.id);
    if (u.skin === p.id) u.skin = 'default';
    maxUses = 1;
  }
  const codes = [], records = [];
  for (let i = 0; i < count; ++i) {
    const r = issueCode('outward', u.username, rewardType, rewardValue, claimMode, maxUses, 0);
    codes.push(r.code); records.push(r.record);
  }
  save();
  return { codes, records, cost, user: publicUser(u) };
}

// 向内兑换码：管理员发行活动码，玩家输入码换取小白币或皮肤（用码换积分）
function createInwardCode(opts) {
  const o = opts || {};
  const rewardType = o.rewardType === 'skin' ? 'skin' : 'coins';
  const count = Math.max(1, Math.min(50, Math.floor(Number(o.count) || 1)));
  const claimMode = parseClaimMode(o.claimMode);
  const maxUses = claimMode === 'once_all' ? 1 : Math.max(1, Math.min(1000, Math.floor(Number(o.maxUses) || 1)));
  const days = Math.max(0, Math.min(365, Math.floor(Number(o.days) || 0)));
  const rewardValue = parseReward(rewardType, o.rewardValue);
  const codes = [], records = [];
  for (let i = 0; i < count; ++i) {
    const r = issueCode('inward', '', rewardType, rewardValue, claimMode, maxUses, days);
    codes.push(r.code); records.push(r.record);
  }
  save();
  return { codes, records };
}

function redeemCode(u, rawCode) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code) throw new HttpError(400, '请输入兑换码');
  const hash = codeHashOf(code);
  const hit = db.inwardCodes.map(c => ({ c, kind: 'inward' }))
    .concat(db.outwardCodes.map(c => ({ c, kind: 'outward' })))
    .find(x => x.c.codeHash === hash);
  if (!hit) throw new HttpError(404, '兑换码不存在，请检查字符');
  const { c, kind } = hit;
  if (c.enabled === false) throw new HttpError(400, '该兑换码已被停用');
  if (c.expiresAt && Date.now() > c.expiresAt) throw new HttpError(400, '该兑换码已过期');
  if (kind === 'outward' && c.creator && keyOf(c.creator) === keyOf(u.username)) {
    throw new HttpError(400, '不能兑换自己生成的兑换码');
  }
  const maxUses = c.claimMode === 'once_all' ? 1 : (c.maxUses || 1);
  const claimedBy = c.claimedBy || [];
  if ((c.used || 0) >= maxUses) {
    throw new HttpError(400, c.claimMode === 'once_all' ? '该兑换码已被领取' : '该兑换码已被领完');
  }
  if (c.claimMode === 'once_per_user' && claimedBy.some(n => keyOf(n) === keyOf(u.username))) {
    throw new HttpError(400, '你已经兑换过该码');
  }
  if (c.rewardType === 'coins') changeCoins(u, Number(c.rewardValue) || 0, kind === 'inward' ? '兑换向内码' : '兑换向外码');
  else if (!u.ownedSkins.includes(c.rewardValue)) u.ownedSkins.push(c.rewardValue);
  c.used = (c.used || 0) + 1;
  c.claimedBy = claimedBy.concat([u.username]);
  save();
  return { ok: true, kind, rewardType: c.rewardType, rewardValue: c.rewardValue, user: publicUser(u) };
}

module.exports = {
  HttpError, DATA_DIR, DEFAULT_SKINS, ADMIN_USERNAME, ADMIN_PASSWORD,
  load, save, get, publicUser, publicCode, changeCoins,
  register, login, userByToken, requireUser, requireAdmin,
  buyProduct, createOutwardCode, createInwardCode, redeemCode,
  hashPassword, randomToken, randomCode, codeHashOf, codeMaskOf, keyOf, normName
};

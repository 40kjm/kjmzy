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

function createInwardCode(u, rewardType, value, amount) {
  if (rewardType !== 'coins' && rewardType !== 'skin') throw new HttpError(400, '兑换码类型仅支持小白币或皮肤');
  const count = Math.max(1, Math.min(10, Math.floor(Number(amount) || 1)));
  let rewardValue;
  if (rewardType === 'coins') {
    rewardValue = Math.floor(Number(value));
    if (!Number.isFinite(rewardValue) || rewardValue < 1 || rewardValue > 100000) {
      throw new HttpError(400, '小白币数额需在 1-100000 之间');
    }
    const total = rewardValue * count;
    if (u.coins < total) throw new HttpError(400, `小白币不足，需要 ${total}，当前 ${u.coins}`);
    changeCoins(u, -total, '生成小白币兑换码 ×' + count);
  } else {
    rewardValue = String(value || '');
    const p = productById(rewardValue);
    if (p.price === 0) throw new HttpError(400, '免费皮肤不能生成兑换码');
    if (!u.ownedSkins.includes(p.id)) throw new HttpError(400, '你尚未拥有该皮肤');
    // 皮肤码一次一张，生成即从持有中扣除
    if (count !== 1) throw new HttpError(400, '皮肤兑换码每次只能生成 1 张');
    u.ownedSkins = u.ownedSkins.filter(s => s !== p.id);
    if (u.skin === p.id) u.skin = 'default';
  }
  const codes = [];
  for (let i = 0; i < count; ++i) {
    const c = {
      code: randomCode('TM-IN'),
      creator: u.username,
      rewardType,
      rewardValue,
      redeemedBy: null,
      createdAt: Date.now()
    };
    db.inwardCodes.push(c);
    codes.push(c.code);
  }
  save();
  return { codes, user: publicUser(u) };
}

function redeemCode(u, rawCode) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code) throw new HttpError(400, '请输入兑换码');
  const out = db.outwardCodes.find(c => c.code === code);
  if (out) {
    if (!out.enabled) throw new HttpError(400, '该兑换码已被停用');
    if (out.expiresAt && Date.now() > out.expiresAt) throw new HttpError(400, '该兑换码已过期');
    if (out.used >= out.maxUses) throw new HttpError(400, '该兑换码已被领完');
    if (out.claimedBy && out.claimedBy.includes(u.username)) throw new HttpError(400, '你已经兑换过该码');
    if (out.rewardType === 'coins') changeCoins(u, Number(out.rewardValue) || 0, '兑换向外码 ' + code);
    else if (out.rewardType === 'skin') {
      if (!u.ownedSkins.includes(out.rewardValue)) u.ownedSkins.push(out.rewardValue);
    }
    out.used = (out.used || 0) + 1;
    out.claimedBy = out.claimedBy || [];
    out.claimedBy.push(u.username);
    save();
    return { ok: true, rewardType: out.rewardType, rewardValue: out.rewardValue, user: publicUser(u) };
  }
  const inn = db.inwardCodes.find(c => c.code === code);
  if (inn) {
    if (inn.redeemedBy) throw new HttpError(400, '该兑换码已被使用');
    if (inn.creator.toLowerCase() === u.username.toLowerCase()) throw new HttpError(400, '不能兑换自己生成的兑换码');
    if (inn.rewardType === 'coins') changeCoins(u, Number(inn.rewardValue) || 0, '兑换向内码 ' + code);
    else {
      if (!u.ownedSkins.includes(inn.rewardValue)) u.ownedSkins.push(inn.rewardValue);
    }
    inn.redeemedBy = u.username;
    inn.redeemedAt = Date.now();
    save();
    return { ok: true, rewardType: inn.rewardType, rewardValue: inn.rewardValue, user: publicUser(u) };
  }
  throw new HttpError(404, '兑换码不存在，请检查大小写与字符');
}

module.exports = {
  HttpError, DATA_DIR, DEFAULT_SKINS, ADMIN_USERNAME, ADMIN_PASSWORD,
  load, save, get, publicUser, changeCoins,
  register, login, userByToken, requireUser, requireAdmin,
  buyProduct, createInwardCode, redeemCode,
  hashPassword, randomToken, randomCode, keyOf, normName
};

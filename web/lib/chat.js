'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('./db');
const { HttpError } = db;

const UPLOAD_DIR = process.env.BG_UPLOAD_DIR || path.join(db.DATA_DIR, 'uploads');
const MAX_IMAGE = 3 * 1024 * 1024;
const MAX_FILE = 5 * 1024 * 1024;
const PACKET_TTL = 24 * 3600 * 1000;
const IMG_MIME = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp' };
const FILE_MIME = {
  '.txt': 'text/plain; charset=utf-8', '.pdf': 'application/pdf', '.zip': 'application/zip',
  '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.csv': 'text/csv; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp'
};

function normTarget(raw) {
  const t = String(raw || 'LOBBY').trim();
  if (t === 'LOBBY' || t === '' || t === 'lobby') return 'LOBBY';
  if (t.startsWith('ROOM:')) return 'ROOM:' + t.slice(5).toUpperCase();
  if (/^[A-Za-z0-9_-]{2,16}$/.test(t)) return 'ROOM:' + t.toUpperCase(); // 兼容旧房间号
  if (t.startsWith('DM:')) {
    const parts = t.slice(3).split('|').map(x => db.normName(x)).filter(Boolean);
    if (parts.length === 2) return 'DM:' + parts.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())).join('|');
  }
  throw new HttpError(400, '会话目标不合法');
}
function dmTarget(a, b) {
  return 'DM:' + [db.normName(a), db.normName(b)].sort((x, y) => x.toLowerCase().localeCompare(y.toLowerCase())).join('|');
}
function canAccess(target, username) {
  if (!username) return false;
  if (target === 'LOBBY') return true;
  if (target.startsWith('ROOM:')) {
    const r = db.get().rooms[target.slice(5)];
    return !!(r && r.players.some(p => p.username === username));
  }
  if (target.startsWith('DM:')) {
    const parts = target.slice(3).split('|');
    return parts.some(p => p.toLowerCase() === username.toLowerCase());
  }
  return false;
}
function requireAccess(target, u) {
  if (!canAccess(target, u.username)) throw new HttpError(403, '无权访问该会话');
}
function targetLabel(target) {
  if (target === 'LOBBY') return '大厅公共频道';
  if (target.startsWith('ROOM:')) {
    const r = db.get().rooms[target.slice(5)];
    return r ? `房间 ${r.id} · ${r.name}` : '房间 ' + target.slice(5);
  }
  if (target.startsWith('DM:')) return '私聊 ' + target.slice(3).split('|').join(' ↔ ');
  return target;
}
function bucketOf(target) {
  const d = db.get();
  if (target === 'LOBBY') return d.lobbyChat;
  if (target.startsWith('ROOM:')) {
    const r = d.rooms[target.slice(5)];
    if (!r) throw new HttpError(404, '房间不存在');
    return r.chat;
  }
  if (target.startsWith('DM:')) {
    d.dmChats = d.dmChats || {};
    if (!d.dmChats[target]) d.dmChats[target] = [];
    return d.dmChats[target];
  }
  throw new HttpError(400, '会话目标不合法');
}
function pushMessage(target, msg) {
  const arr = bucketOf(target);
  arr.push(msg);
  if (arr.length > 200) arr.splice(0, arr.length - 200);
  return msg;
}
function findPacketMessage(packetId) {
  const d = db.get();
  for (const arr of [d.lobbyChat, ...Object.values(d.rooms).map(r => r.chat), ...Object.values(d.dmChats || {})]) {
    const found = arr.find(m => m.type === 'redpacket' && m.packet && m.packet.id === packetId);
    if (found) return found;
  }
  return null;
}
function systemMessage(target, text) {
  const msg = { id: crypto.randomBytes(6).toString('hex'), username: 'SYSTEM', name: '系统',
    type: 'system', text: String(text || '').slice(0, 200), ts: Date.now() };
  pushMessage(target, msg);
  db.save();
  return msg;
}
function sendText(u, rawTarget, text) {
  const target = normTarget(rawTarget);
  requireAccess(target, u);
  const str = String(text == null ? '' : text).trim();
  if (!str) throw new HttpError(400, '消息不能为空');
  const msg = { id: crypto.randomBytes(6).toString('hex'), username: u.username, name: u.username,
    type: 'text', text: str.slice(0, 200), ts: Date.now() };
  pushMessage(target, msg);
  db.save();
  return { target, msg };
}
function safeName(name) {
  return db.normName(name).replace(/[\\/:*?"<>|\r\n\t]/g, '_').slice(0, 90) || 'file';
}
function uploadAndSend(u, rawTarget, data) {
  const target = normTarget(rawTarget);
  requireAccess(target, u);
  const kind = data.kind === 'image' ? 'image' : 'file';
  const b64 = String(data.base64 || '').replace(/^data:.*?;base64,/, '');
  if (!b64) throw new HttpError(400, '文件内容为空');
  const buf = Buffer.from(b64, 'base64');
  if (buf.length < 1) throw new HttpError(400, '文件内容无效');
  const max = kind === 'image' ? MAX_IMAGE : MAX_FILE;
  if (buf.length > max) throw new HttpError(400, `${kind === 'image' ? '图片' : '文件'}不能超过 ${Math.round(max / 1024 / 1024)} MB`);
  let mime = String(data.mime || '').split(';')[0].toLowerCase().trim();
  const orig = safeName(data.name);
  const ext = path.extname(orig).toLowerCase();
  if (kind === 'image') {
    if (!IMG_MIME[mime]) throw new HttpError(400, '仅支持 PNG / JPG / GIF / WebP 图片');
  } else if (mime && !FILE_MIME[ext]) {
    mime = 'application/octet-stream';
  }
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const fileName = crypto.randomBytes(12).toString('hex') + (kind === 'image' && !IMG_MIME[mime] ? '.png' : (/^[.a-z0-9]{1,8}$/.test(ext) ? ext : '.bin'));
  fs.writeFileSync(path.join(UPLOAD_DIR, fileName), buf);
  const msg = {
    id: crypto.randomBytes(6).toString('hex'), username: u.username, name: u.username,
    type: kind, text: kind === 'image' ? `[图片] ${orig}` : `[文件] ${orig}`, ts: Date.now(),
    file: {
      name: orig, size: buf.length,
      mime: kind === 'image' ? mime : (FILE_MIME[ext] || 'application/octet-stream'),
      url: '/uploads/' + fileName
    }
  };
  pushMessage(target, msg);
  db.save();
  return { target, msg };
}
function splitAmounts(amount, count) {
  const slots = Array(count).fill(1);
  let left = amount - count;
  while (left > 0) { slots[Math.floor(Math.random() * count)]++; left--; }
  for (let i = slots.length - 1; i > 0; --i) {
    const j = Math.floor(Math.random() * (i + 1));
    [slots[i], slots[j]] = [slots[j], slots[i]];
  }
  return slots;
}
function settleExpired() {
  const d = db.get();
  const pkts = d.redpackets || {};
  let changed = false;
  for (const p of Object.values(pkts)) {
    if (p.refunded || Date.now() < p.expiresAt) continue;
    const msg = findPacketMessage(p.id);
    const claimed = (msg && msg.packet && msg.packet.claimed) || [];
    if (claimed.length < p.slots.length) {
      const left = p.slots.slice(claimed.length).reduce((a, b) => a + b, 0);
      const creator = d.users[db.keyOf(p.creator)];
      if (left > 0 && creator) {
        db.changeCoins(creator, left, '红包到期退回 · ' + p.id.slice(0, 8));
        changed = true;
      }
      if (msg && msg.packet) { msg.packet.expired = true; msg.packet.leftAmount = 0; msg.packet.leftCount = 0; changed = true; }
      if (d.rooms[p.target.slice(5)]) systemMessage(p.target, `🧧 红包超时未领完，剩余 ${left} 小白币已退回 ${p.creator}`);
    }
    p.refunded = true;
    changed = true;
  }
  if (changed) db.save();
}
function sendRedpacket(u, rawTarget, body) {
  const target = normTarget(rawTarget);
  requireAccess(target, u);
  settleExpired();
  const amount = Math.floor(Number(body.amount));
  const count = Math.floor(Number(body.count) || 1);
  if (!Number.isFinite(amount) || amount < 1 || amount > 100000) throw new HttpError(400, '红包总额需在 1-100000 小白币');
  if (!Number.isFinite(count) || count < 1 || count > 20) throw new HttpError(400, '红包份数需在 1-20 之间');
  if (amount < count) throw new HttpError(400, `每份至少 1 小白币，${count} 份至少需要 ${count} 小白币`);
  const acc = db.get().users[db.keyOf(u.username)];
  if (!acc || acc.coins < amount) throw new HttpError(400, `小白币不足，当前 ${acc ? acc.coins : 0}，需要 ${amount}`);
  db.changeCoins(acc, -amount, '发红包 · ' + targetLabel(target));
  const id = crypto.randomBytes(8).toString('hex');
  const slots = splitAmounts(amount, count);
  db.get().redpackets = db.get().redpackets || {};
  db.get().redpackets[id] = {
    id, creator: u.username, target, total: amount, slots,
    createdAt: Date.now(), expiresAt: Date.now() + PACKET_TTL, refunded: false
  };
  const msg = {
    id: crypto.randomBytes(6).toString('hex'), username: u.username, name: u.username,
    type: 'redpacket', text: `[红包] ${String(body.wish || '恭喜发财').slice(0, 40)}`, ts: Date.now(),
    packet: {
      id, amount, count, wish: String(body.wish || '恭喜发财，大吉大利').slice(0, 40),
      claimed: [], leftAmount: amount, leftCount: count, expired: false,
      expiresAt: Date.now() + PACKET_TTL
    }
  };
  pushMessage(target, msg);
  db.save();
  return { target, msg, user: db.publicUser(acc) };
}
function claimRedpacket(u, rawPacketId) {
  settleExpired();
  const id = String(rawPacketId || '').trim();
  const p = (db.get().redpackets || {})[id];
  if (!p) throw new HttpError(404, '红包不存在');
  const msg = findPacketMessage(id);
  if (!msg || !msg.packet) throw new HttpError(404, '红包消息不存在');
  requireAccess(p.target, u);
  const claimed = msg.packet.claimed;
  if (p.creator.toLowerCase() === u.username.toLowerCase() && p.target.startsWith('DM:')) {
    throw new HttpError(400, '不能领取自己发给对方的私聊红包');
  }
  if (claimed.some(c => c.username.toLowerCase() === u.username.toLowerCase())) {
    throw new HttpError(400, '你已经领过这个红包了');
  }
  if (msg.packet.expired || Date.now() >= p.expiresAt) throw new HttpError(400, '红包已过期');
  const idx = claimed.length;
  if (idx >= p.slots.length) throw new HttpError(400, '红包已被领完');
  const mine = p.slots[idx];
  const acc = db.get().users[db.keyOf(u.username)];
  if (!acc) throw new HttpError(401, '请先登录');
  db.changeCoins(acc, mine, `领取红包 · ${p.creator}`);
  claimed.push({ username: u.username, amount: mine, ts: Date.now() });
  msg.packet.leftCount = p.slots.length - claimed.length;
  msg.packet.leftAmount = p.slots.slice(claimed.length).reduce((a, b) => a + b, 0);
  if (msg.packet.leftCount === 0) p.refunded = true;
  db.save();
  return { target: p.target, msg, mine, user: db.publicUser(acc) };
}
function history(rawTarget, u) {
  const target = normTarget(rawTarget);
  requireAccess(target, u);
  settleExpired();
  return { target, messages: bucketOf(target).slice(-100) };
}
function conversations(u) {
  const d = db.get();
  const list = [{ id: 'LOBBY', label: '大厅公共频道', type: 'lobby' }];
  for (const r of Object.values(d.rooms)) {
    if (r.players.some(p => p.username === u.username)) {
      list.push({ id: 'ROOM:' + r.id, label: `房间 ${r.id} · ${r.name}`, type: 'room' });
    }
  }
  const dms = new Set();
  for (const key of Object.keys(d.dmChats || {})) {
    if (canAccess(key, u.username)) {
      const other = key.slice(3).split('|').find(x => x.toLowerCase() !== u.username.toLowerCase());
      dms.add(other || u.username);
    }
  }
  for (const name of dms) list.push({ id: dmTarget(u.username, name), label: '💬 ' + name, type: 'dm' });
  return list;
}

module.exports = {
  UPLOAD_DIR, FILE_MIME, normTarget, dmTarget, canAccess, requireAccess, targetLabel,
  systemMessage, sendText, uploadAndSend, sendRedpacket, claimRedpacket,
  history, conversations, settleExpired, findPacketMessage
};

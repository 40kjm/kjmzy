'use strict';
// 独立聊天页端到端测试：会话定向、红包、图片、文件、私聊隔离、过期退回
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', 'web');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'techmeow-chat-'));
const DB = path.join(TMP, 'db.json');
const UPLOADS = path.join(TMP, 'uploads');
const PORT = 42000 + Math.floor(Math.random() * 10000);
const BASE = `http://127.0.0.1:${PORT}`;
let passed = 0, lastResp = null;
function assert(cond, msg) { if (!cond) throw new Error('断言失败：' + msg + ' | last=' + JSON.stringify(lastResp)); passed++; }

async function call(p, method, body, token) {
  const res = await fetch(BASE + p, {
    method: method || 'GET',
    headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { 'X-Token': token } : {}),
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  lastResp = { status: res.status, data, p, method };
  return { status: res.status, data, headers: res.headers };
}
async function waitReady() {
  for (let i = 0; i < 40; ++i) {
    try { const r = await fetch(BASE + '/api/catalog'); if (r.ok) return; } catch (_) {}
    await new Promise(r => setTimeout(r, 150));
  }
  throw new Error('服务未启动');
}
function openSse(token) {
  const events = [];
  const req = require('http').get(`${BASE}/api/events?token=${encodeURIComponent(token)}`, res => {
    let buf = '';
    res.on('data', chunk => {
      buf += chunk.toString('utf8');
      let idx;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, idx); buf = buf.slice(idx + 2);
        const ev = /^event: (.+)$/m.exec(block);
        const dt = /^data: (.+)$/m.exec(block);
        if (ev && dt) { try { events.push({ event: ev[1], data: JSON.parse(dt[1]) }); } catch (_) {} }
      }
    });
  });
  return { events, close: () => req.destroy() };
}

async function main() {
  const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    env: Object.assign({}, process.env, {
      PORT: String(PORT), HOST: '127.0.0.1', BG_DB_FILE: DB, BG_UPLOAD_DIR: UPLOADS
    }),
    stdio: 'ignore'
  });
  const streams = [];
  try {
    await waitReady();
    const a = await call('/api/auth/register', 'POST', { username: '聊天甲', password: 'test1234' });
    const b = await call('/api/auth/register', 'POST', { username: '聊天乙', password: 'test1234' });
    const c = await call('/api/auth/register', 'POST', { username: '聊天丙', password: 'test1234' });
    assert(a.status === 200 && b.status === 200 && c.status === 200, '注册三名用户');
    const ta = a.data.token, tb = b.data.token, tc = c.data.token;

    const sa = openSse(ta), sc = openSse(tc);
    streams.push(sa, sc);
    await new Promise(r => setTimeout(r, 250));

    // 1. 大厅文字消息
    const s1 = await call('/api/chat/send', 'POST', { target: 'LOBBY', text: '大厅你好' }, ta);
    assert(s1.status === 200 && s1.data.target === 'LOBBY', '大厅发送文字消息');
    const h1 = await call('/api/chat/history', 'GET', undefined, ta).catch(() => null);
    const h1b = await call('/api/chat/history?target=LOBBY', 'GET', undefined, ta);
    assert(h1b.status === 200 && h1b.data.messages.some(m => m.text === '大厅你好'), '大厅历史包含新消息');
    await new Promise(r => setTimeout(r, 150));
    assert(sa.events.some(e => e.event === 'chat' && e.data.msg && e.data.msg.text === '大厅你好'), 'SSE 实时推送大厅消息');

    // 2. 私聊与定向隔离
    const dm = await call('/api/chat/send', 'POST', { target: 'DM:聊天甲|聊天乙', text: '只给你看' }, ta);
    assert(dm.status === 200 && /^DM:聊天[甲乙]\|聊天[甲乙]$/.test(dm.data.target), '私聊目标规范化');
    const dmHistA = await call('/api/chat/history?target=' + encodeURIComponent(dm.data.target), 'GET', undefined, ta);
    const dmHistB = await call('/api/chat/history?target=' + encodeURIComponent(dm.data.target), 'GET', undefined, tb);
    const dmHistC = await call('/api/chat/history?target=' + encodeURIComponent(dm.data.target), 'GET', undefined, tc);
    assert(dmHistA.status === 200 && dmHistB.status === 200, '私聊双方可读历史');
    assert(dmHistC.status === 403, '私聊第三方无权读取');
    await new Promise(r => setTimeout(r, 150));
    assert(!sc.events.some(e => e.event === 'chat' && e.data.msg && e.data.msg.text === '只给你看'), '私聊不向第三方 SSE 泄露');

    // 3. 发红包 + 领取 + 重复领取拦截
    const rp = await call('/api/chat/redpacket', 'POST', { target: 'LOBBY', amount: 30, count: 3, wish: '测试红包' }, ta);
    assert(rp.status === 200 && rp.data.msg.type === 'redpacket', '大厅发 30 币 3 份红包');
    assert(rp.data.user.coins === 70, '发红包扣除 30 小白币');
    const pid = rp.data.msg.packet.id;
    assert(!JSON.stringify(rp.data.msg).includes('slots'), '红包公开消息不泄露分配方案');
    const cl1 = await call('/api/chat/redpacket/claim', 'POST', { packetId: pid }, tb);
    assert(cl1.status === 200 && cl1.data.mine >= 1, '玩家乙领取成功');
    assert(cl1.data.user.coins === 100 + cl1.data.mine, '领取金额入账');
    const dup = await call('/api/chat/redpacket/claim', 'POST', { packetId: pid }, tb);
    assert(dup.status === 400, '同一红包不能重复领取');
    const cl2 = await call('/api/chat/redpacket/claim', 'POST', { packetId: pid }, tc);
    assert(cl2.status === 200 && cl2.data.msg.packet.leftCount === 1, '玩家丙领取后剩 1 份');
    const expectedRefund = cl2.data.msg.packet.leftAmount;
    assert(cl1.data.mine + cl2.data.mine + cl2.data.msg.packet.leftAmount === 30, '红包总额守恒');
    assert(sa.events.some(e => e.event === 'wallet'), '红包变动推送钱包更新事件');

    // 4. 私聊红包不能由发起人自领
    const dmPkt = await call('/api/chat/redpacket', 'POST', { target: dm.data.target, amount: 10, count: 1 }, ta);
    assert(dmPkt.status === 200, '私聊发红包成功');
    const selfClaim = await call('/api/chat/redpacket/claim', 'POST', { packetId: dmPkt.data.msg.packet.id }, ta);
    assert(selfClaim.status === 400, '私聊红包发起人不能自领');
    const dmClaim = await call('/api/chat/redpacket/claim', 'POST', { packetId: dmPkt.data.msg.packet.id }, tb);
    assert(dmClaim.status === 200 && dmClaim.data.mine === 10, '对方领取私聊红包 10 币');

    // 5. 图片上传与下载
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const img = await call('/api/chat/upload', 'POST', {
      target: 'LOBBY', kind: 'image', name: 'pic.png', mime: 'image/png', base64: png
    }, ta);
    assert(img.status === 200 && img.data.msg.type === 'image', '上传 PNG 图片消息');
    const imgRes = await fetch(BASE + img.data.msg.file.url);
    assert(imgRes.status === 200 && imgRes.headers.get('content-type') === 'image/png', '图片可通过 /uploads 访问');
    assert((imgRes.headers.get('content-disposition') || '').includes('inline'), '图片内联显示');

    // 6. 文件上传与下载
    const txt = Buffer.from('hello techmeow').toString('base64');
    const doc = await call('/api/chat/upload', 'POST', {
      target: 'LOBBY', kind: 'file', name: '说明.txt', mime: 'text/plain', base64: txt
    }, ta);
    assert(doc.status === 200 && doc.data.msg.type === 'file', '上传文件消息');
    const fileRes = await fetch(BASE + doc.data.msg.file.url);
    const fileTxt = await fileRes.text();
    assert(fileRes.status === 200 && fileTxt === 'hello techmeow', '文件可下载且内容一致');
    assert((fileRes.headers.get('content-disposition') || '').includes('attachment'), '非图片以附件下载');
    assert(fileRes.headers.get('x-content-type-options') === 'nosniff', '附件禁止 MIME 嗅探');
    const bad = await call('/api/chat/upload', 'POST', {
      target: 'LOBBY', kind: 'image', name: 'x.svg', mime: 'image/svg+xml', base64: txt
    }, ta);
    assert(bad.status === 400, '拒绝 SVG 图片防止脚本注入');

    // 7. 房间会话与权限
    const room = await call('/api/rooms', 'POST', { gameId: 'selftest', name: '聊天房' }, ta);
    assert(room.status === 200, '创建房间');
    const roomHistC = await call('/api/chat/history?target=' + encodeURIComponent('ROOM:' + room.data.id), 'GET', undefined, tc);
    assert(roomHistC.status === 403, '非房间成员不能读房间聊天');
    const roomSend = await call('/api/chat/send', 'POST', { target: room.data.id, text: '房内消息' }, ta);
    assert(roomSend.status === 200 && roomSend.data.target === 'ROOM:' + room.data.id, '兼容旧房间号发送');
    const conv = await call('/api/chat/conversations', 'GET', undefined, ta);
    assert(conv.status === 200 && conv.data.some(x => x.id === 'LOBBY') &&
      conv.data.some(x => x.id === 'ROOM:' + room.data.id) &&
      conv.data.some(x => x.id === dm.data.target), '会话列表包含大厅、房间与私聊');

    // 8. 红包过期退回（同进程加载隔离存档，直接触发结算逻辑）
    process.env.BG_DB_FILE = DB;
    process.env.BG_UPLOAD_DIR = UPLOADS;
    const chatLib = require(path.join(ROOT, 'lib', 'chat'));
    const dbLib = require(path.join(ROOT, 'lib', 'db'));
    dbLib.load();
    const d = dbLib.get();
    for (const p of Object.values(d.redpackets)) if (!p.refunded) p.expiresAt = Date.now() - 1000;
    const acc = d.users[dbLib.keyOf('聊天甲')];
    const before = acc.coins;
    chatLib.settleExpired();
    assert(acc.coins === before + expectedRefund, `过期未领红包退回发起人 ${expectedRefund} 小白币`);
    assert((acc.coinsLog || []).some(x => x.delta === expectedRefund && /红包到期退回/.test(x.reason)), '退回写入小白币流水');

    console.log(`PASS ${passed} 项聊天/红包/图片/文件断言`);
  } finally {
    streams.forEach(s => s.close());
    srv.kill();
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {}
  }
}
main().catch(e => { console.error(e); process.exit(1); });

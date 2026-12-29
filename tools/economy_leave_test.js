'use strict';
// 经济系统与局内退出 + AI 接管端到端测试（独立临时存档）
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', 'web');
const dbLib = require(path.join(ROOT, 'lib', 'db.js'));
const DB = path.join(os.tmpdir(), `techmeow-test-${Date.now()}.json`);
const PORT = 38000 + Math.floor(Math.random() * 10000);
const BASE = `http://127.0.0.1:${PORT}`;
let passed = 0;
let lastResp = null;
function assert(cond, msg) { if (!cond) throw new Error('断言失败：' + msg + ' | last=' + JSON.stringify(lastResp)); passed++; }

async function call(p, method, body, token) {
  const res = await fetch(BASE + p, {
    method: method || 'GET',
    headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { 'X-Token': token } : {}),
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  lastResp = { status: res.status, data, p, method };
  return { status: res.status, data };
}
async function waitReady() {
  for (let i = 0; i < 40; ++i) {
    try { const r = await fetch(BASE + '/api/catalog'); if (r.ok) return; } catch (_) {}
    await new Promise(r => setTimeout(r, 150));
  }
  throw new Error('服务未启动');
}
async function main() {
  const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    env: Object.assign({}, process.env, { PORT: String(PORT), HOST: '127.0.0.1', BG_DB_FILE: DB }),
    stdio: 'ignore'
  });
  try {
    await waitReady();
    const a = await call('/api/auth/register', 'POST', { username: '经济测试甲', password: 'test1234' });
    const b = await call('/api/auth/register', 'POST', { username: '经济测试乙', password: 'test1234' });
    assert(a.status === 200 && b.status === 200, '注册两名测试玩家');
    const ta = a.data.token, tb = b.data.token;
    assert(a.data.user.coins === 100, '注册赠送 100 小白币');

    // 1. 开房扣费
    const c1 = await call('/api/rooms', 'POST', { gameId: 'catan', name: '经济测试房' }, ta);
    assert(c1.status === 200, '创建房间成功');
    const me1 = await call('/api/auth/me', 'GET', undefined, ta);
    assert(me1.data.user.coins === 90, '开房扣除 10 小白币');
    assert((me1.data.user.coinsLog || []).some(x => x.delta === -10), '小白币流水记录开房支出');

    // 2. 等待中删房退还开房费
    const del = await call('/api/rooms/' + c1.data.id + '/delete', 'POST', {}, ta);
    assert(del.status === 200 && del.data.refund === 10, '等待中删房退还 10 小白币');
    const me2 = await call('/api/auth/me', 'GET', undefined, ta);
    assert(me2.data.user.coins === 100, '退款后恢复 100 小白币');

    // 3. 教程房免费
    const ct = await call('/api/rooms', 'POST', { gameId: 'catan', tutorial: true }, ta);
    await call('/api/rooms/' + ct.data.id + '/tutorial', 'POST', {}, ta);
    const me3 = await call('/api/auth/me', 'GET', undefined, ta);
    assert(me3.data.user.coins === 100, '教程房不扣小白币');
    await call('/api/rooms/' + ct.data.id + '/delete', 'POST', {}, ta);

    // 4. 卡坦岛局内退出：扣币 + AI 接管座位 + 建筑归属重映射
    const c2 = await call('/api/rooms', 'POST', { gameId: 'catan', name: '接管测试房' }, ta);
    const rid = c2.data.id;
    const join = await call('/api/rooms/' + rid + '/join', 'POST', {}, tb);
    assert(join.status === 200, '玩家乙加入房间');
    const start = await call('/api/rooms/' + rid + '/start', 'POST', {}, ta);
    assert(start.status === 200, '卡坦岛开局');
    const leave = await call('/api/rooms/' + rid + '/leave', 'POST', {}, ta);
    assert(leave.status === 200 && leave.data.penalty === 20 && leave.data.proxyBot, '局内退出扣 20 并生成 AI 接管');
    const leftMe = await call('/api/auth/me', 'GET', undefined, ta);
    assert(leftMe.data.user.coins === 70, '退出后剩余 70 小白币（100-10开房-20罚金）');
    const vAfter = await call('/api/rooms/' + rid, 'GET', undefined, tb);
    assert(vAfter.status === 200, '房间仍然存在');
    assert(vAfter.data.players.length === 2, '座位数不变');
    assert(vAfter.data.players.some(p => p.username === leave.data.proxyBot && p.isBot), '退出者座位由 AI 接管');
    assert(!vAfter.data.players.some(p => p.username === '经济测试甲'), '退出者已不在玩家列表');
    assert(!JSON.stringify(vAfter.data.visual).includes('经济测试甲'), '游戏状态中已无退出者残留用户名');
    assert((vAfter.data.visual.buildings.settlements || []).some(s => s.owner === leave.data.proxyBot),
      '退出者已放置的建筑归属已转给接管 AI');
    await call('/api/rooms/' + rid + '/delete', 'POST', {}, tb);

    // 5. 阿瓦隆局内退出重映射（提名/投票/身份状态）
    const c3 = await call('/api/rooms', 'POST', { gameId: 'avalon', name: '阿瓦隆接管测试' }, ta);
    const rid3 = c3.data.id;
    await call('/api/rooms/' + rid3 + '/join', 'POST', {}, tb);
    await call('/api/rooms/' + rid3 + '/bots', 'POST', {}, ta);
    await call('/api/rooms/' + rid3 + '/bots', 'POST', {}, ta);
    await call('/api/rooms/' + rid3 + '/bots', 'POST', {}, ta);
    const st3 = await call('/api/rooms/' + rid3 + '/start', 'POST', {}, ta);
    assert(st3.status === 200, '阿瓦隆开局');
    const lv3 = await call('/api/rooms/' + rid3 + '/leave', 'POST', {}, ta);
    assert(lv3.status === 200 && lv3.data.penalty === 20, '阿瓦隆局内退出扣 20');
    const v3 = await call('/api/rooms/' + rid3, 'GET', undefined, tb);
    assert(!JSON.stringify(v3.data.visual).includes('经济测试甲'), '阿瓦隆游戏状态已无退出者残留');
    await call('/api/rooms/' + rid3 + '/delete', 'POST', {}, tb);

    // 6. 打完一局：胜利奖励 + 参与奖励自动结算
    const c4 = await call('/api/rooms', 'POST', { gameId: 'dou_dizhu', name: '结算测试房' }, tb);
    const rid4 = c4.data.id;
    await call('/api/rooms/' + rid4 + '/bots', 'POST', {}, tb);
    await call('/api/rooms/' + rid4 + '/bots', 'POST', {}, tb);
    const st4 = await call('/api/rooms/' + rid4 + '/start', 'POST', {}, tb);
    assert(st4.status === 200, '斗地主开局');
    let v4 = st4.data;
    for (let i = 0; i < 200 && v4.status === 'playing'; ++i) {
      const btn = (v4.uiSpec.buttons || []).find(x => x.enabled !== false);
      if (!btn) break;
      const r = await call(`/api/rooms/${rid4}/action`, 'POST', btn.action, tb);
      if (r.status !== 200) throw new Error('行动失败 ' + JSON.stringify(r.data));
      v4 = r.data;
    }
    assert(v4.status === 'finished', '斗地主完整对局可终局结算');
    const meB = await call('/api/auth/me', 'GET', undefined, tb);
    const win = (v4.game && v4.game.result && v4.game.result.winners || []).includes('经济测试乙');
    // 乙初始 100 - 10 开房 + 20? 无，参与/胜利奖励
    assert(meB.data.user.games === 1, '参与场次已记录');
    if (win) assert(meB.data.user.wins === 1, '胜场已记录');
    assert((meB.data.user.coinsLog || []).some(x => x.reason && x.reason.includes('对局')),
      '结算写入小白币流水');

    // 7. 管理员可调经济参数
    const adm = await call('/api/auth/login', 'POST', { username: dbLib.ADMIN_USERNAME, password: dbLib.ADMIN_PASSWORD });
    assert(adm.status === 200, '管理员登录成功');
    const set = await call('/api/admin/settings', 'POST', { roomCost: 12, leavePenalty: 25 }, adm.data.token);
    assert(set.status === 200 && set.data.settings.roomCost === 12 && set.data.settings.leavePenalty === 25,
      '管理员可调整开房费与退出罚金');
    const setT = await call('/api/admin/settings', 'POST', { turnTimeout: 5 }, adm.data.token);
    assert(setT.status === 200 && setT.data.settings.turnTimeout === 5, '管理员可调整回合限时');
    const c5 = await call('/api/rooms', 'POST', { gameId: 'dou_dizhu', name: '超时测试房' }, tb);
    const rid5 = c5.data.id;
    await call('/api/rooms/' + rid5 + '/bots', 'POST', {}, tb);
    await call('/api/rooms/' + rid5 + '/bots', 'POST', {}, tb);
    const st5 = await call('/api/rooms/' + rid5 + '/start', 'POST', {}, tb);
    assert(st5.status === 200 && st5.data.deadline > 0, '开局返回回合截止时间戳');
    await new Promise(r => setTimeout(r, 6200));
    const v5 = await call('/api/rooms/' + rid5, 'GET', undefined, tb);
    assert((v5.data.log || []).some(x => x.text.includes('思考超时，系统自动行动')), '超时后系统自动行动');
    await call('/api/rooms/' + rid5 + '/delete', 'POST', {}, tb);

    console.log(`PASS ${passed} 项经济/退出/接管断言`);
  } finally {
    srv.kill();
    try { fs.unlinkSync(DB); } catch (_) {}
  }
}
main().catch(e => { console.error(e.stack || e.message); process.exitCode = 1; });

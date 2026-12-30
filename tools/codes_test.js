'use strict';
// 兑换码语义、可见性与领取模式回归测试
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const TMP = path.join(ROOT, 'data', 'test_codes_tmp');
const DB = path.join(TMP, 'db.json');
const PORT = 38931;
const ADMIN_PW = 'test_admin_pw_123';
let passed = 0;

function assert(cond, msg) {
  if (!cond) throw new Error('FAIL: ' + msg);
  passed++;
}
function req(method, pathname, body, token) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const r = http.request({
      host: '127.0.0.1', port: PORT, path: pathname, method,
      headers: Object.assign(
        data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {},
        token ? { 'x-token': token } : {}
      )
    }, res => {
      let s = '';
      res.on('data', c => s += c);
      res.on('end', () => {
        let j = null;
        try { j = JSON.parse(s); } catch (_) {}
        resolve({ status: res.statusCode, body: j, raw: s });
      });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}
async function waitHealth() {
  for (let i = 0; i < 60; ++i) {
    try { const r = await req('GET', '/api/health'); if (r.status === 200) return; } catch (_) {}
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('服务启动超时');
}
async function run() {
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.mkdirSync(TMP, { recursive: true });
  // 模拟旧格式存档，验证迁移
  fs.writeFileSync(DB, JSON.stringify({
    version: 1,
    settings: { signupBonus: 100, dailyBonus: 20, roomCost: 10, gameReward: 15,
      participateReward: 3, leavePenalty: 20, turnTimeout: 30, inwardFee: 0 },
    products: require('../web/lib/db').DEFAULT_SKINS,
    users: {}, tokens: {},
    outwardCodes: [
      { code: 'TM-OUT-OLD1-AAAA', rewardType: 'coins', rewardValue: 77,
        maxUses: 2, used: 0, claimedBy: [], expiresAt: 0, enabled: true, createdAt: 1 }
    ],
    inwardCodes: [
      { code: 'TM-IN-OLD1-BBBB', creator: 'alice', rewardType: 'coins', rewardValue: 30, redeemedBy: null, createdAt: 2 },
      { code: 'TM-IN-OLD2-CCCC', creator: 'alice', rewardType: 'coins', rewardValue: 20, redeemedBy: 'bob', createdAt: 3 }
    ],
    lobbyChat: [], dmChats: {}, redpackets: {}, rooms: {}
  }, null, 2));

  const srv = spawn(process.execPath, [path.join(ROOT, 'web', 'server.js')], {
    cwd: path.join(ROOT, 'web'),
    env: Object.assign({}, process.env, { PORT: String(PORT), BG_DB_FILE: DB, BG_ADMIN_PASSWORD: ADMIN_PW }),
    stdio: 'ignore'
  });
  try {
    await waitHealth();
    const reg = async name => (await req('POST', '/api/auth/register', { username: name, password: 'pass1234' })).body.token;
    const alice = await reg('alice'), bob = await reg('bob'), carol = await reg('carol'), dave = await reg('dave');
    const admin = (await req('POST', '/api/auth/login', { username: '40kjm', password: ADMIN_PW })).body.token;

    // 1. 数据库不落明文
    const disk = fs.readFileSync(DB, 'utf8');
    assert(!disk.includes('TM-OUT-OLD1-AAAA'), '旧管理员码明文已从存档移除');
    assert(!disk.includes('TM-IN-OLD1-BBBB'), '旧玩家码明文已从存档移除');
    assert(!disk.includes('TM-IN-OLD2-CCCC'), '旧已兑码明文已从存档移除');
    assert(disk.includes('codeHash') && disk.includes('codeMask'), '存档保存哈希与掩码');

    // 2. 所有 GET 接口不暴露明文或哈希
    const my = (await req('GET', '/api/codes', null, alice)).body;
    const ov = (await req('GET', '/api/admin/overview', null, admin)).body;
    assert(my.myCodes.length === 2 && my.myCodes.every(c => c.codeMask && !c.code && !c.codeHash), '玩家仅见自己生成码的掩码');
    assert(my.inwardOffers.length === 1 && !JSON.stringify(my.inwardOffers).includes('TM-') &&
      !JSON.stringify(my).includes('codeHash'), '活动公告不暴露码字符串');
    assert(ov.inwardCodes.length === 1 && ov.outwardCodes.length === 2, '旧存档已按新语义归档');
    assert(!JSON.stringify(ov).includes('TM-OUT-OLD1-AAAA') &&
      !JSON.stringify(ov).includes('TM-IN-OLD1-BBBB') &&
      !JSON.stringify(ov).includes('codeHash'), '管理员概览不含明文与哈希');
    assert(ov.inwardCodes[0].claimMode === 'once_per_user', '旧管理员码迁移为每人限领一次');
    assert(ov.outwardCodes.every(c => c.claimMode === 'once_all'), '旧玩家码迁移为所有人限一次');

    // 3. 旧管理员向内码：每人一次、最多 2 人次
    assert((await req('POST', '/api/codes/redeem', { code: 'TM-OUT-OLD1-AAAA' }, alice)).status === 200, '旧向内码 alice 兑换成功');
    assert((await req('POST', '/api/codes/redeem', { code: 'TM-OUT-OLD1-AAAA' }, alice)).status === 400, '旧向内码 alice 不能重复兑换');
    assert((await req('POST', '/api/codes/redeem', { code: 'TM-OUT-OLD1-AAAA' }, bob)).status === 200, '旧向内码 bob 兑换成功');
    assert((await req('POST', '/api/codes/redeem', { code: 'TM-OUT-OLD1-AAAA' }, carol)).status === 400, '旧向内码达到总次数后不可再兑');

    // 4. 旧玩家向外码：全服仅一人可领
    assert((await req('POST', '/api/codes/redeem', { code: 'TM-IN-OLD1-BBBB' }, bob)).status === 200, '旧向外码 bob 兑换成功');
    assert((await req('POST', '/api/codes/redeem', { code: 'TM-IN-OLD1-BBBB' }, carol)).status === 400, '旧向外码全服仅一次');
    assert((await req('POST', '/api/codes/redeem', { code: 'TM-IN-OLD2-CCCC' }, carol)).status === 400, '旧已兑向外码不可再兑');

    // 5. 管理员发行新向内码 once_all
    const i1 = (await req('POST', '/api/admin/codes/inward',
      { rewardType: 'coins', rewardValue: 50, count: 1, claimMode: 'once_all', days: 7 }, admin)).body;
    assert(i1.codes.length === 1 && i1.codes[0].startsWith('TM-IN-'), '管理员生成向内码明文仅返回一次');
    assert(!(await req('GET', '/api/codes', null, alice)).raw.includes(i1.codes[0]), '玩家查询不返回新码明文');
    assert(!(await req('GET', '/api/admin/overview', null, admin)).raw.includes(i1.codes[0]), '管理员查询也不返回新码明文');
    assert((await req('POST', '/api/codes/redeem', { code: i1.codes[0] }, bob)).status === 200, '新向内码 once_all 首位兑换成功');
    assert((await req('POST', '/api/codes/redeem', { code: i1.codes[0] }, carol)).status === 400, '新向内码 once_all 第二人失败');

    // 6. 管理员发行新向内码 once_per_user，maxUses=2
    const i2 = (await req('POST', '/api/admin/codes/inward',
      { rewardType: 'coins', rewardValue: 25, count: 1, claimMode: 'once_per_user', maxUses: 2, days: 0 }, admin)).body;
    assert((await req('POST', '/api/codes/redeem', { code: i2.codes[0] }, alice)).status === 200, '向内码每人一次：alice 成功');
    assert((await req('POST', '/api/codes/redeem', { code: i2.codes[0] }, alice)).status === 400, '向内码每人一次：alice 重复失败');
    assert((await req('POST', '/api/codes/redeem', { code: i2.codes[0] }, bob)).status === 200, '向内码每人一次：bob 成功');
    assert((await req('POST', '/api/codes/redeem', { code: i2.codes[0] }, carol)).status === 400, '向内码每人一次：超过总次数失败');

    // 7. 玩家消耗积分生成向外码 once_all
    const before = (await req('GET', '/api/auth/me', null, alice)).body.user.coins;
    const o1 = (await req('POST', '/api/codes/create-outward',
      { rewardType: 'coins', value: 40, amount: 2, claimMode: 'once_all' }, alice)).body;
    const after = (await req('GET', '/api/auth/me', null, alice)).body.user.coins;
    assert(o1.codes.length === 2 && o1.cost === 80 && before - after === 80, '向外码按 40×2 正确扣小白币');
    assert(!(await req('GET', '/api/codes', null, alice)).raw.includes(o1.codes[0]), '向外码明文不出现在查询接口');
    assert(!fs.readFileSync(DB, 'utf8').includes(o1.codes[0]), '向外码明文不写入存档');
    assert((await req('POST', '/api/codes/redeem', { code: o1.codes[0] }, alice)).status === 400, '不能自兑自己生成的向外码');
    assert((await req('POST', '/api/codes/redeem', { code: o1.codes[0] }, bob)).status === 200, '向外码 once_all：bob 成功');
    assert((await req('POST', '/api/codes/redeem', { code: o1.codes[0] }, carol)).status === 400, '向外码 once_all：carol 失败');
    assert((await req('POST', '/api/codes/redeem', { code: o1.codes[1] }, carol)).status === 200, '向外码第二张可另由 carol 领取');

    // 8. 玩家消耗积分生成向外码 once_per_user，maxUses=3
    const o2 = (await req('POST', '/api/codes/create-outward',
      { rewardType: 'coins', value: 10, amount: 1, claimMode: 'once_per_user', maxUses: 3 }, alice)).body;
    assert(o2.cost === 30, '每人限一次模式按 10×1×3 计费');
    assert((await req('POST', '/api/codes/redeem', { code: o2.codes[0] }, bob)).status === 200, '向外码每人一次：bob 成功');
    assert((await req('POST', '/api/codes/redeem', { code: o2.codes[0] }, bob)).status === 400, '向外码每人一次：bob 重复失败');
    assert((await req('POST', '/api/codes/redeem', { code: o2.codes[0] }, carol)).status === 200, '向外码每人一次：carol 成功');
    assert((await req('POST', '/api/codes/redeem', { code: o2.codes[0] }, dave)).status === 200, '向外码每人一次：dave 成功');
    const newUser = await reg('eve');
    assert((await req('POST', '/api/codes/redeem', { code: o2.codes[0] }, newUser)).status === 400, '向外码每人一次：超过总人次失败');

    // 9. 皮肤向外码仅限全服一人一次
    assert((await req('POST', '/api/admin/users', { username: 'alice', coins: 500 }, admin)).status === 200, '管理员补足 alice 小白币');
    assert((await req('POST', '/api/shop/buy', { productId: 'neon' }, alice)).status === 200, 'alice 购买霓虹皮肤');
    const badSkin = await req('POST', '/api/codes/create-outward',
      { rewardType: 'skin', value: 'neon', amount: 1, claimMode: 'once_per_user', maxUses: 2 }, alice);
    assert(badSkin.status === 400, '皮肤码不允许每人多次领取');
    const o3 = (await req('POST', '/api/codes/create-outward',
      { rewardType: 'skin', value: 'neon', amount: 1, claimMode: 'once_all' }, alice)).body;
    assert(o3.codes.length === 1 && !(await req('GET', '/api/auth/me', null, alice)).body.user.ownedSkins.includes('neon'), '生成皮肤码即扣除生成者皮肤');
    assert((await req('POST', '/api/codes/redeem', { code: o3.codes[0] }, carol)).status === 200, '皮肤码 carol 兑换成功');
    assert((await req('GET', '/api/auth/me', null, carol)).body.user.ownedSkins.includes('neon'), 'carol 获得皮肤');

    // 10. 停用与错误码
    const ov2 = (await req('GET', '/api/admin/overview', null, admin)).body;
    const target = ov2.inwardCodes.find(c => c.rewardValue === 50);
    assert((await req('POST', '/api/admin/codes/toggle', { id: target.id }, admin)).status === 200, '管理员按 id 停用码成功');
    const i3 = (await req('POST', '/api/admin/codes/inward',
      { rewardType: 'coins', rewardValue: 9, count: 1, claimMode: 'once_all' }, admin)).body;
    const ov3 = (await req('GET', '/api/admin/overview', null, admin)).body;
    const t3 = ov3.inwardCodes.find(c => c.codeMask === require('../web/lib/db').codeMaskOf(i3.codes[0]));
    await req('POST', '/api/admin/codes/toggle', { id: t3.id, enabled: false }, admin);
    assert((await req('POST', '/api/codes/redeem', { code: i3.codes[0] }, dave)).status === 400, '停用码不可兑换');
    assert((await req('POST', '/api/codes/redeem', { code: 'TM-IN-0000-ZZZZ' }, dave)).status === 404, '不存在的码返回 404');

    console.log('兑换码回归通过：' + passed + ' 项');
  } finally {
    srv.kill();
    await new Promise(r => setTimeout(r, 150));
    fs.rmSync(TMP, { recursive: true, force: true });
  }
}
run().catch(e => { console.error(e); process.exit(1); });

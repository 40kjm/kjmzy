'use strict';
// 三体·黑暗森林 规则 / 隐藏信息 / AI 全流程回归
const plugin = require('../web/lib/games/dark_forest');
let pass = 0;
function ok(cond, label) { if (!cond) throw new Error('FAIL: ' + label); ++pass; }

function makeRoom(n, allBot) {
  const players = [];
  for (let i = 0; i < n; ++i) {
    const isBot = allBot || i > 0;
    const name = isBot ? `AI-喵爪${i}` : `测试玩家${i}`;
    players.push({ username:name, name, isBot });
  }
  return { id:'T1', name:'测试', gameId:'dark_forest', host:players[0].username, tutorial:false,
    status:'playing', players, state:{ turn:0, round:1 }, game:{}, log:[], chat:[] };
}
const logs = [];
const log = t => logs.push(t);

// 1. 全 AI 对局可以正常打完
let rooms = 0;
for (let n = 3; n <= 6; ++n) {
  const room = makeRoom(n, true);
  plugin.setup(room, log);
  plugin.runBots(room, log);
  ok(room.status === 'finished', `${n} 人纯 AI 对局能结束`);
  ok(room.game.result && room.game.result.winner, `${n} 人局有胜者`);
  rooms++;
}
ok(rooms === 4, '3-6 人均可开局');

// 2. 隐藏信息：别人看不到我的坐标与已知坐标
{
  const room = makeRoom(3, false);
  plugin.setup(room, log);
  const a = room.players[0], b = room.players[1], c = room.players[2];
  const va = plugin.view(room, a.username), vb = plugin.view(room, b.username);
  ok(va.visual.me.coords === a.coords, '自己能看到自己的坐标');
  ok(!JSON.stringify(vb.visual).includes(a.coords), '其他玩家视野不含我的坐标');
  ok(!JSON.stringify(vb).includes(a.coords), '完整 view 也不泄漏坐标');
  ok(va.visual.players.every(p => p.coords === undefined), '公共面板不返回任何坐标字段');

  // 探测是私密情报
  plugin.act(room, a.username, { type:'probe', target:b.username }, log);
  ok(a.known.includes(b.username), '探测后自己知道目标坐标');
  const vb2 = plugin.view(room, b.username);
  ok(!JSON.stringify(vb2).includes('known') || !vb2.visual.me.known.length, '目标不会收到探测提示');
  ok(b.exposed === false, '探测不会公开目标坐标');
}

// 3. 广播：公开目标坐标，同时暴露自己
{
  const room = makeRoom(4, false);
  plugin.setup(room, log);
  const a = room.players[0], b = room.players[1], c = room.players[2], d = room.players[3];
  let threw = false;
  try { plugin.act(room, a.username, { type:'broadcast', target:b.username }, log); } catch (e) { threw = true; }
  ok(threw, '不知道坐标时不能广播');
  plugin.act(room, a.username, { type:'probe', target:b.username }, log); // turn → b
  plugin.act(room, b.username, { type:'develop' }, log);                  // → c
  plugin.act(room, c.username, { type:'industry' }, log);                 // → d
  plugin.act(room, d.username, { type:'shield' }, log);                   // → a
  plugin.act(room, a.username, { type:'broadcast', target:b.username }, log);
  ok(b.exposed === true, '被广播者坐标公开');
  ok(a.exposed === true, '广播者自己也会暴露');
  ok(c.exposed === false && d.exposed === false, '未参与广播者不暴露');
}

// 4. 打击：科技门槛、工业消耗、掩体吸收、偏转、击杀、淘汰
{
  const room = makeRoom(3, false);
  plugin.setup(room, log);
  const a = room.players[0], b = room.players[1], c = room.players[2];
  // 开局 tech=1，无法打击
  let threw = false;
  try { plugin.act(room, a.username, { type:'strike', target:b.username }, log); } catch (e) { threw = true; }
  ok(threw, '科技不足 2 不能打击');

  // 手动构造接近实战的局面
  plugin.setup(room, log);
  room.players[0].tech = 2; room.players[0].industry = 2;
  room.players[1].tech = 2; room.players[1].shield = 1; room.players[1].hp = 2; room.players[1].known = [];
  room.players[2].tech = 1; room.players[2].hp = 2;
  room.players[0].known = [room.players[1].username, room.players[2].username];
  room.state.turn = 0;

  plugin.act(room, a.username, { type:'strike', target:b.username }, log);
  ok(a.industry === 1, '打击消耗 1 工业');
  ok(b.shield === 0 && b.hp === 2, '第一次打击被掩体吸收');
  ok(a.exposed === true, '打击会暴露攻击者坐标');
  ok(b.alive === true, '掩体吸收后文明存活');

  // 轮到 b（AI 或人类）行动 → 到 c → 再回到 a
  room.players[1].isBot = false; room.players[2].isBot = false;
  for (const p of [room.players[1], room.players[2]]) {
    if (room.state.turn === room.players.indexOf(p)) plugin.act(room, p.username, { type:'pass' }, log);
  }
  ok(room.state.turn === 0, '回合轮转回到 a');
  plugin.act(room, a.username, { type:'strike', target:b.username }, log);
  ok(b.hp === 1 && b.alive === true, '第二次命中核心 -1');
  for (const p of [room.players[1], room.players[2]]) {
    if (room.state.turn === room.players.indexOf(p)) plugin.act(room, p.username, { type:'pass' }, log);
  }
  a.industry = 1;
  plugin.act(room, a.username, { type:'strike', target:b.username }, log);
  ok(b.hp === 0 && b.alive === false, '核心归零文明毁灭');
  ok(room.status === 'playing', '仍有多个文明存活时继续');

  // 低科技打高科技会被偏转
  const a2 = room.players[0], c2 = room.players[2];
  a2.known = [c2.username]; a2.tech = 1; a2.industry = 3;
  room.state.turn = 0;
  // 跳过 b（已毁灭）应自动轮到 c 或 a？直接设置轮到 a 验证偏转
  a2.tech = 1; c2.tech = 4;
  // tech 1 不满足打击门槛，先设为 2 再验证 2 < 4 偏转
  a2.tech = 2;
  plugin.act(room, a2.username, { type:'strike', target:c2.username }, log);
  ok(c2.hp === 2 && c2.shield === 0, '科技低于目标时打击被偏转');
}

// 5. 最后幸存者获胜
{
  const room = makeRoom(3, false);
  plugin.setup(room, log);
  const [a, b, c] = room.players;
  a.tech = 5; a.industry = 5; a.known = [b.username, c.username];
  b.hp = 1; c.hp = 1; b.shield = 0; c.shield = 0; b.tech = 1; c.tech = 1;
  room.state.turn = 0;
  plugin.act(room, a.username, { type:'strike', target:b.username }, log);
  // b 淘汰，下一位是 c
  ok(b.alive === false, 'b 被淘汰');
  ok(room.state.turn === 2, '跳过已毁灭的文明');
  plugin.act(room, c.username, { type:'pass' }, log);
  plugin.act(room, a.username, { type:'strike', target:c.username }, log);
  ok(c.alive === false, 'c 被淘汰');
  ok(room.status === 'finished', '只剩一个文明时对局结束');
  ok(room.game.result.winner === a.username, '最后幸存文明获胜');
}

// 6. 10 轮结束按文明指数结算
{
  const room = makeRoom(3, false);
  plugin.setup(room, log);
  room.game.round = plugin.MAX_ROUNDS;
  room.state.turn = 2; // 本轮最后一位行动
  const [a, b, c] = room.players;
  a.tech = 4; a.industry = 3; a.shield = 2; a.hp = 2;
  b.tech = 2; b.industry = 2; b.shield = 0; b.hp = 2;
  c.tech = 1; c.industry = 1; c.shield = 0; c.hp = 1;
  plugin.act(room, c.username, { type:'pass' }, log);
  ok(room.status === 'finished', '第 10 轮结束触发终局结算');
  ok(room.game.result.winner === a.username, '文明指数最高者获胜');
  ok(room.game.result.reason.includes('文明指数'), '结算原因注明文明指数');
}

// 7. 超时托管返回合法行动
{
  const room = makeRoom(4, false);
  plugin.setup(room, log);
  const mv = plugin.timeoutMove(room);
  ok(mv && mv.by === room.players[0].username && mv.action && mv.action.type, '超时托管返回合法行动');
  plugin.act(room, mv.by, mv.action, log);
  ok(room.state.turn === 1, '超时行动可被正常执行');
}

console.log(`PASS ${pass} 项三体·黑暗森林规则断言`);

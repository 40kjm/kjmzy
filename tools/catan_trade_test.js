'use strict';
// 卡坦岛官方交易 / 港口 / 发展卡回归测试
const catan = require('../web/lib/games/catan');
let passed = 0;
function assert(c, m) { if (!c) throw new Error('FAIL: ' + m); passed++; }
function room() {
  const players = ['甲','乙','丙'].map((name, i) => ({ username:name, name, isBot:i > 0 }));
  const r = { id:'CT', name:'测试', gameId:'catan', host:'甲', tutorial:false,
    status:'playing', players, state:{ turn:0, round:1 }, game:{}, log:[], chat:[] };
  const logs = [];
  catan.setup(r, s => logs.push(s));
  return { r, logs };
}
function toMain(r) {
  r.game.phase = 'main';
  r.players.forEach(p => { p.res = { wood:0, brick:0, wool:0, grain:0, ore:0 }; });
}
function run() {
  // 1. 港口：官方 9 座，4 通用 4:1 + 5 专属 3:1，均挂在海岸边上
  {
    const { r } = room(), h = r.game.board.harbors;
    assert(h.length === 9, '共 9 座港口');
    assert(h.filter(x => x.type === 'generic' && x.ratio === 3).length === 4, '4 座通用 3:1 港口');
    assert(h.filter(x => x.type !== 'generic' && x.ratio === 2).length === 5, '5 座专属 2:1 港口');
    assert(h.every(x => r.game.board.edges.find(e => e.id === x.edge).tiles.length === 1), '港口均位于海岸边界');
    assert(h.every(x => x.a !== x.b && r.game.board.vertices[x.a] && r.game.board.vertices[x.b]), '港口关联两个合法顶点');
  }
  // 2. 港口汇率：无港银行 4:1，通用港 3:1，专属港对应资源 2:1，占多港取最优
  {
    const { r } = room(), h = r.game.board.harbors;
    const generic = h.find(x => x.type === 'generic'), wood = h.find(x => x.res === 'wood');
    assert(catan.bankRatioFor(r, '甲', 'wood') === 4, '无港口银行 4:1');
    r.game.buildings.settlements.push({ owner:'甲', vertex:wood.a });
    assert(catan.bankRatioFor(r, '甲', 'wood') === 2, '专属木港木材 2:1');
    assert(catan.bankRatioFor(r, '甲', 'ore') === 4, '专属木港不影响矿石');
    r.game.buildings.settlements.push({ owner:'甲', vertex:generic.b });
    assert(catan.bankRatioFor(r, '甲', 'ore') === 3, '通用港全资源 3:1');
    assert(catan.bankRatioFor(r, '甲', 'wood') === 2, '同时占多港取最优（专属 2:1 优于通用 3:1）');
  }
  // 3. 银行/港口交易实际扣减
  {
    const { r, logs } = room();
    toMain(r);
    const h = r.game.board.harbors.find(x => x.res === 'grain');
    r.game.buildings.settlements.push({ owner:'甲', vertex:h.a });
    r.players[0].res.grain = 2;
    catan.act(r, '甲', { type:'bank_trade', give:'grain', want:'ore' }, s => logs.push(s));
    assert(r.players[0].res.grain === 0 && r.players[0].res.ore === 1, '麦港 2 麦换 1 矿');
    assert(logs.some(x => x.includes('2:1 交易')), '日志记录 2:1 交易');
    let err = null;
    try { catan.act(r, '甲', { type:'bank_trade', give:'wood', want:'ore' }, () => {}); } catch (e) { err = e; }
    assert(err && err.message.includes('4'), '无港口资源仍需 4 份');
    r.players[0].res.wood = 4;
    catan.act(r, '甲', { type:'bank_trade', give:'wood', want:'ore' }, () => {});
    assert(r.players[0].res.wood === 0 && r.players[0].res.ore === 2, '银行 4:1 交易成功');
  }
  // 4. 玩家间交易：提议 → 非当前回合玩家接受（资源守恒）
  {
    const { r, logs } = room();
    toMain(r);
    r.players[0].res.wood = 2; r.players[1].res.ore = 1;
    catan.act(r, '甲', { type:'propose_trade', to:'乙', give:{wood:1}, want:{ore:1} }, s => logs.push(s));
    assert(r.game.trade && r.game.trade.from === '甲' && r.game.trade.to === '乙', '交易提议已记录');
    const v2 = catan.view(r, '乙');
    assert(v2.uiSpec.buttons.some(b => b.action.type === 'accept_trade'), '被提议者看到接受按钮');
    const v3 = catan.view(r, '丙');
    assert(!v3.uiSpec.buttons.some(b => b.action.type === 'accept_trade'), '无关玩家无接受按钮');
    catan.act(r, '乙', { type:'accept_trade' }, s => logs.push(s));
    assert(!r.game.trade, '交易完成后清空提议');
    assert(r.players[0].res.wood === 1 && r.players[0].res.ore === 1 &&
           r.players[1].res.ore === 0 && r.players[1].res.wood === 1, '双方资源正确交换');
    assert(logs.some(x => x.includes('达成交易')), '日志记录成交');
  }
  // 5. 拒绝、撤回、向全体提议、资源不足拦截
  {
    const { r } = room();
    toMain(r);
    r.players[0].res.wood = 3;
    catan.act(r, '甲', { type:'propose_trade', to:'ALL', give:{wood:1}, want:{ore:1} }, () => {});
    catan.act(r, '乙', { type:'reject_trade' }, () => {});
    assert(r.game.trade && r.game.trade.declined.includes('乙'), '向全体提议时单人拒绝不立即失效');
    catan.act(r, '丙', { type:'reject_trade' }, () => {});
    assert(!r.game.trade, '全员拒绝后提议失效');
    catan.act(r, '甲', { type:'propose_trade', to:'乙', give:{wood:1}, want:{ore:1} }, () => {});
    catan.act(r, '甲', { type:'cancel_trade' }, () => {});
    assert(!r.game.trade, '提议者可撤回');
    let err = null;
    try { catan.act(r, '甲', { type:'propose_trade', to:'乙', give:{ore:1}, want:{wood:1} }, () => {}); } catch (e) { err = e; }
    assert(err && err.message.includes('足够'), '无法提出自己没有资源的交易');
    r.players[1].res.ore = 0;
    catan.act(r, '甲', { type:'propose_trade', to:'乙', give:{wood:1}, want:{ore:1} }, () => {});
    err = null;
    try { catan.act(r, '乙', { type:'accept_trade' }, () => {}); } catch (e) { err = e; }
    assert(err && err.message.includes('不足'), '对方资源不足时接受失败');
  }
  // 6. AI 自动评估并回应交易；真人提议给 AI 时不卡住
  {
    const { r } = room();
    toMain(r);
    r.players[0].res.wood = 4; r.players[1].res.ore = 3;
    catan.act(r, '甲', { type:'propose_trade', to:'乙', give:{wood:1}, want:{ore:1} }, () => {});
    catan.runBots(r, () => {});
    assert(!r.game.trade, 'AI 已回应交易（不卡住）');
    assert(r.players[1].res.wood >= 1 || r.game.trade === null, 'AI 接受或拒绝有明确结果');
    // AI 主动提议给真人时 runBots 应停下等待真人
    r.game.botTradeRound = -1;
    r.game.trade = null;
    r.state.turn = 1;
    r.players[1].res.wood = 3; r.players[0].res.ore = 1;
    catan.runBots(r, () => {});
    assert(!r.game.trade || r.game.trade.to === '甲', 'AI 对真人的提议等待回应');
  }
  // 7. 超时接管处理待回应交易
  {
    const { r } = room();
    toMain(r);
    r.players[0].res.wood = 3;
    catan.act(r, '甲', { type:'propose_trade', to:'乙', give:{wood:1}, want:{ore:1} }, () => {});
    const mv = catan.timeoutMove(r);
    assert(mv === undefined || mv === null || ['accept_trade','reject_trade'].includes(mv.type), '超时接管返回合法动作');
  }
  // 8. 发展卡：官方 25 张牌堆、丰收与垄断
  {
    const { r, logs } = room();
    toMain(r);
    assert(r.game.devDeck.length === 25, '官方 25 张发展卡牌堆');
    const counts = r.game.devDeck.reduce((m,c) => (m[c] = (m[c]||0)+1, m), {});
    assert(counts.knight === 14 && counts.vp === 5 && counts.road === 2 &&
           counts.plenty === 2 && counts.monopoly === 2, '发展卡构成符合官方配比');
    r.players[0].res = { wood:0, brick:0, wool:1, grain:1, ore:1 };
    catan.act(r, '甲', { type:'buy_dev' }, () => {});
    assert(catan.bagTotal(r.players[0].res) === 0 && r.game.devDeck.length === 24, '买发展卡扣资源并减少牌堆');
    r.players[0].devCards = ['plenty','monopoly'];
    r.players[0].devBoughtRound = -1;
    r.players[0].res.wood = 1;
    r.players[1].res.ore = 3;
    r.players[2].res.ore = 2;
    catan.act(r, '甲', { type:'play_dev', card:'plenty', picks:['brick','brick'] }, s => logs.push(s));
    assert(r.players[0].res.brick === 2, '丰收卡任选 2 份资源');
    r.game.devPlayedRound = -1; // 下一回合才可再打一张发展卡
    catan.act(r, '甲', { type:'play_dev', card:'monopoly', give:'ore' }, s => logs.push(s));
    assert(r.players[0].res.ore === 5 && r.players[1].res.ore === 0 && r.players[2].res.ore === 0, '垄断卡收走全部指定资源');
  }
  console.log('卡坦岛交易/港口/发展卡回归通过：' + passed + ' 项');
}
run();

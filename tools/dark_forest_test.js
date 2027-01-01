'use strict';
// 三体·黑暗森林（官方规则版）回归：卡表 / 星图距离 / 隐藏信息 / 广播 / 打击 / 防御 / 光速飞船 / AI 全流程
const plugin = require('../web/lib/games/dark_forest');
let pass = 0;
function ok(cond, label) { if (!cond) throw new Error('FAIL: ' + label); ++pass; }
function eq(a, b, label) { if (a !== b) throw new Error('FAIL: ' + label + ' (got ' + JSON.stringify(a) + ', want ' + JSON.stringify(b) + ')'); ++pass; }
function throws(fn, label) { let t = false; try { fn(); } catch (e) { t = true; } ok(t, label); }
const log = () => {};

function mk(n, allBot) {
  const players = [];
  for (let i = 0; i < n; ++i) {
    const name = allBot ? `AI-喵爪${i}` : `玩家${i}`;
    players.push({ username: name, name, isBot: !!allBot });
  }
  return {
    id: 'T1', name: '测试', gameId: 'dark_forest', host: players[0].username, tutorial: false,
    status: 'playing', players, state: { turn: 0, round: 1 }, game: {}, log: [], chat: []
  };
}
function newCard(room, key) { return { uid: ++room.game.uidSeq, key }; }
function setHand(room, i, keys) { room.players[i].df.hand = keys.map(k => newCard(room, k)); }
function handOf(room, i) { return room.players[i].df.hand; }
function giveBuild(room, i, key) { const c = newCard(room, key); room.players[i].df.build.push(c); return c; }
// 摆好坐标后再把回合还给 0 号并重新生产
function seat(room, galaxies) {
  room.players.forEach((p, i) => { if (galaxies[i]) p.df.galaxy = galaxies[i]; });
}
function next(room, i) { plugin.act(room, room.players[i].username, { type: 'end' }, log); }

/* ---------- 1. 卡表与星图 ---------- */
{
  const deck = plugin.buildDeck();
  eq(deck.length, 64, '牌库 64 张');
  const cnt = t => deck.filter(k => plugin.CARDS[k].type === t).length;
  eq(cnt('broadcast'), 28, '广播牌 28 张');
  eq(cnt('strike'), 14, '打击牌 14 张');
  eq(cnt('build'), 22, '建设牌 22 张');
  eq(plugin.gdist(1, 1), 0, '同星系距离 0');
  eq(plugin.gdist(1, 2), 1, '1-2 相邻');
  eq(plugin.gdist(1, 3), 2, '1-3 距离 2');
  eq(plugin.gdist(1, 8), 3, '1-8 距离 3');
  eq(plugin.gdist(3, 8), 3, '3-8 距离 3');
  eq(plugin.gdist(5, 9), 1, '5-9 相邻');
  eq(plugin.gdist(2, 9), 3, '2-9 距离 3');
  ok(Object.keys(plugin.CARDS).length === 19, '19 种卡牌');
  eq(plugin.CARDS.ftl_coop.dist, plugin.INF, '超距广播射程 ∞');
  eq(plugin.CARDS.dimension.level, plugin.INF, '降维不可防御');
}

/* ---------- 2. 开局与隐藏信息 ---------- */
{
  const room = mk(4, false);
  plugin.setup(room, log);
  const gals = room.players.map(p => p.df.galaxy);
  eq(new Set(gals).size, 4, '4 人母星互不相同');
  ok(gals.every(g => g >= 1 && g <= 9), '母星在 1-9 号星系');
  eq(room.players[0].df.energy, 4, '先手 3 能量 + 首回合生产 1 = 4');
  eq(room.players[1].df.energy, 3, '后手初始 3 能量');
  ok(room.players.every(p => p.df.hand.length === 4), '每人 4 张起始手牌');
  eq(room.game.deck.length, 64 - 16, '牌库扣掉起手 16 张');

  const va = plugin.view(room, room.players[0].username);
  const vb = plugin.view(room, room.players[2].username);
  eq(va.visual.me.galaxy, gals[0], '自己看得到自己的星系');
  ok(va.visual.players[1].galaxy === null && va.visual.players[2].galaxy === null, '公共面板不返回别人的星系');
  ok(vb.visual.players[0].galaxy === null, 'B 视野里看不到 A 的星系');
  ok(!JSON.stringify(vb).includes('handCard'), '合法视图');
  ok(va.visual.players.every(p => p.hand === undefined && p.handCards === undefined), '别人手牌不下发');
  ok(vb.visual.me.hand.length === 4, '自己的手牌下发');
  ok(va.secret && va.secret.galaxy === gals[0], 'secret 只带自己的星系');
}

/* ---------- 3. 建设 / 产能 / 拆除 ---------- */
{
  const room = mk(3, false);
  plugin.setup(room, log);
  seat(room, [1, 2, 8]);
  const A = room.players[0].df;
  A.energy = 10;
  setHand(room, 0, ['solar', 'dyson', 'lightship', 'bunker', 'dyson']);
  plugin.act(room, room.players[0].username, { type: 'build', card: handOf(room, 0)[0].uid }, log);
  eq(A.energy, 8, '建太阳能 -2');
  ok(A.build.length === 1 && A.build[0].key === 'solar', '太阳能进入建设区');
  eq(plugin.incomeOf(room, 0).gain, 2, '产能 1+1=2');
  throws(() => plugin.act(room, room.players[0].username, { type: 'build', card: handOf(room, 0)[1].uid }, log), '光速飞船不能建造');
  // 弃牌后本回合不能再出牌
  throws(() => plugin.act(room, room.players[0].username, { type: 'discard', card: handOf(room, 0)[0].uid }, log), '出过牌不能弃牌');

  // 戴森球唯一（每个星系全场只能建 1 个）
  A.energy = 30;
  const d1 = handOf(room, 0).find(c => c.key === 'dyson');
  plugin.act(room, room.players[0].username, { type: 'build', card: d1.uid }, log);
  const d2 = handOf(room, 0).find(c => c.key === 'dyson');
  eq(plugin.incomeOf(room, 0).gain, 1 + 1 + 3, '太阳能 + 戴森球 = 5');
  throws(() => plugin.act(room, room.players[0].username, { type: 'build', card: d2.uid }, log), '同一星系只能建 1 个戴森球');

  // 拆除返还一半
  const before = A.energy;
  const solar = A.build.find(b => b.key === 'solar');
  plugin.act(room, room.players[0].username, { type: 'demolish', card: solar.uid }, log);
  eq(A.energy, before + 1, '拆除太阳能返还 1（2/2）');
  eq(plugin.incomeOf(room, 0).gain, 4, '拆掉太阳能后产能 1+3');

  // 不同星系的玩家可以建戴森球
  next(room, 0);   // 交给 1 号（2 号星系，与 1 号星系的戴森球不冲突）
  room.players[1].df.energy = 20;
  setHand(room, 1, ['dyson']);
  plugin.act(room, room.players[1].username, { type: 'build', card: handOf(room, 1)[0].uid }, log);
  ok(room.players[1].df.build.some(b => b.key === 'dyson'), '不同星系的玩家可以建戴森球');
}

/* ---------- 4. 广播：射程 / 强制回应 / 合作与伪装 / 无人回应 ---------- */
{
  // 4.1 合作 × 合作 = 各 +3
  const room = mk(3, false);
  plugin.setup(room, log);
  seat(room, [1, 2, 8]);
  setHand(room, 0, ['star_coop']);
  setHand(room, 1, ['star_coop']);
  setHand(room, 2, ['star_coop']);
  room.players[0].df.energy = 4;
  const A = room.players[0].df, B = room.players[1].df;
  const uid = handOf(room, 0)[0].uid;
  throws(() => plugin.act(room, room.players[0].username, { type: 'broadcast', card: uid, target: 3 }, log), '恒星广播射程 1，打不到 2 格外的星系');
  plugin.act(room, room.players[0].username, { type: 'broadcast', card: uid, target: 2 }, log);
  eq(room.game.phase, 'broadcast', '广播进入收集阶段');
  const bView = plugin.view(room, room.players[1].username).visual;
  ok(bView.broadcast.my && bView.broadcast.my.mandatory === true, '目标星系主人手里有广播牌：必须回应');
  ok(bView.broadcast.my.options.length === 1 && bView.broadcast.my.options[0].key === 'star_coop', '本人能看到可用的回应牌');
  const cView = plugin.view(room, room.players[2].username).visual;
  ok(cView.broadcast.my === null, '射程外的人不是候选者');
  ok(cView.broadcast.face === null && cView.broadcast.cardName === '广播', '别人视图不泄漏发布者广播牌面（射程保密）');
  ok(!JSON.stringify(cView.broadcast).includes('star_coop'), '广播面板不含发布者牌 key');
  throws(() => plugin.act(room, room.players[1].username, { type: 'respond', card: null }, log), '强制回应者不能拒绝');
  throws(() => plugin.act(room, room.players[2].username, { type: 'respond', card: null }, log), '无资格者不能回应');
  plugin.act(room, room.players[1].username, { type: 'respond', card: handOf(room, 1)[0].uid }, log);
  eq(room.game.phase, 'action', '唯一回应者自动结算');
  eq(A.energy, 4 + 3, '合作 × 合作：发布方 +3');
  eq(B.energy, 3 + 3, '合作 × 合作：回应方 +3');
  eq(handOf(room, 1).length, 0, '回应牌离手');
  ok(room.game.discardCurrent.some(d => d.key === 'star_coop' && d.tag === 'response'), '弃牌堆出现翻开的回应牌');

  // 4.2 伪装 × 合作：发布方 +5、回应方 0
  const r2 = mk(3, false);
  plugin.setup(r2, log);
  seat(r2, [1, 2, 8]);
  setHand(r2, 0, ['star_disg']);
  setHand(r2, 1, ['star_coop']);
  setHand(r2, 2, ['star_coop']);
  r2.players[0].df.energy = 4; r2.players[1].df.energy = 3;
  plugin.act(r2, r2.players[0].username, { type: 'broadcast', card: handOf(r2, 0)[0].uid, target: 2 }, log);
  plugin.act(r2, r2.players[1].username, { type: 'respond', card: handOf(r2, 1)[0].uid }, log);
  eq(r2.players[0].df.energy, 9, '伪装 × 合作：发布方 +5');
  eq(r2.players[1].df.energy, 3, '伪装 × 合作：回应方 0');

  // 4.3 合作 × 伪装：伪装方 +5，发布方 0
  const r3 = mk(3, false);
  plugin.setup(r3, log);
  seat(r3, [1, 2, 8]);
  setHand(r3, 0, ['star_coop']);
  setHand(r3, 1, ['star_disg']);
  setHand(r3, 2, ['star_disg']);
  r3.players[0].df.energy = 4; r3.players[1].df.energy = 3;
  plugin.act(r3, r3.players[0].username, { type: 'broadcast', card: handOf(r3, 0)[0].uid, target: 2 }, log);
  plugin.act(r3, r3.players[1].username, { type: 'respond', card: handOf(r3, 1)[0].uid }, log);
  eq(r3.players[0].df.energy, 4, '合作 × 伪装：发布方 0');
  eq(r3.players[1].df.energy, 8, '合作 × 伪装：伪装方 +5');

  // 4.4 无人回应：+1
  const r4 = mk(3, false);
  plugin.setup(r4, log);
  seat(r4, [1, 2, 8]);
  setHand(r4, 0, ['ftl_coop']);
  setHand(r4, 1, ['star_coop']);
  setHand(r4, 2, ['star_coop']);
  r4.players[0].df.energy = 2;
  plugin.act(r4, r4.players[0].username, { type: 'broadcast', card: handOf(r4, 0)[0].uid, target: 7 }, log);
  eq(r4.game.phase, 'action', '没人能回应时立刻结算');
  eq(r4.players[0].df.energy, 3, '官方：背面打出不扣费，无人回应只 +1（2+1=3）');
  ok(!plugin.view(r4, r4.players[1].username).visual.events.some(e => /超距/.test(e.text)), '战报不写广播档位');

  // 4.5 监听基地：可以不回应
  const r5 = mk(3, false);
  plugin.setup(r5, log);
  seat(r5, [1, 2, 8]);
  setHand(r5, 0, ['star_coop']);
  setHand(r5, 1, ['star_coop']);
  setHand(r5, 2, ['star_coop']);
  giveBuild(r5, 1, 'listener');
  r5.players[0].df.energy = 4;
  plugin.act(r5, r5.players[0].username, { type: 'broadcast', card: handOf(r5, 0)[0].uid, target: 2 }, log);
  const v5 = plugin.view(r5, r5.players[1].username).visual;
  ok(v5.broadcast.my.mandatory === false && v5.broadcast.my.canDecline === true, '监听基地免强制回应');
  plugin.act(r5, r5.players[1].username, { type: 'respond', card: null }, log);
  eq(r5.game.phase, 'action', '拒绝回应后结算');
  eq(r5.players[0].df.energy, 5, '无人回应：发布者 +1');

  // 4.6 多人回应：发布者挑选，未选中者收回广播牌（能量不变）
  const r6 = mk(3, false);
  plugin.setup(r6, log);
  seat(r6, [5, 5, 5]);   // 都在太阳系？不允许重复，改用相邻
  seat(r6, [5, 3, 7]);   // 5 号发出，3 与 7 都在 1 格内
  setHand(r6, 0, ['star_coop']);
  setHand(r6, 1, ['star_disg']);
  setHand(r6, 2, ['star_coop']);
  r6.players[0].df.energy = 4; r6.players[1].df.energy = 3; r6.players[2].df.energy = 3;
  plugin.act(r6, r6.players[0].username, { type: 'broadcast', card: handOf(r6, 0)[0].uid, target: 7 }, log);
  const c2 = plugin.view(r6, r6.players[1].username).visual;
  const c3 = plugin.view(r6, r6.players[2].username).visual;
  ok(c2.broadcast.my && c3.broadcast.my, '3 号与 7 号星系的主人都可回应（越距无效）');
  // 3 号星系离目标 1 格 → 可回应；7 号星系就是目标 → 强制回应
  ok(c3.broadcast.my.mandatory === true, '目标星系主人强制回应');
  plugin.act(r6, r6.players[1].username, { type: 'respond', card: handOf(r6, 1)[0].uid }, log);
  plugin.act(r6, r6.players[2].username, { type: 'respond', card: handOf(r6, 2)[0].uid }, log);
  eq(r6.game.broadcast.stage, 'choosing', '两个回应者进入挑选阶段');
  const castView = plugin.view(r6, r6.players[0].username).visual;
  ok(castView.broadcast.responders.length === 2, '发布者看到 2 个回应者');
  ok(castView.broadcast.responders.every(r => r.key === undefined), '挑选前不泄漏回应者牌面');
  throws(() => plugin.act(r6, r6.players[1].username, { type: 'choose', target: 1 }, log), '只有发布者可以挑选');
  plugin.act(r6, r6.players[0].username, { type: 'choose', target: 1 }, log);   // 发布者是合作面，选到伪装回应者
  eq(r6.players[0].df.energy, 4, '合作 × 伪装：发布方 +0');
  eq(r6.players[1].df.energy, 8, '伪装回应者 +5');
  eq(r6.players[2].df.energy, 3, '官方：未选中者收回广播牌，能量不变');
  eq(handOf(r6, 2).length, 1, '未选中者的广播牌拿回手牌');
}

/* ---------- 5. 打击：飞行、命中、奖励、死亡后继续飞 ---------- */
{
  const room = mk(3, false);
  plugin.setup(room, log);
  seat(room, [1, 2, 8]);
  setHand(room, 0, ['nuke']);
  setHand(room, 1, ['star_coop']);
  setHand(room, 2, ['star_coop']);
  room.players[0].df.energy = 4;
  const A = room.players[0].df, B = room.players[1].df, C = room.players[2].df;
  plugin.act(room, room.players[0].username, { type: 'strike', card: handOf(room, 0)[0].uid, target: 2 }, log);
  eq(A.energy, 0, '热核 4 费');
  eq(room.game.strikes.length, 1, '打击进入飞行');
  eq(room.game.strikes[0].required, 1, '1-2 距离 1 回合');
  const cv = plugin.view(room, room.players[2].username).visual;
  eq(cv.strikes[0].target, null, '别人看不到打击目标');
  eq(cv.strikes[0].required, null, '别人看不到飞行回合数（会暴露发起者坐标）');
  const av = plugin.view(room, room.players[0].username).visual;
  eq(av.strikes[0].target, 2, '发起者看得到自己的打击目标');
  eq(av.strikes[0].turnsLeft, 1, '发起者知道还要几回合');
  // 航程 1：A 结束，B、C 走完一圈，回到 A 开始时抵达
  next(room, 0); next(room, 1); next(room, 2);
  eq(room.state.turn, 0, '轮到 A');
  eq(room.game.strikes.length, 0, '抵达后结算');
  eq(B.alive, false, '无防御被热核命中：文明毁灭');
  eq(A.energy, 7, '新回合生产 +1，再拿击杀奖励：剩余 2 个文明 × 3 = 6');
  eq(room.game.result, null, '还有 2 个文明，对局继续');
}

/* ---------- 6. 防御：掩体挡热核与光粒、光粒毁恒星、湮灭毁建筑 ---------- */
{
  // 6.1 掩体挡热核
  const room = mk(3, false);
  plugin.setup(room, log);
  seat(room, [1, 2, 8]);
  setHand(room, 0, ['nuke']);
  setHand(room, 1, ['star_coop']);
  setHand(room, 2, ['star_coop']);
  giveBuild(room, 1, 'bunker');
  room.players[0].df.energy = 4;
  plugin.act(room, room.players[0].username, { type: 'strike', card: handOf(room, 0)[0].uid, target: 2 }, log);
  next(room, 0); next(room, 1); next(room, 2);
  ok(room.players[1].df.alive === true, '掩体星环挡下热核');
  eq(room.players[0].df.energy, 1, '被挡下没有清场奖励（只剩新回合生产 +1）');
  eq(room.game.markers[2].black, undefined, '热核不毁恒星');

  // 6.2 光粒：即使被掩体挡下，恒星仍被毁灭 → 太阳能阵列失效
  const r2 = mk(3, false);
  plugin.setup(r2, log);
  seat(r2, [1, 2, 8]);
  setHand(r2, 0, ['photoid']);
  setHand(r2, 1, ['star_coop']);
  setHand(r2, 2, ['star_coop']);
  giveBuild(r2, 1, 'bunker');
  giveBuild(r2, 1, 'solar');
  eq(plugin.incomeOf(r2, 1).gain, 2, '太阳能生效时产能 +2');
  r2.players[0].df.energy = 6;
  plugin.act(r2, r2.players[0].username, { type: 'strike', card: handOf(r2, 0)[0].uid, target: 2 }, log);
  next(r2, 0); next(r2, 1); next(r2, 2);
  ok(r2.players[1].df.alive === true, '光粒被掩体（防 2 ≥ 等级 2）挡下');
  ok(r2.game.markers[2].black === true, '光粒无论是否被防住都毁灭恒星');
  eq(plugin.incomeOf(r2, 1).gain, 1, '恒星毁灭后太阳能失效，只剩基础 +1');

  // 6.2b 量子幽灵挡光粒：存活但弃置所有建设牌，恒星仍被毁
  const r2b = mk(3, false);
  plugin.setup(r2b, log);
  seat(r2b, [1, 2, 8]);
  setHand(r2b, 0, ['photoid']);
  setHand(r2b, 1, ['star_coop']);
  setHand(r2b, 2, ['star_coop']);
  giveBuild(r2b, 1, 'ghost');
  giveBuild(r2b, 1, 'fusion');
  r2b.players[0].df.energy = 6;
  plugin.act(r2b, r2b.players[0].username, { type: 'strike', card: handOf(r2b, 0)[0].uid, target: 2 }, log);
  next(r2b, 0); next(r2b, 1); next(r2b, 2);
  ok(r2b.players[1].df.alive === true, '量子幽灵挡下光粒（防 3 ≥ 等级 2）');
  eq(r2b.players[1].df.build.length, 0, '官方：量子幽灵存活但弃置所有建设牌');
  ok(r2b.game.markers[2].black === true, '恒星仍被光粒摧毁');

  // 6.3 湮灭：量子幽灵保命，但建筑全毁
  const r3 = mk(3, false);
  plugin.setup(r3, log);
  seat(r3, [1, 2, 8]);
  setHand(r3, 0, ['annihilate']);
  setHand(r3, 1, ['star_coop']);
  setHand(r3, 2, ['star_coop']);
  giveBuild(r3, 1, 'ghost');
  giveBuild(r3, 1, 'fusion');
  r3.players[0].df.energy = 8;
  plugin.act(r3, r3.players[0].username, { type: 'strike', card: handOf(r3, 0)[0].uid, target: 2 }, log);
  next(r3, 0); next(r3, 1); next(r3, 2);
  ok(r3.players[1].df.alive === true, '量子幽灵挡下湮灭（防 3 ≥ 等级 3）');
  eq(r3.players[1].df.build.length, 0, '湮灭会摧毁星系内全部建设牌');
  ok(r3.game.markers[2].black === true && r3.game.markers[2].purple === true, '湮灭留下黑 + 紫标记');

  // 6.4 掩体挡不住湮灭
  const r4 = mk(3, false);
  plugin.setup(r4, log);
  seat(r4, [1, 2, 8]);
  setHand(r4, 0, ['annihilate']);
  setHand(r4, 1, ['star_coop']);
  setHand(r4, 2, ['star_coop']);
  giveBuild(r4, 1, 'bunker');
  r4.players[0].df.energy = 8;
  plugin.act(r4, r4.players[0].username, { type: 'strike', card: handOf(r4, 0)[0].uid, target: 2 }, log);
  next(r4, 0); next(r4, 1); next(r4, 2);
  eq(r4.players[1].df.alive, false, '掩体（防 2）挡不住等级 3 的湮灭');

  // 6.5 科技锁死：立即生效，只拆建筑
  const r5 = mk(3, false);
  plugin.setup(r5, log);
  seat(r5, [1, 2, 8]);
  setHand(r5, 0, ['lock']);
  setHand(r5, 1, ['star_coop', 'solar']);
  setHand(r5, 2, ['star_coop']);
  giveBuild(r5, 1, 'bunker');
  r5.players[0].df.energy = 4;
  plugin.act(r5, r5.players[0].username, { type: 'strike', card: handOf(r5, 0)[0].uid, target: 2 }, log);
  ok(r5.players[1].df.alive === true, '科技锁死不伤人');
  eq(r5.players[1].df.build.length, 0, '科技锁死拆掉全部建设牌');
  eq(handOf(r5, 1).length, 2, '科技锁死不动手牌');
  eq(r5.players[1].df.energy, 3, '科技锁死不扣目标能量');
  eq(r5.game.strikes.length, 0, '科技锁死立即结算，不进入飞行');
  eq(r5.game.discardCurrent.find(d => d.key === 'lock').targetGalaxy, 2, '科技锁死落点公开在弃牌堆');
}

/* ---------- 7. 降维打击：不可防御、红标记、击杀奖励 ---------- */
{
  const room = mk(3, false);
  plugin.setup(room, log);
  seat(room, [4, 3, 8]);   // A 在 4 号、B 在 3 号：距离 1
  setHand(room, 0, ['dimension']);
  setHand(room, 1, ['star_coop']);
  setHand(room, 2, ['star_coop']);
  giveBuild(room, 1, 'ghost');
  giveBuild(room, 1, 'bunker');
  room.players[0].df.energy = 10;
  plugin.act(room, room.players[0].username, { type: 'strike', card: handOf(room, 0)[0].uid, target: 3 }, log);
  next(room, 0); next(room, 1); next(room, 2);
  eq(room.players[1].df.alive, false, '降维不可防御：量子幽灵 + 掩体也保不住');
  ok(room.game.markers[3].red === true, '降维留下红标记');
  eq(room.players[0].df.energy, 7, '新回合生产 +1 + 击杀奖励 2 × 3');
}

/* ---------- 8. 光速飞船：被致命命中时弃全部建设与能量、随机跃迁 ---------- */
{
  const room = mk(3, false);
  plugin.setup(room, log);
  seat(room, [1, 2, 8]);
  setHand(room, 1, ['lightship', 'solar']);
  setHand(room, 0, ['nuke']);
  setHand(room, 2, ['star_coop']);
  room.players[0].df.energy = 4;
  room.players[1].df.energy = 10;
  giveBuild(room, 1, 'fusion');
  const oldGal = room.players[1].df.galaxy;
  plugin.act(room, room.players[0].username, { type: 'strike', card: handOf(room, 0)[0].uid, target: 2 }, log);
  next(room, 0); next(room, 1); next(room, 2);   // 回到 A：打击抵达
  ok(!!room.game.escapePending, '有光速飞船时停下来等决定');
  eq(room.game.phase, 'escape', '进入光速飞船待决阶段');
  const va = plugin.view(room, room.players[0].username).visual;
  const vb = plugin.view(room, room.players[1].username).visual;
  eq(va.escape.mine, false, '别人不能替被打者决定');
  eq(vb.escape.mine, true, '被打者看到自己的决定');
  throws(() => plugin.act(room, room.players[0].username, { type: 'end' }, log), '待决时不能做别的');
  const shipUid = room.game.escapePending.cardUid;
  plugin.act(room, room.players[1].username, { type: 'escape', use: true }, log);
  ok(room.players[1].df.alive === true, '启动光速飞船后存活');
  ok(room.players[1].df.galaxy !== oldGal, '跃迁到新的星系');
  ok(room.players[1].df.galaxy !== 1 && room.players[1].df.galaxy !== 8, '跃迁到无主星系');
  eq(room.players[1].df.energy, 0, '启动光速飞船丢掉全部能量');
  eq(room.players[1].df.build.length, 0, '启动光速飞船弃掉全部建设');
  ok(room.players[1].df.lightshipUsed === true, '光速飞船只能启动一次');
  ok(!handOf(room, 1).some(c => c.uid === shipUid), '启动用的光速飞船牌被弃置');
  eq(room.state.turn, 0, '被打断的回合接回发起者');
  eq(room.game.phase, 'action', '回合继续');
  eq(room.players[0].df.energy, 1, '目标逃跑：只有新回合生产 +1，没有清场奖励');

  // 放弃 → 按被命中处理
  const r2 = mk(3, false);
  plugin.setup(r2, log);
  seat(r2, [1, 2, 8]);
  setHand(r2, 0, ['nuke']);
  setHand(r2, 1, ['lightship']);
  r2.players[0].df.energy = 4; r2.players[1].df.energy = 10;
  plugin.act(r2, r2.players[0].username, { type: 'strike', card: handOf(r2, 0)[0].uid, target: 2 }, log);
  next(r2, 0); next(r2, 1); next(r2, 2);
  // 此时轮到 A 的回合刚开始，光速飞船待决
  plugin.act(r2, r2.players[1].username, { type: 'escape', use: false }, log);
  eq(r2.players[1].df.alive, false, '放弃启动光速飞船：被消灭');
  eq(r2.players[0].df.energy, 7, '击杀奖励照给（+ 新回合生产 1）');
  eq(r2.game.phase, 'action', '回合继续');
  eq(r2.state.turn, 0, '回到发起者回合');
}

/* ---------- 9. 已毁灭文明的打击继续飞行 ---------- */
{
  const room = mk(3, false);
  plugin.setup(room, log);
  seat(room, [4, 3, 8]);   // A@4, B@3, C@8（4-3 相邻）
  setHand(room, 0, ['annihilate']);
  setHand(room, 1, ['photoid']);
  setHand(room, 2, ['star_coop']);
  room.players[0].df.energy = 8;
  room.players[1].df.energy = 6;
  // A 向 B（3 号星系，距离 1）发射湮灭
  plugin.act(room, room.players[0].username, { type: 'strike', card: handOf(room, 0)[0].uid, target: 3 }, log);
  next(room, 0);   // 轮到 B
  // B 在死前向 7 号星系（距离 1）发射光粒，然后结束回合
  plugin.act(room, room.players[1].username, { type: 'strike', card: handOf(room, 1)[0].uid, target: 7 }, log);
  next(room, 1);   // 轮到 C
  next(room, 2);   // 轮到 A：两枚打击同时抵达
  eq(room.players[1].df.alive, false, 'B 被湮灭击杀');
  eq(room.game.strikes.length, 0, '死者的光粒仍按计划飞完并结算');
  ok(room.game.markers[7].black === true, '死者遗留的光粒摧毁了 7 号星系恒星');
  eq(room.players[2].df.alive, true, 'C（8 号星系）安然无恙');
}

/* ---------- 10. 超时托管 ---------- */
{
  const room = mk(3, false);
  plugin.setup(room, log);
  seat(room, [1, 2, 8]);
  setHand(room, 0, ['star_coop']);
  setHand(room, 1, ['star_disg']);
  setHand(room, 2, ['star_coop']);
  room.players[0].df.energy = 4; room.players[1].df.energy = 3;
  plugin.act(room, room.players[0].username, { type: 'broadcast', card: handOf(room, 0)[0].uid, target: 2 }, log);
  const mv = plugin.timeoutMove(room);
  ok(mv && mv.action && mv.action.type === 'timeout', '广播超时返回自动结算');
  plugin.act(room, mv.by, mv.action, log);
  eq(room.game.phase, 'action', '超时后广播结算完毕');
  eq(room.players[1].df.energy, 8, '强制回应者超时按伪装面出牌（+5）');
  const mv2 = plugin.timeoutMove(room);
  ok(mv2 && mv2.action.type === 'end', '行动阶段超时：结束回合');
  plugin.act(room, mv2.by, mv2.action, log);
  eq(room.state.turn, 1, '超时行动可被正常执行并交棒');
}

/* ---------- 11. 全 AI 对局 3-6 人都能打完 ---------- */
{
  for (let n = 3; n <= 6; ++n) {
    let finished = 0, winners = 0;
    for (let t = 0; t < 4; ++t) {
      const room = mk(n, true);
      plugin.setup(room, log);
      plugin.runBots(room, log);
      if (room.status === 'finished') finished++;
      if (room.game.result && room.game.result.winner) winners++;
      if (t === 0) {
        const v = plugin.view(room, room.players[0].username);
        ok(v.uiSpec && v.visual && v.visual.game === 'dark_forest', `${n} 人局视图结构完整`);
      }
    }
    eq(finished, 4, `${n} 人纯 AI 对局 4/4 能结束`);
    ok(winners >= 3, `${n} 人局有胜者`);
  }
}

/* ---------- 12. 回合上限热寂 ---------- */
{
  const room = mk(3, false);
  plugin.setup(room, log);
  room.game.turnIndex = plugin.MAX_TURNS;
  room.players[0].df.energy = 99;
  next(room, 0);
  eq(room.status, 'finished', '回合上限触发终局');
  eq(room.game.result.winner, room.players[0].username, '热寂：能量最高者胜');
  ok(/热寂/.test(room.game.result.reason), '热寂原因写明');
}

/* ---------- 13. 弃牌堆归属：15 秒内可见，之后完全匿名（官方网页版规则） ---------- */
{
  const room = mk(3, false);
  plugin.setup(room, log);
  seat(room, [1, 2, 8]);
  setHand(room, 0, ['star_coop', 'nuke']);
  room.players[0].df.energy = 4;
  plugin.act(room, room.players[0].username, { type: 'discard', card: handOf(room, 0).find(c => c.key === 'star_coop').uid }, log);
  const v1 = plugin.view(room, room.players[1].username).visual;
  ok(v1.discard.last.some(d => d.key === 'star_coop' && d.ownerVisible === true && d.ownerName === '玩家0'), '刚弃置 15 秒内看得到是谁弃的');
  room.game.discardLast.forEach(d => { d.at = Date.now() - 20000; });
  const v2 = plugin.view(room, room.players[1].username).visual;
  ok(v2.discard.last.every(d => !d.ownerVisible && d.ownerName === undefined), '15 秒后弃牌堆列表完全匿名');
  ok(v2.discard.last.some(d => d.key === 'star_coop'), '匿名后牌名与类型仍公开');
}

console.log(`PASS ${pass} 项三体·黑暗森林（官方规则）断言`);

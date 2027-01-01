'use strict';
/* ============================================================
 * 三体·黑暗森林 —— 规则插件（自研实现）
 *
 * 数据依据（公开的客观规则与数值，不复制任何第三方代码）：
 *   · 星图：9 个星系、12 条航线，最短路距离决定广播射程与打击飞行回合
 *   · 牌库 64 张：广播 28 / 打击 14 / 建设 22
 *   · 开局：每人随机 1 个星系作母星（仅自己可见），能量 3，手牌 4
 *   · 回合：生产（+1 能量 + 产能建筑）→ 行动（任意张牌，或弃牌即交棒）→ 补给（补至 4 张）
 *
 * 服务端权威：别人的坐标、手牌、未翻开的广播牌一律不下发。
 * 玩家运行时状态挂在座位对象 seat.df 上（座位被 AI 接管时原样保留）。
 * ============================================================ */

const INF = 99;
const MAX_TURNS = 240;
const HAND_SIZE = 4;
const START_ENERGY = 3;
const BROADCAST_WAIT = 28000;   // 广播收集回应上限
const CHOOSE_WAIT = 15000;      // 发布者挑选回应者上限
const ESCAPE_WAIT = 25000;      // 光速飞船决定上限

const GALAXIES = [1, 2, 3, 4, 5, 6, 7, 8, 9];

const GALAXY_NAMES = {
  1: '187J3X1', 2: 'DX3906', 3: '波江座ε', 4: '巴纳德星', 5: '太阳系',
  6: '半人马座α', 7: '参宿四', 8: '天狼星', 9: '天鹅座α'
};

/* 星图坐标（620×470）：
 *   2 —— 6 —— 8
 *   |    |    |
 *   1    5    9
 *   |   / \  /
 *   4 — 3    7
 */
const GALAXY_POS = {
  2: { x: 170, y: 84 },  6: { x: 322, y: 100 }, 8: { x: 478, y: 84 },
  1: { x: 96,  y: 228 }, 5: { x: 316, y: 242 }, 9: { x: 540, y: 234 },
  4: { x: 170, y: 382 }, 3: { x: 334, y: 408 }, 7: { x: 478, y: 370 }
};

const LINKS = [
  [1, 2], [1, 4], [2, 6], [3, 4], [3, 7], [4, 5],
  [5, 6], [5, 7], [5, 9], [6, 8], [7, 9], [8, 9]
];
const ADJ = {};
LINKS.forEach(([a, b]) => {
  (ADJ[a] = ADJ[a] || []).push(b);
  (ADJ[b] = ADJ[b] || []).push(a);
});

const _distCache = {};
function gdist(a, b) {
  a = Number(a); b = Number(b);
  if (a === b) return 0;
  const key = a < b ? a + ':' + b : b + ':' + a;
  if (_distCache[key] !== undefined) return _distCache[key];
  const seen = { [a]: true };
  let frontier = [a], d = 0;
  while (frontier.length) {
    d++;
    const next = [];
    for (const cur of frontier) {
      for (const nb of (ADJ[cur] || [])) {
        if (nb === b) { _distCache[key] = d; return d; }
        if (!seen[nb]) { seen[nb] = true; next.push(nb); }
      }
    }
    frontier = next;
  }
  _distCache[key] = INF;
  return INF;
}

/* ---------------- 卡牌表（64 张） ---------------- */
const CARDS = {
  /* 广播牌 28 张：射程 1 / 2 / ∞，正面合作、反面伪装 */
  star_coop:   { name: '恒星广播·合作', short: '恒星·合作', type: 'broadcast', face: 'coop', cost: 0, dist: 1,   count: 9, desc: '射程 1 格，合作面；指定星系 1 格内的玩家可回应，翻牌后暴露发布者距目标 ≤1' },
  star_disg:   { name: '恒星广播·伪装', short: '恒星·伪装', type: 'broadcast', face: 'disg', cost: 0, dist: 1,   count: 5, desc: '射程 1 格，伪装面；伪装抓合作各得 5，双伪装无收益' },
  cosmic_coop: { name: '宇宙广播·合作', short: '宇宙·合作', type: 'broadcast', face: 'coop', cost: 1, dist: 2,   count: 6, desc: '射程 2 格，合作面；翻牌后暴露发布者距目标 ≤2' },
  cosmic_disg: { name: '宇宙广播·伪装', short: '宇宙·伪装', type: 'broadcast', face: 'disg', cost: 1, dist: 2,   count: 4, desc: '射程 2 格，伪装面' },
  ftl_coop:    { name: '超距广播·合作', short: '超距·合作', type: 'broadcast', face: 'coop', cost: 2, dist: INF, count: 2, desc: '射程 ∞，任意星系，不暴露距离；合作面' },
  ftl_disg:    { name: '超距广播·伪装', short: '超距·伪装', type: 'broadcast', face: 'disg', cost: 2, dist: INF, count: 2, desc: '射程 ∞，任意星系；伪装面' },

  /* 打击牌 14 张 */
  lock:       { name: '科技锁死', short: '科技锁死', type: 'strike', cost: 4,  level: INF, count: 2, immediate: true, disableBuilds: true, desc: '立即生效：拆掉目标星系里玩家全部的已建卡牌（不伤人、不扣能量、不动手牌）' },
  nuke:       { name: '热核打击', short: '热核',     type: 'strike', cost: 4,  level: 1,   count: 4, desc: '等级 1，抵达后摧毁星系（掩体星环可挡下）' },
  photoid:    { name: '光粒打击', short: '光粒',     type: 'strike', cost: 6,  level: 2,   count: 4, destroyStar: true, desc: '等级 2，无论是否被防住，恒星都被摧毁（太阳能阵列/戴森球失效）' },
  annihilate: { name: '湮灭打击', short: '湮灭',     type: 'strike', cost: 8,  level: 3,   count: 2, destroyStar: true, destroyBuilds: true, desc: '等级 3，恒星与全部已建卡牌都被摧毁；量子幽灵可保命' },
  dimension:  { name: '降维打击', short: '降维',     type: 'strike', cost: 10, level: INF, count: 2, destroyStar: true, destroyBuilds: true, destroyGalaxy: true, desc: '等级 ∞，不可防御，摧毁目标星系及其中的所有玩家' },

  /* 建设牌 22 张 */
  solar:      { name: '太阳能阵列', short: '太阳能阵列', type: 'build', cost: 2,  count: 4, income: 1, starDependent: true,  desc: '每回合生产 +1；依赖恒星，恒星被毁即失效' },
  fusion:     { name: '聚变反应堆', short: '聚变堆',     type: 'build', cost: 3,  count: 4, income: 1, starDependent: false, desc: '每回合生产 +1；不依赖恒星' },
  dyson:      { name: '戴森球',     short: '戴森球',     type: 'build', cost: 6,  count: 2, income: 3, starDependent: true,  onePerPlayer: true, desc: '每回合生产 +3；依赖恒星；每个星系全场只能建造 1 个（绑定建造时所在星系）' },
  antimatter: { name: '反物质引擎', short: '反物质',     type: 'build', cost: 6,  count: 2, income: 2, starDependent: false, desc: '每回合生产 +2；不依赖恒星' },
  bunker:     { name: '掩体星环',   short: '掩体星环',   type: 'build', cost: 6,  count: 4, defense: 2, desc: '可在等级 ≤2 的打击中保命（只保人，不保星系，也不保其它建筑）' },
  ghost:      { name: '量子幽灵',   short: '量子幽灵',   type: 'build', cost: 8,  count: 2, defense: 3, desc: '可在等级 ≤3 的打击中保命' },
  lightship:  { name: '光速飞船',   short: '光速飞船',   type: 'build', cost: 10, count: 2, escape: true, desc: '不能建造：被致命打击命中时可弃掉全部建筑与能量，随机跃迁到空星系（只能启动一次）' },
  listener:   { name: '监听基地',   short: '监听基地',   type: 'build', cost: 2,  count: 2, noResponse: true, desc: '所在星系被广播时，可以不回应（免强制回应）' }
};

const CARD_ICON = {
  star_coop: '📡', star_disg: '📡', cosmic_coop: '📡', cosmic_disg: '📡', ftl_coop: '📡', ftl_disg: '📡',
  lock: '🔒', nuke: '☢️', photoid: '✨', annihilate: '💥', dimension: '🕳️',
  solar: '🔆', fusion: '⚛️', dyson: '🌐', antimatter: '🔋', bunker: '🛡️', ghost: '👻', lightship: '🚀', listener: '📻'
};

const STAR_DEAD_MARK = 'black';   // 恒星毁灭
const GALAXY_ERASED = 'red';      // 降维清除

function cardView(key) {
  const d = CARDS[key] || {};
  return {
    key,
    name: d.name || key,
    short: d.short || d.name || key,
    icon: CARD_ICON[key] || '🃏',
    type: d.type || '',
    face: d.face || null,
    cost: d.cost || 0,
    dist: d.dist === undefined ? null : d.dist,
    level: d.level === undefined ? null : d.level,
    income: d.income || 0,
    defense: d.defense || 0,
    escape: !!d.escape,
    noResponse: !!d.noResponse,
    starDependent: !!d.starDependent,
    onePerPlayer: !!d.onePerPlayer,
    immediate: !!d.immediate,
    desc: d.desc || ''
  };
}

function buildDeck() {
  const out = [];
  Object.keys(CARDS).forEach(key => {
    const n = CARDS[key].count || 0;
    for (let i = 0; i < n; i++) out.push(key);
  });
  return out;
}

/* ---------------- 小工具 ---------------- */
function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; --i) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
  }
  return arr;
}
function galName(g) { return g + ' 号星系（' + (GALAXY_NAMES[g] || '?') + '）'; }
function gname(g) { return GALAXY_NAMES[g] || (g + ' 号星系'); }
function faceCn(f) { return f === 'coop' ? '合作' : '伪装'; }
function seatOf(room, username) {
  return (room.players || []).findIndex(p => p.username === username);
}
function aliveCount(room) {
  return room.players.filter(p => p.df && p.df.alive).length;
}
function pushLog(room, text, kind) {
  const g = room.game;
  if (!g) return;
  g.events.push({ turn: g.turnIndex, round: g.round, text, kind: kind || 'info' });
  if (g.events.length > 120) g.events.splice(0, g.events.length - 120);
}
function markActed(g) {
  g.actionCount = (g.actionCount || 0) + 1;
  g.discardUsed = true;   // 出过牌就不能再弃牌，弃牌只能作为本回合唯一动作
}

/* ---------------- 弃牌堆 / 牌库 ---------------- */
function discardAdd(room, card, ownerIdx, tag, extra) {
  const g = room.game;
  g.batchSeq = (g.batchSeq || 0) + 1;
  const entry = {
    uid: card.uid, key: card.key, ownerIdx, tag: tag || 'discard',
    batch: g.batchSeq, turn: g.turnIndex, at: Date.now()
  };
  if (extra && extra.targetGalaxy != null) entry.targetGalaxy = extra.targetGalaxy;
  g.discardCurrent.push(entry);
}
function discardAllBuilds(room, p) {
  const d = p.df;
  const moved = d.build.splice(0, d.build.length);
  moved.forEach(c => discardAdd(room, c, room.players.indexOf(p), 'discard'));
  return moved.length;
}
function drawCard(room) {
  const g = room.game;
  if (!g.deck.length) {
    if (!g.discardCurrent.length) return null;
    const pool = g.discardCurrent.splice(0, g.discardCurrent.length);
    g.deck = shuffle(pool.map(e => ({ uid: e.uid, key: e.key })));
    pushLog(room, `牌库用尽：${g.deck.length} 张弃牌洗回牌库`, 'system');
  }
  return g.deck.pop() || null;
}
function refillHand(room, p) {
  let n = 0;
  while (p.df.hand.length < HAND_SIZE) {
    const c = drawCard(room);
    if (!c) break;
    p.df.hand.push(c);
    n++;
  }
  return n;
}
function rollDiscard(room) {
  const g = room.game;
  if (g.discardLast.length) {
    g.discardLast.forEach(e => g.deck.push({ uid: e.uid, key: e.key }));
    shuffle(g.deck);
  }
  g.discardLast = g.discardCurrent;
  g.discardCurrent = [];
}

/* ---------------- 产能 ---------------- */
function incomeOf(room, idx) {
  const p = room.players[idx];
  if (!p || !p.df || !p.df.alive) return { gain: 0, detail: [] };
  const g = room.game;
  const dead = !!(g.markers[p.df.galaxy] && g.markers[p.df.galaxy][STAR_DEAD_MARK]);
  let gain = 1;
  const detail = [];
  (p.df.build || []).forEach(b => {
    const def = CARDS[b.key];
    if (!def || !def.income) return;
    if (def.starDependent && dead) return;
    gain += def.income;
    detail.push(def.short + ' +' + def.income);
  });
  return { gain, detail };
}

/* ---------------- 开局 ---------------- */
function setup(room, log) {
  const n = room.players.length;
  const homes = shuffle(GALAXIES.slice()).slice(0, n);
  let seq = 0;
  const deck = shuffle(buildDeck()).map(k => ({ uid: ++seq, key: k }));

  room.players.forEach((seat, i) => {
    seat.df = {
      galaxy: homes[i],
      energy: START_ENERGY,
      hand: [],
      build: [],
      alive: true,
      lightshipUsed: false,
      eliminatedTurn: null
    };
  });

  room.game = {
    phase: 'action',
    round: 1,
    turnIndex: 1,
    deck,
    discardCurrent: [],
    discardLast: [],
    markers: {},
    broadcast: null,
    escapePending: null,
    strikes: [],
    events: [],
    uidSeq: seq,
    batchSeq: 0,
    actionCount: 0,
    discardUsed: false,
    botActs: 0,
    deadTickRound: 0,
    suspicious: {},
    result: null
  };
  GALAXIES.forEach(gx => { room.game.markers[gx] = {}; });

  room.players.forEach(p => {
    for (let k = 0; k < HAND_SIZE; k++) {
      const c = drawCard(room);
      if (c) p.df.hand.push(c);
    }
  });

  room.state.turn = 0;
  room.state.round = 1;

  pushLog(room, `对局开始：${n} 个文明在 9 个星系中各自抽到了母星（坐标保密），牌库 ${deck.length} 张。`, 'system');
  log(`三体·黑暗森林开局：${n} 位玩家，每人秘密抽取母星，初始能量 ${START_ENERGY}、手牌 ${HAND_SIZE} 张。`);
  log('回合流程：生产（+1 能量 + 产能建筑）→ 行动（出任意张牌，或弃牌交棒）→ 补给（补手牌至 4 张）。');
  beginTurn(room, log);
}

/* ---------------- 回合调度 ---------------- */
function beginTurn(room, log) {
  const g = room.game;
  if (g.phase === 'ended') return;
  const idx = room.state.turn;
  const p = room.players[idx];
  if (!p || !p.df) return;
  if (!p.df.alive) return advanceSeat(room, log);

  g.broadcast = null;
  g.actionCount = 0;
  g.discardUsed = false;
  g.botActs = 0;
  g.phase = 'action';

  tickStrikes(room, idx, log);
  if (g.phase === 'ended') return;
  tickDeadStrikes(room, log);
  if (g.phase === 'ended') return;

  if (!p.df.alive) return advanceSeat(room, log);
  if (g.escapePending) { g.phase = 'escape'; g.escapePending.resume = 'begin'; return; }
  runTurnStart(room, log);
}

/** 生产阶段 + 进入行动阶段（光速飞船决定完会回到这里接着走） */
function runTurnStart(room, log) {
  const g = room.game;
  const idx = room.state.turn;
  const p = room.players[idx];
  const inc = incomeOf(room, idx);
  p.df.energy += inc.gain;
  g.phase = 'action';
  pushLog(room, `⚡ ${p.name} 进入回合：能量 +${inc.gain}${inc.detail.length ? '（' + inc.detail.join('、') + '）' : ''} → ${p.df.energy}`, 'prod');
  return g.phase;
}

function advanceSeat(room, log) {
  const g = room.game;
  if (g.phase === 'ended') return;
  if (aliveCount(room) <= 1) return endGame(room, log);
  const prevSeat = room.state.turn;
  let next = prevSeat, guard = 0;
  do {
    next = (next + 1) % room.players.length;
    guard++;
  } while (!(room.players[next] && room.players[next].df && room.players[next].df.alive) && guard < room.players.length * 2 + 2);
  if (aliveCount(room) <= 1) return endGame(room, log);
  if (next <= prevSeat) { g.round = (g.round || 1) + 1; room.state.round = g.round; }
  g.turnIndex++;
  room.state.turn = next;
  beginTurn(room, log);
}

/* ---------------- 打击推进 / 结算 ---------------- */
function tickStrikes(room, seatIdx, log) {
  const g = room.game;
  const due = [];
  g.strikes.forEach(st => {
    if (st.resolved || st.casterIdx !== seatIdx) return;
    st.progress++;
    if (st.progress >= st.required) due.push(st);
  });
  for (const st of due) {
    if (g.escapePending || g.phase === 'ended') break;
    resolveStrike(room, st, log);
  }
}

function tickDeadStrikes(room, log) {
  const g = room.game;
  const round = g.round || 0;
  if (g.deadTickRound === round) return;
  g.deadTickRound = round;
  const due = [];
  g.strikes.forEach(st => {
    if (st.resolved) return;
    const owner = room.players[st.casterIdx];
    if (!owner || !owner.df || owner.df.alive) return;   // 活人有自己的回合
    if (st.createdAtTurn === g.turnIndex) return;
    st.progress++;
    if (st.progress >= st.required) due.push(st);
  });
  for (const st of due) {
    if (g.escapePending || g.phase === 'ended') break;
    resolveStrike(room, st, log);
  }
}

function applyGalaxyEffects(room, st, def, log) {
  const g = room.game;
  const gx = st.target;
  if (def.destroyStar) {
    g.markers[gx][STAR_DEAD_MARK] = true;
    pushLog(room, `💀 ${gname(gx)} 的恒星被毁灭，依赖恒星的产能失效。`, 'hit');
  }
  if (def.destroyBuilds) {
    g.markers[gx].purple = true;
    room.players.forEach(p => { if (p.df && p.df.alive && p.df.galaxy === gx) discardAllBuilds(room, p); });
    pushLog(room, `🟣 ${gname(gx)} 被标记为湮灭（该星系的建设牌全部毁坏）。`, 'hit');
  }
  if (def.destroyGalaxy) {
    g.markers[gx][GALAXY_ERASED] = true;
    pushLog(room, `🕳️ ${gname(gx)} 被降维打击彻底清除。`, 'hit');
    log(`🕳️ ${gname(gx)} 被降维清除。`);
  }
}

function resolveStrike(room, st, log) {
  const g = room.game;
  const def = CARDS[st.key];
  st.resolved = true;

  const target = room.players.find(p => p.df && p.df.alive && p.df.galaxy === st.target);

  if (!target) {
    // 打空：只公布「什么打击抵达了什么星系」，不公布那里有没有人
    pushLog(room, `☄️ ${def.name} 抵达 ${gname(st.target)}。`, 'strike');
    applyGalaxyEffects(room, st, def, log);
    finishStrike(room, st, false, log);
    return;
  }

  if (def.disableBuilds) {
    const n = discardAllBuilds(room, target);
    pushLog(room, `🔒 ${target.name} 的 ${n} 张建设牌被科技锁死拆除（不伤人，不扣能量）。`, 'hit');
    log(`🔒 ${target.name} 被锁死，拆除 ${n} 张建设牌。`);
    finishStrike(room, st, false, log);
    return;
  }

  const defenders = target.df.build.filter(b => def.level !== INF && CARDS[b.key].defense >= def.level);
  const defended = defenders.length > 0;
  const wouldDie = !defended;

  // 致命一击且对方手里有光速飞船、付得起：停下来等他决定
  if (wouldDie && !target.df.lightshipUsed) {
    const ship = target.df.hand.find(c => CARDS[c.key].escape);
    if (ship && target.df.energy >= CARDS[ship.key].cost) {
      g.escapePending = {
        strikeUid: st.uid,
        targetIdx: room.players.indexOf(target),
        cardUid: ship.uid,
        cardKey: ship.key,
        cost: CARDS[ship.key].cost,
        deadline: Date.now() + ESCAPE_WAIT,
        resume: 'action'
      };
      st.resolved = false;   // 等决定后再结算
      st.awaitingEscape = true;
      g.phase = 'escape';
      pushLog(room, `🚀 ${target.name} 手里有「光速飞船」——等待他决定是否启动`, 'strike');
      log(`🚀 ${target.name} 面临打击，等待决定是否启动光速飞船。`);
      return;
    }
  }

  if (defended) {
    const block = defenders.find(b => b.key !== 'ghost') || defenders[0];   // 优先用掩体星环挡，量子幽灵代价比它大
    pushLog(room, `🛡️ ${def.name} 抵达 ${gname(st.target)}，被「${CARDS[block.key].name}」挡下（人存活）。`, 'hit');
    log(`🛡️ ${target.name} 用「${CARDS[block.key].name}」挡下了 ${def.name}。`);
    applyGalaxyEffects(room, st, def, log);
    if (block.key === 'ghost') {
      // 官方卡面：量子幽灵「存活但弃置所有建设牌」
      const n = discardAllBuilds(room, target);
      if (n) pushLog(room, `👻 ${target.name} 靠量子幽灵保住了命，但全部建设牌被弃置。`, 'hit');
    }
    finishStrike(room, st, false, log);
  } else {
    pushLog(room, `💥 ${def.name} 抵达 ${gname(st.target)}：${target.name} 的文明被摧毁。`, 'kill');
    log(`💥 ${target.name} 被 ${def.name} 命中，文明毁灭（${gname(st.target)}）。`);
    eliminate(room, target, `被「${def.name}」命中`, log);
    applyGalaxyEffects(room, st, def, log);
    finishStrike(room, st, true, log);
  }
}

function finishStrike(room, st, killed, log) {
  const g = room.game;
  if (killed) {
    const caster = room.players[st.casterIdx];
    if (caster && caster.df && caster.df.alive) {
      const reward = aliveCount(room) * 3;
      if (reward > 0) {
        caster.df.energy += reward;
        pushLog(room, `💰 ${caster.name} 获得清场奖励 +${reward} 能量（剩余 ${aliveCount(room)} 个文明）`, 'reward');
      }
    }
  }
  g.strikes = g.strikes.filter(s => s !== st);
  const extra = CARDS[st.key].immediate ? { targetGalaxy: st.target } : null;
  discardAdd(room, { uid: st.uid, key: st.key }, st.casterIdx, 'discard', extra);
  checkVictory(room, log);
}

function eliminate(room, target, reason, log) {
  const g = room.game;
  if (!target.df.alive) return;
  target.df.alive = false;
  target.df.eliminatedTurn = g.turnIndex;
  pushLog(room, `☠️ ${target.name} 的文明被淘汰（${reason}），其已发射的打击仍会继续飞行。`, 'kill');
  log(`☠️ ${target.name} 出局（${reason}）。`);
  const hand = target.df.hand.splice(0, target.df.hand.length);
  hand.forEach(c => discardAdd(room, c, room.players.indexOf(target), 'discard'));
  discardAllBuilds(room, target);
}

function checkVictory(room, log) {
  const g = room.game;
  if (g.phase === 'ended') return;
  if (aliveCount(room) <= 1) endGame(room, log);
}

function endGame(room, log) {
  const g = room.game;
  if (g.phase === 'ended') return;
  const alive = room.players.filter(p => p.df && p.df.alive);
  const w = alive.length === 1 ? alive[0] : null;
  g.phase = 'ended';
  g.broadcast = null;
  g.escapePending = null;
  room.status = 'finished';
  g.result = {
    winner: w ? w.username : null,
    winnerName: w ? w.name : '无',
    winners: w ? [w.username] : [],
    reason: w ? '最后的幸存文明' : '所有文明同归于尽',
    text: w ? `${w.name} 成为黑暗森林最后的幸存者` : '所有文明同归于尽，黑暗森林重归寂静'
  };
  pushLog(room, `🏆 ${g.result.text}`, 'win');
  log(`🏆 ${g.result.text}（${g.result.reason}）`);
}

function forceEnd(room, reason, log) {
  const g = room.game;
  if (g.phase === 'ended') return;
  const alive = room.players.filter(p => p.df && p.df.alive);
  const best = alive.slice().sort((a, b) => b.df.energy - a.df.energy)[0] || null;
  g.phase = 'ended';
  g.broadcast = null;
  g.escapePending = null;
  room.status = 'finished';
  const why = reason || '回合上限';
  g.result = {
    winner: best ? best.username : null,
    winnerName: best ? best.name : '无',
    winners: best ? [best.username] : [],
    reason: `宇宙热寂（${why}）· 能量最高者胜出`,
    text: `${why}：${best ? best.name + ' 以能量最高胜出' : '无胜者'}`
  };
  pushLog(room, `🌑 ${g.result.text}`, 'win');
  log(`🌑 ${g.result.text}`);
}

/* ---------------- 回合行动 ---------------- */
function doBuild(room, i, action, log) {
  const g = room.game, p = room.players[i], d = p.df;
  const uid = Number(action.card);
  const k = d.hand.findIndex(c => c.uid === uid);
  if (k < 0) throw new Error('手牌里没有这张牌');
  const card = d.hand[k], def = CARDS[card.key];
  if (def.type !== 'build') throw new Error('这不是建设牌');
  if (def.escape) throw new Error('光速飞船不能建造，只能在遭到致命打击时选择启动');
  if (d.energy < def.cost) throw new Error(`能量不足（需要 ${def.cost}，当前 ${d.energy}）`);
  if (card.key === 'dyson') {
    // 官方卡面：每个星系只能建造 1 个（同一星系全场唯一，绑定建造时所在星系）
    const clash = room.players.some(q => q.df && q.df.alive && q.df.build.some(b => b.key === 'dyson' && b.galaxy === d.galaxy));
    if (clash) throw new Error(`每个星系全场只能建造 1 个戴森球（${gname(d.galaxy)} 已有）`);
    card.galaxy = d.galaxy;   // 仅服务端记录，不下发（避免泄露坐标）
  }
  d.hand.splice(k, 1);
  d.energy -= def.cost;
  d.build.push(card);
  pushLog(room, `🏗 ${p.name} 建造「${def.name}」（-${def.cost} 能量）`, 'build');
  markActed(g);
}

function doDemolish(room, i, action, log) {
  const g = room.game, p = room.players[i], d = p.df;
  const uid = Number(action.card);
  const k = d.build.findIndex(c => c.uid === uid);
  if (k < 0) throw new Error('建设区里没有这张牌');
  const card = d.build[k], def = CARDS[card.key];
  const refund = Math.floor((def.cost || 0) / 2);
  d.build.splice(k, 1);
  d.energy += refund;
  discardAdd(room, card, i, 'demolish');
  pushLog(room, `🧱 ${p.name} 拆除「${def.name}」，返还 ${refund} 能量`, 'build');
  markActed(g);
}

function doBroadcast(room, i, action, log) {
  const g = room.game, p = room.players[i], d = p.df;
  const uid = Number(action.card);
  const k = d.hand.findIndex(c => c.uid === uid);
  if (k < 0) throw new Error('手牌里没有这张牌');
  const card = d.hand[k], def = CARDS[card.key];
  if (def.type !== 'broadcast') throw new Error('这不是广播牌');
  if (d.energy < def.cost) throw new Error(`能量不足（需要 ${def.cost}，当前 ${d.energy}）`);
  const target = Number(action.target);
  if (!GALAXY_NAMES[target]) throw new Error('请选择有效的目标星系');
  const dd = gdist(d.galaxy, target);
  if (dd > def.dist) throw new Error(`超出广播射程（${gname(target)} 距你 ${dd} 格，本牌射程 ${def.dist === INF ? '∞' : def.dist}）`);

  // 候选回应者：手里真有可用广播牌且付得起的人才算
  const candidates = [];
  room.players.forEach((o, oi) => {
    if (oi === i || !o.df || !o.df.alive) return;
    const od = gdist(o.df.galaxy, target);
    const usable = o.df.hand.filter(c => {
      const bd = CARDS[c.key];
      return bd.type === 'broadcast' && od <= bd.dist && o.df.energy >= bd.cost;
    });
    if (!usable.length) return;
    const isTarget = o.df.galaxy === target;
    const hasListener = o.df.build.some(b => CARDS[b.key].noResponse);
    candidates.push({
      idx: oi,
      mandatory: isTarget && !hasListener,
      canDecline: isTarget && hasListener,
      options: usable.map(c => ({ uid: c.uid, key: c.key, face: CARDS[c.key].face }))
    });
  });

  d.hand.splice(k, 1);
  const now = Date.now();
  g.broadcast = {
    casterIdx: i,
    card: { uid: card.uid, key: card.key },
    cost: def.cost,
    target,
    candidates,
    responses: {},
    stage: 'collecting',
    createdAt: now,
    deadline: now + (candidates.length ? BROADCAST_WAIT : 4000),
    chooseDeadline: null
  };
  g.phase = 'broadcast';

  pushLog(room, `📡 ${p.name} 发布了广播 → ${gname(target)}`, 'broadcast');
  markActed(g);
  if (!candidates.length) resolveNoResponse(room, log);   // 没人能回应：立刻 +1
}

function responsesComplete(B) {
  if (!B) return false;
  return B.candidates.every(c => Object.prototype.hasOwnProperty.call(B.responses, c.idx));
}

function doRespond(room, i, action, log) {
  const g = room.game, B = g.broadcast;
  if (!B || B.stage !== 'collecting') throw new Error('当前没有在收集回应的广播');
  const cand = B.candidates.find(c => c.idx === i);
  if (!cand) throw new Error('你没有回应资格');
  if (Object.prototype.hasOwnProperty.call(B.responses, i)) throw new Error('你已经回应过了');

  const raw = action.card;
  if (raw === null || raw === undefined || raw === '') {
    if (cand.mandatory) throw new Error('你的星系就是广播目标，必须回应');
    B.responses[i] = null;
  } else {
    const uid = Number(raw);
    const opt = cand.options.find(o => o.uid === uid);
    if (!opt) throw new Error('这张牌不能用来回应这次广播');
    B.responses[i] = { uid: opt.uid, key: opt.key, face: opt.face };
  }
  if (responsesComplete(B)) finalizeBroadcast(room, log);
}

function doChoose(room, i, action, log) {
  const g = room.game, B = g.broadcast;
  if (!B || B.stage !== 'choosing') throw new Error('当前不在挑选回应者的阶段');
  if (B.casterIdx !== i) throw new Error('只有发布者可以挑选回应者');
  const target = Number(action.target);
  if (!B.responses[target]) throw new Error('该玩家没有回应');
  chooseResponder(room, target, log);
}

function finalizeBroadcast(room, log) {
  const g = room.game, B = g.broadcast;
  if (!B) return;
  const played = B.candidates.filter(c => B.responses[c.idx]);
  if (!played.length) { resolveNoResponse(room, log); return; }
  if (played.length === 1) { chooseResponder(room, played[0].idx, log); return; }
  B.stage = 'choosing';
  B.chooseDeadline = Date.now() + CHOOSE_WAIT;
  pushLog(room, `🤝 ${room.players[B.casterIdx].name} 正在挑选回应者……`, 'broadcast');
}

function resolveNoResponse(room, log) {
  const g = room.game, B = g.broadcast;
  if (!B) return;
  const caster = room.players[B.casterIdx];
  caster.df.energy += 1;   // 官方：广播背面打出不消耗能量，仅结算时扣费；无人回应只 +1
  discardAdd(room, B.card, B.casterIdx, 'cast');
  pushLog(room, `🔇 无人回应：${caster.name} 的广播落空，+1 能量`, 'broadcast');
  g.broadcast = null;
  g.phase = 'action';
}

function chooseResponder(room, rIdx, log) {
  const g = room.game, B = g.broadcast;
  if (!B) return;
  const r = B.responses[rIdx];
  if (!r) throw new Error('该玩家没有回应');

  const caster = room.players[B.casterIdx];
  const resp = room.players[rIdx];
  const cFace = CARDS[B.card.key].face;

  let cGain = 0, rGain = 0;
  if (cFace === 'coop' && r.face === 'coop') { cGain = 3; rGain = 3; }
  else if (cFace === 'coop' && r.face === 'disg') { cGain = 0; rGain = 5; }
  else if (cFace === 'disg' && r.face === 'coop') { cGain = 5; rGain = 0; }

  caster.df.energy = Math.max(0, caster.df.energy - B.cost) + cGain;
  resp.df.energy = Math.max(0, resp.df.energy - CARDS[r.key].cost) + rGain;

  discardAdd(room, B.card, B.casterIdx, 'cast');
  const rCard = resp.df.hand.find(c => c.uid === r.uid);
  if (rCard) {
    resp.df.hand.splice(resp.df.hand.indexOf(rCard), 1);
    discardAdd(room, rCard, rIdx, 'response');
  }

  // 其他回应者：官方规则「其余人收回广播牌」——牌拿回手牌，不扣能量（费用只在结算时付）
  B.candidates.forEach(c => {
    if (c.idx === rIdx) return;
    if (!B.responses[c.idx]) return;
    const o = room.players[c.idx];
    pushLog(room, `↩ ${o.name} 的回应未被采纳：收回广播牌（能量不变）`, 'broadcast');
  });

  pushLog(room, `📻 ${caster.name}（${faceCn(cFace)}）× ${resp.name}（${faceCn(r.face)}）→ 发布方 +${cGain}，回应方 +${rGain}`, 'broadcast');
  log(`📻 广播结算：${caster.name}（${faceCn(cFace)}）× ${resp.name}（${faceCn(r.face)}），发布方 +${cGain}、回应方 +${rGain}。`);
  g.broadcast = null;
  g.phase = 'action';
}

/** 超时：强制回应者自动出牌（优先伪装面），其余视为不回应；挑选超时按最先回应者结算 */
function autoResolveBroadcast(room, log) {
  const g = room.game, B = g.broadcast;
  if (!B) return;
  if (B.stage === 'collecting') {
    let auto = 0;
    B.candidates.forEach(c => {
      if (Object.prototype.hasOwnProperty.call(B.responses, c.idx)) return;
      if (c.mandatory && c.options.length) {
        const pick = c.options.find(o => o.face === 'disg') || c.options[0];
        B.responses[c.idx] = { uid: pick.uid, key: pick.key, face: pick.face };
      } else {
        B.responses[c.idx] = null;
      }
      auto++;
    });
    if (auto) pushLog(room, `⏰ 等待超时：${auto} 名未响应的玩家已自动处理`, 'warn');
    finalizeBroadcast(room, log);
  }
  if (g.broadcast && g.broadcast.stage === 'choosing') {
    const played = g.broadcast.candidates.filter(c => g.broadcast.responses[c.idx]);
    if (played.length) {
      pushLog(room, `⏰ 挑选超时：自动与最先回应的 ${room.players[played[0].idx].name} 结算`, 'warn');
      chooseResponder(room, played[0].idx, log);
    } else {
      g.broadcast = null;
      g.phase = 'action';
    }
  }
}

function doStrike(room, i, action, log) {
  const g = room.game, p = room.players[i], d = p.df;
  const uid = Number(action.card);
  const k = d.hand.findIndex(c => c.uid === uid);
  if (k < 0) throw new Error('手牌里没有这张牌');
  const card = d.hand[k], def = CARDS[card.key];
  if (def.type !== 'strike') throw new Error('这不是打击牌');
  if (d.energy < def.cost) throw new Error(`能量不足（需要 ${def.cost}，当前 ${d.energy}）`);
  const target = Number(action.target);
  if (!GALAXY_NAMES[target]) throw new Error('请选择有效的目标星系');

  d.hand.splice(k, 1);
  d.energy -= def.cost;

  const required = gdist(d.galaxy, target);
  const st = {
    uid: card.uid, key: card.key, casterIdx: i, target,
    progress: 0, required, resolved: false, createdAtTurn: g.turnIndex
  };
  g.strikes.push(st);
  markActed(g);

  if (def.immediate) {
    pushLog(room, `🔒 ${p.name} 打出「${def.name}」→ ${gname(target)}（目标公开，立即生效）`, 'strike');
    resolveStrike(room, st, log);
  } else if (required === 0) {
    pushLog(room, `☄️ ${p.name} 向自己的星系 ${gname(target)} 发射「${def.name}」！`, 'strike');
    resolveStrike(room, st, log);
  } else {
    pushLog(room, `📡 ${p.name} 发射「${def.name}」——目标与飞行回合保密（-${def.cost} 能量）`, 'strike');
  }

  // 打到自己脚下可能把自己打死（或触发光速飞船），死人没法自己点结束回合
  if (g.phase === 'ended') return;
  if (g.escapePending) {
    if (g.escapePending.targetIdx === i) { g.escapePending.resume = 'action'; g.phase = 'escape'; }
    return;
  }
  if (room.state.turn === i && !d.alive) advanceSeat(room, log);
}

function doWithdraw(room, i, action, log) {
  const g = room.game, p = room.players[i];
  if (!p || !p.df || !p.df.alive) throw new Error('你的文明已毁灭');
  if (g.escapePending) throw new Error('有光速飞船待决，请稍后再撤回');
  const uid = Number(action.uid);
  const st = g.strikes.find(s => s.uid === uid && s.casterIdx === i && !s.awaitingEscape);
  if (!st) throw new Error('没有这张还在飞行的打击');
  g.strikes = g.strikes.filter(s => s !== st);
  discardAdd(room, { uid: st.uid, key: st.key }, i, 'discard');
  pushLog(room, `↩ ${p.name} 撤回「${CARDS[st.key].name}」（能量不退，目标不公开）`, 'strike');
}

function doDiscard(room, i, action, log) {
  const g = room.game, p = room.players[i], d = p.df;
  if (g.discardUsed) throw new Error('本回合已经出过牌/弃过牌，不能再弃牌');
  const uids = (action.cards || (action.card !== undefined ? [action.card] : [])).map(Number);
  const moved = [];
  uids.forEach(uid => {
    const k = d.hand.findIndex(c => c.uid === uid);
    if (k >= 0) moved.push(d.hand.splice(k, 1)[0]);
  });
  if (!moved.length) throw new Error('没有可弃的手牌');
  moved.forEach(c => discardAdd(room, c, i, 'discard'));
  pushLog(room, `🗑 ${p.name} 弃置 ${moved.length} 张手牌，直接结束回合`, 'discard');
  g.actionCount++;
  g.discardUsed = true;
  return doEnd(room, i, log);
}

function doEnd(room, i, log) {
  const g = room.game;
  if (g.phase === 'broadcast') throw new Error('请先结算当前广播');
  if (g.escapePending) throw new Error('请先决定是否启动光速飞船');
  const p = room.players[i];
  const drawn = refillHand(room, p);
  if (drawn) pushLog(room, `🖐 ${p.name} 补牌 ${drawn} 张`, 'prod');
  rollDiscard(room);
  if (g.phase === 'ended') return;
  if (aliveCount(room) <= 1) return endGame(room, log);
  if (g.turnIndex >= MAX_TURNS) return forceEnd(room, '回合上限', log);
  advanceSeat(room, log);
}

/* ---------------- 光速飞船 ---------------- */
function doEscape(room, i, use, log) {
  const g = room.game;
  const E = g.escapePending;
  if (!E) throw new Error('当前没有等待决定的光速飞船');
  if (E.targetIdx !== i) throw new Error('这不是你能决定的');
  const target = room.players[i];
  const st = g.strikes.find(s => s.uid === E.strikeUid);
  g.escapePending = null;
  if (!st) { g.phase = 'action'; return; }
  st.awaitingEscape = false;
  st.resolved = true;
  const def = CARDS[st.key];

  if (use) {
    target.df.lightshipUsed = true;
    const idx = target.df.hand.findIndex(c => c.uid === E.cardUid);
    if (idx >= 0) {
      const card = target.df.hand.splice(idx, 1)[0];
      discardAdd(room, card, i, 'discard');
    }
    discardAllBuilds(room, target);
    target.df.energy = 0;

    const occupied = {};
    room.players.forEach(q => { if (q.df && q.df.alive) occupied[q.df.galaxy] = true; });
    const empties = GALAXIES.filter(gx => !occupied[gx] && !g.markers[gx][GALAXY_ERASED]);
    if (!empties.length) {
      pushLog(room, `🚀 ${target.name} 启动光速飞船，但已无空星系可去`, 'kill');
      eliminate(room, target, '无处可逃', log);
      finishStrike(room, st, true, log);
    } else {
      const dest = empties[Math.floor(Math.random() * empties.length)];
      const from = target.df.galaxy;
      target.df.galaxy = dest;
      pushLog(room, `🚀 ${target.name} 启动光速飞船，弃掉全部建设与能量，离开 ${gname(from)} 跃迁到未知星系（去向保密）`, 'strike');
      log(`🚀 ${target.name} 启动光速飞船逃离（弃全部建设与能量）。`);
      finishStrike(room, st, false, log);
    }
  } else {
    pushLog(room, `💀 ${target.name} 放弃启动光速飞船`, 'kill');
    eliminate(room, target, `被「${def.name}」命中`, log);
    applyGalaxyEffects(room, st, def, log);
    finishStrike(room, st, true, log);
  }

  if (g.phase === 'ended') return;
  const cur = room.state.turn;
  const cp = room.players[cur];
  if (!cp || !cp.df || !cp.df.alive) return advanceSeat(room, log);
  if (E.resume === 'begin') return runTurnStart(room, log);
  g.phase = 'action';
}

/* ---------------- 统一行动入口 ---------------- */
function apply(room, i, action, log) {
  const g = room.game;
  if (!g) throw new Error('对局尚未开始');
  const p = room.players[i];
  if (!p || !p.df) throw new Error('玩家不存在');
  const type = (action && action.type) || '';
  if (g.phase === 'ended' || room.status === 'finished') throw new Error('对局已结束');

  if (type === 'withdraw') return doWithdraw(room, i, action, log);

  if (g.escapePending) {
    if (type === 'escape') return doEscape(room, i, !!action.use, log);
    if (type === 'timeout') return doEscape(room, g.escapePending.targetIdx, false, log);
    throw new Error('有光速飞船待决，请先决定是否启动');
  }
  if (g.broadcast) {
    if (type === 'respond') return doRespond(room, i, action, log);
    if (type === 'choose') return doChoose(room, i, action, log);
    if (type === 'timeout') return autoResolveBroadcast(room, log);
    throw new Error('有广播待结算，请先回应或等待结算');
  }
  if (room.state.turn !== i) throw new Error('还没轮到你');
  if (!p.df.alive) throw new Error('你的文明已毁灭，只能旁观');

  switch (type) {
    case 'build': return doBuild(room, i, action, log);
    case 'demolish': return doDemolish(room, i, action, log);
    case 'broadcast': return doBroadcast(room, i, action, log);
    case 'strike': return doStrike(room, i, action, log);
    case 'discard': return doDiscard(room, i, action, log);
    case 'end': return doEnd(room, i, log);
    case 'timeout': return doEnd(room, i, log);
    default: throw new Error('未知操作：' + type);
  }
}

function act(room, username, action, log) {
  const i = seatOf(room, username);
  if (i < 0) throw new Error('你不在这个房间里');
  return apply(room, i, action || {}, log || (() => {}));
}

/* ---------------- 机器人 ---------------- */
function botPickGalaxy(room, i) {
  const g = room.game, d = room.players[i].df;
  const susp = g.suspicious || {};
  let best = null, bestScore = -1;
  GALAXIES.forEach(gx => {
    if (gx === d.galaxy) return;
    const s = (susp[gx] || 0) + Math.random() * 0.6;
    if (s > bestScore) { bestScore = s; best = gx; }
  });
  return best || (d.galaxy % 9) + 1;
}

function botAnyEnemyBuilds(room, i) {
  return room.players.some((p, k) => k !== i && p.df && p.df.alive && p.df.build.length > 0);
}

function botChoose(room, i) {
  const g = room.game, p = room.players[i], d = p.df;
  if ((g.botActs || 0) >= 4) return { type: 'end' };
  g.botActs = (g.botActs || 0) + 1;
  const e = d.energy;
  const hand = d.hand.slice();
  const starDead = !!(g.markers[d.galaxy] && g.markers[d.galaxy][STAR_DEAD_MARK]);

  // 1) 产能优先
  for (const key of ['dyson', 'antimatter', 'fusion', 'solar']) {
    const card = hand.find(c => c.key === key);
    if (!card) continue;
    const def = CARDS[key];
    if (e < def.cost) continue;
    if (def.starDependent && starDead) continue;
    if (key === 'dyson' && room.players.some(q => q.df && q.df.alive && q.df.build.some(b => b.key === 'dyson' && b.galaxy === d.galaxy))) continue;
    return { type: 'build', card: card.uid };
  }
  // 2) 没有防御就补防御
  const hasDef = d.build.some(b => CARDS[b.key].defense > 0);
  if (!hasDef) {
    const gcard = hand.find(c => c.key === 'ghost') || hand.find(c => c.key === 'bunker');
    if (gcard && e >= CARDS[gcard.key].cost) return { type: 'build', card: gcard.uid };
  }
  // 3) 打击
  for (const key of ['dimension', 'annihilate', 'photoid', 'nuke', 'lock']) {
    const card = hand.find(c => c.key === key);
    if (!card) continue;
    const def = CARDS[key];
    if (e < def.cost) continue;
    if (key === 'lock' && !botAnyEnemyBuilds(room, i)) continue;
    return { type: 'strike', card: card.uid, target: botPickGalaxy(room, i) };
  }
  // 4) 合作广播换能量（打自己星系：0 费恒星广播至少 +1）
  const bcard = hand.find(c => CARDS[c.key].type === 'broadcast' && CARDS[c.key].face === 'coop' && e >= CARDS[c.key].cost);
  if (bcard && (g.botBroadcasts || 0) < 1) {
    g.botBroadcasts = (g.botBroadcasts || 0) + 1;
    return { type: 'broadcast', card: bcard.uid, target: d.galaxy };
  }
  return { type: 'end' };
}

function runBots(room, log) {
  const g = room.game;
  if (!g || !room.players || g.phase === 'ended') return;
  g.botBroadcasts = 0;
  let guard = 0;
  while (room.status === 'playing' && g.phase !== 'ended' && guard++ < 500) {
    if (g.escapePending) {
      const t = g.escapePending.targetIdx;
      const tp = room.players[t];
      if (!tp || !tp.isBot) break;
      apply(room, t, { type: 'escape', use: true }, log);
      continue;
    }
    if (g.broadcast) {
      const B = g.broadcast;
      if (B.stage === 'collecting') {
        const waitingBot = B.candidates.find(c => !Object.prototype.hasOwnProperty.call(B.responses, c.idx) && room.players[c.idx].isBot);
        if (!waitingBot) {
          if (responsesComplete(B)) { finalizeBroadcast(room, log); continue; }
          break;   // 等人类回应
        }
        const opt = waitingBot.options.find(o => o.face === 'disg') || waitingBot.options[0];
        apply(room, waitingBot.idx, { type: 'respond', card: opt ? opt.uid : null }, log);
        continue;
      }
      if (B.stage === 'choosing') {
        if (!room.players[B.casterIdx].isBot) break;
        const played = B.candidates.find(c => B.responses[c.idx]);
        if (!played) { autoResolveBroadcast(room, log); continue; }
        apply(room, B.casterIdx, { type: 'choose', target: played.idx }, log);
        continue;
      }
      break;
    }
    if (g.phase !== 'action') break;
    const cur = room.players[room.state.turn];
    if (!cur || !cur.isBot || !cur.df || !cur.df.alive) break;
    let mv;
    try { mv = botChoose(room, room.state.turn); } catch (e) { mv = { type: 'end' }; }
    try {
      apply(room, room.state.turn, mv, log);
    } catch (e) {
      try { apply(room, room.state.turn, { type: 'end' }, log); } catch (e2) { break; }
    }
  }
}

function timeoutMove(room) {
  const g = room.game;
  if (!g || g.phase === 'ended' || !room.players.length) return null;
  if (g.escapePending) {
    const t = room.players[g.escapePending.targetIdx];
    return t ? { by: t.username, action: { type: 'escape', use: false } } : null;
  }
  if (g.broadcast) {
    const cur = room.players[room.state.turn] || room.players[g.broadcast.casterIdx];
    return cur ? { by: cur.username, action: { type: 'timeout' } } : null;
  }
  const cur = room.players[room.state.turn];
  return cur ? { by: cur.username, action: { type: 'end' } } : null;
}

/* ---------------- 每人视角 ---------------- */
function handCard(room, idx, c) {
  const p = room.players[idx];
  const def = CARDS[c.key];
  const o = Object.assign({ uid: c.uid }, cardView(c.key));
  o.affordable = p.df.energy >= def.cost;
  if (def.type === 'broadcast') {
    o.targets = GALAXIES.filter(gx => gdist(p.df.galaxy, gx) <= def.dist);
  } else if (def.type === 'strike') {
    o.targets = GALAXIES.slice();
  }
  return o;
}

function view(room, username) {
  const g = room.game || {};
  const meIdx = seatOf(room, username);
  const me = meIdx >= 0 ? room.players[meIdx] : null;
  const meD = me && me.df ? me.df : null;
  const phase = g.phase || 'action';
  const playing = room.status === 'playing' && phase !== 'ended';
  const cur = typeof room.state.turn === 'number' ? room.state.turn : -1;
  const B = g.broadcast || null;
  const E = g.escapePending || null;

  const players = (room.players || []).map((p, i) => {
    const d = p.df || {};
    return {
      idx: i, name: p.name, isBot: !!p.isBot, alive: !!d.alive,
      energy: d.alive ? d.energy : 0,
      handCount: (d.hand || []).length,
      income: d.alive ? incomeOf(room, i).gain : 0,
      build: (d.build || []).map(b => {
        const cv = cardView(b.key);
        return { key: b.key, name: cv.name, short: cv.short, icon: cv.icon, income: cv.income, defense: cv.defense, desc: cv.desc };
      }),
      galaxy: (i === meIdx && d.alive) ? d.galaxy : null,
      galaxyName: (i === meIdx && d.alive) ? gname(d.galaxy) : null,
      isTurn: i === cur && playing,
      isMe: i === meIdx,
      lightshipUsed: !!d.lightshipUsed
    };
  });

  const strikes = (g.strikes || []).map(s => {
    const mine = s.casterIdx === meIdx;
    const owner = room.players[s.casterIdx];
    return {
      uid: s.uid, key: s.key, name: CARDS[s.key].name, icon: CARD_ICON[s.key] || '☄️',
      casterIdx: s.casterIdx, casterName: owner ? owner.name : '?',
      mine,
      progress: s.progress,
      required: mine ? s.required : null,
      turnsLeft: mine ? Math.max(0, s.required - s.progress) : null,
      target: mine ? s.target : null,
      targetName: mine ? gname(s.target) : null
    };
  });

  let broadcast = null;
  if (B) {
    const myCand = B.candidates.find(c => c.idx === meIdx) || null;
    const iAmCaster = B.casterIdx === meIdx;
    const responded = myCand ? Object.prototype.hasOwnProperty.call(B.responses, meIdx) : false;
    const myResp = responded ? B.responses[meIdx] : undefined;
    broadcast = {
      casterIdx: B.casterIdx,
      casterName: room.players[B.casterIdx] ? room.players[B.casterIdx].name : '?',
      target: B.target,
      targetName: gname(B.target),
      stage: B.stage,
      iAmCaster,
      iAmCasterOfCard: false,
      cardName: iAmCaster ? CARDS[B.card.key].name : '广播',
      face: iAmCaster ? CARDS[B.card.key].face : null,
      isTargetGalaxy: !!(meD && meD.alive && meD.galaxy === B.target),
      candidateCount: B.candidates.length,
      deadline: B.deadline || 0,
      chooseDeadline: B.chooseDeadline || 0,
      my: myCand ? {
        mandatory: myCand.mandatory,
        canDecline: myCand.canDecline,
        responded,
        response: responded ? (myResp ? { key: myResp.key, name: CARDS[myResp.key].name, face: myResp.face } : null) : undefined,
        options: myCand.options.map(o => Object.assign({ uid: o.uid }, cardView(o.key)))
      } : null,
      responders: B.candidates.filter(c => B.responses[c.idx]).map(c => ({
        idx: c.idx,
        name: room.players[c.idx].name
      }))
    };
  }

  let escape = null;
  if (E) {
    const st = (g.strikes || []).find(s => s.uid === E.strikeUid);
    escape = {
      mine: E.targetIdx === meIdx,
      targetName: room.players[E.targetIdx] ? room.players[E.targetIdx].name : '?',
      cardKey: E.cardKey, cost: E.cost,
      deadline: E.deadline || 0,
      strikeName: st ? CARDS[st.key].name : '打击'
    };
  }

  const meView = meD ? {
    idx: meIdx, name: me.name, alive: !!meD.alive,
    galaxy: meD.galaxy, galaxyName: gname(meD.galaxy),
    energy: meD.energy,
    income: incomeOf(room, meIdx),
    lightshipUsed: !!meD.lightshipUsed,
    hand: (meD.hand || []).map(c => handCard(room, meIdx, c)),
    build: (meD.build || []).map(b => Object.assign({ uid: b.uid }, cardView(b.key))),
    canAct: playing && phase === 'action' && cur === meIdx && !!meD.alive,
    actionCount: g.actionCount || 0,
    discardUsed: !!g.discardUsed,
    eliminatedTurn: meD.eliminatedTurn || null
  } : null;

  /* 弃牌堆：公开明牌；官方网页版规则——列表不标归属，仅弃牌瞬间 15 秒内可见是谁弃的 */
  const discardEntry = e => {
    const owner = room.players[e.ownerIdx];
    const fresh = Date.now() - (e.at || 0) < 15000;
    const o = {
      uid: e.uid, key: e.key, name: CARDS[e.key].name, icon: CARD_ICON[e.key] || '🃏',
      tag: e.tag, turn: e.turn, batch: e.batch,
      ownerVisible: fresh
    };
    if (fresh) o.ownerName = owner ? owner.name : '?';
    if (CARDS[e.key].immediate && e.targetGalaxy != null) o.targetGalaxy = e.targetGalaxy;
    return o;
  };
  const discard = {
    current: (g.discardCurrent || []).map(discardEntry),
    last: (g.discardLast || []).map(discardEntry)
  };

  /* ---------- 操作按钮（行动面板） ---------- */
  const buttons = [];
  if (playing) {
    if (phase === 'action' && cur === meIdx && meD && meD.alive) {
      buttons.push({ label: '⏭ 结束回合（补牌至 4 张）', action: { type: 'end' } });
    }
    if (broadcast) {
      if (broadcast.my && broadcast.stage === 'collecting' && !broadcast.my.responded && !broadcast.my.mandatory) {
        buttons.push({ label: '🙈 不回应这次广播', action: { type: 'respond', card: null } });
      }
      if (broadcast.iAmCaster && broadcast.stage === 'choosing') {
        broadcast.responders.forEach(r => {
          buttons.push({ label: `🤝 与 ${r.name} 翻开底牌结算`, action: { type: 'choose', target: r.idx } });
        });
      }
    }
    if (escape && escape.mine) {
      buttons.push({ label: '🚀 启动光速飞船（弃全部建设与能量，随机跃迁）', action: { type: 'escape', use: true } });
      buttons.push({ label: '💀 放弃（被命中）', action: { type: 'escape', use: false } });
    }
    strikes.forEach(s => {
      if (s.mine && meD && meD.alive) buttons.push({ label: `↩ 撤回《${s.name}》（能量不退）`, action: { type: 'withdraw', uid: s.uid } });
    });
  }

  const lines = [];
  lines.push(`第 ${g.round || 1} 轮 · 第 ${g.turnIndex || 1} 个回合 · 当前：${(room.players[cur] || {}).name || '-'} · ${phaseLabel(phase, B)}`);
  if (meD && meD.alive) {
    const inc = incomeOf(room, meIdx);
    lines.push(`你：${me.name} · 母星 ${galName(meD.galaxy)}（仅你可见）· ⚡${meD.energy}（每回合 +${inc.gain}）· 手牌 ${meD.hand.length}`);
    if (meD.hand.length) lines.push('点手牌选中 → 点星图上高亮的星系使用广播/打击牌；建设牌与弃牌在右侧「行动」面板点按钮。');
  } else if (meD) {
    lines.push('☠️ 你的文明已被淘汰，只能旁观；你已发射的打击仍会继续飞行。');
  }
  if (broadcast) {
    if (broadcast.my && broadcast.stage === 'collecting' && !broadcast.my.responded) {
      lines.push(broadcast.my.mandatory
        ? `📡 ${broadcast.casterName} 的广播正对着你的星系（${broadcast.targetName}），你必须回应！`
        : `📡 ${broadcast.casterName} 向 ${broadcast.targetName} 发了广播，你可以回应。`);
    } else if (broadcast.iAmCaster && broadcast.stage === 'choosing') {
      lines.push(`📡 你的广播（→ ${broadcast.targetName}）有 ${broadcast.responders.length} 人回应，请在右侧选择一名结算。`);
    } else if (broadcast.iAmCaster) {
      lines.push(`📡 你向 ${broadcast.targetName} 发了广播（${broadcast.cardName}），等待回应……`);
    } else {
      lines.push(`📡 ${broadcast.casterName} 向 ${broadcast.targetName} 发了广播，等待回应……`);
    }
  }
  if (escape) {
    lines.push(escape.mine
      ? `🚀 你的星系被「${escape.strikeName}」命中！在右侧决定：启动光速飞船（-${escape.cost} 能量，弃全部建设）或放弃。`
      : `🚀 ${escape.targetName} 正面临「${escape.strikeName}」，正在决定是否启动光速飞船……`);
  }
  if (g.result) lines.push(`🏆 ${g.result.text}`);

  return {
    uiSpec: { title: '三体·黑暗森林 · 星图', lines: lines.filter(Boolean), buttons },
    visual: {
      game: 'dark_forest',
      phase,
      round: g.round || 1,
      turnIndex: g.turnIndex || 1,
      turn: cur,
      maxTurns: MAX_TURNS,
      markers: g.markers || {},
      galaxyNames: GALAXY_NAMES,
      me: meView,
      players,
      strikes,
      broadcast,
      escape,
      events: (g.events || []).slice(-14),
      discard,
      deckCount: (g.deck || []).length,
      result: g.result || null
    },
    secret: meD ? { galaxy: meD.galaxy } : null
  };
}

function phaseLabel(phase, B) {
  if (phase === 'ended') return '对局结束';
  if (phase === 'escape') return '光速飞船待决';
  if (phase === 'broadcast') return B && B.stage === 'choosing' ? '广播挑选回应者' : '广播等待回应';
  return '行动阶段';
}

module.exports = {
  id: 'dark_forest', minPlayers: 3, maxPlayers: 6,
  setup, act, view, runBots, timeoutMove,
  GALAXIES, GALAXY_NAMES, GALAXY_POS, LINKS, INF, MAX_TURNS, HAND_SIZE, START_ENERGY,
  CARDS, CARD_ICON, buildDeck, gdist, cardView, incomeOf
};

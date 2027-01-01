'use strict';
// 三体·黑暗森林：文明隐藏坐标、科技与工业发展、探测/广播/打击的多人博弈（服务端权威 + AI）
// 规则概要：
//   每个文明拥有隐藏坐标（仅自己可见）、科技 1-5、工业 1-5、掩体 0-3、文明核心 2。
//   每回合选择一个行动：发展科技 / 扩张工业 / 构筑掩体 / 探测目标坐标 / 广播目标坐标 / 打击目标 / 静默观测。
//   · 探测：秘密获知目标坐标（目标不会收到提示）。
//   · 广播：公开目标坐标，所有文明都能打击它；广播者自身坐标也同时暴露。
//   · 打击：需要科技≥2、工业≥1、并且知道目标坐标（已公开或自己探测过）；消耗 1 工业并暴露自己。
//     目标科技高于自己时打击被偏转；否则由掩体吸收，掩体耗尽则文明核心 -1，核心归零即文明毁灭。
//   · 最后存活的文明获胜；若 10 轮结束仍有多个文明存活，按文明指数（核心、科技、工业、掩体）最高者获胜。
const MAX_ROUNDS = 10;
const MAX_TECH = 5, MAX_INDUSTRY = 5, MAX_SHIELD = 3, MAX_HP = 2;
const ACTION_CN = {
  develop:'发展科技', industry:'扩张工业', shield:'构筑掩体',
  probe:'探测坐标', broadcast:'广播坐标', strike:'打击文明', pass:'静默观测'
};
const COORDS = ['α-7721','β-4096','γ-1187','δ-5309','ε-2661','ζ-8842','η-3141','θ-6022'];

function shuffle(a) {
  for (let i = a.length - 1; i > 0; --i) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function findRoomPlayer(room, username) {
  return room.players.find(p => p.username === username);
}
function alivePlayers(room) {
  return room.players.filter(p => p.alive);
}

// ---------- 开局 ----------
function setup(room, log) {
  const coords = shuffle(COORDS.slice());
  room.players.forEach((p, i) => {
    p.tech = 1;
    p.industry = 2;
    p.shield = 0;
    p.hp = MAX_HP;
    p.alive = true;
    p.exposed = false;
    p.known = [];        // 自己掌握坐标的其他文明
    p.coords = coords[i] || ('ω-' + (1000 + i));
    p.strikes = 0;
  });
  room.game = {
    round: 1,
    maxRounds: MAX_ROUNDS,
    events: [],
    result: null,
    eliminated: []
  };
  room.state.turn = 0;
  log('黑暗森林开局：每个文明拥有一组隐藏坐标。发展科技、锁定坐标，在暴露之前先发制人。');
  log('提示：科技≥2 且工业≥1 才能发动打击；广播别人坐标时，自己的坐标也会暴露。');
}

function pushEvent(room, text, kind) {
  const g = room.game;
  g.events.push({ round:g.round, text, kind:kind || 'info' });
  if (g.events.length > 80) g.events.splice(0, g.events.length - 80);
}

// ---------- 淘汰与终局 ----------
function finish(room, winner, reason, log) {
  const g = room.game;
  room.status = 'finished';
  g.result = {
    winner: winner ? winner.username : null,
    winnerName: winner ? winner.name : '无',
    reason,
    winners: winner ? [winner.username] : []
  };
  log(`🏆 ${winner ? winner.name : '无人'} 赢得黑暗森林：${reason}`);
}
function checkEnd(room, log) {
  const alive = alivePlayers(room);
  if (alive.length === 1) {
    pushEvent(room, `宇宙重新归于寂静，只剩 ${alive[0].name} 的文明在黑暗中幸存。`, 'win');
    finish(room, alive[0], '最后的幸存文明', log);
    return true;
  }
  if (alive.length === 0) {
    pushEvent(room, '所有文明同归于尽，黑暗森林里再无灯火。', 'win');
    finish(room, null, '同归于尽', log);
    return true;
  }
  return false;
}
function scoreOf(p) {
  return (p.hp || 0) * 6 + (p.tech || 0) * 2 + (p.industry || 0) + (p.shield || 0) * 2 - (p.exposed ? 1 : 0);
}
function finishByScore(room, log) {
  const alive = alivePlayers(room);
  alive.sort((a, b) => scoreOf(b) - scoreOf(a) || (b.tech - a.tech) || (b.hp - a.hp));
  const best = alive[0];
  if (!best) return finish(room, null, '同归于尽', log);
  log(`第 ${MAX_ROUNDS} 轮结束，按文明指数结算：${alive.map(p => `${p.name} ${scoreOf(p)}`).join('，')}`);
  finish(room, best, `文明指数最高（${scoreOf(best)} 分）`, log);
}

// ---------- 行动 ----------
function nextTurn(room, log) {
  const g = room.game, n = room.players.length;
  let idx = room.state.turn;
  for (let step = 0; step < n; ++step) {
    idx = (idx + 1) % n;
    if (room.players[idx].alive) {
      if (idx <= room.state.turn) {
        g.round++;
        if (g.round > g.maxRounds) { finishByScore(room, log); return; }
        pushEvent(room, `—— 第 ${g.round} 轮 ——`, 'round');
      }
      room.state.turn = idx;
      return;
    }
  }
  // 没有任何存活玩家
  finishByScore(room, log);
}

function resolveStrike(room, attacker, target, log) {
  attacker.industry = Math.max(0, attacker.industry - 1);
  attacker.strikes = (attacker.strikes || 0) + 1;
  const wasExposed = attacker.exposed;
  attacker.exposed = true;

  if (target.tech > attacker.tech) {
    pushEvent(room, `${attacker.name} 对 ${target.name} 发动打击，但被更高科技偏转，未造成伤害。`, 'miss');
    log(`☄️ ${attacker.name} 打击 ${target.name} 被偏转（科技 ${attacker.tech} < ${target.tech}）`);
  } else if ((target.shield || 0) > 0) {
    target.shield -= 1;
    pushEvent(room, `${attacker.name} 的光粒击中 ${target.name}，被行星掩体挡下（掩体 -1）。`, 'hit');
    log(`☄️ ${attacker.name} 打击 ${target.name}：掩体挡下，剩余掩体 ${target.shield}`);
  } else {
    target.hp = Math.max(0, target.hp - 1);
    if (target.hp <= 0) {
      target.alive = false;
      room.game.eliminated.push(target.username);
      pushEvent(room, `${attacker.name} 的打击摧毁了 ${target.name} 的文明核心，${target.name} 从星图上熄灭。`, 'kill');
      log(`💥 ${attacker.name} 摧毁了 ${target.name} 的文明！`);
    } else {
      pushEvent(room, `${attacker.name} 的打击命中 ${target.name}，文明核心受损（剩余 ${target.hp}）。`, 'hit');
      log(`☄️ ${attacker.name} 打击 ${target.name} 命中，${target.name} 核心剩余 ${target.hp}`);
    }
  }
  if (!wasExposed) log(`📡 ${attacker.name} 的打击暴露了自己的坐标。`);
  return true;
}

function act(room, username, action, log) {
  const g = room.game;
  if (!g || room.status !== 'playing') throw new Error('对局不在进行中');
  const me = findRoomPlayer(room, username);
  if (!me || !me.alive) throw new Error('你的文明已不存在');
  if (room.players[room.state.turn] !== me) throw new Error('还没轮到你行动');
  const type = String((action && action.type) || '');

  if (type === 'develop') {
    if (me.tech >= MAX_TECH) throw new Error('科技已达上限');
    me.tech += 1;
    const txt = `${me.name} 完成技术爆炸，科技等级升至 ${me.tech}。`;
    pushEvent(room, txt, 'tech'); log(`🔬 ${txt}`);
  } else if (type === 'industry') {
    if (me.industry >= MAX_INDUSTRY) throw new Error('工业已达上限');
    me.industry += 1;
    const txt = `${me.name} 扩建工业体系，产能升至 ${me.industry}。`;
    pushEvent(room, txt, 'industry'); log(`🏭 ${txt}`);
  } else if (type === 'shield') {
    if (me.shield >= MAX_SHIELD) throw new Error('掩体已达上限');
    me.shield += 1;
    const txt = `${me.name} 加固行星掩体（${me.shield}/${MAX_SHIELD}）。`;
    pushEvent(room, txt, 'shield'); log(`🛡️ ${txt}`);
  } else if (type === 'pass') {
    pushEvent(room, `${me.name} 选择静默观测，没有惊动任何人。`, 'pass');
  } else if (type === 'probe') {
    const target = resolveTarget(room, me, action.target);
    if (!me.known.includes(target.username)) me.known.push(target.username);
    pushEvent(room, `${me.name} 启动深空监听阵列，一段微弱的坐标回波被悄悄记下。`, 'probe');
    log(`📡 ${me.name} 完成了秘密探测（目标不公开）`);
  } else if (type === 'broadcast') {
    const target = resolveTarget(room, me, action.target);
    if (!target.exposed && !me.known.includes(target.username)) {
      throw new Error('你还不知道目标坐标，请先探测它');
    }
    target.exposed = true;
    me.exposed = true;
    pushEvent(room, `${me.name} 向全宇宙广播了 ${target.name} 的坐标！两者的位置同时暴露。`, 'broadcast');
    log(`📢 ${me.name} 广播了 ${target.name} 的坐标（双方坐标均暴露）`);
  } else if (type === 'strike') {
    const target = resolveTarget(room, me, action.target);
    if (me.tech < 2) throw new Error('科技等级不足 2，无法发动打击');
    if (me.industry < 1) throw new Error('工业不足，无法发动打击');
    if (!target.exposed && !me.known.includes(target.username)) {
      throw new Error('你不知道目标坐标，请先探测或广播它');
    }
    resolveStrike(room, me, target, log);
  } else {
    throw new Error('未知行动');
  }

  if (!checkEnd(room, log)) nextTurn(room, log);
}

function resolveTarget(room, me, nameOrUsername) {
  if (!nameOrUsername) throw new Error('请选择目标文明');
  const target = room.players.find(p => (p.name === nameOrUsername || p.username === nameOrUsername) && p.alive);
  if (!target) throw new Error('目标文明不存在或已毁灭');
  if (target.username === me.username) throw new Error('不能对自己采取该行动');
  return target;
}

// ---------- 服务端 AI ----------
function aiChoose(room, me) {
  const g = room.game;
  const others = room.players.filter(p => p.alive && p.username !== me.username);
  if (!others.length) return { type:'pass' };

  const strikeable = others.filter(t => (t.exposed || me.known.includes(t.username))
    && me.tech >= 2 && me.industry >= 1 && t.tech <= me.tech);
  // 1. 能打就打：优先打残血可击杀者，其次是科技最高的威胁
  if (strikeable.length) {
    strikeable.sort((a, b) => (a.hp - b.hp) || (b.tech - a.tech) || (Number(b.exposed) - Number(a.exposed)));
    return { type:'strike', target:strikeable[0].username };
  }
  // 2. 低核心且已暴露时先补掩体
  if (me.hp <= 1 && me.shield < 2 && me.exposed && Math.random() < 0.6) return { type:'shield' };
  // 3. 先把打击门槛补齐
  if (me.tech < 2) {
    if (me.industry < 1) return { type:'industry' };
    return { type:'develop' };
  }
  if (me.industry < 1) return { type:'industry' };
  // 4. 手上有坐标但打不过（科技落后）→ 广播给全宇宙，借刀杀人
  const strongerKnown = others.filter(t => (t.exposed || me.known.includes(t.username)) && t.tech > me.tech);
  if (strongerKnown.length && me.industry >= 1 && !me.exposed && me.hp >= 2 && Math.random() < 0.7) {
    strongerKnown.sort((a, b) => b.tech - a.tech);
    return { type:'broadcast', target:strongerKnown[0].username };
  }
  // 5. 还没掌握坐标 → 探测最强对手
  const unknown = others.filter(t => !me.known.includes(t.username) && !t.exposed);
  if (unknown.length && (me.known.length === 0 || Math.random() < 0.55)) {
    unknown.sort((a, b) => (b.tech + b.industry) - (a.tech + a.industry));
    return { type:'probe', target:unknown[0].username };
  }
  // 6. 科技或工业不如对手就继续攀科技
  const top = others.slice().sort((a, b) => (b.tech + b.industry + b.hp * 2) - (a.tech + a.industry + a.hp * 2))[0];
  if (top && me.tech < top.tech) {
    if (me.industry < 2) return { type:'industry' };
    return { type:'develop' };
  }
  if (me.tech < MAX_TECH && (me.industry < 2 || Math.random() < 0.6)) {
    return me.industry < 2 ? { type:'industry' } : { type:'develop' };
  }
  if (me.shield < 2 && Math.random() < 0.4) return { type:'shield' };
  // 7. 实在没有可打目标就探测一个
  if (unknown.length) return { type:'probe', target:unknown[0].username };
  // 8. 有坐标但科技不够就继续发展
  if (me.tech < MAX_TECH) return { type:'develop' };
  if (me.industry < MAX_INDUSTRY) return { type:'industry' };
  return { type:'pass' };
}
function botAct(room, p, log) {
  const mv = aiChoose(room, p);
  act(room, p.username, mv, log);
}
function runBots(room, log) {
  let guard = 0;
  while (room.status === 'playing' && guard++ < 400) {
    const p = room.players[room.state.turn];
    if (!p || !p.isBot) break;
    botAct(room, p, log);
  }
}
function timeoutMove(room) {
  const p = room.players[room.state.turn];
  if (!p || !p.alive) {
    // 容错：若当前座位失效，交给存活者中最早的一位
    const alt = room.players.find(q => q.alive);
    return alt ? { by:alt.username, action:{ type:'pass' } } : null;
  }
  return { by:p.username, action:{ type:'pass' } };
}

// ---------- 每人视角（隐藏坐标与私人情报） ----------
function view(room, username) {
  const g = room.game || {};
  const me = findRoomPlayer(room, username);
  const alive = room.players.filter(p => p.alive);
  const lines = [
    `第 ${Math.min(g.round || 1, g.maxRounds || MAX_ROUNDS)}/${g.maxRounds || MAX_ROUNDS} 轮 · 当前：${(room.players[room.state.turn] || {}).name || '-'}`,
    ...room.players.map((p, i) => p.alive
      ? `${i + 1}. ${p.name}${p.isBot ? '（AI）' : ''} · 核心 ${p.hp} · 科技 ${p.tech} · 工业 ${p.industry} · 掩体 ${p.shield}${p.exposed ? ' · 📡坐标公开' : ''}${i === room.state.turn && room.status === 'playing' ? ' ← 行动中' : ''}`
      : `${i + 1}. ${p.name} · 💀 文明已毁灭`),
    me && me.alive ? `【你的文明】坐标 ${me.coords}（仅你可见）· 核心 ${me.hp} · 科技 ${me.tech} · 工业 ${me.industry} · 掩体 ${me.shield}${me.exposed ? ' · ⚠️ 你的坐标已公开' : ''}` : '',
    me && me.known && me.known.length ? `【已掌握坐标】${me.known.map(u => (room.players.find(p => p.username === u) || {}).name || u).join('、')}` : '【已掌握坐标】无（先用「探测」悄悄锁定目标）',
    g.result ? `🏆 ${g.result.winnerName} 获胜：${g.result.reason}` : '',
    '胜利：最后存活的文明；10 轮后按文明指数结算。'
  ].filter(Boolean);

  const buttons = [];
  const myTurn = me && me.alive && room.status === 'playing' && room.players[room.state.turn] === me;
  if (myTurn) {
    if (me.tech < MAX_TECH) buttons.push({ label:`🔬 发展科技（${me.tech}→${me.tech + 1}）`, action:{ type:'develop' }, enabled:true });
    if (me.industry < MAX_INDUSTRY) buttons.push({ label:`🏭 扩张工业（${me.industry}→${me.industry + 1}）`, action:{ type:'industry' }, enabled:true });
    if (me.shield < MAX_SHIELD) buttons.push({ label:`🛡️ 构筑掩体（${me.shield}→${me.shield + 1}）`, action:{ type:'shield' }, enabled:true });
    buttons.push({ label:'🌌 静默观测（跳过本回合）', action:{ type:'pass' }, enabled:true });
    const others = room.players.filter(p => p.alive && p.username !== me.username);
    for (const t of others) {
      const known = t.exposed || me.known.includes(t.username);
      buttons.push({ label:`📡 探测 ${t.name}${known ? '（已知其坐标）' : ''}`, action:{ type:'probe', target:t.username }, enabled:!me.known.includes(t.username) });
    }
    for (const t of others) {
      const known = t.exposed || me.known.includes(t.username);
      buttons.push({ label:`📢 广播 ${t.name} 坐标（自己也会暴露）`, action:{ type:'broadcast', target:t.username }, enabled:known });
    }
    for (const t of others) {
      const known = t.exposed || me.known.includes(t.username);
      const can = known && me.tech >= 2 && me.industry >= 1;
      const why = !known ? ' · 未知坐标' : me.tech < 2 ? ' · 科技不足' : me.industry < 1 ? ' · 工业不足' : '';
      buttons.push({ label:`☄️ 打击 ${t.name}${why}`, action:{ type:'strike', target:t.username }, enabled:can });
    }
  }

  return {
    uiSpec: { title:'三体·黑暗森林 · 星图', lines, buttons },
    visual: {
      game:'dark_forest',
      round:g.round || 1, maxRounds:g.maxRounds || MAX_ROUNDS,
      turn:room.state.turn,
      me: me ? { username:me.username, alive:!!me.alive, coords:me.coords, known:(me.known || []).slice(),
        exposed:!!me.exposed, tech:me.tech, industry:me.industry, shield:me.shield, hp:me.hp } : null,
      players: room.players.map((p, i) => ({
        username:p.username, name:p.name, isBot:!!p.isBot, alive:!!p.alive,
        tech:p.tech || 0, industry:p.industry || 0, shield:p.shield || 0, hp:p.hp || 0,
        exposed:!!p.exposed, isTurn:i === room.state.turn,
        knownByMe: !!(me && me.known && me.known.includes(p.username))
      })),
      events: (g.events || []).slice(-7),
      result: g.result || null
    },
    secret: me ? { coords:me.coords, known:(me.known || []).slice() } : null
  };
}

module.exports = {
  id:'dark_forest', minPlayers:3, maxPlayers:6, setup, act, view, runBots, timeoutMove,
  MAX_ROUNDS, MAX_TECH, MAX_INDUSTRY, MAX_SHIELD, MAX_HP, ACTION_CN, scoreOf
};

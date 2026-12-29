'use strict';
// 车票之旅：简化北美地图、列车卡、目标卡、占线得分与最长连续路线奖励，服务端 AI
const CITIES = {
  SEA:{name:'西雅图',x:90,y:70}, SF:{name:'旧金山',x:75,y:165}, LA:{name:'洛杉矶',x:105,y:255},
  PHX:{name:'菲尼克斯',x:190,y:240}, DEN:{name:'丹佛',x:255,y:145}, DAL:{name:'达拉斯',x:335,y:265},
  HOU:{name:'休斯顿',x:365,y:315}, STL:{name:'圣路易斯',x:380,y:155}, CHI:{name:'芝加哥',x:430,y:85},
  NO:{name:'新奥尔良',x:425,y:320}, ATL:{name:'亚特兰大',x:480,y:250}, MIA:{name:'迈阿密',x:555,y:345},
  TOR:{name:'多伦多',x:535,y:75}, NY:{name:'纽约',x:590,y:135}, BOS:{name:'波士顿',x:635,y:95}
};
const ROUTE_DEFS = [
  ['SEA','SF',2,'blue'],['SEA','DEN',3,'green'],['SF','LA',3,'yellow'],['SF','DEN',4,'white'],
  ['LA','PHX',3,'black'],['LA','DEN',4,'red'],['PHX','DAL',4,'green'],['PHX','DEN',3,'white'],
  ['DEN','STL',4,'blue'],['DEN','DAL',4,'yellow'],['DEN','CHI',4,'gray'],['DAL','HOU',2,'red'],
  ['DAL','STL',4,'black'],['DAL','ATL',5,'yellow'],['HOU','NO',3,'white'],['HOU','ATL',4,'green'],
  ['STL','CHI',2,'white'],['STL','NO',5,'yellow'],['STL','ATL',4,'blue'],['CHI','TOR',3,'gray'],
  ['CHI','NY',5,'green'],['CHI','ATL',5,'black'],['NO','ATL',4,'red'],['ATL','MIA',5,'blue'],
  ['ATL','NY',5,'red'],['TOR','NY',3,'red'],['TOR','BOS',3,'black'],['NY','BOS',2,'gray']
];
const ROUTE_PTS = {1:1,2:2,3:4,4:7,5:10,6:15};
const COLORS = ['red','blue','green','yellow','black','white'];
const COLOR_CN = { red:'红', blue:'蓝', green:'绿', yellow:'黄', black:'黑', white:'白', loco:'机车', gray:'任意色' };
const COLOR_ICON = { red:'🟥', blue:'🟦', green:'🟩', yellow:'🟨', black:'⬛', white:'⬜', loco:'🚂', gray:'🌈' };
function shuffle(a) { for (let i=a.length-1;i>0;--i){ const j=Math.floor(Math.random()*(i+1)); [a[i],a[j]]=[a[j],a[i]]; } return a; }
function buildDeck() {
  const d = [];
  let id = 1;
  for (const c of COLORS) for (let i=0;i<12;++i) d.push({ id:id++, color:c });
  for (let i=0;i<14;++i) d.push({ id:id++, color:'loco' });
  return shuffle(d);
}
function buildGraph(room) {
  const adj = new Map();
  for (const r of room.game.routes) {
    if (!r.owner) continue;
    if (!adj.has(r.a)) adj.set(r.a, []); if (!adj.has(r.b)) adj.set(r.b, []);
    adj.get(r.a).push(r.b); adj.get(r.b).push(r.a);
  }
  return adj;
}
function connected(adj, a, b) {
  if (!adj.has(a) || !adj.has(b)) return false;
  const seen = new Set([a]), q = [a];
  while (q.length) {
    const v = q.shift();
    if (v === b) return true;
    for (const n of (adj.get(v) || [])) if (!seen.has(n)) { seen.add(n); q.push(n); }
  }
  return false;
}
function scoreTickets(room, p, final) {
  const adj = buildGraph(room);
  let pts = 0, done = 0;
  for (const t of p.tickets) {
    if (connected(adj, t.a, t.b)) { pts += t.points; done++; }
    else if (final) pts -= t.points;
  }
  return { pts, done };
}
function longestContinuous(room, username) {
  // 官方按「连续路线中车厢总数」计算，不是路线条数；位掩码记忆化避免长链 DFS 爆炸
  const mine = room.game.routes.filter(r => r.owner === username);
  const byId = new Map(mine.map(r => [r.id, r]));
  const adj = new Map();
  for (const r of mine) {
    if (!adj.has(r.a)) adj.set(r.a, []); if (!adj.has(r.b)) adj.set(r.b, []);
    adj.get(r.a).push([r.b, r.id]); adj.get(r.b).push([r.a, r.id]);
  }
  let best = 0, visited = 0;
  const memo = new Map();
  const dfs = (v, mask, cars) => {
    if (++visited > 50000) return;
    best = Math.max(best, cars);
    const key = v + ':' + mask;
    if (memo.has(key) && memo.get(key) >= cars) return;
    memo.set(key, cars);
    for (const [to, eid] of (adj.get(v) || [])) {
      const bit = 1 << eid;
      if (!(mask & bit)) dfs(to, mask | bit, cars + (byId.get(eid).len || 1));
    }
  };
  for (const v of adj.keys()) dfs(v, 0, 0);
  return best;
}
function canClaim(room, p, route) {
  if (route.owner || p.trains < route.len) return false;
  const need = color => (p.cards[color] || 0) + (p.cards.loco || 0) >= route.len;
  if (route.color === 'gray') return COLORS.some(need) || (p.cards.loco || 0) >= route.len;
  return need(route.color);
}
function payForRoute(p, route) {
  let n = route.len;
  const useLoco = Math.min(p.cards.loco || 0, n);
  p.cards.loco -= useLoco; n -= useLoco;
  const color = route.color === 'gray'
    ? COLORS.slice().sort((a, b) => (p.cards[b] || 0) - (p.cards[a] || 0))[0]
    : route.color;
  // 优先消耗选定颜色，再补其他颜色，确保实际扣减张数正好等于剩余车厢数
  if (color) { const take = Math.min(n, p.cards[color] || 0); p.cards[color] -= take; n -= take; }
  for (const c of COLORS) {
    if (n <= 0) break;
    const take = Math.min(n, p.cards[c] || 0); p.cards[c] -= take; n -= take;
  }
  p.trains -= route.len;
}
function genTickets() {
  const keys = Object.keys(CITIES), out = [];
  for (let i=0;i<keys.length;++i) for (let j=i+1;j<keys.length;++j) {
    const a = keys[i], b = keys[j];
    const dist = Math.abs(CITIES[a].x - CITIES[b].x) + Math.abs(CITIES[a].y - CITIES[b].y);
    out.push({ a, b, points: Math.max(4, Math.min(22, Math.round(dist / 26))) });
  }
  return shuffle(out);
}
function setup(room, log) {
  const deck = buildDeck();
  room.game = {
    routes: ROUTE_DEFS.map(([a,b,len,color], i) => ({ id:i, a, b, len, color, owner:null })),
    deck, face: deck.splice(0,5), ticketDeck: genTickets(), lastRound: false,
    finalTurnsLeft: 0, exhausted: false, result: null
  };
  room.players.forEach(p => {
    p.cards = { red:0,blue:0,green:0,yellow:0,black:0,white:0,loco:0 };
    for (let i=0;i<4;++i) { const c = room.game.deck.pop(); p.cards[c.color]++; }
    p.trains = 45; p.points = 0; p.tickets = [room.game.ticketDeck.pop(), room.game.ticketDeck.pop()];
  });
  room.state.turn = Math.floor(Math.random() * room.players.length);
  log('列车卡与目标卡已发放（每人 4 张车厢卡、2 张目标卡、45 节车厢）');
}
function drawCards(room, p, mode, index, log) {
  const g = room.game;
  let count = 0;
  // 明牌机车卡算抽满 2 张；其余情况明牌取 1 张 + 暗牌取 1 张（或全暗牌 2 张）
  if (mode === 'face' && index !== undefined && g.face[index]) {
    const card = g.face.splice(index, 1)[0];
    p.cards[card.color] = (p.cards[card.color] || 0) + 1;
    count = 1;
    while (g.face.length < 5 && g.deck.length) g.face.push(g.deck.pop());
    if (card.color === 'loco') { log(`${p.name} 抽取明牌 🚂 机车卡（计 2 张）`); return; }
  }
  for (let k = count; k < 2; ++k) {
    const card = g.deck.pop() || (g.face.length ? g.face.splice(0, 1)[0] : null);
    if (!card) { g.exhausted = true; break; }
    p.cards[card.color] = (p.cards[card.color] || 0) + 1;
    count++;
  }
  while (g.face.length < 5 && g.deck.length) g.face.push(g.deck.pop());
  if (!g.deck.length && !g.face.length) g.exhausted = true;
  log(`${p.name} 抽取 ${count} 张列车卡${g.exhausted ? '（牌堆已空）' : ''}`);
}
function finish(room, log) {
  const g = room.game;
  let best = null;
  for (const p of room.players) {
    const adj = buildGraph(room);
    p.routePts = g.routes.filter(r => r.owner === p.username).reduce((s,r) => s + (ROUTE_PTS[r.len] || r.len), 0);
    p.ticketInfo = scoreTickets(room, p, true);
    p.total = p.routePts + p.ticketInfo.pts + (g.longestOwner === p.username ? 10 : 0);
    if (!best || p.total > best.total) best = p;
  }
  g.result = { winner: best.username, points: best.total, scores: room.players.map(p => ({ name:p.name, total:p.total, tickets:p.ticketInfo.pts, routes:p.routePts })) };
  room.status = 'finished';
  log(`🏆 ${best.name} 以 ${best.total} 分赢得车票之旅！`);
  return [best.username].filter(u => !u.startsWith('AI-'));
}
function endTurn(room, idx, log) {
  const g = room.game;
  const p = room.players[idx];
  if (!g.lastRound && (p.trains <= 2 || g.exhausted)) {
    g.lastRound = true;
    g.finalTurnsLeft = room.players.length - 1; // 其余每位玩家各再走 1 回合
    log(`⚠️ ${p.trains <= 2 ? p.name + ' 车厢不足 3 节' : '列车卡牌堆已抽空'}，进入最后一轮（其余玩家各剩 1 回合）！`);
  } else if (g.lastRound) {
    g.finalTurnsLeft--;
    if (g.finalTurnsLeft <= 0) { finish(room, log); return; }
  }
  // 最长连续路线按车厢数判定，平局时原持有者保留
  const scores = room.players.map(q => longestContinuous(room, q.username));
  const maxLen = Math.max(...scores);
  const holder = g.longestOwner ? scores[room.players.findIndex(q => q.username === g.longestOwner)] : 0;
  if (maxLen > 0 && maxLen > holder) {
    g.longestOwner = room.players[scores.indexOf(maxLen)].username;
    g.longestLen = maxLen;
    log(`🚂 ${g.longestOwner} 获得最长连续路线（${maxLen} 节车厢，+10 分）`);
  }
  room.state.turn = (idx + 1) % room.players.length;
}
function aiTurn(room, p, log) {
  const g = room.game;
  const adj = buildGraph(room);
  // 目标卡未连通城市对 -> 寻找需要补足的边
  const pending = p.tickets.filter(t => !connected(adj, t.a, t.b));
  const claimable = g.routes.filter(r => canClaim(room, p, r));
  const routePriority = r => {
    let s = ROUTE_PTS[r.len] || r.len;
    for (const t of pending) {
      if ((r.a === t.a || r.b === t.a || r.a === t.b || r.b === t.b)) s += 14;
    }
    return s;
  };
  claimable.sort((a,b) => routePriority(b) - routePriority(a));
  if (claimable.length && (claimable[0].len >= 3 || pending.length <= 1)) {
    const r = claimable[0];
    payForRoute(p, r); r.owner = p.username;
    p.points += ROUTE_PTS[r.len] || r.len;
    log(`${p.name} 占领 ${CITIES[r.a].name}—${CITIES[r.b].name}（${r.len} 节，+${ROUTE_PTS[r.len]||r.len} 分）`);
  } else {
    // 优先抽明牌里自己需要的颜色
    const wanted = new Set();
    for (const r of g.routes.filter(x => !x.owner && x.len <= Math.max(2, p.trains))) wanted.add(r.color);
    let idx = g.face.findIndex(c => c.color === 'loco' || wanted.has(c.color));
    drawCards(room, p, idx >= 0 ? 'face' : 'deck', idx >= 0 ? idx : undefined, log);
  }
}
function act(room, username, action, log) {
  const g = room.game;
  const idx = room.players.findIndex(p => p.username === username);
  if (idx !== room.state.turn) throw new Error('还没轮到你');
  const p = room.players[idx];
  if (action.type === 'draw') drawCards(room, p, action.source || 'deck', action.index, log);
  else if (action.type === 'claim') {
    const r = g.routes.find(x => x.id === Number(action.routeId));
    if (!r) throw new Error('路线不存在');
    if (!canClaim(room, p, r)) throw new Error('车厢卡不足或车厢不够');
    payForRoute(p, r); r.owner = p.username;
    p.points += ROUTE_PTS[r.len] || r.len;
    log(`${p.name} 占领 ${CITIES[r.a].name}—${CITIES[r.b].name}（${r.len} 节，+${ROUTE_PTS[r.len]||r.len} 分）`);
  } else if (action.type === 'ticket') {
    const t = g.ticketDeck.pop();
    if (!t) throw new Error('目标卡已抽完');
    p.tickets.push(t);
    log(`${p.name} 抽取 1 张目标卡：${CITIES[t.a].name}→${CITIES[t.b].name}（${t.points} 分）`);
  } else throw new Error('未知行动');
  endTurn(room, idx, log);
}
function runBots(room, log) {
  for (let i = 0; i < 400 && room.status === 'playing'; ++i) {
    const p = room.players[room.state.turn];
    if (!p || !p.isBot) break;
    aiTurn(room, p, log);
    endTurn(room, room.state.turn, log);
  }
}
function view(room, username) {
  const g = room.game, p = room.players.find(x => x.username === username);
  const adj = buildGraph(room);
  const lines = [
    `回合：${room.players[room.state.turn].name}${g.lastRound ? ' · ⚠️ 最后一轮' : ''} · 最长连续路线：${g.longestOwner || '暂无'}${g.longestOwner ? ' +10 分' : ''}`,
    ...room.players.map(q => `${q.name}：车厢 ${q.trains} · 路线分 ${q.points}${q.total !== undefined ? ' · 终局总分 ' + q.total : ''}`),
    p ? `你的车厢卡：${COLORS.concat('loco').map(c => COLOR_ICON[c] + (p.cards[c]||0)).join(' ')}` : '',
    p ? `你的目标：${p.tickets.map(t => `${CITIES[t.a].name}→${CITIES[t.b].name}(${t.points}分,${connected(adj,t.a,t.b)?'✅已完成':'进行中'})`).join('；')}` : ''
  ].filter(Boolean);
  const buttons = [];
  const valid = { claimable: [] };
  if (p && room.state.turn === room.players.indexOf(p) && room.status === 'playing') {
    buttons.push({ label:'🚂 抽 2 张车厢卡', action:{type:'draw',source:'deck'}, enabled:true });
    g.face.forEach((c, i) => buttons.push({ label:`${COLOR_ICON[c.color]} 明牌抽(机车算2张)`, action:{type:'draw',source:'face',index:i}, enabled:true }));
    if (g.ticketDeck.length) buttons.push({ label:'🎫 抽目标卡', action:{type:'ticket'}, enabled:true });
    const claimable = g.routes.filter(r => canClaim(room, p, r));
    valid.claimable = claimable.map(r => r.id);
    claimable.slice(0, 8).forEach(r => buttons.push({
      label:`🛤️ 占领 ${CITIES[r.a].name}—${CITIES[r.b].name}(${r.len}节,+${ROUTE_PTS[r.len]||r.len})`,
      action:{type:'claim',routeId:r.id}, enabled:true
    }));
    buttons.splice(18);
  }
  return {
    uiSpec: { title:'车票之旅 · 铁路地图', lines, buttons: buttons.slice(0, 18) },
    visual: { game:'ticket_to_ride', cities:CITIES, routes:g.routes, face:g.face, valid,
      myCards:p ? p.cards : null, myTickets:p ? p.tickets : null, turn:room.state.turn, result:g.result || null }
  };
}
function timeoutMove() { return { type:'draw', source:'deck' }; }
module.exports = { id:'ticket_to_ride', minPlayers:2, maxPlayers:5, setup, act, view, runBots, timeoutMove, CITIES, COLOR_ICON, COLOR_CN, ROUTE_PTS };

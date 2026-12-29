'use strict';
// 卡坦岛：19 格六边形、自选蛇形布点、掷骰产资源、自选强盗与弃牌、自选建造位置、
// 发展卡（骑士/修路/积分/丰收）、最长道路/最大军队、10 分获胜，服务端 AI
const RES = ['wood', 'brick', 'wool', 'grain', 'ore'];
const RES_CN = { wood:'木头', brick:'砖块', wool:'羊毛', grain:'麦子', ore:'矿石' };
const RES_ICON = { wood:'🪵', brick:'🧱', wool:'🐑', grain:'🌾', ore:'⛏️' };
const TERRAIN = [
  ...Array(4).fill('forest'), ...Array(4).fill('pasture'), ...Array(4).fill('fields'),
  ...Array(3).fill('hills'), ...Array(3).fill('mountains'), 'desert'
];
const TERRAIN_RES = { forest:'wood', pasture:'wool', fields:'grain', hills:'brick', mountains:'ore', desert:null };
const TERRAIN_ICON = { forest:'🌲', pasture:'🌿', fields:'🌾', hills:'🧱', mountains:'⛰️', desert:'🏜️' };
const NUMBERS = [2,3,3,4,4,5,5,6,6,8,8,9,9,10,10,11,11,12];
const COST = { road:{wood:1,brick:1}, settlement:{wood:1,brick:1,wool:1,grain:1}, city:{grain:2,ore:3}, dev:{wool:1,grain:1,ore:1} };
const PIPS = {2:1,3:2,4:3,5:4,6:5,8:5,9:4,10:3,11:2,12:1};

function shuffle(a) { for (let i=a.length-1;i>0;--i){ const j=Math.floor(Math.random()*(i+1)); [a[i],a[j]]=[a[j],a[i]]; } return a; }

function buildBoard() {
  const coords = [];
  for (let q=-2;q<=2;++q) for (let r=-2;r<=2;++r) if (Math.abs(q+r)<=2) coords.push({q,r});
  // 沙漠固定在 19 格的中心（第 10 格），强盗开局放在中间沙漠格，符合官方起始规则
  const terrains = shuffle(TERRAIN.filter(t => t !== 'desert'));
  terrains.splice(9, 0, 'desert');
  const nums = shuffle(NUMBERS.slice());
  const vertices = new Map(), byId = new Map(), edges = new Map();
  const tiles = coords.map((c, i) => {
    const terrain = terrains[i];
    const cx = Math.sqrt(3) * (c.q + c.r / 2), cy = 1.5 * c.r;
    const vs = [];
    for (let k=0;k<6;++k) {
      const ang = (60*k - 30) * Math.PI / 180;
      const key = `${Math.round((cx + Math.cos(ang))*10)},${Math.round((cy + Math.sin(ang))*10)}`;
      if (!vertices.has(key)) {
        const v = { id: byId.size, key, tiles: [], adj: [] };
        vertices.set(key, v); byId.set(v.id, v);
      }
      const v = vertices.get(key);
      if (!v.tiles.includes(i)) v.tiles.push(i);
      vs.push(v.id);
    }
    for (let k=0;k<6;++k) {
      const a = vs[k], b = vs[(k+1)%6];
      const ek = a < b ? `${a}-${b}` : `${b}-${a}`;
      if (!edges.has(ek)) {
        edges.set(ek, { id: edges.size, a, b, tiles: [] });
        byId.get(a).adj.push(b); byId.get(b).adj.push(a);
      }
      if (!edges.get(ek).tiles.includes(i)) edges.get(ek).tiles.push(i);
    }
    return { id:i, q:c.q, r:c.r, cx, cy, terrain, res: TERRAIN_RES[terrain],
             num: terrain === 'desert' ? 0 : nums.pop(), vertices: vs };
  });
  return { tiles, vertices: [...byId.values()], edges: [...edges.values()],
           robber: tiles.find(t => t.terrain === 'desert').id }; // 中心沙漠格
}
function canPay(res, cost) { return Object.entries(cost).every(([k,v]) => (res[k]||0) >= v); }
function pay(res, cost) { for (const [k,v] of Object.entries(cost)) res[k] -= v; }
function totalRes(res) { return RES.reduce((s,k) => s + (res[k]||0), 0); }
function emptyRes() { return { wood:0, brick:0, wool:0, grain:0, ore:0 }; }

// ---------- 合法性查询（房间状态全部可 JSON 序列化，不用 Set） ----------
function ownerAtVertex(room, vid) {
  const b = room.game.buildings;
  const s = b.settlements.find(x => x.vertex === vid);
  if (s) return s.owner;
  const c = b.cities.find(x => x.vertex === vid);
  return c ? c.owner : null;
}
function edgeUsed(room, eid) { return room.game.buildings.roads.some(r => r.id === eid); }
function vertexUsed(room, vid) { return !!ownerAtVertex(room, vid); }
function myBuildingVerts(room, username) {
  const b = room.game.buildings;
  return b.settlements.filter(x => x.owner === username).map(x => x.vertex)
    .concat(b.cities.filter(x => x.owner === username).map(x => x.vertex));
}
function myRoadVerts(room, username) {
  const out = [];
  for (const r of room.game.buildings.roads.filter(x => x.owner === username)) {
    if (!out.includes(r.a)) out.push(r.a);
    if (!out.includes(r.b)) out.push(r.b);
  }
  return out;
}
function blockedOpponent(room, username, vid) {
  const o = ownerAtVertex(room, vid);
  return !!o && o !== username;
}
function validSetupVertices(room) {
  const b = room.game.board;
  // 官方蛇形布点：只要求距其他村落至少 1 条边，第二村落不要求连着自己的道路
  return b.vertices.filter(v => !vertexUsed(room, v.id) && !v.adj.some(a => vertexUsed(room, a))).map(v => v.id);
}
function validSetupEdges(room) {
  const lastV = room.game.lastSetupVertex;
  if (lastV == null) return [];
  return room.game.board.edges.filter(e => !edgeUsed(room, e.id) && (e.a === lastV || e.b === lastV)).map(e => e.id);
}
function validVertices(room, username, type) {
  const g = room.game, b = g.board;
  if (type === 'city') return myBuildingVerts(room, username).filter(v => g.buildings.settlements.some(s => s.owner === username && s.vertex === v));
  if (type === 'settlement') {
    const roadVerts = myRoadVerts(room, username);
    return b.vertices.filter(v => !vertexUsed(room, v.id) && !v.adj.some(a => vertexUsed(room, a))
      && roadVerts.includes(v.id)).map(v => v.id);
  }
  return [];
}
function validEdges(room, username) {
  const b = room.game.board;
  const anchors = myBuildingVerts(room, username).concat(myRoadVerts(room, username));
  return b.edges.filter(e => !edgeUsed(room, e.id) &&
    ((anchors.includes(e.a) && !blockedOpponent(room, username, e.a)) ||
     (anchors.includes(e.b) && !blockedOpponent(room, username, e.b)))).map(e => e.id);
}
function longestPath(room, username) {
  // 最长连续道路：对手的村落/城市会打断道路链；DFS 状态做上限保护
  const mine = room.game.buildings.roads.filter(r => r.owner === username);
  const adj = new Map();
  for (const r of mine) {
    if (!adj.has(r.a)) adj.set(r.a, []); if (!adj.has(r.b)) adj.set(r.b, []);
    adj.get(r.a).push([r.b, r.id]); adj.get(r.b).push([r.a, r.id]);
  }
  let best = 0, visited = 0;
  const dfs = (v, used) => {
    if (++visited > 30000) return;
    best = Math.max(best, used.size);
    if (blockedOpponent(room, username, v) && used.size > 0) return;
    for (const [to, eid] of (adj.get(v) || [])) if (!used.has(eid)) { used.add(eid); dfs(to, used); used.delete(eid); }
  };
  for (const v of adj.keys()) if (!blockedOpponent(room, username, v)) dfs(v, new Set());
  return best;
}
function vpOf(room, p) {
  const b = room.game.buildings;
  const s = b.settlements.filter(x => x.owner === p.username).length;
  const c = b.cities.filter(x => x.owner === p.username).length;
  return s + c*2 + (p.vpCards||0)
    + (room.game.longestRoadOwner === p.username ? 2 : 0)
    + (room.game.largestArmyOwner === p.username ? 2 : 0);
}
function updateAwards(room, log) {
  const g = room.game;
  const lens = room.players.map(p => longestPath(room, p.username));
  let maxLen = Math.max(4, ...lens), lrUser = null;
  if (maxLen >= 5) {
    const holderIdx = g.longestRoadOwner ? room.players.findIndex(p => p.username === g.longestRoadOwner) : -1;
    if (holderIdx >= 0 && lens[holderIdx] === maxLen) lrUser = g.longestRoadOwner; // 平局原持有者保留
    else lrUser = room.players[lens.indexOf(maxLen)].username;
  }
  if (lrUser !== g.longestRoadOwner) {
    g.longestRoadOwner = lrUser; g.longestRoadLen = lrUser ? maxLen : 4;
    if (lrUser) log(`🛣️ ${lrUser} 获得最长道路奖（${maxLen} 段，+2 分）`);
    else log('🛣️ 最长道路奖已失效（不足 5 段或被对手打断）');
  }
  let laUser = null, laN = Math.max(2, ...room.players.map(p => p.knights || 0));
  if (laN >= 3) {
    const holder = room.players.find(p => p.username === g.largestArmyOwner);
    if (holder && (holder.knights || 0) === laN) laUser = holder.username;
    else laUser = room.players.find(p => (p.knights || 0) === laN).username;
  }
  if (laUser !== g.largestArmyOwner) {
    g.largestArmyOwner = laUser; g.largestArmyN = laUser ? laN : 2;
    if (laUser) log(`⚔️ ${laUser} 获得最大军队奖（${laN} 张骑士，+2 分）`);
  }
}
function checkWin(room, log) {
  const winner = room.players.find(q => vpOf(room, q) >= 10);
  if (!winner) return false;
  room.status = 'finished';
  room.game.result = { winner: winner.username, points: vpOf(room, winner) };
  log(`🏆 ${winner.name} 达到 ${room.game.result.points} 分，赢得卡坦岛！`);
  return true;
}
function startRobberMove(room, log) {
  const g = room.game;
  g.robberFrom = g.board.robber;
  g.discardQueue = [];
  // 官方规则：掷出 7 时，手牌超过 7 张的玩家先各自弃掉一半（向下取整）
  for (const q of room.players) {
    const n = totalRes(q.res);
    if (n > 7) g.discardQueue.push({ username:q.username, left:Math.floor(n / 2) });
  }
  if (g.discardQueue.length) {
    g.phase = 'discard';
    const names = g.discardQueue.map(x => room.players.find(p => p.username === x.username).name).join('、');
    log(`🎲 掷出 7！${names} 手牌超 7 张，需先弃掉一半`);
  } else {
    g.phase = 'robber_move';
    log('🎲 掷出 7！请移动强盗');
  }
}
function discardOne(room, username, res, log) {
  const g = room.game, p = room.players.find(q => q.username === username);
  const q = (g.discardQueue || [])[0];
  if (!p || !q || q.username !== username) throw new Error('当前不需要你弃牌');
  if (!RES.includes(res) || (p.res[res] || 0) <= 0) throw new Error('没有该资源可弃');
  p.res[res]--; q.left--;
  log(`${p.name} 弃掉 1 ${RES_CN[res]}`);
  if (q.left <= 0) {
    g.discardQueue.shift();
    if (!g.discardQueue.length) { g.phase = 'robber_move'; log('👉 弃牌完成，请移动强盗'); }
  }
}
function pickRobberTile(room) {
  const b = room.game.board;
  const actor = room.players[room.state.turn];
  const cands = b.tiles.filter(t => t.id !== b.robber);
  cands.sort((a, c) => {
    const score = t => t.vertices.reduce((s, vid) => {
      const o = ownerAtVertex(room, vid);
      return s + (o && o !== actor.username && totalRes(room.players.find(q => q.username === o).res) > 0
        ? (PIPS[t.num] || 0) * 3 : 0);
    }, 0) - (t.id === room.game.robberFrom ? 99 : 0);
    return score(c) - score(a);
  });
  return cands[0];
}
function moveRobber(room, p, tileId, log) {
  const g = room.game, t = g.board.tiles.find(x => x.id === tileId);
  if (!t || t.id === g.board.robber) throw new Error('强盗必须移到其他格子');
  g.board.robber = t.id;
  log(`🕵️ ${p.name} 将强盗移至 ${TERRAIN_ICON[t.terrain]}${t.num ? '(' + t.num + ')' : ''}`);
  const victims = room.players.filter(q => q.username !== p.username && totalRes(q.res) > 0 &&
    (q.username === ownerAtVertex(room, tileId) || g.buildings.settlements.some(s => s.owner === q.username && t.vertices.includes(s.vertex)) ||
     g.buildings.cities.some(c => c.owner === q.username && t.vertices.includes(c.vertex))));
  if (!victims.length) {
    g.robberVictims = [];
    g.phase = 'main';
    updateAwards(room, log);
    checkWin(room, log);
    return;
  }
  g.robberVictims = victims.map(q => q.username);
  if (victims.length === 1) stealFrom(room, p, victims[0].username, log);
  else g.phase = 'robber_steal';
}
function stealFrom(room, p, target, log) {
  const g = room.game, v = room.players.find(q => q.username === target);
  if (!v || !(g.robberVictims || []).includes(target) || totalRes(v.res) <= 0) throw new Error('不能抢夺该玩家');
  const pool = RES.filter(k => (v.res[k]||0) > 0);
  const k = pool[Math.floor(Math.random()*pool.length)];
  v.res[k]--; p.res[k] = (p.res[k]||0) + 1;
  log(`🕵️ ${p.name} 从 ${v.name} 抢走 1 ${RES_CN[k]}`);
  g.robberVictims = [];
  g.phase = 'main';
  updateAwards(room, log);
  checkWin(room, log);
}
function rollDice(room, p, log) {
  const g = room.game, b = g.board;
  const d1 = 1 + Math.floor(Math.random()*6), d2 = 1 + Math.floor(Math.random()*6), total = d1 + d2;
  g.lastRoll = { d1, d2, total };
  g.devPlayedRound = null;
  log(`${p.name} 掷骰 ${d1}+${d2}=${total}`);
  if (total === 7) { startRobberMove(room, log); return; }
  const gains = room.players.map(() => emptyRes());
  for (const t of b.tiles) {
    if (t.num !== total || t.id === b.robber || !t.res) continue;
    for (const vid of t.vertices) {
      const s = g.buildings.settlements.find(x => x.vertex === vid);
      const c = g.buildings.cities.find(x => x.vertex === vid);
      const owner = s ? s.owner : c ? c.owner : null;
      const pi = room.players.findIndex(q => q.username === owner);
      if (pi >= 0) gains[pi][t.res] += s ? 1 : 2;
    }
  }
  room.players.forEach((q, i) => {
    for (const k of RES) q.res[k] = (q.res[k]||0) + gains[i][k];
    const got = RES.filter(k => gains[i][k] > 0).map(k => `${RES_ICON[k]}${gains[i][k]}`).join(' ');
    if (got) log(`${q.name} 收获 ${got}`);
  });
  g.phase = 'main';
}
function buildSomething(room, p, type, target, log) {
  const g = room.game;
  const free = type === 'road' && (g.freeRoads || 0) > 0;
  if (!free && !canPay(p.res, COST[type])) throw new Error('资源不足');
  if (type === 'road') {
    const ids = validEdges(room, p.username);
    const eid = Number(target);
    if (!ids.includes(eid)) throw new Error('道路位置不合法：必须连着自己的道路或建筑，且不能被对手村落阻断');
    const e = g.board.edges.find(x => x.id === eid);
    if (free) g.freeRoads--; else pay(p.res, COST.road);
    g.buildings.roads.push({ owner: p.username, id: e.id, a: e.a, b: e.b });
    log(`${p.name} 铺设道路 #${e.id}${free ? '（修路卡免费）' : ''}`);
  } else if (type === 'settlement') {
    const ids = validVertices(room, p.username, 'settlement');
    const vid = Number(target);
    if (!ids.includes(vid)) throw new Error('村落位置不合法：需间隔至少 1 格且连着自己的道路');
    pay(p.res, COST.settlement);
    g.buildings.settlements.push({ owner: p.username, vertex: vid });
    log(`${p.name} 建造村落 #${vid}（+1 分）`);
  } else if (type === 'city') {
    const ids = validVertices(room, p.username, 'city');
    const vid = Number(target);
    if (!ids.includes(vid)) throw new Error('只能把自己的村落升级为城市');
    pay(p.res, COST.city);
    g.buildings.settlements = g.buildings.settlements.filter(s => !(s.owner === p.username && s.vertex === vid));
    g.buildings.cities.push({ owner: p.username, vertex: vid });
    log(`${p.name} 升级城市 #${vid}（+2 分）`);
  }
  updateAwards(room, log);
  checkWin(room, log);
}
function drawDev(room, p, log) {
  const g = room.game;
  if (!canPay(p.res, COST.dev)) throw new Error('资源不足');
  pay(p.res, COST.dev);
  const r = Math.random();
  if (r < .55) { p.devCards.push('knight'); log(`${p.name} 抽到骑士卡（打出可移动强盗并计入最大军队）`); }
  else if (r < .8) { p.vpCards++; log(`${p.name} 抽到积分卡（+1 分）`); }
  else if (r < .92) { p.devCards.push('road'); log(`${p.name} 抽到修路卡（可免费铺 2 条路）`); }
  else { const k = RES[Math.floor(Math.random()*5)]; p.res[k] += 2; log(`${p.name} 抽到丰收卡（+2 ${RES_CN[k]}）`); }
  updateAwards(room, log);
  checkWin(room, log);
}
function playKnight(room, p, log) {
  const g = room.game;
  if (!p.devCards.includes('knight')) throw new Error('没有骑士卡');
  if (g.devPlayedRound === g.round) throw new Error('每回合只能打出 1 张发展卡');
  if (p.devBoughtRound === g.round) throw new Error('刚抽到的骑士卡本回合不能打出');
  p.devCards.splice(p.devCards.indexOf('knight'), 1);
  p.knights = (p.knights||0) + 1;
  g.devPlayedRound = g.round;
  log(`${p.name} 打出骑士卡（骑士 ${p.knights}）`);
  updateAwards(room, log);
  if (checkWin(room, log)) return;
  g.phase = 'knight';
  g.robberFrom = g.board.robber;
}
function playRoadCard(room, p, log) {
  const g = room.game;
  if (!p.devCards.includes('road')) throw new Error('没有修路卡');
  if (g.devPlayedRound === g.round) throw new Error('每回合只能打出 1 张发展卡');
  if (p.devBoughtRound === g.round) throw new Error('刚抽到的修路卡本回合不能打出');
  p.devCards.splice(p.devCards.indexOf('road'), 1);
  g.devPlayedRound = g.round;
  g.freeRoads = (g.freeRoads || 0) + 2;
  log(`${p.name} 打出修路卡（可免费铺 2 条路）`);
}

// ---------- 单一 AI 决策：由 runBots 统一驱动，act 内不递归调用 AI ----------
function potentialSecondSpots(room, vid, excludeVid) {
  const b = room.game.board;
  return b.vertices[vid].adj.filter(a => a !== excludeVid && !vertexUsed(room, a) &&
    !b.vertices[a].adj.some(x => x !== excludeVid && vertexUsed(room, x))).length;
}
function botAction(room, p, log) {
  const g = room.game;
  if (g.phase === 'discard') {
    const q = g.discardQueue[0];
    if (!q || q.username !== p.username) return null;
    const pool = RES.filter(k => (p.res[k] || 0) > 0);
    // 保留稀有资源，优先弃数量最多的
    pool.sort((a, b) => (p.res[b] || 0) - (p.res[a] || 0));
    return { type:'discard', give:pool[0] };
  }
  if (g.phase === 'setup_settle') {
    let ids = validSetupVertices(room);
    if (!ids.length) return null;
    const b = g.board;
    const score = vid => b.vertices[vid].tiles.reduce((s, ti) => {
      const t = b.tiles[ti];
      if (!t.res) return s;
      return s + (PIPS[t.num] || 0) * 2 + new Set(b.vertices[vid].tiles.filter(x => b.tiles[x].res)).size;
    }, 0) + potentialSecondSpots(room, vid, vid) * 2.5;
    if (g.setupStep < room.players.length) {
      const ok = ids.filter(vid => potentialSecondSpots(room, vid, vid) > 0);
      if (ok.length) ids = ok;
    }
    ids.sort((a, c) => score(c) - score(a));
    return { type:'setup_settle', vertex:ids[0] };
  }
  if (g.phase === 'setup_road') {
    let ids = validSetupEdges(room);
    if (!ids.length) return null;
    const b = g.board, lastV = g.lastSetupVertex;
    const score = eid => {
      const e = b.edges.find(x => x.id === eid);
      return potentialSecondSpots(room, e.a === lastV ? e.b : e.a, lastV);
    };
    const ok = ids.filter(eid => score(eid) > 0);
    if (ok.length) ids = ok;
    ids.sort((a, c) => score(c) - score(a));
    return { type:'setup_road', edge:ids[0] };
  }
  if (g.phase === 'roll') return { type:'roll' };
  if (g.phase === 'robber_move' || g.phase === 'knight') {
    const t = pickRobberTile(room);
    return t ? { type:'robber', tile:t.id } : null;
  }
  if (g.phase === 'robber_steal') {
    const list = g.robberVictims || [];
    return list.length ? { type:'steal', target:list[Math.floor(Math.random()*list.length)] } : null;
  }
  if (g.phase === 'main') {
    const cityV = validVertices(room, p.username, 'city');
    const settleV = validVertices(room, p.username, 'settlement');
    const roadE = validEdges(room, p.username);
    if (canPay(p.res, COST.city) && cityV.length) return { type:'build', building:'city', vertex:cityV[0] };
    if (canPay(p.res, COST.settlement) && settleV.length) return { type:'build', building:'settlement', vertex:settleV[0] };
    if (p.devCards.includes('knight') && Math.random() < .5 && g.devPlayedRound !== g.round && p.devBoughtRound !== g.round)
      return { type:'play_dev', card:'knight' };
    if (p.devCards.includes('road') && (g.freeRoads || 0) === 0 && roadE.length && g.devPlayedRound !== g.round && p.devBoughtRound !== g.round)
      return { type:'play_dev', card:'road' };
    if ((g.freeRoads || 0) > 0 && roadE.length) return { type:'build', building:'road', edge:roadE[0] };
    if (canPay(p.res, COST.dev)) return { type:'buy_dev' };
    if (canPay(p.res, COST.road) && roadE.length && Math.random() < .55) return { type:'build', building:'road', edge:roadE[0] };
    const want = RES.slice().sort((a,b) => (p.res[a]||0) - (p.res[b]||0))[0];
    const give = RES.find(k => k !== want && (p.res[k]||0) >= 4);
    if (give) return { type:'bank_trade', give, want };
    return { type:'end' };
  }
  return null;
}

function setup(room, log) {
  const board = buildBoard();
  room.game = {
    board, phase:'setup_settle', round:1, lastRoll:null,
    setupOrder: room.players.map(p => p.username).concat(room.players.slice().reverse().map(p => p.username)),
    setupStep: 0, lastSetupVertex: null,
    longestRoadOwner:null, longestRoadLen:4, largestArmyOwner:null, largestArmyN:2,
    robberVictims: [], discardQueue: [], freeRoads: 0, devPlayedRound: null,
    buildings: { settlements: [], cities: [], roads: [] }
  };
  room.players.forEach(p => {
    p.res = emptyRes();
    p.devCards = []; p.vpCards = 0; p.knights = 0; p.devBoughtRound = -1;
  });
  room.state.turn = 0;
  log('19 格岛屿已生成。请按蛇形顺序自选村落与相邻道路（开局第二轮村落旁自动获得初始资源）');
}
function placeSetupSettlement(room, p, vid, log) {
  const g = room.game;
  const ids = validSetupVertices(room);
  if (!ids.includes(vid)) throw new Error('村落位置不合法：需与其他村落间隔至少 1 条边');
  g.buildings.settlements.push({ owner:p.username, vertex:vid });
  g.lastSetupVertex = vid;
  g.phase = 'setup_road';
  if (g.setupStep >= room.players.length) {
    for (const ti of g.board.vertices[vid].tiles) {
      const t = g.board.tiles[ti];
      if (t.res) p.res[t.res] = (p.res[t.res]||0) + 1;
    }
    log(`${p.name} 放置第二个村落 #${vid}，获得相邻初始资源`);
  } else log(`${p.name} 放置首个村落 #${vid}`);
}
function placeSetupRoad(room, p, eid, log) {
  const g = room.game;
  const ids = validSetupEdges(room);
  if (!ids.includes(eid)) throw new Error('道路必须紧挨刚放下的村落');
  const e = g.board.edges.find(x => x.id === eid);
  g.buildings.roads.push({ owner:p.username, id:e.id, a:e.a, b:e.b });
  g.setupStep++;
  g.lastSetupVertex = null;
  if (g.setupStep >= g.setupOrder.length) {
    g.phase = 'roll';
    room.state.turn = 0;
    log('蛇形布点完成！第 1 轮开始，由 ' + room.players[0].name + ' 掷骰');
    return;
  }
  g.phase = 'setup_settle';
  room.state.turn = room.players.findIndex(q => q.username === g.setupOrder[g.setupStep]);
  log(`轮到 ${room.players[room.state.turn].name} 放置第 ${g.setupStep >= room.players.length ? 2 : 1} 个村落`);
}
function act(room, username, action, log) {
  const g = room.game;
  const idx = room.players.findIndex(p => p.username === username);
  if (g.phase === 'discard') {
    if (action.type !== 'discard') throw new Error('请先弃掉一半手牌');
    discardOne(room, username, action.give, log);
    return;
  }
  if (idx !== room.state.turn) throw new Error('还没轮到你');
  const p = room.players[idx];
  if (g.phase === 'setup_settle') {
    if (action.type !== 'setup_settle') throw new Error('请先在地图上点选村落位置');
    placeSetupSettlement(room, p, Number(action.vertex), log);
    return;
  }
  if (g.phase === 'setup_road') {
    if (action.type !== 'setup_road') throw new Error('请点选紧挨村落的道路');
    placeSetupRoad(room, p, Number(action.edge), log);
    return;
  }
  if (g.phase === 'robber_move' || g.phase === 'knight') {
    if (action.type !== 'robber') throw new Error('请点选强盗要移到的格子');
    moveRobber(room, p, Number(action.tile), log);
    return;
  }
  if (g.phase === 'robber_steal') {
    if (action.type !== 'steal') throw new Error('请选择要抢夺的玩家');
    stealFrom(room, p, String(action.target), log);
    return;
  }
  if (action.type === 'roll') {
    if (g.phase !== 'roll') throw new Error('本回合已掷过骰子');
    rollDice(room, p, log);
    return;
  }
  if (g.phase !== 'main') throw new Error('当前阶段不能执行此操作');
  if (action.type === 'build') {
    const t = action.building;
    if (!['road','settlement','city'].includes(t)) throw new Error('未知建造类型');
    const target = t === 'road' ? action.edge : action.vertex;
    if (target === undefined || target === null) throw new Error('请在地图上选择建造位置');
    buildSomething(room, p, t, target, log);
  } else if (action.type === 'bank_trade') {
    const give = action.give, want = action.want;
    if (!RES.includes(give) || !RES.includes(want) || give === want || (p.res[give]||0) < 4) throw new Error('银行交易需 4 份同种资源');
    p.res[give] -= 4; p.res[want] += 1; log(`${p.name} 银行 4:1：4 ${RES_CN[give]} → 1 ${RES_CN[want]}`);
  } else if (action.type === 'buy_dev') {
    drawDev(room, p, log);
    p.devBoughtRound = g.round;
  } else if (action.type === 'play_dev' && action.card === 'knight') {
    playKnight(room, p, log);
  } else if (action.type === 'play_dev' && action.card === 'road') {
    playRoadCard(room, p, log);
  } else if (action.type === 'end') {
    if (checkWin(room, log)) return;
    room.state.turn = (idx + 1) % room.players.length;
    if (room.state.turn === 0) g.round++;
    g.phase = 'roll';
    g.robberVictims = [];
    g.discardQueue = [];
    g.freeRoads = 0;
    log(`轮到 ${room.players[room.state.turn].name}（第 ${g.round} 轮）`);
  } else throw new Error('行动不合法');
}
function runBots(room, log) {
  for (let i = 0; i < 300 && room.status === 'playing'; ++i) {
    const g = room.game;
    let p;
    if (g.phase === 'discard') {
      const q = (g.discardQueue || [])[0];
      p = q && room.players.find(x => x.username === q.username);
    } else p = room.players[room.state.turn];
    if (!p || !p.isBot) break;
    const mv = botAction(room, p, log);
    if (!mv) break;
    act(room, p.username, mv, log);
  }
}
function view(room, username) {
  const g = room.game, p = room.players.find(x => x.username === username);
  const myTurn = p && room.state.turn === room.players.indexOf(p);
  const phaseName = {
    setup_settle:'开局布点 · 选村落', setup_road:'开局布点 · 选道路',
    roll:'掷骰', main:'建造 / 交易', discard:'掷出 7 · 弃一半手牌',
    robber_move:'移动强盗', robber_steal:'抢夺资源', knight:'打出骑士 · 移强盗'
  }[g.phase] || g.phase;
  const lines = [
    `第 ${g.round} 轮 · 阶段：${phaseName} · ${g.lastRoll ? '最近掷骰 ' + g.lastRoll.d1 + '+' + g.lastRoll.d2 + '=' + g.lastRoll.total : '尚未掷骰'}`,
    ...room.players.map(q => `${q.name}：${vpOf(room,q)} 分 · 🪵${q.res.wood||0} 🧱${q.res.brick||0} 🐑${q.res.wool||0} 🌾${q.res.grain||0} ⛏️${q.res.ore||0}${q.username === username ? '（你）' : ''}`),
    g.longestRoadOwner ? `🛣️ 最长道路：${g.longestRoadOwner}（+2）` : '',
    g.largestArmyOwner ? `⚔️ 最大军队：${g.largestArmyOwner}（+2）` : '',
    (g.freeRoads || 0) > 0 ? `🃏 修路卡剩余免费道路：${g.freeRoads} 条` : '',
    p && p.devCards.length ? `你的发展卡：${p.devCards.map(c => ({knight:'骑士',road:'修路'}[c]||c)).join('、')}` : '',
    '胜利条件：10 分 · 道路🪵🧱 / 村落🪵🧱🐑🌾 / 城市🌾🌾⛏️⛏️⛏️ / 发展卡🐑🌾⛏️'
  ].filter(Boolean);
  const buttons = [];
  const valid = { setupVertices:[], setupEdges:[], robberTiles:[], roads:[], settlements:[], cities:[] };
  const dq = (g.discardQueue || [])[0];
  if (dq && dq.username === username && room.status === 'playing') {
    lines.push(`👉 你手牌超 7 张，还需弃掉 ${dq.left} 张`);
    for (const k of RES) if ((p.res[k]||0) > 0)
      buttons.push({ label:`弃 1 ${RES_ICON[k]}${RES_CN[k]}`, action:{type:'discard',give:k}, enabled:true });
  } else if (myTurn && room.status === 'playing') {
    if (g.phase === 'setup_settle') {
      valid.setupVertices = validSetupVertices(room);
      lines.push(`👉 请在地图上点击高亮顶点放置第 ${g.setupStep >= room.players.length ? 2 : 1} 个村落`);
    } else if (g.phase === 'setup_road') {
      valid.setupEdges = validSetupEdges(room);
      lines.push('👉 请点击紧挨村落的金色高亮路段铺设道路');
    } else if (g.phase === 'robber_move' || g.phase === 'knight') {
      valid.robberTiles = g.board.tiles.filter(t => t.id !== g.board.robber).map(t => t.id);
      lines.push('👉 掷出 7 或打出骑士：请点击地图上的任意其他格子移动强盗');
    } else if (g.phase === 'robber_steal') {
      (g.robberVictims || []).forEach(name => buttons.push({ label:`🖐️ 抢夺 ${name} 的 1 张资源`, action:{type:'steal',target:name}, enabled:true }));
    } else if (g.phase === 'roll') {
      buttons.push({ label:'🎲 掷骰收获', action:{type:'roll'}, enabled:true });
    } else if (g.phase === 'main') {
      const cityV = validVertices(room, p.username, 'city');
      const settleV = validVertices(room, p.username, 'settlement');
      const roadE = validEdges(room, p.username);
      const free = (g.freeRoads || 0) > 0;
      if (canPay(p.res, COST.city) && cityV.length) {
        valid.cities = cityV;
        buttons.push({ label:'🏰 升城市（点选位置）', action:{type:'select',building:'city'}, enabled:true });
      }
      if (canPay(p.res, COST.settlement) && settleV.length) {
        valid.settlements = settleV;
        buttons.push({ label:'🏠 建村落（点选位置）', action:{type:'select',building:'settlement'}, enabled:true });
      }
      if ((free || canPay(p.res, COST.road)) && roadE.length) {
        valid.roads = roadE;
        buttons.push({ label: free ? `🛣️ 免费铺路（剩余 ${g.freeRoads}，点选位置）` : '🛣️ 铺路（点选位置）',
          action:{type:'select',building:'road'}, enabled:true });
      }
      if (canPay(p.res, COST.dev)) buttons.push({ label:'🃏 抽发展卡', action:{type:'buy_dev'}, enabled:true });
      if (p.devCards.includes('road') && g.devPlayedRound !== g.round && p.devBoughtRound !== g.round)
        buttons.push({ label:'🃏 打出修路卡（免费 2 条路）', action:{type:'play_dev',card:'road'}, enabled:true });
      if (p.devCards.includes('knight') && g.devPlayedRound !== g.round && p.devBoughtRound !== g.round)
        buttons.push({ label:'⚔️ 打出骑士卡（移强盗）', action:{type:'play_dev',card:'knight'}, enabled:true });
      const want = RES.slice().sort((a,b) => (p.res[a]||0)-(p.res[b]||0))[0];
      const give = RES.find(k => k !== want && (p.res[k]||0) >= 4);
      if (give) buttons.push({ label:`🔄 4${RES_CN[give]}换1${RES_CN[want]}`, action:{type:'bank_trade',give,want}, enabled:true });
      buttons.push({ label:'✅ 结束回合', action:{type:'end'}, enabled:true });
    }
  }
  return {
    uiSpec: { title:'卡坦岛 · 拓荒', lines, buttons },
    visual: { game:'catan', board:g.board, buildings:g.buildings, lastRoll:g.lastRoll,
      myRes:p ? p.res : null, myDev:p ? p.devCards : [], turn:room.state.turn,
      phase:g.phase, setupStep:g.setupStep, valid, result:g.result || null }
  };
}
function timeoutMove(room) {
  const g = room.game;
  let p = g.phase === 'discard' ? room.players.find(q => q.username === (g.discardQueue || [])[0]?.username)
    : room.players[room.state.turn];
  if (!p) return null;
  const mv = botAction(room, p, () => {});
  return mv ? Object.assign({ by:p.username }, mv) : null;
}
module.exports = { id:'catan', minPlayers:2, maxPlayers:4, setup, act, view, runBots, timeoutMove,
  RES_CN, RES_ICON, TERRAIN_ICON, COST, validVertices, validEdges, vpOf, longestPath };

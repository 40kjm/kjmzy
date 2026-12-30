'use strict';
const crypto = require('crypto');
const db = require('./db');
const chat = require('./chat');
const { HttpError } = db;

const dice = require('./games/dice.js');
const plugins = {
  dou_dizhu: require('./games/dou_dizhu.js'),
  catan: require('./games/catan.js'),
  ticket_to_ride: require('./games/ticket_to_ride.js'),
  avalon: require('./games/avalon.js')
};

const GAMES = [
  { id:'dou_dizhu', name:'斗地主', minPlayers:3, maxPlayers:3, status:'ready', icon:'🃏',
    desc:'经典三人竞技：叫分抢地主、炸弹王炸、服务端 AI 会自动算牌出牌' },
  { id:'catan', name:'卡坦岛', minPlayers:2, maxPlayers:4, status:'ready', icon:'🏝️',
    desc:'19 格六边形岛屿：九港 3:1/2:1、玩家自由交易、掷骰收资源、强盗与最长道路' },
  { id:'ticket_to_ride', name:'车票之旅', minPlayers:2, maxPlayers:5, status:'ready', icon:'🚂',
    desc:'北美铁路图：收集车厢卡、占领线路、完成目标卡、争夺最长连续路线' },
  { id:'avalon', name:'阿瓦隆', minPlayers:5, maxPlayers:10, status:'ready', icon:'🗡️',
    desc:'隐藏阵营推理：梅林、派西维尔、刺客，组队投票、任务成败与终局刺杀' },
  { id:'selftest', name:'科技喵·骰子工坊', minPlayers:2, maxPlayers:4, status:'ready', demo:true, icon:'🎲',
    desc:'联机/AI/隐藏信息/结算全流程示例，上手最快' },
  { id:'shanhe', name:'山河沙盘', minPlayers:1, maxPlayers:1, status:'ready', external:'https://shanheshapan.us.ci/',
    icon:'🏯', desc:'原版内嵌：宣纸水墨风沙盘策略大作，自带原站账号、存档与联机，进入即玩',
    guide:'shanhe_guide', netLabel:'沙盘策略 · 点对点联机（建议同网/热点）', netMode:'p2p' },
  { id:'hullqin', name:'HullQin 桌游合集', minPlayers:1, maxPlayers:1, status:'ready', external:'https://game.hullqin.cn/',
    icon:'🎲', desc:'70+ 款即玩联机桌游：UNO、狼人杀、卡坦岛、璀璨宝石、飞行棋、斗地主、卡卡颂、七大奇迹、铁路环游……建房邀好友跨网同玩',
    guide:'hullqin_guide', netLabel:'联机桌游合集 · 服务器中转跨网', netMode:'server' },
  { id:'playstrategy', name:'PlayStrategy 棋类大厅', minPlayers:1, maxPlayers:1, status:'ready', external:'https://playstrategy.org/',
    icon:'♟️', desc:'40+ 种棋类即玩：国际象棋、围棋、中国象棋、将棋、跳棋、黑白棋、五子棋、双陆棋，支持 AI 与实时联机',
    guide:'playstrategy_guide', netLabel:'棋类大厅 · AI + 跨网实时联机', netMode:'server' },
  { id:'pokerth', name:'PokerTH 德州扑克', minPlayers:1, maxPlayers:1, status:'ready', external:'https://webclient.pokerth.net/',
    icon:'🃏', desc:'开源德州扑克网页版：单机 AI 训练、官方网络对战、发邀请链接和朋友跨网同桌',
    guide:'pokerth_guide', netLabel:'扑克牌桌 · AI + 跨网联机', netMode:'server' },
  { id:'chinaciv', name:'华夏文明 ChinaCiv', minPlayers:1, maxPlayers:1, status:'ready', external:'https://lijianming0705-ai.github.io/chinaciv/',
    icon:'🏛️', desc:'开源中国五千年 4X 策略：标准中国六角舆图、夏/战国/唐/明四大剧本与 AI 对手',
    guide:'chinaciv_guide', netLabel:'4X 策略沙盘 · 人机对战', netMode:'solo' },
  { id:'slg_three', name:'三国 SLG · 跨网沙盘', minPlayers:1, maxPlayers:1, status:'ready', external:'https://slg.yuntianyou.cc/',
    icon:'⚔️', desc:'全服实时三国沙盘：51 座历史名城、联盟国战、服务器权威中转；原站登录需在独立窗口完成',
    guide:'slg_guide', netLabel:'独立窗口 · 服务器中转跨网', netMode:'server', externalMode:'newtab' }
];

let emit = () => {};
function attachEmitter(fn) { emit = fn; }
function broadcast(event, data) { emit(event, data); }
function gameById(id) {
  const g = GAMES.find(x => x.id === id);
  if (!g) throw new HttpError(404, '桌游不存在');
  return g;
}
function pluginOf(gameId) { return gameId === 'selftest' ? dice : plugins[gameId]; }
function roomOf(id) {
  const r = db.get().rooms[id];
  if (!r) throw new HttpError(404, '房间不存在');
  return r;
}
function logEvent(r, text) {
  r.log.push({ seq: (r.log.length ? r.log[r.log.length - 1].seq : 0) + 1, text });
  if (r.log.length > 250) r.log.splice(0, r.log.length - 250);
}
function getView(r, username) {
  const g = GAMES.find(x => x.id === r.gameId);
  const timeout = Number(db.get().settings.turnTimeout) || 0;
  const humanTurn = r.status === 'playing' && r.players[r.state.turn] && !r.players[r.state.turn].isBot;
  const deadline = r.turnDeadline || (humanTurn && timeout >= 5 ? Date.now() + timeout * 1000 : 0);
  const base = {
    id:r.id, name:r.name, gameId:r.gameId, gameName:g ? g.name : r.gameId,
    status:r.status, host:r.host, tutorial:!!r.tutorial,
    deadline, turnTimeout:timeout,
    players:r.players.map(x => ({ username:x.username, name:x.name, isBot:!!x.isBot })),
    log:r.log.slice(-80), chat:r.chat.slice(-100)
  };
  if (r.status === 'waiting') {
    base.uiSpec = {
      title:`${g ? g.name : r.gameId} · 等待开局`,
      lines:[`已就位 ${r.players.length}/${g ? g.maxPlayers : 4} 人，至少需要 ${g ? g.minPlayers : 2} 人`,
             '房主可点击「开始对局」或「＋服务端 AI」补位，好友输入房间号即可加入'],
      buttons:[]
    };
    base.visual = null;
    return base;
  }
  return Object.assign(base, pluginOf(r.gameId).view(r, username));
}
function runBots(r) {
  const p = pluginOf(r.gameId);
  if (p.runBots) p.runBots(r, text => logEvent(r, text));
}
function createRoom(u, gameId, name, tutorial) {
  const g = gameById(gameId);
  if (g.external) throw new HttpError(400, `${g.name} 为原版内嵌游戏，请从选游页直接点击进入`);
  const acc = db.get().users[db.keyOf(u.username)];
  const id = crypto.randomBytes(3).toString('hex').toUpperCase();
  const fee = tutorial ? 0 : Math.max(0, Math.floor(Number(db.get().settings.roomCost) || 0));
  if (fee > 0 && acc && acc.coins < fee) {
    throw new HttpError(400, `小白币不足，开房需要 ${fee}，当前 ${acc.coins}（可每日签到或兑换码获取）`);
  }
  if (fee > 0 && acc) db.changeCoins(acc, -fee, `开房 · ${g.name} ${id}`);
  const r = {
    id, name:String(name || (tutorial ? `${u.username}的教程房` : `${u.username}的房间`)).slice(0, 40),
    gameId:g.id, host:u.username, tutorial:!!tutorial, status:'waiting',
    paidRoomCost:fee,
    players:[{ username:u.username, name:u.username, isBot:false }],
    state:{ turn:0, round:1 }, game:{}, uiSpec:null, log:[], chat:[], createdAt:Date.now()
  };
  logEvent(r, `${u.username} 创建了房间 ${id}（${g.name}）${fee ? `，消耗 ${fee} 小白币` : '（教程房免费）'}`);
  db.get().rooms[id] = r;
  db.save();
  broadcast('rooms', listRooms());
  return getView(r, u.username);
}
function joinRoom(u, roomId) {
  const r = roomOf(roomId);
  const g = gameById(r.gameId);
  if (r.status !== 'waiting') throw new HttpError(400, '对局已经开始，无法加入');
  if (!r.players.some(p => p.username === u.username)) {
    if (r.players.length >= g.maxPlayers) throw new HttpError(400, '房间已满');
    r.players.push({ username:u.username, name:u.username, isBot:false });
    logEvent(r, `${u.username} 加入了房间`);
    db.save();
    broadcast('rooms', listRooms());
  }
  return getView(r, u.username);
}
function nextBotName(r) {
  let n = 1;
  while (r.players.some(p => p.name === `AI-喵爪${n}`)) ++n;
  return `AI-喵爪${n}`;
}
function remapStateStrings(node, mapU, mapN) {
  if (typeof node === 'string') return mapU[node] || mapN[node] || node;
  if (Array.isArray(node)) return node.map(x => remapStateStrings(x, mapU, mapN));
  if (node && typeof node === 'object') {
    const out = {};
    for (const k of Object.keys(node)) {
      const nk = mapU[k] || mapN[k] || k;
      out[nk] = remapStateStrings(node[k], mapU, mapN);
    }
    return out;
  }
  return node;
}
function performLeave(username, roomId) {
  const r = roomOf(roomId);
  const seat = r.players.find(p => p.username === username);
  if (!seat) return { ok:true, penalty:0 };
  const acc = db.get().users[db.keyOf(username)];
  const penaltyTotal = Math.max(0, Math.floor(Number(db.get().settings.leavePenalty) || 0));
  const penalty = (r.status === 'playing' && !r.tutorial && acc && penaltyTotal > 0)
    ? Math.min(acc.coins, penaltyTotal) : 0;
  if (penalty > 0) acc.coins -= penalty;

  const inGame = r.status === 'playing';
  const otherHumans = r.players.filter(p => !p.isBot && p.username !== username);
  if (inGame && otherHumans.length) {
    // 原位由服务端 AI 接管：座位、手牌、身份、建筑归属全部保留，仅更换控制者
    const botName = nextBotName(r);
    const oldU = seat.username, oldN = seat.name;
    seat.username = botName; seat.name = botName; seat.isBot = true;
    const mapU = { [oldU]: botName }, mapN = oldN === oldU ? {} : { [oldN]: botName };
    r.game = remapStateStrings(r.game, mapU, mapN);
    if (r.host === oldU) r.host = otherHumans[0].username;
    logEvent(r, `${oldN} 中途退出${penalty ? `（扣除 ${penalty} 小白币）` : ''}，由 ${botName} 接管`);
    const msg = { id:crypto.randomBytes(6).toString('hex'), username:'SYSTEM', name:'系统', type:'system',
      text:`${oldN} 中途退出${penalty ? `，扣除 ${penalty} 小白币` : ''}，已由 ${botName} 接管`, ts:Date.now() };
    r.chat.push(msg); if (r.chat.length > 200) r.chat.splice(0, r.chat.length - 200);
    runBots(r);
    db.save();
    broadcast('room', { roomId });
    broadcast('rooms', listRooms());
    broadcast('chat', { target:'ROOM:' + roomId, roomId, msg });
    return Object.assign({ penalty, proxyBot:botName, coins:acc ? acc.coins : undefined }, getView(r, r.host));
  }

  r.players = r.players.filter(p => p.username !== username);
  if (!r.players.length || r.players.every(p => p.isBot)) {
    const refund = r.host === username ? refundRoom(r) : 0;
    delete db.get().rooms[roomId]; db.save(); broadcast('rooms', listRooms());
    return { ok:true, penalty, refund, roomDeleted:true, coins:acc ? acc.coins : undefined };
  }
  if (r.host === username) r.host = r.players.find(p => !p.isBot).username || r.players[0].username;
  logEvent(r, `${username} 离开了房间${penalty ? `（扣除 ${penalty} 小白币）` : ''}`);
  db.save(); broadcast('rooms', listRooms());
  return Object.assign({ penalty, coins:acc ? acc.coins : undefined }, getView(r, r.host));
}
function refundRoom(r) {
  const fee = r.paidRoomCost || 0;
  if (r.status === 'waiting' && fee > 0 && r.host) {
    const host = db.get().users[db.keyOf(r.host)];
    if (host) { db.changeCoins(host, fee, '退还开房费 ' + r.id); return fee; }
  }
  return 0;
}
function leaveRoom(u, roomId) { return performLeave(u.username, roomId); }
function addBot(u, roomId) {
  const r = roomOf(roomId);
  if (r.host !== u.username) throw new HttpError(403, '只有房主可以添加 AI');
  if (r.status !== 'waiting') throw new HttpError(400, '对局进行中不能添加 AI');
  const g = gameById(r.gameId);
  if (r.players.length >= g.maxPlayers) throw new HttpError(400, '房间已满');
  let n = 1;
  while (r.players.some(p => p.name === `AI-喵爪${n}`)) ++n;
  const botName = `AI-喵爪${n}`;
  r.players.push({ username:botName, name:botName, isBot:true });
  logEvent(r, `房主添加了服务端 AI：${botName}`);
  db.save(); broadcast('rooms', listRooms());
  return getView(r, u.username);
}
function listRooms() {
  return Object.values(db.get().rooms).map(r => {
    const g = GAMES.find(x => x.id === r.gameId);
    return { id:r.id, name:r.name, gameId:r.gameId, gameName:g ? g.name : r.gameId,
      host:r.host, playerCount:r.players.length, maxPlayers:g ? g.maxPlayers : 4, status:r.status };
  });
}
function settleWinners(r, winners) {
  const s = db.get().settings;
  const reward = Math.max(0, Math.floor(Number(s.gameReward) || 0));
  const join = Math.max(0, Math.floor(Number(s.participateReward) || 0));
  const winSet = new Set(winners || []);
  for (const p of r.players) {
    if (p.isBot) continue;
    const u = db.get().users[db.keyOf(p.username)];
    if (!u) continue;
    u.games = (u.games || 0) + 1;
    const isWin = winSet.has(p.username);
    if (isWin) u.wins = (u.wins || 0) + 1;
    const gain = (isWin ? reward : 0) + join;
    if (gain > 0) {
      db.changeCoins(u, gain, isWin ? `对局胜利 · ${r.gameId}` : `对局参与 · ${r.gameId}`);
      logEvent(r, `${u.username} ${isWin ? '获胜 +' + reward : ''}${isWin && join ? ' +' + join : (!isWin && join ? '参与 +' + join : '')} 小白币`);
    }
  }
}
function startGame(u, roomId) {
  const r = roomOf(roomId);
  if (r.host !== u.username) throw new HttpError(403, '只有房主可以开始对局');
  if (r.status !== 'waiting') throw new HttpError(400, '对局已经开始或结束');
  const g = gameById(r.gameId), p = pluginOf(r.gameId);
  if (r.players.length < g.minPlayers) throw new HttpError(400, `至少需要 ${g.minPlayers} 名玩家，可点「＋服务端 AI」补位`);
  r.status = 'playing';
  r.state = { turn:0, round:1 };
  r.game = {};
  logEvent(r, `${u.username} 开始《${g.name}》对局`);
  try {
    p.setup(r, text => logEvent(r, text));
    runBots(r);
    db.save();
    const v = getView(r, u.username);
    broadcast('room', { roomId, view:v });
    broadcast('rooms', listRooms());
    return v;
  } catch (e) {
    r.status = 'waiting';
    throw e;
  }
}
function act(u, roomId, action) {
  const r = roomOf(roomId);
  if (r.status !== 'playing') throw new HttpError(400, '当前不在对局中');
  const p = pluginOf(r.gameId);
  try {
    p.act(r, u.username, action || {}, text => logEvent(r, text));
    runBots(r);
    if (!r.tutorial && r.game && r.game.result && !r.game.rewarded) {
      r.game.rewarded = true;
      settleWinners(r, r.game.result.winners || (r.game.result.winner ? [r.game.result.winner] : []));
    }
    db.save();
    const v = getView(r, u.username);
    broadcast('room', { roomId, view:v });
    if (r.status === 'finished') broadcast('rooms', listRooms());
    return v;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, e.message || '行动不合法');
  }
}
function roomChat(u, roomId, text) {
  const res = chat.sendText(u, 'ROOM:' + roomId, text);
  emit('chat', { target: res.target, roomId, msg: res.msg });
  return { ok:true, msg: res.msg };
}
function lobbyChat(u, text) {
  const res = chat.sendText(u, 'LOBBY', text);
  emit('chat', { target: res.target, roomId: 'LOBBY', msg: res.msg });
  return { ok:true, msg: res.msg };
}
function startTutorial(u, roomId) {
  const r = roomOf(roomId);
  if (r.host !== u.username) throw new HttpError(403, '只有房主可以开启教程');
  if (r.status !== 'waiting') throw new HttpError(400, '对局已开始，无法开启教程');
  const g = gameById(r.gameId);
  r.tutorial = true;
  while (r.players.length < g.minPlayers) {
    let n = 1;
    while (r.players.some(p => p.name === `AI-喵爪${n}`)) ++n;
    const botName = `AI-喵爪${n}`;
    r.players.push({ username:botName, name:botName, isBot:true });
  }
  logEvent(r, `${u.username} 开启《${g.name}》教程模式，自动补齐 ${r.players.length - 1} 位服务端 AI`);
  return startGame(u, roomId);
}

function restartTutorial(u, roomId) {
  const r = roomOf(roomId);
  if (r.host !== u.username) throw new HttpError(403, '只有房主可以重开教程');
  if (!r.tutorial) throw new HttpError(400, '不是教程房间');
  r.status = 'waiting';
  r.state = { turn:0, round:1 };
  r.game = {};
  r.log = [];
  db.save();
  broadcast('rooms', listRooms());
  return startTutorial(u, roomId);
}

function deleteRoom(u, roomId) {
  const r = roomOf(roomId);
  const acc = db.get().users[db.keyOf(u.username)];
  if (r.host !== u.username && !(acc && acc.role === 'admin')) {
    throw new HttpError(403, '只有房主或管理员可以删除房间');
  }
  const refund = refundRoom(r);
  delete db.get().rooms[roomId];
  db.save();
  broadcast('rooms', listRooms());
  return { ok: true, roomId, refund };
}

// 网页关闭/断连兜底：与主动退出一致（扣小白币 + AI 接管 / 无真人时删房）
function disconnectCleanup(username, roomId) {
  const r = db.get().rooms[roomId];
  if (!r || !r.players.some(p => p.username === username)) return;
  performLeave(username, roomId);
}

// 服务端权威回合超时：超时后由系统代替人类按最小/保守策略行动，房间不卡死
function timeoutAct(roomId) {
  const r = roomOf(roomId);
  if (r.status !== 'playing') return;
  const p = pluginOf(r.gameId);
  if (!p || !p.timeoutMove) return;
  const mv = p.timeoutMove(r);
  if (!mv) return;
  const action = mv.action || mv;
  const by = mv.by || (r.players[r.state.turn] || {}).username;
  if (!by) return;
  logEvent(r, `⏰ ${(r.players.find(q => q.username === by) || {}).name || by} 思考超时，系统自动行动`);
  try {
    p.act(r, by, action, text => logEvent(r, text));
    runBots(r);
    if (!r.tutorial && r.game && r.game.result && !r.game.rewarded) {
      r.game.rewarded = true;
      settleWinners(r, r.game.result.winners || (r.game.result.winner ? [r.game.result.winner] : []));
    }
    db.save();
    broadcast('room', { roomId });
    if (r.status === 'finished') broadcast('rooms', listRooms());
  } catch (e) {
    logEvent(r, `⏰ 超时自动行动失败：${e.message}`);
    db.save();
  }
}

module.exports = { GAMES, attachEmitter, broadcast,
  createRoom, joinRoom, leaveRoom, deleteRoom, disconnectCleanup, timeoutAct,
  addBot, listRooms, startGame, startTutorial, restartTutorial, act,
  roomChat, lobbyChat, getView, roomOf };

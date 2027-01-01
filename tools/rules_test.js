'use strict';
// 科技喵桌游规则回归测试：模拟 game.js 的调用方式，覆盖纯 AI 与人类交互 + JSON 存档往返
const path = require('path');
const ROOT = path.join(__dirname, '..', 'web', 'lib', 'games');
const GAMES = [
  { id:'dou_dizhu', n:3, bots:2 },
  { id:'catan', n:4, bots:3 },
  { id:'ticket_to_ride', n:3, bots:2 },
  { id:'avalon', n:5, bots:4 },
  { id:'dark_forest', n:4, bots:3 },
  { id:'selftest', file:'dice', n:3, bots:2 }
];
function makeRoom(n, allBot, botCount) {
  const players = [];
  for (let i = 0; i < n; ++i) {
    const isBot = allBot || i > 0;
    const name = isBot ? `AI-喵爪${i}` : `测试玩家${i}`;
    players.push({ username:name, name, isBot });
  }
  return { id:'TEST', name:'测试房', gameId:'', host:players[0].username, tutorial:false,
    status:'waiting', players, state:{ turn:0, round:1 }, game:{}, log:[], chat:[] };
}
function cloneRoom(r) { return JSON.parse(JSON.stringify(r)); }
const pick = a => a[Math.floor(Math.random() * a.length)];
function anyActions(plugin, room, onlyHuman, gameId) {
  // 找出当前可以行动的玩家及其合法动作（兼容 state.turn=-1 的任务阶段与卡坦岛地图点选）
  for (const p of room.players) {
    if (onlyHuman && p.isBot) continue;
    const v = plugin.view(room, p.username);
    const btns = (v.uiSpec && v.uiSpec.buttons || []).filter(b => b.enabled !== false);
    if (gameId === 'catan' && v.visual && v.visual.valid) {
      const val = v.visual.valid, phase = v.visual.phase;
      if (phase === 'setup_settle' && val.setupVertices.length)
        return { username:p.username, action:{type:'setup_settle', vertex:pick(val.setupVertices)} };
      if (phase === 'setup_road' && val.setupEdges.length)
        return { username:p.username, action:{type:'setup_road', edge:pick(val.setupEdges)} };
      if ((phase === 'robber_move' || phase === 'knight') && val.robberTiles.length)
        return { username:p.username, action:{type:'robber', tile:pick(val.robberTiles)} };
      const sel = btns.find(b => b.action && b.action.type === 'select');
      if (sel) {
        const map = { city:val.cities, settlement:val.settlements, road:val.roads };
        const arr = map[sel.action.building];
        if (arr && arr.length) {
          const a = pick(arr);
          return { username:p.username, action: sel.action.building === 'road'
            ? {type:'build',building:'road',edge:a}
            : {type:'build',building:sel.action.building,vertex:a} };
        }
      }
    }
    const normal = btns.filter(b => !(b.action && b.action.type === 'select'));
    if (gameId === 'dou_dizhu' && v.visual && v.visual.canSelect) {
      const hints = v.visual.legalHints || [];
      // 模拟正常玩家：优先打多张组合牌，避免逐张磨牌；首出不能过
      if (hints.length && (!normal.length || Math.random() < .85)) {
        const best = hints.slice().sort((a, b) => b.ids.length - a.ids.length)[0];
        return { username:p.username, action:{ type:'play', cards:best.ids } };
      }
    }
    if (normal.length) return { username:p.username, action:pick(normal).action };
  }
  return null;
}
function runOne(plugin, cfg, allBot, testRoundTrip) {
  const room = makeRoom(cfg.n, allBot, cfg.bots);
  const logs = [];
  const log = s => logs.push(s);
  room.status = 'playing';
  plugin.setup(room, log);
  plugin.runBots(room, log);
  let steps = 0, roundTrips = 0, err = null;
  const MAX = 800;
  while (room.status === 'playing' && steps < MAX) {
    if (testRoundTrip && steps === 3) {
      Object.assign(room, cloneRoom(room));
      roundTrips++;
    }
    let mv = null, by = null;
    const h = anyActions(plugin, room, !allBot, cfg.id);
    if (!h) {
      const dbg = room.players.map(p => ({ name:p.name, isBot:p.isBot,
        buttons:(plugin.view(room, p.username).uiSpec.buttons || []).length,
        canSelect:!!(plugin.view(room, p.username).visual || {}).canSelect,
        hints:((plugin.view(room, p.username).visual || {}).legalHints || []).length }));
      err = `无可执行动作 phase=${room.game.phase} turn=${room.state.turn} dbg=${JSON.stringify(dbg)}`;
      break;
    }
    by = h.username; mv = h.action;
    try {
      plugin.act(room, by, mv, log);
      plugin.runBots(room, log);
    } catch (e) {
      err = `${e.message} | action=${JSON.stringify(mv)} by=${by} phase=${room.game.phase || ''} turn=${room.state.turn}`;
      break;
    }
    steps++;
  }
  return { finished:room.status === 'finished', steps, roundTrips, err,
    result:room.game.result || null, tail:logs.slice(-10), phase:room.game.phase, turn:room.state.turn };
}
function main() {
  const which = process.argv.slice(2);
  let fail = 0;
  for (const cfg of GAMES) {
    if (which.length && !which.includes(cfg.id)) continue;
    const plugin = require(path.join(ROOT, (cfg.file || cfg.id) + '.js'));
    for (const allBot of [true, false]) {
      const N = 10;
      let ok = 0, errs = [];
      let sample = null;
      for (let i = 0; i < N; ++i) {
        const r = runOne(plugin, cfg, allBot, true);
        if (r.finished && !r.err) ok++;
        else { errs.push(r.err || `stall steps=${r.steps} phase=${r.phase} turn=${r.turn}`); sample = r; }
      }
      const tag = cfg.id + (allBot ? ' [bot-only]' : ' [human+bot]');
      console.log(`${ok}/${N} ${tag}` + (errs.length ? `  ERR: ${errs.slice(0, 2).join(' ; ')}` : ''));
      if (sample) console.log('   sample tail:\n    ' + sample.tail.join('\n    '));
      if (ok < N) fail++;
    }
  }
  process.exitCode = fail ? 1 : 0;
}
main();

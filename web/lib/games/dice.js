'use strict';
// 科技喵·骰子工坊：联机/AI/隐藏信息/结算全流程示例
function setup(room, log) {
  room.game = { turn:0, round:1, history:[], result:null, seq:0 };
  room.players.forEach(p => { p.score = 0; p.secret = null; delete p.lastRoll; });
  room.state.turn = 0;
  log('骰子工坊开局：每人轮流掷骰，共 3 轮，分数最高者获胜');
}
function rollOnce(room, log) {
  const g = room.game, p = room.players[g.turn];
  const roll = 1 + Math.floor(Math.random() * 6);
  p.score = (p.score || 0) + roll;
  p.lastRoll = roll;
  p.secret = roll * 10; // 仅本人 view 可见
  g.history.push({ round:g.round, player:p.name, roll });
  log(`第 ${g.round} 轮：${p.name} 掷出 ${roll}，累计 ${p.score} 分`);
  g.turn = (g.turn + 1) % room.players.length;
  if (g.turn === 0) ++g.round;
  room.state.turn = g.turn;
  if (g.round > 3) {
    room.status = 'finished';
    const best = room.players.slice().sort((a,b) => b.score - a.score)[0];
    g.result = { winner:best.name, winners:[best.username], score:best.score };
    log(`🏆 对局结束，胜者：${best.name}（${best.score} 分）`);
  }
}
function act(room, username, action, log) {
  const g = room.game, idx = room.players.findIndex(p => p.username === username);
  if (idx !== g.turn) throw new Error('还没轮到你');
  if (action.type !== 'roll') throw new Error('未知行动');
  rollOnce(room, log);
}
function runBots(room, log) {
  for (let i = 0; i < 30 && room.status === 'playing'; ++i) {
    const p = room.players[room.game.turn];
    if (!p || !p.isBot) break;
    rollOnce(room, log);
  }
}
function view(room, username) {
  const g = room.game;
  const me = room.players.find(p => p.username === username);
  const lines = [
    `第 ${Math.min(g.round, 3)}/3 轮 · 当前：${(room.players[g.turn] || {}).name || '-'}`,
    ...room.players.map(p => `${p.name}：${p.score || 0} 分${p.isBot ? '（AI）' : ''}`),
    me && me.secret !== undefined ? `你的暗分：${me.secret}（仅你可见）` : '',
    g.result ? `🏆 ${g.result.winner} 获胜！` : ''
  ].filter(Boolean);
  const buttons = me && g.turn === room.players.indexOf(me)
    ? [{ label:'🎲 掷骰子', action:{type:'roll'}, enabled:true }] : [];
  return {
    uiSpec: { title:'骰子工坊 · 桌面', lines, buttons },
    visual: { game:'selftest', lastRoll:g.history[g.history.length-1] || null,
      players:room.players.map(p => ({ name:p.name, score:p.score||0, isBot:!!p.isBot })),
      turn:g.turn, round:g.round, result:g.result || null }
  };
}
function timeoutMove() { return { type:'roll' }; }
module.exports = { id:'selftest', minPlayers:2, maxPlayers:4, setup, act, view, runBots, timeoutMove };

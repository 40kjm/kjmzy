'use strict';
// 阿瓦隆：角色暗置、梅林/派西维尔/坏人夜间视野、队长提名、投票、任务成败票、刺杀梅林，服务端 AI
const ROLE_CN = {
  merlin:'梅林', percival:'派西维尔', loyal:'亚瑟忠臣',
  assassin:'刺客', morgana:'莫甘娜', mordred:'莫德雷德', oberon:'奥伯伦', minion:'莫德雷德爪牙'
};
const EVIL = new Set(['assassin','morgana','mordred','oberon','minion']);
const ROSTER = {
  5: ['merlin','loyal','loyal','morgana','assassin'],
  6: ['merlin','percival','loyal','loyal','morgana','assassin'],
  7: ['merlin','percival','loyal','loyal','morgana','assassin','oberon'],
  8: ['merlin','percival','loyal','loyal','loyal','morgana','assassin','minion'],
  9: ['merlin','percival','loyal','loyal','loyal','loyal','morgana','assassin','mordred'],
  10:['merlin','percival','loyal','loyal','loyal','loyal','morgana','assassin','mordred','minion']
};
// 5 人局官方：梅林+2忠臣 vs 莫甘娜+刺客，保证刺杀流程完整
ROSTER[5] = ['merlin','loyal','loyal','morgana','assassin'];
const QUEST_SIZES = {
  5:[2,3,2,3,3], 6:[2,3,4,3,4], 7:[2,3,4,4,4], 8:[3,4,4,5,5], 9:[3,4,4,5,5], 10:[3,4,4,5,5]
};
function shuffle(a) { for (let i=a.length-1;i>0;--i){ const j=Math.floor(Math.random()*(i+1)); [a[i],a[j]]=[a[j],a[i]]; } return a; }
function isEvil(role) { return EVIL.has(role); }
function setup(room, log) {
  const n = room.players.length, size = QUEST_SIZES[n] || QUEST_SIZES[8];
  const roles = shuffle((ROSTER[n] || ROSTER[8]).slice());
  room.players.forEach((p, i) => {
    p.role = roles[i]; p.loyalty = isEvil(p.role) ? 'evil' : 'good';
    p.votes = []; p.questVotes = [];
  });
  room.game = {
    questSizes: size, quest: 0, leader: Math.floor(Math.random()*n),
    phase: 'propose', propose: [], voteTrack: 0, votes: {},
    questCards: [], successes: 0, fails: 0,
    results: [], logVotes: [], assassinTarget: null, result: null
  };
  room.state.turn = room.game.leader;
  log('身份已秘密分发。好人完成 3 次任务且梅林未被刺杀则胜；坏人破坏 3 次任务或刺杀梅林则胜。');
}
function nightInfo(room, username) {
  const p = room.players.find(x => x.username === username);
  if (!p) return {};
  const names = (pred) => room.players.filter(q => pred(q) && q.username !== username).map(q => q.name);
  if (p.role === 'merlin') return { sees: names(q => isEvil(q.role) && q.role !== 'mordred'), hint:'你是梅林：可见除莫德雷德外的坏人，请隐藏身份' };
  if (p.role === 'percival') return { sees: names(q => q.role === 'merlin' || q.role === 'morgana'), hint:'你是派西维尔：这两人中一位是梅林，一位是莫甘娜' };
  if (isEvil(p.role) && p.role !== 'oberon') return { sees: names(q => isEvil(q.role) && q.role !== 'oberon'), hint:'你是' + ROLE_CN[p.role] + '：可与队友互认' };
  if (p.role === 'oberon') return { sees: [], hint:'你是奥伯伦：孤狼，不与其他坏人互认' };
  return { sees: [], hint:'你是亚瑟忠臣：依靠发言与投票识别好人' };
}
function nextQuest(room, log) {
  const g = room.game;
  g.voteTrack = 0;
  g.phase = 'propose';
  g.propose = [];
  g.votes = {};
  g.leader = (g.leader + 1) % room.players.length;
  room.state.turn = g.leader;
  log(`任务 ${g.quest + 1}：队长 ${room.players[g.leader].name} 提名 ${g.questSizes[g.quest]} 人小队`);
}
function toAssassinate(room, log) {
  const g = room.game;
  g.phase = 'assassinate';
  const assassin = room.players.find(p => p.role === 'assassin');
  room.state.turn = assassin ? room.players.indexOf(assassin) : -1;
  log('好人完成 3 次任务！刺客进入刺杀环节，必须认出梅林才能翻盘。');
}
function finish(room, winner, reason, log) {
  room.status = 'finished';
  room.game.result = { winner, reason, roles: room.players.map(p => ({ name:p.name, role:ROLE_CN[p.role], loyalty:p.loyalty })) };
  log(`🏆 ${winner === 'good' ? '好人阵营（亚瑟）' : '坏人阵营（莫德雷德）'}获胜：${reason}`);
  return room.players.filter(p => winner === 'good' ? p.loyalty === 'good' : p.loyalty === 'evil')
    .map(p => p.username).filter(u => !u.startsWith('AI-'));
}
function doVote(room, log) {
  const g = room.game;
  const yes = Object.values(g.votes).filter(v => v === 'approve').length;
  log(`组队投票：赞成 ${yes} / 反对 ${room.players.length - yes}`);
  g.logVotes.push({ quest:g.quest+1, yes, no:room.players.length-yes, team:g.propose.slice() });
  if (yes > room.players.length / 2) {
    g.phase = 'quest';
    g.questCards = []; g.successes = 0; g.fails = 0;
    g.votedQuest = [];
    room.state.turn = -1;
    log(`小队出发执行任务 ${g.quest + 1}`);
  } else {
    g.voteTrack++;
    if (g.voteTrack >= 5) { finish(room, 'evil', '连续 5 次组队被否决', log); return; }
    g.leader = (g.leader + 1) % room.players.length;
    room.state.turn = g.leader;
    g.phase = 'propose'; g.propose = []; g.votes = {};
    log(`组队否决，队长移交 ${room.players[g.leader].name}（否决 ${g.voteTrack}/5）`);
  }
}
function doQuestCard(room, username, card, log) {
  const g = room.game;
  if (card === 'fail' && room.players.find(p => p.username === username).loyalty === 'good') throw new Error('好人只能投成功');
  if (card !== 'success' && card !== 'fail') throw new Error('任务牌只能是 success/fail');
  g.questCards.push({ by:username, card });
  g.votedQuest.push(username);
  if (g.votedQuest.length < g.propose.length) return;
  const failNeed = (room.players.length >= 7 && g.quest === 3) ? 2 : 1;
  const fails = g.questCards.filter(c => c.card === 'fail').length;
  const ok = fails < failNeed;
  log(`任务 ${g.quest + 1} 结算：成功 ${g.questCards.length - fails}，失败 ${fails} → ${ok ? '✅ 任务成功' : '❌ 任务失败'}（本轮需 ≥${failNeed} 张失败票）`);
  g.results.push(ok ? 'success' : 'fail');
  const goodWins = g.results.filter(r => r === 'success').length;
  const evilWins = g.results.filter(r => r === 'fail').length;
  if (evilWins >= 3) { finish(room, 'evil', '3 次任务失败', log); return; }
  if (goodWins >= 3) { toAssassinate(room, log); return; }
  g.quest++;
  nextQuest(room, log);
}
function aiPropose(room, log) {
  const g = room.game, leader = room.players[g.leader];
  const info = nightInfo(room, leader.username);
  const knownEvil = new Set(info.sees);
  const need = g.questSizes[g.quest];
  let team;
  if (leader.loyalty === 'evil') {
    const mates = room.players.filter(p => p.loyalty === 'evil' && p.username !== leader.username && p.role !== 'oberon');
    const others = room.players.filter(p => p.loyalty === 'good');
    team = [leader.name, ...(mates.length ? [mates[Math.floor(Math.random()*mates.length)].name] : [])]
      .concat(shuffle(others.map(p => p.name))).slice(0, need);
  } else {
    const trusted = room.players.filter(p => !knownEvil.has(p.name));
    team = [leader.name].concat(shuffle(trusted.filter(p => p.name !== leader.name).map(p => p.name))).slice(0, need);
  }
  g.propose = team;
  g.votes = {};
  g.phase = 'vote';
  log(`队长 ${leader.name} 提名：${team.join('、')}`);
  for (const p of room.players) {
    if (p.isBot) g.votes[p.username] = aiVote(room, p);
  }
  if (room.players.every(p => g.votes[p.username])) doVote(room, log);
  else room.state.turn = room.players.findIndex(p => !g.votes[p.username]);
}
function aiVote(room, p) {
  const g = room.game;
  const teamPlayers = room.players.filter(q => g.propose.includes(q.name));
  const info = nightInfo(room, p.username);
  const knownEvil = new Set(info.sees);
  if (p.loyalty === 'evil') {
    const hasMate = teamPlayers.some(q => q.loyalty === 'evil' && q.username !== p.username);
    return (hasMate || g.voteTrack >= 3) ? 'approve' : 'reject';
  }
  const risky = teamPlayers.some(q => knownEvil.has(q.name));
  return (!risky || g.voteTrack >= 4) ? 'approve' : 'reject';
}
function aiQuestVote(room, p) {
  const g = room.game;
  if (p.loyalty === 'good') return 'success';
  const failNeed = (room.players.length >= 7 && g.quest === 3) ? 2 : 1;
  const mates = g.propose.filter(n => room.players.find(q => q.name === n && q.loyalty === 'evil')).length;
  const alreadyFail = g.questCards.filter(c => c.card === 'fail').length;
  return (alreadyFail < failNeed && (mates <= 1 || Math.random() < .8)) ? 'fail' : 'success';
}
function aiAssassinate(room, log) {
  const g = room.game;
  const candidates = room.players.filter(p => p.loyalty === 'good');
  // 依据：被队长提名多、投票赞成多、从未投出失败票的玩家更像梅林
  const score = p => {
    let s = 0;
    for (const v of g.logVotes) { if (v.team.includes(p.name)) s += 2; if (v.yes > room.players.length/2) s += .3; }
    s += p.votes.filter(v => v === 'approve').length * .5;
    s -= p.questVotes.filter(v => v === 'fail').length * 4;
    return s;
  };
  candidates.sort((a,b) => score(b) - score(a));
  const target = candidates[0];
  if (!target) return;
  g.assassinTarget = target.username;
  finish(room, target.role === 'merlin' ? 'evil' : 'good',
    target.role === 'merlin' ? `刺客刺中梅林（${target.name}）` : `刺客误杀 ${target.name}，梅林幸存`, log);
}
function act(room, username, action, log) {
  const g = room.game, idx = room.players.findIndex(p => p.username === username);
  const p = room.players[idx];
  if (g.phase === 'propose') {
    if (idx !== g.leader) throw new Error('当前不是你的队长回合');
    const team = Array.isArray(action.team) ? action.team.map(String).filter(n => room.players.some(q => q.name === n)) : [];
    if (team.length !== g.questSizes[g.quest]) throw new Error(`需要提名 ${g.questSizes[g.quest]} 名队员`);
    if (new Set(team).size !== team.length) throw new Error('队员不能重复');
    g.propose = team; g.votes = {}; g.phase = 'vote';
    log(`队长 ${p.name} 提名：${team.join('、')}`);
    for (const q of room.players) if (q.isBot) g.votes[q.username] = aiVote(room, q);
    if (room.players.every(q => g.votes[q.username])) doVote(room, log);
    else room.state.turn = room.players.findIndex(q => !g.votes[q.username]);
    return;
  }
  if (g.phase === 'vote') {
    if (g.votes[username]) throw new Error('你已经投过票');
    if (action.vote !== 'approve' && action.vote !== 'reject') throw new Error('投票只能是 approve/reject');
    g.votes[username] = action.vote; p.votes.push(action.vote);
    if (room.players.every(q => g.votes[q.username])) doVote(room, log);
    else room.state.turn = room.players.findIndex(q => !g.votes[q.username]);
    return;
  }
  if (g.phase === 'quest') {
    if (!g.propose.includes(p.name)) throw new Error('你不在本轮任务小队中');
    if (g.votedQuest.includes(username)) throw new Error('你已提交任务牌');
    doQuestCard(room, username, action.card, log);
    return;
  }
  if (g.phase === 'assassinate') {
    if (p.role !== 'assassin') throw new Error('只有刺客可以刺杀');
    const target = room.players.find(q => q.name === action.target);
    if (!target || target.loyalty !== 'good') throw new Error('只能刺杀一名好人');
    g.assassinTarget = target.username;
    finish(room, target.role === 'merlin' ? 'evil' : 'good',
      target.role === 'merlin' ? `刺客刺中梅林（${target.name}）` : `刺客误杀 ${target.name}，梅林幸存`, log);
    return;
  }
  throw new Error('当前阶段不可行动');
}
function runBots(room, log) {
  for (let i = 0; i < 50 && room.status === 'playing'; ++i) {
    const g = room.game;
    if (g.phase === 'propose') {
      if (!room.players[g.leader].isBot) break;
      aiPropose(room, log);
    } else if (g.phase === 'vote') {
      const bot = room.players.find(p => p.isBot && !g.votes[p.username]);
      if (!bot) break;
      g.votes[bot.username] = aiVote(room, bot); bot.votes.push(g.votes[bot.username]);
      if (room.players.every(q => g.votes[q.username])) doVote(room, log);
    } else if (g.phase === 'quest') {
      const bot = room.players.find(p => p.isBot && g.propose.includes(p.name) && !g.votedQuest.includes(p.username));
      if (!bot) break;
      const card = aiQuestVote(room, bot);
      doQuestCard(room, bot.username, card, log);
    } else if (g.phase === 'assassinate') {
      const assassin = room.players.find(p => p.role === 'assassin');
      if (!assassin || !assassin.isBot) break;
      aiAssassinate(room, log);
    } else break;
  }
}
function view(room, username) {
  const g = room.game, p = room.players.find(x => x.username === username);
  const night = nightInfo(room, username);
  const successes = g.results.filter(r => r === 'success').length, fails = g.results.filter(r => r === 'fail').length;
  const lines = [
    `任务 ${g.quest + 1}/5 · 人数 ${g.questSizes[g.quest]} · 好人 ${successes}/3 · 坏人 ${fails}/3 · 否决 ${g.voteTrack}/5`,
    `阶段：${{propose:'队长提名',vote:'组队投票',quest:'执行任务',assassinate:'刺杀梅林'}[g.phase]}`,
    p ? `【你的身份】${ROLE_CN[p.role]}（${p.loyalty === 'good' ? '🔵 好人' : '🔴 坏人'}）` : '',
    night.hint ? `【视野】${night.sees.length ? '可见：' + night.sees.join('、') : night.hint}` : '',
    g.propose.length ? `当前提名：${g.propose.join('、')}` : '',
    `任务记录：${g.results.map(r => r === 'success' ? '🔵' : '🔴').join(' ') || '无'}`
  ].filter(Boolean);
  const buttons = [];
  if (p && room.status === 'playing') {
    if (g.phase === 'propose' && idxOf(room, username) === g.leader) {
      const need = g.questSizes[g.quest];
      const names = room.players.map(q => q.name);
      // 生成 3 套候选队伍供选择，避免复杂点选
      const opts = [
        names.slice(0, need),
        names.slice(-need),
        shuffle(names).slice(0, need)
      ].filter(a => new Set(a).size === need);
      opts.forEach((team, i) => buttons.push({ label:`📋 提名方案${i+1}：${team.join('、')}`, action:{type:'propose',team}, enabled:true }));
    } else if (g.phase === 'vote' && !g.votes[username]) {
      buttons.push({ label:'✅ 赞成', action:{type:'vote',vote:'approve'}, enabled:true });
      buttons.push({ label:'❌ 反对', action:{type:'vote',vote:'reject'}, enabled:true });
    } else if (g.phase === 'quest' && g.propose.includes(p.name) && !g.votedQuest.includes(username)) {
      buttons.push({ label:'🔵 任务成功', action:{type:'quest',card:'success'}, enabled:true });
      if (p.loyalty === 'evil') buttons.push({ label:'🔴 任务失败', action:{type:'quest',card:'fail'}, enabled:true });
    } else if (g.phase === 'assassinate' && p.role === 'assassin') {
      for (const q of room.players.filter(x => x.loyalty === 'good'))
        buttons.push({ label:`🗡️ 刺杀 ${q.name}`, action:{type:'assassinate',target:q.name}, enabled:true });
    }
  }
  return {
    uiSpec: { title:'阿瓦隆 · 圆桌会议', lines, buttons },
    visual: { game:'avalon', phase:g.phase, quest:g.quest, questSizes:g.questSizes, results:g.results,
      leader:g.leader, propose:g.propose, voteTrack:g.voteTrack, votes:g.votes,
      teamSelect: g.phase === 'propose' ? {
        need: g.questSizes[g.quest], players: room.players.map(q => q.name),
        selectable: idxOf(room, username) === g.leader
      } : null,
      myRole:p ? ROLE_CN[p.role] : '', myLoyalty:p ? p.loyalty : '', myUsername:username, sees:night.sees, result:g.result || null },
    secret: p ? { role:ROLE_CN[p.role], loyalty:p.loyalty, sees:night.sees } : null
  };
}
function idxOf(room, username) { return room.players.findIndex(p => p.username === username); }
function timeoutMove(room) {
  const g = room.game;
  if (g.phase === 'propose') {
    const need = g.questSizes[g.quest], names = room.players.map(q => q.name);
    return { by:room.players[g.leader].username, action:{ type:'propose', team:names.slice(0, need) } };
  }
  if (g.phase === 'vote') {
    const p = room.players.find(q => !g.votes[q.username]);
    return p ? { by:p.username, action:{ type:'vote', vote:'approve' } } : null;
  }
  if (g.phase === 'quest') {
    const p = room.players.find(q => g.propose.includes(q.name) && !g.votedQuest.includes(q.username));
    return p ? { by:p.username, action:{ type:'quest', card:p.loyalty === 'evil' ? 'fail' : 'success' } } : null;
  }
  if (g.phase === 'assassinate') {
    const p = room.players.find(q => q.role === 'assassin');
    const t = room.players.find(q => q.loyalty === 'good');
    return p && t ? { by:p.username, action:{ type:'assassinate', target:t.name } } : null;
  }
  return null;
}
module.exports = { id:'avalon', minPlayers:5, maxPlayers:10, setup, act, view, runBots, timeoutMove, ROLE_CN };

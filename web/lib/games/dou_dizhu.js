'use strict';
// 斗地主：一副 54 张，叫分定地主、底牌亮明、完整牌型比较与服务端 AI
const SUITS = ['♠', '♥', '♣', '♦'];
const LABELS = { 11:'J', 12:'Q', 13:'K', 14:'A', 15:'2', 16:'小王', 17:'大王' };
const label = r => LABELS[r] || String(r);
function deck() {
  const d = [];
  let id = 1;
  for (let r = 3; r <= 15; ++r) for (let s = 0; s < 4; ++s) d.push({ id: id++, rank: r, suit: SUITS[s] });
  d.push({ id: id++, rank: 16, suit: '🃏' });
  d.push({ id: id++, rank: 17, suit: '🃏' });
  return d;
}
function shuffle(a) {
  for (let i = a.length - 1; i > 0; --i) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function countsOf(cards) {
  const m = new Map();
  for (const c of cards) m.set(c.rank, (m.get(c.rank) || 0) + 1);
  return m;
}
function consecutiveRanks(counts, minLen, need) {
  const ranks = [...counts.entries()].filter(([, n]) => n >= need).map(([r]) => r)
    .filter(r => r <= 14).sort((a, b) => a - b);
  const runs = [];
  let cur = [];
  for (const r of ranks) {
    if (cur.length && r !== cur[cur.length - 1] + 1) { if (cur.length >= minLen) runs.push(cur); cur = []; }
    cur.push(r);
  }
  if (cur.length >= minLen) runs.push(cur);
  return runs;
}
function parsePattern(cards) {
  if (!cards || !cards.length) return null;
  const n = cards.length;
  const cnt = countsOf(cards);
  const entries = [...cnt.entries()].sort((a, b) => a[0] - b[0]);
  const groups = k => entries.filter(([, c]) => c === k).map(([r]) => r);
  if (n === 2 && cnt.has(16) && cnt.has(17)) return { type: 'rocket', main: 100, len: 2 };
  if (n === 4 && groups(4).length === 1) return { type: 'bomb', main: groups(4)[0], len: 4 };
  if (n === 1) return { type: 'single', main: entries[0][0], len: 1 };
  if (n === 2 && groups(2).length === 1) return { type: 'pair', main: groups(2)[0], len: 2 };
  if (n === 3 && groups(3).length === 1) return { type: 'triple', main: groups(3)[0], len: 3 };
  if (n === 4 && groups(3).length === 1) return { type: 'triple_single', main: groups(3)[0], len: 4 };
  if (n === 5 && groups(3).length === 1 && groups(2).length === 1) return { type: 'triple_pair', main: groups(3)[0], len: 5 };
  const sr = consecutiveRanks(cnt, 5, 1);
  if (n >= 5 && sr.some(run => run.length === n && run.every(r => cnt.get(r) === 1))) {
    return { type: 'straight', main: entries[entries.length - 1][0], len: n };
  }
  const dr = consecutiveRanks(cnt, 3, 2);
  if (n >= 6 && n % 2 === 0 && dr.some(run => run.length === n / 2 && run.every(r => cnt.get(r) === 2))) {
    return { type: 'double_straight', main: dr.find(run => run.length === n / 2).slice(-1)[0], len: n };
  }
  const pr = consecutiveRanks(cnt, 2, 3);
  for (const run of pr) {
    const k = run.length;
    if (n === 3 * k && run.every(r => cnt.get(r) === 3)) return { type: 'plane', main: run.slice(-1)[0], len: n };
    if (n === 4 * k && run.every(r => cnt.get(r) >= 3)) {
      const rest = new Map(cnt); run.forEach(r => rest.set(r, rest.get(r) - 3));
      // 翅膀不能出现三张同点或王炸
      if ([...rest.values()].every(v => v <= 2) && !(rest.get(16) === 1 && rest.get(17) === 1))
        return { type: 'plane_single', main: run.slice(-1)[0], len: n };
    }
    if (n === 5 * k && run.every(r => cnt.get(r) >= 3)) {
      const rest = new Map(cnt); run.forEach(r => rest.set(r, rest.get(r) - 3));
      if ([...rest.values()].every(v => v % 2 === 0))
        return { type: 'plane_pair', main: run.slice(-1)[0], len: n };
    }
  }
  const f = groups(4);
  if (f.length === 1 && n === 6) return { type: 'four_two', main: f[0], len: 6 };
  if (f.length === 1 && n === 8) {
    const rest = new Map(cnt); rest.set(f[0], 0);
    if ([...rest.values()].every(v => v === 0 || v === 2)) return { type: 'four_two_pair', main: f[0], len: 8 };
  }
  return null;
}
function beats(p, last) {
  if (!p) return false;
  if (!last) return true;
  if (p.type === 'rocket') return true;
  if (last.type === 'rocket') return false;
  if (p.type === 'bomb') return last.type !== 'bomb' || p.main > last.main;
  if (last.type === 'bomb') return false;
  return p.type === last.type && p.len === last.len && p.main > last.main;
}
function removeCards(hand, ids) {
  const set = new Set(ids);
  return hand.filter(c => !set.has(c.id));
}
function handStrength(hand) {
  const cnt = countsOf(hand);
  let s = 0;
  for (const [r, n] of cnt) { if (r >= 15) s += (r - 14) * 2; if (n === 4) s += 6; }
  return s;
}
// 枚举 AI 可出的候选牌型
function candidates(hand) {
  const out = [];
  const byRank = new Map();
  for (const c of hand) { if (!byRank.has(c.rank)) byRank.set(c.rank, []); byRank.get(c.rank).push(c); }
  const take = (r, n) => (byRank.get(r) || []).slice(0, n);
  const ranks = [...byRank.keys()].sort((a, b) => a - b);
  for (const r of ranks) {
    const g = byRank.get(r);
    out.push(take(r, 1));
    if (g.length >= 2) out.push(take(r, 2));
    if (g.length >= 3) out.push(take(r, 3));
    if (g.length >= 4) out.push(take(r, 4));
  }
  if (byRank.has(16) && byRank.has(17)) out.push([...take(16, 1), ...take(17, 1)]);
  // 顺子 / 连对 / 飞机
  const seqs = consecutiveRanks(countsOf(hand), 2, 1);
  for (const run of seqs) {
    if (run.length >= 5) out.push(run.flatMap(r => take(r, 1)));
    if (run.length >= 3) out.push(run.flatMap(r => take(r, 2)));
    if (run.length >= 2) out.push(run.flatMap(r => take(r, 3)));
  }
  // 三带一 / 三带对
  for (const r of ranks) {
    const g = byRank.get(r);
    if (g.length < 3) continue;
    const others = ranks.filter(x => x !== r);
    const one = others.find(x => byRank.get(x).length >= 1);
    const pair = others.find(x => byRank.get(x).length >= 2);
    if (one !== undefined) out.push([...take(r, 3), ...take(one, 1)]);
    if (pair !== undefined) out.push([...take(r, 3), ...take(pair, 2)]);
  }
  // 四带二 / 四带两对
  for (const r of ranks) {
    const g = byRank.get(r);
    if (g.length !== 4) continue;
    const others = ranks.filter(x => x !== r);
    const s1 = others.find(x => byRank.get(x).length >= 1);
    const s2 = others.find(x => x !== s1 && byRank.get(x).length >= 1);
    if (s1 !== undefined && s2 !== undefined) out.push([...take(r, 4), ...take(s1, 1), ...take(s2, 1)]);
    const p1 = others.find(x => byRank.get(x).length >= 2);
    const p2 = others.find(x => x !== p1 && byRank.get(x).length >= 2);
    if (p1 !== undefined && p2 !== undefined) out.push([...take(r, 4), ...take(p1, 2), ...take(p2, 2)]);
  }
  // 飞机带单 / 飞机带对
  const tripRuns = consecutiveRanks(countsOf(hand), 2, 3);
  for (const run of tripRuns) {
    const core = run.flatMap(r => take(r, 3));
    const used = new Set(run);
    const singles = ranks.filter(r => !used.has(r)).flatMap(r => take(r, 1));
    const pairs = ranks.filter(r => !used.has(r) && byRank.get(r).length >= 2).flatMap(r => take(r, 2));
    if (singles.length >= run.length) out.push([...core, ...singles.slice(0, run.length)]);
    if (pairs.length >= run.length * 2) out.push([...core, ...pairs.slice(0, run.length * 2)]);
  }
  return out;
}
function aiMove(room, idx) {
  const g = room.game;
  const p = room.players[idx];
  const hand = p.hand || [];
  if (g.phase === 'bid') {
    const s = handStrength(hand);
    const score = s >= 14 ? 3 : s >= 9 ? 2 : s >= 5 ? 1 : 0;
    return { type: 'bid', score: score > g.bidHigh ? score : 0 };
  }
  const last = g.lastPlay;
  const lastOwner = g.lastOwner;
  const isTeammate = lastOwner !== null && lastOwner !== undefined && !p.landlord &&
                     !room.players[lastOwner].landlord && lastOwner !== idx;
  if (isTeammate) return { type: 'pass' }; // 队友已经出牌，不压队友
  if (!last) {
    // 自由出牌：优先最短能一次出完，否则出最小的成组牌
    const cands = candidates(hand).filter(c => parsePattern(c));
    cands.sort((a, b) => {
      const pa = parsePattern(a), pb = parsePattern(b);
      const bomb = x => x.type === 'bomb' || x.type === 'rocket';
      if (a.length === hand.length && !bomb(pa)) return -1;
      if (b.length === hand.length && !bomb(pb)) return 1;
      if (bomb(pa) !== bomb(pb)) return bomb(pa) ? 1 : -1;
      // 优先一次打出更多张的有效牌型，避免逐张磨牌
      if (a.length !== b.length) return b.length - a.length;
      return pa.main - pb.main;
    });
    const pick = cands.find(c => !((parsePattern(c).type === 'bomb' || parsePattern(c).type === 'rocket') && hand.length > 6)) || cands[0];
    return pick ? { type: 'play', cards: pick.map(c => c.id) } : { type: 'pass' };
  }
  const cands = candidates(hand).filter(c => beats(parsePattern(c), last.pattern));
  cands.sort((a, b) => (parsePattern(a).type === 'bomb' ? 1 : 0) - (parsePattern(b).type === 'bomb' ? 1 : 0)
    || a.length - b.length || parsePattern(a).main - parsePattern(b).main);
  const nonBomb = cands.find(c => parsePattern(c).type !== 'bomb');
  const urgent = (((room.players[lastOwner] || {}).hand || []).length <= 2) || hand.length <= 4;
  if (nonBomb) return { type: 'play', cards: nonBomb.map(c => c.id) };
  if (urgent && cands.length) return { type: 'play', cards: cands[0].map(c => c.id) };
  return { type: 'pass' };
}

function setup(room, log) {
  const d = shuffle(deck());
  room.game = {
    phase: 'bid', bidHigh: 0, bidder: -1, landlord: -1,
    bottom: d.slice(51), lastPlay: null, lastOwner: null, passCount: 0,
    multiplier: 1, round: 0, seq: 0, history: []
  };
  room.players.forEach((p, i) => {
    p.hand = d.slice(i * 17, i * 17 + 17).sort((a, b) => b.rank - a.rank);
    p.landlord = false;
    p.roleSeen = '';
  });
  room.state.turn = Math.floor(Math.random() * room.players.length);
  log('发牌完成（每人 17 张，底牌 3 张），开始叫地主');
}
function finish(room, winnerIdx, log) {
  room.status = 'finished';
  const g = room.game;
  const landlordWin = winnerIdx === g.landlord;
  const landlord = room.players[g.landlord];
  const farmers = room.players.filter((_, i) => i !== g.landlord);
  const spring = (landlordWin && farmers.every(p => !(p.plays || 0))) ||
                 (!landlordWin && (landlord.plays || 0) <= 1);
  if (spring) {
    g.multiplier *= 2;
    log(`⚡ ${landlordWin ? '春天' : '反春'}！倍数 ×${g.multiplier}`);
  }
  log(`🏆 ${room.players[winnerIdx].name} 出完手牌，${landlordWin ? '地主获胜' : '农民获胜'}！`);
  room.game.result = { winner: room.players[winnerIdx].name, winnerIdx, landlordWin, multiplier: g.multiplier };
  // 地主胜只奖地主，农民胜则两名农民共同获胜
  const winners = landlordWin ? [room.players[g.landlord].username]
    : room.players.filter((_, i) => i !== g.landlord).map(p => p.username);
  return winners.filter((u, i, a) => !u.startsWith('AI-') && a.indexOf(u) === i);
}
function act(room, username, action, log) {
  const g = room.game;
  const idx = room.players.findIndex(p => p.username === username);
  if (idx < 0 || idx !== room.state.turn) throw new Error('还没轮到你行动');
  const p = room.players[idx];
  if (g.phase === 'bid') {
    const score = Number(action.score) || 0;
    if (![0, 1, 2, 3].includes(score)) throw new Error('叫分只能是 0/1/2/3');
    if (score > 0 && score <= g.bidHigh) throw new Error('叫分必须高于当前最高分');
    if (score > g.bidHigh) { g.bidHigh = score; g.bidder = idx; }
    log(`${p.name} ${score ? '叫 ' + score + ' 分' : '不叫'}`);
    g.bids = g.bids || [];
    g.bids.push({ idx, score });
    if (score === 3 || g.bids.length >= room.players.length) {
      if (g.bidder < 0) { // 全不叫，重新发牌
        log('无人叫地主，重新发牌');
        setup(room, log);
        return;
      }
      g.landlord = g.bidder;
      room.players[g.landlord].landlord = true;
      room.players[g.landlord].hand.push(...g.bottom);
      room.players[g.landlord].hand.sort((a, b) => b.rank - a.rank);
      g.multiplier = Math.max(1, g.bidHigh);
      g.phase = 'play';
      g.lastPlay = null; g.lastOwner = null; g.passCount = 0;
      room.state.turn = g.landlord;
      log(`${room.players[g.landlord].name} 成为地主，拿走底牌 ${g.bottom.map(c => label(c.rank) + c.suit).join(' ')}`);
    } else room.state.turn = (idx + 1) % room.players.length;
    return;
  }
  if (action.type === 'pass') {
    if (!g.lastPlay) throw new Error('首出不能不出');
    g.passCount++;
    log(`${p.name} 不出`);
    if (g.passCount >= 2) {
      g.lastPlay = null; g.lastOwner = null; g.passCount = 0;
      room.state.turn = (idx + 1) % room.players.length;
      log('新一轮自由出牌');
    } else room.state.turn = (idx + 1) % room.players.length;
    return;
  }
  if (action.type !== 'play') throw new Error('未知行动');
  const cards = p.hand.filter(c => (action.cards || []).includes(c.id));
  if (cards.length !== (action.cards || []).length) throw new Error('手牌不存在');
  const pat = parsePattern(cards);
  if (!pat) throw new Error('不合法的牌型');
  if (!beats(pat, g.lastPlay ? g.lastPlay.pattern : null)) throw new Error('这手牌压不过上一手');
  p.hand = removeCards(p.hand, action.cards);
  p.plays = (p.plays || 0) + 1;
  g.lastPlay = { pattern: pat, cards: cards.map(c => ({ rank: c.rank, suit: c.suit })), owner: idx };
  g.lastOwner = idx;
  g.passCount = 0;
  g.seq++;
  g.history.push({ player: p.name, type: pat.type, cards: cards.map(c => label(c.rank) + c.suit) });
  if (g.history.length > 40) g.history.shift();
  if (pat.type === 'bomb' || pat.type === 'rocket') g.multiplier *= 2;
  log(`${p.name} 打出 ${pat.type}：${cards.map(c => label(c.rank) + c.suit).join(' ')}`);
  if (p.hand.length === 0) { finish(room, idx, log); return; }
  if (p.hand.length <= 2) log(`${p.name} 只剩 ${p.hand.length} 张牌！`);
  room.state.turn = (idx + 1) % room.players.length;
}
function runBots(room, log) {
  for (let i = 0; i < 400 && room.status === 'playing'; ++i) {
    const p = room.players[room.state.turn];
    if (!p || !p.isBot) break;
    const mv = aiMove(room, room.state.turn);
    act(room, p.username, mv, log);
  }
}
function view(room, username) {
  const g = room.game;
  const me = room.players.find(p => p.username === username);
  const lines = [
    `阶段：${g.phase === 'bid' ? '叫地主' : '出牌'} · 当前最高叫分 ${g.bidHigh} · 倍数 ×${g.multiplier}`,
    ...room.players.map((p, i) =>
      `${i + 1}. ${p.name}${p.landlord ? '【地主】' : ''}${p.hand.length <= 2 ? ' ⚠️ 报单' : ''} · 余 ${p.hand.length} 张${i === room.state.turn ? ' ← 行动中' : ''}`),
    g.lastPlay ? `上一手：${room.players[g.lastOwner].name} 打出 ${g.lastPlay.cards.map(c => label(c.rank) + c.suit).join(' ')}` : '上一手：无（自由出牌）'
  ];
  if (g.phase === 'play') lines.push(`底牌：${g.bottom.map(c => label(c.rank) + c.suit).join(' ')}`);
  if (g.result) lines.push(`🏆 ${g.result.winner} 获胜（${g.result.landlordWin ? '地主胜' : '农民胜'}，×${g.result.multiplier}）`);
  const buttons = [];
  const legalHints = [];
  const myTurn = me && room.state.turn === room.players.indexOf(me);
  if (myTurn) {
    if (g.phase === 'bid') {
      for (const s of [0, 1, 2, 3]) {
        if (s === 0 || s > g.bidHigh) buttons.push({ label: s ? `叫 ${s} 分` : '不叫', action: { type: 'bid', score: s }, enabled: true });
      }
    } else {
      if (g.lastPlay) buttons.push({ label: '不出', action: { type: 'pass' }, enabled: true });
      const hints = candidates(me.hand || []).map(c => ({ cards:c, pat:parsePattern(c) }))
        .filter(x => x.pat && beats(x.pat, g.lastPlay ? g.lastPlay.pattern : null))
        .sort((a, b) => (a.pat.type === 'bomb' ? 1 : 0) - (b.pat.type === 'bomb' ? 1 : 0)
          || a.pat.main - b.pat.main || a.cards.length - b.cards.length);
      for (const h of hints.slice(0, 40)) {
        legalHints.push({ label: `${h.pat.type}：${h.cards.map(x => label(x.rank) + x.suit).join(' ')}`,
          ids: h.cards.map(x => x.id) });
      }
    }
  }
  return {
    uiSpec: { title: '斗地主 · 桌面', lines, buttons: buttons.slice(0, 10) },
    visual: {
      game: 'dou_dizhu', phase: g.phase, myName: me ? me.name : '', bottom: g.phase === 'play' ? g.bottom.map(c => ({ rank: c.rank, suit: c.suit })) : null,
      myHand: me ? (me.hand || []).map(c => ({ id: c.id, rank: c.rank, suit: c.suit })) : [],
      lastPlay: g.lastPlay, players: room.players.map(p => ({ name: p.name, count: (p.hand || []).length, landlord: !!p.landlord, isBot: !!p.isBot })),
      turn: room.state.turn, result: g.result || null,
      canSelect: myTurn && g.phase === 'play', legalHints: legalHints.slice(0, 40)
    },
    secret: me ? { myHand: (me.hand || []).map(c => label(c.rank) + c.suit) } : null
  };
}
function timeoutMove(room) {
  const g = room.game, idx = room.state.turn;
  if (g.phase === 'bid') return { type:'bid', score:0 };
  if (g.lastPlay) return { type:'pass' }; // 跟牌超时直接过，不浪费炸弹
  const hand = (room.players[idx] || {}).hand || [];
  // 自由出牌超时：出最小的合法非炸弹牌型
  const cands = candidates(hand).filter(c => {
    const p = parsePattern(c);
    return p && p.type !== 'bomb' && p.type !== 'rocket';
  }).sort((a, b) => a.length - b.length || parsePattern(a).main - parsePattern(b).main);
  return cands.length ? { type:'play', cards:cands[0].map(c => c.id) } : { type:'pass' };
}
module.exports = { id: 'dou_dizhu', minPlayers: 3, maxPlayers: 3, setup, act, view, runBots, timeoutMove, label };

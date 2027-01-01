'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const tmp = path.join(os.tmpdir(), 'techmeow-embed-test-' + Date.now() + '.json');
process.env.BG_DB_FILE = tmp;
const db = require('../web/lib/db');
const game = require('../web/lib/game');

let pass = 0;
function ok(cond, label) {
  if (!cond) throw new Error('FAIL: ' + label);
  ++pass;
}
const U = name => db.get().users[db.keyOf(name)];
const coins = name => Number(U(name).coins);
const topLog = name => (U(name).coinsLog || [])[0] || {};

db.load();
const s = db.get().settings;
const cost = Number(s.roomCost), win = Number(s.gameReward), part = Number(s.participateReward), pen = Number(s.leavePenalty);
const A = db.register('测甲', 'test1234').user;
const B = db.register('测乙', 'test1234').user;
const C = db.register('测丙', 'test1234').user;
const start = coins('测甲');

// 目录保留山河沙盘 + 中文免注册可跨网联机站点
const ext = game.GAMES.filter(g => g.external);
ok(ext.length === 3, '外嵌目录为山河沙盘与两个中文站');
ok(ext.every(g => ['shanhe', 'hullqin', 'boardgame_hub'].includes(g.id)), '外嵌站点 ID 正确');
ok(ext.find(g => g.id === 'shanhe').external === 'https://shanheshapan.us.ci/', '山河沙盘保留原版内嵌地址');
ok(ext.every(g => g.economy === 'external'), '外嵌站点标记为经济兼容');
ok(ext.filter(g => g.id !== 'shanhe').every(g => g.netMode === 'server'), '除沙盘外均为服务器中转');

// 建房与参与
const r = game.createEmbedRoom(A, 'hullqin');
ok(coins('测甲') === start - cost, '开房扣除开房费');
ok(String(topLog('测甲').reason || '').includes('开房'), '开房流水入账');
game.joinEmbedRoom(B, r.id);
game.joinEmbedRoom(C, r.id);
ok(game.embedRoomOf(r.id).players.length === 3, '三名玩家入场');

// 投票结算：2/3 过半生效
let res = game.settleEmbedRoom(A, r.id, '测乙');
ok(res.pending === true, '一票未达到多数，处于待确认');
res = game.settleEmbedRoom(B, r.id, '测乙');
ok(res.settled === true && res.winner === '测乙', '过半投票完成结算');
ok(coins('测乙') === start + win + part, '胜者获得胜利+参与奖励');
ok(coins('测甲') === start - cost + part, '参与者获得参与奖励');
ok(coins('测丙') === start + part, '未投票参与者也获得参与奖励');
let threw = false;
try { game.settleEmbedRoom(C, r.id, '测丙'); } catch (_) { threw = true; }
ok(threw, '重复结算被拒绝');

// 中途退出罚金 + 剩余玩家结算
const r2 = game.createEmbedRoom(A, 'boardgame_hub');
const aBefore = coins('测甲');
game.joinEmbedRoom(B, r2.id);
const bBefore = coins('测乙');
game.leaveEmbedRoom(B, r2.id);
ok(coins('测乙') === bBefore - pen, '中途退出扣除罚金');
ok(String(topLog('测乙').reason || '').includes('中途退出罚金'), '罚金流水入账');
const r2now = game.embedRoomOf(r2.id);
ok(!r2now.players.includes('测乙') && r2now.left.includes('测乙'), '退出者移出在场名单');
game.joinEmbedRoom(C, r2.id);
res = game.settleEmbedRoom(A, r2.id, '测甲');
ok(res.settled === true, '单人投票即过半，结算完成');
ok(coins('测甲') === aBefore + win + part, '结算后房主获得胜利+参与奖励');
ok(coins('测丙') === start + part * 2, '新参与者获得参与奖励');
ok(U('测乙').games === 1 && U('测乙').wins === 1, '胜场与对局数统计正确');

// 山河沙盘：单人也走平台经济，可单人结算
const r3 = game.createEmbedRoom(A, 'shanhe');
ok(r3.url === 'https://shanheshapan.us.ci/' && r3.gameName === '山河沙盘', '山河沙盘开房指向原版地址');
res = game.settleEmbedRoom(A, r3.id, 'draw');
ok(res.settled === true && res.winner === 'draw', '山河沙盘单人平局结算完成');

db.save();
fs.unlinkSync(tmp);
console.log(`PASS ${pass} 项外嵌中文站与经济兼容断言`);

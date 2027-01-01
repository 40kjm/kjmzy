'use strict';
// 各桌游专属实时可视化舞台与动画（统一深空玻璃质感 + 各自主题视觉）
(function () {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
  const PLAYER_COLORS = ['#38bdf8','#fb7185','#facc15','#a78bfa','#34d399','#fb923c'];
  const RANK_LABEL = { 11:'J', 12:'Q', 13:'K', 14:'A', 15:'2', 16:'小王', 17:'大王' };
  const SUIT_RED = new Set(['♥','♦']);
  const SUIT_ICON = { '♠':'♠', '♥':'♥', '♣':'♣', '♦':'♦' };

  function avatar(name, isBot) {
    if (isBot) return '🤖';
    return esc(String(name || '?').trim().charAt(0).toUpperCase() || '?');
  }
  function pips(cur, max, cls) {
    return `<span class="pips ${cls || ''}">${Array.from({ length:max }, (_, i) =>
      `<i class="${i < cur ? 'on' : ''}"></i>`).join('')}</span>`;
  }

  // ===================== 骰子工坊 =====================
  const DIE_DOTS = {
    1:[[50,50]], 2:[[30,30],[70,70]], 3:[[28,28],[50,50],[72,72]],
    4:[[32,32],[68,32],[32,68],[68,68]],
    5:[[30,30],[70,30],[50,50],[30,70],[70,70]],
    6:[[32,26],[68,26],[32,50],[68,50],[32,74],[68,74]]
  };
  function dieSvg(face) {
    return `<svg viewBox="0 0 100 100" class="die-svg" aria-hidden="true">
      <defs><linearGradient id="dieG" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#ffffff"/><stop offset=".55" stop-color="#e8f1ff"/><stop offset="1" stop-color="#b9cdea"/>
      </linearGradient></defs>
      <rect x="4" y="4" width="92" height="92" rx="20" fill="url(#dieG)" stroke="rgba(255,255,255,.9)" stroke-width="2"/>
      ${(DIE_DOTS[face] || DIE_DOTS[1]).map(([x, y]) =>
        `<circle cx="${x}" cy="${y}" r="8.5" fill="${face === 1 ? '#e11d48' : '#14233d'}"/>`).join('')}
    </svg>`;
  }
  function diceHtml(v, view) {
    const roll = v.lastRoll;
    const face = roll ? roll.roll : 3;
    const ps = (v.players || []).slice().sort((a, b) => (b.score || 0) - (a.score || 0));
    const best = ps.length ? Math.max(1, ...ps.map(p => p.score || 0)) : 1;
    const rank = new Map(ps.map((p, i) => [p.name, i + 1]));
    const total = Math.min(v.round || 1, 3);
    return `<div class="dice-stage">
      <div class="dice-hero">
        <div class="die-wrap ${roll ? 'rolled' : ''}" key="${roll ? roll.round + '-' + roll.player + '-' + roll.roll : 'wait'}">${dieSvg(face)}</div>
        <div class="dice-readout">
          <span class="kicker">ROUND ${total} / 3</span>
          <h3>${roll ? `${esc(roll.player)} 掷出 <b>${roll.roll}</b> 点` : '等待第一次掷骰'}</h3>
          <p>${roll ? `第 ${roll.round} 轮 · 点数即为本轮得分，三轮总分最高者获胜` : '每位文明使者在自己的回合点击「掷骰子」'}</p>
          <div class="round-dots">${[1,2,3].map(r => `<i class="${r < (v.round || 1) ? 'done' : r === (v.round || 1) ? 'now' : ''}"></i>`).join('')}</div>
        </div>
      </div>
      <div class="dice-board">
        ${(v.players || []).map((p, i) => `<div class="dice-rank-card ${v.turn === i ? 'turn' : ''} ${rank.get(p.name) === 1 && (p.score || 0) > 0 ? 'lead' : ''}">
          <div class="rank-no">#${rank.get(p.name) || i + 1}</div>
          <div class="p-av">${avatar(p.name, p.isBot)}</div>
          <div class="p-meta"><b>${esc(p.name)}${p.isBot ? ' <em>AI</em>' : ''}</b>
            <div class="score-bar"><i style="width:${Math.round((p.score || 0) / best * 100)}%"></i></div></div>
          <div class="p-score">${p.score || 0}<small>分</small></div>
        </div>`).join('')}
      </div>
    </div>`;
  }

  // ===================== 斗地主 =====================
  function cardFace(c) {
    const big = c.rank >= 16;
    const r = RANK_LABEL[c.rank] || c.rank;
    const red = SUIT_RED.has(c.suit) || c.rank >= 16;
    const suit = c.suit || (c.rank === 16 ? '🃏' : '🃏');
    return { r, suit, red, big };
  }
  function pokerCard(c, idx, opts) {
    opts = opts || {};
    const f = cardFace(c);
    const st = (window.GameUI && window.GameUI.state) || {};
    const sel = c.id !== undefined && (st.selectedCards || []).includes(c.id);
    const clickable = c.id !== undefined && st.view && st.view.visual && st.view.visual.canSelect && !opts.static;
    return `<div class="pk-card ${f.red ? 'red' : ''} ${f.big ? 'joker' : ''} ${clickable ? 'pickable' : ''} ${sel ? 'picked' : ''} ${opts.small ? 'small' : ''}"
      ${clickable ? `data-dd-card="${c.id}"` : ''} style="--i:${idx}">
      <span class="pk-corner"><b>${esc(f.r)}</b><i>${esc(f.suit)}</i></span>
      <span class="pk-suit">${f.big ? (c.rank === 17 ? '👑' : '🃏') : esc(f.suit)}</span>
    </div>`;
  }
  function douHtml(v, view) {
    const lp = v.lastPlay;
    const me = (v.myName || '') ? v.players.find(p => p.name === v.myName) : null;
    const opponents = v.players.filter(p => p.name !== v.myName);
    const seatIdx = new Map(v.players.map((p, i) => [p.name, i]));
    const bottom = v.bottom && v.bottom.length
      ? v.bottom.map((c, i) => pokerCard(c, i, { small:true, static:true })).join('')
      : `<span class="face-down"></span><span class="face-down"></span><span class="face-down"></span>`;
    const oppHtml = opponents.map(p => {
      const idx = seatIdx.get(p.name) || 0;
      const cls = [v.turn === idx ? 'turn' : '', p.landlord ? 'landlord' : '', (p.count || 0) <= 2 ? 'danger' : ''].join(' ');
      return `<div class="opp-card ${cls}">
        <div class="p-av">${avatar(p.name, p.isBot)}</div>
        <div class="opp-meta"><b>${esc(p.name)}${p.isBot ? ' <em>AI</em>' : ''}</b>
          <span class="role-tag">${p.landlord ? '👑 地主' : '🌾 农民'}</span></div>
        <div class="opp-count"><span class="mini-stack"></span><b>${p.count || 0}</b><small>张</small></div>
      </div>`;
    }).join('');
    return `<div class="ddz-stage">
      <div class="ddz-opponents">${oppHtml}</div>
      <div class="ddz-table">
        <div class="ddz-center">
          <div class="ddz-zone">
            <span class="zone-label">底牌</span>
            <div class="mini-row">${bottom}</div>
          </div>
          <div class="ddz-zone play-zone">
            <span class="zone-label">出牌区</span>
            ${lp ? `<div class="mini-row">${lp.cards.map((c, i) => pokerCard(c, i, { small:true, static:true })).join('')}</div>
                    <span class="zone-sub">上一手出牌</span>`
                : `<span class="zone-empty">${v.phase === 'bid' ? '叫分中，底牌暂不可见' : '等待出牌'}</span>`}
          </div>
        </div>
        <div class="ddz-handbar">
          <span class="hand-title">我的手牌 <b>${(v.myHand || []).length}</b></span>
          ${v.canSelect ? '<span class="hand-hint">点击手牌选牌 · 选中后点「出牌」</span>' : '<span class="hand-hint muted">等待其他玩家行动…</span>'}
        </div>
        <div class="card-hand">${(v.myHand || []).map((c, i) => pokerCard(c, i)).join('')}</div>
        ${v.result ? `<div class="result-banner ${v.result.landlordWin ? 'landlord-win' : ''}">
          <b>${v.result.landlordWin ? '👑 地主获胜' : '🌾 农民获胜'}</b>
          <span>${esc(v.result.winner || '')} · 倍数 ×${v.result.multiplier || 1}</span>
        </div>` : ''}
      </div>
    </div>`;
  }

  // ===================== 卡坦岛 =====================
  const CATAN_COLORS = { forest:'#2f7d4f', pasture:'#8fce62', fields:'#e8c257', hills:'#c97950', mountains:'#8ea3b8', desert:'#d9c79c' };
  const CATAN_ICONS = { forest:'🌲', pasture:'🐑', fields:'🌾', hills:'🧱', mountains:'⛏️', desert:'🏜️' };
  const CATAN_NUM_ODDS = { 2:'1', 3:'2', 4:'3', 5:'4', 6:'5', 8:'5', 9:'4', 10:'3', 11:'2', 12:'1' };
  function hexPoints(cx, cy, r) {
    const rr = r || 1;
    return Array.from({ length:6 }, (_, k) => {
      const a = (60 * k - 30) * Math.PI / 180;
      return `${(cx + Math.cos(a) * rr).toFixed(3)},${(cy + Math.sin(a) * rr).toFixed(3)}`;
    }).join(' ');
  }
  function housePoints(x, y, s) {
    const k = s || 1;
    return `${x},${y - .26 * k} ${x + .21 * k},${y - .03 * k} ${x + .15 * k},${y + .2 * k} ${x - .15 * k},${y + .2 * k} ${x - .21 * k},${y - .03 * k}`;
  }
  function catanHtml(v, view) {
    const b = v.board;
    if (!b) return '';
    const players = (view && view.players) || [];
    const vpos = new Map(b.vertices.map(x => {
      const [sx, sy] = x.key.split(',').map(Number);
      return [x.id, { x: sx / 10, y: sy / 10 }];
    }));
    const ownerColor = name => {
      const i = players.findIndex(p => p.username === name);
      return PLAYER_COLORS[(i < 0 ? 0 : i) % PLAYER_COLORS.length];
    };
    const TERRAIN_NAME = { forest:'森林（木材）', pasture:'牧场（羊毛）', fields:'农田（麦子）',
      hills:'丘陵（砖块）', mountains:'矿山（矿石）', desert:'沙漠（无产出）' };
    const HARBOR_ICON = { generic:'⚓', wood:'🪵', brick:'🧱', wool:'🐑', grain:'🌾', ore:'⛏️' };
    const HARBOR_NAME = { generic:'通用港', wood:'木材港', brick:'砖块港', wool:'羊毛港', grain:'麦子港', ore:'矿石港' };

    const defs = `<defs>
      ${Object.keys(CATAN_COLORS).map(k => `<radialGradient id="tile-${k}" cx="38%" cy="30%" r="85%">
        <stop offset="0" stop-color="${CATAN_COLORS[k]}" stop-opacity="1"/>
        <stop offset="1" stop-color="${CATAN_COLORS[k]}" stop-opacity=".72"/></radialGradient>`).join('')}
      <filter id="tileShadow" x="-20%" y="-20%" width="140%" height="140%">
        <feDropShadow dx="0" dy=".06" stdDeviation=".05" flood-color="#04121e" flood-opacity=".55"/>
      </filter>
      <filter id="softGlow" x="-60%" y="-60%" width="220%" height="220%">
        <feDropShadow dx="0" dy="0" stdDeviation=".12" flood-color="#ffd166" flood-opacity=".9"/>
      </filter>
    </defs>`;

    const tiles = b.tiles.map(t => {
      const robber = t.id === b.robber;
      const tip = `${TERRAIN_NAME[t.terrain]}${t.num ? ' · 数字 ' + t.num + '（概率 ' + CATAN_NUM_ODDS[t.num] + '/36）' : ' · 强盗初始地'}${robber ? ' · 🏴‍☠️ 强盗在此（停产出）' : ''}`;
      const hot = t.num === 6 || t.num === 8;
      return `<g class="hex-pop catan-tile" data-tip="${esc(tip)}">
        <polygon points="${hexPoints(t.cx, t.cy, .99)}" fill="url(#tile-${t.terrain})" stroke="rgba(20,30,20,.55)" stroke-width=".055" filter="url(#tileShadow)"/>
        <polygon points="${hexPoints(t.cx, t.cy, .9)}" fill="none" stroke="rgba(255,255,255,.16)" stroke-width=".025"/>
        <text x="${t.cx}" y="${t.cy - .2}" text-anchor="middle" font-size=".36" dominant-baseline="middle" opacity=".92">${CATAN_ICONS[t.terrain]}</text>
        ${t.num ? `<g class="num-token">
          <circle cx="${t.cx}" cy="${t.cy + .3}" r=".265" fill="#f7ecd2" stroke="${hot ? '#b91c1c' : '#3b2f1c'}" stroke-width=".045"/>
          <text x="${t.cx}" y="${t.cy + .345}" text-anchor="middle" font-size="${hot ? '.3' : '.27'}" font-weight="800"
            fill="${hot ? '#b91c1c' : '#241d12'}">${t.num}</text>
          <g fill="${hot ? '#b91c1c' : '#3b2f1c'}" opacity=".65">
            ${(() => { const cnt = Number(CATAN_NUM_ODDS[t.num]) || 0; return Array.from({ length:cnt }, (_, i) => `<circle cx="${(t.cx + (i - (cnt - 1) / 2) * .066).toFixed(3)}" cy="${(t.cy + .5).toFixed(3)}" r=".017"/>`).join(''); })()}
          </g></g>` : ''}
        ${robber ? `<g class="robber-mark">
          <circle cx="${t.cx}" cy="${t.cy + .3}" r=".42" fill="none" stroke="#ffd166" stroke-width=".035" opacity=".7" class="robber-ring"/>
          <circle cx="${t.cx}" cy="${t.cy + .3}" r=".33" fill="#10192b" stroke="#ffd166" stroke-width=".045"/>
          <path d="M ${t.cx - .1} ${t.cy + .45} L ${t.cx - .07} ${t.cy + .3} Q ${t.cx - .13} ${t.cy + .18} ${t.cx} ${t.cy + .14} Q ${t.cx + .13} ${t.cy + .18} ${t.cx + .07} ${t.cy + .3} L ${t.cx + .1} ${t.cy + .45} Z"
            fill="#ffd166" opacity=".95"/>
        </g>` : ''}
        <title>${esc(tip)}</title>
      </g>`;
    }).join('');

    const harbors = (v.harbors || []).map(h => {
      const tip = `${esc(HARBOR_NAME[h.type] || '港口')} ${h.ratio}:1 · 在相邻两个顶点之一建造村落/城市即可使用（${h.type === 'generic' ? '任意资源' : '对应资源'} ${h.ratio} 份换 1 份任意资源）`;
      return `<g class="catan-harbor" data-tip="${tip}">
        <line x1="${h.mx}" y1="${h.my}" x2="${h.cx}" y2="${h.cy}" stroke="#e7c26c" stroke-width=".045" stroke-dasharray=".08 .07" opacity=".85"/>
        <circle cx="${h.cx}" cy="${h.cy}" r=".27" fill="#0f2536" stroke="#e7c26c" stroke-width=".04"/>
        <text x="${h.cx}" y="${h.cy + .07}" text-anchor="middle" font-size=".19" font-weight="700" fill="#ffe6a3">${HARBOR_ICON[h.type] || '⚓'}${h.ratio}:1</text>
        <title>${tip}</title></g>`;
    }).join('');

    const roads = (v.buildings.roads || []).map(r => {
      const a = vpos.get(r.a), c = vpos.get(r.b);
      if (!a || !c) return '';
      const col = ownerColor(r.owner);
      return `<g><line x1="${a.x}" y1="${a.y}" x2="${c.x}" y2="${c.y}" stroke="rgba(8,16,26,.65)" stroke-width=".23" stroke-linecap="round"/>
        <line x1="${a.x}" y1="${a.y}" x2="${c.x}" y2="${c.y}" stroke="${col}" stroke-width=".14" stroke-linecap="round"/>
        <line x1="${a.x}" y1="${a.y}" x2="${c.x}" y2="${c.y}" stroke="rgba(255,255,255,.35)" stroke-width=".035" stroke-linecap="round"/></g>`;
    }).join('');
    const houses = (v.buildings.settlements || []).map(s => {
      const p = vpos.get(s.vertex); if (!p) return '';
      return `<g class="house-pop"><polygon points="${housePoints(p.x, p.y, 1.05)}" fill="${ownerColor(s.owner)}" stroke="#fff" stroke-width=".055" stroke-linejoin="round"/>
        <polygon points="${housePoints(p.x, p.y, .55)}" fill="rgba(255,255,255,.35)"/></g>`;
    }).join('');
    const cities = (v.buildings.cities || []).map(s => {
      const p = vpos.get(s.vertex); if (!p) return '';
      const col = ownerColor(s.owner);
      return `<g class="house-pop">
        <rect x="${p.x - .2}" y="${p.y - .06}" width=".4" height=".28" rx=".03" fill="${col}" stroke="#fff" stroke-width=".055"/>
        <polygon points="${p.x - .22},${p.y - .06} ${p.x},${p.y - .28} ${p.x + .22},${p.y - .06}" fill="${col}" stroke="#fff" stroke-width=".055" stroke-linejoin="round"/>
        <rect x="${p.x - .05}" y="${p.y + .08}" width=".1" height=".14" fill="rgba(8,16,26,.55)"/></g>`;
    }).join('');

    const st = (window.GameUI && window.GameUI.state) || {};
    const build = st.catanBuild;
    const valid = v.valid || {};
    let targets = '';
    const vertexIds = build === 'settlement' ? (valid.settlements || [])
      : build === 'city' ? (valid.cities || []) : (valid.setupVertices || []);
    const edgeIds = build === 'road' ? (valid.roads || []) : (valid.setupEdges || []);
    (valid.robberTiles || []).forEach(tid => {
      const t = b.tiles.find(x => x.id === tid);
      if (t) targets += `<polygon class="catan-target tile" data-catan="tile" data-id="${tid}" points="${hexPoints(t.cx, t.cy, .93)}"/>`;
    });
    vertexIds.forEach(vid => {
      const p = vpos.get(vid);
      if (!p) return;
      targets += `<g class="catan-target-wrap"><circle class="catan-halo" cx="${p.x}" cy="${p.y}" r=".3"/>
        <circle class="catan-target vertex" data-catan="vertex" data-id="${vid}" cx="${p.x}" cy="${p.y}" r=".2"/></g>`;
    });
    edgeIds.forEach(eid => {
      const e = b.edges.find(x => x.id === eid);
      if (!e) return;
      const a = vpos.get(e.a), c = vpos.get(e.b);
      if (a && c) targets += `<line class="catan-target edge" data-catan="edge" data-id="${eid}" x1="${a.x}" y1="${a.y}" x2="${c.x}" y2="${c.y}"/>`;
    });

    const diceFace = v.lastRoll
      ? `<span class="catan-dice-badge">🎲 ${v.lastRoll.d1} + ${v.lastRoll.d2} = <b>${v.lastRoll.total}</b>${v.lastRoll.total === 7 ? ' · 强盗出动' : ''}</span>` : '';
    const legend = `<span class="catan-legend">
      <i class="sw wood"></i>木 <i class="sw brick"></i>砖 <i class="sw wool"></i>羊 <i class="sw grain"></i>麦 <i class="sw ore"></i>矿
      <em>· 10 分获胜${targets ? ' · 点击高亮位置放置' : ''}</em></span>`;

    return `<div class="catan-stage">
      <div class="catan-canvas">
        <svg class="board-svg catan-svg" viewBox="-5.5 -5 11 10" preserveAspectRatio="xMidYMid meet">
          ${defs}
          <ellipse cx="0" cy="0.25" rx="5.15" ry="4.55" fill="#0a2233" opacity=".55"/>
          <ellipse cx="0" cy="0.15" rx="4.35" ry="3.85" fill="none" stroke="rgba(255,209,102,.18)" stroke-width=".05" stroke-dasharray=".22 .18"/>
          ${tiles}${harbors}${roads}${houses}${cities}${targets}
        </svg>
        <div class="catan-hud-top">${diceFace}</div>
        <div class="catan-hud-bottom">${legend}</div>
      </div>
    </div>`;
  }

  // ===================== 车票之旅 =====================
  const TTR_COLORS = { red:'#e25555', blue:'#4f8ef7', green:'#3ecf7a', yellow:'#f2c94c', black:'#3c4658', white:'#f1f5fb', gray:'#9aa7bd', loco:'#a78bfa' };
  const TTR_CARD = {
    red:'🟥 红', blue:'🟦 蓝', green:'🟩 绿', yellow:'🟨 黄',
    black:'⬛ 黑', white:'⬜ 白', loco:'🚂 机车'
  };
  function ttrHtml(v, view) {
    const C = v.cities, routes = v.routes || [];
    const players = (view && view.players) || [];
    const ownerColor = name => {
      const i = players.findIndex(p => p.username === name);
      return PLAYER_COLORS[(i < 0 ? 0 : i) % PLAYER_COLORS.length];
    };
    const lines = routes.map(r => {
      const a = C[r.a], b2 = C[r.b]; if (!a || !b2) return '';
      const owned = !!r.owner;
      const color = owned ? ownerColor(r.owner) : (TTR_COLORS[r.color] || '#94a3b8');
      const dx = b2.x - a.x, dy = b2.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len, ny = dx / len;
      const off = owned ? 8 : 5.5;
      const tr = (t) => `${(a.x + dx * t).toFixed(1)},${(a.y + dy * t).toFixed(1)}`;
      const segs = Array.from({ length:r.len }, (_, i) => {
        const t0 = (i + .12) / r.len, t1 = (i + .88) / r.len;
        const p0x = a.x + dx * t0 + nx * off, p0y = a.y + dy * t0 + ny * off;
        const p1x = a.x + dx * t1 + nx * off, p1y = a.y + dy * t1 + ny * off;
        return owned
          ? `<line x1="${p0x.toFixed(1)}" y1="${p0y.toFixed(1)}" x2="${p1x.toFixed(1)}" y2="${p1y.toFixed(1)}"
              stroke="${color}" stroke-width="9.5" stroke-linecap="round" class="train-lay" style="animation-delay:${i * 55}ms"/>
             <line x1="${p0x.toFixed(1)}" y1="${p0y.toFixed(1)}" x2="${p1x.toFixed(1)}" y2="${p1y.toFixed(1)}"
              stroke="rgba(255,255,255,.35)" stroke-width="2" stroke-linecap="round" pointer-events="none"/>`
          : `<line x1="${p0x.toFixed(1)}" y1="${p0y.toFixed(1)}" x2="${p1x.toFixed(1)}" y2="${p1y.toFixed(1)}"
              stroke="${color}" stroke-width="6.5" stroke-linecap="round" opacity=".7"/>`;
      }).join('');
      const midx = a.x + dx * .5 + nx * (owned ? off : 0), midy = a.y + dy * .5 + ny * (owned ? off : 0);
      return `<g class="ttr-route ${owned ? 'owned' : ''}">
        <line x1="${a.x}" y1="${a.y}" x2="${b2.x}" y2="${b2.y}" stroke="${owned ? color : '#d9c9a8'}"
          stroke-width="${owned ? 15 : 10}" stroke-linecap="round" opacity="${owned ? .28 : .45}"/>
        ${segs}
        <g class="route-tag"><rect x="${midx - 8}" y="${midy - 8}" width="16" height="16" rx="8" fill="#101a2c" stroke="${color}" stroke-width="1.4"/>
          <text x="${midx}" y="${midy + 3.6}" text-anchor="middle" fill="#fff" font-size="9" font-weight="700">${r.len}</text></g>
      </g>`;
    }).join('');

    const claimable = (v.valid && v.valid.claimable) || [];
    const targets = claimable.map(id => {
      const r = routes.find(x => x.id === id); if (!r || !C[r.a] || !C[r.b]) return '';
      return `<line class="ttr-target" data-ttr-route="${id}" x1="${C[r.a].x}" y1="${C[r.a].y}" x2="${C[r.b].x}" y2="${C[r.b].y}"/>`;
    }).join('');

    const cities = Object.entries(C).map(([k, c]) =>
      `<g class="ttr-city">
        <circle cx="${c.x}" cy="${c.y}" r="8.5" fill="#0d1a2c" stroke="#f6d68a" stroke-width="2.4"/>
        <circle cx="${c.x}" cy="${c.y}" r="3.2" fill="#f6d68a" opacity=".9"/>
        <text x="${c.x}" y="${c.y - 13}" text-anchor="middle" class="ttr-city-name">${esc(c.name)}</text>
      </g>`).join('');

    const face = (v.face || []).map((c, i) => `<span class="ttr-mini-card c-${esc(c.color)}" style="--i:${i}">
        <b>${esc(TTR_CARD[c.color] || c.color)}</b></span>`).join('') || '<span class="muted">牌堆已抽空</span>';
    const hand = v.myCards ? Object.entries(v.myCards).filter(([, n]) => n > 0)
      .map(([c, n]) => `<span class="ttr-hand-chip c-${esc(c)}">${esc(TTR_CARD[c] || c)}<b>×${n}</b></span>`).join('') : '';
    const tickets = (v.myTickets || []).map(t => {
      const a = C[t.a] ? C[t.a].name : t.a, b2 = C[t.b] ? C[t.b].name : t.b;
      return `<span class="ttr-ticket"><i>🎫</i><b>${esc(a)} → ${esc(b2)}</b><em>+${t.points}</em></span>`;
    }).join('') || '<span class="muted">点「抽目标卡」领取行程</span>';

    return `<div class="ttr-stage">
      <div class="ttr-map-wrap">
        <svg class="board-svg ttr-svg" viewBox="35 35 635 340" preserveAspectRatio="xMidYMid meet">
          <defs>
            <linearGradient id="ttrPaper" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stop-color="#f2e4c4"/><stop offset=".5" stop-color="#e3d0a6"/><stop offset="1" stop-color="#cbb383"/>
            </linearGradient>
            <pattern id="ttrGrid" width="24" height="24" patternUnits="userSpaceOnUse">
              <path d="M 24 0 L 0 0 0 24" fill="none" stroke="rgba(92,66,32,.10)" stroke-width="1"/>
            </pattern>
          </defs>
          <rect x="0" y="0" width="720" height="420" fill="url(#ttrPaper)"/>
          <rect x="0" y="0" width="720" height="420" fill="url(#ttrGrid)"/>
          <path d="M 20 300 Q 150 260 300 320 T 690 290" fill="none" stroke="rgba(80,130,170,.18)" stroke-width="26" stroke-linecap="round"/>
          <path d="M 10 120 Q 240 60 440 100 T 700 70" fill="none" stroke="rgba(80,130,170,.12)" stroke-width="18" stroke-linecap="round"/>
          ${lines}${targets}${cities}
        </svg>
        <div class="ttr-map-badge">🚂 TICKET TO RIDE · 北美铁路</div>
      </div>
      <div class="ttr-dock">
        <div class="ttr-dock-col"><div class="dock-title">明牌车厢 <span>${(v.face || []).length}/5</span></div><div class="ttr-face-row">${face}</div></div>
        <div class="ttr-dock-col"><div class="dock-title">我的车厢卡</div><div class="ttr-hand-row">${hand || '<span class="muted">暂无手牌</span>'}</div></div>
        <div class="ttr-dock-col"><div class="dock-title">目标车票</div><div class="ttr-ticket-row">${tickets}</div></div>
      </div>
    </div>`;
  }

  // ===================== 阿瓦隆 =====================
  const AV_ROLE_DESC = {
    merlin:'你能看见除莫德雷德外的所有坏人，必须隐藏自己',
    percival:'你看见梅林与莫甘娜，需分辨谁是真梅林',
    loyal:'你没有特殊视野，用发言与投票找出坏人',
    assassin:'好人完成 3 次任务后，你可刺杀梅林翻盘',
    morgana:'你伪装成梅林出现在派西维尔视野中',
    mordred:'梅林看不见你，隐藏在好人之中',
    oberon:'你不与其他坏人互认，独自行动',
    minion:'你与坏人队友互认，破坏任务'
  };
  function avalonHtml(v, view) {
    const players = (view && view.players) || [];
    const n = players.length || 5;
    const result = v.results || [];
    const quests = Array.from({ length:5 }, (_, i) => {
      const r = result[i];
      const cls = r === 'success' ? 'good' : r === 'fail' ? 'evil' : i === v.quest ? 'now' : '';
      const label = r === 'success' ? '✓' : r === 'fail' ? '✕' : i + 1;
      return `<div class="av-seal ${cls}"><span>${label}</span><small>任务 ${i + 1}</small></div>`;
    }).join('');
    const seats = players.map((p, i) => {
      const ang = (-90 + i * 360 / n) * Math.PI / 180;
      const x = 50 + Math.cos(ang) * 39, y = 50 + Math.sin(ang) * 36;
      const inTeam = (v.propose || []).includes(p.name);
      const isLeader = v.leader === i;
      const vote = v.votes ? v.votes[p.username] : null;
      return `<div class="av-seat ${isLeader ? 'leader' : ''} ${inTeam ? 'in-team' : ''} ${v.myUsername === p.username ? 'me' : ''}"
          style="left:${x.toFixed(1)}%;top:${y.toFixed(1)}%">
        <div class="seat-av">${avatar(p.name, p.isBot)}</div>
        <div class="seat-name">${esc(p.name)}</div>
        ${isLeader ? '<span class="seat-tag leader-tag">👑 队长</span>' : ''}
        ${inTeam ? '<span class="seat-tag team-tag">🛡 出任务</span>' : ''}
        ${vote === 'approve' ? '<span class="vote-badge ok">✓</span>' : vote === 'reject' ? '<span class="vote-badge no">✕</span>' : ''}
      </div>`;
    }).join('');
    const loyal = v.myLoyalty === 'evil' ? 'evil' : 'good';
    const roleCard = v.myRole ? `<div class="av-rolecard ${loyal}">
        <div class="rc-crest">${loyal === 'evil' ? '🔴' : '🔵'}</div>
        <span class="rc-kicker">${loyal === 'evil' ? '莫德雷德阵营' : '亚瑟阵营'}</span>
        <h3>${esc(v.myRole)}</h3>
        <p>${esc(AV_ROLE_DESC[view && view.visual && view.visual.myRoleKey] || ROLE_HINT_BY_NAME[v.myRole] || '')}</p>
        ${(v.sees && v.sees.length) ? `<div class="rc-sees"><span>你能看见</span>${v.sees.map(x => `<b>${esc(x)}</b>`).join('')}</div>` : ''}
      </div>` : '';
    const phaseName = { propose:'队长提名队伍', vote:'全员组队投票', quest:'小队执行任务', assassinate:'刺客刺杀梅林' }[v.phase] || v.phase;
    return `<div class="av-stage">
      <div class="av-table">
        <div class="av-roundtable">
          <div class="av-center">
            <span class="av-phase">${esc(phaseName)}</span>
            <div class="av-seals">${quests}</div>
            <div class="av-meta-line">好人 <b>${result.filter(r => r === 'success').length}</b>/3 · 坏人 <b>${result.filter(r => r === 'fail').length}</b>/3 · 否决 <b>${v.voteTrack || 0}</b>/5</div>
            ${(v.propose && v.propose.length) ? `<div class="av-team"><span>当前队伍</span>${v.propose.map(x => `<b>${esc(x)}</b>`).join('')}</div>` : ''}
          </div>
        </div>
        ${seats}
      </div>
      ${roleCard}
    </div>`;
  }
  const ROLE_HINT_BY_NAME = {
    '梅林':'你能看见除莫德雷德外的所有坏人，必须隐藏自己',
    '派西维尔':'你看见梅林与莫甘娜，需分辨谁是真梅林',
    '亚瑟忠臣':'你没有特殊视野，用发言与投票找出坏人',
    '刺客':'好人完成 3 次任务后，你可刺杀梅林翻盘',
    '莫甘娜':'你伪装成梅林出现在派西维尔视野中',
    '莫德雷德':'梅林看不见你，隐藏在好人之中',
    '奥伯伦':'你不与其他坏人互认，独自行动',
    '莫德雷德爪牙':'你与坏人队友互认，破坏任务'
  };

  // ===================== 三体·黑暗森林 =====================
  function dfHtml(v, view) {
    const players = v.players || [];
    const n = players.length || 4;
    const R = 158, CX = 322, CY = 224;
    const coords = players.map((p, i) => {
      const ang = (-90 + i * 360 / n) * Math.PI / 180;
      return { x: CX + Math.cos(ang) * R, y: CY + Math.sin(ang) * R * .78 };
    });
    const myName = (v.me && v.me.username) || '';
    const myIdx = players.findIndex(p => p.username === myName);
    const starNodes = players.map((p, i) => {
      const c = coords[i], me = p.username === myName;
      const active = p.isTurn && !v.result;
      const color = PlayerColor(i);
      const rings = Array.from({ length:Math.max(1, p.tech) }, (_, k) =>
        `<circle cx="${c.x}" cy="${c.y}" r="${30 + k * 6}" fill="none" stroke="${color}" stroke-width="1.4" opacity="${0.42 - k * 0.06}" stroke-dasharray="${k % 2 ? '4 6' : 'none'}"/>`).join('');
      const hpPips = Array.from({ length:2 }, (_, k) =>
        `<circle cx="${c.x - 9 + k * 18}" cy="${c.y + 50}" r="4.6" fill="${k < p.hp ? '#7ef0c0' : 'rgba(255,255,255,.13)'}" stroke="${k < p.hp ? '#0c2a22' : 'rgba(255,255,255,.25)'}" stroke-width="1"/>`).join('');
      const shieldPips = p.shield ? Array.from({ length:p.shield }, (_, k) =>
        `<text x="${c.x + 24 + k * 11}" y="${c.y - 30}" font-size="13">🛡️</text>`).join('') : '';
      const knownLine = (myIdx >= 0 && p.knownByMe && !me && !p.exposed)
        ? `<line x1="${coords[myIdx].x}" y1="${coords[myIdx].y}" x2="${c.x}" y2="${c.y}" stroke="#22e6ff" stroke-width="1.3" stroke-dasharray="5 7" opacity=".55" class="df-known-line"/>` : '';
      return `${knownLine}
        <g class="df-civ ${p.alive ? '' : 'dead'} ${active ? 'active' : ''} ${me ? 'me' : ''}" data-df="${esc(p.username)}">
          ${p.alive ? `<circle cx="${c.x}" cy="${c.y}" r="${active ? 46 : 38}" fill="url(#dfGlow${i})" opacity="${me ? .42 : .26}" class="df-halo"/>` : ''}
          ${p.alive ? rings : ''}
          ${p.alive
            ? `<circle cx="${c.x}" cy="${c.y}" r="25" fill="#0b1528" stroke="${p.exposed ? '#fb7185' : color}" stroke-width="${p.exposed ? 3 : 2.2}"/>
               <circle cx="${c.x}" cy="${c.y}" r="18" fill="${color}" opacity=".9"/>
               <text x="${c.x}" y="${c.y + 7}" text-anchor="middle" font-size="19" font-weight="800" fill="#06101f">${esc(p.name.slice(0, 1))}</text>
               ${p.exposed ? `<g class="df-reticle"><circle cx="${c.x}" cy="${c.y}" r="34" fill="none" stroke="#fb7185" stroke-width="1.6" stroke-dasharray="5 5"/>
                  <text x="${c.x}" y="${c.y - 40}" text-anchor="middle" font-size="10" fill="#fda4af" font-weight="700">📡 坐标公开</text></g>` : ''}`
            : `<circle cx="${c.x}" cy="${c.y}" r="24" fill="#0a0f1c" stroke="rgba(255,255,255,.2)" stroke-width="1.5" stroke-dasharray="4 5"/>
               <text x="${c.x}" y="${c.y + 6}" text-anchor="middle" font-size="18" opacity=".55">💀</text>`}
          ${p.alive ? `<text x="${c.x}" y="${c.y + 38}" text-anchor="middle" class="df-name" fill="${me ? '#fde68a' : '#e7f3ff'}">${esc(p.name)}${me ? '（你）' : ''}${p.isBot ? ' · AI' : ''}</text>` : ''}
          ${hpPips}${shieldPips}
          ${p.alive ? `<g class="df-chips">
            <text x="${c.x}" y="${c.y + 66}" text-anchor="middle" font-size="9.5" fill="#9fb7d8">🔬${p.tech} 🏭${p.industry}</text>
          </g>` : ''}
          ${me ? `<circle cx="${c.x}" cy="${c.y}" r="48" fill="none" stroke="#fde68a" stroke-width="1.2" opacity=".55" stroke-dasharray="2 5"/>` : ''}
        </g>`;
    }).join('');
    const me = v.me || {};
    const knownNames = (me.known || []).map(u => (players.find(p => p.username === u) || {}).name || u);
    const events = (v.events || []).slice(-4).reverse();
    return `<div class="df-stage">
      <svg class="board-svg df-svg" viewBox="-150 -12 760 490" preserveAspectRatio="xMidYMid meet">
        <defs>
          ${players.map((p, i) => `<radialGradient id="dfGlow${i}" cx="50%" cy="50%" r="50%">
            <stop offset="0" stop-color="${PlayerColor(i)}" stop-opacity=".85"/>
            <stop offset="1" stop-color="${PlayerColor(i)}" stop-opacity="0"/></radialGradient>`).join('')}
          <radialGradient id="dfCore" cx="50%" cy="50%" r="50%">
            <stop offset="0" stop-color="#fbbf24" stop-opacity=".55"/>
            <stop offset=".45" stop-color="#f97316" stop-opacity=".16"/>
            <stop offset="1" stop-color="#070d1a" stop-opacity="0"/>
          </radialGradient>
        </defs>
        <rect x="-150" y="-12" width="760" height="490" fill="transparent"/>
        <circle cx="322" cy="224" r="150" fill="none" stroke="rgba(120,170,255,.10)" stroke-width="1" stroke-dasharray="2 8"/>
        <circle cx="322" cy="224" r="105" fill="none" stroke="rgba(120,170,255,.08)" stroke-width="1"/>
        <circle cx="322" cy="224" r="64" fill="url(#dfCore)"/>
        <circle cx="322" cy="224" r="15" fill="#0a1122" stroke="#fbbf24" stroke-width="1.5"/>
        <text x="322" y="229" text-anchor="middle" font-size="14">🌌</text>
        <text x="322" y="256" text-anchor="middle" font-size="9" fill="#93a9c8" letter-spacing="2">DARK FOREST</text>
        ${starNodes}
      </svg>
      <div class="df-hud">
        <div class="df-round"><span class="kicker">ROUND</span><b>${v.round}/${v.maxRounds}</b></div>
        <div class="df-myinfo">
          <div><span class="kicker">我的坐标</span><b class="df-coord">${esc(me.coords || '-')}</b>${me.exposed ? '<em>已暴露</em>' : ''}</div>
          <div class="df-known"><span class="kicker">掌握坐标</span>${knownNames.length ? knownNames.map(x => `<b>${esc(x)}</b>`).join('') : '<i>尚未锁定任何文明</i>'}</div>
        </div>
        <div class="df-events">${events.length ? events.map(e => `<div class="df-ev ${e.kind || ''}">${esc(e.text)}</div>`).join('') : '<div class="df-ev">黑暗森林一片寂静……</div>'}</div>
      </div>
      ${v.result ? `<div class="df-result"><b>🏆 ${esc(v.result.winnerName || '无')} 赢得黑暗森林</b><span>${esc(v.result.reason || '')}</span></div>` : ''}
    </div>`;
  }
  function PlayerColor(i) { return PLAYER_COLORS[i % PLAYER_COLORS.length]; }

  window.renderVisual = function (el, view) {
    if (!el) return;
    const v = view && view.visual;
    if (!v) { el.innerHTML = ''; return; }
    let html = '';
    if (v.game === 'selftest') html = diceHtml(v, view);
    else if (v.game === 'dou_dizhu') html = douHtml(v, view);
    else if (v.game === 'catan') html = catanHtml(v, view);
    else if (v.game === 'ticket_to_ride') html = ttrHtml(v, view);
    else if (v.game === 'avalon') html = avalonHtml(v, view);
    else if (v.game === 'dark_forest') html = dfHtml(v, view);
    el.innerHTML = html;
  };
})();

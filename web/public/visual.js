'use strict';
// 各桌游专属实时可视化舞台与动画
(function () {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
  const DICE_CN = ['','⚀','⚁','⚂','⚃','⚄','⚅'];
  const SUIT_RED = new Set(['♥','♦']);

  function diceHtml(v) {
    const roll = v.lastRoll;
    const face = roll ? roll.roll : (1 + Math.floor(Math.random() * 6));
    return `<div style="display:flex;align-items:center;gap:22px;flex-wrap:wrap;justify-content:center">
      <div class="dice3d" key="${roll ? roll.round + '-' + roll.player + '-' + roll.roll : 'wait'}">${DICE_CN[face]}</div>
      <div style="font-size:12px;line-height:1.8">
        ${roll ? `<b>${esc(roll.player)}</b> 掷出 <b style="color:var(--accent)">${roll.roll}</b> 点 · 第 ${roll.round} 轮` : '等待第一次掷骰'}
        <div style="display:flex;gap:6px;margin-top:6px;flex-wrap:wrap">${(v.players||[]).map((p,i)=>
          `<span class="badge ${i===v.turn?'ready':'coming'}">${esc(p.name)} ${p.score}分</span>`).join('')}</div>
      </div></div>`;
  }

  function pokerCard(c, idx) {
    const r = ({11:'J',12:'Q',13:'K',14:'A',15:'2',16:'小王',17:'大王'})[c.rank] || c.rank;
    const st = (window.GameUI && window.GameUI.state) || {};
    const sel = c.id !== undefined && (st.selectedCards || []).includes(c.id);
    const clickable = c.id !== undefined && st.view && st.view.visual && st.view.visual.canSelect;
    return `<div class="poker ${SUIT_RED.has(c.suit) || c.rank >= 16 ? 'red' : ''} ${clickable ? 'pickable' : ''} ${sel ? 'picked' : ''}"
      ${clickable ? `data-dd-card="${c.id}"` : ''} style="animation-delay:${Math.min(idx*25,400)}ms">
      <span>${r}</span><span style="font-size:10px">${c.suit}</span></div>`;
  }
  function douHtml(v) {
    const lp = v.lastPlay;
    return `<div style="width:100%;padding:6px 10px">
      <div style="display:flex;justify-content:center;gap:8px;align-items:center;margin-bottom:4px">
        ${v.bottom ? `<span class="visual-meta">底牌</span>` + v.bottom.map((c,i)=>pokerCard(c,i)).join('') : '<span class="visual-meta">叫地主阶段 · 底牌暂不可见</span>'}
      </div>
      ${lp ? `<div style="display:flex;justify-content:center;gap:4px;align-items:center;padding:4px 0">
        <span class="visual-meta">上一手</span>${lp.cards.map((c,i)=>pokerCard(c,i)).join('')}</div>` : ''}
      <div class="card-hand">${(v.myHand||[]).map((c,i)=>pokerCard(c,i)).join('')}</div>
      ${v.result ? `<div class="visual-meta" style="color:var(--accent);font-weight:700">🏆 ${esc(v.result.winner)} 获胜（倍率 ×${v.result.multiplier}）</div>` : ''}
    </div>`;
  }

  const CATAN_COLORS = { forest:'#1b6b46', pasture:'#7cc35b', fields:'#e0b94b', hills:'#c06c4a', mountains:'#7b8ea3', desert:'#cbb98d' };
  const CATAN_ICONS = { forest:'🌲', pasture:'🐑', fields:'🌾', hills:'🧱', mountains:'⛏️', desert:'🏜️' };
  const PLAYER_COLORS = ['#38bdf8','#fb7185','#facc15','#a78bfa','#34d399'];
  function hexPoints(cx, cy) {
    return Array.from({length:6}, (_,k) => {
      const a = (60*k - 30) * Math.PI / 180;
      return `${(cx + Math.cos(a)).toFixed(3)},${(cy + Math.sin(a)).toFixed(3)}`;
    }).join(' ');
  }
  function catanHtml(v, players) {
    const b = v.board;
    if (!b) return '';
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
    const tiles = b.tiles.map(t => {
      const robber = t.id === b.robber;
      const tip = `${TERRAIN_NAME[t.terrain]}${t.num ? ' · 数字 ' + t.num + '（' + ({2:1,3:2,4:3,5:4,6:5,8:5,9:4,10:3,11:2,12:1})[t.num] + '/36）' : ' · 强盗初始地'}${robber ? ' · 🏴‍☠️强盗在此（停产出）' : ''}`;
      return `<g class="hex-pop" data-tip="${esc(tip)}">
        <polygon points="${hexPoints(t.cx,t.cy)}" fill="${CATAN_COLORS[t.terrain]}" stroke="rgba(255,255,255,.35)" stroke-width=".06"/>
        <text x="${t.cx}" y="${t.cy - .1}" text-anchor="middle" font-size=".46">${CATAN_ICONS[t.terrain]}</text>
        ${t.num ? `<circle cx="${t.cx}" cy="${t.cy + .38}" r=".24" fill="#0b1628" opacity=".82"/>
          <text x="${t.cx}" y="${t.cy + .47}" text-anchor="middle" fill="${(t.num===6||t.num===8)?'#ff6b81':'#fff'}" font-size=".28" font-weight="700">${t.num}</text>` : ''}
        ${robber ? `<g class="robber-mark">
          <circle cx="${t.cx}" cy="${t.cy + .38}" r=".30" fill="#131d30" stroke="#ffd166" stroke-width=".065" opacity=".96"/>
          <text x="${t.cx}" y="${t.cy + .50}" text-anchor="middle" font-size=".40" class="robber-hop">🏴‍☠️</text>
        </g>` : ''}
        <title>${esc(tip)}</title>
      </g>`;
    }).join('');
    const harbors = (v.harbors || []).map(h => {
      const tip = `${esc(HARBOR_NAME[h.type] || '港口')} ${h.ratio}:1 · 在相邻两个顶点之一建造村落或城市即可使用（${h.type === 'generic' ? '任意资源' : '对应资源'} ${h.ratio} 份换 1 份任意资源）`;
      return `<g class="catan-harbor" data-tip="${tip}">
        <line x1="${h.mx}" y1="${h.my}" x2="${h.cx}" y2="${h.cy}" stroke="#e0b94b" stroke-width=".06"/>
        <circle cx="${h.cx}" cy="${h.cy}" r=".29" fill="#16283a" stroke="#e0b94b" stroke-width=".06"/>
        <text x="${h.cx}" y="${h.cy + .09}" text-anchor="middle" font-size=".22" fill="#ffe08a">${HARBOR_ICON[h.type] || '⚓'}${h.ratio}</text>
        <title>${tip}</title></g>`;
    }).join('');
    const roads = (v.buildings.roads||[]).map(r => {
      const a = vpos.get(r.a), c = vpos.get(r.b);
      if (!a || !c) return '';
      return `<line x1="${a.x}" y1="${a.y}" x2="${c.x}" y2="${c.y}" stroke="${ownerColor(r.owner)}" stroke-width=".16" stroke-linecap="round"/>`;
    }).join('');
    const houses = (v.buildings.settlements||[]).map(s => {
      const p = vpos.get(s.vertex); if (!p) return '';
      return `<circle cx="${p.x}" cy="${p.y}" r=".18" fill="${ownerColor(s.owner)}" stroke="#fff" stroke-width=".06" class="hex-pop"/>`;
    }).join('');
    const cities = (v.buildings.cities||[]).map(s => {
      const p = vpos.get(s.vertex); if (!p) return '';
      return `<rect x="${p.x-.19}" y="${p.y-.19}" width=".38" height=".38" rx=".06" fill="${ownerColor(s.owner)}" stroke="#fff" stroke-width=".07" class="hex-pop"/>`;
    }).join('');
    const dice = v.lastRoll ? `<span class="badge ready">🎲 ${v.lastRoll.d1}+${v.lastRoll.d2}=${v.lastRoll.total}</span>` : '';
    const st = (window.GameUI && window.GameUI.state) || {};
    const build = st.catanBuild;
    const valid = v.valid || {};
    let targets = '';
    const vertexIds = build === 'settlement' ? (valid.settlements || [])
      : build === 'city' ? (valid.cities || []) : (valid.setupVertices || []);
    const edgeIds = build === 'road' ? (valid.roads || []) : (valid.setupEdges || []);
    (valid.robberTiles || []).forEach(tid => {
      const t = b.tiles.find(x => x.id === tid);
      if (t) targets += `<polygon class="catan-target tile" data-catan="tile" data-id="${tid}" points="${hexPoints(t.cx,t.cy)}"/>`;
    });
    vertexIds.forEach(vid => {
      const p = vpos.get(vid);
      if (p) targets += `<circle class="catan-target vertex" data-catan="vertex" data-id="${vid}" cx="${p.x}" cy="${p.y}" r=".24"/>`;
    });
    edgeIds.forEach(eid => {
      const e = b.edges.find(x => x.id === eid);
      if (!e) return;
      const a = vpos.get(e.a), c = vpos.get(e.b);
      if (a && c) targets += `<line class="catan-target edge" data-catan="edge" data-id="${eid}" x1="${a.x}" y1="${a.y}" x2="${c.x}" y2="${c.y}"/>`;
    });
    // 19 格岛屿 + 外圈 9 座港口，留边距完整显示不裁切
    return `<svg class="board-svg" viewBox="-5.45 -4.95 10.9 9.9" preserveAspectRatio="xMidYMid meet">${tiles}${harbors}${roads}${houses}${cities}${targets}</svg>
      <div class="visual-meta">${dice} 🌲木 🧱砖 🐑羊 🌾麦 ⛏️矿 · 10 分获胜${targets ? ' · <b style="color:var(--accent)">点击高亮位置放置</b>' : ''}</div>`;
  }

  const TTR_COLORS = { red:'#ef4444', blue:'#3b82f6', green:'#22c55e', yellow:'#eab308', black:'#334155', white:'#e2e8f0', gray:'#94a3b8' };
  function ttrHtml(v, players) {
    const C = v.cities, routes = v.routes || [];
    const ownerColor = name => {
      const i = players.findIndex(p => p.username === name);
      return PLAYER_COLORS[(i < 0 ? 0 : i) % PLAYER_COLORS.length];
    };
    const lines = routes.map(r => {
      const a = C[r.a], b2 = C[r.b]; if (!a || !b2) return '';
      const owned = !!r.owner;
      const color = owned ? ownerColor(r.owner) : TTR_COLORS[r.color] || '#94a3b8';
      const mx = (a.x + b2.x) / 2, my = (a.y + b2.y) / 2;
      const trains = owned ? Array.from({length:r.len}, (_,i) => {
        const t = (i + .5) / r.len;
        return `<circle cx="${a.x + (b2.x-a.x)*t}" cy="${a.y + (b2.y-a.y)*t}" r="4.5" fill="${color}" stroke="#fff" stroke-width="1" class="train-lay" style="animation-delay:${i*70}ms"/>`;
      }).join('') : '';
      return `<g><line x1="${a.x}" y1="${a.y}" x2="${b2.x}" y2="${b2.y}"
        stroke="${color}" stroke-width="${owned ? 8 : 4}" stroke-linecap="round"
        opacity="${owned ? .95 : .55}" class="${owned ? 'route-claim' : 'route-flow'}"/>
        <text x="${mx}" y="${my-6}" text-anchor="middle" fill="#fff" font-size="9" font-weight="700" opacity=".9">${r.len}</text>
        ${trains}</g>`;
    }).join('');
    const claimable = (v.valid && v.valid.claimable) || [];
    const targets = claimable.map(id => {
      const r = routes.find(x => x.id === id); if (!r || !C[r.a] || !C[r.b]) return '';
      return `<line class="ttr-target" data-ttr-route="${id}" x1="${C[r.a].x}" y1="${C[r.a].y}" x2="${C[r.b].x}" y2="${C[r.b].y}"/>`;
    }).join('');
    const cities = Object.entries(C).map(([k,c]) =>
      `<g><circle cx="${c.x}" cy="${c.y}" r="6" fill="#0b1628" stroke="var(--accent)" stroke-width="2"/>
       <text x="${c.x}" y="${c.y-10}" text-anchor="middle" fill="var(--text)" font-size="10" font-weight="600">${esc(c.name)}</text></g>`).join('');
    const cards = v.myCards ? Object.entries(v.myCards).filter(([,n]) => n > 0)
      .map(([c,n]) => `<span class="badge coming">${({red:'🟥红',blue:'🟦蓝',green:'🟩绿',yellow:'🟨黄',black:'⬛黑',white:'⬜白',loco:'🚂机车'})[c]||c} ×${n}</span>`).join(' ') : '';
    return `<svg class="board-svg" viewBox="0 0 700 400">${lines}${targets}${cities}</svg>
      <div class="visual-meta">${cards}${claimable.length ? ' · <b style="color:var(--accent)">点击高亮线路占领</b>' : ''}</div>`;
  }

  function avalonHtml(v) {
    const result = v.results || [];
    const dots = Array.from({length:5}, (_,i) => {
      const cls = result[i] === 'success' ? 'good' : result[i] === 'fail' ? 'evil' : (i === v.quest ? 'now' : '');
      return `<div class="quest-dot ${cls}">${result[i] === 'success' ? '🔵' : result[i] === 'fail' ? '🔴' : (i+1)}</div>`;
    }).join('');
    const team = (v.propose||[]).length ? `<div style="margin-top:8px;font-size:11px">提名队伍：${v.propose.map(n=>`<span class="badge ready" style="margin:2px">${esc(n)}</span>`).join('')}</div>` : '';
    return `<div style="display:flex;align-items:center;gap:20px;flex-wrap:wrap;justify-content:center;padding:8px">
      <div class="role-card">
        <div style="font-size:26px">${v.myLoyalty === 'evil' ? '🔴' : '🔵'}</div>
        <b style="font-size:15px;color:var(--accent)">${esc(v.myRole || '等待身份')}</b>
        <span style="font-size:10px;color:var(--muted)">${v.myLoyalty === 'evil' ? '莫德雷德阵营' : '亚瑟阵营'}</span>
      </div>
      <div style="text-align:center">
        <div style="display:flex;gap:8px;justify-content:center">${dots}</div>
        <div class="visual-meta" style="margin-top:6px">任务 1-5 · 否决 ${v.voteTrack||0}/5 · 好人 3 胜且梅林存活即胜</div>
        ${team}
      </div></div>`;
  }

  window.renderVisual = function (el, view) {
    if (!el) return;
    const v = view && view.visual;
    if (!v) { el.innerHTML = ''; return; }
    let html = '';
    if (v.game === 'selftest') html = diceHtml(v);
    else if (v.game === 'dou_dizhu') html = douHtml(v);
    else if (v.game === 'catan') html = catanHtml(v, view.players || []);
    else if (v.game === 'ticket_to_ride') html = ttrHtml(v, view.players || []);
    else if (v.game === 'avalon') html = avalonHtml(v);
    el.innerHTML = html;
  };
})();

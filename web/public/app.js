'use strict';
const $ = id => document.getElementById(id);
const S = {
  token: localStorage.getItem('techmeow_token') || '',
  user: null, authMode: 'login',
  games: [], products: [], settings: {}, rooms: [],
  currentRoom: null, view: null, chatTarget: 'LOBBY',
  chats: { LOBBY: [] }, conversations: [], chatPage: 'chat',
  sse: null, selectedGame: null,
  voiceOn: false, voiceMuted: false, audio: null, micStream: null, node: null,
  adminTab: 'users', codesTab: 'use', modal: '',
  tutorial: false, selectedCards: [], catanBuild: '', avTeam: [], hintIdx: 0, dfCard: '',
  externalGame: null, netCheck: null,
  sidePanel: '', topbarMode: localStorage.getItem('techmeow_topbar_mode') || 'hover',
  mapCam: { scale:1, tx:0, ty:0 }, tradeDraft: { give:{}, want:{}, to:'ALL' },
  boardReady: false, actHome: null
};

function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), 3200);
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
}
function fmtTime(ts) {
  const d = new Date(ts || Date.now());
  return d.toTimeString().slice(0, 5);
}
function normTargetKey(t) {
  const s = String(t || 'LOBBY');
  if (s === 'LOBBY' || s === 'lobby') return 'LOBBY';
  if (s.startsWith('ROOM:')) return 'ROOM:' + s.slice(5).toUpperCase();
  if (/^[A-Za-z0-9_-]{2,16}$/.test(s)) return 'ROOM:' + s.toUpperCase();
  return s;
}
function fmtSize(n) {
  return n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
}
async function api(method, path, body) {
  const opt = { method, headers: {} };
  if (S.token) opt.headers['X-Token'] = S.token;
  if (body !== undefined) {
    opt.headers['Content-Type'] = 'application/json';
    opt.body = JSON.stringify(body);
  }
  const r = await fetch(path, opt);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || ('请求失败 ' + r.status));
  return data;
}

// ---------- 皮肤与主题（支持管理员自定义配色即时生效） ----------
const SKIN_THEME = { default:'space', neon:'neon', sakura:'sakura', ocean:'ocean', gold:'gold' };
const THEME_VARS = ['bg','panel','primary','accent','text','bubble'];
function validCssColor(v) {
  return /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(String(v || '')) ||
         /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(\s*,\s*(0|1|0?\.\d+))?\s*\)$/i.test(String(v || ''));
}
function applyCustomTheme(t) {
  let st = $('custom-skin-style');
  if (!st) { st = document.createElement('style'); st.id = 'custom-skin-style'; document.head.appendChild(st); }
  const decl = THEME_VARS.filter(k => t[k] && validCssColor(t[k])).map(k => `--${k}:${t[k]};`);
  if (t.bg && validCssColor(t.bg)) decl.push(`--bg2:${t.bg};`);
  if (t.panel && validCssColor(t.panel)) decl.push(`--panel-solid:${t.panel};`);
  if (t.primary && validCssColor(t.primary)) decl.push(`--glow:${t.primary}55;`);
  if (t.accent && validCssColor(t.accent)) decl.push(`--border:${t.accent}55;`);
  st.textContent = decl.length ? `body[data-theme="custom"] { ${decl.join(' ')} }` : '';
}
function applySkin() {
  const owned = S.user && S.user.skin;
  const manual = localStorage.getItem('techmeow_theme');
  const prod = (S.products || []).find(p => p.id === owned);
  if (manual) document.body.dataset.theme = manual;
  else if (prod && prod.theme && Object.keys(prod.theme).length) {
    applyCustomTheme(prod.theme);
    document.body.dataset.theme = 'custom';
  } else document.body.dataset.theme = SKIN_THEME[owned] || 'space';
  const sel = $('theme-select');
  if (sel) sel.value = ['space','neon','sakura','ocean','gold','light'].includes(document.body.dataset.theme)
    ? document.body.dataset.theme : 'space';
}

// ---------- 沙盘式沉浸布局：顶栏自动收起 / 侧栏弹出 / 拖拽缩放 ----------
function applyLayoutMode() {
  const inGame = !!($('view-lobby') && !$('view-lobby').classList.contains('hidden') &&
    $('view-lobby').classList.contains('in-game'));
  const inEmbed = !!($('view-shanhe') && !$('view-shanhe').classList.contains('hidden'));
  document.body.dataset.topbar = S.topbarMode;
  document.body.classList.toggle('immersive', inGame);
  document.body.classList.toggle('immersive-embed', inEmbed);
  const peek = $('top-peek-btn'); if (peek) peek.classList.toggle('hidden', !(inGame && S.topbarMode === 'button'));
  const epeek = $('embed-peek-btn'); if (epeek) epeek.classList.toggle('hidden', !(inEmbed && S.topbarMode === 'button'));
  const rail = $('side-rail'); if (rail) rail.classList.toggle('hidden', !inGame && !inEmbed);
  if ($('rail-embed')) $('rail-embed').classList.toggle('hidden', !inEmbed);
  const hud = $('map-hud'); if (hud) hud.classList.toggle('hidden', !inGame);
  if (S.topbarMode === 'always') document.body.classList.add('top-hover');
  else if (!inGame && !inEmbed) document.body.classList.remove('top-hover');
}
function setTopbarMode(mode) {
  S.topbarMode = ['hover','button','always'].includes(mode) ? mode : 'hover';
  localStorage.setItem('techmeow_topbar_mode', S.topbarMode);
  document.body.classList.remove('top-hover');
  applyLayoutMode();
}
function applyMapTransform() {
  const svg = $('visual-stage') && $('visual-stage').querySelector('svg.board-svg');
  if (!svg) return;
  const c = S.mapCam;
  svg.style.transform = `translate(${c.tx}px,${c.ty}px) scale(${c.scale})`;
}
function mapZoom(delta) {
  S.mapCam.scale = Math.max(0.6, Math.min(3, +(S.mapCam.scale + delta).toFixed(2)));
  applyMapTransform();
}
function mapReset() { S.mapCam = { scale:1, tx:0, ty:0 }; applyMapTransform(); }
function initBoardViewport() {
  if (S.boardReady) return;
  S.boardReady = true;
  const vp = $('board-viewport'), tip = $('board-tip');
  let drag = null;
  vp.addEventListener('contextmenu', e => { if (document.body.classList.contains('immersive')) e.preventDefault(); });
  vp.addEventListener('wheel', e => {
    if (!document.body.classList.contains('immersive')) return;
    if (!vp.querySelector('svg.board-svg')) return;
    e.preventDefault();
    mapZoom(e.deltaY < 0 ? 0.12 : -0.12);
  }, { passive:false });
  vp.addEventListener('pointerdown', e => {
    if (!document.body.classList.contains('immersive')) return;
    // 落在任何可点元素上时不要抢指针：一旦 setPointerCapture，click 会被重定向到 vp，按钮全部失效
    const onTarget = e.target.closest('button, a, input, select, textarea, [data-catan], [data-ttr-route], [data-dd-card], [data-df-card], [data-df-gal], [data-df-build], [data-df-respond], [data-tip]');
    if (e.button === 0 && onTarget) return;
    drag = { x:e.clientX, y:e.clientY, tx:S.mapCam.tx, ty:S.mapCam.ty };
    vp.classList.add('dragging');
    try { vp.setPointerCapture(e.pointerId); } catch (_) {}
  });
  vp.addEventListener('pointermove', e => {
    if (drag) {
      S.mapCam.tx = drag.tx + e.clientX - drag.x;
      S.mapCam.ty = drag.ty + e.clientY - drag.y;
      applyMapTransform();
    }
    const t = e.target.closest('[data-tip]');
    if (t && t.dataset.tip) {
      tip.textContent = t.dataset.tip;
      tip.classList.remove('hidden');
      const r = vp.getBoundingClientRect();
      tip.style.left = Math.min(r.width - 265, Math.max(8, e.clientX - r.left + 14)) + 'px';
      tip.style.top = Math.min(r.height - 70, Math.max(8, e.clientY - r.top - 12)) + 'px';
    } else tip.classList.add('hidden');
  });
  const endDrag = () => { drag = null; vp.classList.remove('dragging'); };
  vp.addEventListener('pointerup', endDrag);
  vp.addEventListener('pointercancel', endDrag);
  vp.addEventListener('pointerleave', () => { tip.classList.add('hidden'); endDrag(); });
  vp.addEventListener('dblclick', () => { if (document.body.classList.contains('immersive')) mapReset(); });
  $('map-zoom-in').onclick = () => mapZoom(0.15);
  $('map-zoom-out').onclick = () => mapZoom(-0.15);
  $('map-reset').onclick = mapReset;
}

// ---------- 登录状态 ----------
function showAuth() {
  $('auth-screen').classList.remove('hidden');
  $('app-screen').classList.add('hidden');
  stopVoice();
  if (S.sse) { S.sse.close(); S.sse = null; }
}
function showApp() {
  $('auth-screen').classList.add('hidden');
  $('app-screen').classList.remove('hidden');
  $('user-chip').textContent = S.user.username + (S.user.role === 'admin' ? ' [管理员]' : '');
  $('coin-count').textContent = S.user.coins;
  $('btn-admin').classList.toggle('hidden', S.user.role !== 'admin');
  applySkin();
  connectSse();
  showPicker();
}
function updateUser(u) {
  S.user = u;
  $('coin-count').textContent = u.coins;
  if (window.FX) FX.bumpCoin();
  applySkin();
}
function syncMe() { return api('GET', '/api/auth/me').then(d => { if (d && d.user) updateUser(d.user); }).catch(() => {}); }
function closeShanheFrame() {
  const f = $('shanhe-frame');
  if (f && f.getAttribute('src')) f.removeAttribute('src'); // 离开时停止原版页面运行
  if (S.embedLoadTimer) { clearTimeout(S.embedLoadTimer); S.embedLoadTimer = null; }
  $('embed-loading').classList.add('hidden');
  S.embedRoom = null;
  closeSidePanel();
}
function showPicker() {
  $('view-picker').classList.remove('hidden');
  $('view-lobby').classList.add('hidden');
  $('view-chat').classList.add('hidden');
  $('view-shanhe').classList.add('hidden');
  closeShanheFrame();
  applyLayoutMode();
  S.chatPage = 'picker';
  renderPicker();
}
function showLobby() {
  $('view-picker').classList.add('hidden');
  $('view-lobby').classList.remove('hidden');
  $('view-chat').classList.add('hidden');
  $('view-shanhe').classList.add('hidden');
  closeShanheFrame();
  applyLayoutMode();
  S.chatPage = 'lobby';
  renderLobbyGames();
  renderRooms();
  renderChat();
}
function showChat() {
  $('view-picker').classList.add('hidden');
  $('view-lobby').classList.add('hidden');
  $('view-chat').classList.remove('hidden');
  $('view-shanhe').classList.add('hidden');
  closeShanheFrame();
  S.chatPage = 'chat';
  refreshConversations();
  renderChatPage();
}
function openExternalTab(url) {
  const u = String(url || '');
  if (!u) return;
  const browser = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Browser;
  if (window.Capacitor && window.Capacitor.getPlatform && window.Capacitor.getPlatform() === 'android' && browser) {
    browser.open({ url: u }).catch(() => { location.href = u; });
  } else {
    window.open(u, '_blank', 'noopener');
  }
}
function openShanhe(url, game) {
  const g = game || S.games.find(x => x.external === url) || S.games.find(x => x.id === 'shanhe') || S.games.find(x => x.id === 'hullqin');
  if (!g) return;
  S.externalGame = g;
  S.embedRoom = null;
  if (g.externalMode === 'newtab') {
    openExternalTab(g.external);
    toast('已在新窗口打开');
    return;
  }
  if (S.sidePanel) closeSidePanel();
  $('side-rail').dataset.game = '';
  $('view-picker').classList.add('hidden');
  $('view-lobby').classList.add('hidden');
  $('view-chat').classList.add('hidden');
  $('view-shanhe').classList.remove('hidden');
  applyLayoutMode();
  const st = S.settings || {};
  $('external-title').textContent = (g.icon ? g.icon + ' ' : '') + g.name;
  $('external-note').textContent = `${g.netLabel || '中文联机'} · 开房 -${st.roomCost || 0} · 胜利 +${st.gameReward || 0} · 参与 +${st.participateReward || 0} · 中途退出 -${st.leavePenalty || 0}`;
  $('btn-shanhe-netcheck').classList.toggle('hidden', g.id !== 'shanhe');
  const frame = $('shanhe-frame');
  frame.title = g.name;
  $('embed-loading').classList.remove('hidden');
  if (S.embedLoadTimer) clearTimeout(S.embedLoadTimer);
  S.embedLoadTimer = setTimeout(() => {
    if (S.externalGame === g) $('embed-loading').classList.remove('hidden');
  }, 10000);
  frame.src = url || g.external;
  S.chatPage = 'shanhe';
  // 平台侧开房：扣开房费并记流水，结算/退出走平台经济系统
  api('POST', '/api/embed/rooms', { gameId: g.id }).then(r => {
    if (S.externalGame !== g) return;
    S.embedRoom = r;
    syncMe();
    if (!$('side-popover').classList.contains('hidden')) renderEmbedPanel();
  }).catch(e => toast(e.message));
}

// 外嵌中文桌游的经济面板：开房费/胜负结算/中途罚金全部走平台规则
function renderEmbedPanel() {
  const r = S.embedRoom;
  const body = $('pop-body');
  if (!body || !r) {
    body.innerHTML = '<p class="muted">正在创建平台房间…</p>';
    return;
  }
  $('pop-title').textContent = '💰 小白币结算';
  const st = S.settings || {};
  const inRoom = r.players.includes(S.user && S.user.username);
  const opts = r.players.map(p => `<option value="${esc(p)}">${esc(p)}</option>`).join('');
  body.innerHTML = `
    <div class="stage-hint">房间号 <b>${esc(r.id)}</b> · ${esc(r.gameName)}<br>
    开房 -${r.paidRoomCost || 0} · 胜利 +${st.gameReward || 0} · 参与 +${st.participateReward || 0} · 中途退出 -${st.leavePenalty || 0}<br>
    第三方站点不提供结果接口，胜负由在场玩家投票确认（过半生效）。</div>
    <div class="section-title">本局玩家</div>
    <p class="muted">${r.players.map(p => esc(p)).join('、') || '（无人）'}</p>
    ${r.settled ? `<p class="muted">已结算：${r.winner === 'draw' ? '平局' : esc(r.winner || '')}</p>` : ''}
    ${!r.settled && inRoom ? `<div class="section-title">结算本局</div>
      <select id="embed-winner"><option value="draw">平局（仅发参与奖）</option>${opts}</select>
      <div class="row" style="margin-top:8px"><button class="btn primary" id="embed-settle">确认并领取奖励</button></div>` : ''}
    ${!r.settled && inRoom ? `<div class="section-title">中途退出</div>
      <button class="btn" id="embed-leave">🚪 退出本局（-${st.leavePenalty || 0} 小白币）</button>` : ''}`;
  const sb = $('embed-settle');
  if (sb) sb.onclick = async () => {
    try {
      const res = await api('POST', `/api/embed/rooms/${r.id}/settle`, { winner: $('embed-winner').value });
      S.embedRoom = res; syncMe(); renderEmbedPanel();
      toast(res.settled ? '结算完成，小白币已发放' : `已记录你的结算投票（还需 ${res.need || 2} 人确认）`);
    } catch (e) { toast(e.message); }
  };
  const lb = $('embed-leave');
  if (lb) lb.onclick = () => leaveEmbedRoom();
}
function leaveEmbedRoom() {
  const r = S.embedRoom;
  if (!r || r.settled) return;
  const fee = Number(S.settings.leavePenalty) || 0;
  if (!confirm(fee > 0 ? `中途退出将扣除 ${fee} 小白币，确定吗？` : '确定退出本局吗？')) return;
  api('POST', `/api/embed/rooms/${r.id}/leave`).then(res => {
    S.embedRoom = res; syncMe(); closeSidePanel();
    toast(fee > 0 ? `已退出，扣除 ${fee} 小白币` : '已退出本局');
  }).catch(e => toast(e.message));
}

// ---------- 山河沙盘跨网直连自检（只探测本机 NAT，不改动内嵌网页） ----------
function runNetCheck() {
  S.netCheck = { state:'running', text:'正在探测本机网络（约 4 秒）…' };
  openModal('net_check', '山河沙盘 · 跨网联机自检');
  const RTC = window.RTCPeerConnection || window.webkitRTCPeerConnection;
  if (!RTC) {
    S.netCheck = { state:'err', text:'当前浏览器不支持 WebRTC，山河沙盘联机不可用。' };
    renderModal(); return;
  }
  let pc = null, done = false;
  const types = new Set();
  const finish = (state, text) => {
    if (done) return; done = true;
    try { if (pc) pc.close(); } catch (e) {}
    S.netCheck = { state, text, detail: [...types].join(' / ') || '无 ICE 候选' };
    renderModal();
  };
  try {
    pc = new RTC({ iceServers: [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.miwifi.com:3478'] }] });
    pc.onicecandidate = e => {
      const c = e && e.candidate && (e.candidate.candidate || '');
      if (!c) return;
      if (c.includes(' typ relay')) types.add('relay(TURN)');
      else if (c.includes(' typ srflx') || c.includes(' typ prflx')) types.add('srflx(公网映射)');
      else if (c.includes(' typ host')) types.add('host(本机)');
    };
    pc.createDataChannel('techmeow-probe');
    pc.createOffer().then(o => pc.setLocalDescription(o)).catch(() => finish('err', '探测发起失败，请稍后重试。'));
    setTimeout(() => {
      if (types.has('relay(TURN)')) finish('warn', '你的网络需要使用 TURN 中继，而山河沙盘官方只配了 STUN，跨网直连容易失败。建议两台设备连同一 Wi-Fi，或用一台开手机热点。');
      else if (types.has('srflx(公网映射)')) finish('ok', '检测到公网映射（srflx）：普通家庭宽带 / 4G 之间大概率可跨网直连；若对端是校园网、公司网或运营商大内网，仍可能连不上，可改用热点或本平台服务器中转游戏。');
      else if (types.has('host(本机)')) finish('warn', '只检测到本机地址（host）：你的网络很可能处于严格 NAT / 大内网，跨网直连概率低。建议两台设备同 Wi-Fi 或手机热点；要稳定跨网多人，直接玩服务器中转的《中文桌游合集》《同桌 · 中文桌游》或本平台内置桌游。');
      else finish('warn', '没有拿到可用 ICE 候选：当前网络可能封锁了 UDP 3478。可换 Wi-Fi / 流量重试，或使用服务器中转游戏。');
    }, 4200);
  } catch (e) { finish('err', '探测启动失败：' + (e.message || '未知错误')); }
}

// ---------- SSE ----------
function connectSse() {
  if (S.sse) S.sse.close();
  const sse = new EventSource('/api/events?token=' + encodeURIComponent(S.token));
  S.sse = sse;
  sse.addEventListener('hello', e => {
    const d = JSON.parse(e.data);
    S.games = d.games || []; S.products = d.products || []; S.settings = d.settings || {};
    S.rooms = d.rooms || [];
    S.chats.LOBBY = d.lobbyChat || [];
    S.conversations = d.conversations || [];
    S.selectedGame = S.selectedGame || (S.games.find(g => g.status === 'ready') || {}).id;
    renderPicker(); renderLobbyGames(); renderRooms(); renderChat(); renderConversations(); renderChatPage(); applySkin();
  });
  sse.addEventListener('catalog', e => {
    const d = JSON.parse(e.data);
    S.games = d.games || S.games; S.products = d.products || S.products; S.settings = d.settings || S.settings;
    renderPicker(); renderLobbyGames(); applySkin();
    if (S.modal === 'shop' || S.modal === 'admin') renderModal();
  });
  sse.addEventListener('rooms', e => { S.rooms = JSON.parse(e.data); renderRooms(); refreshConversations(); });
  sse.addEventListener('wallet', e => {
    const d = JSON.parse(e.data);
    if (S.user && d.username === S.user.username) syncMe();
  });
  sse.addEventListener('chat', e => {
    const d = JSON.parse(e.data);
    const key = normTargetKey(d.target || (d.roomId === 'LOBBY' ? 'LOBBY' : d.roomId ? 'ROOM:' + d.roomId : 'LOBBY'));
    if (d.history) S.chats[key] = d.history;
    else if (d.msg) {
      if (!S.chats[key]) S.chats[key] = [];
      const arr = S.chats[key];
      const idx = d.msg.id ? arr.findIndex(m => m.id === d.msg.id) : -1;
      if (idx >= 0) arr[idx] = d.msg; else arr.push(d.msg);
      if (arr.length > 150) arr.splice(0, arr.length - 150);
      if (S.view && key === 'ROOM:' + S.view.id) {
        S.view.chat = arr.slice(-100);
        renderStage(S.view);
      }
      if (d.msg.type === 'redpacket') syncMe();
    }
    renderChat(); renderChatPage();
  });
  sse.addEventListener('room', e => {
    const d = JSON.parse(e.data);
    if (d.roomId === S.currentRoom) {
      S.view = d.view;
      S.chats[d.roomId] = d.view.chat || [];
      renderStage(d.view); renderChat();
      if (d.view.status === 'finished') syncMe();
    }
  });
  sse.addEventListener('voice', e => {
    if (!S.voiceOn || S.voiceMuted) return;
    const d = JSON.parse(e.data);
    if (d.roomId === S.currentRoom) playVoicePcm(d.pcm);
  });
  sse.onerror = () => { /* EventSource 自动重连 */ };
}

// ---------- 选游页 ----------
function externalGuide(game) {
  const g = game || S.externalGame || S.games.find(x => x.id === 'shanhe') || {};
  const key = g.guide || 'shanhe_guide';
  openModal(key, (g.name || '山河沙盘') + ' · 玩法说明');
}
function renderPicker() {
  const wrap = $('game-cards');
  wrap.innerHTML = S.games.map((g, i) => {
    const ext = !!g.external;
    return `<div class="game-card ${g.status === 'ready' ? 'ready' : ''}" data-game="${esc(g.id)}" style="animation-delay:${i*70}ms">
      <div class="game-icon">${g.icon || '🎲'}</div>
      <h3>${esc(g.name)}</h3>
      <p>${esc(g.desc || '')}</p>
      <div class="card-meta">
        <span>${ext ? esc(g.netLabel || '中文 · 免注册 · 服务器中转跨网') : `${g.minPlayers}-${g.maxPlayers} 人 · 开房 -${S.settings.roomCost || 0} 🪙`}</span>
        <span class="badge ${g.status === 'ready' ? 'ready' : 'coming'}">${ext ? (g.externalMode === 'newtab' ? '独立窗口' : '进入即玩') : g.status === 'ready' ? '可进入' : '待接入'}</span>
      </div>
      ${g.status === 'ready' ? `<div class="card-actions">
        ${ext ? `<button class="btn primary" data-external="${esc(g.id)}">${g.externalMode === 'newtab' ? '新窗口打开 ↗' : '进入' + esc(g.name)}</button>
                <button class="btn ghost" data-external-guide="${esc(g.id)}">📖 玩法说明</button>`
             : `<button class="btn primary" data-play="${esc(g.id)}">开始对局</button>
                <button class="btn ghost" data-tutorial="${esc(g.id)}">📖 教程模式</button>`}
      </div>` : ''}
    </div>`;
  }).join('');
  wrap.querySelectorAll('[data-play]').forEach(el => {
    el.onclick = e => { e.stopPropagation(); S.selectedGame = el.dataset.play; S.tutorial = false; openRoomByGame(S.selectedGame); };
  });
  wrap.querySelectorAll('[data-tutorial]').forEach(el => {
    el.onclick = e => { e.stopPropagation(); S.selectedGame = el.dataset.tutorial; S.tutorial = true; openTutorialGame(S.selectedGame); };
  });
  wrap.querySelectorAll('[data-external]').forEach(el => {
    el.onclick = e => {
      e.stopPropagation();
      const g = S.games.find(x => x.id === el.dataset.external);
      if (g) openShanhe(g.external, g);
    };
  });
  wrap.querySelectorAll('[data-external-guide]').forEach(el => {
    el.onclick = e => {
      e.stopPropagation();
      const g = S.games.find(x => x.id === el.dataset.externalGuide);
      externalGuide(g);
    };
  });
  wrap.querySelectorAll('.game-card.ready').forEach(el => {
    el.onclick = () => {
      const g = S.games.find(x => x.id === el.dataset.game);
      if (g && g.external) return openShanhe(g.external, g);
      S.selectedGame = el.dataset.game; S.tutorial = false; openRoomByGame(S.selectedGame);
    };
  });
}
function renderLobbyGames() {
  $('lobby-games').innerHTML = S.games.map(g => `
    <div class="list-item ${S.selectedGame === g.id ? 'active' : ''}" data-game="${esc(g.id)}">
      <b>${g.icon || ''} ${esc(g.name)}</b>
      <span class="muted"> · ${g.external ? esc(g.netLabel || '原版内嵌 · 进入即玩') : g.status === 'ready' ? '可建房' : '待接入'}${g.external ? '' : `（${g.minPlayers}-${g.maxPlayers}人）`}</span>
    </div>`).join('');
  $('lobby-games').querySelectorAll('.list-item').forEach(el => {
    el.onclick = () => {
      const g = S.games.find(x => x.id === el.dataset.game && x.status === 'ready');
      if (!g) return;
      if (g.external) return openShanhe(g.external, g);
      S.selectedGame = g.id;
      renderLobbyGames();
    };
  });
}
function renderRooms() {
  const sel = $('room-list');
  if (!S.rooms.length) { sel.innerHTML = '<div class="muted" style="padding:8px">暂无房间，创建一个吧</div>'; return; }
  sel.innerHTML = S.rooms.map(r => `
    <div class="list-item ${S.currentRoom === r.id ? 'active' : ''}" data-room="${esc(r.id)}">
      <b>${esc(r.name)}</b> · ${esc(r.gameName)}${r.tutorial ? ' <em>教程</em>' : ''}<br>
      <span class="muted">${r.playerCount}/${r.maxPlayers} 人 · ${r.status === 'waiting' ? '等待中' : r.status === 'playing' ? '进行中' : '已结束'} · 房主 ${esc(r.host)}</span>
      ${(S.user && (r.host === S.user.username || S.user.role === 'admin')) ? `<button class="mini-btn room-del" data-del="${esc(r.id)}" title="删除房间">🗑</button>` : ''}
    </div>`).join('');
  sel.querySelectorAll('.room-del').forEach(el => {
    el.onclick = async e => {
      e.stopPropagation();
      try {
        await api('POST', '/api/rooms/' + el.dataset.del + '/delete');
        if (S.currentRoom === el.dataset.del) resetRoomView();
        toast('房间已删除');
      } catch (err) { toast(err.message); }
    };
  });
  sel.querySelectorAll('.list-item').forEach(el => {
    el.onclick = () => enterRoom(el.dataset.room);
  });
}

// ---------- 房间与对局 ----------
function resetRoomView() {
  S.currentRoom = null; S.view = null; S.selectedCards = []; S.catanBuild = ''; S.avTeam = []; S.dfCard = '';
  $('tutorial-panel').classList.add('hidden');
  if (window.GameUI) GameUI.render($('visual-stage'), null);
  $('stage-title').textContent = '未进入房间';
  $('stage-status').textContent = '大厅';
  $('stage-body').textContent = '选一款桌游创建或加入房间，开始联机对局。';
  $('stage-actions').innerHTML = '';
  $('btn-start-game').disabled = true;
  $('btn-add-bot').disabled = true;
  $('btn-leave-room').disabled = true;
  $('btn-delete-room').classList.add('hidden');
  $('view-lobby').classList.remove('in-game');
  if (S.sidePanel) closeSidePanel();
  $('side-rail').dataset.game = '';
  $('chat-dock').classList.remove('collapsed');
  $('btn-chat-toggle').textContent = '−';
  const mid = $('view-lobby').querySelector('.col-mid');
  if (mid) delete mid.dataset.game;
  if (S.timerId) { clearInterval(S.timerId); S.timerId = null; }
  $('turn-timer').classList.add('hidden');
  stopVoice();
  renderRooms();
}
async function openRoomByGame(gameId) {
  try {
    const v = await api('POST', '/api/rooms', { gameId });
    onEnteredRoom(v);
    toast('房间已创建，可邀请好友或添加服务端 AI');
  } catch (e) { toast(e.message); }
}
async function openTutorialGame(gameId) {
  try {
    const v0 = await api('POST', '/api/rooms', { gameId, tutorial: true, name: '教程 · ' + (S.games.find(g => g.id === gameId) || {}).name });
    const v = await api('POST', '/api/rooms/' + v0.id + '/tutorial');
    onEnteredRoom(v);
    toast('教程模式已开启：已自动补齐 AI，跟着右侧引导操作');
  } catch (e) { toast(e.message); }
}
async function enterRoom(roomId) {
  try {
    const v = await api('POST', '/api/rooms/' + roomId + '/join', {});
    onEnteredRoom(v);
  } catch (e) { toast(e.message); }
}
function onEnteredRoom(v) {
  S.currentRoom = v.id;
  S.view = v;
  S.selectedCards = []; S.catanBuild = ''; S.avTeam = []; S.hintIdx = 0; S.dfCard = '';
  S.tutorial = !!v.tutorial;
  S.chats['ROOM:' + v.id] = v.chat || [];
  updateChatTargets();
  showLobby();
  // 对局态聊天默认收成右下小条，点侧边 💬 展开浮窗，不挤占地图
  $('chat-dock').classList.add('collapsed');
  $('btn-chat-toggle').textContent = '＋';
  renderStage(v);
  // 进入对局后默认展开行动 / 建造面板，按钮不用再四处找
  if (!S.sidePanel) openSidePanel('act');
  renderRooms();
  startVoice(); // 自动开启实时语音，无需用户设置
}
function updateChatTargets() {
  const sel = $('chat-target');
  const opts = [{ id: 'LOBBY', label: '大厅公共频道' }];
  if (S.currentRoom) opts.push({ id: 'ROOM:' + S.currentRoom, label: '房间 ' + S.currentRoom });
  if (!opts.some(o => o.id === S.chatTarget)) S.chatTarget = S.currentRoom ? 'ROOM:' + S.currentRoom : 'LOBBY';
  sel.innerHTML = opts.map(o => `<option value="${esc(o.id)}">${esc(o.label)}</option>`).join('');
  sel.value = S.chatTarget;
}
async function sendAction(v, action) {
  try {
    const view = await api('POST', `/api/rooms/${v.id}/action`, action);
    S.view = view;
    renderStage(view);
  } catch (e) { toast(e.message); }
}
function addActBtn(acts, label, onclick, primary, hint) {
  const btn = document.createElement('button');
  btn.className = 'btn' + (primary ? ' primary' : ' ghost') + (hint ? ' tut-hint' : '');
  btn.textContent = label;
  btn.onclick = onclick;
  acts.appendChild(btn);
  return btn;
}
// ---------- 侧边小 UI：点击弹出物资 / 行动 / 交易 / 卡牌 / 日志 / 设置 ----------
const CATAN_RES = ['wood','brick','wool','grain','ore'];
const CATAN_ICON = { wood:'🪵', brick:'🧱', wool:'🐑', grain:'🌾', ore:'⛏️' };
const CATAN_CN = { wood:'木头', brick:'砖块', wool:'羊毛', grain:'麦子', ore:'矿石' };
const PANEL_TITLES = { res:'🎒 物资与状态', act:'🏗️ 行动与建造', trade:'🤝 交易', dev:'🃏 卡牌与装备',
  log:'📜 对局日志', layout:'⚙️ 布局与操作', chat:'💬 聊天浮窗', embed:'💰 小白币结算' };

function resetTradeDraft() { S.tradeDraft = { give:{}, want:{}, to:'ALL' }; }
function closeSidePanel() {
  S.sidePanel = '';
  $('side-popover').classList.add('hidden');
  document.querySelectorAll('#side-rail .rail-btn').forEach(b => b.classList.remove('active'));
  if (S.actHome && $('stage-actions').parentNode !== S.actHome) S.actHome.appendChild($('stage-actions'));
}
function openSidePanel(name) {
  if (name === 'chat') {
    $('chat-dock').classList.toggle('collapsed');
    document.querySelectorAll('#side-rail .rail-btn').forEach(b => b.classList.toggle('active', b.dataset.panel === name && !$('chat-dock').classList.contains('collapsed')));
    return;
  }
  if (S.sidePanel === name && !$('side-popover').classList.contains('hidden')) { closeSidePanel(); return; }
  S.sidePanel = name;
  document.querySelectorAll('#side-rail .rail-btn').forEach(b => b.classList.toggle('active', b.dataset.panel === name));
  $('side-popover').classList.remove('hidden');
  renderPopover();
}
function bagStepHtml(kind, bag) {
  return `<div class="trade-bag">${CATAN_RES.map(k =>
    `<div class="res-step"><span>${CATAN_ICON[k]}</span>
      <button data-bag="${kind}" data-k="${k}" data-d="-1">−</button><b>${bag[k] || 0}</b>
      <button data-bag="${kind}" data-k="${k}" data-d="1">＋</button></div>`).join('')}</div>`;
}
function renderTradePanel(body, v) {
  const vis = v.visual || {}, tr = vis.trade, myRes = vis.myRes || {};
  const rates = vis.bankRates || {};
  let html = '';
  if (tr) {
    const bag = b => CATAN_RES.filter(k => (b[k] || 0) > 0).map(k => `${CATAN_ICON[k]}${b[k]}${CATAN_CN[k]}`).join('+');
    html += `<div class="card" style="margin-bottom:10px;border-color:var(--accent)">
      <b>待处理交易</b><p style="margin:5px 0">${esc(tr.from)} 给出 <b>${bag(tr.give)}</b><br>换取 <b>${bag(tr.want)}</b></p>
      ${tr.from === S.user.username ? `<button class="btn" id="tr-cancel">↩️ 撤回提议</button>`
        : (tr.to === 'ALL' || tr.to === S.user.username) && !(tr.declined || []).includes(S.user.username)
          ? `<div class="row"><button class="btn primary" id="tr-accept">✅ 接受</button><button class="btn" id="tr-reject">❌ 拒绝</button></div>` : ''}
    </div>`;
  }
  if (vis.canTrade && !tr) {
    html += `<div class="section-title">玩家间交易（对方接受才成交）</div>
      <div class="row"><span>交易对象</span><select id="tr-to"><option value="ALL">全体玩家</option>
        ${v.players.filter(p => p.username !== S.user.username).map(p => `<option value="${esc(p.username)}" ${S.tradeDraft.to === p.username ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
      </select></div>
      <p style="margin:6px 0 2px">我给出：</p>${bagStepHtml('give', S.tradeDraft.give)}
      <p style="margin:6px 0 2px">我想要：</p>${bagStepHtml('want', S.tradeDraft.want)}
      <button class="btn primary" id="tr-propose">🤝 发起交易提议</button>
      <div class="section-title">银行 / 港口兑换（自己回合）</div>
      <p class="muted" style="font-size:11px">${CATAN_RES.map(k => `${CATAN_CN[k]} ${Math.min(rates.generic || 4, rates[k] || 4)}:1`).join(' · ')}</p>
      <div class="row"><select id="bank-give">${CATAN_RES.map(k => `<option value="${k}">${CATAN_ICON[k]} 给出${CATAN_CN[k]} ×${Math.min(rates.generic || 4, rates[k] || 4)}</option>`).join('')}</select>
      <select id="bank-want">${CATAN_RES.map(k => `<option value="${k}">${CATAN_ICON[k]} 换${CATAN_CN[k]} ×1</option>`).join('')}</select></div>
      <button class="btn" id="bank-go">🔄 银行 / 港口兑换</button>`;
  } else if (!vis.canTrade && !tr) html += '<p class="muted">轮到你且进入「建造 / 交易」阶段后可发起交易。</p>';
  body.innerHTML = html;
  body.querySelectorAll('[data-bag]').forEach(b => b.onclick = () => {
    const d = Number(b.dataset.d), k = b.dataset.k, kind = b.dataset.bag;
    const bag = S.tradeDraft[kind];
    bag[k] = Math.max(0, Math.min(kind === 'give' ? (myRes[k] || 0) : 9, (bag[k] || 0) + d));
    renderPopover();
  });
  const to = $('tr-to'); if (to) to.onchange = () => { S.tradeDraft.to = to.value; };
  const propose = $('tr-propose');
  if (propose) propose.onclick = () => {
    const g = Object.fromEntries(CATAN_RES.map(k => [k, S.tradeDraft.give[k] || 0]));
    const w = Object.fromEntries(CATAN_RES.map(k => [k, S.tradeDraft.want[k] || 0]));
    if (!Object.values(g).some(x => x > 0) || !Object.values(w).some(x => x > 0)) { toast('请分别设置给出与想要的资源'); return; }
    sendAction(v, { type:'propose_trade', to:S.tradeDraft.to, give:g, want:w });
    resetTradeDraft();
  };
  const bank = $('bank-go');
  if (bank) bank.onclick = () => {
    const give = $('bank-give').value, want = $('bank-want').value;
    if (give === want) { toast('请选择不同的目标资源'); return; }
    sendAction(v, { type:'bank_trade', give, want });
  };
  const bind = (id, type) => { const b = $(id); if (b) b.onclick = () => sendAction(v, { type }); };
  bind('tr-accept','accept_trade'); bind('tr-reject','reject_trade'); bind('tr-cancel','cancel_trade');
}
function renderDevPanel(body, v) {
  const vis = v.visual || {}, p = (v.players || []).find(x => x.username === S.user.username);
  const dev = vis.myDev || [];
  let html = `<p class="muted" style="font-size:11px">发展卡余 ${vis.devDeckLeft == null ? '-' : vis.devDeckLeft} 张 · 每回合限打 1 张，刚买的要等下回合。</p>`;
  if (p && p.vpCards) html += `<p>隐藏积分卡：<b>${p.vpCards}</b> 分（结算时亮明）</p>`;
  if (!dev.length) html += '<p class="muted">暂无手牌，在行动面板抽发展卡。</p>';
  dev.forEach((c, i) => {
    if (c === 'knight') html += `<div class="row card"><span>⚔️ 骑士卡 · 移强盗并计最大军队</span><button class="btn primary dev-play" data-i="${i}" data-card="knight">打出</button></div>`;
    else if (c === 'road') html += `<div class="row card"><span>🛣️ 修路卡 · 免费铺 2 条路</span><button class="btn primary dev-play" data-i="${i}" data-card="road">打出</button></div>`;
    else if (c === 'plenty') html += `<div class="card"><b>🎁 丰收卡 · 任选 2 份资源</b>
      <div class="row"><select class="plenty-a">${CATAN_RES.map(k => `<option value="${k}">${CATAN_ICON[k]}${CATAN_CN[k]}</option>`).join('')}</select>
      <select class="plenty-b">${CATAN_RES.map(k => `<option value="${k}">${CATAN_ICON[k]}${CATAN_CN[k]}</option>`).join('')}</select>
      <button class="btn primary dev-play" data-i="${i}" data-card="plenty">打出</button></div></div>`;
    else if (c === 'monopoly') html += `<div class="card"><b>👑 垄断卡 · 收走所有人指定资源</b>
      <div class="row"><select class="mono-res">${CATAN_RES.map(k => `<option value="${k}">${CATAN_ICON[k]}${CATAN_CN[k]}</option>`).join('')}</select>
      <button class="btn primary dev-play" data-i="${i}" data-card="monopoly">打出</button></div></div>`;
  });
  body.innerHTML = html;
  body.querySelectorAll('.dev-play').forEach(b => b.onclick = () => {
    const card = b.dataset.card, box = b.closest('.card');
    const action = { type:'play_dev', card };
    if (card === 'plenty') action.picks = [box.querySelector('.plenty-a').value, box.querySelector('.plenty-b').value];
    if (card === 'monopoly') action.give = box.querySelector('.mono-res').value;
    sendAction(v, action);
  });
}
function themePreview(box) {
  const get = k => { const i = box.querySelector(`.th-t[data-k="${k}"]`); return i ? i.value.trim() : ''; };
  const pv = box.querySelector('.skin-preview');
  if (!pv) return;
  if (get('bg')) pv.style.background = get('bg');
  if (get('text')) pv.style.color = get('text');
  if (get('accent')) pv.style.borderColor = get('accent');
  const btn = pv.querySelector('.btn'); if (btn && get('primary')) btn.style.background = get('primary');
  const bubble = pv.querySelector('.skin-preview-bubble'); if (bubble && get('bubble')) bubble.style.background = get('bubble');
}
function readTheme(box) {
  const out = {};
  box.querySelectorAll('.th-t').forEach(i => { if (i.value.trim()) out[i.dataset.k] = i.value.trim(); });
  return out;
}
function renderPopover() {
  const v = S.view, name = S.sidePanel, body = $('pop-body');
  if (!name || !body) return;
  if (name === 'embed') { renderEmbedPanel(); return; }
  if (!v) return;
  $('pop-title').textContent = PANEL_TITLES[name] || '面板';
  if (S.actHome && $('stage-actions') && $('stage-actions').parentNode !== S.actHome && name !== 'act') S.actHome.appendChild($('stage-actions'));
  if (name === 'act') {
    // 注意：先拿引用再清空，否则 innerHTML 会把 #stage-actions 一起销毁，getElementById 只能拿到 null
    const actsEl = $('stage-actions') || ensureActsEl();
    body.innerHTML = '';
    if (!actsEl) return;
    body.appendChild(actsEl);
    const hint = $('stage-body').textContent.trim();
    if (hint) { const p = document.createElement('div'); p.className = 'stage-hint'; p.textContent = hint; body.insertBefore(p, actsEl); }
  } else if (name === 'res') {
    const vis = v.visual || {};
    const res = vis.myRes || {};
    const rates = vis.bankRates || {};
    body.innerHTML = `<div class="stage-hint">${esc($('stage-body').textContent)}</div>
      <div class="section-title">我的物资仓</div>
      <div class="res-row">${CATAN_RES.map(k => `<div class="res-chip r-${k}"><b>${CATAN_ICON[k]}${CATAN_CN[k]}</b><span>${res[k] || 0}</span></div>`).join('')}</div>
      <div class="section-title">港口汇率</div><p class="muted">${CATAN_RES.map(k => `${CATAN_CN[k]} ${Math.min(rates.generic || 4, rates[k] || 4)}:1`).join(' · ')}</p>`;
  } else if (name === 'trade') renderTradePanel(body, v);
  else if (name === 'dev') renderDevPanel(body, v);
  else if (name === 'log') body.innerHTML = (v.log || []).slice(-35).reverse().map(x =>
    `<div class="muted" style="font-size:11px;border-bottom:1px solid var(--border);padding:4px 0">${esc(typeof x === 'string' ? x : (x.text || ''))}</div>`).join('') || '<p class="muted">暂无日志</p>';
  else if (name === 'layout') {
    body.innerHTML = `<div class="section-title">顶栏显示方式</div>
      <p class="muted" style="font-size:11px">对局和内嵌网页时顶栏占空间，可选择靠近顶部自动弹出或点按钮弹出。</p>
      <select id="lay-topbar"><option value="hover">靠近顶部自动弹出（推荐）</option>
        <option value="button">点左上角「☰ 菜单」弹出</option><option value="always">一直显示</option></select>
      <div class="section-title">地图操作</div>
      <p class="muted" style="font-size:11px">左键点高亮目标建造 / 出牌；右键或中键拖动地图，滚轮以光标为中心缩放，双击复位；悬停看地形、港口、产出概率说明。</p>
      <div class="row"><button class="btn" id="lay-reset">⟲ 复位地图视角</button>
        <button class="btn" id="lay-chat">💬 展开/收起聊天浮窗</button></div>
      <p class="muted" style="font-size:11px;margin-top:8px">快捷键：B 行动 · T 交易 · C 聊天 · Esc 关面板</p>`;
    $('lay-topbar').value = S.topbarMode;
    $('lay-topbar').onchange = () => setTopbarMode($('lay-topbar').value);
    $('lay-reset').onclick = mapReset;
    $('lay-chat').onclick = () => $('chat-dock').classList.toggle('collapsed');
  }
}

// 取行动按钮容器；若被误销毁则重建，避免整个 renderStage 因 null 抛错卡死 UI
function ensureActsEl() {
  let el = $('stage-actions');
  if (el) return el;
  let host = (S.actHome && document.body.contains(S.actHome)) ? S.actHome : null;
  if (!host) host = document.querySelector('#view-lobby .col-mid') || $('view-lobby') || document.body;
  el = document.createElement('div');
  el.id = 'stage-actions';
  el.className = 'stage-actions';
  host.appendChild(el);
  return el;
}

function renderStage(v) {
  if (!v) { if (window.GameUI) GameUI.render($('visual-stage'), null); else if (window.renderVisual) renderVisual($('visual-stage'), null); return; }
  const meta = window.GameUI && GameUI.meta(v.gameId);
  if (v.visual && v.visual.game === 'dou_dizhu') {
    const ids = new Set((v.visual.myHand || []).map(c => c.id));
    S.selectedCards = S.selectedCards.filter(id => ids.has(id));
  }
  if (window.GameUI) {
    if (v.visual && v.visual.game === 'dark_forest') {
      const dhand = (v.visual.me && v.visual.me.hand) || [];
      if (S.dfCard && !dhand.some(c => String(c.uid) === String(S.dfCard))) S.dfCard = '';
    }
    GameUI.state = { view:v, selectedCards:S.selectedCards, catanBuild:S.catanBuild, avTeam:S.avTeam, dfCard:S.dfCard };
    GameUI.render($('visual-stage'), v);
  } else if (window.renderVisual) renderVisual($('visual-stage'), v);

  $('view-lobby').classList.toggle('in-game', v.status === 'playing');
  const mid = $('view-lobby').querySelector('.col-mid');
  if (mid) mid.dataset.game = v.gameId || '';
  const rail = $('side-rail'); if (rail) rail.dataset.game = v.gameId || '';
  $('stage-title').textContent = `${v.name} · ${v.gameName} · 房间 ${v.id}${v.tutorial ? ' · 教程' : ''}`;
  $('stage-status').textContent = v.tutorial ? '教程模式' : v.status === 'waiting' ? '等待中' : v.status === 'playing' ? '对局中' : '已结束';
  const lines = (v.uiSpec && v.uiSpec.lines) ? v.uiSpec.lines : [];
  $('stage-body').textContent = (v.uiSpec && v.uiSpec.title ? '【' + v.uiSpec.title + '】\n' : '') + lines.join('\n');

  const acts = ensureActsEl();
  acts.className = 'stage-actions act-' + (meta ? meta.skin : 'base');
  acts.innerHTML = '';
  const matcher = (v.tutorial && window.GameUI) ? GameUI.highlightMatcher(v) : null;
  const btns = (v.uiSpec && v.uiSpec.buttons) || [];

  // 阿瓦隆：自由点选队员提名
  const ts = v.visual && v.visual.teamSelect;
  if (ts && ts.selectable) {
    const wrap = document.createElement('div');
    wrap.className = 'av-team-pick';
    ts.players.forEach(name => {
      const chip = document.createElement('button');
      chip.className = 'av-team-chip' + (S.avTeam.includes(name) ? ' sel' : '');
      chip.textContent = name;
      chip.onclick = () => {
        if (S.avTeam.includes(name)) S.avTeam = S.avTeam.filter(x => x !== name);
        else if (S.avTeam.length < ts.need) S.avTeam.push(name);
        else { toast('队伍人数已满 ' + ts.need + ' 人'); return; }
        renderStage(v);
      };
      wrap.appendChild(chip);
    });
    $('stage-body').appendChild(wrap);
    addActBtn(acts, `📋 确认提名（${S.avTeam.length}/${ts.need}）`, () => {
      if (S.avTeam.length !== ts.need) { toast('请选满 ' + ts.need + ' 人'); return; }
      const team = S.avTeam.slice(); S.avTeam = [];
      sendAction(v, { type:'propose', team });
    }, true, matcher && matcher.test('提名'));
  }

  btns.forEach(b => {
    // 阿瓦隆已有自由提名，隐藏固定方案
    if (ts && ts.selectable && b.action.type === 'propose') return;
    const hint = matcher && matcher.test(b.label);
    const label = b.action.type === 'select' ? b.label + ' ↗' : b.label;
    addActBtn(acts, label, () => {
      if (b.action.type === 'select') { S.catanBuild = b.action.building; renderStage(v); return; }
      sendAction(v, b.action);
    }, true, hint);
  });

  // 斗地主：手牌点选自由出牌 + 提示
  if (v.visual && v.visual.canSelect) {
    const hints = v.visual.legalHints || [];
    $('stage-actions').querySelectorAll('.btn').forEach(b => {
      if (b.textContent.startsWith('single：') || b.textContent.startsWith('pair：')) b.classList.remove('primary');
    });
    addActBtn(acts, `🃏 出牌（已选 ${S.selectedCards.length} 张）`, () => {
      if (!S.selectedCards.length) { toast('请先点击手牌选择要出的牌'); return; }
      const ids = S.selectedCards.slice(); S.selectedCards = [];
      sendAction(v, { type:'play', cards:ids });
    }, true, false);
    addActBtn(acts, '💡 提示', () => {
      if (!hints.length) { toast('没有能压过上一手的牌，请点「不出」'); return; }
      S.selectedCards = hints[S.hintIdx % hints.length].ids.slice();
      S.hintIdx++;
      toast('提示：' + hints[(S.hintIdx - 1) % hints.length].label);
      renderStage(v);
    }, false, matcher && matcher.test('：'));
    if (S.selectedCards.length) addActBtn(acts, '清空', () => { S.selectedCards = []; renderStage(v); }, false, false);
    $('visual-stage').querySelectorAll('[data-dd-card]').forEach(el => {
      el.onclick = () => {
        const id = Number(el.dataset.ddCard);
        if (S.selectedCards.includes(id)) S.selectedCards = S.selectedCards.filter(x => x !== id);
        else S.selectedCards.push(id);
        renderStage(v);
      };
    });
  }

  // 卡坦岛 / 强盗：地图高亮目标点选
  if (v.visual && v.visual.game === 'catan') {
    if (S.catanBuild) addActBtn(acts, '✕ 取消选点', () => { S.catanBuild = ''; renderStage(v); }, false, false);
    $('visual-stage').querySelectorAll('[data-catan]').forEach(el => {
      el.onclick = () => {
        const kind = el.dataset.catan, id = Number(el.dataset.id), phase = v.visual.phase;
        if (phase === 'setup_settle' && kind === 'vertex') return sendAction(v, { type:'setup_settle', vertex:id });
        if (phase === 'setup_road' && kind === 'edge') return sendAction(v, { type:'setup_road', edge:id });
        if ((phase === 'robber_move' || phase === 'knight') && kind === 'tile') return sendAction(v, { type:'robber', tile:id });
        if (phase === 'main' && S.catanBuild) {
          const building = S.catanBuild; S.catanBuild = '';
          return sendAction(v, { type:'build', building, [building === 'road' ? 'edge' : 'vertex']:id });
        }
      };
    });
  }

  // 车票之旅：地图高亮线路直接点选占领
  if (v.visual && v.visual.game === 'ticket_to_ride') {
    $('visual-stage').querySelectorAll('[data-ttr-route]').forEach(el => {
      el.onclick = () => sendAction(v, { type:'claim', routeId:Number(el.dataset.ttrRoute) });
    });
  }

  // 三体·黑暗森林：点手牌选中 → 点高亮星系 / 右侧面板按钮建造、拆除
  if (v.visual && v.visual.game === 'dark_forest') {
    const dv = v.visual, dme = dv.me || {};
    const dhand = dme.hand || [];
    const dsel = S.dfCard ? dhand.find(c => String(c.uid) === String(S.dfCard)) : null;
    const stageEl = $('visual-stage');
    stageEl.querySelectorAll('[data-df-card]').forEach(el => {
      el.onclick = () => {
        if (!dme.canAct || dv.broadcast || dv.escape) { toast('现在不是你的行动阶段'); return; }
        S.dfCard = String(S.dfCard) === String(el.dataset.dfCard) ? '' : String(el.dataset.dfCard);
        renderStage(v);
      };
    });
    stageEl.querySelectorAll('[data-df-respond]').forEach(el => {
      el.onclick = () => sendAction(v, { type:'respond', card:Number(el.dataset.dfRespond) });
    });
    stageEl.querySelectorAll('[data-df-build]').forEach(el => {
      el.onclick = () => {
        if (!dme.canAct) { toast('现在不是你的行动阶段'); return; }
        const b = (dme.build || []).find(x => String(x.uid) === String(el.dataset.dfBuild));
        if (b) sendAction(v, { type:'demolish', card:b.uid });
      };
    });
    stageEl.querySelectorAll('[data-df-gal]').forEach(el => {
      el.onclick = () => {
        if (!dsel) { toast('先在下方手牌里点一张广播牌或打击牌，再点星图上的目标星系'); return; }
        const gx = Number(el.dataset.dfGal);
        if (dsel.type === 'broadcast') {
          if ((dsel.targets || []).indexOf(gx) < 0) { toast('超出这张广播牌的射程：只有高亮的星系能选'); return; }
          return sendAction(v, { type:'broadcast', card:dsel.uid, target:gx });
        }
        if (dsel.type === 'strike') return sendAction(v, { type:'strike', card:dsel.uid, target:gx });
        toast('这张牌不需要选择星系');
      };
    });
    if (dsel && dme.canAct) {
      if (dsel.type === 'build' && !dsel.escape) {
        addActBtn(acts, `🏗 建造《${dsel.name}》（-${dsel.cost} 能量）`, () => {
          S.dfCard = ''; sendAction(v, { type:'build', card:dsel.uid });
        }, true, matcher && matcher.test('建造'));
      }
      if (dsel.escape) {
        addActBtn(acts, `🚀 《${dsel.name}》不能建造：被致命打击命中时会停下来问你要不要启动`, () => {}, false, false);
      }
      if ((dsel.type === 'broadcast' || dsel.type === 'strike') && (dsel.targets || []).length) {
        addActBtn(acts, `🎯 《${dsel.name}》已选中 → 点星图上高亮的星系`, () => {}, true, matcher && matcher.test('打击'));
      }
      addActBtn(acts, '✕ 取消选牌', () => { S.dfCard = ''; renderStage(v); }, false, false);
    }
  }

  // 回合倒计时（服务端权威，超时自动行动）
  if (S.timerId) { clearInterval(S.timerId); S.timerId = null; }
  const timerEl = $('turn-timer');
  if (v.deadline && v.status === 'playing') {
    timerEl.classList.remove('hidden');
    const tick = () => {
      const left = Math.max(0, Math.ceil((v.deadline - Date.now()) / 1000));
      timerEl.textContent = `⏱ ${left}s`;
      timerEl.classList.toggle('urgent', left <= 10);
      if (left <= 0) { clearInterval(S.timerId); S.timerId = null; }
    };
    tick();
    S.timerId = setInterval(tick, 250);
  } else timerEl.classList.add('hidden');

  const isHost = v.host === S.user.username;
  $('btn-start-game').disabled = !(isHost && v.status === 'waiting' && !v.tutorial);
  $('btn-add-bot').disabled = !(isHost && v.status === 'waiting');
  const canLeave = v.players.some(p => p.username === S.user.username);
  $('btn-leave-room').disabled = !canLeave;
  const penalty = (v.status === 'playing' && !v.tutorial) ? (Number(S.settings.leavePenalty) || 0) : 0;
  $('btn-leave-room').textContent = penalty > 0 ? `🚪 中途退出（-${penalty} 小白币 · AI 接管）` : '🚪 离开房间';
  $('btn-delete-room').classList.toggle('hidden', !(isHost || S.user.role === 'admin'));

  // 教程侧栏
  const panel = $('tutorial-panel');
  if ((v.tutorial || S.tutorial) && window.GameUI && GameUI.meta(v.gameId)) {
    panel.innerHTML = GameUI.tutorialHtml(v, S.tutorial);
    panel.classList.remove('hidden');
    $('tut-close').onclick = () => { S.tutorial = false; panel.classList.add('hidden'); };
    $('tut-restart').onclick = async () => {
      try { const view = await api('POST', `/api/rooms/${v.id}/tutorial/restart`); S.view = view; renderStage(view); toast('教程已重开'); }
      catch (e) { toast(e.message); }
    };
    $('tut-exit').onclick = async () => {
      try { await api('POST', `/api/rooms/${v.id}/leave`); } catch (_) {}
      S.tutorial = false; resetRoomView(); showPicker();
    };
  } else panel.classList.add('hidden');
  // 沙盘式沉浸布局：地图满屏、操作收进侧边小 UI
  if (S.actHome === null) S.actHome = $('stage-actions').parentNode;
  applyLayoutMode();
  if (v.status === 'playing') {
    applyMapTransform();
    if (S.sidePanel) renderPopover();
  } else {
    closeSidePanel();
    document.body.classList.remove('top-hover');
  }
}
function renderMsgHtml(m) {
  if (m.type === 'system') return `<div class="sys-msg">${esc(m.text)}</div>`;
  const self = m.username === (S.user && S.user.username);
  let body = '';
  if (m.type === 'image' && m.file) {
    body = `<a href="${esc(m.file.url)}" data-zoom="${esc(m.file.url)}" title="点击放大"><img class="chat-img" src="${esc(m.file.url)}" alt="${esc(m.file.name)}" loading="lazy"></a>
      <div class="chat-file-name">${esc(m.file.name)} · ${fmtSize(m.file.size)}</div>`;
  } else if (m.type === 'file' && m.file) {
    body = `<a class="chat-file" href="${esc(m.file.url)}" download="${esc(m.file.name)}">📎 ${esc(m.file.name)}<small>${fmtSize(m.file.size)} · 点击下载</small></a>`;
  } else if (m.type === 'redpacket' && m.packet) {
    const p = m.packet;
    const claimed = p.claimed || [];
    const mine = claimed.find(c => c.username && S.user && c.username.toLowerCase() === S.user.username.toLowerCase());
    const done = p.leftCount === 0 || p.expired;
    body = `<div class="packet-card">
      <div class="packet-emoji">🧧</div>
      <div class="packet-info"><b>${esc(p.wish || '恭喜发财，大吉大利')}</b><small>${p.amount} 小白币 · ${p.count} 份 · ${done ? (p.expired ? '已过期' : '已领完') : `已领 ${claimed.length}/${p.count}`}</small></div>
      ${mine ? `<span class="packet-mine">已领 +${mine.amount}</span>`
             : (done ? '<span class="packet-done">已结束</span>' : `<button class="mini-btn packet-claim" data-claim="${esc(p.id)}">领取</button>`)}
    </div>`;
  } else body = esc(m.text || '');
  return `<div class="bubble-row ${self ? 'self' : ''}">
    <span class="bubble-meta">${esc(m.name || m.username || '')} · ${fmtTime(m.ts)}</span>
    <div class="bubble ${m.type === 'redpacket' ? 'packet-bubble' : ''}" style="white-space:pre-wrap">${body}</div>
  </div>`;
}
function renderMessages(box, key) {
  if (!box) return;
  const msgs = S.chats[key] || [];
  box.innerHTML = msgs.map(renderMsgHtml).join('') ||
    '<div class="muted" style="font-size:12px">还没有消息，发一条试试吧</div>';
  box.scrollTop = box.scrollHeight;
}
function renderChat() {
  updateChatTargets();
  renderMessages($('chat-messages'), S.chatTarget);
}
function conversationLabel(id) {
  const c = (S.conversations || []).find(x => x.id === id);
  return c ? c.label : (id === 'LOBBY' ? '大厅公共频道' : id);
}
function renderConversations() {
  const box = $('chat-conv-list');
  if (!box) return;
  const list = S.conversations || [];
  box.innerHTML = list.map(c => `<div class="conv-item ${c.id === S.chatTarget ? 'active' : ''}" data-conv="${esc(c.id)}">
    <span>${esc(c.label)}</span><small>${esc(c.type === 'lobby' ? '公开' : c.type === 'room' ? '房间' : '私聊')}</small>
  </div>`).join('') || '<div class="muted" style="font-size:12px;padding:8px">暂无会话</div>';
}
function renderChatPage() {
  const box = $('chat-page-messages');
  if (!box) return;
  renderMessages(box, S.chatTarget);
  const title = $('chat-page-title');
  if (title) title.textContent = conversationLabel(S.chatTarget);
  renderConversations();
}
async function refreshConversations() {
  try { S.conversations = await api('GET', '/api/chat/conversations'); }
  catch (_) { S.conversations = [{ id: 'LOBBY', label: '大厅公共频道', type: 'lobby' }]; }
  renderConversations(); renderChatPage();
}
async function selectConversation(id) {
  const key = normTargetKey(id);
  S.chatTarget = key;
  updateChatTargets();
  try {
    const h = await api('GET', '/api/chat/history?target=' + encodeURIComponent(key));
    S.chats[key] = h.messages || [];
  } catch (_) { S.chats[key] = S.chats[key] || []; }
  renderChat(); renderChatPage();
}
async function uploadChatFile(kind, input) {
  const file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  const max = kind === 'image' ? 3 * 1024 * 1024 : 5 * 1024 * 1024;
  if (file.size > max) return toast(`${kind === 'image' ? '图片' : '文件'}不能超过 ${max / 1048576} MB`);
  try {
    const base64 = await new Promise((resolve, reject) => {
      const rd = new FileReader();
      rd.onload = () => resolve(String(rd.result).split(',')[1] || '');
      rd.onerror = reject;
      rd.readAsDataURL(file);
    });
    await api('POST', '/api/chat/upload', {
      target: S.chatTarget, kind, name: file.name, mime: file.type || '', base64
    });
  } catch (e) { toast(e.message); }
}
async function claimPacket(id) {
  try {
    const r = await api('POST', '/api/chat/redpacket/claim', { packetId: id });
    toast(`🧧 领到 ${r.mine} 小白币`);
    if (r.user) updateUser(r.user);
  } catch (e) { toast(e.message); }
}

// ---------- 实时语音（自动连接、自动采集播放） ----------
function setVoiceIndicator(text, on) {
  const el = $('voice-indicator');
  el.textContent = text;
  el.classList.toggle('on', !!on);
  $('voice-wave').classList.toggle('on', !!on);
}
function pcmToBase64(float32) {
  const len = float32.length;
  const bytes = new Uint8Array(len * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < len; ++i) {
    const v = Math.max(-1, Math.min(1, float32[i]));
    view.setInt16(i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
  }
  let s = '';
  for (let i = 0; i < bytes.length; i += 4096) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + 4096));
  }
  return btoa(s);
}
function base64ToPcm(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; ++i) bytes[i] = bin.charCodeAt(i);
  const view = new DataView(bytes.buffer);
  const out = new Float32Array(bytes.length / 2);
  for (let i = 0; i < out.length; ++i) out[i] = view.getInt16(i * 2, true) / 32768;
  return out;
}
async function startVoice() {
  if (!S.currentRoom) return;
  if (S.voiceOn) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    const audio = new AC({ sampleRate: 16000 });
    await audio.resume();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, sampleRate: 16000, echoCancellation: true, noiseSuppression: true }
    });
    const src = audio.createMediaStreamSource(stream);
    const node = audio.createScriptProcessor(4096, 1, 1);
    node.onaudioprocess = ev => {
      if (S.voiceMuted || !S.currentRoom || !S.voiceOn) return;
      const pcm = pcmToBase64(ev.inputBuffer.getChannelData(0));
      api('POST', '/api/voice/frame', { roomId: S.currentRoom, pcm }).catch(() => {});
    };
    src.connect(node);
    node.connect(audio.createGain()); // 保持处理器运行，不回放自己的声音
    S.audio = audio; S.micStream = stream; S.node = node;
    S.voiceOn = true;
    setVoiceIndicator('● 语音已自动开启', true);
  } catch (e) {
    setVoiceIndicator('● 语音需麦克风权限', false);
    toast('自动语音未开启：请允许浏览器使用麦克风（' + (e.message || '') + '）');
  }
}
function stopVoice() {
  try { if (S.node) S.node.disconnect(); } catch (_) {}
  try { if (S.micStream) S.micStream.getTracks().forEach(t => t.stop()); } catch (_) {}
  try { if (S.audio) S.audio.close(); } catch (_) {}
  S.node = null; S.micStream = null; S.audio = null; S.voiceOn = false;
  setVoiceIndicator('● 语音待开启', false);
}
function playVoicePcm(pcm) {
  try {
    const audio = S.audio;
    if (!audio) return;
    const data = base64ToPcm(pcm);
    const buf = audio.createBuffer(1, data.length, 16000);
    buf.copyToChannel(data, 0);
    const src = audio.createBufferSource();
    src.buffer = buf;
    src.connect(audio.destination);
    src.start();
  } catch (_) {}
}

// ---------- 弹窗 ----------
function openModal(kind, title) {
  S.modal = kind;
  $('modal-title').textContent = title;
  $('modal-mask').classList.remove('hidden');
  renderModal();
}
function closeModal() {
  S.modal = '';
  $('modal-mask').classList.add('hidden');
}
function renderModal() {
  if (S.modal === 'shop') renderShop();
  else if (S.modal === 'codes') renderCodes();
  else if (S.modal === 'account') renderAccount();
  else if (S.modal === 'admin') renderAdmin();
  else if (S.modal === 'shanhe_guide') {
    const st = S.settings || {};
    $('modal-body').innerHTML = `
      <p style="line-height:1.9;font-size:13px">
        《山河沙盘》为本平台<strong>原版内嵌</strong>的宣纸水墨风沙盘策略游戏，保留其原始规则、画风、存档与联机体系。<br><br>
        · 进入后按原站引导即可开始，自带新手教程与沙盘推演说明，可单人玩，也可邀请好友联机。<br>
        · <strong>跨网联机说明</strong>：原版采用 WebRTC 点对点直连（STUN，无 TURN 中继）+ 原站信令，不同网络<strong>有机会直连</strong>，但在对称 NAT / 校园网 / 公司网 / 手机大内网下可能失败；此时建议两台设备连同一 Wi-Fi、一台开手机热点，或在原版「手动联机」里整段粘贴 SH1 邀请码/回复码。可点顶栏「跨网联机自检」先测本机网络。<br>
        · <strong>兼容小白币经济</strong>：进入时平台自动开房扣 ${st.roomCost || 0} 币（记流水），结束时点右侧「💰 结算」选胜者，过半在场玩家确认后自动发胜利 +${st.gameReward || 0}、参与 +${st.participateReward || 0} 币；中途退出/关页扣 ${st.leavePenalty || 0} 币。原站没有对局结果接口，胜负由玩家投票确认。<br>
        · 原站账号、存档与科技喵的小白币/账户体系各自独立。<br>
        · 想返回本平台，点左上角「← 返回选游」即可。
      </p>`;
  }
  else if (S.modal === 'hullqin_guide' || S.modal === 'boardgame_hub_guide') {
    const isHub = S.modal === 'boardgame_hub_guide';
    const st = S.settings || {};
    $('modal-body').innerHTML = `
      <p style="line-height:1.9;font-size:13px">
        ${isHub
          ? '《同桌 · 中文桌游》内含阿瓦隆、卡坦岛、三国杀、世界之旅，房间码邀请，昵称进房，服务端权威判定。'
          : '《中文桌游合集》收录 <strong>70+ 款全中文联机桌游</strong>：狼人杀、阿瓦隆、卡坦岛、璀璨宝石、铁路环游、UNO、卡卡颂、七大奇迹、大富翁、谁是卧底、行动代号、飞行棋……无广告，WebSocket 服务器中转，异地稳定联机。'}<br><br>
        · <strong>免复杂注册</strong>：原站不需要手机号、邮箱或第三方账号，选游戏 → 建房 → 把房间号发给朋友即可同玩。<br>
        · <strong>兼容小白币经济</strong>：进入时平台自动开房扣 ${st.roomCost || 0} 币（记流水），对局结束点右侧「💰 结算」选胜者，过半玩家确认后自动发胜利 +${st.gameReward || 0}、参与 +${st.participateReward || 0} 币；中途退出/关页扣 ${st.leavePenalty || 0} 币。第三方站点不提供胜负接口，因此胜负由玩家投票确认，不自动抓取对局数据。<br>
        · 账户、小白币、红包、皮肤、兑换码、聊天全部沿用科技喵原有体系。<br>
        · 想返回，点左上角「← 返回选游」（未结算返回按中途退出处理）。
      </p>`;
  }
  else if (S.modal === 'dark_forest_guide') {
    const st = S.settings || {};
    $('modal-body').innerHTML = `
      <p style="line-height:1.9;font-size:13px">
        《三体·黑暗森林》是 3-6 人在 9 个星系上进行的隐藏坐标博弈，牌库 64 张（广播 28 / 打击 14 / 建设 22）。<br><br>
        · <strong>开局</strong>：每人秘密抽取 1 个星系作母星（只有自己知道），能量 3、手牌 4 张。<br>
        · <strong>回合</strong>：生产（+1 能量，产能建筑再加）→ 行动（出任意张牌，或者弃牌直接交棒）→ 补给（补手牌至 4 张）。<br>
        · <strong>广播</strong>：选一张广播牌，点射程内（恒星 1 格 / 宇宙 2 格 / 超距任意）的星系发出。射程内、手里有广播牌且付得起的玩家可以回应；目标星系的主人必须回应（有监听基地可拒绝）。发布者挑一名回应者翻牌：合作×合作各 +3；伪装抓合作，伪装方 +5；双伪装 0；无人回应发布者 +1。翻开的牌会暴露回应者与目标的距离上限。<br>
        · <strong>建设</strong>：太阳能阵列（2，+1，依赖恒星）/ 聚变堆（3，+1）/ 戴森球（6，+3，每人 1 个）/ 反物质引擎（6，+2）产能量；掩体星环（6，挡等级 ≤2）/ 量子幽灵（8，挡等级 ≤3）只保命不保星系；监听基地（2）免强制回应。建设牌可点着自己的建筑拆除，返还一半能量。<br>
        · <strong>打击</strong>：科技锁死（4，立即拆掉目标星系全部建筑，不伤人）、热核（4，等级 1）、光粒（6，等级 2，无论是否被挡都毁恒星）、湮灭（8，等级 3，毁恒星和全部建筑）、降维（10，等级 ∞ 不可防御，毁掉整个星系和其中的文明）。打击牌正面朝上打出，目标与飞行回合保密；按到目标的距离逐回合推进，抵达时结算。击杀一名文明，立刻得「剩余文明数 × 3」能量。文明被毁灭后，它已发出的打击仍会继续飞完。<br>
        · <strong>光速飞船</strong>（10）：不能建造。被致命打击命中时可启动：弃掉全部建设与能量，随机跃迁到无主星系，一局只能启动一次。<br>
        · <strong>星图标记</strong>：💀 恒星被毁（依赖恒星的产失效）、🟣 湮灭（该星系全部建筑被毁）、🕳️ 降维清除（星系永久毁灭）。<br>
        · <strong>胜负</strong>：最后幸存的文明获胜；240 回合还没打完则能量最高者胜出。教程局不计小白币；正式对局开房 -${st.roomCost || 0}，胜利 +${st.gameReward || 0}，参与 +${st.participateReward || 0}，中途退出 -${st.leavePenalty || 0}。<br>
        · 操作：点下方手牌选中 → 广播牌/打击牌点星图上高亮的星系；建设牌点右侧「🏗️ 行动」面板的「建造」；建筑点一下即拆除（返还一半能量）。
      </p>`;
  }
  else if (S.modal === 'net_check') {
    const c = S.netCheck || { state:'running', text:'准备探测…' };
    const color = c.state === 'ok' ? '#4ade80' : c.state === 'warn' ? '#fbbf24' : c.state === 'err' ? '#f87171' : '#93c5fd';
    $('modal-body').innerHTML = `
      <p style="line-height:1.9;font-size:13px">
        <b style="color:${color}">${esc(c.text)}</b><br>
        ${c.detail ? `<span class="muted" style="font-size:11px">ICE 候选：${esc(c.detail)}</span><br>` : ''}<br>
        山河沙盘联机走 WebRTC 点对点，没有 TURN 中继服务器：两台设备都在普通家宽/4G 时通常能跨网直连；若一边是大内网、校园网、公司网，直连会失败。<br><br>
        <strong>跨网联机建议</strong><br>
        1. 两台设备连同一 Wi-Fi，或一台开手机热点、另一台连上；<br>
        2. 原版主菜单「联机对战 → 手动联机」整段复制 SH1 邀请码 / 回复码；<br>
        3. 需要稳定跨网多人，直接玩服务端中转的《中文桌游合集》《同桌 · 中文桌游》或本平台内置桌游。
      </p>
      <div class="row"><button class="btn primary" id="btn-net-retry">重新检测</button></div>`;
    const retry = $('btn-net-retry');
    if (retry) retry.onclick = runNetCheck;
  }
}

function renderShop() {
  $('modal-body').innerHTML = `
    <div class="row"><span>🪙 当前小白币：<b>${S.user.coins}</b></span><span class="muted">购买皮肤后立即自动换装，可在账户设置中切换已拥有皮肤</span></div>
    <div class="grid2">${S.products.filter(p => p.enabled).map(p => {
      const owned = S.user.ownedSkins.includes(p.id);
      return `<div class="card">
        <h4>${esc(p.name)}</h4><p>${esc(p.desc || '')}</p>
        <div class="row"><span class="badge ${owned ? 'ready' : 'coming'}">${owned ? (S.user.skin === p.id ? '使用中' : '已拥有') : '🪙 ' + p.price}</span>
        ${owned ? `<button class="btn" data-shop-use="${esc(p.id)}">切换使用</button>`
                : `<button class="btn primary" data-shop-buy="${esc(p.id)}">购买</button>`}</div>
      </div>`;
    }).join('')}</div>`;
  $('modal-body').querySelectorAll('[data-shop-buy]').forEach(b => b.onclick = async () => {
    try { localStorage.removeItem('techmeow_theme'); updateUser((await api('POST', '/api/shop/buy', { productId: b.dataset.shopBuy })).user); toast('购买成功，已换装'); renderShop(); }
    catch (e) { toast(e.message); }
  });
  $('modal-body').querySelectorAll('[data-shop-use]').forEach(b => b.onclick = async () => {
    try { localStorage.removeItem('techmeow_theme'); updateUser((await api('POST', '/api/account/settings', { skin: b.dataset.shopUse })).user); toast('已切换皮肤'); renderShop(); }
    catch (e) { toast(e.message); }
  });
}

function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => toast('已复制，请妥善保存')).catch(() => fallbackCopy(text));
  } else fallbackCopy(text);
}
function fallbackCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); toast('已复制，请妥善保存'); } catch (_) { toast('复制失败，请手动选中复制'); }
  ta.remove();
}
function oneTimeCard(title, codes) {
  return `<div class="card" style="margin-top:10px;border-color:var(--accent)">
    <b>⚠️ ${esc(title)}</b>
    <p class="muted" style="font-size:11px;margin:4px 0 8px">明文兑换码仅此一次显示，关闭、切换或刷新后无法再次查看；服务器只保存哈希，请立即复制发给对方。</p>
    ${codes.map(c => `<div class="code-box" style="margin-top:4px">${esc(c)}</div>`).join('')}
    <div class="row" style="margin-top:8px"><button class="btn primary" id="copy-onetime">复制全部兑换码</button></div>
  </div>`;
}
function bindCopyOneTime(codes) {
  const b = $('copy-onetime');
  if (b) b.onclick = () => copyText(codes.join('\n'));
}
function claimModeLabel(m) {
  return m === 'once_all' ? '所有人只能领一次' : '每个人只能领一次';
}

function renderCodes() {
  const tab = S.codesTab;
  let html = `<div class="tabs" style="max-width:460px">
    <button class="tab ${tab === 'use' ? 'active' : ''}" data-codes-tab="use">向内兑换码（用码换积分）</button>
    <button class="tab ${tab === 'issue' ? 'active' : ''}" data-codes-tab="issue">向外兑换码（用积分换码）</button>
  </div>`;
  if (tab === 'use') {
    html += `<p class="muted" style="font-size:12px">收到别人给的兑换码后，在下方输入即可兑换小白币或皮肤；管理员发行的活动码不公开展示码本身。</p>
      <div class="row"><input id="redeem-input" placeholder="输入向内或向外兑换码，如 TM-IN-XXXX-XX"><button class="btn primary" id="redeem-go">立即兑换</button></div>
      <div class="section-title">当前可领活动奖励（需持有活动码）</div><div id="out-list" class="grid2"></div>`;
  } else {
    html += `<p class="muted" style="font-size:12px">用你自己的小白币或已拥有皮肤生成兑换码发给别人；生成后立即扣款，对方兑换后到账，不能自兑。明文只显示一次。</p>
      <div class="row">
        <select id="in-type"><option value="coins">小白币</option><option value="skin">皮肤</option></select>
        <input id="in-value" placeholder="每份小白币数额 或 皮肤ID" value="50" style="max-width:180px">
        <input id="in-count" type="number" min="1" max="10" value="1" style="max-width:80px" title="生成几张码">
        <select id="in-mode" title="领取模式">
          <option value="once_all">所有人只能领一次</option>
          <option value="once_per_user">每个人只能领一次</option>
        </select>
        <input id="in-uses" type="number" min="1" max="1000" value="1" style="max-width:90px;display:none" title="每张码最多可被几人各领一次">
        <button class="btn primary" id="in-gen">生成兑换码</button>
      </div>
      <div class="muted" id="in-cost" style="font-size:12px;margin-top:6px"></div>
      <div id="codes-onetime"></div>
      <div class="section-title">我生成的向外兑换码（仅显示编号掩码）</div>
      <div id="in-list" class="grid2"></div>`;
  }
  $('modal-body').innerHTML = html;
  $('modal-body').querySelectorAll('[data-codes-tab]').forEach(b => b.onclick = () => { S.codesTab = b.dataset.codesTab; renderCodes(); });
  if (tab === 'use') {
    $('redeem-go').onclick = async () => {
      try {
        const r = await api('POST', '/api/codes/redeem', { code: $('redeem-input').value });
        updateUser(r.user);
        $('redeem-input').value = '';
        toast('兑换成功！获得 ' + (r.rewardType === 'coins' ? r.rewardValue + ' 小白币' : '皮肤 ' + r.rewardValue));
        renderCodes();
      } catch (e) { toast(e.message); }
    };
    api('GET', '/api/codes').then(d => {
      $('out-list').innerHTML = d.inwardOffers.length ? d.inwardOffers.map(c => `
        <div class="card"><p><b>${c.rewardType === 'coins' ? c.rewardValue + ' 小白币' : '皮肤 ' + esc(c.rewardValue)}</b></p>
        <p class="muted" style="margin-top:6px">${claimModeLabel(c.claimMode)} · 剩余 ${c.remaining} 次${c.expiresAt ? ' · 截止 ' + new Date(c.expiresAt).toLocaleDateString() : ''}</p></div>`).join('')
        : '<div class="muted">管理员暂未发布活动兑换码</div>';
    }).catch(e => toast(e.message));
  } else {
    const syncForm = () => {
      const isSkin = $('in-type').value === 'skin';
      const mode = $('in-mode').value;
      $('in-uses').style.display = mode === 'once_per_user' ? '' : 'none';
      if (isSkin) {
        $('in-mode').value = 'once_all'; $('in-mode').disabled = true;
        $('in-count').value = 1; $('in-count').disabled = true;
        $('in-value').value = S.user.ownedSkins.find(s => s !== 'default') || 'neon';
      } else {
        $('in-mode').disabled = false; $('in-count').disabled = false;
      }
      const val = Math.max(0, Math.floor(Number($('in-value').value) || 0));
      const count = Math.max(1, Math.floor(Number($('in-count').value) || 1));
      const uses = $('in-mode').value === 'once_all' ? 1 : Math.max(1, Math.floor(Number($('in-uses').value) || 1));
      $('in-cost').textContent = isSkin
        ? '消耗已拥有的该皮肤 1 份 · 全服仅一人可领'
        : `合计花费 ${val * count * uses} 小白币（每份 ${val} × ${count} 张 × 可领 ${uses} 人次）`;
    };
    $('in-type').onchange = syncForm;
    $('in-mode').onchange = syncForm;
    $('in-value').oninput = syncForm;
    $('in-count').oninput = syncForm;
    $('in-uses').oninput = syncForm;
    syncForm();
    $('in-gen').onclick = async () => {
      try {
        const r = await api('POST', '/api/codes/create-outward', {
          rewardType: $('in-type').value, value: $('in-value').value,
          amount: Number($('in-count').value) || 1,
          claimMode: $('in-mode').value,
          maxUses: Number($('in-uses').value) || 1
        });
        updateUser(r.user);
        $('codes-onetime').innerHTML = oneTimeCard('新兑换码（仅显示一次）', r.codes);
        bindCopyOneTime(r.codes);
        toast('已生成 ' + r.codes.length + ' 张' + ($('in-type').value === 'coins' ? '，花费 ' + r.cost + ' 小白币' : '，已扣除皮肤') + '（仅显示一次）');
        loadMyCodes();
      } catch (e) { toast(e.message); }
    };
    loadMyCodes();
  }
}
function loadMyCodes() {
  const el = $('in-list');
  if (!el) return;
  api('GET', '/api/codes').then(d => {
    if (!$('in-list')) return;
    $('in-list').innerHTML = d.myCodes.length ? d.myCodes.map(c => {
      const max = c.claimMode === 'once_all' ? 1 : (c.maxUses || 1);
      const left = Math.max(0, max - (c.used || 0));
      return `<div class="card"><div class="code-box">${esc(c.codeMask)}</div>
        <p style="margin-top:6px">${c.rewardType === 'coins' ? c.rewardValue + ' 小白币' : '皮肤 ' + esc(c.rewardValue)} · ${claimModeLabel(c.claimMode)} · 剩余 ${left}/${max} 次</p></div>`;
    }).join('') : '<div class="muted">还没有生成过兑换码</div>';
  }).catch(e => toast(e.message));
}

function renderAccount() {
  const u = S.user;
  $('modal-body').innerHTML = `
    <div class="grid2">
      <div class="card">
        <h4>账户信息</h4>
        <p>用户名：<b>${esc(u.username)}</b>（唯一标识，不绑定手机/邮箱/第三方）<br>
        注册时间：${new Date(u.createdAt).toLocaleDateString()}<br>
        对局：${u.games || 0} 场 · 胜场：${u.wins || 0}<br>
        小白币：<b>${u.coins}</b></p>
        <p class="muted">开房 -${S.settings.roomCost || 0} · 胜利 +${S.settings.gameReward || 0} · 参与 +${S.settings.participateReward || 0} · 中途退出 -${S.settings.leavePenalty || 0} · 教程房免费</p>
        <div class="row"><button class="btn" id="acc-signin">每日签到 +${S.settings.dailyBonus || 0}</button></div>
        ${(u.coinsLog || []).length ? `<details class="tut-rules" style="margin-top:8px"><summary>小白币明细</summary>${(u.coinsLog || []).slice(0, 8).map(x =>
          `<div class="muted" style="font-size:11px">${x.delta >= 0 ? '+' : ''}${x.delta} · ${esc(x.reason)}</div>`).join('')}</details>` : ''}
      </div>
      <div class="card">
        <h4>外观设置</h4>
        <div class="row"><select id="acc-skin">${S.products.filter(p => u.ownedSkins.includes(p.id) && p.enabled).map(p => `<option value="${esc(p.id)}" ${u.skin === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
        <button class="btn primary" id="acc-skin-save">应用皮肤</button></div>
        <p class="muted">更多皮肤可在皮肤商城用小白币购买</p>
        <div class="section-title">对局界面顶栏</div>
        <select id="acc-topbar"><option value="hover">靠近顶部自动弹出（推荐）</option>
          <option value="button">点「☰ 菜单」弹出</option><option value="always">一直显示</option></select>
        <p class="muted" style="font-size:11px">对局与内嵌网页时顶栏收起，让地图占满屏幕；随时可在侧边「⚙️ 设置」里改。</p>
      </div>
    </div>
    <div class="section-title">修改密码</div>
    <div class="row"><input id="acc-newpw" type="password" placeholder="新密码（至少 4 位）"><button class="btn primary" id="acc-pw-save">保存密码</button></div>`;
  $('acc-signin').onclick = async () => {
    try { const r = await api('POST', '/api/account/signin'); updateUser(r.user); toast('签到成功，+' + r.bonus + ' 小白币'); renderAccount(); }
    catch (e) { toast(e.message); }
  };
  $('acc-skin-save').onclick = async () => {
    try { updateUser((await api('POST', '/api/account/settings', { skin: $('acc-skin').value })).user); toast('已切换皮肤'); }
    catch (e) { toast(e.message); }
  };
  $('acc-pw-save').onclick = async () => {
    try { await api('POST', '/api/account/settings', { newPassword: $('acc-newpw').value }); $('acc-newpw').value = ''; toast('密码已修改'); }
    catch (e) { toast(e.message); }
  };
  $('acc-topbar').value = S.topbarMode;
  $('acc-topbar').onchange = () => setTopbarMode($('acc-topbar').value);
}

function renderAdmin() {
  const tab = S.adminTab;
  let html = `<div class="tabs" style="max-width:520px">
    ${[['users','用户与小白币'],['products','皮肤与价格'],['codes','向内兑换码发行'],['settings','经济参数']].map(([k, label]) =>
      `<button class="tab ${tab === k ? 'active' : ''}" data-admin-tab="${k}">${label}</button>`).join('')}
  </div><div id="admin-pane"></div>`;
  $('modal-body').innerHTML = html;
  $('modal-body').querySelectorAll('[data-admin-tab]').forEach(b => b.onclick = () => { S.adminTab = b.dataset.adminTab; renderAdmin(); });
  api('GET', '/api/admin/overview').then(d => {
    const pane = $('admin-pane');
    if (!pane) return;
    if (tab === 'users') {
      pane.innerHTML = `<div class="section-title">用户列表（共 ${d.users.length} 人）</div>
        <table class="table"><tr><th>用户名</th><th>角色</th><th>小白币</th><th>对局</th><th>状态</th><th>操作</th></tr>
        ${d.users.map(u => `<tr data-user="${esc(u.username)}">
          <td>${esc(u.username)}</td><td>${u.role === 'admin' ? '管理员' : '玩家'}</td>
          <td><input class="u-coins" type="number" min="0" value="${u.coins}" style="width:90px;padding:4px 6px"></td>
          <td>${u.games || 0}</td><td>${u.banned ? '已禁用' : '正常'}</td>
          <td><button class="mini-btn u-save" data-u="${esc(u.username)}">保存币数</button>
              ${u.username !== '40kjm' ? `<button class="mini-btn u-ban" data-u="${esc(u.username)}" data-ban="${u.banned ? 0 : 1}">${u.banned ? '解禁' : '禁用'}</button>` : ''}</td>
        </tr>`).join('')}</table>
        <div class="section-title">修改管理员密码</div>
        <div class="row"><input id="admin-newpw" type="password" placeholder="新管理员密码"><button class="btn primary" id="admin-pw-save">保存</button></div>`;
      pane.querySelectorAll('.u-save').forEach(b => b.onclick = async () => {
        const row = b.closest('tr');
        try { await api('POST', '/api/admin/users', { username: row.dataset.user, coins: Number(row.querySelector('.u-coins').value) }); toast('已调整小白币'); renderAdmin(); }
        catch (e) { toast(e.message); }
      });
      pane.querySelectorAll('.u-ban').forEach(b => b.onclick = async () => {
        try { await api('POST', '/api/admin/users', { username: b.dataset.u, banned: Number(b.dataset.ban) === 1 }); toast('已更新账号状态'); renderAdmin(); }
        catch (e) { toast(e.message); }
      });
      $('admin-pw-save').onclick = async () => {
        try { await api('POST', '/api/admin/password', { newPassword: $('admin-newpw').value }); toast('管理员密码已修改'); $('admin-newpw').value = ''; }
        catch (e) { toast(e.message); }
      };
    } else if (tab === 'products') {
      const THEME_LABELS = { bg:'背景色', panel:'面板色', primary:'主色', accent:'强调色', text:'文字色', bubble:'气泡色' };
      const themeForm = theme => `<div class="grid3" style="margin-top:6px">${Object.entries(THEME_LABELS).map(([k, label]) => {
        const v = /^#[0-9a-f]{6}$/i.test((theme || {})[k] || '') ? theme[k] : '#2596ff';
        return `<div class="card" style="padding:5px 7px"><label style="font-size:10px;display:block">${label}</label>
          <div class="row" style="gap:4px"><input type="color" class="th-c" data-k="${k}" value="${v}" style="width:38px;padding:1px;height:28px;flex:none">
          <input class="th-t" data-k="${k}" value="${esc((theme || {})[k] || '')}" placeholder="#RRGGBB" style="padding:4px 6px;font-size:11px"></div></div>`;
      }).join('')}</div>
      <div class="skin-preview card" style="margin-top:8px;padding:10px;background:#070d1a;color:#e7f3ff;border:1px solid #22e6ff">
        <b>样式实时预览</b><div class="skin-preview-bubble" style="display:inline-block;margin:6px 0;padding:4px 10px;border-radius:8px;background:#254fa8">聊天气泡示例</div><br>
        <span class="btn" style="padding:4px 12px;font-size:11px;background:#2596ff;color:#fff">按钮示例</span></div>`;
      const bindTheme = box => {
        box.querySelectorAll('.th-c').forEach(c => c.oninput = () => {
          const t = box.querySelector(`.th-t[data-k="${c.dataset.k}"]`); if (t) t.value = c.value;
          const txt = box.querySelector(`.th-t[data-k="${c.dataset.k}"]`);
          if (txt) txt.value = c.value;
          themePreview(box);
        });
        box.querySelectorAll('.th-t').forEach(t => t.oninput = () => {
          const c = box.querySelector(`.th-c[data-k="${t.dataset.k}"]`);
          if (c && /^#[0-9a-f]{6}$/i.test(t.value.trim())) c.value = t.value.trim();
          themePreview(box);
        });
        themePreview(box);
      };
      pane.innerHTML = `<div class="section-title">皮肤商品与样式（改价 / 改配色实时生效）</div>
        ${d.products.map(p => `<div class="row card" data-prod="${esc(p.id)}">
          <b style="min-width:120px">${esc(p.name)}</b>
          <span class="muted">${esc(p.id)}</span>
          <input class="p-price" type="number" min="0" value="${p.price}" style="max-width:100px">
          <button class="btn primary p-save">保存价格</button>
          <button class="mini-btn p-style">🎨 样式</button>
          <button class="mini-btn p-toggle">${p.enabled ? '下架' : '上架'}</button>
        </div><div id="skin-editor-${esc(p.id)}" class="hidden"></div>`).join('')}
        <div class="section-title">新增皮肤商品（可自定义配色）</div>
        <div id="np-form" class="card">
          <div class="row">
            <input id="np-id" placeholder="ID 如 cyber_cat"><input id="np-name" placeholder="名称"><input id="np-price" type="number" placeholder="价格" value="200"><input id="np-desc" placeholder="简介">
            <button class="btn primary" id="np-create">创建商品</button>
          </div>${themeForm(d.products[0] && d.products[0].theme)}
        </div>`;
      pane.querySelectorAll('.p-save').forEach(b => b.onclick = async () => {
        const card = b.closest('.card');
        try { await api('POST', '/api/admin/products', { action: 'update', id: card.dataset.prod, price: Number(card.querySelector('.p-price').value) }); toast('价格已更新'); renderAdmin(); }
        catch (e) { toast(e.message); }
      });
      pane.querySelectorAll('.p-toggle').forEach(b => b.onclick = async () => {
        const card = b.closest('.card');
        const prod = d.products.find(x => x.id === card.dataset.prod);
        try { await api('POST', '/api/admin/products', { action: 'update', id: card.dataset.prod, enabled: !prod.enabled }); toast('已更新上下架'); renderAdmin(); }
        catch (e) { toast(e.message); }
      });
      pane.querySelectorAll('.p-style').forEach(b => b.onclick = () => {
        const prod = d.products.find(x => x.id === b.closest('.card').dataset.prod);
        pane.querySelectorAll('[id^="skin-editor-"]').forEach(x => x.classList.add('hidden'));
        const ed = $('skin-editor-' + prod.id);
        ed.innerHTML = `<div class="card"><b>🎨 ${esc(prod.name)} · 配色设置</b>${themeForm(prod.theme)}
          <div class="row" style="margin-top:8px"><button class="btn primary" id="save-theme">保存样式（立即对所有玩家生效）</button>
          <button class="mini-btn" id="reset-theme">恢复默认</button></div></div>`;
        ed.classList.remove('hidden');
        bindTheme(ed);
        $('save-theme').onclick = async () => {
          try { await api('POST', '/api/admin/products', { action: 'update', id: prod.id, theme: readTheme(ed) }); toast('皮肤样式已保存'); renderAdmin(); }
          catch (e) { toast(e.message); }
        };
        $('reset-theme').onclick = async () => {
          try { await api('POST', '/api/admin/products', { action: 'update', id: prod.id, theme: d.products[0].theme }); toast('已恢复默认样式'); renderAdmin(); }
          catch (e) { toast(e.message); }
        };
      });
      bindTheme($('np-form'));
      $('np-create').onclick = async () => {
        try {
          await api('POST', '/api/admin/products', { action: 'create', id: $('np-id').value, name: $('np-name').value,
            price: Number($('np-price').value), desc: $('np-desc').value, theme: readTheme($('np-form')) });
          toast('商品已创建（含自定义样式）'); renderAdmin();
        } catch (e) { toast(e.message); }
      };
    } else if (tab === 'codes') {
      pane.innerHTML = `<div class="section-title">发行向内兑换码（玩家用码换积分，免费发行）</div>
        <div class="row">
          <select id="oc-type"><option value="coins">小白币</option><option value="skin">皮肤</option></select>
          <input id="oc-value" placeholder="币数或皮肤ID" value="100" style="max-width:150px">
          <input id="oc-count" type="number" min="1" max="50" value="1" style="max-width:80px" title="生成几张码">
          <select id="oc-mode" title="领取模式">
            <option value="once_all">所有人只能领一次</option>
            <option value="once_per_user">每个人只能领一次</option>
          </select>
          <input id="oc-uses" type="number" min="1" max="1000" value="1" style="max-width:90px;display:none" title="每张码最多可被几人各领一次">
          <input id="oc-days" type="number" min="0" max="365" value="7" style="max-width:80px" title="有效天数，0=不限">
          <button class="btn primary" id="oc-gen">生成兑换码</button>
        </div>
        <div id="oc-result"></div>
        <div class="section-title">已发行向内兑换码（仅显示编号掩码）</div>
        <table class="table"><tr><th>编号掩码</th><th>奖励</th><th>领取模式</th><th>进度</th><th>状态</th><th>操作</th></tr>
        ${d.inwardCodes.map(c => {
          const max = c.claimMode === 'once_all' ? 1 : (c.maxUses || 1);
          return `<tr><td class="code-box" style="padding:3px 6px">${esc(c.codeMask)}</td>
          <td>${c.rewardType === 'coins' ? c.rewardValue + ' 小白币' : '皮肤 ' + esc(c.rewardValue)}</td>
          <td>${claimModeLabel(c.claimMode)}</td>
          <td>${c.used || 0}/${max}</td><td>${c.enabled ? '启用' : '停用'}</td>
          <td><button class="mini-btn oc-toggle" data-id="${esc(c.id)}">${c.enabled ? '停用' : '启用'}</button></td></tr>`;
        }).join('')}</table>
        <div class="section-title">玩家向外兑换码（用积分换码，仅显示编号掩码）</div>
        <table class="table"><tr><th>编号掩码</th><th>生成者</th><th>奖励</th><th>领取模式</th><th>进度</th></tr>
        ${d.outwardCodes.map(c => {
          const max = c.claimMode === 'once_all' ? 1 : (c.maxUses || 1);
          return `<tr><td>${esc(c.codeMask)}</td><td>${esc(c.creator || '')}</td>
          <td>${c.rewardType === 'coins' ? c.rewardValue + ' 小白币' : '皮肤 ' + esc(c.rewardValue)}</td>
          <td>${claimModeLabel(c.claimMode)}</td>
          <td>${c.used || 0}/${max}</td></tr>`;
        }).join('')}</table>`;
      $('oc-type').onchange = () => { $('oc-value').value = $('oc-type').value === 'skin' ? 'neon' : '100'; };
      $('oc-mode').onchange = () => { $('oc-uses').style.display = $('oc-mode').value === 'once_per_user' ? '' : 'none'; };
      $('oc-gen').onclick = async () => {
        try {
          const r = await api('POST', '/api/admin/codes/inward', {
            rewardType: $('oc-type').value, rewardValue: $('oc-value').value,
            count: Number($('oc-count').value) || 1,
            claimMode: $('oc-mode').value, maxUses: Number($('oc-uses').value) || 1,
            days: Number($('oc-days').value) || 0
          });
          $('oc-result').innerHTML = oneTimeCard('新兑换码（仅显示一次）', r.codes);
          bindCopyOneTime(r.codes);
          toast('已生成 ' + r.codes.length + ' 张，切换标签后可查看掩码列表');
        } catch (e) { toast(e.message); }
      };
      pane.querySelectorAll('.oc-toggle').forEach(b => b.onclick = async () => {
        try { await api('POST', '/api/admin/codes/toggle', { id: b.dataset.id }); toast('已更新状态'); renderAdmin(); }
        catch (e) { toast(e.message); }
      });
    } else if (tab === 'settings') {
      pane.innerHTML = `<div class="section-title">经济参数设置（保存后对所有用户生效）</div>
        <div class="grid3">
          <div class="card"><h4>注册赠送小白币</h4><input id="s-signup" type="number" value="${d.settings.signupBonus}"></div>
          <div class="card"><h4>每日签到奖励</h4><input id="s-daily" type="number" value="${d.settings.dailyBonus}"></div>
          <div class="card"><h4>对局胜利奖励</h4><input id="s-game" type="number" value="${d.settings.gameReward}"></div>
          <div class="card"><h4>开房花费</h4><input id="s-room" type="number" value="${d.settings.roomCost || 0}"></div>
          <div class="card"><h4>参与奖励</h4><input id="s-join" type="number" value="${d.settings.participateReward || 0}"></div>
          <div class="card"><h4>局内退出扣币</h4><input id="s-leave" type="number" value="${d.settings.leavePenalty || 0}"></div>
          <div class="card"><h4>回合限时（秒，0=不限）</h4><input id="s-timeout" type="number" value="${d.settings.turnTimeout || 0}"></div>
        </div>
        <div class="row" style="margin-top:12px"><button class="btn primary" id="s-save">保存参数</button></div>`;
      $('s-save').onclick = async () => {
        try { await api('POST', '/api/admin/settings', {
          signupBonus: Number($('s-signup').value), dailyBonus: Number($('s-daily').value),
          gameReward: Number($('s-game').value), roomCost: Number($('s-room').value),
          participateReward: Number($('s-join').value), leavePenalty: Number($('s-leave').value),
          turnTimeout: Number($('s-timeout').value)
        }); toast('参数已保存'); }
        catch (e) { toast(e.message); }
      };
    }
  }).catch(e => toast(e.message));
}

// ---------- 事件绑定 ----------
document.querySelectorAll('[data-auth-tab]').forEach(t => t.onclick = () => {
  S.authMode = t.dataset.authTab;
  document.querySelectorAll('[data-auth-tab]').forEach(x => x.classList.toggle('active', x === t));
  $('auth-submit').textContent = S.authMode === 'login' ? '登录' : '注册并领取小白币';
  $('auth-msg').textContent = '';
});
$('auth-form').onsubmit = async e => {
  e.preventDefault();
  const username = $('auth-username').value.trim();
  const password = $('auth-password').value;
  try {
    const r = await api('POST', S.authMode === 'login' ? '/api/auth/login' : '/api/auth/register', { username, password });
    S.token = r.token;
    localStorage.setItem('techmeow_token', S.token);
    updateUser(r.user);
    $('auth-msg').textContent = '';
    showApp();
    toast(S.authMode === 'login' ? '欢迎回来，' + r.user.username : '注册成功，赠送 ' + r.user.coins + ' 小白币');
  } catch (err) { $('auth-msg').textContent = err.message; }
};
$('btn-logout').onclick = () => {
  localStorage.removeItem('techmeow_token');
  S.token = ''; S.user = null; S.currentRoom = null; S.view = null;
  closeShanheFrame();
  showAuth();
};
$('btn-shanhe-back').onclick = () => {
  const r = S.embedRoom;
  const go = () => showPicker();
  if (r && !r.settled && S.user && r.players.includes(S.user.username)) {
    const fee = Number(S.settings.leavePenalty) || 0;
    if (!confirm(fee > 0 ? `本局尚未结算，返回将按中途退出扣除 ${fee} 小白币。确定返回吗？` : '本局尚未结算，确定返回吗？')) return;
    api('POST', `/api/embed/rooms/${r.id}/leave`).then(() => { syncMe(); go(); }).catch(() => go());
  } else go();
};
$('btn-shanhe-guide').onclick = () => externalGuide(S.externalGame);
$('btn-shanhe-netcheck').onclick = runNetCheck;
$('btn-shanhe-new').onclick = () => openExternalTab((S.externalGame && S.externalGame.external) || 'https://shanheshapan.us.ci/');
$('btn-picker').onclick = showPicker;
$('btn-enter-lobby').onclick = showLobby;
$('btn-shop').onclick = () => openModal('shop', '皮肤商城');
$('btn-codes').onclick = () => openModal('codes', '兑换码中心');
$('btn-account').onclick = () => openModal('account', '账户设置');
$('btn-admin').onclick = () => openModal('admin', '管理员控制台');
$('modal-close').onclick = closeModal;
$('modal-mask').onclick = e => { if (e.target === $('modal-mask')) closeModal(); };
$('btn-signin').onclick = async () => {
  try { const r = await api('POST', '/api/account/signin'); updateUser(r.user); toast('签到成功，+' + r.bonus + ' 小白币'); }
  catch (e) { toast(e.message); }
};
$('btn-refresh-rooms').onclick = () => api('GET', '/api/rooms').then(d => { S.rooms = d; renderRooms(); }).catch(e => toast(e.message));
$('btn-create-room').onclick = () => {
  const g = S.games.find(x => x.id === S.selectedGame && x.status === 'ready');
  if (!g) return toast('请先选择一个已接入的桌游');
  openRoomByGame(g.id);
};
$('btn-start-game').onclick = () => api('POST', '/api/rooms/' + S.currentRoom + '/start').then(v => { S.view = v; renderStage(v); toast('对局已开始'); }).catch(e => toast(e.message));
$('btn-add-bot').onclick = () => api('POST', '/api/rooms/' + S.currentRoom + '/bots').then(v => { S.view = v; renderStage(v); toast('已添加服务端 AI'); }).catch(e => toast(e.message));
$('btn-leave-room').onclick = () => {
  const v = S.view;
  const inGame = v && v.status === 'playing' && !v.tutorial;
  const fee = inGame ? (Number(S.settings.leavePenalty) || 0) : 0;
  const msg = fee > 0
    ? `中途退出将扣除 ${fee} 小白币，座位由服务端 AI 接管。确定退出吗？`
    : '确定离开这个房间吗？';
  if (!confirm(msg)) return;
  const leftId = S.currentRoom;
  api('POST', '/api/rooms/' + leftId + '/leave').then(res => {
    syncMe();
    delete S.chats['ROOM:' + leftId];
    S.chatTarget = 'LOBBY'; updateChatTargets();
    resetRoomView(); renderChat(); refreshConversations();
    toast(res && res.penalty ? `已退出，扣除 ${res.penalty} 小白币，AI 已接管` : '已离开房间');
  }).catch(e => toast(e.message));
};
$('btn-delete-room').onclick = () => {
  if (!S.currentRoom) return;
  api('POST', '/api/rooms/' + S.currentRoom + '/delete').then(() => {
    resetRoomView(); toast('房间已删除');
  }).catch(e => toast(e.message));
};
$('btn-chat').onclick = showChat;
$('chat-target').onchange = e => { S.chatTarget = normTargetKey(e.target.value); renderChat(); };
$('btn-chat-toggle').onclick = () => {
  const dock = $('chat-dock');
  const collapsed = dock.classList.toggle('collapsed');
  $('btn-chat-toggle').textContent = collapsed ? '＋' : '−';
};
async function sendChatText(inputId) {
  const el = $(inputId);
  const text = el.value.trim();
  if (!text) return;
  try { await api('POST', '/api/chat/send', { target: S.chatTarget, text }); el.value = ''; }
  catch (e) { toast(e.message); }
}
$('btn-chat-send').onclick = () => sendChatText('chat-input');
$('chat-input').onkeydown = e => { if (e.key === 'Enter') sendChatText('chat-input'); };
$('btn-chat-page-send').onclick = () => sendChatText('chat-page-input');
$('chat-page-input').onkeydown = e => { if (e.key === 'Enter') sendChatText('chat-page-input'); };
$('btn-refresh-conv').onclick = refreshConversations;
$('chat-conv-list').onclick = e => {
  const item = e.target.closest('[data-conv]');
  if (item) selectConversation(item.dataset.conv);
};
$('btn-dm-start').onclick = () => {
  const name = $('dm-user').value.trim();
  if (!name) return toast('请输入对方用户名');
  if (!S.user || name.toLowerCase() === S.user.username.toLowerCase()) return toast('不能和自己私聊');
  const target = 'DM:' + [S.user.username, name].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())).join('|');
  $('dm-user').value = '';
  if (!S.conversations.some(c => c.id === target)) S.conversations.push({ id: target, label: '💬 ' + name, type: 'dm' });
  selectConversation(target);
};
$('btn-send-redpacket').onclick = () => $('packet-form').classList.toggle('hidden');
$('btn-packet-cancel').onclick = () => $('packet-form').classList.add('hidden');
$('btn-packet-send').onclick = async () => {
  try {
    const r = await api('POST', '/api/chat/redpacket', {
      target: S.chatTarget, amount: Number($('packet-amount').value),
      count: Number($('packet-count').value), wish: $('packet-wish').value || '恭喜发财，大吉大利'
    });
    $('packet-form').classList.add('hidden'); $('packet-wish').value = '';
    if (r.user) updateUser(r.user);
    toast('🧧 红包已发出');
  } catch (e) { toast(e.message); }
};
$('btn-send-image').onclick = () => $('file-image-input').click();
$('file-image-input').onchange = e => uploadChatFile('image', e.target);
$('btn-send-file').onclick = () => $('file-any-input').click();
$('file-any-input').onchange = e => uploadChatFile('file', e.target);
$('img-preview').onclick = () => $('img-preview').classList.add('hidden');
document.addEventListener('click', e => {
  const claim = e.target.closest('[data-claim]');
  if (claim) { e.preventDefault(); claimPacket(claim.dataset.claim); return; }
  const zoom = e.target.closest('[data-zoom]');
  if (zoom) {
    e.preventDefault();
    const prev = $('img-preview');
    prev.querySelector('img').src = zoom.dataset.zoom;
    prev.classList.remove('hidden');
  }
});
$('theme-select').onchange = e => {
  localStorage.setItem('techmeow_theme', e.target.value);
  applySkin();
};
$('btn-mute').onclick = () => {
  S.voiceMuted = !S.voiceMuted;
  $('btn-mute').textContent = S.voiceMuted ? '取消静音' : '静音';
  if (S.voiceOn) setVoiceIndicator(S.voiceMuted ? '● 语音已静音' : '● 语音已自动开启', !S.voiceMuted);
};

// 关闭网页/软件时自动退房（sendBeacon + 服务端 SSE 断连兜底）
function leaveOnClose(isPageHide) {
  if (!S.token) return;
  const beacon = url => {
    try {
      const blob = new Blob(['{}'], { type: 'application/json' });
      if (!navigator.sendBeacon || !navigator.sendBeacon(url, blob)) {
        fetch(url, { method: 'POST', body: '{}', keepalive: true, headers: { 'Content-Type': 'application/json' } }).catch(() => {});
      }
    } catch (_) {}
  };
  if (S.currentRoom) {
    const roomId = S.currentRoom;
    if (isPageHide) sessionStorage.setItem('techmeow_rejoin_room', roomId);
    beacon('/api/rooms/' + encodeURIComponent(roomId) + '/leave?token=' + encodeURIComponent(S.token));
    S.currentRoom = null;
  }
  if (S.embedRoom && !S.embedRoom.settled) {
    beacon('/api/embed/rooms/' + encodeURIComponent(S.embedRoom.id) + '/leave?token=' + encodeURIComponent(S.token));
    S.embedRoom = null;
  }
}
window.addEventListener('pagehide', () => leaveOnClose(true));
window.addEventListener('beforeunload', () => leaveOnClose(false));

// ---------- 沙盘式交互绑定 ----------
initBoardViewport();
applyLayoutMode();
document.querySelectorAll('#side-rail .rail-btn').forEach(b => b.onclick = () => {
  if (b.dataset.panel === 'exit') return $('btn-leave-room').click();
  openSidePanel(b.dataset.panel);
});
$('pop-close').onclick = closeSidePanel;
$('top-peek-btn').onclick = () => document.body.classList.toggle('top-hover');
$('embed-peek-btn').onclick = () => document.body.classList.toggle('top-hover');
let topHideTimer = null;
document.addEventListener('mousemove', e => {
  if (S.topbarMode !== 'hover') return;
  if (!document.body.classList.contains('immersive') && !document.body.classList.contains('immersive-embed')) return;
  if (e.clientY <= 16) { clearTimeout(topHideTimer); document.body.classList.add('top-hover'); }
  else if (e.clientY > 96 && !document.querySelector('.topbar:hover') && !document.querySelector('.shanhe-bar:hover')) {
    clearTimeout(topHideTimer);
    topHideTimer = setTimeout(() => document.body.classList.remove('top-hover'), 350);
  }
});
document.addEventListener('keydown', e => {
  if (e.target.matches('input,textarea,select')) return;
  if (e.key === 'Escape') { closeSidePanel(); if (S.catanBuild) { S.catanBuild = ''; if (S.view) renderStage(S.view); } return; }
  if (!document.body.classList.contains('immersive')) return;
  const k = e.key.toLowerCase();
  if (k === 'b') openSidePanel('act');
  else if (k === 't') openSidePanel('trade');
  else if (k === 'c') openSidePanel('chat');
  else if (k === '=' || k === '+') mapZoom(0.15);
  else if (k === '-') mapZoom(-0.15);
  else if (['arrowup','arrowdown','arrowleft','arrowright'].includes(k)) {
    e.preventDefault();
    const d = 26;
    if (k === 'arrowup') S.mapCam.ty += d;
    if (k === 'arrowdown') S.mapCam.ty -= d;
    if (k === 'arrowleft') S.mapCam.tx += d;
    if (k === 'arrowright') S.mapCam.tx -= d;
    applyMapTransform();
  }
});
$('shanhe-frame').addEventListener('load', () => {
  $('embed-loading').classList.add('hidden');
  if (S.embedLoadTimer) { clearTimeout(S.embedLoadTimer); S.embedLoadTimer = null; }
});
$('btn-embed-reload').onclick = () => {
  const f = $('shanhe-frame'); f.src = f.getAttribute('src');
  $('embed-loading').classList.remove('hidden');
  S.embedLoadTimer = setTimeout(() => $('embed-loading').classList.remove('hidden'), 10000);
};
$('btn-embed-new').onclick = () => {
  openExternalTab((S.externalGame && S.externalGame.external) || 'https://shanheshapan.us.ci/');
};

// 启动：已登录则自动恢复会话并自动连接后端（无需用户设置联机）
(async () => {
  if (!S.token) return showAuth();
  try {
    const r = await api('GET', '/api/auth/me');
    updateUser(r.user);
    showApp();
    // 刷新页面：重新加入刚才的房间；真正关闭网页则已由服务端自动退房
    const rejoin = sessionStorage.getItem('techmeow_rejoin_room');
    if (rejoin) {
      sessionStorage.removeItem('techmeow_rejoin_room');
      try {
        const v = await api('POST', '/api/rooms/' + rejoin + '/join', {});
        onEnteredRoom(v);
      } catch (_) {}
    }
  } catch (_) {
    localStorage.removeItem('techmeow_token');
    S.token = '';
    showAuth();
  }
})();

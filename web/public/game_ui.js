'use strict';
// 各桌游差异化皮肤、专属面板与交互式教程引导
(function () {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const RES = { wood:'🌲 木', brick:'🧱 砖', wool:'🐑 羊', grain:'🌾 麦', ore:'⛏️ 矿' };
  const COLOR_ICON = { red:'🟥', blue:'🟦', green:'🟩', yellow:'🟨', black:'⬛', white:'⬜', loco:'🚂' };
  const CITY_NAME = {
    Vancouver:'温哥华', Seattle:'西雅图', Portland:'波特兰', SanFrancisco:'旧金山',
    LosAngeles:'洛杉矶', Calgary:'卡尔加里', Denver:'丹佛', SaltLake:'盐湖城',
    LasVegas:'拉斯维加斯', Phoenix:'凤凰城', SantaFe:'圣菲', ElPaso:'埃尔帕索',
    Dallas:'达拉斯', Houston:'休斯敦', Chicago:'芝加哥', Toronto:'多伦多',
    Montreal:'蒙特利尔', Boston:'波士顿', NewYork:'纽约', Washington:'华盛顿',
    Atlanta:'亚特兰大', Miami:'迈阿密', NewOrleans:'新奥尔良'
  };

  // ---------- 每款游戏的专属信息、规则与教学步骤 ----------
  const META = {
    dou_dizhu: {
      name: '斗地主', tag: '三人牌桌 · 叫分抢地主', skin: 'ddz',
      rules: [
        '54 张牌（含大小王），3 人各 17 张，留 3 张底牌。',
        '轮流叫 1-3 分，最高者成为地主并拿走底牌，先出完牌者胜。',
        '牌型：单张、对子、三张、三带一/二、顺子、连对、飞机、四带二、炸弹、王炸。',
        '牌点：3 < 4 < … < K < A < 2 < 小王 < 大王；炸弹可压任何非炸弹牌型。',
        '农民任一人先出完即农民胜；地主先出完即地主胜。教程局不计小白币。'
      ],
      steps: [
        { title:'叫分抢地主', desc:'轮到你叫分时可叫 1/2/3 分，分数越高倍数越大；手牌弱就点「不叫」把机会让给对手。',
          active:v => vis(v).phase === 'bid', done:v => vis(v).phase === 'play', match:/叫 \d 分|不叫/ },
        { title:'看清底牌与牌型', desc:'地主拿到的 3 张底牌会亮明。牌型从小到大：单张、对子、三带、顺子、连对、炸弹、王炸。',
          active:v => vis(v).phase === 'play' && !vis(v).lastPlay, done:v => !!vis(v).lastPlay, match:/：/ },
        { title:'跟牌或不出', desc:'上一手出牌后，只能出同类型且更大的牌；没把握就点「不出」过牌，留给队友或等下一轮。',
          active:v => vis(v).phase === 'play' && !!vis(v).lastPlay,
          done:v => (v.log || []).some(x => /不出|过牌|不要/.test(x.text || '')), match:/不出|：/ },
        { title:'先出完即获胜', desc:'尽量减少手牌张数，关键时用炸弹抢回出牌权；先出完的一方获胜。',
          active:v => v.status === 'playing', done:v => v.status === 'finished', match:/：|不出/ }
      ]
    },
    catan: {
      name: '卡坦岛', tag: '六边形拓荒 · 资源经营', skin: 'catan',
      rules: [
        '19 格岛屿产出木、砖、羊、麦、矿五种资源，数字 6/8 最常掷出。',
        '每回合先掷两颗骰子，点数对应地形产出资源；掷出 7 点触发强盗。',
        '建造消耗：道路=木+砖，村落=木+砖+羊+麦，城市=2麦+3矿，发展卡=羊+麦+矿。',
        '9 座港口随机分布在海岸：4 座通用港 3:1，5 座专属港对应资源 2:1；无港口与银行 4:1，占多港取最优。',
        '可在自己回合与任意玩家自由提议资源交易（对方接受才成交），也可向银行/港口兑换；交易不是随机的。',
        '发展卡共 25 张：骑士 14、积分 5、修路 2、丰收 2、垄断 2；每回合限打 1 张，刚买不能当回合打。',
        '最长道路（≥5 段）+2 分，最大军队（≥3 骑士）+2 分；最先达到 10 分获胜。教程局不计小白币。'
      ],
      steps: [
        { title:'掷骰收获资源', desc:'每回合第一步点「🎲 掷骰收获」，停在对应数字的地形会给你资源。',
          active:v => vis(v).phase === 'roll', done:v => !!vis(v).lastRoll, match:/掷骰/ },
        { title:'读资源条', desc:'面板下方显示你拥有的五种资源，建造前先核对够不够。',
          active:v => vis(v).phase === 'main' && !hasBuild(v),
          done:v => hasBuild(v), match:/掷骰|结束回合/ },
        { title:'铺路、建村落/城市', desc:'道路连成网络，村落放在顶点收资源，城市把产出翻倍；优先抢 6/8 点路口。',
          active:v => vis(v).phase === 'main', done:v => hasBuild(v), match:/道路|村落|城市/ },
        { title:'交易与结束回合', desc:'缺资源时用 4:1 银行交易或抽发展卡，最后点「✅ 结束回合」交给下家。',
          active:v => vis(v).phase === 'main', done:v => v.status === 'finished', match:/换1|发展卡|结束回合/ }
      ]
    },
    ticket_to_ride: {
      name: '车票之旅', tag: '北美铁路 · 目标路线', skin: 'ttr',
      rules: [
        '每回合二选一：抽 2 张车厢卡（明牌机车卡算抽 2 张），或占领 1 条铁路。',
        '占领路线需凑齐对应颜色车厢卡，机车卡可当任意颜色；路线长度=所需车厢数。',
        '完成目标卡连接两座城市可得额外分数，没完成则扣分。',
        '最长连续路线奖励 +10 分；任一玩家车厢剩 ≤2 节时进入最后一轮。',
        '终局总分最高者胜。教程局不计小白币。'
      ],
      steps: [
        { title:'抽车厢卡', desc:'点「🚂 抽 2 张车厢卡」或选明牌；抽到 🚂 机车卡可作万能牌，明牌机车会直接算 2 张。',
          active:v => v.status === 'playing' && !vis(v).myTickets,
          done:v => !!vis(v).myTickets, match:/抽 2 张|明牌抽/ },
        { title:'抽目标卡', desc:'点「🎫 抽目标卡」领取城市连线目标，尽量连起高分行程。',
          active:v => v.status === 'playing' && vis(v).myTickets && vis(v).myTickets.length < 2,
          done:v => vis(v).myTickets && vis(v).myTickets.length >= 2, match:/抽目标卡/ },
        { title:'占领铁路', desc:'凑够颜色后点「🛤️ 占领 城市—城市」，注意路线格数与得分。',
          active:v => v.status === 'playing', done:v => claimedRoutes(v) > 0, match:/占领/ },
        { title:'冲刺最长路线与终局', desc:'连续占领同一条线路可争 +10 分；对手车厢快用完时尽快收尾。',
          active:v => v.status === 'playing', done:v => v.status === 'finished', match:/占领|抽 2 张/ }
      ]
    },
    avalon: {
      name: '阿瓦隆', tag: '圆桌推理 · 隐藏阵营', skin: 'avalon',
      rules: [
        '好人（亚瑟阵营）：梅林、派西维尔、忠臣；坏人（莫德雷德阵营）：刺客、爪牙等。',
        '每晚阵营互认：梅林可见坏人（除莫德雷德），坏人互认身份，派西维尔见梅林与莫德雷德。',
        '队长提名队伍 → 全员投票，否决 5 次坏人直接获胜。',
        '任务队员秘密投成功/失败票；第 4 任务（7 人以上）需 2 张失败票才算失败。',
        '好人完成 3 个任务且梅林未被刺杀即胜；坏人赢 3 个任务或刺杀梅林即胜。教程局不计小白币。'
      ],
      steps: [
        { title:'确认身份与阵营', desc:'先看左侧身份卡：🔵好人要隐藏梅林、完成 3 个任务；🔴坏人要搞破坏并找出梅林刺杀。',
          active:v => v.status === 'playing' && !vis(v).myRole,
          done:v => !!vis(v).myRole, match:/提名方案/ },
        { title:'队长提名队伍', desc:'轮到你当队长时，从提名方案里选一支队伍，注意任务人数标记。',
          active:v => vis(v).phase === 'propose', done:v => vis(v).phase !== 'propose', match:/提名方案/ },
        { title:'组队投票', desc:'全员投赞成或反对；连续否决 5 次坏人直接获胜，别无脑否队。',
          active:v => vis(v).phase === 'vote', done:v => vis(v).phase !== 'vote', match:/赞成|反对/ },
        { title:'任务投成功/失败票', desc:'被选进队伍后投票：好人只能投「任务成功」，坏人视局势投「任务失败」。',
          active:v => vis(v).phase === 'quest', done:v => vis(v).phase !== 'quest', match:/任务成功|任务失败/ },
        { title:'终局刺杀梅林', desc:'好人赢 3 任务后，刺客可指认梅林；猜中则坏人翻盘，猜错好人胜。',
          active:v => vis(v).phase === 'assassinate', done:v => v.status === 'finished', match:/刺杀/ }
      ]
    },
    dark_forest: {
      name: '三体·黑暗森林', tag: '隐藏坐标 · 文明博弈', skin: 'df',
      rules: [
        '3-6 个文明，各持一组隐藏坐标（仅自己可见）；科技、工业、核心、掩体公开。',
        '每回合选一个行动：发展科技（上限 5）、扩张工业（上限 5）、构筑掩体（上限 3）或静默观测。',
        '探测：秘密获知一个文明的坐标，对方不会收到提示；这是只属于你的私密情报。',
        '广播：公开目标坐标，全宇宙都能打击它；但广播者的坐标也会同时暴露。',
        '打击：需科技≥2、工业≥1 且知道目标坐标，消耗 1 工业并暴露自己；目标科技高于你时被偏转，否则先由掩体吸收，再扣 1 点文明核心（共 2 点）。',
        '最后存活的文明获胜；第 10 轮结束按文明指数（核心×6 + 科技×2 + 工业 + 掩体×2）最高者获胜。教程局不计小白币。'
      ],
      steps: [
        { title:'先攀科技', desc:'开局科技只有 1，点「发展科技」升到 2——科技≥2 才有资格发动光粒打击。',
          active:v => vis(v).me && vis(v).me.tech < 2, done:v => vis(v).me && vis(v).me.tech >= 2, match:/发展科技/ },
        { title:'悄悄探测坐标', desc:'没有坐标就无法打击或广播。打开「行动」点「探测 某文明」，只有你知道结果。',
          active:v => vis(v).me && !(vis(v).me.known || []).length, done:v => vis(v).me && (vis(v).me.known || []).length > 0, match:/探测/ },
        { title:'积累工业与掩体', desc:'打击每次消耗 1 工业；低核心时点「构筑掩体」，每层掩体可挡下一次打击。',
          active:v => vis(v).me && vis(v).me.industry < 3, done:v => vis(v).me && (vis(v).me.industry >= 3 || vis(v).me.shield >= 1), match:/扩张工业|构筑掩体/ },
        { title:'广播或直接打击', desc:'坐标已知且科技足够时，点「打击 某文明」；打不过的高科技文明，可「广播」它坐标借刀杀人，但自己也会暴露。',
          active:v => vis(v).me && vis(v).me.tech >= 2, done:v => (vis(v).events || []).some(e => /广播|打击|摧毁/.test(e.text || '')), match:/广播|打击/ },
        { title:'成为最后的幸存者', desc:'隐藏自己、清除威胁；核心归零的文明将永远熄灭。',
          active:v => v.status === 'playing', done:v => v.status === 'finished', match:/打击|静默观测/ }
      ]
    },
    selftest: {
      name: '骰子工坊', tag: '三回合掷骰 · 快速上手', skin: 'lab',
      rules: [
        '2-4 人轮流掷骰，共 3 轮，点数即本轮得分。',
        '每人的 secret 字段只对自己可见，验证服务端隐藏信息脱敏。',
        '三轮总分最高者获胜，用来快速体验自动联机、AI 与实时语音。'
      ],
      steps: [
        { title:'掷骰开启回合', desc:'点「🎲 掷骰」，3D 骰子会翻转动画并结算点数。',
          active:v => v.status === 'playing', done:v => !!vis(v).lastRoll, match:/掷骰/ },
        { title:'观察回合与积分', desc:'看积分条确认轮次与领先者，AI 会由服务端自动接续。',
          active:v => v.status === 'playing', done:v => v.status === 'finished', match:/掷骰/ },
        { title:'结算与小白币', desc:'三轮结束自动结算；教程局不计小白币，正式对局获胜有奖励。',
          active:v => v.status === 'finished', done:v => v.status === 'finished', match:/掷骰/ }
      ]
    }
  };

  function vis(v) { return (v && v.visual) || {}; }
  function hasBuild(v) {
    const b = vis(v).buildings || {};
    return (b.roads || []).length + (b.settlements || []).length + (b.cities || []).length > 0;
  }
  function claimedRoutes(v) { return (vis(v).routes || []).filter(r => r.owner).length; }
  function coreHtml(v) { return window.renderVisual ? window.renderVisual(null, v) : ''; }
  function rawVisual(v) {
    // renderVisual 接受 DOM 元素，这里构造临时容器拿它的 HTML
    const tmp = document.createElement('div');
    if (window.renderVisual) window.renderVisual(tmp, v);
    return tmp.innerHTML;
  }

  function seatStrip(v, theme) {
    const ps = v.players || [];
    const gv = vis(v);
    const turnIdx = v.visual && (typeof v.visual.turn === 'number') ? v.visual.turn : -1;
    return `<div class="seat-strip ${theme}">${ps.map((p, i) => {
      const active = v.status === 'playing' && (typeof v.visual.turn === 'number' ? i === turnIdx : false);
      let extra = '';
      if (theme === 'catan' && gv.players) {
        const info = gv.players.find(x => x.username === p.username);
        if (info) extra = `<em class="seat-vp">${info.vp} 分</em>`;
      }
      if (theme === 'ddz' && gv.players) {
        const info = gv.players.find(x => x.name === p.name);
        if (info) extra = `<em class="seat-count">${info.count} 张</em>`;
      }
      return `<div class="seat-chip ${active ? 'turn' : ''} ${theme}">
        <span class="seat-dot c${i}"></span>
        <span class="seat-av">${p.isBot ? '🤖' : '👤'}</span>
        <span class="seat-name">${esc(p.name)}</span>${p.isBot ? '<em>AI</em>' : ''}${extra}</div>`;
    }).join('')}</div>`;
  }

  function frame(theme, inner, extra) {
    return `<div class="game-frame gf-${theme}">${inner}${extra || ''}</div>`;
  }

  function skinDdz(v) {
    return frame('ddz', `${seatStrip(v, 'ddz')}${rawVisual(v)}`);
  }
  function skinCatan(v) {
    return frame('catan', `${seatStrip(v, 'catan')}${rawVisual(v)}`);
  }
  function skinTtr(v) {
    return frame('ttr', `${seatStrip(v, 'ttr')}${rawVisual(v)}`);
  }
  function skinAvalon(v) {
    return frame('av', rawVisual(v));
  }
  function skinLab(v) {
    return frame('lab', rawVisual(v));
  }
  function skinDf(v) {
    return frame('df', rawVisual(v));
  }

  // ---------- 教程面板 ----------
  function tutorialHtml(v, tut) {
    const gameId = v && v.gameId;
    const m = META[gameId];
    if (!m) return '';
    const steps = m.steps.map((s, i) => {
      const done = !!(s.done && s.done(v));
      const active = !done && (!s.active || s.active(v));
      const cls = done ? 'done' : active ? 'active' : 'todo';
      return `<div class="tut-step ${cls}" data-step="${i}">
        <div class="tut-step-head"><span class="tut-num">${done ? '✓' : i + 1}</span><b>${esc(s.title)}</b></div>
        <p>${esc(s.desc)}</p></div>`;
    }).join('');
    const cur = m.steps.find(s => !s.done || !s.done(v)) || m.steps[m.steps.length - 1];
    const doneCount = m.steps.filter(s => s.done && s.done(v)).length;
    return `<div class="tut-wrap">
      <div class="tut-head"><div><span class="tut-tag">教程模式 · ${esc(m.name)}</span>
        <h3>${esc(m.tag)}</h3></div><button class="mini-btn" id="tut-close">✕</button></div>
      <div class="tut-progress"><div class="tut-progress-bar" style="width:${Math.round(doneCount / m.steps.length * 100)}%"></div>
        <span>${doneCount}/${m.steps.length} 步完成</span></div>
      <div class="tut-live"><b>👉 现在该做：</b>${esc(cur.desc)}</div>
      <div class="tut-steps">${steps}</div>
      <details class="tut-rules"><summary>📖 完整规则速查</summary>
        <ol>${m.rules.map(r => `<li>${esc(r)}</li>`).join('')}</ol></details>
      <div class="tut-actions">
        <button class="btn ghost" id="tut-restart">重开教程</button>
        <button class="btn ghost" id="tut-exit">退出教程房</button>
      </div>
    </div>`;
  }

  window.GameUI = {
    meta: gameId => META[gameId] || null,
    render(el, v) {
      if (!el) return;
      if (!v || !v.gameId || !META[v.gameId]) { el.className = 'visual-stage'; el.innerHTML = ''; return; }
      el.className = 'visual-stage gskin-' + META[v.gameId].skin;
      if (v.status === 'waiting') {
        el.innerHTML = `<div class="waiting-hero gskin-${META[v.gameId].skin}">
          <div class="waiting-emblem">${({ dou_dizhu:'🃏', catan:'🏝️', ticket_to_ride:'🚂', avalon:'🗡️', selftest:'🎲', dark_forest:'🌌' })[v.gameId] || '🎲'}</div>
          <h3>${esc(v.gameName)}</h3><p>${esc(META[v.gameId].tag)}</p>
          <div class="waiting-rule">${META[v.gameId].rules.slice(0, 2).map(r => esc(r)).join('<br>')}</div>
        </div>`;
        return;
      }
      const map = {
        dou_dizhu: skinDdz, catan: skinCatan, ticket_to_ride: skinTtr,
        avalon: skinAvalon, selftest: skinLab, dark_forest: skinDf
      };
      el.innerHTML = map[v.gameId](v);
    },
    tutorialHtml,
    highlightMatcher(v) {
      const m = META[v && v.gameId];
      if (!m) return null;
      const cur = m.steps.find(s => (!s.done || !s.done(v)) && (!s.active || s.active(v))) || m.steps[0];
      return cur && cur.match ? cur.match : null;
    }
  };
})();

'use strict';
// 背景星空粒子、按钮涟漪、数字滚动等通用动效
(function () {
  const canvas = document.getElementById('starfield');
  if (canvas) {
    const ctx = canvas.getContext('2d');
    let w = 0, h = 0, stars = [], raf = 0, mx = -999, my = -999;
    function resize() {
      w = canvas.width = window.innerWidth;
      h = canvas.height = window.innerHeight;
      stars = Array.from({ length: Math.min(120, Math.floor(w * h / 12000)) }, () => ({
        x: Math.random() * w, y: Math.random() * h,
        r: Math.random() * 1.6 + .3, vx: (Math.random() - .5) * .25, vy: (Math.random() - .5) * .25,
        a: Math.random(), da: (Math.random() - .5) * .02
      }));
    }
    resize();
    window.addEventListener('resize', resize);
    window.addEventListener('mousemove', e => { mx = e.clientX; my = e.clientY; });
    function frame() {
      ctx.clearRect(0, 0, w, h);
      for (const s of stars) {
        s.x = (s.x + s.vx + w) % w; s.y = (s.y + s.vy + h) % h;
        s.a = Math.max(.15, Math.min(1, s.a + s.da));
        if (s.a <= .15 || s.a >= 1) s.da *= -1;
        ctx.fillStyle = `rgba(160,220,255,${s.a})`;
        ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2); ctx.fill();
        const d = Math.hypot(s.x - mx, s.y - my);
        if (d < 130) {
          ctx.strokeStyle = `rgba(80,200,255,${(1 - d / 130) * .22})`;
          ctx.lineWidth = .6;
          ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(mx, my); ctx.stroke();
        }
      }
      raf = requestAnimationFrame(frame);
    }
    frame();
  }

  document.addEventListener('click', e => {
    const btn = e.target.closest('.btn');
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    const rip = document.createElement('span');
    rip.className = 'ripple';
    const size = Math.max(r.width, r.height);
    rip.style.width = rip.style.height = size + 'px';
    rip.style.left = (e.clientX - r.left - size / 2) + 'px';
    rip.style.top = (e.clientY - r.top - size / 2) + 'px';
    btn.appendChild(rip);
    setTimeout(() => rip.remove(), 600);
  });

  window.FX = {
    bumpCoin() {
      const el = document.getElementById('coin-count');
      if (!el) return;
      const pill = el.parentElement;
      pill.classList.remove('bump'); void pill.offsetWidth; pill.classList.add('bump');
    }
  };
})();

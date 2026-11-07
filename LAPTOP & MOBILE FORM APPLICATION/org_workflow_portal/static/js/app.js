/* ============================================================
   ORG WORKFLOW PORTAL - Front-end interactions
   Particle background, toasts, counters, responsive sidebar
   ============================================================ */

/* ---------------- Particle background (cursor-reactive) ---------------- */
(function () {
  const canvas = document.getElementById('particles');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let w, h, particles = [];
  const mouse = { x: -9999, y: -9999, active: false };
  const COUNT = Math.min(70, Math.max(26, Math.floor(window.innerWidth / 24)));

  function resize() {
    w = canvas.width = window.innerWidth;
    h = canvas.height = window.innerHeight;
  }
  function init() {
    particles = [];
    for (let i = 0; i < COUNT; i++) {
      particles.push({
        x: Math.random() * w,
        y: Math.random() * h,
        r: Math.random() * 2.2 + 0.6,
        vx: (Math.random() - 0.5) * 0.35,
        vy: (Math.random() - 0.5) * 0.35,
        a: Math.random() * 0.4 + 0.15
      });
    }
  }
  function draw() {
    ctx.clearRect(0, 0, w, h);
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];

      // gentle pull toward the pointer -> the field feels alive as you move
      if (mouse.active) {
        const dxm = mouse.x - p.x, dym = mouse.y - p.y;
        const dm = Math.sqrt(dxm * dxm + dym * dym);
        if (dm < 190 && dm > 0.001) {
          const f = (1 - dm / 190) * 0.055;
          p.vx += (dxm / dm) * f;
          p.vy += (dym / dm) * f;
        }
      }

      p.vx *= 0.995; p.vy *= 0.995;
      p.x += p.vx; p.y += p.vy;
      if (p.x < 0 || p.x > w) p.vx *= -1;
      if (p.y < 0 || p.y > h) p.vy *= -1;

      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(37, 99, 235,' + p.a + ')';
      ctx.fill();

      // connect nearby
      for (let j = i + 1; j < particles.length; j++) {
        const q = particles[j];
        const dx = p.x - q.x, dy = p.y - q.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist < 120) {
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(q.x, q.y);
          ctx.strokeStyle = 'rgba(99, 102, 241,' + (0.09 * (1 - dist / 120)) + ')';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }

      // thread to the pointer
      if (mouse.active) {
        const dx = p.x - mouse.x, dy = p.y - mouse.y;
        const dm = Math.sqrt(dx * dx + dy * dy);
        if (dm < 150) {
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(mouse.x, mouse.y);
          ctx.strokeStyle = 'rgba(124, 58, 237,' + (0.2 * (1 - dm / 150)) + ')';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }
    }
    requestAnimationFrame(draw);
  }
  resize(); init(); draw();
  window.addEventListener('resize', function () { resize(); init(); });
  if (!reduce) {
    window.addEventListener('mousemove', function (e) {
      mouse.x = e.clientX; mouse.y = e.clientY; mouse.active = true;
    }, { passive: true });
    window.addEventListener('mouseleave', function () { mouse.active = false; });
  }
})();

/* ---------------- Cursor-reactive aurora + glow ---------------- */
(function () {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const root = document.documentElement;
  const glow = document.getElementById('cursorGlow');
  let raf = null, lx = 0, ly = 0;

  window.addEventListener('mousemove', function (e) {
    lx = e.clientX; ly = e.clientY;
    if (document.body) document.body.classList.add('pointer-active');
    if (glow) {
      glow.style.setProperty('--cx', lx + 'px');
      glow.style.setProperty('--cy', ly + 'px');
    }
    if (reduce || raf) return;
    raf = requestAnimationFrame(function () {
      raf = null;
      root.style.setProperty('--px', ((lx / window.innerWidth) * 2 - 1).toFixed(3));
      root.style.setProperty('--py', ((ly / window.innerHeight) * 2 - 1).toFixed(3));
    });
  }, { passive: true });

  window.addEventListener('mouseleave', function () {
    if (document.body) document.body.classList.remove('pointer-active');
  });
})();

/* ---------------- Toast notifications ---------------- */
function showToast(message, type) {
  type = type || 'info';
  const wrap = document.getElementById('toastWrap');
  if (!wrap) return alert(message);
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  const color = type === 'success' ? '#10b981' : type === 'danger' ? '#ef4444' : type === 'warning' ? '#f59e0b' : '#3b82f6';
  el.innerHTML = '<span class="badge-dot" style="margin-top:.45rem;background:' + color + '"></span><div style="flex:1">' + message + '</div>';
  wrap.appendChild(el);
  setTimeout(function () {
    el.classList.add('hide');
    setTimeout(function () { el.remove(); }, 300);
  }, 5000);
}

document.addEventListener('DOMContentLoaded', function () {
  // auto-hide server-rendered toasts
  document.querySelectorAll('.toast[data-autohide]').forEach(function (t) {
    setTimeout(function () {
      t.classList.add('hide');
      setTimeout(function () { t.remove(); }, 300);
    }, 5200);
  });
});

/* ---------------- Mobile sidebar ---------------- */
document.addEventListener('DOMContentLoaded', function () {
  const btn = document.getElementById('menuToggle');
  const sidebar = document.getElementById('sidebar');
  const overlay = document.getElementById('overlay');
  if (btn && sidebar) {
    btn.addEventListener('click', function () {
      sidebar.classList.toggle('-translate-x-full');
      if (overlay) overlay.classList.toggle('hidden');
    });
  }
  if (overlay && sidebar) {
    overlay.addEventListener('click', function () {
      sidebar.classList.add('-translate-x-full');
      overlay.classList.add('hidden');
    });
  }
});

/* ---------------- Confirm destructive actions ---------------- */
document.addEventListener('click', function (e) {
  const el = e.target.closest('[data-confirm]');
  if (el && !confirm(el.getAttribute('data-confirm'))) e.preventDefault();
});

/* ---------------- Animated metric counters ---------------- */
document.addEventListener('DOMContentLoaded', function () {
  document.querySelectorAll('[data-count]').forEach(function (el) {
    const target = parseInt(el.getAttribute('data-count'), 10) || 0;
    let cur = 0;
    const step = Math.max(1, Math.floor(target / 30));
    const t = setInterval(function () {
      cur += step;
      if (cur >= target) { cur = target; clearInterval(t); }
      el.textContent = cur;
    }, 28);
  });
});

/* ---------------- Digital form tiles: 3D tilt + click-to-open ---------------- */
document.addEventListener('DOMContentLoaded', function () {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.querySelectorAll('form.form-tile').forEach(function (tile) {
    // whole tile is clickable (the CTA button submits on its own)
    tile.addEventListener('click', function (e) {
      if (e.target.closest('button')) return;
      tile.submit();
    });
    if (reduce) return;
    tile.addEventListener('mousemove', function (e) {
      const r = tile.getBoundingClientRect();
      const px = (e.clientX - r.left) / r.width - 0.5;
      const py = (e.clientY - r.top) / r.height - 0.5;
      tile.style.transform = 'perspective(900px) translateY(-6px) rotateX(' + (-py * 6).toFixed(2) +
                             'deg) rotateY(' + (px * 8).toFixed(2) + 'deg)';
    });
    tile.addEventListener('mouseleave', function () { tile.style.transform = ''; });
  });
});

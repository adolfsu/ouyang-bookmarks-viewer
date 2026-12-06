// 动效工具：解密乱码、数字滚动、解锁粒子爆发、卡片 3D 倾斜、光标光晕
const GLYPHS = '▓▒░<>/\\[]{}=+*^?#01ABCDEFXYZ欧阳藏夹密钥';

export const quiet = () => document.documentElement.classList.contains('quiet');
export const lite = () => document.documentElement.classList.contains('lite');

/** 文字从乱码逐字「解密」成目标文本；同一元素再次调用会打断上一次 */
export function scramble(el, text, duration = 1100) {
  const id = el._scr = (el._scr || 0) + 1;
  if (quiet()) { el.textContent = text; return Promise.resolve(); }
  return new Promise(resolve => {
    const start = performance.now(), chars = [...text];
    const tick = now => {
      if (el._scr !== id) { resolve(); return; }
      const p = Math.min(1, (now - start) / duration);
      const done = Math.floor(p * chars.length);
      el.textContent = chars.map((c, i) => (i < done || c === ' ') ? c : GLYPHS[(Math.random() * GLYPHS.length) | 0]).join('');
      if (p < 1) requestAnimationFrame(tick); else { el.textContent = text; resolve(); }
    };
    requestAnimationFrame(tick);
  });
}

/** 数字从 0 滚到目标值 */
export function countUp(el, to, duration = 1400) {
  if (quiet()) { el.textContent = to; return; }
  const start = performance.now();
  const tick = now => {
    const p = Math.min(1, (now - start) / duration), e = 1 - Math.pow(1 - p, 4);
    el.textContent = Math.round(to * e);
    if (p < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/** 解锁特效：粒子从四周吸入光环，汇聚后炸开成冲击波。返回在「炸开」那一刻 resolve 的 Promise */
export function burst(canvas, cx, cy) {
  if (quiet()) return Promise.resolve();
  const dpr = Math.min(devicePixelRatio || 1, 2), W = innerWidth, H = innerHeight;
  canvas.width = W * dpr; canvas.height = H * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const COLORS = ['#C4B5FD', '#22D3EE', '#F0ABFC', '#8B5CF6', '#FFFFFF'];
  const R = Math.hypot(W, H) * .6;
  const ps = Array.from({ length: lite() ? 110 : 240 }, () => {
    const a = Math.random() * Math.PI * 2, d = R * (.6 + Math.random() * .6);
    return { x: cx + Math.cos(a) * d, y: cy + Math.sin(a) * d, vx: 0, vy: 0, a, s: 1 + Math.random() * 2.2,
      c: COLORS[(Math.random() * COLORS.length) | 0], delay: Math.random() * 260 };
  });
  const IMPLODE = 900, EXPLODE = 1100;
  return new Promise(resolve => {
    const start = performance.now();
    let exploded = false;
    const frame = now => {
      const t = now - start;
      ctx.globalCompositeOperation = 'source-over';
      ctx.clearRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'lighter';
      if (t < IMPLODE) {
        for (const p of ps) {
          if (t < p.delay) continue;
          const dx = cx - p.x, dy = cy - p.y, dist = Math.hypot(dx, dy) || 1;
          const pull = .0016 * (t - p.delay);
          p.vx += dx / dist * pull * 6 - dy / dist * .25; p.vy += dy / dist * pull * 6 + dx / dist * .25;
          p.vx *= .9; p.vy *= .9;
          const ox = p.x, oy = p.y;
          p.x += p.vx; p.y += p.vy;
          if (Math.hypot(cx - p.x, cy - p.y) < 8) { p.x = cx; p.y = cy; }
          ctx.strokeStyle = p.c; ctx.lineWidth = p.s; ctx.globalAlpha = .85;
          ctx.beginPath(); ctx.moveTo(ox - p.vx * 2, oy - p.vy * 2); ctx.lineTo(p.x, p.y); ctx.stroke();
        }
      } else {
        if (!exploded) {
          exploded = true; resolve();
          for (const p of ps) { const sp = 6 + Math.random() * 18; p.x = cx; p.y = cy; p.vx = Math.cos(p.a) * sp; p.vy = Math.sin(p.a) * sp; }
        }
        const k = Math.min(1, (t - IMPLODE) / EXPLODE);   // 掉帧时 t 可能越过终点，夹住避免半径为负
        // 冲击波环
        ctx.globalAlpha = Math.max(0, 1 - k) * .9;
        ctx.strokeStyle = '#E9D5FF'; ctx.lineWidth = 3 * (1 - k) + .5;
        ctx.beginPath(); ctx.arc(cx, cy, k * R * 1.1, 0, Math.PI * 2); ctx.stroke();
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, 260 * (1 - k * .5));
        g.addColorStop(0, `rgba(255,255,255,${.75 * (1 - k)})`); g.addColorStop(1, 'rgba(139,92,246,0)');
        ctx.globalAlpha = 1; ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
        for (const p of ps) {
          p.vx *= .955; p.vy *= .955; p.x += p.vx; p.y += p.vy;
          ctx.globalAlpha = Math.max(0, 1 - k);
          ctx.fillStyle = p.c; ctx.beginPath(); ctx.arc(p.x, p.y, p.s * (1.4 - k), 0, Math.PI * 2); ctx.fill();
        }
      }
      if (t < IMPLODE + EXPLODE) requestAnimationFrame(frame);
      else ctx.clearRect(0, 0, W, H);
    };
    requestAnimationFrame(frame);
  });
}

/** 卡片 3D 倾斜 + 聚光位置（事件委托，只在精确指针设备上启用） */
export function bindTilt(root) {
  if (!matchMedia('(pointer: fine)').matches) return;
  let cur = null;
  root.addEventListener('pointermove', e => {
    const card = e.target.closest('.card');
    if (cur && cur !== card) reset(cur);
    cur = card;
    if (!card) return;
    const r = card.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    card.style.setProperty('--mx', x * 100 + '%');
    card.style.setProperty('--my', y * 100 + '%');
    if (quiet()) return;
    card.classList.add('tilting');
    card.style.setProperty('--rx', ((.5 - y) * 10).toFixed(2) + 'deg');
    card.style.setProperty('--ry', ((x - .5) * 12).toFixed(2) + 'deg');
  });
  root.addEventListener('pointerleave', () => { if (cur) reset(cur); cur = null; });
  function reset(c) { c.classList.remove('tilting'); c.style.setProperty('--rx', '0deg'); c.style.setProperty('--ry', '0deg'); }
}

/** 跟随光标的柔光（带缓动） */
export function cursorGlow(el) {
  if (!matchMedia('(pointer: fine)').matches) return;
  let x = innerWidth / 2, y = innerHeight / 2, tx = x, ty = y;
  addEventListener('pointermove', e => { tx = e.clientX; ty = e.clientY; el.classList.add('on'); }, { passive: true });
  document.addEventListener('pointerleave', () => el.classList.remove('on'));
  const loop = () => { x += (tx - x) * .12; y += (ty - y) * .12; el.style.transform = `translate3d(${x}px,${y}px,0)`; requestAnimationFrame(loop); };
  loop();
}

/** 由字符串哈希出固定色相：同一网站永远同一颜色，集中在紫—青—粉区间 */
export function hueOf(s) {
  let h = 0;
  for (const ch of String(s)) h = (h * 31 + ch.codePointAt(0)) % 9973;
  const PALETTE = [262, 280, 300, 322, 190, 205, 172, 245];
  return PALETTE[h % PALETTE.length];
}

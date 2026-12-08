// 动效工具：解密乱码、数字滚动、解锁粒子爆发、卡片 3D 倾斜、光标光晕
// 性能优化：光标光晕按需唤醒（静止零 rAF）；倾斜合帧并缓存卡片 rect；
// 爆发粒子按色合批绘制并在结束后释放画布显存；乱码与数字滚动跳过冗余 DOM 写入。
const GLYPHS = '▓▒░<>/\\[]{}=+*^?#01ABCDEFXYZ欧阳藏夹密钥';
const PI2 = Math.PI * 2;

export const quiet = () => document.documentElement.classList.contains('quiet');
export const lite = () => document.documentElement.classList.contains('lite');

/** 文字从乱码逐字「解密」成目标文本；同一元素再次调用会打断上一次 */
export function scramble(el, text, duration = 1100) {
  const id = el._scr = (el._scr || 0) + 1;
  if (quiet()) { el.textContent = text; return Promise.resolve(); }
  return new Promise(resolve => {
    const start = performance.now(), chars = [...text];
    let lastDraw = 0;
    const tick = now => {
      if (el._scr !== id) { resolve(); return; }
      const p = Math.min(1, (now - start) / duration);
      if (p < 1) {
        if (now - lastDraw >= 32) {
          lastDraw = now;
          const done = Math.floor(p * chars.length);
          let out = '';
          for (let i = 0; i < chars.length; i++) {
            const c = chars[i];
            out += (i < done || c === ' ') ? c : GLYPHS[(Math.random() * GLYPHS.length) | 0];
          }
          el.textContent = out;
        }
        requestAnimationFrame(tick);
      } else {
        el.textContent = text;
        resolve();
      }
    };
    requestAnimationFrame(tick);
  });
}

/** 停止正在进行的数字滚动，避免覆盖后续刷新写入的统计值 */
export function stopCountUp(el) {
  if (el) el._cnt = (el._cnt || 0) + 1;
}

/** 数字从 0 滚到目标值 */
export function countUp(el, to, duration = 1400) {
  const id = el._cnt = (el._cnt || 0) + 1;
  if (quiet()) { el.textContent = to; return; }
  const start = performance.now();
  let lastVal = -1;
  const tick = now => {
    if (el._cnt !== id) return;
    const p = Math.min(1, (now - start) / duration), e = 1 - Math.pow(1 - p, 4);
    const val = Math.round(to * e);
    if (val !== lastVal) { lastVal = val; el.textContent = val; }
    if (p < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/** 解锁特效：粒子从四周吸入光环，汇聚后炸开成冲击波。返回在「炸开」那一刻 resolve 的 Promise */
export function burst(canvas, cx, cy) {
  if (quiet()) return Promise.resolve();
  const isLite = lite();
  const dpr = Math.min(devicePixelRatio || 1, isLite ? 1.25 : 1.75), W = innerWidth, H = innerHeight;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  const ctx = canvas.getContext('2d', { alpha: true, desynchronized: true });
  ctx.scale(dpr, dpr);

  const COLORS = ['#C4B5FD', '#22D3EE', '#F0ABFC', '#8B5CF6', '#FFFFFF'];
  const R = Math.hypot(W, H) * .6;
  const count = isLite ? 100 : 220;
  // 按颜色分桶，把 200+ 次独立 draw call 合并为 5~10 次
  const buckets = COLORS.map(() => []);
  const ps = [];
  for (let i = 0; i < count; i++) {
    const a = Math.random() * PI2, d = R * (.6 + Math.random() * .6);
    const ci = (Math.random() * COLORS.length) | 0;
    const p = {
      x: cx + Math.cos(a) * d, y: cy + Math.sin(a) * d, vx: 0, vy: 0, a,
      s: 1 + Math.random() * 2.2,
      delay: Math.random() * 260
    };
    ps.push(p);
    buckets[ci].push(p);
  }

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
        ctx.globalAlpha = .85;
        ctx.lineWidth = 2;
        for (let ci = 0; ci < buckets.length; ci++) {
          const list = buckets[ci];
          ctx.strokeStyle = COLORS[ci];
          ctx.beginPath();
          for (let j = 0; j < list.length; j++) {
            const p = list[j];
            if (t < p.delay) continue;
            const dx = cx - p.x, dy = cy - p.y, dist = Math.hypot(dx, dy) || 1;
            const pull = .0016 * (t - p.delay);
            p.vx += dx / dist * pull * 6 - dy / dist * .25;
            p.vy += dy / dist * pull * 6 + dx / dist * .25;
            p.vx *= .9; p.vy *= .9;
            const ox = p.x, oy = p.y;
            p.x += p.vx; p.y += p.vy;
            if (Math.hypot(cx - p.x, cy - p.y) < 8) { p.x = cx; p.y = cy; }
            ctx.moveTo(ox - p.vx * 2, oy - p.vy * 2);
            ctx.lineTo(p.x, p.y);
          }
          ctx.stroke();
        }
      } else {
        if (!exploded) {
          exploded = true; resolve();
          for (let i = 0; i < ps.length; i++) {
            const p = ps[i], sp = 6 + Math.random() * 18;
            p.x = cx; p.y = cy; p.vx = Math.cos(p.a) * sp; p.vy = Math.sin(p.a) * sp;
          }
        }
        const k = Math.min(1, (t - IMPLODE) / EXPLODE);
        const alpha = Math.max(0, 1 - k);
        // 冲击波环
        ctx.globalAlpha = alpha * .9;
        ctx.strokeStyle = '#E9D5FF'; ctx.lineWidth = 3 * alpha + .5;
        ctx.beginPath(); ctx.arc(cx, cy, k * R * 1.1, 0, PI2); ctx.stroke();
        // 仅在渐变包围盒内填充，避免全屏混合过度绘制
        const gradR = 260 * (1 - k * .5);
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, gradR);
        g.addColorStop(0, `rgba(255,255,255,${.75 * alpha})`);
        g.addColorStop(1, 'rgba(139,92,246,0)');
        ctx.globalAlpha = 1; ctx.fillStyle = g;
        ctx.fillRect(cx - gradR, cy - gradR, gradR * 2, gradR * 2);
        // 粒子按色合批填充
        ctx.globalAlpha = alpha;
        const scale = 1.4 - k;
        for (let ci = 0; ci < buckets.length; ci++) {
          const list = buckets[ci];
          ctx.fillStyle = COLORS[ci];
          ctx.beginPath();
          for (let j = 0; j < list.length; j++) {
            const p = list[j];
            p.vx *= .955; p.vy *= .955; p.x += p.vx; p.y += p.vy;
            const rad = p.s * scale;
            ctx.moveTo(p.x + rad, p.y);
            ctx.arc(p.x, p.y, rad, 0, PI2);
          }
          ctx.fill();
        }
      }
      if (t < IMPLODE + EXPLODE) {
        requestAnimationFrame(frame);
      } else {
        ctx.clearRect(0, 0, W, H);
        // 动画结束后立刻释放全屏画布 GPU 显存
        canvas.width = 0;
        canvas.height = 0;
      }
    };
    requestAnimationFrame(frame);
  });
}

/** 卡片 3D 倾斜 + 聚光位置（事件委托，合帧执行并缓存包围盒，只在桌面精确指针设备启用） */
export function bindTilt(root) {
  if (!matchMedia('(hover: hover) and (pointer: fine)').matches) return;
  let cur = null, rect = null, raf = 0, mx = 0, my = 0;

  function reset(c) {
    c.classList.remove('tilting');
    c.style.setProperty('--rx', '0deg');
    c.style.setProperty('--ry', '0deg');
  }

  function flush() {
    raf = 0;
    if (!cur || !cur.isConnected) { cur = null; rect = null; return; }
    if (!rect) rect = cur.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = (mx - rect.left) / rect.width, y = (my - rect.top) / rect.height;
    cur.style.setProperty('--mx', (x * 100).toFixed(1) + '%');
    cur.style.setProperty('--my', (y * 100).toFixed(1) + '%');
    if (quiet()) return;
    cur.classList.add('tilting');
    cur.style.setProperty('--rx', ((.5 - y) * 10).toFixed(2) + 'deg');
    cur.style.setProperty('--ry', ((x - .5) * 12).toFixed(2) + 'deg');
  }

  root.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') return;
    const card = e.target.closest('.card');
    if (cur !== card) {
      if (cur) reset(cur);
      cur = card;
      rect = card ? card.getBoundingClientRect() : null;
    }
    if (!card) return;
    mx = e.clientX; my = e.clientY;
    if (!raf) raf = requestAnimationFrame(flush);
  }, { passive: true });

  root.addEventListener('pointerleave', () => {
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    if (cur) reset(cur);
    cur = null; rect = null;
  });

  const invalidate = () => { rect = null; };
  addEventListener('scroll', invalidate, { passive: true });
  addEventListener('resize', invalidate, { passive: true });
}

/** 跟随光标的柔光（按需唤醒 rAF，静止后自动停帧，零后台 CPU 消耗） */
export function cursorGlow(el) {
  if (!matchMedia('(hover: hover) and (pointer: fine)').matches) return;
  let x = innerWidth / 2, y = innerHeight / 2, tx = x, ty = y;
  let raf = 0, last = 0, active = false;

  function step(now) {
    raf = 0;
    if (!active || quiet() || document.hidden) return;
    const dt = last ? Math.min(now - last, 64) : 16.6667;
    last = now;
    const alpha = 1 - Math.pow(.88, dt / 16.6667);
    x += (tx - x) * alpha;
    y += (ty - y) * alpha;
    if (Math.abs(tx - x) < .25 && Math.abs(ty - y) < .25) {
      x = tx; y = ty;
      el.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0)`;
      return; // 已追上目标，停止 rAF 空转
    }
    el.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0)`;
    raf = requestAnimationFrame(step);
  }

  function wake() {
    if (raf || !active || quiet() || document.hidden) return;
    last = 0;
    raf = requestAnimationFrame(step);
  }

  addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') return;
    tx = e.clientX; ty = e.clientY;
    if (!active) {
      active = true;
      x = tx; y = ty;
      el.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0)`;
      el.classList.add('on');
      return;
    }
    wake();
  }, { passive: true });

  document.addEventListener('pointerleave', () => {
    active = false;
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    el.classList.remove('on');
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && raf) { cancelAnimationFrame(raf); raf = 0; }
  });
}

/** 由字符串哈希出固定色相：同一网站永远同一颜色，集中在紫—青—粉区间 */
const PALETTE = [262, 280, 300, 322, 190, 205, 172, 245];
export function hueOf(s) {
  let h = 0;
  const str = String(s);
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) % 9973;
  return PALETTE[h % PALETTE.length];
}

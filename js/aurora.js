// 极光背景：域扭曲 fbm 片元着色器
// 性能优化：256×256 硬件双线性噪声纹理替代每像素百次 sin()；无分支定长循环；
// 禁用深度/模板缓冲；按画质上限缩放像素预算；滚动/弹窗/切后台零唤醒零绘制。
const VERT = `attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}`;

function makeFrag(oct) {
  const norm = ((1 - Math.pow(.5, 5)) / (1 - Math.pow(.5, oct))).toFixed(5);
  return `
precision mediump float;
uniform sampler2D uNoise;
uniform vec2 uRes;
uniform float uTime;
uniform vec2 uMouse;
uniform float uBoost;
float noise(vec2 p){
  vec2 i=floor(p),f=fract(p),u=f*f*(3.-2.*f);
  return texture2D(uNoise,(i+u+.5)*(1./256.)).r;
}
float fbm(vec2 p){
  float v=0.,a=.5;
  mat2 m=mat2(1.6,1.2,-1.2,1.6);
  for(int i=0;i<${oct};i++){v+=a*noise(p);p=m*p;a*=.5;}
  return v*${norm};
}
void main(){
  vec2 p=(gl_FragCoord.xy-.5*uRes)/uRes.y;
  float t=uTime*.045;
  vec2 m=(uMouse-.5)*vec2(uRes.x/uRes.y,1.);
  p+=m*.08;
  vec2 q=vec2(fbm(p*1.3+t),fbm(p*1.3-t+3.1));
  vec2 r=vec2(fbm(p*1.7+2.*q+vec2(1.7,9.2)+t*1.3),fbm(p*1.7+2.*q+vec2(8.3,2.8)-t));
  float f=fbm(p*1.1+2.4*r);
  float curtain=.55+.45*sin(p.x*3.2+r.y*4.+t*6.);
  vec3 deep=vec3(.025,.008,.07);
  vec3 violet=vec3(.50,.22,.98),cyan=vec3(.10,.78,.93),pink=vec3(.96,.35,.72);
  vec3 col=mix(deep,violet,clamp(f*f*2.1,0.,1.));
  col=mix(col,cyan,clamp(length(q)*.95-.42,0.,1.)*.8*curtain);
  col=mix(col,pink,clamp(r.x*r.x*1.5-.3,0.,1.)*.6);
  col*=.22+.85*f*curtain;
  float glow=exp(-3.*length(p-m));
  col+=glow*vec3(.25,.12,.45)*.35;
  col*=smoothstep(1.5,.15,length(p*vec2(.75,1.05)));
  col+=uBoost*(vec3(.6,.45,1.)*f+.15);
  gl_FragColor=vec4(col,1.);
}`;
}

// 生成 256×256 单通道可平铺随机噪声表（64KB，常驻 GPU L1 纹理缓存）
function makeNoiseBytes() {
  const bytes = new Uint8Array(256 * 256);
  let s = 0x9E3779B9;
  for (let i = 0; i < bytes.length; i++) {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    bytes[i] = ((t ^ (t >>> 14)) >>> 24) & 255;
  }
  return bytes;
}

export function startAurora(canvas) {
  const opts = { antialias: false, alpha: false, depth: false, stencil: false, preserveDrawingBuffer: false, powerPreference: 'low-power' };
  const gl = canvas.getContext('webgl', opts);
  if (!gl) { document.documentElement.classList.add('no-gl'); return null; }

  const noiseBytes = makeNoiseBytes();
  const progs = {};
  let cur = null, vbuf = null, tex = null, contextLost = false;

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  }

  function getProgram(oct) {
    if (progs[oct]) return progs[oct];
    const vs = compile(gl.VERTEX_SHADER, VERT);
    const fs = compile(gl.FRAGMENT_SHADER, makeFrag(oct));
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog);
      return null;
    }
    const u = name => gl.getUniformLocation(prog, name);
    const entry = {
      prog,
      loc: gl.getAttribLocation(prog, 'p'),
      uNoise: u('uNoise'), uRes: u('uRes'), uTime: u('uTime'), uMouse: u('uMouse'), uBoost: u('uBoost')
    };
    progs[oct] = entry;
    return entry;
  }

  function setupGL() {
    for (const k of Object.keys(progs)) delete progs[k];
    vbuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);

    tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, 256, 256, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, noiseBytes);

    return useQuality();
  }

  const mouse = { x: .5, y: .6, tx: .5, ty: .6 };
  let boost = 0, running = true, paused = false, scrolling = false;
  let lite = false, raf = 0, timer = 0, scrollTimer = 0, resizeTimer = 0;
  let elapsed = 20, lastFrame = performance.now();
  let vw = innerWidth, vh = innerHeight, lastResizeW = 0, lastResizeH = 0;

  function useQuality() {
    if (contextLost) return false;
    const entry = getProgram(lite ? 3 : 5);
    if (!entry) { document.documentElement.classList.add('no-gl'); return false; }
    cur = entry;
    gl.useProgram(cur.prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbuf);
    gl.enableVertexAttribArray(cur.loc);
    gl.vertexAttribPointer(cur.loc, 2, gl.FLOAT, false, 0, 0);
    gl.uniform1i(cur.uNoise, 0);
    return true;
  }

  function resize(force = false) {
    if (contextLost) return;
    vw = innerWidth; vh = innerHeight;
    // 移动端滚动时地址栏显隐仅改变少量高度，跳过重建 WebGL 表面以防掉帧
    if (!force && lastResizeW === vw && Math.abs(lastResizeH - vh) < 120) return;
    lastResizeW = vw; lastResizeH = vh;
    const maxPx = lite ? 12000 : 48000;
    const baseScale = lite ? .20 : .28;
    const scale = Math.min(baseScale, Math.sqrt(maxPx / Math.max(1, vw * vh)));
    canvas.width = Math.max(48, Math.round(vw * scale));
    canvas.height = Math.max(48, Math.round(vh * scale));
    gl.viewport(0, 0, canvas.width, canvas.height);
    draw(0);
  }

  function canAnimate() {
    return !contextLost && running && !paused && !document.hidden && (!scrolling || boost > .02);
  }

  function stopLoop() {
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    if (timer) { clearTimeout(timer); timer = 0; }
  }

  function scheduleNext() {
    if (!canAnimate() || raf || timer) return;
    // 闪光爆发时满帧，常态按极光缓慢流速限频（full ~30fps / lite ~20fps）以大幅减少主线程唤醒
    if (boost > .02) {
      raf = requestAnimationFrame(tick);
    } else {
      const wait = lite ? 46 : 30;
      timer = setTimeout(() => {
        timer = 0;
        if (canAnimate() && !raf) raf = requestAnimationFrame(tick);
      }, wait);
    }
  }

  function draw(dtMs) {
    if (!cur || contextLost) return;
    const steps = dtMs > 0 ? Math.min(dtMs, 100) / 16.6667 : 0;
    if (steps > 0) {
      const mAlpha = 1 - Math.pow(.96, steps);
      mouse.x += (mouse.tx - mouse.x) * mAlpha;
      mouse.y += (mouse.ty - mouse.y) * mAlpha;
      if (boost > .001) boost *= Math.pow(.94, steps);
      else boost = 0;
      elapsed += Math.min(dtMs, 100) / 1000;
    }
    gl.uniform2f(cur.uRes, canvas.width, canvas.height);
    gl.uniform1f(cur.uTime, elapsed);
    gl.uniform2f(cur.uMouse, mouse.x, mouse.y);
    gl.uniform1f(cur.uBoost, boost);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function tick(now) {
    raf = 0;
    if (!canAnimate()) return;
    const dt = now - lastFrame;
    lastFrame = now;
    draw(dt);
    scheduleNext();
  }

  function wake() {
    if (!canAnimate()) { stopLoop(); return; }
    lastFrame = performance.now();
    if (!raf && !timer) raf = requestAnimationFrame(tick);
  }

  if (!setupGL()) return null;

  addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => resize(false), 150);
  }, { passive: true });

  addEventListener('scroll', () => {
    if (boost <= .02) {
      scrolling = true;
      stopLoop();
    }
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      scrolling = false;
      wake();
    }, 180);
  }, { passive: true });

  addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') return;
    mouse.tx = e.clientX / (vw || 1);
    mouse.ty = 1 - e.clientY / (vh || 1);
  }, { passive: true });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopLoop();
    else wake();
  });

  canvas.addEventListener('webglcontextlost', e => {
    e.preventDefault();
    contextLost = true;
    stopLoop();
    document.documentElement.classList.add('no-gl');
  });

  canvas.addEventListener('webglcontextrestored', () => {
    contextLost = false;
    document.documentElement.classList.remove('no-gl');
    if (setupGL()) { resize(true); wake(); }
  });

  resize(true);
  draw(0);
  wake();

  return {
    flash(v = 1) {
      boost = Math.max(boost, v);
      if (running && !contextLost) {
        scrolling = false;
        stopLoop();
        wake();
      }
    },
    setLite(on) {
      if (on === lite) return;
      lite = on;
      if (useQuality()) resize(true);
    },
    setPaused(on) {
      if (on === paused) return;
      paused = on;
      if (paused) stopLoop();
      else wake();
    },
    setRunning(on) {
      if (on === running) return;
      running = on;
      if (on) wake();
      else { stopLoop(); boost = 0; draw(0); }
    }
  };
}

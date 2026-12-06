// 极光背景：一个全屏片元着色器（域扭曲 fbm 噪声），低分辨率渲染后由 CSS 放大，开销很小
const VERT = `attribute vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }`;
const FRAG = `
precision mediump float;
uniform vec2 uRes; uniform float uTime; uniform vec2 uMouse; uniform float uBoost; uniform float uOct; uniform float uNorm;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1., 0.)), u.x), mix(hash(i + vec2(0., 1.)), hash(i + vec2(1., 1.)), u.x), u.y);
}
float fbm(vec2 p){
  float v = 0., a = .5; mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < 5; i++) { if (float(i) >= uOct) break; v += a * noise(p); p = m * p; a *= .5; }
  return v * uNorm;   // 少算几层时按振幅总和补偿，亮度不变
}
void main(){
  vec2 p = (gl_FragCoord.xy - .5 * uRes) / uRes.y;
  float t = uTime * .045;
  vec2 m = (uMouse - .5) * vec2(uRes.x / uRes.y, 1.);
  p += m * .08;
  vec2 q = vec2(fbm(p * 1.3 + t), fbm(p * 1.3 - t + 3.1));
  vec2 r = vec2(fbm(p * 1.7 + 2. * q + vec2(1.7, 9.2) + t * 1.3), fbm(p * 1.7 + 2. * q + vec2(8.3, 2.8) - t));
  float f = fbm(p * 1.1 + 2.4 * r);
  // 竖向帘幕：让颜色像极光一样成带状
  float curtain = .55 + .45 * sin(p.x * 3.2 + r.y * 4. + t * 6.);
  vec3 deep = vec3(.025, .008, .07);
  vec3 violet = vec3(.50, .22, .98), cyan = vec3(.10, .78, .93), pink = vec3(.96, .35, .72);
  vec3 col = mix(deep, violet, clamp(f * f * 2.1, 0., 1.));
  col = mix(col, cyan, clamp(length(q) * .95 - .42, 0., 1.) * .8 * curtain);
  col = mix(col, pink, clamp(r.x * r.x * 1.5 - .3, 0., 1.) * .6);
  col *= .22 + .85 * f * curtain;
  float glow = exp(-3. * length(p - m));
  col += glow * vec3(.25, .12, .45) * .35;
  col *= smoothstep(1.5, .15, length(p * vec2(.75, 1.05)));
  col += uBoost * (vec3(.6, .45, 1.) * f + .15);
  gl_FragColor = vec4(col, 1.);
}`;

export function startAurora(canvas) {
  const gl = canvas.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'low-power' });
  if (!gl) { document.documentElement.classList.add('no-gl'); return null; }
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { document.documentElement.classList.add('no-gl'); return null; }
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'p');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const u = name => gl.getUniformLocation(prog, name);
  const uRes = u('uRes'), uTime = u('uTime'), uMouse = u('uMouse'), uBoost = u('uBoost'), uOct = u('uOct'), uNorm = u('uNorm');

  // 全效：35% 分辨率、5 层噪声、跟随刷新率；流畅：25% 分辨率、3 层噪声、最高 30fps，页面滚动时暂停作画
  const mouse = { x: .5, y: .6, tx: .5, ty: .6 };
  let boost = 0, running = true, raf = 0, t0 = performance.now(), frozenAt = 0;
  let lite = false, lastDraw = 0, scrollAt = 0;
  function applyQuality() {
    const oct = lite ? 3 : 5;
    gl.uniform1f(uOct, oct);
    gl.uniform1f(uNorm, (1 - Math.pow(.5, 5)) / (1 - Math.pow(.5, oct)));
  }

  function resize() {
    const scale = lite ? .25 : .35;
    canvas.width = Math.max(2, Math.round(innerWidth * scale));
    canvas.height = Math.max(2, Math.round(innerHeight * scale));
    gl.viewport(0, 0, canvas.width, canvas.height);
    if (!running) draw(frozenAt);
  }
  function draw(time) {
    mouse.x += (mouse.tx - mouse.x) * .04;
    mouse.y += (mouse.ty - mouse.y) * .04;
    boost *= .94;
    gl.uniform2f(uRes, canvas.width, canvas.height);
    gl.uniform1f(uTime, time);
    gl.uniform2f(uMouse, mouse.x, mouse.y);
    gl.uniform1f(uBoost, boost);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  function loop(now) {
    raf = requestAnimationFrame(loop);
    if (lite && (now - lastDraw < 31 || (now - scrollAt < 160 && boost < .02))) return;
    lastDraw = now;
    draw((now - t0) / 1000 + 20);
  }
  addEventListener('resize', resize);
  addEventListener('scroll', () => { scrollAt = performance.now(); }, { passive: true });
  addEventListener('pointermove', e => { mouse.tx = e.clientX / innerWidth; mouse.ty = 1 - e.clientY / innerHeight; }, { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancelAnimationFrame(raf);
    else if (running) raf = requestAnimationFrame(loop);
  });
  applyQuality();
  resize();
  raf = requestAnimationFrame(loop);

  return {
    flash(v = 1) { boost = v; },
    setLite(on) {
      if (on === lite) return;
      lite = on; applyQuality(); resize();
    },
    setRunning(on) {
      if (on === running) return;
      running = on;
      if (on) { t0 = performance.now() - (frozenAt - 20) * 1000; raf = requestAnimationFrame(loop); }
      else { cancelAnimationFrame(raf); frozenAt = (performance.now() - t0) / 1000 + 20; boost = 0; draw(frozenAt); }
    }
  };
}

/* MUSÉE 2046 — endless zoom engine (WebGL2, single pass) */
(function () {
  const VS = `#version 300 es
void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0.,1.);}`;

  const FS = `#version 300 es
precision highp float;
uniform vec2 uRes; uniform float uS0,uE1,uE2,uA1,uA2,uTime;
uniform sampler2D uLo0,uHi0,uLo1,uHi1,uLo2,uHi2;
uniform vec4 uP[3]; uniform vec4 uQ[3]; uniform vec4 uW[3];
out vec4 o;
vec3 tap(sampler2D s,vec2 uv,float lod,float sh,float tx){
  vec3 c=textureLod(s,uv,lod).rgb;
  if(sh>0.001){
    vec3 a=textureLod(s,uv+vec2(tx,0.),0.).rgb,b=textureLod(s,uv-vec2(tx,0.),0.).rgb,
         d=textureLod(s,uv+vec2(0.,tx),0.).rgb,e=textureLod(s,uv-vec2(0.,tx),0.).rgb;
    vec3 avg=(a+b+d+e)*.25,mn=min(min(a,b),min(d,e)),mx=max(max(a,b),max(d,e));
    c=clamp(c+(c-avg)*sh,min(mn,c),max(mx,c));
  }
  return c;
}
vec3 water(vec2 uv,vec4 w,float side){
  if(w.w<.5||uv.y<w.x)return vec3(uv,0.);
  float dy=uv.y-w.x;
  float m=smoothstep(0.,.02,w.y+w.z*dy-abs(uv.x-.5))*smoothstep(0.,.03,dy);
  vec2 q=abs(uv-.5);
  m*=smoothstep(0.,.04,.5-max(q.x,q.y))*smoothstep(0.,.04,max(q.x,q.y)-.25);
  if(m<=0.)return vec3(uv,0.);
  float ph=uv.y*900.+uTime*1.1+sin(uv.x*38.+uTime*.35)*2.2+sin(uv.x*11.-uTime*.2)*1.4;
  float s=sin(ph);
  vec2 off=vec2(.25*cos(ph*.7+uv.x*20.),.6*s)/side*m;
  float g=pow(max(0.,s),14.)*.045*m;
  return vec3(uv+off,g);
}
vec3 layer(sampler2D lo,sampler2D hi,vec4 P,vec4 Q,vec4 W,vec2 uv){
  vec3 wv=water(uv,W,P.w); uv=wv.xy;
  vec3 c;
  if(P.x>=1.)c=tap(hi,uv,P.z,Q.y,Q.w);
  else c=mix(tap(lo,uv,P.y,Q.x,Q.z),tap(hi,uv,P.z,Q.y,Q.w),P.x);
  return c+wv.z;
}
float mask(vec2 uv,float e){
  vec2 d=min(uv,1.-uv); float m=min(d.x,d.y);
  if(e<1e-4)return m>=0.?1.:0.;
  return smoothstep(0.,e,m);
}
void main(){
  vec2 p=gl_FragCoord.xy-uRes*.5; p.y=-p.y;
  vec2 uv0=p/uS0+.5,uv1=p/(uS0*.5)+.5,uv2=p/(uS0*.25)+.5;
  // uA1/uA2 = 1 when a room's centre is exactly the next room (seamless zoom).
  // Across the loop seam (last room -> first) the photos differ, so the next
  // room is faded in instead (uA1 < 1) and the one after it stays hidden (uA2 = 0).
  float m1=mask(uv1,uE1)*uA1,m2=mask(uv2,uE2)*uA2;
  vec3 c;
  if(m2>=1.)c=layer(uLo2,uHi2,uP[2],uQ[2],uW[2],uv2);
  else{
    if(m1>=1.)c=layer(uLo1,uHi1,uP[1],uQ[1],uW[1],uv1);
    else{
      c=layer(uLo0,uHi0,uP[0],uQ[0],uW[0],uv0);
      if(m1>0.)c=mix(c,layer(uLo1,uHi1,uP[1],uQ[1],uW[1],uv1),m1);
    }
    if(m2>0.)c=mix(c,layer(uLo2,uHi2,uP[2],uQ[2],uW[2],uv2),m2);
  }
  o=vec4(c,1.);
}`;

  const BLIT = `#version 300 es
precision highp float; uniform sampler2D s; uniform float inv; out vec4 o;
void main(){o=textureLod(s,gl_FragCoord.xy*2.*inv,0.);}`;

  const OMEGA = 4.8;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

  class Engine {
    constructor(canvas, o) {
      this.c = canvas; this.o = o;
      this.pics = o.pics.map((p, i) => ({ i, num: p.num, water: p.water || null, t: {}, shown: null, prev: null, fade: 0, off: 0, ahead: 0 }));
      this.N = this.pics.length;
      this.T = o.start != null ? o.start : 0.1; this.v = 0; this.dir = 1;
      this.mode = 'free'; this.pushed = false; this.paused = false; this.dragging = false;
      this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
      this.lastInput = -1e9; this.driftFrom = -1e9;
      this.pool = {}; this.jobs = []; this.job = null; this.sharpPending = 0; this.busy1024 = false;
      this.avgDt = 1 / 60; this.speed = 0; this.t0 = performance.now(); this.last = 0;
      this.ready = false; this.needResize = true; this.alive = true;
      this.initGL(); this.resize(); this.bind();
      this.load();
      this.loop = this.loop.bind(this); requestAnimationFrame(this.loop);
    }

    initGL() {
      const gl = this.gl = this.c.getContext('webgl2', { antialias: false, depth: false, stencil: false, alpha: false, powerPreference: 'high-performance' });
      if (!gl) throw new Error('WebGL2 indisponible');
      const sh = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(x)); return x; };
      const pr = (f) => { const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, f)); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) console.error(gl.getProgramInfoLog(p)); return p; };
      this.prog = pr(FS); this.blit = pr(BLIT);
      const U = (n) => gl.getUniformLocation(this.prog, n);
      this.u = { res: U('uRes'), s0: U('uS0'), e1: U('uE1'), e2: U('uE2'), a1: U('uA1'), a2: U('uA2'), time: U('uTime'), P: U('uP'), Q: U('uQ'), W: U('uW') };
      gl.useProgram(this.prog);
      ['uLo0', 'uHi0', 'uLo1', 'uHi1', 'uLo2', 'uHi2'].forEach((n, i) => gl.uniform1i(U(n), i));
      gl.useProgram(this.blit);
      gl.uniform1i(gl.getUniformLocation(this.blit, 's'), 0);
      this.uInv = gl.getUniformLocation(this.blit, 'inv');
      this.vao = gl.createVertexArray(); this.fb = gl.createFramebuffer();
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      this.Pa = new Float32Array(12); this.Qa = new Float32Array(12); this.Wa = new Float32Array(12);
    }

    resize() {
      const w = innerWidth, h = innerHeight;
      let d = Math.min(2, devicePixelRatio || 1);
      while (d > 0.5 && w * h * d * d > 9.5e6) d -= 0.25;
      this.c.width = Math.round(w * d); this.c.height = Math.round(h * d); this.dpr = d;
      const phone = matchMedia('(pointer:coarse)').matches && Math.min(screen.width, screen.height) < 600;
      let s = this.c.width > 1100 && !phone ? 4096 : this.c.width > 560 ? 2048 : 1024;
      this.sharpSize = Math.min(s, this.o.maxSize || 2048);
    }

    url(num, size) { return (this.o.base || 'images/') + String(num).padStart(2, '0') + '-' + size + '.webp'; }
    async bitmap(num, size, signal) {
      const r = await fetch(this.url(num, size), { signal }); if (!r.ok) throw new Error(r.status);
      return createImageBitmap(await r.blob());
    }

    mkTex(size) {
      const gl = this.gl, t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      const L = Math.log2(size) + 1;
      gl.texStorage2D(gl.TEXTURE_2D, L, gl.RGBA8, size, size);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      t._size = size; t._L = L; return t;
    }
    getTex(size) { const p = this.pool[size]; return p && p.length ? p.pop() : this.mkTex(size); }
    freeTex(t) {
      const p = this.pool[t._size] || (this.pool[t._size] = []);
      if (t._size === 4096 || p.length < 4) p.push(t); else this.gl.deleteTexture(t);
    }

    upWhole(p, size, bm) {
      const gl = this.gl, t = this.getTex(size);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, bm);
      gl.generateMipmap(gl.TEXTURE_2D);
      bm.close && bm.close();
      p.t[size] = t; this.refresh(p);
    }

    refresh(p) {
      let best = null;
      for (const k in p.t) if (!best || p.t[k]._size > best._size) best = p.t[k];
      if (!p.shown) { p.shown = best; return; }
      if (best === p.shown) return;
      if (best._size > p.shown._size) { p.prev = p.shown; p.fade = performance.now(); } else p.prev = null;
      p.shown = best;
    }
    release(p, size) {
      const t = p.t[size]; if (!t) return;
      delete p.t[size]; if (p.prev === t) p.prev = null;
      this.refresh(p); this.freeTex(t);
    }

    async load() {
      let done = 0; const q = this.pics.slice();
      const worker = async () => {
        while (q.length) {
          const p = q.shift();
          try { this.upWhole(p, 512, await this.bitmap(p.num, 512)); } catch (e) { console.error('image', p.num, e); }
          done++; this.o.onProgress && this.o.onProgress(done / this.N);
        }
      };
      await Promise.all([0, 1, 2, 3, 4, 5].map(worker));
      if (this.sharpSize > 1024) { const pl = this.pool[this.sharpSize] || (this.pool[this.sharpSize] = []); for (let i = 0; i < 5; i++) pl.push(this.mkTex(this.sharpSize)); }
      this.ready = true; this.o.onReady && this.o.onReady();
    }

    // ---------- loading manager ----------
    manage() {
      const N = this.N, c = Math.round(this.T), d = this.dir;
      for (const p of this.pics) {
        let off = ((p.i - c) % N + N) % N; if (off >= N / 2) off -= N;
        p.off = off; p.ahead = off * d;
        const dist = Math.abs(off);
        if (p.t[1024] && dist > 13) this.release(p, 1024);
        if (p.t[2048] && dist > 6) this.release(p, 2048);
        if (p.t[4096] && dist > 3) this.release(p, 4096);
        if (p.sharpCtl && p.ahead < -4) p.sharpCtl.abort();
      }
      if (!this.busy1024) {
        let best = null, bd = 1e9;
        for (const p of this.pics) {
          if (p.t[1024] || p.ahead > 9 || p.ahead < -5) continue;
          const dd = Math.abs(p.off) + (p.ahead < 0 ? 0.5 : 0);
          if (dd < bd) { bd = dd; best = p; }
        }
        if (best) this.get1024(best);
      }
      const S = this.sharpSize;
      if (S > 1024 && this.speed <= 1.4) {
        for (const a of [0, 1, 2, -1, 3]) {
          if (this.sharpPending >= 3) break;
          const p = this.pics[((c + a * d) % N + N) % N];
          if (!p.t[S] && !p.sharpCtl && !p.qS) this.getSharp(p, S);
        }
      }
    }
    get1024(p) {
      this.busy1024 = true;
      this.bitmap(p.num, 1024).then(bm => this.jobs.push({ p, size: 1024, whole: bm }))
        .catch(() => { this.busy1024 = false; });
    }
    getSharp(p, S) {
      const ctl = new AbortController(); p.sharpCtl = ctl; this.sharpPending++;
      (async () => {
        try {
          const r = await fetch(this.url(p.num, S), { signal: ctl.signal }); if (!r.ok) throw 0;
          const full = await createImageBitmap(await r.blob());
          const rows = S === 4096 ? 128 : 256, list = [];
          for (let y = 0; y < S; y += rows) list.push(createImageBitmap(full, 0, y, S, rows));
          const strips = await Promise.all(list); full.close();
          if (ctl.signal.aborted) { strips.forEach(s => s.close()); return; }
          p.qS = true; this.jobs.push({ p, size: S, strips, rows, si: 0, band: 0 });
        } catch (e) { } finally { p.sharpCtl = null; this.sharpPending--; }
      })();
    }
    dropJob(j) {
      if (j.whole) { j.whole.close(); this.busy1024 = false; }
      if (j.strips) { for (let i = j.si; i < j.strips.length; i++) j.strips[i].close(); j.p.qS = false; if (j.tex) this.freeTex(j.tex); }
    }
    uploads() {
      const gl = this.gl;
      if (!this.job) {
        this.jobs = this.jobs.filter(j => {
          const lim = j.size === 1024 ? 13 : j.size === 2048 ? 6 : 3;
          if (Math.abs(j.p.off) > lim || j.p.t[j.size]) { this.dropJob(j); return false; } return true;
        });
        if (!this.jobs.length) return;
        this.jobs.sort((a, b) => Math.abs(a.p.off) - Math.abs(b.p.off));
        this.job = this.jobs.shift();
      }
      const j = this.job;
      if (j.whole) { this.upWhole(j.p, 1024, j.whole); this.busy1024 = false; this.job = null; return; }
      if (!j.tex) j.tex = this.getTex(j.size);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, j.tex);
      if (j.si < j.strips.length) {
        const n = this.avgDt > 0.012 ? 2 : 1;
        for (let k = 0; k < n && j.si < j.strips.length; k++, j.si++) {
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, j.si * j.rows, j.size, j.rows, gl.RGBA, gl.UNSIGNED_BYTE, j.strips[j.si]);
          j.strips[j.si].close();
        }
        return;
      }
      if (j.band < 4) {
        const h = j.size / 2;
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, 0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, j.tex, 1);
        gl.useProgram(this.blit); gl.uniform1f(this.uInv, 1 / j.size);
        gl.bindVertexArray(this.vao);
        gl.viewport(0, 0, h, h); gl.enable(gl.SCISSOR_TEST); gl.scissor(0, j.band * h / 4, h, h / 4);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.disable(gl.SCISSOR_TEST);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, 1000);
        j.band++; return;
      }
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, 1);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, 0);
      j.p.t[j.size] = j.tex; j.p.qS = false; this.refresh(j.p); this.job = null;
    }

    // ---------- motion ----------
    push(dv) {
      const now = performance.now();
      if (this.mode !== 'free') { this.mode = 'free'; if (Math.abs(this.v) > 1.2) this.v = Math.sign(this.v) * 1.2; }
      this.driftFrom = -1e9;
      this.v = clamp(this.v + dv, -1.2, 1.2);
      if (dv) this.dir = Math.sign(dv);
      this.pushed = true; this.lastInput = now;
      this.o.onInput && this.o.onInput();
    }
    fly(idx) {
      const now = performance.now(), N = this.N;
      let d = ((idx - this.T) % N + N) % N; if (d > N / 2) d -= N;
      if (Math.abs(d) < 1e-4) return;
      this.flyS = { t0: now, a: this.T, b: this.T + d }; this.mode = 'fly';
      this.dir = Math.sign(d) || this.dir; this.pushed = false; this.lastInput = now;
      this.o.onInput && this.o.onInput();
    }
    togglePause() {
      this.paused = !this.paused; this.lastInput = performance.now();
      if (!this.paused && this.mode !== 'free') { this.mode = 'free'; this.driftFrom = performance.now(); }
      this.o.onInput && this.o.onInput();
    }
    startSpring(now) {
      const v = this.v; let tgt = Math.round(this.T + v * 0.3), x0 = this.T - tgt;
      if (v !== 0 && v * x0 <= 0 && Math.abs(v) > OMEGA * Math.abs(x0)) { tgt += Math.sign(v); x0 = this.T - tgt; }
      this.sp = { t0: now, x0, v0: v, tgt }; this.mode = 'spring'; this.pushed = false;
    }
    step(now, dt) {
      const prevT = this.T;
      if (this.mode === 'fly') {
        const u = Math.min(1, (now - this.flyS.t0) / 1600);
        const e = u < .5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
        const nT = this.flyS.a + (this.flyS.b - this.flyS.a) * e;
        this.v = dt > 0 ? (nT - this.T) / dt : 0; this.T = nT;
        if (u >= 1) { this.T = this.flyS.b; this.mode = 'hold'; this.v = 0; this.lastInput = now; }
      } else if (this.mode === 'spring') {
        const s = this.sp, t = (now - s.t0) / 1000, B = s.v0 + OMEGA * s.x0, e = Math.exp(-OMEGA * t);
        this.T = s.tgt + (s.x0 + B * t) * e; this.v = (s.v0 - OMEGA * B * t) * e;
        if (t > 1.6) { this.T = s.tgt; this.v = 0; this.mode = 'hold'; }
      } else if (this.mode === 'hold') {
        this.v = 0;
        if (!this.reduced && !this.paused && now - this.lastInput > 6000) { this.mode = 'free'; this.driftFrom = now; }
      }
      if (this.mode === 'free') {
        const ease = sstep(0, 1, (now - this.driftFrom) / 1500);
        const tgt = (this.reduced || this.paused) ? 0 : 0.035 * this.dir * ease;
        const r = Math.abs(this.v) > Math.abs(tgt) ? 1.6 : 0.8;
        this.v = tgt + (this.v - tgt) * Math.exp(-r * dt);
        this.T += this.v * dt;
        if (this.pushed && !this.dragging && Math.abs(this.v) < 0.15) this.startSpring(now);
      }
      if (dt > 0) this.speed += (Math.abs(this.T - prevT) / dt - this.speed) * Math.min(1, dt * 8);
      if (Math.abs(this.T) > 1e4) { const s = Math.trunc(this.T / this.N) * this.N; this.T -= s; if (this.sp) this.sp.tgt -= s; if (this.flyS) { this.flyS.a -= s; this.flyS.b -= s; } }
    }

    // ---------- render ----------
    render(now) {
      const gl = this.gl;
      if (this.needResize) { this.resize(); this.needResize = false; }
      const w = this.c.width, h = this.c.height;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h);
      if (!this.ready) { gl.clearColor(13 / 255, 20 / 255, 32 / 255, 1); gl.clear(gl.COLOR_BUFFER_BIT); return; }
      const T = this.T, k = Math.floor(T), f = T - k, N = this.N;
      const S = Math.max(w, h) * Math.pow(2, f);
      gl.useProgram(this.prog); gl.bindVertexArray(this.vao);
      gl.uniform2f(this.u.res, w, h); gl.uniform1f(this.u.s0, S);
      // chained: every image's centre is exactly the next room, so the zoom can
      // run seamlessly; otherwise (and across the loop seam) the next room fades in.
      const seam = this.o.seamAfter, chained = !!this.o.chained;
      const here = ((k % N) + N) % N, atSeam = !chained || here === seam;
      gl.uniform1f(this.u.e1, atSeam ? 0.12 * (1 - sstep(0.75, 1, f)) : 0.03 * (1 - sstep(0.72, 1, f)));
      gl.uniform1f(this.u.e2, 0.03);
      const a1 = atSeam ? sstep(0.15, 0.75, f) : 1;
      gl.uniform1f(this.u.a1, a1);
      // The room two steps ahead fades together with the room it sits in
      gl.uniform1f(this.u.a2, !chained || (here + 1) % N === seam ? 0 : a1);
      gl.uniform1f(this.u.time, (now - this.t0) / 1000);
      const sharp = r => 1.4 * clamp((r - 0.7) / 1.8, 0, 1);
      for (let s = 0; s < 3; s++) {
        const p = this.pics[((k + s) % N + N) % N], side = S / (1 << s);
        let hi = p.shown, lo = p.prev, a = 1;
        if (lo) { a = (now - p.fade) / 450; if (a >= 1) { p.prev = null; lo = null; a = 1; } else a = a * a * (3 - 2 * a); }
        if (!lo) lo = hi;
        gl.activeTexture(gl.TEXTURE0 + 2 * s); gl.bindTexture(gl.TEXTURE_2D, lo);
        gl.activeTexture(gl.TEXTURE1 + 2 * s); gl.bindTexture(gl.TEXTURE_2D, hi);
        const P = this.Pa, Q = this.Qa, W = this.Wa, i = s * 4;
        P[i] = a; P[i + 1] = Math.log2(lo._size / side) - 0.5; P[i + 2] = Math.log2(hi._size / side) - 0.5; P[i + 3] = side;
        Q[i] = sharp(side / lo._size); Q[i + 1] = sharp(side / hi._size); Q[i + 2] = 1 / lo._size; Q[i + 3] = 1 / hi._size;
        const wa = !this.reduced && p.water;
        W[i] = wa ? wa.top : 0; W[i + 1] = wa ? wa.hw : 0; W[i + 2] = wa ? wa.widen : 0; W[i + 3] = wa ? 1 : 0;
      }
      gl.uniform4fv(this.u.P, this.Pa); gl.uniform4fv(this.u.Q, this.Qa); gl.uniform4fv(this.u.W, this.Wa);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    loop(ts) {
      if (!this.alive) return;
      requestAnimationFrame(this.loop);
      const dt = this.last ? Math.min(0.1, (ts - this.last) / 1000) : 1 / 60; this.last = ts;
      this.avgDt += (dt - this.avgDt) * 0.05;
      if (this.ready) { this.step(ts, dt); this.manage(); this.uploads(); }
      this.render(ts);
      this.o.onFrame && this.o.onFrame(this);
    }

    // ---------- input ----------
    bind() {
      const c = this.c, ign = this.o.ignore || (() => false);
      this.h = {
        wheel: (e) => {
          if (ign(e.target)) return;
          e.preventDefault();
          let d = e.deltaY; if (e.deltaMode === 1) d *= 16; else if (e.deltaMode === 2) d *= innerHeight;
          this.push(clamp(d, -240, 240) * 0.0009);
        },
        down: (e) => { this.dragging = true; this.dy = e.clientY; c.setPointerCapture(e.pointerId); c.style.cursor = 'grabbing'; },
        move: (e) => { if (!this.dragging) return; const d = e.clientY - this.dy; this.dy = e.clientY; if (d) this.push(-d * 0.003); },
        up: () => { this.dragging = false; c.style.cursor = 'grab'; },
        key: (e) => {
          if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
          if (e.key === 'ArrowDown' || e.key === 'PageDown') { e.preventDefault(); this.push(0.5); }
          else if (e.key === 'ArrowUp' || e.key === 'PageUp') { e.preventDefault(); this.push(-0.5); }
          else if (e.key === ' ') { e.preventDefault(); this.togglePause(); }
        },
        resize: () => { this.needResize = true; }
      };
      addEventListener('wheel', this.h.wheel, { passive: false });
      c.addEventListener('pointerdown', this.h.down);
      c.addEventListener('pointermove', this.h.move);
      c.addEventListener('pointerup', this.h.up); c.addEventListener('pointercancel', this.h.up);
      addEventListener('keydown', this.h.key); addEventListener('resize', this.h.resize);
    }
    destroy() {
      this.alive = false;
      removeEventListener('wheel', this.h.wheel); removeEventListener('keydown', this.h.key); removeEventListener('resize', this.h.resize);
      const c = this.c; c.removeEventListener('pointerdown', this.h.down); c.removeEventListener('pointermove', this.h.move);
      c.removeEventListener('pointerup', this.h.up); c.removeEventListener('pointercancel', this.h.up);
    }
  }

  window.MuseeZoom = { create: (canvas, o) => new Engine(canvas, o) };
})();

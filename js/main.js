/* ================================================================
   水 · WATER ENGINE
   一群粒子，五种形态：雾 → 雨 → 川 → 海 → 冰
   滚动位置经过弹簧阻尼后驱动形态混合，所以一切过渡都是非线性的。
   ================================================================ */

(() => {
  "use strict";

  // ---------- 工具 ----------
  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const smooth = t => t * t * (3 - 2 * t);
  const rand = (a, b) => a + Math.random() * (b - a);
  const TAU = Math.PI * 2;

  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const isMobile = matchMedia("(max-width: 760px)").matches;

  // ---------- 五种水态的调色板 ----------
  // [bg1, bg2, ink, dim, accent] —— JS 在相邻两态间逐通道插值
  const PALETTES = [
    { bg1: [10, 17, 24],  bg2: [22, 36, 46],   ink: [220, 235, 242], accent: [159, 196, 212], name: "雾" },
    { bg1: [7, 14, 22],   bg2: [16, 30, 44],   ink: [214, 232, 244], accent: [110, 168, 205], name: "雨" },
    { bg1: [6, 20, 24],   bg2: [10, 38, 44],   ink: [216, 240, 240], accent: [78, 199, 212],  name: "川" },
    { bg1: [4, 12, 26],   bg2: [8, 28, 56],    ink: [214, 230, 248], accent: [86, 156, 235],  name: "海" },
    { bg1: [12, 18, 26],  bg2: [30, 44, 58],   ink: [232, 244, 252], accent: [205, 233, 248], name: "冰" },
  ];

  const css = (v, rgb) =>
    document.documentElement.style.setProperty(v, `rgb(${rgb.map(Math.round).join(",")})`);

  const mixRGB = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

  // ---------- 画布 ----------
  const canvas = document.getElementById("water");
  const ctx = canvas.getContext("2d");
  let W = 0, H = 0, DPR = 1;

  function resize() {
    DPR = Math.min(devicePixelRatio || 1, 2);
    W = innerWidth;
    H = innerHeight;
    canvas.width = W * DPR;
    canvas.height = H * DPR;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    buildLattice();
  }

  // ---------- 冰晶格点（六角格） ----------
  let lattice = [];
  function buildLattice() {
    lattice = [];
    const s = isMobile ? 52 : 64;
    const rows = Math.ceil(H / (s * 0.866)) + 2;
    const cols = Math.ceil(W / s) + 2;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        lattice.push({
          x: c * s + (r % 2 ? s / 2 : 0) - s / 2,
          y: r * s * 0.866 - s / 2,
        });
      }
    }
  }

  // ---------- 粒子 ----------
  const COUNT = reduced ? 0 : isMobile ? 160 : 380;
  const parts = [];

  function spawn() {
    for (let i = 0; i < COUNT; i++) {
      parts.push({
        x: rand(0, W), y: rand(0, H),
        vx: 0, vy: 0,
        seed: rand(0, 1000),
        size: rand(0.6, 2.2),
        latIdx: -1,
      });
    }
  }

  // 各形态给出"期望速度"，按混合权重叠加，再带惯性积分 —— 形态切换天然连续
  function desire(p, s, t, out) {
    switch (s) {
      case 0: { // 雾：缓慢游移的噪声场
        const a = Math.sin(p.seed + t * 0.00022) * TAU + Math.cos(p.y * 0.004 + t * 0.0001) * 2;
        out.x = Math.cos(a) * 0.28;
        out.y = Math.sin(a) * 0.18 - 0.03;
        break;
      }
      case 1: { // 雨：斜落
        out.x = 1.1 + Math.sin(p.seed) * 0.3;
        out.y = 7.5 + (p.seed % 1) * 4;
        break;
      }
      case 2: { // 川：横向急流 + 正弦扰动
        out.x = 2.6 + Math.sin(p.seed * 7) * 0.8;
        out.y = Math.sin(p.x * 0.012 + p.seed * 9 + t * 0.002) * 0.9;
        break;
      }
      case 3: { // 海：被吸附到叠加正弦波面上随波逐流
        const k = p.seed % 3 | 0; // 三层浪
        const base = H * (0.42 + k * 0.16);
        const wy = base
          + Math.sin(p.x * 0.008 + t * 0.0012 + k) * 26
          + Math.sin(p.x * 0.021 - t * 0.0019 + p.seed) * 9;
        out.x = 0.9 + k * 0.35;
        out.y = (wy - p.y) * 0.06;
        break;
      }
      case 4: { // 冰：吸附到最近的六角格点上凝固
        if (p.latIdx < 0 || Math.random() < 0.002) {
          let best = 0, bd = 1e9;
          for (let i = 0; i < lattice.length; i++) {
            const dx = lattice[i].x - p.x, dy = lattice[i].y - p.y;
            const d = dx * dx + dy * dy;
            if (d < bd) { bd = d; best = i; }
          }
          p.latIdx = best;
        }
        const L = lattice[p.latIdx];
        out.x = (L.x - p.x) * 0.085;
        out.y = (L.y - p.y) * 0.085;
        break;
      }
    }
  }

  const dA = { x: 0, y: 0 }, dB = { x: 0, y: 0 };

  // ---------- 涟漪 ----------
  const ripples = [];
  function addRipple(x, y, big) {
    if (reduced) return;
    ripples.push({ x, y, r: big ? 6 : 2, v: big ? 3.2 : 1.6, a: big ? 0.5 : 0.22 });
    if (ripples.length > 24) ripples.shift();
  }

  // ---------- 指针 ----------
  const cursor = document.getElementById("cursor");
  const mouse = { x: -999, y: -999, px: -999, py: -999 };
  let moveAccum = 0;

  addEventListener("pointermove", e => {
    mouse.x = e.clientX; mouse.y = e.clientY;
    if (cursor) cursor.style.translate = `${e.clientX}px ${e.clientY}px`;
    // 快速划动时拖出小涟漪
    moveAccum += Math.hypot(e.clientX - mouse.px, e.clientY - mouse.py);
    if (moveAccum > 70) { addRipple(e.clientX, e.clientY, false); moveAccum = 0; }
    mouse.px = e.clientX; mouse.py = e.clientY;
  }, { passive: true });

  addEventListener("pointerdown", e => {
    addRipple(e.clientX, e.clientY, true);
    cursor && cursor.classList.add("is-down");
  });
  addEventListener("pointerup", () => cursor && cursor.classList.remove("is-down"));

  document.querySelectorAll("a, button").forEach(el => {
    el.addEventListener("pointerenter", () => cursor && cursor.classList.add("is-link"));
    el.addEventListener("pointerleave", () => cursor && cursor.classList.remove("is-link"));
  });

  // ---------- 弹簧滚动（一切非线性的源头） ----------
  let scrollCur = 0, scrollVel = 0;

  function springScroll() {
    const target = scrollY;
    scrollVel += (target - scrollCur) * 0.06; // 刚度
    scrollVel *= 0.82;                        // 阻尼
    scrollCur += scrollVel;
    if (Math.abs(target - scrollCur) < 0.1 && Math.abs(scrollVel) < 0.1) {
      scrollCur = target; scrollVel = 0;
    }
  }

  // 滚动进度 → 形态值 phase ∈ [0, 4]
  const stages = [...document.querySelectorAll(".stage")];
  function phaseFromScroll() {
    const mid = scrollCur + H * 0.5;
    for (let i = 0; i < stages.length; i++) {
      const el = stages[i];
      const top = el.offsetTop, bot = top + el.offsetHeight;
      if (mid < top) return i === 0 ? 0 : i - 1 + 1; // 间隙归到上一段末尾
      if (mid >= top && mid < bot) {
        const local = (mid - top) / (bot - top);
        // 段内前 60% 保持本态，后 40% 平滑滑向下一态
        const t = local < 0.6 ? 0 : smooth((local - 0.6) / 0.4);
        return Math.min(i + t, 4);
      }
    }
    return 4;
  }

  // ---------- 主循环 ----------
  const gaugeLevel = document.getElementById("gaugeLevel");
  const gaugeLabel = document.getElementById("gaugeLabel");
  let lastLabel = "";

  function frame(t) {
    springScroll();
    const phase = phaseFromScroll();
    const sA = clamp(Math.floor(phase), 0, 4);
    const sB = clamp(sA + 1, 0, 4);
    const mixT = smooth(clamp(phase - sA, 0, 1));

    // 调色板插值 → CSS 变量，整页颜色随水态流转
    const pa = PALETTES[sA], pb = PALETTES[sB];
    css("--bg1", mixRGB(pa.bg1, pb.bg1, mixT));
    css("--bg2", mixRGB(pa.bg2, pb.bg2, mixT));
    css("--ink", mixRGB(pa.ink, pb.ink, mixT));
    css("--accent", mixRGB(pa.accent, pb.accent, mixT));

    // 水位计
    const total = document.documentElement.scrollHeight - H;
    const prog = total > 0 ? clamp(scrollCur / total, 0, 1) : 0;
    if (gaugeLevel) gaugeLevel.style.height = `${prog * 100}%`;
    const label = PALETTES[Math.round(phase)].name;
    if (gaugeLabel && label !== lastLabel) { gaugeLabel.textContent = label; lastLabel = label; }

    // ---- 画布 ----
    ctx.clearRect(0, 0, W, H);
    const ac = mixRGB(pa.accent, pb.accent, mixT);
    const iceW = sA === 4 ? 1 : sB === 4 ? mixT : 0;     // 冰权重
    const rainW = (sA === 1 ? 1 - mixT : 0) + (sB === 1 ? mixT : 0); // 雨权重

    for (const p of parts) {
      desire(p, sA, t, dA);
      desire(p, sB, t, dB);
      let dx = lerp(dA.x, dB.x, mixT);
      let dy = lerp(dA.y, dB.y, mixT);
      if (sA !== 4 && sB !== 4) p.latIdx = -1;

      // 指针排斥：水会让开
      const mx = p.x - mouse.x, my = p.y - mouse.y;
      const md = mx * mx + my * my;
      if (md < 16900 && md > 1) {
        const f = (1 - Math.sqrt(md) / 130) * 2.2;
        dx += (mx / Math.sqrt(md)) * f;
        dy += (my / Math.sqrt(md)) * f;
      }

      // 惯性积分（雨几乎无惯性，雾很黏滞）
      const inertia = lerp(0.92, 0.6, rainW);
      p.vx = p.vx * inertia + dx * (1 - inertia);
      p.vy = p.vy * inertia + dy * (1 - inertia);
      p.x += p.vx;
      p.y += p.vy;

      // 环绕
      if (p.x > W + 30) p.x -= W + 60; else if (p.x < -30) p.x += W + 60;
      if (p.y > H + 30) { p.y -= H + 60; p.latIdx = -1; }
      else if (p.y < -30) p.y += H + 60;

      // 绘制：速度大画拖尾线，速度小画点；冰态画十字晶
      const speed = Math.hypot(p.vx, p.vy);
      const alpha = lerp(0.18, 0.5, clamp(speed / 6, 0, 1)) + iceW * 0.25;
      ctx.strokeStyle = ctx.fillStyle = `rgba(${ac.map(Math.round).join(",")},${alpha.toFixed(3)})`;

      if (iceW > 0.45) {
        const r = p.size * (1.5 + iceW) ;
        const tw = 0.7 + 0.3 * Math.sin(t * 0.003 + p.seed * 13); // 晶体微闪
        ctx.lineWidth = 0.8;
        ctx.globalAlpha = tw;
        ctx.beginPath();
        for (let k = 0; k < 3; k++) {
          const a = (k / 3) * Math.PI + p.seed;
          ctx.moveTo(p.x - Math.cos(a) * r, p.y - Math.sin(a) * r);
          ctx.lineTo(p.x + Math.cos(a) * r, p.y + Math.sin(a) * r);
        }
        ctx.stroke();
        ctx.globalAlpha = 1;
      } else if (speed > 1.4) {
        ctx.lineWidth = p.size * 0.9;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 2.4, p.y - p.vy * 2.4);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (1 + (1 - speed) * 0.8), 0, TAU);
        ctx.fill();
      }
    }

    // 涟漪扩散
    for (let i = ripples.length - 1; i >= 0; i--) {
      const r = ripples[i];
      r.r += r.v;
      r.v *= 0.985;
      r.a *= 0.96;
      if (r.a < 0.01) { ripples.splice(i, 1); continue; }
      ctx.strokeStyle = `rgba(${ac.map(Math.round).join(",")},${r.a.toFixed(3)})`;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      // 椭圆涟漪更像水面透视
      ctx.ellipse(r.x, r.y, r.r, r.r * 0.62, 0, 0, TAU);
      ctx.stroke();
    }

    requestAnimationFrame(frame);
  }

  // ---------- 入场 reveal ----------
  const io = new IntersectionObserver(entries => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      // 同节内的兄弟元素错峰落水
      const sibs = [...e.target.closest(".stage, body").querySelectorAll(".reveal")];
      e.target.style.setProperty("--d", `${(sibs.indexOf(e.target) % 6) * 0.09}s`);
      e.target.classList.add("in");
      io.unobserve(e.target);
    }
  }, { threshold: 0.15 });
  document.querySelectorAll(".reveal").forEach(el => io.observe(el));

  // ---------- loader：水字注水 ----------
  const loader = document.getElementById("loader");
  const glyphFill = document.getElementById("glyphFill");

  function boot() {
    resize();
    spawn();
    let fill = 0;
    const tick = setInterval(() => {
      // 非线性注水：先快后慢再猛地灌满
      fill += fill < 60 ? rand(6, 14) : fill < 90 ? rand(1, 4) : 12;
      glyphFill.style.clipPath = `inset(${Math.max(0, 100 - fill)}% 0 0 0)`;
      if (fill >= 100) {
        clearInterval(tick);
        setTimeout(() => loader.classList.add("done"), 250);
      }
    }, 90);
    if (!reduced) requestAnimationFrame(frame);
    else loader.classList.add("done");
  }

  addEventListener("resize", resize, { passive: true });
  if (document.readyState === "complete") boot();
  else addEventListener("load", boot);
})();

/* =====================================================================
   ELDERCARE — Realistic Anatomical Heart Beat Deformation &
   Synchronized Clinical Telemetry Engine (Zero external dependencies)
   Note: Regional anatomical mesh deformation on medical heart render;
   illustrative physiological beat model for platform visualization.
   ===================================================================== */

(function (global) {
  'use strict';

  function ecgWaveValue(t) {
    const c = ((t % 1) + 1) % 1;
    const p = 0.14 * Math.exp(-Math.pow((c - 0.17) / 0.030, 2));
    const q = -0.17 * Math.exp(-Math.pow((c - 0.255) / 0.011, 2));
    const r = 1.0 * Math.exp(-Math.pow((c - 0.285) / 0.013, 2));
    const s = -0.30 * Math.exp(-Math.pow((c - 0.315) / 0.013, 2));
    const tW = 0.22 * Math.exp(-Math.pow((c - 0.49) / 0.052, 2));
    return p + q + r + s + tW;
  }

  function initHeroHeart3D(opts) {
    const canvas = document.getElementById(opts.canvasId);
    const ecgCanvas = document.getElementById(opts.ecgCanvasId);
    const phaseLabel = document.getElementById(opts.phaseElId);
    const fallbackImg = document.getElementById(opts.fallbackId);
    if (!canvas) return;

    const reduced = global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let isVisible = true;
    let pointerX = 0;
    let pointerY = 0;

    const container = canvas.parentElement;
    if (container) {
      container.addEventListener('pointermove', (e) => {
        const r = container.getBoundingClientRect();
        pointerX = ((e.clientX - r.left) / r.width - 0.5) * 2;
        pointerY = ((e.clientY - r.top) / r.height - 0.5) * 2;
      });
      container.addEventListener('pointerleave', () => { pointerX = 0; pointerY = 0; });
    }

    if ('IntersectionObserver' in global) {
      new IntersectionObserver((entries) => {
        isVisible = entries[0].isIntersecting;
      }, { threshold: 0.05 }).observe(canvas);
    }

    function drawSyncEcg(cycle) {
      if (!ecgCanvas || !ecgCanvas.getContext) return;
      const ctx = ecgCanvas.getContext('2d');
      const w = ecgCanvas.width;
      const h = ecgCanvas.height;
      ctx.clearRect(0, 0, w, h);

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, h * 0.65);
      ctx.lineTo(w, h * 0.65);
      ctx.stroke();

      const cursorX = (cycle * w) % w;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 2) {
        const y = h * 0.65 - ecgWaveValue(x / w) * 16;
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = 'rgba(79, 227, 210, 0.30)';
      ctx.lineWidth = 1.3;
      ctx.stroke();

      ctx.beginPath();
      for (let dx = 0; dx < w * 0.58; dx += 2) {
        const px = ((cursorX - dx) + w) % w;
        const py = h * 0.65 - ecgWaveValue(px / w) * 16;
        if (dx === 0) ctx.moveTo(px, py);
        else if (px < ((cursorX - (dx - 2)) + w) % w) ctx.lineTo(px, py);
        else ctx.moveTo(px, py);
      }
      ctx.strokeStyle = '#4FE3D2';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      const curY = h * 0.65 - ecgWaveValue(cycle) * 16;
      ctx.beginPath();
      ctx.arc(cursorX, curY, 2.8, 0, Math.PI * 2);
      ctx.fillStyle = (cycle > 0.25 && cycle < 0.37) ? '#D84C4C' : '#F4F2EC';
      ctx.fill();
    }

    function updatePhaseHud(cycle) {
      if (!phaseLabel) return;
      if (cycle < 0.14) phaseLabel.textContent = 'DIASTOLE // PASSIVE VENTRICULAR FILLING';
      else if (cycle < 0.24) phaseLabel.textContent = 'ATRIAL SYSTOLE // P-WAVE CONTRACTION';
      else if (cycle < 0.44) phaseLabel.textContent = 'VENTRICULAR SYSTOLE // AORTIC EJECTION';
      else phaseLabel.textContent = 'DIASTOLIC RELAXATION // CORONARY PERFUSION';
    }

    const gl = canvas.getContext('webgl', { alpha: true, antialias: true, powerPreference: 'high-performance' });
    if (!gl) {
      canvas.style.display = 'none';
      if (fallbackImg) fallbackImg.style.opacity = '1';
      drawSyncEcg(0.29);
      return;
    }

    // 48x48 Subdivided Grid for smooth regional anatomical deformation (NOT zooming full image)
    const segs = 48;
    const positions = [];
    const uvs = [];
    const indices = [];
    for (let iy = 0; iy <= segs; iy++) {
      const v = iy / segs;
      for (let ix = 0; ix <= segs; ix++) {
        const u = ix / segs;
        positions.push(u * 2 - 1, v * 2 - 1);
        // Crop anatomical focus cleanly onto the heart center (u: 0.16..0.84, v: 0.0..1.0)
        uvs.push(0.16 + u * 0.68, v);
      }
    }
    const stride = segs + 1;
    for (let iy = 0; iy < segs; iy++) {
      for (let ix = 0; ix < segs; ix++) {
        const a = iy * stride + ix;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        indices.push(a, b, c, b, d, c);
      }
    }

    const vsSrc = `
      precision mediump float;
      attribute vec2 aPos;
      attribute vec2 aUv;

      uniform float uAtriaBeat;
      uniform float uVentBeat;
      uniform float uAortaPulse;
      uniform vec2 uTilt;

      varying vec2 vUv;
      varying vec2 vScreenUv;
      varying float vMuscularStrain;

      void main() {
        // Screen-normalized coordinates [0..1], y=0 bottom, y=1 top
        vec2 sUv = aPos * 0.5 + 0.5;
        vec2 disp = vec2(0.0);

        // Anatomical regions calibrated specifically to human heart proportions in texture:
        // Ventricles center ~ (0.55, 0.34), leaning toward apex near (0.64, 0.14)
        vec2 ventCenter = vec2(0.55, 0.38);
        vec2 dVent = sUv - ventCenter;
        // Rotated ventricular axis distance
        float ventDist = length(vec2(dVent.x * 1.15, dVent.y * 0.92));
        float ventMask = smoothstep(0.37, 0.10, ventDist) * smoothstep(0.62, 0.42, sUv.y);

        // Atrial zone ~ (0.48, 0.57) just beneath great vessels
        vec2 atriaCenter = vec2(0.49, 0.57);
        float atriaDist = length((sUv - atriaCenter) * vec2(1.1, 1.4));
        float atriaMask = smoothstep(0.26, 0.06, atriaDist) * smoothstep(0.38, 0.52, sUv.y) * smoothstep(0.76, 0.62, sUv.y);

        // Superior Aortic Arch & Great Vessels zone ~ (0.45, 0.78)
        vec2 vesselCenter = vec2(0.45, 0.78);
        float vesselDist = length((sUv - vesselCenter) * vec2(1.25, 0.95));
        float vesselMask = smoothstep(0.32, 0.08, vesselDist) * smoothstep(0.60, 0.74, sUv.y);

        // 1. Ventricular Systolic Contraction: wall pulls inward toward LV/RV cavity + lifts apex slightly upward
        vec2 apexPull = vec2(-0.016, 0.040) * smoothstep(0.48, 0.12, sUv.y);
        vec2 ventSqueeze = -dVent * (0.21 * uVentBeat * ventMask) + apexPull * (uVentBeat * ventMask);

        // Subtle torsional shear along ventricular wall during systole
        vec2 perpVent = vec2(-dVent.y, dVent.x);
        ventSqueeze += perpVent * (0.045 * uVentBeat * ventMask);

        // 2. Pre-systolic Atrial Contraction (P-wave)
        vec2 atriaSqueeze = -(sUv - atriaCenter) * (0.11 * uAtriaBeat * atriaMask);

        // 3. Delayed Aortic / Arterial Trunk Systolic Pulse Expansion
        vec2 vesselExpand = (sUv - vesselCenter) * (0.052 * uAortaPulse * vesselMask);

        disp = ventSqueeze + atriaSqueeze + vesselExpand;

        // Subtle parallax depth shift bounded to foreground organ region only
        float organWeight = clamp(ventMask + atriaMask * 0.8 + vesselMask * 0.65, 0.0, 1.0);
        vec2 finalPos = aPos + disp + uTilt * (0.018 * organWeight);

        vUv = vec2(aUv.x, 1.0 - aUv.y);
        vScreenUv = sUv;
        vMuscularStrain = uVentBeat * ventMask + uAtriaBeat * atriaMask * 0.5;
        gl_Position = vec4(finalPos, 0.0, 1.0);
      }
    `;

    const fsSrc = `
      precision mediump float;
      varying vec2 vUv;
      varying vec2 vScreenUv;
      varying float vMuscularStrain;

      uniform sampler2D uTex;
      uniform float uVentBeat;
      uniform float uAortaPulse;

      void main() {
        vec4 tex = texture2D(uTex, vUv);

        // Local gradient for subtle realistic wet pericardial highlight modulation during beat
        float px = 0.0028;
        float lumC = dot(tex.rgb, vec3(0.299, 0.587, 0.114));
        float lumX = dot(texture2D(uTex, vUv + vec2(px, 0.0)).rgb, vec3(0.299, 0.587, 0.114));
        float lumY = dot(texture2D(uTex, vUv + vec2(0.0, px)).rgb, vec3(0.299, 0.587, 0.114));
        vec2 grad = vec2(lumX - lumC, lumY - lumC);

        // Subtle physiological lighting response synced with systole & arterial pulse
        float vesselMask = smoothstep(0.58, 0.78, vScreenUv.y);
        float ridge = clamp(length(grad) * 14.0, 0.0, 1.0);
        vec3 col = tex.rgb;
        col += vec3(0.075, 0.025, 0.010) * vMuscularStrain * (0.35 + 0.65 * ridge);
        col += vec3(0.045, 0.015, 0.008) * uAortaPulse * vesselMask * ridge;

        // Soft studio edge feather blending imperceptibly into dark teal/charcoal stage
        float edgeX = smoothstep(0.0, 0.15, vScreenUv.x) * smoothstep(1.0, 0.86, vScreenUv.x);
        float edgeY = smoothstep(0.0, 0.10, vScreenUv.y) * smoothstep(1.0, 0.90, vScreenUv.y);
        float alpha = edgeX * edgeY;

        gl_FragColor = vec4(col, alpha);
      }
    `;

    function compile(type, src) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        console.error('Heart shader error:', gl.getShaderInfoLog(s));
      }
      return s;
    }

    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, vsSrc));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fsSrc));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.error('Heart program link error:', gl.getProgramInfoLog(prog));
      canvas.style.display = 'none';
      if (fallbackImg) fallbackImg.style.opacity = '1';
      drawSyncEcg(0.29);
      return;
    }
    gl.useProgram(prog);

    const posBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(positions), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const uvBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(uvs), gl.STATIC_DRAW);
    const aUv = gl.getAttribLocation(prog, 'aUv');
    gl.enableVertexAttribArray(aUv);
    gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 0, 0);

    const idxBuf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);

    const uTex = gl.getUniformLocation(prog, 'uTex');
    const uAtriaBeat = gl.getUniformLocation(prog, 'uAtriaBeat');
    const uVentBeat = gl.getUniformLocation(prog, 'uVentBeat');
    const uAortaPulse = gl.getUniformLocation(prog, 'uAortaPulse');
    const uTilt = gl.getUniformLocation(prog, 'uTilt');

    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    const heartImg = new Image();
    heartImg.onload = function () {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, heartImg);
      if (fallbackImg) fallbackImg.style.display = 'none';

      const t0 = performance.now();
      function render(now) {
        if (isVisible || reduced) {
          const secs = reduced ? 0.29 : (now - t0) / 1000;
          const bpmHz = 1.08; // Natural resting ~65 BPM smooth rhythm
          const cycle = (secs * bpmHz) % 1.0;

          // Physiological Lub-Dub: P-wave atrial contraction -> QRS ventricular squeeze -> aortic pulse wave -> elastic recoil
          const atriaBeat = Math.exp(-Math.pow((cycle - 0.17) / 0.052, 2));
          const ventBeat = Math.exp(-Math.pow((cycle - 0.30) / 0.068, 2)) + 0.34 * Math.exp(-Math.pow((cycle - 0.43) / 0.058, 2));
          const aortaPulse = Math.exp(-Math.pow((cycle - 0.39) / 0.075, 2));

          updatePhaseHud(cycle);
          drawSyncEcg(cycle);

          gl.viewport(0, 0, canvas.width, canvas.height);
          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT);
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

          gl.uniform1i(uTex, 0);
          gl.uniform1f(uAtriaBeat, atriaBeat);
          gl.uniform1f(uVentBeat, ventBeat);
          gl.uniform1f(uAortaPulse, aortaPulse);
          gl.uniform2f(uTilt, pointerX, -pointerY);
          gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0);
        }

        if (!reduced && !document.hidden) {
          requestAnimationFrame(render);
        }
      }

      if (!reduced) {
        document.addEventListener('visibilitychange', () => {
          if (!document.hidden) requestAnimationFrame(render);
        });
      }
      requestAnimationFrame(render);
    };
    heartImg.src = 'heart-anatomy.jpg';
  }

  /* ---------- Dark Clinical Chamber Telemetry Visual (#chamber — Restrained Medical Monitor) ---------- */
  function initClinicalChamberVisual(canvasId, getStage) {
    const canvas = document.getElementById(canvasId);
    if (!canvas || !canvas.getContext) return;
    const ctx = canvas.getContext('2d');
    const reduced = global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let isVisible = true;

    if ('IntersectionObserver' in global) {
      new IntersectionObserver((entries) => {
        isVisible = entries[0].isIntersecting;
      }, { threshold: 0.05 }).observe(canvas);
    }

    const start = performance.now();

    function render(now) {
      if (isVisible || reduced) {
        const secs = reduced ? 0.30 : (now - start) / 1000;
        const stage = Number(getStage()) || 0;
        const w = canvas.width;
        const h = canvas.height;
        ctx.clearRect(0, 0, w, h);

        const bpmSpeed = stage === 1 ? 1.55 : 1.05;
        const isAlert = stage === 1;
        const accent = isAlert ? '#D84C4C' : '#149A8E';
        const brightAccent = isAlert ? '#FF7D73' : '#4FE3D2';

        // Crisp subtle clinical oscilloscope grid
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
        ctx.lineWidth = 1;
        for (let gx = 24; gx < w; gx += 32) {
          ctx.beginPath(); ctx.moveTo(gx, 16); ctx.lineTo(gx, h - 16); ctx.stroke();
        }
        for (let gy = 24; gy < h; gy += 32) {
          ctx.beginPath(); ctx.moveTo(16, gy); ctx.lineTo(w - 16, gy); ctx.stroke();
        }

        // Channel 1: Lead II ECG Waveform
        const y1 = 104;
        ctx.font = '700 10px ui-monospace, Menlo, monospace';
        ctx.fillStyle = '#9DB5B1';
        ctx.fillText('CH 01 // SINUS RHYTHM MONITOR (ILLUSTRATIVE)', 20, 32);

        ctx.beginPath();
        for (let x = 20; x <= w - 20; x += 2) {
          const ph = ((x - 20) / (w - 40) * 2.2 - secs * bpmSpeed) % 1;
          const v = ecgWaveValue(ph < 0 ? ph + 1 : ph);
          const py = y1 - v * (isAlert ? 46 : 38);
          if (x === 20) ctx.moveTo(x, py); else ctx.lineTo(x, py);
        }
        ctx.strokeStyle = brightAccent;
        ctx.lineWidth = 2.0;
        ctx.stroke();

        // Divider
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
        ctx.beginPath(); ctx.moveTo(20, 152); ctx.lineTo(w - 20, 152); ctx.stroke();

        // Channel 2: Arterial Pulse Wave Envelope
        const y2 = 236;
        ctx.fillStyle = '#9DB5B1';
        ctx.fillText('CH 02 // ARTERIAL PULSE WAVEFORM', 20, 178);

        ctx.beginPath();
        for (let x = 20; x <= w - 20; x += 2) {
          const ph = ((x - 20) / (w - 40) * 2.2 - secs * bpmSpeed + 0.88) % 1;
          const n = ph < 0 ? ph + 1 : ph;
          // Dicrotic notch arterial pulse wave
          const systolic = Math.exp(-Math.pow((n - 0.25) / 0.08, 2));
          const dicrotic = 0.42 * Math.exp(-Math.pow((n - 0.46) / 0.11, 2));
          const py = y2 - (systolic + dicrotic) * (isAlert ? 44 : 36);
          if (x === 20) ctx.moveTo(x, py); else ctx.lineTo(x, py);
        }
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2.2;
        ctx.stroke();

        // Bottom Status Bar
        ctx.fillStyle = isAlert ? 'rgba(216, 76, 76, 0.16)' : 'rgba(8, 127, 117, 0.16)';
        ctx.fillRect(20, h - 46, w - 40, 28);
        ctx.strokeStyle = accent;
        ctx.strokeRect(20, h - 46, w - 40, 28);
        ctx.fillStyle = brightAccent;
        ctx.fillText(
          isAlert
            ? 'ALERT TRIGGER // ELEVATED THRESHOLD -> ESCALATED'
            : stage === 2
              ? 'PHYSICIAN INTERVENTION // STABILIZED STATUS'
              : 'CONTINUOUS MONITORING // NOMINAL CLINICAL BANDS',
          30,
          h - 28
        );
      }

      if (!reduced && !document.hidden) {
        requestAnimationFrame(render);
      }
    }

    if (!reduced) {
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) requestAnimationFrame(render);
      });
    }
    requestAnimationFrame(render);
  }

  global.EldercareHeart3D = {
    initHeroHeart3D,
    initClinicalChamberVisual
  };
})(window);

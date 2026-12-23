/* H3 Studio — front-end controller (vanilla JS, no bundler). */
(function () {
  'use strict';

  const T = window.__TAURI__ || {};
  const invoke = (T.core && T.core.invoke) || (async function () { throw new Error('Tauri 运行环境不可用'); });
  const convertFileSrc = (T.core && T.core.convertFileSrc) || function (p) { return p; };
  const icon = (window.H3Icons && window.H3Icons.icon) || function () { return ''; };

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.prototype.slice.call((root || document).querySelectorAll(sel));

  // ------------------------------------------------------------------ utils
  function escHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  const escAttr = escHtml;

  function errText(e) {
    if (e == null) return '未知错误';
    if (typeof e === 'string') return e;
    if (e.message) return e.message;
    try { return JSON.stringify(e); } catch (_) { return String(e); }
  }

  function assetUrl(p) { if (!p) return ''; try { return convertFileSrc(p); } catch (_) { return p; } }

  function baseName(p) {
    const s = String(p || '');
    const i = Math.max(s.lastIndexOf('\\'), s.lastIndexOf('/'));
    return i >= 0 ? s.slice(i + 1) : s;
  }
  function clampInt(v, lo, hi, def) {
    let n = parseInt(v, 10);
    if (!isFinite(n)) n = def == null ? lo : def;
    return Math.min(hi, Math.max(lo, n));
  }
  function fmtBytes(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
    return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
  }
  function fmtElapsed(ms) {
    let s = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    const h = Math.floor(s / 3600); s -= h * 3600;
    const m = Math.floor(s / 60); s -= m * 60;
    const p = (x) => String(x).padStart(2, '0');
    return h > 0 ? `${h}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`;
  }
  function gcd(a, b) { a = Math.abs(a); b = Math.abs(b); while (b) { const t = a % b; a = b; b = t; } return a || 1; }
  function ratioLabel(w, h) {
    const r = w / h;
    const presets = [[16, 9], [4, 3], [3, 2], [1, 1], [9, 16], [3, 4], [2, 3], [21, 9]];
    for (let i = 0; i < presets.length; i++) {
      if (Math.abs(r - presets[i][0] / presets[i][1]) < 0.035) return '≈ ' + presets[i][0] + ':' + presets[i][1];
    }
    return r.toFixed(2) + ':1';
  }
  // --------------------------------------------------------------- constants
  const FRAME_OPTIONS = Array.from({ length: 20 }, (_, i) => 22 + 17 * i);
  const LIMITS = { images: 9, videos: 3, audios: 3 };
  const MODES = {
    t2va: { name: '文生视频', code: 'T2VA', icon: 'sparkles' },
    fl2va: { name: '首尾帧', code: 'FL2VA', icon: 'layers' },
    ref2va: { name: '多模态参考', code: 'REF2VA', icon: 'film' }
  };
  const SAMPLES = {
    t2va: '一位穿灰色风衣的年轻女性站在雨后的老城巷口，霓虹招牌倒映在湿漉漉的青石板上。她缓缓抬头看向镜头，轻轻吐出一口气。雨滴从屋檐滴落，远处传来模糊的爵士小号与细碎雨声。',
    fl2va: '镜头从左向右缓慢推进，人物自然地转头望向窗外，光影随之流动，环境声平稳延续。',
    ref2va: '参考 <Picture 1> 中的人物与配色，在 <Video 1> 的运镜节奏下出现于新的街景中，背景音乐延续 <Audio 1> 的旋律，加入轻微环境风声。'
  };
  const IMG_EXT = ['png', 'jpg', 'jpeg', 'webp'];
  const VID_EXT = ['webm', 'mkv'];
  const AUD_EXT = ['wav'];

  // 官方 README「磁盘流式权重加载」的 RAM / VRAM 预算表（MiB）：显存小的卡用这组预算
  // 会走磁盘分页（权重不常驻显存），避免把显存吃满后 vkAllocateMemory 失败。
  const BUDGET_TABLE = [
    { w: 640, h: 352, f: 56, ram: 1408, vram: 1408 },
    { w: 640, h: 352, f: 124, ram: 1408, vram: 2304 },
    { w: 640, h: 352, f: 243, ram: 1408, vram: 3712 },
    { w: 832, h: 480, f: 56, ram: 1408, vram: 2048 },
    { w: 832, h: 480, f: 124, ram: 1408, vram: 3584 },
    { w: 832, h: 480, f: 243, ram: 1408, vram: 5760 },
    { w: 1024, h: 1024, f: 124, ram: 1664, vram: 7424 },
    { w: 1280, h: 736, f: 56, ram: 1664, vram: 3584 },
    { w: 1280, h: 736, f: 124, ram: 1664, vram: 6784 },
    { w: 1280, h: 736, f: 243, ram: 1664, vram: 12416 },
    { w: 1920, h: 1088, f: 56, ram: 3072, vram: 6784 },
    { w: 1920, h: 1088, f: 124, ram: 3200, vram: 13952 },
    { w: 1920, h: 1088, f: 243, ram: 3200, vram: 26496 }
  ];
  function roundUp128(v) { return Math.max(128, Math.ceil(v / 128) * 128); }
  // 按分辨率与帧数给出建议预算：表内精确命中直接用表格；否则按「像素×帧数」比例从最接近的一行估算并向上取整。
  function suggestBudgets(w, h, frames) {
    w = Math.max(32, Number(w) || 832); h = Math.max(32, Number(h) || 480); frames = Math.max(1, Number(frames) || 124);
    const hit = BUDGET_TABLE.find(function (r) { return r.w === w && r.h === h && r.f === frames; });
    if (hit) return { ram: hit.ram, vram: hit.vram, exact: true };
    const proxy = w * h * frames;
    let best = BUDGET_TABLE[0], bestDiff = Infinity;
    BUDGET_TABLE.forEach(function (r) {
      const d = Math.abs(Math.log(proxy / (r.w * r.h * r.f)));
      if (d < bestDiff) { bestDiff = d; best = r; }
    });
    const k = proxy / (best.w * best.h * best.f);
    return { ram: Math.max(1408, roundUp128(best.ram * k)), vram: Math.max(1408, roundUp128(best.vram * k)), exact: false };
  }
  // 硬件栏/状态栏展示用的主显卡：取显存最大的那张（核显共享内存，不参与比较）
  function primaryGpu() {
    const gpus = (S.system && S.system.gpus) || [];
    let best = null;
    gpus.forEach(function (g) { if (!best || (Number(g.vramTotalMib) || 0) > (Number(best.vramTotalMib) || 0)) best = g; });
    return best || gpus[0] || null;
  }

  // ------------------------------------------------------------------ state
  function defaultForm() {
    return {
      mode: 't2va', prompt: '', width: 832, height: 480, frames: 124, steps: 50, seed: 42, gpu: -1,
      roughMode: 0, kvCacheMib: 6144, ramBudget: 0, vramBudget: 0, refImageShortEdge: 512, refVideoShortEdge: 768,
      keyframes: [], segments: [], flAudio: '', refImages: [], refVideos: [], refAudios: [], loras: [],
      outputFormat: 'webm', outputName: ''
    };
  }

  const S = {
    booted: false,
    settings: null, runtime: null, system: null, history: [], run: null, version: '',
    form: defaultForm(),
    page: 'studio',
    logText: '', logOffset: 0, logJobId: null, consoleTab: 'log', consoleOpen: true,
    stageKey: '', runBtnState: '', pollBusy: false, previewTimer: null, previewSeq: 0, cmdText: '',
    worksFilter: 'all', guideTab: 'ms',
    dlState: null, dlHandled: true, dlToastErr: false, dlBusy: false,
    modelDl: null, modelSource: (function () { try { return localStorage.getItem('h3.modelSource') || 'modelscope'; } catch (_) { return 'modelscope'; } })(),
    estRunning: false, refreshingSys: false,
    stageVideoKey: ''
  };

  window.__H3 = { state: S, refresh: function () { syncAllUI(true); renderStatusBar(); renderModels(); renderRuntimePage(); } }; // debugging hook

  // -------------------------------------------------------------- form model
  function buildParams() {
    const f = S.form;
    const mode = f.mode;
    const segs = mode === 'fl2va'
      ? f.segments.map(function (s) {
          const fr = (s.frames == null || s.frames === '') ? null : clampInt(s.frames, 1, 345, 124);
          const pr = (s.prompt || '').trim();
          return { frames: fr, prompt: pr || null };
        })
      : [];
    return {
      mode: mode,
      prompt: f.prompt || '',
      width: clampInt(f.width, 32, 4096, 832),
      height: clampInt(f.height, 32, 4096, 480),
      frames: clampInt(f.frames, 1, 345, 124),
      steps: clampInt(f.steps, 2, 1000, 50),
      seed: Math.max(0, Math.floor(Number(f.seed) || 0)),
      gpu: Number(f.gpu) || -1,
      roughMode: clampInt(f.roughMode, 0, 3, 0),
      kvCacheMib: clampInt(f.kvCacheMib, 1, 999999, 6144),
      ramBudget: Math.max(0, Math.floor(Number(f.ramBudget) || 0)),
      vramBudget: Math.max(0, Math.floor(Number(f.vramBudget) || 0)),
      refImageShortEdge: clampInt(f.refImageShortEdge, 32, 4096, 512),
      refVideoShortEdge: clampInt(f.refVideoShortEdge, 32, 768, 768),
      keyframes: mode === 'fl2va' ? f.keyframes.slice() : [],
      segments: segs,
      refImages: mode === 'ref2va' ? f.refImages.slice() : [],
      refVideos: mode === 'ref2va' ? f.refVideos.slice() : [],
      refAudios: mode === 'ref2va' ? f.refAudios.slice() : (mode === 'fl2va' && f.flAudio ? [f.flAudio] : []),
      loras: f.loras.map(function (l) { return { path: l.path, scale: Number(l.scale) || 1 }; }),
      outputFormat: f.outputFormat === 'mkv' ? 'mkv' : 'webm',
      outputName: (f.outputName || '').trim(),
      bakeModulations: ''
    };
  }

  function autoOutputName() {
    // The real timestamp is stamped by the backend the moment the run starts,
    // so the idle preview shows a stable placeholder instead of a ticking clock.
    const f = S.form;
    return 'h3-' + f.mode + '-<时间戳>.' + f.outputFormat;
  }

  // ------------------------------------------------------------------- toast
  function toast(msg, type, ms) {
    const root = $('#toast-root');
    if (!root) return;
    const ic = { ok: 'check', warn: 'alert', err: 'alert', info: 'info' }[type || 'info'] || 'info';
    const el = document.createElement('div');
    el.className = 'toast ' + (type || 'info');
    el.innerHTML = icon(ic) + '<span>' + escHtml(msg) + '</span>';
    root.appendChild(el);
    while (root.children.length > 4) root.removeChild(root.firstChild);
    setTimeout(function () {
      el.classList.add('out');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 260);
    }, ms || 3200);
  }

  // ------------------------------------------------------------------- modal
  function openModal(opts) {
    const root = $('#modal-root');
    const small = opts.small ? ' small' : '';
    root.innerHTML = `<div class="modal${small}" role="dialog" aria-modal="true">
        <div class="modal-head"><h3>${opts.icon ? icon(opts.icon) : ''}${escHtml(opts.title || '')}</h3><button class="icon-btn" data-modal-close type="button" title="关闭">${icon('x')}</button></div>
        <div class="modal-body selectable">${opts.body || ''}</div>
        ${opts.foot ? `<div class="modal-foot">${opts.foot}</div>` : ''}
      </div>`;
    root.classList.remove('hidden');
    $$('[data-modal-close]', root).forEach(function (b) { b.addEventListener('click', closeModal); });
    if (typeof opts.onMount === 'function') opts.onMount(root);
  }
  function closeModal() {
    const root = $('#modal-root');
    if (!root) return;
    root.classList.add('hidden');
    root.innerHTML = '';
  }

  async function copyText(text) {
    text = String(text == null ? '' : text);
    if (!text) return false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); return true; }
    } catch (_) { /* fall through */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (_) { return false; }
  }

  // ---------------------------------------------------------------- UI sync
  function setIfNotFocused(sel, v) {
    const el = typeof sel === 'string' ? $(sel) : sel;
    if (el && document.activeElement !== el) el.value = v;
  }
  function nearestFrameIndex(frames) {
    let best = 0, bestD = Infinity;
    for (let i = 0; i < FRAME_OPTIONS.length; i++) {
      const d = Math.abs(FRAME_OPTIONS[i] - frames);
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  function syncPromptUI() {
    const f = S.form;
    const ta = $('#prompt');
    if (document.activeElement !== ta) ta.value = f.prompt;
    $('#prompt-count').textContent = (f.prompt || '').trim().length + ' 字';
    const ph = {
      t2va: '描述你想要的画面、镜头、动作与声音…',
      fl2va: '描述关键帧之间的变化：主体动作、镜头运动、光影与声音…',
      ref2va: '描述要生成的场景，并用 <Picture 1> 等标签引用素材…'
    };
    ta.placeholder = ph[f.mode] || ph.t2va;
    const hints = {
      t2va: '支持中文提示词；结构化的英文描述通常更稳定，可点「示例」查看写法。',
      fl2va: '描述首帧到尾帧之间的动作、运镜与声音变化；多段时可分别填写每段提示词。',
      ref2va: '点击下方标签或直接输入 <Picture 1> / <Video 1> / <Audio 1> 引用对应素材，编号按同类型顺序从 1 开始。'
    };
    $('#prompt-hint').textContent = hints[f.mode] || hints.t2va;
    renderPromptTags();
  }

  function renderPromptTags() {
    const f = S.form;
    const tags = [];
    if (f.mode === 'ref2va') {
      f.refImages.forEach(function (_, i) { tags.push('<Picture ' + (i + 1) + '>'); });
      f.refVideos.forEach(function (_, i) { tags.push('<Video ' + (i + 1) + '>'); });
      f.refAudios.forEach(function (_, i) { tags.push('<Audio ' + (i + 1) + '>'); });
    } else if (f.mode === 'fl2va' && f.flAudio) {
      tags.push('<Audio 1>');
    }
    $('#prompt-tags').innerHTML = tags.map(function (t) {
      return `<button class="tag-chip" type="button" data-tag="${escAttr(t)}" title="插入到提示词">${escHtml(t)}</button>`;
    }).join('');
  }

  function insertPromptToken(token) {
    const ta = $('#prompt');
    const v = ta.value;
    const s = ta.selectionStart == null ? v.length : ta.selectionStart;
    const e = ta.selectionEnd == null ? s : ta.selectionEnd;
    const before = v.slice(0, s), after = v.slice(e);
    const pad = before && !/\s$/.test(before) ? ' ' : '';
    const ins = pad + token + ' ';
    ta.value = before + ins + after;
    const pos = (before + ins).length;
    ta.focus();
    try { ta.setSelectionRange(pos, pos); } catch (_) { /* ignore */ }
    S.form.prompt = ta.value;
    syncPromptUI();
    syncLaunchUI();
    schedulePreview();
    if (!S.run || S.run.status === 'idle') renderStage();
  }

  function syncSpecUI() {
    const f = S.form;
    setIfNotFocused('#f-width', f.width);
    setIfNotFocused('#f-height', f.height);
    $$('#res-chips .chip').forEach(function (c) {
      c.classList.toggle('active', +c.dataset.w === f.width && +c.dataset.h === f.height);
    });
    $('#res-meta').textContent = ratioLabel(f.width, f.height) + ' · ' + (f.width * f.height / 1e6).toFixed(2) + ' MP';

    const fr = $('#f-frames');
    const idx = nearestFrameIndex(f.frames);
    if (document.activeElement !== fr) fr.value = String(idx);
    fr.style.setProperty('--fill', ((idx / (FRAME_OPTIONS.length - 1)) * 100).toFixed(1) + '%');
    $('#frames-val').textContent = `${f.frames} 帧 · ${(f.frames / 24).toFixed(2)} 秒`;

    const st = $('#f-steps');
    const maxSteps = Math.max(50, f.steps);
    st.max = String(maxSteps);
    if (document.activeElement !== st) st.value = String(f.steps);
    const fill = Math.min(100, Math.max(0, ((f.steps - 2) / (maxSteps - 2)) * 100));
    st.style.setProperty('--fill', fill.toFixed(1) + '%');
    $('#steps-val').textContent = `${f.steps} 点 · ${f.steps - 1} 次 DiT 前向`;
    $$('#step-chips .chip').forEach(function (c) { c.classList.toggle('active', +c.dataset.steps === f.steps); });

    setIfNotFocused('#f-seed', f.seed);
  }

  function ensureGpuOptions() {
    const sel = $('#f-gpu');
    if (!sel) return;
    const gpus = (S.system && S.system.gpus) || [];
    const sig = gpus.map(function (g) { return g.index + ':' + g.name + ':' + g.vramTotalMib; }).join('|');
    if (sel.dataset.sig === sig) return;
    sel.dataset.sig = sig;
    let opts = `<option value="-1">自动选择（推荐）</option>`;
    const seen = {};
    gpus.forEach(function (g) {
      seen[g.index] = true;
      const gb = g.vramTotalMib > 0 ? ` · ${(g.vramTotalMib / 1024).toFixed(1)} GB` : '';
      opts += `<option value="${g.index}">GPU ${g.index} · ${escHtml(g.name || '未知设备')}${gb}</option>`;
    });
    sel.innerHTML = opts;
    sel.value = String(S.form.gpu);
  }

  const ROUGH_HINTS = [
    '0 精确（默认）：每步完整 DiT 前向。1 / 2 / 3 复用 K/V，约省 12%–24%，但会改变动作与声音。',
    '1 复用文本调制后的 K/V；文本没有变化的步跳过重复计算。',
    '2 复用文本与参考（FL2VA 首帧 / Ref2VA）调制后的 K/V。',
    '3 冻结文本、参考与时间步的 K/V 调制，并关闭 39 个负时间步，可省约 12% 的 DiT 前向。'
  ];

  function syncAdvancedUI() {
    const f = S.form;
    ensureGpuOptions();
    setIfNotFocused('#f-gpu', String(f.gpu));
    $$('#fmt-ctl button').forEach(function (b) { b.classList.toggle('active', b.dataset.fmt === f.outputFormat); });
    $$('#rough-ctl button').forEach(function (b) { b.classList.toggle('active', +b.dataset.rough === f.roughMode); });
    $('#rough-hint').textContent = ROUGH_HINTS[f.roughMode] || ROUGH_HINTS[0];
    setIfNotFocused('#f-kv', f.kvCacheMib);
    setIfNotFocused('#f-ram', f.ramBudget);
    setIfNotFocused('#f-vram', f.vramBudget);
    setIfNotFocused('#f-ref-edge', f.refImageShortEdge);
    setIfNotFocused('#f-refv-edge', f.refVideoShortEdge);
    setIfNotFocused('#f-outname', f.outputName);
    $('#outname-ext').textContent = '.' + f.outputFormat;

    const gpuLabel = Number(f.gpu) < 0 ? 'GPU 自动' : ('GPU ' + f.gpu);
    let s = `${gpuLabel} · rough ${f.roughMode} · 预算 ${f.ramBudget || '自动'}/${f.vramBudget || '自动'}`;
    if (f.loras.length) s += ` · LoRA ×${f.loras.length}`;
    $('#adv-summary').textContent = s;
  }

  // ------------------------------------------------------------- keyframes
  function syncSegments() {
    const n = Math.max(0, S.form.keyframes.length - 1);
    const segs = S.form.segments;
    while (segs.length < n) segs.push({ frames: null, prompt: '' });
    while (segs.length > n) segs.pop();
  }

  function renderKeyframes() {
    const kfs = S.form.keyframes;
    $('#kf-count').textContent = String(kfs.length);
    const strip = $('#kf-strip');
    let html = kfs.map(function (p, i) {
      const tag = kfs.length === 1 ? '首帧' : (i === 0 ? '首帧' : (i === kfs.length - 1 ? '尾帧' : '中间 ' + i));
      return `<div class="kf-item" title="${escAttr(p)}">
        <img src="${escAttr(assetUrl(p))}" alt="" draggable="false" />
        <span class="kf-tag">${tag}</span>
        <div class="kf-actions">
          <button type="button" data-kf-act="left" data-idx="${i}" title="前移" ${i === 0 ? 'disabled' : ''}>${icon('arrow-left')}</button>
          <button type="button" data-kf-act="right" data-idx="${i}" title="后移" ${i === kfs.length - 1 ? 'disabled' : ''}>${icon('arrow-right')}</button>
          <button type="button" class="del" data-kf-act="del" data-idx="${i}" title="移除">${icon('x')}</button>
        </div>
      </div>`;
    }).join('');
    html += `<button class="kf-add" id="kf-add-tile" type="button">${icon('plus')}<span>添加关键帧</span></button>`;
    strip.innerHTML = html;
  }

  function renderSegments() {
    const wrap = $('#seg-list');
    if (!wrap) return;
    const kfs = S.form.keyframes;
    const n = Math.max(0, kfs.length - 1);
    if (n === 0) {
      wrap.innerHTML = `<div class="hint">当前 ${kfs.length} 张关键帧。单张首帧会直接生成；至少 2 张才会出现分段设置。</div>`;
      return;
    }
    let html = '';
    for (let i = 0; i < n; i++) {
      const seg = S.form.segments[i] || { frames: null, prompt: '' };
      const frames = (seg.frames == null || seg.frames === '') ? S.form.frames : seg.frames;
      html += `<div class="seg-row" data-seg="${i}">
        <span class="seg-idx">段 ${i + 1} · ${i + 1}→${i + 2}</span>
        <div class="num-field"><input type="number" data-seg-frames="${i}" min="1" max="345" step="1" value="${frames}" /><span class="suffix">帧</span></div>
        <span class="hint" data-seg-secs="${i}" style="width:50px;flex:none">${(frames / 24).toFixed(2)}s</span>
        <input class="text-input" type="text" data-seg-prompt="${i}" placeholder="本段提示词（留空用共享）" value="${escAttr(seg.prompt || '')}" />
      </div>`;
    }
    wrap.innerHTML = html;
  }

  function renderFlAudio() {
    const p = S.form.flAudio;
    $('#fl-audio-chip').innerHTML = p
      ? `<div class="ref-chip" title="${escAttr(p)}"><span class="rc-thumb">${icon('music')}</span><span class="rc-name">${escHtml(baseName(p))}</span><button class="rc-x" data-fl-audio-rm type="button" title="移除">${icon('x')}</button></div>`
      : '';
    $('#btn-add-fl-audio').disabled = !!p;
  }

  function addKeyframes(paths) {
    let added = 0;
    (paths || []).forEach(function (p) {
      if (!p || S.form.keyframes.indexOf(p) >= 0) return;
      S.form.keyframes.push(p);
      added++;
    });
    if (!added) return;
    syncSegments();
    renderKeyframes();
    renderSegments();
    syncLaunchUI(); schedulePreview();
    if (!S.run || S.run.status === 'idle') renderStage();
    toast('已添加 ' + added + ' 张关键帧', 'ok');
  }

  // -------------------------------------------------------------------- refs
  function renderRefList(kind, list) {
    const root = $('#ref-' + kind);
    root.innerHTML = list.map(function (p, i) {
      let thumb;
      if (kind === 'images') thumb = `<img class="rc-thumb" src="${escAttr(assetUrl(p))}" alt="" />`;
      else if (kind === 'videos') thumb = `<span class="rc-thumb">${icon('video')}</span>`;
      else thumb = `<span class="rc-thumb">${icon('music')}</span>`;
      return `<div class="ref-chip" title="${escAttr(p)}">${thumb}<span class="rc-name">${escHtml(baseName(p))}</span><button class="rc-x" data-ref-rm="${kind}" data-idx="${i}" type="button" title="移除">${icon('x')}</button></div>`;
    }).join('');
  }

  function renderRefs() {
    renderRefList('images', S.form.refImages);
    renderRefList('videos', S.form.refVideos);
    renderRefList('audios', S.form.refAudios);
    $('#cnt-image').textContent = S.form.refImages.length + ' / ' + LIMITS.images;
    $('#cnt-video').textContent = S.form.refVideos.length + ' / ' + LIMITS.videos;
    $('#cnt-audio').textContent = S.form.refAudios.length + ' / ' + LIMITS.audios;
    renderPromptTags();
  }

  function addRefs(kind, paths) {
    const key = kind === 'image' ? 'refImages' : kind === 'video' ? 'refVideos' : 'refAudios';
    const limitKey = kind === 'image' ? 'images' : kind === 'video' ? 'videos' : 'audios';
    const list = S.form[key];
    let added = 0, skipped = 0;
    (paths || []).forEach(function (p) {
      if (!p || list.indexOf(p) >= 0) return;
      if (list.length >= LIMITS[limitKey]) { skipped++; return; }
      list.push(p); added++;
    });
    if (skipped > 0) toast(`最多 ${LIMITS[limitKey]} 个${kind === 'image' ? '图片' : kind === 'video' ? '视频' : '音频'}，已忽略 ${skipped} 个`, 'warn');
    if (!added) return;
    renderRefs();
    schedulePreview();
    if (!S.run || S.run.status === 'idle') renderStage();
  }

  // -------------------------------------------------------------------- lora
  function loraPresetSteps(path) {
    const n = baseName(path).toLowerCase();
    if (n.indexOf('orbit') >= 0) return 29;
    if (n.indexOf('pika') >= 0) {
      if (/8.?step/.test(n)) return 9;
      if (/4.?step/.test(n)) return 5;
      if (/2.?step/.test(n)) return 3;
      return 5;
    }
    if (/8.?step/.test(n)) return 9;
    if (/4.?step/.test(n)) return 5;
    if (/2.?step/.test(n)) return 3;
    if (n.indexOf('turbo') >= 0) return 7;
    if (n.indexOf('pi_h3') >= 0 || n.indexOf('pi-h3') >= 0) return 3;
    return null;
  }

  function addLoras(paths) {
    let added = 0, preset = null;
    (paths || []).forEach(function (p) {
      if (!p || S.form.loras.some(function (l) { return l.path === p; })) return;
      S.form.loras.push({ path: p, scale: 1.0 });
      added++;
      if (preset == null) preset = loraPresetSteps(p);
    });
    if (!added) return;
    if (preset != null && preset >= 2 && preset <= 1000) {
      S.form.steps = preset;
      syncSpecUI();
      toast(`已识别加速 LoRA，步数自动设为 ${preset} 点`, 'info');
    } else {
      toast('已添加 ' + added + ' 个 LoRA', 'ok');
    }
    renderLoras();
    syncAdvancedUI();
    syncLaunchUI(); schedulePreview();
  }

  function renderLoras() {
    const root = $('#lora-list');
    const list = S.form.loras;
    if (!list.length) {
      root.innerHTML = `<div class="hint" style="padding:0 0 4px">暂未添加 LoRA。加速 LoRA 可把 50 步降到 3–9 步；按文件名自动识别 pi-H3 / Pika / 2·4·8 step / Orbit。</div>`;
      return;
    }
    root.innerHTML = list.map(function (l, i) {
      return `<div class="lora-item" data-lora="${i}">
        <span class="ln" title="${escAttr(l.path)}">${escHtml(baseName(l.path))}</span>
        <input class="text-input mono ls" type="number" data-lora-scale="${i}" min="0" max="4" step="0.05" value="${Number(l.scale)}" title="强度" />
        <span class="lv" data-lora-val="${i}">×${Number(l.scale)}</span>
        <button class="lx" data-lora-rm="${i}" type="button" title="移除">${icon('x')}</button>
      </div>`;
    }).join('');
  }

  // ------------------------------------------------------------- console/log
  function lastLogLine() {
    const lines = (S.logText || '').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      const l = lines[i].trim();
      if (l) return l;
    }
    return '';
  }

  function colorizeLine(line) {
    const e = escHtml(line);
    if (/error|failed|invalid|cannot|unable|not enough|out of memory|unsupported|exception/i.test(line)) return `<span class="ln-err">${e}</span>`;
    if (/^DiT\s/.test(line)) return `<span class="ln-hi">${e}</span>`;
    if (/^(model|gpu-id|workflow|steps|seed|rough-mode|canvas|prompt|output-path|lora|kv-cache|ram-budget|vram-budget|T2VA|FL2VA|Ref2VA|packed rows)/.test(line)) return `<span class="ln-dim">${e}</span>`;
    if (/\bdone\b|\bfinished\b|\bcomplete[d]?\b/i.test(line)) return `<span class="ln-ok">${e}</span>`;
    if (/warn/i.test(line)) return `<span class="ln-warn">${e}</span>`;
    return e;
  }

  function renderLogView(scroll) {
    const v = $('#log-view');
    if (!v) return;
    const text = S.logText || '';
    if (!text) {
      v.innerHTML = '<span class="log-empty">运行日志会在这里实时滚动显示…</span>';
      return;
    }
    let lines = text.split('\n');
    if (lines.length > 2400) lines = lines.slice(lines.length - 2400);
    v.innerHTML = lines.map(colorizeLine).join('\n');
    if (scroll && $('#auto-scroll') && $('#auto-scroll').checked) v.scrollTop = v.scrollHeight;
  }

  function renderCmdView() {
    const v = $('#cmd-view');
    if (!v) return;
    const t = S.cmdText || '';
    if (!t) { v.innerHTML = '<span class="log-empty">填写提示词后，这里会生成完整命令行。</span>'; return; }
    if (t.charAt(0) === '⚠') { v.innerHTML = `<span class="ln-err">${escHtml(t)}</span>`; return; }
    v.textContent = t;
  }

  function setConsoleOpen(open) {
    S.consoleOpen = !!open;
    const c = $('#console-card');
    if (c) c.classList.toggle('collapsed', !S.consoleOpen);
    const b = $('#btn-toggle-console');
    if (b) b.innerHTML = icon(S.consoleOpen ? 'chevron-down' : 'chevron-up');
  }

  function setConsoleTab(tab) {
    S.consoleTab = tab === 'cmd' ? 'cmd' : 'log';
    $$('.console-tabs .ctab').forEach(function (b) { b.classList.toggle('active', b.dataset.tab === S.consoleTab); });
    $('#log-view').classList.toggle('hidden', S.consoleTab !== 'log');
    $('#cmd-view').classList.toggle('hidden', S.consoleTab !== 'cmd');
  }

  function schedulePreview() {
    clearTimeout(S.previewTimer);
    S.previewTimer = setTimeout(refreshPreview, 320);
  }
  async function refreshPreview() {
    const seq = ++S.previewSeq;
    let text = '';
    try { text = await invoke('preview_command', { params: buildParams() }); }
    catch (e) { text = '⚠ ' + errText(e); }
    if (seq !== S.previewSeq) return;
    S.cmdText = text || '';
    renderCmdView();
  }

  // ------------------------------------------------------------- status bar
  function capsOf(runtime) {
    const md = (runtime && runtime.models) || {};
    return { t2va: !!md.capT2va, fl2va: !!md.capFl2va, ref2va: !!md.capRef2va, refVideo: !!md.capRefVideo, refAudio: !!md.capRefAudio };
  }

  function renderStatusBar() {
    const rt = S.runtime || {};
    const md = rt.models || {};
    const sys = S.system || {};
    const rEl = $('#sb-runtime'), mEl = $('#sb-model');
    rEl.querySelector('.sb-dot').className = 'sb-dot ' + (rt.exeExists ? 'on' : 'off');
    rEl.querySelector('.sb-label').textContent = rt.exeExists ? ('运行时 · ' + baseName(rt.resolvedExe || 'h3-ncnn-vulkan.exe')) : '运行时未就绪（点击下载）';
    rEl.title = rt.resolvedExe || '';
    const caps = capsOf(rt);
    let mText = '模型未找到';
    if (md.complete) mText = '模型 · ' + (md.sizeGib || 0).toFixed(1) + ' GiB';
    else if (md.exists) mText = '模型不完整';
    mEl.querySelector('.sb-dot').className = 'sb-dot ' + (md.complete ? 'on' : (md.exists ? 'warn' : 'off'));
    mEl.querySelector('.sb-label').textContent = mText;
    mEl.title = (md.dir || '') + '\n' + ['T2VA ' + (caps.t2va ? '✓' : '✗'), 'FL2VA ' + (caps.fl2va ? '✓' : '✗'), 'Ref2VA ' + (caps.ref2va ? '✓' : '✗')].join(' · ');

    // sidebar mini status card
    const scR = $('#sc-rt-dot'), scRT = $('#sc-rt-text'), scM = $('#sc-md-dot'), scMT = $('#sc-md-text');
    if (scR) scR.className = 'sb-dot ' + (rt.exeExists ? 'on' : 'off');
    if (scRT) scRT.textContent = rt.exeExists ? '运行时已就绪' : '运行时未就绪';
    if (scM) scM.className = 'sb-dot ' + (md.complete ? 'on' : (md.exists ? 'warn' : 'off'));
    if (scMT) scMT.textContent = md.complete ? ('模型就绪 · ' + (md.sizeGib || 0).toFixed(1) + ' GiB') : (md.exists ? '模型不完整' : '模型未找到');

    const gpus = sys.gpus || [];
    const g = primaryGpu();
    $('#sb-gpu-text').textContent = g ? `${g.name}${g.vramTotalMib > 0 ? ' · ' + (g.vramFreeMib / 1024).toFixed(1) + '/' + (g.vramTotalMib / 1024).toFixed(1) + ' GB' : ''}` : '未检测到 GPU';
    const ramTot = sys.ramTotalMib || 0, ramFree = sys.ramFreeMib || 0;
    $('#sb-ram-meter').style.width = ramTot > 0 ? Math.min(100, Math.round((1 - ramFree / ramTot) * 100)) + '%' : '0%';
    $('#sb-ram-text').textContent = ramTot > 0 ? `${(ramFree / 1024).toFixed(1)} / ${(ramTot / 1024).toFixed(1)} GB 可用` : '—';
    $('#sb-disk-text').textContent = sys.outputDiskFreeGib != null ? `${sys.outputDiskFreeGib.toFixed(1)} GB 可用` : '—';
    $('#sb-version').textContent = S.version ? ('v' + S.version) : 'v1.0.0';
  }

  function renderTbStatus() {
    const el = $('#tb-status'), t = $('#tb-status-text');
    const r = S.run || {};
    el.classList.remove('running', 'error');
    if (r.status === 'running') {
      el.classList.add('running');
      t.textContent = `生成中 ${Math.round((r.progress || 0) * 100)}%`;
    } else if (r.status === 'failed') {
      el.classList.add('error');
      t.textContent = '上次失败';
    } else {
      t.textContent = '就绪';
    }
  }

  function updateLaunchInfo() {
    const info = $('#launch-info');
    const r = S.run || { status: 'idle' };
    if (r.status === 'running') {
      info.innerHTML = `<b>${escHtml((MODES[r.mode] || {}).name || r.mode || '')}</b> 正在生成 · ${Math.round((r.progress || 0) * 100)}% · ${escHtml(r.stage || '')}`;
      return;
    }
    const f = S.form;
    const mm = MODES[f.mode] || MODES.t2va;
    const out = f.outputName ? (f.outputName.replace(/[\\/:*?"<>|]/g, '_') + (/\.[a-z0-9]+$/i.test(f.outputName) ? '' : '.' + f.outputFormat)) : autoOutputName();
    info.innerHTML = `输出 → <b>${escHtml(out)}</b> · ${mm.code} · ${f.width}×${f.height} · ${f.frames} 帧 · ${f.steps} 步`;
    info.title = f.outputName ? '' : '未填写文件名时，实际文件名为 h3-模式-开始时间戳，在点击「开始创作」时生成';
  }

  function syncLaunchUI() {
    const r = S.run || { status: 'idle' };
    const running = r.status === 'running';
    const bar = $('#launch-bar');
    if (bar) bar.classList.toggle('running', running);
    const btn = $('#btn-run');
    const state = running ? 'cancel' : 'run';
    if (S.runBtnState !== state && btn) {
      S.runBtnState = state;
      btn.innerHTML = state === 'cancel'
        ? icon('stop') + '取消任务'
        : icon('zap') + '<span id="btn-run-label">开始创作</span>';
      btn.classList.toggle('primary', state !== 'cancel');
      btn.classList.toggle('danger', state === 'cancel');
    }
    const est = $('#btn-estimate');
    if (est) est.disabled = running || S.estRunning;
    updateLaunchInfo();
    const pbar = $('#launch-progress-bar');
    if (pbar) pbar.style.width = running ? Math.round((r.progress || 0) * 100) + '%' : '0%';
  }

  // -------------------------------------------------------------------- stage
  function updateRunningStage() {
    const r = S.run;
    if (!r || r.status !== 'running') return;
    const c = 2 * Math.PI * 80;
    const prog = Math.min(1, Math.max(0, r.progress || 0));
    const fg = $('#ring-fg');
    if (fg) fg.setAttribute('stroke-dashoffset', (c * (1 - prog)).toFixed(2));
    const p = $('#ring-pct');
    if (p) p.innerHTML = Math.round(prog * 100) + '<small>%</small>';
    const st = $('#ring-stage');
    if (st) st.textContent = r.stage || '准备中';
    const t = $('#run-title');
    if (t) t.textContent = r.title || r.prompt || '';
    const e = $('#run-elapsed');
    if (e) e.textContent = fmtElapsed(Date.now() - (r.startedAt || Date.now()));
    const s = $('#run-steps');
    if (s) s.textContent = r.stepsTotal > 0 ? `${r.stepsDone || 0} / ${r.stepsTotal}` : '—';
    const tk = $('#run-ticker-text');
    if (tk) tk.textContent = lastLogLine() || '等待日志…';
    const pbar = $('#launch-progress-bar');
    if (pbar) pbar.style.width = Math.round(prog * 100) + '%';
  }

  function lastDoneItem() {
    for (let i = 0; i < S.history.length; i++) if (S.history[i].status === 'done') return S.history[i];
    return null;
  }

  function renderStage() {
    const body = $('#stage-body'), chips = $('#stage-chips'), foot = $('#stage-foot'), card = $('#stage-card'), sub = $('#stage-sub');
    if (!body) return;
    const r = S.run || { status: 'idle' };
    const status = r.status || 'idle';
    card.classList.remove('running', 'done', 'failed', 'canceled');
    if (status !== 'idle') card.classList.add(status);
    const f = S.form;
    const mode = status === 'idle' ? f.mode : r.mode;
    const mm = MODES[mode] || MODES.t2va;
    const rtSig = (S.runtime ? (S.runtime.exeExists ? '1' : '0') + (S.runtime.models && S.runtime.models.complete ? '1' : '0') : '00');
    const key = status === 'idle'
      ? `idle|${mode}|${f.width}x${f.height}|${f.frames}|${f.steps}|${f.seed}|${rtSig}`
      : `${status}|${r.jobId || ''}|${status === 'done' ? S.history.length : ''}`;
    if (S.stageKey === key) { if (status === 'running') updateRunningStage(); return; }
    S.stageKey = key;

    if (status === 'idle') {
      sub.textContent = '等待创作';
      chips.innerHTML = `<span class="meta-chip">${icon(mm.icon)} ${mm.code}</span><span class="meta-chip">${f.width}×${f.height}</span><span class="meta-chip">${f.frames} 帧 · ${(f.frames / 24).toFixed(2)}s</span><span class="meta-chip">${f.steps} 步</span>`;
      const caps = capsOf(S.runtime);
      body.innerHTML = `<div class="idle-art">
        <div class="orb"><div class="orb-core"><img src="icon.png" alt="" draggable="false" /></div></div>
        <h3>准备就绪，等待下一个镜头</h3>
        <p>选择左侧工作流、写下提示词，H3 会在本机 Vulkan 显卡上生成带立体声的视频。</p>
        <div class="cap-badges">
          <span class="cap ${caps.t2va ? 'on' : ''}">${icon('sparkles')} T2VA 文生视频</span>
          <span class="cap ${caps.fl2va ? 'on' : ''}">${icon('layers')} FL2VA 首尾帧</span>
          <span class="cap ${caps.ref2va ? 'on' : ''}">${icon('film')} Ref2VA 多模态参考</span>
        </div>
      </div>`;
      const last = lastDoneItem();
      foot.innerHTML = `<div class="left"><span class="hint">提示：图片 / 视频 / 音频 / LoRA / exe 均可直接拖进窗口。</span></div><div class="right">${last ? `<button class="btn ghost" data-act="play-last" type="button">${icon('play')} 上次作品</button>` : ''}<button class="btn ghost" data-act="open-output" type="button">${icon('folder')} 输出目录</button></div>`;
      return;
    }

    if (status === 'running') {
      sub.textContent = '生成中';
      chips.innerHTML = `<span class="meta-chip">${icon(mm.icon)} ${mm.code}</span><span class="meta-chip">${icon('gauge')} ${Math.round((r.progress || 0) * 100)}%</span><span class="meta-chip">${icon('clock')} <span id="chip-elapsed">00:00</span></span>`;
      const c = 2 * Math.PI * 80;
      body.innerHTML = `<div class="run-art">
        <div class="ring">
          <svg viewBox="0 0 188 188">
            <defs><linearGradient id="ringGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="var(--accent-1)"/><stop offset="0.5" stop-color="var(--accent-2)"/><stop offset="1" stop-color="var(--accent-3)"/></linearGradient></defs>
            <circle class="ring-bg" cx="94" cy="94" r="80"></circle>
            <circle class="ring-fg" id="ring-fg" cx="94" cy="94" r="80" stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${c.toFixed(2)}"></circle>
          </svg>
          <div class="ring-inner"><div class="ring-pct" id="ring-pct">0<small>%</small></div><div class="ring-stage" id="ring-stage">加载模型与权重</div></div>
        </div>
        <div class="run-title" id="run-title">${escHtml(r.title || r.prompt || '')}</div>
        <div class="run-meta"><span>已用时 <b id="run-elapsed">00:00</b></span><span>DiT 前向 <b id="run-steps">0 / ${r.stepsTotal || 0}</b></span></div>
        <div class="run-ticker"><i class="pulse"></i><span id="run-ticker-text">等待日志…</span></div>
      </div>`;
      foot.innerHTML = `<div class="left"><span class="hint">运行中可以最小化窗口；关闭应用会终止推理进程。</span></div><div class="right"><button class="btn ghost" data-act="open-log" type="button">${icon('eye')} 查看日志</button><button class="btn ghost danger" data-act="cancel" type="button">${icon('stop')} 取消任务</button></div>`;
      updateRunningStage();
      return;
    }

    if (status === 'done') {
      sub.textContent = '生成完成';
      const it = S.history.find(function (h) { return h.id === r.jobId; });
      const secs = (r.finishedAt && r.startedAt) ? ((r.finishedAt - r.startedAt) / 1000) : (it ? it.elapsedSecs : 0);
      const bits = [];
      if (it) {
        bits.push(`<span class="meta-chip">${icon('monitor')} ${it.width}×${it.height}</span>`);
        bits.push(`<span class="meta-chip">${it.frames} 帧</span>`);
        bits.push(`<span class="meta-chip">${it.steps} 步</span>`);
        bits.push(`<span class="meta-chip">${icon('dice')} ${it.seed}</span>`);
        if (it.fileSize > 0) bits.push(`<span class="meta-chip">${icon('hard-drive')} ${fmtBytes(it.fileSize)}</span>`);
      }
      if (secs) bits.push(`<span class="meta-chip">${icon('clock')} ${secs.toFixed(1)} s</span>`);
      chips.innerHTML = `<span class="meta-chip">${icon(mm.icon)} ${mm.code}</span>` + bits.slice(0, 2).join('');
      body.innerHTML = `<div class="video-wrap">
        <span class="video-badge">${icon('check')} 生成完成</span>
        <video id="stage-video" controls autoplay loop playsinline preload="auto" draggable="false"></video>
      </div>`;
      const video = $('#stage-video');
      video.src = assetUrl(r.outputPath);
      video.addEventListener('error', function () {
        const wrap = video.parentElement;
        if (!wrap) return;
        video.remove();
        const d = document.createElement('div');
        d.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:8px;color:var(--text-3);font-size:12px;padding:30px;text-align:center;max-width:420px';
        d.innerHTML = icon('film') + '<span>内置内核无法播放此封装（例如 .mkv 无损），请点击「打开位置」用本地播放器观看。</span>';
        wrap.appendChild(d);
      });
      const pr = video.play && video.play();
      if (pr && pr.catch) pr.catch(function () { /* autoplay blocked; native controls remain */ });
      foot.innerHTML = `<div class="left">${bits.join('')}</div><div class="right"><button class="mini-btn" data-act="open-output" type="button">${icon('folder')} 打开位置</button><button class="mini-btn" data-act="copy-cmd" type="button">${icon('copy')} 复制命令</button><button class="mini-btn" data-act="regen" type="button">${icon('refresh')} 再生成一次</button></div>`;
      return;
    }

    if (status === 'failed') {
      sub.textContent = '生成失败';
      chips.innerHTML = `<span class="meta-chip">${icon(mm.icon)} ${mm.code}</span><span class="meta-chip">${icon('alert')} 退出码 ${r.exitCode != null ? r.exitCode : '?'}</span>`;
      body.innerHTML = `<div class="fail-art">
        <div class="orb"><div class="fail-ico">${icon('alert')}</div></div>
        <h3>生成失败</h3>
        <p>可以展开下方日志查看细节，或复制命令行到终端手动排查。</p>
        <div class="fail-box">${escHtml(r.error || '未知错误')}</div>
        <div class="cap-badges">
          <button class="btn ghost" data-act="regen" type="button">${icon('refresh')} 重试</button>
          <button class="btn ghost" data-act="open-log" type="button">${icon('eye')} 查看日志</button>
        </div>
      </div>`;
      foot.innerHTML = `<div class="left"><span class="hint">日志已保存：${escHtml(r.logPath || '')}</span></div><div class="right"><button class="mini-btn" data-act="copy-cmd" type="button">${icon('copy')} 复制命令</button></div>`;
      return;
    }

    // canceled
    sub.textContent = '已取消';
    chips.innerHTML = `<span class="meta-chip">${icon(mm.icon)} ${mm.code}</span>`;
    body.innerHTML = `<div class="cancel-art">
      <div class="orb"><div class="cancel-ico">${icon('stop')}</div></div>
      <h3>任务已取消</h3>
      <p>输出文件可能不完整。可以调整参数后重新开始。</p>
      <div class="cap-badges"><button class="btn ghost" data-act="regen" type="button">${icon('refresh')} 重新开始</button></div>
    </div>`;
    foot.innerHTML = `<div class="left"><span class="hint">取消后推理进程已终止。</span></div><div class="right"></div>`;
  }

  function renderRunUI() {
    renderTbStatus();
    syncLaunchUI();
    renderStage();
  }

  // ------------------------------------------------------------------- actions
  function fmtLongDur(sec) {
    if (sec < 3600) return Math.max(1, Math.round(sec / 60)) + ' 分钟';
    const h = sec / 3600;
    return (h >= 10 ? Math.round(h) : h.toFixed(1)) + ' 小时';
  }
  // 小显存磁盘分页的长任务二次确认；返回 Promise<boolean>
  function confirmSlowRun(estSec, params, vramTotal) {
    return new Promise(function (resolve) {
      let settled = false;
      function done(v) { if (settled) return; settled = true; closeModal(); resolve(v); }
      const sugStep = 1050 * (640 * 352 * 56) / (832 * 480 * 124);
      const sugSec = sugStep * 5 + 1650; // 640×352 / 56 帧 / 6 步
      openModal({
        title: '小显存磁盘分页：这次生成会很慢', icon: 'clock',
        body: `<p>当前显卡可用显存约 <b>${(vramTotal / 1024).toFixed(1)} GB</b>，引擎需要把权重分页到磁盘，按实测速度估算：</p>
          <p>当前设置 <b>${params.width}×${params.height} · ${params.frames} 帧 · ${params.steps} 步</b> 预计约 <b>${fmtLongDur(estSec)}</b>。</p>
          <p>建议改为 <b>640×352、56 帧、6～12 步</b>（约 ${fmtLongDur(sugSec)} 起，步数越高越久），并保持电源接通。运行期间应用会自动阻止系统自动睡眠；但请不要合盖或手动让电脑睡眠，否则 Vulkan 上下文会丢失、任务必然失败。</p>`,
        foot: `<button class="btn ghost" data-modal-close type="button">取消，改参数</button><button class="btn primary" id="dlg-slow-go" type="button">仍然开始</button>`,
        onMount: function (root) {
          $$('[data-modal-close]', root).forEach(function (b) { b.addEventListener('click', function () { done(false); }); });
          const g = $('#dlg-slow-go', root);
          if (g) g.addEventListener('click', function () { done(true); });
        }
      });
    });
  }

  async function startRun() {
    if (S.run && S.run.status === 'running') { await cancelRun(); return; }
    let params = buildParams();
    // 小显存卡（总显存 ≤ 8 GiB）且用户没手填预算时，自动按引擎 README 的磁盘流式预算表填好，
    // 避免「自动预算」把显存吃满导致 vkAllocateMemory failed。
    if (!params.ramBudget || !params.vramBudget) {
      const sysG = (S.system && S.system.gpus) || [];
      let pg = null;
      if (params.gpu >= 0) pg = sysG.find(function (x) { return x.index === params.gpu; });
      if (!pg) pg = primaryGpu();
      const vramTotal = pg ? (pg.vramTotalMib || 0) : 0;
      if (vramTotal > 0 && vramTotal <= 8192) {
        const sb = suggestBudgets(params.width, params.height, params.frames);
        if (!S.form.ramBudget) S.form.ramBudget = sb.ram;
        if (!S.form.vramBudget) S.form.vramBudget = sb.vram;
        setIfNotFocused('#f-ram', S.form.ramBudget);
        setIfNotFocused('#f-vram', S.form.vramBudget);
        syncAdvancedUI();
        params = buildParams();
        toast(`检测到 ${(vramTotal / 1024).toFixed(0)} GB 小显存，已自动按官方磁盘流式预算表填入：RAM ${sb.ram} / VRAM ${sb.vram} MiB`, 'info', 5000);
      }
    }
    if (!params.prompt.trim() && params.mode !== 'fl2va') {
      toast('请先填写提示词', 'warn');
      $('#prompt').focus();
      return;
    }
    // 小显存卡只能走磁盘分页，速度按实测（GTX 1060 6GB @832×480×124：约 1050 s/步）估算，
    // 超过 2 小时先确认一次，避免用户挂机一整夜还以为卡住了。
    {
      const selGpu = (params.gpu >= 0 ? ((S.system && S.system.gpus) || []).find(function (x) { return x.index === params.gpu; }) : null) || primaryGpu();
      const vramTotal = selGpu ? (selGpu.vramTotalMib || 0) : 0;
      if (vramTotal > 0 && vramTotal <= 8192) {
        const stepSec = 1050 * (params.width * params.height * params.frames) / (832 * 480 * 124);
        const estSec = stepSec * Math.max(1, params.steps - 1) + 1650;
        if (estSec >= 7200) {
          const go = await confirmSlowRun(estSec, params, vramTotal);
          if (!go) return;
        }
      }
    }
    const btn = $('#btn-run');
    btn.disabled = true;
    try {
      const v = await invoke('start_generation', { params: params });
      S.logText = ''; S.logOffset = 0; S.logJobId = v.jobId || null;
      S.run = v; S.stageKey = '';
      setConsoleOpen(true);
      renderLogView(false);
      renderRunUI();
      toast('已开始生成', 'info');
    } catch (e) {
      toast(errText(e), 'err', 6000);
      const msg = errText(e);
      if (/运行时|h3-ncnn-vulkan|模型/.test(msg)) {
        setConsoleOpen(true);
        S.logText += '\n[错误] ' + msg + '\n';
        renderLogView(true);
      }
    }
    btn.disabled = false;
    syncLaunchUI();
  }

  async function cancelRun() {
    try { await invoke('cancel_run'); toast('正在取消任务…', 'info'); }
    catch (e) { toast('取消失败：' + errText(e), 'err'); }
  }

  async function runEstimate() {
    if (S.estRunning) return;
    S.estRunning = true;
    const btn = $('#btn-estimate');
    btn.disabled = true;
    toast('正在运行 --estimate-memory，请稍候…', 'info');
    let res = null;
    try { res = await invoke('estimate_memory', { params: buildParams() }); }
    catch (e) { res = { ok: false, error: errText(e), output: '', cmdline: '' }; }
    S.estRunning = false;
    btn.disabled = !!(S.run && S.run.status === 'running');
    if (!res) return;
    let body = '';
    body += `<div class="est-meta">${res.ok
      ? `<span class="state-pill ok">${icon('check')} 估算完成</span><span class="meta-chip">${icon('clock')} ${fmtElapsed(res.elapsedMs)}</span>`
      : `<span class="state-pill bad">${icon('alert')} 估算失败</span>`}</div>`;
    if (res.cmdline) body += `<div class="cmdline-box">${escHtml(res.cmdline)}</div>`;
    if (res.error) body += `<div class="note-banner">${icon('alert')}<div>${escHtml(res.error)}</div></div>`;
    body += `<pre class="est-pre">${escHtml(res.output || '（无输出）')}</pre>`;
    openModal({
      title: '显存与内存估算', icon: 'gauge', body: body,
      foot: `<button class="btn ghost" data-copy-est type="button">${icon('copy')} 复制结果</button><button class="btn primary" data-modal-close type="button">知道了</button>`,
      onMount: function (root) {
        const c = $('[data-copy-est]', root);
        if (c) c.addEventListener('click', async function () { toast((await copyText((res.cmdline || '') + '\n\n' + (res.output || res.error || ''))) ? '已复制' : '复制失败', 'ok'); });
      }
    });
  }

  // ----------------------------------------------------------------- polling
  async function tick() {
    if (!S.booted || S.pollBusy) return;
    S.pollBusy = true;
    try {
      let v = await invoke('get_run_state', { offset: S.logOffset });
      if ((v.jobId || null) !== S.logJobId) {
        S.logJobId = v.jobId || null;
        S.logText = ''; S.logOffset = 0;
        if (v.jobId) v = await invoke('get_run_state', { offset: 0 });
      }
      if (v.logAppend && v.jobId) {
        S.logText += v.logAppend;
        S.logOffset = v.logOffset || S.logOffset;
        renderLogView(v.status === 'running' || !S.consoleOpen ? true : true);
      } else if (v.jobId && (v.logOffset || 0) > S.logOffset) {
        S.logOffset = v.logOffset;
      }
      const prev = S.run ? S.run.status : 'idle';
      v.logAppend = '';
      S.run = v;
      if (prev === 'running' && v.status !== 'running') {
        await onRunFinished(v);
      } else {
        renderRunUI();
      }
    } catch (_) { /* transient polling failures are ignored */ }
    finally { S.pollBusy = false; }
  }

  async function onRunFinished(v) {
    if (v.status === 'done') toast('生成完成', 'ok');
    else if (v.status === 'failed') { toast('生成失败：' + (v.error || '请查看日志'), 'err', 6000); setConsoleOpen(true); }
    else if (v.status === 'canceled') toast('任务已取消', 'info');
    try {
      const items = await invoke('list_history');
      S.history = items || [];
    } catch (_) { /* ignore */ }
    S.stageKey = '';
    renderRunUI();
    if (S.page === 'works') renderWorks();
    if (S.page === 'studio' && !(S.settings && S.settings.keepLog)) { /* keep console open anyway on finish? */ }
  }

  async function refreshHistory() {
    try {
      const items = await invoke('list_history');
      S.history = items || [];
    } catch (_) { /* ignore */ }
    if (S.page === 'works') renderWorks();
  }

  // -------------------------------------------------------------------- works
  function modeTag(mode) {
    const m = MODES[mode] || { code: String(mode || '').toUpperCase() };
    return `<span class="mode-tag ${escAttr(mode)}">${escHtml(m.code)}</span>`;
  }

  function workCard(h) {
    const ok = h.status === 'done';
    const src = assetUrl(h.outputPath);
    const thumb = (ok && h.outputPath)
      ? `<video src="${escAttr(src)}#t=0.1" muted preload="metadata" playsinline></video><div class="work-play"><span class="pp">${icon('play')}</span></div>`
      : `<div class="poster">${icon(ok ? 'film' : (h.status === 'failed' ? 'alert' : 'stop'))}<span>${ok ? '生成完成' : (h.status === 'failed' ? '生成失败' : '已取消')}</span></div>`;
    const size = h.fileSize > 0 ? fmtBytes(h.fileSize) : '';
    return `<div class="work-card" data-id="${escAttr(h.id)}">
      <div class="work-thumb" data-open="${escAttr(h.id)}">
        ${thumb}
        <div class="wb-top">${modeTag(h.mode)}<span class="status-tag ${escAttr(h.status)}">${ok ? '完成' : (h.status === 'failed' ? '失败' : '取消')}</span></div>
      </div>
      <div class="wb-body">
        <div class="wb-prompt" title="${escAttr(h.prompt || '')}">${escHtml(h.prompt || h.title || '（无提示词）')}</div>
        <div class="wb-meta">
          <span class="meta-chip">${icon('monitor')} ${h.width}×${h.height}</span>
          <span class="meta-chip">${h.frames} 帧 · ${(h.frames / 24).toFixed(2)}s</span>
          <span class="meta-chip">${h.steps} 步</span>
          ${size ? `<span class="meta-chip">${icon('hard-drive')} ${size}</span>` : ''}
          ${h.elapsedSecs ? `<span class="meta-chip">${icon('clock')} ${Number(h.elapsedSecs).toFixed(1)}s</span>` : ''}
        </div>
        <div class="hint" style="font-family:var(--mono)">${escHtml(h.createdAt || '')} · 种子 ${h.seed}</div>
      </div>
      <div class="wb-foot">
        <button class="icon-btn" data-act="reuse" data-id="${escAttr(h.id)}" type="button" title="复用参数">${icon('refresh')}</button>
        <button class="icon-btn" data-act="detail" data-id="${escAttr(h.id)}" type="button" title="详情">${icon('eye')}</button>
        <span class="spacer"></span>
        <button class="icon-btn" data-act="reveal" data-path="${escAttr(h.outputPath || '')}" type="button" title="打开位置">${icon('folder')}</button>
        <button class="icon-btn danger" data-act="delete" data-id="${escAttr(h.id)}" type="button" title="删除">${icon('trash')}</button>
      </div>
    </div>`;
  }

  function renderWorks() {
    const grid = $('#works-grid'), empty = $('#works-empty');
    if (!grid) return;
    const all = S.history || [];
    const list = all.filter(function (h) { return S.worksFilter === 'all' || h.mode === S.worksFilter; });
    $('#works-sub').textContent = `${all.length} 件作品` + (S.worksFilter !== 'all' ? ` · 当前筛选 ${list.length}` : '');
    $$('#works-filters .pill').forEach(function (b) { b.classList.toggle('active', b.dataset.filter === S.worksFilter); });
    if (!list.length) { grid.innerHTML = ''; empty.classList.remove('hidden'); return; }
    empty.classList.add('hidden');
    grid.innerHTML = list.map(workCard).join('');
  }

  function findHistory(id) { return (S.history || []).find(function (h) { return h.id === id; }); }

  function openDetail(h) {
    const ok = h.status === 'done';
    let body = '';
    if (ok && h.outputPath) {
      body += `<video class="detail-video" controls playsinline preload="metadata" src="${escAttr(assetUrl(h.outputPath))}"></video>`;
    }
    body += `<div class="detail-prompt selectable">${escHtml(h.prompt || '（无提示词）')}</div>`;
    const kv = [
      ['模式', (MODES[h.mode] || {}).code || h.mode], ['状态', h.status], ['分辨率', h.width + '×' + h.height],
      ['帧数', h.frames + ' 帧 · ' + (h.frames / 24).toFixed(2) + 's'], ['调度点', h.steps + ' 点'], ['种子', String(h.seed)],
      ['耗时', h.elapsedSecs ? Number(h.elapsedSecs).toFixed(1) + ' s' : '—'], ['文件大小', h.fileSize > 0 ? fmtBytes(h.fileSize) : '—'],
      ['创建时间', h.createdAt || '—'], ['退出码', h.exitCode != null ? String(h.exitCode) : '—']
    ];
    body += `<div class="detail-grid">${kv.map(function (k) { return `<div class="kv"><span>${escHtml(k[0])}</span><b style="font-size:12.5px;word-break:break-all">${escHtml(k[1])}</b></div>`; }).join('')}</div>`;
    if (h.error) body += `<div class="note-banner">${icon('alert')}<div>${escHtml(h.error)}</div></div>`;
    if (h.cmdline) body += `<div class="cmdline-box">${escHtml(h.cmdline)}</div>`;
    if (h.outputPath) body += `<div class="hint" style="font-family:var(--mono);word-break:break-all;margin-bottom:8px">${escHtml(h.outputPath)}</div>`;
    openModal({
      title: '作品详情', icon: 'film', body: body,
      foot: `<button class="btn ghost" data-act="reuse" data-id="${escAttr(h.id)}" type="button">${icon('refresh')} 复用参数</button>
             <button class="btn ghost" data-act="copy-cmd" data-id="${escAttr(h.id)}" type="button">${icon('copy')} 复制命令</button>
             <span class="grow"></span>
             <button class="btn ghost" data-act="reveal-log" data-path="${escAttr(h.logPath || '')}" type="button">${icon('eye')} 日志</button>
             <button class="btn primary" data-act="reveal" data-path="${escAttr(h.outputPath || '')}" type="button">${icon('folder')} 打开位置</button>`
    });
  }

  function confirmDelete(h) {
    openModal({
      title: '删除作品', icon: 'trash', small: true,
      body: `<div class="hint" style="font-size:13px;line-height:1.7">将从作品库移除「${escHtml(h.outputName || h.id)}」。<br/>选择是否同时删除磁盘上的视频文件（不可恢复）。</div>`,
      foot: `<button class="btn ghost" data-modal-close type="button">取消</button><button class="btn ghost danger" id="dlg-remove-only" type="button">仅移除记录</button><button class="btn danger" id="dlg-remove-file" type="button">${icon('trash')} 删除记录和文件</button>`
    });
    $('#dlg-remove-only').addEventListener('click', function () { doRemove(h.id, false); });
    $('#dlg-remove-file').addEventListener('click', function () { doRemove(h.id, true); });
  }

  async function doRemove(id, deleteFile) {
    try {
      const items = await invoke('remove_history', { id: id, deleteFile: !!deleteFile });
      S.history = items || [];
      closeModal();
      renderWorks();
      toast(deleteFile ? '已删除记录和文件' : '已移除记录', 'ok');
    } catch (e) { toast('删除失败：' + errText(e), 'err'); }
  }

  function confirmClearHistory() {
    const doneCount = (S.history || []).filter(function (h) { return h.status === 'done' && h.outputPath; }).length;
    openModal({
      title: '清空作品库', icon: 'trash', small: true,
      body: `<div class="hint" style="font-size:13px;line-height:1.7">当前共有 ${S.history.length} 条记录（其中 ${doneCount} 个视频文件）。<br/>可以只清空列表，或同时删除所有生成的视频文件（不可恢复）。</div>`,
      foot: `<button class="btn ghost" data-modal-close type="button">取消</button><button class="btn ghost danger" id="dlg-clear-only" type="button">仅清空记录</button><button class="btn danger" id="dlg-clear-files" type="button">${icon('trash')} 清空并删除文件</button>`
    });
    $('#dlg-clear-only').addEventListener('click', function () { doClear(false); });
    $('#dlg-clear-files').addEventListener('click', function () { doClear(true); });
  }
  async function doClear(deleteFiles) {
    try {
      const items = await invoke('clear_history', { deleteFiles: !!deleteFiles });
      S.history = items || [];
      closeModal();
      renderWorks();
      toast(deleteFiles ? '作品库已清空，文件已删除' : '作品记录已清空', 'ok');
    } catch (e) { toast('清空失败：' + errText(e), 'err'); }
  }

  function applyParamsToForm(p) {
    const base = defaultForm();
    const f = base;
    if (p) {
      Object.keys(base).forEach(function (k) {
        if (p[k] !== undefined && p[k] !== null) f[k] = p[k];
      });
      if (!Array.isArray(f.keyframes)) f.keyframes = [];
      if (!Array.isArray(f.segments)) f.segments = [];
      if (!Array.isArray(f.refImages)) f.refImages = [];
      if (!Array.isArray(f.refVideos)) f.refVideos = [];
      if (!Array.isArray(f.refAudios)) f.refAudios = [];
      if (!Array.isArray(f.loras)) f.loras = [];
      else f.loras = f.loras.map(function (l) { return { path: l.path, scale: Number(l.scale) || 1 }; });
      if (f.mode !== 'fl2va') { f.keyframes = []; f.segments = []; f.flAudio = ''; }
      f.flAudio = '';
      if (f.mode === 'fl2va' && Array.isArray(p.refAudios) && p.refAudios.length) f.flAudio = p.refAudios[0];
      if (f.mode !== 'ref2va') { f.refImages = []; f.refVideos = []; f.refAudios = []; }
    }
    S.form = f;
    S.stageKey = '';
    syncAllUI(true);
    setConsoleTab('log');
  }

  function reuseHistory(id) {
    const h = findHistory(id);
    if (!h) return;
    if (!h.params) { toast('这条记录没有保存参数', 'warn'); return; }
    closeModal();
    applyParamsToForm(h.params);
    switchPage('studio');
    toast('已载入作品参数，可以修改后再次生成', 'ok');
  }

  // ------------------------------------------------------------------- models
  function capCard(name, sub, on, hint) {
    return `<div class="cap-card ${on ? 'on' : ''}" title="${escAttr(hint || '')}">
      <div class="cc-top"><span class="cc-name">${escHtml(name)}</span><span class="cc-state ${on ? 'on' : 'off'}">${icon(on ? 'check' : 'x')}</span></div>
      <span class="cc-sub">${escHtml(sub)}</span>
    </div>`;
  }

  // 模型分包：每个 include 列表对应一个功能子集（体积为上游发布页的近似值，单位 GB）
  const MODEL_PARTS = {
    t2va: [
      'h3/LICENSE', 'h3/NOTICE', 'h3/processor/*', 'h3/text_encoder/*',
      'h3/vae/decoder.ncnn.*', 'h3/audio_vae/decoder.ncnn.*',
      'h3/transformer/fl2va/transformer-core.ncnn.*',
      'h3/transformer/fl2va/fixed-build/modulations.ncnn.*',
      'h3/transformer/fl2va/fixed-modulations-bf16-steps50-none.bin'
    ],
    fl2va: [
      'h3/vision/*', 'h3/vae/encoder_spatial.ncnn.*',
      'h3/transformer/fl2va/fixed-modulations-bf16-steps50-video.bin'
    ],
    ref2va: [
      'h3/vision/*', 'h3/vae/encoder_spatial.ncnn.*', 'h3/vae/encoder_temporal.ncnn.*', 'h3/audio_vae/encoder.ncnn.*',
      'h3/transformer/ref2va/transformer-core.ncnn.*',
      'h3/transformer/ref2va/fixed-build/modulations.ncnn.*',
      'h3/transformer/ref2va/fixed-modulations-bf16-steps50-both.bin'
    ]
  };
  // 下载档位（按能力从低到高）
  const MODEL_TIERS = [
    { id: 't2va', rank: 0, parts: ['t2va'], sizeGib: 128, name: 'T2VA 基础', short: '文生视频 + 音频', desc: '只做文生视频（T2VA）就选它：提供文本 → 视频 + 立体声所需的最小集合（processor / text_encoder / vae / audio_vae / transformer/fl2va）。' },
    { id: 't2va_fl2va', rank: 1, parts: ['t2va', 'fl2va'], sizeGib: 131, name: 'T2VA + FL2VA', short: '文生 + 首尾帧', desc: '需要「首尾帧生成视频」（FL2VA）时选它：在基础包上补充 vision 编码器、空间 VAE 编码器与 video 调制库。' },
    { id: 't2va_fl2va_ref2va', rank: 2, parts: ['t2va', 'fl2va', 'ref2va'], sizeGib: 201, name: 'T2VA + FL2VA + Ref2VA', short: '含多模态参考', desc: '三种模式都要（含 Ref2VA 多模态参考：参考图 / 参考视频 / 参考音频）时选它：补齐 Ref2VA 核心与音频、时序编码器。' },
    { id: 'full', rank: 3, parts: ['full'], sizeGib: 206, name: '完整模型', short: '整个 h3 目录', desc: '不想挑模块、要全部文件（含所有调制库与附属文件）时选它：比上一档多约 5 GB，适合一次到位的机器。' }
  ];
  function tierOf(id) { return MODEL_TIERS.find(function (t) { return t.id === id; }) || MODEL_TIERS[0]; }
  // 本地权重是否已满足某档位（按已具备的工作流能力判断；full 以三大工作流齐全为准）
  function tierSatisfied(id) {
    const c = capsOf(S.runtime);
    if (id === 't2va') return c.t2va;
    if (id === 't2va_fl2va') return c.fl2va;
    if (id === 't2va_fl2va_ref2va' || id === 'full') return c.ref2va && c.refVideo;
    return false;
  }

  // 说明：h3-ncnn-vulkan 引擎只支持原版 BF16 的 ncnn 权重，社区的 INT8 / W4A8 等量化版本
  // 是 ComfyUI 的 safetensors 格式，本程序无法加载，因此这里只推荐、下载原版 BF16 档位。

  function modelsRootDir() {
    const md = (S.runtime && S.runtime.models) || {};
    let dir = String(md.dir || '').replace(/[\\/]+$/, '');
    if (/[\\/]h3$/i.test(dir)) dir = dir.replace(/[\\/]h3$/i, '');
    if (!dir) dir = 'D:\\h3-ncnn-vulkan\\models';
    return dir;
  }

  function modelGuideItems() {
    const dir = modelsRootDir();
    const cli = S.guideTab === 'hf' ? 'hf' : 'modelscope';
    const root = cli === 'hf' ? 'nihui-szyl/h3-ncnn' : 'nihuisyzl/h3-ncnn';
    const head = cli === 'hf'
      ? 'hf download ' + root + ' --local-dir "' + dir + '"'
      : 'modelscope download --model ' + root + ' --local_dir "' + dir + '"';
    return MODEL_TIERS.map(function (t) {
      let cmd;
      if (t.parts.indexOf('full') >= 0) {
        cmd = head + " --include 'h3/*'";
      } else {
        const seen = {};
        const list = [];
        t.parts.forEach(function (p) {
          (MODEL_PARTS[p] || []).forEach(function (f) { if (!seen[f]) { seen[f] = 1; list.push(f); } });
        });
        cmd = head + ' \\\n  ' + list.map(function (p) { return "--include '" + p + "'"; }).join(' \\\n  ');
      }
      return { id: t.id, rank: t.rank, sizeGib: t.sizeGib, title: t.name + '（约 ' + t.sizeGib + ' GB）', desc: t.desc, cmd: cmd };
    });
  }

  // 依据显卡显存、内存、模型盘剩余空间给出下载档位建议
  function recommendModelPlan() {
    const sys = S.system || {};
    const md = (S.runtime && S.runtime.models) || {};
    const gpus = sys.gpus || [];
    let g = null;
    gpus.forEach(function (x) { if (!g || (Number(x.vramTotalMib) || 0) > (Number(g.vramTotalMib) || 0)) g = x; });
    const vramGb = g && g.vramTotalMib > 0 ? g.vramTotalMib / 1024 : 0;
    const ramGb = (Number(sys.ramTotalMib) || 0) / 1024;
    const diskFree = Number(sys.modelDiskFreeGib) || 0;
    const haveGib = Number(md.sizeGib) || 0;
    const reasons = [];
    const warns = [];
    const RESERVE = 12;

    let want = 't2va';
    if (!g || vramGb <= 0) {
      want = 't2va';
      reasons.push('未检测到可用的显卡显存信息（可能需要更新显卡驱动，或非 NVIDIA 显卡无法用 nvidia-smi 读取）：先下载最小可用的 T2VA 基础包，确认能跑通后再按需补充。');
    } else if (vramGb >= 22) {
      want = 'full';
      reasons.push(`显卡 ${g.name} · 显存 ${vramGb.toFixed(0)} GB：满足 24 GB 级推荐配置，1280×736 / 124–243 帧的全部工作流（T2VA / FL2VA / Ref2VA）都能跑，直接下完整模型一步到位。`);
    } else if (vramGb >= 18) {
      want = 't2va_fl2va_ref2va';
      reasons.push(`显卡 ${g.name} · 显存 ${vramGb.toFixed(0)} GB：T2VA、FL2VA 可到 1280×736；Ref2VA 可用，长片段或大参考图建议把参考短边降到 512。`);
    } else if (vramGb >= 15) {
      want = 't2va_fl2va_ref2va';
      reasons.push(`显卡 ${g.name} · 显存 ${vramGb.toFixed(0)} GB：T2VA / FL2VA 可到 1280×736；Ref2VA 建议参考短边 512、输出不超过 960×544，即可跑通三大工作流。`);
    } else if (vramGb >= 11) {
      want = 't2va_fl2va';
      reasons.push(`显卡 ${g.name} · 显存 ${vramGb.toFixed(0)} GB：T2VA 与 FL2VA 在 ≤ 960×544 下可用；Ref2VA 的工作区与参考编码器开销过大，不建议下载那 70 GB。`);
    } else if (vramGb >= 7.5) {
      want = 't2va';
      reasons.push(`显卡 ${g.name} · 显存 ${vramGb.toFixed(0)} GB：建议只用 T2VA，输出 ≤ 832×480 并开启 rough 模式；FL2VA / Ref2VA 容易显存不足，先不下载。`);
    } else {
      want = 't2va';
      reasons.push(`显卡 ${g.name} · 显存 ${vramGb.toFixed(1)} GB：低于 8 GB 建议下限，只建议下载 T2VA 并尝试 832×480 小画幅，生成会偏慢甚至失败。`);
      warns.push('显存偏小，生成可能失败或非常慢；可先下载 T2VA 试跑，能跑通再加 FL2VA。');
    }

    if (ramGb <= 0) {
      reasons.push('未读取到系统内存信息。');
    } else if (ramGb >= 32) {
      reasons.push(`系统内存 ${ramGb.toFixed(0)} GB：满足 32 GB 推荐线，长片段（>124 帧）也有余量。`);
    } else if (ramGb >= 15) {
      reasons.push(`系统内存 ${ramGb.toFixed(0)} GB：低于推荐的 32 GB，建议尽量做短片（≤124 帧）并适当降低画幅。`);
      if (tierOf(want).rank >= 2) {
        want = 't2va_fl2va';
        warns.push(`内存 ${ramGb.toFixed(0)} GB 偏小：已把推荐降为「T2VA + FL2VA」，避免 Ref2VA 长序列内存溢出。`);
      }
    } else {
      reasons.push(`系统内存 ${ramGb.toFixed(0)} GB：明显低于 32 GB 推荐线，长片段与多模态参考容易内存不足。`);
      if (tierOf(want).rank >= 1) {
        want = 't2va_fl2va';
        warns.push(`内存仅 ${ramGb.toFixed(0)} GB：建议只做 ≤ 832×480、≤124 帧的短片，长片段请关闭其他程序。`);
      }
    }

    const needOf = function (id) { return Math.max(0, tierOf(id).sizeGib - haveGib); };
    let finalId = want;
    let shortfall = 0;
    if (diskFree > 0) {
      if (needOf(finalId) + RESERVE <= diskFree) {
        const needFinal = needOf(finalId);
        const haveTxt = haveGib > 0
          ? (needFinal < 1 ? `（本地已下载 ${haveGib.toFixed(1)} GiB，权重已齐备）` : `（已下载 ${haveGib.toFixed(1)} GiB，还需约 ${needFinal.toFixed(0)} GB）`)
          : '';
        reasons.push(`模型盘可用 ${diskFree.toFixed(1)} GiB：推荐包需约 ${tierOf(finalId).sizeGib} GB${haveTxt}，并留出 ${RESERVE} GiB 余量，空间充足。`);
      } else {
        const order = ['full', 't2va_fl2va_ref2va', 't2va_fl2va', 't2va'];
        const fit = order.find(function (id) {
          return tierOf(id).rank <= tierOf(want).rank && needOf(id) + RESERVE <= diskFree;
        });
        if (fit) {
          finalId = fit;
          warns.push(`模型盘可用 ${diskFree.toFixed(1)} GiB，放不下「${tierOf(want).name}」（还需约 ${needOf(want).toFixed(0)} GB，并需留 ${RESERVE} GiB 余量），已改为推荐「${tierOf(fit).name}」。清理磁盘后可再补齐其它子集。`);
        } else {
          finalId = 't2va';
          shortfall = Math.max(1, Math.ceil(needOf('t2va') + RESERVE - diskFree));
          warns.push(`模型盘可用 ${diskFree.toFixed(1)} GiB，连最小的「T2VA 基础」也放不下：还需约 ${needOf('t2va').toFixed(0)} GB 权重 + ${RESERVE} GiB 余量，合计还差约 ${shortfall} GB。请先清理磁盘，或在「设置 → 模型目录」把模型目录换到更大的磁盘。`);
        }
      }
    } else {
      reasons.push('未读取到模型盘剩余空间，下载前请确认磁盘足够。');
    }

    // 本程序封装的是 h3-ncnn-vulkan，只支持原版 BF16 ncnn 权重；硬件或磁盘低于建议线时
    // 仅标记 lowSpec 用于推荐卡状态标签，不再额外堆叠说明文案。
    const lowSpec = shortfall > 0 || (vramGb > 0 && vramGb < 11) || (ramGb > 0 && ramGb < 16);

    return {
      id: finalId, tier: tierOf(finalId), wantId: want,
      vramGb: vramGb, ramGb: ramGb, diskFree: diskFree, haveGib: haveGib,
      gpuName: g ? g.name : '',
      reasons: reasons, warns: warns, shortfall: shortfall, lowSpec: lowSpec,
      ready: !!md.complete,
      satisfied: tierSatisfied(finalId)
    };
  }

  const cmdOpen = {};
  function renderModels() {
    const grid = $('#models-grid');
    if (!grid) return;
    const rt = S.runtime || {};
    const md = rt.models || {};
    const sys = S.system || {};
    const caps = capsOf(rt);
    const mdPill = md.complete
      ? `<span class="state-pill ok">${icon('check')} 完整可用</span>`
      : (md.exists ? `<span class="state-pill mid">${icon('alert')} 不完整</span>` : `<span class="state-pill bad">${icon('alert')} 未找到</span>`);

    const modelCard = `<div class="card">
      <div class="card-head"><div class="card-title">${icon('box')} 模型权重 <span class="en">WEIGHTS</span></div>${mdPill}</div>
      <div class="rt-path">${escHtml(md.dir || '—')}</div>
      <div class="rt-actions" style="margin-top:10px">
        <button class="mini-btn" data-act="open-model-dir" type="button">${icon('external')} 打开目录</button>
        <button class="mini-btn" data-act="goto-settings" data-focus="#s-model" type="button" title="目录设置在「设置 → 路径」中统一修改">${icon('sliders')} 去设置修改</button>
        <label class="src-pick" title="模型直接下载使用的下载源"><span>${icon('globe')} 下载源</span>
          <select id="model-source">
            <option value="modelscope" ${S.modelSource === 'modelscope' ? 'selected' : ''}>ModelScope 魔搭</option>
            <option value="hf-mirror" ${S.modelSource === 'hf-mirror' ? 'selected' : ''}>hf-mirror 镜像</option>
            <option value="huggingface" ${S.modelSource === 'huggingface' ? 'selected' : ''}>HuggingFace 官方</option>
          </select>
        </label>
      </div>
      <div class="cap-grid">
        ${capCard('T2VA', '文生视频 + 音频', caps.t2va, 'processor / text_encoder / vae decoder / audio_vae decoder / transformer/fl2va 核心与调制库')}
        ${capCard('FL2VA', '首尾帧', caps.fl2va, 'T2VA + vision 编码器 + vae/encoder_spatial + video 调制库')}
        ${capCard('Ref2VA', '多模态参考', caps.ref2va, 'T2VA + vision + vae/encoder_spatial + audio_vae/encoder + transformer/ref2va 核心与调制库')}
        ${capCard('参考视频', 'Ref2VA 视频输入', caps.refVideo, '需要 vae/encoder_temporal.ncnn.*')}
      </div>
      <div class="subdir-list">
        ${(md.subdirs || []).map(function (s) {
          return `<div class="subdir ${s.present ? 'on' : 'off'}" title="${escAttr((s.label || s.name) + (s.hint ? ' · ' + s.hint : ''))}">
            <div class="sd-head">
              <span class="sd-ico">${icon(s.present ? 'check' : 'x')}</span>
              <span class="sd-name">${escHtml(s.name)}</span>
              ${s.present ? '' : `<span class="sd-state">缺失</span>`}
            </div>
            ${s.label && s.label !== s.name ? `<div class="sd-label">${escHtml(s.label)}</div>` : ''}
            <div class="sd-hint">${escHtml(s.hint || (s.present ? '' : '缺少该目录的文件'))}</div>
          </div>`;
        }).join('')}
      </div>
      <div class="kv-row">
        <div class="kv"><span>已下载大小</span><b>${(md.sizeGib || 0).toFixed(1)} GiB</b></div>
        <div class="kv"><span>文件数</span><b>${md.fileCount || 0}</b></div>
        <div class="kv"><span>模型盘可用</span><b>${(sys.modelDiskFreeGib != null ? sys.modelDiskFreeGib : 0).toFixed(1)} GiB</b></div>
      </div>
      <div class="hint" style="margin-top:10px">目录需为 <code>models\\h3\\{{processor, text_encoder, vae, audio_vae, transformer}}</code>。T2VA 约 128 GB；+FL2VA 约 2.9 GB；+Ref2VA 约 70 GB；完整约 206 GB（以上均以模型发布页为准）。</div>
    </div>`;

    const items = modelGuideItems();
    const plan = recommendModelPlan();
    const recItem = items.find(function (it) { return it.id === plan.id; }) || items[0];
    const RESERVE = 12;
    const hwChips = [];
    hwChips.push(`<div class="rec-chip"><span>显卡</span><b>${escHtml(plan.gpuName || '未检测到')}</b></div>`);
    hwChips.push(`<div class="rec-chip"><span>显存</span><b>${plan.vramGb > 0 ? plan.vramGb.toFixed(0) + ' GB' : '未知'}</b></div>`);
    hwChips.push(`<div class="rec-chip"><span>内存</span><b>${plan.ramGb > 0 ? plan.ramGb.toFixed(0) + ' GB' : '未知'}</b></div>`);
    hwChips.push(`<div class="rec-chip"><span>模型盘可用</span><b>${plan.diskFree > 0 ? plan.diskFree.toFixed(1) + ' GiB' : '未知'}</b></div>`);
    const mdState = S.modelDl;
    const mdActive = !!(mdState && mdState.active);
    const mdT = modelDlTargets();
    const mdBtnHtml = `<button class="btn primary" data-act="dl-model" data-kind="${escAttr(mdT.kind)}" data-tier="${escAttr(mdT.tier)}" data-label="${escAttr(mdT.label)}" type="button" ${mdActive ? 'disabled' : ''}>${icon('download')} ${mdActive ? '正在下载…' : '直接下载'} ${escHtml(mdT.label)}（约 ${mdT.sizeGib} GB）</button>
         <button class="btn ghost" data-act="copy-guide" type="button" title="复制适用于命令行的下载命令">${icon('copy')} 复制命令</button>`;

    const mdlCard = (mdState && (mdState.active || mdState.done || mdState.error || mdState.canceled)) ? (function () {
      const pct = mdState.total > 0 ? Math.min(100, mdState.downloaded / mdState.total * 100) : 0;
      const pill = mdState.active
        ? `<span class="state-pill mid">${icon('download')} 下载中</span>`
        : (mdState.done ? `<span class="state-pill ok">${icon('check')} 已完成</span>`
          : (mdState.canceled ? `<span class="state-pill mid">${icon('info')} 已取消 · 可续传</span>` : `<span class="state-pill bad">${icon('alert')} 下载失败</span>`));
      const src = modelSourceLabel(mdState.source || '');
      const dest = mdState.dest || '';
      const destHint = `保存到：<code>${escHtml(dest || '—')}</code>（模型目录的父目录，权重写入其下 <code>h3\\</code>）。完成后会自动重新检测模型；取消或断网后再次点击下载，已完成文件会跳过、<code>.part</code> 片段会断点续传。`;
      return `<div class="card mdl-card ${mdState.active ? 'is-live' : (mdState.done ? 'is-done' : (mdState.error ? 'is-err' : ''))}" id="mdl-panel">
        <div class="card-head">
          <div class="card-title">${icon('download')} 模型下载 <span class="en">MODEL DOWNLOAD</span></div>
          ${pill}
          <span style="flex:1"></span>
          ${mdState.active
            ? `<button class="mini-btn" data-act="cancel-model-dl" type="button">${icon('x')} 取消下载</button>`
            : `<button class="mini-btn" data-act="close-model-dl" type="button">${icon('x')} 关闭</button>`}
        </div>
        <div class="mdl-top">
          <div class="mdl-name">${escHtml(modelDlLabelOf(mdState))}</div>
          <div class="mdl-src">${icon('globe')} ${escHtml(src)}</div>
        </div>
        <div class="dl-bar mdl-bar"><i id="mdl-bar-i" style="width:${pct.toFixed(2)}%"></i></div>
        <div class="mdl-meta">
          <span id="mdl-msg">${escHtml(mdState.message || '')}</span>
          <span id="mdl-pct">${pct.toFixed(1)}%</span>
        </div>
        <div class="mdl-file" id="mdl-file">${mdState.file ? escHtml((mdState.fileIndex || 0) + ' / ' + (mdState.fileCount || 0) + ' · ' + mdState.file) : ''}</div>
        ${mdState.error && !mdState.active ? `<div class="note-banner" style="margin:9px 0 0">${icon('alert')}<div>${escHtml(mdState.error)}</div></div>` : ''}
        <div class="hint" style="margin-top:9px">${destHint}</div>
      </div>`;
    })() : '';

    // 推荐的档位本地已经齐备（例如 T2VA 已装好）时，不再催用户下载，改为「去创作台生成」；
    // 已装了一部分、硬件建议更高档位时，只提示补充下载剩余体积。
    const recOk = plan.satisfied;
    const recNeed = Math.max(0, Math.round(plan.tier.sizeGib - plan.haveGib));
    const recPill = recOk
      ? `<span class="state-pill ok">${icon('check')} 已安装 · 可直接生成</span>`
      : (plan.shortfall > 0
        ? `<span class="state-pill mid">${icon('alert')} 磁盘空间不足</span>`
        : (plan.lowSpec ? `<span class="state-pill mid">${icon('alert')} 低于官方建议配置</span>` : `<span class="state-pill ok">${icon('check')} 匹配当前硬件</span>`));
    const recActs = recOk
      ? `<button class="btn primary" data-act="goto-studio" type="button">${icon('play')} 去创作台生成</button>`
      : (plan.ready
        ? `<button class="btn primary" data-act="dl-model" data-kind="${escAttr(mdT.kind)}" data-tier="${escAttr(mdT.tier)}" data-label="${escAttr(mdT.label)}" type="button" ${mdActive ? 'disabled' : ''}>${icon('download')} ${mdActive ? '正在下载…' : '补充下载'} ${escHtml(mdT.label)}（还需约 ${recNeed} GB）</button>
           <button class="btn ghost" data-act="copy-guide" type="button" title="复制适用于命令行的下载命令">${icon('copy')} 复制命令</button>`
        : mdBtnHtml);
    const recCard = `<div class="card rec-card ${recOk ? 'is-ready' : ''}">
      <div class="card-head">
        <div class="card-title">${icon('sparkles')} 为你推荐 <span class="en">RECOMMENDED</span></div>
        ${recPill}
      </div>
      <div class="rec-hero">
        <div class="rec-badge">${icon(recOk ? 'check' : 'download')}</div>
        <div class="rec-main">
          <div class="rec-name">${escHtml(plan.tier.name)} <span class="rec-size">${recOk ? '已安装 · ' + Number(plan.haveGib).toFixed(1) + ' GiB' : '约 ' + plan.tier.sizeGib + ' GB'}</span></div>
          <div class="hint">${recOk
            ? escHtml(plan.tier.short) + ' · 本地权重已齐备，可直接开始生成；如需更多工作流，可在下方「下载模型」里补充。'
            : escHtml(plan.tier.short) + ' · 包含 ' + plan.tier.parts.map(function (p) { return p === 'full' ? '完整 h3 目录' : p.toUpperCase(); }).join(' + ')}</div>
        </div>
        <div class="rec-acts">${recActs}</div>
      </div>
      <div class="rec-chips">${hwChips.join('')}</div>
      <ul class="rec-reasons">${plan.reasons.map(function (r) { return `<li>${icon('check')}<span>${escHtml(r)}</span></li>`; }).join('')}</ul>
      ${plan.warns.map(function (w) { return `<div class="note-banner" style="margin:8px 0 0">${icon('alert')}<div>${escHtml(w)}</div></div>`; }).join('')}
      <div class="hint" style="margin-top:9px">推荐依据：显卡显存、系统内存与模型盘剩余空间（阈值取自官方 README 的显存预算：832×480 / 124 帧约 3.5 GB VRAM，1280×736 / 124 帧约 6.8 GB VRAM，1280×736 / 243 帧约 12.1 GB VRAM）。下方「下载模型」里保留了全部档位，也可以手动改选其它体积。</div>
    </div>`;

    const guideCard = `<div class="card">
      <div class="card-head"><div class="card-title">${icon('download')} 下载模型 <span class="en">DOWNLOAD</span></div>
        <a class="mini-btn" data-url="https://huggingface.co/nihui-szyl/h3-ncnn" href="javascript:void(0)" style="text-decoration:none">${icon('external')} HuggingFace</a>
        <button class="mini-btn" data-url="https://www.modelscope.cn/models/nihuisyzl/h3-ncnn" type="button">${icon('external')} ModelScope</button>
      </div>
      <div class="dl-guide" style="border-top:0;margin-top:0;padding-top:0">
        <div class="guide-tabs" id="guide-tabs">
          <button type="button" data-guide="ms" class="${S.guideTab === 'ms' ? 'active' : ''}">ModelScope 魔搭</button>
          <button type="button" data-guide="hf" class="${S.guideTab === 'hf' ? 'active' : ''}">HuggingFace</button>
        </div>
        <div class="hint" style="margin-bottom:9px">在 h3-ncnn-vulkan.exe 所在目录打开终端（PowerShell / bash），命令已按你的模型根目录 <code>${escHtml(modelsRootDir())}</code> 生成，可直接粘贴执行。${S.guideTab === 'hf' ? '需先安装：pip install -U "huggingface_hub[cli]"' : '需先安装：pip install -U modelscope'}</div>
        ${items.map(function (it) {
          const isRec = it.id === plan.id;
          const have = tierSatisfied(it.id);
          const need = Math.max(0, it.sizeGib - plan.haveGib);
          const noRoom = !have && plan.diskFree > 0 && need + RESERVE > plan.diskFree;
          const tags = (have ? `<span class="rec-tag ok">${icon('check')} 已安装</span>` : '')
            + (!have && isRec && !noRoom ? `<span class="rec-tag">${icon('sparkles')} 推荐</span>` : '')
            + (!have && noRoom ? `<span class="rec-tag warn">${icon('alert')} 空间不足</span>` : '')
            + (!have && it.rank > plan.tier.rank && !noRoom ? `<span class="rec-tag dim">超出当前硬件建议</span>` : '');
          return `<div class="cmd-item ${isRec && !have ? 'is-rec' : ''} ${noRoom ? 'no-room' : ''} ${have ? 'is-have' : ''}">
            <div class="cmd-item-head">
              <div class="cmd-item-title"><b>${escHtml(it.title)}</b>${tags}</div>
              <div class="cmd-item-btns">
                ${have
                  ? `<span class="mini-btn installed-tag" title="本地已具备该档位所需的权重">${icon('check')} 已下载</span>`
                  : `<button class="mini-btn cmd-dl" data-act="dl-model" data-kind="ncnn" data-tier="${escAttr(it.id)}" data-label="${escAttr(it.title)}" type="button" ${mdActive ? 'disabled' : ''}>${icon('download')} ${mdActive ? '下载中…' : '直接下载'}</button>`}
                <button class="mini-btn" data-copy="${escAttr(it.cmd)}" data-copy-label="已复制下载命令（${escAttr(it.title)}）" type="button">${icon('copy')} 复制命令</button>
              </div>
            </div>
            <div class="cmd-item-desc">${icon('info')}<span>${escHtml(it.desc)}</span></div>
            <details class="cmd-fold" data-cmd-key="${escAttr(it.id)}"${cmdOpen[it.id] ? ' open' : ''}>
              <summary>${icon('terminal')}<span>查看下载命令</span><em>${it.cmd.split('\n').length} 行</em>${icon('chevron-down', 'fold-chev')}</summary>
              <pre>${escHtml(it.cmd)}</pre>
            </details>
          </div>`;
        }).join('')}
        <div class="note-banner ok" style="margin:10px 0 0">${icon('info')}<div>模型权重受 MiniMax H3 Community License 约束（见 <code>h3/LICENSE</code> 与 <code>h3/NOTICE</code>）。下载完成后在「设置 → 模型目录」中确认目录（默认 <code>&lt;程序目录&gt;\\models\\h3</code>）并点击「重新检测」。</div></div>
      </div>
    </div>`;

    grid.innerHTML = modelCard + mdlCard + recCard + guideCard;
    grid.querySelectorAll('details.cmd-fold').forEach(function (d) {
      d.addEventListener('toggle', function () { cmdOpen[d.dataset.cmdKey] = d.open; });
    });
  }

  function renderRuntimePage() {
    const grid = $('#runtime-grid');
    if (!grid) return;
    const rt = S.runtime || {};
    const sys = S.system || {};
    const dl = S.dlState || { active: false };
    const rtPill = rt.exeExists
      ? `<span class="state-pill ok">${icon('check')} 已就绪</span>`
      : `<span class="state-pill bad">${icon('alert')} 未找到</span>`;

    const runtimeCard = `<div class="card">
      <div class="card-head"><div class="card-title">${icon('cpu')} 推理运行时 <span class="en">RUNTIME</span></div>${rtPill}</div>
      <div class="rt-hero">
        <div class="rt-icon">${icon('zap')}</div>
        <div class="rt-main">
          <div class="rt-name">h3-ncnn-vulkan <span class="hint" style="font-weight:500">MiniMax-H3 · ncnn / Vulkan 命令行</span></div>
          <div class="rt-path">${escHtml(rt.resolvedExe || '（未解析到可执行文件路径）')}</div>
          <div class="hint" style="margin-top:4px">${rt.exeExists
            ? (rt.isAuto ? '自动探测到可执行文件（程序目录 / runtime 目录）' : '使用设置中指定的可执行文件')
            : '尚未找到 h3-ncnn-vulkan.exe：可以一键下载官方运行时（约 13 MB），或到「设置 → 路径」指定已有的 exe。'}</div>
        </div>
      </div>
      <div class="rt-actions">
        <button class="btn primary" data-act="dl-runtime" type="button" ${dl.active ? 'disabled' : ''}>${icon('download')} ${rt.exeExists ? '重新下载运行时（13 MB）' : '一键下载运行时（13 MB）'}</button>
        <button class="btn ghost" data-act="goto-settings" data-focus="#s-exe" type="button" title="exe 路径在「设置 → 路径」中统一修改">${icon('sliders')} 更改 exe 路径（去设置）</button>
      </div>
      <div class="dl-progress ${dl.active ? '' : 'hidden'}" id="rt-dl">
        <div class="dl-msg"><span id="rt-dl-msg">准备下载…</span><span id="rt-dl-pct"></span></div>
        <div class="dl-bar" id="rt-dl-bar"><i id="rt-dl-bar-i"></i></div>
      </div>
      <div class="hint" style="margin-top:10px">默认地址：GitHub Release <code>20261210</code> 的 <code>h3-ncnn-vulkan-20261210-windows.zip</code>，自动解压到程序目录（exe 所在目录）的 <code>runtime\\</code>。若网络不畅可填镜像地址：</div>
      <div class="rt-actions" style="margin-top:8px">
        <input class="text-input mono" id="dl-url" type="text" placeholder="自定义运行时 zip 地址（留空使用默认）" style="flex:1;min-width:220px" />
        <button class="mini-btn" data-act="dl-runtime-custom" type="button" ${dl.active ? 'disabled' : ''}>${icon('download')} 从该地址下载</button>
      </div>
      <div class="hint" style="margin-top:10px">注意：h3 使用 ANSI 文件接口读取模型与输入输出，程序与模型请放在纯英文路径下；中文路径会自动尝试转换为 8.3 短名。</div>
    </div>`;

    const gpus = sys.gpus || [];
    const ramTot = sys.ramTotalMib || 0, ramFree = sys.ramFreeMib || 0;
    const ramUsedPct = ramTot > 0 ? ((ramTot - ramFree) / ramTot * 100) : 0;
    const hwCards = [];
    gpus.forEach(function (g) {
      const tot = g.vramTotalMib || 0, free = g.vramFreeMib || 0;
      const usedPct = tot > 0 ? ((tot - free) / tot * 100) : 0;
      hwCards.push(`<div class="hw-card">
        <div class="hw-name">${icon('cpu')} GPU ${g.index} · ${escHtml(g.name || '未知设备')}</div>
        <div class="hw-line"><span>显存</span><span>${tot > 0 ? (free / 1024).toFixed(1) + ' / ' + (tot / 1024).toFixed(1) + ' GB 可用' : '未知'}</span></div>
        <div class="hw-bar"><i style="width:${Math.max(0, Math.min(100, usedPct)).toFixed(0)}%"></i></div>
        <div class="hw-line"><span>${g.source === 'nvidia-smi' ? 'nvidia-smi 实时' : '系统登记估算'}</span><span>${tot > 0 ? Math.round(usedPct) + '% 已用' : ''}</span></div>
      </div>`);
    });
    if (!gpus.length) hwCards.push(`<div class="hw-card"><div class="hw-name">${icon('cpu')} 未检测到显卡信息</div><div class="hw-line"><span>请确认已安装显卡驱动</span></div></div>`);
    hwCards.push(`<div class="hw-card">
      <div class="hw-name">${icon('monitor')} 系统内存</div>
      <div class="hw-line"><span>RAM</span><span>${ramTot > 0 ? (ramFree / 1024).toFixed(1) + ' / ' + (ramTot / 1024).toFixed(1) + ' GB 可用' : '未知'}</span></div>
      <div class="hw-bar"><i style="width:${Math.max(0, Math.min(100, ramUsedPct)).toFixed(0)}%"></i></div>
      <div class="hw-line"><span>推荐 ≥ 32 GB</span><span>${ramTot > 0 ? Math.round(ramUsedPct) + '% 已用' : ''}</span></div>
    </div>`);
    hwCards.push(`<div class="hw-card">
      <div class="hw-name">${icon('hard-drive')} 磁盘空间</div>
      <div class="hw-line"><span>模型盘可用</span><span>${(sys.modelDiskFreeGib != null ? sys.modelDiskFreeGib : 0).toFixed(1)} GiB</span></div>
      <div class="hw-line"><span>输出盘可用</span><span>${(sys.outputDiskFreeGib != null ? sys.outputDiskFreeGib : 0).toFixed(1)} GiB</span></div>
      <div class="hw-line"><span>权重分页临时目录</span><span>${(S.settings && S.settings.tmpDir) ? escHtml(baseName(S.settings.tmpDir)) : '程序目录\\tmp（默认）'}</span></div>
    </div>`);

    const hwCard = `<div class="card">
      <div class="card-head"><div class="card-title">${icon('cpu')} 硬件与磁盘 <span class="en">HARDWARE</span></div>
        <button class="mini-btn" data-act="refresh-sys" type="button" ${S.refreshingSys ? 'disabled' : ''}>${icon('refresh')} 刷新</button></div>
      <div class="hw-grid">${hwCards.join('')}</div>
      <div class="note-banner" style="margin:12px 0 0">${icon('info')}<div>16 GB 显存的显卡建议把 Ref2VA 的参考图短边设为 512：默认 2048 在 16 GB 卡上容易显存不足。显存紧张时也可降低分辨率、帧数或使用 Rough K/V 复用。</div></div>
      <div class="hint" style="margin-top:10px">参考预算（官方 README，磁盘权重流式加载）：832×480 / 124 帧约需 RAM 1408 MiB + VRAM 3584 MiB；1280×736 / 124 帧约需 1664 + 6784 MiB；1280×736 / 243 帧约需 1664 + 12416 MiB。</div>
    </div>`;

    grid.innerHTML = runtimeCard + hwCard;
    updateDlUI();
  }

  async function refreshRuntime(forceSys) {
    try {
      if (forceSys) {
        S.refreshingSys = true; renderRuntimePage(); renderModels();
        S.system = await invoke('get_system_info', { force: true });
        S.refreshingSys = false;
      } else {
        S.system = await invoke('get_system_info', { force: false });
      }
    } catch (_) { S.refreshingSys = false; }
    try { S.runtime = await invoke('get_runtime'); } catch (_) { /* ignore */ }
    try { S.system = await invoke('get_system_info', { force: false }); } catch (_) { /* ignore */ }
    renderStatusBar(); renderModels(); renderRuntimePage();
    S.stageKey = '';
    if (S.run && S.run.status === 'idle') renderStage();
  }

  function updateDlUI() {
    const box = $('#rt-dl');
    if (!box) return;
    const dl = S.dlState || { active: false };
    const show = !!(dl.active || (dl.done && dl.error));
    box.classList.toggle('hidden', !show);
    const pct = dl.total > 0 ? Math.min(100, dl.downloaded / dl.total * 100) : 0;
    const msgEl = $('#rt-dl-msg'), pctEl = $('#rt-dl-pct'), bar = $('#rt-dl-bar'), barI = $('#rt-dl-bar-i');
    if (msgEl) msgEl.textContent = dl.error ? ('失败：' + dl.error) : (dl.message || (dl.phase === 'extract' ? '正在解压…' : '下载中…'));
    if (pctEl) pctEl.textContent = dl.total > 0 ? `${pct.toFixed(1)}% · ${fmtBytes(dl.downloaded)} / ${fmtBytes(dl.total)}` : (dl.downloaded > 0 ? fmtBytes(dl.downloaded) : '');
    if (bar && barI) {
      bar.classList.toggle('indeterminate', !(dl.total > 0));
      barI.style.width = dl.total > 0 ? pct.toFixed(1) + '%' : '35%';
    }
  }

  async function startRuntimeDownload(customUrl) {
    if (S.dlBusy) return;
    S.dlBusy = true;
    S.dlHandled = false; S.dlToastErr = false;
    try {
      await invoke('start_runtime_download', { url: customUrl || null });
      toast('开始下载运行时…', 'info');
      S.dlState = { active: true, phase: 'download', downloaded: 0, total: 0, message: '正在连接…', error: '', done: false };
      renderRuntimePage();
    } catch (e) { toast('下载启动失败：' + errText(e), 'err'); S.dlBusy = false; }
  }

  let dlTimer = null;
  function startDlPoll() {
    if (dlTimer) return;
    dlTimer = setInterval(async function () {
      try {
        const st = await invoke('get_download_state');
        S.dlState = st;
        updateDlUI();
        const wasActive = !S.dlHandled;
        if (st.active) {
          S.dlBusy = true;
        } else if (wasActive) {
          S.dlHandled = true; S.dlBusy = false;
          if (st.error) {
            if (!S.dlToastErr) { S.dlToastErr = true; toast('运行时下载失败：' + st.error, 'err', 6000); }
            renderRuntimePage();
          } else if (st.done) {
            toast('运行时已下载并解压完成', 'ok');
            S.dlState = { active: false };
            await refreshRuntime(false);
          }
          S.dlBusy = false;
        }
      } catch (_) { /* ignore */ }
    }, 450);
  }

  // ------------------------------------------------------- model direct download
  function modelSourceLabel(src) {
    return src === 'modelscope' ? 'ModelScope 魔搭' : (src === 'huggingface' ? 'HuggingFace 官方' : 'hf-mirror 镜像');
  }

  function modelDlTargets() {
    const plan = recommendModelPlan();
    return { kind: 'ncnn', tier: plan.id, label: plan.tier.name, sizeGib: plan.tier.sizeGib };
  }

  function modelDlLabelOf(st) {
    if (!st) return '';
    if (st.kind === 'ncnn') return '原版 BF16 · ' + tierOf(st.tier || 't2va').name;
    return st.kind || '';
  }

  async function startModelDownload(kind, tier, label) {
    if (S.modelDl && S.modelDl.active) { toast('已有模型下载任务在进行中，请等待完成或先取消', 'info'); return; }
    if (kind !== 'ncnn' || !tier) return;
    const source = S.modelSource || 'modelscope';
    S.modelDl = {
      active: true, phase: 'planning', message: '正在准备下载…', error: '', done: false, canceled: false,
      file: '', fileIndex: 0, fileCount: 0, downloaded: 0, total: 0, speedBps: 0, dest: '',
      source: source, tier: tier || '', kind: kind
    };
    try {
      await invoke('start_model_download', { req: { kind: kind, tier: tier || '', source: source } });
      toast('开始下载：' + (label || tier || kind) + '（' + modelSourceLabel(source) + '）', 'info');
      if (S.page === 'models') renderModels();
    } catch (e) {
      S.modelDl = null;
      toast('无法开始下载：' + errText(e), 'err', 6500);
      if (S.page === 'models') renderModels();
    }
  }

  function updateModelDlUI() {
    const st = S.modelDl;
    if (!st) return;
    const bar = $('#mdl-bar-i');
    if (!bar) return;
    const pct = st.total > 0 ? Math.min(100, st.downloaded / st.total * 100) : 0;
    bar.style.width = pct.toFixed(2) + '%';
    const pctEl = $('#mdl-pct'); if (pctEl) pctEl.textContent = pct.toFixed(1) + '%';
    const msgEl = $('#mdl-msg'); if (msgEl) msgEl.textContent = st.message || '';
    const fileEl = $('#mdl-file');
    if (fileEl) fileEl.textContent = st.file ? ((st.fileIndex || 0) + ' / ' + (st.fileCount || 0) + ' · ' + st.file) : '';
  }

  let mdlTimer = null;
  function startModelDlPoll() {
    if (mdlTimer) return;
    mdlTimer = setInterval(async function () {
      let st;
      try { st = await invoke('get_model_download_state'); } catch (_) { return; }
      if (!st || (!st.active && !st.done && !st.error && !st.canceled && !st.phase)) return;
      const prev = S.modelDl || {};
      if (st.active) S.modelDl = st; else if (prev.active || prev.phase || prev.kind) S.modelDl = st;
      if (st.kind && S.modelDl) S.modelDl.kind = st.kind;
      const changed = !!(st.active !== prev.active || st.phase !== prev.phase || st.done !== prev.done || st.canceled !== prev.canceled || st.error !== prev.error || st.kind !== prev.kind || st.tier !== prev.tier || st.total !== prev.total);
      if (changed) {
        if (S.page === 'models') renderModels();
        if (!st.active) {
          if (st.done) {
            toast('模型下载完成，正在重新检测模型…', 'ok', 5000);
            S.modelDl = st;
            await refreshRuntime(true);
          } else if (st.canceled) {
            toast('已取消下载，已下载的文件与进度已保留，可随时继续', 'info', 5000);
          } else if (st.error) {
            toast('模型下载失败：' + st.error, 'err', 8000);
          }
        }
      } else {
        updateModelDlUI();
      }
    }, 500);
  }

  // ----------------------------------------------------------------- settings
  function openAbout() {
    const ver = 'v' + (S.version || '1.0.0');
    const slug = (S.settings && S.settings.defaultExeName) || 'h3-ncnn-vulkan.exe';
    openModal({
      small: true,
      title: '关于 H3 Studio',
      icon: 'info',
      body: `
        <div class="about-hero">
          <img class="about-logo" src="icon.png" alt="" draggable="false" />
          <div>
            <div class="about-name">H3 <span>STUDIO</span></div>
            <div class="about-meta">${escHtml(ver)} · Rust + Tauri 2</div>
          </div>
        </div>
        <p class="about-desc">H3 Studio 是面向 <b>${escHtml(slug)}</b>（MiniMax-H3 的 ncnn / Vulkan 推理实现）的本地桌面工作台，提供 T2VA 文生视频、FL2VA 首尾帧与 Ref2VA 多模态参考三种工作流。界面程序不包含推理代码与模型权重；模型权重受 MiniMax H3 Community License 约束。</p>
        <div class="about-links">
          <button class="about-link" data-url="https://github.com/nihui/h3-ncnn-vulkan" type="button">${icon('sparkles')}<span>nihui/h3-ncnn-vulkan — 推理引擎</span>${icon('external')}</button>
        </div>`,
      foot: `<button class="btn primary" data-modal-close type="button">${icon('check')} 好的</button>`
    });
  }

  function fillSettingsForm() {
    const s = S.settings || {};
    setIfNotFocused('#s-exe', s.exePath || '');
    setIfNotFocused('#s-model', s.modelDir || '');
    setIfNotFocused('#s-output', s.outputDir || '');
    setIfNotFocused('#s-tmp', s.tmpDir || '');
    $$('#accent-swatches .swatch').forEach(function (b) { b.classList.toggle('active', b.dataset.accent === (s.accent || 'nebula')); });
    $('#s-reduce-motion').classList.toggle('on', !!s.reduceMotion);
    $('#s-keep-log').classList.toggle('on', s.keepLog === true);
    $$('#s-format button').forEach(function (b) { b.classList.toggle('active', b.dataset.fmt === (s.defaultFormat === 'mkv' ? 'mkv' : 'webm')); });
  }

  function settingsFromForm() {
    const s = Object.assign({}, S.settings || {});
    s.exePath = ($('#s-exe').value || '').trim();
    s.modelDir = ($('#s-model').value || '').trim();
    s.outputDir = ($('#s-output').value || '').trim();
    s.tmpDir = ($('#s-tmp').value || '').trim();
    s.accent = document.body.dataset.accent || 'nebula';
    s.reduceMotion = $('#s-reduce-motion').classList.contains('on');
    s.keepLog = $('#s-keep-log').classList.contains('on');
    const activeFmt = $('#s-format button.active');
    s.defaultFormat = activeFmt ? activeFmt.dataset.fmt : 'webm';
    return s;
  }

  async function saveSettings() {
    const next = settingsFromForm();
    try {
      const boot = await invoke('update_settings', { settings: next });
      applyBootstrap(boot, false);
      fillSettingsForm();
      toast('设置已保存', 'ok');
    } catch (e) { toast('保存失败：' + errText(e), 'err'); }
  }

  function applyAppearance(s) {
    const accent = (s && s.accent) || 'nebula';
    document.body.dataset.accent = accent;
    document.body.classList.toggle('reduce-motion', !!(s && s.reduceMotion));
  }

  // --------------------------------------------------------------- bootstrap
  function applyBootstrap(boot, first) {
    S.settings = boot.settings || S.settings;
    S.runtime = boot.runtime || S.runtime;
    S.system = boot.system || S.system;
    S.history = boot.history || [];
    S.version = boot.version || S.version || '';
    if (boot.run) S.run = boot.run;
    applyAppearance(S.settings);
    if (first) {
      if (S.settings && S.settings.defaultFormat === 'mkv') S.form.outputFormat = 'mkv';
      S.logJobId = (S.run && S.run.jobId) || null;
      S.logOffset = (S.run && S.run.logOffset) || 0;
    }
    fillSettingsForm();
    renderStatusBar();
    renderModels();
    renderRuntimePage();
    S.stageKey = '';
    renderRunUI();
    if (S.page === 'works') renderWorks();
  }

  function syncAllUI(full) {
    const f = S.form;
    $$('#wf-grid .wf-card').forEach(function (c) { c.classList.toggle('active', c.dataset.mode === f.mode); });
    $('#card-keyframes').classList.toggle('hidden', f.mode !== 'fl2va');
    $('#card-refs').classList.toggle('hidden', f.mode !== 'ref2va');
    $$('[data-ref-only]').forEach(function (el) { el.classList.toggle('hidden', f.mode !== 'ref2va'); });
    $$('[data-ref-video-only]').forEach(function (el) { el.classList.toggle('hidden', f.mode !== 'ref2va'); });
    syncPromptUI();
    syncSpecUI();
    syncAdvancedUI();
    renderKeyframes();
    renderSegments();
    renderFlAudio();
    renderRefs();
    renderLoras();
    syncLaunchUI();
    renderTbStatus();
    if (!S.run || S.run.status === 'idle') renderStage();
    schedulePreview();
  }

  function setMode(mode) {
    if (!MODES[mode]) return;
    S.form.mode = mode;
    syncAllUI();
    if (S.page === 'studio') renderStage();
  }

  function applySample() {
    const f = S.form;
    if (f.mode === 'ref2va' && !f.refImages.length && !f.refVideos.length && !f.refAudios.length) {
      S.form.prompt = '参考一段人物造型与色彩氛围，在缓慢推进的镜头中出现于雨后老城巷口：霓虹招牌倒映在湿润的石板上，人物缓缓抬头，雨滴从屋檐落下，远处传来模糊的爵士小号与细碎雨声。';
    } else {
      S.form.prompt = SAMPLES[f.mode] || SAMPLES.t2va;
    }
    syncPromptUI(); syncLaunchUI(); schedulePreview();
    if (!S.run || S.run.status === 'idle') renderStage();
  }

  // ------------------------------------------------------------- page & nav
  const SIDEBAR_KEY = 'h3.sidebar.collapsed';
  function setSidebar(collapsed) {
    const app = $('#app');
    if (!app) return;
    app.classList.toggle('side-collapsed', !!collapsed);
    try { localStorage.setItem(SIDEBAR_KEY, collapsed ? '1' : '0'); } catch (_) { /* ignore */ }
    const btn = $('#btn-sidebar-toggle');
    if (btn) {
      btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      btn.title = (collapsed ? '展开菜单' : '折叠菜单') + ' (Ctrl+B)';
    }
  }
  function switchPage(page) {
    const PAGES = ['studio', 'works', 'models', 'runtime', 'settings'];
    if (PAGES.indexOf(page) < 0) return;
    S.page = page;
    $$('.side-nav .nav-btn').forEach(function (b) { b.classList.toggle('active', b.dataset.page === page); });
    PAGES.forEach(function (p) {
      const el = $('#page-' + p);
      if (el) el.classList.toggle('hidden', p !== page);
    });
    if (page === 'works') renderWorks();
    if (page === 'models') renderModels();
    if (page === 'runtime') { renderRuntimePage(); updateDlUI(); }
    if (page === 'settings') fillSettingsForm();
    if (page === 'studio') { S.stageKey = S.stageKey || ''; }
  }

  // ------------------------------------------------------------ drag & drop
  async function handleDroppedPaths(paths) {
    if (!paths || !paths.length) return;
    try { await invoke('allow_paths', { paths: paths }); } catch (_) { /* ignore */ }
    const f = S.form;
    const imgs = [], vids = [], auds = [], loras = [];
    const others = [];
    paths.forEach(function (p) {
      const ext = (p.split('.').pop() || '').toLowerCase();
      if (IMG_EXT.indexOf(ext) >= 0) imgs.push(p);
      else if (ext === 'wav') auds.push(p);
      else if (ext === 'safetensors') loras.push(p);
      else if (VID_EXT.indexOf(ext) >= 0) vids.push(p);
      else others.push(p);
    });
    let handled = 0;
    if (loras.length) { addLoras(loras); handled += loras.length; }
    if (imgs.length) {
      if (f.mode === 'fl2va') { addKeyframes(imgs); handled += imgs.length; }
      else if (f.mode === 'ref2va') { addRefs('image', imgs); handled += imgs.length; }
      else toast('T2VA 不接受图片，请切换到 FL2VA 或 Ref2VA', 'warn');
    }
    if (vids.length) {
      if (f.mode === 'ref2va') { addRefs('video', vids); handled += vids.length; }
      else toast('参考视频仅支持 Ref2VA 工作流', 'warn');
    }
    if (auds.length) {
      if (f.mode === 'ref2va') { addRefs('audio', auds); handled += auds.length; }
      else if (f.mode === 'fl2va') { S.form.flAudio = auds[0]; renderFlAudio(); renderPromptTags(); schedulePreview(); handled += 1; toast('已设置 FL2VA 参考音频', 'ok'); }
      else toast('参考音频仅支持 FL2VA / Ref2VA 工作流', 'warn');
    }
    if (!handled && others.length) toast('未识别的文件类型：' + baseName(others[0]), 'warn');
  }

  // ------------------------------------------------------------- delegation
  function onDocumentClick(ev) {
    const t = ev.target;
    if (!t || !t.closest) return;

    // modal close when clicking backdrop
    const modalRoot = $('#modal-root');
    if (modalRoot && !modalRoot.classList.contains('hidden') && ev.target === modalRoot) { closeModal(); return; }

    // prompt tag chips
    const tag = t.closest('[data-tag]');
    if (tag) { insertPromptToken(tag.dataset.tag); return; }

    // copy buttons (static data-copy)
    const cp = t.closest('[data-copy]');
    if (cp) { const okMsg = cp.dataset.copyLabel || '已复制到剪贴板'; copyText(cp.dataset.copy).then(function (ok) { toast(ok ? okMsg : '复制失败', ok ? 'ok' : 'warn'); }); return; }

    // external url
    const urlEl = t.closest('[data-url]');
    if (urlEl) { ev.preventDefault(); invoke('open_url', { url: urlEl.dataset.url }).catch(function (e) { toast(errText(e), 'err'); }); return; }

    // nav buttons
    const nav = t.closest('.nav-btn[data-page]');
    if (nav) { switchPage(nav.dataset.page); return; }

    // generic actions
    const actEl = t.closest('[data-act]');
    if (actEl) {
      const act = actEl.dataset.act;
      if (actEl.tagName === 'A') ev.preventDefault();
      if (act === 'reuse') { const id = actEl.dataset.id; if (id) reuseHistory(id); return; }
      if (act === 'detail') { const h = findHistory(actEl.dataset.id); if (h) openDetail(h); return; }
      if (act === 'reveal') { const p = actEl.dataset.path || (S.run && S.run.outputPath); if (p) invoke('reveal_path', { path: p }).catch(function (e) { toast(errText(e), 'err'); }); return; }
      if (act === 'reveal-log') { const p = actEl.dataset.path; if (p) invoke('reveal_path', { path: p }).catch(function (e) { toast(errText(e), 'err'); }); return; }
      if (act === 'delete') { const h = findHistory(actEl.dataset.id); if (h) confirmDelete(h); return; }
      if (act === 'copy-cmd') {
        const id = actEl.dataset.id;
        const h = id ? findHistory(id) : null;
        const text = h ? h.cmdline : (S.run && S.run.cmdline) || S.cmdText || '';
        copyText(text.replace(/^⚠\s*/, '')).then(function (ok) { toast(ok ? '命令已复制' : '复制失败', ok ? 'ok' : 'warn'); });
        return;
      }
      if (act === 'open-output') { invoke('open_output_dir').catch(function (e) { toast(errText(e), 'err'); }); return; }
      if (act === 'open-output-file') { const p = S.run && S.run.outputPath; if (p) invoke('reveal_path', { path: p }).catch(function (e) { toast(errText(e), 'err'); }); else invoke('open_output_dir').catch(function (e) { toast(errText(e), 'err'); }); return; }
      if (act === 'open-log') { setConsoleOpen(true); setConsoleTab('log'); return; }
      if (act === 'cancel') { cancelRun(); return; }
      if (act === 'regen') { if (S.run && S.run.status === 'running') return; startRun(); return; }
      if (act === 'play-last') { const h = lastDoneItem(); if (h) openDetail(h); else toast('还没有完成的作品', 'info'); return; }
      if (act === 'dl-runtime') { startRuntimeDownload(null); return; }
      if (act === 'dl-runtime-custom') { const u = ($('#dl-url') && $('#dl-url').value || '').trim(); startRuntimeDownload(u || null); return; }
      if (act === 'dl-model') { startModelDownload(actEl.dataset.kind || 'ncnn', actEl.dataset.tier || '', actEl.dataset.label || ''); return; }
      if (act === 'cancel-model-dl') { invoke('cancel_model_download').then(function () { toast('正在取消下载，已下载的部分会保留…', 'info'); }).catch(function (e) { toast(errText(e), 'err'); }); return; }
      if (act === 'close-model-dl') { S.modelDl = null; if (S.page === 'models') renderModels(); return; }
      if (act === 'goto-studio') { switchPage('studio'); return; }
      if (act === 'goto-settings') {
        const sel = actEl.dataset.focus || '';
        switchPage('settings');
        const target = sel ? document.querySelector(sel) : null;
        if (target) {
          target.scrollIntoView({ block: 'center' });
          if (target.focus) target.focus({ preventScroll: true });
          if (target.select) target.select();
        }
        return;
      }
      if (act === 'open-model-dir') {
        const dir = (S.runtime && S.runtime.models && S.runtime.models.dir) || '';
        if (dir) invoke('reveal_path', { path: dir }).catch(function (e) { toast(errText(e), 'err'); });
        return;
      }
      if (act === 'copy-guide') {
        const plan = recommendModelPlan();
        const item = modelGuideItems().find(function (it) { return it.id === plan.id; }) || modelGuideItems()[0];
        copyText(item.cmd).then(function (ok) { toast(ok ? ('已复制推荐下载命令：' + plan.tier.name) : '复制失败', ok ? 'ok' : 'warn'); });
        return;
      }
      if (act === 'refresh-sys') { refreshRuntime(true); return; }
    }

    // works thumbnails open detail
    const thumb = t.closest('.work-thumb[data-open]');
    if (thumb) { const h = findHistory(thumb.dataset.open); if (h) openDetail(h); return; }
  }

  async function pickInto(cmd, args, targetSel, kind) {
    let res = null;
    try { res = await invoke(cmd, args); } catch (e) { toast(errText(e), 'err'); return; }
    if (!res) return;
    if (targetSel) {
      setIfNotFocused(targetSel, res);
      if (kind === 'settings') { /* settings page only; user clicks save */ }
      if (kind === 'exe' || kind === 'exeDir') toast('已选择路径，点击「保存设置」生效', 'info');
    }
  }

  // ------------------------------------------------------------------- wiring
  function debounce(fn, ms) {
    let t = null;
    return function () {
      clearTimeout(t);
      const a = arguments;
      t = setTimeout(function () { fn.apply(null, a); }, ms);
    };
  }

  function wireStatic() {
    // ---- window controls
    let win = null;
    try { win = T.window && T.window.getCurrentWindow ? T.window.getCurrentWindow() : null; } catch (_) { win = null; }
    if (win) {
      $('#win-min').addEventListener('click', function () { win.minimize().catch(function () {}); });
      $('#win-max').addEventListener('click', function () { win.toggleMaximize().catch(function () {}); });
      $('#win-close').addEventListener('click', function () { win.close().catch(function () {}); });
    }

    // ---- prompt
    const promptEl = $('#prompt');
    promptEl.addEventListener('input', function () {
      S.form.prompt = promptEl.value;
      $('#prompt-count').textContent = S.form.prompt.trim().length + ' 字';
      syncLaunchUI();
      schedulePreview();
      if (!S.run || S.run.status === 'idle') renderStage();
    });
    promptEl.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); startRun(); }
    });
    $('#btn-sample').addEventListener('click', applySample);
    $('#btn-clear-prompt').addEventListener('click', function () {
      S.form.prompt = '';
      promptEl.value = '';
      syncPromptUI(); syncLaunchUI(); schedulePreview();
      if (!S.run || S.run.status === 'idle') renderStage();
      promptEl.focus();
    });

    // ---- workflow
    $$('#wf-grid .wf-card').forEach(function (c) { c.addEventListener('click', function () { setMode(c.dataset.mode); }); });

    // ---- keyframes
    $('#btn-add-kf').addEventListener('click', async function () {
      let paths = [];
      try { paths = await invoke('pick_files', { kind: 'images' }); } catch (e) { toast(errText(e), 'err'); return; }
      addKeyframes(paths || []);
    });
    $('#kf-strip').addEventListener('click', function (ev) {
      const t = ev.target.closest ? ev.target.closest('[data-kf-act], #kf-add-tile') : null;
      if (!t) return;
      if (t.id === 'kf-add-tile') { $('#btn-add-kf').click(); return; }
      const act = t.dataset.kfAct, i = parseInt(t.dataset.idx, 10);
      if (isNaN(i)) return;
      const arr = S.form.keyframes;
      if (t.disabled) return;
      if (act === 'left' && i > 0) { const tmp = arr[i - 1]; arr[i - 1] = arr[i]; arr[i] = tmp; }
      else if (act === 'right' && i < arr.length - 1) { const tmp = arr[i + 1]; arr[i + 1] = arr[i]; arr[i] = tmp; }
      else if (act === 'del') { arr.splice(i, 1); }
      syncSegments();
      renderKeyframes(); renderSegments();
      syncLaunchUI(); schedulePreview();
      if (!S.run || S.run.status === 'idle') renderStage();
    });
    // keyframe image error fallback (capture phase)
    $('#kf-strip').addEventListener('error', function (ev) {
      const img = ev.target;
      if (img && img.tagName === 'IMG' && img.parentElement && img.parentElement.classList.contains('kf-item')) {
        img.style.display = 'none';
        const ph = document.createElement('div');
        ph.style.cssText = 'position:absolute;inset:0;display:grid;place-items:center;color:var(--text-3)';
        ph.innerHTML = icon('image');
        img.parentElement.insertBefore(ph, img.parentElement.firstChild);
      }
    }, true);

    $('#btn-seg-toggle').addEventListener('click', function () {
      const p = $('#seg-panel');
      p.classList.toggle('hidden');
      if (!p.classList.contains('hidden')) renderSegments();
    });
    $('#seg-list').addEventListener('input', function (ev) {
      const t = ev.target;
      if (t.dataset && t.dataset.segFrames != null) {
        const i = parseInt(t.dataset.segFrames, 10);
        const seg = S.form.segments[i]; if (!seg) return;
        seg.frames = clampInt(t.value, 1, 345, 124);
        const secs = $('[data-seg-secs="' + i + '"]');
        if (secs) secs.textContent = (seg.frames / 24).toFixed(2) + 's';
      } else if (t.dataset && t.dataset.segPrompt != null) {
        const i = parseInt(t.dataset.segPrompt, 10);
        const seg = S.form.segments[i]; if (seg) seg.prompt = t.value;
      }
      syncLaunchUI(); schedulePreview();
    });
    $('#seg-list').addEventListener('change', function (ev) {
      const t = ev.target;
      if (t.dataset && t.dataset.segFrames != null) {
        const i = parseInt(t.dataset.segFrames, 10);
        const seg = S.form.segments[i];
        if (seg) { seg.frames = clampInt(t.value, 1, 345, 124); t.value = seg.frames; }
      }
    });
    $('#btn-add-fl-audio').addEventListener('click', async function () {
      let p = null;
      try { p = await invoke('pick_file', { kind: 'audio' }); } catch (e) { toast(errText(e), 'err'); return; }
      if (!p) return;
      S.form.flAudio = p; renderFlAudio(); renderPromptTags(); schedulePreview();
      toast('已设置 FL2VA 参考音频', 'ok');
    });
    $('#fl-audio-chip').addEventListener('click', function (ev) {
      if (ev.target.closest && ev.target.closest('[data-fl-audio-rm]')) {
        S.form.flAudio = ''; renderFlAudio(); renderPromptTags(); schedulePreview();
      }
    });

    // ---- refs
    $$('[data-add-ref]').forEach(function (b) {
      b.addEventListener('click', async function () {
        const kind = b.dataset.addRef;
        const pk = kind === 'image' ? 'images' : (kind === 'video' ? 'videos' : 'audios');
        let paths = [];
        try { paths = await invoke('pick_files', { kind: pk }); } catch (e) { toast(errText(e), 'err'); return; }
        addRefs(kind, paths || []);
      });
    });
    $('#btn-add-media').addEventListener('click', async function () {
      let paths = [];
      try { paths = await invoke('pick_files', { kind: 'media' }); } catch (e) { toast(errText(e), 'err'); return; }
      (paths || []).forEach(function (p) {
        const ext = (p.split('.').pop() || '').toLowerCase();
        if (IMG_EXT.indexOf(ext) >= 0) addRefs('image', [p]);
        else if (ext === 'wav') addRefs('audio', [p]);
        else if (VID_EXT.indexOf(ext) >= 0) addRefs('video', [p]);
      });
    });
    $('#card-refs').addEventListener('click', function (ev) {
      const t = ev.target.closest ? ev.target.closest('[data-ref-rm]') : null;
      if (!t) return;
      const kind = t.dataset.refRm;
      const i = parseInt(t.dataset.idx, 10);
      const key = kind === 'images' ? 'refImages' : kind === 'videos' ? 'refVideos' : 'refAudios';
      const arr = S.form[key];
      if (!arr || isNaN(i)) return;
      arr.splice(i, 1);
      renderRefs(); schedulePreview();
      if (!S.run || S.run.status === 'idle') renderStage();
    });

    // ---- resolution
    $('#res-chips').addEventListener('click', function (ev) {
      const c = ev.target.closest ? ev.target.closest('.chip') : null;
      if (!c) return;
      S.form.width = +c.dataset.w; S.form.height = +c.dataset.h;
      syncSpecUI(); syncLaunchUI(); schedulePreview();
      if (!S.run || S.run.status === 'idle') renderStage();
    });
    function bindDim(sel, key) {
      const el = $(sel);
      el.addEventListener('input', function () {
        const v = parseInt(el.value, 10);
        if (isFinite(v)) {
          S.form[key] = Math.min(4096, Math.max(32, v));
          syncSpecUI(); syncLaunchUI(); schedulePreview();
          if (!S.run || S.run.status === 'idle') renderStage();
        }
      });
      el.addEventListener('change', function () {
        let v = clampInt(el.value, 32, 4096, 832);
        v = Math.round(v / 32) * 32; if (v < 32) v = 32; if (v > 4096) v = 4096;
        el.value = v; S.form[key] = v;
        syncSpecUI(); syncLaunchUI(); schedulePreview();
        if (!S.run || S.run.status === 'idle') renderStage();
      });
    }
    bindDim('#f-width', 'width');
    bindDim('#f-height', 'height');

    // ---- frames slider
    const framesEl = $('#f-frames');
    framesEl.addEventListener('input', function () {
      const idx = clampInt(framesEl.value, 0, FRAME_OPTIONS.length - 1, 6);
      S.form.frames = FRAME_OPTIONS[idx];
      syncSpecUI(); renderSegments(); syncLaunchUI(); schedulePreview();
      if (!S.run || S.run.status === 'idle') renderStage();
    });

    // ---- steps
    const stepsEl = $('#f-steps');
    stepsEl.addEventListener('input', function () {
      S.form.steps = clampInt(stepsEl.value, 2, 1000, 50);
      syncSpecUI(); syncLaunchUI(); schedulePreview();
      if (!S.run || S.run.status === 'idle') renderStage();
    });
    $('#step-chips').addEventListener('click', function (ev) {
      const b = ev.target.closest ? ev.target.closest('[data-steps]') : null;
      if (!b) return;
      S.form.steps = +b.dataset.steps;
      syncSpecUI(); syncLaunchUI(); schedulePreview();
      if (!S.run || S.run.status === 'idle') renderStage();
    });

    // ---- seed
    $('#f-seed').addEventListener('input', function () {
      const v = parseInt($('#f-seed').value, 10);
      if (isFinite(v) && v >= 0) S.form.seed = v;
      schedulePreview();
    });
    $('#f-seed').addEventListener('change', function () {
      S.form.seed = Math.min(4294967295, Math.max(0, parseInt($('#f-seed').value, 10) || 0));
      $('#f-seed').value = S.form.seed;
      schedulePreview(); if (!S.run || S.run.status === 'idle') renderStage();
    });
    $('#btn-dice').addEventListener('click', function () {
      S.form.seed = Math.floor(Math.random() * 1000000000);
      $('#f-seed').value = S.form.seed;
      schedulePreview();
    });

    // ---- advanced
    $('#adv-toggle').addEventListener('click', function () {
      const card = $('#adv-card'), body = $('#adv-body');
      const open = body.classList.toggle('hidden') === false;
      card.classList.toggle('open', open);
    });
    $('#fmt-ctl').addEventListener('click', function (ev) {
      const b = ev.target.closest ? ev.target.closest('button[data-fmt]') : null;
      if (!b) return;
      S.form.outputFormat = b.dataset.fmt;
      syncAdvancedUI(); syncLaunchUI(); schedulePreview();
    });
    $('#rough-ctl').addEventListener('click', function (ev) {
      const b = ev.target.closest ? ev.target.closest('button[data-rough]') : null;
      if (!b) return;
      S.form.roughMode = +b.dataset.rough;
      syncAdvancedUI(); schedulePreview();
    });
    function bindNum(sel, key, lo, hi, def) {
      const el = $(sel);
      el.addEventListener('input', function () {
        const v = parseInt(el.value, 10);
        if (isFinite(v)) { S.form[key] = Math.min(hi, Math.max(lo, v)); syncAdvancedUI(); schedulePreview(); }
      });
      el.addEventListener('change', function () {
        S.form[key] = clampInt(el.value, lo, hi, def);
        el.value = S.form[key];
        syncAdvancedUI(); schedulePreview();
      });
    }
    bindNum('#f-kv', 'kvCacheMib', 1, 999999, 6144);
    bindNum('#f-ram', 'ramBudget', 0, 9999999, 0);
    bindNum('#f-vram', 'vramBudget', 0, 9999999, 0);
    bindNum('#f-ref-edge', 'refImageShortEdge', 32, 4096, 512);
    bindNum('#f-refv-edge', 'refVideoShortEdge', 32, 768, 768);
    $('#f-gpu').addEventListener('change', function () {
      S.form.gpu = parseInt($('#f-gpu').value, 10);
      if (isNaN(S.form.gpu)) S.form.gpu = -1;
      syncAdvancedUI(); schedulePreview();
    });
    $('#f-outname').addEventListener('input', function () {
      S.form.outputName = $('#f-outname').value;
      syncLaunchUI(); schedulePreview();
      if (!S.run || S.run.status === 'idle') renderStage();
    });
    $('#btn-auto-budget').addEventListener('click', async function () {
      const sys = S.system;
      if (!sys) { toast('还没有系统信息，请稍候', 'warn'); return; }
      const f = S.form;
      const sb = suggestBudgets(f.width, f.height, f.frames);
      f.vramBudget = sb.vram;
      f.ramBudget = sb.ram;
      syncAdvancedUI(); schedulePreview();
      toast(`已按住 README 磁盘流式预算表填入：VRAM ${sb.vram} MiB · RAM ${sb.ram} MiB${sb.exact ? '' : '（按分辨率与帧数估算）'}`, 'ok', 5000);
    });
    $('#btn-add-lora').addEventListener('click', async function () {
      let paths = [];
      try { paths = await invoke('pick_files', { kind: 'loras' }); } catch (e) { toast(errText(e), 'err'); return; }
      addLoras(paths || []);
    });
    $('#lora-list').addEventListener('input', function (ev) {
      const t = ev.target;
      if (t.dataset && t.dataset.loraScale != null) {
        const i = parseInt(t.dataset.loraScale, 10);
        const l = S.form.loras[i]; if (!l) return;
        const v = parseFloat(t.value);
        if (isFinite(v)) {
          l.scale = Math.min(4, Math.max(0, v));
          const lab = $('[data-lora-val="' + i + '"]'); if (lab) lab.textContent = '×' + l.scale;
          schedulePreview();
        }
      }
    });
    $('#lora-list').addEventListener('change', function (ev) {
      const t = ev.target;
      if (t.dataset && t.dataset.loraScale != null) {
        const i = parseInt(t.dataset.loraScale, 10);
        const l = S.form.loras[i]; if (!l) return;
        let v = parseFloat(t.value); if (!isFinite(v)) v = 1;
        l.scale = Math.min(4, Math.max(0, Math.round(v * 100) / 100));
        t.value = l.scale;
        const lab = $('[data-lora-val="' + i + '"]'); if (lab) lab.textContent = '×' + l.scale;
        schedulePreview();
      }
    });
    $('#lora-list').addEventListener('click', function (ev) {
      const t = ev.target.closest ? ev.target.closest('[data-lora-rm]') : null;
      if (!t) return;
      const i = parseInt(t.dataset.loraRm, 10);
      if (isNaN(i)) return;
      S.form.loras.splice(i, 1);
      renderLoras(); syncAdvancedUI(); schedulePreview();
    });

    // ---- launch
    $('#btn-run').addEventListener('click', startRun);
    $('#btn-estimate').addEventListener('click', runEstimate);

    // ---- console
    $$('.console-tabs .ctab').forEach(function (b) {
      b.addEventListener('click', function () { setConsoleTab(b.dataset.tab); });
    });
    $('#btn-toggle-console').addEventListener('click', function () { setConsoleOpen(!S.consoleOpen); });
    $('#btn-copy-console').addEventListener('click', function () {
      const text = S.consoleTab === 'cmd' ? (S.cmdText || '') : (S.logText || '');
      copyText(text).then(function (ok) { toast(ok ? '已复制' : '没有可复制的内容', ok ? 'ok' : 'warn'); });
    });

    // ---- works page
    $('#works-filters').addEventListener('click', function (ev) {
      const b = ev.target.closest ? ev.target.closest('.pill') : null;
      if (!b) return;
      S.worksFilter = b.dataset.filter;
      renderWorks();
    });
    $('#btn-open-output').addEventListener('click', function () { invoke('open_output_dir').catch(function (e) { toast(errText(e), 'err'); }); });
    $('#btn-clear-history').addEventListener('click', function () {
      if (!S.history.length) { toast('作品库已经是空的', 'info'); return; }
      confirmClearHistory();
    });
    $('#btn-empty-go').addEventListener('click', function () { switchPage('studio'); });

    // ---- models page guide tabs / refresh
    $('#models-grid').addEventListener('click', function (ev) {
      const g = ev.target.closest ? ev.target.closest('[data-guide]') : null;
      if (g) {
        S.guideTab = g.dataset.guide === 'hf' ? 'hf' : 'ms';
        renderModels();
        return;
      }
    });
    $('#btn-refresh-runtime').addEventListener('click', function () { refreshRuntime(true); toast('正在重新检测运行时与硬件…', 'info'); });
    const btnRefreshModels = $('#btn-refresh-models');
    if (btnRefreshModels) btnRefreshModels.addEventListener('click', function () { refreshRuntime(true); toast('正在重新检测模型目录…', 'info'); });

    // ---- settings page
    $('#btn-save-settings').addEventListener('click', saveSettings);
    $('#accent-swatches').addEventListener('click', function (ev) {
      const s = ev.target.closest ? ev.target.closest('.swatch') : null;
      if (!s) return;
      document.body.dataset.accent = s.dataset.accent;
      $$('#accent-swatches .swatch').forEach(function (b) { b.classList.toggle('active', b === s); });
    });
    $('#s-reduce-motion').addEventListener('click', function () {
      const on = $('#s-reduce-motion').classList.toggle('on');
      document.body.classList.toggle('reduce-motion', on);
    });
    $('#s-keep-log').addEventListener('click', function () { $('#s-keep-log').classList.toggle('on'); });
    $('#s-format').addEventListener('click', function (ev) {
      const b = ev.target.closest ? ev.target.closest('button[data-fmt]') : null;
      if (!b) return;
      $$('#s-format button').forEach(function (x) { x.classList.toggle('active', x === b); });
    });
    $('#s-exe-pick').addEventListener('click', function () { pickInto('pick_file', { kind: 'exe' }, '#s-exe', 'exe'); });
    $('#s-exe-dir').addEventListener('click', function () { pickInto('pick_folder', { kind: 'exe_dir' }, '#s-exe', 'exeDir'); });
    $('#s-exe-auto').addEventListener('click', function () { $('#s-exe').value = ''; toast('已清空 exe 路径，保存后将自动探测', 'info'); });
    $('#s-model-pick').addEventListener('click', function () { pickInto('pick_folder', { kind: 'model' }, '#s-model', 'settings'); });
    $('#s-output-pick').addEventListener('click', function () { pickInto('pick_folder', { kind: 'output' }, '#s-output', 'settings'); });
    $('#s-tmp-pick').addEventListener('click', function () { pickInto('pick_folder', { kind: 'tmp' }, '#s-tmp', 'settings'); });

    // ---- global
    document.addEventListener('click', onDocumentClick);
    document.addEventListener('change', function (e) {
      if (e.target && e.target.id === 'model-source') {
        S.modelSource = e.target.value;
        try { localStorage.setItem('h3.modelSource', S.modelSource); } catch (_) { /* ignore */ }
        toast('下载源已切换为 ' + modelSourceLabel(S.modelSource), 'info');
      }
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        const modalRoot = $('#modal-root');
        if (modalRoot && !modalRoot.classList.contains('hidden')) { closeModal(); return; }
      }
    });
    window.addEventListener('dragenter', function () { document.body.classList.add('dropping'); });
    window.addEventListener('dragleave', function (e) { if (!e.relatedTarget) document.body.classList.remove('dropping'); });
    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('drop', function (e) { e.preventDefault(); document.body.classList.remove('dropping'); });
    try {
      const webview = T.webview && T.webview.getCurrentWebview ? T.webview.getCurrentWebview() : null;
      if (webview && webview.onDragDropEvent) {
        webview.onDragDropEvent(function (event) {
          const p = event && event.payload;
          if (!p) return;
          if (p.type === 'over') document.body.classList.add('dropping');
          else if (p.type === 'drop') { document.body.classList.remove('dropping'); handleDroppedPaths(p.paths || []); }
          else document.body.classList.remove('dropping');
        });
      }
    } catch (_) { /* ignore */ }

    // status bar shortcuts
    $('#sb-runtime').style.cursor = 'pointer';
    $('#sb-runtime').addEventListener('click', function () { switchPage('runtime'); });
    $('#sb-model').style.cursor = 'pointer';
    $('#sb-model').addEventListener('click', function () { switchPage('models'); });
    // sidebar toggle + shortcuts
    const sideBtn = $('#btn-sidebar-toggle');
    if (sideBtn) sideBtn.addEventListener('click', function () { setSidebar(!$('#app').classList.contains('side-collapsed')); });
    const aboutBtn = $('#btn-about');
    if (aboutBtn) aboutBtn.addEventListener('click', openAbout);
    const scR = $('#sc-runtime'), scM = $('#sc-model');
    if (scR) scR.addEventListener('click', function () { switchPage('runtime'); });
    if (scM) scM.addEventListener('click', function () { switchPage('models'); });
    document.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === 'b' || e.key === 'B')) {
        e.preventDefault();
        setSidebar(!$('#app').classList.contains('side-collapsed'));
      }
    });
    // restore sidebar state (explicit > narrow-window default)
    try {
      const saved = localStorage.getItem(SIDEBAR_KEY);
      const collapsed = saved === null ? window.innerWidth < 1180 : saved === '1';
      if (collapsed) { $('#app').classList.add('side-collapsed'); sideBtn && sideBtn.setAttribute('aria-expanded', 'false'); }
    } catch (_) { /* ignore */ }
  }

  // --------------------------------------------------------------------- init
  async function init() {
    if (window.H3Icons) window.H3Icons.hydrate(document);
    wireStatic();
    setConsoleTab('log');
    setConsoleOpen(true);
    try {
      const boot = await invoke('get_bootstrap');
      applyBootstrap(boot, true);
      S.booted = true;
      syncAllUI(true);
      renderStage();
    } catch (e) {
      S.booted = true;
      toast('启动数据加载失败：' + errText(e), 'err', 6000);
      if (window.__H3_MOCK__) { try { const boot = await invoke('get_bootstrap'); applyBootstrap(boot, true); syncAllUI(true); } catch (_) {} }
    }
    refreshPreview();
    setInterval(tick, 380);
    setInterval(renderTbStatus, 1000);
    startDlPoll();
    startModelDlPoll();
    // mock helpers for screenshots: ?page=works etc.
    try {
      const q = new URLSearchParams(location.search);
      if (q.get('side')) {
        // snapshot / preview helper: apply the sidebar state without animating
        document.body.classList.add('no-anim');
        $('#app').classList.toggle('side-collapsed', q.get('side') === 'collapsed');
      }
      if (q.get('page')) switchPage(q.get('page'));
      if (q.get('mode')) setMode(q.get('mode'));
      if (q.get('accent')) document.body.dataset.accent = q.get('accent');
      if (q.get('about') === '1') openAbout();
      if (q.get('mdl')) startModelDownload('ncnn', q.get('mdlTier') || 't2va_fl2va', '');
    } catch (_) { /* ignore */ }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
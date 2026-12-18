/* Browser preview bridge: provides a fake window.__TAURI__ when the page is opened
   outside the Tauri shell (e.g. headless screenshots / UI tuning). Never loaded in
   the real app, where window.__TAURI__ is injected before scripts run. */
(function () {
  if (window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke) return;
  window.__H3_MOCK__ = true;

  const clone = function (v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)); };
  const q = new URLSearchParams(location.search);
  const scen = q.get('mock') || 'idle'; // idle | running | failed | noRuntime | noModel

  const now = Date.now();
  const settings = {
    exePath: '', modelDir: '', outputDir: 'D:\\h3-ncnn-vulkan\\outputs', tmpDir: '',
    accent: q.get('accent') || 'nebula', reduceMotion: false, defaultFormat: 'webm', defaultExeName: 'h3-ncnn-vulkan.exe', keepLog: true
  };

  function makeRuntime() {
    const hasRt = scen !== 'noRuntime';
    const hasModel = scen !== 'noModel';
    return {
      exePath: '', resolvedExe: hasRt ? 'D:\\h3-ncnn-vulkan\\h3-ncnn-vulkan.exe' : 'D:\\h3-ncnn-vulkan\\runtime\\h3-ncnn-vulkan.exe',
      exeExists: hasRt, exeDir: 'D:\\h3-ncnn-vulkan', isAuto: true, runtimeInstalled: hasRt,
      models: {
        dir: 'D:\\h3-ncnn-vulkan\\models\\h3', exists: hasModel, complete: hasModel,
        subdirs: [
          { name: 'processor', label: '提示词预处理', hint: '分词器与词表：把输入提示词整理成文本 token，所有工作流都要用', present: hasModel },
          { name: 'text_encoder', label: '文本编码器', hint: 'Qwen3-VL 文本编码器：把提示词编码成文本特征，T2VA / FL2VA / Ref2VA 共用（约 45 GB）', present: hasModel },
          { name: 'vae', label: '视频 VAE', hint: '把视频潜变量解码成画面帧；FL2VA / Ref2VA 还用它编码首帧、尾帧与参考图', present: hasModel },
          { name: 'audio_vae', label: '音频 VAE', hint: '立体声音频编解码器：解码与画面同步的音轨；Ref2VA 用它编码参考音频', present: hasModel },
          { name: 'transformer', label: 'DiT 扩散主干', hint: '生成核心：fl2va 供 T2VA / FL2VA，ref2va 供 Ref2VA，含核心权重与调制库（体积最大）', present: hasModel }
        ],
        capT2va: hasModel, capFl2va: hasModel, capRef2va: hasModel, capRefVideo: hasModel, capRefAudio: hasModel,
        sizeGib: hasModel ? 206.4 : 0, fileCount: hasModel ? 148 : 0
      }
    };
  }

  const mRamGb = Number(q.get('ram')) || 64;
  const mVramGb = Number(q.get('vram')) || 24;
  const mDisk = q.get('disk') != null && q.get('disk') !== '' ? Number(q.get('disk')) : 412.6;
  const system = {
    ramTotalMib: mRamGb * 1024, ramFreeMib: Math.round(mRamGb * 1024 * 0.33),
    gpus: [{ index: 0, name: q.get('gpu') || 'NVIDIA GeForce RTX 4090', vramTotalMib: mVramGb * 1024, vramFreeMib: Math.round(mVramGb * 1024 * 0.82), source: 'nvidia-smi' }],
    modelDiskFreeGib: mDisk, outputDiskFreeGib: mDisk, nvidiaSmi: true
  };

  const P = function (o) {
    return Object.assign({
      mode: 't2va', prompt: '一位穿灰色风衣的年轻女性站在雨后的老城巷口，霓虹招牌倒映在湿漉漉的青石板上。', width: 832, height: 480, frames: 124,
      steps: 50, seed: 42, gpu: -1, roughMode: 0, kvCacheMib: 6144, ramBudget: 0, vramBudget: 0, refImageShortEdge: 512, refVideoShortEdge: 768,
      keyframes: [], segments: [], refImages: [], refVideos: [], refAudios: [], loras: [], outputFormat: 'webm', outputName: '', bakeModulations: ''
    }, o || {});
  };

  const history = [
    { id: '20261218-101522-120', createdAt: '2026-12-18 10:15:22', mode: 't2va', title: '雨后老城巷口的霓虹', prompt: '一位穿灰色风衣的年轻女性站在雨后的老城巷口，霓虹招牌倒映在湿漉漉的青石板上。她缓缓抬头看向镜头，远处传来模糊的爵士小号与细碎雨声。', outputPath: '', outputName: 'h3-t2va-20261218-101522.webm', status: 'done', exitCode: 0, elapsedSecs: 412.6, width: 832, height: 480, frames: 124, steps: 50, seed: 42, fileSize: 18432000, logPath: 'logs\\run-20261218-101522.log', cmdline: 'h3-ncnn-vulkan.exe -t t2va -p "…" -s 832,480 -f 124 -l 50 -r 42 -o "outputs\\h3-t2va-20261218-101522.webm"', params: P(), error: '' },
    { id: '20261218-093355-045', createdAt: '2026-12-18 09:33:55', mode: 'fl2va', title: '窗边回首 · 首尾帧', prompt: '镜头从左向右缓慢推进，人物自然地转头望向窗外，光影随之流动，环境声平稳延续。', outputPath: '', outputName: 'h3-fl2va-20261218-093355.webm', status: 'done', exitCode: 0, elapsedSecs: 268.4, width: 1280, height: 736, frames: 90, steps: 29, seed: 2026, fileSize: 42600000, logPath: 'logs\\run-20261218-093355.log', cmdline: 'h3-ncnn-vulkan.exe -t fl2va -i key1.png -i key2.png -p "…" -s 1280,736 -f 90 -l 29 -r 2026 --lora minimax_h3_flf2v_lora_v1.safetensors -o "outputs\\h3-fl2va-20261218-093355.webm"', params: P({ mode: 'fl2va', width: 1280, height: 736, frames: 90, steps: 29, seed: 2026, loras: [{ path: 'D:\\h3-ncnn-vulkan\\loras\\minimax_h3_flf2v_lora_v1.safetensors', scale: 1 }] }), error: '' },
    { id: '20261217-221014-887', createdAt: '2026-12-17 22:10:14', mode: 'ref2va', title: '多模态参考实验', prompt: '参考 <Picture 1> 中的人物与配色，在 <Video 1> 的运镜节奏下出现于新的街景中，背景音乐延续 <Audio 1> 的旋律。', outputPath: '', outputName: 'h3-ref2va-20261217-221014.webm', status: 'failed', exitCode: 1, elapsedSecs: 95.2, width: 1280, height: 736, frames: 124, steps: 50, seed: 42, fileSize: 0, logPath: 'logs\\run-20261217-221014.log', cmdline: 'h3-ncnn-vulkan.exe -t ref2va -p "…" -i ref1.png --reference-video cam.webm --reference-audio score.wav -s 1280,736 -f 124 -l 50 -o "outputs\\h3-ref2va-20261217-221014.webm"', params: P({ mode: 'ref2va', width: 1280, height: 736 }), error: 'vulkan allocation failed: out of device memory while planning attention workspace (need 6784 MiB vram budget, try --reference-short-edge 512)' },
    { id: '20261217-190203-004', createdAt: '2026-12-17 19:02:03', mode: 't2va', title: '被取消的尝试', prompt: '一只红色陶瓷茶壶在窗台上冒热气，晨光斜照，茶水沸腾的细微声响。', outputPath: '', outputName: 'h3-t2va-20261217-190203.webm', status: 'canceled', exitCode: 1, elapsedSecs: 31.0, width: 832, height: 480, frames: 56, steps: 50, seed: 42, fileSize: 0, logPath: 'logs\\run-20261217-190203.log', cmdline: 'h3-ncnn-vulkan.exe -t t2va -p "…" -s 832,480 -f 56 -l 50 -r 42 -o "outputs\\h3-t2va-20261217-190203.webm"', params: P({ frames: 56 }), error: '' }
  ];

  const logLines = [
    'model = D:/h3-ncnn-vulkan/models/h3',
    'gpu-id = 0 (NVIDIA GeForce RTX 4090)',
    'workflow = t2va',
    'prompt = 一位穿灰色风衣的年轻女性站在雨后的老城巷口，霓虹招牌倒映在湿漉漉的青石板上。她缓缓抬头看向镜头，轻轻吐出一口气。雨滴从屋檐滴落，远处传来模糊的爵士小号与细碎雨声。',
    'steps = 50 (49 dit forwards), seed = 42',
    'canvas 832x480, 124 frames at 24 fps',
    'packed rows 1284 text + 0 video + 0 audio',
    'DiT 1/49 14.32 s',
    'DiT 2/49 13.88 s',
    'DiT 3/49 14.01 s',
    'DiT 4/49 13.95 s'
  ];

  let runState = scen === 'running'
    ? { status: 'running', jobId: 'mock-job-running', mode: 't2va', title: '雨后老城巷口的霓虹', prompt: history[0].prompt, startedAt: now - 95000, finishedAt: 0, exitCode: 0, logPath: 'logs\\run-mock.log', outputPath: '', cmdline: history[0].cmdline, stage: 'DiT 采样 19 / 49', progress: 0.46, stepsDone: 19, stepsTotal: 49, error: '', logAppend: '', logOffset: 0, logLen: 0 }
    : { status: 'idle', jobId: '', mode: 't2va', title: '', prompt: '', startedAt: 0, finishedAt: 0, exitCode: 0, logPath: '', outputPath: '', cmdline: '', stage: '', progress: 0, stepsDone: 0, stepsTotal: 0, error: '', logAppend: '', logOffset: 0, logLen: 0 };

  let logSent = false;
  let dlState = { active: false, phase: '', downloaded: 0, total: 0, message: '', error: '', done: false };
  const GIB = 1024 * 1024 * 1024;
  let mdl = null; // simulated model download
  const MDL_FILES = ['h3/text_encoder/text_encoder.ncnn.bin', 'h3/vae/decoder.ncnn.bin', 'h3/transformer/fl2va/transformer-core.ncnn.bin', 'h3/transformer/fl2va/fixed-build/modulations.ncnn.bin', 'h3/audio_vae/decoder.ncnn.bin', 'h3/processor/vocab.txt'];
  function mdlProgress() {
    if (!mdl) return { active: false, phase: '', message: '', error: '', done: false, canceled: false, file: '', fileIndex: 0, fileCount: 0, downloaded: 0, total: 0, speedBps: 0, dest: '', source: '', tier: '', kind: '' };
    if (mdl.active) {
      const el = (Date.now() - mdl.start) / 1000;
      const speed = 185 * 1024 * 1024;
      mdl.downloaded = Math.min(mdl.total, Math.round(mdl.base + el * speed));
      mdl.speedBps = speed;
      const frac = mdl.total > 0 ? mdl.downloaded / mdl.total : 0;
      mdl.fileIndex = Math.max(1, Math.min(mdl.fileCount, Math.ceil(frac * mdl.fileCount)));
      mdl.file = mdl.files[Math.min(mdl.fileIndex - 1, mdl.files.length - 1)];
      mdl.message = (mdl.downloaded / GIB).toFixed(2) + ' / ' + (mdl.total / GIB).toFixed(2) + ' GB · ' + (speed / 1048576).toFixed(1) + ' MB/s';
      if (mdl.downloaded >= mdl.total) { mdl.active = false; mdl.done = true; mdl.phase = 'done'; mdl.message = '下载完成：' + mdl.fileCount + ' 个文件，共 ' + (mdl.total / GIB).toFixed(1) + ' GB → ' + mdl.dest; }
    }
    return clone(mdl);
  }
  function mdlStart(req) {
    const sizeGb = { t2va: 128, t2va_fl2va: 131, t2va_fl2va_ref2va: 201, full: 206 }[req.tier] || 128;
    const total = Math.round(sizeGb * GIB);
    mdl = {
      active: true, phase: 'downloading', message: '开始下载…', error: '', done: false, canceled: false, file: '', fileIndex: 1,
      fileCount: 6, downloaded: Math.round(total * 0.34), base: Math.round(total * 0.34), total: total, speedBps: 0,
      dest: 'D:\\h3-ncnn-vulkan\\models',
      source: req.source || 'modelscope', tier: req.tier || 't2va', kind: 'ncnn', start: Date.now(), files: MDL_FILES
    };
  }

  function fakeCmd(p) {
    const parts = ['h3-ncnn-vulkan.exe', '-t', p.mode];
    const prompt = (p.prompt || '').replace(/\s+/g, ' ').trim();
    if (prompt) parts.push('-p', '"' + (prompt.length > 60 ? prompt.slice(0, 60) + '…' : prompt) + '"');
    if (p.mode === 'fl2va') p.keyframes.forEach(function (k) { parts.push('-i', '"' + k + '"'); });
    if (p.mode === 'ref2va') p.refImages.forEach(function (k) { parts.push('-i', '"' + k + '"'); });
    parts.push('-s', p.width + ',' + p.height, '-f', String(p.frames), '-l', String(p.steps), '-r', String(p.seed));
    if (p.gpu >= 0) parts.push('-g', String(p.gpu));
    if (p.roughMode > 0) parts.push('--rough-mode', String(p.roughMode));
    if (p.kvCacheMib !== 6144) parts.push('--kv-cache-mib', String(p.kvCacheMib));
    if (p.ramBudget > 0) parts.push('--ram-budget', String(p.ramBudget));
    if (p.vramBudget > 0) parts.push('--vram-budget', String(p.vramBudget));
    if (p.mode === 'ref2va') { parts.push('--reference-short-edge', String(p.refImageShortEdge), '--reference-video-short-edge', String(p.refVideoShortEdge)); }
    (p.loras || []).forEach(function (l) { parts.push('--lora', '"' + l.path + '"', '--lora-scale', String(l.scale)); });
    parts.push('-o', '"outputs\\h3-' + p.mode + '-mock.' + (p.outputFormat || 'webm') + '"');
    return parts.join(' ');
  }

  function buildBootstrap() {
    return {
      settings: clone(settings),
      runtime: clone(makeRuntime()),
      system: clone(system),
      history: clone(history),
      run: clone(runState),
      version: '1.0.0'
    };
  }

  async function invoke(cmd, args) {
    args = args || {};
    await new Promise(function (r) { setTimeout(r, 10); });
    switch (cmd) {
      case 'get_bootstrap': return buildBootstrap();
      case 'get_runtime': return clone(makeRuntime());
      case 'get_system_info': return clone(system);
      case 'list_history': return clone(history);
      case 'preview_command': return fakeCmd(args.params || {});
      case 'get_run_state': {
        const v = clone(runState);
        if (v.status === 'running') {
          v.startedAt = now - 95000;
          v.progress = 0.46;
          v.stage = 'DiT 采样 19 / 49';
          v.stepsDone = 19; v.stepsTotal = 49;
          if (!logSent) { logSent = true; v.logAppend = logLines.join('\n') + '\n'; v.logOffset = v.logAppend.length; v.logLen = v.logOffset; }
          else { v.logAppend = ''; }
        } else {
          v.logAppend = ''; v.logOffset = 0; v.logLen = 0;
        }
        return v;
      }
      case 'start_generation':
        return { status: 'running', jobId: 'mock-job', mode: args.params.mode, title: (args.params.prompt || '').slice(0, 20), prompt: args.params.prompt, startedAt: Date.now(), finishedAt: 0, exitCode: 0, logPath: '', outputPath: '', cmdline: fakeCmd(args.params), stage: '加载模型与权重', progress: 0.03, stepsDone: 0, stepsTotal: (args.params.steps || 50) - 1, error: '', logAppend: '', logOffset: 0, logLen: 0 };
      case 'cancel_run': return null;
      case 'estimate_memory': return {
        ok: true, exitCode: 0, elapsedMs: 1240,
        output: 'canvas 832x480, 124 frames, 50 scheduler points\nphase                        ram_mib  vram_mib\nload text encoder + codec        980      1420\nload transformer (streamed)     1408      3584\nload vae + audio vae             620       860\ntotal                           1408      3584',
        cmdline: fakeCmd(args.params || {}) + ' --estimate-memory', error: ''
      };
      case 'pick_file': return null;
      case 'pick_files': return [];
      case 'pick_folder': return null;
      case 'allow_paths': return args.paths || [];
      case 'remove_history': case 'clear_history': return clone(history.slice(1));
      case 'update_settings': settings = Object.assign({}, settings, args.settings || {}); return buildBootstrap();
      case 'reveal_path': case 'open_output_dir': case 'open_url': case 'shutdown_child': return null;
      case 'get_download_state': return clone(dlState);
      case 'start_runtime_download':
        dlState = { active: false, phase: '', downloaded: 0, total: 0, message: '', error: '', done: false };
        return null;
      case 'start_model_download': mdlStart(args.req || {}); return null;
      case 'get_model_download_state': return mdlProgress();
      case 'cancel_model_download':
        if (mdl && mdl.active) { mdl.active = false; mdl.canceled = true; mdl.phase = 'canceled'; mdl.speedBps = 0; mdl.message = '已取消下载。已下载的文件与 .part 片段都已保留，再次点击下载会自动续传。'; }
        return null;
      default: return null;
    }
  }

  window.__TAURI__ = {
    core: { invoke: invoke, convertFileSrc: function (p) { return p; } },
    window: { getCurrentWindow: function () { return { minimize: function () { return Promise.resolve(); }, toggleMaximize: function () { return Promise.resolve(); }, close: function () { return Promise.resolve(); } }; } },
    webview: { getCurrentWebview: function () { return { onDragDropEvent: function () { return Promise.resolve(); } }; } }
  };
})();
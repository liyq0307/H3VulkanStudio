//! Job runner: spawns h3-ncnn-vulkan, tails its log, tracks progress and records history.

use crate::cli;
use crate::history;
use crate::settings::{self, AppPaths};
use crate::types::*;
use crate::winutil;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Instant;

pub struct RunSlot {
    pub view: RunView,
    pub process: isize,
    pub job: isize,
    pub canceled: bool,
}

impl Default for RunSlot {
    fn default() -> Self {
        Self {
            view: idle_view(),
            process: 0,
            job: 0,
            canceled: false,
        }
    }
}

pub fn idle_view() -> RunView {
    RunView {
        status: "idle".into(),
        stage: "待命".into(),
        ..Default::default()
    }
}

pub struct DataState {
    pub settings: Settings,
    pub paths: AppPaths,
    pub history: Vec<HistoryItem>,
    pub run: RunSlot,
    pub download: DownloadState,
    pub model_dl: ModelDownloadState,
    pub sys_cache: Option<(Instant, SystemInfo)>,
}

pub struct AppState {
    pub data: Mutex<DataState>,
    pub model_cancel: std::sync::atomic::AtomicBool,
}

fn sanitize_filename(name: &str) -> String {
    let mut out: String = name
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();
    out = out.trim().trim_end_matches('.').to_string();
    if out.is_empty() {
        return "output".into();
    }
    if out.chars().count() > 80 {
        out = out.chars().take(80).collect();
    }
    out
}

fn stem_from_name(name: &str) -> String {
    let mut s = sanitize_filename(name);
    let low = s.to_lowercase();
    for ext in [".webm", ".mkv"] {
        if low.ends_with(ext) {
            s.truncate(s.len() - ext.len());
            break;
        }
    }
    let s = s.trim().trim_end_matches('.').to_string();
    if s.is_empty() { "output".into() } else { s }
}

fn unique_output(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let mut p = dir.join(format!("{stem}.{ext}"));
    let mut i = 2;
    while p.exists() && i < 1000 {
        p = dir.join(format!("{stem}-{i}.{ext}"));
        i += 1;
    }
    p
}

pub fn short_title(prompt: &str) -> String {
    let t = cli::normalize_prompt(prompt);
    let mut s: String = t.chars().take(42).collect();
    if t.chars().count() > 42 {
        s.push('…');
    }
    if s.is_empty() {
        "（未命名）".into()
    } else {
        s
    }
}

struct Prepared {
    exe_ascii: String,
    cwd_ascii: String,
    cmdline_utf8: String,
    display_cmdline: String,
    out_path: PathBuf,
    log_path: PathBuf,
    model_dir_display: String,
}

fn prepare(
    state: &Arc<AppState>,
    params: &GenerationParams,
    estimate: bool,
    job_stamp: &str,
) -> Result<Prepared, String> {
    let (settings, paths) = {
        let data = state.data.lock().unwrap();
        (data.settings.clone(), data.paths.clone())
    };

    let runtime = settings::runtime_status(&paths, &settings);
    if !runtime.exe_exists {
        return Err(format!(
            "找不到 h3-ncnn-vulkan.exe：{}。请到「模型与运行时」指定路径或一键下载运行时。",
            runtime.resolved_exe
        ));
    }
    let exe_path = PathBuf::from(&runtime.resolved_exe);
    let exe_ascii = settings::ascii_path(&exe_path)
        .map_err(|e| format!("h3-ncnn-vulkan.exe 路径不可用：{e}"))?;
    let cwd_ascii = exe_path
        .parent()
        .ok_or_else(|| "无法确定 h3 所在目录".to_string())
        .and_then(|p| settings::ascii_path(p))?;

    if !runtime.models.exists {
        return Err(format!("模型目录不存在：{}", runtime.models.dir));
    }
    if !runtime.models.complete {
        let missing: Vec<String> = runtime
            .models
            .subdirs
            .iter()
            .filter(|s| !s.present)
            .map(|s| s.name.clone())
            .collect();
        return Err(format!(
            "模型目录不完整（缺少：{}）：{}。请先下载模型文件（约 128 GB 起）。",
            missing.join("、"),
            runtime.models.dir
        ));
    }
    let model_display = runtime.models.dir.clone();
    let model_ascii = settings::ascii_path(Path::new(&model_display))?;

    // Output path
    let out_path = if estimate {
        let dir = paths.downloads_dir.clone();
        let _ = fs::create_dir_all(&dir);
        dir.join("estimate.webm")
    } else {
        fs::create_dir_all(&paths.output_dir).map_err(|e| {
            format!(
                "无法创建输出目录 {}：{e}",
                paths.output_dir.to_string_lossy()
            )
        })?;
        let ext = if params.output_format.eq_ignore_ascii_case("mkv") {
            "mkv"
        } else {
            "webm"
        };
        let stem = if params.output_name.trim().is_empty() {
            format!("h3-{}-{}", params.mode, job_stamp)
        } else {
            stem_from_name(params.output_name.trim())
        };
        let p = unique_output(&paths.output_dir, &stem, ext);
        // Create an empty placeholder so 8.3 short paths can be resolved for Chinese parents.
        let _ = File::create(&p);
        p
    };
    let out_ascii = settings::ascii_path(&out_path)?;

    let args = cli::build_args(params, &model_ascii, &out_ascii, estimate, true)?;
    let cmdline_utf8 = format!(
        "{} {}",
        cli::quote_arg(&exe_ascii),
        args.iter()
            .map(|a| cli::quote_arg(a))
            .collect::<Vec<_>>()
            .join(" ")
    );
    let display_cmdline = cli::build_cmdline(&runtime.resolved_exe, &args);

    let _ = fs::create_dir_all(&paths.logs_dir);
    let log_name = if estimate {
        format!("estimate-{job_stamp}.log")
    } else {
        format!("run-{job_stamp}.log")
    };
    let log_path = paths.logs_dir.join(log_name);

    // 权重分页临时目录：设置里留空时默认用便携根目录的 tmp\（引擎分页权重会写入数十 GiB 临时文件）
    let tmp_raw = settings.tmp_dir.trim().to_string();
    let tmp_dir = if tmp_raw.is_empty() {
        paths.tmp_dir.clone()
    } else {
        PathBuf::from(&tmp_raw)
    };
    let _ = fs::create_dir_all(&tmp_dir);
    match settings::ascii_path(&tmp_dir) {
        Ok(tmp_ascii) => {
            std::env::set_var("H3_WEIGHT_TMPDIR", &tmp_ascii);
            std::env::set_var("TEMP", &tmp_ascii);
            std::env::set_var("TMP", &tmp_ascii);
        }
        Err(_) => {
            // 无法转成 ASCII 路径时退回引擎默认行为，不阻断运行
            std::env::remove_var("H3_WEIGHT_TMPDIR");
        }
    }

    Ok(Prepared {
        exe_ascii,
        cwd_ascii,
        cmdline_utf8,
        display_cmdline,
        out_path,
        log_path,
        model_dir_display: model_display,
    })
}

/// Build a preview command line without touching the filesystem state.
pub fn preview_command(state: &Arc<AppState>, params: &GenerationParams) -> Result<String, String> {
    let data = state.data.lock().unwrap();
    let settings = data.settings.clone();
    let paths = data.paths.clone();
    drop(data);
    let runtime = settings::runtime_status(&paths, &settings);
    let exe = if runtime.exe_exists {
        runtime.resolved_exe.clone()
    } else {
        "h3-ncnn-vulkan.exe".to_string()
    };
    let model = runtime.models.dir.clone();
    let ext = if params.output_format.eq_ignore_ascii_case("mkv") {
        "mkv"
    } else {
        "webm"
    };
    let stem = if params.output_name.trim().is_empty() {
        format!("h3-{}-<时间戳>", params.mode)
    } else {
        stem_from_name(params.output_name.trim())
    };
    let out = paths.output_dir.join(format!("{stem}.{ext}"));
    let out_s = out.to_string_lossy().to_string();
    // For preview, skip the existence check on output (it's not created yet) by
    // temporarily using the builder with existence checks disabled for output only.
    let args = build_preview_args(params, &model, &out_s)?;
    Ok(cli::build_cmdline(&exe, &args))
}

fn build_preview_args(
    p: &GenerationParams,
    model_dir: &str,
    output_path: &str,
) -> Result<Vec<String>, String> {
    // build_args checks input media existence, which is desirable; output path isn't checked.
    cli::build_args(p, model_dir, output_path, false, false)
}

/// Start a generation job. Returns the initial run view.
pub fn start_run(state: &Arc<AppState>, params: GenerationParams) -> Result<RunView, String> {
    {
        let data = state.data.lock().unwrap();
        if data.run.view.status == "running" {
            return Err("已有任务正在运行，请等待完成或先取消".into());
        }
    }
    let now = chrono::Local::now();
    let stamp = now.format("%Y%m%d-%H%M%S").to_string();
    let job_id = format!("{}-{:03}", now.format("%Y%m%d%H%M%S"), now.timestamp_subsec_millis());

    let prepared = prepare(state, &params, false, &stamp)?;
    if let Some(parent) = prepared.log_path.parent() {
        let _ = fs::create_dir_all(parent);
    }

    let (process, job) = match winutil::spawn_process(
        &prepared.exe_ascii,
        &prepared.cmdline_utf8,
        &prepared.cwd_ascii,
        &prepared.log_path,
    ) {
        Ok(x) => x,
        Err(e) => {
            let _ = fs::remove_file(&prepared.out_path);
            return Err(e);
        }
    };

    let view = RunView {
        status: "running".into(),
        job_id: job_id.clone(),
        mode: params.mode.clone(),
        title: short_title(&params.prompt),
        prompt: params.prompt.clone(),
        started_at: now.timestamp_millis(),
        finished_at: 0,
        exit_code: 0,
        log_path: prepared.log_path.to_string_lossy().to_string(),
        output_path: prepared.out_path.to_string_lossy().to_string(),
        cmdline: prepared.display_cmdline.clone(),
        stage: "加载模型与权重".into(),
        progress: 0.02,
        steps_done: 0,
        steps_total: (params.steps - 1).max(1),
        error: String::new(),
        log_append: String::new(),
        log_offset: 0,
        log_len: 0,
    };

    {
        let mut data = state.data.lock().unwrap();
        data.run = RunSlot {
            view: view.clone(),
            process,
            job,
            canceled: false,
        };
    }

    let st = state.clone();
    let out_path = prepared.out_path.clone();
    let log_path = prepared.log_path.clone();
    std::thread::spawn(move || {
        run_waiter(st, process, job, params, out_path, log_path);
    });

    let _ = prepared.model_dir_display;
    Ok(view)
}

fn read_log_tail(path: &Path, max_bytes: u64) -> String {
    let Ok(meta) = fs::metadata(path) else {
        return String::new();
    };
    let len = meta.len();
    let start = len.saturating_sub(max_bytes);
    let Ok(mut f) = File::open(path) else {
        return String::new();
    };
    let _ = f.seek(SeekFrom::Start(start));
    let mut buf = Vec::new();
    let _ = f.read_to_end(&mut buf);
    String::from_utf8_lossy(&buf).to_string()
}

fn extract_error(tail: &str) -> String {
    let mut last = String::new();
    for line in tail.lines() {
        let l = line.trim();
        if l.is_empty() {
            continue;
        }
        last = l.to_string();
        let low = l.to_lowercase();
        if low.contains("error")
            || low.contains("failed")
            || low.contains("cannot")
            || low.contains("invalid")
            || low.contains("unable")
            || low.contains("not enough")
            || low.contains("unsupported")
        {
            return l.chars().take(400).collect();
        }
    }
    last.chars().take(400).collect()
}

fn run_waiter(
    state: Arc<AppState>,
    process: isize,
    job: isize,
    params: GenerationParams,
    out_path: PathBuf,
    log_path: PathBuf,
) {
    // 任务运行期间阻止系统自动睡眠/休眠：分页模式一次生成可能十余小时，系统睡眠后
    // Vulkan 设备上下文会丢失，唤醒后必然 vkQueueSubmit/vkWaitForFences failed -4。
    // （注意：合盖等用户主动睡眠仍由系统电源设置决定，不受此影响。）
    winutil::prevent_sleep(true);
    // 等进程结束的同时每 2 秒裁剪一次工作集：磁盘分页会 mmap 数十 GiB 权重临时文件，
    // 不裁剪的话脏页会一路涨满物理内存（「内存爆掉」）。
    while !winutil::wait_process_timeout(process, 2000) {
        winutil::trim_working_set(process);
    }
    let code = winutil::last_exit_code(process);
    let finished = chrono::Local::now().timestamp_millis();
    winutil::prevent_sleep(false);
    let mut data = state.data.lock().unwrap();
    let run = &mut data.run;
    if run.process == process && run.process != 0 {
        winutil::close(run.process);
        run.process = 0;
    }
    if run.job == job && run.job != 0 {
        winutil::close(run.job);
        run.job = 0;
    }
    let canceled = run.canceled;
    let status = if canceled {
        "canceled"
    } else if code == 0 {
        "done"
    } else {
        "failed"
    };
    run.view.status = status.into();
    run.view.exit_code = code;
    run.view.finished_at = finished;
    run.view.stage = match status {
        "done" => "生成完成".into(),
        "canceled" => "已取消".into(),
        _ => "生成失败".into(),
    };
    if status == "done" {
        run.view.progress = 1.0;
    } else if status == "failed" {
        let tail = read_log_tail(&log_path, 6000);
        run.view.error = extract_error(&tail);
        if run.view.error.is_empty() {
            run.view.error = format!("h3-ncnn-vulkan 退出码 {code}");
        }
    }

    let elapsed = ((finished - run.view.started_at) as f64 / 1000.0).max(0.0);
    let file_size = fs::metadata(&out_path).map(|m| m.len()).unwrap_or(0);
    let output_name = out_path
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let item = HistoryItem {
        id: run.view.job_id.clone(),
        created_at: chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string(),
        mode: params.mode.clone(),
        title: run.view.title.clone(),
        prompt: run.view.prompt.clone(),
        output_path: out_path.to_string_lossy().to_string(),
        output_name,
        status: status.into(),
        exit_code: code,
        elapsed_secs: (elapsed * 10.0).round() / 10.0,
        width: params.width,
        height: params.height,
        frames: params.frames,
        steps: params.steps,
        seed: params.seed,
        file_size: if status == "done" { file_size } else { 0 },
        log_path: log_path.to_string_lossy().to_string(),
        cmdline: run.view.cmdline.clone(),
        params: Some(params),
        error: run.view.error.clone(),
    };
    data.history.insert(0, item);
    if data.history.len() > 300 {
        data.history.truncate(300);
    }
    let _ = history::save(&data.paths.history_file, &data.history);
}

fn analyze_log(text: &str) -> (String, f64, i32) {
    let mut stage = "加载模型与权重".to_string();
    let mut progress: f64 = 0.03;
    let mut done = 0i32;
    for line in text.lines() {
        let l = line.trim();
        if l.starts_with("canvas ") {
            stage = "编码提示词与条件".into();
            progress = progress.max(0.12);
        } else if l.starts_with("packed rows") {
            stage = "DiT 采样".into();
            progress = progress.max(0.2);
        } else if let Some(rest) = l.strip_prefix("DiT ") {
            if rest.starts_with("total") {
                stage = "VAE 解码与封装".into();
                progress = progress.max(0.93);
            } else {
                let mut it = rest.split_whitespace();
                if let Some(tok) = it.next() {
                    if let Some((a, b)) = tok.split_once('/') {
                        if let (Ok(i), Ok(n)) = (a.parse::<i32>(), b.parse::<i32>()) {
                            if n > 0 {
                                done = i;
                                stage = format!("DiT 采样  {i} / {n}");
                                progress = progress.max(0.2 + 0.72 * (i as f64 / n as f64).min(1.0));
                            }
                        }
                    }
                }
            }
        }
    }
    (stage, progress, done)
}

/// Poll the current run state and return the appended log text since `offset`.
pub fn get_run_view(state: &Arc<AppState>, offset: u64) -> RunView {
    let mut view = { state.data.lock().unwrap().run.view.clone() };
    if view.log_path.is_empty() {
        view.log_offset = offset;
        return view;
    }
    let len = fs::metadata(&view.log_path).map(|m| m.len()).unwrap_or(0);
    let mut append = String::new();
    let mut advance: u64 = 0;
    if offset < len {
        if let Ok(mut f) = File::open(&view.log_path) {
            if f.seek(SeekFrom::Start(offset)).is_ok() {
                let mut buf = Vec::new();
                let _ = f.take(1_048_576).read_to_end(&mut buf);
                let end = match std::str::from_utf8(&buf) {
                    Ok(_) => buf.len(),
                    Err(e) => {
                        if e.error_len().is_none() {
                            e.valid_up_to()
                        } else {
                            buf.len()
                        }
                    }
                };
                append = String::from_utf8_lossy(&buf[..end]).to_string();
                advance = end as u64;
            }
        }
    }
    view.log_append = append;
    view.log_offset = (offset + advance).min(len);
    view.log_len = len;
    if view.status == "running" {
        let tail = read_log_tail(Path::new(&view.log_path), 131_072);
        let (stage, progress, done) = analyze_log(&tail);
        view.stage = stage;
        view.progress = view.progress.max(progress);
        view.steps_done = done;
    }
    view
}

pub fn cancel_run(state: &Arc<AppState>) -> Result<(), String> {
    let mut data = state.data.lock().unwrap();
    if data.run.view.status != "running" {
        return Ok(());
    }
    data.run.canceled = true;
    winutil::terminate(data.run.process, data.run.job);
    Ok(())
}

pub fn shutdown_now(state: &Arc<AppState>) {
    let data = state.data.lock().unwrap();
    if data.run.view.status == "running" {
        winutil::terminate(data.run.process, data.run.job);
    }
}

/// Run `h3-ncnn-vulkan --estimate-memory` synchronously.
pub fn estimate_memory(state: &Arc<AppState>, params: GenerationParams) -> EstimateResult {
    let started = Instant::now();
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S").to_string();
    let prepared = match prepare(state, &params, true, &stamp) {
        Ok(p) => p,
        Err(e) => {
            return EstimateResult {
                ok: false,
                error: e,
                cmdline: String::new(),
                ..Default::default()
            }
        }
    };
    let (process, job) = match winutil::spawn_process(
        &prepared.exe_ascii,
        &prepared.cmdline_utf8,
        &prepared.cwd_ascii,
        &prepared.log_path,
    ) {
        Ok(x) => x,
        Err(e) => {
            return EstimateResult {
                ok: false,
                error: e,
                cmdline: prepared.display_cmdline,
                ..Default::default()
            }
        }
    };
    let finished = winutil::wait_process_timeout(process, 180_000);
    let mut timed_out = false;
    if !finished {
        timed_out = true;
        winutil::terminate(process, job);
        winutil::wait_process_timeout(process, 3000);
    }
    let code = if finished {
        winutil::last_exit_code(process)
    } else {
        -1
    };
    winutil::close(process);
    if job != 0 {
        winutil::close(job);
    }
    let output = read_log_tail(&prepared.log_path, 256_000);
    EstimateResult {
        ok: finished && code == 0,
        exit_code: code,
        output: if timed_out {
            format!("{output}\n[估算超时（180 秒），已终止]")
        } else {
            output
        },
        cmdline: prepared.display_cmdline,
        elapsed_ms: started.elapsed().as_millis() as u64,
        error: String::new(),
    }
}

pub fn save_history_file(path: &Path, items: &[HistoryItem]) {
    let _ = history::save(path, items);
}

pub fn write_text_file(path: &Path, text: &str) -> std::io::Result<()> {
    let mut f = File::create(path)?;
    f.write_all(text.as_bytes())
}
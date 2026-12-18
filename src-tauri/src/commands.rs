use crate::gpu;
use crate::history;
use crate::installer;
use crate::runner::{self, AppState};
use crate::settings::{self, AppPaths};
use crate::types::*;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

fn system_info_cached(state: &Arc<AppState>, force: bool) -> SystemInfo {
    {
        let data = state.data.lock().unwrap();
        if !force {
            if let Some((at, info)) = &data.sys_cache {
                if at.elapsed() < Duration::from_secs(4) {
                    return info.clone();
                }
            }
        }
    }
    let (model_dir, output_dir) = {
        let data = state.data.lock().unwrap();
        let rt = settings::runtime_status(&data.paths, &data.settings);
        (PathBuf::from(rt.models.dir), data.paths.output_dir.clone())
    };
    let info = gpu::system_info(&model_dir, &output_dir);
    let mut data = state.data.lock().unwrap();
    data.sys_cache = Some((Instant::now(), info.clone()));
    info
}

fn build_bootstrap(app: &tauri::AppHandle, state: &Arc<AppState>) -> Bootstrap {
    let (settings, runtime, hist, run) = {
        let data = state.data.lock().unwrap();
        let rt = settings::runtime_status(&data.paths, &data.settings);
        (
            data.settings.clone(),
            rt,
            data.history.clone(),
            data.run.view.clone(),
        )
    };
    let system = system_info_cached(state, false);
    Bootstrap {
        settings,
        runtime,
        system,
        history: hist,
        run,
        version: app.package_info().version.to_string(),
    }
}

#[tauri::command]
pub fn get_bootstrap(app: tauri::AppHandle, state: tauri::State<'_, Arc<AppState>>) -> Bootstrap {
    build_bootstrap(&app, state.inner())
}

#[tauri::command]
pub fn get_runtime(state: tauri::State<'_, Arc<AppState>>) -> RuntimeStatus {
    let data = state.data.lock().unwrap();
    settings::runtime_status(&data.paths, &data.settings)
}

#[tauri::command]
pub fn get_system_info(state: tauri::State<'_, Arc<AppState>>, force: Option<bool>) -> SystemInfo {
    system_info_cached(state.inner(), force.unwrap_or(false))
}

#[tauri::command]
pub fn update_settings(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
    settings: Settings,
) -> Result<Bootstrap, String> {
    let mut next = settings;
    if !next.exe_path.trim().is_empty() {
        let p = settings::normalize_exe_input(&next.exe_path, &next.default_exe_name);
        next.exe_path = p.to_string_lossy().to_string();
    }
    if !next.model_dir.trim().is_empty() {
        next.model_dir = next.model_dir.trim().trim_matches('"').to_string();
    }
    if !next.output_dir.trim().is_empty() {
        next.output_dir = next.output_dir.trim().trim_matches('"').to_string();
    }
    if !next.tmp_dir.trim().is_empty() {
        next.tmp_dir = next.tmp_dir.trim().trim_matches('"').to_string();
    }
    {
        let st = state.inner().clone();
        let mut data = st.data.lock().unwrap();
        data.settings = next.clone();
        settings::save_settings(&data.paths.settings_file, &next)?;
        let paths = AppPaths::new(data.paths.config_dir.clone(), data.paths.app_data_dir.clone(), &next);
        paths.ensure_dirs();
        data.paths = paths.clone();
        data.sys_cache = None;
        let _ = app.asset_protocol_scope().allow_directory(&paths.output_dir, true);
    }
    Ok(build_bootstrap(&app, state.inner()))
}

#[tauri::command]
pub async fn pick_file(app: tauri::AppHandle, kind: String) -> Option<String> {
    let title = match kind.as_str() {
        "exe" => "选择 h3-ncnn-vulkan.exe",
        "image" => "选择图片（PNG / JPEG / WebP）",
        "video" => "选择参考视频（WebM / MKV）",
        "audio" => "选择参考音频（WAV / WebM / MKV）",
        "lora" => "选择 LoRA 适配器（.safetensors）",
        _ => "选择文件",
    };
    let kind2 = kind.clone();
    let app2 = app.clone();
    let res = tauri::async_runtime::spawn_blocking(move || {
        let mut b = app2.dialog().file().set_title(title);
        b = match kind2.as_str() {
            "exe" => b.add_filter("h3-ncnn-vulkan 可执行文件", &["exe"]),
            "image" => b.add_filter("图片", &["png", "jpg", "jpeg", "webp"]),
            "video" => b.add_filter("参考视频（WebM / MKV）", &["webm", "mkv"]),
            "audio" => b.add_filter("参考音频（WAV / WebM / MKV）", &["wav", "webm", "mkv"]),
            "lora" => b.add_filter("Safetensors LoRA", &["safetensors"]),
            _ => b,
        };
        b.blocking_pick_file()
            .and_then(|fp| fp.into_path().ok())
            .map(|p| p.to_string_lossy().to_string())
    })
    .await
    .ok()
    .flatten();
    if let Some(p) = &res {
        let _ = app.asset_protocol_scope().allow_file(p);
    }
    res
}

#[tauri::command]
pub async fn pick_files(app: tauri::AppHandle, kind: String) -> Vec<String> {
    let title = match kind.as_str() {
        "images" => "选择图片（可多选）",
        "videos" => "选择参考视频（WebM / MKV，可多选）",
        "audios" => "选择参考音频（WAV / WebM / MKV，可多选）",
        "media" => "选择参考素材（图片 / 视频 / 音频，可多选）",
        "loras" => "选择 LoRA 适配器（可多选）",
        _ => "选择文件（可多选）",
    };
    let kind2 = kind.clone();
    let app2 = app.clone();
    let picks: Vec<PathBuf> = tauri::async_runtime::spawn_blocking(move || {
        let b = app2.dialog().file().set_title(title);
        let b = match kind2.as_str() {
            "images" => b.add_filter("图片", &["png", "jpg", "jpeg", "webp"]),
            "videos" => b.add_filter("参考视频（WebM / MKV）", &["webm", "mkv"]),
            "audios" => b.add_filter("参考音频（WAV / WebM / MKV）", &["wav", "webm", "mkv"]),
            "media" => b
                .add_filter("全部支持的素材", &["png", "jpg", "jpeg", "webp", "webm", "mkv", "wav"])
                .add_filter("图片", &["png", "jpg", "jpeg", "webp"])
                .add_filter("参考视频（WebM / MKV）", &["webm", "mkv"])
                .add_filter("参考音频（WAV / WebM / MKV）", &["wav", "webm", "mkv"]),
            "loras" => b.add_filter("Safetensors LoRA", &["safetensors"]),
            _ => b,
        };
        b.blocking_pick_files()
            .unwrap_or_default()
            .into_iter()
            .filter_map(|f| f.into_path().ok())
            .collect()
    })
    .await
    .unwrap_or_default();
    let mut out = Vec::new();
    for p in picks {
        let s = p.to_string_lossy().to_string();
        let _ = app.asset_protocol_scope().allow_file(&s);
        out.push(s);
    }
    out
}

#[tauri::command]
pub async fn pick_folder(app: tauri::AppHandle, kind: Option<String>) -> Option<String> {
    let title = match kind.as_deref() {
        Some("exe_dir") => "选择 h3-ncnn-vulkan 所在文件夹",
        Some("model") => "选择模型目录（包含 processor / text_encoder / ... 的 models\\h3）",
        Some("output") => "选择输出目录",
        Some("tmp") => "选择权重分页临时目录（H3_WEIGHT_TMPDIR）",
        _ => "选择文件夹",
    };
    let res = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title(title)
            .blocking_pick_folder()
            .and_then(|fp| fp.into_path().ok())
            .map(|p| p.to_string_lossy().to_string())
    })
    .await
    .ok()
    .flatten();
    res
}

#[tauri::command]
pub fn allow_paths(app: tauri::AppHandle, paths: Vec<String>) -> Vec<String> {
    let mut ok = Vec::new();
    for p in paths {
        let path = PathBuf::from(&p);
        if path.is_file() {
            if app.asset_protocol_scope().allow_file(&p).is_ok() {
                ok.push(p);
            }
        } else if path.is_dir() {
            if app.asset_protocol_scope().allow_directory(&p, true).is_ok() {
                ok.push(p);
            }
        }
    }
    ok
}

#[tauri::command]
pub fn preview_command(
    state: tauri::State<'_, Arc<AppState>>,
    params: GenerationParams,
) -> Result<String, String> {
    runner::preview_command(state.inner(), &params)
}

#[tauri::command]
pub fn start_generation(
    state: tauri::State<'_, Arc<AppState>>,
    params: GenerationParams,
) -> Result<RunView, String> {
    runner::start_run(state.inner(), params)
}

#[tauri::command]
pub fn cancel_run(state: tauri::State<'_, Arc<AppState>>) -> Result<(), String> {
    runner::cancel_run(state.inner())
}

#[tauri::command]
pub fn get_run_state(state: tauri::State<'_, Arc<AppState>>, offset: Option<u64>) -> RunView {
    runner::get_run_view(state.inner(), offset.unwrap_or(0))
}

#[tauri::command]
pub async fn estimate_memory(
    state: tauri::State<'_, Arc<AppState>>,
    params: GenerationParams,
) -> Result<EstimateResult, String> {
    let st = state.inner().clone();
    Ok(tauri::async_runtime::spawn_blocking(move || runner::estimate_memory(&st, params))
        .await
        .unwrap_or_default())
}

#[tauri::command]
pub fn list_history(state: tauri::State<'_, Arc<AppState>>) -> Vec<HistoryItem> {
    state.data.lock().unwrap().history.clone()
}

#[tauri::command]
pub fn remove_history(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<AppState>>,
    id: String,
    delete_file: Option<bool>,
) -> Vec<HistoryItem> {
    let mut data = state.data.lock().unwrap();
    let delete = delete_file.unwrap_or(false);
    let mut removed_path = None;
    data.history.retain(|h| {
        if h.id == id {
            removed_path = Some(h.output_path.clone());
            false
        } else {
            true
        }
    });
    if delete {
        if let Some(p) = removed_path {
            let path = PathBuf::from(&p);
            if path.is_file() {
                let _ = std::fs::remove_file(&path);
            }
        }
    }
    let items = data.history.clone();
    let hp = data.paths.history_file.clone();
    let _ = history::save(&hp, &items);
    drop(data);
    let _ = app;
    items
}

#[tauri::command]
pub fn clear_history(
    state: tauri::State<'_, Arc<AppState>>,
    delete_files: Option<bool>,
) -> Vec<HistoryItem> {
    let mut data = state.data.lock().unwrap();
    if delete_files.unwrap_or(false) {
        for h in &data.history {
            if h.status == "done" {
                let p = PathBuf::from(&h.output_path);
                if p.is_file() {
                    let _ = std::fs::remove_file(&p);
                }
            }
        }
    }
    data.history.clear();
    let hp = data.paths.history_file.clone();
    let _ = history::save(&hp, &[]);
    Vec::new()
}

#[tauri::command]
pub fn reveal_path(path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !p.exists() {
        return Err(format!("路径不存在：{path}"));
    }
    let mut cmd = std::process::Command::new("explorer");
    if p.is_file() {
        cmd.arg(format!("/select,\"{}\"", p.display()));
    } else {
        cmd.arg(&p);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    cmd.spawn().map_err(|e| format!("无法打开资源管理器：{e}"))?;
    Ok(())
}

#[tauri::command]
pub fn open_output_dir(state: tauri::State<'_, Arc<AppState>>) -> Result<(), String> {
    let dir = state.data.lock().unwrap().paths.output_dir.clone();
    let _ = std::fs::create_dir_all(&dir);
    reveal_path(dir.to_string_lossy().to_string())
}

#[tauri::command]
pub fn open_url(url: String) -> Result<(), String> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("只允许打开 http/https 链接".into());
    }
    std::process::Command::new("rundll32")
        .args(["url.dll,FileProtocolHandler", &url])
        .spawn()
        .map_err(|e| format!("无法打开链接：{e}"))?;
    Ok(())
}

#[tauri::command]
pub fn get_download_state(state: tauri::State<'_, Arc<AppState>>) -> DownloadState {
    state.data.lock().unwrap().download.clone()
}

#[tauri::command]
pub fn start_runtime_download(
    state: tauri::State<'_, Arc<AppState>>,
    url: Option<String>,
) -> Result<(), String> {
    installer::start_download(state.inner().clone(), url)
}

#[tauri::command]
pub fn default_runtime_url() -> String {
    installer::DEFAULT_RUNTIME_URL.to_string()
}

#[tauri::command]
pub fn get_model_download_state(state: tauri::State<'_, Arc<AppState>>) -> ModelDownloadState {
    state.data.lock().unwrap().model_dl.clone()
}

#[tauri::command]
pub fn start_model_download(
    state: tauri::State<'_, Arc<AppState>>,
    req: ModelDownloadRequest,
) -> Result<(), String> {
    crate::model_dl::start_model_download(state.inner().clone(), req)
}

#[tauri::command]
pub fn cancel_model_download(state: tauri::State<'_, Arc<AppState>>) -> Result<(), String> {
    state
        .model_cancel
        .store(true, std::sync::atomic::Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
pub fn shutdown_child(state: tauri::State<'_, Arc<AppState>>) {
    state
        .model_cancel
        .store(true, std::sync::atomic::Ordering::SeqCst);
    runner::shutdown_now(state.inner());
}
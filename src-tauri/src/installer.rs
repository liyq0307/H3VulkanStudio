//! Download + extract the h3-ncnn-vulkan runtime (Windows zip from GitHub Releases).

use crate::settings;
use crate::runner::AppState;
use crate::types::DownloadState;
use crate::winutil;
use futures_util::StreamExt;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;

pub const DEFAULT_RUNTIME_URL: &str =
    "https://github.com/nihui/h3-ncnn-vulkan/releases/download/20261210/h3-ncnn-vulkan-20261210-windows.zip";

fn set_download(state: &Arc<AppState>, f: impl FnOnce(&mut DownloadState)) {
    let mut data = state.data.lock().unwrap();
    f(&mut data.download);
}

pub fn start_download(state: Arc<AppState>, url: Option<String>) -> Result<(), String> {
    {
        let mut data = state.data.lock().unwrap();
        if data.download.active {
            return Err("已有下载任务在进行".into());
        }
        data.download = DownloadState {
            active: true,
            phase: "connecting".into(),
            downloaded: 0,
            total: 0,
            message: "正在连接下载源…".into(),
            error: String::new(),
            done: false,
        };
    }
    let target = url
        .filter(|u| !u.trim().is_empty())
        .unwrap_or_else(|| DEFAULT_RUNTIME_URL.to_string());
    tauri::async_runtime::spawn(async move {
        if let Err(e) = download_and_extract(state.clone(), &target).await {
            set_download(&state, |d| {
                d.active = false;
                d.phase = "error".into();
                d.error = e.clone();
                d.message = e;
            });
        }
    });
    Ok(())
}

async fn download_and_extract(state: Arc<AppState>, url: &str) -> Result<(), String> {
    let (downloads_dir, runtime_dir) = {
        let data = state.data.lock().unwrap();
        (data.paths.downloads_dir.clone(), data.paths.runtime_dir.clone())
    };
    fs::create_dir_all(&downloads_dir).map_err(|e| format!("无法创建下载目录: {e}"))?;
    fs::create_dir_all(&runtime_dir).map_err(|e| format!("无法创建运行时目录: {e}"))?;

    let client = reqwest::Client::builder()
        .user_agent("H3Studio/1.0 (+https://github.com/nihui/h3-ncnn-vulkan)")
        .connect_timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;

    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("无法连接下载源：{e}。可尝试手动下载 zip 后解压，或通过「选择 exe」指定已有文件。"))?;
    if !resp.status().is_success() {
        return Err(format!(
            "下载源返回 HTTP {}。请检查网络，或在浏览器手动下载：https://github.com/nihui/h3-ncnn-vulkan/releases",
            resp.status()
        ));
    }
    let total = resp.content_length().unwrap_or(0);
    set_download(&state, |d| {
        d.phase = "downloading".into();
        d.total = total;
        d.message = format!("正在下载运行时（{:.1} MB）…", total as f64 / 1048576.0);
    });

    let zip_path = downloads_dir.join("h3-ncnn-vulkan-runtime.zip");
    {
        let mut file = File::create(&zip_path).map_err(|e| format!("无法写入临时文件: {e}"))?;
        let mut stream = resp.bytes_stream();
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|e| format!("下载中断：{e}"))?;
            file.write_all(&chunk)
                .map_err(|e| format!("写入下载文件失败：{e}"))?;
            let n = chunk.len() as u64;
            set_download(&state, |d| {
                d.downloaded += n;
                d.message = if d.total > 0 {
                    format!(
                        "正在下载运行时 {:.1} / {:.1} MB",
                        d.downloaded as f64 / 1048576.0,
                        d.total as f64 / 1048576.0
                    )
                } else {
                    format!("正在下载运行时 {:.1} MB", d.downloaded as f64 / 1048576.0)
                };
            });
        }
        file.flush().ok();
    }

    set_download(&state, |d| {
        d.phase = "extracting".into();
        d.message = "正在解压运行时…".into();
    });

    let rt = runtime_dir.clone();
    let zp = zip_path.clone();
    let exe_found = tauri::async_runtime::spawn_blocking(move || -> Result<Option<PathBuf>, String> {
        extract_zip(&zp, &rt)?;
        let _ = fs::remove_file(&zp);
        Ok(find_exe(&rt, 0))
    })
    .await
    .map_err(|e| format!("解压任务失败: {e}"))??;

    let exe = exe_found
        .ok_or_else(|| "压缩包里没有找到 h3-ncnn-vulkan.exe".to_string())?;

    // Persist explicit exe path when it is not one of the auto-detected locations.
    {
        let mut data = state.data.lock().unwrap();
        let exe_s = exe.to_string_lossy().to_string();
        let auto = data.paths.runtime_dir.join("h3-ncnn-vulkan.exe").to_string_lossy().to_string();
        let auto2 = data
            .paths
            .runtime_dir
            .join("h3-ncnn-vulkan")
            .join("h3-ncnn-vulkan.exe")
            .to_string_lossy()
            .to_string();
        if exe_s != auto && exe_s != auto2 {
            data.settings.exe_path = exe_s;
        } else {
            data.settings.exe_path = String::new();
        }
        let s = data.settings.clone();
        let p = data.paths.clone();
        let _ = settings::save_settings(&p.settings_file, &s);
        data.download.active = false;
        data.download.phase = "done".into();
        data.download.done = true;
        data.download.message = format!("运行时已安装：{}", exe.to_string_lossy());
        data.sys_cache = None;
    }
    Ok(())
}

fn extract_zip(zip_path: &Path, target: &Path) -> Result<(), String> {
    let file = File::open(zip_path).map_err(|e| format!("无法打开压缩包: {e}"))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("压缩包无效: {e}"))?;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let Some(rel) = entry.enclosed_name().map(|p| p.to_path_buf()) else {
            continue;
        };
        let out_path = target.join(&rel);
        if entry.is_dir() {
            fs::create_dir_all(&out_path).map_err(|e| format!("创建目录失败: {e}"))?;
            continue;
        }
        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("创建目录失败: {e}"))?;
        }
        let mut out = File::create(&out_path).map_err(|e| format!("写入文件失败: {e}"))?;
        let mut buf = Vec::new();
        entry.read_to_end(&mut buf).map_err(|e| e.to_string())?;
        out.write_all(&buf).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn find_exe(dir: &Path, depth: u32) -> Option<PathBuf> {
    if depth > 4 {
        return None;
    }
    let rd = fs::read_dir(dir).ok()?;
    let mut dirs = Vec::new();
    for entry in rd.filter_map(|e| e.ok()) {
        let p = entry.path();
        if p.is_file() {
            let name = entry.file_name().to_string_lossy().to_lowercase();
            if name == "h3-ncnn-vulkan.exe" {
                return Some(p);
            }
        } else if p.is_dir() {
            dirs.push(p);
        }
    }
    for d in dirs {
        if let Some(found) = find_exe(&d, depth + 1) {
            return Some(found);
        }
    }
    None
}

#[allow(dead_code)]
pub fn keep_winutil_linked() {
    let _ = winutil::memory_status();
}
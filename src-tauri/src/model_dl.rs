//! Direct model weight downloads: the official BF16 ncnn tiers (ModelScope / hf-mirror /
//! HuggingFace). Only weights that h3-ncnn-vulkan can actually load are offered here; quantized
//! community checkpoints are ComfyUI safetensors and cannot be used by this app.
//!
//! Design notes:
//! - Files are downloaded one at a time with per-file resume (`.part` + HTTP Range). A dropped
//!   connection inside a file retries up to 6 times from the last byte; files already complete are
//!   skipped, so restarting a cancelled/interrupted download is cheap.
//! - Progress is byte-based across the whole plan; a single 45 GB file still shows smooth progress.
//! - Download sources are never hard-coded to one host: `modelscope`, `hf-mirror`, `huggingface`.

use crate::runner::AppState;
use crate::types::{ModelDownloadRequest, ModelDownloadState};
use crate::winutil;
use futures_util::StreamExt;
use serde_json::Value;
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::{Duration, Instant};

const UA: &str = "H3Studio/1.0 (+https://github.com/nihui/h3-ncnn-vulkan)";
const GIB: f64 = 1024.0 * 1024.0 * 1024.0;
const MIB: f64 = 1024.0 * 1024.0;

/// ncnn BF16 subset: T2VA base.
const P_T2VA: &[&str] = &[
    "h3/LICENSE",
    "h3/NOTICE",
    "h3/processor/*",
    "h3/text_encoder/*",
    "h3/vae/decoder.ncnn.*",
    "h3/audio_vae/decoder.ncnn.*",
    "h3/transformer/fl2va/transformer-core.ncnn.*",
    "h3/transformer/fl2va/fixed-build/modulations.ncnn.*",
    "h3/transformer/fl2va/fixed-modulations-bf16-steps50-none.bin",
];

/// Adds FL2VA (first/last frame) on top of T2VA.
const P_FL2VA: &[&str] = &[
    "h3/vision/*",
    "h3/vae/encoder_spatial.ncnn.*",
    "h3/transformer/fl2va/fixed-modulations-bf16-steps50-video.bin",
];

/// Adds Ref2VA (multimodal reference, incl. temporal video encoder).
const P_REF2VA: &[&str] = &[
    "h3/vision/*",
    "h3/vae/encoder_spatial.ncnn.*",
    "h3/vae/encoder_temporal.ncnn.*",
    "h3/audio_vae/encoder.ncnn.*",
    "h3/transformer/ref2va/transformer-core.ncnn.*",
    "h3/transformer/ref2va/fixed-build/modulations.ncnn.*",
    "h3/transformer/ref2va/fixed-modulations-bf16-steps50-both.bin",
];

struct Plan {
    source: String,
    repo: String,
    /// Sub-directory passed to the HF tree API (empty = repo root).
    sub: String,
    dest: PathBuf,
    patterns: Vec<String>,
    label: String,
}

struct Item {
    url_path: String,
    out_rel: String,
    size: u64,
}

fn set_state(state: &Arc<AppState>, f: impl FnOnce(&mut ModelDownloadState)) {
    let mut data = state.data.lock().unwrap();
    f(&mut data.model_dl);
}

fn glob_match(pat: &str, s: &str) -> bool {
    fn m(p: &[u8], s: &[u8]) -> bool {
        if p.is_empty() {
            return s.is_empty();
        }
        if p[0] == b'*' {
            return m(&p[1..], s) || (!s.is_empty() && m(p, &s[1..]));
        }
        !s.is_empty() && p[0] == s[0] && m(&p[1..], &s[1..])
    }
    m(pat.as_bytes(), s.as_bytes())
}

fn encode_path(p: &str) -> String {
    let mut out = String::new();
    for b in p.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' | b'/' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

fn file_url(source: &str, repo: &str, path: &str) -> String {
    let enc = encode_path(path);
    match source {
        "modelscope" => format!("https://www.modelscope.cn/models/{repo}/resolve/master/{enc}"),
        "huggingface" => format!("https://huggingface.co/{repo}/resolve/main/{enc}"),
        _ => format!("https://hf-mirror.com/{repo}/resolve/main/{enc}"),
    }
}

fn build_plan(state: &AppState, req: &ModelDownloadRequest) -> Result<Plan, String> {
    let models_root = {
        let data = state.data.lock().unwrap();
        let rt = crate::settings::runtime_status(&data.paths, &data.settings);
        let model_dir = PathBuf::from(&rt.models.dir);
        if model_dir
            .file_name()
            .map(|n| n.eq_ignore_ascii_case("h3"))
            .unwrap_or(false)
        {
            model_dir
                .parent()
                .map(|p| p.to_path_buf())
                .unwrap_or(model_dir.clone())
        } else {
            model_dir.clone()
        }
    };
    let source = match req.source.as_str() {
        "modelscope" => "modelscope",
        "huggingface" => "huggingface",
        _ => "hf-mirror",
    };
    let kind = req.kind.trim();
    if kind == "ncnn" {
        let repo = if source == "modelscope" {
            "nihuisyzl/h3-ncnn"
        } else {
            "nihui-szyl/h3-ncnn"
        };
        let mut patterns: Vec<String> = Vec::new();
        let (label, list): (&str, &[&str]) = match req.tier.as_str() {
            "t2va" => ("T2VA 基础", P_T2VA),
            "t2va_fl2va" => ("T2VA + FL2VA", P_FL2VA),
            "t2va_fl2va_ref2va" => ("T2VA + FL2VA + Ref2VA", P_REF2VA),
            "full" => ("完整模型", &[]),
            other => return Err(format!("未知的模型档位：{other}")),
        };
        if req.tier == "full" {
            patterns.push("h3/*".into());
        } else {
            patterns.extend(list.iter().map(|s| s.to_string()));
        }
        if req.tier == "t2va_fl2va" || req.tier == "t2va_fl2va_ref2va" {
            patterns.extend(P_T2VA.iter().map(|s| s.to_string()));
        }
        return Ok(Plan {
            source: source.into(),
            repo: repo.into(),
            sub: "h3".into(),
            dest: models_root,
            patterns,
            label: label.into(),
        });
    }
    Err(format!("未知的下载类型：{kind}"))
}

async fn sleep_ms(ms: u64) {
    let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(Duration::from_millis(ms))).await;
}

async fn get_json(client: &reqwest::Client, url: &str) -> Result<Value, String> {
    let mut last = String::new();
    for attempt in 0..3 {
        match client.get(url).timeout(Duration::from_secs(35)).send().await {
            Ok(r) if r.status().is_success() => match r.json::<Value>().await {
                Ok(v) => return Ok(v),
                Err(e) => last = format!("解析响应失败：{e}"),
            },
            Ok(r) => {
                let st = r.status();
                let body = r.text().await.unwrap_or_default();
                let snippet: String = body.chars().take(140).collect();
                last = format!("HTTP {st} {snippet}");
            }
            Err(e) => last = e.to_string(),
        }
        if attempt < 2 {
            sleep_ms(900).await;
        }
    }
    Err(last)
}

fn parse_next_link(link: &str) -> Option<String> {
    for part in link.split(',') {
        if part.contains("rel=\"next\"") {
            let start = part.find('<')?;
            let end = part.find('>')?;
            if end > start + 1 {
                return Some(part[start + 1..end].to_string());
            }
        }
    }
    None
}

async fn fetch_listing(
    client: &reqwest::Client,
    source: &str,
    repo: &str,
    sub: &str,
) -> Result<Vec<(String, u64)>, String> {
    let mut out = Vec::new();
    if source == "modelscope" {
        let url = format!(
            "https://www.modelscope.cn/api/v1/models/{repo}/repo/files?Revision=master&Recursive=true"
        );
        let v = get_json(client, &url).await?;
        let files = v
            .pointer("/Data/Files")
            .and_then(|x| x.as_array())
            .cloned()
            .unwrap_or_default();
        for f in files {
            if f.get("Type").and_then(|x| x.as_str()) != Some("blob") {
                continue;
            }
            let path = f.get("Path").and_then(|x| x.as_str()).unwrap_or("").to_string();
            let size = f.get("Size").and_then(|x| x.as_u64()).unwrap_or(0);
            if !path.is_empty() {
                out.push((path, size));
            }
        }
        return Ok(out);
    }
    let base = if source == "huggingface" {
        "https://huggingface.co"
    } else {
        "https://hf-mirror.com"
    };
    let mut url = if sub.is_empty() {
        format!("{base}/api/models/{repo}/tree/main?recursive=true")
    } else {
        format!("{base}/api/models/{repo}/tree/main/{sub}?recursive=true")
    };
    for _page in 0..30 {
        let resp = client
            .get(&url)
            .timeout(Duration::from_secs(35))
            .send()
            .await
            .map_err(|e| format!("获取文件列表失败：{e}"))?;
        if !resp.status().is_success() {
            let st = resp.status();
            let body = resp.text().await.unwrap_or_default();
            let snippet: String = body.chars().take(140).collect();
            return Err(format!("文件列表接口返回 HTTP {st} {snippet}"));
        }
        let next = resp
            .headers()
            .get("link")
            .and_then(|h| h.to_str().ok())
            .and_then(parse_next_link);
        let v: Value = resp
            .json()
            .await
            .map_err(|e| format!("解析文件列表失败：{e}"))?;
        let arr = v.as_array().ok_or_else(|| "文件列表格式异常".to_string())?;
        for it in arr {
            if it.get("type").and_then(|x| x.as_str()) != Some("file") {
                continue;
            }
            let path = it.get("path").and_then(|x| x.as_str()).unwrap_or("").to_string();
            let size = it.get("size").and_then(|x| x.as_u64()).unwrap_or(0);
            if !path.is_empty() {
                out.push((path, size));
            }
        }
        match next {
            Some(n) => url = n,
            None => break,
        }
    }
    Ok(out)
}

fn part_path(out: &Path) -> PathBuf {
    let name = out
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "file".into());
    out.with_file_name(format!("{name}.part"))
}

/// Bytes already on disk for this item (complete file counts its full size, otherwise the .part length).
fn existing_bytes(out: &Path, size: u64) -> u64 {
    let have = fs::metadata(out).map(|m| m.len()).unwrap_or(0);
    if (size > 0 && have == size) || (size == 0 && out.exists()) {
        return size;
    }
    if size > 0 && have > size {
        return 0;
    }
    let part = fs::metadata(part_path(out)).map(|m| m.len()).unwrap_or(0);
    part.min(size.max(part))
}

fn short_name(path: &str) -> String {
    path.rsplit('/').next().unwrap_or(path).to_string()
}

#[allow(clippy::too_many_arguments)]
async fn download_one(
    client: &reqwest::Client,
    state: &Arc<AppState>,
    url: &str,
    part: &Path,
    out: &Path,
    size: u64,
    file_idx: u32,
    file_count: u32,
    done: &mut u64,
    total: u64,
) -> Result<(), String> {
    let mut attempts = 0u32;
    loop {
        attempts += 1;
        if state.model_cancel.load(Ordering::SeqCst) {
            set_state(state, |d| {
                d.file_index = file_idx;
                d.file_count = file_count;
            });
            return Ok(());
        }
        let existing = fs::metadata(part).map(|m| m.len()).unwrap_or(0);
        let existing = if size > 0 && existing > size {
            let _ = fs::remove_file(part);
            0
        } else {
            existing
        };
        if size > 0 && existing == size {
            let _ = fs::remove_file(out);
            fs::rename(part, out).map_err(|e| format!("完成文件失败：{e}"))?;
            return Ok(());
        }
        let mut rq = client.get(url);
        if existing > 0 {
            rq = rq.header(reqwest::header::RANGE, format!("bytes={}-", existing));
        }
        let resp = rq.send().await.map_err(|e| {
            format!("连接下载源失败：{e}。可以切换下载源（推荐 hf-mirror 或 ModelScope）后重新点击下载，已下载部分会续传。")
        })?;
        let status = resp.status();
        let mut file = if status == reqwest::StatusCode::PARTIAL_CONTENT {
            OpenOptions::new()
                .create(true)
                .append(true)
                .open(part)
                .map_err(|e| format!("无法写入文件：{e}"))?
        } else if status.is_success() {
            if existing > 0 {
                *done = done.saturating_sub(existing);
            }
            File::create(part).map_err(|e| format!("无法写入文件：{e}"))?
        } else if status == reqwest::StatusCode::RANGE_NOT_SATISFIABLE && size > 0 && existing >= size {
            let _ = fs::remove_file(out);
            fs::rename(part, out).map_err(|e| format!("完成文件失败：{e}"))?;
            return Ok(());
        } else {
            return Err(format!(
                "下载文件失败：HTTP {status}（{}）。可切换下载源后重试，已下载部分会续传。",
                short_name(url)
            ));
        };

        let mut stream = resp.bytes_stream();
        let mut last_tick = Instant::now();
        let mut last_bytes = *done;
        while let Some(chunk) = stream.next().await {
            if state.model_cancel.load(Ordering::SeqCst) {
                file.flush().ok();
                return Ok(());
            }
            let chunk = chunk.map_err(|e| format!("下载中断：{e}"))?;
            file.write_all(&chunk).map_err(|e| format!("写入文件失败：{e}"))?;
            let n = chunk.len() as u64;
            *done += n;
            if last_tick.elapsed().as_millis() >= 350 {
                let dt = last_tick.elapsed().as_secs_f64().max(0.001);
                let speed = ((*done).saturating_sub(last_bytes) as f64 / dt) as u64;
                last_tick = Instant::now();
                last_bytes = *done;
                let d_now = *done;
                set_state(state, |d| {
                    d.phase = "downloading".into();
                    d.downloaded = d_now;
                    d.total = total;
                    d.speed_bps = speed;
                    d.file_index = file_idx;
                    d.file_count = file_count;
                    d.message = format!(
                        "{:.2} / {:.2} GB · {:.1} MB/s",
                        d_now as f64 / GIB,
                        total as f64 / GIB,
                        speed as f64 / MIB
                    );
                });
            }
        }
        file.flush().ok();
        drop(file);
        let now = fs::metadata(part).map(|m| m.len()).unwrap_or(0);
        if size > 0 && now < size {
            if attempts >= 6 {
                return Err(format!(
                    "文件下载不完整（{:.2} / {:.2} GB），网络多次中断；已下载部分已保留，重新点击下载即可续传。",
                    now as f64 / GIB,
                    size as f64 / GIB
                ));
            }
            sleep_ms(600).await;
            continue;
        }
        if size > 0 && now > size {
            let _ = fs::remove_file(part);
            *done = done.saturating_sub(now);
            if attempts >= 4 {
                return Err("文件大小与清单不一致，请切换下载源重试".into());
            }
            continue;
        }
        let _ = fs::remove_file(out);
        fs::rename(part, out).map_err(|e| format!("完成文件失败：{e}"))?;
        set_state(state, |d| {
            d.downloaded = *done;
            d.total = total;
        });
        return Ok(());
    }
}

async fn run_download(state: Arc<AppState>, req: ModelDownloadRequest) -> Result<(), String> {
    let plan = build_plan(&state, &req)?;
    set_state(&state, |d| {
        d.phase = "planning".into();
        d.message = format!("正在获取「{}」的文件清单（{}）…", plan.label, plan.source);
        d.dest = plan.dest.to_string_lossy().to_string();
    });
    let client = reqwest::Client::builder()
        .user_agent(UA)
        .connect_timeout(Duration::from_secs(25))
        .build()
        .map_err(|e| e.to_string())?;

    let listing = fetch_listing(&client, &plan.source, &plan.repo, &plan.sub)
        .await
        .map_err(|e| format!("{e}。可切换下载源（推荐 hf-mirror 或 ModelScope）后重试。"))?;

    let mut items: Vec<Item> = Vec::new();
    for (path, size) in listing {
        if !plan.patterns.iter().any(|p| glob_match(p, &path)) {
            continue;
        }
        items.push(Item {
            url_path: path.clone(),
            out_rel: path,
            size,
        });
    }
    if items.is_empty() {
        return Err(format!(
            "下载源里没有匹配到「{}」的文件，请切换下载源或确认模型仓库地址。",
            plan.label
        ));
    }
    fs::create_dir_all(&plan.dest)
        .map_err(|e| format!("无法创建目标目录 {}：{e}", plan.dest.display()))?;

    let total: u64 = items.iter().map(|i| i.size).sum();
    let mut done = 0u64;
    let mut remaining = 0u64;
    let mut todo = 0u32;
    for it in &items {
        let p = plan.dest.join(&it.out_rel);
        done += existing_bytes(&p, it.size);
        let have = fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
        if size_complete(have, it.size, &p) {
            continue;
        }
        let part_len = fs::metadata(part_path(&p)).map(|m| m.len()).unwrap_or(0).min(it.size);
        remaining += it.size.saturating_sub(part_len);
        todo += 1;
    }
    if remaining > 0 {
        if let Some((free, _)) = winutil::disk_free(&plan.dest) {
            let need = remaining + 2 * 1024 * 1024 * 1024;
            if free < need {
                return Err(format!(
                    "磁盘空间不足：还需下载约 {:.1} GB（并预留 2 GB 余量），目标盘可用 {:.1} GB。请清理磁盘，或在「设置 → 模型目录」更换目录后再试。",
                    remaining as f64 / GIB,
                    free as f64 / GIB
                ));
            }
        }
    }
    let count = items.len() as u32;
    set_state(&state, |d| {
        d.phase = "downloading".into();
        d.total = total;
        d.downloaded = done;
        d.file_count = count;
        d.dest = plan.dest.to_string_lossy().to_string();
        d.message = if todo == 0 {
            "所有文件都已存在，正在校验…".into()
        } else {
            format!(
                "开始下载：{} 个文件待下（共 {:.1} GB，已存在 {:.1} GB）",
                todo,
                total as f64 / GIB,
                done as f64 / GIB
            )
        };
    });

    for (idx, it) in items.iter().enumerate() {
        if state.model_cancel.load(Ordering::SeqCst) {
            return Ok(());
        }
        let out = plan.dest.join(&it.out_rel);
        let have = fs::metadata(&out).map(|m| m.len()).unwrap_or(0);
        if size_complete(have, it.size, &out) {
            continue;
        }
        if let Some(parent) = out.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("无法创建目录 {}：{e}", parent.display()))?;
        }
        let part = part_path(&out);
        {
            let it2 = it.clone_rel();
            set_state(&state, |d| {
                d.file = it2;
                d.file_index = (idx + 1) as u32;
                d.file_count = count;
            });
        }
        let url = file_url(&plan.source, &plan.repo, &it.url_path);
        download_one(
            &client,
            &state,
            &url,
            &part,
            &out,
            it.size,
            (idx + 1) as u32,
            count,
            &mut done,
            total,
        )
        .await?;
    }

    if state.model_cancel.load(Ordering::SeqCst) {
        return Ok(());
    }
    set_state(&state, |d| {
        d.active = false;
        d.done = true;
        d.phase = "done".into();
        d.error = String::new();
        d.file = String::new();
        d.downloaded = total;
        d.total = total;
        d.speed_bps = 0;
        d.message = format!(
            "下载完成：{} 个文件，共 {:.1} GB → {}",
            count,
            total as f64 / GIB,
            plan.dest.display()
        );
    });
    let mut data = state.data.lock().unwrap();
    data.sys_cache = None;
    Ok(())
}

fn size_complete(have: u64, size: u64, _out: &Path) -> bool {
    if size == 0 {
        // Empty files (LICENSE etc.): can't verify by size, trust existing file.
        return _out.exists();
    }
    have == size
}

impl Item {
    fn clone_rel(&self) -> String {
        self.out_rel.clone()
    }
}

pub fn start_model_download(state: Arc<AppState>, req: ModelDownloadRequest) -> Result<(), String> {
    {
        let mut data = state.data.lock().unwrap();
        if data.model_dl.active {
            return Err("已有模型下载任务在进行中，请先等待完成或点击取消。".into());
        }
        data.model_dl = ModelDownloadState {
            active: true,
            phase: "planning".into(),
            message: "正在准备下载…".into(),
            source: req.source.clone(),
            tier: req.tier.clone(),
            kind: req.kind.clone(),
            ..Default::default()
        };
    }
    state.model_cancel.store(false, Ordering::SeqCst);
    tauri::async_runtime::spawn(async move {
        let res = run_download(state.clone(), req).await;
        let canceled = state.model_cancel.load(Ordering::SeqCst);
        match res {
            Ok(()) => {
                if canceled {
                    set_state(&state, |d| {
                        d.active = false;
                        d.done = false;
                        d.canceled = true;
                        d.phase = "canceled".into();
                        d.error.clear();
                        d.speed_bps = 0;
                        d.message = "已取消下载。已下载的文件与 .part 片段都已保留，再次点击下载会自动续传。".into();
                    });
                }
            }
            Err(e) => {
                set_state(&state, |d| {
                    d.active = false;
                    d.done = false;
                    d.phase = "error".into();
                    d.error = e.clone();
                    d.message = e;
                    d.speed_bps = 0;
                });
            }
        }
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn glob_basics() {
        assert!(glob_match("h3/processor/*", "h3/processor/vocab.txt"));
        assert!(glob_match("h3/vae/decoder.ncnn.*", "h3/vae/decoder.ncnn.bin"));
        assert!(!glob_match("h3/vae/decoder.ncnn.*", "h3/vae/encoder_spatial.ncnn.bin"));
        assert!(glob_match("h3/*", "h3/transformer/ref2va/transformer-core.ncnn.bin"));
    }

    #[test]
    fn url_encoding() {
        assert_eq!(encode_path("h3/a b.bin"), "h3/a%20b.bin");
        assert_eq!(
            file_url("modelscope", "nihuisyzl/h3-ncnn", "h3/LICENSE"),
            "https://www.modelscope.cn/models/nihuisyzl/h3-ncnn/resolve/master/h3/LICENSE"
        );
        assert_eq!(
            file_url("hf-mirror", "nihui-szyl/h3-ncnn", "h3/LICENSE"),
            "https://hf-mirror.com/nihui-szyl/h3-ncnn/resolve/main/h3/LICENSE"
        );
    }
}
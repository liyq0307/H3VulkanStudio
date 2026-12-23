use crate::types::{ModelStatus, RuntimeStatus, Settings, SubdirCheck};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Clone, Debug)]
pub struct AppPaths {
    pub config_dir: PathBuf,
    pub app_data_dir: PathBuf,
    pub app_exe_dir: PathBuf,
    /// 便携根目录：exe 向上最近一个含 models\h3 的目录（开发期=项目根，安装版=exe 所在目录）
    pub portable_root: PathBuf,
    pub output_dir: PathBuf,
    pub logs_dir: PathBuf,
    pub runtime_dir: PathBuf,
    pub downloads_dir: PathBuf,
    /// 权重分页临时目录默认值：便携根目录\tmp（H3_WEIGHT_TMPDIR 留空时使用）
    pub tmp_dir: PathBuf,
    /// 未自定义模型目录时的默认模型目录（便携根目录\models\h3），启动时预建
    pub default_models_dir: Option<PathBuf>,
    pub settings_file: PathBuf,
    pub history_file: PathBuf,
}

impl AppPaths {
    pub fn new(config_dir: PathBuf, app_data_dir: PathBuf, settings: &Settings) -> Self {
        let app_exe_dir = std::env::current_exe()
            .ok()
            .and_then(|p| p.parent().map(|p| p.to_path_buf()))
            .unwrap_or_else(|| app_data_dir.clone());
        let portable_root = find_portable_root(&app_exe_dir);
        let output_dir = if settings.output_dir.trim().is_empty() {
            portable_root.join("outputs")
        } else {
            PathBuf::from(settings.output_dir.trim())
        };
        let logs_dir = app_data_dir.join("logs");
        // 运行时默认放在便携根目录下的 runtime\，与 exe 自动探测顺序保持一致
        let runtime_dir = portable_root.join("runtime");
        let downloads_dir = app_data_dir.join("downloads");
    // 权重分页临时目录：默认放在便携根目录的 tmp\（引擎分页权重时会生成数十 GiB 临时文件，别落在系统盘）
    let tmp_dir = portable_root.join("tmp");
        // 未自定义模型目录时，默认模型目录 = 便携根目录\models\h3，启动时预建骨架
        let default_models_dir = if settings.model_dir.trim().is_empty() {
            Some(portable_root.join("models").join("h3"))
        } else {
            None
        };
        let settings_file = config_dir.join("settings.json");
        let history_file = app_data_dir.join("history.json");
        Self {
            config_dir,
            app_data_dir,
            app_exe_dir,
            portable_root,
            output_dir,
            logs_dir,
            runtime_dir,
            downloads_dir,
            tmp_dir,
            default_models_dir,
            settings_file,
            history_file,
        }
    }

    pub fn ensure_dirs(&self) {
        let _ = fs::create_dir_all(&self.config_dir);
        let _ = fs::create_dir_all(&self.output_dir);
        let _ = fs::create_dir_all(&self.logs_dir);
        let _ = fs::create_dir_all(&self.runtime_dir);
        let _ = fs::create_dir_all(&self.downloads_dir);
        let _ = fs::create_dir_all(&self.tmp_dir);
        // 预建默认模型目录骨架：models\h3 及五个子目录（空目录不占空间，让用户一眼知道模型放哪）
        if let Some(models_h3) = &self.default_models_dir {
            if fs::create_dir_all(models_h3).is_ok() {
                for name in MODEL_SUBDIR_NAMES {
                    let _ = fs::create_dir_all(models_h3.join(name));
                }
            }
        }
    }
}

pub fn load_settings(path: &Path) -> Settings {
    match fs::read_to_string(path) {
        Ok(text) => serde_json::from_str::<Settings>(&text).unwrap_or_default(),
        Err(_) => Settings::default(),
    }
}

pub fn save_settings(path: &Path, settings: &Settings) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let text = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    fs::write(path, text).map_err(|e| format!("无法保存设置: {e}"))
}

/// 模型目录下的五个标准子目录（与 scan_models 的说明表一一对应）
pub const MODEL_SUBDIR_NAMES: [&str; 5] = [
    "processor",
    "text_encoder",
    "vae",
    "audio_vae",
    "transformer",
];

fn is_ascii(s: &str) -> bool {
    s.is_ascii()
}

/// Accept either an exe path or a folder path; return a normalized exe path.
pub fn normalize_exe_input(input: &str, exe_name: &str) -> PathBuf {
    let raw = input.trim().trim_matches('"');
    let p = PathBuf::from(raw);
    if p.is_dir() {
        let direct = p.join(exe_name);
        if direct.is_file() {
            return direct;
        }
        return direct;
    }
    if p.is_file() {
        return p;
    }
    // Not existing yet: if it has no extension, assume folder
    if p.extension().is_none() {
        return p.join(exe_name);
    }
    p
}

/// 便携根目录：从 exe 所在目录向上（最多 5 级）查找含 models\h3 的目录。
/// 开发期 exe 在 src-tauri\target\release\ 下（构建时骨架也被复制到 exe 旁），跳过 target 构建目录后命中项目根；
/// 安装/便携版 exe 与 models\h3 同级，直接命中 exe 所在目录。
fn find_portable_root(exe_dir: &Path) -> PathBuf {
    let is_target_build_dir = |d: &Path| -> bool {
        let name = d.file_name().map(|n| n.to_string_lossy().to_string());
        let parent_is_target = d
            .parent()
            .and_then(|p| p.file_name())
            .map(|n| n == "target")
            .unwrap_or(false);
        matches!(name.as_deref(), Some("release") | Some("debug")) && parent_is_target
    };
    let mut cur = Some(exe_dir);
    for _ in 0..6 {
        match cur {
            Some(dir) => {
                if !is_target_build_dir(&dir) && dir.join("models").join("h3").is_dir() {
                    return dir.to_path_buf();
                }
                cur = dir.parent();
            }
            None => break,
        }
    }
    exe_dir.to_path_buf()
}

/// Auto-detect the runtime executable.
pub fn detect_exe(paths: &AppPaths, settings: &Settings) -> (PathBuf, bool) {
    let exe_name = if settings.default_exe_name.is_empty() {
        "h3-ncnn-vulkan.exe".to_string()
    } else {
        settings.default_exe_name.clone()
    };
    if !settings.exe_path.trim().is_empty() {
        let p = normalize_exe_input(&settings.exe_path, &exe_name);
        let exists = p.is_file();
        return (p, exists);
    }
    let candidates = [
        paths.portable_root.join(&exe_name),
        paths.portable_root.join("runtime").join(&exe_name),
        paths
            .portable_root
            .join("runtime")
            .join("h3-ncnn-vulkan")
            .join(&exe_name),
        paths.app_exe_dir.join(&exe_name),
        paths.app_exe_dir.join("h3-ncnn-vulkan").join(&exe_name),
        paths.app_exe_dir.join("runtime").join(&exe_name),
        paths
            .app_exe_dir
            .join("runtime")
            .join("h3-ncnn-vulkan")
            .join(&exe_name),
        paths.runtime_dir.join("h3-ncnn-vulkan").join(&exe_name),
    ];
    for c in candidates.iter() {
        if c.is_file() {
            return (c.clone(), true);
        }
    }
    // fall back to the default runtime location even if missing
    (paths.runtime_dir.join(&exe_name), false)
}

pub fn resolve_model_dir(settings: &Settings, exe_path: &Path, portable_root: &Path) -> PathBuf {
    if !settings.model_dir.trim().is_empty() {
        return PathBuf::from(settings.model_dir.trim().trim_matches('"'));
    }
    if let Some(parent) = exe_path.parent() {
        if exe_path.is_file() || !settings.exe_path.trim().is_empty() {
            let cand = parent.join("models").join("h3");
            if cand.is_dir() {
                return cand;
            }
        }
    }
    // 默认落在便携根目录（开发期=项目根，安装版=exe 所在目录）
    portable_root.join("models").join("h3")
}

fn dir_has_entries(dir: &Path) -> bool {
    fs::read_dir(dir)
        .map(|mut it| it.next().is_some())
        .unwrap_or(false)
}

fn dir_contains_prefix(dir: &Path, prefix: &str) -> bool {
    fs::read_dir(dir)
        .map(|it| {
            it.filter_map(|e| e.ok())
                .any(|e| e.file_name().to_string_lossy().starts_with(prefix))
        })
        .unwrap_or(false)
}

fn walk_stats(dir: &Path, depth: u32, files: &mut u64, bytes: &mut u64) {
    if depth > 12 {
        return;
    }
    let Ok(rd) = fs::read_dir(dir) else { return };
    for entry in rd.filter_map(|e| e.ok()) {
        let p = entry.path();
        let Ok(meta) = entry.metadata() else { continue };
        if meta.is_dir() {
            walk_stats(&p, depth + 1, files, bytes);
        } else {
            *files += 1;
            *bytes = bytes.saturating_add(meta.len());
        }
    }
}

pub fn scan_models(dir: &Path) -> ModelStatus {
    let mut status = ModelStatus {
        dir: dir.to_string_lossy().to_string(),
        exists: dir.is_dir(),
        ..Default::default()
    };
    // 每个子目录：目录名、中文名、用途说明（不论模型目录是否存在都填好，便于用户知道每个是干什么的）
    const SUBDIRS: [(&str, &str, &str); 5] = [
        ("processor", "提示词预处理", "分词器与词表：把输入提示词整理成文本 token，所有工作流都要用"),
        ("text_encoder", "文本编码器", "Qwen3-VL 文本编码器：把提示词编码成文本特征，T2VA / FL2VA / Ref2VA 共用（约 45 GB）"),
        ("vae", "视频 VAE", "把视频潜变量解码成画面帧；FL2VA / Ref2VA 还用它编码首帧、尾帧与参考图"),
        ("audio_vae", "音频 VAE", "立体声音频编解码器：解码与画面同步的音轨；Ref2VA 用它编码参考音频"),
        ("transformer", "DiT 扩散主干", "生成核心：fl2va 供 T2VA / FL2VA，ref2va 供 Ref2VA，含核心权重与调制库（体积最大）"),
    ];

    if !status.exists {
        for (name, label, hint) in SUBDIRS {
            status.subdirs.push(SubdirCheck {
                name: name.into(),
                label: label.into(),
                present: false,
                hint: hint.into(),
            });
        }
        return status;
    }

    let mut all = true;
    for (name, label, hint) in SUBDIRS {
        let p = dir.join(name);
        let present = p.is_dir() && dir_has_entries(&p);
        if !present {
            all = false;
        }
        status.subdirs.push(SubdirCheck {
            name: name.to_string(),
            label: label.to_string(),
            present,
            hint: hint.to_string(),
        });
    }
    status.complete = all;

    let fl2va_core = dir.join("transformer").join("fl2va");
    let ref2va_core = dir.join("transformer").join("ref2va");
    let vision = dir.join("vision");
    let vae = dir.join("vae");
    let audio_vae = dir.join("audio_vae");

    status.cap_t2va = status.complete && dir_has_entries(&fl2va_core);
    status.cap_fl2va = status.cap_t2va
        && (dir_has_entries(&vision) || dir_contains_prefix(&vae, "encoder_spatial"));
    status.cap_ref2va = status.cap_t2va
        && dir_has_entries(&ref2va_core)
        && dir_has_entries(&vision)
        && dir_contains_prefix(&audio_vae, "encoder");
    status.cap_ref_video = status.cap_ref2va && dir_contains_prefix(&vae, "encoder_spatial");
    status.cap_ref_audio = status.cap_ref2va;

    let mut files = 0u64;
    let mut bytes = 0u64;
    walk_stats(dir, 0, &mut files, &mut bytes);
    status.file_count = files;
    status.size_gib = (bytes as f64) / (1024.0 * 1024.0 * 1024.0);

    status
}

pub fn runtime_status(paths: &AppPaths, settings: &Settings) -> RuntimeStatus {
    let (exe, exists) = detect_exe(paths, settings);
    let exe_dir = exe
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_default();
    let model_dir = resolve_model_dir(settings, &exe, &paths.portable_root);
    let models = scan_models(&model_dir);
    RuntimeStatus {
        exe_path: settings.exe_path.clone(),
        resolved_exe: exe.to_string_lossy().to_string(),
        exe_exists: exists,
        exe_dir: exe_dir.to_string_lossy().to_string(),
        is_auto: settings.exe_path.trim().is_empty(),
        models,
        runtime_installed: exists,
    }
}

/// Returns an ASCII path usable by h3's ANSI file APIs (falls back to the 8.3 short name).
pub fn ascii_path(p: &Path) -> Result<String, String> {
    let s = p.to_string_lossy().to_string();
    if is_ascii(&s) {
        return Ok(s);
    }
    #[cfg(windows)]
    {
        if let Some(short) = crate::winutil::short_path(p) {
            if is_ascii(&short) {
                return Ok(short);
            }
        }
    }
    Err(format!(
        "路径包含非 ASCII 字符且无法转换为 8.3 短名：{s}。请将 h3-ncnn-vulkan 与模型放在纯英文路径下。"
    ))
}
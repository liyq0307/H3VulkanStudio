use serde::{Deserialize, Serialize};

fn default_mode() -> String {
    "t2va".to_string()
}
fn default_steps() -> i32 {
    50
}
fn default_kv() -> i32 {
    6144
}
fn default_ref_edge() -> i32 {
    2048
}
fn default_ref_video_edge() -> i32 {
    768
}
fn default_format() -> String {
    "webm".to_string()
}
fn default_accent() -> String {
    "nebula".to_string()
}
fn default_exe_name() -> String {
    "h3-ncnn-vulkan.exe".to_string()
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// Explicit path to h3-ncnn-vulkan(.exe). Empty = auto detect.
    pub exe_path: String,
    /// Explicit ncnn model directory (the folder that contains processor/, text_encoder/, ...). Empty = <exe dir>/models/h3
    pub model_dir: String,
    /// Output directory. Empty = <app data>/outputs
    pub output_dir: String,
    /// H3_WEIGHT_TMPDIR (weight paging directory). Empty = auto
    pub tmp_dir: String,
    /// UI accent theme: nebula | ember | mint | gold
    pub accent: String,
    /// Reduce background animations
    pub reduce_motion: bool,
    pub default_format: String,
    pub default_exe_name: String,
    /// Keep the log console open after a job finishes
    pub keep_log: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            exe_path: String::new(),
            model_dir: String::new(),
            output_dir: String::new(),
            tmp_dir: String::new(),
            accent: default_accent(),
            reduce_motion: false,
            default_format: default_format(),
            default_exe_name: default_exe_name(),
            keep_log: true,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SegmentParam {
    /// Frames for this FL2VA segment. None = use top-level frames.
    pub frames: Option<i32>,
    /// Optional per-segment prompt. None/empty = shared prompt.
    pub prompt: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct LoraParam {
    pub path: String,
    pub scale: f32,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct GenerationParams {
    pub mode: String,
    pub prompt: String,
    pub width: i32,
    pub height: i32,
    pub frames: i32,
    pub steps: i32,
    pub seed: u64,
    /// -1 = automatic
    pub gpu: i32,
    pub rough_mode: i32,
    pub kv_cache_mib: i32,
    /// 0 = automatic
    pub ram_budget: u64,
    /// 0 = automatic
    pub vram_budget: u64,
    pub ref_image_short_edge: i32,
    pub ref_video_short_edge: i32,
    /// FL2VA keyframes in order (first, intermediates..., last)
    pub keyframes: Vec<String>,
    /// FL2VA per-segment overrides (len == keyframes.len() - 1)
    pub segments: Vec<SegmentParam>,
    pub ref_images: Vec<String>,
    pub ref_videos: Vec<String>,
    pub ref_audios: Vec<String>,
    pub loras: Vec<LoraParam>,
    /// webm | mkv
    pub output_format: String,
    /// Optional custom output file stem (without extension). Empty = auto timestamped name.
    pub output_name: String,
    /// "" = off, otherwise none | video | audio | both
    pub bake_modulations: String,
}

impl Default for GenerationParams {
    fn default() -> Self {
        Self {
            mode: default_mode(),
            prompt: String::new(),
            width: 832,
            height: 480,
            frames: 124,
            steps: default_steps(),
            seed: 42,
            gpu: -1,
            rough_mode: 0,
            kv_cache_mib: default_kv(),
            ram_budget: 0,
            vram_budget: 0,
            ref_image_short_edge: default_ref_edge(),
            ref_video_short_edge: default_ref_video_edge(),
            keyframes: Vec::new(),
            segments: Vec::new(),
            ref_images: Vec::new(),
            ref_videos: Vec::new(),
            ref_audios: Vec::new(),
            loras: Vec::new(),
            output_format: default_format(),
            output_name: String::new(),
            bake_modulations: String::new(),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct GpuInfo {
    pub index: i32,
    pub name: String,
    pub vram_total_mib: u64,
    pub vram_free_mib: u64,
    pub source: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SystemInfo {
    pub ram_total_mib: u64,
    pub ram_free_mib: u64,
    pub gpus: Vec<GpuInfo>,
    pub model_disk_free_gib: f64,
    pub output_disk_free_gib: f64,
    pub nvidia_smi: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SubdirCheck {
    pub name: String,
    pub label: String,
    pub present: bool,
    pub hint: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ModelStatus {
    pub dir: String,
    pub exists: bool,
    pub complete: bool,
    pub subdirs: Vec<SubdirCheck>,
    /// Capability flags
    pub cap_t2va: bool,
    pub cap_fl2va: bool,
    pub cap_ref2va: bool,
    pub cap_ref_video: bool,
    pub cap_ref_audio: bool,
    pub size_gib: f64,
    pub file_count: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct RuntimeStatus {
    pub exe_path: String,
    pub resolved_exe: String,
    pub exe_exists: bool,
    pub exe_dir: String,
    pub is_auto: bool,
    pub models: ModelStatus,
    pub runtime_installed: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct HistoryItem {
    pub id: String,
    pub created_at: String,
    pub mode: String,
    pub title: String,
    pub prompt: String,
    pub output_path: String,
    pub output_name: String,
    /// done | failed | canceled
    pub status: String,
    pub exit_code: i32,
    pub elapsed_secs: f64,
    pub width: i32,
    pub height: i32,
    pub frames: i32,
    pub steps: i32,
    pub seed: u64,
    pub file_size: u64,
    pub log_path: String,
    pub cmdline: String,
    pub params: Option<GenerationParams>,
    pub error: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct RunView {
    /// idle | running | done | failed | canceled
    pub status: String,
    pub job_id: String,
    pub mode: String,
    pub title: String,
    pub prompt: String,
    pub started_at: i64,
    pub finished_at: i64,
    pub exit_code: i32,
    pub log_path: String,
    pub output_path: String,
    pub cmdline: String,
    pub stage: String,
    pub progress: f64,
    pub steps_done: i32,
    pub steps_total: i32,
    pub error: String,
    pub log_append: String,
    pub log_offset: u64,
    pub log_len: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct DownloadState {
    pub active: bool,
    pub phase: String,
    pub downloaded: u64,
    pub total: u64,
    pub message: String,
    pub error: String,
    pub done: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ModelDownloadRequest {
    /// Only "ncnn" (the BF16 weights h3-ncnn-vulkan can load).
    pub kind: String,
    /// For kind == "ncnn": t2va | t2va_fl2va | t2va_fl2va_ref2va | full
    pub tier: String,
    /// "modelscope" | "hf-mirror" | "huggingface"
    pub source: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ModelDownloadState {
    pub active: bool,
    /// planning | downloading | done | error | canceled
    pub phase: String,
    pub message: String,
    pub error: String,
    pub done: bool,
    pub canceled: bool,
    pub file: String,
    pub file_index: u32,
    pub file_count: u32,
    /// Overall bytes across the selected files
    pub downloaded: u64,
    pub total: u64,
    pub speed_bps: u64,
    pub dest: String,
    pub source: String,
    pub tier: String,
    pub kind: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct EstimateResult {
    pub ok: bool,
    pub exit_code: i32,
    pub output: String,
    pub cmdline: String,
    pub elapsed_ms: u64,
    pub error: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Bootstrap {
    pub settings: Settings,
    pub runtime: RuntimeStatus,
    pub system: SystemInfo,
    pub history: Vec<HistoryItem>,
    pub run: RunView,
    pub version: String,
}
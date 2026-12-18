//! h3-ncnn-vulkan command line construction.
//! Mirrors the option parsing of nihui/h3-ncnn-vulkan src/main.cpp.

use crate::settings::ascii_path;
use crate::types::GenerationParams;
use std::path::Path;

pub const DEFAULT_STEPS: i32 = 50;
pub const DEFAULT_KV_CACHE: i32 = 6144;
pub const DEFAULT_REF_EDGE: i32 = 2048;
pub const DEFAULT_REF_VIDEO_EDGE: i32 = 768;
pub const MAX_CLIP_FRAMES: i32 = 345;

pub fn normalize_prompt(s: &str) -> String {
    let t = s.replace("\r\n", "\n").replace('\r', "\n");
    let joined: Vec<&str> = t
        .split('\n')
        .map(|l| l.trim_end())
        .filter(|l| !l.trim().is_empty())
        .collect();
    joined.join(" ").trim().to_string()
}

fn valid_dim(v: i32) -> bool {
    v >= 32 && v <= 4096 && v % 32 == 0
}

fn resolve_input(path: &str, use_short: bool) -> Result<String, String> {
    let p = Path::new(path.trim().trim_matches('"'));
    if !p.is_file() {
        return Err(format!("找不到素材文件：{}", p.display()));
    }
    if use_short {
        ascii_path(p)
    } else {
        Ok(p.to_string_lossy().to_string())
    }
}

/// Build the argument vector for h3-ncnn-vulkan.
/// `model_dir` and `output_path` are expected to already be usable paths (ASCII when executing).
pub fn build_args(
    p: &GenerationParams,
    model_dir: &str,
    output_path: &str,
    estimate: bool,
    use_short_paths: bool,
) -> Result<Vec<String>, String> {
    let mode = p.mode.as_str();
    if !matches!(mode, "t2va" | "fl2va" | "ref2va") {
        return Err(format!("未知的工作流：{mode}"));
    }
    if !valid_dim(p.width) || !valid_dim(p.height) {
        return Err("宽高必须是 32 的倍数，范围 32–4096".into());
    }
    if p.steps < 2 || p.steps > 1000 {
        return Err("调度点数 -l 必须在 2–1000 之间".into());
    }
    if p.rough_mode < 0 || p.rough_mode > 3 {
        return Err("rough-mode 只能是 0–3".into());
    }
    if p.kv_cache_mib <= 0 {
        return Err("KV 缓存上限必须大于 0".into());
    }
    if p.gpu < -1 {
        return Err("显卡序号必须 >= -1".into());
    }
    if p.ref_image_short_edge < 32 || p.ref_image_short_edge > 4096 {
        return Err("参考图短边必须在 32–4096 之间".into());
    }
    if p.ref_video_short_edge < 32 || p.ref_video_short_edge > 768 {
        return Err("参考视频短边必须在 32–768 之间".into());
    }
    let bake = !p.bake_modulations.trim().is_empty();
    if bake && !matches!(p.bake_modulations.as_str(), "none" | "video" | "audio" | "both") {
        return Err("调制缓存类型无效".into());
    }

    let prompt = normalize_prompt(&p.prompt);
    if !bake && prompt.is_empty() {
        return Err("请先填写提示词".into());
    }

    let mut args: Vec<String> = Vec::new();
    args.push("-t".into());
    args.push(mode.to_string());

    // Media inputs
    let mut frames_list: Vec<i32> = Vec::new();
    let mut prompt_list: Vec<String> = Vec::new();

    if mode == "t2va" {
        if !p.keyframes.is_empty() || !p.ref_images.is_empty() || !p.ref_videos.is_empty() || !p.ref_audios.is_empty() {
            return Err("文生视频 T2VA 不接受图片/视频/音频输入；请切换到 FL2VA 或 Ref2VA".into());
        }
        frames_list.push(p.frames);
        prompt_list.push(prompt.clone());
    } else if mode == "fl2va" {
        let mut kfs: Vec<String> = Vec::new();
        for k in &p.keyframes {
            if k.trim().is_empty() {
                continue;
            }
            kfs.push(resolve_input(k, use_short_paths)?);
        }
        let audio: Vec<String> = p
            .ref_audios
            .iter()
            .filter(|s| !s.trim().is_empty())
            .map(|s| resolve_input(s, use_short_paths))
            .collect::<Result<Vec<_>, _>>()?;
        if kfs.is_empty() && audio.is_empty() {
            return Err("首尾帧模式 FL2VA 至少需要 1 张关键帧图片（或 1 个参考音频）".into());
        }
        if audio.len() > 1 {
            return Err("FL2VA 只接受 1 个参考音频".into());
        }
        for k in &kfs {
            args.push("-i".into());
            args.push(k.clone());
        }
        if let Some(a) = audio.first() {
            args.push("--reference-audio".into());
            args.push(a.clone());
        }
        if !kfs.is_empty() {
            let seg_count = kfs.len().saturating_sub(1).max(1);
            let mut any_override = false;
            for i in 0..seg_count {
                let seg = p.segments.get(i);
                let f = seg.and_then(|s| s.frames).unwrap_or(p.frames);
                if f < 1 || f > MAX_CLIP_FRAMES {
                    return Err(format!("第 {} 段帧数必须在 1–{MAX_CLIP_FRAMES} 之间", i + 1));
                }
                frames_list.push(f);
                if let Some(s) = seg {
                    if s.prompt.as_deref().map(|x| !x.trim().is_empty()).unwrap_or(false) {
                        any_override = true;
                    }
                }
            }
            if any_override {
                for i in 0..seg_count {
                    let seg_prompt = p
                        .segments
                        .get(i)
                        .and_then(|s| s.prompt.clone())
                        .map(|s| normalize_prompt(&s))
                        .unwrap_or_default();
                    let text = if seg_prompt.is_empty() {
                        prompt.clone()
                    } else {
                        seg_prompt
                    };
                    if text.is_empty() {
                        return Err(format!("第 {} 段缺少提示词", i + 1));
                    }
                    prompt_list.push(text);
                }
            } else {
                prompt_list.push(prompt.clone());
            }
        } else {
            frames_list.push(p.frames);
            prompt_list.push(prompt.clone());
        }
    } else {
        // ref2va
        let imgs: Vec<String> = p
            .ref_images
            .iter()
            .filter(|s| !s.trim().is_empty())
            .map(|s| resolve_input(s, use_short_paths))
            .collect::<Result<Vec<_>, _>>()?;
        let vids: Vec<String> = p
            .ref_videos
            .iter()
            .filter(|s| !s.trim().is_empty())
            .map(|s| resolve_input(s, use_short_paths))
            .collect::<Result<Vec<_>, _>>()?;
        let auds: Vec<String> = p
            .ref_audios
            .iter()
            .filter(|s| !s.trim().is_empty())
            .map(|s| resolve_input(s, use_short_paths))
            .collect::<Result<Vec<_>, _>>()?;
        if imgs.is_empty() && vids.is_empty() && auds.is_empty() {
            return Err("多模态参考 Ref2VA 至少需要 1 个参考素材".into());
        }
        if imgs.len() > 9 || vids.len() > 3 || auds.len() > 3 {
            return Err("Ref2VA 上限：图片 9 张、视频 3 个、音频 3 个".into());
        }
        for i in &imgs {
            args.push("-i".into());
            args.push(i.clone());
        }
        for v in &vids {
            args.push("--reference-video".into());
            args.push(v.clone());
        }
        for a in &auds {
            args.push("--reference-audio".into());
            args.push(a.clone());
        }
        args.push("--reference-short-edge".into());
        args.push(p.ref_image_short_edge.to_string());
        if !vids.is_empty() {
            args.push("--reference-video-short-edge".into());
            args.push(p.ref_video_short_edge.to_string());
        }
        frames_list.push(p.frames);
        prompt_list.push(prompt.clone());
    }

    // Prompts
    for text in &prompt_list {
        if text.trim().is_empty() {
            continue;
        }
        args.push("-p".into());
        args.push(text.clone());
    }

    args.push("-o".into());
    args.push(output_path.to_string());

    args.push("-s".into());
    args.push(format!("{},{}", p.width, p.height));

    for f in &frames_list {
        args.push("-f".into());
        args.push(f.to_string());
    }

    args.push("-l".into());
    args.push(p.steps.to_string());

    args.push("-r".into());
    args.push(p.seed.to_string());

    args.push("-m".into());
    args.push(model_dir.to_string());

    if p.gpu >= 0 {
        args.push("-g".into());
        args.push(p.gpu.to_string());
    }

    // LoRA
    let loras: Vec<_> = p.loras.iter().filter(|l| !l.path.trim().is_empty()).collect();
    for l in &loras {
        let lp = resolve_input(&l.path, use_short_paths)?;
        args.push("--lora".into());
        args.push(lp);
    }
    for l in &loras {
        if (l.scale - 1.0).abs() > 0.0001 || loras.len() > 1 {
            args.push("--lora-scale".into());
            args.push(format!("{}", l.scale));
        }
    }

    if p.rough_mode != 0 {
        args.push("--rough-mode".into());
        args.push(p.rough_mode.to_string());
    }
    if p.kv_cache_mib != DEFAULT_KV_CACHE {
        args.push("--kv-cache-mib".into());
        args.push(p.kv_cache_mib.to_string());
    }
    if p.ram_budget > 0 {
        args.push("--ram-budget".into());
        args.push(p.ram_budget.to_string());
    }
    if p.vram_budget > 0 {
        args.push("--vram-budget".into());
        args.push(p.vram_budget.to_string());
    }
    if bake {
        args.push("--bake-modulations".into());
        args.push(p.bake_modulations.clone());
    }
    if estimate {
        args.push("--estimate-memory".into());
    }
    Ok(args)
}

/// Quote a single argument following Windows CommandLineToArgvW / MSVCRT rules.
pub fn quote_arg(arg: &str) -> String {
    if !arg.is_empty() && !arg.contains([' ', '\t', '"']) {
        return arg.to_string();
    }
    let mut out = String::with_capacity(arg.len() + 2);
    out.push('"');
    let mut backslashes = 0usize;
    for ch in arg.chars() {
        match ch {
            '\\' => backslashes += 1,
            '"' => {
                for _ in 0..(backslashes * 2 + 1) {
                    out.push('\\');
                }
                out.push('"');
                backslashes = 0;
            }
            _ => {
                for _ in 0..backslashes {
                    out.push('\\');
                }
                backslashes = 0;
                out.push(ch);
            }
        }
    }
    for _ in 0..(backslashes * 2) {
        out.push('\\');
    }
    out.push('"');
    out
}

pub fn build_cmdline(exe: &str, args: &[String]) -> String {
    let mut parts: Vec<String> = Vec::with_capacity(args.len() + 1);
    parts.push(quote_arg(exe));
    for a in args {
        parts.push(quote_arg(a));
    }
    parts.join(" ")
}

/// Frames aligned to the VAE clip structure (17*n + 5), 22..=345.
pub fn aligned_frame_options() -> Vec<i32> {
    let mut v = Vec::new();
    let mut f = 22;
    while f <= MAX_CLIP_FRAMES {
        v.push(f);
        f += 17;
    }
    v
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base() -> GenerationParams {
        GenerationParams::default()
    }

    #[test]
    fn t2va_basic() {
        let mut p = base();
        p.prompt = "a red teapot".into();
        let args = build_args(&p, "models/h3", "out.webm", false, false).unwrap();
        assert_eq!(args[0], "-t");
        assert_eq!(args[1], "t2va");
        assert!(args.contains(&"-s".to_string()));
        assert!(args.windows(2).any(|w| w == ["-s", "832,480"]));
        assert!(args.windows(2).any(|w| w == ["-f", "124"]));
        assert!(!args.contains(&"--estimate-memory".to_string()));
    }

    #[test]
    fn estimate_flag() {
        let mut p = base();
        p.prompt = "x".into();
        let args = build_args(&p, "m", "o.webm", true, false).unwrap();
        assert!(args.contains(&"--estimate-memory".to_string()));
    }

    #[test]
    fn empty_prompt_rejected() {
        let p = base();
        assert!(build_args(&p, "m", "o.webm", false, false).is_err());
    }

    #[test]
    fn dims_must_be_multiple_of_32() {
        let mut p = base();
        p.prompt = "x".into();
        p.width = 830;
        assert!(build_args(&p, "m", "o.webm", false, false).is_err());
    }

    #[test]
    fn fl2va_two_keyframes() {
        let mut p = base();
        p.mode = "fl2va".into();
        p.prompt = "go".into();
        p.keyframes = vec!["C:/a.png".into(), "C:/b.png".into()];
        // use existing-check bypass: preview=false still checks file existence. Use estimate? no.
        // We can only test that a missing file is reported.
        let r = build_args(&p, "m", "o.webm", false, false);
        assert!(r.is_err());
    }

    #[test]
    fn ref2va_limits() {
        let mut p = base();
        p.mode = "ref2va".into();
        p.prompt = "x".into();
        p.ref_images = vec!["C:/nope.png".into()];
        assert!(build_args(&p, "m", "o.webm", false, false).is_err());
    }

    #[test]
    fn quote_rules() {
        assert_eq!(quote_arg("abc"), "abc");
        assert_eq!(quote_arg("a b"), "\"a b\"");
        assert_eq!(quote_arg("a\"b"), "\"a\\\"b\"");
        assert_eq!(quote_arg("a\\"), "a\\");
        assert_eq!(quote_arg("a b\\"), "\"a b\\\\\"");
        assert_eq!(quote_arg(""), "\"\"");
    }

    #[test]
    fn aligned_frames() {
        let opts = aligned_frame_options();
        assert_eq!(opts.first(), Some(&22));
        assert_eq!(opts.last(), Some(&345));
        assert!(opts.contains(&124));
        assert_eq!(opts.len(), 20);
    }

    #[test]
    fn rough_mode_opts() {
        let mut p = base();
        p.prompt = "x".into();
        p.rough_mode = 2;
        p.kv_cache_mib = 4096;
        let args = build_args(&p, "m", "o.webm", false, false).unwrap();
        assert!(args.windows(2).any(|w| w == ["--rough-mode", "2"]));
        assert!(args.windows(2).any(|w| w == ["--kv-cache-mib", "4096"]));
    }
}
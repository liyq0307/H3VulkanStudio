//! Hardware detection: RAM, GPUs (via nvidia-smi or the display adapter registry), disk space.

use crate::types::{GpuInfo, SystemInfo};
use crate::winutil;
use std::path::Path;
use std::process::{Command, Stdio};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn hidden_command(program: &str) -> Command {
    let mut cmd = Command::new(program);
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn query_nvidia() -> Option<Vec<GpuInfo>> {
    let out = hidden_command("nvidia-smi")
        .args([
            "--query-gpu=index,name,memory.total,memory.free",
            "--format=csv,noheader,nounits",
        ])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let mut gpus = Vec::new();
    for line in text.lines() {
        let parts: Vec<String> = line.split(',').map(|s| s.trim().to_string()).collect();
        if parts.len() < 4 {
            continue;
        }
        let index = parts[0].parse::<i32>().unwrap_or(gpus.len() as i32);
        let name = parts[1].clone();
        let total = parts[2].parse::<u64>().unwrap_or(0);
        let free = parts[3].parse::<u64>().unwrap_or(0);
        gpus.push(GpuInfo {
            index,
            name,
            vram_total_mib: total,
            vram_free_mib: free,
            source: "nvidia-smi".into(),
        });
    }
    if gpus.is_empty() {
        None
    } else {
        Some(gpus)
    }
}

fn query_adapters_registry() -> Vec<GpuInfo> {
    let script = r#"
$out = @()
try {
  $base = 'HKLM:\SYSTEM\ControlSet001\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}'
  Get-ChildItem $base -ErrorAction SilentlyContinue | Where-Object { $_.PSChildName -match '^\d{4}$' } | ForEach-Object {
    $p = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue
    if ($p.DriverDesc) {
      $vram = 0
      try {
        if ($p.'HardwareInformation.qwMemorySize') { $vram = [int64]$p.'HardwareInformation.qwMemorySize' }
        elseif ($p.'HardwareInformation.MemorySize') {
          $b = $p.'HardwareInformation.MemorySize'
          if ($b -is [byte[]]) { if ($b.Length -ge 8) { $vram = [BitConverter]::ToUInt64($b,0) } elseif ($b.Length -ge 4) { $vram = [BitConverter]::ToUInt32($b,0) } }
          else { $vram = [int64]$b }
        }
      } catch {}
      $out += [pscustomobject]@{ name = [string]$p.DriverDesc; vramMb = [math]::Round($vram / 1MB) }
    }
  }
  if ($out.Count -eq 0) {
    Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | ForEach-Object {
      $out += [pscustomobject]@{ name = [string]$_.Name; vramMb = 0 }
    }
  }
} catch {}
$out | ConvertTo-Json -Compress
"#;
    let out = match hidden_command("powershell")
        .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script])
        .output()
    {
        Ok(o) => o,
        Err(_) => return Vec::new(),
    };
    let text = String::from_utf8_lossy(&out.stdout);
    let text = text.trim();
    if text.is_empty() {
        return Vec::new();
    }
    let val: serde_json::Value = match serde_json::from_str(text) {
        Ok(v) => v,
        Err(_) => return Vec::new(),
    };
    let arr: Vec<serde_json::Value> = match val {
        serde_json::Value::Array(a) => a,
        other => vec![other],
    };
    let mut gpus = Vec::new();
    for (i, item) in arr.iter().enumerate() {
        let name = item
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if name.is_empty() {
            continue;
        }
        let low = name.to_lowercase();
        if low.contains("basic display") || low.contains("basic render") || low.contains("virtual") || low.contains("remote") {
            continue;
        }
        let vram = item.get("vramMb").and_then(|v| v.as_u64()).unwrap_or(0);
        gpus.push(GpuInfo {
            index: i as i32,
            name,
            vram_total_mib: vram,
            vram_free_mib: 0,
            source: "registry".into(),
        });
    }
    gpus
}

pub fn system_info(model_dir: &Path, output_dir: &Path) -> SystemInfo {
    let (total, avail) = winutil::memory_status();
    let mib = |b: u64| b / (1024 * 1024);
    let (mut gpus, nvidia) = match query_nvidia() {
        Some(g) => (g, true),
        None => (query_adapters_registry(), false),
    };
    if gpus.is_empty() {
        gpus = query_adapters_registry();
    }
    let model_free = winutil::disk_free(model_dir)
        .map(|(f, _)| f)
        .unwrap_or(0);
    let output_free = winutil::disk_free(output_dir)
        .map(|(f, _)| f)
        .unwrap_or(0);
    SystemInfo {
        ram_total_mib: mib(total),
        ram_free_mib: mib(avail),
        gpus,
        model_disk_free_gib: model_free as f64 / 1024.0 / 1024.0 / 1024.0,
        output_disk_free_gib: output_free as f64 / 1024.0 / 1024.0 / 1024.0,
        nvidia_smi: nvidia,
    }
}
//! Hardware detection: RAM, GPUs (via nvidia-smi or the display adapter registry), disk space.

use crate::types::{GpuInfo, SystemInfo};
use crate::winutil;
use std::path::Path;
use std::process::{Command, Stdio};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(test)]
mod tests {
    #[test]
    fn vulkan_devices_enumerate() {
        let names = super::vk::device_names();
        println!("vulkan devices: {:?}", names);
        let s = super::system_info(std::path::Path::new("."), std::path::Path::new("."));
        println!("system gpus: {:?}", s.gpus);
        assert!(s.ram_total_mib > 0);
    }
}

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Raw Vulkan loader calls to enumerate physical devices in the exact order
/// `h3-ncnn-vulkan` sees them, so the `-g N` index shown in the UI is correct.
/// (`nvidia-smi` indices only cover NVIDIA cards and do not match Vulkan device
/// order when an integrated GPU is also present.)
#[cfg(windows)]
mod vk {
    use std::ffi::c_void;
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::{FreeLibrary, HMODULE};
    use windows_sys::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};

    const VK_STRUCTURE_TYPE_APPLICATION_INFO: u32 = 0;
    const VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO: u32 = 1;
    const VK_API_VERSION_1_0: u32 = 1 << 22;

    #[repr(C)]
    struct VkApplicationInfo {
        s_type: u32,
        p_next: *const c_void,
        p_application_name: *const u8,
        application_version: u32,
        p_engine_name: *const u8,
        engine_version: u32,
        api_version: u32,
    }

    #[repr(C)]
    struct VkInstanceCreateInfo {
        s_type: u32,
        p_next: *const c_void,
        flags: u32,
        p_application_info: *const VkApplicationInfo,
        enabled_layer_count: u32,
        pp_enabled_layer_names: *const *const u8,
        enabled_extension_count: u32,
        pp_enabled_extension_names: *const *const u8,
    }

    #[repr(C)]
    struct VkPhysicalDeviceProperties {
        api_version: u32,
        driver_version: u32,
        vendor_id: u32,
        device_id: u32,
        device_type: u32,
        device_name: [u8; 256],
        _rest: [u8; 2048],
    }

    type FnCreateInstance = unsafe extern "system" fn(
        *const VkInstanceCreateInfo,
        *const c_void,
        *mut *mut c_void,
    ) -> i32;
    type FnEnumerate =
        unsafe extern "system" fn(*mut c_void, *mut u32, *mut *mut c_void) -> i32;
    type FnGetProps = unsafe extern "system" fn(*mut c_void, *mut VkPhysicalDeviceProperties);
    type FnDestroy = unsafe extern "system" fn(*mut c_void, *const c_void);

    pub fn device_names() -> Vec<String> {
        unsafe {
            let lib_name: Vec<u16> = "vulkan-1.dll\0".encode_utf16().collect();
            let lib: HMODULE = LoadLibraryW(lib_name.as_ptr());
            if lib == 0 {
                return Vec::new();
            }
            let load = |name: &[u8]| -> Option<unsafe extern "system" fn() -> isize> {
                GetProcAddress(lib, name.as_ptr())
            };
            let mut out: Vec<String> = Vec::new();

            'body: {
                let (Some(p_create), Some(p_enum), Some(p_props), Some(p_destroy)) = (
                    load(b"vkCreateInstance\0"),
                    load(b"vkEnumeratePhysicalDevices\0"),
                    load(b"vkGetPhysicalDeviceProperties\0"),
                    load(b"vkDestroyInstance\0"),
                ) else {
                    break 'body;
                };
                let create: FnCreateInstance = std::mem::transmute(p_create);
                let enumerate: FnEnumerate = std::mem::transmute(p_enum);
                let get_props: FnGetProps = std::mem::transmute(p_props);
                let destroy: FnDestroy = std::mem::transmute(p_destroy);

                let app = VkApplicationInfo {
                    s_type: VK_STRUCTURE_TYPE_APPLICATION_INFO,
                    p_next: null(),
                    p_application_name: b"H3Studio\0".as_ptr(),
                    application_version: 1,
                    p_engine_name: b"H3Studio\0".as_ptr(),
                    engine_version: 1,
                    api_version: VK_API_VERSION_1_0,
                };
                let ci = VkInstanceCreateInfo {
                    s_type: VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO,
                    p_next: null(),
                    flags: 0,
                    p_application_info: &app,
                    enabled_layer_count: 0,
                    pp_enabled_layer_names: null(),
                    enabled_extension_count: 0,
                    pp_enabled_extension_names: null(),
                };
                let mut inst: *mut c_void = null_mut();
                if create(&ci, null(), &mut inst) != 0 || inst.is_null() {
                    break 'body;
                }
                let mut count: u32 = 0;
                let r = enumerate(inst, &mut count, null_mut());
                if (r != 0 && r != 5) || count == 0 {
                    destroy(inst, null());
                    break 'body;
                }
                let mut devs: Vec<*mut c_void> = vec![null_mut(); count as usize];
                let r = enumerate(inst, &mut count, devs.as_mut_ptr());
                if r == 0 || r == 5 {
                    for d in devs.iter().take(count as usize) {
                        let mut props: VkPhysicalDeviceProperties = std::mem::zeroed();
                        get_props(*d, &mut props);
                        let len = props
                            .device_name
                            .iter()
                            .position(|&c| c == 0)
                            .unwrap_or(props.device_name.len());
                        let name = String::from_utf8_lossy(&props.device_name[..len]).to_string();
                        if !name.is_empty() {
                            out.push(name);
                        }
                    }
                }
                destroy(inst, null());
            }
            FreeLibrary(lib);
            out
        }
    }
}

#[cfg(not(windows))]
mod vk {
    pub fn device_names() -> Vec<String> {
        Vec::new()
    }
}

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
    // Re-index by the real Vulkan device order (what `-g N` expects) and borrow VRAM
    // figures from the name-matched nvidia-smi / registry entry (integrated GPUs have
    // none, so they stay at 0 and won't be mistaken for a discrete card).
    let vk_names = vk::device_names();
    if !vk_names.is_empty() {
        let mut listed = Vec::with_capacity(vk_names.len());
        for (i, name) in vk_names.iter().enumerate() {
            let lower = name.to_lowercase();
            let hit = gpus
                .iter()
                .find(|g| g.name.to_lowercase() == lower)
                .or_else(|| {
                    gpus.iter().find(|g| {
                        let gl = g.name.to_lowercase();
                        !gl.is_empty() && (lower.contains(&gl) || gl.contains(&lower))
                    })
                });
            listed.push(GpuInfo {
                index: i as i32,
                name: name.clone(),
                vram_total_mib: hit.map(|g| g.vram_total_mib).unwrap_or(0),
                vram_free_mib: hit.map(|g| g.vram_free_mib).unwrap_or(0),
                source: "vulkan".into(),
            });
        }
        gpus = listed;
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
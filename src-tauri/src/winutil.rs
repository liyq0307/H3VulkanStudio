//! Windows specific process / memory helpers.

use std::path::Path;

#[cfg(windows)]
mod win {
    use std::ffi::{c_void, OsStr};
    use std::os::windows::ffi::OsStrExt;
    use std::path::Path;
    use windows_sys::Win32::Foundation::{
        CloseHandle, GetLastError, GENERIC_READ, GENERIC_WRITE, HANDLE, INVALID_HANDLE_VALUE,
    };
    use windows_sys::Win32::Security::SECURITY_ATTRIBUTES;
    use windows_sys::Win32::Storage::FileSystem::{
        CreateFileW, GetDiskFreeSpaceExW, GetShortPathNameW, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL,
        FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING,
    };
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, TerminateJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    use windows_sys::Win32::System::Threading::{
        CreateProcessW, GetExitCodeProcess, WaitForSingleObject, CREATE_NO_WINDOW, INFINITE,
        PROCESS_INFORMATION, STARTF_USESTDHANDLES, STARTUPINFOW,
    };

    fn wide(s: &str) -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
    }

    pub fn short_path(p: &Path) -> Option<String> {
        let w = wide(&p.to_string_lossy());
        let mut buf = vec![0u16; 1024];
        let n = unsafe { GetShortPathNameW(w.as_ptr(), buf.as_mut_ptr(), buf.len() as u32) };
        if n == 0 || (n as usize) > buf.len() {
            return None;
        }
        Some(String::from_utf16_lossy(&buf[..(n as usize - 1)]))
    }

    pub fn memory_status() -> (u64, u64) {
        let mut st: MEMORYSTATUSEX = unsafe { std::mem::zeroed() };
        st.dwLength = std::mem::size_of::<MEMORYSTATUSEX>() as u32;
        let ok = unsafe { GlobalMemoryStatusEx(&mut st) };
        if ok == 0 {
            return (0, 0);
        }
        (st.ullTotalPhys, st.ullAvailPhys)
    }

    pub fn disk_free(path: &Path) -> Option<(u64, u64)> {
        let mut probe = path.to_path_buf();
        while !probe.exists() {
            match probe.parent() {
                Some(p) if p != probe => probe = p.to_path_buf(),
                _ => break,
            }
        }
        let w = wide(&probe.to_string_lossy());
        let mut free_avail: u64 = 0;
        let mut total: u64 = 0;
        let mut total_free: u64 = 0;
        let ok = unsafe {
            GetDiskFreeSpaceExW(
                w.as_ptr(),
                &mut free_avail as *mut u64,
                &mut total as *mut u64,
                &mut total_free as *mut u64,
            )
        };
        if ok == 0 {
            None
        } else {
            Some((free_avail, total))
        }
    }

    /// Spawn a process with a Unicode (UTF-16) command line, stdout+stderr redirected to
    /// `log_path`, killed with its job on close.
    ///
    /// Must use `CreateProcessW`: h3-ncnn-vulkan is built with a narrow `main()` and receives
    /// argv in the system ANSI code page (GBK on zh-CN). Passing UTF-8 bytes through
    /// `CreateProcessA` makes Windows decode those bytes as ANSI, which mangles non-ASCII
    /// characters (e.g. Chinese prompts) and can swallow following delimiters, shifting
    /// arguments so flags like `-o` end up inside the prompt token.
    pub fn spawn_process(
        exe_ascii: &str,
        cmdline_utf8: &str,
        cwd_ascii: &str,
        log_path: &Path,
    ) -> Result<(isize, isize), String> {
        if !exe_ascii.is_ascii() {
            return Err("h3-ncnn-vulkan.exe 路径必须为纯 ASCII（或使用 8.3 短名）".into());
        }
        let log_w = wide(&log_path.to_string_lossy());
        let mut sa = SECURITY_ATTRIBUTES {
            nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: std::ptr::null_mut(),
            bInheritHandle: 1,
        };
        let hlog: HANDLE = unsafe {
            CreateFileW(
                log_w.as_ptr(),
                GENERIC_WRITE,
                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                &mut sa,
                CREATE_ALWAYS,
                FILE_ATTRIBUTE_NORMAL,
                0,
            )
        };
        if hlog == INVALID_HANDLE_VALUE {
            let e = unsafe { GetLastError() };
            return Err(format!("无法创建运行日志文件（错误码 {e}）"));
        }

        let nul_w = wide("NUL");
        let hnul: HANDLE = unsafe {
            CreateFileW(
                nul_w.as_ptr(),
                GENERIC_READ,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                &mut sa,
                OPEN_EXISTING,
                FILE_ATTRIBUTE_NORMAL,
                0,
            )
        };

        let mut si: STARTUPINFOW = unsafe { std::mem::zeroed() };
        si.cb = std::mem::size_of::<STARTUPINFOW>() as u32;
        si.dwFlags = STARTF_USESTDHANDLES;
        si.hStdOutput = hlog;
        si.hStdError = hlog;
        si.hStdInput = if hnul == INVALID_HANDLE_VALUE { 0 } else { hnul };

        let mut pi: PROCESS_INFORMATION = unsafe { std::mem::zeroed() };
        let app = wide(exe_ascii);
        // CreateProcessW may write to the command-line buffer.
        let mut cmd = wide(cmdline_utf8);
        let cwd = wide(cwd_ascii);

        let ok = unsafe {
            CreateProcessW(
                app.as_ptr(),
                cmd.as_mut_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                1,
                CREATE_NO_WINDOW,
                std::ptr::null::<c_void>(),
                cwd.as_ptr(),
                &si,
                &mut pi,
            )
        };
        unsafe {
            CloseHandle(hlog);
            if hnul != INVALID_HANDLE_VALUE {
                CloseHandle(hnul);
            }
        }
        if ok == 0 {
            let e = std::io::Error::last_os_error();
            return Err(format!("启动 h3-ncnn-vulkan 失败: {e}"));
        }

        let job = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
        if job != 0 {
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION =
                unsafe { std::mem::zeroed() };
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            unsafe {
                SetInformationJobObject(
                    job,
                    JobObjectExtendedLimitInformation,
                    &info as *const _ as *const c_void,
                    std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                );
                AssignProcessToJobObject(job, pi.hProcess);
            }
        }
        unsafe {
            CloseHandle(pi.hThread);
        }
        Ok((pi.hProcess as isize, job as isize))
    }

    pub fn wait_process(process: isize) -> i32 {
        let h = process as HANDLE;
        unsafe {
            WaitForSingleObject(h, INFINITE);
            let mut code: u32 = 0;
            if GetExitCodeProcess(h, &mut code) != 0 {
                code as i32
            } else {
                -1
            }
        }
    }

    pub fn last_exit_code(process: isize) -> i32 {
        let h = process as HANDLE;
        unsafe {
            let mut code: u32 = 0;
            if GetExitCodeProcess(h, &mut code) != 0 {
                code as i32
            } else {
                -1
            }
        }
    }

    pub fn wait_process_timeout(process: isize, ms: u32) -> bool {
        let h = process as HANDLE;
        let r = unsafe { WaitForSingleObject(h, ms) };
        r == 0
    }

    pub fn terminate(process: isize, job: isize) {
        unsafe {
            if job != 0 {
                TerminateJobObject(job as HANDLE, 1);
            } else if process != 0 {
                windows_sys::Win32::System::Threading::TerminateProcess(process as HANDLE, 1);
            }
        }
    }

    pub fn close(handle: isize) {
        if handle != 0 {
            unsafe {
                CloseHandle(handle as HANDLE);
            }
        }
    }

    /// 把子进程的工作集（Working Set）裁剪到最小：h3-ncnn-vulkan 的磁盘分页模式会把
    /// 权重临时文件整块 mmap 进内存，脏页在写回完成前会一直计入进程工作集，导致物理内存
    /// 被吃满。裁剪后这些页转入系统文件缓存（standby），既保留可快速重读的缓存，又能被
    /// 系统在需要时随时回收，不会把内存撑爆。
    pub fn trim_working_set(process: isize) {
        if process != 0 {
            unsafe {
                windows_sys::Win32::System::Threading::SetProcessWorkingSetSize(
                    process as HANDLE,
                    usize::MAX,
                    usize::MAX,
                );
            }
        }
    }

    /// 在调用线程上开启/关闭「阻止系统自动睡眠」（ES_CONTINUOUS | ES_SYSTEM_REQUIRED）。
    /// 线程退出后系统自动失效，所以放在 run_waiter 线程里配对调用即可。
    pub fn prevent_sleep(on: bool) {
        use windows_sys::Win32::System::Power::{
            SetThreadExecutionState, ES_CONTINUOUS, ES_SYSTEM_REQUIRED,
        };
        unsafe {
            if on {
                SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED);
            } else {
                SetThreadExecutionState(ES_CONTINUOUS);
            }
        }
    }
}

#[cfg(windows)]
pub use win::*;

#[cfg(not(windows))]
mod stub {
    use std::path::Path;
    pub fn short_path(_p: &Path) -> Option<String> {
        None
    }
    pub fn memory_status() -> (u64, u64) {
        (0, 0)
    }
    pub fn disk_free(_p: &Path) -> Option<(u64, u64)> {
        None
    }
    pub fn spawn_process(
        _exe: &str,
        _cmd: &str,
        _cwd: &str,
        _log: &Path,
    ) -> Result<(isize, isize), String> {
        Err("仅支持 Windows".into())
    }
    pub fn wait_process(_p: isize) -> i32 {
        -1
    }
    pub fn last_exit_code(_p: isize) -> i32 {
        -1
    }
    pub fn wait_process_timeout(_p: isize, _ms: u32) -> bool {
        true
    }
    pub fn trim_working_set(_p: isize) {}
    pub fn prevent_sleep(_on: bool) {}
    pub fn terminate(_p: isize, _j: isize) {}
    pub fn close(_h: isize) {}
}

#[cfg(not(windows))]
pub use stub::*;

#[allow(dead_code)]
pub fn _touch(_p: &Path) {}
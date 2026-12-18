pub mod cli;
pub mod commands;
pub mod gpu;
pub mod history;
pub mod installer;
pub mod model_dl;
pub mod runner;
pub mod settings;
pub mod types;
pub mod winutil;

use runner::{AppState, DataState, RunSlot};
use settings::{AppPaths, load_settings};
use std::sync::{Arc, Mutex};
use tauri::Manager;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let config_dir = app.path().app_config_dir()?;
            let app_data_dir = app.path().app_data_dir()?;
            let _ = std::fs::create_dir_all(&config_dir);
            let _ = std::fs::create_dir_all(&app_data_dir);

            let settings = load_settings(&config_dir.join("settings.json"));
            let paths = AppPaths::new(config_dir.clone(), app_data_dir.clone(), &settings);
            paths.ensure_dirs();
            let _ = settings::save_settings(&paths.settings_file, &settings);
            let hist = history::load(&paths.history_file);

            let state = Arc::new(AppState {
                data: Mutex::new(DataState {
                    settings,
                    paths: paths.clone(),
                    history: hist,
                    run: RunSlot::default(),
                    download: Default::default(),
                    model_dl: Default::default(),
                    sys_cache: None,
                }),
                model_cancel: std::sync::atomic::AtomicBool::new(false),
            });

            let scope = app.asset_protocol_scope();
            let _ = scope.allow_directory(&paths.output_dir, true);
            let _ = scope.allow_directory(&paths.app_data_dir, true);
            let _ = scope.allow_directory(&paths.runtime_dir, true);

            app.manage(state);

            if let Some(win) = app.get_webview_window("main") {
                if let Ok(Some(mon)) = win.current_monitor() {
                    let sf = mon.scale_factor();
                    let area = mon.work_area();
                    let avail_w = area.size.width as f64 / sf - 32.0;
                    let avail_h = area.size.height as f64 / sf - 48.0;
                    let width = 1380.0_f64.min(avail_w.max(1000.0));
                    let height = 880.0_f64.min(avail_h.max(640.0));
                    let _ = win.set_size(tauri::LogicalSize::new(width, height));
                    let _ = win.center();
                }
                let handle = app.handle().clone();
                win.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { .. } = event {
                        if let Some(st) = handle.try_state::<Arc<AppState>>() {
                            runner::shutdown_now(st.inner());
                        }
                    }
                });
                let _ = win.set_focus();
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_bootstrap,
            commands::get_runtime,
            commands::get_system_info,
            commands::update_settings,
            commands::pick_file,
            commands::pick_files,
            commands::pick_folder,
            commands::allow_paths,
            commands::preview_command,
            commands::start_generation,
            commands::cancel_run,
            commands::get_run_state,
            commands::estimate_memory,
            commands::list_history,
            commands::remove_history,
            commands::clear_history,
            commands::reveal_path,
            commands::open_output_dir,
            commands::open_url,
            commands::get_download_state,
            commands::start_runtime_download,
            commands::default_runtime_url,
            commands::get_model_download_state,
            commands::start_model_download,
            commands::cancel_model_download,
            commands::shutdown_child,
        ])
        .build(tauri::generate_context!())
        .expect("error while building H3 Studio")
        .run(|app_handle, event| match event {
            tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit => {
                if let Some(st) = app_handle.try_state::<Arc<AppState>>() {
                    runner::shutdown_now(st.inner());
                }
            }
            _ => {}
        });
}
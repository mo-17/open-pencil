// Tauri deserializes a command's arguments and hands it managed state by value, so a command
// cannot borrow them; plain functions take references.
#![expect(
    clippy::needless_pass_by_value,
    reason = "Tauri commands take their arguments and state by value"
)]

mod acp_environment;
mod agents;
mod ai_window;
mod aliyun_drive;
#[cfg(test)]
mod app_commands;
mod backend_automation_idempotency_cas;
mod backend_backfill_inspection_subject;
mod backend_cas_ledger_install;
#[cfg(test)]
#[path = "../build_support/backend_compiler_sidecar_pin.rs"]
mod backend_compiler_sidecar_pin_build_support;
mod backend_locked_high_water_capture;
mod backend_operation_journal;
mod backend_receipt_zero_initializer;
mod backend_source_ledger_admission;
mod backend_source_ledger_receipt_verifier;
mod baidu_netdisk;
mod codepen;
mod capabilities;
mod credentials;
mod explicit_sync;
mod files;
mod fonts;
mod google_drive;
mod host;
mod icons;
mod launch;
mod menu;
mod motion_export;
mod network;
#[cfg(target_os = "linux")]
mod pinch;
mod onedrive;
mod preview_window;
mod source_export;
mod supabase_backfill_fixed_read;
mod supabase_database_read_credentials;
mod supabase_management;
mod system;
mod updates;

use acp_environment::acp_process_environment;
use ai_window::{
    close_ai_window, focus_ai_editor_window, get_ai_window_latest_payload, open_ai_window,
    send_ai_window_intent, set_ai_window_always_on_top, update_ai_window, AIWindowState,
};
use aliyun_drive::{
    aliyun_drive_oauth_authorize, aliyun_drive_oauth_cancel, aliyun_drive_oauth_refresh,
    aliyun_drive_transfer, AliyunDriveOAuthOperations, AliyunDriveTransferAuthorizations,
};
use baidu_netdisk::{
    baidu_netdisk_oauth_authorize, baidu_netdisk_oauth_cancel, baidu_netdisk_oauth_refresh,
    baidu_netdisk_transfer, BaiduNetdiskOAuthOperations, BaiduNetdiskTransferAuthorizations,
};
use codepen::{cleanup_stale_codepen_files, fetch_codepen_sources, open_codepen_prefill};
#[cfg(feature = "native-test")]
use credentials::parse_native_test_profile;
use capabilities::DesktopCapabilities;
use credentials::{
    credential_access_paused, credential_read, credential_remove, credential_retry_access,
    credential_status, credential_store_availability, credential_write, CredentialVault,
};
use fonts::{family_font_files, font_files, read_font_file};
use google_drive::{
    google_drive_oauth_authorize, google_drive_oauth_cancel, google_drive_oauth_refresh,
    google_drive_oauth_revoke, google_drive_transfer, GoogleDriveOAuthOperations,
};
use motion_export::write_motion_export_noclobber;
use onedrive::{
    onedrive_oauth_authorize, onedrive_oauth_cancel, onedrive_oauth_refresh, onedrive_transfer,
    OneDriveOAuthOperations, OneDriveTransferAuthorizations,
};
use preview_window::{
    close_preview_window, focus_preview_editor_window, get_preview_window_latest_payload,
    open_preview_window, send_preview_window_intent, set_preview_window_always_on_top,
    update_preview_window, PreviewWindowState,
};
use source_export::commit_source_export_file;
use supabase_database_read_credentials::{
    supabase_database_read_credential_clear_v1, supabase_database_read_credential_replace_v1,
    supabase_database_read_credential_status_v1,
};
use supabase_management::supabase_management_inspect_pg_catalog_v1;

use launch::args;
use menu::events::handle_menu_event;
use menu::{
    install_app_menu, native_menu_checked, set_native_menu_checked, set_native_menu_disabled,
    set_native_menu_features, NativeMenuInputs, NativeMenuState,
};
use network::http::{cancel_http_request, proxy_http_request, ProxyHttpRequests};
use std::sync::Mutex;
#[cfg(target_os = "macos")]
use system::window::show_main_window;
use tauri::{Emitter, Manager};

/// A package that runs no host programs finds an MCP server the person runs through its
/// discovery file, so the editor may read it there. Elsewhere it holds the server's own token,
/// which the app keeps from the editor (`host::mcp`).
fn discovery_for_sandbox<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    capabilities: &DesktopCapabilities,
) {
    use tauri_plugin_fs::FsExt;
    if capabilities.host_processes {
        return;
    }
    let paths = [
        app.path()
            .home_dir()
            .ok()
            .map(|home| home.join("Library/Application Support/OpenPencil/mcp.json")),
        app.path()
            .local_data_dir()
            .ok()
            .map(|dir| dir.join("OpenPencil/mcp.json")),
        app.path()
            .runtime_dir()
            .ok()
            .map(|dir| dir.join("openpencil/mcp.json")),
        app.path()
            .home_dir()
            .ok()
            .map(|home| home.join(".openpencil/mcp.json")),
    ];
    for path in paths.into_iter().flatten() {
        let _ = app.fs_scope().allow_file(path);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
#[expect(
    clippy::expect_used,
    reason = "the app cannot start without its Tauri runtime"
)]
pub fn run() {
    // A launcher may select an installed runtime (for example an NVM bin) that
    // is absent from the login shell. Retain it after fixing the shell PATH.
    let inherited_path = std::env::var("PATH").unwrap_or_default();
    // Before anything starts GTK or EGL, which read the variable once: WebKitGTK before 2.54.2
    // crashes on Wayland with NVIDIA otherwise (`explicit_sync`).
    #[cfg(target_os = "linux")]
    explicit_sync::disable_nvidia_explicit_sync();

    let capabilities = DesktopCapabilities::from_env();
    // Both only help find host programs; a sandbox that cannot run them has no use for
    // the login shell `fix_path_env` starts.
    if capabilities.host_processes {
        let _ = fix_path_env::fix();
        agents::path::augment_process_path_from(&inherited_path);
    }

    let mut builder = tauri::Builder::default();

    if capabilities.self_update {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }

    #[cfg(feature = "native-test")]
    {
        builder = builder
            .manage(system::opener::OpenedExternalUrls::default())
            .plugin(tauri_plugin_wdio_webdriver::init());
    }

    #[cfg(all(
        any(target_os = "macos", windows, target_os = "linux"),
        not(feature = "native-test")
    ))]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            launch::queue_deep_links(app, &args::deep_links_from_args(&args));
            launch::queue_open_paths(
                app,
                args::open_paths_from_args(args, std::path::Path::new(&cwd)),
            );
        }));
    }

    #[cfg(debug_assertions)]
    {
        builder = builder
            .plugin(tauri_plugin_mcp_bridge::init())
            .plugin(tauri_plugin_webdriver_automation::init());
    }
    builder = builder.plugin(tauri_plugin_deep_link::init());

    #[cfg(target_os = "macos")]
    {
        builder = builder
            .on_web_content_process_terminate(system::window::reload_after_page_process_ended);
    }

    builder
        .manage(capabilities)
        .manage(launch::PendingOpen::default())
        .manage(AliyunDriveOAuthOperations::default())
        .manage(AliyunDriveTransferAuthorizations::default())
        .manage(BaiduNetdiskOAuthOperations::default())
        .manage(BaiduNetdiskTransferAuthorizations::default())
        .manage(GoogleDriveOAuthOperations::default())
        .manage(OneDriveOAuthOperations::default())
        .manage(OneDriveTransferAuthorizations::default())
        .manage(AIWindowState::default())
        .manage(PreviewWindowState::default())
        .manage(ProxyHttpRequests::default())
        .manage(network::oauth::ChatGPTOAuthLoopback::default())
        .manage(launch::PendingRooms::default())
        .manage(NativeMenuState(Mutex::new(NativeMenuInputs::default())))
        .manage(launch::PendingCloudLinks::default())
        .manage(host::HostProcesses::default())
        .manage(files::grants::FileGrants::default())
        .manage(host::permission::Permissions::default())
        // A reload starts the editor afresh: the programs the old page started go with it.
        .on_page_load(|webview, payload| {
            if webview.label() == "main"
                && payload.event() == tauri::webview::PageLoadEvent::Started
            {
                let app = webview.app_handle();
                app.state::<host::HostProcesses>().stop_all(app, true);
            }
        })
        .invoke_handler(tauri::generate_handler![
            agents::lookup::agent_lookup,
            acp_process_environment,
            aliyun_drive_oauth_authorize,
            aliyun_drive_oauth_cancel,
            aliyun_drive_oauth_refresh,
            aliyun_drive_transfer,
            baidu_netdisk_oauth_authorize,
            baidu_netdisk_oauth_cancel,
            baidu_netdisk_oauth_refresh,
            baidu_netdisk_transfer,
            files::fig::build_fig_file,
            close_ai_window,
            agents::lookup::agent_workspace,
            host::host_start,
            host::host_write,
            host::host_kill,
            host::mcp_tokens,
            host::permission::permission_questions,
            host::permission::permission_answer,
            files::fig::compress_fig_canvas,
            files::grants::allow_save_partial,
            files::grants::read_document_asset,
            #[cfg(feature = "native-test")]
            files::grants::native_test_allow_file,
            network::oauth::chatgpt_oauth_listen,
            network::oauth::chatgpt_oauth_wait,
            network::oauth::chatgpt_oauth_cancel,
            network::page::render_web_page,
            network::page::cancel_web_page_render,
            credential_read,
            credential_access_paused,
            credential_retry_access,
            credential_remove,
            credential_status,
            credential_store_availability,
            credential_write,
            commit_source_export_file,
            fetch_codepen_sources,
            google_drive_oauth_authorize,
            google_drive_oauth_cancel,
            google_drive_oauth_refresh,
            google_drive_oauth_revoke,
            google_drive_transfer,
            onedrive_oauth_authorize,
            onedrive_oauth_cancel,
            onedrive_oauth_refresh,
            onedrive_transfer,
            close_preview_window,
            focus_ai_editor_window,
            focus_preview_editor_window,
            get_ai_window_latest_payload,
            get_preview_window_latest_payload,
            agents::mcp::mcp_lookup,
            agents::skills::skill_folders,
            agents::skills::project_skill_folders,
            agents::skills::skill_folder_file,
            #[cfg(feature = "native-test")]
            launch::native_test_open_deep_link,
            system::opener::open_external_url,
            system::windows::open_updater_window,
            #[cfg(windows)]
            system::snap_layouts::set_maximize_button_bounds,
            #[cfg(feature = "native-test")]
            system::opener::take_native_test_opened_urls,
            launch::paths::path_matches_suffix,
            font_files,
            family_font_files,
            read_font_file,
            icons::sf_symbols_catalogue,
            icons::sf_symbols_render,
            proxy_http_request,
            cancel_http_request,
            files::recent::missing_recent_files,
            files::recent::set_recent_files,
            set_native_menu_features,
            set_native_menu_disabled,
            native_menu_checked,
            open_ai_window,
            open_codepen_prefill,
            open_preview_window,
            send_ai_window_intent,
            send_preview_window_intent,
            set_ai_window_always_on_top,
            set_preview_window_always_on_top,
            supabase_database_read_credential_clear_v1,
            supabase_database_read_credential_replace_v1,
            supabase_database_read_credential_status_v1,
            supabase_management_inspect_pg_catalog_v1,
            update_ai_window,
            update_preview_window,
            write_motion_export_noclobber,
            set_native_menu_checked,
            launch::take_pending_open,
            launch::take_pending_rooms,
            system::env::sharing_disabled_by_env,
            system::crash::take_last_panic,
            updates::check_for_update,
            launch::take_pending_cloud_links,
            system::env::webview_version
        ])
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_os::init())
        .on_menu_event(|app, event| {
            handle_menu_event(app, event.id().0.as_str());
        })
        .setup(move |app| {
            capabilities.grant_lowcode_host(app.handle())?;
            // Before the grants are kept, so the next launch, which may run the server itself,
            // does not give the editor the discovery file.
            discovery_for_sandbox(app.handle(), &capabilities);
            // Before the main window exists, so the files it reopens are reachable.
            files::grants::restore(app.handle());

            #[cfg(feature = "native-test")]
            let native_test_profile = parse_native_test_profile(std::env::args_os().skip(1))
                .expect(
                    "invalid or duplicate --e2e-profile; expected 1-64 ASCII letters, digits, '-' or '_'",
                );
            #[cfg(feature = "native-test")]
            let credential_vault = app
                .path()
                .app_local_data_dir()
                .map(|app_data_dir| {
                    CredentialVault::new_for_native_test(app_data_dir, &native_test_profile)
                })
                .unwrap_or_else(|_| CredentialVault::unavailable());
            #[cfg(not(feature = "native-test"))]
            let credential_vault = app
                .path()
                .app_local_data_dir()
                .map(CredentialVault::new)
                .unwrap_or_else(|_| CredentialVault::unavailable());
            app.manage(credential_vault);
            cleanup_stale_codepen_files();
            // Panics from here on are kept for the next launch to offer as a report.
            if let Ok(directory) = app.path().app_data_dir() {
                system::crash::install_panic_hook(
                    directory,
                    app.package_info().version.to_string(),
                );
            }

            // The main window is built here rather than from the config alone, so that pages it
            // opens with `window.open` reach the system browser.
            let main = app
                .config()
                .app
                .windows
                .first()
                .cloned()
                .ok_or("the main window is not configured")?;
            let builder = tauri::WebviewWindowBuilder::from_config(app.handle(), &main)?
                .initialization_script(capabilities.init_script())
                .on_new_window(system::opener::open_new_window_externally(
                    app.handle().clone(),
                ));
            // On macOS the tab bar is the title bar: the page runs under it and the traffic
            // lights sit centred in the bar's 38 px row (`src/app/shell/title-bar`). The y
            // is not their top or centre: tao makes AppKit's title-bar container 14 + y tall and
            // the buttons stay about 9 pt above its bottom, so their centre lands near y - 2.25.
            #[cfg(target_os = "macos")]
            let builder = builder
                .title_bar_style(tauri::TitleBarStyle::Overlay)
                .hidden_title(true)
                .traffic_light_position(tauri::LogicalPosition::new(14.0, 21.0));
            // On Windows it is too, ending in the page's own window buttons; Linux keeps the
            // window manager's decorations until the page's setting removes them.
            #[cfg(windows)]
            let builder = builder.decorations(false);
            let window = builder.build()?;
            #[cfg(windows)]
            app.manage(system::snap_layouts::SnapLayouts::default());
            #[cfg(target_os = "linux")]
            pinch::install(&window)?;
            fonts::watch::start(app.handle(), &window);

            launch::queue_open_paths(app.handle(), args::startup_open_paths());

            use tauri_plugin_deep_link::DeepLinkExt;
            // On macOS the plugin turns `RunEvent::Opened` into this callback, so every
            // link that arrives while the app runs is handled here; the cold-start link
            // arrives before this closure and is drained from `current` below. The
            // `Opened` arm further down keeps handling file URLs.
            let handle = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                launch::queue_deep_links(&handle, &event.urls());
            });
            #[cfg(any(windows, target_os = "linux"))]
            {
                if let Err(error) = app.deep_link().register_all() {
                    eprintln!("[deep-link] register_all failed: {error}");
                }
            }
            // Every desktop platform can deliver the launch link before this closure
            // runs, which means before the listener above exists, and the plugin's
            // `deep-link://new-url` emit then reaches nobody:
            //
            // - Windows / Linux: the link is argv, and the plugin parses it in its own
            //   setup (`handle_cli_arguments`).
            // - macOS: AppKit delivers the GetURL event *before* the app's setup. Traced
            //   on a cold `open openpencil://…`: `RunEvent::Opened` at T+0.085 s, this
            //   closure at T+0.342 s, and `on_open_url` never fired.
            //
            // In all three cases the URL survives only in the plugin's `current`, so it
            // is read here. No link can be queued twice: `RunEvent::Opened` is dispatched
            // on the main thread, the same thread this closure runs on, so a link cannot
            // arrive between the registration above and this read — anything later goes
            // to `on_open_url` and is no longer in `current` by the time it is read.
            if let Ok(Some(urls)) = app.deep_link().get_current() {
                launch::queue_deep_links(app.handle(), &urls);
            }

            Ok(install_app_menu(
                app.handle(),
                &NativeMenuInputs::default(),
            )?)
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_app, event| match event {
            tauri::RunEvent::ExitRequested {
                api, code: None, ..
            } if !_app.webview_windows().is_empty() => {
                api.prevent_exit();
                // The frontend asks about unsaved documents and exits when they agree.
                let _ = _app.emit("menu-event", "quit");
            }
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Opened { urls } => {
                let paths = urls
                    .into_iter()
                    .filter_map(|url| url.to_file_path().ok())
                    .filter_map(|path| args::file_association_path(&path))
                    .collect();
                launch::queue_open_paths(_app, paths);
            }
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen {
                has_visible_windows: false,
                ..
            } => show_main_window(_app),
            tauri::RunEvent::Exit => _app.state::<host::HostProcesses>().stop_all(_app, false),
            _ => {}
        });
}

#[cfg(test)]
mod tests {
    use super::*;
    use agents::path::{augment_path, augment_startup_path};
    use launch::args::deep_links_from_args;
    use launch::links as deep_link;
    use std::path::PathBuf;

    #[test]
    fn second_launch_arguments_preserve_the_room_fragment() {
        const ROOM: &str = "abcdefghijklmnopqrstuvwxyz012345";
        const KEY: &str = "0123456789abcdefghijklmnopqrstuvwxyz0123456789ab";
        let args = vec![
            "open-pencil".to_string(),
            "untitled.fig".to_string(),
            format!("openpencil://join?room={ROOM}#k={KEY}"),
        ];
        let links = deep_links_from_args(&args);
        assert_eq!(links.len(), 1);
        let deep_link::DeepLink::Join(join) = deep_link::parse_deep_link(&links[0]).unwrap() else {
            panic!("Expected a room invitation");
        };
        assert_eq!(join.into_room_input(), format!("{ROOM}#k={KEY}"));
    }

    #[test]
    fn augment_path_appends_missing_candidates_once() {
        let current_dir = std::env::temp_dir();
        let appended_dir = std::env::temp_dir().join("open-pencil-appended");
        std::fs::create_dir_all(&appended_dir).expect("create candidate dir");

        let current =
            std::env::join_paths([PathBuf::from("/open-pencil-first"), current_dir.clone()])
                .expect("join path list");
        let candidates = vec![current_dir.clone(), appended_dir.clone()];
        let entries: Vec<PathBuf> =
            std::env::split_paths(&augment_path(&current.to_string_lossy(), &candidates)).collect();

        // Existing entries keep their order and the missing candidate is
        // appended once, at the end.
        assert_eq!(
            entries,
            vec![
                PathBuf::from("/open-pencil-first"),
                current_dir,
                appended_dir.clone(),
            ]
        );

        let _ = std::fs::remove_dir(&appended_dir);
    }

    #[test]
    fn augment_path_ignores_candidates_that_do_not_exist() {
        let current =
            std::env::join_paths([PathBuf::from("/open-pencil-only")]).expect("join path list");
        let augmented = augment_path(
            &current.to_string_lossy(),
            &[PathBuf::from("/open-pencil-nonexistent")],
        );

        assert!(!augmented.contains("nonexistent"));
    }

    #[test]
    fn augment_path_keeps_an_existing_path_when_nothing_changes() {
        let current = std::env::var("PATH").unwrap_or_default();
        let augmented = augment_path(&current, &[]);
        assert_eq!(augmented, current);
    }

    #[test]
    fn augment_startup_path_keeps_login_and_inherited_dirs_without_duplicates() {
        let fixture = tempfile::tempdir().expect("create path fixture");
        let login_dir = fixture.path().join("login-bin");
        let inherited_dir = fixture.path().join("caller-selected-bin");
        let candidate_dir = fixture.path().join("candidate-bin");
        for directory in [&login_dir, &inherited_dir, &candidate_dir] {
            std::fs::create_dir(directory).expect("create existing bin directory");
        }
        let login = std::env::join_paths([&login_dir]).expect("join login path");
        let inherited = std::env::join_paths([&inherited_dir, &login_dir, &inherited_dir])
            .expect("join inherited path");
        let next = augment_startup_path(
            &login.to_string_lossy(),
            &inherited.to_string_lossy(),
            &[
                inherited_dir.clone(),
                candidate_dir.clone(),
                candidate_dir.clone(),
            ],
        );
        let entries: Vec<PathBuf> = std::env::split_paths(&next).collect();
        assert_eq!(entries, vec![login_dir, inherited_dir, candidate_dir]);
    }

    #[test]
    fn augment_startup_path_does_not_append_missing_or_empty_inherited_dirs() {
        let fixture = tempfile::tempdir().expect("create path fixture");
        let login = std::env::join_paths([fixture.path()]).expect("join login path");
        let inherited = std::env::join_paths([fixture.path().join("not-installed")])
            .expect("join missing inherited path");
        assert_eq!(
            augment_startup_path(&login.to_string_lossy(), &inherited.to_string_lossy(), &[]),
            login.to_string_lossy()
        );
        assert_eq!(
            augment_startup_path(&login.to_string_lossy(), "", &[]),
            login.to_string_lossy()
        );
    }
}

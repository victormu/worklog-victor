mod invoice;
mod store;
mod sync;

use chrono::NaiveDate;
use serde::Serialize;
use std::path::PathBuf;
use std::sync::Mutex;
use store::Data;
use sync::SyncConfig;
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};

struct AppState {
    path: PathBuf,
    data: Mutex<Data>,
    vibrancy: bool,
    sync_path: PathBuf,
    sync: Mutex<SyncConfig>,
}

#[derive(Serialize, Clone)]
struct SyncStatus {
    ok: bool,
    message: String,
}

fn emit_status(app: &AppHandle, ok: bool, message: impl Into<String>) {
    let _ = app.emit("sync-status", SyncStatus { ok, message: message.into() });
}

fn sync_config(state: &AppState) -> Result<SyncConfig, String> {
    state.sync.lock().map(|c| c.clone()).map_err(|_| "state lock poisoned".to_string())
}

fn lock(state: &AppState) -> Result<std::sync::MutexGuard<'_, Data>, String> {
    state.data.lock().map_err(|_| "state lock poisoned".to_string())
}

#[tauri::command]
fn load(state: State<AppState>) -> Result<Data, String> {
    Ok(lock(&state)?.clone())
}

/// Saves locally, then pushes to the sheet in the background when sync is set up.
#[tauri::command]
fn save(app: AppHandle, state: State<AppState>, data: Data) -> Result<i64, String> {
    let data = Data { updated_at: chrono::Utc::now().timestamp_millis(), ..data };
    store::write(&state.path, &data)?;
    *lock(&state)? = data.clone();
    let cfg = sync_config(&state)?;
    let updated_at = data.updated_at;
    if cfg.is_set() {
        tauri::async_runtime::spawn(async move {
            match sync::push(&cfg, &data).await {
                Ok(()) => emit_status(&app, true, "Sincronizado"),
                Err(e) => emit_status(&app, false, e),
            }
        });
    }
    Ok(updated_at)
}

#[tauri::command]
fn get_sync(state: State<AppState>) -> Result<SyncConfig, String> {
    sync_config(&state)
}

#[tauri::command]
fn set_sync(state: State<AppState>, url: String, token: String) -> Result<(), String> {
    let cfg = SyncConfig { url: url.trim().to_string(), token: token.trim().to_string() };
    if !cfg.url.is_empty() {
        sync::validate(&cfg)?;
    }
    sync::write_config(&state.sync_path, &cfg)?;
    *state.sync.lock().map_err(|_| "state lock poisoned")? = cfg;
    Ok(())
}

/// Pulls the sheet and keeps whichever copy is newer. Returns the data the app should show.
#[tauri::command]
async fn sync_now(app: AppHandle, state: State<'_, AppState>) -> Result<Data, String> {
    let cfg = sync_config(&state)?;
    if !cfg.is_set() {
        return Err("Sincronização não configurada.".into());
    }
    let local = lock(&state)?.clone();
    let result = async {
        let remote = sync::pull(&cfg).await?;
        match sync::plan(&local, &remote) {
            sync::Plan::TakeRemote => {
                store::write(&state.path, &remote)?;
                *lock(&state)? = remote.clone();
                // Writes back ids given to hand-typed rows so they stay stable.
                sync::push(&cfg, &remote).await?;
                Ok(remote)
            }
            sync::Plan::PushLocal => sync::push(&cfg, &local).await.map(|_| local),
            sync::Plan::Nothing => Ok(local),
        }
    }
    .await;
    match &result {
        Ok(_) => emit_status(&app, true, "Sincronizado"),
        Err(e) => emit_status(&app, false, e.clone()),
    }
    result
}

#[tauri::command]
fn current_period(state: State<AppState>, client_id: String, today: NaiveDate) -> Result<u32, String> {
    let data = lock(&state)?;
    let client = data.clients.iter().find(|c| c.id == client_id).ok_or("client not found")?;
    Ok(invoice::period_for(client, today))
}

#[tauri::command]
fn build_invoice(
    state: State<AppState>,
    client_id: String,
    period: u32,
) -> Result<invoice::Invoice, String> {
    let data = lock(&state)?;
    let client = data.clients.iter().find(|c| c.id == client_id).ok_or("client not found")?;
    Ok(invoice::build(client, &data.entries, period))
}

fn csv_field(s: &str) -> String {
    format!("\"{}\"", s.replace('"', "\"\""))
}

/// Writes the period's time log as CSV to the Downloads folder and returns the path.
#[tauri::command]
fn export_csv(
    app: tauri::AppHandle,
    state: State<AppState>,
    client_id: String,
    period: u32,
) -> Result<String, String> {
    let data = lock(&state)?;
    let client = data.clients.iter().find(|c| c.id == client_id).ok_or("client not found")?;
    let inv = invoice::build(client, &data.entries, period);
    let rows: Vec<String> = std::iter::once("Date,Hours,Client / project,Notes".to_string())
        .chain(inv.entries.iter().map(|e| {
            format!(
                "{},{:.2},{},{}",
                e.date,
                e.seconds as f64 / 3600.0,
                csv_field(&client.name),
                csv_field(&e.notes)
            )
        }))
        .collect();
    let dir = app.path().download_dir().map_err(|e| e.to_string())?;
    let path = dir.join(format!("{} hours {}.csv", inv.number, inv.start));
    std::fs::write(&path, rows.join("\n")).map_err(|e| e.to_string())?;
    Ok(path.display().to_string())
}

#[derive(Serialize)]
struct UpdateInfo {
    version: String,
    notes: Option<String>,
}

/// Asks GitHub Releases (latest.json) whether a newer signed build exists.
#[tauri::command]
async fn check_update(app: AppHandle) -> Result<Option<UpdateInfo>, String> {
    use tauri_plugin_updater::UpdaterExt;
    let update = app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())?;
    Ok(update.map(|u| UpdateInfo { version: u.version, notes: u.body }))
}

/// Downloads, verifies the signature, installs and restarts.
#[tauri::command]
async fn install_update(app: AppHandle) -> Result<(), String> {
    use tauri_plugin_updater::UpdaterExt;
    let update = app
        .updater()
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| e.to_string())?
        .ok_or("Nenhuma atualização disponível.")?;
    update.download_and_install(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
    app.restart()
}

#[tauri::command]
fn print_page(window: WebviewWindow) -> Result<(), String> {
    window.print().map_err(|e| e.to_string())
}

#[tauri::command]
fn vibrancy_ok(state: State<AppState>) -> bool {
    state.vibrancy
}

#[allow(unused_variables)]
fn apply_glass(window: &WebviewWindow) -> bool {
    #[cfg(target_os = "windows")]
    {
        use window_vibrancy::{apply_acrylic, apply_mica};
        apply_mica(window, None).is_ok() || apply_acrylic(window, Some((18, 18, 18, 60))).is_ok()
    }
    #[cfg(target_os = "macos")]
    {
        use window_vibrancy::{apply_vibrancy, NSVisualEffectMaterial};
        apply_vibrancy(window, NSVisualEffectMaterial::UnderWindowBackground, None, None).is_ok()
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        false
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            let path = dir.join("worklog.json");
            let data = store::read(&path);
            let window = app.get_webview_window("main").ok_or("main window missing")?;
            let vibrancy = apply_glass(&window);
            let sync_path = dir.join("sync.json");
            let sync = Mutex::new(sync::read_config(&sync_path));
            app.manage(AppState { path, data: Mutex::new(data), vibrancy, sync_path, sync });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load,
            save,
            current_period,
            build_invoice,
            export_csv,
            print_page,
            vibrancy_ok,
            get_sync,
            set_sync,
            sync_now,
            check_update,
            install_update
        ])
        .run(tauri::generate_context!())
        .expect("error while running worklog");
}

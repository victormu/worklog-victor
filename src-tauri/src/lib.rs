mod invoice;
mod store;

use chrono::NaiveDate;
use std::path::PathBuf;
use std::sync::Mutex;
use store::Data;
use tauri::{Manager, State, WebviewWindow};

struct AppState {
    path: PathBuf,
    data: Mutex<Data>,
    vibrancy: bool,
}

fn lock(state: &AppState) -> Result<std::sync::MutexGuard<'_, Data>, String> {
    state.data.lock().map_err(|_| "state lock poisoned".to_string())
}

#[tauri::command]
fn load(state: State<AppState>) -> Result<Data, String> {
    Ok(lock(&state)?.clone())
}

#[tauri::command]
fn save(state: State<AppState>, data: Data) -> Result<(), String> {
    store::write(&state.path, &data)?;
    *lock(&state)? = data;
    Ok(())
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
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            let path = dir.join("worklog.json");
            let data = store::read(&path);
            let window = app.get_webview_window("main").ok_or("main window missing")?;
            let vibrancy = apply_glass(&window);
            app.manage(AppState { path, data: Mutex::new(data), vibrancy });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load,
            save,
            current_period,
            build_invoice,
            export_csv,
            print_page,
            vibrancy_ok
        ])
        .run(tauri::generate_context!())
        .expect("error while running worklog");
}

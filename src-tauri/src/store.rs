use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

#[derive(Serialize, Deserialize, Clone, Default, Debug)]
#[serde(default)]
pub struct Profile {
    pub name: String,
    pub location: String,
    pub email: String,
    pub payment_method: String,
    pub payment_details: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(default)]
pub struct Client {
    pub id: String,
    pub name: String,
    pub contact: String,
    pub address: String,
    pub currency: String,
    pub rate: f64,
    pub weekly_min: f64,
    /// 7 (weekly) or 14 (biweekly)
    pub period_days: i64,
    /// First day of period #1 (normally a Monday)
    pub anchor: NaiveDate,
    pub first_invoice_number: u32,
    pub prefix: String,
    pub due_days: i64,
    pub description: String,
    pub color: String,
    pub archived: bool,
}

impl Default for Client {
    fn default() -> Self {
        Client {
            id: String::new(),
            name: String::new(),
            contact: String::new(),
            address: String::new(),
            currency: "USD".into(),
            rate: 0.0,
            weekly_min: 0.0,
            period_days: 14,
            anchor: NaiveDate::from_ymd_opt(2026, 1, 5).unwrap(),
            first_invoice_number: 1,
            prefix: "INV-".into(),
            due_days: 2,
            description: "Services".into(),
            color: "#0a84ff".into(),
            archived: false,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Entry {
    pub id: String,
    pub client_id: String,
    pub date: NaiveDate,
    pub seconds: i64,
    #[serde(default)]
    pub notes: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Timer {
    pub client_id: String,
    /// Unix epoch milliseconds; elapsed is derived from the clock so it survives restarts.
    pub started_at: i64,
    #[serde(default)]
    pub notes: String,
}

#[derive(Serialize, Deserialize, Clone, Default, Debug)]
#[serde(default)]
pub struct Data {
    pub profile: Profile,
    pub clients: Vec<Client>,
    pub entries: Vec<Entry>,
    pub timer: Option<Timer>,
    /// Epoch ms of the last local save; decides which side wins a sync.
    pub updated_at: i64,
}

/// Loads data. A corrupt file is moved aside (never overwritten) and an empty store is returned.
pub fn read(path: &Path) -> Data {
    let Ok(text) = fs::read_to_string(path) else {
        return Data::default();
    };
    // Editors like Notepad/PowerShell may prepend a UTF-8 BOM.
    match serde_json::from_str(text.trim_start_matches('\u{feff}')) {
        Ok(d) => d,
        Err(e) => {
            let backup = path.with_extension(format!(
                "corrupt-{}.json",
                chrono::Local::now().format("%Y%m%d%H%M%S")
            ));
            eprintln!("worklog: data file unreadable ({e}); moved to {}", backup.display());
            let _ = fs::rename(path, backup);
            Data::default()
        }
    }
}

/// Atomic write: temp file then rename, keeping the previous version as .bak.
pub fn write(path: &Path, data: &Data) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_string_pretty(data).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, json).map_err(|e| e.to_string())?;
    if path.exists() {
        let _ = fs::copy(path, path.with_extension("json.bak"));
    }
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

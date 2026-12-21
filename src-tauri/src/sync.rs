//! Sync with a Google Sheet through the Apps Script web app in `ui/apps-script.gs`.
//! Whole-document last-write-wins on `Data::updated_at`.
use crate::store::Data;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

#[derive(Serialize, Deserialize, Clone, Default, Debug)]
#[serde(default)]
pub struct SyncConfig {
    pub url: String,
    pub token: String,
}

impl SyncConfig {
    pub fn is_set(&self) -> bool {
        !self.url.is_empty() && !self.token.is_empty()
    }
}

pub fn read_config(path: &Path) -> SyncConfig {
    fs::read_to_string(path)
        .ok()
        .and_then(|t| serde_json::from_str(t.trim_start_matches('\u{feff}')).ok())
        .unwrap_or_default()
}

pub fn write_config(path: &Path, cfg: &SyncConfig) -> Result<(), String> {
    // On a fresh install the app data folder does not exist yet.
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    fs::write(path, json).map_err(|e| e.to_string())
}

pub fn validate(cfg: &SyncConfig) -> Result<(), String> {
    if !cfg.url.starts_with("https://script.google.com/") || !cfg.url.ends_with("/exec") {
        return Err("A URL deve ser a do Web App: https://script.google.com/.../exec".into());
    }
    if cfg.token.len() < 16 {
        return Err("Token muito curto.".into());
    }
    Ok(())
}

#[derive(Serialize)]
struct Request<'a> {
    token: &'a str,
    action: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    data: Option<&'a Data>,
}

#[derive(Deserialize)]
struct Response {
    ok: bool,
    #[serde(default)]
    error: String,
    data: Option<Data>,
}

async fn call(cfg: &SyncConfig, action: &str, data: Option<&Data>) -> Result<Option<Data>, String> {
    let body = serde_json::to_string(&Request { token: &cfg.token, action, data })
        .map_err(|e| e.to_string())?;
    // text/plain keeps Apps Script happy; reqwest follows its 302 to googleusercontent.
    let res = reqwest::Client::new()
        .post(&cfg.url)
        .header("Content-Type", "text/plain;charset=utf-8")
        .body(body)
        .send()
        .await
        .map_err(|e| format!("Sem conexão com a planilha: {e}"))?;
    let text = res.text().await.map_err(|e| e.to_string())?;
    let parsed: Response = serde_json::from_str(&text).map_err(|_| {
        if text.contains("doPost") {
            "Essa implantação não tem o script. Salve o código e use a URL da implantação mais recente \
             (Implantar > Gerenciar implantações)."
                .to_string()
        } else {
            "Resposta inválida. Confira a URL e se o Web App foi implantado com acesso \"Qualquer pessoa\"."
                .to_string()
        }
    })?;
    if !parsed.ok {
        return Err(match parsed.error.as_str() {
            "invalid token" => "Token não confere com o do script.".into(),
            e => format!("Erro na planilha: {e}"),
        });
    }
    Ok(parsed.data)
}

pub async fn push(cfg: &SyncConfig, data: &Data) -> Result<(), String> {
    call(cfg, "push", Some(data)).await.map(|_| ())
}

pub async fn pull(cfg: &SyncConfig) -> Result<Data, String> {
    call(cfg, "pull", None).await?.ok_or_else(|| "Planilha não retornou dados.".into())
}

/// What to do after comparing local and remote copies.
#[derive(Debug, PartialEq)]
pub enum Plan {
    TakeRemote,
    PushLocal,
    Nothing,
}

pub fn plan(local: &Data, remote: &Data) -> Plan {
    let local_empty = local.clients.is_empty() && local.entries.is_empty();
    if remote.updated_at > local.updated_at || (local_empty && remote.updated_at > 0) {
        Plan::TakeRemote
    } else if local.updated_at > remote.updated_at {
        Plan::PushLocal
    } else {
        Plan::Nothing
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn data(updated_at: i64, with_client: bool) -> Data {
        let mut d = Data { updated_at, ..Data::default() };
        if with_client {
            d.clients.push(Default::default());
        }
        d
    }

    #[test]
    fn newer_side_wins() {
        assert_eq!(plan(&data(10, true), &data(20, true)), Plan::TakeRemote);
        assert_eq!(plan(&data(30, true), &data(20, true)), Plan::PushLocal);
        assert_eq!(plan(&data(20, true), &data(20, true)), Plan::Nothing);
    }

    #[test]
    fn empty_app_imports_existing_sheet() {
        // A sheet with hand-typed rows but no Meta reports updated_at = 1.
        assert_eq!(plan(&data(0, false), &data(1, true)), Plan::TakeRemote);
        assert_eq!(plan(&data(5, false), &data(1, true)), Plan::TakeRemote);
    }

    #[test]
    fn empty_sheet_receives_local_data() {
        assert_eq!(plan(&data(5, true), &data(0, false)), Plan::PushLocal);
    }

    #[test]
    fn config_write_creates_missing_folder() {
        let dir = std::env::temp_dir().join(format!("worklog-test-{}", std::process::id()));
        let path = dir.join("nested").join("sync.json");
        let cfg = SyncConfig { url: String::new(), token: "t".into() };
        write_config(&path, &cfg).unwrap();
        assert_eq!(read_config(&path).token, "t");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn rejects_non_apps_script_urls() {
        let ok = SyncConfig { url: "https://script.google.com/macros/s/abc/exec".into(), token: "x".repeat(32) };
        assert!(validate(&ok).is_ok());
        let bad = SyncConfig { url: "http://evil.example/exec".into(), ..ok.clone() };
        assert!(validate(&bad).is_err());
    }
}

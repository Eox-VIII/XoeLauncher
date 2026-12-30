use base64::{engine::general_purpose::STANDARD, Engine as _};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;
use tauri::{Emitter, Manager, State};
use tokio::sync::Mutex;

mod forge_install;
mod loader_parse;
mod loaders;
mod modrinth;
mod news;
mod secrets;

const CLIENT_ID: &str = "c36a9fb6-4f2a-41ff-90bd-ae7cc92031eb";

// ─── Paths ───────────────────────────────────────────────────────────────────

fn xoe_dir() -> PathBuf {
    dirs::config_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".xoelauncher")
}
fn config_path()    -> PathBuf { xoe_dir().join("config.json") }
fn tokens_path()    -> PathBuf { xoe_dir().join("tokens.dat")  }
fn skins_dir()      -> PathBuf { xoe_dir().join("skins")       }
fn instances_dir()  -> PathBuf { xoe_dir().join("instances")   }
fn cache_dir()      -> PathBuf { xoe_dir().join("cache")       }

fn ensure_dirs() {
    let _ = fs::create_dir_all(skins_dir());
    let _ = fs::create_dir_all(instances_dir());
    let _ = fs::create_dir_all(cache_dir());
}

/// Détecte l'emplacement conventionnel du dossier .minecraft selon l'OS.
/// - Windows : %APPDATA%\.minecraft  (ex: C:\Users\Alice\AppData\Roaming\.minecraft)
/// - macOS   : ~/Library/Application Support/minecraft
/// - Linux   : ~/.minecraft
/// Le dossier n'a pas besoin d'exister déjà — on retourne le chemin
/// conventionnel dans tous les cas, il sera créé si nécessaire au besoin.
fn minecraft_dir() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        if let Some(appdata) = dirs::data_dir() {
            return appdata.join(".minecraft");
        }
    }
    #[cfg(target_os = "macos")]
    {
        if let Some(home) = dirs::home_dir() {
            return home.join("Library").join("Application Support").join("minecraft");
        }
    }
    #[cfg(target_os = "linux")]
    {
        if let Some(home) = dirs::home_dir() {
            return home.join(".minecraft");
        }
    }
    // Repli générique si la détection ci-dessus échoue.
    dirs::home_dir().unwrap_or_else(|| PathBuf::from(".")).join(".minecraft")
}

// ─── App State ───────────────────────────────────────────────────────────────

pub struct AppState {
    client: Arc<Mutex<Client>>,
    /// Identifiants d'instance dont le lancement/téléchargement doit être
    /// interrompu au prochain point de contrôle coopératif (voir cancel_launch).
    cancelled: Arc<Mutex<std::collections::HashSet<String>>>,
    /// PID des processus de jeu démarrés PAR le launcher : seuls ceux-là peuvent être arrêtés.
    game_pids: Arc<std::sync::Mutex<std::collections::HashSet<u32>>>,
    /// Jetons de connexion, par identifiant de compte. Gardés UNIQUEMENT ici (et chiffrés
    /// sur disque, voir secrets.rs) : jamais envoyés à l'interface.
    tokens: Arc<std::sync::Mutex<std::collections::HashMap<String, secrets::TokenSet>>>,
}

// ─── Config ──────────────────────────────────────────────────────────────────

// ─── Jetons de connexion (jamais exposés à l'interface) ──────────────────────

fn store_tokens(state: &AppState, account_id: &str, set: secrets::TokenSet) -> Result<(), String> {
    let mut map = state.tokens.lock().map_err(|_| "Verrou des jetons indisponible".to_string())?;
    map.insert(account_id.to_string(), set);
    secrets::save(&tokens_path(), &map)
}

fn get_tokens(state: &AppState, account_id: &str) -> Result<secrets::TokenSet, String> {
    let map = state.tokens.lock().map_err(|_| "Verrou des jetons indisponible".to_string())?;
    map.get(account_id).cloned()
        .filter(|t| !t.access.is_empty() || !t.refresh.is_empty())
        .ok_or_else(|| "Session absente : reconnectez-vous à ce compte.".to_string())
}

/// Retire `accessToken` / `refreshToken` des comptes de la configuration.
/// Les jetons trouvés (anciennes versions) sont déplacés dans le stockage chiffré
/// s'il n'en contient pas déjà pour ce compte. Renvoie (JSON nettoyé, modifié ?).
fn strip_config_tokens(state: &AppState, content: &str, prune: bool) -> (String, bool) {
    let Ok(mut root) = serde_json::from_str::<Value>(content) else { return (content.to_string(), false) };
    let mut changed = false;
    let mut kept_ids: Vec<String> = Vec::new();
    let mut has_accounts = false;
    if let Some(accounts) = root.get_mut("accounts").and_then(|a| a.as_array_mut()) {
        has_accounts = true;
        for acc in accounts.iter_mut() {
            let Some(obj) = acc.as_object_mut() else { continue };
            let id = obj.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let access = obj.remove("accessToken").and_then(|v| v.as_str().map(str::to_string)).unwrap_or_default();
            let refresh = obj.remove("refreshToken").and_then(|v| v.as_str().map(str::to_string)).unwrap_or_default();
            if obj.contains_key("accessToken") || obj.contains_key("refreshToken") { changed = true; }
            if !id.is_empty() { kept_ids.push(id.clone()); }
            if !id.is_empty() && !refresh.is_empty() {
                let known = state.tokens.lock().map(|m| m.contains_key(&id)).unwrap_or(true);
                if !known { let _ = store_tokens(state, &id, secrets::TokenSet { access, refresh }); }
            }
        }
        // Les clés ont pu être retirées (même vides) : on réécrit si le texte diffère.
    }
    if has_accounts && prune {
        // Compte supprimé dans l'interface : on efface aussi ses jetons.
        if let Ok(mut map) = state.tokens.lock() {
            let before = map.len();
            map.retain(|k, _| kept_ids.iter().any(|i| i == k));
            if map.len() != before { let _ = secrets::save(&tokens_path(), &map); }
        }
    }
    let out = serde_json::to_string_pretty(&root).unwrap_or_else(|_| content.to_string());
    if out != content { changed = true; }
    (out, changed)
}

/// Suppression explicite d'un compte : efface ses jetons chiffrés.
#[tauri::command]
fn forget_account(state: State<'_, AppState>, account_id: String) -> Result<(), String> {
    let mut map = state.tokens.lock().map_err(|_| "Verrou des jetons indisponible".to_string())?;
    if map.remove(&account_id).is_some() { secrets::save(&tokens_path(), &map)?; }
    Ok(())
}

#[tauri::command]
fn get_config(state: State<'_, AppState>) -> String {
    let path = config_path();
    let Ok(text) = fs::read_to_string(&path) else { return String::new() };
    // Migration : d'anciennes versions stockaient les jetons en clair dans config.json.
    let (clean, changed) = strip_config_tokens(&state, &text, false);
    if changed && clean.contains("\"accounts\"") { let _ = fs::write(&path, &clean); }
    clean
}

#[tauri::command]
fn save_config(state: State<'_, AppState>, content: String) -> Result<(), String> {
    ensure_dirs();
    // Pas de purge ici : une sauvegarde d'interface partielle ou ancienne ne doit JAMAIS
    // pouvoir effacer des sessions (voir `forget_account`, appelée à la suppression d'un compte).
    let (clean, _) = strip_config_tokens(&state, &content, false);
    fs::write(config_path(), clean).map_err(|e| e.to_string())
}

// ─── Browser ─────────────────────────────────────────────────────────────────

#[tauri::command]
fn open_browser(url: String) -> Result<(), String> {
    // Uniquement des pages web https : jamais de fichier, d'exécutable ni de schéma exotique.
    if !url.starts_with("https://") || url.len() > 2048 || url.chars().any(|c| c.is_control() || c == ' ') {
        return Err("URL refusée (https uniquement)".into());
    }
    open::that(&url).map_err(|e| e.to_string())
}

// ─── Microsoft Auth — structs ─────────────────────────────────────────────────

#[derive(Serialize, Deserialize)]
pub struct DeviceCodeResponse {
    pub device_code:      String,
    pub user_code:        String,
    pub verification_uri: String,
    pub expires_in:       u64,
    pub interval:         u64,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct AccountInfo {
    pub id:           String,
    pub username:     String,
    /// Jetons : restent côté Rust (`skip_serializing` = jamais envoyés à l'interface).
    #[serde(default, skip_serializing)]
    pub access_token: String,
    #[serde(default, skip_serializing)]
    pub refresh_token: String,
    pub expires_at:   u64,
    pub skin_url:     Option<String>,
    pub cape_url:     Option<String>,
    pub skin_variant: Option<String>,
}

#[derive(Serialize)]
#[serde(tag = "status", rename_all = "lowercase")]
pub enum PollResult {
    Pending,
    Expired,
    Error   { error: String                },
    Complete { account: AccountInfo        },
}

// ─── Microsoft Auth — helpers ─────────────────────────────────────────────────

async fn finish_auth_chain(client: &Client, ms_access_token: &str, ms_refresh_token: &str) -> Result<AccountInfo, String> {
    let ms_expires_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
        + 3600;

    // XBL
    let xbl: Value = client
        .post("https://user.auth.xboxlive.com/user/authenticate")
        .header("Accept", "application/json")
        .json(&json!({
            "Properties": {
                "AuthMethod": "RPS",
                "SiteName": "user.auth.xboxlive.com",
                "RpsTicket": format!("d={}", ms_access_token)
            },
            "RelyingParty": "http://auth.xboxlive.com",
            "TokenType": "JWT"
        }))
        .send().await.map_err(|e| e.to_string())?
        .json().await.map_err(|e| e.to_string())?;

    let xbl_token = xbl["Token"].as_str().ok_or("No XBL token")?.to_string();
    let uhs       = xbl["DisplayClaims"]["xui"][0]["uhs"].as_str().ok_or("No UHS")?.to_string();

    // XSTS
    let xsts: Value = client
        .post("https://xsts.auth.xboxlive.com/xsts/authorize")
        .header("Accept", "application/json")
        .json(&json!({
            "Properties": { "SandboxId": "RETAIL", "UserTokens": [xbl_token] },
            "RelyingParty": "rp://api.minecraftservices.com/",
            "TokenType": "JWT"
        }))
        .send().await.map_err(|e| e.to_string())?
        .json().await.map_err(|e| e.to_string())?;

    if let Some(xerr) = xsts["XErr"].as_u64() {
        return Err(match xerr {
            2148916233 => "Ce compte Microsoft n'a pas de compte Xbox. Veuillez en créer un sur xbox.com.".into(),
            2148916238 => "Ce compte appartient à un mineur. Une autorisation parentale est requise.".into(),
            _          => format!("Erreur XSTS: {xerr}"),
        });
    }

    let xsts_token = xsts["Token"].as_str().ok_or("No XSTS token")?.to_string();

    // Minecraft auth
    let mc: Value = client
        .post("https://api.minecraftservices.com/authentication/login_with_xbox")
        .header("Content-Type", "application/json")
        .header("Accept",       "application/json")
        .json(&json!({ "identityToken": format!("XBL3.0 x={};{}", uhs, xsts_token) }))
        .send().await.map_err(|e| format!("MC auth request error: {e}"))?
        .json().await.map_err(|e| format!("MC auth parse error: {e}"))?;

    // Si le compte ne possède pas Minecraft, la réponse contient "error" / "errorMessage"
    if let Some(err) = mc["error"].as_str() {
        let msg = mc["errorMessage"].as_str().unwrap_or(err);
        return Err(format!(
            "Erreur d'authentification Minecraft : {msg}\n\
             (Le compte Microsoft ne possède peut-être pas Minecraft Java Edition.)"
        ));
    }

    let mc_token = mc["access_token"].as_str()
        .ok_or_else(|| format!("Pas de token Minecraft dans la réponse : {mc}"))?.to_string();

    // Profile
    let profile: Value = client
        .get("https://api.minecraftservices.com/minecraft/profile")
        .bearer_auth(&mc_token)
        .send().await.map_err(|e| e.to_string())?
        .json().await.map_err(|e| e.to_string())?;

    if profile.get("error").is_some() {
        return Err(format!(
            "Profil Minecraft introuvable — le compte ne possède peut-être pas Minecraft. ({})",
            profile["errorMessage"].as_str().unwrap_or("")
        ));
    }

    let uuid     = profile["id"].as_str().unwrap_or("").to_string();
    let username = profile["name"].as_str().unwrap_or("").to_string();

    let mut skin_url     = None::<String>;
    let mut cape_url     = None::<String>;
    let mut skin_variant = None::<String>;

    if let Some(skins) = profile["skins"].as_array() {
        if let Some(s) = skins.iter().find(|s| s["state"] == "ACTIVE") {
            skin_url     = s["url"].as_str().map(https_texture_url);
            skin_variant = s["variant"].as_str().map(|v| if v == "SLIM" { "slim".into() } else { "classic".into() });
        }
    }
    if let Some(capes) = profile["capes"].as_array() {
        if let Some(c) = capes.iter().find(|c| c["state"] == "ACTIVE") {
            cape_url = c["url"].as_str().map(https_texture_url);
        }
    }

    Ok(AccountInfo {
        id: uuid, username,
        access_token: mc_token,
        refresh_token: ms_refresh_token.to_string(),
        expires_at: ms_expires_at,
        skin_url, cape_url, skin_variant,
    })
}

// ─── Microsoft Auth — commands ────────────────────────────────────────────────

#[tauri::command]
async fn start_ms_auth(state: State<'_, AppState>) -> Result<DeviceCodeResponse, String> {
    let client = state.client.lock().await;
    let body: Value = client
        .post("https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode")
        .form(&[("client_id", CLIENT_ID), ("scope", "XboxLive.signin offline_access")])
        .send().await.map_err(|e| e.to_string())?
        .json().await.map_err(|e| e.to_string())?;

    if let Some(e) = body.get("error") {
        return Err(format!("Device code error: {e}"));
    }

    Ok(DeviceCodeResponse {
        device_code:      body["device_code"].as_str().unwrap_or("").to_string(),
        user_code:        body["user_code"].as_str().unwrap_or("").to_string(),
        verification_uri: body["verification_uri"].as_str().unwrap_or("https://microsoft.com/link").to_string(),
        expires_in:       body["expires_in"].as_u64().unwrap_or(900),
        interval:         body["interval"].as_u64().unwrap_or(5),
    })
}

/// Un seul appel de poll — le frontend appelle cette commande toutes les `interval` secondes
#[tauri::command]
async fn poll_ms_auth(device_code: String, state: State<'_, AppState>) -> Result<PollResult, String> {
    let client = state.client.lock().await;

    let body: Value = client
        .post("https://login.microsoftonline.com/consumers/oauth2/v2.0/token")
        .form(&[
            ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
            ("client_id",   CLIENT_ID),
            ("device_code", device_code.as_str()),
        ])
        .send().await.map_err(|e| e.to_string())?
        .json().await.map_err(|e| e.to_string())?;

    if let Some(error) = body["error"].as_str() {
        return Ok(match error {
            "authorization_pending" | "slow_down" => PollResult::Pending,
            "expired_token" | "code_expired"      => PollResult::Expired,
            other => PollResult::Error { error: other.to_string() },
        });
    }

    let ms_access_token  = body["access_token"].as_str().ok_or("No access_token")?.to_string();
    let ms_refresh_token = body["refresh_token"].as_str().ok_or("No refresh_token")?.to_string();

    match finish_auth_chain(&client, &ms_access_token, &ms_refresh_token).await {
        Ok(account) => {
            store_tokens(&state, &account.id, secrets::TokenSet {
                access: account.access_token.clone(), refresh: account.refresh_token.clone(),
            })?;
            Ok(PollResult::Complete { account })
        }
        Err(e)      => Ok(PollResult::Error { error: e }),
    }
}

#[tauri::command]
async fn refresh_account(account_id: String, state: State<'_, AppState>) -> Result<AccountInfo, String> {
    let refresh_token = get_tokens(&state, &account_id)?.refresh;
    if refresh_token.is_empty() { return Err("Session absente : reconnectez-vous à ce compte.".into()); }
    let client = state.client.lock().await;

    let body: Value = client
        .post("https://login.microsoftonline.com/consumers/oauth2/v2.0/token")
        .form(&[
            ("grant_type",    "refresh_token"),
            ("client_id",     CLIENT_ID),
            ("refresh_token", refresh_token.as_str()),
        ])
        .send().await.map_err(|e| e.to_string())?
        .json().await.map_err(|e| e.to_string())?;

    if body.get("error").is_some() {
        return Err(format!("Refresh échoué: {}", body["error_description"].as_str().unwrap_or("")));
    }

    let ms_access_token  = body["access_token"].as_str().ok_or("No access_token")?.to_string();
    // Microsoft ne renvoie pas toujours un nouveau refresh_token (rotation optionnelle) :
    // on garde l'ancien dans ce cas plutôt que d'échouer.
    let ms_refresh_token = body["refresh_token"].as_str()
        .map(|s| s.to_string())
        .unwrap_or(refresh_token);

    let account = finish_auth_chain(&client, &ms_access_token, &ms_refresh_token).await?;
    store_tokens(&state, &account_id, secrets::TokenSet {
        access: account.access_token.clone(), refresh: account.refresh_token.clone(),
    })?;
    Ok(account)
}

// ─── Skins ───────────────────────────────────────────────────────────────────

#[derive(Serialize, Deserialize)]
pub struct SkinEntry {
    pub filename: String,
    pub path:     String,
    pub name:     String,
}

#[tauri::command]
fn list_skins() -> Vec<SkinEntry> {
    ensure_dirs();
    let dir = skins_dir();
    let mut entries: Vec<SkinEntry> = fs::read_dir(&dir)
        .into_iter().flatten().flatten()
        .filter(|e| {
            e.path().extension()
                .and_then(|x| x.to_str())
                .map(|x| x.to_lowercase() == "png")
                .unwrap_or(false)
        })
        .map(|e| {
            let path     = e.path();
            let filename = path.file_name().unwrap_or_default().to_string_lossy().to_string();
            let name     = path.file_stem().unwrap_or_default().to_string_lossy().to_string();
            SkinEntry { path: path.to_string_lossy().to_string(), filename, name }
        })
        .collect();
    entries.sort_by(|a, b| a.name.cmp(&b.name));
    entries
}

#[tauri::command]
fn save_skin_to_list(name: String, data: Vec<u8>) -> Result<(), String> {
    ensure_dirs();
    let safe = name.replace(['/', '\\', ':', '*', '?', '"', '<', '>', '|'], "_");
    let path = skins_dir().join(format!("{safe}.png"));
    fs::write(&path, data).map_err(|e| e.to_string())
}

#[tauri::command]
fn delete_skin(filename: String) -> Result<(), String> {
    let path = skins_dir().join(&filename);
    if !path.starts_with(skins_dir()) { return Err("Chemin invalide".into()); }
    fs::remove_file(&path).map_err(|e| e.to_string())
}

#[tauri::command]
fn read_file_base64(path: String) -> Result<String, String> {
    let p = PathBuf::from(&path);
    if !p.starts_with(skins_dir()) { return Err("Chemin invalide".into()); }
    let bytes = fs::read(&p).map_err(|e| e.to_string())?;
    Ok(STANDARD.encode(&bytes))
}

// ─── Upload skin ─────────────────────────────────────────────────────────────
// Uses ureq (HTTP/1.1-only, always sends Content-Length) instead of reqwest.
// reqwest with rustls can use chunked transfer-encoding even on HTTP/1.1, which
// confuses Mojang's Spring multipart parser and triggers the "[B" error.
// ureq always computes the body size upfront and sends a Content-Length header,
// which is exactly what Python's requests library does.

#[tauri::command]
async fn upload_skin(
    state:         State<'_, AppState>,
    account_id:    String,
    skin_data_b64: String,
    slim:          bool,
) -> Result<(), String> {
    let access_token = get_tokens(&state, &account_id)?.access;
    let skin_data = STANDARD
        .decode(skin_data_b64.trim())
        .map_err(|e| format!("base64 decode: {e}"))?;

    let variant = if slim { "slim" } else { "classic" };

    // Build the multipart body manually.
    // All byte literals below are plain ASCII — no escaping issues.
    let bnd = b"XoeBoundary1234567890";
    let mut body: Vec<u8> = Vec::with_capacity(skin_data.len() + 512);

    // Part 1: variant (text field, no Content-Type needed)
    body.extend_from_slice(b"--XoeBoundary1234567890\r\n");
    body.extend_from_slice(b"Content-Disposition: form-data; name=\"variant\"\r\n");
    body.extend_from_slice(b"\r\n");
    body.extend_from_slice(variant.as_bytes());
    body.extend_from_slice(b"\r\n");

    // Part 2: skin file (binary, must have Content-Type: image/png + filename)
    body.extend_from_slice(b"--XoeBoundary1234567890\r\n");
    body.extend_from_slice(b"Content-Disposition: form-data; name=\"file\"; filename=\"skin.png\"\r\n");
    body.extend_from_slice(b"Content-Type: image/png\r\n");
    body.extend_from_slice(b"\r\n");
    body.extend_from_slice(&skin_data);
    body.extend_from_slice(b"\r\n");

    // Closing boundary
    body.extend_from_slice(b"--XoeBoundary1234567890--\r\n");

    let _ = bnd; // not used directly (hardcoded in the slices above)

    let auth_header = format!("Bearer {access_token}");
    let content_type = format!(
        "multipart/form-data; boundary={}",
        std::str::from_utf8(bnd).unwrap()
    );

    // Run ureq (synchronous) on a blocking thread so we don't block the async runtime.
    // ureq always sets Content-Length from the &[u8] slice, which is what Mojang needs.
    tokio::task::spawn_blocking(move || {
        // L'API Mojang attend un POST sur cet endpoint (PUT renvoie 405 Method Not Allowed).
        // access_token ici est bien le token Minecraft (mc_token), pas le token Microsoft brut —
        // voir finish_auth_chain() qui ne retourne que mc_token dans AccountInfo.access_token.
        let result = ureq::post("https://api.minecraftservices.com/minecraft/profile/skins")
            .set("Authorization", &auth_header)
            .set("Content-Type", &content_type)
            .send_bytes(&body);

        match result {
            Ok(_) => Ok(()),
            Err(ureq::Error::Status(code, resp)) => {
                let msg = resp.into_string().unwrap_or_default();
                Err(format!("Upload failed ({code}): {msg}"))
            }
            Err(e) => Err(format!("Upload error: {e}")),
        }
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

// ─── Capes ───────────────────────────────────────────────────────────────────
// GET    /minecraft/profile                     → { capes: [{ id, state, url, alias }] }
// PUT    /minecraft/profile/capes/active {capeId} → active la cape (renvoie le profil)
// DELETE /minecraft/profile/capes/active        → masque la cape (renvoie le profil)

#[derive(Serialize)]
struct CapeEntry {
    id:     String,
    alias:  String,
    url:    String,
    active: bool,
}

/// Mojang renvoie parfois des URL de textures en `http://` : on force le https.
fn https_texture_url(u: &str) -> String {
    match u.strip_prefix("http://textures.minecraft.net/") {
        Some(rest) => format!("https://textures.minecraft.net/{rest}"),
        None => u.to_string(),
    }
}

fn capes_from_profile(profile: &Value) -> Vec<CapeEntry> {
    profile["capes"].as_array().map(|arr| {
        arr.iter().filter_map(|c| {
            Some(CapeEntry {
                id:     c["id"].as_str()?.to_string(),
                alias:  c["alias"].as_str().unwrap_or("").to_string(),
                url:    https_texture_url(c["url"].as_str()?),
                active: c["state"] == "ACTIVE",
            })
        }).collect()
    }).unwrap_or_default()
}

/// Lit la réponse d'un appel de profil Mojang : erreur lisible si le statut n'est pas 2xx
/// (le code HTTP est conservé dans le message pour que le frontend détecte un jeton expiré).
async fn read_profile_response(resp: reqwest::Response) -> Result<Vec<CapeEntry>, String> {
    let status = resp.status();
    let text = resp.text().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        let detail = serde_json::from_str::<Value>(&text).ok()
            .and_then(|v| v["errorMessage"].as_str().map(|s| s.to_string()))
            .unwrap_or(text);
        return Err(format!("HTTP {}: {}", status.as_u16(), detail));
    }
    let profile: Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    Ok(capes_from_profile(&profile))
}

/// Capes possédées par le compte (jeton Minecraft), la cape active étant marquée.
#[tauri::command]
async fn fetch_capes(state: State<'_, AppState>, account_id: String) -> Result<Vec<CapeEntry>, String> {
    let access_token = get_tokens(&state, &account_id)?.access;
    let client = state.client.lock().await.clone();
    let resp = client.get("https://api.minecraftservices.com/minecraft/profile")
        .bearer_auth(&access_token)
        .send().await.map_err(|e| e.to_string())?;
    read_profile_response(resp).await
}

/// Active la cape `cape_id`, ou masque la cape si `cape_id` est absent.
/// Renvoie la liste à jour des capes.
#[tauri::command]
async fn set_active_cape(
    state: State<'_, AppState>,
    account_id: String,
    cape_id: Option<String>,
) -> Result<Vec<CapeEntry>, String> {
    let access_token = get_tokens(&state, &account_id)?.access;
    let client = state.client.lock().await.clone();
    let url = "https://api.minecraftservices.com/minecraft/profile/capes/active";
    let req = match &cape_id {
        Some(id) => client.put(url).bearer_auth(&access_token).json(&json!({ "capeId": id })),
        None     => client.delete(url).bearer_auth(&access_token),
    };
    let resp = req.send().await.map_err(|e| e.to_string())?;
    read_profile_response(resp).await
}

// ─── Instances ───────────────────────────────────────────────────────────────
// Chaque instance est un fichier JSON autonome dans .xoelauncher/instances/<id>.json.
// Le frontend gère entièrement la structure de l'objet — Rust ne fait que
// lire/écrire/lister/supprimer les fichiers bruts (pas de parsing typé ici,
// pour rester flexible pendant que le schéma d'instance évolue).

/// Retourne le contenu JSON brut de chaque fichier *.json du dossier instances.
/// Le frontend parse chaque chaîne individuellement (un fichier corrompu
/// n'empêche pas de charger les autres).
#[tauri::command]
fn list_instances() -> Vec<String> {
    ensure_dirs();
    fs::read_dir(instances_dir())
        .into_iter().flatten().flatten()
        .filter(|e| {
            e.path().extension()
                .and_then(|x| x.to_str())
                .map(|x| x.to_lowercase() == "json")
                .unwrap_or(false)
        })
        .filter_map(|e| fs::read_to_string(e.path()).ok())
        .collect()
}

#[tauri::command]
fn save_instance(id: String, content: String) -> Result<(), String> {
    ensure_dirs();
    let safe = id.replace(['/', '\\', ':', '*', '?', '"', '<', '>', '|'], "_");
    let path = instances_dir().join(format!("{safe}.json"));
    fs::write(&path, content).map_err(|e| e.to_string())
}

#[tauri::command]
fn delete_instance(id: String) -> Result<(), String> {
    let safe = id.replace(['/', '\\', ':', '*', '?', '"', '<', '>', '|'], "_");
    let path = instances_dir().join(format!("{safe}.json"));
    if !path.starts_with(instances_dir()) { return Err("Chemin invalide".into()); }
    fs::remove_file(&path).map_err(|e| e.to_string())
}

/// Lit une image d'instance par son nom de fichier (référencé dans le champ
/// "icon" du JSON de l'instance) et la retourne en base64. Le fichier doit
/// résider directement dans le dossier .xoelauncher/instances/.
#[tauri::command]
fn read_instance_image(filename: String) -> Result<String, String> {
    let safe = filename.replace(['/', '\\'], "_"); // pas de traversée de dossier
    let path = instances_dir().join(&safe);
    if !path.starts_with(instances_dir()) { return Err("Chemin invalide".into()); }
    let bytes = fs::read(&path).map_err(|e| format!("Image introuvable : {e}"))?;
    Ok(STANDARD.encode(&bytes))
}

/// Enregistre l'icône d'une instance directement dans .xoelauncher/instances/.
/// `filename` doit être un nom simple sans séparateurs (ex: "inst-123-icon.png"),
/// généré côté frontend pour rester unique par instance.
#[tauri::command]
fn save_instance_icon(filename: String, data: Vec<u8>) -> Result<(), String> {
    ensure_dirs();
    let safe = filename.replace(['/', '\\', ':', '*', '?', '"', '<', '>', '|'], "_");
    let path = instances_dir().join(&safe);
    if !path.starts_with(instances_dir()) { return Err("Chemin invalide".into()); }
    fs::write(&path, data).map_err(|e| e.to_string())
}

// ─── Import des données de l'ancien XoeLauncher ──────────────────────────────
// L'ancienne version stockait tout dans <dossier utilisateur>/.xoelauncher
// (instances/*.json + icône du même nom, skins/*.png, settings.json).

fn old_launcher_default_dir() -> Option<PathBuf> {
    dirs::home_dir().map(|h| h.join(".xoelauncher"))
}

/// Nom de fichier simple : ni séparateur ni composant relatif.
fn is_plain_file_name(name: &str) -> bool {
    !name.is_empty() && name != "." && name != ".." && !name.contains(['/', '\\', ':'])
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OldInstance {
    id: String,
    name: String,
    minecraft_version: String,
    mod_loader: String,
    mod_loader_version: String,
    game_dir: String,
    ram_min: Option<u64>,
    ram_max: Option<u64>,
    java_path: String,
    extra_args: String,
    created_at: String,
    launch_count: u64,
    icon_file: Option<String>,
    /// Le dossier de jeu se trouve à l'intérieur de l'ancien dossier .xoelauncher.
    game_dir_inside_root: bool,
}

#[derive(Serialize)]
struct OldSkin {
    filename: String,
    name: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OldScan {
    path: String,
    instances: Vec<OldInstance>,
    skins: Vec<OldSkin>,
    settings: Option<Value>,
}

/// Chemin de l'ancien dossier .xoelauncher s'il existe (dossier utilisateur).
#[tauri::command]
fn detect_old_launcher() -> Option<String> {
    old_launcher_default_dir()
        .filter(|p| p.is_dir() && *p != xoe_dir())
        .map(|p| p.to_string_lossy().to_string())
}

fn parse_old_instance(root: &Path, json_path: &Path) -> Option<OldInstance> {
    let raw = fs::read_to_string(json_path).ok()?;
    let v: Value = serde_json::from_str(&raw).ok()?;
    let id = json_path.file_stem()?.to_string_lossy().to_string();
    let text = |key: &str| v.get(key).and_then(|x| x.as_str()).unwrap_or("").to_string();
    let jvm = v.get("jvm");
    let jtext = |key: &str| {
        jvm.and_then(|j| j.get(key)).and_then(|x| x.as_str()).unwrap_or("").to_string()
    };
    let jnum = |key: &str| jvm.and_then(|j| j.get(key)).and_then(|x| x.as_u64());

    let name = {
        let n = text("name");
        if n.trim().is_empty() { id.clone() } else { n }
    };
    let game_dir = text("game_dir");
    let inside = !game_dir.is_empty()
        && Path::new(&game_dir.replace('\\', "/")).starts_with(root.to_string_lossy().replace('\\', "/"));

    // Icône : fichier du même nom que le json, avec une extension d'image.
    let icon_file = ["png", "jpg", "jpeg", "gif", "webp"]
        .iter()
        .map(|ext| format!("{id}.{ext}"))
        .find(|f| root.join("instances").join(f).is_file());

    Some(OldInstance {
        id,
        name,
        minecraft_version: text("minecraft_version"),
        mod_loader: text("mod_loader"),
        mod_loader_version: text("mod_loader_version"),
        game_dir,
        ram_min: jnum("ram_min"),
        ram_max: jnum("ram_max"),
        java_path: jtext("java_path"),
        extra_args: jtext("extra_args"),
        created_at: text("created_at"),
        launch_count: v
            .get("stats")
            .and_then(|s| s.get("launch_count"))
            .and_then(|x| x.as_u64())
            .unwrap_or(0),
        icon_file,
        game_dir_inside_root: inside,
    })
}

/// Analyse un dossier .xoelauncher de l'ancienne version.
#[tauri::command]
fn scan_old_launcher(path: String) -> Result<OldScan, String> {
    let root = PathBuf::from(&path);
    if !root.is_dir() {
        return Err("Ce dossier n'existe pas.".into());
    }
    if root == xoe_dir() {
        return Err("Ce dossier est celui de la version actuelle du launcher.".into());
    }

    let mut instances: Vec<OldInstance> = fs::read_dir(root.join("instances"))
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().and_then(|x| x.to_str()).map(|x| x.eq_ignore_ascii_case("json")).unwrap_or(false))
        .filter_map(|p| parse_old_instance(&root, &p))
        .collect();
    instances.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));

    let mut skins: Vec<OldSkin> = fs::read_dir(root.join("skins"))
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().and_then(|x| x.to_str()).map(|x| x.eq_ignore_ascii_case("png")).unwrap_or(false))
        .map(|p| OldSkin {
            filename: p.file_name().unwrap_or_default().to_string_lossy().to_string(),
            name: p.file_stem().unwrap_or_default().to_string_lossy().to_string(),
        })
        .collect();
    skins.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));

    let settings = fs::read_to_string(root.join("settings.json"))
        .ok()
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok());

    if instances.is_empty() && skins.is_empty() && settings.is_none() {
        return Err("Aucune donnée de l'ancien XoeLauncher trouvée dans ce dossier.".into());
    }
    Ok(OldScan { path, instances, skins, settings })
}

/// Copie l'icône d'une ancienne instance vers le dossier des instances actuelles.
#[tauri::command]
fn import_old_instance_icon(root: String, icon_file: String, dest_filename: String) -> Result<(), String> {
    if !is_plain_file_name(&icon_file) || !is_plain_file_name(&dest_filename) {
        return Err("Nom de fichier invalide".into());
    }
    ensure_dirs();
    let src = PathBuf::from(&root).join("instances").join(&icon_file);
    let dst = instances_dir().join(&dest_filename);
    fs::copy(&src, &dst).map(|_| ()).map_err(|e| e.to_string())
}

/// Copie des skins de l'ancienne version vers la liste "Mes skins".
/// Un skin identique déjà présent est ignoré ; un nom déjà pris reçoit un suffixe.
/// Retourne le nombre de skins réellement ajoutés.
#[tauri::command]
fn import_old_skins(root: String, filenames: Vec<String>) -> Result<usize, String> {
    ensure_dirs();
    let src_dir = PathBuf::from(&root).join("skins");
    let mut added = 0usize;
    for name in filenames {
        if !is_plain_file_name(&name) {
            continue;
        }
        let bytes = match fs::read(src_dir.join(&name)) {
            Ok(b) => b,
            Err(_) => continue,
        };
        let stem = Path::new(&name)
            .file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_else(|| "skin".into());
        let mut dst = skins_dir().join(format!("{stem}.png"));
        let mut n = 2;
        let mut duplicate = false;
        while dst.exists() {
            if fs::read(&dst).map(|existing| existing == bytes).unwrap_or(false) {
                duplicate = true;
                break;
            }
            dst = skins_dir().join(format!("{stem} ({n}).png"));
            n += 1;
        }
        if duplicate {
            continue;
        }
        if fs::write(&dst, &bytes).is_ok() {
            added += 1;
        }
    }
    Ok(added)
}

/// Supprime complètement un ancien dossier .xoelauncher (racine).
/// Garde-fous : le dossier doit s'appeler ".xoelauncher", ne pas être le dossier
/// de la version actuelle ni en contenir un, et contenir des données reconnaissables.
#[tauri::command]
fn delete_old_launcher(path: String) -> Result<(), String> {
    let root = PathBuf::from(&path);
    if root.file_name().and_then(|n| n.to_str()) != Some(".xoelauncher") {
        return Err("Le dossier à supprimer doit s'appeler « .xoelauncher ».".into());
    }
    if !root.is_dir() {
        return Err("Ce dossier n'existe pas.".into());
    }
    let canon = fs::canonicalize(&root).map_err(|e| e.to_string())?;
    let current = fs::canonicalize(xoe_dir()).unwrap_or_else(|_| xoe_dir());
    if canon == current || current.starts_with(&canon) {
        return Err("Ce dossier contient les données de la version actuelle : suppression refusée.".into());
    }
    let looks_old = ["instances", "skins", "settings.json"].iter().any(|n| root.join(n).exists());
    if !looks_old {
        return Err("Ce dossier ne ressemble pas à un ancien dossier XoeLauncher : suppression refusée.".into());
    }
    fs::remove_dir_all(&root).map_err(|e| e.to_string())
}

/// Retourne le chemin détecté du dossier .minecraft (voir minecraft_dir()).
#[tauri::command]
fn get_minecraft_dir() -> String {
    minecraft_dir().to_string_lossy().to_string()
}

/// Crée un dossier (et ses parents) s'il n'existe pas déjà. Utilisé pour
/// garantir que le dossier de jeu par défaut d'une instance existe avant
/// le premier lancement.
#[tauri::command]
fn ensure_dir_exists(path: String) -> Result<(), String> {
    let p = clean_abs_dir(&path)?;
    fs::create_dir_all(&p).map_err(|e| e.to_string())
}

// ─── Versions Minecraft (manifest Mojang) ─────────────────────────────────────

/// Récupère le texte du manifeste (live, avec repli sur le cache disque en
/// cas d'échec réseau). Fonction interne partagée entre la commande exposée
/// au frontend et fetch_version_json_internal (qui a besoin de résoudre
/// l'URL d'une version précise à partir de ce même manifeste).
async fn fetch_manifest_text(client: &Client) -> Result<String, String> {
    let cache_path = cache_dir().join("version_manifest.json");

    let live = client
        .get("https://piston-meta.mojang.com/mc/game/version_manifest_v2.json")
        .send().await;

    match live {
        Ok(resp) if resp.status().is_success() => {
            let text = resp.text().await.map_err(|e| e.to_string())?;
            ensure_dirs();
            let _ = fs::write(&cache_path, &text);
            Ok(text)
        }
        _ => fs::read_to_string(&cache_path).map_err(|_| {
            "Impossible de récupérer la liste des versions (hors-ligne et aucun cache local disponible).".to_string()
        }),
    }
}

#[tauri::command]
async fn get_version_manifest(state: State<'_, AppState>) -> Result<String, String> {
    let client = state.client.lock().await;
    fetch_manifest_text(&client).await
}

// ─── Version JSON individuelle ─────────────────────────────────────────────

/// Récupère (avec cache disque permanent — le contenu ne change jamais une
/// fois publié par Mojang) le JSON détaillé d'une version précise, en
/// résolvant d'abord son URL depuis le manifeste général.
async fn fetch_version_json_internal(client: &Client, version_id: &str) -> Result<Value, String> {
    let cache_path = cache_dir().join("versions").join(format!("{version_id}.json"));
    if let Ok(text) = fs::read_to_string(&cache_path) {
        if let Ok(v) = serde_json::from_str::<Value>(&text) { return Ok(v); }
    }

    let manifest_text = fetch_manifest_text(client).await?;
    let manifest: Value = serde_json::from_str(&manifest_text).map_err(|e| e.to_string())?;
    let url = manifest["versions"].as_array()
        .and_then(|arr| arr.iter().find(|v| v["id"] == version_id))
        .and_then(|v| v["url"].as_str())
        .ok_or_else(|| format!("Version '{version_id}' introuvable dans le manifeste"))?
        .to_string();

    let text = client.get(&url).send().await.map_err(|e| e.to_string())?
        .text().await.map_err(|e| e.to_string())?;

    let _ = fs::create_dir_all(cache_dir().join("versions"));
    let _ = fs::write(&cache_path, &text);

    serde_json::from_str(&text).map_err(|e| e.to_string())
}

/// Expose le JSON détaillé d'une version au frontend (informations, futures
/// étapes de téléchargement du jeu, etc.).
#[tauri::command]
async fn get_version_json(state: State<'_, AppState>, version_id: String) -> Result<String, String> {
    let client = state.client.lock().await;
    let v = fetch_version_json_internal(&client, &version_id).await?;
    serde_json::to_string(&v).map_err(|e| e.to_string())
}

// ─── Skins par défaut (extraits du client.jar de Mojang) ─────────────────────
// Les skins par défaut ne sont PAS embarqués dans le launcher : ils appartiennent
// à Mojang. On les lit dans `assets/minecraft/textures/entity/player/{wide,slim}`
// d'un client.jar récent (celui d'une instance déjà installée, sinon le dernier
// client officiel, téléchargé une seule fois et vérifié par SHA-1), puis on les
// met en cache dans `.xoelauncher/cache/default_skins`.

const DEFAULT_SKIN_NAMES: [&str; 9] = [
    "alex", "ari", "efe", "kai", "makena", "noor", "steve", "sunny", "zuri",
];
const DEFAULT_SKIN_VARIANTS: [&str; 2] = ["wide", "slim"];
const PNG_MAGIC: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];

fn default_skins_cache_dir() -> PathBuf {
    cache_dir().join("default_skins")
}

/// Lit les 18 PNG du cache ; `None` s'il en manque un ou s'il est invalide.
fn read_cached_default_skins() -> Option<std::collections::HashMap<String, String>> {
    let mut out = std::collections::HashMap::new();
    for variant in DEFAULT_SKIN_VARIANTS {
        for name in DEFAULT_SKIN_NAMES {
            let bytes = fs::read(default_skins_cache_dir().join(variant).join(format!("{name}.png"))).ok()?;
            if bytes.len() < 8 || bytes[..8] != PNG_MAGIC {
                return None;
            }
            out.insert(format!("{variant}/{name}"), STANDARD.encode(&bytes));
        }
    }
    Some(out)
}

/// Extrait les 18 skins d'un client.jar vers le cache. Échoue si le jar est trop
/// ancien (dossiers `wide`/`slim` apparus avec Minecraft 1.19.3).
fn extract_default_skins_from_jar(jar: &Path) -> Result<(), String> {
    let file = fs::File::open(jar).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
    let mut found: Vec<(String, String, Vec<u8>)> = Vec::new();
    for variant in DEFAULT_SKIN_VARIANTS {
        for name in DEFAULT_SKIN_NAMES {
            let entry_name = format!("assets/minecraft/textures/entity/player/{variant}/{name}.png");
            let mut entry = archive.by_name(&entry_name).map_err(|_| format!("« {entry_name} » absent du jar"))?;
            if entry.size() > 1_000_000 {
                return Err("Skin par défaut anormalement volumineux".into());
            }
            let mut buf = Vec::new();
            entry.read_to_end(&mut buf).map_err(|e| e.to_string())?;
            if buf.len() < 8 || buf[..8] != PNG_MAGIC {
                return Err(format!("« {entry_name} » n'est pas un PNG valide"));
            }
            found.push((variant.to_string(), name.to_string(), buf));
        }
    }
    for (variant, name, bytes) in found {
        let dir = default_skins_cache_dir().join(&variant);
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        fs::write(dir.join(format!("{name}.png")), bytes).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Cherche, parmi les clients déjà installés, un jar qui contient les skins.
fn extract_default_skins_from_local_jars() -> bool {
    let versions = minecraft_dir().join("versions");
    let Ok(rd) = fs::read_dir(&versions) else { return false };
    let mut jars: Vec<(std::time::SystemTime, PathBuf)> = Vec::new();
    for e in rd.flatten() {
        let dir = e.path();
        let Some(id) = dir.file_name().map(|n| n.to_string_lossy().to_string()) else { continue };
        let jar = dir.join(format!("{id}.jar"));
        if let Ok(meta) = fs::metadata(&jar) {
            jars.push((meta.modified().unwrap_or(std::time::UNIX_EPOCH), jar));
        }
    }
    jars.sort_by(|a, b| b.0.cmp(&a.0));
    jars.iter().take(12).any(|(_, jar)| extract_default_skins_from_jar(jar).is_ok())
}

/// Télécharge le dernier client officiel (SHA-1 vérifié), en extrait les skins,
/// puis supprime le jar temporaire.
async fn extract_default_skins_from_latest_release(client: &Client) -> Result<(), String> {
    let manifest_text = fetch_manifest_text(client).await?;
    let manifest: Value = serde_json::from_str(&manifest_text).map_err(|e| e.to_string())?;
    let latest = manifest["latest"]["release"].as_str().ok_or("Manifeste Mojang invalide")?.to_string();
    let vjson = fetch_version_json_internal(client, &latest).await?;
    let dl = &vjson["downloads"]["client"];
    let url = dl["url"].as_str().ok_or("URL du client.jar manquante")?;
    let sha1 = dl["sha1"].as_str().ok_or("SHA-1 du client.jar manquant")?;
    let bytes = client.get(url).send().await.map_err(|e| e.to_string())?
        .bytes().await.map_err(|e| e.to_string())?;
    if sha1_hex(&bytes) != sha1 {
        return Err("Le client.jar téléchargé ne correspond pas au SHA-1 attendu (téléchargement rejeté).".into());
    }
    fs::create_dir_all(cache_dir()).map_err(|e| e.to_string())?;
    let tmp = cache_dir().join("default_skins_client.tmp.jar");
    fs::write(&tmp, &bytes).map_err(|e| e.to_string())?;
    let res = extract_default_skins_from_jar(&tmp);
    let _ = fs::remove_file(&tmp);
    res
}

/// Renvoie les 18 skins par défaut (`"wide/steve"` -> PNG en base64).
#[tauri::command]
async fn load_default_skins(state: State<'_, AppState>) -> Result<std::collections::HashMap<String, String>, String> {
    if let Some(map) = read_cached_default_skins() {
        return Ok(map);
    }
    if !extract_default_skins_from_local_jars() {
        let client = state.client.lock().await.clone();
        extract_default_skins_from_latest_release(&client).await?;
    }
    read_cached_default_skins().ok_or_else(|| "Skins par défaut introuvables dans le client.jar".to_string())
}

// ─── Java Runtime ───────────────────────────────────────────────────────────
// Reproduit fidèlement le mécanisme du launcher officiel :
// Version Manifest -> Version JSON -> javaVersion.component ->
// Java Runtime Manifest ("all.json") -> manifeste par-fichier -> téléchargement
// individuel de chaque fichier avec vérification SHA-1.
// (Mojang ne distribue PAS le runtime sous forme d'archive .zip/.tar.gz — le
// launcher officiel télécharge chaque fichier séparément, exactement comme
// les assets. On reproduit ce même mécanisme réel.)

const JAVA_RUNTIME_MANIFEST_URL: &str =
    "https://piston-meta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json";

fn sha1_hex(data: &[u8]) -> String {
    use sha1::{Digest, Sha1};
    let mut hasher = Sha1::new();
    hasher.update(data);
    hasher.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

// ─── Sécurité : téléchargements vérifiés & chemins sûrs ──────────────────────

/// Taille maximale acceptée pour un fichier téléchargé en mémoire (garde-fou).
const MAX_DOWNLOAD_BYTES: u64 = 1024 * 1024 * 1024;

/// Télécharge `url` (HTTPS uniquement) et vérifie la taille et l'empreinte
/// SHA-1 AVANT de rendre les octets : un fichier altéré n'est jamais écrit.
/// `sha1` / `size` vides ou nuls = pas de vérification correspondante
/// (cas des rares entrées sans empreinte publiée).
async fn fetch_verified(http: &Client, url: &str, sha1: &str, size: u64) -> Result<Vec<u8>, String> {
    if !url.starts_with("https://") {
        return Err(format!("URL non sécurisée refusée : {url}"));
    }
    let resp = http.get(url).send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {} pour {url}", resp.status()));
    }
    if let Some(len) = resp.content_length() {
        if len > MAX_DOWNLOAD_BYTES { return Err("Fichier trop volumineux".into()); }
    }
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_DOWNLOAD_BYTES { return Err("Fichier trop volumineux".into()); }
    if size > 0 && bytes.len() as u64 != size {
        return Err(format!("Taille inattendue pour {url} ({} octets au lieu de {size})", bytes.len()));
    }
    if !sha1.is_empty() && !sha1_hex(&bytes).eq_ignore_ascii_case(sha1) {
        return Err(format!("Empreinte SHA-1 invalide pour {url} — fichier rejeté"));
    }
    Ok(bytes.to_vec())
}

/// Écrit un fichier de façon atomique (fichier temporaire puis renommage).
fn write_atomic(dest: &std::path::Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = dest.parent() { fs::create_dir_all(parent).map_err(|e| e.to_string())?; }
    let mut tmp = dest.as_os_str().to_owned();
    tmp.push(".part");
    let tmp = PathBuf::from(tmp);
    fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    fs::rename(&tmp, dest).map_err(|e| { let _ = fs::remove_file(&tmp); e.to_string() })
}

/// Dossier absolu fourni par le frontend : doit être absolu, sans `..`.
fn clean_abs_dir(s: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(s);
    if !p.is_absolute() { return Err("Chemin invalide (absolu requis)".into()); }
    if p.components().any(|c| matches!(c, std::path::Component::ParentDir)) {
        return Err("Chemin invalide".into());
    }
    Ok(p)
}

/// Sous-dossier relatif sûr à l'intérieur d'un dossier de jeu.
fn game_subdir(game_dir: &str, sub: &str) -> Result<PathBuf, String> {
    Ok(clean_abs_dir(game_dir)?.join(safe_rel(sub)?))
}

/// N'accepte comme Java de lancement que l'exécutable `java` / `javaw` d'un runtime
/// géré par le launcher (dossier `runtime` de .minecraft) : jamais un programme arbitraire.
fn validate_java_path(java: &str) -> Result<PathBuf, String> {
    let p = clean_abs_dir(java)?;
    let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("").to_lowercase();
    if !matches!(name.as_str(), "java" | "java.exe" | "javaw" | "javaw.exe") {
        return Err("Exécutable Java refusé".into());
    }
    let root = fs::canonicalize(minecraft_dir().join("runtime")).map_err(|_| "Runtime Java introuvable".to_string())?;
    let real = fs::canonicalize(&p).map_err(|_| "Java introuvable".to_string())?;
    if !real.starts_with(&root) { return Err("Java en dehors du runtime géré par le launcher : refusé".into()); }
    Ok(p)
}

/// Un nom de fichier seul (aucun séparateur, ni `..`, ni lecteur).
fn single_component(name: &str) -> Result<&str, String> {
    let mut it = std::path::Path::new(name).components();
    match (it.next(), it.next()) {
        (Some(std::path::Component::Normal(_)), None) => Ok(name),
        _ => Err("Nom de fichier invalide".into()),
    }
}

/// Clé de plateforme utilisée par Mojang dans le manifeste des runtimes Java.
fn java_platform_key() -> &'static str {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", "x86_64")  => "windows-x64",
        ("windows", "x86")     => "windows-x86",
        ("windows", "aarch64") => "windows-arm64",
        ("macos", "aarch64")   => "mac-os-arm64",
        ("macos", _)           => "mac-os",
        ("linux", "x86")       => "linux-i386",
        _                      => "linux",
    }
}

fn runtime_base_dir(component: &str) -> PathBuf {
    minecraft_dir()
        .join("runtime")
        .join(component)
        .join(java_platform_key())
        .join(component)
}

/// Résout le chemin de l'exécutable java à l'intérieur d'un runtime déjà
/// téléchargé (structure spécifique à macOS via jre.bundle).
fn java_executable_path(runtime_dir: &PathBuf) -> PathBuf {
    #[cfg(target_os = "windows")]
    { runtime_dir.join("bin").join("java.exe") }
    #[cfg(target_os = "macos")]
    {
        let bundled = runtime_dir.join("jre.bundle").join("Contents").join("Home").join("bin").join("java");
        if bundled.exists() { bundled } else { runtime_dir.join("bin").join("java") }
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    { runtime_dir.join("bin").join("java") }
}

async fn fetch_java_runtime_all_json(client: &Client) -> Result<Value, String> {
    let cache_path = cache_dir().join("java_runtime_all.json");

    let live = client.get(JAVA_RUNTIME_MANIFEST_URL).send().await;
    let text = match live {
        Ok(resp) if resp.status().is_success() => {
            let t = resp.text().await.map_err(|e| e.to_string())?;
            ensure_dirs();
            let _ = fs::write(&cache_path, &t);
            t
        }
        _ => fs::read_to_string(&cache_path).map_err(|_| {
            "Impossible de récupérer le manifeste des runtimes Java (hors-ligne et aucun cache local).".to_string()
        })?,
    };
    serde_json::from_str(&text).map_err(|e| e.to_string())
}

#[derive(Deserialize)]
struct RuntimeManifest {
    files: std::collections::HashMap<String, RuntimeFileEntry>,
}

#[derive(Deserialize)]
struct RuntimeFileEntry {
    #[serde(rename = "type")]
    kind: String,
    // Utilisé uniquement sous #[cfg(unix)] pour positionner le bit exécutable —
    // évite un warning dead_code sur les plateformes où il n'est pas lu.
    #[allow(dead_code)]
    executable: Option<bool>,
    downloads: Option<RuntimeFileDownloads>,
    target: Option<String>,
}

#[derive(Deserialize)]
struct RuntimeFileDownloads {
    raw: RuntimeRawDownload,
}

#[derive(Deserialize)]
struct RuntimeRawDownload {
    sha1: String,
    size: u64,
    url: String,
}

#[derive(Clone, Serialize)]
struct LaunchProgressPayload {
    instance_id:   String,
    stage:         String, // "java_runtime" | "client_jar" | "libraries" | "assets"
    action:        String, // "checking" (vérification SHA-1) | "downloading" (téléchargement réel)
    file_name:     String,
    current_bytes: u64,
    total_bytes:   u64,
    files_done:    u32,
    files_total:   u32,
}

/// Trace du launcher destinée à l'onglet Console (type [LAUNCHER]).
#[derive(Clone, Serialize)]
struct LauncherLogPayload {
    instance_id: String,
    level:       String, // "info" | "warn" | "error"
    message:     String,
}

fn launcher_log(app: &tauri::AppHandle, instance_id: &str, level: &str, message: impl Into<String>) {
    let _ = app.emit("launcher-log", LauncherLogPayload {
        instance_id: instance_id.to_string(),
        level:       level.to_string(),
        message:     message.into(),
    });
}

fn fmt_mb(bytes: u64) -> String { format!("{:.1} Mo", bytes as f64 / 1_048_576.0) }

/// Télécharge (si nécessaire — chaque fichier existant est vérifié par SHA-1
/// et resservi tel quel s'il correspond déjà) le Java Runtime requis pour la
/// version Minecraft donnée, puis retourne le chemin de l'exécutable java.
#[tauri::command]
async fn ensure_java_runtime(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    instance_id: String,
    minecraft_version: String,
) -> Result<String, String> {
    let client = state.client.lock().await;
    launcher_log(&app, &instance_id, "info", format!("Résolution du Java Runtime requis par Minecraft {minecraft_version}…"));

    // 1. Version JSON -> javaVersion.component (repli "jre-legacy" pour les
    //    très anciennes versions qui ne déclarent pas ce champ).
    let version_json = fetch_version_json_internal(&client, &minecraft_version).await?;
    let component = version_json.get("javaVersion")
        .and_then(|j| j.get("component"))
        .and_then(|c| c.as_str())
        .unwrap_or("jre-legacy")
        .to_string();

    // 2. all.json -> entrée plateforme+composant -> URL du manifeste par-fichier
    let all_json = fetch_java_runtime_all_json(&client).await?;
    let platform = java_platform_key();
    let manifest_url = all_json.get(platform)
        .and_then(|p| p.get(&component))
        .and_then(|c| c.as_array())
        .and_then(|arr| arr.first())
        .and_then(|entry| entry.get("manifest"))
        .and_then(|m| m.get("url"))
        .and_then(|u| u.as_str())
        .ok_or_else(|| format!("Runtime Java '{component}' introuvable pour la plateforme {platform}"))?
        .to_string();

    // 3. Manifeste par-fichier de ce runtime précis
    let manifest_text = client.get(&manifest_url).send().await.map_err(|e| e.to_string())?
        .text().await.map_err(|e| e.to_string())?;
    let manifest: RuntimeManifest = serde_json::from_str(&manifest_text).map_err(|e| e.to_string())?;

    let runtime_dir = runtime_base_dir(&component);
    fs::create_dir_all(&runtime_dir).map_err(|e| e.to_string())?;

    let total_bytes: u64 = manifest.files.values()
        .filter_map(|f| f.downloads.as_ref().map(|d| d.raw.size))
        .sum();
    let files_total = manifest.files.len() as u32;

    let mut current_bytes: u64 = 0;
    let mut files_done: u32 = 0;
    let mut java_downloaded: u32 = 0;
    launcher_log(&app, &instance_id, "info", format!(
        "Java Runtime « {component} » ({platform}) : {files_total} fichiers à vérifier ({})", fmt_mb(total_bytes)));

    for (rel_path, file_entry) in manifest.files.iter() {
        if state.cancelled.lock().await.remove(&instance_id) {
            return Err("__CANCELLED__".to_string());
        }
        let full_path = runtime_dir.join(rel_path);
        let mut was_download = false;

        match file_entry.kind.as_str() {
            "directory" => {
                let _ = fs::create_dir_all(&full_path);
            }
            "link" => {
                if let Some(target) = &file_entry.target {
                    if let Some(parent) = full_path.parent() { let _ = fs::create_dir_all(parent); }
                    #[cfg(unix)]
                    { let _ = std::os::unix::fs::symlink(target, &full_path); }
                    #[cfg(windows)]
                    { let _ = fs::write(&full_path, target); } // repli simple — peu utilisé côté Windows
                }
            }
            "file" => {
                if let Some(downloads) = &file_entry.downloads {
                    let needs_download = match fs::read(&full_path) {
                        Ok(existing) => sha1_hex(&existing) != downloads.raw.sha1,
                        Err(_) => true,
                    };
                    was_download = needs_download;
                    if needs_download {
                        if let Some(parent) = full_path.parent() { let _ = fs::create_dir_all(parent); }
                        let bytes = fetch_verified(&client, &downloads.raw.url, &downloads.raw.sha1, downloads.raw.size).await?;
                        write_atomic(&full_path, &bytes)?;

                        #[cfg(unix)]
                        if file_entry.executable.unwrap_or(false) {
                            use std::os::unix::fs::PermissionsExt;
                            let _ = fs::set_permissions(&full_path, fs::Permissions::from_mode(0o755));
                        }
                    }
                    current_bytes += downloads.raw.size;
                }
            }
            _ => {}
        }

        files_done += 1;
        if was_download { java_downloaded += 1; }
        let _ = app.emit("launch-progress", LaunchProgressPayload {
            instance_id: instance_id.clone(),
            stage: "java_runtime".to_string(),
            action: if was_download { "downloading".to_string() } else { "checking".to_string() },
            file_name: rel_path.clone(),
            current_bytes,
            total_bytes,
            files_done,
            files_total,
        });
    }

    let java_exe = java_executable_path(&runtime_dir).to_string_lossy().to_string();
    launcher_log(&app, &instance_id, "info", format!(
        "Java Runtime prêt : {java_downloaded} fichier(s) téléchargé(s), {} déjà à jour — {java_exe}",
        files_done.saturating_sub(java_downloaded)));
    Ok(java_exe)
}

// ─── Téléchargement du jeu (client.jar, libraries, assets) ────────────────────
// Reproduit le mécanisme du launcher officiel : lecture des "libraries" avec
// évaluation des règles de plateforme (rules), téléchargement de l'assetIndex
// puis de chaque objet référencé, vérification SHA-1 systématique (un fichier
// déjà présent et valide n'est jamais retéléchargé).

/// Nom d'OS tel qu'utilisé dans les "rules" du JSON de version Mojang
/// (particularité : macOS y est nommé "osx", pas "macos").
fn os_name_for_rules() -> &'static str {
    match std::env::consts::OS {
        "windows" => "windows",
        "macos"   => "osx",
        _         => "linux",
    }
}

/// Évalue un tableau "rules" de librairie (allow/disallow selon l'OS courant).
/// Absence de règles => la librairie s'applique toujours.
fn library_applies(rules: &Value) -> bool {
    let arr = match rules.as_array() { Some(a) => a, None => return true };
    let mut allowed = false;
    for rule in arr {
        let action = rule.get("action").and_then(|a| a.as_str()).unwrap_or("allow");
        let os_matches = match rule.get("os") {
            None => true,
            Some(os) => {
                let name_ok = os.get("name").and_then(|n| n.as_str())
                    .map(|n| n == os_name_for_rules()).unwrap_or(true);
                let arch_ok = os.get("arch").and_then(|a| a.as_str())
                    .map(|a| a == std::env::consts::ARCH).unwrap_or(true);
                name_ok && arch_ok
            }
        };
        if os_matches {
            allowed = action == "allow";
        }
    }
    allowed
}

/// Reconstruit un chemin Maven (group/artifact/version/artifact-version.jar)
/// à partir d'une coordonnée "group:artifact:version[:classifier]" — utilisé
/// en repli pour les (rares) librairies très anciennes sans "downloads.artifact".
fn maven_path_from_name(name: &str) -> Option<String> {
    let parts: Vec<&str> = name.split(':').collect();
    if parts.len() < 3 { return None; }
    let group = parts[0].replace('.', "/");
    let artifact = parts[1];
    let version = parts[2];
    let filename = match parts.get(3) {
        Some(c) => format!("{artifact}-{version}-{c}.jar"),
        None => format!("{artifact}-{version}.jar"),
    };
    Some(format!("{group}/{artifact}/{version}/{filename}"))
}

/// Extrait le contenu d'un jar de natives (hors META-INF) directement dans
/// le dossier natives de l'instance en cours de préparation.
fn extract_natives_jar(jar_path: &PathBuf, dest_dir: &PathBuf) {
    let file = match fs::File::open(jar_path) { Ok(f) => f, Err(_) => return };
    let mut archive = match zip::ZipArchive::new(file) { Ok(a) => a, Err(_) => return };
    for i in 0..archive.len() {
        let mut entry = match archive.by_index(i) { Ok(e) => e, Err(_) => continue };
        let name = String::from_utf8_lossy(entry.name_raw()).into_owned();
        if name.starts_with("META-INF/") || name.ends_with('/') { continue; }
        // Anti zip-slip : chemin relatif strictement interne, sinon l'entrée est ignorée.
        let rel = match safe_rel(&name) { Ok(r) if !r.as_os_str().is_empty() => r, _ => continue };
        let out_path = dest_dir.join(rel);
        if let Some(parent) = out_path.parent() { let _ = fs::create_dir_all(parent); }
        let mut buf = Vec::new();
        if (&mut entry).take(512 * 1024 * 1024).read_to_end(&mut buf).is_ok() {
            let _ = fs::write(&out_path, &buf);
        }
    }
}

#[derive(Serialize)]
struct GameFilesResult {
    client_jar_path: String,
    natives_dir:     String,
    classpath:       Vec<String>,
    assets_dir:      String,
    asset_index_id:  String,
}

// ─── Sons : versions antérieures à a1.1.2_01 ─────────────────────────────────

/// Première version d'Alpha disposant de sons. Les versions plus anciennes
/// (Classic, Indev, Infdev, premières Alpha) n'avaient aucun son : leur copier
/// le dossier "resources" legacy dans le gameDir n'a donc aucun intérêt.
const FIRST_VERSION_WITH_SOUND: &str = "a1.1.2_01";

/// Décide, d'après le manifeste Mojang, si `version_id` possède des sons.
/// Le manifeste est trié du plus récent au plus ancien : un index plus grand
/// signifie une version plus ancienne. En cas de doute (version ou référence
/// introuvable), on garde le comportement historique (= avec sons).
fn manifest_says_has_sound(manifest: &Value, version_id: &str) -> bool {
    let versions = match manifest.get("versions").and_then(|v| v.as_array()) {
        Some(v) => v,
        None => return true,
    };
    let position = |id: &str| versions.iter().position(|v| v.get("id").and_then(|i| i.as_str()) == Some(id));
    match (position(version_id), position(FIRST_VERSION_WITH_SOUND)) {
        (Some(v), Some(first)) => v <= first,
        _ => true,
    }
}

/// Indique si la version possède des sons. Seules les versions de type
/// "old_alpha" peuvent précéder a1.1.2_01 : pour toutes les autres, aucune
/// requête réseau n'est nécessaire.
async fn version_has_sound(client: &Client, version_json: &Value, version_id: &str) -> bool {
    if version_json.get("type").and_then(|t| t.as_str()) != Some("old_alpha") {
        return true;
    }
    match fetch_manifest_text(client).await.ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()) {
        Some(manifest) => manifest_says_has_sound(&manifest, version_id),
        None => true,
    }
}

/// Télécharge (ou vérifie/complète) tous les fichiers nécessaires au
/// lancement d'une version Vanilla : client.jar, librairies applicables à la
/// plateforme courante (+ natives extraites), et l'intégralité des assets
/// référencés par l'assetIndex de cette version.
#[tauri::command]
async fn download_game_files(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    instance_id: String,
    minecraft_version: String,
    game_dir: String,
    mod_loader: Option<String>,
    mod_loader_version: Option<String>,
    java_path: Option<String>,
) -> Result<GameFilesResult, String> {
    // On clone le Client (peu coûteux, basé sur un Arc interne) puis on relâche
    // immédiatement le verrou, pour pouvoir l'utiliser librement dans des
    // tâches concurrentes (téléchargement des assets) sans le garder verrouillé.
    let http: Client = state.client.lock().await.clone();

    // JSON Vanilla (client.jar, natives, dossier de base) + JSON de lancement :
    // identique en Vanilla, fusionné avec le profil du loader pour Fabric / Quilt.
    single_component(&minecraft_version)?;
    let vanilla_json = fetch_version_json_internal(&http, &minecraft_version).await?;
    // Forge / NeoForge : leur installation (qui a besoin du client.jar) se fait plus
    // bas ; d'ici là on part du JSON Vanilla.
    let forge_like = matches!(mod_loader.as_deref(), Some("forge") | Some("neoforge"));
    let (mut version_json, mut version_id) = if forge_like {
        (vanilla_json.clone(), minecraft_version.clone())
    } else {
        loaders::resolve_version_json(
            &http, &minecraft_version, mod_loader.as_deref(), mod_loader_version.as_deref(),
        ).await?
    };
    let mc_dir = minecraft_dir();
    let version_dir = mc_dir.join("versions").join(&minecraft_version);
    fs::create_dir_all(&version_dir).map_err(|e| e.to_string())?;
    launcher_log(&app, &instance_id, "info", format!(
        "Préparation des fichiers du jeu : Minecraft {minecraft_version}, loader {} {} (version « {version_id} »)",
        mod_loader.as_deref().unwrap_or("vanilla"), mod_loader_version.as_deref().unwrap_or("")));

    let _ = fs::write(
        version_dir.join(format!("{minecraft_version}.json")),
        serde_json::to_string_pretty(&vanilla_json).unwrap_or_default(),
    );
    if version_id != minecraft_version {
        let merged_dir = mc_dir.join("versions").join(&version_id);
        if fs::create_dir_all(&merged_dir).is_ok() {
            let _ = fs::write(
                merged_dir.join(format!("{version_id}.json")),
                serde_json::to_string_pretty(&version_json).unwrap_or_default(),
            );
        }
    }

    // ── 1. Client JAR ──────────────────────────────────────────────────────
    if state.cancelled.lock().await.remove(&instance_id) {
        return Err("__CANCELLED__".to_string());
    }
    let client_jar_path = version_dir.join(format!("{minecraft_version}.jar"));
    let client_dl = version_json.get("downloads").and_then(|d| d.get("client"))
        .ok_or_else(|| format!(
            "Le JSON de la version {minecraft_version} ne contient pas d'entrée downloads.client — \
             cette version ne peut pas être lancée automatiquement (fichier client manquant)."
        ))?;
    {
        let dl = client_dl;
        let sha1 = dl.get("sha1").and_then(|s| s.as_str()).unwrap_or("");
        let url  = dl.get("url").and_then(|s| s.as_str()).ok_or("URL du client.jar manquante")?;
        let size = dl.get("size").and_then(|s| s.as_u64()).unwrap_or(0);

        let needs_dl = match fs::read(&client_jar_path) {
            Ok(bytes) => sha1_hex(&bytes) != sha1,
            Err(_) => true,
        };
        if needs_dl {
            let bytes = fetch_verified(&http, url, sha1, size).await?;
            write_atomic(&client_jar_path, &bytes)?;
        }
        launcher_log(&app, &instance_id, "info", format!(
            "Client Minecraft {minecraft_version}.jar : {} ({})",
            if needs_dl { "téléchargé" } else { "déjà à jour" }, fmt_mb(size)));
        let _ = app.emit("launch-progress", LaunchProgressPayload {
            instance_id: instance_id.clone(),
            stage: "client_jar".to_string(),
            action: if needs_dl { "downloading".to_string() } else { "checking".to_string() },
            file_name: format!("{minecraft_version}.jar"),
            current_bytes: size,
            total_bytes: size,
            files_done: 1,
            files_total: 1,
        });
    }

    // ── 1b. Forge / NeoForge : installation (processeurs Java, sans console) ──
    if forge_like {
        let loader = mod_loader.as_deref().unwrap_or("forge");
        let ver = mod_loader_version.as_deref().map(str::trim).filter(|v| !v.is_empty())
            .ok_or_else(|| "Aucune version de mod loader n'est définie pour cette instance.".to_string())?;
        let java = java_path.as_deref().filter(|j| !j.is_empty())
            .ok_or_else(|| "Chemin de Java manquant pour installer le mod loader.".to_string())?;
        launcher_log(&app, &instance_id, "info", format!("Installation du mod loader {loader} {ver} (installeur exécuté avec Java, sans console)…"));
        let (installed, id) = loaders::install_forge_like(
            &app, &state, &http, &instance_id, loader, &minecraft_version, ver, java, &vanilla_json,
        ).await?;
        version_json = installed;
        version_id = id;
        launcher_log(&app, &instance_id, "info", format!("Mod loader prêt : version « {version_id} »"));
        let merged_dir = mc_dir.join("versions").join(&version_id);
        if fs::create_dir_all(&merged_dir).is_ok() {
            let _ = fs::write(
                merged_dir.join(format!("{version_id}.json")),
                serde_json::to_string_pretty(&version_json).unwrap_or_default(),
            );
        }
    }

    // ── 2. Librairies (+ natives) ──────────────────────────────────────────
    let libraries_dir = mc_dir.join("libraries");
    let natives_dir = version_dir.join("natives");
    fs::create_dir_all(&natives_dir).map_err(|e| e.to_string())?;

    let mut classpath: Vec<String> = Vec::new();
    let empty_arr: Vec<Value> = Vec::new();
    let libs = version_json.get("libraries").and_then(|l| l.as_array()).unwrap_or(&empty_arr);

    // (url, sha1, nom affiché, taille, chemin destination, est-une-native, obligatoire)
    // « obligatoire » : librairies du mod loader — leur absence ferait planter le jeu.
    let mut lib_downloads: Vec<(String, String, String, u64, PathBuf, bool, bool)> = Vec::new();
    let mut lib_total_bytes: u64 = 0;

    for lib in libs {
        if let Some(rules) = lib.get("rules") {
            if !library_applies(rules) { continue; }
        }
        let name = lib.get("name").and_then(|n| n.as_str()).unwrap_or("").to_string();

        if let Some(artifact) = lib.get("downloads").and_then(|d| d.get("artifact")) {
            let path = artifact.get("path").and_then(|p| p.as_str())
                .map(|s| s.to_string())
                .or_else(|| maven_path_from_name(&name));
            if let Some(path) = path {
                let sha1 = artifact.get("sha1").and_then(|s| s.as_str()).unwrap_or("").to_string();
                let url  = artifact.get("url").and_then(|s| s.as_str())
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| format!("https://libraries.minecraft.net/{path}"));
                let size = artifact.get("size").and_then(|s| s.as_u64()).unwrap_or(0);
                let dest = libraries_dir.join(safe_rel(&path)?);
                lib_total_bytes += size;
                classpath.push(dest.to_string_lossy().to_string());
                lib_downloads.push((url, sha1, name.clone(), size, dest, false, false));
            }
        } else if lib.get("downloads").is_none() {
            // Très anciennes versions : aucune section "downloads" du tout,
            // uniquement un "name" à résoudre en chemin Maven classique.
            // Librairie du mod loader (Fabric / Quilt) : dépôt Maven indiqué par "url".
            if let Some(path) = maven_path_from_name(&name) {
                let repo = lib.get("url").and_then(|u| u.as_str());
                let url = match repo {
                    Some(base) => format!("{}/{path}", base.trim_end_matches('/')),
                    None => format!("https://libraries.minecraft.net/{path}"),
                };
                let sha1 = lib.get("sha1").and_then(|s| s.as_str()).unwrap_or("").to_string();
                let size = lib.get("size").and_then(|s| s.as_u64()).unwrap_or(0);
                let dest = libraries_dir.join(safe_rel(&path)?);
                lib_total_bytes += size;
                classpath.push(dest.to_string_lossy().to_string());
                lib_downloads.push((url, sha1, name.clone(), size, dest, false, repo.is_some()));
            }
        }

        // Natives ancien format (classifiers + map "natives") — versions historiques.
        if let (Some(classifiers), Some(natives_map)) = (
            lib.get("downloads").and_then(|d| d.get("classifiers")),
            lib.get("natives"),
        ) {
            if let Some(raw_key) = natives_map.get(os_name_for_rules()).and_then(|c| c.as_str()) {
                let arch_bits = if cfg!(target_pointer_width = "64") { "64" } else { "32" };
                let classifier_key = raw_key.replace("${arch}", arch_bits);
                if let Some(native) = classifiers.get(&classifier_key) {
                    let path = native.get("path").and_then(|p| p.as_str()).unwrap_or("").to_string();
                    let sha1 = native.get("sha1").and_then(|s| s.as_str()).unwrap_or("").to_string();
                    let url  = native.get("url").and_then(|s| s.as_str())
                        .map(|s| s.to_string())
                        .unwrap_or_else(|| format!("https://libraries.minecraft.net/{path}"));
                    let size = native.get("size").and_then(|s| s.as_u64()).unwrap_or(0);
                    let dest = libraries_dir.join(safe_rel(&path)?);
                    lib_total_bytes += size;
                    lib_downloads.push((url, sha1, format!("{name} (natives)"), size, dest, true, false));
                }
            }
        }
    }

    let lib_files_total = lib_downloads.len() as u32;
    let mut lib_current_bytes: u64 = 0;
    let mut lib_files_done: u32 = 0;
    let mut lib_downloaded: u32 = 0;
    let mut lib_failed: u32 = 0;
    launcher_log(&app, &instance_id, "info", format!("Librairies : {lib_files_total} fichiers à vérifier ({})", fmt_mb(lib_total_bytes)));

    for (url, sha1, name, size, dest, is_native, required) in &lib_downloads {
        if state.cancelled.lock().await.remove(&instance_id) {
            return Err("__CANCELLED__".to_string());
        }
        let needs_dl = if sha1.is_empty() {
            !dest.exists()
        } else {
            match fs::read(dest) {
                Ok(bytes) => sha1_hex(&bytes) != *sha1,
                Err(_) => true,
            }
        };
        if needs_dl {
            if let Some(parent) = dest.parent() { let _ = fs::create_dir_all(parent); }
            match fetch_verified(&http, url, sha1, 0).await {
                Ok(bytes) => { let _ = write_atomic(dest, &bytes); }
                Err(e) => launcher_log(&app, &instance_id, "warn", format!("Librairie {name} rejetée : {e}")),
            }
            // Une librairie individuelle en échec n'interrompt pas tout le
            // téléchargement — certaines entrées optionnelles (ex: natives
            // d'une autre plateforme déjà filtrées) peuvent légitimement 404.
            // Exception : les librairies du mod loader sont indispensables.
            if *required && !dest.exists() {
                launcher_log(&app, &instance_id, "error", format!("Librairie du mod loader introuvable : {name} ({url})"));
                return Err(format!("Impossible de télécharger la librairie « {name} » du mod loader."));
            }
            if dest.exists() {
                lib_downloaded += 1;
            } else {
                lib_failed += 1;
                launcher_log(&app, &instance_id, "warn", format!("Échec du téléchargement de la librairie {name} ({url})"));
            }
        }
        if *is_native {
            extract_natives_jar(dest, &natives_dir);
        }

        lib_current_bytes += size;
        lib_files_done += 1;
        let _ = app.emit("launch-progress", LaunchProgressPayload {
            instance_id: instance_id.clone(),
            stage: "libraries".to_string(),
            action: if needs_dl { "downloading".to_string() } else { "checking".to_string() },
            file_name: name.clone(),
            current_bytes: lib_current_bytes,
            total_bytes: lib_total_bytes,
            files_done: lib_files_done,
            files_total: lib_files_total,
        });
    }

    launcher_log(&app, &instance_id, if lib_failed > 0 { "warn" } else { "info" }, format!(
        "Librairies : {lib_downloaded} téléchargée(s), {} déjà à jour, {lib_failed} en échec ; classpath de {} entrées",
        (lib_files_done as usize).saturating_sub(lib_downloaded as usize + lib_failed as usize), classpath.len()));

    // ── 3. Assets ───────────────────────────────────────────────────────────
    let asset_index_obj = version_json.get("assetIndex")
        .ok_or("assetIndex manquant dans le JSON de version")?;
    let asset_index_id = asset_index_obj.get("id").and_then(|s| s.as_str()).unwrap_or("legacy").to_string();
    let asset_index_url = asset_index_obj.get("url").and_then(|s| s.as_str())
        .ok_or("URL assetIndex manquante")?.to_string();

    let assets_dir  = mc_dir.join("assets");
    let indexes_dir = assets_dir.join("indexes");
    let objects_dir = assets_dir.join("objects");
    fs::create_dir_all(&indexes_dir).map_err(|e| e.to_string())?;
    fs::create_dir_all(&objects_dir).map_err(|e| e.to_string())?;

    let index_path = indexes_dir.join(format!("{asset_index_id}.json"));
    let asset_index_sha1 = asset_index_obj.get("sha1").and_then(|s| s.as_str()).unwrap_or("").to_string();
    let asset_index_size = asset_index_obj.get("size").and_then(|s| s.as_u64()).unwrap_or(0);
    let cached_index = fs::read_to_string(&index_path).ok()
        .filter(|t| asset_index_sha1.is_empty() || sha1_hex(t.as_bytes()).eq_ignore_ascii_case(&asset_index_sha1));
    let index_text = match cached_index {
        Some(t) => t,
        None => {
            let bytes = fetch_verified(&http, &asset_index_url, &asset_index_sha1, asset_index_size).await?;
            let t = String::from_utf8(bytes).map_err(|e| e.to_string())?;
            let _ = write_atomic(&index_path, t.as_bytes());
            t
        }
    };
    let index_json: Value = serde_json::from_str(&index_text).map_err(|e| e.to_string())?;
    let is_virtual        = index_json.get("virtual").and_then(|v| v.as_bool()).unwrap_or(false);
    let map_to_resources  = index_json.get("map_to_resources").and_then(|v| v.as_bool()).unwrap_or(false);
    // Avant a1.1.2_01 le jeu n'avait pas de son : inutile de créer le dossier
    // "resources" dans le gameDir de l'instance.
    let needs_legacy_resources = (is_virtual || map_to_resources)
        && version_has_sound(&http, &version_json, &minecraft_version).await;

    let objects = index_json.get("objects").and_then(|o| o.as_object())
        .ok_or("objects manquant dans l'index d'assets")?;

    let asset_total_bytes: u64 = objects.values()
        .filter_map(|o| o.get("size").and_then(|s| s.as_u64()))
        .sum();
    let asset_files_total = objects.len() as u32;

    // Téléchargement concurrent (borné) — plusieurs milliers de petits fichiers
    // en série seraient beaucoup trop lents ; le launcher officiel parallélise
    // aussi ce téléchargement.
    if state.cancelled.lock().await.remove(&instance_id) {
        return Err("__CANCELLED__".to_string());
    }

    launcher_log(&app, &instance_id, "info", format!(
        "Ressources (index « {asset_index_id} ») : {asset_files_total} objets à vérifier ({})", fmt_mb(asset_total_bytes)));
    let assets_downloaded = Arc::new(AtomicU32::new(0));
    let assets_failed = Arc::new(AtomicU32::new(0));
    let progress_counter = Arc::new(Mutex::new((0u64, 0u32)));
    let semaphore = Arc::new(tokio::sync::Semaphore::new(16));
    let cancelled_set = Arc::clone(&state.cancelled);
    // Dossier "resources" legacy (sons, etc. des très vieilles versions) —
    // placé dans le gameDir PROPRE à cette instance, pas dans le .minecraft
    // partagé, pour que chaque instance reste isolée.
    let legacy_base = clean_abs_dir(&game_dir)?.join("resources");
    let mut tasks = Vec::new();

    for (asset_path, meta) in objects.iter() {
        let hash = meta.get("hash").and_then(|h| h.as_str()).unwrap_or("").to_string();
        let size = meta.get("size").and_then(|s| s.as_u64()).unwrap_or(0);
        // Empreinte attendue : 40 caractères hexadécimaux (sert aussi de nom de fichier).
        if hash.len() != 40 || !hash.chars().all(|c| c.is_ascii_hexdigit()) { continue; }
        let subpath = format!("{}/{}", &hash[0..2], hash);
        let dest = objects_dir.join(&subpath);
        let legacy_dest = if needs_legacy_resources {
            safe_rel(asset_path).ok().filter(|r| !r.as_os_str().is_empty()).map(|r| legacy_base.join(r))
        } else {
            None
        };

        let http_task   = http.clone();
        let app_task    = app.clone();
        let instance_id_task = instance_id.clone();
        let progress_task = Arc::clone(&progress_counter);
        let semaphore_task = Arc::clone(&semaphore);
        let cancelled_task = Arc::clone(&cancelled_set);
        let asset_path_task = asset_path.clone();
        let dl_task = Arc::clone(&assets_downloaded);
        let failed_task = Arc::clone(&assets_failed);

        tasks.push(tokio::spawn(async move {
            let _permit = semaphore_task.acquire().await;

            // Vérification non destructive ici (lecture seule) — le nettoyage
            // définitif du flag se fait une seule fois après la fin du lot.
            if cancelled_task.lock().await.contains(&instance_id_task) {
                return;
            }

            let needs_dl = match fs::read(&dest) {
                Ok(bytes) => sha1_hex(&bytes) != hash,
                Err(_) => true,
            };
            if needs_dl {
                if let Some(parent) = dest.parent() { let _ = fs::create_dir_all(parent); }
                let url = format!("https://resources.download.minecraft.net/{subpath}");
                if let Ok(bytes) = fetch_verified(&http_task, &url, &hash, size).await {
                    let _ = write_atomic(&dest, &bytes);
                }
                if dest.exists() { dl_task.fetch_add(1, Ordering::Relaxed); }
                else { failed_task.fetch_add(1, Ordering::Relaxed); }
            }
            if let Some(legacy) = &legacy_dest {
                if !legacy.exists() {
                    if let Some(parent) = legacy.parent() { let _ = fs::create_dir_all(parent); }
                    if let Ok(bytes) = fs::read(&dest) { let _ = fs::write(legacy, &bytes); }
                }
            }

            let mut counter = progress_task.lock().await;
            counter.0 += size;
            counter.1 += 1;
            let _ = app_task.emit("launch-progress", LaunchProgressPayload {
                instance_id: instance_id_task,
                stage: "assets".to_string(),
                action: if needs_dl { "downloading".to_string() } else { "checking".to_string() },
                file_name: asset_path_task,
                current_bytes: counter.0,
                total_bytes: asset_total_bytes,
                files_done: counter.1,
                files_total: asset_files_total,
            });
        }));
    }

    for t in tasks { let _ = t.await; }
    {
        let dl = assets_downloaded.load(Ordering::Relaxed);
        let failed = assets_failed.load(Ordering::Relaxed);
        launcher_log(&app, &instance_id, if failed > 0 { "warn" } else { "info" }, format!(
            "Ressources : {dl} téléchargée(s), {} déjà à jour, {failed} en échec",
            (asset_files_total as usize).saturating_sub((dl + failed) as usize)));
    }

    // Si l'annulation a été demandée pendant le téléchargement des assets,
    // certaines tâches se sont arrêtées tôt : on le signale maintenant.
    if state.cancelled.lock().await.remove(&instance_id) {
        return Err("__CANCELLED__".to_string());
    }

    Ok(GameFilesResult {
        client_jar_path: client_jar_path.to_string_lossy().to_string(),
        natives_dir: natives_dir.to_string_lossy().to_string(),
        classpath,
        assets_dir: assets_dir.to_string_lossy().to_string(),
        asset_index_id,
    })
}

// ─── Lancement du processus Java ────────────────────────────────────────────
// Construit la ligne de commande exactement comme le launcher officiel :
// substitution des placeholders (${classpath}, ${auth_player_name}, ...) dans
// les gabarits "arguments.jvm" / "arguments.game" du JSON de version (ou
// repli legacy pour les versions < 1.13 qui n'ont qu'un "minecraftArguments").

fn classpath_separator() -> &'static str {
    if cfg!(target_os = "windows") { ";" } else { ":" }
}

fn substitute_placeholders(template: &str, vars: &std::collections::HashMap<&str, String>) -> String {
    let mut result = template.to_string();
    for (key, value) in vars {
        result = result.replace(&format!("${{{key}}}"), value);
    }
    result
}

/// Évalue une règle d'argument (os + features). Contrairement aux règles de
/// librairies, celles-ci peuvent aussi porter sur des "features" (démo,
/// résolution personnalisée…) — aucune n'étant supportée pour l'instant,
/// toute règle qui en exige une est considérée non satisfaite.
fn argument_rule_matches(rules: &Value) -> bool {
    let arr = match rules.as_array() { Some(a) => a, None => return true };
    let mut allowed = false;
    for rule in arr {
        let action = rule.get("action").and_then(|a| a.as_str()).unwrap_or("allow");
        let os_ok = match rule.get("os") {
            None => true,
            Some(os) => os.get("name").and_then(|n| n.as_str())
                .map(|n| n == os_name_for_rules()).unwrap_or(true),
        };
        let features_ok = rule.get("features").is_none();
        if os_ok && features_ok {
            allowed = action == "allow";
        }
    }
    allowed
}

/// Résout un tableau "arguments.jvm" ou "arguments.game" (chaînes simples ou
/// objets conditionnels {rules, value}) en une liste de tokens finaux.
fn resolve_arguments(arr: &Value, vars: &std::collections::HashMap<&str, String>) -> Vec<String> {
    let mut out = Vec::new();
    let items = match arr.as_array() { Some(a) => a, None => return out };
    for item in items {
        if let Some(s) = item.as_str() {
            out.push(substitute_placeholders(s, vars));
        } else if item.is_object() {
            let applies = item.get("rules").map(argument_rule_matches).unwrap_or(true);
            if !applies { continue; }
            match item.get("value") {
                Some(Value::String(s)) => out.push(substitute_placeholders(s, vars)),
                Some(Value::Array(values)) => {
                    for v in values {
                        if let Some(s) = v.as_str() { out.push(substitute_placeholders(s, vars)); }
                    }
                }
                _ => {}
            }
        }
    }
    out
}

/// Lance le jeu : construit la commande Java complète (arguments JVM requis
/// par la version + mémoire + arguments personnalisés de l'instance, classe
/// principale, arguments de jeu) et démarre le processus. Retourne son PID,
/// utilisé ensuite pour la surveillance / l'arrêt (kill_game_process).
#[tauri::command]
async fn launch_game(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    instance_id: String,
    minecraft_version: String,
    game_dir: String,
    java_path: String,
    mut classpath: Vec<String>,
    natives_dir: String,
    assets_dir: String,
    asset_index_id: String,
    ram_min_mb: u32,
    ram_max_mb: u32,
    jvm_args: Vec<String>,
    player_name: String,
    player_uuid: String,
    account_id: Option<String>,
    user_type: String,
    mod_loader: Option<String>,
    mod_loader_version: Option<String>,
) -> Result<u32, String> {
    let http: Client = state.client.lock().await.clone();
    // Fabric / Quilt : JSON Mojang fusionné avec le profil du loader (mainClass,
    // librairies et arguments du loader) ; Vanilla : JSON Mojang tel quel.
    let (version_json, version_id) = loaders::resolve_version_json(
        &http, &minecraft_version, mod_loader.as_deref(), mod_loader_version.as_deref(),
    ).await?;

    let vanilla_jar = minecraft_dir().join("versions").join(&minecraft_version).join(format!("{minecraft_version}.jar"));
    // Forge / NeoForge : comme le launcher officiel, le jar du client est présenté sous
    // le nom de la version du loader (versions/<id>/<id>.jar). Le démarrage modulaire
    // de Forge ignore justement le fichier « ${version_name}.jar » : avec le jar vanilla
    // sous son nom d'origine il serait chargé comme un module en doublon des classes
    // Minecraft patchées, et le jeu planterait juste après l'initialisation de FML.
    let client_jar = if matches!(mod_loader.as_deref(), Some("forge") | Some("neoforge")) && version_id != minecraft_version {
        let dir = minecraft_dir().join("versions").join(&version_id);
        let target = dir.join(format!("{version_id}.jar"));
        let same = match (fs::metadata(&target), fs::metadata(&vanilla_jar)) {
            (Ok(a), Ok(b)) => a.len() == b.len(),
            _ => false,
        };
        if !same {
            fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            fs::copy(&vanilla_jar, &target)
                .map_err(|e| format!("Impossible de préparer le client pour le mod loader : {e}"))?;
        }
        target
    } else {
        vanilla_jar
    };
    classpath.push(client_jar.to_string_lossy().to_string());
    let classpath_str = classpath.join(classpath_separator());

    let mut vars: std::collections::HashMap<&str, String> = std::collections::HashMap::new();
    vars.insert("natives_directory",   natives_dir.clone());
    vars.insert("launcher_name",       "XoeLauncher".to_string());
    vars.insert("launcher_version",    "2.1.1".to_string());
    vars.insert("classpath",           classpath_str.clone());
    vars.insert("library_directory",   minecraft_dir().join("libraries").to_string_lossy().to_string());
    vars.insert("classpath_separator", classpath_separator().to_string());
    vars.insert("auth_player_name",    player_name.clone());
    vars.insert("version_name",        version_id.clone());
    vars.insert("game_directory",      game_dir.clone());
    vars.insert("assets_root",         assets_dir.clone());
    // ${game_assets} est l'ancien placeholder (versions < 1.7.10) — il doit
    // pointer vers le dossier "resources" legacy (sons, etc. par nom réel,
    // pas hashés), lui-même désormais isolé dans le gameDir de l'instance
    // plutôt que partagé dans .minecraft (voir download_game_files).
    let legacy_resources_dir = clean_abs_dir(&game_dir)?.join("resources");
    vars.insert("game_assets",         legacy_resources_dir.to_string_lossy().to_string());
    vars.insert("assets_index_name",   asset_index_id.clone());
    vars.insert("auth_uuid",           player_uuid.clone());
    // Le jeton est lu ICI, côté Rust : l'interface ne le voit jamais.
    let access_token = match (&account_id, user_type.as_str()) {
        (Some(id), "msa") => get_tokens(&state, id)?.access,
        _ => String::new(),
    };
    vars.insert("auth_access_token",   if access_token.is_empty() { "0".to_string() } else { access_token.clone() });
    vars.insert("user_type",           user_type.clone());
    vars.insert("version_type",        version_json.get("type").and_then(|t| t.as_str()).unwrap_or("release").to_string());
    vars.insert("auth_xuid",           player_uuid.clone());
    vars.insert("clientid",            String::new());
    vars.insert("user_properties",     "{}".to_string());

    // ── Arguments JVM ──
    let mut final_jvm_args: Vec<String> = vec![
        format!("-Xms{ram_min_mb}M"),
        format!("-Xmx{ram_max_mb}M"),
    ];

    if let Some(jvm_arr) = version_json.get("arguments").and_then(|a| a.get("jvm")) {
        final_jvm_args.extend(resolve_arguments(jvm_arr, &vars));
    } else {
        // Versions historiques (< 1.13) sans "arguments.jvm" explicite.
        final_jvm_args.push(format!("-Djava.library.path={natives_dir}"));
        final_jvm_args.push("-cp".to_string());
        final_jvm_args.push(classpath_str.clone());
    }

    // Arguments JVM personnalisés de l'instance, ajoutés après les arguments requis.
    final_jvm_args.extend(jvm_args.iter().cloned());

    let main_class = version_json.get("mainClass").and_then(|m| m.as_str())
        .unwrap_or("net.minecraft.client.main.Main").to_string();

    // ── Arguments de jeu ──
    let mut game_args: Vec<String> = Vec::new();
    if let Some(game_arr) = version_json.get("arguments").and_then(|a| a.get("game")) {
        game_args.extend(resolve_arguments(game_arr, &vars));
    } else if let Some(legacy) = version_json.get("minecraftArguments").and_then(|m| m.as_str()) {
        for token in legacy.split_whitespace() {
            game_args.push(substitute_placeholders(token, &vars));
        }
    }

    fs::create_dir_all(&game_dir).map_err(|e| e.to_string())?;

    // Trace de la commande (jeton d'accès masqué) pour l'onglet Console.
    {
        let short = |a: &String| if a.chars().count() > 160 { format!("{}…", a.chars().take(160).collect::<String>()) } else { a.clone() };
        launcher_log(&app, &instance_id, "info", format!("Java : {java_path}"));
        launcher_log(&app, &instance_id, "info", format!("Classe principale : {main_class}"));
        launcher_log(&app, &instance_id, "info", format!("Dossier de jeu : {game_dir}"));
        launcher_log(&app, &instance_id, "info", format!("Arguments JVM : {}", final_jvm_args.iter().map(short).collect::<Vec<_>>().join(" ")));
        let mut shown: Vec<String> = Vec::new();
        let mut hide_next = false;
        for a in &game_args {
            if hide_next { shown.push("***".into()); hide_next = false; continue; }
            if a == "--accessToken" || a == "--uuid" || a == "--xuid" || a == "--clientId" { hide_next = true; }
            shown.push(a.clone());
        }
        launcher_log(&app, &instance_id, "info", format!("Arguments du jeu : {}", shown.join(" ")));
    }

    let logs_dir = clean_abs_dir(&game_dir)?.join("logs");
    let _ = fs::create_dir_all(&logs_dir);
    let log_file = fs::File::create(logs_dir.join("xoelauncher-output.log")).ok();

    let java_path = validate_java_path(&java_path)?.to_string_lossy().to_string();
    let mut command = std::process::Command::new(&java_path);
    command
        .args(&final_jvm_args)
        .arg(&main_class)
        .args(&game_args)
        .current_dir(&game_dir)
        // Sortie standard / erreur du jeu → lue par le launcher (onglet Console) et
        // recopiée dans logs/xoelauncher-output.log. Précieux quand le jeu plante
        // avant d'avoir pu écrire son propre latest.log.
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = command.spawn().map_err(|e| {
        launcher_log(&app, &instance_id, "error", format!("Impossible de lancer Java : {e}"));
        format!("Impossible de lancer Java : {e}")
    })?;
    let pid = child.id();
    if let Ok(mut set) = state.game_pids.lock() { set.insert(pid); }
    let game_pids = Arc::clone(&state.game_pids);
    launcher_log(&app, &instance_id, "info", format!("Processus Java démarré (PID {pid})"));

    // Lecture des sorties du jeu : deux fils (stdout / stderr) → un canal → un fil
    // qui regroupe les lignes par paquets (≈ 40 ms) avant de les envoyer au frontend
    // et de les écrire dans le fichier journal.
    let (tx, rx) = std::sync::mpsc::channel::<(bool, String)>();
    for (pipe, is_err) in [
        (child.stdout.take().map(|p| Box::new(p) as Box<dyn Read + Send>), false),
        (child.stderr.take().map(|p| Box::new(p) as Box<dyn Read + Send>), true),
    ] {
        let Some(pipe) = pipe else { continue };
        let tx = tx.clone();
        std::thread::spawn(move || {
            use std::io::BufRead;
            let mut reader = std::io::BufReader::new(pipe);
            let mut buf: Vec<u8> = Vec::new();
            loop {
                buf.clear();
                match reader.read_until(b'\n', &mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {
                        let text = String::from_utf8_lossy(&buf).trim_end_matches(['\r', '\n']).to_string();
                        if tx.send((is_err, text)).is_err() { break; }
                    }
                }
            }
        });
    }
    drop(tx);

    let (done_tx, done_rx) = std::sync::mpsc::channel::<()>();
    let window_seen = Arc::new(std::sync::atomic::AtomicBool::new(false));
    {
        let window_seen = Arc::clone(&window_seen);
        let app_log = app.clone();
        let id_log = instance_id.clone();
        std::thread::spawn(move || {
            use std::io::Write;
            let mut file = log_file;
            while let Ok(first) = rx.recv() {
                let mut batch = vec![first];
                let deadline = std::time::Instant::now() + std::time::Duration::from_millis(40);
                while batch.len() < 500 {
                    let now = std::time::Instant::now();
                    if now >= deadline { break; }
                    match rx.recv_timeout(deadline - now) {
                        Ok(item) => batch.push(item),
                        Err(_) => break,
                    }
                }
                if let Some(f) = file.as_mut() {
                    for (_, text) in &batch { let _ = writeln!(f, "{text}"); }
                }
                if !window_seen.load(std::sync::atomic::Ordering::Relaxed)
                    && batch.iter().any(|(_, text)| is_window_ready_line(text))
                {
                    window_seen.store(true, std::sync::atomic::Ordering::Relaxed);
                    launcher_log(&app_log, &id_log, "info", "Fenêtre du jeu détectée (d'après le journal du jeu)");
                    let _ = app_log.emit("game-window-detected", serde_json::json!({ "instance_id": id_log }));
                }
                let lines: Vec<serde_json::Value> = batch.into_iter()
                    .map(|(is_err, text)| serde_json::json!({ "stream": if is_err { "stderr" } else { "stdout" }, "text": text }))
                    .collect();
                let _ = app_log.emit("game-log", serde_json::json!({ "instance_id": id_log, "lines": lines }));
            }
            let _ = done_tx.send(());
        });
    }

    // Surveille la fin du processus en arrière-plan pour prévenir le frontend
    // (libère l'état "instance en cours", transforme le bouton Annuler en
    // bouton Terminé, etc.). On laisse d'abord le temps aux dernières lignes de
    // sortie d'arriver dans la Console.
    let app_clone = app.clone();
    let instance_id_clone = instance_id.clone();
    let started_at = std::time::Instant::now();
    tokio::spawn(async move {
        let result = tokio::task::spawn_blocking(move || {
            let status = child.wait();
            let _ = done_rx.recv_timeout(std::time::Duration::from_secs(3));
            status
        }).await;
        let exit_code = match result {
            Ok(Ok(status)) => status.code().unwrap_or(-1),
            _ => -1,
        };
        if let Ok(mut set) = game_pids.lock() { set.remove(&pid); }
        let secs = started_at.elapsed().as_secs();
        launcher_log(&app_clone, &instance_id_clone, if exit_code == 0 { "info" } else { "warn" }, format!(
            "Processus Java terminé (code {exit_code}) après {}m {:02}s", secs / 60, secs % 60));
        let _ = app_clone.emit("game-exited", serde_json::json!({
            "instance_id": instance_id_clone,
            "exit_code": exit_code,
        }));
    });

    // Filet de sécurité : si aucune ligne connue n'est vue (mod qui masque les
    // journaux, version très ancienne…), on considère le jeu ouvert après 90 s
    // pour que l'interface ne reste jamais bloquée sur « Instance lancée ».
    let app_detect = app.clone();
    let instance_id_detect = instance_id.clone();
    tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(90)).await;
        if !window_seen.swap(true, std::sync::atomic::Ordering::Relaxed) {
            launcher_log(&app_detect, &instance_id_detect, "info", "Fenêtre du jeu supposée ouverte (aucune ligne de journal reconnue)");
            let _ = app_detect.emit("game-window-detected", serde_json::json!({
                "instance_id": instance_id_detect,
            }));
        }
    });

    Ok(pid)
}

/// Le jeu a-t-il fini d'ouvrir sa fenêtre ? On le déduit de SES PROPRES journaux
/// (aucune énumération des fenêtres du système) : ces lignes sont écrites par
/// Minecraft juste après la création de la fenêtre et du contexte graphique.
fn is_window_ready_line(line: &str) -> bool {
    const MARKERS: [&str; 5] = [
        "Backend library:",       // 1.14+ : « Backend library: LWJGL version 3.x »
        "LWJGL Version:",         // versions plus anciennes
        "OpenAL initialized",
        "Sound engine started",
        "Created: 1024x512x4",    // premier atlas de textures (après la création de la fenêtre)
    ];
    MARKERS.iter().any(|m| line.contains(m))
}

/// Génère l'UUID "hors-ligne" d'un pseudo, selon l'algorithme standard
/// utilisé par Minecraft en mode non-authentifié (UUID v3 dérivé du MD5 de
/// "OfflinePlayer:<pseudo>") — nécessaire pour lancer le jeu avec un compte
/// hors-ligne, exactement comme le fait le launcher officiel / les serveurs
/// en mode offline.
#[tauri::command]
fn generate_offline_uuid(username: String) -> String {
    let digest = md5::compute(format!("OfflinePlayer:{username}"));
    let mut bytes = digest.0;
    bytes[6] = (bytes[6] & 0x0f) | 0x30; // version 3
    bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant RFC 4122
    let hex: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    format!("{}-{}-{}-{}-{}", &hex[0..8], &hex[8..12], &hex[12..16], &hex[16..20], &hex[20..32])
}

/// Demande l'annulation coopérative d'un lancement en cours de téléchargement
/// (bouton Annuler). Les boucles de téléchargement (Java Runtime, client jar,
/// librairies, assets) vérifient ce flag à intervalles réguliers et
/// s'interrompent proprement dès qu'elles le trouvent.
#[tauri::command]
async fn cancel_launch(state: State<'_, AppState>, instance_id: String) -> Result<(), String> {
    state.cancelled.lock().await.insert(instance_id);
    Ok(())
}

// ─── Comportement post-lancement ────────────────────────────────────────────

/// Applique le comportement choisi dans Paramètres → une fois le jeu lancé :
/// - "close"      : ferme complètement le launcher
/// - "background" : masque la fenêtre (l'app continue de tourner, icône dans
///                   la zone de notification pour la rouvrir)
/// - "keep_open"  : ne fait rien, le launcher reste affiché normalement
#[tauri::command]
fn apply_post_launch_behavior(app: tauri::AppHandle, behavior: String) -> Result<(), String> {
    match behavior.as_str() {
        "close" => app.exit(0),
        "background" => {
            hide_main_window_to_tray(&app);
        }
        _ => {} // "keep_open" ou valeur inconnue : ne rien faire
    }
    Ok(())
}

/// Réaffiche et met au premier plan la fenêtre principale — utilisé par le
/// clic sur l'icône de la zone de notification quand le launcher tourne en
/// arrière-plan.
#[tauri::command]
fn show_main_window(app: tauri::AppHandle) -> Result<(), String> {
    restore_main_window(&app);
    Ok(())
}

/// Identifiant de l'icône de la zone de notification.
const TRAY_ID: &str = "xoe-tray";

/// Affiche / masque l'icône de la zone de notification : elle n'existe visuellement
/// que lorsque la fenêtre du launcher est masquée.
fn set_tray_visible(app: &tauri::AppHandle, visible: bool) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_visible(visible);
    }
}

/// Masque la fenêtre principale et affiche l'icône de la zone de notification.
fn hide_main_window_to_tray(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
        set_tray_visible(app, true);
    }
}

/// Réaffiche la fenêtre principale (la sort de la réduction si besoin, la met au
/// premier plan) et retire l'icône de la zone de notification.
fn restore_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
    set_tray_visible(app, false);
}

/// Termine de force le processus du jeu en cours (bouton Annuler / Terminer).
#[tauri::command]
fn kill_game_process(state: State<'_, AppState>, pid: u32) -> Result<(), String> {
    // Uniquement un processus de jeu démarré par ce launcher (jamais un PID arbitraire).
    let known = state.game_pids.lock().map(|s| s.contains(&pid)).unwrap_or(false);
    if !known { return Err("Processus inconnu : arrêt refusé".into()); }
    #[cfg(windows)]
    {
        std::process::Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/F"])
            .output()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(unix)]
    {
        std::process::Command::new("kill")
            .args(["-9", &pid.to_string()])
            .output()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Ouvre un dossier dans l'explorateur de fichiers du système. Le crée
/// d'abord s'il n'existe pas encore, pour éviter une erreur silencieuse.
#[tauri::command]
fn open_in_explorer(path: String) -> Result<(), String> {
    let p = clean_abs_dir(&path)?;
    if !p.exists() {
        fs::create_dir_all(&p).map_err(|e| e.to_string())?;
    }
    // Uniquement des dossiers : ouvrir un fichier reviendrait à l'exécuter.
    if !p.is_dir() { return Err("Ce n'est pas un dossier".into()); }
    open::that(&p).map_err(|e| e.to_string())
}

/// Expose le dossier .xoelauncher/instances/ (config des instances) au frontend,
/// pour le bouton "Ouvrir le dossier de configuration" de l'onglet Dossiers.
#[tauri::command]
fn get_instances_dir() -> String {
    instances_dir().to_string_lossy().to_string()
}

/// Supprime uniquement l'icône d'une instance (utilisé lors de la suppression
/// de l'instance elle-même, ou du remplacement de son icône).
#[tauri::command]
fn delete_instance_icon(filename: String) -> Result<(), String> {
    let safe = filename.replace(['/', '\\'], "_");
    let path = instances_dir().join(&safe);
    if !path.starts_with(instances_dir()) { return Err("Chemin invalide".into()); }
    if path.exists() { fs::remove_file(&path).map_err(|e| e.to_string())?; }
    Ok(())
}

// ─── Contenu d'instance (mods / resourcepacks / shaderpacks) ─────────────────

#[derive(Serialize)]
pub struct ContentItem {
    pub filename:     String,          // nom exact sur le disque (fichier ou dossier)
    pub name:         String,          // nom affiché (métadonnées si trouvées, sinon filename)
    pub icon_base64:  Option<String>,
}

fn read_zip_entry_bytes(archive: &mut zip::ZipArchive<fs::File>, name: &str) -> Option<Vec<u8>> {
    let mut file = archive.by_name(name).ok()?;
    let mut buf = Vec::new();
    file.read_to_end(&mut buf).ok()?;
    Some(buf)
}

#[derive(Serialize)]
struct ScreenshotEntry {
    path: String,
    name: String,
    /// Date de modification (secondes depuis l'epoch Unix).
    modified: u64,
}

/// Les `limit` captures d'écran les plus récentes (png / jpg) du dossier
/// `<gameDir>/screenshots`, de la plus récente à la plus ancienne.
/// Dossier absent ou vide → liste vide.
#[tauri::command]
fn list_recent_screenshots(game_dir: String, limit: usize) -> Result<Vec<ScreenshotEntry>, String> {
    let dir = clean_abs_dir(&game_dir)?.join("screenshots");
    if !dir.is_dir() { return Ok(vec![]); }

    let mut shots: Vec<ScreenshotEntry> = Vec::new();
    for entry in fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten() {
        let path = entry.path();
        let ext = path.extension().and_then(|e| e.to_str()).map(|e| e.to_lowercase()).unwrap_or_default();
        if !matches!(ext.as_str(), "png" | "jpg" | "jpeg") { continue; }
        let Ok(meta) = entry.metadata() else { continue };
        if !meta.is_file() { continue; }
        let modified = meta.modified().ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        shots.push(ScreenshotEntry {
            path: path.to_string_lossy().to_string(),
            name: path.file_name().unwrap_or_default().to_string_lossy().to_string(),
            modified,
        });
    }
    shots.sort_by(|a, b| b.modified.cmp(&a.modified).then_with(|| b.name.cmp(&a.name)));
    shots.truncate(limit);
    Ok(shots)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GalleryRoot {
    id: String,
    game_dir: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GalleryEntry {
    instance_id: String,
    game_dir: String,
    path: String,
    name: String,
    /// Date de modification (secondes depuis l'epoch Unix).
    modified: u64,
    /// Taille du fichier en octets.
    size: u64,
}

/// Toutes les captures (png / jpg) des dossiers `<gameDir>/screenshots` des
/// instances données. Aucun tri : le frontend trie selon le nom ou la date.
#[tauri::command]
fn list_gallery(roots: Vec<GalleryRoot>) -> Result<Vec<GalleryEntry>, String> {
    let mut out: Vec<GalleryEntry> = Vec::new();
    for root in roots {
        if root.game_dir.is_empty() { continue; }
        let dir = PathBuf::from(&root.game_dir).join("screenshots");
        let Ok(rd) = fs::read_dir(&dir) else { continue };
        for entry in rd.flatten() {
            let path = entry.path();
            let ext = path.extension().and_then(|e| e.to_str()).map(|e| e.to_lowercase()).unwrap_or_default();
            if !matches!(ext.as_str(), "png" | "jpg" | "jpeg") { continue; }
            let Ok(meta) = entry.metadata() else { continue };
            if !meta.is_file() { continue; }
            let modified = meta.modified().ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            out.push(GalleryEntry {
                instance_id: root.id.clone(),
                game_dir: root.game_dir.clone(),
                path: path.to_string_lossy().to_string(),
                name: path.file_name().unwrap_or_default().to_string_lossy().to_string(),
                modified,
                size: meta.len(),
            });
        }
    }
    Ok(out)
}

/// Supprime une capture — uniquement si elle se trouve bien dans
/// `<gameDir>/screenshots`.
#[tauri::command]
fn delete_screenshot(game_dir: String, path: String) -> Result<(), String> {
    let dir = fs::canonicalize(clean_abs_dir(&game_dir)?.join("screenshots")).map_err(|e| e.to_string())?;
    let file = fs::canonicalize(&path).map_err(|e| e.to_string())?;
    if !file.starts_with(&dir) || !file.is_file() { return Err("Chemin invalide".into()); }
    fs::remove_file(&file).map_err(|e| e.to_string())
}

#[cfg(windows)]
fn reveal_file(p: &std::path::Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    let win = p.to_string_lossy().replace('/', "\\");
    std::process::Command::new("explorer")
        .raw_arg(format!("/select,\"{}\"", win))
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[cfg(target_os = "macos")]
fn reveal_file(p: &std::path::Path) -> Result<(), String> {
    std::process::Command::new("open").arg("-R").arg(p).spawn().map(|_| ()).map_err(|e| e.to_string())
}

#[cfg(all(not(windows), not(target_os = "macos")))]
fn reveal_file(p: &std::path::Path) -> Result<(), String> {
    let dir = p.parent().unwrap_or(p);
    open::that(dir).map_err(|e| e.to_string())
}

/// Ouvre l'explorateur de fichiers en sélectionnant le fichier (Windows / macOS) ;
/// sous Linux, ouvre le dossier qui le contient.
#[tauri::command]
fn reveal_in_explorer(path: String) -> Result<(), String> {
    let p = clean_abs_dir(&path)?;
    if !p.exists() { return Err("Fichier introuvable".into()); }
    reveal_file(&p)
}

/// Export de la Console : la boîte « Enregistrer sous » est ouverte CÔTÉ RUST, donc
/// l'interface ne peut jamais écrire un fichier à un emplacement qu'elle choisit elle-même.
/// Renvoie `true` si le fichier a été enregistré, `false` si l'utilisateur a annulé.
#[tauri::command]
async fn save_console_log(app: tauri::AppHandle, default_name: String, content: String) -> Result<bool, String> {
    use tauri_plugin_dialog::DialogExt;
    if content.len() > 32 * 1024 * 1024 { return Err("Contenu trop volumineux".into()); }
    let name: String = default_name.chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' { c } else { '_' })
        .collect();
    let picked = tokio::task::spawn_blocking(move || {
        app.dialog().file()
            .set_file_name(&name)
            .add_filter("Journal", &["log", "txt"])
            .blocking_save_file()
    }).await.map_err(|e| e.to_string())?;
    let Some(file) = picked else { return Ok(false) };
    let path = file.into_path().map_err(|e| e.to_string())?;
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    if ext != "log" && ext != "txt" { return Err("Seuls les fichiers .log ou .txt sont acceptés".into()); }
    fs::write(&path, content).map_err(|e| e.to_string())?;
    Ok(true)
}

// ─── Options par défaut des instances ────────────────────────────────────────

/// Contenu brut de `<gameDir>/options.txt` (None si le fichier n'existe pas).
#[tauri::command]
fn read_instance_options(game_dir: String) -> Result<Option<String>, String> {
    let path = clean_abs_dir(&game_dir)?.join("options.txt");
    if !path.is_file() { return Ok(None); }
    let bytes = fs::read(&path).map_err(|e| e.to_string())?;
    Ok(Some(String::from_utf8_lossy(&bytes).to_string()))
}

/// Écrit `<gameDir>/options.txt` uniquement s'il n'existe pas encore.
#[tauri::command]
fn write_options_if_missing(game_dir: String, content: String) -> Result<bool, String> {
    let dir = clean_abs_dir(&game_dir)?;
    if content.len() > 1024 * 1024 { return Err("Contenu trop volumineux".into()); }
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join("options.txt");
    if path.exists() { return Ok(false); }
    fs::write(&path, content).map_err(|e| e.to_string())?;
    Ok(true)
}

/// Chemin relatif sûr (aucun `..`, aucun chemin absolu).
fn safe_rel(rel: &str) -> Result<PathBuf, String> {
    let mut out = PathBuf::new();
    for c in std::path::Path::new(rel).components() {
        match c {
            std::path::Component::Normal(s) => out.push(s),
            std::path::Component::CurDir => {}
            _ => return Err("Chemin invalide".into()),
        }
    }
    Ok(out)
}

fn default_config_dir() -> PathBuf { xoe_dir().join("defaults").join("config") }

fn copy_recursive(src: &std::path::Path, dst: &std::path::Path, overwrite: bool, count: &mut u32) -> std::io::Result<()> {
    if src.is_dir() {
        fs::create_dir_all(dst)?;
        for entry in fs::read_dir(src)?.flatten() {
            copy_recursive(&entry.path(), &dst.join(entry.file_name()), overwrite, count)?;
        }
    } else if src.is_file() {
        if overwrite || !dst.exists() {
            if let Some(parent) = dst.parent() { fs::create_dir_all(parent)?; }
            fs::copy(src, dst)?;
            *count += 1;
        }
    }
    Ok(())
}

#[derive(Serialize)]
struct ConfigEntry { name: String, rel: String, is_dir: bool, size: u64 }

/// Contenu d'un sous-dossier de `<gameDir>/config` (dossiers d'abord, ordre alphabétique).
#[tauri::command]
fn list_config_entries(game_dir: String, rel: String) -> Result<Vec<ConfigEntry>, String> {
    let rel_path = safe_rel(&rel)?;
    let base = clean_abs_dir(&game_dir)?.join("config");
    let dir = base.join(&rel_path);
    if !dir.is_dir() { return Ok(vec![]); }
    let mut out: Vec<ConfigEntry> = Vec::new();
    for entry in fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten() {
        let Ok(meta) = entry.metadata() else { continue };
        let name = entry.file_name().to_string_lossy().to_string();
        let child_rel = if rel_path.as_os_str().is_empty() { name.clone() } else { format!("{}/{}", rel.trim_matches('/'), name) };
        out.push(ConfigEntry { name, rel: child_rel, is_dir: meta.is_dir(), size: if meta.is_file() { meta.len() } else { 0 } });
    }
    out.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    Ok(out)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ConfigAdd { game_dir: String, rel: String }

/// Met à jour la copie des éléments de config par défaut : `adds` sont (re)copiés
/// depuis `<gameDir>/config/<rel>`, `removes` sont supprimés de la copie.
#[tauri::command]
fn update_default_config(adds: Vec<ConfigAdd>, removes: Vec<String>) -> Result<(), String> {
    let store = default_config_dir();
    for rel in &removes {
        let p = safe_rel(rel)?;
        if p.as_os_str().is_empty() { continue; }
        let target = store.join(&p);
        if target.is_dir() { let _ = fs::remove_dir_all(&target); }
        else if target.is_file() { let _ = fs::remove_file(&target); }
    }
    for add in &adds {
        let p = safe_rel(&add.rel)?;
        if p.as_os_str().is_empty() { continue; }
        let src = PathBuf::from(&add.game_dir).join("config").join(&p);
        if !src.exists() { return Err(format!("« {} » n'existe plus dans le dossier config de l'instance.", add.rel)); }
        let dst = store.join(&p);
        if dst.is_dir() { let _ = fs::remove_dir_all(&dst); }
        else if dst.is_file() { let _ = fs::remove_file(&dst); }
        let mut n = 0;
        copy_recursive(&src, &dst, true, &mut n).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Copie les éléments de config par défaut dans `<gameDir>/config` (sans écraser).
#[tauri::command]
fn apply_default_config(game_dir: String) -> Result<u32, String> {
    let store = default_config_dir();
    if !store.is_dir() { return Ok(0); }
    let dst = clean_abs_dir(&game_dir)?.join("config");
    let mut n = 0;
    copy_recursive(&store, &dst, false, &mut n).map_err(|e| e.to_string())?;
    Ok(n)
}

fn default_hotbar_path() -> PathBuf { xoe_dir().join("defaults").join("hotbar.nbt") }

/// Copie `<gameDir>/hotbar.nbt` dans `.xoelauncher/defaults/hotbar.nbt` ; renvoie la date de capture (secondes Unix).
#[tauri::command]
fn capture_default_hotbar(game_dir: String) -> Result<u64, String> {
    let src = clean_abs_dir(&game_dir)?.join("hotbar.nbt");
    if !src.is_file() {
        return Err("Cette instance n'a pas de fichier hotbar.nbt : enregistre d'abord une barre d'action en jeu (mode Créatif, touche C + une touche de 1 à 9).".into());
    }
    let dst = default_hotbar_path();
    if let Some(dir) = dst.parent() { fs::create_dir_all(dir).map_err(|e| e.to_string())?; }
    fs::copy(&src, &dst).map_err(|e| e.to_string())?;
    Ok(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0))
}

/// Copie le hotbar.nbt par défaut dans une nouvelle instance (sans écraser un fichier existant).
#[tauri::command]
fn apply_default_hotbar(game_dir: String) -> Result<bool, String> {
    let src = default_hotbar_path();
    if !src.is_file() { return Ok(false); }
    let dir = clean_abs_dir(&game_dir)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let dst = dir.join("hotbar.nbt");
    if dst.exists() { return Ok(false); }
    fs::copy(&src, &dst).map_err(|e| e.to_string())?;
    Ok(true)
}

/// Lit une capture d'écran (en base64) — uniquement si elle se trouve bien
/// dans `<gameDir>/screenshots`.
#[tauri::command]
fn read_screenshot_base64(game_dir: String, path: String) -> Result<String, String> {
    let dir = fs::canonicalize(clean_abs_dir(&game_dir)?.join("screenshots")).map_err(|e| e.to_string())?;
    let file = fs::canonicalize(&path).map_err(|e| e.to_string())?;
    if !file.starts_with(&dir) { return Err("Chemin invalide".into()); }
    let bytes = fs::read(&file).map_err(|e| e.to_string())?;
    Ok(STANDARD.encode(&bytes))
}

/// Extensions d'image acceptées pour le fond d'écran de l'Accueil.
fn bg_mime(ext: &str) -> Option<&'static str> {
    match ext {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        "bmp" => Some("image/bmp"),
        "gif" => Some("image/gif"),
        _ => None,
    }
}

fn backgrounds_dir() -> PathBuf {
    xoe_dir().join("backgrounds")
}

fn remove_home_backgrounds() {
    if let Ok(rd) = fs::read_dir(backgrounds_dir()) {
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with("home.") {
                let _ = fs::remove_file(e.path());
            }
        }
    }
}

/// Copie une image dans `.xoelauncher/backgrounds/home.<ext>` (indépendante du
/// fichier d'origine, même si la capture est supprimée de la galerie ensuite).
#[tauri::command]
fn set_home_background(src: String) -> Result<(), String> {
    let src_path = PathBuf::from(&src);
    let ext = src_path
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if bg_mime(&ext).is_none() {
        return Err("Format d'image non pris en charge (png, jpg, webp, bmp, gif)".into());
    }
    if !src_path.is_file() {
        return Err("Fichier introuvable".into());
    }
    fs::create_dir_all(backgrounds_dir()).map_err(|e| e.to_string())?;
    remove_home_backgrounds();
    let dst = backgrounds_dir().join(format!("home.{}", ext));
    fs::copy(&src_path, &dst).map_err(|e| e.to_string())?;
    Ok(())
}

/// Renvoie le fond d'écran de l'Accueil sous forme d'URI `data:` (ou `None`).
#[tauri::command]
fn read_home_background() -> Result<Option<String>, String> {
    let rd = match fs::read_dir(backgrounds_dir()) {
        Ok(rd) => rd,
        Err(_) => return Ok(None),
    };
    for e in rd.flatten() {
        let path = e.path();
        let name = e.file_name().to_string_lossy().to_string();
        if !name.starts_with("home.") {
            continue;
        }
        let ext = path
            .extension()
            .map(|x| x.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        if let Some(mime) = bg_mime(&ext) {
            let bytes = fs::read(&path).map_err(|e| e.to_string())?;
            return Ok(Some(format!("data:{};base64,{}", mime, STANDARD.encode(&bytes))));
        }
    }
    Ok(None)
}

#[tauri::command]
fn clear_home_background() -> Result<(), String> {
    remove_home_backgrounds();
    Ok(())
}

/// Liste les mods (.jar) du dossier `<gameDir>/mods`. Tente d'extraire le nom
/// depuis fabric.mod.json ou mcmod.info (Forge historique). Pour l'icône :
/// 1) icon.png à la racine (convention la plus courante — garder en priorité)
/// 2) le chemin déclaré dans le champ "icon" de fabric.mod.json, souvent du
///    type "assets/<modid>/icon.png"
/// 3) à défaut, la première entrée de l'archive correspondant au motif
///    assets/*/icon.png
#[tauri::command]
fn list_mods(game_dir: String) -> Result<Vec<ContentItem>, String> {
    let mods_dir = clean_abs_dir(&game_dir)?.join("mods");
    if !mods_dir.exists() { return Ok(vec![]); }

    let mut items = Vec::new();
    for entry in fs::read_dir(&mods_dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()).map(|e| e.to_lowercase()) != Some("jar".to_string()) {
            continue;
        }

        let filename = path.file_name().unwrap_or_default().to_string_lossy().to_string();
        let mut name  = path.file_stem().unwrap_or_default().to_string_lossy().to_string();
        let mut icon_base64 = None;
        let mut declared_icon_path: Option<String> = None;

        if let Ok(file) = fs::File::open(&path) {
            if let Ok(mut archive) = zip::ZipArchive::new(file) {
                // Fabric — nom + chemin d'icône éventuellement déclaré
                if let Some(bytes) = read_zip_entry_bytes(&mut archive, "fabric.mod.json") {
                    if let Ok(json) = serde_json::from_slice::<Value>(&bytes) {
                        if let Some(n) = json.get("name").and_then(|v| v.as_str()) {
                            name = n.to_string();
                        }
                        if let Some(icon) = json.get("icon").and_then(|v| v.as_str()) {
                            declared_icon_path = Some(icon.to_string());
                        }
                    }
                }
                // Forge historique (mcmod.info — tableau JSON)
                if let Some(bytes) = read_zip_entry_bytes(&mut archive, "mcmod.info") {
                    if let Ok(json) = serde_json::from_slice::<Value>(&bytes) {
                        if let Some(first) = json.as_array().and_then(|a| a.first()) {
                            if let Some(n) = first.get("name").and_then(|v| v.as_str()) {
                                name = n.to_string();
                            }
                        }
                    }
                }

                // 1) icon.png à la racine
                icon_base64 = read_zip_entry_bytes(&mut archive, "icon.png").map(|b| STANDARD.encode(&b));

                // 2) chemin déclaré par fabric.mod.json (ex: assets/modid/icon.png)
                if icon_base64.is_none() {
                    if let Some(icon_path) = &declared_icon_path {
                        icon_base64 = read_zip_entry_bytes(&mut archive, icon_path).map(|b| STANDARD.encode(&b));
                    }
                }

                // 3) repli : première correspondance assets/*/icon.png dans l'archive
                if icon_base64.is_none() {
                    let mut found_path: Option<String> = None;
                    for i in 0..archive.len() {
                        if let Ok(entry) = archive.by_index(i) {
                            let n = String::from_utf8_lossy(entry.name_raw()).into_owned();
                            if n.starts_with("assets/") && n.ends_with("/icon.png") {
                                found_path = Some(n);
                                break;
                            }
                        }
                    }
                    if let Some(p) = found_path {
                        icon_base64 = read_zip_entry_bytes(&mut archive, &p).map(|b| STANDARD.encode(&b));
                    }
                }
            }
        }

        items.push(ContentItem { filename, name, icon_base64 });
    }
    items.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(items)
}

/// Scan générique pour resourcepacks / shaderpacks : accepte les .zip et les
/// dossiers non zippés.
/// - `require_mcmeta` : filtre uniquement les entrées contenant réellement un
///   pack.mcmeta (resourcepacks) ; désactivé pour les shaderpacks.
/// - `icon_filename` : nom du fichier d'icône à chercher (ex: "pack.png" pour
///   les resourcepacks) ; `None` désactive complètement la recherche d'icône
///   (les shaderpacks n'en ont pas par convention).
fn scan_pack_dir(
    game_dir: &str,
    subfolder: &str,
    require_mcmeta: bool,
    icon_filename: Option<&str>,
) -> Result<Vec<ContentItem>, String> {
    let dir = PathBuf::from(game_dir).join(subfolder);
    if !dir.exists() { return Ok(vec![]); }

    let mut items = Vec::new();
    for entry in fs::read_dir(&dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        let filename = path.file_name().unwrap_or_default().to_string_lossy().to_string();

        if path.is_dir() {
            let has_mcmeta = path.join("pack.mcmeta").exists();
            if require_mcmeta && !has_mcmeta { continue; }
            let icon_base64 = icon_filename
                .and_then(|f| fs::read(path.join(f)).ok())
                .map(|b| STANDARD.encode(&b));
            items.push(ContentItem { filename: filename.clone(), name: filename, icon_base64 });
            continue;
        }

        if path.extension().and_then(|e| e.to_str()).map(|e| e.to_lowercase()) != Some("zip".to_string()) {
            continue;
        }

        let name = path.file_stem().unwrap_or_default().to_string_lossy().to_string();
        let mut icon_base64 = None;
        let mut valid = !require_mcmeta;

        if let Ok(file) = fs::File::open(&path) {
            if let Ok(mut archive) = zip::ZipArchive::new(file) {
                if require_mcmeta && archive.by_name("pack.mcmeta").is_ok() {
                    valid = true;
                }
                if let Some(f) = icon_filename {
                    icon_base64 = read_zip_entry_bytes(&mut archive, f).map(|b| STANDARD.encode(&b));
                }
            }
        }

        if valid {
            items.push(ContentItem { filename, name, icon_base64 });
        }
    }
    items.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(items)
}

#[tauri::command]
fn list_resourcepacks(game_dir: String) -> Result<Vec<ContentItem>, String> {
    scan_pack_dir(&game_dir, "resourcepacks", true, Some("pack.png"))
}

#[tauri::command]
fn list_shaderpacks(game_dir: String) -> Result<Vec<ContentItem>, String> {
    // Les shaderpacks n'ont pas de convention d'icône — inutile d'en chercher une.
    scan_pack_dir(&game_dir, "shaderpacks", false, None)
}

/// Supprime un mod/pack (fichier ou dossier) dans `<gameDir>/<subfolder>`.
#[tauri::command]
fn delete_content_file(game_dir: String, subfolder: String, filename: String) -> Result<(), String> {
    let base = game_subdir(&game_dir, &subfolder)?;
    let path = base.join(single_component(&filename)?);
    if path.is_dir() {
        fs::remove_dir_all(&path).map_err(|e| e.to_string())
    } else {
        fs::remove_file(&path).map_err(|e| e.to_string())
    }
}

/// Copie une liste de fichiers (chemins absolus, ex: sélectionnés via un
/// Copie une liste de fichiers (chemins absolus, ex: sélectionnés via un
/// dialogue ou glissés-déposés) vers `<gameDir>/<subfolder>`, en ne
/// gardant que ceux dont l'extension correspond à `allowed_ext` (ex: "jar").
/// Le join gameDir+subfolder est fait ici (via PathBuf) plutôt qu'en JS,
/// pour éviter tout problème de séparateurs mélangés (\ vs /) sous Windows.
#[tauri::command]
fn copy_files_to_dir(paths: Vec<String>, game_dir: String, subfolder: String, allowed_ext: String) -> Result<Vec<String>, String> {
    let dest_dir = game_subdir(&game_dir, &subfolder)?;
    fs::create_dir_all(&dest_dir).map_err(|e| e.to_string())?;
    let wanted = allowed_ext.to_lowercase();
    let mut copied = Vec::new();

    for p in paths {
        let src = PathBuf::from(&p);
        let ext = src.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
        if ext != wanted { continue; }
        if let Some(filename) = src.file_name() {
            let dest = dest_dir.join(filename);
            fs::copy(&src, &dest).map_err(|e| e.to_string())?;
            copied.push(filename.to_string_lossy().to_string());
        }
    }
    Ok(copied)
}



#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Une seule instance du launcher : relancer l'exécutable ramène la fenêtre existante
        // (y compris quand elle est masquée dans la zone de notification). Doit être le 1er plugin.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            restore_main_window(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState {
            client: Arc::new(Mutex::new(
                Client::builder()
                    .user_agent("XoeLauncher/2.1.1")
                    .http1_only()  // Force HTTP/1.1 — Mojang Spring multipart rejects HTTP/2
                    .build()
                    .expect("Failed to build HTTP client")
            )),
            cancelled: Arc::new(Mutex::new(std::collections::HashSet::new())),
            game_pids: Arc::new(std::sync::Mutex::new(std::collections::HashSet::new())),
            tokens: Arc::new(std::sync::Mutex::new(secrets::load(&tokens_path()))),
        })
        .setup(|app| {
            use tauri::menu::{Menu, MenuItem};
            use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

            // Icône dans la zone de notification (Windows : icônes cachées) —
            // visible uniquement quand la fenêtre est masquée ; utile en mode "Mettre en arrière-plan" pour
            // rouvrir l'interface d'un simple clic gauche, avec un menu
            // contextuel (clic droit) pour l'affichage explicite ou quitter.
            let show_item = MenuItem::with_id(app, "show", "Afficher XoeLauncher", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quitter", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_item, &quit_item])?;

            let icon = app.default_window_icon().cloned();
            let mut builder = TrayIconBuilder::with_id(TRAY_ID)
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => restore_main_window(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                        restore_main_window(tray.app_handle());
                    }
                });
            if let Some(icon) = icon {
                builder = builder.icon(icon);
            }
            let tray = builder.build(app)?;
            // La fenêtre est affichée au démarrage : l'icône n'apparaît que quand elle est masquée.
            let _ = tray.set_visible(false);

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            set_home_background,
            read_home_background,
            clear_home_background,
            get_config, save_config, forget_account, open_browser,
            start_ms_auth, poll_ms_auth, refresh_account,
            list_skins, save_skin_to_list, delete_skin,
            read_file_base64, upload_skin,
            list_instances, save_instance, delete_instance,
            read_instance_image, save_instance_icon,
            get_minecraft_dir, ensure_dir_exists,
            open_in_explorer, get_instances_dir, delete_instance_icon,
            get_version_manifest,
            load_default_skins,
            loaders::list_loader_versions,
            modrinth::modrinth_request,
            modrinth::modrinth_fetch_image,
            modrinth::modrinth_download,
            modrinth::modrinth_hash_dir,
            modrinth::mrpack_prepare,
            modrinth::mrpack_import_local,
            modrinth::mrpack_apply,
            modrinth::mrpack_cleanup,
            news::news_fetch,
            get_version_json, ensure_java_runtime,
            download_game_files,
            launch_game, kill_game_process,
            cancel_launch,
            apply_post_launch_behavior, show_main_window,
            generate_offline_uuid,
            list_mods, list_resourcepacks, list_shaderpacks,
            list_recent_screenshots,
            list_gallery,
            delete_screenshot,
            reveal_in_explorer,
            read_screenshot_base64,
            save_console_log,
            detect_old_launcher,
            scan_old_launcher,
            import_old_instance_icon,
            import_old_skins,
            delete_old_launcher,
            fetch_capes,
            set_active_cape,
            read_instance_options,
            write_options_if_missing,
            list_config_entries,
            update_default_config,
            apply_default_config,
            capture_default_hotbar,
            apply_default_hotbar,
            delete_content_file, copy_files_to_dir,
        ])
        .run(tauri::generate_context!())
        .expect("error while running XoeLauncher");
}

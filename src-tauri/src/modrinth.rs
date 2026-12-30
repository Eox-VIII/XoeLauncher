// ============================================================
//  XoeLauncher — modrinth.rs
//  Intégration de Modrinth : requêtes API, téléchargements vérifiés (SHA-512),
//  empreintes des fichiers installés et installation de modpacks (.mrpack).
//
//  Un .mrpack est une archive ZIP (modrinth.index.json + dossiers overrides/) :
//  on la lit directement avec la crate `zip`, sans conversion intermédiaire.
// ============================================================
use reqwest::{header::USER_AGENT, Client};
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha512};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};

use super::{cache_dir, ensure_dirs, safe_rel, AppState};

const API_BASE: &str = "https://api.modrinth.com/v2";
const UA: &str = "XoeLauncher/2.1.0 (Minecraft launcher)";

/// Hôtes autorisés pour un téléchargement lancé depuis Modrinth (CDN officiel).
fn is_cdn_url(url: &str) -> bool {
    url.starts_with("https://cdn.modrinth.com/") || url.starts_with("https://cdn-raw.modrinth.com/")
}

/// Hôtes autorisés par la spécification .mrpack pour les fichiers d'un modpack.
fn is_mrpack_file_url(url: &str) -> bool {
    is_cdn_url(url)
        || url.starts_with("https://github.com/")
        || url.starts_with("https://raw.githubusercontent.com/")
        || url.starts_with("https://gitlab.com/")
}

/// Nom de fichier simple : ni séparateur, ni composant relatif.
fn plain_name(name: &str) -> bool {
    !name.is_empty() && name != "." && name != ".." && !name.contains(['/', '\\', ':', '\0'])
}

fn net_err(e: reqwest::Error) -> String {
    if e.is_timeout() {
        "Délai dépassé : Modrinth ne répond pas.".into()
    } else if e.is_connect() {
        "Impossible de joindre Modrinth (hors-ligne ?).".into()
    } else {
        e.to_string()
    }
}

// ─── API ─────────────────────────────────────────────────────────────────────

/// Requête vers l'API Modrinth v2. `path` commence par « / » et contient déjà
/// la query string encodée (ex. « /search?query=sodium&limit=20 »).
#[tauri::command]
pub async fn modrinth_request(
    state: State<'_, AppState>,
    method: String,
    path: String,
    body: Option<Value>,
) -> Result<Value, String> {
    if !path.starts_with('/') || path.contains("..") || path.contains("://") {
        return Err("Chemin d'API invalide".into());
    }
    let client = state.client.lock().await.clone();
    let url = format!("{API_BASE}{path}");
    let req = match method.as_str() {
        "GET" => client.get(&url),
        "POST" => client.post(&url).json(&body.unwrap_or(Value::Null)),
        _ => return Err("Méthode non supportée".into()),
    };
    let resp = req
        .header(USER_AGENT, UA)
        .timeout(std::time::Duration::from_secs(25))
        .send()
        .await
        .map_err(net_err)?;
    let status = resp.status();
    if !status.is_success() {
        let text = resp.text().await.unwrap_or_default();
        let short: String = text.chars().take(300).collect();
        return Err(format!("HTTP {}: {}", status.as_u16(), short));
    }
    resp.json::<Value>().await.map_err(|e| e.to_string())
}

#[derive(Serialize)]
pub struct FetchedImage {
    base64: String,
    ext: String,
}

/// Télécharge une image du CDN Modrinth (icône de projet) pour préremplir
/// l'icône d'une instance. Limité à 8 Mo.
#[tauri::command]
pub async fn modrinth_fetch_image(state: State<'_, AppState>, url: String) -> Result<FetchedImage, String> {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    if !is_cdn_url(&url) {
        return Err("Adresse d'image non autorisée".into());
    }
    let client = state.client.lock().await.clone();
    let resp = client.get(&url).header(USER_AGENT, UA).send().await.map_err(net_err)?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status().as_u16()));
    }
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    if bytes.len() > 8 * 1024 * 1024 {
        return Err("Image trop volumineuse".into());
    }
    let ext = if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        "png"
    } else if bytes.starts_with(&[0xFF, 0xD8]) {
        "jpg"
    } else if bytes.starts_with(b"GIF8") {
        "gif"
    } else if bytes.len() > 12 && &bytes[8..12] == b"WEBP" {
        "webp"
    } else {
        return Err("Format d'image non reconnu".into());
    };
    Ok(FetchedImage { base64: STANDARD.encode(&bytes), ext: ext.into() })
}

// ─── Téléchargement ──────────────────────────────────────────────────────────

#[derive(Clone, Serialize)]
struct DownloadProgress {
    id: String,
    done: u64,
    total: u64,
}

/// Télécharge `url` vers `dest` (via un fichier .part), en vérifiant le SHA-512
/// quand il est connu. `progress` reçoit (octets reçus, taille totale).
async fn download_file(
    client: &Client,
    url: &str,
    sha512: Option<&str>,
    dest: &Path,
    mut progress: impl FnMut(u64, u64),
) -> Result<(), String> {
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let part = PathBuf::from(format!("{}.part", dest.display()));
    let result = async {
        let mut resp = client.get(url).header(USER_AGENT, UA).send().await.map_err(net_err)?;
        if !resp.status().is_success() {
            return Err(format!("Téléchargement refusé (HTTP {})", resp.status().as_u16()));
        }
        let total = resp.content_length().unwrap_or(0);
        let mut file = fs::File::create(&part).map_err(|e| e.to_string())?;
        let mut hasher = Sha512::new();
        let mut done = 0u64;
        let mut last_emit = 0u64;
        while let Some(chunk) = resp.chunk().await.map_err(net_err)? {
            hasher.update(&chunk);
            file.write_all(&chunk).map_err(|e| e.to_string())?;
            done += chunk.len() as u64;
            if done - last_emit >= 256 * 1024 {
                last_emit = done;
                progress(done, total);
            }
        }
        file.flush().map_err(|e| e.to_string())?;
        drop(file);
        progress(done, total.max(done));
        if let Some(expected) = sha512 {
            let got: String = hasher.finalize().iter().map(|b| format!("{b:02x}")).collect();
            if !got.eq_ignore_ascii_case(expected.trim()) {
                return Err("Le fichier téléchargé est corrompu (SHA-512 différent).".into());
            }
        }
        Ok(())
    }
    .await;

    match result {
        Ok(()) => fs::rename(&part, dest).map_err(|e| {
            let _ = fs::remove_file(&part);
            e.to_string()
        }),
        Err(e) => {
            let _ = fs::remove_file(&part);
            Err(e)
        }
    }
}

/// Télécharge un fichier Modrinth dans `dest_dir` (ou `<dest_dir>/<subfolder>`),
/// puis supprime les fichiers `remove_files` (anciennes versions du même projet).
/// Retourne le chemin complet du fichier téléchargé.
#[tauri::command]
pub async fn modrinth_download(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    url: String,
    sha512: Option<String>,
    dest_dir: String,
    subfolder: Option<String>,
    filename: String,
    remove_files: Vec<String>,
) -> Result<String, String> {
    if !is_cdn_url(&url) {
        return Err("Adresse de téléchargement non autorisée".into());
    }
    if !plain_name(&filename) {
        return Err("Nom de fichier invalide".into());
    }
    let mut dir = PathBuf::from(&dest_dir);
    if let Some(sub) = subfolder.as_deref() {
        dir = dir.join(safe_rel(sub)?);
    }
    let dest = dir.join(&filename);
    let client = state.client.lock().await.clone();

    let id_ev = id.clone();
    let app_ev = app.clone();
    download_file(&client, &url, sha512.as_deref(), &dest, move |done, total| {
        let _ = app_ev.emit("modrinth-download-progress", DownloadProgress { id: id_ev.clone(), done, total });
    })
    .await?;

    for old in remove_files {
        if plain_name(&old) && old != filename {
            let _ = fs::remove_file(dir.join(&old));
        }
    }
    Ok(dest.to_string_lossy().to_string())
}

// ─── Empreintes des fichiers installés ───────────────────────────────────────

#[derive(Serialize)]
pub struct HashedFile {
    filename: String,
    sha1: String,
}

fn sha1_file(path: &Path) -> std::io::Result<String> {
    use sha1::Sha1;
    let mut f = fs::File::open(path)?;
    let mut hasher = Sha1::new();
    let mut buf = vec![0u8; 256 * 1024];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hasher.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

/// SHA-1 des fichiers (.jar / .zip) de `<game_dir>/<subfolder>` : permet à
/// Modrinth de reconnaître ce qui est déjà installé (POST /version_files).
#[tauri::command]
pub async fn modrinth_hash_dir(game_dir: String, subfolder: String) -> Result<Vec<HashedFile>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = PathBuf::from(&game_dir).join(safe_rel(&subfolder)?);
        let mut out = Vec::new();
        let Ok(rd) = fs::read_dir(&dir) else { return Ok(out) };
        for entry in rd.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
            if ext != "jar" && ext != "zip" {
                continue;
            }
            if let (Some(name), Ok(sha1)) = (path.file_name().and_then(|n| n.to_str()), sha1_file(&path)) {
                out.push(HashedFile { filename: name.to_string(), sha1 });
            }
        }
        Ok(out)
    })
    .await
    .map_err(|e| e.to_string())?
}

// ─── Modpacks (.mrpack) ──────────────────────────────────────────────────────

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MrpackInfo {
    path: String,
    name: String,
    summary: String,
    version_id: String,
    minecraft: String,
    /// "vanilla" | "fabric" | "quilt" | "forge" | "neoforge"
    loader: String,
    loader_version: String,
    file_count: usize,
}

fn read_mrpack_index(path: &Path) -> Result<Value, String> {
    let file = fs::File::open(path).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|_| "Archive .mrpack invalide".to_string())?;
    let mut entry = archive
        .by_name("modrinth.index.json")
        .map_err(|_| "modrinth.index.json introuvable : ce n'est pas un modpack Modrinth.".to_string())?;
    let mut text = String::new();
    entry.read_to_string(&mut text).map_err(|e| e.to_string())?;
    serde_json::from_str(&text).map_err(|e| format!("modrinth.index.json illisible : {e}"))
}

fn str_of(v: &Value, key: &str) -> String {
    v.get(key).and_then(|x| x.as_str()).unwrap_or("").to_string()
}

fn mrpack_info(path: &Path, index: &Value) -> Result<MrpackInfo, String> {
    let deps = index.get("dependencies").cloned().unwrap_or(Value::Null);
    let dep = |k: &str| deps.get(k).and_then(|x| x.as_str()).map(|s| s.to_string());
    let minecraft = dep("minecraft").ok_or("Le modpack n'indique pas de version de Minecraft.")?;
    let (loader, loader_version) = if let Some(v) = dep("fabric-loader") {
        ("fabric", v)
    } else if let Some(v) = dep("quilt-loader") {
        ("quilt", v)
    } else if let Some(v) = dep("neoforge") {
        ("neoforge", v)
    } else if let Some(v) = dep("forge") {
        ("forge", v)
    } else {
        ("vanilla", String::new())
    };
    Ok(MrpackInfo {
        path: path.to_string_lossy().to_string(),
        name: str_of(index, "name"),
        summary: str_of(index, "summary"),
        version_id: str_of(index, "versionId"),
        minecraft,
        loader: loader.into(),
        loader_version,
        file_count: index.get("files").and_then(|f| f.as_array()).map(|a| a.len()).unwrap_or(0),
    })
}

/// Télécharge un .mrpack dans le cache et en lit les informations (nom,
/// version de Minecraft, loader) pour préremplir l'assistant de création.
#[tauri::command]
pub async fn mrpack_prepare(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    url: String,
    sha512: Option<String>,
) -> Result<MrpackInfo, String> {
    if !is_cdn_url(&url) {
        return Err("Adresse de téléchargement non autorisée".into());
    }
    ensure_dirs();
    let dir = cache_dir().join("mrpack");
    let _ = fs::create_dir_all(&dir);
    let safe_id: String = id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect();
    let dest = dir.join(format!("{safe_id}.mrpack"));
    let client = state.client.lock().await.clone();

    let id_ev = id.clone();
    download_file(&client, &url, sha512.as_deref(), &dest, move |done, total| {
        let _ = app.emit("modrinth-download-progress", DownloadProgress { id: id_ev.clone(), done, total });
    })
    .await?;

    let index = read_mrpack_index(&dest)?;
    mrpack_info(&dest, &index)
}

/// Importe un .mrpack choisi par l'utilisateur : le copie dans le cache (comme un modpack
/// téléchargé) et en lit les informations pour préremplir l'assistant de création.
#[tauri::command]
pub fn mrpack_import_local(id: String, source: String) -> Result<MrpackInfo, String> {
    let src = PathBuf::from(&source);
    let is_mrpack = src
        .extension()
        .map(|e| e.to_string_lossy().eq_ignore_ascii_case("mrpack"))
        .unwrap_or(false);
    if !is_mrpack || !src.is_file() {
        return Err("Le fichier choisi n'est pas un .mrpack".into());
    }
    ensure_dirs();
    let dir = cache_dir().join("mrpack");
    let _ = fs::create_dir_all(&dir);
    let safe_id: String = id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect();
    let dest = dir.join(format!("{safe_id}.mrpack"));
    fs::copy(&src, &dest).map_err(|e| format!("Copie impossible : {e}"))?;
    let result = read_mrpack_index(&dest).and_then(|index| mrpack_info(&dest, &index));
    if result.is_err() {
        let _ = fs::remove_file(&dest);
    }
    result
}

/// Supprime un .mrpack du cache (création annulée ou terminée).
#[tauri::command]
pub fn mrpack_cleanup(path: String) {
    let p = PathBuf::from(&path);
    if p.starts_with(cache_dir().join("mrpack")) {
        let _ = fs::remove_file(p);
    }
}

#[derive(Clone, Serialize)]
struct InstallProgress {
    id: String,
    stage: String, // "files" | "overrides" | "done"
    done: u32,
    total: u32,
    label: String,
}

#[derive(Serialize)]
pub struct MrpackResult {
    pub files: u32,
    pub overrides: u32,
    pub skipped: Vec<String>,
}

/// Installe un modpack déjà téléchargé dans `game_dir` : télécharge ses
/// fichiers (SHA-512 vérifié, côté client uniquement) puis extrait les
/// dossiers `overrides/` et `client-overrides/`.
#[tauri::command]
pub async fn mrpack_apply(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    mrpack_path: String,
    game_dir: String,
) -> Result<MrpackResult, String> {
    let mpath = PathBuf::from(&mrpack_path);
    let index = read_mrpack_index(&mpath)?;
    let base = PathBuf::from(&game_dir);
    fs::create_dir_all(&base).map_err(|e| e.to_string())?;
    let client = state.client.lock().await.clone();

    struct Job {
        rel: PathBuf,
        urls: Vec<String>,
        sha512: Option<String>,
        label: String,
    }
    let mut jobs: Vec<Job> = Vec::new();
    let mut skipped: Vec<String> = Vec::new();
    for f in index.get("files").and_then(|f| f.as_array()).cloned().unwrap_or_default() {
        let path = str_of(&f, "path");
        if f.get("env").and_then(|e| e.get("client")).and_then(|c| c.as_str()) == Some("unsupported") {
            continue;
        }
        let rel = match safe_rel(&path) {
            Ok(r) if !r.as_os_str().is_empty() => r,
            _ => {
                skipped.push(format!("{path} (chemin invalide)"));
                continue;
            }
        };
        let urls: Vec<String> = f
            .get("downloads")
            .and_then(|d| d.as_array())
            .map(|a| a.iter().filter_map(|u| u.as_str()).filter(|u| is_mrpack_file_url(u)).map(|u| u.to_string()).collect())
            .unwrap_or_default();
        if urls.is_empty() {
            skipped.push(format!("{path} (aucune source autorisée)"));
            continue;
        }
        let sha512 = f.get("hashes").and_then(|h| h.get("sha512")).and_then(|s| s.as_str()).map(|s| s.to_string());
        let label = rel.file_name().and_then(|n| n.to_str()).unwrap_or(&path).to_string();
        jobs.push(Job { rel, urls, sha512, label });
    }

    let total = jobs.len() as u32;
    let done = Arc::new(AtomicU32::new(0));
    let sem = Arc::new(tokio::sync::Semaphore::new(6));
    let mut set = tokio::task::JoinSet::new();
    for job in jobs {
        let (client, app, sem, done, id, base) =
            (client.clone(), app.clone(), sem.clone(), done.clone(), id.clone(), base.clone());
        set.spawn(async move {
            let _permit = sem.acquire().await.map_err(|e| e.to_string())?;
            let dest = base.join(&job.rel);
            let mut last_err = String::new();
            let mut ok = false;
            for url in &job.urls {
                match download_file(&client, url, job.sha512.as_deref(), &dest, |_, _| {}).await {
                    Ok(()) => {
                        ok = true;
                        break;
                    }
                    Err(e) => last_err = e,
                }
            }
            let n = done.fetch_add(1, Ordering::SeqCst) + 1;
            let _ = app.emit(
                "modrinth-install-progress",
                InstallProgress { id, stage: "files".into(), done: n, total, label: job.label.clone() },
            );
            if ok { Ok(()) } else { Err(format!("{} : {}", job.label, last_err)) }
        });
    }
    let mut errors: Vec<String> = Vec::new();
    while let Some(res) = set.join_next().await {
        match res {
            Ok(Ok(())) => {}
            Ok(Err(e)) => errors.push(e),
            Err(e) => errors.push(e.to_string()),
        }
    }
    if !errors.is_empty() {
        let shown: Vec<String> = errors.iter().take(3).cloned().collect();
        return Err(format!("{} fichier(s) n'ont pas pu être téléchargés : {}", errors.len(), shown.join(" ; ")));
    }

    // Extraction des overrides (« overrides/ » puis « client-overrides/ » qui prime).
    let _ = app.emit(
        "modrinth-install-progress",
        InstallProgress { id: id.clone(), stage: "overrides".into(), done: 0, total: 0, label: String::new() },
    );
    let base2 = base.clone();
    let mpath2 = mpath.clone();
    let overrides = tauri::async_runtime::spawn_blocking(move || -> Result<u32, String> {
        let file = fs::File::open(&mpath2).map_err(|e| e.to_string())?;
        let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
        let mut count = 0u32;
        for prefix in ["overrides/", "client-overrides/"] {
            for i in 0..archive.len() {
                let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
                let name = String::from_utf8_lossy(entry.name_raw()).replace('\\', "/");
                let Some(rest) = name.strip_prefix(prefix) else { continue };
                if rest.is_empty() {
                    continue;
                }
                let Ok(rel) = safe_rel(rest) else { continue };
                let target = base2.join(&rel);
                if name.ends_with('/') {
                    fs::create_dir_all(&target).map_err(|e| e.to_string())?;
                    continue;
                }
                if let Some(parent) = target.parent() {
                    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                }
                let mut out = fs::File::create(&target).map_err(|e| e.to_string())?;
                std::io::copy(&mut entry, &mut out).map_err(|e| e.to_string())?;
                count += 1;
            }
        }
        Ok(count)
    })
    .await
    .map_err(|e| e.to_string())??;

    let _ = app.emit(
        "modrinth-install-progress",
        InstallProgress { id, stage: "done".into(), done: total, total, label: String::new() },
    );
    Ok(MrpackResult { files: total, overrides, skipped })
}

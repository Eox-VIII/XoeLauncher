// ============================================================
//  XoeLauncher — forge_install.rs
//  Installation de Forge et NeoForge, sans passer par l'interface de
//  l'installateur officiel : on lit son contenu et on exécute nous-mêmes les
//  « processeurs » (programmes Java) qu'il décrit. Chaque processus Java est
//  lancé SANS fenêtre de console (CREATE_NO_WINDOW sous Windows).
//
//  • Forge / NeoForge récents (1.13+) : install_profile.json + version.json,
//    bibliothèques à télécharger, puis processeurs (patch du client, mappings…).
//  • Forge anciens (≤ 1.12.2) : le « versionInfo » du profil sert de version.json
//    et le jar universel est extrait de l'installateur.
//
//  Le résultat (JSON de version du loader + fichiers générés) est mémorisé : les
//  lancements suivants ne refont rien tant que les fichiers générés existent.
// ============================================================
use reqwest::Client;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

use super::loader_parse::{
    installer_url, manifest_main_class, maven_path, modernize_repo_url, expand_tokens,
    parse_data_value, parse_processors, DataValue,
};
use super::{cache_dir, classpath_separator, minecraft_dir, sha1_hex, AppState, LaunchProgressPayload};

const STAGE: &str = "mod_loader";

fn safe_name(s: &str) -> String {
    s.chars().map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '-' { c } else { '_' }).collect()
}

fn label(loader: &str) -> &'static str { if loader == "neoforge" { "NeoForge" } else { "Forge" } }

fn emit_progress(app: &AppHandle, instance_id: &str, text: String, done: u32, total: u32) {
    let _ = app.emit("launch-progress", LaunchProgressPayload {
        instance_id: instance_id.to_string(),
        stage: STAGE.to_string(),
        action: "downloading".to_string(),
        file_name: text,
        current_bytes: done as u64,
        total_bytes: total.max(1) as u64,
        files_done: done,
        files_total: total,
    });
}

// ─── Mémorisation ─────────────────────────────────────────────────────────────

fn marker_path(loader: &str, mc: &str, ver: &str) -> PathBuf {
    cache_dir().join("loaders").join("installed")
        .join(format!("{loader}-{}-{}.json", safe_name(mc), safe_name(ver)))
}

/// JSON de version du loader + identifiant, si l'installation a déjà été faite
/// ET que tous les fichiers générés existent encore.
pub fn load_installed(loader: &str, mc: &str, ver: &str) -> Option<(Value, String)> {
    let text = fs::read_to_string(marker_path(loader, mc, ver)).ok()?;
    let m: Value = serde_json::from_str(&text).ok()?;
    let id = m["id"].as_str()?.to_string();
    let outputs = m["outputs"].as_array()?;
    if !outputs.iter().filter_map(Value::as_str).all(|p| Path::new(p).exists()) { return None; }
    Some((m["version_json"].clone(), id))
}

// ─── Utilitaires fichiers / zip ───────────────────────────────────────────────

fn read_zip_bytes(jar: &Path, name: &str) -> Option<Vec<u8>> {
    let file = fs::File::open(jar).ok()?;
    let mut archive = zip::ZipArchive::new(file).ok()?;
    let mut entry = archive.by_name(name).ok()?;
    let mut buf = Vec::new();
    entry.read_to_end(&mut buf).ok()?;
    Some(buf)
}

fn read_zip_json(jar: &Path, name: &str) -> Result<Value, String> {
    let bytes = read_zip_bytes(jar, name).ok_or_else(|| format!("« {name} » introuvable dans l'installateur"))?;
    serde_json::from_slice(&bytes).map_err(|e| format!("« {name} » invalide : {e}"))
}

fn write_file(dest: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = dest.parent() { fs::create_dir_all(parent).map_err(|e| e.to_string())?; }
    fs::write(dest, bytes).map_err(|e| format!("Écriture de {} impossible : {e}", dest.display()))
}

fn extract_entry(jar: &Path, name: &str, dest: &Path) -> Result<(), String> {
    let bytes = read_zip_bytes(jar, name).ok_or_else(|| format!("« {name} » introuvable dans l'installateur"))?;
    write_file(dest, &bytes)
}

/// Copie le contenu du dossier `maven/` de l'installateur dans le dossier des
/// bibliothèques (sans écraser l'existant).
fn extract_maven_dir(jar: &Path, libs_dir: &Path) -> Result<(), String> {
    let file = fs::File::open(jar).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("Installateur illisible : {e}"))?;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let name = String::from_utf8_lossy(entry.name_raw()).into_owned();
        let Some(rel) = name.strip_prefix("maven/") else { continue };
        if rel.is_empty() || entry.is_dir() || rel.contains("..") { continue; }
        let Ok(safe) = super::safe_rel(rel) else { continue };
        if safe.as_os_str().is_empty() { continue; }
        let dest = libs_dir.join(safe);
        if dest.exists() { continue; }
        let mut buf = Vec::new();
        entry.read_to_end(&mut buf).map_err(|e| e.to_string())?;
        write_file(&dest, &buf)?;
    }
    Ok(())
}

async fn http_get_bytes(http: &Client, url: &str) -> Result<Vec<u8>, String> {
    tokio::time::timeout(Duration::from_secs(180), async {
        let resp = http.get(url).send().await.map_err(|e| e.to_string())?;
        if !resp.status().is_success() { return Err(format!("HTTP {}", resp.status())); }
        resp.bytes().await.map(|b| b.to_vec()).map_err(|e| e.to_string())
    }).await.map_err(|_| "délai dépassé".to_string())?
}

/// Télécharge `url` vers `dest` (ignoré si le fichier existe déjà avec le bon SHA-1).
async fn ensure_file(http: &Client, url: &str, dest: &Path, sha1: &str) -> Result<(), String> {
    if !url.starts_with("https://") { return Err(format!("URL non sécurisée refusée : {url}")); }
    if let Ok(bytes) = fs::read(dest) {
        if sha1.is_empty() || sha1_hex(&bytes) == sha1 { return Ok(()); }
    }
    let bytes = http_get_bytes(http, url).await.map_err(|e| format!("{url} : {e}"))?;
    if !sha1.is_empty() && sha1_hex(&bytes) != sha1 {
        return Err(format!("{url} : somme de contrôle SHA-1 incorrecte"));
    }
    write_file(dest, &bytes)
}

/// Télécharge l'installateur (mis en cache) et renvoie son chemin.
async fn ensure_installer(http: &Client, loader: &str, mc: &str, ver: &str) -> Result<PathBuf, String> {
    let dest = cache_dir().join("loaders").join("installers")
        .join(format!("{loader}-{}-{}-installer.jar", safe_name(mc), safe_name(ver)));
    // Un jar valide (zip lisible) en cache est réutilisé tel quel.
    if dest.exists() && read_zip_bytes(&dest, "install_profile.json").is_some() { return Ok(dest); }

    let mut urls: Vec<String> = Vec::new();
    if let Some(u) = installer_url(loader, mc, ver) { urls.push(u); }
    if loader == "forge" {
        // Anciennes versions : l'identifiant Maven répète la version de MC en suffixe.
        if let Some(u) = installer_url(loader, mc, &format!("{ver}-{mc}")) { urls.push(u); }
    }
    let mut last_err = String::new();
    for url in &urls {
        match http_get_bytes(http, url).await {
            Ok(bytes) => {
                // Intégrité : l'empreinte .sha1 publiée à côté du jar doit correspondre
                // (un téléchargement altéré est rejeté AVANT d'être exécuté).
                if let Ok(expected) = http_get_bytes(http, &format!("{url}.sha1")).await {
                    let text = String::from_utf8_lossy(&expected).to_string();
                    let expected = text.split_whitespace().next().unwrap_or("");
                    if expected.len() == 40 && !sha1_hex(&bytes).eq_ignore_ascii_case(expected) {
                        last_err = "empreinte SHA-1 de l'installateur invalide".to_string();
                        continue;
                    }
                }
                write_file(&dest, &bytes)?;
                if read_zip_bytes(&dest, "install_profile.json").is_none() {
                    let _ = fs::remove_file(&dest);
                    last_err = "installateur corrompu".to_string();
                    continue;
                }
                return Ok(dest);
            }
            Err(e) => last_err = format!("{url} : {e}"),
        }
    }
    Err(format!(
        "Impossible de télécharger l'installateur de {} {ver} pour Minecraft {mc} ({last_err}).",
        label(loader)
    ))
}

// ─── Exécution d'un processeur Java (sans console) ────────────────────────────

fn run_java_hidden(java: &str, args: &[String], cwd: &Path) -> Result<(), String> {
    let mut cmd = std::process::Command::new(java);
    cmd.args(args)
        .current_dir(cwd)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let out = cmd.output().map_err(|e| format!("Impossible de lancer Java : {e}"))?;
    if out.status.success() { return Ok(()); }

    let mut text = String::from_utf8_lossy(&out.stdout).to_string();
    text.push('\n');
    text.push_str(&String::from_utf8_lossy(&out.stderr));
    let tail: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    let tail = tail[tail.len().saturating_sub(12)..].join("\n");
    Err(format!("code de sortie {:?}\n{tail}", out.status.code()))
}

fn file_matches_sha1(path: &str, sha1: &str) -> bool {
    match fs::read(path) {
        Ok(bytes) => sha1.is_empty() || sha1_hex(&bytes) == sha1,
        Err(_) => false,
    }
}

// ─── Installation ─────────────────────────────────────────────────────────────

/// S'assure que Forge / NeoForge `ver` est installé pour `mc` : renvoie le JSON
/// de version du loader (profil `inheritsFrom`) et son identifiant.
/// Le client Minecraft (versions/<mc>/<mc>.jar) doit déjà être présent.
pub async fn ensure_installed(
    app: &AppHandle,
    state: &AppState,
    http: &Client,
    instance_id: &str,
    loader: &str,
    mc: &str,
    ver: &str,
    java: &str,
) -> Result<(Value, String), String> {
    if let Some(done) = load_installed(loader, mc, ver) { return Ok(done); }

    let name = label(loader);
    emit_progress(app, instance_id, format!("Installateur de {name} {ver}"), 0, 1);
    let installer = ensure_installer(http, loader, mc, ver).await?;

    let mc_dir = minecraft_dir();
    let libs_dir = mc_dir.join("libraries");
    let profile = read_zip_json(&installer, "install_profile.json")?;

    let (version_json, id, outputs) = if profile["versionInfo"].is_object() {
        install_legacy(&profile, &installer, &libs_dir, loader)?
    } else {
        install_modern(app, state, http, instance_id, &profile, &installer, &mc_dir, java, loader, ver).await?
    };

    // Écrit le JSON de version à l'emplacement habituel (utile à d'autres outils).
    let vdir = mc_dir.join("versions").join(&id);
    if fs::create_dir_all(&vdir).is_ok() {
        let _ = fs::write(vdir.join(format!("{id}.json")), serde_json::to_string_pretty(&version_json).unwrap_or_default());
    }

    let marker = json!({ "id": id, "version_json": version_json, "outputs": outputs });
    let path = marker_path(loader, mc, ver);
    write_file(&path, serde_json::to_string(&marker).unwrap_or_default().as_bytes())?;
    emit_progress(app, instance_id, format!("{name} {ver} installé"), 1, 1);
    Ok((version_json, id))
}

/// Forge ≤ 1.12.2 : `versionInfo` = JSON de version, jar universel dans l'installateur.
fn install_legacy(
    profile: &Value,
    installer: &Path,
    libs_dir: &Path,
    loader: &str,
) -> Result<(Value, String, Vec<String>), String> {
    let mut version_json = profile["versionInfo"].clone();
    let id = version_json["id"].as_str().ok_or("Profil Forge sans identifiant de version")?.to_string();

    let mut outputs: Vec<String> = Vec::new();
    // Jar universel (la bibliothèque « net.minecraftforge:forge:… »).
    if let (Some(coord), Some(file_path)) = (profile["install"]["path"].as_str(), profile["install"]["filePath"].as_str()) {
        let rel = maven_path(coord).ok_or("Coordonnée Maven invalide dans le profil")?;
        let dest = libs_dir.join(&rel);
        if !dest.exists() { extract_entry(installer, file_path, &dest)?; }
        outputs.push(dest.to_string_lossy().to_string());
    }
    extract_maven_dir(installer, libs_dir)?;

    // Bibliothèques : on retire celles réservées au serveur et on modernise les dépôts.
    if let Some(libs) = version_json["libraries"].as_array_mut() {
        libs.retain(|l| l["clientreq"].as_bool() != Some(false));
        for lib in libs.iter_mut() {
            if let Some(url) = lib["url"].as_str().map(modernize_repo_url) { lib["url"] = Value::String(url); }
        }
    }
    let _ = loader;
    Ok((version_json, id, outputs))
}

/// Forge / NeoForge 1.13+ : bibliothèques du profil puis processeurs côté client.
#[allow(clippy::too_many_arguments)]
async fn install_modern(
    app: &AppHandle,
    state: &AppState,
    http: &Client,
    instance_id: &str,
    profile: &Value,
    installer: &Path,
    mc_dir: &Path,
    java: &str,
    loader: &str,
    ver: &str,
) -> Result<(Value, String, Vec<String>), String> {
    let name = label(loader);
    let libs_dir = mc_dir.join("libraries");
    let libs_str = libs_dir.to_string_lossy().to_string();

    // JSON de version du loader
    let json_entry = profile["json"].as_str().unwrap_or("/version.json").trim_start_matches('/').to_string();
    let version_json = read_zip_json(installer, &json_entry)?;
    let id = version_json["id"].as_str().ok_or("version.json sans identifiant")?.to_string();
    let mc = profile["minecraft"].as_str()
        .or_else(|| version_json["inheritsFrom"].as_str())
        .ok_or("Version de Minecraft introuvable dans le profil")?
        .to_string();

    // 1. Fichiers fournis par l'installateur lui-même, puis bibliothèques du profil
    extract_maven_dir(installer, &libs_dir)?;
    let libs: Vec<Value> = profile["libraries"].as_array().cloned().unwrap_or_default();
    let total_libs = libs.len() as u32;
    for (i, lib) in libs.iter().enumerate() {
        if state.cancelled.lock().await.remove(instance_id) { return Err("__CANCELLED__".to_string()); }
        let art = &lib["downloads"]["artifact"];
        let lib_name = lib["name"].as_str().unwrap_or("?");
        let path = art["path"].as_str().map(str::to_string)
            .or_else(|| lib_name.contains(':').then(|| maven_path(lib_name)).flatten());
        if let Some(path) = path {
            let dest = libs_dir.join(super::safe_rel(&path)?);
            let url = art["url"].as_str().unwrap_or("");
            let sha1 = art["sha1"].as_str().unwrap_or("");
            if url.is_empty() {
                // Fournie par l'installateur (dossier maven/) : doit déjà être là.
                if !dest.exists() { return Err(format!("Bibliothèque « {lib_name} » absente de l'installateur de {name}.")); }
            } else {
                ensure_file(http, url, &dest, sha1).await
                    .map_err(|e| format!("Bibliothèque « {lib_name} » : {e}"))?;
            }
        }
        emit_progress(app, instance_id, format!("{name} : bibliothèques ({lib_name})"), i as u32 + 1, total_libs + 1);
    }

    // 2. Jetons de substitution des processeurs
    let work_dir = cache_dir().join("loaders").join("work").join(safe_name(&id));
    let _ = fs::remove_dir_all(&work_dir);
    let mut tokens: HashMap<String, String> = HashMap::new();
    if let Some(data) = profile["data"].as_object() {
        for (key, val) in data {
            let Some(raw) = val["client"].as_str() else { continue };
            let resolved = match parse_data_value(raw) {
                DataValue::Artifact(coord) => {
                    let rel = maven_path(&coord).ok_or_else(|| format!("Coordonnée invalide : {coord}"))?;
                    libs_dir.join(rel).to_string_lossy().to_string()
                }
                DataValue::Literal(s) => s,
                DataValue::InstallerFile(entry) => {
                    // Anti path-traversal : l'entrée vient du profil de l'installateur.
                    let dest = work_dir.join(super::safe_rel(&entry)?);
                    extract_entry(installer, &entry, &dest)?;
                    dest.to_string_lossy().to_string()
                }
            };
            tokens.insert(key.clone(), resolved);
        }
    }
    let client_jar = mc_dir.join("versions").join(&mc).join(format!("{mc}.jar"));
    tokens.insert("SIDE".into(), "client".into());
    tokens.insert("MINECRAFT_JAR".into(), client_jar.to_string_lossy().to_string());
    tokens.insert("MINECRAFT_VERSION".into(), mc.clone());
    tokens.insert("ROOT".into(), mc_dir.to_string_lossy().to_string());
    tokens.insert("INSTALLER".into(), installer.to_string_lossy().to_string());
    tokens.insert("LIBRARY_DIR".into(), libs_str.clone());

    // 3. Processeurs (côté client uniquement)
    let processors: Vec<_> = parse_processors(profile).into_iter().filter(|p| p.runs_on_client()).collect();
    let total_steps = processors.len() as u32;
    let mut all_outputs: Vec<String> = Vec::new();

    for (i, proc_) in processors.iter().enumerate() {
        if state.cancelled.lock().await.remove(instance_id) { return Err("__CANCELLED__".to_string()); }

        let short = proc_.jar.split(':').nth(1).unwrap_or(&proc_.jar).to_string();
        emit_progress(app, instance_id,
            format!("Installation de {name} {ver} ({}/{total_steps}) : {short}", i + 1),
            total_libs + i as u32, total_libs + total_steps + 1);

        // Sorties attendues : si toutes existent avec le bon SHA-1, on passe.
        let outputs: Vec<(String, String)> = proc_.outputs.iter().map(|(k, v)| {
            let path = expand_tokens(k, &tokens, &libs_str);
            let sha = match parse_data_value(&expand_tokens(v, &tokens, &libs_str)) {
                DataValue::Literal(s) => s,
                _ => String::new(),
            };
            (path, sha)
        }).collect();
        all_outputs.extend(outputs.iter().map(|(p, _)| p.clone()));
        if !outputs.is_empty() && outputs.iter().all(|(p, sha)| file_matches_sha1(p, sha)) { continue; }

        // Classpath : jar du processeur + dépendances ; classe principale lue dans son manifeste.
        let jar_rel = maven_path(&proc_.jar).ok_or_else(|| format!("Processeur invalide : {}", proc_.jar))?;
        let jar_path = libs_dir.join(&jar_rel);
        let manifest = read_zip_bytes(&jar_path, "META-INF/MANIFEST.MF")
            .ok_or_else(|| format!("Processeur « {} » introuvable ou illisible.", proc_.jar))?;
        let main_class = manifest_main_class(&String::from_utf8_lossy(&manifest))
            .ok_or_else(|| format!("Pas de classe principale dans le processeur « {} ».", proc_.jar))?;

        let mut cp: Vec<String> = vec![jar_path.to_string_lossy().to_string()];
        for dep in &proc_.classpath {
            let rel = maven_path(dep).ok_or_else(|| format!("Dépendance invalide : {dep}"))?;
            cp.push(libs_dir.join(rel).to_string_lossy().to_string());
        }

        let mut args: Vec<String> = vec!["-cp".into(), cp.join(classpath_separator()), main_class];
        args.extend(proc_.args.iter().map(|a| expand_tokens(a, &tokens, &libs_str)));

        let java_owned = java.to_string();
        let mc_dir_owned = mc_dir.to_path_buf();
        tokio::task::spawn_blocking(move || run_java_hidden(&java_owned, &args, &mc_dir_owned))
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| format!("L'installation de {name} a échoué à l'étape « {short} » : {e}"))?;

        for (p, sha) in &outputs {
            if !file_matches_sha1(p, sha) {
                return Err(format!("L'installation de {name} a échoué : fichier généré invalide ({p})."));
            }
        }
    }

    let _ = fs::remove_dir_all(&work_dir);
    Ok((version_json, id, all_outputs))
}

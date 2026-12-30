// ============================================================
//  XoeLauncher — loaders.rs
//  Versions de mod loaders compatibles avec une version de Minecraft.
//  Réseau + cache disque (rafraîchi toutes les heures, repli sur le cache
//  périmé si hors-ligne) ; l'analyse des réponses est dans loader_parse.rs.
// ============================================================
use reqwest::Client;
use serde_json::Value;
use std::fs;
use std::time::{Duration, SystemTime};
use tauri::State;

use super::loader_parse::{
    merge_profile, parse_fabric_like, parse_forge_versions, parse_neoforge_versions,
    profile_version_id, LoaderVersion,
};
use super::{cache_dir, ensure_dirs, AppState};

const CACHE_TTL_SECS: u64 = 3600;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);

enum Fetched {
    Text(String),
    /// L'API ne connaît pas cette version de Minecraft (HTTP 400/404).
    NotFound,
}

/// Encodage pourcent d'un segment d'URL (les ids Mojang peuvent contenir des
/// espaces, ex. "1.14 Pre-Release 1").
fn url_segment(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => out.push(b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

fn cache_file_name(s: &str) -> String {
    s.chars().map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '-' { c } else { '_' }).collect()
}

/// Télécharge `url` avec cache disque : cache frais → utilisé tel quel ;
/// sinon réseau, puis repli sur le cache périmé en cas d'échec.
async fn fetch_cached(client: &Client, url: &str, cache_name: &str) -> Result<Fetched, String> {
    let path = cache_dir().join("loaders").join(cache_name);

    let fresh = fs::metadata(&path).ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| SystemTime::now().duration_since(t).ok())
        .map(|age| age.as_secs() < CACHE_TTL_SECS)
        .unwrap_or(false);
    if fresh {
        if let Ok(text) = fs::read_to_string(&path) { return Ok(Fetched::Text(text)); }
    }

    // Deux tentatives : l'API Quilt calcule parfois à la volée les versions
    // peu demandées (snapshots) et répond alors lentement ou par une erreur 5xx.
    let mut live: Result<Result<Fetched, String>, tokio::time::error::Elapsed> = Ok(Err(String::new()));
    for attempt in 0..2 {
        live = tokio::time::timeout(REQUEST_TIMEOUT, async {
            let resp = client.get(url).send().await.map_err(|e| e.to_string())?;
            let status = resp.status();
            if status.as_u16() == 400 || status.as_u16() == 404 { return Ok(Fetched::NotFound); }
            if !status.is_success() { return Err(format!("HTTP {status}")); }
            resp.text().await.map(Fetched::Text).map_err(|e| e.to_string())
        }).await;
        match &live {
            Ok(Ok(_)) => break,
            Ok(Err(e)) => eprintln!("[loaders] {url} : {e} (tentative {})", attempt + 1),
            Err(_)     => eprintln!("[loaders] {url} : délai dépassé (tentative {})", attempt + 1),
        }
    }
    if let Ok(Ok(Fetched::NotFound)) = &live { eprintln!("[loaders] {url} : version inconnue de l'API (404/400)"); }

    match live {
        Ok(Ok(Fetched::Text(text))) => {
            ensure_dirs();
            let _ = fs::create_dir_all(cache_dir().join("loaders"));
            let _ = fs::write(&path, &text);
            Ok(Fetched::Text(text))
        }
        Ok(Ok(Fetched::NotFound)) => Ok(Fetched::NotFound),
        other => {
            let reason = match other {
                Ok(Err(e)) => e,
                Err(_) => "délai dépassé".to_string(),
                _ => unreachable!(),
            };
            fs::read_to_string(&path).map(Fetched::Text).map_err(|_| {
                format!("Impossible de récupérer les versions (hors-ligne et aucun cache local) : {reason}")
            })
        }
    }
}

/// Versions du loader `loader` ("fabric" | "quilt" | "forge" | "neoforge")
/// compatibles avec la version de Minecraft `minecraft_version`, de la plus
/// récente à la plus ancienne. Liste vide = ce loader ne supporte pas cette
/// version de Minecraft.
#[tauri::command]
pub async fn list_loader_versions(
    state: State<'_, AppState>,
    loader: String,
    minecraft_version: String,
) -> Result<Vec<LoaderVersion>, String> {
    let client = state.client.lock().await.clone();
    let mc = minecraft_version.trim();
    if mc.is_empty() { return Err("Version de Minecraft manquante".into()); }

    match loader.as_str() {
        "fabric" | "quilt" => {
            let quilt = loader == "quilt";
            let url = if quilt {
                format!("https://meta.quiltmc.org/v3/versions/loader/{}", url_segment(mc))
            } else {
                format!("https://meta.fabricmc.net/v2/versions/loader/{}", url_segment(mc))
            };
            let name = format!("{loader}-{}.json", cache_file_name(mc));
            match fetch_cached(&client, &url, &name).await? {
                Fetched::NotFound => Ok(Vec::new()),
                Fetched::Text(t) => parse_fabric_like(&t, quilt),
            }
        }
        "forge" => {
            let xml = match fetch_cached(
                &client,
                "https://maven.minecraftforge.net/net/minecraftforge/forge/maven-metadata.xml",
                "forge-maven-metadata.xml",
            ).await? {
                Fetched::Text(t) => t,
                Fetched::NotFound => return Ok(Vec::new()),
            };
            // Promotions (version "recommended") : facultatif, on ignore les échecs.
            let promos: Option<Value> = match fetch_cached(
                &client,
                "https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json",
                "forge-promotions.json",
            ).await {
                Ok(Fetched::Text(t)) => serde_json::from_str(&t).ok(),
                _ => None,
            };
            Ok(parse_forge_versions(&xml, mc, promos.as_ref()))
        }
        "neoforge" => {
            match fetch_cached(
                &client,
                "https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge",
                "neoforge-versions.json",
            ).await? {
                Fetched::Text(t) => parse_neoforge_versions(&t, mc),
                Fetched::NotFound => Ok(Vec::new()),
            }
        }
        other => Err(format!("Mod loader inconnu : {other}")),
    }
}

// ─── Profils Fabric / Quilt (lancement) ───────────────────────────────────────

/// Profil JSON (`inheritsFrom`) d'une version précise de Fabric / Quilt pour une
/// version de Minecraft. Mis en cache définitivement une fois récupéré.
async fn fetch_loader_profile(client: &Client, loader: &str, mc: &str, ver: &str) -> Result<Value, String> {
    let id = profile_version_id(loader, ver, mc);
    let dir = cache_dir().join("loaders").join("profiles");
    let path = dir.join(format!("{}.json", cache_file_name(&id)));
    if let Ok(text) = fs::read_to_string(&path) {
        if let Ok(v) = serde_json::from_str::<Value>(&text) { return Ok(v); }
    }

    let url = match loader {
        "fabric" => format!("https://meta.fabricmc.net/v2/versions/loader/{}/{}/profile/json", url_segment(mc), url_segment(ver)),
        "quilt"  => format!("https://meta.quiltmc.org/v3/versions/loader/{}/{}/profile/json", url_segment(mc), url_segment(ver)),
        other    => return Err(format!("Pas de profil téléchargeable pour le loader « {other} »")),
    };
    let label = if loader == "quilt" { "Quilt" } else { "Fabric" };

    let text = tokio::time::timeout(Duration::from_secs(30), async {
        let resp = client.get(&url).send().await.map_err(|e| e.to_string())?;
        let status = resp.status();
        if status.as_u16() == 404 || status.as_u16() == 400 {
            return Err(format!("{label} {ver} n'est pas disponible pour Minecraft {mc}."));
        }
        if !status.is_success() { return Err(format!("HTTP {status}")); }
        resp.text().await.map_err(|e| e.to_string())
    }).await
        .map_err(|_| format!("Délai dépassé en récupérant le profil {label}"))?
        .map_err(|e| format!("Impossible de récupérer le profil {label} : {e}"))?;

    let json: Value = serde_json::from_str(&text).map_err(|e| format!("Profil {label} invalide : {e}"))?;
    let _ = fs::create_dir_all(&dir);
    let _ = fs::write(&path, &text);
    Ok(json)
}

/// JSON de version à utiliser pour lancer une instance + son identifiant :
///  • Vanilla       → le JSON Mojang, identifiant = version de Minecraft
///  • Fabric/Quilt  → JSON Mojang fusionné avec le profil du loader
///                    (identifiant `fabric-loader-<ver>-<mc>` / `quilt-loader-<ver>-<mc>`)
///  • Forge/NeoForge → pas encore pris en charge (étape suivante)
pub async fn resolve_version_json(
    client: &Client,
    mc: &str,
    loader: Option<&str>,
    loader_version: Option<&str>,
) -> Result<(Value, String), String> {
    let vanilla = super::fetch_version_json_internal(client, mc).await?;
    match loader {
        None | Some("") | Some("vanilla") => Ok((vanilla, mc.to_string())),
        Some(l @ ("fabric" | "quilt")) => {
            let ver = loader_version.map(str::trim).filter(|v| !v.is_empty())
                .ok_or_else(|| format!("Aucune version de {l} n'est définie pour cette instance."))?;
            let profile = fetch_loader_profile(client, l, mc, ver).await?;
            let id = profile_version_id(l, ver, mc);
            Ok((merge_profile(&vanilla, &profile, &id), id))
        }
        Some(l @ ("forge" | "neoforge")) => {
            let ver = loader_version.map(str::trim).filter(|v| !v.is_empty())
                .ok_or_else(|| format!("Aucune version de {l} n'est définie pour cette instance."))?;
            let (installed, id) = super::forge_install::load_installed(l, mc, ver)
                .ok_or_else(|| format!("{} {ver} n'est pas installé : relancez l'instance pour l'installer.",
                    if l == "neoforge" { "NeoForge" } else { "Forge" }))?;
            Ok((merge_profile(&vanilla, &installed, &id), id))
        }
        Some(other) => Err(format!("Mod loader inconnu : {other}")),
    }
}

/// Installe (si besoin) Forge / NeoForge puis renvoie le JSON de lancement fusionné
/// avec celui de Minecraft, et son identifiant.
#[allow(clippy::too_many_arguments)]
pub async fn install_forge_like(
    app: &tauri::AppHandle,
    state: &AppState,
    client: &Client,
    instance_id: &str,
    loader: &str,
    mc: &str,
    ver: &str,
    java: &str,
    vanilla: &Value,
) -> Result<(Value, String), String> {
    let (installed, id) = super::forge_install::ensure_installed(app, state, client, instance_id, loader, mc, ver, java).await?;
    Ok((merge_profile(vanilla, &installed, &id), id))
}

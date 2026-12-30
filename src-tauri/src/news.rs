// ============================================================
//  XoeLauncher — news.rs
//  Onglet Actualités : récupération (côté Rust, sans contrainte CORS) de la liste
//  et des pages des articles du site officiel minecraft.net.
// ============================================================
use reqwest::header::{ACCEPT, ACCEPT_LANGUAGE, USER_AGENT};
use tauri::State;

use super::AppState;

/// Seules ces adresses (contenu officiel du launcher Mojang et site Minecraft) sont joignables.
const ALLOWED: [&str; 2] = ["https://launchercontent.mojang.com/", "https://www.minecraft.net/"];
const UA: &str = "Mozilla/5.0 (compatible; XoeLauncher/2.1.0; +https://github.com/Eox-VIII/XoeLauncher)";

/// Télécharge une ressource texte (liste JSON, contenu d'article) d'une adresse autorisée.
#[tauri::command]
pub async fn news_fetch(state: State<'_, AppState>, url: String) -> Result<String, String> {
    if !ALLOWED.iter().any(|p| url.starts_with(p))
        || url.contains("..")
        || url.contains('\\')
        || url.chars().any(|c| c.is_control() || c == ' ')
    {
        return Err("Adresse non autorisée".into());
    }
    let client = state.client.lock().await.clone();
    let resp = client
        .get(&url)
        .header(USER_AGENT, UA)
        .header(ACCEPT, "application/json, text/html;q=0.9, */*;q=0.5")
        .header(ACCEPT_LANGUAGE, "en-US,en;q=0.9")
        .timeout(std::time::Duration::from_secs(30))
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() { "Délai dépassé : le serveur de Mojang ne répond pas.".to_string() }
            else if e.is_connect() { "Impossible de joindre le serveur de Mojang (hors-ligne ?).".to_string() }
            else { e.to_string() }
        })?;
    let status = resp.status();
    if !status.is_success() {
        return Err(format!("HTTP {}", status.as_u16()));
    }
    resp.text().await.map_err(|e| e.to_string())
}

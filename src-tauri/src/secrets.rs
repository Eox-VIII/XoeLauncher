// ============================================================
//  XoeLauncher — secrets.rs
//  Stockage des jetons de connexion (Microsoft / Minecraft).
//
//  • Les jetons ne quittent JAMAIS le processus Rust : l'interface ne manipule
//    que des identifiants de compte (voir les commandes d'auth dans lib.rs).
//  • Sur disque, ils sont chiffrés avec DPAPI (Windows) : seul l'utilisateur
//    Windows courant, sur cet ordinateur, peut les relire. Copier le fichier
//    ailleurs ou le lire depuis un autre compte ne donne rien.
//  • Fichier : <config>/.xoelauncher/tokens.dat = "XOETOK1" + blob DPAPI(JSON).
// ============================================================
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

const MAGIC: &[u8] = b"XOETOK1";
/// Entropie supplémentaire DPAPI : lie le blob à XoeLauncher (une autre application
/// du même utilisateur n'ouvre pas le fichier par un simple appel DPAPI).
const ENTROPY: &[u8] = b"XoeLauncher/tokens/v1";

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct TokenSet {
    /// Jeton d'accès Minecraft (Bearer des services Mojang + argument du jeu).
    pub access: String,
    /// Jeton de rafraîchissement Microsoft.
    pub refresh: String,
}

// ─── Chiffrement du blob ──────────────────────────────────────────────────────

#[cfg(windows)]
fn protect(data: &[u8]) -> Result<Vec<u8>, String> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{CryptProtectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB};
    unsafe {
        let input = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 };
        let entropy = CRYPT_INTEGER_BLOB { cbData: ENTROPY.len() as u32, pbData: ENTROPY.as_ptr() as *mut u8 };
        let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
        let ok = CryptProtectData(
            &input, std::ptr::null(), &entropy, std::ptr::null(), std::ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN, &mut out,
        );
        if ok == 0 || out.pbData.is_null() { return Err("Chiffrement DPAPI impossible".into()); }
        let bytes = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        LocalFree(out.pbData as _);
        Ok(bytes)
    }
}

#[cfg(windows)]
fn unprotect(data: &[u8]) -> Result<Vec<u8>, String> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB};
    unsafe {
        let input = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 };
        let entropy = CRYPT_INTEGER_BLOB { cbData: ENTROPY.len() as u32, pbData: ENTROPY.as_ptr() as *mut u8 };
        let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
        let ok = CryptUnprotectData(
            &input, std::ptr::null_mut(), &entropy, std::ptr::null(), std::ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN, &mut out,
        );
        if ok == 0 || out.pbData.is_null() { return Err("Déchiffrement DPAPI impossible".into()); }
        let bytes = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        LocalFree(out.pbData as _);
        Ok(bytes)
    }
}

// Hors Windows (développement uniquement) : pas de chiffrement système disponible ;
// le fichier reste protégé par ses seules permissions (0600).
#[cfg(not(windows))]
fn protect(data: &[u8]) -> Result<Vec<u8>, String> { Ok(data.to_vec()) }
#[cfg(not(windows))]
fn unprotect(data: &[u8]) -> Result<Vec<u8>, String> { Ok(data.to_vec()) }

// ─── Fichier ──────────────────────────────────────────────────────────────────

pub fn load(path: &PathBuf) -> HashMap<String, TokenSet> {
    let Ok(raw) = fs::read(path) else { return HashMap::new() };
    let Some(blob) = raw.strip_prefix(MAGIC) else { return HashMap::new() };
    // Fichier illisible (autre session Windows, corruption…) : on repart de zéro,
    // l'utilisateur devra simplement se reconnecter.
    let Ok(plain) = unprotect(blob) else { return HashMap::new() };
    serde_json::from_slice(&plain).unwrap_or_default()
}

pub fn save(path: &PathBuf, map: &HashMap<String, TokenSet>) -> Result<(), String> {
    if map.is_empty() {
        let _ = fs::remove_file(path);
        return Ok(());
    }
    let plain = serde_json::to_vec(map).map_err(|e| e.to_string())?;
    let mut out = MAGIC.to_vec();
    out.extend(protect(&plain)?);
    if let Some(parent) = path.parent() { fs::create_dir_all(parent).map_err(|e| e.to_string())?; }
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".part");
    let tmp = PathBuf::from(tmp);
    fs::write(&tmp, &out).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
    }
    fs::rename(&tmp, path).map_err(|e| { let _ = fs::remove_file(&tmp); e.to_string() })
}

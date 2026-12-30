// ============================================================
//  XoeLauncher — loader_parse.rs
//  Analyse (pure, sans réseau) des métadonnées des mod loaders : Fabric,
//  Quilt, Forge et NeoForge → liste des versions de loader COMPATIBLES avec
//  une version de Minecraft donnée.
// ============================================================
use serde::Serialize;
use serde_json::Value;
use std::cmp::Ordering;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct LoaderVersion {
    pub version: String,
    /// false = bêta / alpha / pré-version.
    pub stable: bool,
    /// Version conseillée (la plus récente stable, ou la "recommended" de Forge).
    pub recommended: bool,
}

// ─── Fabric / Quilt ───────────────────────────────────────────────────────────

/// Réponse de `/versions/loader/<mc>` (Fabric v2 / Quilt v3) : tableau déjà
/// trié du plus récent au plus ancien, limité aux loaders qui supportent `<mc>`.
pub fn parse_fabric_like(text: &str, _quilt: bool) -> Result<Vec<LoaderVersion>, String> {
    let json: Value = serde_json::from_str(text).map_err(|e| format!("Réponse invalide : {e}"))?;
    let arr = json.as_array().ok_or("Réponse inattendue (tableau attendu)")?;

    let mut out: Vec<LoaderVersion> = Vec::new();
    for entry in arr {
        let Some(version) = entry["loader"]["version"].as_str() else { continue };
        // Ni Fabric ni Quilt n'ont de drapeau « stable » exploitable (Fabric ne
        // marque « stable » que la toute dernière version) : on se fie au suffixe
        // du numéro (« 0.16.0-beta.1 », « -rc.1 »… = pré-version).
        let stable = !version.contains('-');
        out.push(LoaderVersion { version: version.to_string(), stable, recommended: false });
    }
    // L'API Quilt renvoie ses versions en vrac (pas triées) : on trie toujours nous-mêmes.
    sort_desc(&mut out);
    mark_first_stable_recommended(&mut out);
    Ok(out)
}

// ─── Forge ────────────────────────────────────────────────────────────────────

/// `maven-metadata.xml` de Forge : entrées `<version>MC-FORGE</version>`.
/// `promos` = promotions_slim.json (facultatif) pour repérer la "recommended".
pub fn parse_forge_versions(xml: &str, mc: &str, promos: Option<&Value>) -> Vec<LoaderVersion> {
    let recommended = promos
        .and_then(|p| p["promos"][format!("{mc}-recommended")].as_str())
        .map(str::to_string);

    let mut out: Vec<LoaderVersion> = Vec::new();
    let mut rest = xml;
    while let Some(start) = rest.find("<version>") {
        let after = &rest[start + "<version>".len()..];
        let Some(end) = after.find("</version>") else { break };
        let full = after[..end].trim();
        rest = &after[end + "</version>".len()..];

        let Some((entry_mc, forge)) = full.split_once('-') else { continue };
        if entry_mc != mc { continue; }
        // Anciennes versions : "1.7.10-10.13.4.1614-1.7.10" → on retire le suffixe répété.
        let forge = forge.strip_suffix(&format!("-{mc}")).unwrap_or(forge);
        if forge.is_empty() || out.iter().any(|v| v.version == forge) { continue; }

        out.push(LoaderVersion {
            version: forge.to_string(),
            stable: true,
            recommended: recommended.as_deref() == Some(forge),
        });
    }
    sort_desc(&mut out);
    if !out.iter().any(|v| v.recommended) { mark_first_stable_recommended(&mut out); }
    out
}

// ─── NeoForge ─────────────────────────────────────────────────────────────────

/// Version de Minecraft ciblée par une version de NeoForge.
///
///  • Ancien schéma : `21.1.5` → 1.21.1 ; `21.0.167` → 1.21 ; `20.2.3-beta` → 1.20.2
///  • Nouveau schéma (MC 26+) : `26.1.2.71` → 26.1.2 ; `26.1.0.5-beta` → 26.1 ;
///    `26.1.0.0-alpha.15+pre-3` → 26.1-pre-3 (snapshot / pré-version)
///  • Éditions spéciales : `0.25w14craftmine.3-beta` → 25w14craftmine
pub fn neoforge_mc_version(v: &str) -> Option<String> {
    let (core, tag) = match v.split_once('+') {
        Some((c, t)) => (c, Some(t)),
        None => (v, None),
    };

    if let Some(rest) = core.strip_prefix("0.") {
        if rest.contains('w') {
            let rest = rest.split('-').next().unwrap_or(rest);
            return rest.rsplit_once('.').map(|(id, _)| id.to_string());
        }
    }

    let base = core.split('-').next().unwrap_or(core);
    let nums: Vec<u64> = base.split('.').map(|p| p.parse::<u64>()).collect::<Result<_, _>>().ok()?;
    if nums.len() < 2 { return None; }

    if nums[0] >= 26 {
        if nums.len() < 3 { return None; }
        let mut mc = if nums[2] == 0 { format!("{}.{}", nums[0], nums[1]) }
                     else { format!("{}.{}.{}", nums[0], nums[1], nums[2]) };
        if let Some(t) = tag { mc.push('-'); mc.push_str(t); }
        Some(mc)
    } else {
        if tag.is_some() { return None; }
        Some(if nums[1] == 0 { format!("1.{}", nums[0]) } else { format!("1.{}.{}", nums[0], nums[1]) })
    }
}

/// Réponse de l'API maven de NeoForge : `{ "isSnapshot": false, "versions": [..] }`.
pub fn parse_neoforge_versions(text: &str, mc: &str) -> Result<Vec<LoaderVersion>, String> {
    let json: Value = serde_json::from_str(text).map_err(|e| format!("Réponse invalide : {e}"))?;
    let arr = json["versions"].as_array().ok_or("Réponse inattendue (liste de versions absente)")?;

    let mut out: Vec<LoaderVersion> = Vec::new();
    for v in arr.iter().filter_map(Value::as_str) {
        if neoforge_mc_version(v).as_deref() != Some(mc) { continue; }
        let core = v.split('+').next().unwrap_or(v);
        out.push(LoaderVersion { version: v.to_string(), stable: !core.contains('-'), recommended: false });
    }
    sort_desc(&mut out);
    mark_first_stable_recommended(&mut out);
    Ok(out)
}

// ─── Profils Fabric / Quilt ───────────────────────────────────────────────────

/// Identifiant du profil fusionné, identique à celui du launcher officiel
/// (ex. `fabric-loader-0.16.14-1.21.1`, `quilt-loader-0.27.1-1.21.1`).
pub fn profile_version_id(loader: &str, loader_version: &str, mc: &str) -> String {
    format!("{loader}-loader-{loader_version}-{mc}")
}

/// Clé de déduplication d'une librairie : `groupe:artefact[:classifier]` (sans la version).
fn library_key(lib: &Value) -> String {
    let name = lib["name"].as_str().unwrap_or("");
    let p: Vec<&str> = name.split(':').collect();
    match p.len() {
        0..=2 => name.to_string(),
        3 => format!("{}:{}", p[0], p[1]),
        _ => format!("{}:{}:{}", p[0], p[1], p[3]),
    }
}

/// Fusionne le profil d'un loader (JSON `inheritsFrom`) avec le JSON Vanilla,
/// comme le fait le launcher officiel : le profil impose `mainClass`, ses
/// librairies passent en premier (et remplacent celles de même artefact), ses
/// arguments JVM / jeu sont ajoutés à la suite de ceux de Mojang.
pub fn merge_profile(vanilla: &Value, profile: &Value, merged_id: &str) -> Value {
    let mut out = vanilla.clone();
    out["id"] = Value::String(merged_id.to_string());
    if let Some(mc) = profile["mainClass"].as_str() { out["mainClass"] = Value::String(mc.to_string()); }

    // Librairies
    let loader_libs: Vec<Value> = profile["libraries"].as_array().cloned().unwrap_or_default();
    let overridden: std::collections::HashSet<String> = loader_libs.iter().map(library_key).collect();
    let mut libs = loader_libs;
    if let Some(v) = vanilla["libraries"].as_array() {
        libs.extend(v.iter().filter(|l| !overridden.contains(&library_key(l))).cloned());
    }
    out["libraries"] = Value::Array(libs);

    // Anciennes versions (Forge ≤ 1.12.2) : le profil fournit la ligne d'arguments complète.
    if let Some(args) = profile["minecraftArguments"].as_str() {
        out["minecraftArguments"] = Value::String(args.to_string());
    }

    // Arguments (Mojang d'abord, loader ensuite)
    for kind in ["jvm", "game"] {
        let extra = profile["arguments"][kind].as_array().cloned().unwrap_or_default();
        if extra.is_empty() { continue; }
        let mut all = vanilla["arguments"][kind].as_array().cloned().unwrap_or_default();
        all.extend(extra);
        if !out["arguments"].is_object() { out["arguments"] = serde_json::json!({}); }
        out["arguments"][kind] = Value::Array(all);
    }
    out
}

// ─── Installation Forge / NeoForge ────────────────────────────────────────────

/// Chemin relatif Maven d'une coordonnée `groupe:artefact:version[:classifier][@ext]`.
pub fn maven_path(coord: &str) -> Option<String> {
    let (main, ext) = match coord.split_once('@') {
        Some((m, e)) => (m, e),
        None => (coord, "jar"),
    };
    let p: Vec<&str> = main.split(':').collect();
    if p.len() < 3 || p.iter().any(|x| x.is_empty()) { return None; }
    // Anti path-traversal : aucun composant ne doit contenir de séparateur ni « .. ».
    if p.iter().any(|x| x.contains("..") || x.contains('/') || x.contains('\\')) || ext.contains(['/', '\\']) || ext.contains("..") {
        return None;
    }
    let file = match p.get(3) {
        Some(c) => format!("{}-{}-{}.{}", p[1], p[2], c, ext),
        None => format!("{}-{}.{}", p[1], p[2], ext),
    };
    Some(format!("{}/{}/{}/{}", p[0].replace('.', "/"), p[1], p[2], file))
}

/// URL de l'installateur officiel d'une version de Forge / NeoForge.
pub fn installer_url(loader: &str, mc: &str, ver: &str) -> Option<String> {
    match loader {
        "forge" => {
            // Anciennes versions : l'identifiant Maven répète parfois la version de MC (« 1.7.10-10.13.4.1614-1.7.10 »).
            let full = format!("{mc}-{ver}");
            Some(format!("https://maven.minecraftforge.net/net/minecraftforge/forge/{full}/forge-{full}-installer.jar"))
        }
        "neoforge" => Some(format!(
            "https://maven.neoforged.net/releases/net/neoforged/neoforge/{ver}/neoforge-{ver}-installer.jar")),
        _ => None,
    }
}

/// Valeur d'une entrée `data` de install_profile.json.
#[derive(Debug, PartialEq)]
pub enum DataValue {
    /// `[groupe:artefact:version…]` → fichier de la bibliothèque Maven.
    Artifact(String),
    /// `'texte'` → valeur littérale.
    Literal(String),
    /// `/chemin/dans/l/installateur` → fichier à extraire du jar de l'installateur.
    InstallerFile(String),
}

pub fn parse_data_value(raw: &str) -> DataValue {
    if raw.len() >= 2 && raw.starts_with('[') && raw.ends_with(']') {
        DataValue::Artifact(raw[1..raw.len() - 1].to_string())
    } else if raw.len() >= 2 && raw.starts_with('\'') && raw.ends_with('\'') {
        DataValue::Literal(raw[1..raw.len() - 1].to_string())
    } else if let Some(rest) = raw.strip_prefix('/') {
        DataValue::InstallerFile(rest.to_string())
    } else {
        DataValue::Literal(raw.to_string())
    }
}

#[derive(Debug, Clone)]
pub struct Processor {
    pub sides: Option<Vec<String>>,
    pub jar: String,
    pub classpath: Vec<String>,
    pub args: Vec<String>,
    /// (chemin ou jeton, sha1 attendu) — tels que dans le profil, avant substitution.
    pub outputs: Vec<(String, String)>,
}

impl Processor {
    pub fn runs_on_client(&self) -> bool {
        self.sides.as_ref().map(|s| s.iter().any(|x| x == "client")).unwrap_or(true)
    }
}

pub fn parse_processors(profile: &Value) -> Vec<Processor> {
    let strings = |v: &Value| -> Vec<String> {
        v.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default()
    };
    profile["processors"].as_array().map(|arr| {
        arr.iter().filter_map(|p| {
            let jar = p["jar"].as_str()?.to_string();
            Some(Processor {
                sides: p.get("sides").filter(|s| s.is_array()).map(strings),
                jar,
                classpath: strings(&p["classpath"]),
                args: strings(&p["args"]),
                outputs: p["outputs"].as_object().map(|o| {
                    o.iter().filter_map(|(k, v)| v.as_str().map(|v| (k.clone(), v.to_string()))).collect()
                }).unwrap_or_default(),
            })
        }).collect()
    }).unwrap_or_default()
}

/// Substitue les jetons d'un argument de processeur : `[coord]` → chemin de la
/// bibliothèque (sous `libs_dir`), sinon chaque `{CLE}` est remplacé par sa valeur.
pub fn expand_tokens(arg: &str, tokens: &std::collections::HashMap<String, String>, libs_dir: &str) -> String {
    if arg.len() >= 2 && arg.starts_with('[') && arg.ends_with(']') {
        if let Some(rel) = maven_path(&arg[1..arg.len() - 1]) {
            return format!("{}/{}", libs_dir.trim_end_matches(['/', '\\']), rel);
        }
    }
    let mut out = arg.to_string();
    for (k, v) in tokens { out = out.replace(&format!("{{{k}}}"), v); }
    out
}

/// `Main-Class` d'un MANIFEST.MF (gère les lignes repliées).
pub fn manifest_main_class(text: &str) -> Option<String> {
    let unfolded = text.replace("\r\n", "\n").replace("\n ", "");
    unfolded.lines()
        .find_map(|l| l.strip_prefix("Main-Class:"))
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

/// Réécrit les anciens dépôts Forge (http, files.minecraftforge.net/maven) vers le dépôt actuel.
pub fn modernize_repo_url(url: &str) -> String {
    let u = url.replace("http://", "https://");
    u.replace("files.minecraftforge.net/maven", "maven.minecraftforge.net")
}

// ─── Tri ──────────────────────────────────────────────────────────────────────

fn base_key(v: &str) -> Vec<u64> {
    let base = v.split(|c| c == '-' || c == '+').next().unwrap_or(v);
    base.split('.').map_while(|p| p.parse::<u64>().ok()).collect()
}

fn all_numbers(v: &str) -> Vec<u64> {
    let mut out = Vec::new();
    let mut cur = String::new();
    for c in v.chars() {
        if c.is_ascii_digit() { cur.push(c); }
        else if !cur.is_empty() { out.push(cur.parse().unwrap_or(0)); cur.clear(); }
    }
    if !cur.is_empty() { out.push(cur.parse().unwrap_or(0)); }
    out
}

/// Ordre décroissant : numéro le plus élevé d'abord ; à numéro égal, stable avant bêta.
fn cmp_desc(a: &LoaderVersion, b: &LoaderVersion) -> Ordering {
    base_key(&b.version).cmp(&base_key(&a.version))
        .then_with(|| b.stable.cmp(&a.stable))
        .then_with(|| all_numbers(&b.version).cmp(&all_numbers(&a.version)))
}

fn sort_desc(list: &mut [LoaderVersion]) { list.sort_by(cmp_desc); }

fn mark_first_stable_recommended(list: &mut [LoaderVersion]) {
    if let Some(v) = list.iter_mut().find(|v| v.stable) { v.recommended = true; }
}

// ─── Tests ────────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn neoforge_mapping() {
        assert_eq!(neoforge_mc_version("21.1.5").as_deref(), Some("1.21.1"));
        assert_eq!(neoforge_mc_version("21.0.167").as_deref(), Some("1.21"));
        assert_eq!(neoforge_mc_version("20.2.3-beta").as_deref(), Some("1.20.2"));
        assert_eq!(neoforge_mc_version("20.4.190").as_deref(), Some("1.20.4"));
        assert_eq!(neoforge_mc_version("26.1.2.71").as_deref(), Some("26.1.2"));
        assert_eq!(neoforge_mc_version("26.1.0.5-beta").as_deref(), Some("26.1"));
        assert_eq!(neoforge_mc_version("26.1.0.0-alpha.15+pre-3").as_deref(), Some("26.1-pre-3"));
        assert_eq!(neoforge_mc_version("26.1.0.0-alpha.3+snapshot-1").as_deref(), Some("26.1-snapshot-1"));
        assert_eq!(neoforge_mc_version("0.25w14craftmine.3-beta").as_deref(), Some("25w14craftmine"));
        assert_eq!(neoforge_mc_version("garbage"), None);
    }

    #[test]
    fn neoforge_list_sorted_and_filtered() {
        let json = r#"{"isSnapshot":false,"versions":["21.1.2","21.1.10","21.1.9","21.0.5","21.1.11-beta","20.4.1"]}"#;
        let l = parse_neoforge_versions(json, "1.21.1").unwrap();
        let names: Vec<_> = l.iter().map(|v| v.version.as_str()).collect();
        assert_eq!(names, ["21.1.11-beta", "21.1.10", "21.1.9", "21.1.2"]);
        assert!(!l[0].stable && !l[0].recommended);
        assert!(l[1].recommended);
        assert!(parse_neoforge_versions(json, "1.19").unwrap().is_empty());
    }

    #[test]
    fn forge_list() {
        let xml = "<versions>\n<version>1.20.1-47.2.0</version>\n<version>1.20.1-47.10.1</version>\n\
                   <version>1.20.10-1.0</version>\n<version>1.7.10-10.13.4.1614-1.7.10</version>\n\
                   <version>1.20.1-47.3.0</version></versions>";
        let promos: Value = serde_json::from_str(r#"{"promos":{"1.20.1-recommended":"47.3.0","1.20.1-latest":"47.10.1"}}"#).unwrap();
        let l = parse_forge_versions(xml, "1.20.1", Some(&promos));
        let names: Vec<_> = l.iter().map(|v| v.version.as_str()).collect();
        assert_eq!(names, ["47.10.1", "47.3.0", "47.2.0"]);
        assert!(l[1].recommended && !l[0].recommended);
        let old = parse_forge_versions(xml, "1.7.10", None);
        assert_eq!(old.len(), 1);
        assert_eq!(old[0].version, "10.13.4.1614");
        assert!(old[0].recommended);
        assert!(parse_forge_versions(xml, "1.2", None).is_empty());
    }

    #[test]
    fn merge() {
        let vanilla: Value = serde_json::from_str(r#"{"id":"1.21.1","mainClass":"net.minecraft.client.main.Main","type":"release",
          "arguments":{"game":["--username","${auth_player_name}"],"jvm":["-cp","${classpath}"]},
          "libraries":[{"name":"org.ow2.asm:asm:9.0"},{"name":"com.mojang:logging:1.0"},{"name":"org.lwjgl:lwjgl:3.3:natives-windows"}],
          "assetIndex":{"id":"17"}}"#).unwrap();
        let profile: Value = serde_json::from_str(r#"{"id":"x","inheritsFrom":"1.21.1","mainClass":"net.fabricmc.loader.impl.launch.knot.KnotClient",
          "arguments":{"game":[],"jvm":["-DFabricMcEmu= net.minecraft.client.main.Main "]},
          "libraries":[{"name":"org.ow2.asm:asm:9.8","url":"https://maven.fabricmc.net/"},{"name":"net.fabricmc:fabric-loader:0.16.14","url":"https://maven.fabricmc.net/"}]}"#).unwrap();
        let m = merge_profile(&vanilla, &profile, "fabric-loader-0.16.14-1.21.1");
        assert_eq!(m["id"], "fabric-loader-0.16.14-1.21.1");
        assert_eq!(m["mainClass"], "net.fabricmc.loader.impl.launch.knot.KnotClient");
        let names: Vec<_> = m["libraries"].as_array().unwrap().iter().map(|l| l["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["org.ow2.asm:asm:9.8", "net.fabricmc:fabric-loader:0.16.14", "com.mojang:logging:1.0", "org.lwjgl:lwjgl:3.3:natives-windows"]);
        assert_eq!(m["arguments"]["jvm"].as_array().unwrap().len(), 3);
        assert_eq!(m["arguments"]["jvm"][2], "-DFabricMcEmu= net.minecraft.client.main.Main ");
        assert_eq!(m["arguments"]["game"].as_array().unwrap().len(), 2);
        assert_eq!(m["assetIndex"]["id"], "17");
        assert_eq!(profile_version_id("quilt", "0.27.1", "1.21.1"), "quilt-loader-0.27.1-1.21.1");
    }

    #[test]
    fn installer_helpers() {
        assert_eq!(maven_path("net.minecraft:client:1.20.1-2023:mappings@txt").unwrap(),
                   "net/minecraft/client/1.20.1-2023/client-1.20.1-2023-mappings.txt");
        assert_eq!(maven_path("net.minecraftforge:forge:1.20.1-47.2.0:shim").unwrap(),
                   "net/minecraftforge/forge/1.20.1-47.2.0/forge-1.20.1-47.2.0-shim.jar");
        assert_eq!(maven_path("a.b:c:1").unwrap(), "a/b/c/1/c-1.jar");
        assert!(maven_path("bad").is_none());
        assert_eq!(installer_url("forge", "1.20.1", "47.2.0").unwrap(),
                   "https://maven.minecraftforge.net/net/minecraftforge/forge/1.20.1-47.2.0/forge-1.20.1-47.2.0-installer.jar");
        assert_eq!(installer_url("neoforge", "1.21.1", "21.1.5").unwrap(),
                   "https://maven.neoforged.net/releases/net/neoforged/neoforge/21.1.5/neoforge-21.1.5-installer.jar");
        assert_eq!(parse_data_value("[net.a:b:1@txt]"), DataValue::Artifact("net.a:b:1@txt".into()));
        assert_eq!(parse_data_value("'20230612.114412'"), DataValue::Literal("20230612.114412".into()));
        assert_eq!(parse_data_value("/data/client.lzma"), DataValue::InstallerFile("data/client.lzma".into()));
        let mut t = std::collections::HashMap::new();
        t.insert("SIDE".to_string(), "client".to_string());
        t.insert("MC".to_string(), "/mc/x.jar".to_string());
        assert_eq!(expand_tokens("--in={MC}:{SIDE}", &t, "/lib"), "--in=/mc/x.jar:client");
        assert_eq!(expand_tokens("[a.b:c:1]", &t, "/lib/"), "/lib/a/b/c/1/c-1.jar");
        assert_eq!(manifest_main_class("Manifest-Version: 1.0\r\nMain-Class: net.minecraftforge.\r\n binarypatcher.ConsoleTool\r\n\r\n").unwrap(),
                   "net.minecraftforge.binarypatcher.ConsoleTool");
        assert_eq!(modernize_repo_url("http://files.minecraftforge.net/maven/"), "https://maven.minecraftforge.net/");
        let prof: Value = serde_json::from_str(r#"{"processors":[
          {"sides":["server"],"jar":"a:b:1","args":["x"]},
          {"jar":"c:d:2","classpath":["e:f:3"],"args":["--o","{OUT}"],"outputs":{"{OUT}":"'abc'"}}]}"#).unwrap();
        let ps = parse_processors(&prof);
        assert_eq!(ps.len(), 2);
        assert!(!ps[0].runs_on_client() && ps[1].runs_on_client());
        assert_eq!(ps[1].classpath, vec!["e:f:3"]);
        assert_eq!(ps[1].outputs, vec![("{OUT}".to_string(), "'abc'".to_string())]);
    }

    #[test]
    fn legacy_merge_args() {
        let vanilla: Value = serde_json::from_str(r#"{"id":"1.12.2","mainClass":"net.minecraft.client.main.Main","minecraftArguments":"--username ${auth_player_name}","libraries":[]}"#).unwrap();
        let profile: Value = serde_json::from_str(r#"{"mainClass":"net.minecraft.launchwrapper.Launch","minecraftArguments":"--username ${auth_player_name} --tweakClass x.FMLTweaker","libraries":[]}"#).unwrap();
        let m = merge_profile(&vanilla, &profile, "1.12.2-forge-14.23.5.2860");
        assert_eq!(m["minecraftArguments"], "--username ${auth_player_name} --tweakClass x.FMLTweaker");
        assert_eq!(m["mainClass"], "net.minecraft.launchwrapper.Launch");
    }

    #[test]
    fn fabric_and_quilt() {
        let fab = r#"[{"loader":{"version":"0.19.5","stable":true}},{"loader":{"version":"0.19.4","stable":false}},{"loader":{"version":"0.20.0-beta.1","stable":false}}]"#;
        let l = parse_fabric_like(fab, false).unwrap();
        assert_eq!(l.len(), 3);
        // le drapeau « stable » de l'API est ignoré : 0.19.4 est une release
        assert!(!l[0].stable && l[1].stable && l[1].recommended && l[2].stable && !l[2].recommended);
        let q = r#"[{"loader":{"version":"0.20.0-beta.9"}},{"loader":{"version":"0.19.1"}}]"#;
        let l = parse_fabric_like(q, true).unwrap();
        assert!(!l[0].stable && l[1].stable && l[1].recommended);
        assert!(parse_fabric_like("[]", false).unwrap().is_empty());
        // Quilt : ordre de l'API quelconque → tri décroissant, recommandée = dernière stable
        let q = r#"[{"loader":{"version":"0.20.0-beta.9"}},{"loader":{"version":"0.20.0-beta.10"}},{"loader":{"version":"0.24.0"}},
                    {"loader":{"version":"0.9.1"}},{"loader":{"version":"0.31.0-beta.3"}},{"loader":{"version":"0.30.1"}}]"#;
        let l = parse_fabric_like(q, true).unwrap();
        let names: Vec<_> = l.iter().map(|v| v.version.as_str()).collect();
        assert_eq!(names, ["0.31.0-beta.3", "0.30.1", "0.24.0", "0.20.0-beta.10", "0.20.0-beta.9", "0.9.1"]);
        assert!(l[1].recommended && !l[0].recommended);
        assert!(parse_fabric_like("{}", false).is_err());
    }
}

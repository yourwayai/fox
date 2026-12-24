use keyring::Entry;
use std::cmp::Ordering;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{Emitter, Manager};

const MAX_WORKSPACE_DEPTH: usize = 20;
const MAX_WORKSPACE_FILES: usize = 5000;
const MAX_MARKDOWN_FILE_BYTES: u64 = 10 * 1024 * 1024; // 10 MB
const MAX_LOCAL_IMAGE_BYTES: u64 = 20 * 1024 * 1024; // 20 MB

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceNode {
  pub name: String,
  pub path: String,
  pub relative_path: String,
  pub is_dir: bool,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub children: Option<Vec<WorkspaceNode>>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub size: Option<u64>,
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceScanResult {
  pub root_path: String,
  pub root_name: String,
  pub nodes: Vec<WorkspaceNode>,
  pub total_files: usize,
  pub truncated: bool,
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFilePayload {
  pub path: String,
  pub name: String,
  pub content: String,
  /// FNV-1a 64-bit hash of the content, used by the frontend to call the
  /// third-party-modification detector before writing.
  #[serde(default)]
  pub content_hash: String,
  /// Last modification time in milliseconds since the Unix epoch.
  #[serde(default)]
  pub modified_ms: u64,
}

/// Error payload returned by write_markdown_file when the source file was
/// modified by another program since it was opened. Frontend catches this as
/// `error.kind === "externalModification"` and offers overwrite/reload/merge.
#[derive(serde::Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct WriteConflictError {
  pub kind: String,
  pub message: String,
  pub actual_hash: String,
  pub expected_hash: String,
  pub actual_modified_ms: u64,
  pub expected_modified_ms: u64,
  pub current_content: String,
}

impl WriteConflictError {
  fn new(
    message: String,
    actual_hash: String,
    expected_hash: String,
    actual_modified_ms: u64,
    expected_modified_ms: u64,
    current_content: String,
  ) -> Self {
    Self {
      kind: "externalModification".to_string(),
      message,
      actual_hash,
      expected_hash,
      actual_modified_ms,
      expected_modified_ms,
      current_content,
    }
  }
}

fn is_ignored_workspace_dir(name: &str) -> bool {
  matches!(
    name,
    ".git"
      | ".hg"
      | ".svn"
      | "node_modules"
      | "target"
      | "dist"
      | "build"
      | ".next"
      | ".nuxt"
      | ".cache"
      | "__pycache__"
      | ".venv"
      | "venv"
      | ".idea"
  )
}

fn is_markdown_extension(path: &Path, allow_txt: bool) -> bool {
  match path.extension().and_then(|e| e.to_str()) {
    Some(ext) => {
      let lower = ext.to_ascii_lowercase();
      matches!(lower.as_str(), "md" | "markdown" | "mdown" | "mkdn") || (allow_txt && lower == "txt")
    }
    None => false,
  }
}

fn is_allowed_image_extension(path: &Path) -> bool {
  match path.extension().and_then(|e| e.to_str()) {
    Some(ext) => matches!(
      ext.to_ascii_lowercase().as_str(),
      "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "bmp" | "avif" | "ico"
    ),
    None => false,
  }
}

/// Accept only plain relative POSIX-style paths: no URL scheme (`https:`,
/// `file:`, `asset:`, `data:`), no Windows drive (`C:`), no UNC (`\\server`),
/// no backslashes and no leading slash. `..` segments are allowed here because
/// the final boundary is canonical path containment in `resolve_markdown_asset`.
fn is_safe_relative_asset_src(src: &str) -> bool {
  if src.is_empty() || src.trim().is_empty() {
    return false;
  }
  if src.contains('\0') || src.contains(':') || src.contains('\\') {
    return false;
  }
  !src.starts_with('/')
}

/// FNV-1a 64-bit hash rendered as 16 lowercase hex chars. Stable across
/// runs/platforms (unlike `DefaultHasher`), good enough for change detection.
fn content_fingerprint(content: &str) -> String {
  let mut hash: u64 = 0xcbf29ce484222325;
  for byte in content.as_bytes() {
    hash ^= *byte as u64;
    hash = hash.wrapping_mul(0x100000001b3);
  }
  format!("{:016x}", hash)
}

fn modified_ms(metadata: &fs::Metadata) -> u64 {
  metadata
    .modified()
    .ok()
    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
    .map(|d| d.as_millis() as u64)
    .unwrap_or(0)
}

/// Atomically replace `dest` with `content`: write a same-directory temp file,
/// fsync it, then rename over the target. On any failure the temp file is
/// removed so a crash or partial write never leaves a half-written document.
fn atomic_write_file(dest: &Path, content: &[u8]) -> Result<(), String> {
  let parent = dest.parent().ok_or_else(|| "目标文件没有父目录".to_string())?;
  let file_name = dest
    .file_name()
    .and_then(|n| n.to_str())
    .ok_or_else(|| "目标文件名无效".to_string())?;
  let uniq = std::time::SystemTime::now()
    .duration_since(std::time::UNIX_EPOCH)
    .map(|d| d.as_nanos())
    .unwrap_or(0);
  let tmp_path = parent.join(format!(".{}.fox-tmp-{}-{}", file_name, std::process::id(), uniq));

  let write_res = (|| -> Result<(), String> {
    let mut file = fs::File::create(&tmp_path).map_err(|e| format!("创建临时文件失败: {}", e))?;
    use std::io::Write;
    file
      .write_all(content)
      .map_err(|e| format!("写入临时文件失败: {}", e))?;
    file.sync_all().map_err(|e| format!("同步临时文件失败: {}", e))?;
    drop(file);
    // Preserve the original file's permissions when possible.
    if let Ok(meta) = fs::metadata(dest) {
      let _ = fs::set_permissions(&tmp_path, meta.permissions());
    }
    fs::rename(&tmp_path, dest).map_err(|e| format!("替换目标文件失败: {}", e))?;
    Ok(())
  })();

  if write_res.is_err() {
    let _ = fs::remove_file(&tmp_path);
  }
  write_res
}

fn sort_workspace_nodes(nodes: &mut [WorkspaceNode]) {
  nodes.sort_by(|a, b| match (a.is_dir, b.is_dir) {
    (true, false) => Ordering::Less,
    (false, true) => Ordering::Greater,
    _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
  });
}

fn scan_dir_recursive(
  dir: &Path,
  root: &Path,
  depth: usize,
  total_files: &mut usize,
  truncated: &mut bool,
) -> Result<Vec<WorkspaceNode>, String> {
  if depth > MAX_WORKSPACE_DEPTH || *total_files >= MAX_WORKSPACE_FILES {
    if *total_files >= MAX_WORKSPACE_FILES {
      *truncated = true;
    }
    return Ok(Vec::new());
  }

  let read_dir = match fs::read_dir(dir) {
    Ok(rd) => rd,
    Err(_) => return Ok(Vec::new()),
  };

  let mut nodes: Vec<WorkspaceNode> = Vec::new();

  for entry_res in read_dir {
    if *total_files >= MAX_WORKSPACE_FILES {
      *truncated = true;
      break;
    }

    let entry = match entry_res {
      Ok(e) => e,
      Err(_) => continue,
    };

    let file_type = match entry.file_type() {
      Ok(ft) => ft,
      Err(_) => continue,
    };

    // Skip symlinks to prevent directory traversal loops or escaping workspace
    if file_type.is_symlink() {
      continue;
    }

    let name = entry.file_name().to_string_lossy().to_string();
    let entry_path: PathBuf = entry.path();
    let relative_path = entry_path
      .strip_prefix(root)
      .unwrap_or(&entry_path)
      .to_string_lossy()
      .replace('\\', "/");

    if file_type.is_dir() {
      if is_ignored_workspace_dir(&name) {
        continue;
      }
      let children = scan_dir_recursive(&entry_path, root, depth + 1, total_files, truncated)?;
      if !children.is_empty() {
        nodes.push(WorkspaceNode {
          name,
          path: entry_path.to_string_lossy().to_string(),
          relative_path,
          is_dir: true,
          children: Some(children),
          size: None,
        });
      }
    } else if file_type.is_file() && is_markdown_extension(&entry_path, false) {
      let size = entry.metadata().map(|m| m.len()).ok();
      *total_files += 1;
      nodes.push(WorkspaceNode {
        name,
        path: entry_path.to_string_lossy().to_string(),
        relative_path,
        is_dir: false,
        children: None,
        size,
      });
    }
  }

  sort_workspace_nodes(&mut nodes);
  Ok(nodes)
}

#[tauri::command]
fn scan_workspace_markdown(root_path: String) -> Result<WorkspaceScanResult, String> {
  let canonical_root = fs::canonicalize(&root_path).map_err(|e| format!("无法访问目录 \"{}\": {}", root_path, e))?;

  if !canonical_root.is_dir() {
    return Err(format!("路径 \"{}\" 不是有效的文件夹", root_path));
  }

  let root_name = canonical_root
    .file_name()
    .and_then(|n| n.to_str())
    .filter(|s| !s.is_empty())
    .unwrap_or(&root_path)
    .to_string();

  let mut total_files = 0usize;
  let mut truncated = false;
  let nodes = scan_dir_recursive(&canonical_root, &canonical_root, 0, &mut total_files, &mut truncated)?;

  Ok(WorkspaceScanResult {
    root_path: canonical_root.to_string_lossy().to_string(),
    root_name,
    nodes,
    total_files,
    truncated,
  })
}

/// Shared reader for a single Markdown file. Performs canonicalization,
/// regular-file / extension / 10 MB / UTF-8 checks and returns the content
/// fingerprint and mtime. Callers that need a directory boundary (workspace
/// reads) must enforce it before calling this helper.
fn read_markdown_payload(file_path: &str, allow_txt: bool) -> Result<WorkspaceFilePayload, String> {
  if file_path.trim().is_empty() {
    return Err("文件路径为空".to_string());
  }

  let canonical_file = fs::canonicalize(file_path).map_err(|e| format!("无法访问文件: {}", e))?;

  if !canonical_file.is_file() {
    return Err("目标路径不是有效文件".to_string());
  }

  if !is_markdown_extension(&canonical_file, allow_txt) {
    return Err("仅支持读取 Markdown 文本文件".to_string());
  }

  let metadata = fs::metadata(&canonical_file).map_err(|e| format!("无法获取文件信息: {}", e))?;
  if metadata.len() > MAX_MARKDOWN_FILE_BYTES {
    return Err("文件超过 10 MB 大小限制，无法载入".to_string());
  }

  let content = fs::read_to_string(&canonical_file).map_err(|e| format!("读取文件内容失败: {}", e))?;

  let name = canonical_file
    .file_name()
    .and_then(|n| n.to_str())
    .unwrap_or("Untitled.md")
    .to_string();

  let fresh_meta = fs::metadata(&canonical_file).unwrap_or(metadata);
  Ok(WorkspaceFilePayload {
    path: canonical_file.to_string_lossy().to_string(),
    name,
    content: content.clone(),
    content_hash: content_fingerprint(&content),
    modified_ms: modified_ms(&fresh_meta),
  })
}

/// Pure path-resolution half of `resolve_markdown_asset` (testable without a
/// Tauri AppHandle). Returns `(authorized_root, canonical_target)`.
fn resolve_markdown_asset_path(
  doc_path: &str,
  src: &str,
  workspace_root: Option<&str>,
) -> Result<(PathBuf, PathBuf), String> {
  let raw = src.trim();
  if !is_safe_relative_asset_src(raw) {
    return Err("已拦截：仅支持授权目录内的相对图片路径".to_string());
  }

  // Image references are always relative to the document's own folder; the
  // authorized root is the workspace root (when present) or that folder.
  let doc = fs::canonicalize(doc_path.trim()).map_err(|_| "无法解析当前文档路径".to_string())?;
  let doc_dir = doc
    .parent()
    .map(Path::to_path_buf)
    .ok_or_else(|| "无法确定文档所在目录".to_string())?;

  let root = match workspace_root.map(str::trim).filter(|s| !s.is_empty()) {
    Some(ws) => fs::canonicalize(ws).map_err(|_| "无法解析工作区根目录".to_string())?,
    None => doc_dir.clone(),
  };

  if !root.is_dir() {
    return Err("授权目录无效".to_string());
  }
  if !doc_dir.starts_with(&root) {
    return Err("已拦截：当前文档不在授权工作区目录内".to_string());
  }

  let candidate = doc_dir.join(raw);
  let canonical_target = fs::canonicalize(&candidate).map_err(|_| "图片文件不存在或无法访问".to_string())?;

  // Component-wise containment: `/docs/a` must not be treated as the parent of
  // `/docs/abc`, and canonicalization already resolved `..` and symlinks.
  if !canonical_target.starts_with(&root) {
    return Err("已拦截：图片路径超出授权目录范围".to_string());
  }

  if !canonical_target.is_file() {
    return Err("目标不是有效的图片文件".to_string());
  }

  if !is_allowed_image_extension(&canonical_target) {
    return Err("不支持的图片格式".to_string());
  }

  let metadata = fs::metadata(&canonical_target).map_err(|_| "无法读取图片信息".to_string())?;
  if metadata.len() > MAX_LOCAL_IMAGE_BYTES {
    return Err("图片超过 20 MB 大小限制".to_string());
  }

  Ok((root, canonical_target))
}

/// Resolve a relative local image reference from a Markdown document into a
/// canonical absolute path that is safe to feed into `convertFileSrc`.
///
/// Authorized roots:
/// - workspace document: the selected workspace root;
/// - single file: the document's own folder (never the home directory).
///
/// The final boundary is canonical path containment (component-wise via
/// `Path::starts_with`), which also rejects `..` escapes and symlinks pointing
/// outside the authorized root. The Tauri asset protocol scope is narrowed at
/// runtime to exactly that authorized root (`allow_directory`), so the app no
/// longer ships a `$HOME/**/*` asset scope.
#[tauri::command]
fn resolve_markdown_asset(
  app: tauri::AppHandle,
  doc_path: String,
  src: String,
  workspace_root: Option<String>,
) -> Result<String, String> {
  let (root, target) = resolve_markdown_asset_path(&doc_path, &src, workspace_root.as_deref())?;
  app
    .asset_protocol_scope()
    .allow_directory(&root, true)
    .map_err(|_| "无法授权本地图片目录".to_string())?;
  Ok(target.to_string_lossy().to_string())
}

/// Read a single Markdown file explicitly selected by the user (native file
/// picker, recent-document reopen, or OS `open-file` event). The WebView never
/// receives a general-purpose filesystem read permission: this command only
/// accepts Markdown/text files under the 10 MB limit and returns content plus
/// fingerprint metadata.
#[tauri::command]
fn read_markdown_file(file_path: String) -> Result<WorkspaceFilePayload, String> {
  read_markdown_payload(&file_path, true)
}

#[tauri::command]
fn read_workspace_markdown_file(root_path: String, file_path: String) -> Result<WorkspaceFilePayload, String> {
  let canonical_root = fs::canonicalize(&root_path).map_err(|e| format!("无法解析工作区根目录: {}", e))?;
  let canonical_file = fs::canonicalize(&file_path).map_err(|e| format!("无法访问文件: {}", e))?;

  if !canonical_file.starts_with(&canonical_root) {
    return Err("拒绝访问：目标文件超出当前工作区目录范围".to_string());
  }

  read_markdown_payload(&file_path, true)
}

/// Result of a write attempt: either success or an external-modification
/// conflict that the frontend must resolve (overwrite / reload / merge).
#[derive(serde::Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct WriteMarkdownResult {
  pub ok: bool,
  pub payload: Option<WorkspaceFilePayload>,
  pub conflict: Option<WriteConflictError>,
}

#[tauri::command]
fn write_markdown_file(
  file_path: String,
  content: String,
  expected_hash: Option<String>,
  expected_modified_ms: Option<u64>,
  force_write: Option<bool>,
) -> Result<WriteMarkdownResult, String> {
  let canonical_file = fs::canonicalize(&file_path).map_err(|e| format!("无法定位源文件 \"{}\": {}", file_path, e))?;

  if !canonical_file.is_file() {
    return Err("目标路径不是有效文件".to_string());
  }

  if !is_markdown_extension(&canonical_file, true) {
    return Err("安全限制：仅允许写回 Markdown 文本文件".to_string());
  }

  if content.len() as u64 > MAX_MARKDOWN_FILE_BYTES {
    return Err("内容超过 10 MB 大小限制，无法写入".to_string());
  }

  // Detect modifications made by other programs since Fox opened the file.
  // The caller passes the hash + mtime it saw; if the file changed and the
  // caller did not ask to force-write, return a conflict instead of
  // clobbering the user's external edits.
  if force_write != Some(true) && (expected_hash.is_some() || expected_modified_ms.is_some()) {
    let current = fs::read_to_string(&canonical_file).map_err(|e| format!("读取源文件失败: {}", e))?;
    let current_hash = content_fingerprint(&current);
    let actual_meta = fs::metadata(&canonical_file).map_err(|e| format!("读取文件信息失败: {}", e))?;
    let actual_modified = modified_ms(&actual_meta);

    let hash_changed = expected_hash
      .as_ref()
      .map(|h| !h.is_empty() && *h != current_hash)
      .unwrap_or(false);
    let mtime_changed = expected_modified_ms
      .map(|m| m > 0 && m != actual_modified)
      .unwrap_or(false);

    if hash_changed || mtime_changed {
      return Ok(WriteMarkdownResult {
        ok: false,
        payload: None,
        conflict: Some(WriteConflictError::new(
          "文件已被外部程序修改，已停止写入以避免覆盖你的内容。".to_string(),
          current_hash,
          expected_hash.unwrap_or_default(),
          actual_modified,
          expected_modified_ms.unwrap_or(0),
          current,
        )),
      });
    }
  }

  atomic_write_file(&canonical_file, content.as_bytes()).map_err(|e| format!("写入源文件失败: {}", e))?;

  let name = canonical_file
    .file_name()
    .and_then(|n| n.to_str())
    .unwrap_or("Untitled.md")
    .to_string();

  let meta = fs::metadata(&canonical_file).map_err(|e| format!("读取文件信息失败: {}", e))?;

  Ok(WriteMarkdownResult {
    ok: true,
    payload: Some(WorkspaceFilePayload {
      path: canonical_file.to_string_lossy().to_string(),
      name,
      content: content.clone(),
      content_hash: content_fingerprint(&content),
      modified_ms: modified_ms(&meta),
    }),
    conflict: None,
  })
}

#[tauri::command]
fn save_credential(service: String, key: String, value: String) -> Result<(), String> {
  let entry = Entry::new(&service, &key).map_err(|e| e.to_string())?;
  entry.set_password(&value).map_err(|e| e.to_string())?;
  Ok(())
}

#[tauri::command]
fn get_credential(service: String, key: String) -> Result<Option<String>, String> {
  let entry = Entry::new(&service, &key).map_err(|e| e.to_string())?;
  match entry.get_password() {
    Ok(pwd) => Ok(Some(pwd)),
    Err(keyring::Error::NoEntry) => Ok(None),
    Err(e) => Err(e.to_string()),
  }
}

#[tauri::command]
fn delete_credential(service: String, key: String) -> Result<(), String> {
  let entry = Entry::new(&service, &key).map_err(|e| e.to_string())?;
  match entry.delete_credential() {
    Ok(_) => Ok(()),
    Err(keyring::Error::NoEntry) => Ok(()),
    Err(e) => Err(e.to_string()),
  }
}

#[tauri::command]
fn is_keychain_available() -> bool {
  Entry::new("ai.yourway.fox.test", "probe").is_ok()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_opener::init())
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_http::init())
    .plugin(tauri_plugin_updater::Builder::new().build())
    .plugin(tauri_plugin_process::init())
    .invoke_handler(tauri::generate_handler![
      save_credential,
      get_credential,
      delete_credential,
      is_keychain_available,
      scan_workspace_markdown,
      read_markdown_file,
      read_workspace_markdown_file,
      resolve_markdown_asset,
      write_markdown_file
    ])
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }

      // Detect file passed via command line argument or Finder open
      let args: Vec<String> = std::env::args().collect();
      if args.len() > 1 {
        let file_path = args[1].clone();
        if file_path.ends_with(".md") || file_path.ends_with(".markdown") {
          let handle = app.handle().clone();
          std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(600));
            let _ = handle.emit("open-file", file_path);
          });
        }
      }

      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}

#[cfg(test)]
mod tests {
  use super::*;

  /// Force the keychain test to fail instead of skipping when the OS credential
  /// store is unavailable. Set `FOX_REQUIRE_KEYCHAIN_TEST=1` on a local macOS /
  /// Windows machine to verify the real Keychain / Credential Manager path.
  fn keychain_test_required() -> bool {
    matches!(
      std::env::var("FOX_REQUIRE_KEYCHAIN_TEST").as_deref(),
      Ok("1") | Ok("true")
    )
  }

  #[test]
  fn test_keychain_lifecycle() {
    let required = keychain_test_required();
    let service = "ai.yourway.fox.test".to_string();
    let key = format!(
      "unit_test_key_{}",
      std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis()
    );
    let val = "sk-test-secret-value-xyz".to_string();

    // Clean up first
    let _ = delete_credential(service.clone(), key.clone());

    // Save. Headless sessions or sandboxes can deny Keychain access, and the
    // keyring crate falls back to a no-op mock store on Linux builds without a
    // platform store feature (e.g. ubuntu CI), so skip when unavailable unless
    // strict mode is requested.
    let save_res = save_credential(service.clone(), key.clone(), val.clone());
    if let Err(err) = &save_res {
      if required {
        panic!("save_credential failed: {:?}", save_res);
      }
      eprintln!("skipping test_keychain_lifecycle: OS credential store unavailable ({err})");
      return;
    }

    // Get
    let get_res = get_credential(service.clone(), key.clone());
    if matches!(get_res, Ok(None)) {
      // The fallback mock store accepts writes but never returns them.
      let _ = delete_credential(service.clone(), key.clone());
      if required {
        panic!("get_credential returned None after save: {:?}", get_res);
      }
      eprintln!("skipping test_keychain_lifecycle: no functional OS credential store in this environment");
      return;
    }
    assert_eq!(get_res, Ok(Some(val.clone())));

    // Delete
    let del_res = delete_credential(service.clone(), key.clone());
    assert!(del_res.is_ok(), "delete_credential failed: {:?}", del_res);

    // Get after delete should be Ok(None)
    let get_res2 = get_credential(service.clone(), key.clone());
    assert_eq!(get_res2, Ok(None));
  }

  #[test]
  fn test_scan_and_read_workspace_markdown() {
    let uniq = std::time::SystemTime::now()
      .duration_since(std::time::UNIX_EPOCH)
      .unwrap()
      .as_nanos();
    let base = std::env::temp_dir().join(format!("fox_ws_test_{}", uniq));
    let ws_root = base.join("vault");
    let docs_dir = ws_root.join("docs");
    let empty_dir = ws_root.join("assets");
    let ignored_dir = ws_root.join("node_modules");
    let outside_dir = base.join("outside");

    fs::create_dir_all(&docs_dir).unwrap();
    fs::create_dir_all(&empty_dir).unwrap();
    fs::create_dir_all(&ignored_dir).unwrap();
    fs::create_dir_all(&outside_dir).unwrap();

    fs::write(ws_root.join("README.md"), "# Root").unwrap();
    fs::write(ws_root.join("notes.markdown"), "# Notes").unwrap();
    fs::write(ws_root.join("image.png"), "not markdown").unwrap();
    fs::write(docs_dir.join("guide.md"), "# Guide").unwrap();
    fs::write(empty_dir.join("diagram.png"), "binary").unwrap();
    fs::write(ignored_dir.join("pkg.md"), "# Should be ignored").unwrap();
    fs::write(outside_dir.join("secret.md"), "# Outside").unwrap();

    let scan = scan_workspace_markdown(ws_root.to_string_lossy().to_string()).unwrap();
    assert_eq!(scan.root_name, "vault");
    assert_eq!(scan.total_files, 3);
    assert!(!scan.truncated);

    // Folders must sort before files, empty/ignored folders pruned
    assert_eq!(scan.nodes.len(), 3);
    assert!(scan.nodes[0].is_dir);
    assert_eq!(scan.nodes[0].name, "docs");
    assert_eq!(scan.nodes[1].name, "notes.markdown");
    assert_eq!(scan.nodes[2].name, "README.md");

    let doc_children = scan.nodes[0].children.as_ref().unwrap();
    assert_eq!(doc_children.len(), 1);
    assert_eq!(doc_children[0].relative_path, "docs/guide.md");

    // Valid read inside workspace
    let read_ok = read_workspace_markdown_file(scan.root_path.clone(), doc_children[0].path.clone()).unwrap();
    assert_eq!(read_ok.name, "guide.md");
    assert_eq!(read_ok.content, "# Guide");

    // Path traversal outside workspace must fail
    let traversal = ws_root.join("..").join("outside").join("secret.md");
    let read_err = read_workspace_markdown_file(scan.root_path.clone(), traversal.to_string_lossy().to_string());
    assert!(read_err.is_err(), "Traversal outside workspace root must be rejected");

    // Non-markdown file must fail
    let non_md_err = read_workspace_markdown_file(
      scan.root_path.clone(),
      ws_root.join("image.png").to_string_lossy().to_string(),
    );
    assert!(non_md_err.is_err(), "Non-markdown file must be rejected");

    // Write markdown file back to disk
    let guide_path = doc_children[0].path.clone();
    let updated_res = write_markdown_file(
      guide_path.clone(),
      "# Updated Guide\nNew body".to_string(),
      None,
      None,
      None,
    )
    .unwrap();
    assert!(updated_res.ok);
    assert_eq!(updated_res.payload.unwrap().name, "guide.md");
    assert_eq!(fs::read_to_string(&guide_path).unwrap(), "# Updated Guide\nNew body");

    // Writing to non-markdown file must be rejected
    let write_non_md = write_markdown_file(
      ws_root.join("image.png").to_string_lossy().to_string(),
      "bad".to_string(),
      None,
      None,
      None,
    );
    assert!(write_non_md.is_err(), "Writing non-markdown file must be rejected");

    let _ = fs::remove_dir_all(&base);
  }

  #[test]
  fn test_read_single_markdown_file_contract() {
    let uniq = std::time::SystemTime::now()
      .duration_since(std::time::UNIX_EPOCH)
      .unwrap()
      .as_nanos();
    let base = std::env::temp_dir().join(format!("fox_single_read_{}", uniq));
    fs::create_dir_all(&base).unwrap();

    let md_path = base.join("note.md");
    let markdown_path = base.join("guide.markdown");
    let png_path = base.join("image.png");
    let binary_md = base.join("binary.md");
    let huge_md = base.join("huge.md");
    fs::write(&md_path, "# Hello\n世界").unwrap();
    fs::write(&markdown_path, "# Markdown ext").unwrap();
    fs::write(&png_path, "not markdown").unwrap();
    fs::write(&binary_md, [0xff, 0xfe, 0xfd, 0x00]).unwrap();
    {
      let f = fs::File::create(&huge_md).unwrap();
      f.set_len(MAX_MARKDOWN_FILE_BYTES + 1).unwrap();
    }

    // .md is readable and returns hash + mtime
    let read_md = read_markdown_file(md_path.to_string_lossy().to_string()).unwrap();
    assert_eq!(read_md.name, "note.md");
    assert_eq!(read_md.content, "# Hello\n世界");
    assert_eq!(read_md.content_hash, content_fingerprint("# Hello\n世界"));
    assert!(read_md.modified_ms > 0, "modified_ms must be returned");
    assert_eq!(read_md.path, fs::canonicalize(&md_path).unwrap().to_string_lossy());

    // .markdown is readable too
    let read_alt = read_markdown_file(markdown_path.to_string_lossy().to_string()).unwrap();
    assert_eq!(read_alt.content, "# Markdown ext");

    // Non-markdown, missing, empty, oversized and non-UTF8 inputs are rejected
    assert!(read_markdown_file(png_path.to_string_lossy().to_string()).is_err());
    assert!(read_markdown_file(base.join("missing.md").to_string_lossy().to_string()).is_err());
    assert!(read_markdown_file("   ".to_string()).is_err());
    assert!(
      read_markdown_file(base.to_string_lossy().to_string()).is_err(),
      "directory must be rejected"
    );
    assert!(
      read_markdown_file(binary_md.to_string_lossy().to_string()).is_err(),
      "non-UTF8 must be rejected"
    );
    let huge_err = read_markdown_file(huge_md.to_string_lossy().to_string());
    assert!(huge_err.is_err(), "files over 10 MB must be rejected");
    assert!(
      huge_err.unwrap_err().contains("10 MB"),
      "oversized error should mention the 10 MB limit"
    );

    let _ = fs::remove_dir_all(&base);
  }

  #[test]
  fn test_resolve_markdown_asset_containment() {
    let uniq = std::time::SystemTime::now()
      .duration_since(std::time::UNIX_EPOCH)
      .unwrap()
      .as_nanos();
    let base = std::env::temp_dir().join(format!("fox_asset_test_{}", uniq));
    let root = base.join("root");
    let images = root.join("images");
    let outside = base.join("outside");
    fs::create_dir_all(&images).unwrap();
    fs::create_dir_all(&outside).unwrap();

    let doc = root.join("doc.md");
    fs::write(&doc, "# Doc").unwrap();
    fs::write(images.join("ok.png"), [0x89, 0x50, 0x4e, 0x47]).unwrap();
    fs::write(images.join("note.txt"), "not an image").unwrap();
    fs::write(outside.join("secret.png"), [0x89, 0x50, 0x4e, 0x47]).unwrap();

    // Symlink inside the authorized folder pointing outside must be rejected.
    #[cfg(unix)]
    {
      let link = images.join("link.png");
      std::os::unix::fs::symlink(outside.join("secret.png"), &link).unwrap();
    }

    let doc_s = doc.to_string_lossy().to_string();
    let (resolved_root, resolved_target) = resolve_markdown_asset_path(&doc_s, "images/ok.png", None).unwrap();
    assert_eq!(resolved_root, fs::canonicalize(&root).unwrap());
    assert_eq!(resolved_target, fs::canonicalize(images.join("ok.png")).unwrap());

    // Redundant but in-root segments are fine
    assert!(resolve_markdown_asset_path(&doc_s, "images/../images/ok.png", None).is_ok());

    // Escapes, absolute paths, schemes, Windows paths and UNC paths are rejected
    for bad in [
      "../outside/secret.png",
      "../../etc/passwd",
      "/etc/passwd",
      "C:\\Users\\x\\secret.png",
      "\\\\server\\share\\secret.png",
      "file:///etc/passwd",
      "asset://localhost/etc/passwd",
      "https://example.com/a.png",
      "data:image/png;base64,AAAA",
      "",
      "   ",
      "images/missing.png",
      "images/note.txt",
      "images",
    ] {
      let res = resolve_markdown_asset_path(&doc_s, bad, None);
      assert!(res.is_err(), "expected rejection for {:?}", bad);
    }

    #[cfg(unix)]
    {
      let link_res = resolve_markdown_asset_path(&doc_s, "images/link.png", None);
      assert!(
        link_res.is_err(),
        "symlink escaping the authorized root must be rejected"
      );
    }

    // Workspace root widens the authorized boundary to the workspace folder:
    // the same `../assets/a.png` is rejected for a single file but allowed
    // when the workspace root is supplied.
    let ws = base.join("ws");
    let ws_docs = ws.join("docs");
    let ws_assets = ws.join("assets");
    fs::create_dir_all(&ws_docs).unwrap();
    fs::create_dir_all(&ws_assets).unwrap();
    let ws_doc = ws_docs.join("guide.md");
    fs::write(&ws_doc, "# Guide").unwrap();
    fs::write(ws_assets.join("a.png"), [0x89, 0x50, 0x4e, 0x47]).unwrap();

    let ws_doc_s = ws_doc.to_string_lossy().to_string();
    let ws_root_s = ws.to_string_lossy().to_string();
    assert!(
      resolve_markdown_asset_path(&ws_doc_s, "../assets/a.png", None).is_err(),
      "without a workspace root, parent-folder images are outside the doc folder"
    );
    let with_root = resolve_markdown_asset_path(&ws_doc_s, "../assets/a.png", Some(&ws_root_s));
    assert!(
      with_root.is_ok(),
      "workspace root authorizes sibling folders inside the workspace"
    );
    let (ws_resolved_root, _) = with_root.unwrap();
    assert_eq!(ws_resolved_root, fs::canonicalize(&ws).unwrap());
    assert!(
      resolve_markdown_asset_path(&ws_doc_s, "../../outside/secret.png", Some(&ws_root_s)).is_err(),
      "workspace root still rejects escapes above the workspace"
    );

    let _ = fs::remove_dir_all(&base);
  }

  #[test]
  fn test_write_detects_external_modification() {
    let uniq = std::time::SystemTime::now()
      .duration_since(std::time::UNIX_EPOCH)
      .unwrap()
      .as_nanos();
    let base = std::env::temp_dir().join(format!("fox_write_conflict_{}", uniq));
    fs::create_dir_all(&base).unwrap();
    let path = base.join("note.md");
    fs::write(&path, "# Original\nbody").unwrap();

    let read =
      read_workspace_markdown_file(base.to_string_lossy().to_string(), path.to_string_lossy().to_string()).unwrap();
    assert!(!read.content_hash.is_empty(), "read must return a content fingerprint");

    // Another program edits the file after Fox opened it
    std::thread::sleep(std::time::Duration::from_millis(20));
    fs::write(&path, "# External edit\nnewer body").unwrap();

    let res = write_markdown_file(
      path.to_string_lossy().to_string(),
      "# Fox edit".to_string(),
      Some(read.content_hash.clone()),
      Some(read.modified_ms),
      None,
    )
    .unwrap();
    assert!(!res.ok, "conflicting write must be refused");
    let conflict = res.conflict.expect("conflict details expected");
    assert_eq!(conflict.kind, "externalModification");
    assert_eq!(conflict.current_content, "# External edit\nnewer body");
    assert_eq!(conflict.expected_hash, read.content_hash);
    assert_eq!(conflict.actual_hash, content_fingerprint("# External edit\nnewer body"));
    // The external edit must still be intact
    assert_eq!(fs::read_to_string(&path).unwrap(), "# External edit\nnewer body");

    // Force-writing over the conflict succeeds and is atomic
    let forced = write_markdown_file(
      path.to_string_lossy().to_string(),
      "# Fox edit".to_string(),
      Some(read.content_hash.clone()),
      Some(read.modified_ms),
      Some(true),
    )
    .unwrap();
    assert!(forced.ok);
    assert_eq!(fs::read_to_string(&path).unwrap(), "# Fox edit");
    let payload = forced.payload.unwrap();
    assert_eq!(payload.content_hash, content_fingerprint("# Fox edit"));
    // No temp files left behind
    let leftovers: Vec<_> = fs::read_dir(&base)
      .unwrap()
      .filter_map(|e| e.ok())
      .filter(|e| e.file_name().to_string_lossy().contains("fox-tmp"))
      .collect();
    assert!(leftovers.is_empty(), "temp file must not remain after atomic write");

    // Matching hash allows a normal write
    let ok = write_markdown_file(
      path.to_string_lossy().to_string(),
      "# Fox edit 2".to_string(),
      Some(payload.content_hash.clone()),
      Some(payload.modified_ms),
      None,
    )
    .unwrap();
    assert!(ok.ok);
    assert_eq!(fs::read_to_string(&path).unwrap(), "# Fox edit 2");

    let _ = fs::remove_dir_all(&base);
  }

  #[test]
  fn test_atomic_write_replaces_content_and_cleans_temp() {
    let uniq = std::time::SystemTime::now()
      .duration_since(std::time::UNIX_EPOCH)
      .unwrap()
      .as_nanos();
    let base = std::env::temp_dir().join(format!("fox_atomic_write_{}", uniq));
    fs::create_dir_all(&base).unwrap();
    let dest = base.join("doc.md");
    fs::write(&dest, "old content").unwrap();

    atomic_write_file(&dest, b"new content").unwrap();
    assert_eq!(fs::read_to_string(&dest).unwrap(), "new content");

    // Only the destination should exist (no half-written temp leftovers)
    let entries: Vec<_> = fs::read_dir(&base)
      .unwrap()
      .filter_map(|e| e.ok())
      .map(|e| e.file_name().to_string_lossy().to_string())
      .collect();
    assert_eq!(entries, vec!["doc.md".to_string()]);

    let _ = fs::remove_dir_all(&base);
  }

  #[test]
  fn test_save_failure_keeps_original_and_leaves_no_temp() {
    let uniq = std::time::SystemTime::now()
      .duration_since(std::time::UNIX_EPOCH)
      .unwrap()
      .as_nanos();
    let base = std::env::temp_dir().join(format!("fox_save_failure_{}", uniq));
    fs::create_dir_all(&base).unwrap();
    let dest = base.join("doc.md");
    fs::write(&dest, "# Original\nkeep me").unwrap();

    // A destination that is a directory makes the final rename fail. The temp
    // file written next to it must be cleaned up and the original untouched.
    let blocker = base.join("blocked.md");
    fs::create_dir_all(&blocker).unwrap();
    let err = atomic_write_file(&blocker, b"should not persist");
    assert!(err.is_err(), "rename onto a directory must fail");

    let leftovers: Vec<_> = fs::read_dir(&base)
      .unwrap()
      .filter_map(|e| e.ok())
      .filter(|e| e.file_name().to_string_lossy().contains("fox-tmp"))
      .collect();
    assert!(leftovers.is_empty(), "temp file must be removed after a failed write");
    // The directory that blocked the rename is still empty (nothing written inside it)
    assert_eq!(
      fs::read_dir(&blocker).unwrap().count(),
      0,
      "blocker must remain untouched"
    );
    assert_eq!(fs::read_to_string(&dest).unwrap(), "# Original\nkeep me");

    // Writing to a path whose parent does not exist also fails without panic.
    let missing_parent = base.join("no_such_dir").join("doc.md");
    assert!(atomic_write_file(&missing_parent, b"x").is_err());

    // write_markdown_file on a missing file returns Err and creates nothing.
    let missing = base.join("ghost.md");
    let res = write_markdown_file(
      missing.to_string_lossy().to_string(),
      "# Ghost".to_string(),
      None,
      None,
      None,
    );
    assert!(res.is_err(), "writing to a missing file must fail");
    assert!(!missing.exists(), "failed write must not create the target");

    let _ = fs::remove_dir_all(&base);
  }

  #[test]
  fn test_interrupted_write_never_leaves_half_written_file() {
    // Simulate an interrupted write: the temp file exists (as if the process
    // crashed after File::create but before rename) and the destination still
    // holds the previous complete content. The destination must stay intact.
    let uniq = std::time::SystemTime::now()
      .duration_since(std::time::UNIX_EPOCH)
      .unwrap()
      .as_nanos();
    let base = std::env::temp_dir().join(format!("fox_interrupted_{}", uniq));
    fs::create_dir_all(&base).unwrap();
    let dest = base.join("doc.md");
    fs::write(&dest, "complete v1").unwrap();

    let tmp = base.join(".doc.md.fox-tmp-999-0");
    fs::write(&tmp, "partial v2 ...").unwrap();

    // While the interrupted temp file sits beside it, the real file is untouched.
    assert_eq!(fs::read_to_string(&dest).unwrap(), "complete v1");

    // A subsequent successful atomic write replaces the target and leaves the
    // destination consistent; the stale temp is unrelated to the new write.
    atomic_write_file(&dest, b"complete v2").unwrap();
    assert_eq!(fs::read_to_string(&dest).unwrap(), "complete v2");

    let _ = fs::remove_dir_all(&base);
  }
}

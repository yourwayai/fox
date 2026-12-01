use std::cmp::Ordering;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::Emitter;
use keyring::Entry;

const MAX_WORKSPACE_DEPTH: usize = 20;
const MAX_WORKSPACE_FILES: usize = 5000;
const MAX_MARKDOWN_FILE_BYTES: u64 = 10 * 1024 * 1024; // 10 MB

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
      matches!(lower.as_str(), "md" | "markdown" | "mdown" | "mkdn")
        || (allow_txt && lower == "txt")
    }
    None => false,
  }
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
  let canonical_root = fs::canonicalize(&root_path)
    .map_err(|e| format!("无法访问目录 \"{}\": {}", root_path, e))?;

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

#[tauri::command]
fn read_workspace_markdown_file(
  root_path: String,
  file_path: String,
) -> Result<WorkspaceFilePayload, String> {
  let canonical_root = fs::canonicalize(&root_path)
    .map_err(|e| format!("无法解析工作区根目录: {}", e))?;
  let canonical_file = fs::canonicalize(&file_path)
    .map_err(|e| format!("无法访问文件 \"{}\": {}", file_path, e))?;

  if !canonical_file.starts_with(&canonical_root) {
    return Err("拒绝访问：目标文件超出当前工作区目录范围".to_string());
  }

  if !canonical_file.is_file() {
    return Err("目标路径不是有效文件".to_string());
  }

  if !is_markdown_extension(&canonical_file, true) {
    return Err("仅支持读取 Markdown 文本文件".to_string());
  }

  let metadata = fs::metadata(&canonical_file)
    .map_err(|e| format!("无法获取文件信息: {}", e))?;
  if metadata.len() > MAX_MARKDOWN_FILE_BYTES {
    return Err("文件超过 10 MB 大小限制，无法载入".to_string());
  }

  let content = fs::read_to_string(&canonical_file)
    .map_err(|e| format!("读取文件内容失败: {}", e))?;

  let name = canonical_file
    .file_name()
    .and_then(|n| n.to_str())
    .unwrap_or("Untitled.md")
    .to_string();

  Ok(WorkspaceFilePayload {
    path: canonical_file.to_string_lossy().to_string(),
    name,
    content,
  })
}

#[tauri::command]
fn write_markdown_file(file_path: String, content: String) -> Result<WorkspaceFilePayload, String> {
  let canonical_file = fs::canonicalize(&file_path)
    .map_err(|e| format!("无法定位源文件 \"{}\": {}", file_path, e))?;

  if !canonical_file.is_file() {
    return Err("目标路径不是有效文件".to_string());
  }

  if !is_markdown_extension(&canonical_file, true) {
    return Err("安全限制：仅允许写回 Markdown 文本文件".to_string());
  }

  if content.len() as u64 > MAX_MARKDOWN_FILE_BYTES {
    return Err("内容超过 10 MB 大小限制，无法写入".to_string());
  }

  fs::write(&canonical_file, content.as_bytes())
    .map_err(|e| format!("写入源文件失败: {}", e))?;

  let name = canonical_file
    .file_name()
    .and_then(|n| n.to_str())
    .unwrap_or("Untitled.md")
    .to_string();

  Ok(WorkspaceFilePayload {
    path: canonical_file.to_string_lossy().to_string(),
    name,
    content,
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
    .plugin(tauri_plugin_fs::init())
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_http::init())
    .invoke_handler(tauri::generate_handler![
      save_credential,
      get_credential,
      delete_credential,
      is_keychain_available,
      scan_workspace_markdown,
      read_workspace_markdown_file,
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

  #[test]
  fn test_keychain_lifecycle() {
    let service = "ai.yourway.fox.test".to_string();
    let key = format!("unit_test_key_{}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis());
    let val = "sk-test-secret-value-xyz".to_string();

    // Clean up first
    let _ = delete_credential(service.clone(), key.clone());

    // Save
    let save_res = save_credential(service.clone(), key.clone(), val.clone());
    assert!(save_res.is_ok(), "save_credential failed: {:?}", save_res);

    // Get
    let get_res = get_credential(service.clone(), key.clone());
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
    let read_ok = read_workspace_markdown_file(
      scan.root_path.clone(),
      doc_children[0].path.clone(),
    )
    .unwrap();
    assert_eq!(read_ok.name, "guide.md");
    assert_eq!(read_ok.content, "# Guide");

    // Path traversal outside workspace must fail
    let traversal = ws_root.join("..").join("outside").join("secret.md");
    let read_err = read_workspace_markdown_file(
      scan.root_path.clone(),
      traversal.to_string_lossy().to_string(),
    );
    assert!(read_err.is_err(), "Traversal outside workspace root must be rejected");

    // Non-markdown file must fail
    let non_md_err = read_workspace_markdown_file(
      scan.root_path.clone(),
      ws_root.join("image.png").to_string_lossy().to_string(),
    );
    assert!(non_md_err.is_err(), "Non-markdown file must be rejected");

    // Write markdown file back to disk
    let guide_path = doc_children[0].path.clone();
    let updated_res = write_markdown_file(guide_path.clone(), "# Updated Guide\nNew body".to_string()).unwrap();
    assert_eq!(updated_res.name, "guide.md");
    assert_eq!(fs::read_to_string(&guide_path).unwrap(), "# Updated Guide\nNew body");

    // Writing to non-markdown file must be rejected
    let write_non_md = write_markdown_file(
      ws_root.join("image.png").to_string_lossy().to_string(),
      "bad".to_string(),
    );
    assert!(write_non_md.is_err(), "Writing non-markdown file must be rejected");

    let _ = fs::remove_dir_all(&base);
  }
}


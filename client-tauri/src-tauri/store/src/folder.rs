//! データのフォルダ (change tauri-data-folder の design の Decision 1・8、spec の「データのフォルダの置き方」から「保管庫を読めないとき」)。
//! 開く手順: `.nomie-lock` を排他で取る → 目印と写しを読む → 鍵を解いて確かめる → 目印と写しを直す → 開いた回数を比べて `reassign-pending` を書く

use std::collections::{BTreeMap, BTreeSet};
use std::fs::{File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

use crate::crypto::{self, Key};
use crate::db::{self, Dbs};
use crate::index::{INDEX_COPY, INDEX_FILE, Index, IndexError, is_uuid};

pub const LOCK_FILE: &str = ".nomie-lock";
pub const OPENED_FILE: &str = "opened";
pub const PENDING_FILE: &str = "reassign-pending";
pub const RESERVE_FILE: &str = "reserve";
pub const RESERVE_BYTES: u64 = 32 * 1024 * 1024;

/// ワークスペースのフォルダの DB の種類
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DbKind {
  Workspace,
  Local,
  Blobs,
}

impl DbKind {
  pub const ALL: [DbKind; 3] = [DbKind::Workspace, DbKind::Local, DbKind::Blobs];

  pub fn file_name(self) -> &'static str {
    match self {
      DbKind::Workspace => "workspace.db",
      DbKind::Local => "local.db",
      DbKind::Blobs => "blobs.db",
    }
  }

  pub fn parse(s: &str) -> Option<DbKind> {
    match s {
      "workspace" => Some(DbKind::Workspace),
      "local" => Some(DbKind::Local),
      "blobs" => Some(DbKind::Blobs),
      _ => None,
    }
  }
}

/// 開けなかった理由。画面はこの種類で文言を選ぶ
#[derive(Debug)]
pub enum OpenError {
  /// 目印も写しも無い (データのフォルダでない)
  NoIndex,
  /// 目印がほかの種類のファイル
  NotNomie,
  /// 知らない版
  UnknownVersion(u64),
  /// 目印と写しのどちらも読めないか、どちらも鍵と合わない
  Broken(String),
  /// ほかのプロセスが使っている
  InUse,
  /// 自分の端末の包みが無いか合わないので、合言葉が要る
  NeedPassphrase { name: Option<String> },
  /// 合言葉が違う
  WrongPassphrase,
  /// 新しく作る場所に、もう目印がある
  AlreadyDataFolder,
  Io(std::io::Error),
}

impl std::fmt::Display for OpenError {
  fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
    match self {
      OpenError::NoIndex => write!(f, "the folder is not a nomie data folder"),
      OpenError::NotNomie => write!(f, "the key file is not a nomie data folder file"),
      OpenError::UnknownVersion(v) => write!(f, "unknown data folder version {v}"),
      OpenError::Broken(m) => write!(f, "the key files are broken: {m}"),
      OpenError::InUse => write!(f, "the data folder is used by another process"),
      OpenError::NeedPassphrase { .. } => write!(f, "the passphrase is needed"),
      OpenError::WrongPassphrase => write!(f, "the passphrase is wrong"),
      OpenError::AlreadyDataFolder => write!(f, "the folder is already a data folder"),
      OpenError::Io(e) => write!(f, "{e}"),
    }
  }
}

impl std::error::Error for OpenError {}

impl From<std::io::Error> for OpenError {
  fn from(e: std::io::Error) -> Self {
    OpenError::Io(e)
  }
}

impl OpenError {
  /// 画面に渡す種類の名前
  pub fn code(&self) -> &'static str {
    match self {
      OpenError::NoIndex => "no-index",
      OpenError::NotNomie => "not-nomie",
      OpenError::UnknownVersion(_) => "unknown-version",
      OpenError::Broken(_) => "broken",
      OpenError::InUse => "in-use",
      OpenError::NeedPassphrase { .. } => "need-passphrase",
      OpenError::WrongPassphrase => "wrong-passphrase",
      OpenError::AlreadyDataFolder => "already-data-folder",
      OpenError::Io(_) => "io",
    }
  }
}

/// Argon2id の設定 (テストは小さくする)
#[derive(Debug, Clone, Copy)]
pub struct KdfCost {
  pub memory_kib: u32,
  pub iterations: u32,
}

impl Default for KdfCost {
  fn default() -> Self {
    KdfCost { memory_kib: crypto::ARGON2_MEMORY_KIB, iterations: crypto::ARGON2_ITERATIONS }
  }
}

/// アプリのデータの、開いた回数の表 (`opened-counts.json`)。キーは端末の秘密とフォルダの `id` の HMAC で、場所は持たない
pub struct OpenedTable {
  pub path: PathBuf,
}

impl OpenedTable {
  fn read(&self) -> BTreeMap<String, u64> {
    std::fs::read(&self.path)
      .ok()
      .and_then(|b| serde_json::from_slice(&b).ok())
      .unwrap_or_default()
  }

  fn write(&self, table: &BTreeMap<String, u64>) -> std::io::Result<()> {
    if let Some(dir) = self.path.parent() {
      std::fs::create_dir_all(dir)?;
    }
    write_replacing(&self.path, &serde_json::to_vec(table).expect("a map of numbers"))
  }
}

/// 開いたデータのフォルダ。落とすとロックを放す
pub struct DataFolder {
  root: PathBuf,
  index: Index,
  folder_key: Key,
  db_key: Key,
  _lock: File,
}

/// 別名に書いてから置き換える (書く途中で切れても前の中身が残る)
fn write_replacing(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
  let mut tmp = path.as_os_str().to_owned();
  tmp.push(".tmp");
  let tmp = PathBuf::from(tmp);
  {
    let mut f = File::create(&tmp)?;
    f.write_all(bytes)?;
    f.sync_all()?;
  }
  std::fs::rename(&tmp, path)?;
  #[cfg(unix)]
  if let Some(dir) = path.parent() {
    File::open(dir)?.sync_all()?;
  }
  Ok(())
}

/// 写しを書いて読み直してから、目印を書く (spec の「目印と写しの書き換えと直し」)
fn write_index_files(root: &Path, index: &Index) -> std::io::Result<()> {
  let bytes = index.to_bytes();
  let copy = root.join(INDEX_COPY);
  write_replacing(&copy, &bytes)?;
  if std::fs::read(&copy)? != bytes {
    return Err(std::io::Error::other("the key file copy did not read back"));
  }
  write_replacing(&root.join(INDEX_FILE), &bytes)
}

/// 目印のパスか、データのフォルダのパスから、データのフォルダを決める
pub fn root_of(path: &Path) -> PathBuf {
  if path.is_file() { path.parent().map(Path::to_owned).unwrap_or_default() } else { path.to_owned() }
}

fn lock(root: &Path) -> Result<File, OpenError> {
  let file = OpenOptions::new().create(true).truncate(false).write(true).open(root.join(LOCK_FILE))?;
  match file.try_lock() {
    Ok(()) => Ok(file),
    Err(std::fs::TryLockError::WouldBlock) => Err(OpenError::InUse),
    Err(std::fs::TryLockError::Error(e)) => Err(e.into()),
  }
}

fn read_index(path: &Path) -> Option<Result<Index, IndexError>> {
  match std::fs::read(path) {
    Ok(b) => Some(Index::parse(&b)),
    Err(_) => None,
  }
}

/// 開くときに渡すもの
pub struct OpenArgs<'a> {
  /// 端末の秘密。OS の保管庫を読めなければ None (合言葉で開き、包みは足さず、すべて振り直す)
  pub device_secret: Option<&'a [u8]>,
  pub passphrase: Option<&'a str>,
  /// 開いた回数の表。None なら比べない (テスト)
  pub opened_table: Option<&'a OpenedTable>,
}

/// 開いた結果
pub struct Opened {
  pub folder: DataFolder,
  /// 用意で actorId を振り直すワークスペースのフォルダの ID
  pub reassign: Vec<String>,
}

impl DataFolder {
  /// 新しいデータのフォルダを作る。フォルダは無ければ作る。目印が既にあれば断る
  pub fn create(
    dir: &Path,
    name: &str,
    passphrase: &str,
    device_secret: Option<&[u8]>,
    opened_table: Option<&OpenedTable>,
    cost: KdfCost,
  ) -> Result<Opened, OpenError> {
    std::fs::create_dir_all(dir)?;
    let lock = lock(dir)?;
    if dir.join(INDEX_FILE).exists() || dir.join(INDEX_COPY).exists() {
      return Err(OpenError::AlreadyDataFolder);
    }
    let folder_key = crypto::random_key().map_err(|e| OpenError::Broken(e.to_string()))?;
    let id = new_uuid().map_err(|e| OpenError::Broken(e.to_string()))?;
    let index = Index::create(id, name.to_owned(), folder_key.as_ref(), device_secret, passphrase, cost.memory_kib, cost.iterations)
      .map_err(|e| OpenError::Broken(e.to_string()))?;
    write_index_files(dir, &index)?;
    let folder = DataFolder { root: dir.to_owned(), db_key: crypto::db_key(folder_key.as_ref()), index, folder_key, _lock: lock };
    let reassign = folder.count_opened(device_secret, opened_table)?;
    Ok(Opened { folder, reassign })
  }

  /// 開く。`path` は目印かデータのフォルダ
  pub fn open(path: &Path, args: OpenArgs<'_>) -> Result<Opened, OpenError> {
    let root = root_of(path);
    let (index_path, copy_path) = (root.join(INDEX_FILE), root.join(INDEX_COPY));
    if !index_path.exists() && !copy_path.exists() {
      // ロックのファイルも作らない
      return Err(OpenError::NoIndex);
    }
    let lock = lock(&root)?;
    let main = read_index(&index_path);
    let copy = read_index(&copy_path);
    // 写しを先に見る (両方が合えば写しを正とする)
    let parsed: Vec<&Index> = [copy.as_ref(), main.as_ref()].into_iter().flatten().filter_map(|r| r.as_ref().ok()).collect();
    if parsed.is_empty() {
      let errs = [copy, main].into_iter().flatten().filter_map(Result::err).collect::<Vec<_>>();
      return Err(match errs.iter().find(|e| !matches!(e, IndexError::Malformed(_))) {
        Some(IndexError::UnknownVersion(v)) => OpenError::UnknownVersion(*v),
        Some(IndexError::NotNomie) => OpenError::NotNomie,
        _ => OpenError::Broken(errs.iter().map(ToString::to_string).collect::<Vec<_>>().join("; ")),
      });
    }
    // 鍵: 自分の端末の包み、無いか合わなければ合言葉
    let mut key: Option<Key> = None;
    if let Some(secret) = args.device_secret {
      key = parsed.iter().find_map(|i| i.unwrap_device(secret).filter(|k| i.verify(k.as_ref())));
    }
    if key.is_none() {
      let Some(pass) = args.passphrase else {
        return Err(OpenError::NeedPassphrase { name: parsed.first().map(|i| i.name.clone()) });
      };
      key = parsed.iter().find_map(|i| i.unwrap_recovery(pass).ok().filter(|k| i.verify(k.as_ref())));
      if key.is_none() {
        // 合言葉の包みは解けたが、ファイルが壊れている (fileCheck が合わない) ときも、合言葉の誤りと区別しない
        return Err(OpenError::WrongPassphrase);
      }
    }
    let folder_key = key.expect("set above");
    let mut winner = parsed.iter().find(|i| i.verify(folder_key.as_ref())).map(|i| (*i).clone()).expect("a verified index");
    // 自分の端末の包みを足すか書き直す (保管庫を読めないときは足さない)
    if let Some(secret) = args.device_secret {
      let ok = winner.unwrap_device(secret).is_some_and(|k| k.as_ref() == folder_key.as_ref());
      if !ok {
        winner.put_device(secret, folder_key.as_ref()).map_err(|e| OpenError::Broken(e.to_string()))?;
        winner.seal(folder_key.as_ref());
      }
    }
    let bytes = winner.to_bytes();
    let same = |p: &Path| std::fs::read(p).is_ok_and(|b| b == bytes);
    if !same(&copy_path) || !same(&index_path) {
      write_index_files(&root, &winner)?;
    }
    let folder = DataFolder { root, db_key: crypto::db_key(folder_key.as_ref()), index: winner, folder_key, _lock: lock };
    let reassign = folder.count_opened(args.device_secret, args.opened_table)?;
    Ok(Opened { folder, reassign })
  }

  pub fn root(&self) -> &Path {
    &self.root
  }

  pub fn id(&self) -> &str {
    &self.index.id
  }

  pub fn name(&self) -> &str {
    &self.index.name
  }

  pub fn db_key(&self) -> &[u8] {
    self.db_key.as_ref()
  }

  /// 合言葉を変える
  pub fn change_passphrase(&mut self, passphrase: &str, cost: KdfCost) -> Result<(), OpenError> {
    let mut next = self.index.clone();
    next
      .set_recovery(passphrase, self.folder_key.as_ref(), cost.memory_kib, cost.iterations)
      .map_err(|e| OpenError::Broken(e.to_string()))?;
    next.seal(self.folder_key.as_ref());
    write_index_files(&self.root, &next)?;
    self.index = next;
    Ok(())
  }

  /// 表示の名前を変える
  pub fn rename(&mut self, name: &str) -> Result<(), OpenError> {
    let mut next = self.index.clone();
    next.name = name.to_owned();
    next.seal(self.folder_key.as_ref());
    write_index_files(&self.root, &next)?;
    self.index = next;
    Ok(())
  }

  /// ワークスペースのフォルダの ID の一覧 (直下の UUID の形の名前のディレクトリだけ)
  pub fn list_folders(&self) -> std::io::Result<Vec<String>> {
    let mut out = Vec::new();
    for entry in std::fs::read_dir(&self.root)? {
      let entry = entry?;
      let name = entry.file_name();
      if let Some(n) = name.to_str()
        && is_uuid(n)
        && entry.file_type()?.is_dir()
      {
        out.push(n.to_owned());
      }
    }
    out.sort();
    Ok(out)
  }

  fn folder_dir(&self, folder: &str) -> std::io::Result<PathBuf> {
    if !is_uuid(folder) {
      return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, "the folder id is not a UUID"));
    }
    Ok(self.root.join(folder))
  }

  /// DB の本体のファイルの場所。作るときはワークスペースのフォルダを作る
  pub fn db_path(&self, folder: &str, kind: DbKind, create_dir: bool) -> std::io::Result<PathBuf> {
    let dir = self.folder_dir(folder)?;
    if create_dir {
      std::fs::create_dir_all(&dir)?;
    }
    Ok(dir.join(kind.file_name()))
  }

  /// DB の 1 つも無いワークスペースのフォルダを消す (残りの組のファイルと回数のファイルも消す)
  pub fn delete_folder_if_empty(&self, dbs: &Dbs, folder: &str) -> std::io::Result<()> {
    let dir = self.folder_dir(folder)?;
    let paths: Vec<PathBuf> = DbKind::ALL.iter().map(|k| dir.join(k.file_name())).collect();
    dbs.with_free(&paths, || {
      if !dir.exists() || paths.iter().any(|p| p.exists()) {
        return Ok(());
      }
      for p in &paths {
        db::remove_db_files(p)?;
      }
      match std::fs::remove_file(dir.join(OPENED_FILE)) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e),
        _ => {}
      }
      std::fs::remove_dir(&dir)
    })
  }

  /// 空きの見込み (バイト)
  pub fn free_bytes(&self) -> Option<u64> {
    fs4::available_space(&self.root).ok()
  }

  /// 予備の場所を取る。途中で足りなくなったら書いた分を消す
  pub fn reserve(&self) -> std::io::Result<()> {
    let path = self.root.join(RESERVE_FILE);
    let result = (|| {
      let mut f = OpenOptions::new().create(true).append(true).open(&path)?;
      let block = vec![0u8; 1024 * 1024];
      let mut at = f.metadata()?.len();
      while at < RESERVE_BYTES {
        let n = (RESERVE_BYTES - at).min(block.len() as u64) as usize;
        f.write_all(&block[..n])?;
        at += n as u64;
      }
      f.sync_all()
    })();
    if result.is_err() {
      let _ = std::fs::remove_file(&path);
    }
    result
  }

  pub fn release_reserve(&self) -> std::io::Result<()> {
    match std::fs::remove_file(self.root.join(RESERVE_FILE)) {
      Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
      _ => Ok(()),
    }
  }

  /// 振り直しの残り
  pub fn pending(&self) -> BTreeSet<String> {
    std::fs::read_to_string(self.root.join(PENDING_FILE))
      .map(|s| s.lines().filter(|l| is_uuid(l)).map(str::to_owned).collect())
      .unwrap_or_default()
  }

  fn write_pending(&self, set: &BTreeSet<String>) -> std::io::Result<()> {
    let path = self.root.join(PENDING_FILE);
    if set.is_empty() {
      return match std::fs::remove_file(&path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
      };
    }
    let text: String = set.iter().map(|s| format!("{s}\n")).collect();
    write_replacing(&path, text.as_bytes())
  }

  /// 振り直し終えたフォルダを残りから除く
  pub fn reassign_done(&self, folder: &str) -> std::io::Result<()> {
    let mut set = self.pending();
    if set.remove(folder) {
      self.write_pending(&set)?;
    }
    Ok(())
  }

  /// 開いた回数を比べて書き、振り直すフォルダの ID を返す (spec の「戻した写しを見つける」)。
  /// `reassign-pending` を先に書いてから回数を進める (途中で切れても振り直しが残る)
  fn count_opened(&self, device_secret: Option<&[u8]>, table: Option<&OpenedTable>) -> Result<Vec<String>, OpenError> {
    let opened = read_opened(&self.root.join(OPENED_FILE));
    let folders = self.list_folders()?;
    let row_key = device_secret.map(|s| crypto::opened_count_key(s, &self.index.id));
    let mut table_map = table.map(OpenedTable::read).unwrap_or_default();
    let row = row_key.as_ref().and_then(|k| table_map.get(k).copied());
    let reassign_all = match (table, device_secret, row) {
      // 表を使わない (テスト)
      (None, Some(_), _) => false,
      // 保管庫を読めない: 写しかどうかを確かめられないので、すべて振り直す
      (_, None, _) => true,
      (Some(_), Some(_), Some(r)) => opened.count < r,
      (Some(_), Some(_), None) => opened.count > 0,
    };
    let mut pending = self.pending();
    for f in &folders {
      let ws = read_count(&self.root.join(f).join(OPENED_FILE));
      let recorded = opened.folders.get(f).copied();
      if reassign_all || recorded.is_some_and(|r| ws < r) {
        pending.insert(f.clone());
      }
    }
    self.write_pending(&pending)?;
    // 回数を進める
    let count = opened.count.max(row.unwrap_or(0)) + 1;
    let mut next = OpenedFile { count, folders: BTreeMap::new() };
    for f in &folders {
      let ws_path = self.root.join(f).join(OPENED_FILE);
      let n = read_count(&ws_path).max(opened.folders.get(f).copied().unwrap_or(0)) + 1;
      write_replacing(&ws_path, n.to_string().as_bytes())?;
      next.folders.insert(f.clone(), n);
    }
    write_replacing(&self.root.join(OPENED_FILE), &serde_json::to_vec(&next.to_json()).expect("json"))?;
    if let (Some(t), Some(k)) = (table, row_key) {
      table_map.insert(k, count);
      t.write(&table_map)?;
    }
    Ok(pending.into_iter().collect())
  }
}

struct OpenedFile {
  count: u64,
  folders: BTreeMap<String, u64>,
}

impl OpenedFile {
  fn to_json(&self) -> serde_json::Value {
    serde_json::json!({ "count": self.count, "folders": self.folders })
  }
}

fn read_opened(path: &Path) -> OpenedFile {
  let v: serde_json::Value = std::fs::read(path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
  OpenedFile {
    count: v["count"].as_u64().unwrap_or(0),
    folders: v["folders"]
      .as_object()
      .map(|o| o.iter().filter_map(|(k, v)| v.as_u64().map(|n| (k.clone(), n))).collect())
      .unwrap_or_default(),
  }
}

fn read_count(path: &Path) -> u64 {
  std::fs::read_to_string(path).ok().and_then(|s| s.trim().parse().ok()).unwrap_or(0)
}

/// 乱数の UUID (版 4、小文字)
pub fn new_uuid() -> Result<String, crypto::CryptoError> {
  let mut b = crypto::random_bytes::<16>()?;
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  let h = crypto::hex(&b);
  Ok(format!("{}-{}-{}-{}-{}", &h[0..8], &h[8..12], &h[12..16], &h[16..20], &h[20..32]))
}

#[cfg(test)]
mod tests;

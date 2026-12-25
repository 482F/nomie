use super::*;
use crate::db::OpenMode;
use serde_json::json;

const SECRET: [u8; 32] = [3; 32];
const OTHER: [u8; 32] = [4; 32];
const PASS: &str = "passphrase-123";
const CHEAP: KdfCost = KdfCost { memory_kib: 64, iterations: 1 };

struct Env {
  dir: tempfile::TempDir,
  table: OpenedTable,
}

fn env() -> Env {
  let dir = tempfile::tempdir().unwrap();
  let table = OpenedTable { path: dir.path().join("app").join("opened-counts.json") };
  Env { dir, table }
}

impl Env {
  fn root(&self) -> PathBuf {
    self.dir.path().join("data")
  }

  fn create(&self) -> Opened {
    DataFolder::create(&self.root(), "家", PASS, Some(&SECRET), Some(&self.table), CHEAP).unwrap()
  }

  fn open(&self, secret: Option<&[u8]>, pass: Option<&str>) -> Result<Opened, OpenError> {
    DataFolder::open(&self.root(), OpenArgs { device_secret: secret, passphrase: pass, opened_table: Some(&self.table) })
  }
}

fn add_workspace(folder: &DataFolder, dbs: &Dbs) -> String {
  let id = new_uuid().unwrap();
  let path = folder.db_path(&id, DbKind::Workspace, true).unwrap();
  let c = dbs.open(&path, folder.db_key(), OpenMode::Create, 1).unwrap().unwrap();
  dbs.run(c, 1, "CREATE TABLE t (v)", &[], false).unwrap();
  dbs.run(c, 1, "INSERT INTO t VALUES ('x')", &[], false).unwrap();
  dbs.close(c, 1).unwrap();
  id
}

#[test]
fn no_index_creates_nothing() {
  let e = env();
  std::fs::create_dir_all(e.root()).unwrap();
  assert!(matches!(e.open(Some(&SECRET), None), Err(OpenError::NoIndex)));
  assert!(!e.root().join(LOCK_FILE).exists());
}

#[test]
fn create_open_and_lock() {
  let e = env();
  let opened = e.create();
  assert!(matches!(DataFolder::create(&e.root(), "x", PASS, None, None, CHEAP), Err(OpenError::InUse)));
  assert!(matches!(e.open(Some(&SECRET), None), Err(OpenError::InUse)), "同じフォルダは 2 つ開かない");
  drop(opened);
  assert!(matches!(DataFolder::create(&e.root(), "x", PASS, None, None, CHEAP), Err(OpenError::AlreadyDataFolder)));
  let o = e.open(Some(&SECRET), None).unwrap();
  assert_eq!(o.folder.name(), "家");
  // 目印のパスからも開ける
  drop(o);
  DataFolder::open(&e.root().join(INDEX_FILE), OpenArgs { device_secret: Some(&SECRET), passphrase: None, opened_table: None }).unwrap();
}

#[test]
fn another_device_uses_passphrase_then_gets_a_wrap() {
  let e = env();
  let dbs = Dbs::new();
  let o = e.create();
  let ws = add_workspace(&o.folder, &dbs);
  drop(o);
  assert!(matches!(e.open(Some(&OTHER), None), Err(OpenError::NeedPassphrase { .. })));
  assert!(matches!(e.open(Some(&OTHER), Some("wrong")), Err(OpenError::WrongPassphrase)));
  let before = std::fs::read(e.root().join(INDEX_FILE)).unwrap();
  let o = e.open(Some(&OTHER), Some(PASS)).unwrap();
  assert_ne!(std::fs::read(e.root().join(INDEX_FILE)).unwrap(), before, "端末の包みが足される");
  let path = o.folder.db_path(&ws, DbKind::Workspace, false).unwrap();
  let c = dbs.open(&path, o.folder.db_key(), OpenMode::Open, 1).unwrap().unwrap();
  assert_eq!(dbs.all(c, 1, "SELECT v FROM t", &[], false).unwrap(), vec![json!({"v": "x"})]);
  dbs.close(c, 1).unwrap();
  drop(o);
  e.open(Some(&OTHER), None).expect("次は合言葉を聞かない");
  let head = std::fs::read(&path).unwrap();
  assert_ne!(&head[..15], b"SQLite format 3");
}

#[test]
fn broken_device_wrap_on_an_empty_folder_asks_the_passphrase() {
  let e = env();
  drop(e.create());
  let mut idx = Index::parse(&std::fs::read(e.root().join(INDEX_FILE)).unwrap()).unwrap();
  // 自分の端末の包みが別の鍵を包んでいる (ファイルは壊れていない: 本当の鍵で封をし直す)
  let real = idx.unwrap_recovery(PASS).unwrap();
  let wrong = crypto::random_key().unwrap();
  idx.put_device(&SECRET, wrong.as_ref()).unwrap();
  idx.seal(real.as_ref());
  std::fs::write(e.root().join(INDEX_FILE), idx.to_bytes()).unwrap();
  std::fs::write(e.root().join(INDEX_COPY), idx.to_bytes()).unwrap();
  assert!(matches!(e.open(Some(&SECRET), None), Err(OpenError::NeedPassphrase { .. })));
  drop(e.open(Some(&SECRET), Some(PASS)).unwrap());
  let idx = Index::parse(&std::fs::read(e.root().join(INDEX_FILE)).unwrap()).unwrap();
  let k = idx.unwrap_device(&SECRET).unwrap();
  assert!(idx.verify(k.as_ref()));
}

#[test]
fn repair_from_copy_or_index() {
  let e = env();
  drop(e.create());
  let good = std::fs::read(e.root().join(INDEX_FILE)).unwrap();
  // 目印を消す: 写しから作り直す
  std::fs::remove_file(e.root().join(INDEX_FILE)).unwrap();
  drop(e.open(Some(&SECRET), None).unwrap());
  assert_eq!(std::fs::read(e.root().join(INDEX_FILE)).unwrap(), good);
  // 写しの recovery だけが壊れる: 目印を正として写しを直す
  let text = String::from_utf8(good.clone()).unwrap();
  let idx = Index::parse(&good).unwrap();
  let salt = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &idx.recovery.salt);
  std::fs::write(e.root().join(INDEX_COPY), text.replace(&salt, "AAAAAAAAAAAAAAAAAAAAAA==")).unwrap();
  drop(e.open(Some(&SECRET), None).unwrap());
  assert_eq!(std::fs::read(e.root().join(INDEX_COPY)).unwrap(), good);
  // 写しも目印も壊れている
  std::fs::write(e.root().join(INDEX_COPY), b"{").unwrap();
  std::fs::write(e.root().join(INDEX_FILE), b"x").unwrap();
  assert!(matches!(e.open(Some(&SECRET), None), Err(OpenError::Broken(_))));
}

#[test]
fn interrupted_passphrase_change_takes_the_copy() {
  let e = env();
  let mut o = e.create();
  let old_index = std::fs::read(e.root().join(INDEX_FILE)).unwrap();
  o.folder.change_passphrase("new-passphrase", CHEAP).unwrap();
  drop(o);
  // 目印だけ前の合言葉に戻す (写しを書いた後に切れた)
  std::fs::write(e.root().join(INDEX_FILE), &old_index).unwrap();
  let o = e.open(None, Some("new-passphrase")).unwrap();
  drop(o);
  assert_eq!(std::fs::read(e.root().join(INDEX_FILE)).unwrap(), std::fs::read(e.root().join(INDEX_COPY)).unwrap());
  assert!(matches!(e.open(None, Some(PASS)), Err(OpenError::WrongPassphrase)));
}

#[test]
fn unknown_version_is_refused() {
  let e = env();
  drop(e.create());
  for f in [INDEX_FILE, INDEX_COPY] {
    let t = std::fs::read_to_string(e.root().join(f)).unwrap();
    std::fs::write(e.root().join(f), t.replace("\"version\":1", "\"version\":2")).unwrap();
  }
  assert!(matches!(e.open(Some(&SECRET), None), Err(OpenError::UnknownVersion(2))));
}

/// 開いて、振り直すフォルダを返す (振り直し終えたことにする)
fn open_and_finish(e: &Env, secret: Option<&[u8]>) -> Vec<String> {
  let o = e.open(secret, Some(PASS)).unwrap();
  for f in &o.reassign {
    o.folder.reassign_done(f).unwrap();
  }
  o.reassign
}

#[test]
fn restored_backup_is_reassigned() {
  let e = env();
  let dbs = Dbs::new();
  let o = e.create();
  let ws = add_workspace(&o.folder, &dbs);
  drop(o);
  assert!(open_and_finish(&e, Some(&SECRET)).is_empty());
  // 写しを取る
  let backup = e.dir.path().join("backup");
  copy_dir(&e.root(), &backup);
  assert!(open_and_finish(&e, Some(&SECRET)).is_empty());
  // 写しで戻す
  std::fs::remove_dir_all(e.root()).unwrap();
  copy_dir(&backup, &e.root());
  assert_eq!(open_and_finish(&e, Some(&SECRET)), vec![ws.clone()]);
  assert!(open_and_finish(&e, Some(&SECRET)).is_empty(), "振り直し終えれば次は無い");
}

#[test]
fn copy_opened_on_the_same_pc_is_reassigned() {
  let e = env();
  let dbs = Dbs::new();
  let o = e.create();
  let ws = add_workspace(&o.folder, &dbs);
  drop(o);
  let copy = e.dir.path().join("copy");
  copy_dir(&e.root(), &copy);
  assert!(open_and_finish(&e, Some(&SECRET)).is_empty());
  let o = DataFolder::open(&copy, OpenArgs { device_secret: Some(&SECRET), passphrase: None, opened_table: Some(&e.table) }).unwrap();
  assert_eq!(o.reassign, vec![ws]);
}

#[test]
fn only_one_workspace_folder_restored() {
  let e = env();
  let dbs = Dbs::new();
  let o = e.create();
  let a = add_workspace(&o.folder, &dbs);
  let b = add_workspace(&o.folder, &dbs);
  drop(o);
  assert!(open_and_finish(&e, Some(&SECRET)).is_empty());
  let old_a = e.dir.path().join("old-a");
  copy_dir(&e.root().join(&a), &old_a);
  assert!(open_and_finish(&e, Some(&SECRET)).is_empty());
  std::fs::remove_dir_all(e.root().join(&a)).unwrap();
  copy_dir(&old_a, &e.root().join(&a));
  assert_eq!(open_and_finish(&e, Some(&SECRET)), vec![a]);
  let _ = b;
}

#[test]
fn keystore_unreadable_or_missing_row_reassigns_all() {
  let e = env();
  let dbs = Dbs::new();
  let o = e.create();
  let ws = add_workspace(&o.folder, &dbs);
  drop(o);
  assert!(open_and_finish(&e, Some(&SECRET)).is_empty());
  let before = std::fs::read(e.root().join(INDEX_FILE)).unwrap();
  assert_eq!(open_and_finish(&e, None), vec![ws.clone()], "保管庫を読めない");
  assert_eq!(std::fs::read(e.root().join(INDEX_FILE)).unwrap(), before, "端末の包みを足さない");
  std::fs::remove_file(&e.table.path).unwrap();
  assert_eq!(open_and_finish(&e, Some(&SECRET)), vec![ws], "表に行が無い");
}

#[test]
fn pending_survives_until_done() {
  let e = env();
  let dbs = Dbs::new();
  let o = e.create();
  let ws = add_workspace(&o.folder, &dbs);
  drop(o);
  drop(e.open(None, Some(PASS)).unwrap());
  // 振り直しの途中で落ちた: 次も残っている
  let o = e.open(Some(&SECRET), None).unwrap();
  assert_eq!(o.reassign, vec![ws.clone()]);
  o.folder.reassign_done(&ws).unwrap();
  assert!(!e.root().join(PENDING_FILE).exists());
}

#[test]
fn folders_and_reserve() {
  let e = env();
  let dbs = Dbs::new();
  let o = e.create();
  let f = &o.folder;
  std::fs::create_dir(e.root().join("not-a-uuid")).unwrap();
  let ws = add_workspace(f, &dbs);
  assert_eq!(f.list_folders().unwrap(), vec![ws.clone()]);
  assert!(f.db_path("../x", DbKind::Local, false).is_err());
  // DB が残っていれば消さない
  f.delete_folder_if_empty(&dbs, &ws).unwrap();
  assert!(e.root().join(&ws).exists());
  dbs.delete(&f.db_path(&ws, DbKind::Workspace, false).unwrap()).unwrap();
  std::fs::write(e.root().join(&ws).join("local.db-journal"), b"x").unwrap();
  f.delete_folder_if_empty(&dbs, &ws).unwrap();
  assert!(!e.root().join(&ws).exists());
  f.reserve().unwrap();
  assert_eq!(std::fs::metadata(e.root().join(RESERVE_FILE)).unwrap().len(), RESERVE_BYTES);
  f.release_reserve().unwrap();
  f.release_reserve().unwrap();
  assert!(f.free_bytes().unwrap() > 0);
}

#[test]
fn opened_table_holds_no_location() {
  let e = env();
  drop(e.create());
  let text = std::fs::read_to_string(&e.table.path).unwrap();
  let root = e.root();
  assert!(!text.contains(root.to_str().unwrap()));
  assert!(!text.contains("data"));
  let id = Index::parse(&std::fs::read(e.root().join(INDEX_FILE)).unwrap()).unwrap().id;
  assert!(!text.contains(&id), "フォルダの id も持たない");
}

fn copy_dir(from: &Path, to: &Path) {
  std::fs::create_dir_all(to).unwrap();
  for entry in std::fs::read_dir(from).unwrap() {
    let entry = entry.unwrap();
    let target = to.join(entry.file_name());
    if entry.file_type().unwrap().is_dir() {
      copy_dir(&entry.path(), &target);
    } else {
      std::fs::copy(entry.path(), target).unwrap();
    }
  }
}

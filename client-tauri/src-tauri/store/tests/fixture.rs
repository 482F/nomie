//! 固定のファイル (change tauri-data-folder の design の Decision 8 の「守る仕組み」)。
//! 決まった端末の秘密と合言葉で作った目印と暗号化した DB を置き、毎回開けることを確かめる。
//! 導出・設定・包み方・目印の形式のどれかが変わると落ちる [戻せない]。
//! 作り直すのは形式を変えると決めたときだけ: `NOMIE_WRITE_FIXTURE=1 cargo test -p nomie-store --test fixture`

use std::path::{Path, PathBuf};

use nomie_store::db::{Dbs, OpenMode};
use nomie_store::folder::{DataFolder, DbKind, KdfCost, OpenArgs};
use nomie_store::index::{INDEX_COPY, INDEX_FILE, Index};
use serde_json::json;

const SECRET_A: [u8; 32] = [0x11; 32];
const SECRET_B: [u8; 32] = [0x22; 32];
const PASS: &str = "fixture passphrase ☃";
const WS: &str = "6f1c3c2e-9a51-4d1e-8b0e-2f6c1d4a7b90";

fn fixture_dir() -> PathBuf {
  Path::new(env!("CARGO_MANIFEST_DIR")).join("tests").join("fixture")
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

fn write_fixture() {
  let dir = fixture_dir();
  let _ = std::fs::remove_dir_all(&dir);
  let tmp = tempfile::tempdir().unwrap();
  let root = tmp.path().join("data");
  let opened = DataFolder::create(&root, "固定の \"フォルダ\"", PASS, Some(&SECRET_A), None, KdfCost::default()).unwrap();
  let dbs = Dbs::new();
  let path = opened.folder.db_path(WS, DbKind::Workspace, true).unwrap();
  let c = dbs.open(&path, opened.folder.db_key(), OpenMode::Create, 1).unwrap().unwrap();
  dbs.run(c, 1, "CREATE TABLE t (v TEXT)", &[], false).unwrap();
  dbs.run(c, 1, "INSERT INTO t VALUES ('固定の行')", &[], false).unwrap();
  dbs.close(c, 1).unwrap();
  drop(opened);
  // 端末 B の包みも足して、devices を 2 つにする
  drop(DataFolder::open(&root, OpenArgs { device_secret: Some(&SECRET_B), passphrase: Some(PASS), opened_table: None }).unwrap());
  std::fs::create_dir_all(&dir).unwrap();
  for f in [INDEX_FILE, INDEX_COPY] {
    std::fs::copy(root.join(f), dir.join(f)).unwrap();
  }
  std::fs::create_dir_all(dir.join(WS)).unwrap();
  std::fs::copy(&path, dir.join(WS).join("workspace.db")).unwrap();
}

fn read_row(root: &Path, args: OpenArgs<'_>) -> String {
  let opened = DataFolder::open(root, args).unwrap();
  let dbs = Dbs::new();
  let path = opened.folder.db_path(WS, DbKind::Workspace, false).unwrap();
  let c = dbs.open(&path, opened.folder.db_key(), OpenMode::Open, 1).unwrap().unwrap();
  let rows = dbs.all(c, 1, "SELECT v FROM t", &[], false).unwrap();
  dbs.close(c, 1).unwrap();
  rows[0]["v"].as_str().unwrap().to_owned()
}

#[test]
fn fixture_opens() {
  if std::env::var("NOMIE_WRITE_FIXTURE").is_ok() {
    write_fixture();
  }
  let index = Index::parse(&std::fs::read(fixture_dir().join(INDEX_FILE)).unwrap()).unwrap();
  assert_eq!(index.devices.len(), 2);
  assert_eq!(index.name, "固定の \"フォルダ\"");
  assert_eq!(std::fs::read(fixture_dir().join(INDEX_FILE)).unwrap(), index.to_bytes(), "正規の形で書いてある");

  // 端末の秘密で開く
  let tmp = tempfile::tempdir().unwrap();
  let root = tmp.path().join("a");
  copy_dir(&fixture_dir(), &root);
  assert_eq!(read_row(&root, OpenArgs { device_secret: Some(&SECRET_A), passphrase: None, opened_table: None }), "固定の行");

  // 端末の包みを外した写しを合言葉で開く
  let root = tmp.path().join("b");
  copy_dir(&fixture_dir(), &root);
  let mut stripped = index.clone();
  stripped.devices.clear();
  let key = index.unwrap_recovery(PASS).unwrap();
  stripped.seal(key.as_ref());
  std::fs::write(root.join(INDEX_FILE), stripped.to_bytes()).unwrap();
  std::fs::write(root.join(INDEX_COPY), stripped.to_bytes()).unwrap();
  assert_eq!(read_row(&root, OpenArgs { device_secret: None, passphrase: Some(PASS), opened_table: None }), "固定の行");
  let _ = json!(null);
}

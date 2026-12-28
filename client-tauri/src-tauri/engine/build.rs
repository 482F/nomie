//! 本体の JS の bundle (client-web の `build:engine` の出力) を OUT_DIR に写して埋め込む (design の Decision 3)。
//! 場所は環境変数 `NOMIE_ENGINE_BUNDLE`、無ければ client-web の `dist-engine/engine.js`。
//! 無ければ警告を出して空の bundle を埋める (JS の build 無しでも cargo test を回せるように。本体を始めると失敗する)
use std::path::PathBuf;

fn main() {
  println!("cargo:rerun-if-env-changed=NOMIE_ENGINE_BUNDLE");
  let manifest = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
  let bundle = std::env::var("NOMIE_ENGINE_BUNDLE").map(PathBuf::from).unwrap_or_else(|_| manifest.join("../../../client-web/dist-engine/engine.js"));
  println!("cargo:rerun-if-changed={}", bundle.display());
  let out = PathBuf::from(std::env::var("OUT_DIR").unwrap()).join("engine.js");
  match std::fs::read(&bundle) {
    Ok(bytes) => std::fs::write(&out, bytes).unwrap(),
    Err(_) => {
      println!("cargo:warning=the engine bundle is missing ({}); run `pnpm --filter @nomie/client-web run build:engine`", bundle.display());
      std::fs::write(&out, "throw new Error('the engine bundle was not built')").unwrap();
    }
  }
}

//! 保管庫の口を OS の本物の保管庫で確かめる (change os-secret-store の tasks 2.4・4.3)。
//! 本物の項目に触れないように `NOMIE_SECRET_SUFFIX` を必ず付ける。秘密そのものは出さず、SHA-256 の先頭だけを出す。
//!
//! `NOMIE_SECRET_SUFFIX=.check cargo run --example secret_check -- get registration-passwords-v1`
//! `NOMIE_SECRET_SUFFIX=.check cargo run --example secret_check -- reset registration-passwords-v1`

use nomie_lib::secret_store;
use sha2::{Digest, Sha256};

fn main() {
  let args: Vec<String> = std::env::args().skip(1).collect();
  let [command, name] = args.as_slice() else {
    eprintln!("usage: secret_check <get|reset> <name>");
    std::process::exit(2);
  };
  if std::env::var(secret_store::SUFFIX_ENV).unwrap_or_default().is_empty() {
    eprintln!("{} を付けてください (本物の項目に触れないため)", secret_store::SUFFIX_ENV);
    std::process::exit(2);
  }
  secret_store::init("net.f482.nomie");
  let result = match command.as_str() {
    "get" => secret_store::get_or_create(name),
    "reset" => secret_store::reset(name),
    _ => {
      eprintln!("usage: secret_check <get|reset> <name>");
      std::process::exit(2);
    }
  };
  match result {
    Ok(secret) => {
      let digest = Sha256::digest(secret);
      let head: String = digest.iter().take(8).map(|b| format!("{b:02x}")).collect();
      println!("ok len={} sha256={head}", secret.len());
    }
    Err(error) => {
      println!("error {error:?}");
      std::process::exit(1);
    }
  }
}

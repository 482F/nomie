{
  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-25.11-small";
    openspec.url = "github:Fission-AI/OpenSpec";
    # Android のビルドと確認 (devShells.android) だけが使う。readme の「build native apps」の版 (NDK 30.0.16248370・build-tools 36.1.0) は
    # 25.11 の androidenv に無いので、unstable から取る
    nixpkgs-android.url = "github:NixOS/nixpkgs/nixos-unstable";
    rust-overlay = {
      url = "github:oxalica/rust-overlay";
      inputs.nixpkgs.follows = "nixpkgs-android";
    };
  };

  outputs = {
    nixpkgs,
    nixpkgs-android,
    rust-overlay,
    openspec,
    ...
  }: let
    systems = ["x86_64-linux" "aarch64-darwin"];
    forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f system nixpkgs.legacyPackages.${system});
  in {
    devShells = forAllSystems (system: pkgs: let
      default = pkgs.mkShell {
        # fd: type-check スクリプトで生成された .d.ts を削除するのに使う
        buildInputs = [pkgs.nodejs_24 pkgs.pnpm pkgs.osv-scanner pkgs.fd openspec.packages.${system}.default];
        OPENSPEC_TELEMETRY = "0";
        # 画面の確認 (client-web/scripts/browser-console.ts) に使う playwright のブラウザ。
        # NixOS では playwright が落とすブラウザが動かないので nixpkgs のものを使う。
        # client-web の devDependencies の playwright は、この版 (playwright-driver.version) に合わせる
        PLAYWRIGHT_BROWSERS_PATH = "${pkgs.playwright-driver.browsers}";
        PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = "1";
        PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "true";
      };

      # client-tauri の Android のビルドと、エミュレータ・実機での確認 (client-web/scripts/native-check.ts) に使う。
      # withEmulator = false はビルドだけ (CI の署名ビルド。エミュレータとイメージを落とさない)
      # SDK は nix store に置く (読み出し専用なので、Gradle が足りない版を自分で入れることはできない。足りなければここに足す)
      mkAndroid = withEmulator: let
        pkgsA = import nixpkgs-android {
          inherit system;
          # Android SDK の各パッケージ (unfree)。この import はこの devShell だけが使う
          config.allowUnfree = true;
          overlays = [rust-overlay.overlays.default];
        };
        lib = pkgsA.lib;
        ndkVersion = "30.0.16248370";
        buildToolsVersion = "36.1.0";
        # エミュレータのイメージ。API 37 のイメージは androidenv にまだ無いので 36 (minSdk は 24)
        imageApi = "36";
        abi =
          if lib.hasPrefix "aarch64-" system
          then "arm64-v8a"
          else "x86_64";
        # composeAndroidPackages は platformVersions のすべての API のイメージを引くので、使う API のイメージだけを残す
        repo = let
          full = lib.importJSON "${pkgsA.path}/pkgs/development/mobile/androidenv/repo.json";
        in
          full // {images = lib.getAttrs [imageApi] full.images;};
        composition = (pkgsA.androidenv.override {licenseAccepted = true;}).composeAndroidPackages {
          inherit repo;
          # compileSdk (gen/android/app/build.gradle.kts) は 37
          platformVersions = ["36" "37.0"];
          # 36.0.0 は AGP 9.5 の既定の build-tools (build-tools の版を書かない tauri の Android ライブラリが使う)
          buildToolsVersions = [buildToolsVersion "36.0.0"];
          includeNDK = true;
          ndkVersions = [ndkVersion];
          includeEmulator = withEmulator;
          includeSystemImages = withEmulator;
          systemImageTypes = ["google_apis"];
          abiVersions = [abi];
          toolsVersion = null;
        };
        sdk = "${composition.androidsdk}/libexec/android-sdk";
        rust = pkgsA.rust-bin.stable.latest.minimal.override {
          targets = ["aarch64-linux-android" "armv7-linux-androideabi" "i686-linux-android" "x86_64-linux-android"];
        };
      in
        pkgsA.mkShell {
          inputsFrom = [default];
          buildInputs = [rust pkgsA.jdk21 composition.androidsdk];
          ANDROID_HOME = sdk;
          ANDROID_SDK_ROOT = sdk;
          NDK_HOME = "${sdk}/ndk/${ndkVersion}";
          JAVA_HOME = pkgsA.jdk21.home;
          NOMIE_ANDROID_IMAGE = "system-images;android-${imageApi};google_apis;${abi}";
          # AGP が Maven から落とす aapt2 は NixOS では動かないので、SDK のものを使う
          GRADLE_OPTS = "-Dorg.gradle.project.android.aapt2FromMavenOverride=${sdk}/build-tools/${buildToolsVersion}/aapt2";
          # Tauri の CLI の native binding が liblzma.so.5 を探す (readme の「build native apps」)。
          # CLI を読み込む node (default の nixpkgs) と glibc の版を合わせるため、同じ nixpkgs の xz を使う
          LD_LIBRARY_PATH = lib.makeLibraryPath [pkgs.xz];
          inherit (default) OPENSPEC_TELEMETRY PLAYWRIGHT_BROWSERS_PATH PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS;
        };
      android = mkAndroid true;
      android-build = mkAndroid false;
    in {
      inherit default android android-build;
    });
  };
}

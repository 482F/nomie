{
  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-25.11-small";
    openspec.url = "github:Fission-AI/OpenSpec";
  };

  outputs = {
    nixpkgs,
    openspec,
    ...
  }: let
    systems = ["x86_64-linux" "aarch64-darwin"];
    forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f system nixpkgs.legacyPackages.${system});
  in {
    devShells = forAllSystems (system: pkgs: {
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
    });
  };
}

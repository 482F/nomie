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
        buildInputs = [pkgs.nodejs_24 pkgs.pnpm pkgs.fd openspec.packages.${system}.default];
        OPENSPEC_TELEMETRY = "0";
      };
    });
  };
}

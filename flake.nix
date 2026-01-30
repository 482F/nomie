{
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-25.11-small";

  outputs = inputs @ {
    self,
    nixpkgs,
    ...
  }: let
    system = "x86_64-linux";
    pkgs = nixpkgs.legacyPackages.${system};

    dependencies = with pkgs.vimPlugins; [plenary-nvim];
  in {
    devShells.${system}.default = pkgs.mkShell {
      buildInputs = let
        yarn = pkgs.yarn.override {
          nodejs = pkgs.nodejs_24;
        };
      in [yarn];
    };
  };
}

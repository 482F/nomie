{
  # client-tauri の Linux 版を、Claude の環境で画面なしでビルドして確かめるための shell (リポジトリの外。2026-12-23)
  inputs.nixpkgs.url = "git+https://github.com/NixOS/nixpkgs?rev=5560a08b531df7bca64849b0c02834dd897878db&shallow=1";
  outputs = {nixpkgs, ...}: let
    pkgs = nixpkgs.legacyPackages.x86_64-linux;
  in {
    devShells.x86_64-linux.default = pkgs.mkShell {
      nativeBuildInputs = [pkgs.pkg-config pkgs.nodejs_24 pkgs.pnpm pkgs.xvfb-run pkgs.dbus pkgs.xz pkgs.gnome-keyring pkgs.xdotool pkgs.openbox pkgs.wmctrl];
      buildInputs = [pkgs.webkitgtk_4_1 pkgs.libsoup_3 pkgs.gtk3 pkgs.glib pkgs.cairo pkgs.pango pkgs.gdk-pixbuf pkgs.atk pkgs.openssl pkgs.librsvg pkgs.glib-networking pkgs.mesa pkgs.libglvnd pkgs.libayatana-appindicator];
      GIO_MODULE_DIR = "${pkgs.glib-networking}/lib/gio/modules";
      __EGL_VENDOR_LIBRARY_DIRS = "${pkgs.mesa}/share/glvnd/egl_vendor.d";
      LIBGL_DRIVERS_PATH = "${pkgs.mesa}/lib/dri";
      WEBKIT_DRIVER = "${pkgs.webkitgtk_4_1}/bin/WebKitWebDriver";
    };
  };
}

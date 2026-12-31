{
  description = "pi-edges development environment and reproducible package";

  nixConfig = {
    extra-substituters = [ "https://cache.numtide.com" "https://rigup.cachix.org" ];
    extra-trusted-public-keys = [
      "niks3.numtide.com-1:DTx8wZduET09hRmMtKdQDxNNthLQETkc/yaX7M4qK0g="
      "rigup.cachix.org-1:0+eycVc+C66sup2VdP2dmJWYYYzY7HakY9Kcjsuuals="
    ];
  };

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";
    rigup.url = "github:YPares/rigup.nix";
    my-riglets.url = "github:ryanbas21/riglets";
  };

  outputs = { self, nixpkgs, rigup, ... }@inputs:
    let
      base = rigup { inherit inputs; projectUri = "your-org/your-project"; };
    in
    nixpkgs.lib.recursiveUpdate base {
      packages = nixpkgs.lib.mapAttrs (system: _:
        let
          pkgs = nixpkgs.legacyPackages.${system};
          pnpm = pkgs.pnpm_12;
        in {
          default = pkgs.stdenv.mkDerivation (finalAttrs: {
            pname = "pi-edges";
            version = "0.4.1";
            src = nixpkgs.lib.cleanSource self;

            nativeBuildInputs = [
              pkgs.nodejs_24
              pnpm
              pkgs.pnpmConfigHook
              pkgs.pnpmBuildHook
              pkgs.makeWrapper
            ];

            pnpmDeps = pkgs.fetchPnpmDeps {
              inherit (finalAttrs) pname version src;
              inherit pnpm;
              fetcherVersion = 5;
              # Replace with the hash reported by the first Nix build.
              hash = "sha256-JFTmoQlL84FehadRHK+DpqAGY/28yIpOVolZxF6LSyw=";
            };

            doCheck = true;
            checkPhase = ''
              runHook preCheck
              pnpm run typecheck
              pnpm test
              runHook postCheck
            '';

            installPhase = ''
              runHook preInstall
              packageDir="$out/lib/node_modules/pi-edges"
              mkdir -p "$packageDir" "$out/bin"
              cp package.json README.md "$packageDir/"
              cp -r dist skills node_modules "$packageDir/"
              makeWrapper ${pkgs.nodejs_24}/bin/node "$out/bin/pi-edges" \
                --add-flags "$packageDir/dist/src/cli-main.js"
              runHook postInstall
            '';

            meta = {
              description = "TypeScript effect and architecture analysis";
              mainProgram = "pi-edges";
              platforms = pkgs.lib.platforms.unix;
            };
          });
        }) base.rigs;

      devShells = nixpkgs.lib.mapAttrs (system: rigs:
        let
          pkgs = nixpkgs.legacyPackages.${system};
        in {
          default = rigs.default.shell.overrideAttrs (old: {
            nativeBuildInputs = (old.nativeBuildInputs or [ ]) ++ [
              pkgs.nodejs_24
              pkgs.pnpm_12
            ];
            shellHook = (old.shellHook or "") + ''
              # Project bootstrap is useful interactively, but CI should stay
              # focused on the reproducible Node/pnpm toolchain and checks.
              if [ "''${CI:-}" != "true" ] && [ -f "$PWD/scripts/riglets-init" ]; then
                bash "$PWD/scripts/riglets-init"
              fi
            '';
          });
        }) base.rigs;
    };
}

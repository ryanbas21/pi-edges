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
              pkgs.git
              pnpm
              pkgs.pnpmConfigHook
              pkgs.makeWrapper
            ];

            pnpmDeps = pkgs.fetchPnpmDeps {
              inherit (finalAttrs) pname version src;
              inherit pnpm;
              fetcherVersion = 5;
              hash = "sha256-JFTmoQlL84FehadRHK+DpqAGY/28yIpOVolZxF6LSyw=";
            };

            # Build output is required by test/cli.test.ts, so only the
            # source-level suite can overlap compilation. The standalone
            # typecheck is redundant: tsc build typechecks this project.
            # Limit Vitest workers during the overlap to avoid starving
            # time-sensitive integration tests while tsc is compiling.
            buildPhase = ''
              runHook preBuild

              build_log="$TMPDIR/pi-edges-build.log"
              unit_log="$TMPDIR/pi-edges-unit-tests.log"

              ( time pnpm run build ) >"$build_log" 2>&1 &
              build_pid=$!
              ( time pnpm exec vitest run --exclude test/cli.test.ts --maxWorkers=4 --minWorkers=1 ) >"$unit_log" 2>&1 &
              unit_pid=$!

              set +e
              wait "$build_pid"
              build_status=$?
              wait "$unit_pid"
              unit_status=$?
              set -e

              echo "===== TypeScript build (parallel) ====="
              cat "$build_log"
              echo "===== Source-level tests (parallel) ====="
              cat "$unit_log"

              if [ "$build_status" -ne 0 ] || [ "$unit_status" -ne 0 ]; then
                echo "Build or source-level tests failed (build=$build_status, tests=$unit_status)"
                exit 1
              fi

              echo "===== CLI tests (require compiled dist) ====="
              time pnpm exec vitest run test/cli.test.ts

              runHook postBuild
            '';

            doCheck = false;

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
              pkgs.git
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

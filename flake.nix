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
      base = rigup { inherit inputs; projectUri = "ryanbas21/pi-edges"; };
    in
    nixpkgs.lib.recursiveUpdate base {
      packages = nixpkgs.lib.mapAttrs (system: _:
        let
          pkgs = nixpkgs.legacyPackages.${system};
          lib = pkgs.lib;
          pnpm = pkgs.pnpm_12;
          version = "0.4.1";
          root = toString self;

          # Keep the dependency derivation independent of application and test
          # sources. A test-only edit therefore does not refetch/rebuild deps.
          dependencySrc = lib.cleanSourceWith {
            src = self;
            filter = path: type:
              let
                relative = lib.removePrefix "${root}/" (toString path);
              in
                toString path == root
                || builtins.elem relative [
                  "package.json"
                  "pnpm-lock.yaml"
                  "pnpm-workspace.yaml"
                  ".npmrc"
                  ".pnpmfile.cjs"
                ]
                || relative == "patches"
                || lib.hasPrefix "patches/" relative;
          };

          keep = roots: files: path: type:
            let
              relative = lib.removePrefix "${root}/" (toString path);
              inRoots = builtins.any
                (directory: relative == directory || lib.hasPrefix "${directory}/" relative)
                roots;
            in toString path == root || inRoots || builtins.elem relative files;

          buildSrc = lib.cleanSourceWith {
            src = self;
            filter = keep [ "src" ] [
              "package.json"
              "pnpm-lock.yaml"
              "pnpm-workspace.yaml"
              ".npmrc"
              ".pnpmfile.cjs"
              "tsconfig.json"
            ];
          };

          checksSrc = lib.cleanSourceWith {
            src = self;
            filter = keep [ "src" "test" "skills" ] [
              "package.json"
              "pnpm-lock.yaml"
              "pnpm-workspace.yaml"
              ".npmrc"
              ".pnpmfile.cjs"
              "tsconfig.json"
              "vitest.config.ts"
            ];
          };

          packageSrc = lib.cleanSourceWith {
            src = self;
            filter = keep [ "skills" ] [
              "package.json"
              "pnpm-lock.yaml"
              "pnpm-workspace.yaml"
              ".npmrc"
              ".pnpmfile.cjs"
              "README.md"
            ];
          };

          pnpmDeps = pkgs.fetchPnpmDeps {
            pname = "pi-edges";
            inherit version;
            src = dependencySrc;
            inherit pnpm;
            fetcherVersion = 5;
            hash = "sha256-JFTmoQlL84FehadRHK+DpqAGY/28yIpOVolZxF6LSyw=";
          };

          commonBuildInputs = [
            pkgs.nodejs_24
            pkgs.git
            pnpm
            pkgs.pnpmConfigHook
          ];

          # Compile production sources once. Both validation and packaging
          # consume this output, so test-only and documentation-only edits
          # don't invalidate TypeScript compilation.
          compiled = pkgs.stdenv.mkDerivation {
            pname = "pi-edges-compiled";
            inherit version;
            src = buildSrc;
            nativeBuildInputs = commonBuildInputs;
            inherit pnpmDeps;

            buildPhase = ''
              runHook preBuild
              time pnpm run build
              runHook postBuild
            '';

            installPhase = ''
              runHook preInstall
              mkdir -p "$out/dist"
              cp -r dist/. "$out/dist/"
              runHook postInstall
            '';

            doCheck = false;
          };

          checks = pkgs.stdenv.mkDerivation {
            pname = "pi-edges-checks";
            inherit version;
            src = checksSrc;
            nativeBuildInputs = commonBuildInputs;
            buildInputs = [ compiled ];
            inherit pnpmDeps;

            preBuild = ''
              cp -r ${compiled}/dist ./dist
            '';

            buildPhase = ''
              runHook preBuild
              time pnpm exec vitest run --maxWorkers=4
              runHook postBuild
            '';

            installPhase = ''
              runHook preInstall
              mkdir -p "$out"
              touch "$out/validated"
              runHook postInstall
            '';

            doCheck = false;
          };

          default = pkgs.stdenv.mkDerivation {
            pname = "pi-edges";
            inherit version;
            src = packageSrc;
            nativeBuildInputs = commonBuildInputs ++ [ pkgs.makeWrapper ];
            buildInputs = [ compiled ];
            inherit pnpmDeps;

            installPhase = ''
              runHook preInstall
              packageDir="$out/lib/node_modules/pi-edges"
              mkdir -p "$packageDir" "$out/bin"
              cp package.json README.md "$packageDir/"
              cp -r ${compiled}/dist skills node_modules "$packageDir/"
              makeWrapper ${pkgs.nodejs_24}/bin/node "$out/bin/pi-edges" \
                --add-flags "$packageDir/dist/src/cli-main.js"
              runHook postInstall
            '';

            doCheck = false;

            meta = {
              description = "TypeScript effect and architecture analysis";
              mainProgram = "pi-edges";
              platforms = lib.platforms.unix;
            };
          };
        in {
          inherit compiled default checks;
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

{
  description = "pi-edges development environment and reproducible package";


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
          version = (builtins.fromJSON (builtins.readFile (self + "/package.json"))).version;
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
            filter = keep [ "src" "skills" ] [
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
              # Re-link only production dependencies from the locked pnpm store.
              pnpm install --prod --offline --frozen-lockfile --ignore-scripts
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
          # Validate the exact distributable in a sandboxed, reproducible derivation.
          smoke = pkgs.runCommand "pi-edges-installed-smoke" {
            nativeBuildInputs = [ pkgs.nodejs_24 pkgs.git ];
          } ''
            set -euo pipefail
            repo_dir="$PWD"
            package_dir="${default}/lib/node_modules/pi-edges"
            logs_dir="$(mktemp -d)"
            export HOME="$TMPDIR/home"
            export npm_config_cache="$TMPDIR/npm-cache"
            mkdir -p "$HOME" "$npm_config_cache"
            trap 'rm -rf "$logs_dir"' EXIT

            make_fixture() {
              local fixture_dir
              fixture_dir="$(mktemp -d)"
              mkdir -p "$fixture_dir/src"
              printf '%s' '{"name":"pi-edges-smoke-fixture","private":true}' > "$fixture_dir/package.json"
              cat > "$fixture_dir/src/index.ts" <<'TS'
            export async function loadProfile(id: string) {
              const response = await fetch("https://example.com/profiles/" + id);
              return response.json();
            }
            TS
              # A convention-matching module so `init` infers a real boundary rule
              # and the post-init `check` is meaningful (not a 0-rule refusal).
              cat > "$fixture_dir/src/format.utilities.ts" <<'TS'
            export const label = (id: string) => id.trim();
            TS
              printf '%s' "$fixture_dir"
            }

            verify_package() {
              cd "$package_dir"
              npm pack --dry-run --json > "$logs_dir/package.json"
              node -e "const p = JSON.parse(require('node:fs').readFileSync('$logs_dir/package.json', 'utf8'))[0]; if (!p.files.some((f) => f.path === 'dist/src/index.js')) process.exit(1)"
            }

            smoke_extension() {
              local fixture_dir
              fixture_dir="$(make_fixture)"
              cd "$repo_dir"
              PI_EDGES_SMOKE_FIXTURE="$fixture_dir" node --input-type=module <<'NODE'
            import extension from "${default}/lib/node_modules/pi-edges/dist/src/index.js";
            const handlers = {};
            const registered = {};
            extension({
              on(name, handler) { handlers[name] = handler; },
              registerTool(tool) { registered[tool.name] = tool; },
              registerCommand() {},
            });
            const result = await registered.find_edges.execute(
              "package-smoke", { paths: ["src/index.ts"] }, undefined, undefined,
              { cwd: process.env.PI_EDGES_SMOKE_FIXTURE },
            );
            if (!result.content?.[0]?.text?.includes("src/index.ts")) {
              throw new Error("Compiled extension did not analyze the smoke fixture");
            }
            await handlers.session_shutdown();
            NODE
              rm -rf "$fixture_dir"
            }

            smoke_cli() {
              local fixture_dir
              fixture_dir="$(make_fixture)"
              cd "$fixture_dir"
              "${default}/bin/pi-edges" --help
              "${default}/bin/pi-edges" analyze src/index.ts
              # No config: check must refuse (exit 2) rather than pass with 0 rules.
              if "${default}/bin/pi-edges" check; then
                echo "check without a config must refuse" >&2
                exit 1
              fi
              # Interactive confirmation is unavailable in a sandbox: init explicitly.
              "${default}/bin/pi-edges" init
              "${default}/bin/pi-edges" check
              "${default}/bin/pi-edges" graph > "$logs_dir/pi-edges.mmd"
              grep -q '^flowchart LR' "$logs_dir/pi-edges.mmd"
              rm -rf "$fixture_dir"
            }

            verify_package >"$logs_dir/package.log" 2>&1 &
            package_pid=$!
            smoke_extension >"$logs_dir/extension.log" 2>&1 &
            extension_pid=$!
            smoke_cli >"$logs_dir/cli.log" 2>&1 &
            cli_pid=$!

            result=0
            if wait "$package_pid"; then echo "package verification passed";
            else echo "package verification failed"; result=1; fi
            cat "$logs_dir/package.log"
            if wait "$extension_pid"; then echo "extension verification passed";
            else echo "extension verification failed"; result=1; fi
            cat "$logs_dir/extension.log"
            if wait "$cli_pid"; then echo "CLI verification passed";
            else echo "CLI verification failed"; result=1; fi
            cat "$logs_dir/cli.log"
            test "$result" -eq 0
            mkdir -p "$out"
            touch "$out/validated"
          '';
        in {
          inherit compiled default checks smoke;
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

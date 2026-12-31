{
  description = "Project with a rigup rig";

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

  outputs = { nixpkgs, rigup, ... }@inputs:
    let
      base = rigup { inherit inputs; projectUri = "your-org/your-project"; };
    in
    nixpkgs.lib.recursiveUpdate base {
      devShells = nixpkgs.lib.mapAttrs (system: rigs:
        let
          pkgs = nixpkgs.legacyPackages.${system};
        in {
          default = rigs.default.shell.overrideAttrs (old: {
            nativeBuildInputs = (old.nativeBuildInputs or [ ]) ++ [
              pkgs.nodejs_24
            ];
            shellHook = (old.shellHook or "") + ''
              # Project bootstrap is useful interactively, but CI should stay
              # focused on the reproducible Node/pnpm toolchain and checks.
              if [ "${CI:-}" != "true" ] && [ -f "$PWD/scripts/riglets-init" ]; then
                bash "$PWD/scripts/riglets-init"
              fi
            '';
          });
        }) base.rigs;
    };
}

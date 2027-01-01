# Source layout

The source tree is grouped by responsibility:

- `domain/` owns semantic identities, decoded bindings and module facts, effect vocabulary, and graph primitives.
- `analysis/` composes domain facts into file-level and project-level analysis, traces, impact, and design models.
- `project/` owns filesystem-facing project operations, configuration decoding, persistence, cache, and workspace discovery.
- `presentation/` turns analysis results into reports, diagrams, and policy findings.
- `integration/` adapts the application to the CLI and Pi command surface.
- `index.ts` remains the Pi extension composition root; `cli-main.ts` remains the executable entry point.

The one-file modules at the `src/` root are compatibility re-exports. They preserve existing internal and test import paths while implementation ownership lives in the domain directories. New dependencies should import the owning directory directly.

Dependency direction is inward: integration and presentation consume analysis/project APIs; project and analysis compose domain types; domain modules do not depend on project I/O or presentation.

# Source layout

The source tree is grouped by the concepts the code models:

- `bindings/` resolves lexical declarations and values in TypeScript syntax trees.
- `effects/` defines effect categories and identities, Effect-library semantics, and pure-call knowledge.
- `modules/` decodes import and export declarations into semantic variants.
- `graph/` propagates effects through the resolved call graph.
- `analysis/` composes those facts into file-level and project-level analysis, linking, traces, impact, and design models; linking resolves inferred registry paths against project-relative source identities.
- `project/` owns filesystem-facing project operations, configuration decoding, persistence, cache, and workspace discovery.
- `presentation/` renders reports and diagrams; boundary policy evaluation remains a separate concern.
- `integration/` adapts the application to the CLI and Pi command surface.
- `index.ts` remains the Pi extension composition root; `cli-main.ts` remains the executable entry point.

The source modules live in their concept directories; there are no root-level compatibility re-exports. Import implementations from their owning concept directories.

Dependency direction is inward: integration and presentation consume analysis/project APIs; analysis composes bindings, effects, modules, and graph facts; concept modules do not depend on project I/O or presentation.

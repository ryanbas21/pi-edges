import { defineConfig } from "vitest/config";

// Only tests under test/, not stale builds or the Nix and rigup trees.
export default defineConfig({ test: { include: ["test/**/*.test.ts"] } });

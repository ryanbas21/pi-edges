# pi-edges

Finds side effects per function and tells the model when an edit adds one.

    npm install
    npm test
    pi -e ./src/index.ts

Limits: TS/JS only, syntactic matching (shadowed names give false positives), across files only relative
named imports are followed, including through barrel files. yarn, npm and pnpm workspace packages are resolved to their source when pi runs
at the repo root. Default and namespace imports, path aliases and injected dependencies are not.

Calls that cannot be resolved are reported as `[unknown]`. Each file’s effects and calls are stored, keyed by content hash,
in memory and under `.pi/cache/edges`.

In a git repository the file list comes from git, so ignore rules apply (tracked files are always included).

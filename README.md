# pi-edges

## Installation

```bash
pi install npm:pi-edges@latest
```

Finds side effects per function and tells the model when an edit adds one.

## Local Installation

```
pnpm install
pnpm test
pi -e ./src/index.ts
```

## Why

I really find the programming prinicple of "push effects to the edges of the program" really powerful. I often want my LLM to do this. LLM's in my experience don't follow this guidance unless you really push for it. I wanted to create an extension that lays out the edges of the program for the LLM so that it's more clear to the LLM the edges, and why.

## Some notes

There is a persistance cache so that the graph isn't rebuilt every single time it's run. New nodes are added to the graph and cached
Calls that cannot be resolved are reported as `[unknown]`. Each file’s effects and calls are stored, keyed by content hash,
in memory and under `.pi/cache/edges`.

## Limitations

TS/JS only, syntactic matching (shadowed names give false positives), across files only relative
named imports are followed, including through barrel files. yarn, npm and pnpm workspace packages are resolved to their source when pi runs
at the repo root. Default and namespace imports, path aliases and injected dependencies are not.

In a git repository the file list comes from git, so ignore rules apply (tracked files are always included).

## AI Disclaimer

I used claude to copy and paste out of the claude website (no paid cc account) and have only made small hand edits since then.

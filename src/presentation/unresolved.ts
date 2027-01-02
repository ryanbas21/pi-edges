import * as Match from "effect/Match";
import type { ImportResolution } from "../analysis/link.js";

export type UnresolvedImportResolution = Exclude<ImportResolution, { _tag: "Resolved" }>;

export interface Explanation {
  reason: string;
  nextStep: string;
}

/** Explain only what the resolver knows; do not guess why a module is absent. */
export const explainUnresolvedImport = (resolution: UnresolvedImportResolution): Explanation =>
  Match.value(resolution).pipe(
    Match.when({ _tag: "MissingModule" }, (item) => ({
      reason: `The module "${item.specifier}" could not be resolved in the indexed project or workspace packages.`,
      nextStep: "Check the import path, workspace package configuration, and whether the target file is included in the project index.",
    })),
    Match.when({ _tag: "MissingExport" }, (item) => ({
      reason: `The module "${item.specifier}" was found, but it does not expose the requested export "${item.exported}".`,
      nextStep: "Check the imported name and the module's export declarations.",
    })),
    Match.when({ _tag: "AmbiguousExport" }, (item) => ({
      reason: `The export "${item.exported}" from "${item.specifier}" has multiple possible re-export targets.`,
      nextStep: "Make the barrel export explicit so the imported symbol has one unambiguous target.",
    })),
    Match.when({ _tag: "CyclicExport" }, (item) => ({
      reason: `Resolving "${item.exported}" from "${item.specifier}" encountered a re-export cycle.`,
      nextStep: "Break the re-export cycle or import the symbol from the module that defines it.",
    })),
    Match.exhaustive,
  );

/** A syntactic call whose target could not be connected to an indexed function. */
export const explainUnresolvedCall = (): Explanation => ({
  reason: "No statically-resolved function target was found for this call. The target may be dynamic, passed through a parameter or alias, or outside the indexed source set.",
  nextStep: "Inspect the callee and its declaration, then include or make explicit the dependency if it belongs to this project. Treat the caller as having unknown behavior until it is understood.",
});

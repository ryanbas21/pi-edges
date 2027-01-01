// Parse, don't validate: enrich findings once, then render guidance from facts.
import { asFilePath, asFunctionDesignId, asFunctionName, type Category, type EffectCategory, type FilePath, type FunctionDesignId, type FunctionName, type Finding } from "../effects/edge.js";

export type { FilePath, FunctionDesignId, FunctionName } from "../effects/edge.js";

export type InjectionValue = "now" | "ids" | "responses";

export interface FileEdges {
  readonly file: string;
  readonly edges: ReadonlyArray<Finding>;
}

export interface Injection {
  readonly category: EffectCategory;
  readonly value: InjectionValue;
}

export interface FunctionDesign {
  readonly id: FunctionDesignId;
  readonly fn: FunctionName;
  readonly direct: ReadonlyArray<Finding>;
  readonly inherited: ReadonlyArray<Finding>;
  readonly unresolved: ReadonlyArray<Finding>;
  readonly injections: ReadonlyArray<Injection>;
  readonly pureAfterInjection: boolean;
}

export interface FileDesign {
  readonly file: FilePath;
  readonly functions: ReadonlyArray<FunctionDesign>;
  readonly categories: ReadonlyArray<EffectCategory>;
  readonly empty: boolean;
  readonly undetermined: boolean;
  readonly effectful: boolean;
}

export interface DesignModel {
  readonly files: ReadonlyArray<FileDesign>;
  readonly missing: ReadonlyArray<FilePath>;
  readonly functions: ReadonlyArray<FunctionDesign>;
  readonly coreCandidates: ReadonlyArray<FunctionDesign>;
  readonly injectionCandidates: ReadonlyArray<FunctionDesign>;
  readonly effectfulFunctions: ReadonlyArray<FunctionDesign>;
  readonly unresolvedFunctions: ReadonlyArray<FunctionDesign>;
  readonly effectFiles: ReadonlyArray<FilePath>;
}

const cap = <T>(items: ReadonlyArray<T>, limit: number) => ({
  shown: items.slice(0, limit),
  rest: Math.max(0, items.length - limit),
});

const categoryLabel: Readonly<Record<Category, string>> = {
  network: "network", fs: "file", process: "process", clock: "clock",
  random: "random", timer: "timer", storage: "storage", dom: "dom",
  console: "logging", run: "Effect run", mutation: "mutation", unknown: "unknown",
};

const injectable = (category: Category): Injection | undefined =>
  category === "clock" ? { category, value: "now" } :
  category === "random" ? { category, value: "ids" } :
  category === "network" ? { category, value: "responses" } : undefined;

const unique = <T>(items: ReadonlyArray<T>): ReadonlyArray<T> => [...new Set(items)];

const groupFindings = (findings: ReadonlyArray<Finding>) =>
  Object.entries(findings.reduce<Record<string, ReadonlyArray<Finding>>>(
    (groups, finding) => ({
      ...groups,
      [finding.fn]: [...(groups[finding.fn] ?? []), finding],
    }),
    {},
  ));

const buildFunction = (file: FilePath, fn: FunctionName, findings: ReadonlyArray<Finding>): FunctionDesign => {
  const direct = findings.filter((item) => item.category !== "unknown" && item.confidence === "high");
  const inherited = findings.filter((item) => item.category !== "unknown" && item.confidence !== "high");
  const unresolved = findings.filter((item) => item.category === "unknown");
  const injections = unique(direct.map((item) => item.category))
    .flatMap((category) => {
      const candidate = injectable(category);
      return candidate ? [candidate] : [];
    });
  const pureAfterInjection = direct.length > 0 &&
    direct.every((item) => item.category === "clock" || item.category === "random") &&
    inherited.length === 0 && unresolved.length === 0;
  return {
    id: asFunctionDesignId(file, fn), fn, direct, inherited, unresolved, injections, pureAfterInjection,
  };
};

/** Build the semantic model once. Display text is never used as analysis input. */
export const analyzeDesign = (
  files: ReadonlyArray<FileEdges>,
  missing: ReadonlyArray<string> = [],
): DesignModel => {
  const analyzedFiles = files.map(({ file, edges }): FileDesign => {
    const path = asFilePath(file);
    const functions = groupFindings(edges).map(([fn, findings]) => buildFunction(path, asFunctionName(fn), findings));
    const categories = unique(edges
      .map((item) => item.category)
      .filter((category): category is EffectCategory => category !== "unknown"));
    return {
      file: path, functions, categories,
      empty: edges.length === 0,
      undetermined: edges.length > 0 && categories.length === 0,
      effectful: categories.length > 0,
    };
  });
  const functions = analyzedFiles.flatMap((file) => file.functions);
  return {
    files: analyzedFiles,
    missing: missing.map(asFilePath),
    functions,
    coreCandidates: functions.filter((fn) => fn.injections.some((item) => item.category === "clock" || item.category === "random")),
    injectionCandidates: functions.filter((fn) => fn.injections.length > 0),
    effectfulFunctions: functions.filter((fn) => fn.direct.length > 0 || fn.inherited.length > 0),
    unresolvedFunctions: functions.filter((fn) => fn.unresolved.length > 0),
    effectFiles: analyzedFiles.filter((file) => file.effectful).map((file) => file.file),
  };
};

const labelsOf = (findings: ReadonlyArray<Finding>): string =>
  unique(findings.map((item) => categoryLabel[item.category])).join("/");

const primitiveList = (findings: ReadonlyArray<Finding>): string => {
  const result = cap(findings.map((item) => item.primitive), 3);
  return result.shown.join(", ") + (result.rest ? " (+" + result.rest + " more)" : "");
};

const functionLines = (fn: FunctionDesign): ReadonlyArray<string> => [
  ...(fn.unresolved.length ? [
    fn.id + " — unresolved call" + (fn.unresolved.length > 1 ? "s" : "") + " " +
      fn.unresolved.map((item) => "`" + item.primitive + "`").join(", ") +
      "; inspect before calling this function pure",
  ] : []),
  ...(fn.direct.length ? [
    fn.id + " — reaches " + labelsOf(fn.direct) + " through " + primitiveList(fn.direct) +
      (fn.inherited.length ? "; also inherits " + labelsOf(fn.inherited) + " via " + primitiveList(fn.inherited) : ""),
  ] : []),
  ...(!fn.direct.length && fn.inherited.length ? [
    fn.id + " currently uses " + labelsOf(fn.inherited) + " effects via " + primitiveList(fn.inherited) +
      "; pass the result in instead of calling",
  ] : []),
];

const renderBody = (model: DesignModel): ReadonlyArray<string> => {
  const core = cap(model.coreCandidates, 6);
  const effectLines = model.effectfulFunctions.flatMap(functionLines)
    .filter((line) => line.includes("reaches") || line.includes("currently uses"));
  const effects = cap(effectLines, 8);
  const unresolvedLines = model.unresolvedFunctions.flatMap(functionLines)
    .filter((line) => line.includes("unresolved call"));
  const unresolved = cap(unresolvedLines, 4);
  return [
    ...model.files.filter((file) => file.empty).map((file) =>
      file.file + ": no effects detected; candidate pure/core module. Keep it effect-free; pass values in."),
    ...model.files.filter((file) => file.undetermined).map((file) =>
      file.file + ": purity unknown; no recognized effects, but some calls are unresolved."),
    ...(core.shown.length ? [
      "Pure/core candidates (inject values, not calls):",
      ...core.shown.map((fn) => "  " + fn.id + " (" +
        fn.injections.map((item) => item.category + " — pass `" + item.value + "` in").join("; ") +
        (fn.pureAfterInjection ? " to make it pure)" : ")")),
      ...(core.rest ? ["  ... " + core.rest + " more functions could take values in"] : []),
    ] : !model.files.some((file) => file.empty) && !model.coreCandidates.length ? [
      "No effect-free functions found: add pure helpers here rather than effects.",
    ] : []),
    ...(effects.shown.length ? [
      "Existing effect edges:",
      ...effects.shown.map((line) => "  " + line),
      ...(effects.rest ? ["  ... " + effects.rest + " more effectful functions"] : []),
    ] : []),
    ...(unresolved.shown.length ? [
      "Unresolved (not proof of purity):",
      ...unresolved.shown.map((line) => "  " + line),
      ...(unresolved.rest ? ["  ... " + unresolved.rest + " more functions with unresolved calls"] : []),
    ] : []),
    "Missing edges does not prove purity; inspect unresolved calls and injected dependencies.",
  ];
};

export const designNotesFor = (files: ReadonlyArray<FileEdges>): string =>
  ["Design notes:", ...renderBody(analyzeDesign(files))].join("\n");

export const designNotes = (
  paths: ReadonlyArray<string>,
  lookup: (file: string) => ReadonlyArray<Finding> | undefined,
): string => {
  const resolved = paths.map((file) => ({ file, edges: lookup(file) }));
  const model = analyzeDesign(
    resolved.flatMap(({ file, edges }) => edges === undefined ? [] : [{ file, edges }]),
    resolved.filter((item) => item.edges === undefined).map((item) => item.file),
  );
  const summaries = [
    ...model.missing.map((file) => file + ": not indexed (unreadable, ignored, or not a source file)."),
    ...model.files.filter((file) => file.effectful).map((file) => {
      const functions = file.functions.filter((fn) => fn.direct.length || fn.inherited.length);
      const result = cap(functions.map((fn) => fn.id), 4);
      return file.file + " [" + file.categories.join("/") + "]: " + result.shown.join(", ") +
        (result.rest ? " (+" + result.rest + " more)" : "");
    }),
    ...(!model.files.length && !model.missing.length ? ["No files analyzed."] : []),
  ];
  return [
    "Design notes:", ...summaries, ...renderBody(model),
    nextStepAdvice(model.coreCandidates.filter((fn) => fn.pureAfterInjection), model.effectFiles),
  ].join("\n");
};

const nextStepAdvice = (
  candidates: ReadonlyArray<FunctionDesign>,
  effectFiles: ReadonlyArray<FilePath>,
): string => {
  const effects = cap(effectFiles, 4);
  const effectAdvice = effectFiles.length
    ? ["keep new effects in " + effects.shown.join(", ") + (effects.rest ? " (+" + effects.rest + " more)" : "")]
    : [];
  const candidateResult = cap(candidates, 4);
  const candidateAdvice = candidates.length
    ? ["keep " + candidateResult.shown.map((fn) =>
        fn.id + " pure by passing " + fn.injections.map((item) => "`" + item.value + "`").join(" and ") + " in").join("; ") +
        (candidateResult.rest ? "; " + candidateResult.rest + " more candidates" : "")]
    : [];
  const parts = [...effectAdvice, ...candidateAdvice];
  return parts.length
    ? "Next: " + parts.join("; ") + "."
    : "Next: keep new effects out of pure modules; pass values in rather than calling out.";
};

export const mutationAdvice = (files: ReadonlyArray<string>): string => {
  const result = cap(files, 5);
  return "Design: run find_edges on " + result.shown.join(", ") +
    (result.rest ? " (+" + result.rest + " more files)" : "") +
    " to pick the owning module, then move each effect to a shell module and pass values in.";
};

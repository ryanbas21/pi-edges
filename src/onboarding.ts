// The first-use contract for a project with no boundary configuration.
// The decision is data so both the `/edges` command and the tools share it.
import type { ConfigState } from "./config.js";

export const INIT_PROMPT =
  "No pi-edges boundary rules are configured for this project. Infer initial rules from filename conventions and detected I/O wrappers, write .pi/edges.json, and review the result? Nothing is baselined or enforced until review.";

export const INIT_CHOICES = ["Generate .pi/edges.json", "Not now (advisory only)", "Never for this project"] as const;
export type InitChoice = (typeof INIT_CHOICES)[number];

export const NO_CONFIG_ADVICE =
  "pi-edges: no rules configured. To generate initial rules, call `/edges init` or write .pi/edges.json. A 0-rule check proves nothing.";

export const DISABLED_NOTICE =
  "pi-edges boundaries are disabled for this project (.pi/edges.json has \"enabled\": false). Delete that file or run `/edges init` after editing it to re-enable.";

export const INVALID_CONFIG_NOTICE =
  "pi-edges: .pi/edges.json is invalid. Fix the reported schema error before running checks; it was not treated as an empty valid configuration.";

export const ADVISORY_NOTICE =
  "Advisory mode: recognized effects only, no boundary verdicts (not a clean pass).";

/**
 * What to say when a rule-less check completes, in lieu of "0 new across 0 rules".
 *
 * @param {ConfigState} state - The project's configuration state.
 * @returns {string | undefined} The notice, or undefined when rules exist.
 * @category Onboarding
 * @since 0.5.0
 */
export const unconfiguredMessage = (state: ConfigState): string | undefined => {
  if (state === "missing" || state === "empty") return NO_CONFIG_ADVICE;
  if (state === "disabled") return DISABLED_NOTICE;
  return state === "invalid" ? INVALID_CONFIG_NOTICE : undefined;
};

// Failures are values: synchronous code that may throw is lifted into a typed Effect error.
import { Data, Effect } from "effect";

export class AnalysisError extends Data.TaggedError("AnalysisError")<{ operation: string; cause: unknown }> {
  override get message() {
    return `${this.operation}: ${this.cause instanceof Error ? this.cause.message : String(this.cause)}`;
  }
}

export const attempt = <A>(operation: string, evaluate: () => A) =>
  Effect.try({ try: evaluate, catch: (cause) => new AnalysisError({ operation, cause }) });

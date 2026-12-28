import { UserError } from "@/lib/errors";

export class CostLimitError extends UserError {
  constructor(message: string) {
    super(message, 409);
    this.name = "CostLimitError";
  }
}

/** A call completed or was blocked, and must not be repeated automatically. */
export class CostTrackingError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "CostTrackingError";
  }
}

export class ProviderCallError extends Error {
  constructor(
    message: string,
    public readonly details: {
      status?: number;
      usage?: import("@/types").TokenUsage;
      billed?: boolean;
    } = {},
  ) {
    super(message);
    this.name = "ProviderCallError";
  }
}

export function isCostLimitError(error: unknown): boolean {
  return error instanceof Error && (error.name === "CostLimitError" || error.name === "AutomationBudgetError");
}

export function isNonRetryableCostError(error: unknown): boolean {
  return isCostLimitError(error) || (error instanceof Error && error.name === "CostTrackingError");
}

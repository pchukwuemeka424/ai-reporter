import { AsyncLocalStorage } from "node:async_hooks";

export interface TraceMessage {
  from: string;
  summary: string;
}

export interface TraceContext {
  workflowType: string;
  topic?: string;
  platform?: string;
  /** The most recent output handed along this branch. */
  current?: TraceMessage;
  shared: Map<string, TraceMessage>;
}

interface AutomationContext {
  automated: boolean;
}

const g = globalThis as typeof globalThis & {
  deskTraceStorage?: AsyncLocalStorage<TraceContext>;
  deskAutomationStorage?: AsyncLocalStorage<AutomationContext>;
  deskWorkflowTraces?: Map<string, TraceContext>;
};

export const traceStorage = (g.deskTraceStorage ??= new AsyncLocalStorage<TraceContext>());
export const automationStorage = (g.deskAutomationStorage ??= new AsyncLocalStorage<AutomationContext>());
const workflowTraces = (g.deskWorkflowTraces ??= new Map<string, TraceContext>());

export function getWorkflowTrace(workflowRunId?: string): TraceContext | undefined {
  return workflowRunId ? workflowTraces.get(String(workflowRunId)) : undefined;
}

export async function withTrace<T>(
  initial: Partial<Omit<TraceContext, "shared">> & Pick<TraceContext, "workflowType"> & { workflowRunId?: string },
  fn: () => Promise<T>,
): Promise<T> {
  const parent = traceStorage.getStore();
  const context: TraceContext = {
    workflowType: initial.workflowType,
    topic: initial.topic ?? parent?.topic,
    platform: initial.platform ?? parent?.platform,
    current: initial.current ?? parent?.current,
    shared: parent?.shared ?? new Map(),
  };
  const id = initial.workflowRunId ? String(initial.workflowRunId) : undefined;
  const previous = id ? workflowTraces.get(id) : undefined;
  if (id) workflowTraces.set(id, context);
  try {
    return await traceStorage.run(context, fn);
  } finally {
    if (id) {
      if (previous) workflowTraces.set(id, previous);
      else workflowTraces.delete(id);
    }
  }
}

/** Gives a parallel branch its own handoff state. */
export async function withBranch<T>(
  branch: { workflowRunId?: string; platform?: string; from?: string; summary?: string },
  fn: () => Promise<T>,
): Promise<T> {
  const base = traceStorage.getStore() ?? getWorkflowTrace(branch.workflowRunId) ?? {
    workflowType: "daily-content",
    shared: new Map<string, TraceMessage>(),
  };
  const current = branch.from
    ? { from: branch.from, summary: branch.summary ?? base.shared.get(branch.from)?.summary ?? "" }
    : base.current;
  return traceStorage.run({ ...base, platform: branch.platform ?? base.platform, current }, fn);
}

/** Continues one platform's branch from that platform's previous output. */
export async function withPlatformBranch<T>(
  workflowRunId: string,
  platform: string,
  initialFrom: string,
  fn: () => Promise<T>,
): Promise<T> {
  const base = traceStorage.getStore() ?? getWorkflowTrace(workflowRunId) ?? {
    workflowType: "daily-content",
    shared: new Map<string, TraceMessage>(),
  };
  const key = `branch:${platform}`;
  const current = base.shared.get(key) ?? base.shared.get(initialFrom) ?? base.current ?? { from: initialFrom, summary: "" };
  const branch: TraceContext = { ...base, platform, current };
  try {
    return await traceStorage.run(branch, fn);
  } finally {
    if (branch.current) base.shared.set(key, branch.current);
  }
}

export function setTraceSource(workflowRunId: string, from: string, summary: string, platform?: string): void {
  const context = traceStorage.getStore() ?? getWorkflowTrace(workflowRunId);
  if (!context) return;
  const message = { from, summary };
  if (platform) context.shared.set(`branch:${platform}`, message);
  else context.current = message;
}

export function withAutomation<T>(fn: () => Promise<T>, automated = true): Promise<T> {
  return automationStorage.run({ automated }, fn);
}

export function isAutomatedContext(): boolean {
  return automationStorage.getStore()?.automated === true;
}

import { createTools, type WebMCPBindings, type WebMCPTool } from "./tools";

export type { WebMCPBindings } from "./tools";

type ModelContextLike = {
  registerTool: (
    tool: WebMCPTool,
    options?: { signal?: AbortSignal; exposedTo?: string[] },
  ) => void | Promise<void>;
  unregisterTool?: (toolName: string) => void;
  getTools?: () => Promise<Array<{ name: string; [key: string]: unknown }>>;
  executeTool?: (
    tool: unknown,
    args: string,
    options?: { signal?: AbortSignal },
  ) => Promise<unknown>;
};

declare global {
  interface Document {
    modelContext?: ModelContextLike;
  }

  interface Navigator {
    modelContext?: ModelContextLike;
  }
}

export type WebMCPStatus = {
  supported: boolean;
  phase: "unsupported" | "registering" | "ready" | "partial" | "error";
  api: "document" | "navigator" | null;
  registered: number;
  total: number;
  error?: string;
};

export type WebMCPSetupOptions = {
  onStatus?: (status: WebMCPStatus) => void;
};

export const WEBMCP_TOOL_COUNT = 11;

const getModelContext = (): { context: ModelContextLike; api: "document" | "navigator" } | null => {
  if (typeof window === "undefined") return null;
  if (document.modelContext) return { context: document.modelContext, api: "document" };
  if (navigator.modelContext) return { context: navigator.modelContext, api: "navigator" };
  return null;
};

export const getWebMCPAvailability = (): WebMCPStatus => {
  const resolved = getModelContext();
  return {
    supported: Boolean(resolved),
    phase: resolved ? "registering" : "unsupported",
    api: resolved?.api || null,
    registered: 0,
    total: WEBMCP_TOOL_COUNT,
  };
};

export const setupWebMCP = (
  bindings: WebMCPBindings,
  options: WebMCPSetupOptions = {},
): (() => void) => {
  const resolved = getModelContext();
  const availableTools = createTools(bindings);
  const total = availableTools.length;
  if (!resolved) {
    options.onStatus?.({
      supported: false,
      phase: "unsupported",
      api: null,
      registered: 0,
      total,
    });
    return () => {};
  }

  const { context: modelContext, api } = resolved;
  const lifecycle = new AbortController();
  const registeredNames: string[] = [];
  let disposed = false;
  options.onStatus?.({
    supported: true,
    phase: "registering",
    api,
    registered: 0,
    total,
  });

  void (async () => {
    const failures: string[] = [];
    for (const tool of availableTools) {
      if (disposed) break;
      try {
        const registration = modelContext.registerTool(tool, { signal: lifecycle.signal });
        if (registration && typeof (registration as PromiseLike<void>).then === "function") {
          await registration;
        }
        registeredNames.push(tool.name);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        failures.push(`${tool.name}: ${message}`);
        console.warn(`[webmcp] Failed to register tool "${tool.name}"`, error);
      }
    }

    if (disposed) return;
    const registered = registeredNames.length;
    options.onStatus?.({
      supported: true,
      phase: registered === total ? "ready" : registered > 0 ? "partial" : "error",
      api,
      registered,
      total,
      ...(failures.length > 0 ? { error: failures.join("; ") } : {}),
    });
  })();

  return () => {
    disposed = true;
    lifecycle.abort();
    if (!modelContext.unregisterTool) return;
    for (const name of registeredNames) {
      try {
        modelContext.unregisterTool(name);
      } catch {
        // Legacy experimental implementations may already have removed it.
      }
    }
  };
};

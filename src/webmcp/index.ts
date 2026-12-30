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
    args: Record<string, unknown> | string,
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
  phase: "unsupported" | "off" | "registering" | "ready" | "partial" | "error";
  api: "document" | "navigator" | null;
  registered: number;
  total: number;
  error?: string;
};

export type WebMCPSetupOptions = {
  onStatus?: (status: WebMCPStatus) => void;
};

export const WEBMCP_TOOL_COUNT = 23;

const getModelContext = (): { context: ModelContextLike; api: "document" | "navigator" } | null => {
  if (typeof window === "undefined") return null;
  if (typeof document.modelContext?.registerTool === "function")
    return { context: document.modelContext, api: "document" };
  if (typeof navigator.modelContext?.registerTool === "function")
    return { context: navigator.modelContext, api: "navigator" };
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

// Each registration owns its own lifetime. Old tool references remain revoked
// even if the person immediately turns access back on.
const generations = new WeakMap<ModelContextLike, AbortSignal>();
const revoked = {
  error: "WebMCP access ended. Ask the person to enable WebMCP in Settings or Live.",
};
function revocable(tool: WebMCPTool, signal: AbortSignal): WebMCPTool {
  return {
    ...tool,
    execute: async (args) => {
      if (signal.aborted) return revoked;
      let cancel: () => void;
      const stopped = new Promise<typeof revoked>((resolve) => {
        cancel = () => resolve(revoked);
        signal.addEventListener("abort", cancel, { once: true });
      });
      try {
        const result = await Promise.race([tool.execute(args), stopped]);
        return signal.aborted ? revoked : result;
      } finally {
        signal.removeEventListener("abort", cancel!);
      }
    },
  };
}

export const setupWebMCP = (
  bindings: WebMCPBindings,
  options: WebMCPSetupOptions = {},
): (() => void) => {
  const resolved = getModelContext();

  if (!resolved) {
    options.onStatus?.({
      supported: false,
      phase: "unsupported",
      api: null,
      registered: 0,
      total: WEBMCP_TOOL_COUNT,
    });
    return () => {};
  }

  const { context: modelContext, api } = resolved;
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  generations.set(modelContext, signal);
  const availableTools = createTools({ ...bindings, signal });
  const total = availableTools.length;
  const registeredNames: string[] = [];
  let pending: string | undefined;
  function unregister(name: string) {
    try {
      modelContext.unregisterTool?.(name);
    } catch {
      // Hosts that support AbortSignal may have already removed this name.
    }
  }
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
        pending = tool.name;
        const registration = modelContext.registerTool(revocable(tool, signal), { signal });
        if (registration && typeof (registration as PromiseLike<void>).then === "function") {
          await registration;
        }
        if (disposed) {
          if (generations.get(modelContext) === signal) unregister(tool.name);
          return;
        }
        registeredNames.push(tool.name);
      } catch (error) {
        if (disposed) return;
        const message = error instanceof Error ? error.message : String(error);
        failures.push(`${tool.name}: ${message}`);
        console.warn(`[webmcp] Failed to register tool "${tool.name}"`, error);
      } finally {
        pending = undefined;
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
    if (disposed) return;
    disposed = true;
    lifecycle.abort();
    if (pending) unregister(pending);
    for (const name of registeredNames) unregister(name);
  };
};

const preference = "ditherer.webmcp";
function readPreference() {
  try {
    return localStorage.getItem(preference) !== "off";
  } catch {
    return true;
  }
}

export const webMCPOn = (status: WebMCPStatus) => status.supported && status.phase !== "off";

/** One per App, outside project state and outside the tool bindings. */
export class WebMCPAccess {
  private enabled = readPreference();
  private status = getWebMCPAvailability();
  private listeners = new Set<() => void>();
  private bindings?: WebMCPBindings;
  private dispose: (() => void) | undefined;
  constructor() {
    if (this.status.supported && !this.enabled) this.status.phase = "off";
  }
  read = () => this.status;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  private publish = (status: WebMCPStatus) => {
    this.status = status;
    for (const listener of this.listeners) listener();
  };
  private apply(enabled: boolean) {
    this.enabled = enabled;
    this.dispose?.();
    this.dispose = undefined;
    if (!this.bindings) return;
    if (enabled) this.dispose = setupWebMCP(this.bindings, { onStatus: this.publish });
    else {
      this.bindings.live?.stopAgentWork();
      this.publish({ ...getWebMCPAvailability(), phase: "off" });
    }
  }
  setEnabled = (enabled: boolean) => {
    if (!this.status.supported || this.enabled === enabled) return;
    this.apply(enabled);
    try {
      localStorage.setItem(preference, enabled ? "on" : "off");
    } catch {
      // With device storage blocked the switch still works for this tab.
    }
  };
  connect(bindings: WebMCPBindings) {
    if (!this.status.supported) return () => {};
    this.bindings = bindings;
    if (this.enabled) this.apply(true);
    const sync = (e: StorageEvent) => {
      if (e.key !== preference && e.key !== null) return;
      const enabled = readPreference();
      if (enabled !== this.enabled) this.apply(enabled);
    };
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("storage", sync);
      this.dispose?.();
      this.dispose = undefined;
      delete this.bindings;
    };
  }
}

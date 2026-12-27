import {
  createContext,
  useContext,
  useEffect,
  useId,
  type Dispatch,
  type SetStateAction,
} from "react";
import type { LiveTab } from "./liveTabs";

export type InlineWarnings = Record<string, { name: LiveTab; message: string }>;
export const WarningContext = createContext<Dispatch<SetStateAction<InlineWarnings>> | null>(null);

// Keep validation next to the field and surface it above the tabs, even while
// hidden. Closing a disclosure or ending a show clears its outstanding issues.
export function useLiveWarning(name: LiveTab, message: string) {
  const report = useContext(WarningContext);
  const id = useId();
  useEffect(() => {
    if (!report || !message) return;
    report((all) => ({ ...all, [id]: { name, message } }));
    return () =>
      report((all) => {
        const remaining = { ...all };
        delete remaining[id];
        return remaining;
      });
  }, [report, id, name, message]);
}

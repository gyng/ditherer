import { t } from "@src/i18n";
import type { ReactNode } from "react";
import * as RadixTabs from "@radix-ui/react-tabs";
import s from "./Tabs.module.css";

export type TabsProps = {
  /** Keep drafts and running tasks alive when another tab is selected. */
  keepMounted?: boolean;
  label: string;
  value: string;
  onChange: (value: string) => void;
  tabs: { value: string; label: ReactNode; content: ReactNode }[];
};

export const Tabs = ({ label, value, onChange, tabs, keepMounted }: TabsProps) => (
  <RadixTabs.Root data-part="tabs-root" value={value} onValueChange={onChange}>
    <RadixTabs.List data-part="tabs" className={s.list} aria-label={label}>
      {tabs.map((tab) => (
        <RadixTabs.Trigger key={tab.value} value={tab.value} data-part="tab" className={s.tab}>
          {typeof tab.label === "string" ? t(tab.label) : tab.label}
        </RadixTabs.Trigger>
      ))}
    </RadixTabs.List>
    {tabs.map((tab) => (
      <RadixTabs.Content
        key={tab.value}
        value={tab.value}
        className={s.panel}
        {...(keepMounted && { forceMount: true as const, hidden: tab.value !== value })}
      >
        {tab.content}
      </RadixTabs.Content>
    ))}
  </RadixTabs.Root>
);

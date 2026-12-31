export const MENU_GROUPS = [
  "File",
  "Edit",
  "Looks",
  "Processing",
  "View",
  "Audio & Live",
  "Share",
  "Settings",
  "Help",
] as const;
export type MenuGroup = (typeof MENU_GROUPS)[number];

import { t } from "@src/i18n";
import { RESOLUTIONS } from "utils/adaptiveResolution";

export const AUTO = "auto";
const percent = (share: number) => `${Math.round(share * 100)}%`;

/** A filter's resolution as one choice. `chosen` is what Auto has come to for it. */
export const resolutionChoices = (
  resolution: number | undefined,
  chosen: number | undefined,
  set: (resolution: number | null) => void,
) => ({
  value: resolution === undefined ? AUTO : String(resolution),
  options: [
    {
      value: AUTO,
      label: chosen === undefined ? t("Auto") : t("Auto, {percent}", { percent: percent(chosen) }),
    },
    ...RESOLUTIONS.map((share) => ({ value: String(share), label: percent(share) })),
  ],
  onChange: (value: string) => set(value === AUTO ? null : Number(value)),
});

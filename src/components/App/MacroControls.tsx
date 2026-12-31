import { t } from "@src/i18n";
import { Disclosure, Field, Button } from "@src/ui";
import { RangeControl } from "@src/ui/controls/RangeControl";
import { MACROS, setMacro, type Macro } from "utils/audioVizBridge";
import { useLive } from "./AudioSounds";
import type { LiveSession } from "@src/live/session";

function MacroSlider({ metric, live }: { metric: Macro; live?: LiveSession | undefined }) {
  const value = useLive("chain", (s) => s.rawMetrics[metric] ?? 0);
  const label = t("Macro {slice}", { slice: metric.slice(-1) });
  return (
    <Field label={label}>
      <RangeControl
        label={label}
        min={0}
        max={100}
        step={1}
        value={Math.round(value * 100)}
        onChange={(n) => {
          if (live) live.cue({ action: "hold", signal: metric, value: n / 100 });
          else setMacro(metric, n / 100);
        }}
      />
    </Field>
  );
}
export function MacroControls({ live }: { live?: LiveSession | undefined }) {
  return (
    <Disclosure label={t("Macros")}>
      <p>
        {t(
          "Connect the same macro to several settings in Mixer. Negative weights reverse the movement.",
        )}
      </p>
      {MACROS.map((metric) => (
        <MacroSlider key={metric} metric={metric} live={live} />
      ))}
      <Button
        onClick={() => {
          for (const signal of MACROS)
            if (live) live.cue({ action: "release", signal });
            else setMacro(signal, 0);
        }}
      >
        {live ? t("Release macros") : t("Reset macros")}
      </Button>
    </Disclosure>
  );
}

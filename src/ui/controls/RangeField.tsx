import { t } from "@src/i18n";
import { createContext, useContext, useRef, useState } from "react";
import { useFilter } from "context/useFilter";
import { isAt, removeKey, setKey, valueAt, type Keyframe } from "utils/keyframes";
import { Field, type FieldProps } from "../Field";
import { RangeControl, type RangeControlProps } from "./RangeControl";
import s from "./RangeField.module.css";

export type Animation = {
  /** Where the video is, in seconds. After a jump, its picture can still be of another place. */
  now: () => number;
  keysOf: (name: string) => Keyframe[] | undefined;
  /** An empty list ends the animation. */
  setKeys: (name: string, keys: Keyframe[]) => void;
};

/** Offers keyframes to the sliders within. Null where there is no time to set them at. */
export const AnimationContext = createContext<Animation | null>(null);

type RangeFieldProps = RangeControlProps &
  Pick<FieldProps, "hint" | "onReset"> & {
    /** What its keyframes go by. */
    name: string;
    /** See `RangeOptionDefinition`. It cannot have keyframes. */
    rate?: boolean | undefined;
    /** The size of one step of the stored value on the slider, where that is not 1. */
    scale?: number;
  };

/** A slider that can change over a video, with a key at each place where its value was set. */
const AnimatedRange = ({
  name,
  hint,
  onReset: _,
  rate: _rate,
  scale = 1,
  onChange,
  animation,
  keys,
  ...range
}: RangeFieldProps & { animation: Animation; keys: Keyframe[] }) => {
  const { state } = useFilter();
  const time = state.time ?? 0;
  const { label, step } = range;
  /** While it is held, one key follows the slider, also when the video plays on. */
  const heldAtRef = useRef<number | null>(null);
  const [held, setHeld] = useState<number | null>(null);
  const value = held ?? valueAt(keys, time, (step ?? 1) / scale) * scale;
  const onKey = keys.some((key) => isAt(key, time));
  const stop = () => {
    onChange(value);
    animation.setKeys(name, []);
  };
  return (
    <Field label={label} hint={hint} extra={{ label: t("Stop animating"), run: stop }}>
      <button
        type="button"
        className={s.key}
        aria-label={t("{label} keyframe", { label })}
        aria-pressed={onKey}
        data-tip={onKey ? t("Remove this keyframe") : t("Add a keyframe here")}
        onClick={() => {
          if (!onKey) animation.setKeys(name, setKey(keys, animation.now(), value / scale));
          else if (keys.length === 1) stop();
          else animation.setKeys(name, removeKey(keys, time));
        }}
      />
      <RangeControl
        {...range}
        value={value}
        onHold={(isHeld) => {
          heldAtRef.current = isHeld ? animation.now() : null;
          if (!isHeld) setHeld(null);
        }}
        onChange={(next) => {
          if (heldAtRef.current !== null) setHeld(next);
          animation.setKeys(name, setKey(keys, heldAtRef.current ?? animation.now(), next / scale));
        }}
      />
    </Field>
  );
};

/** A setting on a slider. Its label offers to animate it where there is a video. */
export const RangeField = (props: RangeFieldProps) => {
  const animation = useContext(AnimationContext);
  const { name, hint, onReset, rate, scale = 1, ...range } = props;
  const keys = animation?.keysOf(name);
  if (animation && keys) return <AnimatedRange {...props} animation={animation} keys={keys} />;
  return (
    <Field
      label={range.label}
      hint={hint}
      onReset={onReset}
      extra={
        animation && !rate
          ? {
              label: t("Animate"),
              run: () => animation.setKeys(name, setKey([], animation.now(), range.value / scale)),
            }
          : undefined
      }
    >
      <RangeControl {...range} />
    </Field>
  );
};

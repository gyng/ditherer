import { useMemo } from "react";
import type { ChainEditor } from "components/ChainList/useChainEditor";
import { useCalmFilter } from "context/useFilter";
import { AnimationContext, FilterControls, type Animation } from "@src/ui/controls";
import type { ChainEntry } from "reducers/filters";
import { STRENGTH, withKeys } from "utils/keyframes";
import { isLiveVideo } from "utils/liveVideo";
import { MixControls } from "./MixControls";
import { PictureHandles } from "./PictureHandles";

/** All there is to set about a filter in the chain. */
export const EntrySettings = ({ entry, editor }: { entry: ChainEntry; editor: ChainEditor }) => {
  const { state, actions } = useCalmFilter();
  const { video } = state;
  const { id, keys, mix, displayName } = entry;
  const animation = useMemo<Animation | null>(
    () =>
      video && !isLiveVideo(video)
        ? {
            now: () => video.currentTime,
            keysOf: (name) => keys?.[name],
            setKeys: (name, next) => actions.chainSetKeys(id, withKeys(keys, name, next)),
          }
        : null,
    [video, keys, id, actions],
  );
  return (
    <AnimationContext value={animation}>
      <PictureHandles entry={entry} />
      <FilterControls key={displayName} inputCanvas={editor.inputCanvas} />
      <MixControls
        mix={mix}
        animated={Boolean(animation && keys?.[STRENGTH])}
        onChange={(next) => editor.setMix(id, next)}
      />
    </AnimationContext>
  );
};

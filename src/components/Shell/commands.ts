import {
  webGPUAcceleration,
  fadeFilterChanges,
  showArchivedFilters,
  showArchivedPalettes,
} from "@src/ui/editorSettings";
import type { Workspace, Picker } from "components/ChainColumn/workspace";
import { tabForCommand } from "./liveTabs";
import { slots } from "@src/live/looks";
import { ZOOM_STEP } from "./Readout";
import type { ZoomControl } from "./useZoom";
import { useMemo, useRef, useState } from "react";
import { webMCPOn } from "@src/webmcp";
import { CHANGES_URL, REPOSITORY_URL, webMCPLabel } from "./SettingsDialog";
import { useFilter } from "context/useFilter";
import {
  archivedFilters,
  filterList,
  glAvailable,
  SCALING_ALGORITHM_OPTIONS,
} from "@gyng/ditherer-filters";
import { adaptiveChoice } from "components/App/useAdaptiveQuality";
import type { ChainEditor } from "components/ChainList/useChainEditor";
import { THEMES } from "@src/ui/skin";
import { formatFrameRate } from "utils/frameTiming";
import { canCaptureScreen, canUseCamera, isLiveVideo } from "utils/liveVideo";
import { markEnd, markStart } from "utils/marks";
import { shortcutLabel, useShortcuts } from "utils/shortcuts";
import { useInstall } from "@src/pwa/install";
import type { Frames } from "components/LayerTools/useFrames";
import type { LayerTools } from "components/LayerTools/useLayerTools";
import type { ShellApp } from "./types";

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
/** Individual filters are available through search. */
export type CommandGroup = MenuGroup | "Filter";

export type Choice = { value: string; label: string };

export interface Command {
  id: string;
  group: CommandGroup;
  label: string;
  /** Current state, shown on the right. */
  value?: string | undefined;
  hint?: string;
  /** Extra words that should find this command. */
  keywords?: string;
  shortcut?: string;
  /** The same toggle can be shown as a switch in Settings. */
  checked?: boolean;
  disabled?: boolean;
  /** Found by search only, as it has a button or a place in another list. */
  searchOnly?: boolean;
  /** Runs and closes the menu, unless `stay` is set. */
  run?: () => void;
  hold?: () => () => void;
  stay?: boolean;
  /** Opens a list of choices instead of running. */
  choices?: { options: Choice[]; selected?: string; pick: (value: string) => void };
  /** Opens a slider instead of running. */
  range?: { value: number; min: number; max: number; step: number; set: (value: number) => void };
}

export type ShellView = "output" | "side";
export type ShellDialog =
  | "command-bar"
  | "looks"
  | "save"
  | "cycle"
  | "import"
  | "json"
  | "settings"
  | "theme"
  | "startup"
  | "about-agents"
  | "new-canvas"
  | "resize"
  | "drawings"
  | "batch"
  | "explore"
  | "pattern"
  | "inspect-colors"
  | "separations"
  | "shortcuts";

type Shell = {
  workspace: Workspace;
  panelOpen: boolean;
  togglePanel: () => void;
  setPreference: (key: keyof Workspace, on: boolean) => void;
  pick: (kind: keyof Picker) => void;
  app: ShellApp;
  editor: ChainEditor;
  view: ShellView;
  setView: (view: ShellView) => void;
  zoom: ZoomControl;
  tools: LayerTools;
  /** Takes a picture from the clipboard: onto the open one while drawing, or in its place. */
  paste: () => void;
  /** Copies what is selected. False if nothing is. */
  cropToSelection: () => void;
  peek: (held: boolean) => () => void;
  notice: (message: string) => void;
  frames: Frames;
  copyPiece: () => boolean;
  /** Shows the file at its own size. */
  actualSize: () => void;
  timings: boolean;
  setTimings: (on: boolean) => void;
  pictures: boolean;
  setPictures: (on: boolean) => void;
  openDialog: (dialog: ShellDialog) => void;
  showPanel: (panel: "filters" | "layers" | "history") => void;
  showLive: () => void;
  pickFile: () => void;
  /** With `another`, to a file that is chosen. */
  saveProjectFile: (another: boolean) => void;
  goToPicture: (by: -1 | 1) => void;
  exportProject: () => void;
  copyLink: () => void;
  copyImage: () => void;
  /** Through the apps of the device, where the browser can. */
  shareTo: { link?: () => void; image?: () => void };
  fitInput: () => void;
};

const DRAW_TOOLS = [
  ["move", "Move layer"],
  ["select", "Select"],
  ["brush", "Brush"],
  ["pencil", "Pencil"],
  ["area", "Filter brush"],
  ["eraser", "Eraser"],
  ["fill", "Fill"],
  ["line", "Line"],
  ["box", "Rectangle"],
  ["text", "Text"],
  ["sticker", "Stickers"],
] as const;
const onOff = (on: boolean) => (on ? "On" : "Off");
const times = (value: number) => `${Number(value.toFixed(2))}×`;

const RANDOM = "random";
const withRandom = (options: Choice[], pick: (value: string) => void, random: () => void) => ({
  options: [{ value: RANDOM, label: "Random" }, ...options],
  pick: (value: string) => (value === RANDOM ? random() : pick(value)),
});

export const useCommands = (shell: Shell): Command[] => {
  const { state, actions } = useFilter();
  const { app, editor, tools, frames } = shell;
  const { media, compare, canvas, history } = app;
  const liveOn = app.live?.active() ?? false;
  const { openLive } = app.audio;
  const showCommands = useMemo(
    () =>
      liveCommands(app.live, liveOn, (id) => {
        const tab = tabForCommand(id);
        if (!tab || app.live.output?.where === "here" || app.slideshow.open) return;
        openLive(tab);
      }),
    [app.live, liveOn, openLive, app.slideshow.open],
  );
  const [hasGL] = useState(glAvailable);
  const install = useInstall();
  const length = state.video?.duration ?? 0;
  const duration = Number.isFinite(length) ? length : 0;
  const now = () => state.video?.currentTime ?? 0;

  // There are hundreds, and a playing video comes through here with each frame.
  const addRef = useRef(editor.add);
  addRef.current = editor.add;
  const gpu = webGPUAcceleration.use();
  const archived = showArchivedFilters.use();
  const palettes = showArchivedPalettes.use();
  const fade = fadeFilterChanges.use();
  const filters = useMemo<Command[]>(
    () =>
      (archived ? [...filterList, ...archivedFilters] : filterList).map((filter) => ({
        id: `filter:${filter.displayName}`,
        group: "Filter",
        label: filter.displayName,
        disabled: editor.isFull || Boolean(filter.filter.requiresGL && !hasGL),
        run: () => addRef.current(filter),
      })),
    [editor.isFull, hasGL, archived],
  );

  const toggle = (
    group: CommandGroup,
    id: string,
    label: string,
    on: boolean,
    set: (on: boolean) => void,
    hint?: string,
  ): Command => ({
    id,
    group,
    label,
    value: onOff(on),
    checked: on,
    stay: true,
    run: () => set(!on),
    ...(hint ? { hint } : {}),
  });

  const size = (image: { width: number; height: number } | null | undefined) =>
    image ? `${image.width} × ${image.height}` : "None";

  useShortcuts();
  const list: Command[] = [
    {
      id: "peek-step",
      group: "View",
      label: "Compare filter",
      hint: "Hold the shortcut over a filter or use the selected one. Shows the input and result together.",
      disabled: liveOn || !state.inputImage || editor.isEmpty,
      run: () => shell.peek(false),
      hold: () => shell.peek(true),
    },
    {
      id: "explore",
      group: "Looks",
      label: "Explore filters",
      keywords: "variations compare parameter settings snapshots A/B",
      disabled: liveOn || !state.inputCanvas,
      run: () => shell.openDialog("explore"),
    },
    {
      id: "looks",
      group: "Looks",
      label: "Browse looks",
      value: (editor.loadedSavedChain ?? editor.matchedPreset)?.name,
      keywords: "library presets filters gallery",
      run: () => shell.openDialog("looks"),
    },
    {
      id: "random-look",
      group: "Looks",
      label: "Random look",
      keywords: "preset shuffle",
      stay: true,
      run: editor.randomLook,
    },
    {
      id: "random-chain",
      group: "Looks",
      label: "Random chain",
      keywords: "filters shuffle",
      stay: true,
      run: editor.randomChain,
    },
    {
      id: "cycle",
      group: "Looks",
      label: "Cycle random chains",
      value: editor.cycleSeconds
        ? `Every ${Number(editor.cycleSeconds.toFixed(2))} s`
        : onOff(false),
      keywords: "auto interval",
      run: () => shell.openDialog("cycle"),
    },
    {
      id: "save-chain",
      group: "Looks",
      label: "Save as a look",
      keywords: "save chain preset create own",
      disabled: editor.isEmpty,
      run: () => shell.openDialog("save"),
    },
    {
      id: "saved",
      group: "Looks",
      label: "Saved looks",
      keywords: "chains own",
      value: String(editor.savedChains.length),
      disabled: editor.savedChains.length === 0,
      choices: {
        options: editor.savedChains.map(({ name }) => ({ value: name, label: name })),
        ...(editor.loadedSavedChain ? { selected: editor.loadedSavedChain.name } : {}),
        pick: editor.loadSavedChain,
      },
    },
    {
      id: "undo",
      group: "Edit",
      label: "Undo",
      disabled: !history.canUndo,
      stay: true,
      run: history.undo,
    },
    {
      id: "redo",
      group: "Edit",
      label: "Redo",
      disabled: !history.canRedo,
      stay: true,
      run: history.redo,
    },
    {
      id: "add-filter",
      group: "Edit",
      label: "Add filter",
      disabled: editor.isFull,
      run: () => shell.pick("add"),
    },
    {
      id: "replace-filter",
      group: "Edit",
      label: "Replace filter",
      disabled: editor.isEmpty,
      run: () => shell.pick("replace"),
    },
    {
      id: "search-settings",
      group: "Edit",
      label: "Search active filter settings",
      keywords: "parameters options find",
      disabled: editor.isEmpty || !Object.keys(editor.activeEntry?.filter.optionTypes ?? {}).length,
      run: () => shell.pick("search"),
    },
    {
      id: "add-branch",
      group: "Edit",
      label: "Add a branch",
      disabled: editor.isEmpty || editor.isFull || !!editor.activeEntry?.branch,
      run: () => shell.pick("branch"),
    },
    {
      id: "copy-branch",
      group: "Edit",
      searchOnly: true,
      label: "Copy branch",
      disabled: !editor.activeEntry?.branch,
      run: () => editor.activeEntry && editor.copyBranch(editor.activeEntry.id),
    },
    {
      id: "randomize-filter",
      group: "Edit",
      searchOnly: true,
      label: "Randomize filter settings",
      disabled: editor.isEmpty,
      run: () => editor.activeEntry && editor.reroll(editor.activeEntry.id),
    },
    {
      id: "duplicate-filter",
      group: "Edit",
      label: "Duplicate filter",
      disabled: editor.isEmpty || editor.isFull,
      run: () => editor.activeEntry && editor.duplicate(editor.activeEntry.id),
    },
    {
      id: "reset-filter",
      group: "Edit",
      label: "Reset filter",
      disabled: editor.isEmpty,
      run: () => editor.activeEntry && editor.reset(editor.activeEntry.id),
    },
    {
      id: "copy-filter",
      group: "Edit",
      label: "Copy filter",
      keywords: "clipboard chain step",
      disabled: editor.isEmpty,
      run: () => editor.activeEntry && editor.copy(editor.activeEntry.id),
    },
    {
      id: "copy-filters",
      group: "Edit",
      searchOnly: true,
      label: "Copy all filters",
      keywords: "clipboard chain",
      disabled: editor.isEmpty,
      run: editor.copyAll,
    },
    {
      id: "paste-filter",
      group: "Edit",
      label: editor.copied ? `Paste ${editor.copied.label}` : "Paste filter",
      keywords: "clipboard chain filter",
      disabled: !editor.canPaste,
      run: () => editor.paste(),
    },
    {
      id: "clear",
      group: "Edit",
      searchOnly: true,
      label: "Clear chain",
      keywords: "remove all reset",
      disabled: editor.isEmpty,
      run: editor.clear,
    },

    {
      id: "new-canvas",
      group: "File",
      label: "New canvas",
      keywords: "blank empty draw paint pixel art create",
      run: () => shell.openDialog("new-canvas"),
    },
    {
      id: "draw",
      group: "Edit",
      label: "Paint and text",
      keywords: "draw brush eraser layers write caption shape line",
      value: tools.open ? "On" : "Off",
      disabled: !state.inputImage || canvas.fullscreen,
      run: () => tools.setOpen(!tools.open),
    },
    {
      id: "resize",
      group: "Edit",
      label: "Crop or resize",
      keywords: "canvas size trim extend scale dimensions width height",
      disabled: !state.inputImage || Boolean(state.video),
      run: () => shell.openDialog("resize"),
    },
    {
      id: "crop-selection",
      group: "Edit",
      searchOnly: true,
      label: "Crop to selection",
      disabled: !tools.open || !tools.selection || Boolean(state.video),
      run: shell.cropToSelection,
    },
    {
      id: "open",
      group: "File",
      label: state.inputImage ? "Replace file" : "Open file",
      value: media.filename ?? undefined,
      keywords: "source load upload image video",
      run: shell.pickFile,
    },
    {
      id: "paste",
      group: "File",
      label: tools.open && state.inputImage ? "Paste picture as a layer" : "Paste picture",
      keywords: "clipboard image",
      run: shell.paste,
    },
    {
      id: "drawings",
      group: "File",
      label: "Projects",
      value: media.drawings.title ?? undefined,
      keywords:
        "save name open recent drawings autosave restore reopen last kept library filters configurations looks brushes palettes Live sets",
      run: () => shell.openDialog("drawings"),
    },
    ...(media.drawings.title === null
      ? []
      : [
          {
            id: "picture-previous",
            group: "File" as const,
            searchOnly: true,
            label: "Previous picture",
            keywords: "project strip",
            run: () => shell.goToPicture(-1),
          },
          {
            id: "picture-next",
            group: "File" as const,
            searchOnly: true,
            label: "Next picture",
            keywords: "project strip",
            run: () => shell.goToPicture(1),
          },
          {
            id: "project-close",
            group: "File" as const,
            label: "Close project",
            keywords: "leave end workspace",
            run: () => void media.drawings.closeProject(),
          },
          {
            id: "project-pictures",
            group: "Share" as const,
            label: "Export all pictures",
            keywords: "project zip many",
            run: shell.exportProject,
          },
        ]),
    {
      id: "project-file",
      group: "File",
      label: media.drawings.fileName ? "Save project" : "Save project to a file",
      value: media.drawings.fileName ?? undefined,
      keywords: "download backup export picture layers filters file",
      disabled: !state.inputImage,
      run: () => shell.saveProjectFile(false),
    },
    ...(media.drawings.fileName
      ? [
          {
            id: "project-file-as",
            group: "File" as const,
            label: "Save project as",
            keywords: "copy another file",
            run: () => shell.saveProjectFile(true),
          },
        ]
      : []),
    ...(isLiveVideo(state.video)
      ? [
          {
            id: "live-stop",
            group: "File" as const,
            label: media.camera ? "Take photo" : "Stop screen capture",
            keywords: "live share end camera freeze still",
            run: media.stopLive,
          },
        ]
      : []),
    ...(media.camera
      ? [
          toggle(
            "File",
            "camera-mirror",
            "Mirror the camera",
            media.camera.mirrored,
            media.mirrorCamera,
          ),
          ...(media.camera.canSwitch
            ? [
                {
                  id: "camera-switch",
                  group: "File" as const,
                  label: "Switch camera",
                  keywords: "front back rear selfie",
                  run: media.switchCamera,
                },
              ]
            : []),
        ]
      : []),
    {
      id: "camera",
      group: "File",
      label: "Use the camera",
      keywords: "webcam phone selfie live photo video",
      disabled: !canUseCamera() || Boolean(media.camera),
      run: media.startCamera,
    },
    {
      id: "live",
      group: "File",
      label: "Capture screen or window",
      keywords: "live share desktop tab display record stream",
      disabled: !canCaptureScreen(),
      run: media.captureLive,
    },
    {
      id: "example-image",
      group: "File",
      label: "Example image",
      choices: withRandom(media.images, media.loadImage, media.randomImage),
    },
    {
      id: "example-video",
      group: "File",
      label: "Example video",
      choices: withRandom(media.videos, media.loadVideo, media.randomVideo),
    },
    {
      id: "random-image",
      group: "File",
      searchOnly: true,
      label: "Random example image",
      stay: true,
      run: media.randomImage,
    },
    {
      id: "random-video",
      group: "File",
      searchOnly: true,
      label: "Random example video",
      stay: true,
      run: media.randomVideo,
    },
    {
      id: "mark-start",
      group: "File",
      searchOnly: true,
      label: "Set start here",
      keywords: "mark in from range trim export video",
      disabled: !duration,
      run: () => app.video.setMarks((marks) => markStart(marks, now(), duration)),
    },
    {
      id: "mark-end",
      group: "File",
      searchOnly: true,
      label: "Set end here",
      keywords: "mark out to range trim export video",
      disabled: !duration,
      run: () => app.video.setMarks((marks) => markEnd(marks, now(), duration)),
    },
    {
      id: "clear-marks",
      group: "File",
      searchOnly: true,
      label: "Clear marks",
      keywords: "start end range trim export video",
      disabled: !app.video.marks,
      run: () => app.video.setMarks(null),
    },
    {
      id: "input-scale",
      group: "Processing",
      label: "Input scale",
      value: times(state.scale),
      keywords: "size resolution pixels performance slow",
      hint: "Resizes the source before filtering. Smaller is faster.",
      range: { value: state.scale, min: 0.05, max: 16, step: 0.05, set: actions.setScale },
    },
    {
      id: "output-scale",
      group: "Processing",
      label: "Output scale",
      value: times(state.outputScale),
      hint: "Resizes the result. Exports use this size.",
      range: {
        value: state.outputScale,
        min: 0.05,
        max: 16,
        step: 0.05,
        set: actions.setOutputScale,
      },
    },
    {
      id: "scaling",
      group: "Processing",
      label: "Scaling",
      value: SCALING_ALGORITHM_OPTIONS.options.find(
        (option) => option.value === state.scalingAlgorithm,
      )?.name,
      keywords: "smooth pixelated algorithm",
      choices: {
        options: SCALING_ALGORITHM_OPTIONS.options.map((option) => ({
          value: String(option.value),
          label: option.name ?? String(option.value),
        })),
        selected: state.scalingAlgorithm,
        pick: actions.setScalingAlgorithm,
      },
    },
    {
      id: "adaptive",
      group: "Processing",
      label: "Auto resolution",
      value: app.adaptive.settings.on ? `${app.adaptive.settings.fps} fps` : "Off",
      keywords: "adaptive quality performance slow frame rate target speed video smooth",
      hint: "Lowers the resolution of slow filters when a playing video cannot keep up.",
      choices: adaptiveChoice(app.adaptive),
    },
    {
      id: "fit-input",
      group: "Processing",
      label: "Fit input to screen",
      disabled: !state.inputImage,
      run: shell.fitInput,
    },
    toggle(
      "Processing",
      "keep-width",
      "Keep width for new files",
      media.keepWidth,
      media.setKeepWidth,
      "New files load at the current input width.",
    ),
    toggle(
      "Processing",
      "grayscale",
      "Grayscale",
      state.convertGrayscale,
      actions.setConvertGrayscale,
      "Removes color before the chain runs.",
    ),
    toggle(
      "Processing",
      "gamma",
      "Gamma-correct",
      state.linearize,
      actions.setLinearize,
      "Use linear light in supported filters and perceptual brightness in Grayscale.",
    ),
    ...[false, true].map((keepHue): Command => ({
      id: keepHue ? "map-hue" : "map-gamut",
      group: "Processing",
      label: keepHue ? "Preserve hue in sRGB" : "Map wide gamut to sRGB",
      keywords: "display p3 colour color saturation clipping profile",
      hint: keepHue
        ? "Reduce Display P3 saturation at constant OKLab hue and lightness. Undo restores the original still."
        : "Compress saturated colors on the original still before filtering. Replaces the source and keeps layers. Undo to restore.",
      disabled: !state.inputImage || Boolean(state.video || media.loading || liveOn),
      run: () => {
        shell.notice("Checking wide-gamut colors…");
        void media.mapGamut(keepHue).then(
          ({ count }) =>
            shell.notice(
              count
                ? "Mapped " + count.toLocaleString() + " pixels to sRGB"
                : "No colors outside sRGB found",
            ),
          (error) => {
            if (error?.name !== "AbortError")
              shell.notice(error instanceof Error ? error.message : "Could not map this picture");
          },
        );
      },
    })),
    {
      id: "output-to-input",
      group: "File",
      label: "Use result as source",
      keywords: "copy output to input bake",
      disabled: !state.outputImage,
      run: media.copyOutputToInput,
    },

    toggle("View", "compare", "Compare", compare.enabled, (on) => {
      compare.setEnabled(on);
      compare.setOriginal(false);
      if (on) shell.setView("output");
    }),
    toggle("View", "side-by-side", "Side by side", shell.view === "side", (on) => {
      shell.setView(on ? "side" : "output");
      if (!on) return;
      compare.setEnabled(false);
      compare.setOriginal(false);
    }),
    ...(state.inputImage
      ? [toggle("View", "original", "Show original", compare.original, compare.setOriginal)]
      : []),
    ...(state.inputImage
      ? ([
          ["zoom-fit", "Zoom to fit", shell.zoom.fit],
          ["zoom-in", "Zoom in", () => shell.zoom.by(ZOOM_STEP)],
          ["zoom-out", "Zoom out", () => shell.zoom.by(1 / ZOOM_STEP)],
          ["zoom-actual", "Zoom to 100%", shell.actualSize],
        ] as const)
      : []
    ).map(([id, label, run]) => ({
      id,
      group: "View" as const,
      label,
      keywords: "magnify larger smaller size pan",
      searchOnly: true,
      stay: true,
      run,
    })),
    {
      id: "fullscreen",
      group: "View",
      label: "Fullscreen",
      run: () => canvas.enterFullscreen("contain"),
    },
    {
      id: "fullscreen-fill",
      group: "View",
      label: "Fullscreen, fill screen",
      keywords: "cover crop",
      run: () => canvas.enterFullscreen("cover"),
    },
    {
      id: "size-in",
      group: "Processing",
      label: "Input size",
      value: size(state.inputCanvas),
      disabled: true,
    },
    {
      id: "size-out",
      group: "Processing",
      label: "Result size",
      value: size(state.outputImage),
      disabled: true,
    },
    {
      id: "command-bar",
      group: "View",
      label: "Command bar",
      keywords: "palette search actions commands",
      run: () => shell.openDialog("command-bar"),
    },
    {
      id: "toggle-panel",
      group: "View",
      label: shell.panelOpen ? "Collapse panel" : "Expand panel",
      keywords: "hide show slide sidebar right tools filters restore",
      run: shell.togglePanel,
    },
    toggle("View", "filter-compact", "Compact workspace", shell.workspace.compact, (on) =>
      shell.setPreference("compact", on),
    ),
    toggle("View", "filter-numbers", "Show filter numbers", shell.workspace.numbers, (on) =>
      shell.setPreference("numbers", on),
    ),
    toggle(
      "View",
      "filter-eyes",
      "Always show filter visibility buttons",
      shell.workspace.eyes,
      (on) => shell.setPreference("eyes", on),
    ),
    toggle(
      "View",
      "filter-timings",
      "Show filter timings",
      shell.timings,
      shell.setTimings,
      "Shows the renderer and elapsed time beside each filter. Grouped filters share one time.",
    ),
    toggle(
      "View",
      "filter-pictures",
      "Pin all previews",
      shell.pictures,
      shell.setPictures,
      "Shows the image after each filter at its place on the line.",
    ),
    {
      id: "timing",
      group: "Processing",
      label: "Frame time",
      value:
        state.frameTime == null
          ? "None"
          : `${state.frameTime.toFixed(0)} ms, ${formatFrameRate(state.frameTime)}`,
      disabled: true,
    },

    {
      id: "audio-chain",
      group: "Audio & Live",
      label: "Audio mixer",
      keywords: "map mapping chain visualizer microphone bpm beat modulation midi controller knob",
      value: onOff(app.audio.chainMapped),
      run: app.audio.openChain,
    },
    {
      id: "audio-filter",
      group: "Audio & Live",
      label: editor.activeEntry
        ? `Audio mixer for ${editor.activeEntry.displayName}`
        : "Audio mixer for a filter",
      disabled: editor.isEmpty,
      run: () => editor.activeEntry && app.audio.openFilter(editor.activeEntry.id),
    },

    {
      id: "live-panel",
      group: "Audio & Live",
      label: "Live",
      keywords: "show vj projector output signals bpm automatic play lfo",
      run: shell.showLive,
    },
    ...showCommands,
    {
      id: "slideshow",
      group: "Audio & Live",
      label: "Slideshow",
      keywords: "screensaver fullscreen vj",
      run: app.slideshow.show,
    },

    {
      id: "link",
      group: "Share",
      label: "Copy link to filters",
      keywords: "url mixer share",
      hint: "Includes filters and Mixer settings. Save a project to include the picture and layers.",
      run: shell.copyLink,
    },
    {
      id: "copy-image",
      group: "Share",
      label: "Copy image",
      keywords: "clipboard result picture frame",
      disabled: !state.outputImage,
      run: () => {
        if (!shell.copyPiece()) shell.copyImage();
      },
    },
    ...(shell.shareTo.link
      ? [
          {
            id: "share-link",
            group: "Share" as const,
            label: "Send link",
            keywords: "share message mail app",
            run: shell.shareTo.link,
          },
        ]
      : []),
    ...(shell.shareTo.image
      ? [
          {
            id: "share-image",
            group: "Share" as const,
            label: "Send image",
            keywords: "share message mail app picture",
            disabled: !state.outputImage,
            run: shell.shareTo.image,
          },
        ]
      : []),
    {
      id: "export",
      group: "Share",
      label: "Export image or video",
      keywords: "save download gif",
      disabled: !state.outputImage,
      run: app.exporting.show,
    },
    {
      id: "batch",
      group: "Share",
      label: "Export many pictures",
      keywords: "batch bulk folder zip files",
      run: () => shell.openDialog("batch"),
    },
    {
      id: "inspect-colors",
      group: "Processing",
      label: "Palette inspector",
      keywords: "coverage colors counts usage",
      disabled: !state.outputImage,
      run: () => shell.openDialog("inspect-colors"),
    },
    {
      id: "pattern",
      group: "Share",
      label: "Counted pattern",
      keywords: "print cross stitch cross-stitch embroidery bead mosaic grid chart",
      disabled: !state.outputImage,
      run: () => shell.openDialog("pattern"),
    },
    {
      id: "separations",
      group: "Share",
      label: "Print separations",
      keywords: "riso risograph screen printing plates cmyk ink spot color",
      disabled: !state.outputImage,
      run: () => shell.openDialog("separations"),
    },
    {
      id: "export-json",
      group: "File",
      label: "Export project JSON",
      run: () => shell.openDialog("json"),
    },
    {
      id: "import-json",
      group: "File",
      label: "Import project JSON",
      run: () => shell.openDialog("import"),
    },

    {
      id: "startup-picture",
      group: "Settings",
      label: "Startup picture",
      keywords: "default image video upload initial blank canvas sample file",
      run: () => shell.openDialog("startup"),
    },
    {
      id: "settings",
      group: "Settings",
      label: "Settings",
      run: () => shell.openDialog("settings"),
    },
    {
      id: "theme",
      group: "Settings",
      label: "Theme",
      value: THEMES.find((theme) => theme.value === app.theme)?.label,
      keywords: `appearance palette color skin ${THEMES.map((theme) => theme.label).join(" ")}`,
      run: () => shell.openDialog("theme"),
    },
    ...(install
      ? [
          {
            id: "install",
            group: "Help" as const,
            label: "Install app",
            keywords: "pwa offline desktop home screen download",
            run: install,
          },
        ]
      : []),
    {
      id: "shortcuts",
      group: "Help",
      label: "Keyboard shortcuts",
      keywords: "keys bindings hotkeys",
      run: () => shell.openDialog("shortcuts"),
    },
    toggle(
      "Settings",
      "auto",
      "Apply automatically",
      state.realtimeFiltering,
      actions.setRealtimeFiltering,
    ),
    toggle(
      "Settings",
      "fade-filters",
      "Fade between filters",
      fade,
      fadeFilterChanges.set,
      "Dissolve the previous result when filters or looks change.",
    ),
    toggle(
      "Settings",
      "archive-palettes",
      "Show archived palettes",
      palettes,
      showArchivedPalettes.set,
    ),
    toggle(
      "Settings",
      "archive-filters",
      "Show archived filters",
      archived,
      showArchivedFilters.set,
    ),
    {
      id: "apply",
      group: "Processing",
      label: "Apply chain",
      keywords: "render run",
      run: app.apply,
    },
    toggle(
      "Settings",
      "wasm",
      "WASM acceleration",
      state.wasmAcceleration,
      actions.setWasmAcceleration,
    ),
    toggle(
      "Settings",
      "webgpu",
      "WebGPU acceleration",
      gpu,
      webGPUAcceleration.set,
      typeof navigator !== "undefined" && navigator.gpu
        ? "Use WebGPU when faster. Diffusion dots can shift during playback and in live captures. Turn off for the original scan."
        : "WebGPU is unavailable here. This preference applies when supported.",
    ),
    toggle(
      "Settings",
      "webgl",
      "WebGL acceleration",
      state.webglAcceleration,
      actions.setWebglAcceleration,
    ),
    {
      id: "agents",
      group: "Settings",
      label: "WebMCP",
      value: webMCPLabel(app.webMCPStatus),
      keywords: "agent tools",
      run: () => shell.openDialog("about-agents"),
    },
    {
      ...toggle(
        "Settings",
        "webmcp-toggle",
        "Toggle WebMCP",
        webMCPOn(app.webMCPStatus),
        app.setWebMCP,
      ),
      disabled: !app.webMCPStatus.supported,
    },
    {
      id: "changelog",
      group: "Help",
      label: "Changelog",
      keywords: "what’s new what's new changelog release notes updates changes",
      run: () => window.open(CHANGES_URL, "_blank", "noopener,noreferrer"),
    },
    {
      id: "github",
      group: "Help",
      label: "GitHub",
      keywords: "source code repository repo bugs issues",
      run: () => window.open(REPOSITORY_URL, "_blank", "noopener"),
    },

    ...DRAW_TOOLS.map(([tool, label]): Command => ({
      id: `tool-${tool}`,
      group: "Edit",
      searchOnly: true,
      label,
      keywords: "tool draw paint",
      disabled:
        !state.inputImage ||
        canvas.fullscreen ||
        (tool === "area" && !tools.canAddArea && !tools.areaId),
      run: () => tools.take(tool),
    })),
    {
      id: "select-all",
      group: "Edit",
      searchOnly: true,
      label: "Select all",
      disabled: !tools.open,
      run: tools.selectAll,
    },
    {
      id: "cut-piece",
      group: "Edit",
      searchOnly: true,
      label: "Cut selection",
      disabled: !tools.open || !(tools.selection ?? tools.piece),
      run: () => {
        if (shell.copyPiece()) tools.deletePiece();
      },
    },
    {
      id: "delete-piece",
      group: "Edit",
      searchOnly: true,
      label: "Delete selection",
      disabled: !tools.open || !tools.canDelete,
      run: tools.deletePiece,
    },
    {
      id: "smudge",
      group: "Edit",
      searchOnly: true,
      label: "Smudge",
      keywords: "brush blur mix paint",
      disabled: !state.inputImage || canvas.fullscreen,
      run: () => {
        tools.take("brush");
        tools.changeBrush({ tip: "smudge" });
      },
    },
    {
      id: "dither-brush",
      group: "Edit",
      searchOnly: true,
      label: "Dither brush",
      keywords: "pencil pattern bayer dots lines shade paint",
      disabled: !state.inputImage || canvas.fullscreen,
      run: () => {
        tools.take("pencil");
        tools.setPattern(tools.pattern ?? "bayer");
      },
    },
    {
      id: "brush-smaller",
      group: "Edit",
      searchOnly: true,
      label: "Smaller brush",
      disabled: !tools.open,
      stay: true,
      run: () => tools.resize(-1),
    },
    {
      id: "brush-larger",
      group: "Edit",
      searchOnly: true,
      label: "Larger brush",
      disabled: !tools.open,
      stay: true,
      run: () => tools.resize(1),
    },
    {
      id: "mirror",
      group: "Edit",
      searchOnly: true,
      label: "Mirror",
      keywords: "symmetry reflect draw",
      value: onOff(tools.mirror.across),
      disabled: !tools.open,
      stay: true,
      run: () => tools.setMirror({ ...tools.mirror, across: !tools.mirror.across }),
    },
    {
      id: "bling",
      group: "Edit",
      label: "Bling it",
      keywords: "blingee glitter stickers sparkle frame gif random",
      disabled: !state.inputImage || !tools.canBling,
      run: tools.blingIt,
    },
    {
      id: "animate",
      group: "Edit",
      label: "Animate frame by frame",
      keywords: "frames animation flipbook onion skin gif draw cel",
      value: onOff(Boolean(frames.animation)),
      // Over a video they can still be taken away.
      disabled: !frames.canStart && !frames.animation,
      run: () => {
        if (frames.animation) frames.end();
        else {
          frames.start();
          tools.setOpen(true);
        }
      },
    },
    ...(frames.animation && frames.canStart
      ? [
          ["frame-previous", "Previous frame", () => frames.go(frames.frame - 1)] as const,
          ["frame-next", "Next frame", () => frames.go(frames.frame + 1)] as const,
          ["play", frames.isPlaying ? "Stop playing" : "Play frames", frames.toggle] as const,
          ["frame-add", "Add frame", frames.add] as const,
        ].map(([id, label, run]): Command => ({
          id,
          group: "Edit",
          searchOnly: true,
          label,
          keywords: "animation",
          disabled: id === "frame-add" && frames.isFull,
          stay: true,
          run: () => void run(),
        }))
      : []),
    ...(state.video
      ? [
          ["play", app.video.paused ? "Play" : "Pause", app.video.toggle] as const,
          ...(isLiveVideo(state.video)
            ? []
            : ([
                ["frame-previous", "Previous frame", () => app.video.step(-1)],
                ["frame-next", "Next frame", () => app.video.step(1)],
                ["mute", state.videoVolume === 0 ? "Unmute" : "Mute", app.video.toggleMute],
              ] as const)),
        ].map(([id, label, run]): Command => ({
          id,
          group: "View",
          searchOnly: true,
          label,
          keywords: "video playback sound",
          stay: true,
          run: () => void run(),
        }))
      : []),
    {
      id: "filters-panel",
      group: "View",
      label: "Filters panel",
      run: () => shell.showPanel("filters"),
    },
    {
      id: "layers-panel",
      group: "View",
      label: "Layers panel",
      run: () => shell.showPanel("layers"),
    },
    {
      id: "history",
      group: "View",
      label: "History",
      keywords: "steps undo back",
      run: () => shell.showPanel("history"),
    },
    ...filters,
  ];
  return list.map((command) => {
    const shortcut = shortcutLabel(command.id);
    return shortcut ? { ...command, shortcut } : command;
  });
};

const liveCommands = (
  live: ShellApp["live"],
  active: boolean,
  navigate: (id: string) => void,
): Command[] => {
  const actions: [string, string, () => void][] = [
    ["window", "Open output", () => live.open()],
    ["fullscreen", "Fullscreen output", () => void live.output?.requestFullscreen()],
    ["start", "Start show", () => live.enable()],
    ["end", "End show", () => live.end()],
    ["close", "Close output", () => live.output?.close()],
    ["here", "Use this screen", () => live.open(true)],
    ["midi", "Connect or disconnect MIDI", () => live.midi(!live.midiOn)],
    ["surface", "Add projection surface", () => live.output?.projection.add()],
    ["undo-map", "Undo projection mapping", () => live.output?.projection.undo()],
    [
      "reset-map",
      "Reset projection mapping",
      () => {
        const map = live.output?.projection;
        if (map && !map.scan) map.edit([]);
      },
    ],
    ["section-next", "Next section", () => live.section("next")],
    ["section-previous", "Previous section", () => live.section("previous")],
    ["section-jump", "Jump to section", () => live.section(live.sectionTarget)],
    ["section-stop", "Stop setlist", () => live.section("stop")],
    ["section-check", "Check setlist", () => void live.inspectList()],
    ["learn-tempo", "Learn tempo on MIDI", () => live.learnTempo()],
    ["blackout", "Blackout", () => live.safety("blackout")],
    ["freeze", "Freeze", () => live.safety("freeze")],
    ["safe", "Safe look", () => live.safety("safe")],
    ["takeover", "Take over", () => live.safety("takeover")],
    ["reset-pads", "Replace stored pads", () => live.resetPads()],
    ["restore-pads", "Restore my pads", () => live.restorePads()],
    ["keep-set", "Keep this set", () => void live.keepSet()],
    ["hold", "Stop automatic play", () => live.cue({ action: "play", mode: "hold" })],
    [
      "rotate",
      "Play assigned pads every four bars",
      () =>
        live.cue({
          action: "play",
          mode: "rotate",
          every: 4,
          pool: slots.filter((n) => live.pads[n - 1]).map((pad) => ({ action: "pad", pad })),
        }),
    ],
    [
      "lfo",
      "Cycle level over four beats",
      () =>
        live.cue({ action: "lfo", signal: "level", shape: "sine", beats: 4, depth: 1, phase: 0 }),
    ],
    ["unlfo", "Remove level LFO", () => live.cue({ action: "unlfo", signal: "level" })],
    ["auto", "Follow source tempo", () => live.cue({ action: "auto" })],
    ["tap", "Tap tempo", () => live.cue({ action: "tap" })],
    [
      "clock",
      "Start or stop clock",
      () => live.cue({ action: live.show.running ? "stop" : "start" }),
    ],
    ["downbeat", "Downbeat", () => live.cue({ action: "downbeat" })],
    ["earlier", "Nudge back", () => live.cue({ action: "nudge", beats: -0.125 })],
    ["later", "Nudge ahead", () => live.cue({ action: "nudge", beats: 0.125 })],
    ["remember", "Set safe look", () => live.cue({ action: "remember" })],
    ["add", "Add file to live bin", () => live.pick("media")],
    ["camera", "Open live camera", () => void live.capture("camera")],
    ["screen", "Open live screen capture", () => void live.capture("screen")],
    ["save-set", "Save live set", () => void live.saveSet()],
    ["load-set", "Load live set", () => live.pick("set")],
    ["cut-A", "Cut to A", () => live.move(0)],
    ["cut-B", "Cut to B", () => live.move(1)],
    ["mix", "Auto mix", () => live.autoMix()],
    ["learn-fader", "Learn crossfader on MIDI", () => live.learnFader()],
    ...slots.map((n): [string, string, () => void] => [
      "cue-" + n,
      "Cue pad " + n + " to waiting deck",
      () => live.cueWaiting(n),
    ]),
    ["editor", "Return to editor picture", () => live.cue({ action: "editor" })],
    ...slots.map((n): [string, string, () => void] => [
      "pad-" + n,
      "Play pad " + n,
      () => live.trigger(n),
    ]),
  ];
  return actions.map(([id, label, run]) => ({
    id: "live-" + id,
    group: "Audio & Live",
    label,
    keywords: "live show",
    searchOnly: true,
    disabled:
      id === "reset-pads"
        ? !live.canResetPads
        : id === "start"
          ? active
          : !active &&
            ![
              "window",
              "here",
              "lfo",
              "unlfo",
              "auto",
              "tap",
              "midi",
              "learn-tempo",
              "clock",
              "downbeat",
              "earlier",
              "later",
            ].includes(id),
    run: () => {
      navigate(id);
      run();
    },
  }));
};

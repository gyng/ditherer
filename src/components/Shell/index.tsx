import { t, tMessage } from "@src/i18n";
import { readPreference } from "utils/preferences";
import useMediaQuery from "@src/hooks/useMediaQuery";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import type { DragEvent } from "react";
import { flushSync } from "react-dom";
import { useChainEditor } from "components/ChainList/useChainEditor";
import { HandleLayerContext } from "components/ChainColumn/PictureHandles";
import { ScaleEntry } from "./ScaleControl";
import { readWorkspace, type Picker, type Workspace } from "components/ChainColumn/workspace";
import { ChainColumn } from "components/ChainColumn";
import LooksBrowser from "components/LooksBrowser";
import SaveAs from "components/SaveAs";
import { useFilter } from "context/useFilter";
import { ProjectLibrary } from "./ProjectLibrary";
import { Icon, Button, Field, IconButton, Select } from "@src/ui";
import { CommandBar } from "./CommandMenu";
import { BarActions } from "./BarActions";
import { useCommands, type ShellDialog, type ShellView } from "./commands";
import {
  AgentsDialog,
  LiveDialog,
  MixerDialog,
  CopyDialog,
  CycleDialog,
  ImportDialog,
  SaveLookDialog,
  SlideshowDialog,
} from "./dialogs";
import { QualityButton } from "./QualityButton";
import { actualSize, Readout, type Shown } from "./Readout";
import { StartupPictureDialog } from "./StartupPictureDialog";
import { SettingsDialog, WebMCPSwitch, webMCPLabel } from "./SettingsDialog";
import { SeekBar } from "./SeekBar";
import { SourceMenu } from "./SourceMenu";
import { useLocalFiles } from "./useLocalFiles";
import { LayerTools } from "components/LayerTools";
import { LayersPanel } from "components/LayerTools/LayersPanel";
import { layerName } from "utils/layers";
import { useLayerTools } from "components/LayerTools/useLayerTools";
import { PanelMenu } from "./PanelMenu";
import type { Panel } from "./panels";
import { StepComparison } from "./StepComparison";
import { Stage } from "./Stage";
import { Transport } from "./Transport";
import { Wordmark } from "./Wordmark";
import type { ShellApp } from "./types";
import { onLayerImage } from "utils/layerImages";
import { imagesOf } from "utils/layers";
import { droppedHandle } from "utils/localFiles";
import { HistoryPanel } from "./HistoryPanel";
import { DrawingOffer, ProjectsDialog } from "./Drawings";
import { ProjectStrip } from "./ProjectStrip";
import { useProjectExport } from "./useProjectExport";
import { NewCanvasDialog } from "./NewCanvasDialog";
import { ResizeDialog } from "./ResizeDialog";
import { FrameStrip } from "components/LayerTools/FrameStrip";
import { useFrames } from "components/LayerTools/useFrames";
import { cutPicture, reframe } from "utils/reframe";
import { ShortcutsDialog } from "./ShortcutsDialog";
import { useDockBottom } from "./useDockBottom";
import { withKey } from "utils/shortcuts";
import { isTyping, useShortcutKeys } from "./useShortcutKeys";
import { withViewTransition } from "@src/ui/viewTransition";
import { useContextMenu } from "@src/ui";
import { canDrop, openDropped, readDrop, type Dropped } from "./droppedMedia";
import { useLaunchedFiles } from "@src/pwa/useLaunchedFiles";
import { useSlowed, useSteady, useSteadyTree } from "@src/hooks/useSteady";
import { StageMenu } from "./StageMenu";
import { useZoom } from "./useZoom";
import { useSlowStep } from "./useSlowStep";
import s from "./styles.module.css";

const ExploreDialog = lazy(() => import("./ExploreDialog"));
const BatchDialog = lazy(() =>
  import("./BatchDialog").then((module) => ({ default: module.BatchDialog })),
);
const SeparationsDialog = lazy(() =>
  import("./SeparationsDialog").then((module) => ({ default: module.SeparationsDialog })),
);
const PatternDialog = lazy(() => import("./PatternDialog"));

const NO_FILES: File[] = [];

const VIEW_KEY = "ditherer-view";
const TIMINGS_KEY = "ditherer-timings";
const PICTURES_KEY = "ditherer-pictures";
const canShare = typeof navigator.share === "function";
const canShareImages =
  canShare &&
  Boolean(navigator.canShare?.({ files: [new File([""], "ditherer.png", { type: "image/png" })] }));
const NOTICE_MS = 3000;

const Shell = ({ app }: { app: ShellApp }) => {
  const { state, actions, filterError } = useFilter();
  const editor = useChainEditor(app.live.active());
  const [noticed, setNoticed] = useState<{ notice: string | null }>({ notice: null });
  const setNotice = useCallback((notice: string | null) => setNoticed({ notice }), []);
  const tools = useLayerTools(state.inputImage, setNotice);
  const toolsRef = useRef(tools);
  toolsRef.current = tools;
  const { media, exporting, menu, canvas } = app;
  const [view, setView] = useState<ShellView>(() =>
    readPreference(VIEW_KEY) === "side" ? "side" : "output",
  );
  const [preferences, setPreferences] = useState(readWorkspace);
  const narrow = useMediaQuery("(max-width: 960px)");
  const workspace = useSteady({ ...preferences, compact: preferences.compact ?? !narrow });
  const setPreference = (key: keyof Workspace, on: boolean) =>
    setPreferences((previous) => ({ ...previous, [key]: on }));
  const pickerRef = useRef<Picker>(null);
  const [timings, setTimings] = useState(() => readPreference(TIMINGS_KEY) === "on");
  const [pictures, setPictures] = useState(() => readPreference(PICTURES_KEY) === "on");
  /** Several pictures that were dropped together. */
  const [batchFiles, setBatchFiles] = useState(NO_FILES);
  const [panel, setPanel] = useState<Exclude<Panel, "live" | "mixer">>("filters");
  const [collapsed, setCollapsed] = useState<Panel | "settings" | { filter: string } | null>(null);
  const [dialog, setDialog] = useState<ShellDialog | null>(null);
  useEffect(() => {
    // From the menu of the installed app's icon.
    const url = new URL(window.location.href);
    const start = ["new", "projects", "camera"].find((one) => url.searchParams.has(one));
    if (!start) return;
    url.searchParams.delete(start);
    history.replaceState(null, "", url);
    if (start === "camera") setStartsCamera(true);
    else setDialog(start === "new" ? "new-canvas" : "drawings");
  }, []);
  const [startsCamera, setStartsCamera] = useState(false);
  const hasPicture = Boolean(state.inputImage) && !media.loading;
  const { startCamera } = media;
  useEffect(() => {
    // The first picture would come after it, and take its place.
    if (!startsCamera || !hasPicture) return;
    setStartsCamera(false);
    startCamera();
  }, [startsCamera, hasPicture, startCamera]);
  const [looksQuery, setLooksQuery] = useState("");
  const [dropping, setDropping] = useState(false);
  const [handleLayer, setHandleLayer] = useState<HTMLElement | null>(null);
  const { notice } = noticed;
  /** Afresh each time, so that a message that comes again stays as long. */
  const [blockedLink, setBlockedLink] = useState<string | null>(null);
  const [menuStart, setMenuStart] = useState<string | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const fileButtonRef = useRef<HTMLButtonElement>(null);
  const spaceRef = useRef({ width: 0, height: 0 });

  useEffect(() => {
    try {
      localStorage.setItem(VIEW_KEY, view);
      localStorage.setItem("ditherer-workspace", JSON.stringify(preferences));
      localStorage.setItem(TIMINGS_KEY, timings ? "on" : "off");
      localStorage.setItem(PICTURES_KEY, pictures ? "on" : "off");
    } catch {
      // Without storage the choice lasts until the page closes.
    }
  }, [view, timings, pictures, preferences]);

  useEffect(() => {
    if (!noticed.notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [noticed]);

  useEffect(() => {
    if (canvas.fullscreenRefusals > 0) setNotice(t("This browser does not allow fullscreen"));
  }, [canvas.fullscreenRefusals]);

  // Leaving fullscreen drops focus, since what had it was outside.
  const wasFullscreenRef = useRef(false);
  useEffect(() => {
    if (wasFullscreenRef.current && !canvas.fullscreen && document.activeElement === document.body)
      menuButtonRef.current?.focus();
    wasFullscreenRef.current = canvas.fullscreen;
  }, [canvas.fullscreen]);

  const closeDialog = () => {
    setDialog(null);
    setLooksQuery("");
  };

  const copyLink = () => {
    const url = app.shareUrl();
    const copied = navigator.clipboard?.writeText(url) ?? Promise.reject(new Error("unavailable"));
    copied.then(
      () => setNotice(t("Link copied")),
      () => setBlockedLink(url),
    );
  };

  const copyImage = () =>
    app.exporting.copyImage().then(
      () => setNotice(t("Image copied")),
      () => setNotice(t("This browser could not copy the image")),
    );

  const share = (what: ShareData | Promise<ShareData>) =>
    Promise.resolve(what)
      .then((data) => navigator.share(data))
      .catch((error: unknown) => {
        // Closing the sheet is not a problem.
        if (error instanceof DOMException && error.name === "AbortError") return;
        setNotice(t("This browser could not share it"));
      });
  const shareImage = async () => ({
    files: [new File([await app.exporting.image()], "ditherer.png", { type: "image/png" })],
  });

  /** To the box around what is selected. */
  const cropToSelection = () => {
    const { inputImage: picture, layers } = state;
    if (!picture || !tools.selection) return;
    const sides = (axis: 0 | 1, most: number) => {
      const all = tools.selection!.filter((_, index) => index % 2 === axis);
      const low = Math.max(0, Math.round(Math.min(...all) * most));
      return [low, Math.min(most, Math.max(low + 1, Math.round(Math.max(...all) * most)))];
    };
    const [left, right] = sides(0, picture.width);
    const [top, bottom] = sides(1, picture.height);
    const frame = { left, top, width: right - left, height: bottom - top };
    tools.setSelection(null);
    media.replacePicture(cutPicture(picture, frame, null), reframe(layers, picture, frame));
  };

  // A link of the app itself is not something to open.
  const ownDragRef = useRef(false);
  const takesDrop = (event: DragEvent) => !ownDragRef.current && canDrop(event.dataTransfer);

  const stageMenu = useContextMenu<null>();
  const zoom = useZoom();
  const frames = useFrames();
  const openAny = (dropped: Dropped) =>
    void openDropped(dropped, {
      loadFile: media.loadFile,
      importState: actions.importState,
      openProject: media.drawings.openProjectFile,
      say: setNotice,
    });
  const files = useLocalFiles({
    drawings: media.drawings,
    open: (file, handle) => openAny({ file, handle }),
    pickOtherwise: () => media.fileInputRef.current?.click(),
    say: setNotice,
  });
  const projectExport = useProjectExport(app, setNotice);
  const picturesInputRef = useRef<HTMLInputElement>(null);
  const hasProject = media.drawings.title !== null;
  const addPictures = (chosen: File[]) => {
    const pictures = chosen.filter(({ type }) => /^(image|video)\//.test(type));
    if (pictures.length === 0) return setNotice(t("Only pictures and videos can be added"));
    void media.drawings.addPictures(pictures).then(({ added, failed }) => {
      if (failed > 0)
        setNotice(t("{failed} of {value} could not be added", { failed, value: added + failed }));
    });
  };
  const openMany = (pictures: File[]) => {
    if (hasProject) return addPictures(pictures);
    setBatchFiles(pictures);
    setDialog("batch");
  };
  useLaunchedFiles(hasPicture, (launched) => {
    const pictures = launched.flatMap(({ file }) => (file.type.startsWith("image/") ? file : []));
    if (pictures.length > 1) return openMany(pictures);
    openAny(launched[0]);
    if (launched[0].handle) files.remember(launched[0].handle);
  });
  const panelsRef = useDockBottom<HTMLElement>();
  const { audio } = app;
  const docked = audio.liveOpen || !!audio.editing;
  const shownPanel: Panel | null = audio.liveOpen
    ? "live"
    : audio.editing
      ? "mixer"
      : collapsed
        ? null
        : panel;
  const settingsOpen = dialog === "settings" || dialog === "theme";
  const panelOpen = shownPanel !== null || settingsOpen;
  const togglePanel = useSteady({
    toggle: () => {
      if (panelOpen) {
        setCollapsed(
          settingsOpen
            ? "settings"
            : audio.editing && audio.editing !== "chain"
              ? { filter: audio.editing.id }
              : shownPanel,
        );
        if (settingsOpen) closeDialog();
        if (docked) audio.close();
        return;
      }
      setCollapsed(null);
      if (collapsed === "settings") setDialog("settings");
      else if (collapsed === "live") audio.openLive();
      else if (collapsed === "mixer") audio.openChain(false);
      else if (
        collapsed &&
        typeof collapsed === "object" &&
        state.chain.some((entry) => entry.id === collapsed.filter)
      )
        audio.openFilter(collapsed.filter);
    },
  }).toggle;
  const openPanel = useSteady({
    open: (next: Panel) => {
      const covered = docked || settingsOpen;
      if (settingsOpen) closeDialog();
      if (docked) audio.close();
      if (next === "live") {
        if (!audio.liveOpen) audio.openLive();
        return;
      }
      if (next === "mixer") {
        if (!audio.editing) audio.openChain();
        return;
      }
      setCollapsed(!covered && next === shownPanel ? next : null);
      setPanel(next);
    },
  }).open;
  const [peek, setPeek] = useState<string | null>(null);
  const peekTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => clearTimeout(peekTimer.current), []);
  const commands = useSteadyTree(
    useCommands({
      peek: (held) => {
        clearTimeout(peekTimer.current);
        const hover = document.querySelector<HTMLElement>("[data-step-id]:hover")?.dataset.stepId;
        const id = hover ?? editor.activeEntry?.id;
        const stop = () => setPeek(null);
        if (!editor.chain.some((e) => e.id === id && e.enabled))
          setNotice(t("Choose an enabled filter"));
        else setPeek(id ?? null);
        if (!held) peekTimer.current = window.setTimeout(stop, 3000);
        return stop;
      },
      zoom,
      frames,
      actualSize: () => {
        if (state.inputImage && shown?.width) zoom.to(actualSize(state.inputImage, shown, zoom));
      },
      app,
      editor,
      view,
      setView: (next) => {
        if (next === view) return;
        withViewTransition(() => setView(next), {
          parts: [canvas.frame.current],
        });
      },
      workspace,
      panelOpen,
      togglePanel,
      setPreference,
      pick: (kind) => {
        if (shownPanel !== "filters" || settingsOpen) openPanel("filters");
        requestAnimationFrame(() => pickerRef.current?.[kind]());
      },
      timings,
      setTimings,
      pictures,
      setPictures,
      openDialog: setDialog,
      pickFile: files.pick,
      saveProjectFile: files.saveProject,
      goToPicture: (by) => {
        if (projectExport.progress) return setNotice(t("Wait until the pictures are exported"));
        const { pictures, openId, open } = media.drawings;
        const next = pictures[pictures.findIndex(({ id }) => id === openId) + by];
        if (next) void open(next.id);
      },
      exportProject: projectExport.start,
      showLive: () => openPanel("live"),
      showPanel: (next) => {
        if (shownPanel !== next || settingsOpen) openPanel(next);
      },
      tools,
      paste: () => {
        const read = navigator.clipboard?.read?.() ?? Promise.reject(new Error("unavailable"));
        read
          .then(async (items) => {
            for (const item of items) {
              const type = item.types.find((one) => one.startsWith("image/"));
              if (type) return takePicture(await item.getType(type));
            }
            setNotice(t("There is no picture on the clipboard"));
          })
          .catch(() => setNotice(t("This browser does not allow that. Use the paste shortcut")));
      },
      cropToSelection,
      notice: setNotice,
      copyPiece: () => {
        const canvas = tools.pieceToCopy();
        if (!canvas) return false;
        const blob = new Promise<Blob>((resolve, reject) =>
          canvas.toBlob((made) => (made ? resolve(made) : reject(new Error("no picture")))),
        );
        // Given as a promise, or Safari no longer takes it as an answer to the key.
        Promise.resolve()
          .then(() => navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]))
          .then(
            () => setNotice(t("Selection copied")),
            () => setNotice(t("This browser could not copy the selection")),
          );
        return true;
      },
      copyLink,
      copyImage,
      shareTo: {
        ...(canShare ? { link: () => share({ title: t("Ditherer"), url: app.shareUrl() }) } : {}),
        ...(canShareImages ? { image: () => share(shareImage()) } : {}),
      },
      fitInput: () => media.fitInput(spaceRef.current),
    }),
  );

  const drawing =
    Boolean(state.inputImage) &&
    !canvas.fullscreen &&
    (tools.open || (!collapsed && panel === "layers"));
  /** On the open picture while drawing on it, or in its place. */
  const takePicture = (blob: Blob) => {
    if (!drawing) {
      const kind = blob.type.split("/")[1] || "png";
      media.loadFile(
        blob instanceof File && blob.name
          ? blob
          : new File([blob], `pasted-image.${kind}`, { type: blob.type }),
      );
      return;
    }
    // The picture that comes brings its own layers.
    if (media.drawings.isOpening()) return setNotice(t("Paste again once the picture is open"));
    tools.addImage(blob).then(
      (added) => setNotice(added ? t("Added as a layer") : t("There is no room for more layers")),
      () => setNotice(t("Could not read that picture")),
    );
  };
  const takePictureRef = useRef(takePicture);
  takePictureRef.current = takePicture;
  useEffect(() => {
    if (!drawing) return;
    // Before the listener that opens it as a new picture.
    const onPaste = (event: ClipboardEvent) => {
      const file = [...(event.clipboardData?.files ?? [])].find(({ type }) =>
        type.startsWith("image/"),
      );
      // The text of a spreadsheet comes with a picture of itself.
      const hasText = event.clipboardData?.types.includes("text/plain");
      if (hasText && event.target instanceof HTMLElement && isTyping(event.target)) return;
      if (!file || document.querySelector('[data-part="dialog"][aria-modal="true"]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      takePictureRef.current(file);
    };
    window.addEventListener("paste", onPaste, true);
    return () => window.removeEventListener("paste", onPaste, true);
  }, [drawing]);

  useShortcutKeys(
    [...commands, { id: "menu", group: "Edit", label: t("Menu"), run: () => openMenu(true) }],
    app.live,
  );

  // The pictures of a project are read after its layers, which then need drawing again.
  useEffect(
    () =>
      onLayerImage((id) => {
        const { layers } = toolsRef.current;
        if (!imagesOf(layers).includes(id)) return;
        actions.setLayers(
          layers.map((layer) =>
            !imagesOf([layer]).includes(id)
              ? layer
              : // Painted layers are known by their list of strokes.
                "strokes" in layer
                ? { ...layer, strokes: [...layer.strokes] }
                : { ...layer },
          ),
        );
      }),
    [actions],
  );

  const openMenu = (open: boolean, start: string | null = null) => {
    setMenuStart(start);
    menu.setOpen(open);
  };

  const handleSpace = useCallback((space: { width: number; height: number }) => {
    spaceRef.current = space;
  }, []);

  const slow = app.slowFrames && Boolean(state.video);
  const slowStep = useSlowStep(slow, state.stepTimes);
  const canApply = app.needsApply || app.applying;
  // On phones, a message or an extra button takes the place of the tools.
  const crowded = Boolean(media.loading || notice || media.error || filterError || canApply);

  // Frames of a video come through here, and the column need not be drawn again for each.
  const slowedTimes = useSlowed(state.stepTimes, 250);
  const namesOf = (steps: typeof slowedTimes) => steps?.map((step) => step.name).join();
  const column = useSteady({
    editor: useSteady({ ...editor, preview: useSteady(editor.preview) }),
    // Those of another chain would sit beside the wrong names.
    stepTimes: namesOf(slowedTimes) === namesOf(state.stepTimes) ? slowedTimes : state.stepTimes,
    workspace,
    pickerRef,
    showTimings: timings,
    showPictures: pictures,
    onShowPictures: setPictures,
    slowStep: useSteady({ id: slowStep.id, ms: slowStep.ms, group: slowStep.group }),
    autoResolutions: app.adaptive.resolutions,
    onOpenAudio: app.audio.openFilter,
    onFindLooks: (filterName: string) => {
      setLooksQuery(filterName);
      setDialog("looks");
    },
    onSaveLook: () => setDialog("save"),
  });

  const bar = useSteady({
    commands,
    onExport: exporting.show,
    canExport: Boolean(state.outputImage),
    apply: app.applying ? "busy" : canApply ? "ready" : "none",
    onApply: app.apply,
    menuOpen: menu.open,
    onMenu: (open: boolean) => openMenu(open),
    menuStart,
  } as const);
  const areas = tools.layers.filter(({ kind }) => kind === "area");
  const steadyZoom = useSteady(zoom);
  const scales = useSteadyTree(
    commands.filter((command) => /^(input|output)-scale$/.test(command.id)),
  );
  const adaptive = useSteadyTree(app.adaptive);

  return (
    <HandleLayerContext value={handleLayer}>
      <div
        className={s.shell}
        // One that docks beside the picture needs the space of the column.
        data-panel={collapsed ? (panelOpen ? "docked" : "none") : panel}
        onDragStart={(event) => {
          // One that is stopped, as on the picture, never ends either.
          if (!event.defaultPrevented) ownDragRef.current = true;
        }}
        onDragEnd={() => {
          ownDragRef.current = false;
        }}
        onDragEnter={(event) => takesDrop(event) && setDropping(true)}
        onDragOver={(event) => {
          if (!takesDrop(event)) return;
          event.preventDefault();
          setDropping(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false);
        }}
        onDrop={(event) => {
          if (!takesDrop(event)) return;
          event.preventDefault();
          setDropping(false);
          const pictures = [...event.dataTransfer.files].filter(({ type }) =>
            (hasProject ? /^(image|video)\// : /^image\//).test(type),
          );
          if (pictures.length > 1) {
            openMany(pictures);
            return;
          }
          const dropped = readDrop(event.dataTransfer);
          if (!dropped) return;
          if ("url" in dropped) return openAny(dropped);
          void droppedHandle(event.dataTransfer, dropped.file).then((handle) => {
            openAny({ ...dropped, handle });
            if (handle) files.remember(handle);
          });
        }}
      >
        <main className={s.stage} data-part="stage" aria-label={t("Image")}>
          <Stage
            app={app}
            zoom={zoom}
            sideBySide={view === "side"}
            dropping={dropping}
            onOpen={files.pick}
            onSpace={handleSpace}
            onShown={setShown}
            onContextMenu={(event) => stageMenu.open(event, null)}
            tools={tools}
            handles={setHandleLayer}
          />
          {state.inputImage && !canvas.fullscreen ? (
            <LayerTools tools={tools} onCrop={state.video ? null : cropToSelection} />
          ) : null}
          {canvas.fullscreen ? null : <DrawingOffer drawings={media.drawings} />}
          {peek && !app.live?.active() && <StepComparison editor={editor} id={peek} />}
          <StageMenu menu={stageMenu} commands={commands} />
        </main>

        {/* Keep the inspector mounted while it slides out so search and scroll survive. */}
        <div className={s.columnSlot} inert={!!collapsed}>
          <aside
            key={panel}
            className={s.column}
            data-compact={
              (panel === "filters" && workspace.compact && !editor.isEmpty) || undefined
            }
            data-part="panel"
            aria-label={
              { layers: t("Layers"), history: t("History"), filters: t("Filters") }[panel]
            }
          >
            {panel === "history" ? (
              <HistoryPanel history={app.history} />
            ) : panel === "layers" ? (
              <LayersPanel
                tools={tools}
                chain={state.chain}
                picture={editor.inputCanvas}
                onAddPicture={takePicture}
                onOpenFilters={() => {
                  // The button that was pressed goes away with the list.
                  flushSync(() => setPanel("filters"));
                  panelsRef.current
                    ?.querySelector<HTMLElement>('[aria-expanded="true"]')
                    ?.focus({ preventScroll: true });
                }}
              />
            ) : (
              <>
                {areas.length > 0 ? (
                  <div className={s.areaChoice}>
                    <Field label={t("Filters of")}>
                      <Select
                        label={t("Filters of")}
                        value={tools.areaId ?? ""}
                        onChange={(id) => tools.choose(id || null)}
                        options={[
                          { value: "", label: t("The picture") },
                          ...areas.map((layer) => ({
                            value: layer.id,
                            label: layerName(layer, tools.layers),
                            named: true,
                          })),
                        ]}
                      />
                    </Field>
                  </div>
                ) : null}
                <div className={s.quickScales}>
                  {scales.map(({ id, label, range, hint }) =>
                    range ? (
                      <span key={id} data-tip={hint}>
                        {id === "input-scale" ? t("Input") : t("Output")}
                        <ScaleEntry label={label + " multiplier"} {...range} />×
                      </span>
                    ) : null,
                  )}
                  <div className={s.viewButtons}>
                    {workspace.compact ? (
                      <IconButton
                        icon="picture"
                        label={t("Filter previews")}
                        tip={withKey(
                          pictures
                            ? t("Hide filter previews")
                            : t("Show a preview beside each filter"),
                          "filter-pictures",
                        )}
                        aria-pressed={pictures}
                        onClick={() => setPictures(!pictures)}
                      />
                    ) : null}
                    <IconButton
                      icon="compact"
                      label={t("Compact")}
                      tip={withKey(
                        workspace.compact
                          ? t("Turn off compact workspace")
                          : t("Use compact workspace"),
                        "filter-compact",
                      )}
                      aria-pressed={workspace.compact}
                      onClick={() => setPreference("compact", !workspace.compact)}
                    />
                  </div>
                </div>
                <ChainColumn {...column} />
              </>
            )}
          </aside>
        </div>
        <PanelMenu
          rootRef={panelsRef}
          open={shownPanel}
          onOpen={openPanel}
          expanded={panelOpen}
          onToggle={togglePanel}
        />

        {hasProject && !canvas.fullscreen ? (
          <div className={s.pictures}>
            <ProjectStrip
              drawings={media.drawings}
              exporting={projectExport}
              onAdd={() => picturesInputRef.current?.click()}
              say={setNotice}
            />
          </div>
        ) : null}
        <input
          ref={picturesInputRef}
          className={s.fileInput}
          type="file"
          accept="image/*,video/*"
          multiple
          aria-label={t("Pictures for the project")}
          onChange={(event) => {
            const chosen = [...(event.target.files ?? [])];
            event.target.value = "";
            if (chosen.length > 0) addPictures(chosen);
          }}
        />
        {state.video ? <Transport video={app.video} media={app.media} /> : null}
        {frames.animation && !state.video && state.inputImage && !canvas.fullscreen ? (
          <div className={s.frames}>
            <FrameStrip frames={frames} tools={tools} picture={state.inputImage} />
          </div>
        ) : null}

        <footer className={s.line} data-part="bar" data-crowded={crowded}>
          <Wordmark />
          <div className={s.history}>
            <IconButton
              icon="undo"
              label={t("Undo")}
              tip={withKey(t("Undo"), "undo")}
              className={s.quiet}
              disabled={!app.history.canUndo}
              onClick={app.history.undo}
            />
            <IconButton
              icon="redo"
              label={t("Redo")}
              tip={withKey(t("Redo"), "redo")}
              className={s.quiet}
              disabled={!app.history.canRedo}
              onClick={app.history.redo}
            />
          </div>
          <Button
            className={s.projects}
            aria-label={t("Projects")}
            data-tip={withKey(t("Projects"), "drawings")}
            onClick={() => setDialog("drawings")}
          >
            <Icon name="folder" />
            <span>{t("Projects")}</span>
          </Button>
          <SourceMenu
            commands={commands}
            files={files}
            name={media.filename}
            buttonRef={fileButtonRef}
          />
          {state.inputImage ? (
            <IconButton
              icon="picture"
              label={t("Show original")}
              tip={withKey(t("Show original"), "original")}
              className={s.showOriginal}
              aria-pressed={app.compare.original}
              onClick={() => app.compare.setOriginal(!app.compare.original)}
            />
          ) : null}
          {state.inputImage && shown?.width ? (
            <Readout source={state.inputImage} shown={shown} control={steadyZoom} />
          ) : null}
          {state.inputImage ? (
            <QualityButton
              scales={scales}
              video={state.video}
              adaptive={adaptive}
              editor={column.editor}
              slow={slow}
              slowTip={slowStep.tip}
              className={s.quality}
            />
          ) : null}
          <input
            id="imageLoader"
            ref={media.fileInputRef}
            className={s.fileInput}
            type="file"
            accept="image/*,video/*,.ditherer,.json"
            aria-label={t("Image, video or project file")}
            onChange={(event) => {
              const [file] = event.target.files ?? [];
              if (file) openAny({ file });
              event.target.value = "";
            }}
          />
          <span className={s.notice} role="status">
            {tMessage(notice ?? "") || (media.loading ? t("Loading…") : null)}
          </span>
          {filterError && !media.error && (
            <span className={s.notice} data-tone="error" role="alert">
              {tMessage(filterError)}
            </span>
          )}
          {media.error ? (
            <>
              <span
                className={s.notice}
                data-tone="error"
                role="alert"
                data-tip={media.error.detail}
              >
                {tMessage(media.error.message)}
              </span>
              <Button
                className={s.quiet}
                onClick={() => {
                  media.dismissError();
                  fileButtonRef.current?.focus();
                }}
              >
                {t("Dismiss")}
              </Button>
            </>
          ) : null}
          <BarActions {...bar} say={setNotice} menuButtonRef={menuButtonRef} />
        </footer>

        {dialog === "command-bar" && <CommandBar commands={commands} close={closeDialog} />}
        {dialog === "looks" ? (
          <LooksBrowser
            onClose={closeDialog}
            onLoadPreset={editor.loadPreset}
            onAddFilter={(entry) => editor.add(entry)}
            savedChains={editor.savedChains}
            onLoadSaved={editor.loadSavedChain}
            onDeleteSaved={editor.deleteSavedChain}
            initialQuery={looksQuery}
            previewSource={state.inputImage as HTMLCanvasElement | HTMLImageElement | null}
            previewVideo={state.video}
          />
        ) : null}
        {dialog === "save" ? (
          <SaveLookDialog editor={editor} onClose={closeDialog} say={setNotice} />
        ) : null}
        {dialog === "cycle" ? <CycleDialog editor={editor} onClose={closeDialog} /> : null}
        {dialog === "new-canvas" ? (
          <NewCanvasDialog
            color={tools.color}
            picture={state.inputImage}
            onClose={closeDialog}
            onCreate={({ keepFilters, ...canvasOf }) => {
              closeDialog();
              media.newCanvas(canvasOf);
              if (!keepFilters) editor.clear();
              tools.take(Math.max(canvasOf.width, canvasOf.height) <= 128 ? "pencil" : "brush");
            }}
          />
        ) : null}
        {dialog === "batch" ? (
          <Suspense fallback={null}>
            <BatchDialog
              files={batchFiles}
              hold={app.exporting.hold}
              onClose={() => {
                setBatchFiles(NO_FILES);
                closeDialog();
              }}
            />
          </Suspense>
        ) : null}
        {dialog === "explore" && (
          <Suspense fallback={null}>
            <ExploreDialog projectKey={media.drawings.projectKey} onClose={closeDialog} />
          </Suspense>
        )}
        {(dialog === "pattern" || dialog === "inspect-colors") && (
          <Suspense fallback={null}>
            <PatternDialog
              image={app.exporting.image}
              pattern={dialog === "pattern"}
              onClose={closeDialog}
            />
          </Suspense>
        )}
        {dialog === "separations" ? (
          <Suspense fallback={null}>
            <SeparationsDialog
              image={app.exporting.image}
              name={media.filename}
              onClose={closeDialog}
            />
          </Suspense>
        ) : null}
        {dialog === "resize" && state.inputImage ? (
          <ResizeDialog
            picture={state.inputImage}
            layers={state.layers}
            color={tools.color}
            onClose={closeDialog}
            onReplace={(picture, layers) => {
              closeDialog();
              media.replacePicture(picture, layers);
            }}
          />
        ) : null}
        {dialog === "drawings" ? (
          <ProjectsDialog
            drawings={media.drawings}
            canSave={Boolean(state.inputImage)}
            onOpenFile={() => {
              closeDialog();
              files.pick();
            }}
            onClose={closeDialog}
          >
            {media.drawings.projectKey && (
              <ProjectLibrary
                key={media.drawings.projectKey}
                projectKey={media.drawings.projectKey}
                editor={editor}
                tools={tools}
                showActive={app.live.active()}
                onUse={(layers) => {
                  closeDialog();
                  if (layers && shownPanel !== "layers") openPanel("layers");
                }}
              />
            )}
          </ProjectsDialog>
        ) : null}
        {dialog === "shortcuts" ? <ShortcutsDialog onClose={closeDialog} /> : null}
        {dialog === "import" ? <ImportDialog onClose={closeDialog} /> : null}
        {dialog === "json" ? (
          <CopyDialog
            title={t("Project JSON")}
            text={actions.exportState(state, { withLayers: true })}
            onClose={closeDialog}
          />
        ) : null}
        {dialog === "startup" ? <StartupPictureDialog onClose={closeDialog} /> : null}
        {settingsOpen ? (
          <SettingsDialog
            commands={commands}
            focusTheme={dialog === "theme"}
            app={app}
            onAbout={() => setDialog("about-agents")}
            onStartup={() => setDialog("startup")}
            onShortcuts={() => setDialog("shortcuts")}
            onClose={closeDialog}
          />
        ) : null}
        {dialog === "about-agents" ? (
          <AgentsDialog status={app.webMCPStatus} onClose={closeDialog} />
        ) : null}
        {blockedLink ? (
          <CopyDialog title={t("Link")} text={blockedLink} onClose={() => setBlockedLink(null)} />
        ) : null}
        {app.audio.editing && !app.slideshow.open ? (
          <MixerDialog live={app.live} audio={audio} editor={editor} />
        ) : null}
        {audio.liveOpen && !app.slideshow.open ? (
          <LiveDialog
            agentWarning={
              ["partial", "error"].includes(app.webMCPStatus.phase)
                ? t("WebMCP · {webMCPLabel}", { webMCPLabel: webMCPLabel(app.webMCPStatus) })
                : ""
            }
            agents={<WebMCPSwitch live app={app} onAbout={() => setDialog("about-agents")} />}
            live={app.live}
            audio={app.audio}
          />
        ) : null}
        {app.slideshow.open ? (
          <SlideshowDialog
            live={app.live}
            slideshow={app.slideshow}
            adaptive={app.adaptive}
            source={state.inputImage as HTMLCanvasElement | HTMLImageElement | null}
            video={state.video}
          />
        ) : null}
        {exporting.open ? (
          <SaveAs
            outputCanvasRef={app.canvas.outputRef}
            onClose={exporting.close}
            marks={app.video.marks}
            setMarks={app.video.setMarks}
            renderSeekBar={(disabled) => <SeekBar video={app.video} disabled={disabled} />}
          />
        ) : null}
      </div>
    </HandleLayerContext>
  );
};

export default Shell;

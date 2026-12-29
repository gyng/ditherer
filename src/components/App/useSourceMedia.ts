import { readStartupPicture } from "utils/startupPicture";
import { pictureFrame } from "utils/pictureFrames";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import { getScaleForMaxWidth } from "context/autoScale";
import type { FilterActions, FilterState } from "context/filterContextValue";
import {
  captureScreen,
  hasMoreCameras,
  nextCamera,
  isLiveVideo,
  openCamera,
  type Facing,
} from "utils/liveVideo";
import type { Layer } from "utils/layers";
import { mediaSize, videoSize } from "utils/decodeMedia";
import { parseSharedTestMedia } from "utils/testMediaShare";
import {
  basename,
  cloneImageToCanvas,
  DEFAULT_TEST_IMAGE_ASSET,
  DEFAULT_TEST_VIDEO_ASSET,
  pickRandomDifferent,
  syncSharedTestMediaUrl,
  TEST_IMAGE_ASSETS,
  TEST_VIDEO_ASSETS,
  testAssetUrl,
} from "./bundledMedia";

/** What is being opened: a number for each choice, and how many are not done yet. */
export type Opening = { turn: number; busy: number };

type SourceMediaInputs = {
  state: FilterState;
  actions: FilterActions;
  /** The state as of the last render, for code that runs after a load. */
  latestRef: RefObject<{ state: FilterState }>;
  inputCanvasRef: RefObject<HTMLCanvasElement | null>;
  outputCanvasRef: RefObject<HTMLCanvasElement | null>;
  /** Waits for results at full quality, until the returned call. */
  holdQuality: () => Promise<() => void>;
  /** Clears the layers, also from the undo history. */
  forgetLayers: () => void;
  /** Undo goes back from this one to the open one. */
  notePicture: (picture: HTMLCanvasElement, gamut?: boolean) => void;
  /** Brings back what this tab was drawing. False if there is nothing. */
  restoreAtStart: () => Promise<boolean>;
  /** Another drawing begins. */
  startAnother: () => void;
  /** Whether a file becomes another picture of the open project. */
  joins: () => boolean;
  addPictures: (files: File[], keepsScale?: boolean) => Promise<{ added: number }>;
  openingRef: RefObject<Opening>;
  inputFilename: string | null;
  setInputFilename: Dispatch<SetStateAction<string | null>>;
};

/** A camera that is the picture now. */
export type OpenCamera = {
  stream: MediaStream;
  facing: Facing;
  deviceId: string | undefined;
  /** Whether the camera says where it looks, as those of phones do. */
  knowsFacing: boolean;
  /** Shown the other way around, as in a mirror. */
  mirrored: boolean;
  canSwitch: boolean;
};

/** Opens files, pasted images, bundled examples and the current result. */
export const useSourceMedia = ({
  state,
  actions,
  latestRef,
  inputCanvasRef,
  outputCanvasRef,
  holdQuality,
  forgetLayers,
  notePicture,
  restoreAtStart,
  startAnother,
  joins,
  addPictures,
  openingRef,
  inputFilename,
  setInputFilename,
}: SourceMediaInputs) => {
  const [preserveInputWidthOnNewMedia, setPreserveInputWidthOnNewMedia] = useState(false);

  const [inputLoadingLabel, setInputLoadingLabel] = useState<string | null>(null);

  const [inputLoadError, setInputLoadError] = useState<{
    message: string;
    detail: string;
  } | null>(null);

  const currentInputIsRandomTestVideoRef = useRef(false);

  const hasLoadedTestImageRef = useRef(false);

  const hasLoadedTestVideoRef = useRef(false);

  const hasAutoLoadedDefaultMediaRef = useRef(false);

  const initialSharedTestMediaRef = useRef(parseSharedTestMedia(window.location.search));

  const lastTestImageAssetRef = useRef<string | null>(null);

  const lastTestVideoAssetRef = useRef<string | null>(null);

  const imageAssetPromiseCacheRef = useRef<Map<string, Promise<HTMLImageElement>>>(new Map());

  const pendingLoadedMediaFilterRef = useRef(false);

  const restoreAtStartRef = useRef(restoreAtStart);
  restoreAtStartRef.current = restoreAtStart;

  /** Openings that are over, but whose picture and name may not both be drawn yet. */
  const settlingRef = useRef(0);
  const [opened, setOpened] = useState(0);
  useEffect(() => {
    // Whoever saves takes both from what was drawn last.
    openingRef.current.busy -= settlingRef.current;
    settlingRef.current = 0;
  }, [opened, openingRef]);
  const withInputLoading = useCallback(
    async (
      label: string,
      /** With `claim` one that began without a number takes it, unless something came between. */
      loader: (isLatest: () => boolean, claim: () => boolean) => Promise<void> | void,
      message: string | null = "Could not open that file",
      /** Not for what a slideshow opens, or before people have allowed a camera. */
      takesTurn = true,
    ) => {
      const opening = openingRef.current;
      if (takesTurn) opening.turn += 1;
      let { turn } = opening;
      // Files take different times to open, and the one chosen last has to win.
      const isLatest = () => opening.turn === turn;
      const claim = () => {
        if (!isLatest()) return false;
        opening.turn += 1;
        ({ turn } = opening);
        return true;
      };
      opening.busy += 1;
      setInputLoadError(null);
      setInputLoadingLabel(label);
      try {
        await loader(isLatest, claim);
      } catch (error) {
        const isMeant = takesTurn ? isLatest() : true;
        if (!isMeant || (error instanceof DOMException && error.name === "AbortError")) return;
        console.error("Failed to load input asset:", error);
        const detail =
          error instanceof Error ? error.message : "Failed to load the selected media.";
        setInputLoadError({ message: message ?? detail, detail });
      } finally {
        settlingRef.current += 1;
        setOpened((count) => count + 1);
        if (isLatest() || opening.busy === settlingRef.current) setInputLoadingLabel(null);
      }
    },
    [openingRef],
  );

  const queueLoadedMediaFilter = useCallback(() => {
    pictureFrame(() => {
      pictureFrame(() => {
        if (inputCanvasRef.current) {
          actions.filterImageAsync(inputCanvasRef.current);
        }
      });
    });
  }, [actions]);

  // After a new media source is loaded, run one filter pass once the first
  // input frame has reached the canvas, even if auto-apply is off.
  useEffect(() => {
    if (!pendingLoadedMediaFilterRef.current || !inputCanvasRef.current || !state.inputImage)
      return;
    pendingLoadedMediaFilterRef.current = false;
    queueLoadedMediaFilter();
  }, [queueLoadedMediaFilter, state.inputImage, state.time]);

  const loadImageAsset = useCallback((src: string) => {
    const cached = imageAssetPromiseCacheRef.current.get(src);
    if (cached) return cached;

    const promise = new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => {
        imageAssetPromiseCacheRef.current.delete(src);
        reject(new Error(`Failed to load image asset: ${src}`));
      };
      img.src = src;
    });

    imageAssetPromiseCacheRef.current.set(src, promise);
    return promise;
  }, []);

  const prefetchRandomImage = useCallback(
    (excludeSrc?: string | null) => {
      const src = pickRandomDifferent(TEST_IMAGE_ASSETS, excludeSrc ?? null);
      void loadImageAsset(src).catch(() => {});
    },
    [loadImageAsset],
  );

  const loadUserFile = useCallback(
    async (file?: File | null) => {
      if (!file) return;
      if (joins()) {
        const { turn } = openingRef.current;
        // Kept first, so that it is not lost if another is chosen before it is there.
        const { added } = await addPictures([file], preserveInputWidthOnNewMedia);
        // One without room there still opens, and one that is broken says so.
        if (added > 0 || openingRef.current.turn !== turn) return;
      }
      const label = file.type.startsWith("video/") ? "LOADING VIDEO" : "LOADING IMAGE";
      pendingLoadedMediaFilterRef.current = true;
      currentInputIsRandomTestVideoRef.current = false;
      void withInputLoading(label, async (isLatest) => {
        // One that does not open must not close the project that is open.
        if (latestRef.current.state.inputImage) await mediaSize(file);
        if (!isLatest()) return;
        // What was drawn on the last one stays in the list as it was.
        startAnother();
        await actions.loadMediaAsync(file, state.videoVolume, state.videoPlaybackRate, {
          preserveScale: preserveInputWidthOnNewMedia,
          hold: true,
        });
        setInputFilename(file.name);
        syncSharedTestMediaUrl(null);
      });
    },
    [
      actions,
      latestRef,
      startAnother,
      joins,
      addPictures,
      openingRef,
      preserveInputWidthOnNewMedia,
      state.videoPlaybackRate,
      state.videoVolume,
      withInputLoading,
    ],
  );

  /** Opens an empty picture. What was painted on the last one goes with it. */
  const newCanvas = useCallback(
    ({ width, height, color }: { width: number; height: number; color: string | null }) => {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (context && color) {
        context.fillStyle = color;
        context.fillRect(0, 0, width, height);
      }
      openingRef.current.turn += 1;
      startAnother();
      setInputLoadingLabel(null);
      setInputLoadError(null);
      pendingLoadedMediaFilterRef.current = true;
      currentInputIsRandomTestVideoRef.current = false;
      actions.cancelLoading();
      actions.loadImage(canvas);
      forgetLayers();
      actions.setScale(1);
      setInputFilename("Canvas");
      syncSharedTestMediaUrl(null);
    },
    [actions, forgetLayers, startAnother, openingRef],
  );

  /** Another picture in place of the open one, with the same drawing on it. */
  const replacePicture = useCallback(
    (picture: HTMLCanvasElement, layers: Layer[], gamut = false) => {
      notePicture(picture, gamut);
      pendingLoadedMediaFilterRef.current = true;
      actions.loadImage(picture);
      actions.setLayers(layers);
      // The address names the one before.
      syncSharedTestMediaUrl(null);
    },
    [actions, notePicture],
  );

  const mapping = useRef(false);
  const mapGamut = async (checkAccess?: () => void, keepHue = false) => {
    const { inputImage, video } = latestRef.current.state;
    if (video || !inputImage) throw new Error("Open a still image first.");
    if (mapping.current || openingRef.current.busy)
      throw new Error("Wait for the current picture to finish.");
    const turn = openingRef.current.turn;
    const check = () => {
      checkAccess?.();
      if (latestRef.current.state.inputImage !== inputImage || openingRef.current.turn !== turn)
        throw new DOMException("Picture changed", "AbortError");
    };
    mapping.current = true;
    try {
      const { mapWideGamut } = await import("utils/gamut");
      check();
      const { canvas, count, floating } = await mapWideGamut(inputImage, check, keepHue);
      check();
      if (count) replacePicture(canvas, latestRef.current.state.layers, true);
      return { count, floating };
    } finally {
      mapping.current = false;
    }
  };

  // Metadata alone leaves a video able to replace the picture after revocation.
  // Only cancel our own load, never one the person started in the meantime.
  const loadFile = useCallback(
    async (
      file: File,
      volume: number,
      rate: number,
      hold: boolean,
      isLatest: () => boolean,
      signal?: AbortSignal,
    ) => {
      signal?.throwIfAborted();
      const cancel = () => {
        if (isLatest()) actions.cancelLoading();
      };
      signal?.addEventListener("abort", cancel);
      try {
        await actions.loadMediaAsync(file, volume, rate, { hold, waitForFrame: Boolean(signal) });
      } finally {
        signal?.removeEventListener("abort", cancel);
      }
    },
    [actions],
  );

  /** The file under a drawing that comes back. */
  const reopenFile = useCallback(
    async (file: File, href: string, signal?: AbortSignal) => {
      pendingLoadedMediaFilterRef.current = true;
      currentInputIsRandomTestVideoRef.current = false;
      const { videoVolume, videoPlaybackRate } = latestRef.current.state;
      let isOpen = false;
      // Whoever brings the drawing back has taken the turn for it.
      await withInputLoading(
        "LOADING DRAWING",
        async (isLatest) => {
          await loadFile(file, videoVolume, videoPlaybackRate, true, isLatest, signal);
          setInputFilename(file.name);
          // A link names the picture that is open, and not the one from before.
          const shared = parseSharedTestMedia(new URL(href).search);
          if (shared) syncSharedTestMediaUrl(shared.kind, testAssetUrl(shared.kind, shared.file));
          else syncSharedTestMediaUrl(null);
          isOpen = true;
        },
        undefined,
        false,
      );
      // Or the drawing would be put on the picture from before.
      if (!isOpen) throw new Error("The picture under the drawing did not open");
    },
    [loadFile, latestRef, withInputLoading],
  );

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const clipboardData = event.clipboardData;
      if (!clipboardData) return;

      const items = Array.from(clipboardData.items || []);
      const imageItem = items.find((item) => item.type.startsWith("image/"));
      if (!imageItem) return;

      const target = event.target as HTMLElement | null;
      const isEditableTarget =
        !!target &&
        (target instanceof HTMLInputElement ||
          target instanceof HTMLTextAreaElement ||
          target instanceof HTMLSelectElement ||
          target.isContentEditable);

      // The text of a spreadsheet comes with a picture of itself.
      if (isEditableTarget && clipboardData.types.includes("text/plain")) return;

      const pastedFile = imageItem.getAsFile();
      if (!pastedFile) return;

      event.preventDefault();
      if (!isEditableTarget || pastedFile.size > 0) {
        loadUserFile(
          pastedFile.name
            ? pastedFile
            : new File([pastedFile], `pasted-image.${pastedFile.type.split("/")[1] || "png"}`, {
                type: pastedFile.type || "image/png",
              }),
        );
      }
    };

    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [loadUserFile]);

  const loadTestImageFromSrc = useCallback(
    (src: string) => {
      hasLoadedTestImageRef.current = true;
      lastTestImageAssetRef.current = src;
      pendingLoadedMediaFilterRef.current = true;
      currentInputIsRandomTestVideoRef.current = false;
      void withInputLoading("LOADING IMAGE", async (isLatest) => {
        const perfStart = performance.now();
        const hadCache = imageAssetPromiseCacheRef.current.has(src);
        const logPerf = (stage: string, extra: Record<string, unknown> = {}) => {
          const elapsedMs = Math.round(performance.now() - perfStart);
          console.info(`[perf][random-image-load] ${stage} +${elapsedMs}ms`, { src, ...extra });
        };
        logPerf("click", { cache: hadCache ? "hit" : "miss" });
        const img = await loadImageAsset(src);
        logPerf("image-ready", { width: img.naturalWidth, height: img.naturalHeight });
        if (!isLatest()) return;
        startAnother();
        actions.cancelLoading();
        actions.loadImage(cloneImageToCanvas(img));
        setInputFilename(basename(src));
        syncSharedTestMediaUrl("image", src);
        logPerf("loadImage-dispatched");
        queueLoadedMediaFilter();
        prefetchRandomImage(src);
      });
    },
    [actions, loadImageAsset, prefetchRandomImage, queueLoadedMediaFilter, withInputLoading],
  );

  const loadRandomTestImage = useCallback(() => {
    const src = hasLoadedTestImageRef.current
      ? pickRandomDifferent(TEST_IMAGE_ASSETS, lastTestImageAssetRef.current)
      : DEFAULT_TEST_IMAGE_ASSET;
    loadTestImageFromSrc(src);
  }, [loadTestImageFromSrc]);

  useEffect(() => {
    void loadImageAsset(DEFAULT_TEST_IMAGE_ASSET)
      .then(() => {
        prefetchRandomImage(DEFAULT_TEST_IMAGE_ASSET);
      })
      .catch(() => {});
  }, [loadImageAsset, prefetchRandomImage]);

  const loadTestVideoFromSrc = useCallback(
    (
      src: string,
      options?: { isRandomPick?: boolean; getMaxWidth?: () => number; fallback?: boolean },
    ) => {
      hasLoadedTestVideoRef.current = true;
      lastTestVideoAssetRef.current = src;
      pendingLoadedMediaFilterRef.current = true;
      currentInputIsRandomTestVideoRef.current = Boolean(options?.isRandomPick);
      const isSwap = Boolean(options?.getMaxWidth);
      const load = async (isLatest: () => boolean) => {
        if (!isSwap) {
          if (latestRef.current.state.inputImage) await videoSize(src);
          if (!isLatest()) return;
          startAnother();
        }
        const perfStart = performance.now();
        const logPerf = (stage: string, extra: Record<string, unknown> = {}) => {
          const elapsedMs = Math.round(performance.now() - perfStart);
          console.info(`[perf][random-video-load] ${stage} +${elapsedMs}ms`, { src, ...extra });
        };
        logPerf("click");
        await actions.loadVideoFromUrlAsync(src, state.videoVolume, state.videoPlaybackRate, {
          preserveScale: Boolean(options?.getMaxWidth) || preserveInputWidthOnNewMedia,
          // A slideshow gives a width, and must not stand still at each change.
          hold: !options?.getMaxWidth,
        });
        if (!isLatest()) return;
        setInputFilename(basename(src));
        // An automatic sample must not turn into an explicit choice on reload.
        if (!options?.fallback) syncSharedTestMediaUrl("video", src);
        if (options?.getMaxWidth) {
          const loadedVideo = latestRef.current.state.video;
          if (loadedVideo?.videoWidth) {
            actions.setScale(getScaleForMaxWidth(loadedVideo.videoWidth, options.getMaxWidth()));
          }
        }
        logPerf("loadVideoFromUrlAsync-resolved");
        queueLoadedMediaFilter();
      };
      return withInputLoading("LOADING VIDEO", load, undefined, !isSwap);
    },
    [
      actions,
      preserveInputWidthOnNewMedia,
      queueLoadedMediaFilter,
      state.videoPlaybackRate,
      state.videoVolume,
      withInputLoading,
    ],
  );

  useEffect(() => {
    if (hasAutoLoadedDefaultMediaRef.current) return;
    if (state.inputImage || state.video) return;
    hasAutoLoadedDefaultMediaRef.current = true;
    const loadFirst = () => {
      const sharedMedia = initialSharedTestMediaRef.current;
      if (sharedMedia?.kind === "image") {
        const src = testAssetUrl("image", sharedMedia.file);
        loadTestImageFromSrc(src);
        return;
      }
      const src =
        sharedMedia?.kind === "video"
          ? testAssetUrl("video", sharedMedia.file)
          : DEFAULT_TEST_VIDEO_ASSET;
      void loadTestVideoFromSrc(src, { fallback: !sharedMedia });
    };
    const { turn } = openingRef.current;
    const loadUnlessOpened = () => {
      if (openingRef.current.turn !== turn) return;
      if (initialSharedTestMediaRef.current) return loadFirst();
      void withInputLoading("LOADING PICTURE", async (isLatest) => {
        const picture = await readStartupPicture().catch(() => null);
        if (!isLatest()) return;
        if (!picture) return loadFirst();
        if (picture === "blank") return newCanvas({ width: 1080, height: 1080, color: "#ffffff" });
        startAnother();
        pendingLoadedMediaFilterRef.current = true;
        const { videoVolume, videoPlaybackRate } = latestRef.current.state;
        try {
          await loadFile(picture, videoVolume, videoPlaybackRate, true, isLatest);
          if (!isLatest()) return;
          setInputFilename(picture.name);
          queueLoadedMediaFilter();
        } catch {
          if (isLatest()) loadFirst();
        }
      });
    };
    void restoreAtStartRef.current().then((restored) => {
      if (!restored) loadUnlessOpened();
    }, loadUnlessOpened);
  }, [
    loadTestImageFromSrc,
    loadTestVideoFromSrc,
    openingRef,
    state.inputImage,
    state.video,
    withInputLoading,
    newCanvas,
    startAnother,
    loadFile,
    latestRef,
    setInputFilename,
    queueLoadedMediaFilter,
  ]);

  const loadRandomTestVideo = useCallback(() => {
    const src = hasLoadedTestVideoRef.current
      ? pickRandomDifferent(TEST_VIDEO_ASSETS, lastTestVideoAssetRef.current)
      : DEFAULT_TEST_VIDEO_ASSET;
    return loadTestVideoFromSrc(src, { isRandomPick: true });
  }, [loadTestVideoFromSrc]);

  const getNextRandomTestVideoSrc = useCallback((excludeSrc?: string | null) => {
    const previous = excludeSrc ?? lastTestVideoAssetRef.current;
    return hasLoadedTestVideoRef.current
      ? pickRandomDifferent(TEST_VIDEO_ASSETS, previous)
      : DEFAULT_TEST_VIDEO_ASSET;
  }, []);

  const [cameraInUse, setCamera] = useState<OpenCamera | null>(null);
  /** Shows a shared screen or a camera, and keeps its last picture when sharing ends. */
  const showLive = useCallback(
    async (
      stream: MediaStream,
      name: string,
      options?: { preserveScale?: boolean; camera?: Omit<OpenCamera, "stream"> | null },
    ) => {
      pendingLoadedMediaFilterRef.current = true;
      currentInputIsRandomTestVideoRef.current = false;
      const [track] = stream.getVideoTracks();
      track?.addEventListener(
        "ended",
        () => {
          const { video, inputImage } = latestRef.current.state;
          if (video?.srcObject !== stream || !inputImage) return;
          actions.loadImage(cloneImageToCanvas(inputImage));
          setInputFilename(`${name}, stopped`);
        },
        { once: true },
      );
      const { camera: from = null, ...rest } = options ?? {};
      setCamera(from && { ...from, stream });
      await actions.loadLiveAsync(stream, { ...rest, mirrored: from?.mirrored === true });
      setInputFilename(name);
      syncSharedTestMediaUrl(null);
    },
    [actions, latestRef],
  );

  const captureLive = () =>
    withInputLoading(
      "WAITING FOR A SCREEN",
      async (_isLatest, claim) => {
        const shared = await captureScreen();
        if (!shared) return;
        if (!claim()) {
          for (const track of shared.stream.getTracks()) track.stop();
          return;
        }
        startAnother();
        await showLive(shared.stream, shared.name, { preserveScale: preserveInputWidthOnNewMedia });
      },
      null,
      false,
    );

  /** The last picture stays, which makes a photo of what a camera saw. */
  const stopLive = () => {
    const { video, inputImage } = latestRef.current.state;
    if (!video?.srcObject || !inputImage) return;
    actions.loadImage(cloneImageToCanvas(inputImage));
    setInputFilename((name) => (camera ? "Photo" : `${name}, stopped`));
  };

  /** Null once something else is open. */
  const camera = cameraInUse && cameraInUse.stream === state.video?.srcObject ? cameraInUse : null;
  const showCamera = async (
    which: Facing | { deviceId: string },
    claim: () => boolean,
    isAnother = false,
  ) => {
    const { turn } = openingRef.current;
    const opened = await openCamera(which);
    const canSwitch =
      openingRef.current.turn === turn && (await hasMoreCameras().catch(() => false));
    if (!claim()) {
      for (const track of opened.stream.getTracks()) track.stop();
      return;
    }
    if (isAnother) startAnother();
    // As in a mirror, which people expect of a camera that looks at them.
    const mirrored = opened.facing === "user";
    await showLive(opened.stream, opened.name, {
      preserveScale: preserveInputWidthOnNewMedia,
      camera: {
        facing: opened.facing,
        deviceId: opened.deviceId,
        knowsFacing: opened.knowsFacing,
        mirrored,
        canSwitch,
      },
    });
  };
  const startCamera = () =>
    withInputLoading(
      "WAITING FOR THE CAMERA",
      (_isLatest, claim) => showCamera("user", claim, true),
      null,
      false,
    );
  const switchCamera = () =>
    withInputLoading(
      "WAITING FOR THE CAMERA",
      async (isLatest, claim) => {
        if (!camera) return;
        const { video } = latestRef.current.state;
        const { facing, deviceId, knowsFacing } = camera;
        const next = knowsFacing ? null : await nextCamera(deviceId);
        if (!isLatest()) return;
        // Phones have only one of them on at a time.
        if (isLiveVideo(video))
          for (const track of (video?.srcObject as MediaStream).getTracks()) track.stop();
        try {
          await showCamera(next ?? (facing === "user" ? "environment" : "user"), claim);
        } catch (error) {
          if (isLatest()) await showCamera(!knowsFacing && deviceId ? { deviceId } : facing, claim);
          throw error;
        }
      },
      null,
      false,
    );
  const mirrorCamera = () => {
    const { video } = latestRef.current.state;
    if (!camera || !video) return;
    (video as { __mirrored?: boolean }).__mirrored = !camera.mirrored;
    setCamera({ ...camera, mirrored: !camera.mirrored });
  };

  const copyOutputToInput = async () => {
    // For video sources: record the filtered output canvas for one full
    // loop of the source video, then load it back as a new video input.
    // This bakes the current filter chain into the video.
    if (state.video && outputCanvasRef.current) {
      const { turn } = openingRef.current;
      const release = await holdQuality();
      if (openingRef.current.turn !== turn) return release();
      let stream: MediaStream | null = null;
      try {
        const canvas = outputCanvasRef.current;
        stream = canvas.captureStream(30);
        // Pick a supported mime type
        const mimeCandidates = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];
        const mimeType =
          mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || "video/webm";
        const chunks: BlobPart[] = [];
        const recorder = new MediaRecorder(stream, { mimeType });
        recorder.ondataavailable = (e) => {
          if (e.data.size > 0) chunks.push(e.data);
        };
        recorder.onstop = () => {
          release();
          if (openingRef.current.turn !== turn) return;
          const blob = new Blob(chunks, { type: mimeType });
          const file = new File([blob], "filtered.webm", { type: mimeType });
          void withInputLoading("LOADING VIDEO", async (isLatest) => {
            // First, or what is saved last of the old one has the new picture.
            startAnother();
            // The recording already plays at the chosen speed.
            await actions.loadMediaAsync(file, state.videoVolume, 1);
            if (!isLatest()) return;
            actions.setInputPlaybackRate(1);
            // The new picture has them already.
            forgetLayers();
            setInputFilename(file.name);
            syncSharedTestMediaUrl(null);
          });
        };

        // Restart video from beginning so we capture a full loop
        const v = state.video;
        const wasPaused = v.paused;
        try {
          v.currentTime = 0;
        } catch {
          /* ignore */
        }
        if (wasPaused) await v.play();
        if (openingRef.current.turn !== turn) {
          stream.getTracks().forEach((track) => track.stop());
          return release();
        }

        const duration =
          isFinite(v.duration) && v.duration > 0 ? v.duration / (v.playbackRate || 1) : 5;
        recorder.start();
        window.setTimeout(
          () => {
            if (recorder.state !== "inactive") recorder.stop();
            stream?.getTracks().forEach((t: MediaStreamTrack) => t.stop());
          },
          duration * 1000 + 100,
        );
      } catch (error) {
        release();
        stream?.getTracks().forEach((track) => track.stop());
        console.error("Failed to record the result:", error);
        setInputLoadError({
          message: "Could not record the result",
          detail: error instanceof Error ? error.message : String(error),
        });
      }
      return;
    }

    // For static images: copy the current filtered frame
    if (outputCanvasRef.current) {
      void withInputLoading(
        "LOADING IMAGE",
        (isLatest) =>
          new Promise<void>((resolve, reject) => {
            const image = new Image();
            image.onload = () => {
              if (!isLatest()) return resolve();
              // Or what is still opening would come over it.
              actions.cancelLoading();
              syncSharedTestMediaUrl(null);
              // The drawing stays in the list with its layers.
              startAnother();
              actions.loadImage(image);
              forgetLayers();
              actions.setScale(1);
              setInputFilename("filtered-output.png");
              resolve();
            };
            image.onerror = () => reject(new Error("Failed to copy output image to input"));
            image.src = outputCanvasRef.current?.toDataURL("image/png") ?? "";
          }),
      );
    }
  };

  /** Like a file that a person opens, but fails with the reason. */
  const openForAgent = async (
    file: File,
    volume: number,
    playbackRate: number,
    signal?: AbortSignal,
  ) => {
    let failure: unknown = new Error("Something else was opened");
    await withInputLoading("LOADING FILE", async (isLatest) => {
      try {
        if (latestRef.current.state.inputImage) await mediaSize(file);
        if (!isLatest() || signal?.aborted) return;
        startAnother();
        await loadFile(file, volume, playbackRate, false, isLatest, signal);
        if (!isLatest()) return;
        setInputFilename(file.name);
        syncSharedTestMediaUrl(null);
        failure = null;
      } catch (error) {
        failure = error;
      }
    });
    if (failure) throw failure;
  };

  return {
    openForAgent,
    preserveInputWidthOnNewMedia,
    setPreserveInputWidthOnNewMedia,
    inputLoadingLabel,
    inputLoadError,
    setInputLoadError,
    inputFilename,
    setInputFilename,
    currentInputIsRandomTestVideoRef,
    lastTestImageAssetRef,
    lastTestVideoAssetRef,
    loadUserFile,
    loadTestImageFromSrc,
    loadRandomTestImage,
    loadTestVideoFromSrc,
    loadRandomTestVideo,
    getNextRandomTestVideoSrc,
    copyOutputToInput,
    mapGamut,
    newCanvas,
    replacePicture,
    reopenFile,
    showLive,
    captureLive,
    stopLive,
    camera,
    startCamera,
    switchCamera,
    mirrorCamera,
  };
};

export type SourceMedia = ReturnType<typeof useSourceMedia>;

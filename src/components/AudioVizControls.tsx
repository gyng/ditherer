import { t, tMessage, useLanguage } from "@src/i18n";
import { updateMixerSettings } from "utils/mixerSettings";
import { useSyncExternalStore, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  getAudioVizSnapshot,
  getAudioVizVideo,
  listAudioInputDevices,
  requestMicPermissionAndList,
  subscribeAudioViz,
  updateAudioVizChannel,
  type AudioVizChannel,
  type AudioVizSnapshot,
  type AudioVizSource,
} from "utils/audioVizBridge";
import { canHearVideo } from "utils/audioSources";
import AudioBeatStrip from "./AudioBeatStrip";
import AudioBpmReadout from "./AudioBpmReadout";

import { Button, Field, IconButton, Select, Switch } from "@src/ui";
import s from "./AudioVizControls.module.css";

const SOURCE_LABELS: Record<AudioVizSource, string> = {
  microphone: "Microphone",
  display: "Tab or system audio",
  video: "The open video",
  file: "Audio file",
  beat: "Steady beat",
};

const isFirefox = typeof navigator !== "undefined" && /firefox/i.test(navigator.userAgent);

/** Why there is no detected tempo, or null when there is nothing to explain. */
const tempoNotice = (snapshot: AudioVizSnapshot) => {
  if (!snapshot.enabled) return t("Audio is off. Turn it on to detect the tempo.");
  // The status line covers connecting and errors.
  if (snapshot.status !== "live") return null;
  if (snapshot.bpmOverride != null && snapshot.bpmOverride > 0) return null;
  if (snapshot.tempoStatus === "warmup") {
    const percent = Math.round(snapshot.tempoWarmupProgress * 100);
    return t("Listening, {percent}%. Detecting the tempo takes about 5 seconds of audio.", {
      percent,
    });
  }
  if (snapshot.tempoStatus === "silent") {
    return t("The audio is too quiet to detect a tempo. Turn it up or choose a louder source.");
  }
  if (snapshot.tempoStatus === "searching") return t("No steady beat found yet.");
  return null;
};

const useAudioVizControls = (channel: AudioVizChannel) => {
  const [snapshot, setSnapshot] = useState<AudioVizSnapshot>(() => getAudioVizSnapshot(channel));
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [requestingDevices, setRequestingDevices] = useState(false);
  const needsPermissionGrant =
    snapshot.source === "microphone" &&
    audioDevices.length > 0 &&
    audioDevices.every((device) => !device.deviceId);

  useEffect(
    () =>
      subscribeAudioViz((changedChannel) => {
        if (changedChannel === channel) {
          setSnapshot(getAudioVizSnapshot(channel));
        }
      }),
    [channel],
  );

  useEffect(() => {
    let cancelled = false;

    const refreshDevices = async () => {
      try {
        const devices = await listAudioInputDevices();
        if (!cancelled) {
          setAudioDevices(devices);
        }
      } catch {
        if (!cancelled) {
          setAudioDevices([]);
        }
      }
    };

    void refreshDevices();
    navigator.mediaDevices?.addEventListener?.("devicechange", refreshDevices);
    return () => {
      cancelled = true;
      navigator.mediaDevices?.removeEventListener?.("devicechange", refreshDevices);
    };
  }, []);

  useEffect(() => {
    if (snapshot.status !== "live" || snapshot.source !== "microphone") return;
    let cancelled = false;
    const hasLabelledStereoMix = audioDevices.some((device) => device.deviceId && device.label);
    if (hasLabelledStereoMix) return;
    (async () => {
      try {
        const devices = await listAudioInputDevices();
        if (!cancelled) setAudioDevices(devices);
      } catch {
        // ignore
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [snapshot.status, snapshot.source, audioDevices]);

  const levelPercent = Math.round(Math.min(1, Math.max(0, snapshot.rawMetrics.level)) * 100);
  const peakPercent = Math.round(Math.min(1, Math.max(0, snapshot.rawMetrics.peakDecay)) * 100);

  const language = useLanguage();
  const statusText = useMemo(() => {
    if (snapshot.status === "error" && snapshot.error) return tMessage(snapshot.error);
    if (snapshot.status === "connecting") return t("Connecting");
    if (snapshot.status === "live")
      return t("Listening to {value}", {
        value: snapshot.deviceLabel ?? t(SOURCE_LABELS[snapshot.source]),
      });
    return t("Idle");
  }, [snapshot, language]);

  const grantPermission = async () => {
    setRequestingDevices(true);
    try {
      const devices = await requestMicPermissionAndList();
      setAudioDevices(devices);
    } finally {
      setRequestingDevices(false);
    }
  };

  const setSource = (source: AudioVizSource) => {
    if (source === "display" && isFirefox) return;
    void updateAudioVizChannel(channel, {
      source,
      enabled: true,
      ...(source === "microphone" ? {} : { deviceId: null }),
    });
  };

  const setMicrophone = (deviceId: string) => {
    void updateAudioVizChannel(channel, {
      source: "microphone",
      deviceId: deviceId || null,
      enabled: true,
    });
  };

  const deviceMissing =
    !audioDevices.some((device) => device.deviceId === snapshot.deviceId) &&
    !!snapshot.deviceLabel &&
    !!snapshot.deviceId;

  return {
    snapshot,
    audioDevices,
    requestingDevices,
    needsPermissionGrant: audioDevices.length === 0 || needsPermissionGrant,
    deviceMissing,
    levelPercent,
    peakPercent,
    statusText,
    grantPermission,
    setSource,
    setMicrophone,
  };
};

const noopSubscribe = () => () => {};
const AudioVizControls = ({
  channel,
  children,
  session,
}: {
  channel: AudioVizChannel;
  session?: import("@src/live/session").LiveSession;
  /** More rows for Options. */
  children?: ReactNode;
}) => {
  const {
    snapshot,
    audioDevices,
    requestingDevices,
    needsPermissionGrant,
    deviceMissing,
    levelPercent,
    peakPercent,
    statusText,
    grantPermission,
    setSource,
    setMicrophone,
  } = useAudioVizControls(channel);
  const feed = useSyncExternalStore(
    session?.subscribe ?? noopSubscribe,
    () => session?.show.source,
  );
  const selected = feed && feed !== "audio" ? feed : snapshot.source;
  const usesMicrophone = selected === "microphone";

  const fileInputRef = useRef<HTMLInputElement>(null);
  const update = (changes: Parameters<typeof updateAudioVizChannel>[1]) =>
    void updateAudioVizChannel(channel, changes);
  // Without permission the browser lists devices that have no id to select.
  const microphones = audioDevices.flatMap((device, index) =>
    device.deviceId
      ? [
          {
            value: device.deviceId,
            label: device.label || t("Microphone {value}", { value: index + 1 }),
          },
        ]
      : [],
  );

  const [optionsOpen, setOptionsOpen] = useState(false);
  const live = snapshot.enabled && snapshot.status === "live";
  const notice = tempoNotice(snapshot);
  return (
    <div className={s.panel}>
      <div className={s.line}>
        <Switch
          label={t("Listen")}
          checked={snapshot.enabled}
          onChange={(enabled) => update({ enabled })}
        />
        <Select
          label={t("Source")}
          value={selected}
          options={[
            ...(session
              ? [
                  { value: "none", label: t("None") },
                  { value: "clock", label: t("Clock pulse") },
                ]
              : []),
            { value: "microphone", label: SOURCE_LABELS.microphone },
            { value: "display", label: SOURCE_LABELS.display, disabled: isFirefox },
            {
              value: "video",
              label: SOURCE_LABELS.video,
              disabled: !canHearVideo(getAudioVizVideo()),
            },
            { value: "file", label: SOURCE_LABELS.file },
            { value: "beat", label: SOURCE_LABELS.beat },
          ]}
          onChange={(value) => {
            if (session && (value === "none" || value === "clock")) {
              if (snapshot.enabled) update({ enabled: false });
              session.cue({ action: "source", source: value });
              return;
            }
            if (value === "file" && !snapshot.file) fileInputRef.current?.click();
            else {
              session?.cue({ action: "source", source: "audio" });
              setSource(value as AudioVizSource);
            }
          }}
        />
        <input
          ref={fileInputRef}
          type="file"
          accept="audio/*,video/*"
          aria-label={t("Audio file")}
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            // So that picking the same file again counts as a change.
            event.target.value = "";
            if (file) update({ source: "file", file, deviceId: null, enabled: true });
          }}
        />
        <div
          className={s.meter}
          data-part="meter"
          data-tip={t("Level {levelPercent}%", { levelPercent })}
        >
          <div className={s.meterFill} style={{ width: `${live ? levelPercent : 0}%` }} />
          {live ? <div className={s.meterPeak} style={{ left: `${peakPercent}%` }} /> : null}
        </div>
        <AudioBpmReadout channel={channel} snapshot={snapshot} compact />
        <IconButton
          icon="gear"
          label={t("Options")}
          aria-expanded={optionsOpen}
          onClick={() => setOptionsOpen((open) => !open)}
        />
      </div>
      {/* A failed start turns listening off, so an error shows either way. */}
      {snapshot.enabled || snapshot.status === "error" ? (
        <p
          className={snapshot.status === "error" ? s.error : live ? s.srOnly : s.status}
          role="status"
        >
          {statusText}
          {session && snapshot.status === "error"
            ? t(" Choose Clock pulse or a file instead.")
            : ""}
        </p>
      ) : null}
      {selected === "file" ? (
        <Field label={snapshot.file?.name ?? t(SOURCE_LABELS.file)}>
          <Button onClick={() => fileInputRef.current?.click()}>{t("Choose file")}</Button>
        </Field>
      ) : null}
      {usesMicrophone && needsPermissionGrant ? (
        <Field label={t("Microphone")}>
          <Button disabled={requestingDevices} onClick={() => void grantPermission()}>
            {requestingDevices ? t("Waiting for permission") : t("Allow access")}
          </Button>
        </Field>
      ) : null}
      {optionsOpen ? (
        <div className={s.options}>
          {usesMicrophone && !needsPermissionGrant ? (
            <Field label={t("Microphone")}>
              <Select
                label={t("Microphone")}
                value={snapshot.deviceId ?? ""}
                options={[
                  { value: "", label: t("Default") },
                  ...microphones,
                  ...(deviceMissing
                    ? [
                        {
                          value: snapshot.deviceId!,
                          label: t("{deviceLabel} (not listed)", {
                            deviceLabel: snapshot.deviceLabel ?? "",
                          }),
                        },
                      ]
                    : []),
                ]}
                onChange={setMicrophone}
              />
            </Field>
          ) : null}
          <Field
            label={t("Beat")}
            hint={t("Use Downbeat in Live → Sound → Clock to line up the first beat of a bar.")}
          >
            <div className={s.beats}>
              <AudioBeatStrip channel={channel} boxes={session?.show.beatsPerBar ?? 4} height={4} />
            </div>
          </Field>
          {notice ? <p className={s.status}>{notice}</p> : null}
          <Field
            label={t("Normalize sounds")}
            hint={t(
              "Scales every sound to its recent range, so quiet or uneven audio still uses all of it. You can also set this for one sound at a time.",
            )}
          >
            <Switch
              label={t("Normalize sounds")}
              checked={snapshot.normalize}
              disabled={!snapshot.enabled}
              onChange={(normalize) =>
                channel === "chain" && !session?.active()
                  ? updateMixerSettings({ normalize })
                  : update({ normalize })
              }
            />
          </Field>
          <Field
            label={t("Automatic gain")}
            hint={t(
              "Lets the browser even out the microphone volume. Changing it reconnects the microphone.",
            )}
          >
            <Switch
              label={t("Automatic gain")}
              checked={snapshot.autoGainInput}
              disabled={!snapshot.enabled || !usesMicrophone}
              onChange={(autoGainInput) => update({ autoGainInput })}
            />
          </Field>
          {isFirefox ? (
            <p className={s.status}>
              {t(
                "Firefox cannot capture tab or system audio. Use a microphone or a loopback device such as Stereo Mix or VB-CABLE.",
              )}
            </p>
          ) : null}
          {children}
        </div>
      ) : null}
    </div>
  );
};

export default AudioVizControls;

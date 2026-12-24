import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  getAudioVizSnapshot,
  getAudioVizVideo,
  listAudioInputDevices,
  requestMicPermissionAndList,
  resetAudioVizTempo,
  subscribeAudioViz,
  tapDownbeat,
  updateAudioVizChannel,
  type AudioVizChannel,
  type AudioVizSnapshot,
  type AudioVizSource,
} from "utils/audioVizBridge";
import { canHearVideo } from "utils/audioSources";
import AudioBeatStrip from "./AudioBeatStrip";
import AudioBpmReadout from "./AudioBpmReadout";

import { Button, Field, IconButton, Select, Slider, Switch } from "@src/ui";
import s from "./AudioVizControls.module.css";

const SOURCE_LABELS: Record<AudioVizSource, string> = {
  microphone: "Microphone",
  display: "Tab or system audio",
  video: "The open video",
  file: "Audio file",
  beat: "Steady beat",
};

const isFirefox = typeof navigator !== "undefined" && /firefox/i.test(navigator.userAgent);

const TEMPO_MIN = 40;
const TEMPO_MAX = 240;
const TEMPO_DEFAULT = 120;

/** Why there is no detected tempo, or null when there is nothing to explain. */
const tempoNotice = (snapshot: AudioVizSnapshot) => {
  if (!snapshot.enabled) return "Audio is off. Turn it on to detect the tempo.";
  // The status line covers connecting and errors.
  if (snapshot.status !== "live") return null;
  if (snapshot.bpmOverride != null && snapshot.bpmOverride > 0) return null;
  if (snapshot.tempoStatus === "warmup") {
    const percent = Math.round(snapshot.tempoWarmupProgress * 100);
    return `Listening, ${percent}%. Detecting the tempo takes about 5 seconds of audio.`;
  }
  if (snapshot.tempoStatus === "silent") {
    return "The audio is too quiet to detect a tempo. Turn it up or choose a louder source.";
  }
  if (snapshot.tempoStatus === "searching") return "No steady beat found yet.";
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

  const statusText = useMemo(() => {
    if (snapshot.status === "error" && snapshot.error) return snapshot.error;
    if (snapshot.status === "connecting") return "Connecting";
    if (snapshot.status === "live")
      return `Listening to ${snapshot.deviceLabel ?? SOURCE_LABELS[snapshot.source]}`;
    return "Idle";
  }, [snapshot]);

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

const AudioVizControls = ({
  channel,
  children,
}: {
  channel: AudioVizChannel;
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
  const usesMicrophone = snapshot.source === "microphone";
  const steady = snapshot.source === "beat";
  const fileInputRef = useRef<HTMLInputElement>(null);
  const update = (changes: Parameters<typeof updateAudioVizChannel>[1]) =>
    void updateAudioVizChannel(channel, changes);
  // Without permission the browser lists devices that have no id to select.
  const microphones = audioDevices.flatMap((device, index) =>
    device.deviceId
      ? [{ value: device.deviceId, label: device.label || `Microphone ${index + 1}` }]
      : [],
  );

  const [optionsOpen, setOptionsOpen] = useState(false);
  const live = snapshot.enabled && snapshot.status === "live";
  const notice = tempoNotice(snapshot);
  const byHand = snapshot.bpmOverride != null && snapshot.bpmOverride > 0;
  const tempo = Math.round(
    Math.min(
      TEMPO_MAX,
      Math.max(TEMPO_MIN, snapshot.bpmOverride ?? snapshot.detectedBpm ?? TEMPO_DEFAULT),
    ),
  );

  return (
    <div className={s.panel}>
      <div className={s.line}>
        <Switch
          label="Listen"
          checked={snapshot.enabled}
          onChange={(enabled) => update({ enabled })}
        />
        <Select
          label="Source"
          value={snapshot.source}
          options={[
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
            if (value === "file" && !snapshot.file) fileInputRef.current?.click();
            else setSource(value as AudioVizSource);
          }}
        />
        <input
          ref={fileInputRef}
          type="file"
          accept="audio/*,video/*"
          aria-label="Audio file"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            // So that picking the same file again counts as a change.
            event.target.value = "";
            if (file) update({ source: "file", file, deviceId: null, enabled: true });
          }}
        />
        <div className={s.meter} data-part="meter" data-tip={`Level ${levelPercent}%`}>
          <div className={s.meterFill} style={{ width: `${live ? levelPercent : 0}%` }} />
          {live ? <div className={s.meterPeak} style={{ left: `${peakPercent}%` }} /> : null}
        </div>
        <AudioBpmReadout channel={channel} snapshot={snapshot} compact />
        <IconButton
          icon="gear"
          label="Options"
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
        </p>
      ) : null}
      {snapshot.source === "file" ? (
        <Field label={snapshot.file?.name ?? SOURCE_LABELS.file}>
          <Button onClick={() => fileInputRef.current?.click()}>Choose file</Button>
        </Field>
      ) : null}
      {usesMicrophone && needsPermissionGrant ? (
        <Field label="Microphone">
          <Button disabled={requestingDevices} onClick={() => void grantPermission()}>
            {requestingDevices ? "Waiting for permission" : "Allow access"}
          </Button>
        </Field>
      ) : null}
      {optionsOpen ? (
        <div className={s.options}>
          {usesMicrophone && !needsPermissionGrant ? (
            <Field label="Microphone">
              <Select
                label="Microphone"
                value={snapshot.deviceId ?? ""}
                options={[
                  { value: "", label: "Default" },
                  ...microphones,
                  ...(deviceMissing
                    ? [
                        {
                          value: snapshot.deviceId!,
                          label: `${snapshot.deviceLabel} (not listed)`,
                        },
                      ]
                    : []),
                ]}
                onChange={setMicrophone}
              />
            </Field>
          ) : null}
          <Field
            label="Beat"
            hint="Tap on the first beat of a bar to line it up. Reset detects the tempo again."
          >
            <div className={s.beats}>
              <AudioBeatStrip channel={channel} boxes={4} height={4} />
            </div>
            <Button onClick={() => tapDownbeat(channel)}>Tap</Button>
            <Button onClick={() => void resetAudioVizTempo(channel, { clearOverride: true })}>
              Reset
            </Button>
          </Field>
          {notice ? <p className={s.status}>{notice}</p> : null}
          <Field label={steady ? "Tempo" : "Set tempo by hand"}>
            {byHand || steady ? (
              <div className={s.tempo}>
                <Slider
                  label="Tempo"
                  min={TEMPO_MIN}
                  max={TEMPO_MAX}
                  value={tempo}
                  onChange={(bpmOverride) => update({ bpmOverride })}
                />
              </div>
            ) : null}
            {steady ? null : (
              <Switch
                label="Set tempo by hand"
                checked={byHand}
                onChange={(on) => update({ bpmOverride: on ? tempo : null })}
              />
            )}
          </Field>
          <Field
            label="Normalize sounds"
            hint="Scales every sound to its recent range, so quiet or uneven audio still uses all of it. You can also set this for one sound at a time."
          >
            <Switch
              label="Normalize sounds"
              checked={snapshot.normalize}
              disabled={!snapshot.enabled}
              onChange={(normalize) => update({ normalize })}
            />
          </Field>
          <Field
            label="Automatic gain"
            hint="Lets the browser even out the microphone volume. Changing it reconnects the microphone."
          >
            <Switch
              label="Automatic gain"
              checked={snapshot.autoGainInput}
              disabled={!snapshot.enabled || !usesMicrophone}
              onChange={(autoGainInput) => update({ autoGainInput })}
            />
          </Field>
          {isFirefox ? (
            <p className={s.status}>
              Firefox cannot capture tab or system audio. Use a microphone or a loopback device such
              as Stereo Mix or VB-CABLE.
            </p>
          ) : null}
          {children}
        </div>
      ) : null}
    </div>
  );
};

export default AudioVizControls;

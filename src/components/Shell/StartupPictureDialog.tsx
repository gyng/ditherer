import { t } from "@src/i18n";
import { useEffect, useRef, useState } from "react";
import { Button, Dialog } from "@src/ui";
import { readStartupPicture, saveStartupPicture, type StartupPicture } from "utils/startupPicture";
import s from "./SettingsDialog.module.css";

export const StartupPictureDialog = ({ onClose }: { onClose: () => void }) => {
  const input = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState<StartupPicture>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void readStartupPicture()
      .then(
        (picture) => {
          if (active) setValue(picture);
        },
        () => {
          if (active) setError("Cannot read startup settings in this browser.");
        },
      )
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, []);
  const save = async (next: StartupPicture) => {
    setBusy(true);
    setError("");
    try {
      await saveStartupPicture(next);
      setValue(next);
    } catch {
      setError("Could not save this choice. Check that the file opens and this browser has space.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title={t("Startup picture")} size="small" onClose={onClose}>
      <p>
        {t(
          "Choose what opens on your next visit. Files stay in this browser. Replacing a file removes its saved copy.",
        )}
      </p>
      <p role="status" className={s.startup}>
        {busy
          ? t("Working…")
          : value === "blank"
            ? t("Blank canvas · 1080 × 1080 · white")
            : (value?.name ?? t("Sample video"))}
      </p>
      {error ? <p role="alert">{error}</p> : null}
      <div className={s.access}>
        <input
          ref={input}
          type="file"
          hidden
          aria-label={t("Startup image or video")}
          accept="image/*,video/*"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void save(file);
          }}
        />
        <Button variant="solid" disabled={busy} onClick={() => input.current?.click()}>
          {t("Choose image or video")}
        </Button>
        <Button disabled={busy || value === "blank"} onClick={() => void save("blank")}>
          {t("Blank canvas")}
        </Button>
        <Button disabled={busy || value === null} onClick={() => void save(null)}>
          {t("Use sample")}
        </Button>
      </div>
    </Dialog>
  );
};

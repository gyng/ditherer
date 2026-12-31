import { t } from "@src/i18n";
import { useRef, useEffect, useState } from "react";
import { Button } from "../Button";
import { matchReference, sample } from "utils/reference";
export function ReferenceImage({
  source,
  value,
  set,
}: {
  source?: HTMLCanvasElement | null;
  value: string;
  set: (value: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [error, fail] = useState("");
  const ticket = useRef(0);
  useEffect(
    () => () => {
      ticket.current++;
    },
    [source],
  );
  async function load(file: File) {
    if (!source) return;
    const current = ++ticket.current;
    try {
      const image = await createImageBitmap(file);
      try {
        if (ticket.current === current) {
          set(matchReference(sample(source), sample(image)));
          fail("");
        }
      } finally {
        image.close();
      }
    } catch {
      if (ticket.current === current) fail(t("Choose a readable picture with visible colors."));
    }
  }
  return (
    <div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        aria-label={t("Reference image")}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void load(file);
        }}
      />
      <Button disabled={!source} onClick={() => input.current?.click()}>
        {value ? t("Replace reference") : t("Choose reference image")}
      </Button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

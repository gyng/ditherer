import { t } from "@src/i18n";
import { transitionExamples } from "@src/live/transitions";
import { shaderPrompt } from "utils/shaderDraft";
import { checkShader } from "utils/checkShader";
import { type ReactNode, useRef, useEffect, useState, useSyncExternalStore } from "react";
import {
  customShader,
  program,
  shaderExamples,
  shaderHelp,
  codeAllowed,
  type SourceCode,
} from "@gyng/ditherer-filters";
import { approve, dismissReview, reviewPending, subscribeReview } from "utils/codeReview";
import { Button } from "../Button";
import { Field } from "../Field";
import s from "./FilterControls.module.css";

function Risk({ kind }: Pick<SourceCode, "kind">) {
  return (
    <p>
      {kind === "Program"
        ? t(
            "JavaScript can access your data and the network. Only allow code you trust. Approval covers this exact text in this tab until reload.",
          )
        : t("Shaders can flash or stall the GPU.")}
    </p>
  );
}
export function ReviewCode({
  code,
  origin,
  done,
}: {
  code: SourceCode;
  origin: string;
  done: () => void;
}) {
  return (
    <Field stacked label={code.kind + " off · " + origin}>
      <Risk kind={code.kind} />
      <textarea
        data-part="text-field"
        aria-label={t("Review {kind}", { kind: code.kind })}
        className={s.textArea}
        rows={8}
        readOnly
        value={code.text}
      />
      <Button
        onClick={() => {
          approve(code);
          done();
        }}
      >
        {t("Allow this code")}
      </Button>
    </Field>
  );
}
export function PendingCode() {
  const code = useSyncExternalStore(subscribeReview, reviewPending);
  return code ? (
    <div>
      <ReviewCode code={code} origin={code.origin} done={() => {}} />
      <Button onClick={dismissReview}>{t("Dismiss")}</Button>
    </div>
  ) : null;
}

export function CodeEditor({
  code,
  origin,
  apply,
  transition = false,
  renderError,
}: {
  transition?: boolean;
  renderError?: (error: string) => ReactNode;
  code: SourceCode;
  origin: string;
  apply: (text: string) => void;
}) {
  const [text, set] = useState(code.text);
  const [error, report] = useState("");
  const [busy, setBusy] = useState(false);
  const work = useRef<AbortController | null>(null);
  useEffect(() => () => work.current?.abort(), []);
  const [copyStatus, showCopy] = useState("");
  const allowed = codeAllowed({ ...code, text });
  const shader = code.kind === "Custom shader";
  const initial = transition
    ? transitionExamples.Iris
    : shader
      ? customShader.defaults.shader
      : program.defaults?.program;
  const run = async () => {
    const current = new AbortController();
    work.current = current;
    setBusy(true);
    report("");
    try {
      if (shader) await checkShader(text, current.signal);
      else approve({ ...code, text });
      if (!current.signal.aborted) apply(text);
    } catch (e) {
      if (!current.signal.aborted) report(e instanceof Error ? e.message : String(e));
    } finally {
      if (!current.signal.aborted) setBusy(false);
    }
  };
  const change = (next: string) => {
    work.current?.abort();
    setBusy(false);
    report("");
    set(next);
  };
  return (
    <Field
      stacked
      label={transition ? t("Transition code") : code.kind + " code"}
      hint={
        transition
          ? t(
              "Write vec3 shade(vec2 p). Use src(p) for A, previous(p) for B and u_progress from 0 to 1. Use only these inputs to scrub both ways. No loops or directives.",
            )
          : shader
            ? shaderHelp
            : program.optionTypes?.program.desc
      }
      onReset={typeof initial === "string" && text !== initial ? () => change(initial) : undefined}
    >
      {!allowed && (
        <p role="status">
          {t("Off")} · {text === code.text ? origin : t("edited code")}
        </p>
      )}
      <Risk kind={code.kind} />
      {shader &&
        Object.entries(transition ? transitionExamples : shaderExamples).map(([label, example]) => (
          <Button key={label} onClick={() => change(example)}>
            {t(label)}
          </Button>
        ))}
      {shader && !transition && (
        <Button
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(shaderPrompt());
              showCopy(t("Prompt copied"));
            } catch {
              showCopy(t("Clipboard unavailable"));
            }
          }}
        >
          {t("Copy AI prompt")}
        </Button>
      )}
      {copyStatus && <span role="status">{copyStatus}</span>}
      <textarea
        data-part="text-field"
        className={s.textArea}
        rows={10}
        spellCheck={false}
        aria-label={transition ? t("Transition code") : code.kind + " code"}
        value={text}
        onChange={(e) => change(e.target.value)}
      />
      {error && (renderError ? renderError(error) : <p role="alert">{error}</p>)}
      {shader && text.length > 16384 && <p>{t("Code is limited to 16384 characters.")}</p>}
      <Button disabled={busy || (shader && text.length > 16384)} onClick={() => void run()}>
        {busy ? t("Checking…") : allowed ? t("Run code") : t("Allow and run")}
      </Button>
    </Field>
  );
}

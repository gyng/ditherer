import { t } from "@src/i18n";
import { Component, useState, type ErrorInfo, type ReactNode } from "react";
import { Button, Heading } from "@src/ui";
import s from "./styles.module.css";

/** A new start, without the filters that the address holds. */
const startFresh = () => {
  window.history.replaceState(null, "", window.location.pathname);
  window.location.reload();
};

const CrashScreen = ({ details }: { details: string }) => {
  const [copied, setCopied] = useState(false);
  return (
    <main className={s.screen} role="alert">
      <Heading>{t("Something went wrong")}</Heading>
      <p className={s.text}>
        {t(
          "Ditherer stopped working. Reload to try again. If it stops again, start fresh without the filters in this link. Your saved looks and settings stay.",
        )}
      </p>
      <div className={s.actions}>
        <Button variant="solid" onClick={() => window.location.reload()}>
          {t("Reload")}
        </Button>
        <Button variant="outline" onClick={startFresh}>
          {t("Start fresh")}
        </Button>
        <Button
          onClick={() => {
            navigator.clipboard?.writeText(details).then(
              () => setCopied(true),
              () => {},
            );
          }}
        >
          {copied ? t("Copied") : t("Copy details")}
        </Button>
      </div>
      <pre className={s.details} tabIndex={0} aria-label={t("Error details")}>
        {details}
      </pre>
    </main>
  );
};

/** Shows a message in place of the app when it crashes, which would leave the page empty. */
export class CrashBoundary extends Component<{ children: ReactNode }, { details: string | null }> {
  state = { details: null as string | null };

  static getDerivedStateFromError(error: unknown) {
    return { details: error instanceof Error ? (error.stack ?? String(error)) : String(error) };
  }

  componentDidCatch(error: unknown, { componentStack }: ErrorInfo) {
    // Safari's stack leaves out the message.
    const text = String(error);
    const stack = error instanceof Error ? (error.stack ?? "") : "";
    this.setState({
      details: [stack.includes(text) ? stack : `${text}\n${stack}`, componentStack?.trim()]
        .filter(Boolean)
        .join("\n\n"),
    });
  }

  render() {
    const { details } = this.state;
    return details === null ? this.props.children : <CrashScreen details={details} />;
  }
}

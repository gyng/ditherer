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
      <Heading>Something went wrong</Heading>
      <p className={s.text}>
        Ditherer stopped working. Reload to try again. If it stops again, start fresh without the
        filters in this link. Your saved chains and settings stay.
      </p>
      <div className={s.actions}>
        <Button variant="solid" onClick={() => window.location.reload()}>
          Reload
        </Button>
        <Button variant="outline" onClick={startFresh}>
          Start fresh
        </Button>
        <Button
          onClick={() => {
            navigator.clipboard?.writeText(details).then(
              () => setCopied(true),
              () => {},
            );
          }}
        >
          {copied ? "Copied" : "Copy details"}
        </Button>
      </div>
      <pre className={s.details} tabIndex={0} aria-label="Error details">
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

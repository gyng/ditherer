// Every src/ui component in any theme. Open /ui.html on the dev server.
import { useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { TooltipLayer } from "@src/ui/Tooltip";
import {
  BOOL,
  COLOR,
  CURVE,
  ENUM,
  filterIndex,
  PALETTE,
  RANGE,
  type FilterOptionDefinitions,
} from "@gyng/ditherer-filters";
import { ThemePicker } from "components/Shell/SettingsDialog";
import { Wordmark } from "components/Shell/Wordmark";
import { FilterProvider } from "context/FilterContext";
import {
  Button,
  IconButton,
  Dialog,
  Disclosure,
  Field,
  Heading,
  ProgressBar,
  Menu,
  MenuItem,
  MenuSeparator,
  Popover,
  Select,
  Slider,
  Switch,
  Tabs,
  TextField,
} from "@src/ui";
import { FilterControls } from "@src/ui/controls";
import { applyTheme, readStoredTheme } from "@src/ui/skin";
import "styles/global.css";
import s from "./showcase.module.css";

const COLORS = ["bg", "raised", "line", "mute", "fg", "accent", "danger"];

const optionTypes: FilterOptionDefinitions = {
  amount: { type: RANGE, range: [0, 100], step: 1, default: 40, desc: "A range with a hint" },
  invert: { type: BOOL, default: true },
  order: {
    type: ENUM,
    default: "rows",
    options: [
      { name: "Rows", value: "rows" },
      { name: "Columns", value: "columns" },
    ],
  },
  tint: { type: COLOR, default: [229, 40, 75] },
  curve: { type: CURVE, default: "[[0,0],[96,60],[255,255]]" },
  palette: { type: PALETTE, default: filterIndex["Floyd-Steinberg"].defaults?.palette },
};

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className={s.section}>
    <h2 className={s.heading}>{title}</h2>
    {children}
  </section>
);

const Showcase = () => {
  const [theme, setTheme] = useState(readStoredTheme);
  const [on, setOn] = useState(true);
  const [amount, setAmount] = useState(40);
  const [choice, setChoice] = useState("bayer");
  const [text, setText] = useState("Text");
  const [tab, setTab] = useState("image");
  const [dialog, setDialog] = useState<"centered" | "docked" | null>(null);
  const [options, setOptions] = useState<Record<string, unknown>>(() =>
    Object.fromEntries(
      Object.entries(optionTypes).map(([name, option]) => [
        name,
        (option as { default?: unknown }).default,
      ]),
    ),
  );

  return (
    <main className={s.page} data-part="panel">
      <Wordmark />
      <Section title="Themes">
        <ThemePicker
          value={theme}
          onChange={(next) => {
            applyTheme(next);
            setTheme(next);
          }}
        />
      </Section>

      <div className={s.columns}>
        <Section title="Color">
          <div className={s.colors}>
            {COLORS.map((name) => (
              <div key={name}>
                <span className={s.color} style={{ background: `var(--ui-${name})` }} />
                {name}
              </div>
            ))}
          </div>
        </Section>
        <Section title="Type">
          <Heading>Floyd-Steinberg</Heading>
          <p>Body text for labels, values and messages.</p>
          <p className={s.mute}>Quiet text for hints and settings.</p>
          <ProgressBar label="Progress" value={amount / 100} />
        </Section>

        <Section title="Disclosure">
          <Disclosure label="Advanced settings">
            <Field label="Switch">
              <Switch label="In a disclosure" checked={on} onChange={setOn} />
            </Field>
          </Disclosure>
        </Section>

        <Section title="Button">
          <div className={s.row}>
            <Button>Text</Button>
            <Button variant="outline">Outline</Button>
            <Button variant="solid">Solid</Button>
            <Button aria-pressed>Pressed</Button>
            <Button disabled>Disabled</Button>
            <IconButton icon="link" label="Connect" />
            <IconButton icon="gear" label="Options" />
            <IconButton icon="eye" label="Turn off" />
            <IconButton icon="close" label="Close" />
          </div>
        </Section>
        <Section title="Menu, Popover, Dialog">
          <div className={s.row}>
            <Menu label="Example menu" align="start" trigger={<Button>Menu</Button>}>
              <MenuItem onSelect={() => {}} shortcut="⌘D">
                Duplicate
              </MenuItem>
              <MenuItem onSelect={() => {}} disabled>
                Disabled
              </MenuItem>
              <MenuSeparator />
              <MenuItem onSelect={() => {}} danger>
                Remove
              </MenuItem>
            </Menu>
            <Popover label="Example popover" trigger={<Button>Popover</Button>}>
              <p className={s.popover}>Anything can go in here.</p>
            </Popover>
            <Button onClick={() => setDialog("centered")}>Dialog</Button>
            <Button onClick={() => setDialog("docked")}>Docked dialog</Button>
          </div>
        </Section>

        <Section title="Field and controls">
          <Field label="Switch" hint="Click a label to read its hint.">
            <Switch label="Switch" checked={on} onChange={setOn} />
          </Field>
          <Field label="Slider" {...(amount === 40 ? {} : { onReset: () => setAmount(40) })}>
            <div className={s.slider}>
              <Slider label="Slider" value={amount} min={0} max={100} onChange={setAmount} />
            </div>
            {amount}
          </Field>
          <Field label="Select">
            <Select
              label="Select"
              value={choice}
              onChange={setChoice}
              options={[
                { value: "bayer", label: "Bayer" },
                { value: "blue", label: "Blue noise" },
                { value: "off", label: "Disabled", disabled: true },
              ]}
            />
          </Field>
          <Field label="Text field">
            <TextField label="Text field" value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
          <Field label="Disabled">
            <Switch label="Disabled" checked={false} onChange={() => {}} disabled />
          </Field>
        </Section>
        <Section title="Tabs">
          <Tabs
            label="Example tabs"
            value={tab}
            onChange={setTab}
            tabs={[
              { value: "image", label: "Image", content: <p>Image options</p> },
              { value: "video", label: "Video", content: <p>Video options</p> },
            ]}
          />
        </Section>
        <Section title="Filter settings">
          <FilterControls
            optionTypes={optionTypes}
            options={options}
            onSetFilterOption={(name, value) =>
              setOptions((current) => ({ ...current, [name]: value }))
            }
            onSetPaletteOption={(name, value) =>
              setOptions((current) => {
                const palette = current.palette as { options?: object };
                return {
                  ...current,
                  palette: { ...palette, options: { ...palette.options, [name]: value } },
                };
              })
            }
          />
        </Section>
      </div>

      {dialog ? (
        <Dialog
          title={dialog === "docked" ? "Docked dialog" : "Dialog"}
          docked={dialog === "docked"}
          onClose={() => setDialog(null)}
          footer={
            <Button variant="outline" onClick={() => setDialog(null)}>
              Done
            </Button>
          }
        >
          <p>Escape or Close dismisses it. A click outside does too, unless it is docked.</p>
        </Dialog>
      ) : null}
    </main>
  );
};

applyTheme(readStoredTheme());
createRoot(document.getElementById("root")!).render(
  <FilterProvider>
    <Showcase />
    <TooltipLayer />
  </FilterProvider>,
);

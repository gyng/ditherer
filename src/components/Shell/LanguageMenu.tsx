import { useEffect, useRef, useState, type RefObject } from "react";
import {
  LANGUAGES,
  languageToOffer,
  languageWasOffered,
  setLanguage,
  t,
  useLanguage,
} from "@src/i18n";
import type { Language } from "@src/i18n";
import { cx } from "@src/ui/cx";
import { Button, Icon, IconButton, Menu, MenuOptions, Popover } from "@src/ui";
import s from "./CommandMenu.module.css";

type Say = (notice: string) => void;
const NOWHERE = { current: null };

/** Loads a language and says so if it could not. */
export const chooseLanguage = async (code: string, say: Say) => {
  if (!(await setLanguage(code as Language)))
    say(t("That language could not be loaded. Check the connection and try again."));
};

/** The languages, with a mark on those that AI translated. English is the original. */
export const languageOptions = () =>
  LANGUAGES.map(({ code, name }) => ({
    value: code,
    label: name,
    lang: code,
    ...(code !== "en" && { mark: "AI", tip: t("Translated by AI") }),
  }));

/**
 * Asks a new visitor, in the language of the browser, whether to switch to it. A press anywhere
 * else keeps English. It is asked once and takes no focus.
 */
const LanguageOffer = ({ say, near }: { say: Say; near: RefObject<HTMLElement | null> }) => {
  const [language, setOffered] = useState(languageToOffer);
  useEffect(() => {
    if (language) languageWasOffered();
  }, [language]);
  if (!language || !("offer" in language)) return null;
  const close = () => setOffered(null);
  return (
    <Popover
      label={t("Language")}
      anchor={{ ref: near, within: NOWHERE }}
      open
      onOpenChange={(open) => !open && close()}
      side="top"
      align="end"
      hovered
    >
      <div className={s.offer} role="status">
        <Button
          lang={language.code}
          variant="outline"
          onClick={() => {
            close();
            void chooseLanguage(language.code, say);
          }}
        >
          {language.offer}
        </Button>
        <small data-tip={t("Translated by AI")}>AI</small>
        <IconButton icon="close" label={t("Dismiss")} tip="" onClick={close} />
      </div>
    </Popover>
  );
};

/** Beside Menu, and marked by a globe, so that it can be found in a language one cannot read. */
export const LanguageMenu = ({ say }: { say: Say }) => {
  const language = useLanguage();
  const globe = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Menu
        label={t("Language")}
        trigger={
          <Button
            ref={globe}
            className={cx(s.trigger, s.globe)}
            aria-label={t("Language")}
            data-tip={t("Language")}
          >
            <Icon name="globe" />
          </Button>
        }
      >
        <MenuOptions
          label={t("Language")}
          value={language}
          options={languageOptions()}
          onChange={(code) => chooseLanguage(code, say)}
        />
      </Menu>
      <LanguageOffer say={say} near={globe} />
    </>
  );
};

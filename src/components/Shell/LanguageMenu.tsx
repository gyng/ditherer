import { LANGUAGES, setLanguage, t, useLanguage } from "@src/i18n";
import type { Language } from "@src/i18n";
import { cx } from "@src/ui/cx";
import { Button, Icon, Menu, MenuOptions } from "@src/ui";
import s from "./CommandMenu.module.css";

/** Loads a language and says so if it could not. */
export const chooseLanguage = async (code: string, say: (notice: string) => void) => {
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

/** Beside Menu, and marked by a globe, so that it can be found in a language one cannot read. */
export const LanguageMenu = ({ say }: { say: (notice: string) => void }) => {
  const language = useLanguage();
  return (
    <Menu
      label={t("Language")}
      trigger={
        <Button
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
  );
};

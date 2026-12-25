import type { WorkspaceAppPageTest } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { TEST_WIDTHS, type TestPlay, type TestState, testStatesOf } from "@agenteschat/client/lib/workspace-app-test";
import { Button, Dialog, DialogBody, Field, Segmented, Select } from "@agenteschat/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { type LocaleCode, loadLocale, locales } from "@/i18n";
import { useTheme } from "@/lib/theme";
import { useToast } from "@/lib/toast";
import { TakeBack } from "../manage/TakeBack";

interface Panel {
  play: TestPlay;
  onPlay: (play: TestPlay) => void;
  test: WorkspaceAppPageTest | null | undefined;
  /** Empties the test and opens it again. */
  onAnew: () => void;
}

/**
 * How a test's page is shown (ADR 0412 §9): who is looking, how wide, in which light and language, and the states it can't
 * reach alone. `narrow`: the window is a phone's, whose width is the page's.
 */
export function Switches({ play, onPlay, test, onAnew, narrow = false }: Panel & { narrow?: boolean }) {
  const { t, i18n } = useTranslation();
  const { resolved } = useTheme();
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const [loading, setLoading] = useState(false);
  const set = (some: Partial<TestPlay>) => onPlay({ ...play, ...some });
  const speak = async (language: LocaleCode) => {
    setLoading(true);
    // Its strings first: the page is drawn again in them.
    await loadLocale(language, i18n)
      .then(() => set({ language: language === i18n.language ? null : language }))
      .catch((error) => toast.show(errorText(t, error), "error"));
    setLoading(false);
  };
  const about = (label: string) => t("common.about", { label });
  const words = {
    who: t("workspaceApps.test.who"),
    width: t("workspaceApps.test.width"),
    theme: t("shell.theme"),
    language: t("shell.language"),
    state: t("workspaceApps.test.state"),
  };
  return (
    <div className="ac-form">
      <Field label={words.who} group>
        <Segmented
          label={words.who}
          value={play.level}
          onValueChange={(level) => set({ level })}
          options={(["use", "edit"] as const).map((level) => ({
            value: level,
            label: t(`workspaceApps.share.level.${level}`),
          }))}
        />
      </Field>
      {!narrow && (
        <Field label={words.width} group>
          <Segmented
            label={words.width}
            value={String(play.width)}
            onValueChange={(width) => set({ width: TEST_WIDTHS.find((one) => String(one) === width) ?? null })}
            options={TEST_WIDTHS.map((one) => ({
              value: String(one),
              label: one === null ? t("workspaceApps.test.fits") : String(one),
            }))}
          />
        </Field>
      )}
      <Field label={words.theme} group>
        <Segmented
          label={words.theme}
          value={play.theme ?? resolved}
          onValueChange={(theme) => set({ theme: theme === resolved ? null : theme })}
          options={[
            { value: "light", label: t("shell.themeLight") },
            { value: "dark", label: t("shell.themeDark") },
          ]}
        />
      </Field>
      <Field label={words.language} hint={{ name: about(words.language), text: t("workspaceApps.test.languageHint") }}>
        <Select
          value={play.language ?? i18n.language}
          disabled={loading}
          onValueChange={(code) => void speak(code as LocaleCode)}
          options={locales.map(({ code, label }) => ({ value: code, label }))}
        />
      </Field>
      <Field label={words.state} hint={{ name: about(words.state), text: t("workspaceApps.test.stateHint") }}>
        <Select
          value={play.state}
          onValueChange={(state) => set({ state: state as TestState })}
          options={testStatesOf(test).map((one) => ({ value: one, label: t(`workspaceApps.test.states.${one}`) }))}
        />
      </Field>
      <div>
        <Button size="sm" icon="refresh" onClick={() => setAsking(true)}>
          {t("workspaceApps.test.anew")}
        </Button>
      </div>
      {asking && (
        <TakeBack
          title={t("workspaceApps.test.anewAsking")}
          line={t("workspaceApps.test.anewLine")}
          action={t("workspaceApps.test.anew")}
          pending={false}
          onConfirm={() => {
            setAsking(false);
            onAnew();
          }}
          onClose={() => setAsking(false)}
        />
      )}
    </div>
  );
}

/** The same where they don't fit beside the page. */
export function SwitchesDialog({ onClose, ...panel }: Panel & { narrow: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("workspaceApps.test.shown")}
      closeLabel={t("common.close")}
      size="sm"
    >
      <DialogBody>
        <Switches {...panel} />
      </DialogBody>
    </Dialog>
  );
}

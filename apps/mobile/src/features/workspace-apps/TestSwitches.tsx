import type { WorkspaceAppPageTest } from "@agenteschat/client";
import { type TestPlay, type TestState, testStatesOf } from "@agenteschat/client/lib/workspace-app-test";
import { readyLocales } from "@agenteschat/i18n/locale";
import { useTranslation } from "react-i18next";
import { Button, GroupedHeader, GroupedList, GroupedRow, Segmented, Sheet, SheetBar, useTheme } from "@/ui";
import { confirmAction, Gap } from "../settings/parts";
import { pickOne } from "../shared/PickerSheet";

/**
 * How a test's page is shown (ADR 0412 §9), the web's switches in a sheet: who is looking, in which light and language, and
 * the states it can't reach alone. The phone's own width is the page's, so there is none to pick.
 */
export function Switches({
  open,
  onClose,
  play,
  onPlay,
  test,
  onAnew,
}: {
  open: boolean;
  onClose: () => void;
  play: TestPlay;
  onPlay: (play: TestPlay) => void;
  test: WorkspaceAppPageTest | null | undefined;
  /** Empties the test and opens it again. */
  onAnew: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { scheme } = useTheme();
  const own = scheme === "dark" ? "dark" : "light";
  const set = (some: Partial<TestPlay>) => onPlay({ ...play, ...some });
  const languages = readyLocales();
  const language = play.language ?? i18n.language;
  const states = testStatesOf(test).map((key) => ({ key, label: t(`workspaceApps.test.states.${key}`) }));
  const pickLanguage = async () => {
    const picked = await pickOne({
      title: t("shell.language"),
      note: t("workspaceApps.test.languageHint"),
      value: language,
      options: languages.map(({ code, native }) => ({ key: code, label: native })),
    });
    if (picked) set({ language: picked === i18n.language ? null : picked });
  };
  const pickState = async () => {
    const picked = await pickOne({
      title: t("workspaceApps.test.state"),
      note: t("workspaceApps.test.stateHint"),
      value: play.state,
      options: states,
    });
    if (picked) set({ state: picked as TestState });
  };
  return (
    <Sheet open={open} onClose={onClose} header={<SheetBar title={t("workspaceApps.test.shown")} />}>
      <GroupedHeader>{t("workspaceApps.test.who")}</GroupedHeader>
      <Segmented
        wide="fit"
        items={(["use", "edit"] as const).map((key) => ({ key, label: t(`workspaceApps.share.level.${key}`) }))}
        value={play.level}
        onChange={(level) => set({ level: level as TestPlay["level"] })}
      />
      <GroupedHeader>{t("shell.theme")}</GroupedHeader>
      <Segmented
        wide="fit"
        items={[
          { key: "light", label: t("shell.themeLight") },
          { key: "dark", label: t("shell.themeDark") },
        ]}
        value={play.theme ?? own}
        onChange={(theme) => set({ theme: theme === own ? null : (theme as "light" | "dark") })}
      />
      <Gap />
      <GroupedList>
        <GroupedRow
          label={t("shell.language")}
          value={languages.find(({ code }) => code === language)?.native ?? language}
          wholeValue
          chevron
          onPress={() => void pickLanguage()}
        />
        <GroupedRow
          label={t("workspaceApps.test.state")}
          value={t(`workspaceApps.test.states.${play.state}`)}
          wholeValue
          chevron
          onPress={() => void pickState()}
        />
      </GroupedList>
      <Gap />
      <Button
        variant="secondary"
        wide
        icon="replay"
        label={t("workspaceApps.test.anew")}
        onPress={() =>
          confirmAction({
            title: t("workspaceApps.test.anewAsking"),
            text: t("workspaceApps.test.anewLine"),
            action: t("workspaceApps.test.anew"),
            cancel: t("common.cancel"),
            onConfirm: () => {
              onClose();
              onAnew();
            },
          })
        }
      />
    </Sheet>
  );
}

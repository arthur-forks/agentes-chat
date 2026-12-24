import { Button } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";

/** Under a list that was cut: the rest of it, and back. */
export function SeeAll({ count, all, onChange }: { count: number; all: boolean; onChange: (all: boolean) => void }) {
  const { t } = useTranslation();
  return (
    <Button variant="link" className="app-made__all" aria-expanded={all} onClick={() => onChange(!all)}>
      {all ? t("folded.less") : t("workspaceApps.manage.seeAll", { count })}
    </Button>
  );
}

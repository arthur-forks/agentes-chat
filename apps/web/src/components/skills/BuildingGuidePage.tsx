import { useBuildingGuide } from "@agenteschat/client";
import { joinNames } from "@agenteschat/client/lib/format";
import { skillBodyToRead } from "@agenteschat/client/lib/skills";
import { Disclosure, EmptyState, Icon } from "@agenteschat/ui";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingLine } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";
import { Markdown } from "@/lib/markdown";
import { usePageTitle } from "@/lib/page-title";
import { SkillFaces, SkillMark } from "./common";
import "./skills.css";

/**
 * The Building guide's page (ADR 0409): the skill that comes with the server and teaches agents to write Workspace apps,
 * as a skill's page with nothing to change on it. What it teaches, the agents it loads for, and each of its topics,
 * opened in place.
 */
export function BuildingGuidePage() {
  const { t } = useTranslation();
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  const guide = useBuildingGuide(org.id);
  const title = t("skills.guide.title");
  usePageTitle([title, t("skills.title")]);
  const nameOf = (agentId: string) => dir.agentById.get(agentId)?.name ?? t("channel.unknownAgent");
  const back = (
    <Link to="/org/$orgId/skills" params={{ orgId: org.id }} className="ac-back">
      <Icon name="chevronLeft" />
      {t("skills.title")}
    </Link>
  );
  if (!guide.data)
    return (
      <div className="page page--full sk-one">
        {back}
        {guide.isError ? (
          <ErrorState error={guide.error} onRetry={() => void guide.refetch()} />
        ) : guide.isSuccess ? (
          <EmptyState size="page" title={t("skills.one.goneTitle")} />
        ) : (
          <LoadingLine width={260} />
        )}
      </div>
    );
  const { body, files, agentIds } = guide.data;
  return (
    <div className="page page--full sk-one">
      {back}
      <header className="sk-one__head ac-faceline">
        <SkillMark skill={{ icon: "code" }} size="xl" />
        <div className="sk-one__main">
          <div className="sk-one__titles">
            <h1 className="ac-captop">{title}</h1>
            <p className="sk-one__line sk-one__line--whole">{t("skills.guide.about")}</p>
          </div>
        </div>
      </header>
      <dl className="sk-strip">
        <div>
          <dt>{t("skills.one.who")}</dt>
          <dd>
            {agentIds.length > 0 ? (
              <>
                <SkillFaces ids={agentIds} nameOf={nameOf} max={4} />
                <span className="sk-strip__names">{joinNames(agentIds.map(nameOf), t)}</span>
              </>
            ) : (
              <span className="muted">{t("skills.one.nobody")}</span>
            )}
          </dd>
        </div>
      </dl>
      <div className="sk-one__grid" data-whole>
        <section className="sk-one__doc" aria-labelledby="sk-guide-how">
          <h2 id="sk-guide-how">{t("skills.one.how")}</h2>
          <div className="sk-one__body">
            <Markdown source={skillBodyToRead(body, title)} />
          </div>
        </section>
        <section aria-labelledby="sk-guide-topics">
          <h2 id="sk-guide-topics">{t("skills.guide.topics")}</h2>
          {files.map((file) => (
            <Disclosure key={file.path} summary={file.title}>
              <div className="sk-one__body">
                <Markdown source={skillBodyToRead(file.text, file.title)} />
              </div>
            </Disclosure>
          ))}
        </section>
      </div>
    </div>
  );
}

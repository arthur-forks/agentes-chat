import type * as Kit from "@agenteschat/app-kit/chart";
import type { ChartSpec } from "@agenteschat/app-kit/chart";
import { accentSky, cx, useDarkTheme } from "@agenteschat/ui";
import { WidgetBody } from "@agenteschat/ui/widgets/body";
import { useElementWidth } from "@agenteschat/ui/widgets/chart";
import { validateWidgetSpec } from "@agenteschat/ui/widgets/spec";
import { widgetTileVars } from "@agenteschat/ui/widgets/tiles";
import { useEffect, useMemo } from "react";
import { useLocale } from "../hooks";
import { useLive, usePage, useSay } from "../page";

/** Its height in a dashboard's rows, which the painter draws by. */
const ROWS = { sm: 2, md: 3, lg: 4 } as const;
/** Under this width it names fewer of its points, as a widget two cells wide does. */
const NARROW = 320;

/** Nothing to draw yet, which is no mistake: a month with no orders. */
const isBare = (spec: ChartSpec) => Object.values(spec).some((part) => Array.isArray(part) && part.length === 0);

export const Chart: typeof Kit.Chart = ({ label, spec, size = "md", empty, className }) => {
  const { host } = usePage();
  const say = useSay();
  const { language } = useLocale();
  const dark = useDarkTheme();
  const { accent } = useLive("look");
  const color = accent === null ? "sky" : accentSky(accent);
  const [box, width] = useElementWidth<HTMLElement>();

  const bare = isBare(spec);
  // The painter takes only what a dashboard would keep: numbers that are numbers, one label for each.
  const checked = useMemo(() => validateWidgetSpec(spec, { clipNotes: true }), [spec]);
  const wrong = checked.ok || bare ? null : checked.error;
  useEffect(() => {
    if (wrong) host.report({ message: `Chart "${label}": ${wrong}` });
  }, [host, label, wrong]);

  return (
    <figure
      ref={box}
      aria-label={label}
      className={cx("app-chart", className)}
      data-kind={spec.kind}
      data-size={size}
      style={widgetTileVars(color, dark)}
    >
      {checked.ok ? (
        <WidgetBody
          spec={checked.spec}
          status="ok"
          color={color}
          size={{ w: width > 0 && width < NARROW ? 2 : 4, h: ROWS[size] ?? ROWS.md }}
          locale={language}
          label={label}
          words={{ went: (pct) => say("went", { pct }), fewer: say("fewer"), more: say("most") }}
        />
      ) : (
        empty
      )}
    </figure>
  );
};

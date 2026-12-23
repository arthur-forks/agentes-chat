import type * as Kit from "@agenteschat/app-kit";
import {
  Skeleton as Bone,
  cx,
  EmptyFrame,
  Icon,
  Notice,
  PixelOrbit,
  Button as PlainButton,
  SkeletonCard,
  SkeletonGroup,
  SkeletonRow,
} from "@agenteschat/ui";
import type { ReactNode } from "react";
import { usePage, useSay } from "../page";
import { Acts } from "./layout";

const LINES = ["92%", "74%", "58%", "84%", "66%"];

export const Skeleton: typeof Kit.Skeleton = ({ kind = "lines", count = 3, className }) => {
  const say = useSay();
  return (
    <SkeletonGroup label={say("loading")} className={cx("app-bones", `app-bones--${kind}`, className)}>
      {Array.from({ length: Math.min(50, count) }, (_, i) =>
        kind === "list" ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed placeholder shapes
          <SkeletonRow key={i} seed={i} avatar={false} trailing />
        ) : kind === "cards" ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed placeholder shapes
          <SkeletonCard key={i} seed={i} lines={2} />
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed placeholder shapes
          <Bone key={i} width={LINES[i % LINES.length]} />
        ),
      )}
    </SkeletonGroup>
  );
};

const SPINS = { sm: 14, md: 16, lg: 32 } as const;

export const Spinner: typeof Kit.Spinner = ({ size = "md", label, className }) => {
  const say = useSay();
  return <PixelOrbit size={SPINS[size] ?? 16} label={label ?? say("loading")} className={className} />;
};

export const Empty: typeof Kit.Empty = ({ title, icon, actions, size = "panel", className, children }) => (
  <EmptyFrame
    title={title}
    icon={icon}
    actions={actions}
    size={size === "line" ? "inline" : size}
    className={className}
  >
    {children}
  </EmptyFrame>
);

export const Alert: typeof Kit.Alert = ({ tone = "neutral", title, actions, className, children }) => (
  <Notice
    tone={tone}
    icon={tone === "neutral" ? "info" : "alert"}
    title={title}
    action={actions ? <Acts>{actions}</Acts> : undefined}
    className={cx("app-alert", className)}
  >
    {children}
  </Notice>
);

/** One line of words with a quiet way on, for a place one line high. */
const Line = ({ icon, action, children }: { icon: "eyeOff" | "alert"; action: ReactNode; children: ReactNode }) => (
  <span className="app-line">
    <Icon name={icon} size={14} inline tone="muted" />
    <span>{children}</span>
    {action}
  </span>
);

export const NotLent: typeof Kit.NotLent = ({ what, size = "panel", className }) => {
  const { host, say } = usePage();
  const review = (
    <PlainButton variant={size === "line" ? "link" : "default"} size="sm" onClick={() => host.review(what)}>
      {say("review")}
    </PlainButton>
  );
  if (size === "line")
    return (
      <span className={className}>
        <Line icon="eyeOff" action={review}>
          {say("notShown")}
        </Line>
      </span>
    );
  return (
    <EmptyFrame size="panel" icon="eyeOff" title={say("notShown")} actions={review} className={className}>
      {what}
    </EmptyFrame>
  );
};

/** Whether an answer has nothing in it: an empty list, or nothing at all. */
const isNothing = (data: unknown) => data === null || data === undefined || (Array.isArray(data) && data.length === 0);

export const WatchView: typeof Kit.WatchView = ({
  watch,
  children,
  isEmpty = isNothing,
  empty,
  skeleton,
  size = "panel",
  className,
}) => {
  const say = useSay();
  const { status, data, error, retry } = watch;
  const line = size === "line";
  if (error?.code === "not_lent") return <NotLent what={error.what} size={size} className={className} />;

  const again = (
    <PlainButton variant={line ? "link" : "default"} size="sm" onClick={retry}>
      {say("retry")}
    </PlainButton>
  );
  const news = error ? (
    line ? (
      <Line icon="alert" action={again}>
        {error.message}
      </Line>
    ) : (
      <Alert tone="danger" actions={again}>
        {error.message}
      </Alert>
    )
  ) : status === "slow" ? (
    <span role="status" className="app-slow">
      <PixelOrbit size={14} />
      {say("stillLoading")}
    </span>
  ) : null;
  // `data` is null before the first answer, and an app may answer null: only `ok` tells them apart.
  const answered = status === "ok" || data !== null;
  const shown = answered
    ? isEmpty(data as Exclude<typeof data, null>) && empty !== undefined
      ? empty
      : children(data as Exclude<typeof data, null>)
    : error
      ? null
      : (skeleton ?? (line ? <Bone width={96} /> : <Skeleton />));
  if (line)
    return (
      <span className={cx("app-watch--line", className)}>
        {shown}
        {news}
      </span>
    );
  return (
    <div className={cx("app-watch", className)} aria-busy={status === "loading" || undefined}>
      {news}
      {shown}
    </div>
  );
};

import type { IconName, OpenKind } from "@agenteschat/app-kit";
import type * as Kit from "@agenteschat/app-kit/things";
import { cx, Icon, SearchSelect } from "@agenteschat/ui";
import { initialsOf } from "@agenteschat/ui/names";
import { PhotoOrInitials } from "@agenteschat/ui/photo-or-initials";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useNamed } from "../named";
import { usePage, useSay } from "../page";
import type { NamedAs, People } from "../wire";

/** `null`: nobody the page may know, and no letters stand for them. */
function Face({ person, size }: { person: NamedAs | null; size: "sm" | "md" }) {
  return (
    <span className={cx("ac-avatar ac-avatar--framed", size === "sm" && "ac-avatar--sm")} aria-hidden="true">
      {person ? (
        <PhotoOrInitials
          imageUrl={person.picture && `data:image/webp;base64,${person.picture}`}
          letters={initialsOf(person.name)}
        />
      ) : (
        <Icon name="person" size={size === "sm" ? 14 : 20} />
      )}
    </span>
  );
}

/** What stands for one thing on the page: pressed, it opens in the product. */
function Named({
  kind,
  id,
  opens,
  className,
  mark,
  name,
}: {
  kind: OpenKind;
  id: string;
  opens: boolean;
  className: string;
  mark: ReactNode;
  /** Undefined until the host said. */
  name: string | undefined;
}) {
  const { host } = usePage();
  const its = {
    className: cx("ac-iconline app-named", className),
    // Its place is kept while its name is on its way.
    "aria-busy": name === undefined || undefined,
    children: (
      <>
        {mark}
        <span className="app-named__name">{name ?? <span className="app-named__bone ac-skeleton" />}</span>
      </>
    ),
  };
  return opens ? <button type="button" {...its} onClick={() => host.open(kind, id)} /> : <span {...its} />;
}

export const Person: typeof Kit.Person = ({ id, size = "sm", opens = true, className }) => {
  const say = useSay();
  const person = useNamed("person", id);
  return (
    <Named
      kind="person"
      id={id}
      opens={opens}
      className={cx("app-person", `app-person--${size}`, className)}
      mark={<Face person={person ?? null} size={size} />}
      name={person === undefined ? undefined : (person?.name ?? say("someone"))}
    />
  );
};

const KINDS = {
  channel: ["channel", "aChannel"],
  file: ["file", "aFile"],
  wiki: ["book", "aWikiPage"],
  task: ["issue", "aTask"],
} as const satisfies Record<string, [IconName, string]>;

export const Thing: typeof Kit.Thing = ({ kind, id, opens = true, className }) => {
  const say = useSay();
  const thing = useNamed(kind, id);
  const [icon, unnamed] = KINDS[kind] ?? KINDS.file;
  return (
    <Named
      kind={kind}
      id={id}
      opens={opens}
      className={cx("app-thing", className)}
      mark={<Icon name={icon} size={16} />}
      name={thing === undefined ? undefined : (thing?.name ?? say(unnamed))}
    />
  );
};

/** So long after the last letter the host is asked. */
const TYPED_MS = 200;

/** The people that can be picked, as far as the page was told: all of them where they are few. */
function usePeople() {
  const { host } = usePage();
  const [known, setKnown] = useState<ReadonlyMap<string, People["people"][number]>>(new Map());
  const [asking, setAsking] = useState(false);
  /** Everyone is here: what is typed is looked for among them. */
  const all = useRef(false);
  const last = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const look = (typed: string) => {
    if (typed && all.current) return;
    const nth = ++last.current;
    clearTimeout(timer.current);
    setAsking(true);
    timer.current = setTimeout(
      () =>
        void host.ask({ type: "lookup", people: typed }).then((answer) => {
          const found = answer.ok ? (answer.value as People | null) : null;
          if (found) {
            if (!typed) all.current = !found.more;
            // Everyone came: whoever left the app's audience meanwhile is no longer there.
            const whole = !typed && all.current;
            setKnown((was) => new Map([...(whole ? [] : was), ...found.people.map((one) => [one.id, one] as const)]));
          }
          if (nth === last.current) setAsking(false);
        }),
      typed ? TYPED_MS : 0,
    );
  };
  return { people: [...known.values()], asking, look };
}

export const PersonPicker: typeof Kit.PersonPicker = ({
  value,
  onChange,
  label,
  placeholder,
  size,
  disabled,
  className,
}) => {
  const say = useSay();
  const { people, asking, look } = usePeople();
  const picked = useNamed("person", value);
  const isThere = people.some(({ id }) => id === value);
  const names = new Map<string, number>();
  for (const { name } of people) names.set(name, (names.get(name) ?? 0) + 1);
  return (
    <SearchSelect
      value={value ?? undefined}
      onValueChange={onChange}
      options={[
        ...(value === null || isThere
          ? []
          : [{ value, label: picked?.name ?? say("someone"), leading: <Face person={picked ?? null} size="sm" /> }]),
        ...people.map((person) => ({
          value: person.id,
          label: person.name,
          // Two of the same name are told apart.
          description: (names.get(person.name) ?? 0) > 1 && person.handle ? `@${person.handle}` : undefined,
          leading: <Face person={person} size="sm" />,
        })),
      ]}
      onSearch={look}
      loading={asking}
      labels={{
        search: say("search"),
        searchPlaceholder: say("search"),
        list: label ?? placeholder ?? say("choose"),
      }}
      aria-label={label}
      placeholder={placeholder ?? say("choose")}
      size={size}
      disabled={disabled}
      className={className}
    />
  );
};

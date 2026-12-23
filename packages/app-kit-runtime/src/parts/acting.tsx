import type * as Kit from "@agenteschat/app-kit";
import type { ButtonProps, TipProps } from "@agenteschat/app-kit";
import {
  cx,
  Menu as DropMenu,
  Icon,
  MenuItem as Item,
  MoreMenu as More,
  PixelOrbit,
  Button as PlainButton,
  type ButtonProps as PlainProps,
  Tip as TipOver,
} from "@agenteschat/ui";
import { isValidElement, type MouseEvent, type ReactElement, type ReactNode } from "react";
import { usePage } from "../page";
import { press } from "../refusal";

/** The app's three looks as the product's own. */
const LOOKS = { main: "primary", quiet: "default", danger: "danger" } as const;
const lookOf = (variant: keyof typeof LOOKS) => LOOKS[variant] ?? "default";

/** The kit's one look of a tip. */
const TIP_LOOK = "ac-msg__tip";

/**
 * A button of the page. While the app is Paused one built on a call is locked: it keeps its place and the focus, says
 * why on hover and focus, and presses do nothing.
 */
function KitButton({
  variant = "quiet",
  size,
  icon,
  label,
  loading,
  disabled,
  call,
  onPress,
  className,
  children,
  tip,
}: ButtonProps & { tip?: string }) {
  const locked = call?.refused ?? null;
  const words = children !== undefined && children !== null && children !== false && children !== "";
  const props: PlainProps = {
    variant: lookOf(variant),
    size,
    icon: locked ? "lock" : icon,
    iconOnly: !words,
    wrap: true,
    loading: loading || call?.pending,
    disabled,
    className: cx(locked && "app-locked", className),
    "aria-label": label,
    onClick: () => press(onPress),
  };
  const says = locked ?? tip ?? (words ? undefined : label);
  const button = (
    <PlainButton
      {...props}
      {...(locked ? { "aria-disabled": true, onClick: (e: MouseEvent) => e.preventDefault() } : {})}
    >
      {words ? children : undefined}
    </PlainButton>
  );
  return says ? (
    <TipOver button look={TIP_LOOK} tip={says}>
      {button}
    </TipOver>
  ) : (
    button
  );
}

export const Button: typeof Kit.Button = ({
  variant = "quiet",
  size,
  icon,
  label,
  loading,
  disabled,
  call,
  onPress,
  className,
  children,
}) => (
  <KitButton
    variant={variant}
    size={size}
    icon={icon}
    label={label}
    loading={loading}
    disabled={disabled}
    call={call}
    onPress={onPress}
    className={className}
  >
    {children}
  </KitButton>
);

/** Over a button the tip is the button's own: it opens on a long press too, and a tap still acts. */
const isButton = (child: ReactNode): child is ReactElement<ButtonProps> =>
  isValidElement(child) && child.type === Button;

export const Tip: typeof Kit.Tip = ({ title, className, children }: TipProps) =>
  isButton(children) ? (
    <KitButton {...children.props} tip={title} className={cx(children.props.className, className)} />
  ) : (
    <TipOver look={TIP_LOOK} tip={title} className={cx("app-tipped", className)} tabIndex={0} aria-description={title}>
      {children}
    </TipOver>
  );

export const SplitButton: typeof Kit.SplitButton = ({
  menu,
  label,
  variant = "quiet",
  size,
  icon,
  loading,
  disabled,
  call,
  onPress,
  className,
  children,
}) => (
  <span className={cx("app-split", className)}>
    <KitButton
      variant={variant}
      size={size}
      icon={icon}
      loading={loading}
      disabled={disabled}
      call={call}
      onPress={onPress}
    >
      {children}
    </KitButton>
    <DropMenu
      align="end"
      label={label}
      trigger={
        <PlainButton
          variant={lookOf(variant)}
          size={size}
          icon="chevronDown"
          iconOnly
          aria-label={label}
          disabled={disabled}
        />
      }
    >
      {menu}
    </DropMenu>
  </span>
);

/** The button a menu or a popover opens from. `handed` is what the opener puts on its trigger. */
export const Opener = ({
  title,
  variant,
  ...handed
}: { title: string; variant: keyof typeof LOOKS } & Omit<PlainProps, "title" | "variant" | "children">) => (
  <PlainButton {...handed} variant={lookOf(variant)} wrap>
    <span className="ac-btn__label">{title}</span>
    <Icon name="chevronDown" size={14} />
  </PlainButton>
);

export const Menu: typeof Kit.Menu = ({ title, icon, variant = "quiet", size, disabled, className, children }) => (
  <DropMenu
    label={title}
    trigger={
      <Opener title={title} icon={icon} variant={variant} size={size} disabled={disabled} className={className} />
    }
  >
    {children}
  </DropMenu>
);

export const MoreMenu: typeof Kit.MoreMenu = ({ label, disabled, loading, className, children }) => (
  <More label={label} disabled={disabled} loading={loading} className={className}>
    {children}
  </More>
);

export const MenuItem: typeof Kit.MenuItem = ({ icon, tone, meta, disabled, call, onPress, className, children }) => {
  const locked = call?.refused ?? null;
  return (
    <Item
      icon={locked ? "lock" : icon}
      mark={call?.pending ? <PixelOrbit size={14} /> : undefined}
      danger={tone === "danger"}
      disabled={disabled || call?.pending || locked !== null}
      description={locked ?? meta}
      onSelect={() => press(onPress)}
      className={className}
    >
      {children}
    </Item>
  );
};

export const Link: typeof Kit.Link = ({ to, className, children }) => {
  const { host } = usePage();
  return (
    <PlainButton variant="link" wrap className={className} role="link" onClick={() => host.go(to)}>
      {children}
    </PlainButton>
  );
};

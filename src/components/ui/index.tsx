"use client";

import { clsx, type ClassValue } from "clsx";
import { Loader2, X, type LucideIcon } from "lucide-react";
import { Dialog as DialogPrimitive, DropdownMenu, Switch as SwitchPrimitive, Tooltip } from "radix-ui";
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { twMerge } from "tailwind-merge";
import { useT } from "@/client/app-context";

export const cn = (...classes: ClassValue[]) => twMerge(clsx(classes));

/* ------------------------------------------------------------- buttons */

type Look = "primary" | "outline" | "quiet" | "danger";

const LOOKS: Record<Look, string> = {
  primary: "bg-ink text-canvas hover:opacity-85",
  outline: "border border-line-strong bg-canvas hover:bg-raise",
  quiet: "text-muted hover:bg-raise hover:text-ink",
  danger: "border border-bad/40 bg-canvas text-bad hover:bg-bad-soft",
};

interface ButtonProps extends ComponentProps<"button"> {
  look?: Look;
  size?: "sm" | "md";
  icon?: LucideIcon;
  busy?: boolean;
}

export const buttonClass = (look: Look = "outline", size: "sm" | "md" = "md") =>
  cn("inline-flex shrink-0 items-center justify-center gap-2 rounded-lg font-medium whitespace-nowrap transition-[background-color,opacity] disabled:pointer-events-none disabled:opacity-45", size === "sm" ? "h-8 px-3 text-[13px]" : "h-10 px-4 text-sm", LOOKS[look]);

export function Button({ look = "outline", size = "md", icon: Icon, busy, className, children, disabled, type = "button", ...rest }: ButtonProps) {
  return (
    <button type={type} disabled={disabled || busy} className={cn(buttonClass(look, size), className)} {...rest}>
      {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : Icon ? <Icon className="size-4" aria-hidden /> : null}
      {children}
    </button>
  );
}

interface IconButtonProps extends Omit<ComponentProps<"button">, "children"> {
  icon: LucideIcon;
  label: string;
  look?: Look;
  side?: "top" | "bottom" | "left" | "right";
}

export function IconButton({ icon: Icon, label, look = "quiet", side = "top", className, type = "button", ...rest }: IconButtonProps) {
  return (
    <Hint text={label} side={side}>
      <button type={type} aria-label={label} className={cn("inline-flex size-9 shrink-0 items-center justify-center rounded-lg transition-colors disabled:pointer-events-none disabled:opacity-40", LOOKS[look], className)} {...rest}>
        <Icon className="size-[18px]" aria-hidden />
      </button>
    </Hint>
  );
}

export function Hint({ text, side = "top", children }: { text: string; side?: "top" | "bottom" | "left" | "right"; children: ReactNode }) {
  return (
    <Tooltip.Provider delayDuration={400}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content side={side} sideOffset={6} className="z-50 max-w-64 animate-fade rounded-md bg-ink px-2.5 py-1.5 text-xs text-canvas">{text}</Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}

/* --------------------------------------------------------------- forms */

export const inputClass = "w-full rounded-lg border border-line-strong bg-canvas px-3 text-[15px] outline-none transition-colors focus:border-live focus:ring-1 focus:ring-live disabled:opacity-50";

export function Input({ className, ...rest }: ComponentProps<"input">) {
  return <input className={cn(inputClass, "h-10", className)} {...rest} />;
}

export function Textarea({ className, ...rest }: ComponentProps<"textarea">) {
  return <textarea className={cn(inputClass, "py-2 leading-relaxed", className)} {...rest} />;
}

export function Select({ className, ...rest }: ComponentProps<"select">) {
  return <select className={cn(inputClass, "h-10 pe-8", className)} {...rest} />;
}

export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string; children: (props: { id: string; "aria-describedby"?: string; "aria-invalid"?: boolean }) => ReactNode }) {
  const id = useId();
  const about = hint || error ? `${id}-about` : undefined;
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium">{label}</label>
      {children({ id, "aria-describedby": about, "aria-invalid": error ? true : undefined })}
      {(error || hint) && <p id={about} className={cn("text-[13px]", error ? "text-bad" : "text-faint")}>{error || hint}</p>}
    </div>
  );
}

export function Switch({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange(value: boolean): void; disabled?: boolean }) {
  return (
    <SwitchPrimitive.Root aria-label={label} checked={checked} onCheckedChange={onChange} disabled={disabled} className="relative h-6 w-10 shrink-0 rounded-full bg-line-strong transition-colors disabled:opacity-45 data-[state=checked]:bg-ink">
      <SwitchPrimitive.Thumb className="block size-[18px] translate-x-[3px] rounded-full bg-canvas transition-transform data-[state=checked]:translate-x-[19px]" />
    </SwitchPrimitive.Root>
  );
}

/** One setting: words on the left, control on the right. */
export function SettingRow({ title, detail, children }: { title: string; detail?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-4">
      <div className="min-w-0 flex-1 basis-60">
        <p className="text-sm font-medium">{title}</p>
        {detail && <p className="mt-0.5 text-[13px] text-faint">{detail}</p>}
      </div>
      {children}
    </div>
  );
}

/* ------------------------------------------------------------ feedback */

type Tone = "neutral" | "live" | "good" | "bad";
const TONES: Record<Tone, string> = { neutral: "bg-raise text-muted", live: "bg-live-soft text-live-ink", good: "bg-good-soft text-good", bad: "bg-bad-soft text-bad" };

export function Badge({ tone = "neutral", icon: Icon, children }: { tone?: Tone; icon?: LucideIcon; children: ReactNode }) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap", TONES[tone])}>
      {Icon && <Icon className="size-3.5" aria-hidden />}
      {children}
    </span>
  );
}

export function Notice({ tone = "neutral", icon: Icon, title, children, action }: { tone?: Tone; icon?: LucideIcon; title?: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className={cn("flex flex-wrap items-start gap-3 rounded-xl px-4 py-3 text-sm", TONES[tone], tone !== "neutral" && "text-ink")}>
      {Icon && <Icon className={cn("mt-0.5 size-4 shrink-0", tone === "live" && "text-live-ink", tone === "good" && "text-good", tone === "bad" && "text-bad")} aria-hidden />}
      <div className="min-w-0 flex-1 basis-56">
        {title && <p className="font-medium">{title}</p>}
        {children && <div className={cn(title && "mt-0.5 text-muted")}>{children}</div>}
      </div>
      {action}
    </div>
  );
}

/** Nobody should look at a spinner forever: after a while it offers to load the page again. */
export function Spinner({ label }: { label: string }) {
  const t = useT();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 12_000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="flex flex-col items-center gap-3 py-16 text-center" role="status">
      <Loader2 className="size-5 animate-spin text-faint" aria-hidden />
      <span className="sr-only">{label}</span>
      {slow && <><p className="text-sm text-muted">{t("loadSlow")}</p><Button size="sm" onClick={() => window.location.reload()}>{t("tryAgain")}</Button></>}
    </div>
  );
}

export function Empty({ icon: Icon, title, children, action }: { icon: LucideIcon; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-16 text-center">
      <Icon className="size-6 text-faint" aria-hidden />
      <p className="mt-3 font-medium">{title}</p>
      {children && <p className="mt-1 max-w-sm text-sm text-faint">{children}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

/* ------------------------------------------------------------- dialogs */

interface DialogProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  title: string;
  description?: string;
  children?: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}

export function Dialog({ open, onOpenChange, title, description, children, footer, wide }: DialogProps) {
  const t = useT();
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 animate-fade bg-black/40" />
        <DialogPrimitive.Content aria-describedby={description ? undefined : ""} className={cn("fixed inset-x-0 bottom-0 z-50 flex max-h-[88dvh] animate-slide-up flex-col rounded-t-2xl border bg-canvas pb-[env(safe-area-inset-bottom)] sm:inset-x-auto sm:top-1/2 sm:bottom-auto sm:left-1/2 sm:w-full sm:-translate-x-1/2 sm:-translate-y-1/2 sm:animate-fade sm:rounded-2xl", wide ? "sm:max-w-3xl" : "sm:max-w-md")}>
          <div className="flex items-start gap-3 px-5 pt-5">
            <div className="min-w-0 flex-1">
              <DialogPrimitive.Title className="text-base font-semibold [overflow-wrap:anywhere]">{title}</DialogPrimitive.Title>
              {description && <DialogPrimitive.Description className="mt-1 text-sm text-muted">{description}</DialogPrimitive.Description>}
            </div>
            <DialogPrimitive.Close aria-label={t("close")} className="-me-1.5 -mt-1.5 inline-flex size-9 items-center justify-center rounded-lg text-muted hover:bg-raise"><X className="size-[18px]" aria-hidden /></DialogPrimitive.Close>
          </div>
          {children && <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-4 pb-5">{children}</div>}
          {footer && <div className="flex flex-wrap justify-end gap-2 border-t px-5 py-4">{footer}</div>}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** A panel that slides in from the side, or up from the bottom on phones. */
export function Sheet({ open, onOpenChange, title, side, children }: { open: boolean; onOpenChange(open: boolean): void; title: string; side: "left" | "bottom"; children: ReactNode }) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 animate-fade bg-black/40" />
        <DialogPrimitive.Content aria-describedby="" className={cn("fixed z-50 flex flex-col bg-canvas", side === "left" ? "inset-y-0 left-0 w-[min(19rem,86vw)] animate-slide-left bg-side" : "inset-x-0 bottom-0 h-[86dvh] animate-slide-up rounded-t-2xl border-t pb-[env(safe-area-inset-bottom)]")}>
          <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

interface Question {
  title: string;
  detail?: string;
  confirm: string;
  danger?: boolean;
}

const ConfirmContext = createContext<(question: Question) => Promise<boolean>>(async () => false);

/** `await confirm({...})` before anything that cannot be undone. */
export const useConfirm = () => useContext(ConfirmContext);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const t = useT();
  const [question, setQuestion] = useState<Question | null>(null);
  const answer = useRef<(value: boolean) => void>(() => undefined);
  const ask = useCallback((next: Question) => {
    setQuestion(next);
    return new Promise<boolean>((resolve) => {
      answer.current = resolve;
    });
  }, []);
  const finish = (value: boolean) => {
    setQuestion(null);
    answer.current(value);
  };
  return (
    <ConfirmContext value={ask}>
      {children}
      <Dialog
        open={question !== null}
        onOpenChange={(open) => !open && finish(false)}
        title={question?.title ?? ""}
        description={question?.detail}
        footer={
          <>
            <Button look="quiet" onClick={() => finish(false)}>{t("cancel")}</Button>
            <Button look={question?.danger ? "danger" : "primary"} onClick={() => finish(true)}>{question?.confirm}</Button>
          </>
        }
      />
    </ConfirmContext>
  );
}

/* --------------------------------------------------------------- menus */

export const Menu = DropdownMenu.Root;
export const MenuTrigger = DropdownMenu.Trigger;

export function MenuContent({ children, align = "start", side, className }: { children: ReactNode; align?: "start" | "center" | "end"; side?: "top" | "bottom"; className?: string }) {
  return (
    <DropdownMenu.Portal>
      <DropdownMenu.Content align={align} side={side} sideOffset={6} collisionPadding={12} className={cn("z-50 max-h-[min(26rem,var(--radix-dropdown-menu-content-available-height))] min-w-52 animate-rise overflow-y-auto rounded-xl border border-line-strong bg-canvas p-1 shadow-lg shadow-black/5", className)}>
        {children}
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  );
}

export function MenuItem({ icon: Icon, children, danger, className, asChild, ...rest }: { icon?: LucideIcon; danger?: boolean } & ComponentProps<typeof DropdownMenu.Item>) {
  return (
    <DropdownMenu.Item className={cn("flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm outline-none data-[disabled]:pointer-events-none data-[disabled]:opacity-45 data-[highlighted]:bg-raise", danger && "text-bad", className)} asChild={asChild} {...rest}>
      {/* With asChild the item becomes its child, which must then be the only one. */}
      {asChild ? children : <>{Icon && <Icon className="size-4 shrink-0 text-faint" aria-hidden />}{children}</>}
    </DropdownMenu.Item>
  );
}

export const MenuLabel = ({ children }: { children: ReactNode }) => <DropdownMenu.Label className="px-2.5 pt-2 pb-1 text-xs text-faint">{children}</DropdownMenu.Label>;
export const MenuLine = () => <DropdownMenu.Separator className="my-1 h-px bg-line" />;

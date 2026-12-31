"use client";

import {
  Focus,
  FolderKanban,
  Inbox,
  LayoutGrid,
  Library,
  Lightbulb,
  LogOut,
  Moon,
  Orbit,
  PanelLeftClose,
  Repeat,
  Settings2,
  Sun,
  CircleDollarSign,
  ListChecks,
} from "lucide-react";
import { SidebarItem } from "./SidebarItem";
import { RailPill } from "./RailPill";
import { AeviaWordmark } from "@/components/brand/AeviaWordmark";
import { AeviaArc } from "@/components/brand/AeviaArc";
import { SidebarSearch } from "./SidebarSearch";
import { isAnyDialogOpen } from "@/components/ui/useEscapeClose";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createClient } from "@/lib/supabase/client";
import { useProfile } from "@/components/shell/ProfileProvider";
import { useAiBusy } from "@/lib/ai-busy";
import { useStore } from "@/lib/store";
import { useTheme } from "next-themes";
import { cn } from "@/lib/cn";

/**
 * Decluttered navigation (approved 2026-12-29):
 * primary = Today, Plan, Aevia AI, Focus.
 * Everything else lives behind two disclosures — Library (capture/organise)
 * and the avatar account menu (membership/settings/theme/sign out).
 * Neither disclosure is ever full-screen.
 */
export function Sidebar({
  hidden,
  onVisibilityChange,
}: {
  hidden: boolean;
  onVisibilityChange: (hidden: boolean) => void;
}) {
  const aiBusy = useAiBusy((s) => s.count > 0);
  const arcState = aiBusy ? "thinking" as const : "idle" as const;
  const pathname = usePathname();
  const setFocusOpen = useStore((s) => s.setFocusModeOpen);
  const focusOpen = useStore((s) => s.focusModeOpen);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const libraryButtonRef = useRef<HTMLButtonElement>(null);
  const mobileLibraryButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => { setLibraryOpen(false); }, [pathname]);

  // Cmd/Ctrl-K opens Library with search focused, from anywhere in the shell.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        // Item 29: never steal focus from under an open modal.
        if (isAnyDialogOpen()) return;
        event.preventDefault();
        setLibraryOpen(true);
        window.setTimeout(() => {
          document.querySelector<HTMLInputElement>("#aevia-library-panel input")?.focus();
        }, 0);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const planActive = ["/plan", "/tasks", "/calendar"].includes(pathname ?? "");
  const libraryActive = ["/inbox", "/thoughts", "/projects", "/commitments", "/focus-world"].includes(pathname ?? "");
  // Floating-dock indicator: which of the 5 mobile items is active (-1 =
  // none, e.g. Membership/Settings — the gold rule hides). Mirrors the
  // active logic the items themselves use.
  const dockIndex =
    pathname === "/today" || pathname?.startsWith("/today")
      ? 0
      : planActive
        ? 1
        : pathname === "/aevia" || pathname?.startsWith("/aevia")
          ? 2
          : focusOpen
            ? 3
            : libraryActive || libraryOpen
              ? 4
              : -1;

  return (
    <>
      <header className="fixed inset-x-0 top-0 z-30 flex h-14 items-center justify-between border-b border-[var(--border)] bg-[var(--surface)]/95 px-4 backdrop-blur-sm md:hidden">
        <Link href="/today" aria-label="Aevia home"><AeviaWordmark size="md" state={arcState} /></Link>
        <span role="status" aria-live="polite" className="sr-only">{aiBusy ? "Aevia is thinking…" : ""}</span>
        <AccountMenu onVisibilityChange={onVisibilityChange} />
      </header>

      {/* Mobile floating dock (direction C, approved 2026-12-30): detached
          solid bar, no blur, no filled active cell — active is gold icon +
          label plus one shared gold rule that slides between items. */}
      <nav aria-label="Primary" className="mobile-dock fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-30 flex items-stretch justify-between rounded-[26px] border border-[var(--border-strong)] bg-[var(--surface-2)] p-2.5 md:hidden">
        <SidebarItem mobile href="/today" icon={<LayoutGrid size={21} />} label="Today" />
        <SidebarItem mobile href="/plan" icon={<ListChecks size={21} />} label="Plan" active={planActive} />
        <SidebarItem mobile href="/aevia" icon={<AeviaArc size={21} state={arcState} />} label="Aevia AI" />
        <button type="button" onClick={() => setFocusOpen(true)} aria-label="Focus" className={cn("relative flex min-h-[54px] flex-1 flex-col items-center justify-center gap-[3px] px-0.5 text-[10.5px]", focusOpen ? "font-semibold text-gold" : "font-medium text-fg-muted")}>
          <span className="flex h-[21px] w-[21px] items-center justify-center"><Focus size={21} /></span>
          <span className="whitespace-nowrap">Focus</span>
        </button>
        <button
          ref={mobileLibraryButtonRef}
          type="button"
          onClick={() => setLibraryOpen((v) => !v)}
          aria-label="Library"
          aria-expanded={libraryOpen}
          aria-controls="aevia-library-panel"
          className={cn("relative flex min-h-[54px] flex-1 flex-col items-center justify-center gap-[3px] px-0.5 text-[10.5px]", libraryActive || libraryOpen ? "font-semibold text-gold" : "font-medium text-fg-muted")}
        >
          <span className="flex h-[21px] w-[21px] items-center justify-center"><Library size={21} /></span>
          <span className="whitespace-nowrap">Library</span>
        </button>
        <span aria-hidden="true" className="pointer-events-none absolute inset-x-2.5 bottom-[13px] h-[3px]">
          <span
            className="mobile-dock-rule flex h-full w-1/5 justify-center"
            style={{ transform: dockIndex >= 0 ? `translateX(${dockIndex * 100}%)` : undefined, opacity: dockIndex >= 0 ? 1 : 0 }}
          >
            <span className="h-[3px] w-4 rounded-full bg-gold" />
          </span>
        </span>
      </nav>

      {hidden ? (
        <button
          type="button"
          className="rail-pill fixed left-4 top-4 z-40 hidden text-fg-muted md:block"
          onClick={() => onVisibilityChange(false)}
          aria-label="Show navigation"
        >
          <RailPill label="Show navigation"><Library size={17} /></RailPill>
        </button>
      ) : (
        <aside aria-label="Primary" className="fixed bottom-0 left-0 top-0 z-30 hidden h-screen w-[76px] flex-col items-center border-r border-[var(--border)] bg-[var(--surface)]/70 py-5 backdrop-blur-sm md:flex">
          <Link href="/today" aria-label="Aevia home" className="mb-8 text-[13px] tracking-[0.06em] text-fg">Λ<span className="font-semibold text-gold">E</span>VIΛ</Link>
          <nav className="flex flex-col items-center gap-1.5">
            <SidebarItem rail href="/today" icon={<LayoutGrid size={19} />} label="Today" />
            <SidebarItem rail href="/plan" icon={<ListChecks size={19} />} label="Plan" active={planActive} />
            <SidebarItem rail href="/aevia" icon={<AeviaArc size={19} state={arcState} />} label="Aevia AI" />
            <button type="button" onClick={() => setFocusOpen(true)} aria-label="Focus" className="rail-pill text-fg-muted">
              <RailPill label="Focus"><Focus size={19} /></RailPill>
            </button>
          </nav>
          <div className="mt-auto flex flex-col items-center gap-2">
            <button
              ref={libraryButtonRef}
              type="button"
              onClick={() => setLibraryOpen((v) => !v)}
              aria-label="Library"
              aria-expanded={libraryOpen}
              aria-controls="aevia-library-panel"
              className={cn("rail-pill", libraryActive || libraryOpen ? "text-fg" : "text-fg-muted")}
            >
              <RailPill label="Library" active={libraryActive || libraryOpen}>
                <span className={cn("flex h-5 w-5 items-center justify-center", libraryActive ? "text-gold" : "")}><Library size={19} /></span>
              </RailPill>
            </button>
            <AccountMenu rail onVisibilityChange={onVisibilityChange} />
          </div>
        </aside>
      )}

      {libraryOpen && (
        <LibraryPanel
          onClose={() => {
            setLibraryOpen(false);
            (window.innerWidth >= 768 ? libraryButtonRef : mobileLibraryButtonRef).current?.focus();
          }}
        />
      )}
    </>
  );
}

function LibraryPanel({ onClose }: { onClose: () => void }) {
  const pathname = usePathname();
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Item 21: autofocus hijacks the mobile keyboard (and scroll) the
    // moment Library opens by tap. Only auto-focus with a fine pointer;
    // ⌘K focuses explicitly from its own handler.
    if (window.matchMedia("(pointer: fine)").matches) {
      panelRef.current?.querySelector<HTMLInputElement>("input")?.focus();
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const row = (href: string, icon: ReactNode, label: string) => {
    const active = pathname === href;
    return (
      <Link
        key={href}
        href={href}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex min-h-[44px] items-center gap-3 border-b border-[var(--border)] px-1 py-2.5 text-[13px] last:border-b-0",
          active ? "font-semibold text-fg" : "text-fg-muted hover:text-fg"
        )}
      >
        <span className={cn("flex h-5 w-5 items-center justify-center", active ? "text-gold" : "")}>{icon}</span>
        {label}
        {active && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-gold" aria-hidden="true" />}
      </Link>
    );
  };

  return (
    <>
      <button type="button" aria-label="Close library" onClick={onClose} className="fixed inset-0 z-40 cursor-default bg-black/30 md:bg-transparent" />
      <div
        ref={panelRef}
        id="aevia-library-panel"
        role="dialog"
        aria-label="Library"
        className="fixed inset-x-3 bottom-[calc(6.25rem+env(safe-area-inset-bottom))] z-50 max-h-[62dvh] overflow-y-auto [overscroll-behavior:contain] rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)] p-4 shadow-2xl md:inset-x-auto md:bottom-5 md:left-[88px] md:max-h-[calc(100dvh-40px)] md:w-[300px]"
      >
        <div className="mx-auto mb-3 h-1 w-9 rounded-full bg-[var(--border-strong)] md:hidden" aria-hidden="true" />
        <SidebarSearch variant="panel" />
        <p className="mt-4 text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-subtle">Capture</p>
        <div>
          {row("/inbox", <Inbox size={17} />, "Inbox")}
          {row("/thoughts", <Lightbulb size={17} />, "Thoughts")}
        </div>
        <p className="mt-4 text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-subtle">Organise</p>
        <div>
          {row("/projects", <FolderKanban size={17} />, "Projects")}
          {row("/commitments", <Repeat size={17} />, "Commitments")}
          {row("/focus-world", <Orbit size={17} />, "Focus World")}
        </div>
      </div>
    </>
  );
}

function AccountMenu({ rail = false, onVisibilityChange }: { rail?: boolean; onVisibilityChange: (hidden: boolean) => void }) {
  const { displayName } = useProfile();
  const pathname = usePathname();
  const { resolvedTheme, setTheme } = useTheme();
  const [email, setEmail] = useState("");
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let subscription: { unsubscribe: () => void } | undefined;
    try {
      const supabase = createClient();
      supabase.auth.getUser().then(({ data }) => setEmail(data.user?.email ?? ""));
      const { data } = supabase.auth.onAuthStateChange((_event, session) => setEmail(session?.user.email ?? ""));
      subscription = data.subscription;
    } catch {
      setEmail("");
    }
    return () => subscription?.unsubscribe();
  }, []);

  useEffect(() => { setOpen(false); }, [pathname]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  if (!email) return null;
  const initial = (displayName || email).trim().charAt(0).toUpperCase() || "A";
  const isDark = resolvedTheme !== "light";

  const itemClass = "flex min-h-[44px] w-full items-center gap-3 border-b border-[var(--border)] px-1 py-2.5 text-left text-[13px] text-fg-muted last:border-b-0 hover:text-fg";

  return (
    <div className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Account menu"
        aria-expanded={open}
        aria-haspopup="menu"
        className={rail ? "rail-pill text-fg-muted" : "flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--surface-2)] text-[13px] font-semibold text-fg"}
      >
        {rail ? (
          <RailPill label="Account" active={open}>
            <span className="flex h-6 w-6 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--surface-2)] text-[11px] font-semibold text-fg">{initial}</span>
          </RailPill>
        ) : initial}
      </button>
      {open && (
        <>
          <button type="button" aria-label="Close account menu" onClick={() => setOpen(false)} className="fixed inset-0 z-40 cursor-default" />
          <div
            role="menu"
            aria-label="Account"
            className={cn(
              "fixed z-50 w-[260px] rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)] p-4 shadow-2xl [overscroll-behavior:contain]",
              rail ? "bottom-5 left-[88px]" : "right-3 top-[60px]"
            )}
          >
            <p className="truncate text-[13px] font-semibold text-fg">{displayName || email}</p>
            {displayName && <p className="truncate text-[11px] text-fg-muted">{email}</p>}
            <div className="mt-3">
              <Link href="/membership" role="menuitem" className={itemClass}><CircleDollarSign size={17} />Membership</Link>
              <Link href="/settings/password" role="menuitem" className={itemClass}><Settings2 size={17} />Settings</Link>
              <button type="button" role="menuitem" className={itemClass} onClick={() => setTheme(isDark ? "light" : "dark")}>
                {isDark ? <Sun size={17} /> : <Moon size={17} />}{isDark ? "Light theme" : "Dark theme"}
              </button>
              {rail && (
                <button type="button" role="menuitem" className={itemClass} onClick={() => { setOpen(false); onVisibilityChange(true); }}>
                  <PanelLeftClose size={17} />Hide navigation
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                className={cn(itemClass, "text-fg-muted")}
                onClick={async () => { try { await createClient().auth.signOut(); window.location.assign("/signin"); } catch { window.location.assign("/signin"); } }}
              >
                <LogOut size={17} />Sign out
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

"use client";

import {
  Calendar,
  Lightbulb,
  LogOut,
  LayoutGrid,
  ListChecks,
  PanelLeftClose,
  PanelLeftOpen,
  Settings2,
  FolderKanban,
  Repeat,
  Orbit,
  Inbox,
  CircleDollarSign,
} from "lucide-react";
import { SidebarItem } from "./SidebarItem";
import { RailPill } from "./RailPill";
import { AeviaWordmark } from "@/components/brand/AeviaWordmark";
import { AeviaArc } from "@/components/brand/AeviaArc";
import { ThemeToggle } from "./ThemeToggle";
import { SidebarSearch } from "./SidebarSearch";
import Link from "next/link";
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useProfile } from "@/components/shell/ProfileProvider";
import { useAiBusy } from "@/lib/ai-busy";

export function Sidebar({
  hidden,
  onVisibilityChange,
}: {
  hidden: boolean;
  onVisibilityChange: (hidden: boolean) => void;
}) {
  const aiBusy = useAiBusy((s) => s.count > 0);
  const arcState = aiBusy ? "thinking" as const : "idle" as const;
  return (
    <>
      <header className="fixed inset-x-0 top-0 z-30 flex h-14 items-center justify-between border-b border-[var(--border)] bg-[var(--surface)]/95 px-4 backdrop-blur-sm md:hidden">
        <Link href="/today" aria-label="Aevia home"><AeviaWordmark size="md" state={arcState} /></Link>
        <span role="status" aria-live="polite" className="sr-only">{aiBusy ? "Aevia is thinking…" : ""}</span>
        <div className="flex items-center gap-1"><AccountMenu compact /><ThemeToggle /></div>
      </header>

      <nav className="fixed inset-x-0 bottom-0 z-30 grid h-16 grid-cols-6 border-t border-[var(--border)] bg-[var(--surface)]/95 px-2 pb-[env(safe-area-inset-bottom)] backdrop-blur-sm md:hidden">
        <SidebarItem mobile href="/today" icon={<LayoutGrid size={16} />} label="Today" />
        <SidebarItem mobile href="/tasks" icon={<ListChecks size={16} />} label="Tasks" />
        <SidebarItem mobile href="/aevia" icon={<AeviaArc size={16} state={arcState} />} label="Aevia AI" />
        <SidebarItem mobile href="/calendar" icon={<Calendar size={16} />} label="Calendar" />
        <SidebarItem mobile href="/thoughts" icon={<Lightbulb size={16} />} label="Thoughts" />
        <SidebarItem mobile href="/focus-world" icon={<Orbit size={16} />} label="World" />
      </nav>

      {hidden ? (
        <button
          type="button"
          className="rail-pill fixed left-4 top-4 z-40 hidden text-fg-muted md:block"
          onClick={() => onVisibilityChange(false)}
          aria-label="Show navigation"
        >
          <RailPill label="Show navigation"><PanelLeftOpen size={17} /></RailPill>
        </button>
      ) : (
        <aside aria-label="Primary" className="fixed bottom-0 left-0 top-0 z-30 hidden h-screen w-[76px] flex-col items-center border-r border-[var(--border)] bg-[var(--surface)]/70 py-5 backdrop-blur-sm md:flex">
          <Link href="/today" aria-label="Aevia home" className="mb-6 text-[13px] tracking-[0.06em] text-fg">Λ<span className="font-semibold text-gold">E</span>VIΛ</Link>
          <SidebarSearch compact />
          <nav className="mt-2 flex flex-1 flex-col items-center gap-1.5">
            <SidebarItem rail href="/today" icon={<LayoutGrid size={19} />} label="Today" />
            <SidebarItem rail href="/tasks" icon={<ListChecks size={19} />} label="Tasks" />
            <SidebarItem rail href="/calendar" icon={<Calendar size={19} />} label="Calendar" />
            <SidebarItem rail href="/aevia" icon={<AeviaArc size={19} state={arcState} />} label="Aevia AI" />
            <SidebarItem rail href="/inbox" icon={<Inbox size={19} />} label="Inbox" />
            <SidebarItem rail href="/focus-world" icon={<Orbit size={19} />} label="Focus World" />
            <SidebarItem rail href="/thoughts" icon={<Lightbulb size={19} />} label="Thoughts" />
            <SidebarItem rail href="/projects" icon={<FolderKanban size={19} />} label="Projects" />
            <SidebarItem rail href="/commitments" icon={<Repeat size={19} />} label="Commitments" />
          </nav>
          <div className="flex flex-col items-center gap-2">
            <SidebarItem rail href="/membership" icon={<CircleDollarSign size={19} />} label="Membership" />
            <ThemeToggle rail />
            <button type="button" className="rail-pill text-fg-muted" onClick={() => onVisibilityChange(true)} aria-label="Hide navigation"><RailPill label="Hide navigation"><PanelLeftClose size={17} /></RailPill></button>
            <AccountMenu compact rail />
          </div>
        </aside>
      )}
    </>
  );
}

function AccountMenu({ compact = false, rail = false }: { compact?: boolean; rail?: boolean }) {
  const { displayName } = useProfile();
  const [email, setEmail] = useState("");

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

  if (!email) return null;
  return <div className="flex items-center justify-between gap-2">
    {!compact && <span className="min-w-0 truncate text-[11px] text-fg-muted" title={email}>{displayName || email}</span>}
    <div className={`flex shrink-0 items-center ${rail ? "flex-col gap-2" : `gap-1 ${compact ? "flex-col" : ""}`}`}>
      {rail ? <>
        <Link href="/settings/password" className="rail-pill text-fg-muted" aria-label="Account settings"><RailPill label="Account settings"><Settings2 size={17} /></RailPill></Link>
        <button type="button" className="rail-pill text-fg-muted" aria-label="Sign out" onClick={async () => { try { await createClient().auth.signOut(); window.location.assign("/signin"); } catch { window.location.assign("/signin"); } }}><RailPill label="Sign out"><LogOut size={17} /></RailPill></button>
      </> : <>
        <Link href="/membership" className="btn btn-ghost h-8 w-8 p-0" aria-label="Membership"><CircleDollarSign size={14} /></Link>
        <Link href="/settings/password" className="btn btn-ghost h-8 w-8 p-0" aria-label="Account settings"><Settings2 size={14} /></Link>
        <button type="button" className="btn btn-ghost h-8 w-8 p-0" aria-label="Sign out" onClick={async () => { try { await createClient().auth.signOut(); window.location.assign("/signin"); } catch { window.location.assign("/signin"); } }}><LogOut size={14} /></button>
      </>}
    </div>
  </div>;
}

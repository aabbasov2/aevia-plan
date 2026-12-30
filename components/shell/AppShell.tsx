"use client";

import { usePathname } from "next/navigation";
import { Sidebar } from "./Sidebar";
import { DndProvider } from "./DndProvider";
import { useEffect, useState, type ReactNode } from "react";
import { FocusExperienceOverlay } from "@/components/today/FocusExperienceOverlay";
import { useStore } from "@/lib/store";
import { Focus } from "lucide-react";
import { shellMode } from "./app-shell-routes";
import { isPublicRoute } from "@/lib/public-routes";
import { ToastHost } from "@/components/ui/Toast";
import { useAiBusy } from "@/lib/ai-busy";
import { AuthRevealOverlay } from "@/components/auth/AuthShell";

const SIDEBAR_VISIBILITY_KEY = "aevia-sidebar-hidden";

export function AppShell({ children }: { children: ReactNode }) {
  const aiBusy = useAiBusy((s) => s.count > 0);
  const pathname = usePathname();
  const [sidebarHidden, setSidebarHidden] = useState(false);

  useEffect(() => {
    setSidebarHidden(window.localStorage.getItem(SIDEBAR_VISIBILITY_KEY) === "true");
  }, []);

  function updateSidebarVisibility(hidden: boolean) {
    setSidebarHidden(hidden);
    window.localStorage.setItem(SIDEBAR_VISIBILITY_KEY, String(hidden));
  }

  const mode = shellMode(pathname, isPublicRoute);
  // "not-found": children is Next's app/not-found.tsx (real 404). Render
  // it bare — never mask unknown routes with "Coming soon", and never
  // wrap them in the authenticated app shell.
  if (mode !== "app") return <>{children}<AuthRevealOverlay /><ToastHost /></>;

  return (
    <DndProvider>
      <div
        className="min-h-screen"
        data-sidebar-hidden={sidebarHidden ? "true" : "false"}
      >
        <Sidebar
          hidden={sidebarHidden}
          onVisibilityChange={updateSidebarVisibility}
        />
        <main
          id="main-content"
          tabIndex={-1}
          className={`min-h-screen min-w-0 overflow-x-hidden pb-[calc(86px+env(safe-area-inset-bottom))] pt-14 transition-[margin] duration-200 md:pb-0 md:pt-0 ${
            sidebarHidden ? "md:ml-0" : "md:ml-[76px]"
          }`}
        >
          {children}
        </main>
        {aiBusy && <div aria-hidden="true" className="ai-edge-glow" />}
        <AuthRevealOverlay />
        <FocusExperienceOverlay />
        <ToastHost />
        <FocusReopenButton />
      </div>
    </DndProvider>
  );
}

function FocusReopenButton() {
  const session = useStore((state) => state.focusSession);
  const open = useStore((state) => state.focusModeOpen);
  const setOpen = useStore((state) => state.setFocusModeOpen);
  if (!session || open || (session.status !== "running" && session.status !== "paused")) return null;
  return <button type="button" onClick={() => setOpen(true)} className="fixed bottom-[calc(98px+env(safe-area-inset-bottom))] right-5 z-40 inline-flex h-11 md:bottom-5 items-center gap-2 rounded-full border border-[var(--gold)]/40 bg-[var(--surface)] px-4 text-[12px] text-fg shadow-xl hover:bg-[var(--surface-2)]"><Focus size={15} className="text-gold"/>Return to focus</button>;
}

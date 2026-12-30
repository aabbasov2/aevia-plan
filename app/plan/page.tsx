"use client";

import { Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import TasksPage from "@/app/tasks/page";
import CalendarPage from "@/app/calendar/page";
import { cn } from "@/lib/cn";

/**
 * Plan merges Tasks and Calendar into one primary destination
 * (decluttered navigation, approved 2026-12-29). Existing /tasks and
 * /calendar routes remain as aliases; this page switches between the
 * same views with a segmented control.
 */
function PlanView() {
  const params = useSearchParams();
  const view = params.get("view") === "calendar" ? "calendar" : "tasks";
  return (
    <div>
      <div className="mx-auto max-w-[1240px] px-4 pt-6 sm:px-6 lg:px-10">
        <div role="tablist" aria-label="Plan view" className="inline-flex rounded-full border border-[var(--border-strong)] bg-[var(--surface)] p-1">
          {(["tasks", "calendar"] as const).map((option) => (
            <Link
              key={option}
              role="tab"
              aria-selected={view === option}
              href={option === "tasks" ? "/plan" : "/plan?view=calendar"}
              className={cn(
                "flex min-h-[36px] items-center rounded-full px-4 text-[13px] capitalize transition-colors",
                view === option ? "bg-[var(--gold-soft)] font-semibold text-fg" : "text-fg-muted hover:text-fg"
              )}
            >
              {option}
            </Link>
          ))}
        </div>
      </div>
      {view === "calendar" ? <CalendarPage /> : <TasksPage />}
    </div>
  );
}

export default function PlanPage() {
  return (
    <Suspense>
      <PlanView />
    </Suspense>
  );
}

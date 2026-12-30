"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import Sidebar from "@/components/Sidebar";
import { MobileTabBar, MobileTopBar } from "@/components/MobileNav";
import useMediaQuery from "@/components/useMediaQuery";
import { JobsProvider } from "@/components/JobProgress";
import { applyTheme, readStoredChoice, resolveTheme } from "@/lib/theme";
import { applyMode, readStoredMode } from "@/lib/displayMode";
import { ConfirmProvider } from "@/components/ConfirmDialog";

// Three shells for three widths, and the desktop one is the app as it always
// was:
//
//   ≥1024  the sidebar, collapsible, beside the page at its full padding.
//   768–   the sidebar held to its 64px icon rail — the expanded 224px would
//   1023   leave a tablet's page too narrow for most of its tables — with the
//          page's gutters drawn in to match.
//   <768   no sidebar at all: a sticky top bar and a bottom tab bar
//          (MobileNav), 16px gutters, and room at the foot of the page for the
//          tab bar so nothing ends up underneath it.
//
// Every class that changes a narrow layout is behind max-md: or md:max-lg:, so
// the desktop classes are the ones that were here before, unconditionally.
const WIDE_PAGES = ["/", "/pipeline", "/discovery", "/outreach"];

export default function AppShell({ children }: { children: React.ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  const tablet = useMediaQuery("(min-width: 768px) and (max-width: 1023px)");
  // The pages laid out for a big monitor: from the wide breakpoint up their
  // column lets go of its cap and runs edge to edge with a 32px gutter.
  // Every other page, and these below that width, keep the centred column.
  const pathname = usePathname();
  // The theme and the display mode live on <html>, put there before React
  // runs. A page that redirects while it is loading (/settings, to its first
  // section) has React draw the document again, which takes both off — a dark
  // app turned white. So they are put back on every page change.
  useEffect(() => {
    applyTheme(resolveTheme(readStoredChoice()));
    applyMode(readStoredMode());
  }, [pathname]);
  const wide = WIDE_PAGES.includes(pathname) || /^\/pipeline\/(?!new$)[^/]+$/.test(pathname);
  // Every other page gets the same big-monitor scale by rule (.wide-compact
  // in globals.css), edge to edge like the pages above.
  const compact = !wide;
  // JobsProvider wraps the whole shell, so a long-running job's progress —
  // the header pill, the tab title, each page's panel — survives moving
  // between pages (JobProgress.tsx).
  return (
    <JobsProvider>
    <ConfirmProvider>
    <div>
      <Sidebar collapsed={collapsed || tablet} onToggle={() => setCollapsed((c) => !c)} />
      <MobileTopBar />
      <main
        className={`min-h-dvh transition-[margin] ${wide && pathname.startsWith("/pipeline") ? "pipeline-scope" : ""} max-md:ml-0 md:max-lg:ml-16 ${collapsed ? "ml-16" : "ml-56"}`}
      >
        <div className={`mx-auto max-w-6xl px-10 py-10 wide:max-w-none wide:px-8 wide:py-6 ${compact ? "wide-compact" : ""} max-md:px-4 max-md:pb-[calc(var(--tabbar-h)+env(safe-area-inset-bottom)+24px)] m-page-top md:max-lg:px-6 md:max-lg:py-8`}>
          {children}
        </div>
      </main>
      <MobileTabBar />
    </div>
    </ConfirmProvider>
    </JobsProvider>
  );
}

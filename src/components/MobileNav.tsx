"use client";

// The phone's shell, drawn only below md where the sidebar is not: a slim
// sticky bar across the top and a tab bar along the bottom.
//
// The tab bar carries the four places a phone is actually opened for — the
// dashboard, the pipeline, Monk Mode and Iman — and a More tab that raises a
// sheet holding every other page, with Settings, the theme, the display mode
// and Sign out at its foot.
//
// The top bar holds the page's own actions behind a ⋯ button (PageActions
// portals into it). On a section's own page it has no row of its own: it is
// clear, and the page's heading sits in it, the way an iOS large title does.
// Once that heading has scrolled away the bar frosts over and says the title
// instead — the page is never titled twice at once. Below a section (a lead, a
// client) it is a bar throughout, with the way back at its left.

import Link from "next/link";
import DisplayModeToggle from "@/components/DisplayModeToggle";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  IconChevronLeft,
  IconDots,
  IconGitBranch,
  IconLayoutDashboard,
  IconMoonStars,
} from "@tabler/icons-react";
import { logout } from "@/lib/actions/auth";
import Icon from "@/components/Icons";
import ImanAvatar from "@/components/ImanAvatar";
import { LogoIconChip } from "@/components/Logo";
import Sheet from "@/components/Sheet";
import ThemeToggle from "@/components/ThemeToggle";
import { JobPill } from "@/components/JobProgress";
import {
  activeHref,
  COPILOT,
  isUnder,
  NAV,
  NAV_GROUPS,
  SETTINGS,
} from "@/components/navConfig";

// The id PageActions portals a page's actions menu into.
export const TOPBAR_ACTIONS_ID = "mobile-topbar-actions";

const TABS = [
  { href: "/", label: "Home", Glyph: IconLayoutDashboard },
  { href: "/pipeline", label: "Pipeline", Glyph: IconGitBranch },
  { href: "/monk-mode", label: "Monk", Glyph: IconMoonStars },
] as const;

// Everything the tab bar does not already carry, in the sidebar's order but
// without its headings: nine tiles are found faster as one grid of three than
// as four short groups.
const TAB_HREFS = new Set<string>([...TABS.map((t) => t.href), COPILOT.href]);
const MORE_ITEMS = NAV_GROUPS.flatMap((g) => g.items).filter((i) => !TAB_HREFS.has(i.href));

// Pages with a path below their section's but reached by the tabs at its head,
// so they are one of its pages rather than something to come back from.
const TABBED = /^\/(settings|monk-mode)\/[^/]+$|^\/ad-hub\/(desires|research)$/;

function tabActive(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : isUnder(pathname, href);
}

// The page's name, from the same nav the sidebar lights. Pages that are not a
// nav item of their own (the activity log) fall back to the app's name.
function titleFor(pathname: string): { title: string; href: string | null } {
  if (isUnder(pathname, COPILOT.href)) return { title: COPILOT.label, href: COPILOT.href };
  if (isUnder(pathname, SETTINGS.href)) return { title: SETTINGS.label, href: SETTINGS.href };
  if (isUnder(pathname, "/activity")) return { title: "Activity", href: "/activity" };
  const href = activeHref(pathname);
  const item = NAV.find((n) => n.href === href);
  return item ? { title: item.label, href: item.href } : { title: "Spine Scale", href: null };
}

export function MobileTopBar() {
  const pathname = usePathname();
  const { title, href } = titleFor(pathname);
  // A page below its section's root (a lead, a client, a concept) gets a way
  // back up to the list it came from.
  const nested = href !== null && href !== "/" && pathname !== href && !TABBED.test(pathname);
  const [headingVisible, setHeadingVisible] = useState(true);
  // What the bar says once the heading is gone: the heading itself.
  const [heading, setHeading] = useState<string | null>(null);
  const bar = useRef<HTMLElement>(null);
  // The page's own back link (data-back), which knows its exact way up — a
  // creative's concept, a lead's own channel. It is hidden on a phone, and the
  // chevron stands in for it.
  const [back, setBack] = useState<{ href: string; label: string } | null>(null);

  useEffect(() => {
    const link = document.querySelector<HTMLAnchorElement>("main a[data-back]");
    setBack(
      link
        ? {
            href: link.getAttribute("href") ?? "/",
            label: (link.textContent ?? "").replace(/^\s*←\s*/, "").trim(),
          }
        : null,
    );
    // A row of tabs or filters that runs off the side opens with the one that
    // is on in view.
    document.querySelectorAll<HTMLElement>("main .segment, main .m-pill-row").forEach((row) => {
      const on = row.querySelector<HTMLElement>('.segment-item-on, [aria-pressed="true"], [aria-current="page"]');
      if (!on || row.scrollWidth <= row.clientWidth) return;
      const r = row.getBoundingClientRect();
      const o = on.getBoundingClientRect();
      if (o.right > r.right || o.left < r.left) row.scrollLeft += o.left - r.left - (r.width - o.width) / 2;
    });
    const h1 = document.querySelector("main h1");
    setHeading(h1?.textContent?.trim() || null);
    if (!h1) {
      setHeadingVisible(false);
      return;
    }
    setHeadingVisible(true);
    const io = new IntersectionObserver(
      ([entry]) => setHeadingVisible(entry.isIntersecting),
      // Counted as gone once it is under the bar rather than off the screen —
      // or, where the heading sits in the bar's own row, once it is halfway
      // out of that row. Both are measured from below the notch.
      { rootMargin: `-${(parseFloat(getComputedStyle(bar.current ?? h1).paddingTop) || 0) + (nested ? 48 : 24)}px 0px 0px 0px` },
    );
    io.observe(h1);
    return () => io.disconnect();
  }, [pathname, nested]);

  // The Dashboard's bar scrolls away with the page: logo and name inline,
  // set off by whitespace rather than a divider or a frosted background.
  if (pathname === "/") {
    return (
      // 25px clear of the status bar: iOS blurs what sits closer to it than
      // that, and the logo was in it.
      <header className="px-4 pt-[calc(env(safe-area-inset-top)+25px)] md:hidden">
        <div className="flex h-11 items-center gap-3">
          <Link href="/" aria-label="Dashboard" className="flex shrink-0 items-center gap-2.5">
            <LogoIconChip className="!h-8 !w-8 !rounded-[8px]" />
            <span className="display text-[16px] font-medium text-ink">Spine Scale</span>
          </Link>
          <div className="flex-1" />
          <JobPill variant="topbar" />
          {/* PageActions portals the ⋯ button in here. */}
          <div id={TOPBAR_ACTIONS_ID} className="flex shrink-0 items-center" />
        </div>
      </header>
    );
  }

  return (
    <header
      ref={bar}
      data-clear={!nested && headingVisible ? "" : undefined}
      className={`m-topbar md:hidden ${nested ? "" : "m-topbar-merge"}`}
    >
      <div className={`flex h-12 items-center gap-1 pr-2 ${nested ? "pl-1" : "pl-4"}`}>
        {nested ? (
          <Link
            href={back?.href ?? href}
            aria-label={`Back to ${back?.label ?? title}`}
            className="flex h-11 max-w-[45%] shrink-0 items-center gap-0.5 rounded-[10px] pl-1.5 pr-2 text-[15px] text-accent active:bg-wash"
          >
            <IconChevronLeft size={22} stroke={2} className="shrink-0" />
            <span className={`truncate ${headingVisible ? "" : "hidden"}`}>{back?.label ?? title}</span>
          </Link>
        ) : null}
        <div
          aria-hidden={headingVisible}
          className={`display min-w-0 flex-1 truncate text-[16px] font-semibold text-ink transition-opacity ${
            headingVisible ? "opacity-0" : "opacity-100"
          }`}
        >
          {heading ?? title}
        </div>
        <JobPill variant="topbar" />
        {/* PageActions portals the ⋯ button in here. */}
        <div id={TOPBAR_ACTIONS_ID} className="flex shrink-0 items-center" />
      </div>
    </header>
  );
}

// The on-screen keyboard, as far as a page can see it.
//
// Two things are kept on <html> for CSS to read: --vvh, the visual viewport's
// height (what is actually on screen above the keyboard), and data-keyboard
// while a keyboard is up. Android with interactive-widget=resizes-content
// shrinks the layout itself; iOS Safari ignores that key and only shrinks the
// visual viewport, so this is the fallback that lets the copilot's composer
// ride above the keyboard there too. With the keyboard up the tab bar steps
// out of the way (globals.css), because a bar of navigation squeezed between
// the keyboard and a text field is space the field needs.
function useKeyboardViewport() {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const root = document.documentElement;
    let tallest = vv.height;
    const update = () => {
      tallest = Math.max(tallest, vv.height, window.innerHeight);
      const el = document.activeElement as HTMLElement | null;
      const editing =
        !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
      const open = editing && vv.height < tallest * 0.8;
      root.style.setProperty("--vvh", `${Math.round(vv.height)}px`);
      if (open) root.dataset.keyboard = "";
      else delete root.dataset.keyboard;
    };
    // A rotation changes what "full height" means.
    const reset = () => {
      tallest = 0;
      update();
    };
    update();
    vv.addEventListener("resize", update);
    window.addEventListener("focusin", update);
    window.addEventListener("focusout", update);
    window.addEventListener("orientationchange", reset);
    return () => {
      vv.removeEventListener("resize", update);
      window.removeEventListener("focusin", update);
      window.removeEventListener("focusout", update);
      window.removeEventListener("orientationchange", reset);
      root.style.removeProperty("--vvh");
      delete root.dataset.keyboard;
    };
  }, []);
}

export function MobileTabBar() {
  const pathname = usePathname();
  const [moreOpen, setMoreOpen] = useState(false);
  useKeyboardViewport();

  // Any navigation — a tile in the sheet, or the back gesture — puts it away.
  useEffect(() => setMoreOpen(false), [pathname]);

  const onTab = TABS.some((t) => tabActive(pathname, t.href)) || isUnder(pathname, COPILOT.href);
  const moreActive = moreOpen || !onTab;
  const current = activeHref(pathname);

  return (
    <>
      <nav
        aria-label="Primary"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-line/70 bg-panel/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-md backdrop-saturate-150 md:hidden"
      >
        <div className="mx-auto flex h-[var(--tabbar-h)] max-w-lg items-stretch">
          {TABS.map((t) => (
            <TabLink key={t.href} href={t.href} label={t.label} active={!moreOpen && tabActive(pathname, t.href)}>
              <t.Glyph size={22} stroke={1.75} />
            </TabLink>
          ))}
          <TabLink
            href={COPILOT.href}
            label={COPILOT.label}
            active={!moreOpen && isUnder(pathname, COPILOT.href)}
          >
            <ImanAvatar size="nav" />
          </TabLink>
          <button
            type="button"
            onClick={() => setMoreOpen((o) => !o)}
            aria-expanded={moreOpen}
            aria-haspopup="dialog"
            className={`tab-item ${moreActive ? "tab-item-on" : ""}`}
          >
            <IconDots size={22} stroke={1.75} />
            <span>More</span>
          </button>
        </div>
      </nav>

      <Sheet open={moreOpen} onClose={() => setMoreOpen(false)} title="All pages">
        <div className="space-y-4 pt-1">
          <div>
              <div className="grid grid-cols-3 gap-2">
                {MORE_ITEMS.map((item) => {
                  const on = item.href === current;
                  return (
                    <Link
                      key={item.href}
                      href={item.link ?? item.href}
                      className={`flex min-h-[76px] flex-col items-center justify-center gap-1.5 rounded-[14px] border px-2 py-3 text-center text-xs font-medium transition-transform active:scale-[0.97] ${
                        on
                          ? "border-accent/30 bg-accent/10 text-accent"
                          : "border-line bg-surface text-ink-soft"
                      }`}
                    >
                      <item.Glyph size={22} stroke={1.75} />
                      <span className="leading-tight">{item.label}</span>
                    </Link>
                  );
                })}
              </div>
          </div>
          <section className="space-y-1 border-t border-line/60 pt-3">
            <Link
              href={SETTINGS.href}
              className={`flex h-11 items-center gap-2 rounded-[10px] px-3 text-sm ${
                isUnder(pathname, SETTINGS.href) ? "nav-active" : "text-muted active:bg-wash"
              }`}
            >
              <SETTINGS.Glyph size={20} stroke={1.75} className="shrink-0" />
              {SETTINGS.label}
            </Link>
            <ThemeToggle collapsed={false} />
            <DisplayModeToggle variant="sidebar" />
            <form action={logout}>
              <button
                type="submit"
                className="flex h-11 w-full items-center gap-2 rounded-[10px] px-3 text-left text-sm text-muted active:bg-wash"
              >
                <Icon name="logout" />
                Sign out
              </button>
            </form>
          </section>
        </div>
      </Sheet>
    </>
  );
}

function TabLink({
  href,
  label,
  active,
  children,
}: {
  href: string;
  label: string;
  active: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`tab-item ${active ? "tab-item-on" : ""}`}
    >
      {children}
      <span>{label}</span>
    </Link>
  );
}

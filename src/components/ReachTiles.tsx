// The ways to reach a clinic, on a phone.
//
// A lead can have two of these or seven, and the row has to look meant either
// way. So the layout is chosen by how many there are, and every row is filled
// edge to edge:
//
//   1      one wide row: what it is, where it goes, and a chevron
//   2      two halves, each with its detail beside the icon
//   3–5    one row of equal columns, the icon over its name
//   6+     two rows, the longer one first; the shorter is stretched to match

import { IconChevronRight } from "@tabler/icons-react";

export interface ReachItem {
  key: string;
  label: string;
  // Where it goes, in a few characters: a number, a domain, a town. Shown
  // where there is room for it.
  detail?: string | null;
  // A count worth seeing from the icon alone: ads running.
  badge?: string | null;
  href: string;
  icon: React.ReactNode;
  // An "r g b" triple or a var holding one.
  hue: string;
}

export default function ReachTiles({ items }: { items: ReachItem[] }) {
  const n = items.length;
  if (n === 0) return null;
  const wide = n <= 2;
  const perRow = n <= 5 ? n : Math.ceil(n / 2);
  return (
    <div className="flex flex-wrap gap-2">
      {items.map((i) => {
        const external = !i.href.startsWith("tel:");
        return (
          <a
            key={i.key}
            href={i.href}
            {...(external ? { target: "_blank", rel: "noreferrer" } : {})}
            style={{ flexBasis: `calc(${100 / perRow}% - 8px)` }}
            className={`flex min-w-0 grow rounded-[14px] border border-line/70 bg-wash/40 transition-transform active:scale-[0.97] active:bg-wash ${
              wide ? "items-center gap-3 px-3 py-2.5" : "flex-col items-center gap-1.5 px-1 py-2.5"
            }`}
          >
            <span
              className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
              style={{ color: `rgb(${i.hue})`, background: `rgb(${i.hue} / 0.14)` }}
              aria-hidden
            >
              {i.icon}
              {!wide && i.badge && (
                <span className="num absolute -right-1.5 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-semibold text-white">
                  {i.badge}
                </span>
              )}
            </span>
            {wide ? (
              <>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-ink">{i.label}</span>
                  {(i.detail || i.badge) && <span className="block truncate text-xs text-muted">{i.detail ?? i.badge}</span>}
                </span>
                {n === 1 && <IconChevronRight size={18} stroke={1.75} className="shrink-0 text-muted" aria-hidden />}
              </>
            ) : (
              <span className={`max-w-full truncate font-medium text-ink-soft ${perRow > 4 ? "text-[11px]" : "text-xs"}`}>{i.label}</span>
            )}
          </a>
        );
      })}
    </div>
  );
}

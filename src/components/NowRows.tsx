// The Now card on a phone: three rows, always the same three, in the order the
// day goes — the follow-ups that are due, the first emails that are ready, and
// whatever else is due or overdue. Each is a pane of the card's own glass with
// its count in the disc at the left, and opens the list it counts.
//
// A row with nothing in it stays, with a tick for its number: the card keeps
// its shape from one day to the next, and "nothing due" is worth reading.

import Link from "next/link";
import Icon from "@/components/Icons";
import { IconCheck } from "@tabler/icons-react";

export interface NowRow {
  key: string;
  n: number;
  // What the row says with something in it, and with nothing.
  label: string;
  detail: string;
  empty: string;
  href: string;
  // An "r g b" var.
  hue: string;
}

export default function NowRows({ rows }: { rows: NowRow[] }) {
  return (
    <ul className="space-y-1.5">
      {rows.map((r) => {
        const none = r.n === 0;
        return (
          <li key={r.key}>
            <Link href={r.href} className="now-row glass-panel flex min-h-[57px] items-center gap-3 px-3 py-2.5 transition-transform active:scale-[0.98]">
              <span
                className="flex h-8 min-w-8 shrink-0 items-center justify-center rounded-full bg-[var(--glass-chip-strong)] px-1.5 text-[14px] font-medium shadow-[0_1px_2px_rgba(28,27,39,0.07)] [font-variant-numeric:proportional-nums]"
                style={{ color: none ? "rgb(var(--c-ok))" : `rgb(${r.hue})` }}
              >
                {none ? <IconCheck size={15} stroke={2.25} aria-hidden /> : r.n > 999 ? "999+" : r.n}
              </span>
              <span className="min-w-0 flex-1">
                <span className={`block truncate text-[13.5px] leading-[19px] [font-variant-numeric:normal] ${none ? "text-muted" : "text-ink"}`}>{none ? r.empty : r.label}</span>
                {!none && <span className="block truncate text-[11.5px] leading-[16px] text-muted">{r.detail}</span>}
              </span>
              <Icon name="chevronRight" className="h-4 w-4 shrink-0 text-muted/70" />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

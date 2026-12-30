"use client";

// A section that is folded away on a phone and simply there on a desktop.
//
// A lead or a client page holds everything about a record, which is right on a
// wide screen and seven screens of scrolling on a phone. Below md each of
// these draws as one row naming the section, and opens on a tap; from md up
// the row is not drawn and the content never folds, so the desktop is the page
// it always was. The content is always in the document (hidden, not removed),
// so a half-filled form survives being folded.
//
// anchor: the id a link elsewhere on the page jumps to. Following one opens
// the section it points at.

import { useEffect, useState } from "react";
import { IconChevronDown } from "@tabler/icons-react";

export default function MobileFold({
  title,
  hint,
  anchor,
  className = "",
  defaultOpen = false,
  children,
}: {
  title: string;
  // One short reading, at the right of the row: a score, a count.
  hint?: React.ReactNode;
  anchor?: string;
  className?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);

  useEffect(() => {
    if (!anchor) return;
    const follow = () => {
      if (window.location.hash === `#${anchor}`) setOpen(true);
    };
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, [anchor]);

  return (
    <div className={`min-w-0 ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="m-fold-row md:hidden"
      >
        <span className="min-w-0 flex-1 truncate text-left text-[15px] font-medium text-ink">{title}</span>
        {hint != null && <span className="num shrink-0 text-[13px] text-muted">{hint}</span>}
        <IconChevronDown
          size={18}
          stroke={1.75}
          aria-hidden
          className={`shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>
      <div className={open ? "max-md:mt-2" : "max-md:hidden"}>{children}</div>
    </div>
  );
}

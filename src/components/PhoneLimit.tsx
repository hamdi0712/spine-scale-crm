"use client";

// A long list on a phone, a page of it at a time: the first 25 items and a
// button for 25 more. Only the drawing is held back (.m-limit in globals.css),
// so counts and filters still speak for the whole list, and a desktop shows
// all of it with no button.

import { useEffect, useState } from "react";

const STEP = 25;

export default function PhoneLimit({
  count,
  resetKey = "",
  children,
}: {
  count: number;
  // Changes when the list is a different list (a filter, a search), which
  // starts it from the top again.
  resetKey?: string;
  children: React.ReactNode;
}) {
  const [pages, setPages] = useState(1);
  useEffect(() => setPages(1), [resetKey]);
  // A handful over is just drawn: a button for one more row is worse than the row.
  const over = count - pages * STEP;
  const left = over > 5 ? over : 0;
  return (
    <div className="m-limit" data-pages={left > 0 ? Math.min(pages, 12) : undefined}>
      {children}
      {left > 0 && (
        <button type="button" onClick={() => setPages((p) => (p >= 12 ? 1000 : p + 1))} className="btn mt-3 w-full justify-center md:hidden">
          Show {pages >= 12 ? left : Math.min(STEP, left)} more
          <span className="num text-muted">{left} left</span>
        </button>
      )}
    </div>
  );
}

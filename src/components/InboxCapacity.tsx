// The day's sending on a phone: the total against the room there is, and a
// bar per inbox under it.
//
// The bars share the card's width between them whatever their number — one
// runs edge to edge, two are halves, three are thirds, and a fourth starts a
// second row that is filled the same way — so there is never a gap where an
// inbox would have been.

export interface InboxReading {
  id: string;
  short: string;
  sent: number;
  limit: number;
}

// One hue each, in the order the inboxes are in. Red is kept for over.
export const INBOX_HUES = ["var(--c-accent)", "var(--c-teal)", "var(--c-purple)", "var(--c-pink)"];

export default function InboxCapacity({ inboxes }: { inboxes: InboxReading[] }) {
  const sent = inboxes.reduce((n, i) => n + i.sent, 0);
  const limit = inboxes.reduce((n, i) => n + i.limit, 0);
  // Room is per inbox: one that is over does not use up another's.
  const left = inboxes.reduce((n, i) => n + Math.max(0, i.limit - i.sent), 0);
  const perRow = inboxes.length <= 3 ? inboxes.length : 2;
  return (
    <section
      aria-label="Sent today"
      className="card overflow-hidden p-4"
      style={{
        backgroundImage:
          "radial-gradient(120% 140% at 0% 0%, rgb(var(--c-accent) / 0.16), transparent 58%), radial-gradient(90% 120% at 100% 100%, rgb(var(--c-teal) / 0.08), transparent 60%)",
      }}
    >
      <div className="flex items-end justify-between gap-3">
        <p className="flex items-baseline gap-2">
          <span className="text-[32px] font-semibold leading-none tracking-tight text-ink [font-variant-numeric:proportional-nums]">{sent}</span>
          <span className="text-[15px] text-muted">
            of <span className="num">{limit}</span> sent today
          </span>
        </p>
        <span
          className={`num mb-0.5 inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-xs font-medium ${
            left > 0 ? "bg-accent-soft text-accent" : "bg-ok-soft text-ok"
          }`}
        >
          {left > 0 ? `${left} left` : "All sent"}
        </span>
      </div>
      <ul className="mt-4 flex flex-wrap gap-x-3 gap-y-3.5">
        {inboxes.map((i, n) => {
          const over = i.sent > i.limit;
          const hue = over ? "var(--c-bad)" : INBOX_HUES[n % INBOX_HUES.length];
          const pct = i.limit > 0 ? Math.min(100, (i.sent / i.limit) * 100) : 0;
          return (
            <li key={i.id} className="min-w-0 grow" style={{ flexBasis: `calc(${100 / perRow}% - 12px)` }}>
              <div className="h-1 overflow-hidden rounded-[2px]" style={{ background: `rgb(${hue} / 0.2)` }} aria-hidden>
                <div className="h-full rounded-[2px]" style={{ width: `${pct}%`, background: `rgb(${hue})` }} />
              </div>
              <div className="mt-2 flex items-baseline justify-between gap-1.5 text-[13px]">
                <span className="truncate text-muted">{i.short}</span>
                <span className={`num font-medium ${over ? "text-bad" : "text-ink"}`}>
                  {i.sent}
                  <span className="font-normal text-muted">/{i.limit}</span>
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

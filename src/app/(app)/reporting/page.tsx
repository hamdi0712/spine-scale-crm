import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { computeMetrics } from "@/lib/kpi";
import { fmtDate, fmtMoneyCents, fmtPct } from "@/lib/format";
import { ClientStatusBadge, FlaggedValue } from "@/components/Badge";

export const dynamic = "force-dynamic";

export default async function ReportingPage() {
  const clients = await prisma.client.findMany({
    orderBy: [{ status: "asc" }, { clinicName: "asc" }],
    include: { reports: { orderBy: { weekStart: "desc" }, take: 1 } },
  });

  return (
    <div>
      <h1 className="display text-[32px] font-semibold">Reports</h1>
      <p className="helper-text mt-1.5 text-sm text-muted">
        Latest reported week per client, against target KPIs
      </p>

      <div className="card mt-8 overflow-x-auto">
        <table className="m-cards m-cards-dense w-full">
          <thead>
            <tr>
              <th className="th">Client</th>
              <th className="th">Status</th>
              <th className="th">Last week</th>
              <th className="th">Leads</th>
              <th className="th">CPL</th>
              <th className="th">Lead→Booked</th>
              <th className="th">Show rate</th>
            </tr>
          </thead>
          <tbody>
            {clients.map((client) => {
              const latest = client.reports[0];
              const m = latest ? computeMetrics(latest) : null;
              return (
                <tr key={client.id} className="hover:bg-wash/70">
                  <td data-m="primary" className="td">
                    <Link
                      href={`/reporting/${client.id}`}
                      className="font-medium text-ink hover:underline"
                    >
                      {client.clinicName}
                    </Link>
                  </td>
                  <td data-label="Status" className="td">
                    <ClientStatusBadge status={client.status} />
                  </td>
                  <td data-label="Last week" className="td num text-xs">
                    {latest ? fmtDate(latest.weekStart) : "—"}
                  </td>
                  <td data-label="Leads" className="td num">
                    {latest ? latest.leads : "—"}
                  </td>
                  <td data-label="CPL" className="td">
                    {m ? (
                      <FlaggedValue value={fmtMoneyCents(m.cpl)} flag={m.cplFlag} />
                    ) : (
                      <span className="text-muted">—</span>
                    )}
                  </td>
                  <td data-label="Lead→Booked" className="td">
                    {m ? (
                      <FlaggedValue
                        value={fmtPct(m.leadToBooked)}
                        flag={m.leadToBookedFlag}
                      />
                    ) : (
                      <span className="text-muted">—</span>
                    )}
                  </td>
                  <td data-label="Show rate" className="td">
                    {m ? (
                      <FlaggedValue
                        value={fmtPct(m.showRate)}
                        flag={m.showRateFlag}
                      />
                    ) : (
                      <span className="text-muted">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
            {clients.length === 0 && (
              <tr>
                <td className="td text-muted" colSpan={7}>
                  No clients yet — reporting starts once a client is on the
                  books.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

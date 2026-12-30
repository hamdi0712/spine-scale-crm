import PageActions from "@/components/PageActions";
import Link from "next/link";
import { importDiscoveryCandidates } from "@/lib/actions/discovery";
import { loadPipelineSettings } from "@/lib/pipelineSettingsStore";
import DiscoveryImportWizard from "@/components/DiscoveryImportWizard";

// Reads the pipeline settings for the confirm step's cost estimate, so this
// page is per-request like every other one that touches the database — a
// prerendered estimate would be the settings as they stood at build time.
export const dynamic = "force-dynamic";

// The live half of the import: same three steps, same mapping, same confirm —
// the rows arrive from an actor run instead of a file. The token stays on the
// server (src/lib/apify.ts); this page never sees it.
export default async function ApifyImportPage() {
  return (
    <div className="max-w-4xl">
      <div className="mb-6 flex items-end justify-between gap-4 max-md:flex-col max-md:items-stretch max-md:gap-4">
        <div>
          <Link data-back
            href="/discovery"
            className="max-md:hidden text-sm text-accent hover:underline"
          >
            ← Discovery
          </Link>
          <h1 className="display mt-2 text-[32px] font-semibold">
            Import from Apify
          </h1>
          <p className="helper-text mt-1.5 text-sm text-muted">
            Run an actor or a saved task and map what it returns — same mapping
            and duplicate checks as the CSV import
          </p>
        </div>
        <PageActions className="flex shrink-0 flex-wrap gap-2">
          {/* Every run from this screen is counted against its input JSON —
              the history is where that count is read, and where a search that
              has stopped paying says so. */}
          <Link href="/discovery/search-history?channel=linkedin" className="btn">
            Search history
          </Link>
          <Link href="/discovery/import" className="btn">
            Import a CSV
          </Link>
        </PageActions>
      </div>
      <DiscoveryImportWizard
        action={importDiscoveryCandidates}
        source="apify"
        settings={await loadPipelineSettings()}
      />
    </div>
  );
}

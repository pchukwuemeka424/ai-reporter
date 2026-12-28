import Link from "next/link";
import { MIN_WRITING_SCORE } from "@/lib/content/editorial";
import { cn } from "@/lib/utils";

export function WritingBadge({ score, outdated = false }: { score?: number | null; outdated?: boolean }) {
  if (typeof score !== "number") {
    return <span className="text-[11px] text-muted-foreground">Writing: not scored</span>;
  }
  return (
    <span
      className={cn(
        "text-[11px] font-medium",
        outdated ? "text-muted-foreground" : score >= MIN_WRITING_SCORE ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400",
      )}
    >
      Writing: {score}/10{outdated ? " (outdated)" : ""}
    </span>
  );
}

export function WritingScore({
  score,
  grammarIssues = [],
  outdated = false,
}: {
  score?: number | null;
  grammarIssues?: string[];
  outdated?: boolean;
}) {
  if (typeof score !== "number") {
    return (
      <div className="mt-4 border-t pt-3 text-sm text-muted-foreground">
        Writing score: not scored yet.{" "}
        <Link href="/dashboard/scores" className="underline">
          View post scores
        </Link>
      </div>
    );
  }
  const passed = score >= MIN_WRITING_SCORE && grammarIssues.length === 0;
  return (
    <div className="mt-4 border-t pt-3">
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="font-medium">Writing quality</span>
        <span className={passed ? "font-semibold text-emerald-600" : "font-semibold text-amber-600"}>{score}/10</span>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        Grammar, natural English, professionalism, and focus. At least {MIN_WRITING_SCORE}/10 is required.
      </p>
      {outdated ? (
        <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
          This post was edited. This score is for the previous text and will be updated after rescoring.
        </p>
      ) : null}
      {grammarIssues.length > 0 ? (
        <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-amber-700 dark:text-amber-400">
          {grammarIssues.map((issue, index) => (
            <li key={index}>{issue}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

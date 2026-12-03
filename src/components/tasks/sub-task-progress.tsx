import { cn } from "@/lib/utils";

interface SubTaskProgressProps {
  progress: { total: number; resolved: number };
  className?: string;
}

const R = 5;
const CIRCUMFERENCE = 2 * Math.PI * R;

export const isProgressComplete = (p: SubTaskProgressProps["progress"]) =>
  p.total > 0 && p.resolved >= p.total;

export const progressLabel = (p: SubTaskProgressProps["progress"]) =>
  `${p.resolved} of ${p.total} sub-tasks resolved`;

/** GitHub-style ring: blue while open, green once every sub-task is resolved. */
export function SubTaskProgressRing({
  progress,
  className,
}: SubTaskProgressProps) {
  const ratio = progress.total ? progress.resolved / progress.total : 0;
  return (
    <svg
      viewBox="0 0 14 14"
      aria-hidden
      className={cn(
        "size-3.5 shrink-0 -rotate-90",
        isProgressComplete(progress) ? "text-emerald-500" : "text-blue-500",
        className,
      )}
    >
      <circle
        cx="7"
        cy="7"
        r={R}
        fill="none"
        strokeWidth="2"
        className="stroke-muted-foreground/25"
      />
      <circle
        cx="7"
        cy="7"
        r={R}
        fill="none"
        strokeWidth="2"
        stroke="currentColor"
        strokeLinecap="round"
        strokeDasharray={CIRCUMFERENCE}
        strokeDashoffset={CIRCUMFERENCE * (1 - ratio)}
        className={cn(ratio === 0 && "opacity-0")}
      />
    </svg>
  );
}

/** Ring + tabular `resolved/total`, for cards and rows. */
export function SubTaskProgressChip({
  progress,
  className,
}: SubTaskProgressProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 tabular-nums",
        isProgressComplete(progress)
          ? "text-emerald-600 dark:text-emerald-400"
          : "text-muted-foreground",
        className,
      )}
    >
      <SubTaskProgressRing progress={progress} />
      <span aria-hidden>
        {progress.resolved}/{progress.total}
      </span>
      <span className="sr-only">{progressLabel(progress)}</span>
    </span>
  );
}

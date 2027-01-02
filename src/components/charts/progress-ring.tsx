import { cn } from "@/lib/utils";

interface ProgressRingProps {
  percentage: number;
  size?: number;
  strokeWidth?: number;
  className?: string;
  color?: string;
}

export default function ProgressRing({
  percentage,
  size = 64,
  strokeWidth = 8,
  className,
  color = "text-primary",
}: ProgressRingProps) {
  const clampedPercentage = Math.min(Math.max(percentage, 0), 100);
  const radius = (size - strokeWidth) / 2;

  return (
    <div className={cn("relative flex items-center justify-center", className)}>
      <svg
        width={size}
        height={size}
        className="transform -rotate-90"
      >
        {/* Background circle */}
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke="currentColor"
          strokeWidth={strokeWidth}
          fill="transparent"
          className="text-muted-foreground/20"
        />
        {/* Progress circle */}
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke="currentColor"
          strokeWidth={strokeWidth}
          fill="transparent"
          pathLength={100}
          strokeDasharray={100}
          strokeDashoffset={100 - clampedPercentage}
          strokeLinecap="round"
          className={cn("progress-ring__progress", color)}
        />
      </svg>
      <span className="absolute text-xs font-semibold tabular-nums">
        {Math.round(clampedPercentage)}%
      </span>
    </div>
  );
}

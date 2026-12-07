import { cn } from "@/lib/utils";

export function Progress({ value = 0, className }: { value?: number; className?: string }) {
  const clamped = Math.max(0, Math.min(100, value));
  return (
    <div className={cn("relative h-2 w-full overflow-hidden rounded-full bg-[#1F2937]", className)}>
      <div
        className="h-full bg-[#00e676] transition-all duration-200"
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}

export function Separator({ className }: { className?: string }) {
  return <div className={cn("h-px w-full bg-[#1F2937]", className)} />;
}

export function Alert({
  variant = "info",
  title,
  children,
  className,
}: {
  variant?: "info" | "error";
  title: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "rounded-lg border p-3 text-xs",
        variant === "error"
          ? "border-[#FF1744]/40 bg-[#FF1744]/10 text-[#F4F4F5]"
          : "border-[#22D3EE]/30 bg-[#22D3EE]/10 text-[#F4F4F5]",
        className
      )}
    >
      <div className="font-semibold mb-1">{title}</div>
      <div className="text-[#9CA3AF] leading-relaxed">{children}</div>
    </div>
  );
}

import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition-colors",
  {
    variants: {
      variant: {
        default: "border-[#22D3EE]/30 bg-[#22D3EE]/10 text-[#22D3EE]",
        emerald: "border-[#00e676]/30 bg-[#00e676]/10 text-[#00e676]",
        amber: "border-[#ffd740]/30 bg-[#ffd740]/10 text-[#ffd740]",
        crimson: "border-[#FF1744]/30 bg-[#FF1744]/10 text-[#FF1744]",
        muted: "border-[#1F2937] bg-[#171E26] text-[#9CA3AF]",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

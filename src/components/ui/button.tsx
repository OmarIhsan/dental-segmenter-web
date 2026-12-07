import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#22D3EE] disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-3.5 [&_svg]:shrink-0 cursor-pointer",
  {
    variants: {
      variant: {
        default: "bg-[#22D3EE] text-[#0B0E11] hover:bg-[#38BDF8]",
        emerald: "bg-[#00e676] text-[#003314] hover:bg-[#1aff8c] font-bold",
        secondary: "bg-[#171E26] text-[#F4F4F5] border border-[#1F2937] hover:bg-[#1E2732] hover:border-[#374151]",
        outline: "border border-[#1F2937] bg-transparent text-[#F4F4F5] hover:bg-[#171E26]",
        ghost: "text-[#9CA3AF] hover:bg-[#171E26] hover:text-[#F4F4F5]",
        destructive: "bg-[#FF1744]/15 text-[#FF1744] border border-[#FF1744]/30 hover:bg-[#FF1744]/25",
      },
      size: {
        default: "h-9 px-3 py-2",
        sm: "h-7 px-2.5 text-[11px]",
        lg: "h-10 px-4 text-[13px]",
        icon: "size-8",
      },
    },
    defaultVariants: {
      variant: "secondary",
      size: "default",
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    );
  }
);
Button.displayName = "Button";

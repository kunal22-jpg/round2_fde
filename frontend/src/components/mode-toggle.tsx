"use client";

import { useState } from "react";
import { ThemeToggler } from "@/components/theme-toggler";

interface ModeToggleProps {
  variant?: "outline" | "ghost" | "default" | "segmented";
}

export function ModeToggle({ variant = "segmented" }: ModeToggleProps) {
  const [direction, setDirection] = useState<"vertical" | "horizontal">(
    "vertical",
  );

  if (variant === "ghost" || variant === "outline" || variant === "default") {
    return <ThemeToggler direction={direction} duration={550} />;
  }

  return (
    <div className="glass-pill inline-flex h-10 items-center gap-1 rounded-full p-1">
      <div className="hidden items-center gap-0.5 rounded-full bg-foreground/[0.06] p-0.5 sm:flex">
        {(["vertical", "horizontal"] as const).map((d) => (
          <button
            key={d}
            type="button"
            onClick={() => setDirection(d)}
            title={`Wipe direction: ${d}`}
            className={`cursor-pointer rounded-full px-2 py-1 text-[10px] font-medium capitalize transition-all ${
              direction === d
                ? "bg-primary text-primary-foreground shadow-xs"
                : "text-foreground/70 hover:text-foreground"
            }`}
          >
            {d === "vertical" ? "V" : "H"}
          </button>
        ))}
      </div>
      <ThemeToggler direction={direction} duration={550} className="size-8 border-0 shadow-none" />
    </div>
  );
}

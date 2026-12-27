"use client";

import * as React from "react";
import { Moon, Sun } from "lucide-react";
import { flushSync } from "react-dom";
import { useTheme } from "@/hooks/use-theme";
import { cn } from "@/lib/utils";
import "./theme-customizer/circular-transition.css";

export interface ThemeTogglerProps {
  direction?: "vertical" | "horizontal";
  duration?: number;
  className?: string;
}

export function ThemeToggler({
  direction = "vertical",
  duration = 550,
  className,
}: ThemeTogglerProps) {
  const { theme, setTheme } = useTheme();
  const [isDark, setIsDark] = React.useState(true);

  React.useEffect(() => {
    const sync = () => {
      if (theme === "dark") setIsDark(true);
      else if (theme === "light") setIsDark(false);
      else setIsDark(window.matchMedia("(prefers-color-scheme: dark)").matches);
    };
    sync();
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, [theme]);

  const handleToggle = () => {
    const nextTheme = isDark ? "light" : "dark";
    const doc = document as Document & {
      startViewTransition?: (cb: () => void) => {
        ready: Promise<void>;
        finished: Promise<void>;
      };
    };

    if (!doc.startViewTransition || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setTheme(nextTheme);
      return;
    }

    const transition = doc.startViewTransition(() => {
      flushSync(() => {
        setTheme(nextTheme);
      });
    });

    const clipFrom =
      direction === "horizontal"
        ? "inset(0 100% 0 0)"
        : "inset(0 0 100% 0)";
    const clipTo = "inset(0 0 0 0)";

    void transition.ready.then(() => {
      document.documentElement.animate(
        {
          clipPath: [clipFrom, clipTo],
        },
        {
          duration,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          pseudoElement: "::view-transition-new(root)",
        },
      );
    });
  };

  return (
    <button
      type="button"
      onClick={handleToggle}
      aria-label={`Switch to ${isDark ? "light" : "dark"} mode`}
      title={`Switch to ${isDark ? "light" : "dark"} mode (${direction} wipe)`}
      className={cn(
        "glass-pill inline-flex size-9 cursor-pointer items-center justify-center rounded-full text-foreground transition hover:scale-[1.04]",
        className,
      )}
    >
      {isDark ? (
        <Sun className="size-4 transition-transform duration-300" />
      ) : (
        <Moon className="size-4 transition-transform duration-300" />
      )}
    </button>
  );
}

export default ThemeToggler;

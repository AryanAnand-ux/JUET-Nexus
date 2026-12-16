import React from "react";

export type TypingSize = "xs" | "sm" | "md" | "lg";

const SIZE_MAP: Record<TypingSize, string> = {
  xs: "w-1 h-1",
  sm: "w-1.5 h-1.5",
  md: "w-2 h-2",
  lg: "w-3 h-3",
};

const GAP_MAP: Record<TypingSize, string> = {
  xs: "gap-1",
  sm: "gap-1.5",
  md: "gap-1.5",
  lg: "gap-2",
};

export interface TypingProps {
  count?: number;
  duration?: number;
  stagger?: number;
  size?: TypingSize;
  className?: string;
}

export const Typing: React.FC<TypingProps> = ({
  count = 3,
  duration = 1,
  stagger = 160,
  size = "md",
  className = "",
}) => {
  return (
    <span
      className={`inline-flex items-center ${GAP_MAP[size]} ${className}`}
      aria-label="Loading"
      role="status"
    >
      {Array.from({ length: count }).map((_, i) => (
        <span
          key={i}
          className={`${SIZE_MAP[size]} rounded-full bg-current`}
          style={{
            animation: `typing-bounce ${duration}s ease-in-out infinite`,
            animationDelay: `${i * stagger}ms`,
          }}
        />
      ))}
    </span>
  );
};

Typing.displayName = "Typing";

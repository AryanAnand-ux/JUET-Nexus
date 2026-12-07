import React from "react";
import clsx from "clsx";

export interface FigmaCardProps extends React.HTMLAttributes<HTMLDivElement> {
  heading?: React.ReactNode;
  headingAs?: "h2" | "h3";
  padding?: "sm" | "md" | "lg";
}

export const FigmaCard = React.forwardRef<HTMLDivElement, FigmaCardProps>(
  ({ className, heading, headingAs = "h3", padding = "md", children, ...props }, ref) => {
    const HeadingTag = headingAs;
    const paddingStyles = {
      sm: "p-3 sm:p-4",
      md: "p-4 sm:p-6",
      lg: "p-6 sm:p-8",
    };

    return (
      <div
        ref={ref}
        className={clsx(
          "bg-[var(--surface-card)] border border-[var(--line-subtle)] rounded-2xl shadow-card font-sans transition-all duration-200 hover:shadow-elevated",
          paddingStyles[padding],
          className
        )}
        {...props}
      >
        {heading && (
          <HeadingTag className="text-lg font-bold text-[var(--ink-strong)] mb-4 border-b border-[var(--line-subtle)] pb-3">
            {heading}
          </HeadingTag>
        )}
        {children}
      </div>
    );
  }
);

FigmaCard.displayName = "FigmaCard";

import { cn } from "@/lib/utils";
import type { ButtonHTMLAttributes } from "react";

export function Button({
  className,
  variant = "primary",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "danger" | "ghost" }) {
  const styles = {
    primary: "bg-[#0f2744] text-white hover:bg-[#1c3d66]",
    secondary: "bg-white text-[#0f2744] border border-[#d9e0e8] hover:bg-[#f3f6f9]",
    danger: "bg-[#8a1c1c] text-white hover:bg-[#6f1616]",
    ghost: "bg-transparent text-[#0f2744] hover:bg-[#eef2f6]",
  }[variant];

  return (
    <button
      className={cn(
        "inline-flex items-center justify-center rounded-md px-3 py-2 text-sm font-medium disabled:opacity-50",
        styles,
        className,
      )}
      {...props}
    />
  );
}

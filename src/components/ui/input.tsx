import { cn } from "@/lib/utils";
import type { InputHTMLAttributes } from "react";

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        "w-full rounded-md border border-[#d9e0e8] bg-white px-3 py-2 text-sm text-[#0f2744] outline-none focus:border-[#1f4e79]",
        className,
      )}
      {...props}
    />
  );
}

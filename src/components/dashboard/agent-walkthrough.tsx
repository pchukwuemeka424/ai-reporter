"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AgentIcon, GUIDE_STEPS, type FlowKind } from "@/components/dashboard/agent-catalog";

export function useAgentWalkthrough(kind: FlowKind) {
  const [guide, setGuide] = useState<{ step: number; playing: boolean } | null>(null);
  const length = GUIDE_STEPS[kind].length;

  useEffect(() => {
    if (!guide?.playing) return;
    const timer = setTimeout(() => {
      setGuide((current) => {
        if (!current?.playing) return current;
        const next = Math.min(length - 1, current.step + 1);
        return { step: next, playing: next < length - 1 };
      });
    }, 2800);
    return () => clearTimeout(timer);
  }, [guide, length]);

  return { guide, setGuide };
}

export function AgentWalkthrough({
  kind,
  guide,
  onChange,
}: {
  kind: FlowKind;
  guide: { step: number; playing: boolean } | null;
  onChange: (guide: { step: number; playing: boolean } | null) => void;
}) {
  const steps = GUIDE_STEPS[kind];
  const start = () => onChange({
    step: 0,
    playing: !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  });

  if (!guide) {
    return (
      <Button type="button" variant="outline" size="sm" onClick={start}>
        <Play className="size-3.5" /> Watch how agents work
      </Button>
    );
  }

  const current = steps[Math.min(guide.step, steps.length - 1)];
  const last = guide.step >= steps.length - 1;
  return (
    <div className="flex w-full flex-wrap items-center gap-3 rounded-xl border bg-muted/40 p-3">
      <AgentIcon id={current.nodes[0]} />
      <div className="min-w-0 flex-1 basis-60">
        <div className="text-sm font-semibold">
          Walkthrough · Step {guide.step + 1} of {steps.length} · {current.title}
        </div>
        <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{current.description}</p>
      </div>
      <div className="flex items-center gap-1.5">
        <Button type="button" variant="outline" size="icon-sm" aria-label="Previous step" disabled={guide.step === 0}
          onClick={() => onChange({ ...guide, step: guide.step - 1 })}>
          <ChevronLeft className="size-4" />
        </Button>
        <Button type="button" size="sm" onClick={() => last ? start() : onChange({ ...guide, playing: !guide.playing })}>
          {guide.playing ? <><Pause className="size-3.5" /> Pause</> :
            last ? <><RotateCcw className="size-3.5" /> Replay</> :
            <><Play className="size-3.5" /> Play</>}
        </Button>
        <Button type="button" variant="outline" size="icon-sm" aria-label="Next step" disabled={last}
          onClick={() => onChange({ step: guide.step + 1, playing: guide.playing && guide.step + 1 < steps.length - 1 })}>
          <ChevronRight className="size-4" />
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => onChange(null)}>
          <X className="size-3.5" /> Back to live
        </Button>
      </div>
    </div>
  );
}

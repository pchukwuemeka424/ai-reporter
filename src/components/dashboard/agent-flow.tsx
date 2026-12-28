"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  getBezierPath,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeChangeset,
  type NodeProps,
  type ReactFlowInstance,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useTheme } from "next-themes";
import { Check, Clock3, LoaderCircle, Minus, X, Zap } from "lucide-react";
import { nodeLabel, type LiveEvent } from "@/lib/live/types";
import { agentInfo, deriveFlowState, GUIDE_STEPS, STATUS_LABELS, type FlowKind } from "@/components/dashboard/agent-catalog";

export { flowKind, type FlowKind } from "@/components/dashboard/agent-catalog";

type Side = "left" | "right" | "top" | "bottom";
type Route = "default" | "corridor" | "over" | "below" | "below-left" | "right-side";

type AgentData = {
  label: string;
  status: string;
  detail: string;
  guide: boolean;
  boundary?: boolean;
  inputs: Side[];
  outputs: Side[];
};
type AgentNode = Node<AgentData, "agent">;

type FlowEdgeData = {
  color: string;
  active: boolean;
  dashed: boolean;
  route: Route;
  lane: number;
  compact?: boolean;
};
type FlowEdge = Edge<FlowEdgeData, "workflow">;

interface Connection {
  from: string;
  to: string;
  label?: string;
  out?: Side;
  in?: Side;
  route?: Route;
  lane?: number;
}

interface Layout {
  nodes: Array<[string, number, number]>;
  edges: Connection[];
}

const c = (from: string, to: string, label?: string, options: Omit<Connection, "from" | "to" | "label"> = {}): Connection => ({
  from,
  to,
  label,
  ...options,
});

const COL = 200;

const LAYOUTS: Record<FlowKind, Layout> = {
  daily: {
    nodes: [
      ["topic-strategist", 2 * COL, 0],
      ["scheduler", 0, 185],
      ["ingestion", COL, 185],
      ["assignment-editor", 2 * COL, 185],
      ["desk-research", 3 * COL, 185],
      ["research-verification", 4 * COL, 185],
      ["risk-analysis", 5 * COL, 185],
      ["halt", 6 * COL, 185],
      ["editorial-standards", 0, 500],
      ["professional-desk", COL, 410],
      ["natural-voice", COL, 590],
      ["copy-editor", 2 * COL, 500],
      ["fact-checker", 3 * COL, 410],
      ["safety-compliance", 3 * COL, 590],
      ["editorial-quality", 4 * COL, 500],
      ["telegram", 5 * COL, 500],
      ["publishing", 6 * COL, 500],
    ],
    edges: [
      c("scheduler", "ingestion"),
      c("ingestion", "assignment-editor"),
      c("assignment-editor", "desk-research"),
      c("topic-strategist", "desk-research", undefined, { out: "right", in: "top", route: "over" }),
      c("desk-research", "research-verification"),
      c("research-verification", "risk-analysis"),
      c("research-verification", "halt", "unverified", { out: "top", in: "top", route: "over" }),
      c("risk-analysis", "editorial-standards", undefined, { out: "bottom", in: "top", route: "corridor", lane: -14 }),
      c("editorial-standards", "professional-desk"),
      c("editorial-standards", "natural-voice"),
      c("professional-desk", "copy-editor"),
      c("natural-voice", "copy-editor"),
      c("copy-editor", "fact-checker"),
      c("copy-editor", "safety-compliance"),
      c("fact-checker", "editorial-quality"),
      c("safety-compliance", "editorial-quality"),
      c("editorial-quality", "professional-desk", undefined, { out: "bottom", in: "left", route: "below-left", lane: 0 }),
      c("editorial-quality", "natural-voice", "revise", { out: "bottom", in: "left", route: "below-left", lane: 0 }),
      c("editorial-quality", "telegram", "passed"),
      c("editorial-quality", "halt", "failed", { out: "top", in: "bottom", route: "corridor", lane: 12 }),
      c("telegram", "publishing", "approved"),
    ],
  },
  revision: {
    nodes: [
      ["editor", 0, 100],
      ["professional-desk", COL, 10],
      ["natural-voice", COL, 190],
      ["copy-editor", 2 * COL, 100],
      ["fact-checker", 3 * COL, 10],
      ["safety-compliance", 3 * COL, 190],
      ["editorial-quality", 4 * COL, 100],
      ["telegram", 5 * COL, 10],
      ["halt", 5 * COL, 190],
      ["publishing", 6 * COL, 10],
    ],
    edges: [
      c("editor", "professional-desk"),
      c("editor", "natural-voice"),
      c("professional-desk", "copy-editor"),
      c("natural-voice", "copy-editor"),
      c("copy-editor", "fact-checker"),
      c("copy-editor", "safety-compliance"),
      c("fact-checker", "editorial-quality"),
      c("safety-compliance", "editorial-quality"),
      c("editorial-quality", "telegram", "passed"),
      c("editorial-quality", "halt", "failed"),
      c("telegram", "publishing", "approved"),
    ],
  },
  newsletter: {
    nodes: [
      ["scheduler", 0, 0],
      ["ingestion", COL, 0],
      ["newsletter-writer", 2 * COL, 0],
      ["telegram", 3 * COL, 0],
    ],
    edges: [
      c("scheduler", "ingestion"),
      c("ingestion", "newsletter-writer"),
      c("newsletter-writer", "telegram"),
    ],
  },
};

const COMPACT_DAILY_Y: Record<number, number> = {
  0: 0,
  185: 145,
  410: 320,
  500: 385,
  590: 450,
};

const COMPACT_DAILY_LAYOUT: Layout = {
  ...LAYOUTS.daily,
  nodes: LAYOUTS.daily.nodes.map(([id, x, y]) => [id, x, COMPACT_DAILY_Y[y] ?? y]),
};

const POSITIONS: Record<Side, Position> = {
  left: Position.Left,
  right: Position.Right,
  top: Position.Top,
  bottom: Position.Bottom,
};

const STATUS_COLORS: Record<string, string> = {
  idle: "#94a3b8",
  running: "#2563eb",
  completed: "#16a34a",
  failed: "#dc2626",
  skipped: "#d97706",
  paused: "#d97706",
  waiting: "#d97706",
};

function subscribeMotion(callback: () => void) {
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}

export function useReducedMotion() {
  return useSyncExternalStore(
    subscribeMotion,
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => false,
  );
}

function AgentFlowNode({ id, data, selected }: NodeProps<AgentNode>) {
  if (data.boundary) return <div style={{ width: 1, height: 1 }} />;
  return <AgentFlowNodeContent id={id} data={data} selected={selected} />;
}

function AgentFlowNodeContent({ id, data, selected }: { id: string; data: AgentData; selected?: boolean }) {
  const info = agentInfo(id);
  const Icon = info.icon;
  const color = STATUS_COLORS[data.status] ?? STATUS_COLORS.idle;
  const trigger = id === "scheduler" || id === "editor";
  const StatusIcon =
    data.status === "running" ? LoaderCircle :
    data.status === "completed" ? Check :
    data.status === "failed" ? X :
    data.status === "skipped" ? Minus :
    data.status === "paused" || data.status === "waiting" ? Clock3 : null;

  return (
    <div className="n8n-node" data-status={data.status} data-selected={selected || undefined} style={{ "--agent-color": info.color, "--status-color": color } as CSSProperties}>
      <div className={`n8n-node-box ${trigger ? "n8n-trigger" : ""}`} title={`${data.label}: ${info.description}`}>
        {(["left", "right", "top", "bottom"] as Side[]).map((side) => (
          <Handle
            key={`target-${side}`}
            id={`target-${side}`}
            type="target"
            position={POSITIONS[side]}
            isConnectable={false}
            className={data.inputs.includes(side) ? "n8n-handle" : "n8n-handle n8n-handle-hidden"}
          />
        ))}
        {trigger && <Zap className="n8n-trigger-mark" aria-hidden="true" />}
        <span className="n8n-icon-tile" aria-hidden="true">
          <Icon className="n8n-node-icon" weight="duotone" />
        </span>
        {data.status === "running" ? (
          <span className="n8n-activity" aria-hidden="true"><i /><i /><i /><i /></span>
        ) : data.status === "idle" || data.status === "completed" ? (
          <span className="n8n-idle" aria-hidden="true"><i /></span>
        ) : null}
        {StatusIcon && (
          <span className="n8n-node-status" aria-hidden="true">
            <StatusIcon className={data.status === "running" ? "size-3.5 n8n-spin" : "size-3.5"} strokeWidth={3} />
          </span>
        )}
        {(["left", "right", "top", "bottom"] as Side[]).map((side) => (
          <Handle
            key={`source-${side}`}
            id={`source-${side}`}
            type="source"
            position={POSITIONS[side]}
            isConnectable={false}
            className={data.outputs.includes(side) ? "n8n-handle" : "n8n-handle n8n-handle-hidden"}
          />
        ))}
      </div>
      <div className="n8n-node-label">
        <div className="n8n-node-title">{data.label}</div>
        <div className="n8n-node-meta">
          {data.status === "idle" ? info.category : data.guide && data.status === "running" ? "Now showing" : STATUS_LABELS[data.status] ?? data.status}
          {data.detail ? ` · ${data.detail}` : ""}
        </div>
      </div>
    </div>
  );
}

type Point = [number, number];

function roundedPath(raw: Point[], radius = 14): string {
  const points = raw.filter((point, index) => index === 0 || point[0] !== raw[index - 1][0] || point[1] !== raw[index - 1][1]);
  if (points.length < 2) return "";
  let path = `M ${points[0][0]} ${points[0][1]}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [px, py] = points[i - 1];
    const [x, y] = points[i];
    const [nx, ny] = points[i + 1];
    const before = Math.hypot(x - px, y - py);
    const after = Math.hypot(nx - x, ny - y);
    const r = Math.min(radius, before / 2, after / 2);
    const ax = x + ((px - x) / before) * r;
    const ay = y + ((py - y) / before) * r;
    const bx = x + ((nx - x) / after) * r;
    const by = y + ((ny - y) / after) * r;
    path += ` L ${ax} ${ay} Q ${x} ${y} ${bx} ${by}`;
  }
  const last = points[points.length - 1];
  return `${path} L ${last[0]} ${last[1]}`;
}

function WorkflowEdge(props: EdgeProps<FlowEdge>) {
  const { sourceX: sx, sourceY: sy, targetX: tx, targetY: ty, data, label } = props;
  const reduced = useReducedMotion();
  let path: string;
  let labelX = (sx + tx) / 2;
  let labelY = (sy + ty) / 2;

  const route = data?.route ?? "default";
  if (route === "corridor") {
    // Leave room below the upper node for its label.
    const y = Math.max(Math.min(sy, ty) + 78, (sy + ty) / 2) - 8 + (data?.lane ?? 0);
    path = roundedPath([[sx, sy], [sx, y], [tx, y], [tx, ty]]);
    labelX = tx > sx ? tx - 65 : (sx + tx) / 2;
    labelY = y;
  } else if (route === "over") {
    if (props.sourcePosition === Position.Right) {
      path = roundedPath([[sx, sy], [tx, sy], [tx, ty]]);
      labelX = (sx + tx) / 2;
      labelY = sy;
    } else {
      const y = Math.min(sy, ty) - 42;
      path = roundedPath([[sx, sy], [sx, y], [tx, y], [tx, ty]]);
      labelX = (sx + tx) / 2;
      labelY = y;
    }
  } else if (route === "below" || route === "below-left") {
    // Route revision loops underneath the lower parallel branch.
    const bottom = Math.max(sy + (data?.compact ? 125 : 245), ty + 75);
    if (route === "below-left") {
      const gap = tx - 50;
      path = roundedPath([[sx, sy], [sx, bottom], [gap, bottom], [gap, ty], [tx, ty]]);
    } else {
      path = roundedPath([[sx, sy], [sx, bottom], [tx, bottom], [tx, ty]]);
    }
    labelX = (sx + tx) / 2;
    labelY = bottom;
  } else if (route === "right-side") {
    const y = sy - 48;
    const right = tx + 48;
    path = roundedPath([[sx, sy], [sx, y], [right, y], [right, ty], [tx, ty]]);
    labelX = (sx + tx) / 2 + 60;
    labelY = y;
  } else {
    [path, labelX, labelY] = getBezierPath(props);
  }

  const color = data?.color ?? "#94a3b8";
  return (
    <>
      {data?.active && <path d={path} fill="none" stroke={color} strokeWidth={7} opacity={0.13} />}
      <BaseEdge
        id={props.id}
        path={path}
        markerEnd={props.markerEnd}
        label={label}
        labelX={labelX}
        labelY={labelY}
        labelStyle={{ fill: "var(--muted-foreground)", fontSize: 12, fontWeight: 500 }}
        labelShowBg
        labelBgStyle={{ fill: "var(--n8n-canvas)" }}
        labelBgPadding={[5, 3]}
        labelBgBorderRadius={4}
        style={{
          stroke: color,
          strokeWidth: data?.active ? 2.5 : 1.8,
          strokeDasharray: data?.dashed || data?.active ? "6 5" : undefined,
        }}
        className={data?.active ? "n8n-edge-active" : undefined}
      />
      {data?.active && !reduced && (
        <g className="n8n-particles" pointerEvents="none">
          <circle r="5" fill={color} stroke="var(--card)" strokeWidth="2">
            <animateMotion dur="1.5s" repeatCount="indefinite" path={path} />
          </circle>
          <circle r="3.5" fill={color} opacity="0.75">
            <animateMotion dur="1.5s" begin="-0.75s" repeatCount="indefinite" path={path} />
          </circle>
        </g>
      )}
    </>
  );
}

const COMPACT_FIT_PADDING = { x: "5%", y: "14px" } as const;

const nodeTypes = { agent: AgentFlowNode };
const edgeTypes = { workflow: WorkflowEdge };

export interface GuideState {
  step: number;
}

export function AgentFlow({
  kind,
  events,
  selected,
  onSelect,
  guide,
  runStatus,
  compact = false,
}: {
  kind: FlowKind;
  events: LiveEvent[];
  selected: string | null;
  onSelect: (id: string) => void;
  guide?: GuideState | null;
  runStatus?: string | null;
  compact?: boolean;
}) {
  const { resolvedTheme } = useTheme();
  const compactDaily = compact && kind === "daily";
  const layout = compactDaily ? COMPACT_DAILY_LAYOUT : LAYOUTS[kind];
  const container = useRef<HTMLDivElement>(null);
  const [instance, setInstance] = useState<ReactFlowInstance<AgentNode, FlowEdge> | null>(null);
  const reduced = useReducedMotion();
  const guideStep = guide?.step;

  const computed = useMemo(() => {
    const { states, active } = deriveFlowState(events, runStatus);
    const steps = GUIDE_STEPS[kind];
    const current = guideStep != null ? steps[guideStep] : undefined;
    const previous = guideStep != null && guideStep > 0 ? steps[guideStep - 1] : undefined;
    const completedGuide = new Set(guideStep != null ? steps.slice(0, guideStep).flatMap((item) => item.nodes) : []);

    const positions = new Map(layout.nodes.map(([id, x, y]) => [id, { x, y }]));
    let extra = 0;
    const bottom = Math.max(...layout.nodes.map(([, , y]) => y)) + (compactDaily ? 180 : kind === "daily" ? 300 : 200);
    for (const event of events) {
      for (const id of [event.from, event.to]) {
        if (id && !positions.has(id)) {
          positions.set(id, { x: (extra % 7) * COL, y: bottom + Math.floor(extra / 7) * 180 });
          extra++;
        }
      }
    }

    const connections = new Map<string, Connection>();
    for (const connection of layout.edges) connections.set(`${connection.from}->${connection.to}`, connection);
    const known = new Set(layout.nodes.map(([id]) => id));
    for (const event of events) {
      if (event.from && event.from !== event.to) {
        const id = `${event.from}->${event.to}`;
        if (connections.has(id)) continue;
        // Keep the main diagram clear; reveal additional recorded handoffs when relevant.
        const activeHandoff = [...active.values()].some((item) => item.from === event.from && item.to === event.to);
        if (!current && (activeHandoff || selected === event.from || selected === event.to || !known.has(event.from) || !known.has(event.to))) {
          connections.set(id, c(event.from, event.to));
        }
      }
    }

    const edges: FlowEdge[] = [];
    for (const [id, connection] of connections) {
      const { from, to } = connection;
      const matching = events.filter((event) => event.from === from && event.to === to);
      const last = matching.at(-1);
      let animated = [...active.values()].some((event) => event.from === from && event.to === to);
      let color = animated ? "#2563eb" : last ? (last.status === "failed" ? "#dc2626" : "#16a34a") : "#a0aec0";

      if (current) {
        const direct = Boolean(previous?.nodes.includes(from) && current.nodes.includes(to));
        animated = direct;
        const traversed = completedGuide.has(from) && (completedGuide.has(to) || current.nodes.includes(to));
        const conditional = connection.label === "failed" || connection.label === "unverified" || connection.route === "below" || connection.route === "below-left";
        color = animated ? "#2563eb" : traversed && !conditional ? "#16a34a" : "#a0aec0";
      }

      const out = connection.out ?? "right";
      const input = connection.in ?? "left";
      edges.push({
        id,
        type: "workflow",
        source: from,
        target: to,
        sourceHandle: `source-${out}`,
        targetHandle: `target-${input}`,
        label: connection.label,
        markerEnd: { type: MarkerType.ArrowClosed, color, width: 16, height: 16 },
        zIndex: animated ? 2 : 0,
        data: {
          color,
          active: animated,
          dashed: connection.label === "revise" || connection.label === "unverified" || connection.label === "failed" || connection.route === "below-left",
          route: connection.route ?? "default",
          lane: connection.lane ?? 0,
          compact: compactDaily,
        },
      });
    }

    const nodes: AgentNode[] = [...positions].map(([id, position]) => {
      const event = states.get(id);
      let status: string = event?.status ?? "idle";
      let detail =
        event?.durationMs != null
          ? `${(event.durationMs / 1000).toFixed(1)}s`
          : "";
      if (current) {
        status = current.nodes.includes(id) ? "running" : completedGuide.has(id) ? "completed" : "idle";
        detail = "";
      }
      return {
        id,
        type: "agent",
        position,
        selected: selected === id,
        ariaLabel: `${nodeLabel(id)}, ${STATUS_LABELS[status] ?? status}`,
        data: {
          label: nodeLabel(id),
          status,
          detail,
          guide: Boolean(current),
          inputs: [...new Set(edges.filter((edge) => edge.target === id).map((edge) => edge.targetHandle!.replace("target-", "") as Side))],
          outputs: [...new Set(edges.filter((edge) => edge.source === id).map((edge) => edge.sourceHandle!.replace("source-", "") as Side))],
        },
      };
    });
    if (kind === "daily") {
      // Include routed connections that extend beyond the nodes when fitting the canvas.
      const boundaries: Array<[string, number, number]> = [
        ["__boundary-bottom", 0, compactDaily ? 585 : 865],
      ];
      for (const [id, x, y] of boundaries) {
        nodes.push({
          id,
          type: "agent",
          position: { x, y },
          draggable: false,
          selectable: false,
          focusable: false,
          ariaLabel: undefined,
          style: { visibility: "hidden", pointerEvents: "none", width: 1, height: 1, padding: 0 },
          data: { label: "", status: "idle", detail: "", guide: false, inputs: [], outputs: [], boundary: true },
        });
      }
    }
    return { nodes, edges };
  }, [events, layout, selected, kind, guideStep, runStatus, compactDaily]);

  const nodeCount = computed.nodes.length;
  useEffect(() => {
    if (!instance) return;
    const timer = setTimeout(() => {
      if (guideStep != null && container.current && container.current.clientWidth < 640) return;
      void instance.fitView({ padding: compact ? COMPACT_FIT_PADDING : 0.08, maxZoom: 1.15 });
    }, 100);
    return () => clearTimeout(timer);
  }, [instance, nodeCount]); // eslint-disable-line react-hooks/exhaustive-deps

  const [positions, setPositions] = useState<Map<string, Pick<AgentNode, "position" | "measured">>>(new Map());
  const nodes = useMemo(
    () =>
      computed.nodes.map((node) => {
        const existing = positions.get(node.id);
        return existing ? { ...node, ...existing } : node;
      }),
    [computed, positions],
  );

  const onNodesChange = (changes: NodeChangeset<AgentNode>) => {
    const updated = changes.applyTo(nodes);
    setPositions((previous) => {
      const next = new Map(previous);
      for (const node of updated) next.set(node.id, { position: node.position, measured: node.measured });
      return next;
    });
  };

  useEffect(() => {
    if (!instance || !container.current) return;
    const element = container.current;
    let width = element.clientWidth;
    let height = element.clientHeight;
    const observer = new ResizeObserver(() => {
      if (element.clientWidth === width && element.clientHeight === height) return;
      width = element.clientWidth;
      height = element.clientHeight;
      void instance.fitView({ padding: compact ? COMPACT_FIT_PADDING : 0.1, maxZoom: 1.15 });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [instance, compact]);

  useEffect(() => {
    if (!instance || !container.current) return;
    const narrow = container.current.clientWidth < 640;
    if (!narrow) return;
    const timer = setTimeout(() => {
      if (guideStep != null) {
        const ids = GUIDE_STEPS[kind][guideStep]?.nodes ?? [];
        void instance.fitView({ nodes: ids.map((id) => ({ id })), padding: compact ? "15%" : 0.5, maxZoom: 1, duration: reduced ? 0 : 450 });
      } else {
        void instance.fitView({ padding: compact ? COMPACT_FIT_PADDING : 0.1, maxZoom: 1.15, duration: reduced ? 0 : 300 });
      }
    }, 50);
    return () => clearTimeout(timer);
  }, [instance, guideStep, kind, reduced, compact]);

  return (
    <div
      ref={container}
      className={`n8n-canvas relative w-full overflow-hidden ${
        compact
          ? `n8n-compact ${
              kind === "daily"
                ? "h-[260px] sm:h-[340px] md:h-[420px]"
                : kind === "revision"
                  ? "h-[240px] sm:h-[280px] md:h-[320px]"
                  : "h-[180px] sm:h-[200px] md:h-[220px]"
            }`
          : "h-[360px] sm:h-[460px] rounded-xl border md:h-[640px]"
      }`}
      data-testid="agent-flow"
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        const target = event.target as HTMLElement;
        if (!target.classList.contains("react-flow__node")) return;
        const id = target.getAttribute("data-id");
        if (id && !id.startsWith("__boundary")) {
          event.preventDefault();
          onSelect(id);
        }
      }}
    >
      <ReactFlow<AgentNode, FlowEdge>
        nodes={nodes}
        edges={computed.edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onNodeClick={(_, node) => { if (!node.data.boundary) onSelect(node.id); }}
        onInit={setInstance}
        nodesConnectable={false}
        deleteKeyCode={null}
        fitView
        fitViewOptions={{ padding: compact ? COMPACT_FIT_PADDING : 0.1, maxZoom: 1.15 }}
        minZoom={0.12}
        maxZoom={2}
        zoomOnScroll={!compact}
        preventScrolling={!compact}
        autoPanOnNodeFocus={false}
        className={resolvedTheme === "dark" ? "dark" : "light"}
      >
        <Background variant={BackgroundVariant.Dots} gap={18} size={1.3} color={resolvedTheme === "dark" ? "#334155" : "#cbd5e1"} />
        <Controls showInteractive={false} position="bottom-left" />
        {!compact && <MiniMap pannable zoomable position="top-right" nodeColor={(node) => agentInfo(node.id).color} className="hidden md:block" />}
      </ReactFlow>
    </div>
  );
}

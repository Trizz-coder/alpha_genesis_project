import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import {
  AlertTriangle,
  CheckCircle2,
  Maximize2,
  Network,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { formatUnits } from '../engine/evmSimulator';
import { IlpRouterState } from '../engine/ilpSimulator';
import { DOMAIN_LABELS, SubstrateState } from '../engine/substrateSimulator';

export type RouteHealthStatus = 'active' | 'elevated' | 'saturated' | 'inactive';
export type GraphFilterMode = 'all' | 'active' | 'saturated';

interface NetworkNode extends d3.SimulationNodeDatum {
  id: string;
  kind: 'peer' | 'hub' | 'route' | 'target';
  label: string;
  sublabel: string;
  status: RouteHealthStatus;
  utilizationPct: number;
  flowAtomic: string;
  capacityAtomic: string;
  balanceAtomic?: string;
  feeBps?: number;
  txCount: number;
  fulfilledCount: number;
  rejectedCount: number;
  t04Count: number;
  peerId?: string;
  routeId?: number;
  targetLayer?: 'parachain' | 'zone';
  destination?: string;
}

interface NetworkLink extends d3.SimulationLinkDatum<NetworkNode> {
  id: string;
  source: string | NetworkNode;
  target: string | NetworkNode;
  status: RouteHealthStatus;
  utilizationPct: number;
  flowAtomic: string;
  capacityAtomic: string;
  label: string;
  txCount: number;
  t04Count: number;
}

interface IlpRouteNetworkGraphProps {
  ilpState: IlpRouterState;
  subState: SubstrateState;
  activePeerId: string;
  activeRouteId: number;
  onSelectPeer: (peerId: string) => void;
  onSelectRoute: (routeId: number) => void;
  onSelectTargetLayer: (layer: 'parachain' | 'zone') => void;
}

const STATUS_META: Record<
  RouteHealthStatus,
  { label: string; stroke: string; strokeDark: string; textClass: string }
> = {
  active: {
    label: 'Active',
    stroke: '#16a34a',
    strokeDark: '#22c55e',
    textClass: 'text-emerald-700 dark:text-emerald-400',
  },
  elevated: {
    label: 'High Load',
    stroke: '#d97706',
    strokeDark: '#f59e0b',
    textClass: 'text-amber-700 dark:text-amber-400',
  },
  saturated: {
    label: 'Saturated',
    stroke: '#dc2626',
    strokeDark: '#ef4444',
    textClass: 'text-red-600 dark:text-red-400',
  },
  inactive: {
    label: 'Disabled',
    stroke: '#64748b',
    strokeDark: '#94a3b8',
    textClass: 'text-slate-500 dark:text-slate-400',
  },
};

function computePct(flow: bigint, cap: bigint): number {
  if (cap <= 0n) {
    return flow > 0n ? 100 : 0;
  }
  const scaled = Number((flow * 10000n) / cap) / 100;
  return Number.isFinite(scaled) ? Math.min(999, Math.max(0, scaled)) : 100;
}

function classifyFlowStatus(
  utilizationPct: number,
  t04Count: number,
  enabled = true
): RouteHealthStatus {
  if (!enabled) return 'inactive';
  if (utilizationPct >= 100 || (t04Count > 0 && utilizationPct >= 75)) return 'saturated';
  if (t04Count > 0) return 'saturated';
  if (utilizationPct >= 75) return 'elevated';
  return 'active';
}

function formatCompactAtomic(atomicStr: string): string {
  try {
    const val = BigInt(atomicStr || '0');
    if (val === 0n) return '0 atomic';
    if (val >= 10n ** 14n) {
      return `${formatUnits(val, 18, 4)} AGW-eq`;
    }
    return `${val.toLocaleString('en-US')} atomic`;
  } catch {
    return `${atomicStr} atomic`;
  }
}

export const IlpRouteNetworkGraph: React.FC<IlpRouteNetworkGraphProps> = ({
  ilpState,
  subState,
  activePeerId,
  activeRouteId,
  onSelectPeer,
  onSelectRoute,
  onSelectTargetLayer,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const zoomBehaviorRef = useRef<d3.ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  const simulationRef = useRef<d3.Simulation<NetworkNode, NetworkLink> | null>(null);
  const nodePositionsRef = useRef<Record<string, { x: number; y: number }>>({});

  const [dimensions, setDimensions] = useState<{ width: number; height: number }>({
    width: 820,
    height: 380,
  });
  const [filter, setFilter] = useState<GraphFilterMode>('all');
  const [selectedNodeId, setSelectedNodeId] = useState<string>('hub:connector');
  const [hoveredItem, setHoveredItem] = useState<{
    x: number;
    y: number;
    title: string;
    subtitle: string;
    status: RouteHealthStatus;
    flowLabel: string;
    utilLabel: string;
  } | null>(null);
  const [isDark, setIsDark] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.documentElement.classList.contains('dark') : false
  );

  // Sync with root `.dark` class changes
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const target = document.documentElement;
    const sync = () => setIsDark(target.classList.contains('dark'));
    sync();
    const obs = new MutationObserver(sync);
    obs.observe(target, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);

  // Responsive container width measurement
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(320, Math.floor(entry.contentRect.width));
        setDimensions((prev) => (Math.abs(prev.width - w) > 4 ? { ...prev, width: w } : prev));
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Derive live network topology and flow metrics from ilpState & subState
  const { nodes, links, summary } = useMemo(() => {
    const now = Date.now();
    const maxHourlyFlow = (() => {
      try {
        return BigInt(ilpState.maxHourlyRouteFlow || '0');
      } catch {
        return 0n;
      }
    })();

    const graphNodes: NetworkNode[] = [];
    const graphLinks: NetworkLink[] = [];

    // Aggregate packet telemetry per peer, per route, and per clearing target
    const peerTelemetry: Record<
      string,
      { totalFlow: bigint; txCount: number; fulfilled: number; rejected: number; t04: number }
    > = {};
    const routeTelemetry: Record<
      number,
      { txCount: number; fulfilled: number; rejected: number; t04: number }
    > = {};
    const targetTelemetry: Record<
      'parachain' | 'zone',
      { totalFlow: bigint; txCount: number; fulfilled: number; rejected: number; t04: number }
    > = {
      parachain: { totalFlow: 0n, txCount: 0, fulfilled: 0, rejected: 0, t04: 0 },
      zone: { totalFlow: 0n, txCount: 0, fulfilled: 0, rejected: 0, t04: 0 },
    };

    for (const log of ilpState.packetLog) {
      let amt = 0n;
      try {
        amt = BigInt(log.packet.amount || '0');
      } catch {
        amt = 0n;
      }

      if (!peerTelemetry[log.peerId]) {
        peerTelemetry[log.peerId] = {
          totalFlow: 0n,
          txCount: 0,
          fulfilled: 0,
          rejected: 0,
          t04: 0,
        };
      }
      const pt = peerTelemetry[log.peerId];
      pt.txCount += 1;
      if (log.outcome === 'Fulfill') {
        pt.fulfilled += 1;
        pt.totalFlow += amt;
      } else {
        pt.rejected += 1;
        if (log.rejectCode === 'T04') pt.t04 += 1;
      }

      const rId = log.packet.metadata.routeId;
      if (typeof rId === 'number') {
        if (!routeTelemetry[rId]) {
          routeTelemetry[rId] = { txCount: 0, fulfilled: 0, rejected: 0, t04: 0 };
        }
        routeTelemetry[rId].txCount += 1;
        if (log.outcome === 'Fulfill') routeTelemetry[rId].fulfilled += 1;
        else {
          routeTelemetry[rId].rejected += 1;
          if (log.rejectCode === 'T04') routeTelemetry[rId].t04 += 1;
        }
      } else if (log.mode === 'standalone-clearing') {
        const layer = log.packet.metadata.targetLayer;
        const tt = targetTelemetry[layer];
        tt.txCount += 1;
        if (log.outcome === 'Fulfill') {
          tt.fulfilled += 1;
          tt.totalFlow += amt;
        } else {
          tt.rejected += 1;
          if (log.rejectCode === 'T04') tt.t04 += 1;
        }
      }
    }

    // Total hourly flow across routes
    let hubTotalFlow = 0n;
    const allRouteIds = new Set<number>([
      ...Object.keys(subState.routes).map(Number),
      ...Object.keys(ilpState.hourlyFlow).map(Number),
      ...Object.keys(routeTelemetry).map(Number),
    ]);

    let activeCount = 0;
    let elevatedCount = 0;
    let saturatedCount = 0;
    let inactiveCount = 0;

    // 1. Peer Nodes (Incoming ILP peers)
    for (const [peer, balStr] of Object.entries(ilpState.peerBalances)) {
      const bal = (() => {
        try {
          return BigInt(balStr || '0');
        } catch {
          return 0n;
        }
      })();
      const pt = peerTelemetry[peer] || {
        totalFlow: 0n,
        txCount: 0,
        fulfilled: 0,
        rejected: 0,
        t04: 0,
      };
      const effectivePeerFlow = pt.totalFlow > bal ? pt.totalFlow : bal;
      const pct = computePct(effectivePeerFlow, maxHourlyFlow);
      const status = classifyFlowStatus(pct, pt.t04, true);

      if (status === 'active') activeCount += 1;
      else if (status === 'elevated') elevatedCount += 1;
      else if (status === 'saturated') saturatedCount += 1;

      const nodeId = `peer:${peer}`;
      graphNodes.push({
        id: nodeId,
        kind: 'peer',
        label: peer,
        sublabel: `${pt.fulfilled} fulfilled · ${pt.rejected} rejected`,
        status,
        utilizationPct: pct,
        flowAtomic: effectivePeerFlow.toString(),
        capacityAtomic: maxHourlyFlow.toString(),
        balanceAtomic: bal.toString(),
        txCount: pt.txCount,
        fulfilledCount: pt.fulfilled,
        rejectedCount: pt.rejected,
        t04Count: pt.t04,
        peerId: peer,
      });

      graphLinks.push({
        id: `link:${nodeId}->hub`,
        source: nodeId,
        target: 'hub:connector',
        status,
        utilizationPct: pct,
        flowAtomic: effectivePeerFlow.toString(),
        capacityAtomic: maxHourlyFlow.toString(),
        label: `${peer} → Connector`,
        txCount: pt.txCount,
        t04Count: pt.t04,
      });
    }

    // 2. Parachain Route Nodes (Substrate Pallet Routes + ILP hourlyFlow)
    Array.from(allRouteIds)
      .sort((a, b) => a - b)
      .forEach((routeId) => {
        const cfg = subState.routes[routeId];
        const bucket = ilpState.hourlyFlow[routeId];
        const bucketActive = bucket && now - bucket.windowStart <= 3_600_000;
        const routerFlow = bucketActive
          ? (() => {
              try {
                return BigInt(bucket.total || '0');
              } catch {
                return 0n;
              }
            })()
          : 0n;
        const chainFlow = cfg
          ? (() => {
              try {
                return BigInt(cfg.currentWindowFlow || '0');
              } catch {
                return 0n;
              }
            })()
          : 0n;
        const chainCap = cfg
          ? (() => {
              try {
                return BigInt(cfg.maxFlowPerWindow || '0');
              } catch {
                return 0n;
              }
            })()
          : 0n;

        const effectiveFlow = routerFlow > chainFlow ? routerFlow : chainFlow;
        hubTotalFlow += effectiveFlow;

        const routerPct = computePct(routerFlow, maxHourlyFlow);
        const chainPct = cfg ? computePct(chainFlow, chainCap) : 0;
        const useChainAsGoverning = Boolean(cfg && chainCap > 0n && chainPct >= routerPct);
        const governingFlow = useChainAsGoverning ? chainFlow : effectiveFlow;
        const governingCap = useChainAsGoverning
          ? chainCap
          : maxHourlyFlow > 0n
            ? maxHourlyFlow
            : chainCap;
        const utilPct = Math.max(routerPct, chainPct);
        const rt = routeTelemetry[routeId] || { txCount: 0, fulfilled: 0, rejected: 0, t04: 0 };
        const isEnabled = cfg ? cfg.active : true;
        const status = classifyFlowStatus(utilPct, rt.t04, isEnabled);

        if (status === 'active') activeCount += 1;
        else if (status === 'elevated') elevatedCount += 1;
        else if (status === 'saturated') saturatedCount += 1;
        else inactiveCount += 1;

        const domainName = cfg ? DOMAIN_LABELS[cfg.destinationDomain] : 'Custom Route';
        const nodeId = `route:${routeId}`;

        graphNodes.push({
          id: nodeId,
          kind: 'route',
          label: `Route #${routeId}`,
          sublabel: `${domainName}${cfg ? ` · ${cfg.feeBps} bps` : ''}`,
          status,
          utilizationPct: utilPct,
          flowAtomic: governingFlow.toString(),
          capacityAtomic: governingCap.toString(),
          feeBps: cfg?.feeBps,
          txCount: rt.txCount,
          fulfilledCount: rt.fulfilled,
          rejectedCount: rt.rejected,
          t04Count: rt.t04,
          routeId,
        });

        graphLinks.push({
          id: `link:hub->${nodeId}`,
          source: 'hub:connector',
          target: nodeId,
          status,
          utilizationPct: utilPct,
          flowAtomic: governingFlow.toString(),
          capacityAtomic: governingCap.toString(),
          label: `Connector → Route #${routeId} (${domainName})`,
          txCount: rt.txCount,
          t04Count: rt.t04,
        });
      });

    // 3. Express Clearing Settlement Targets
    (['parachain', 'zone'] as const).forEach((layer) => {
      const tt = targetTelemetry[layer];
      hubTotalFlow += tt.totalFlow;
      const pct = computePct(tt.totalFlow, maxHourlyFlow);
      const status = classifyFlowStatus(pct, tt.t04, true);

      if (status === 'active') activeCount += 1;
      else if (status === 'elevated') elevatedCount += 1;
      else if (status === 'saturated') saturatedCount += 1;

      const dest = layer === 'parachain' ? 'g.alpha.parachain.agw' : 'g.alpha.zoneA.voucher';
      const nodeId = `target:${layer}`;
      graphNodes.push({
        id: nodeId,
        kind: 'target',
        label: layer === 'parachain' ? 'Parachain AGW' : 'Zone A Vouchers',
        sublabel: dest,
        status,
        utilizationPct: pct,
        flowAtomic: tt.totalFlow.toString(),
        capacityAtomic: maxHourlyFlow.toString(),
        txCount: tt.txCount,
        fulfilledCount: tt.fulfilled,
        rejectedCount: tt.rejected,
        t04Count: tt.t04,
        targetLayer: layer,
        destination: dest,
      });

      graphLinks.push({
        id: `link:hub->${nodeId}`,
        source: 'hub:connector',
        target: nodeId,
        status,
        utilizationPct: pct,
        flowAtomic: tt.totalFlow.toString(),
        capacityAtomic: maxHourlyFlow.toString(),
        label: `Connector → ${dest}`,
        txCount: tt.txCount,
        t04Count: tt.t04,
      });
    });

    // Determine Hub overall status from downstream routes
    const hubStatus: RouteHealthStatus =
      saturatedCount > 0 ? 'saturated' : elevatedCount > 0 ? 'elevated' : 'active';
    const maxRouteUtil = graphNodes.reduce((m, n) => Math.max(m, n.utilizationPct), 0);

    graphNodes.unshift({
      id: 'hub:connector',
      kind: 'hub',
      label: 'Alpha Genesis Router',
      sublabel: `${ilpState.spreadBps} bps · ${ilpState.hardenedMode ? 'Hardened' : 'Raw Mode'}`,
      status: hubStatus,
      utilizationPct: maxRouteUtil,
      flowAtomic: hubTotalFlow.toString(),
      capacityAtomic: maxHourlyFlow.toString(),
      feeBps: ilpState.spreadBps,
      txCount: ilpState.packetLog.length,
      fulfilledCount: ilpState.packetLog.filter((l) => l.outcome === 'Fulfill').length,
      rejectedCount: ilpState.packetLog.filter((l) => l.outcome === 'Reject').length,
      t04Count: ilpState.packetLog.filter((l) => l.rejectCode === 'T04').length,
    });

    // Seed deterministic topological positions if not already positioned by user drag
    const w = dimensions.width;
    const h = dimensions.height;
    const peerList = graphNodes.filter((n) => n.kind === 'peer');
    const outList = graphNodes.filter((n) => n.kind === 'route' || n.kind === 'target');

    graphNodes.forEach((node) => {
      const saved = nodePositionsRef.current[node.id];
      if (saved) {
        node.x = saved.x;
        node.y = saved.y;
        return;
      }
      if (node.kind === 'hub') {
        node.x = w * 0.5;
        node.y = h * 0.5;
      } else if (node.kind === 'peer') {
        const idx = peerList.indexOf(node);
        const step = h / (peerList.length + 1);
        node.x = w * 0.19;
        node.y = step * (idx + 1);
      } else {
        const idx = outList.indexOf(node);
        const step = h / (outList.length + 1);
        node.x = w * 0.81;
        node.y = step * (idx + 1);
      }
    });

    return {
      nodes: graphNodes,
      links: graphLinks,
      summary: {
        activeCount,
        elevatedCount,
        saturatedCount,
        inactiveCount,
        totalRoutes: graphLinks.length,
      },
    };
  }, [ilpState, subState.routes, dimensions.width, dimensions.height]);

  // Render & update D3 force-directed graph
  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;

    const { width, height } = dimensions;
    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const palette = {
      bgSubtle: isDark ? '#020617' : '#f8fafc',
      nodeFill: isDark ? '#0f172a' : '#ffffff',
      hubFill: isDark ? '#0c4a6e' : '#0369a1',
      nodeRingBg: isDark ? '#1e293b' : '#e2e8f0',
      textPrimary: isDark ? '#f1f5f9' : '#0f172a',
      textMuted: isDark ? '#94a3b8' : '#64748b',
      selectedRing: isDark ? '#38bdf8' : '#0284c7',
      gridDot: isDark ? '#1e293b' : '#e2e8f0',
    };

    const colorFor = (status: RouteHealthStatus) =>
      isDark ? STATUS_META[status].strokeDark : STATUS_META[status].stroke;

    const matchesFilter = (status: RouteHealthStatus) => {
      if (filter === 'all') return true;
      if (filter === 'active') return status === 'active';
      return status === 'saturated' || status === 'elevated';
    };

    // Defs: subtle dot grid pattern & directional arrow markers per status
    const defs = svg.append('defs');

    const pattern = defs
      .append('pattern')
      .attr('id', 'ilp-graph-grid')
      .attr('width', 24)
      .attr('height', 24)
      .attr('patternUnits', 'userSpaceOnUse');
    pattern
      .append('circle')
      .attr('cx', 12)
      .attr('cy', 12)
      .attr('r', 1)
      .attr('fill', palette.gridDot);

    (['active', 'elevated', 'saturated', 'inactive'] as RouteHealthStatus[]).forEach((st) => {
      defs
        .append('marker')
        .attr('id', `ilp-arrow-${st}`)
        .attr('viewBox', '0 -5 10 10')
        .attr('markerUnits', 'userSpaceOnUse')
        .attr('refX', 8)
        .attr('refY', 0)
        .attr('markerWidth', 9)
        .attr('markerHeight', 9)
        .attr('orient', 'auto')
        .append('path')
        .attr('d', 'M0,-4.5L9,0L0,4.5Z')
        .attr('fill', colorFor(st));
    });

    svg
      .append('rect')
      .attr('width', width)
      .attr('height', height)
      .attr('fill', 'url(#ilp-graph-grid)');

    const viewport = svg.append('g').attr('class', 'ilp-graph-viewport');

    // Zoom & pan (preserve existing zoom transform across re-renders)
    const zoom = d3
      .zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.65, 2.2])
      .on('zoom', (event) => {
        viewport.attr('transform', event.transform.toString());
      });
    zoomBehaviorRef.current = zoom;
    const prevTransform = d3.zoomTransform(svgEl);
    svg.call(zoom);
    if (prevTransform && (prevTransform.k !== 1 || prevTransform.x !== 0 || prevTransform.y !== 0)) {
      svg.call(zoom.transform, prevTransform);
    }

    const linkGroup = viewport.append('g').attr('class', 'ilp-links');
    const nodeGroup = viewport.append('g').attr('class', 'ilp-nodes');

    const strokeScale = d3.scaleSqrt().domain([0, 100]).range([2, 6.2]).clamp(true);

    // Draw links
    const linkSelection = linkGroup
      .selectAll<SVGGElement, NetworkLink>('g.ilp-link-item')
      .data(links, (d) => d.id)
      .join('g')
      .attr('class', 'ilp-link-item');

    const linkPaths = linkSelection
      .append('path')
      .attr('fill', 'none')
      .attr('stroke', (d) => colorFor(d.status))
      .attr('stroke-width', (d) =>
        d.status === 'saturated' ? 4.5 : strokeScale(d.utilizationPct)
      )
      .attr('stroke-opacity', (d) => (matchesFilter(d.status) ? 0.88 : 0.16))
      .attr('stroke-dasharray', (d) => {
        if (d.status === 'inactive') return '5 5';
        if (d.status === 'saturated') return '8 3';
        if (d.utilizationPct > 0) return '10 4';
        return null;
      })
      .attr('marker-end', (d) => `url(#ilp-arrow-${d.status})`)
      .style('cursor', 'pointer')
      .on('click', (_event, d) => {
        const sId = typeof d.source === 'string' ? d.source : d.source.id;
        const tId = typeof d.target === 'string' ? d.target : d.target.id;
        setSelectedNodeId(sId === 'hub:connector' ? tId : sId);
      })
      .on('mouseenter', function (event, d) {
        d3.select(this).attr('stroke-opacity', 1);
        const rect = containerRef.current?.getBoundingClientRect();
        if (!rect) return;
        setHoveredItem({
          x: event.clientX - rect.left,
          y: event.clientY - rect.top,
          title: d.label,
          subtitle: `${d.txCount} packets · ${d.t04Count} T04 trips`,
          status: d.status,
          flowLabel: `${formatCompactAtomic(d.flowAtomic)} / ${formatCompactAtomic(d.capacityAtomic)}`,
          utilLabel: `${d.utilizationPct.toFixed(1)}% capacity`,
        });
      })
      .on('mousemove', function (event) {
        const rect = containerRef.current?.getBoundingClientRect();
        if (!rect) return;
        setHoveredItem((prev) =>
          prev
            ? {
                ...prev,
                x: event.clientX - rect.left,
                y: event.clientY - rect.top,
              }
            : null
        );
      })
      .on('mouseleave', function (_event, d) {
        d3.select(this).attr('stroke-opacity', matchesFilter(d.status) ? 0.88 : 0.16);
        setHoveredItem(null);
      });

    // Edge flow ratio badges rendered as crisp inline text on SVG path midpoint
    const linkLabels = linkSelection
      .append('text')
      .attr('text-anchor', 'middle')
      .attr('dy', -7)
      .attr('font-size', '10px')
      .attr('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
      .attr('fill', (d) => (matchesFilter(d.status) ? colorFor(d.status) : palette.textMuted))
      .attr('opacity', (d) => (matchesFilter(d.status) ? 0.95 : 0.2))
      .style('pointer-events', 'none')
      .text((d) =>
        d.status === 'inactive'
          ? 'Disabled'
          : d.utilizationPct > 0
            ? `${d.utilizationPct.toFixed(0)}%`
            : '0%'
      );

    // Draw nodes
    const nodeSelection = nodeGroup
      .selectAll<SVGGElement, NetworkNode>('g.ilp-node-item')
      .data(nodes, (d) => d.id)
      .join('g')
      .attr('class', 'ilp-node-item')
      .attr('opacity', (d) => (d.kind === 'hub' || matchesFilter(d.status) ? 1 : 0.25))
      .style('cursor', 'pointer')
      .on('click', (_event, d) => {
        setSelectedNodeId(d.id);
      })
      .on('mouseenter', function (event, d) {
        const rect = containerRef.current?.getBoundingClientRect();
        if (!rect) return;
        setHoveredItem({
          x: event.clientX - rect.left,
          y: event.clientY - rect.top,
          title: d.label,
          subtitle: d.sublabel,
          status: d.status,
          flowLabel: `${formatCompactAtomic(d.flowAtomic)} / ${formatCompactAtomic(d.capacityAtomic)}`,
          utilLabel: `${d.utilizationPct.toFixed(1)}% utilization`,
        });
      })
      .on('mousemove', function (event) {
        const rect = containerRef.current?.getBoundingClientRect();
        if (!rect) return;
        setHoveredItem((prev) =>
          prev
            ? {
                ...prev,
                x: event.clientX - rect.left,
                y: event.clientY - rect.top,
              }
            : null
        );
      })
      .on('mouseleave', () => {
        setHoveredItem(null);
      });

    // D3 Arc generator for utilization gauge ring around each node
    const gaugeArc = d3.arc<d3.DefaultArcObject>();

    nodeSelection.each(function (d) {
      const g = d3.select(this);
      const r = d.kind === 'hub' ? 28 : 21;
      const isSelected = d.id === selectedNodeId;
      const isActiveComposerTarget =
        (d.kind === 'peer' && d.peerId === activePeerId) ||
        (d.kind === 'route' && d.routeId === activeRouteId);

      // Saturated alert halo
      if (d.status === 'saturated') {
        g.append('circle')
          .attr('r', r + 10)
          .attr('fill', 'none')
          .attr('stroke', colorFor('saturated'))
          .attr('stroke-width', 1.25)
          .attr('stroke-opacity', 0.45)
          .attr('stroke-dasharray', '4 3');
      }

      // Selection / active target halo
      if (isSelected || isActiveComposerTarget) {
        g.append('circle')
          .attr('r', r + 7)
          .attr('fill', 'none')
          .attr('stroke', isSelected ? palette.selectedRing : colorFor(d.status))
          .attr('stroke-width', isSelected ? 2 : 1.5)
          .attr('stroke-dasharray', isSelected ? null : '3 3');
      }

      // Base ring track
      g.append('circle')
        .attr('r', r + 3)
        .attr('fill', 'none')
        .attr('stroke', palette.nodeRingBg)
        .attr('stroke-width', 3);

      // D3 utilization arc
      const clampedRatio = Math.min(1, Math.max(0, d.utilizationPct / 100));
      if (clampedRatio > 0 || d.status === 'saturated') {
        const endAngle = (d.status === 'saturated' ? 1 : clampedRatio) * Math.PI * 2;
        g.append('path')
          .attr(
            'd',
            gaugeArc({
              innerRadius: r + 1.5,
              outerRadius: r + 4.5,
              startAngle: 0,
              endAngle,
            }) || ''
          )
          .attr('fill', colorFor(d.status));
      }

      // Main node body
      g.append('circle')
        .attr('r', r)
        .attr('fill', d.kind === 'hub' ? palette.hubFill : palette.nodeFill)
        .attr('stroke', colorFor(d.status))
        .attr('stroke-width', d.status === 'saturated' ? 2.5 : 1.75);

      // Inner glyph/code
      g.append('text')
        .attr('text-anchor', 'middle')
        .attr('dy', '0.35em')
        .attr('font-size', d.kind === 'hub' ? '11px' : '10px')
        .attr('font-weight', '700')
        .attr('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
        .attr('fill', d.kind === 'hub' ? '#ffffff' : palette.textPrimary)
        .text(
          d.kind === 'hub'
            ? 'ILP'
            : d.kind === 'peer'
              ? 'PEER'
              : d.kind === 'route'
                ? `#${d.routeId}`
                : d.targetLayer === 'parachain'
                  ? 'PARA'
                  : 'ZONE'
        );

      // Node primary label
      g.append('text')
        .attr('text-anchor', 'middle')
        .attr('y', r + 17)
        .attr('font-size', '11px')
        .attr('font-weight', '600')
        .attr('fill', palette.textPrimary)
        .text(d.label);

      // Node secondary metric
      g.append('text')
        .attr('text-anchor', 'middle')
        .attr('y', r + 30)
        .attr('font-size', '10px')
        .attr('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
        .attr('fill', d.status === 'saturated' ? colorFor('saturated') : palette.textMuted)
        .text(
          d.kind === 'hub'
            ? `${d.txCount} pkts · ${d.utilizationPct.toFixed(0)}% peak`
            : d.status === 'inactive'
              ? 'Disabled'
              : d.status === 'saturated'
                ? `Saturated (${d.utilizationPct.toFixed(0)}%)`
                : formatCompactAtomic(d.flowAtomic)
        );
    });

    const allPositioned = nodes.every((n) => Boolean(nodePositionsRef.current[n.id]));

    // Force Simulation with gentle topological X-anchoring
    const simulation = d3
      .forceSimulation<NetworkNode>(nodes)
      .force(
        'link',
        d3
          .forceLink<NetworkNode, NetworkLink>(links)
          .id((d) => d.id)
          .distance(Math.min(220, Math.max(130, width * 0.27)))
          .strength(0.55)
      )
      .force('charge', d3.forceManyBody().strength(-320))
      .force('collide', d3.forceCollide<NetworkNode>(54))
      .force(
        'x',
        d3
          .forceX<NetworkNode>((d) =>
            d.kind === 'peer' ? width * 0.19 : d.kind === 'hub' ? width * 0.5 : width * 0.81
          )
          .strength(0.65)
      )
      .force('y', d3.forceY<NetworkNode>(height * 0.5).strength(0.14))
      .alpha(allPositioned ? 0 : 0.45)
      .alphaDecay(0.05);

    simulationRef.current = simulation;

    const dragBehavior = d3
      .drag<SVGGElement, NetworkNode>()
      .on('start', (event, d) => {
        if (!event.active) simulation.alphaTarget(0.25).restart();
        d.fx = d.x;
        d.fy = d.y;
      })
      .on('drag', (event, d) => {
        d.fx = event.x;
        d.fy = event.y;
        nodePositionsRef.current[d.id] = { x: event.x, y: event.y };
      })
      .on('end', (event, d) => {
        if (!event.active) simulation.alphaTarget(0);
        d.fx = null;
        d.fy = null;
      });

    nodeSelection.call(dragBehavior);

    const ticked = () => {
      linkPaths.attr('d', (d) => {
        const s = d.source as NetworkNode;
        const t = d.target as NetworkNode;
        const sx0 = s.x ?? 0;
        const sy0 = s.y ?? 0;
        const tx0 = t.x ?? 0;
        const ty0 = t.y ?? 0;
        const dx = tx0 - sx0;
        const dy = ty0 - sy0;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const srcPad = (s.kind === 'hub' ? 28 : 21) + 6;
        const tgtPad = (t.kind === 'hub' ? 28 : 21) + 9;
        if (dist <= srcPad + tgtPad + 4) {
          return `M${sx0},${sy0}L${tx0},${ty0}`;
        }
        const ux = dx / dist;
        const uy = dy / dist;
        const sx = sx0 + ux * srcPad;
        const sy = sy0 + uy * srcPad;
        const tx = tx0 - ux * tgtPad;
        const ty = ty0 - uy * tgtPad;
        const dr = dist * 2.4;
        return `M${sx},${sy}A${dr},${dr} 0 0,1 ${tx},${ty}`;
      });

      linkLabels
        .attr('x', (d) => {
          const s = d.source as NetworkNode;
          const t = d.target as NetworkNode;
          return ((s.x ?? 0) + (t.x ?? 0)) / 2;
        })
        .attr('y', (d) => {
          const s = d.source as NetworkNode;
          const t = d.target as NetworkNode;
          return ((s.y ?? 0) + (t.y ?? 0)) / 2 - 7;
        });

      nodeSelection.attr('transform', (d) => {
        const cx = Math.max(58, Math.min(width - 58, d.x ?? width / 2));
        const cy = Math.max(40, Math.min(height - 54, d.y ?? height / 2));
        d.x = cx;
        d.y = cy;
        nodePositionsRef.current[d.id] = { x: cx, y: cy };
        return `translate(${cx},${cy})`;
      });
    };

    simulation.on('tick', ticked);
    if (allPositioned) {
      simulation.stop();
      // Resolve link source/target object references for ticked() without moving nodes
      (simulation.force('link') as d3.ForceLink<NetworkNode, NetworkLink> | undefined)?.initialize(
        nodes,
        () => 0.5
      );
      ticked();
    } else {
      for (let i = 0; i < 24; i++) simulation.tick();
      ticked();
    }

    // Subtle flow dash animation for links carrying active traffic (respecting reduced motion)
    let animFrame = 0;
    let dashOffset = 0;
    if (!prefersReducedMotion) {
      const step = () => {
        dashOffset = (dashOffset - 0.45) % 28;
        linkPaths.attr('stroke-dashoffset', (d) =>
          d.status !== 'inactive' && d.utilizationPct > 0 ? dashOffset : 0
        );
        animFrame = requestAnimationFrame(step);
      };
      animFrame = requestAnimationFrame(step);
    }

    return () => {
      if (animFrame) cancelAnimationFrame(animFrame);
      simulation.stop();
    };
  }, [
    nodes,
    links,
    dimensions,
    isDark,
    filter,
    selectedNodeId,
    activePeerId,
    activeRouteId,
  ]);

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) || nodes[0],
    [nodes, selectedNodeId]
  );

  const handleZoom = (factor: number) => {
    if (!svgRef.current || !zoomBehaviorRef.current) return;
    d3.select(svgRef.current).transition().duration(180).call(zoomBehaviorRef.current.scaleBy, factor);
  };

  const handleResetView = () => {
    nodePositionsRef.current = {};
    if (svgRef.current && zoomBehaviorRef.current) {
      d3.select(svgRef.current)
        .transition()
        .duration(180)
        .call(zoomBehaviorRef.current.transform, d3.zoomIdentity);
    }
    if (simulationRef.current) {
      simulationRef.current.alpha(0.6).restart();
    }
  };

  return (
    <div className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 px-5 py-4 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2">
            <Network className="h-4 w-4 text-sky-700 dark:text-sky-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              ILP Peer &amp; Route Flow Topology
            </h3>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span className="font-medium text-emerald-700 dark:text-emerald-400 tabular-nums">
              {summary.activeCount} Active
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-medium text-amber-700 dark:text-amber-400 tabular-nums">
              {summary.elevatedCount} High Load (≥75%)
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-medium text-red-600 dark:text-red-400 tabular-nums">
              {summary.saturatedCount} Saturated (≥100% / T04)
            </span>
            {summary.inactiveCount > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{summary.inactiveCount} Disabled</span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Segmented Filter */}
          <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-950">
            {(
              [
                { id: 'all', label: 'All Routes' },
                { id: 'active', label: 'Active' },
                { id: 'saturated', label: 'Saturated' },
              ] as { id: GraphFilterMode; label: string }[]
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setFilter(item.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  filter === item.id
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {/* Zoom Controls */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => handleZoom(1.2)}
              aria-label="Zoom in network graph"
              title="Zoom in"
              className="rounded border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => handleZoom(0.84)}
              aria-label="Zoom out network graph"
              title="Zoom out"
              className="rounded border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleResetView}
              aria-label="Reset graph layout"
              title="Reset layout"
              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3 w-3" />
              Reset
            </button>
          </div>
        </div>
      </div>

      {/* Interactive D3 Canvas */}
      <div
        ref={containerRef}
        className="relative w-full overflow-hidden bg-slate-50/70 dark:bg-slate-950/60"
        style={{ height: `${dimensions.height}px` }}
      >
        <svg
          ref={svgRef}
          width={dimensions.width}
          height={dimensions.height}
          viewBox={`0 0 ${dimensions.width} ${dimensions.height}`}
          className="block w-full h-full select-none"
          role="img"
          aria-label="D3 network graph of ILP peer and parachain routes showing active versus saturated flow"
        />

        {/* Hover Tooltip */}
        {hoveredItem && (
          <div
            className="pointer-events-none absolute z-20 w-64 rounded-md border border-slate-200 bg-white p-3 text-xs shadow-sm dark:border-slate-700 dark:bg-slate-900"
            style={{
              left: Math.min(dimensions.width - 270, Math.max(12, hoveredItem.x + 14)),
              top: Math.min(dimensions.height - 115, Math.max(12, hoveredItem.y - 12)),
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 truncate">
                {hoveredItem.title}
              </span>
              <span className={`font-semibold shrink-0 ${STATUS_META[hoveredItem.status].textClass}`}>
                {STATUS_META[hoveredItem.status].label}
              </span>
            </div>
            <div className="mt-1 text-slate-500 dark:text-slate-400">{hoveredItem.subtitle}</div>
            <div className="mt-1.5 font-mono text-slate-800 dark:text-slate-200 tabular-nums">
              {hoveredItem.flowLabel}
            </div>
            <div className="mt-0.5 font-mono font-semibold text-sky-700 dark:text-sky-400 tabular-nums">
              {hoveredItem.utilLabel}
            </div>
          </div>
        )}
      </div>

      {/* Selected Node Inspector & Legend Strip */}
      {selectedNode && (
        <div className="border-t border-slate-100 px-5 py-3.5 text-xs space-y-2.5 dark:border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center gap-2">
                {selectedNode.status === 'saturated' ? (
                  <AlertTriangle className="h-4 w-4 text-red-600 dark:text-red-400 shrink-0" />
                ) : (
                  <CheckCircle2
                    className={`h-4 w-4 shrink-0 ${STATUS_META[selectedNode.status].textClass}`}
                  />
                )}
                <div>
                  <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {selectedNode.label}
                  </div>
                  <div className="text-slate-500 dark:text-slate-400">{selectedNode.sublabel}</div>
                </div>
              </div>

              <div className="h-6 w-px bg-slate-200 dark:bg-slate-800 hidden sm:block" />

              <div className="font-mono tabular-nums">
                <span className="text-slate-500 dark:text-slate-400">Flow / Cap: </span>
                <span className="font-medium text-slate-900 dark:text-slate-100">
                  {formatCompactAtomic(selectedNode.flowAtomic)} /{' '}
                  {formatCompactAtomic(selectedNode.capacityAtomic)}
                </span>
                <span className={`ml-2 font-semibold ${STATUS_META[selectedNode.status].textClass}`}>
                  ({selectedNode.utilizationPct.toFixed(1)}% · {STATUS_META[selectedNode.status].label})
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {selectedNode.kind === 'peer' && selectedNode.peerId && (
                <button
                  type="button"
                  onClick={() => onSelectPeer(selectedNode.peerId!)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
                >
                  <Maximize2 className="h-3 w-3" />
                  Select Peer in Composer
                </button>
              )}
              {selectedNode.kind === 'route' && typeof selectedNode.routeId === 'number' && (
                <button
                  type="button"
                  onClick={() => onSelectRoute(selectedNode.routeId!)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
                >
                  <Maximize2 className="h-3 w-3" />
                  Target Route #{selectedNode.routeId}
                </button>
              )}
              {selectedNode.kind === 'target' && selectedNode.targetLayer && (
                <button
                  type="button"
                  onClick={() => onSelectTargetLayer(selectedNode.targetLayer!)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
                >
                  <Maximize2 className="h-3 w-3" />
                  Route to {selectedNode.targetLayer === 'parachain' ? 'Parachain' : 'Zone'}
                </button>
              )}
              <span className="text-[11px] text-slate-400 dark:text-slate-500 hidden md:inline">
                Drag nodes or scroll to zoom
              </span>
            </div>
          </div>

          {/* Unboxed Edge Legend */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-100 pt-2 text-[11px] text-slate-500 dark:border-slate-800/80 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-4 bg-emerald-600 dark:bg-emerald-500" />
              Active (&lt;75% cap)
            </span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-4 bg-amber-600 dark:bg-amber-500" />
              High Load (75–99%)
            </span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-1 w-4 bg-red-600 dark:bg-red-500" />
              Saturated (≥100% / T04 Breaker)
            </span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-4 border-t border-dashed border-slate-500 dark:border-slate-400" />
              Disabled Route
            </span>
          </div>
        </div>
      )}
    </div>
  );
};

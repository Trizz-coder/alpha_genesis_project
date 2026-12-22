import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  detectWebGLSupport,
  disposeSceneResources,
  scheduleNextDraw,
  useCanvasVisibility,
  usePrefersReducedMotion,
} from './webglUtils';

export type ChainConnectionState = 'connected' | 'paused' | 'not_configured' | 'unknown';

export interface ChainNetworkNodeData {
  id: 'ALPHA_ZONE' | 'BTC' | 'ETH' | 'SOL' | 'DOT' | 'ATOM';
  name: string;
  symbol: string;
  priceText: string;
  priceNote: string;
  status: ChainConnectionState;
  statusDetail: string;
  endpointLabel?: string;
  colorHex: number;
  cssColor: string;
}

interface ChainNetwork3DProps {
  nodes: ChainNetworkNodeData[];
  /** Pass null/undefined unless a real hop is actively executing */
  activeHopLabel?: string | null;
  /** Optional chain node id currently carrying the active hop (e.g. 'ATOM') */
  activeHopChainId?: ChainNetworkNodeData['id'] | null;
}

function createNodeBadgeTexture(label: string, accentHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 72;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 256, 72);
    ctx.fillStyle = 'rgba(11, 15, 25, 0.86)';
    ctx.beginPath();
    ctx.roundRect(14, 10, 228, 52, 16);
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = accentHex;
    ctx.stroke();

    ctx.fillStyle = '#F8FAFC';
    ctx.font = '700 24px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 128, 37);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const NODE_LAYOUT_COORDS: Record<ChainNetworkNodeData['id'], [number, number, number]> = {
  ALPHA_ZONE: [0, 0, 0],
  BTC: [0, 0.48, -2.55],
  ETH: [2.42, -0.35, -0.78],
  SOL: [1.48, 0.42, 2.08],
  DOT: [-1.48, -0.45, 2.08],
  ATOM: [-2.42, 0.25, -0.78],
};

function getStatusBadgeClasses(status: ChainConnectionState): string {
  switch (status) {
    case 'connected':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-400/40';
    case 'paused':
      return 'bg-amber-500/15 text-amber-300 border-amber-400/40';
    case 'not_configured':
      return 'bg-slate-700/60 text-slate-300 border-slate-500/40';
    default:
      return 'bg-slate-800/80 text-slate-300 border-slate-600/50';
  }
}

function getStatusText(status: ChainConnectionState): string {
  switch (status) {
    case 'connected':
      return 'Connected';
    case 'paused':
      return 'Paused';
    case 'not_configured':
      return 'Not configured';
    default:
      return 'Status unknown';
  }
}

export const ChainNetwork3D: React.FC<ChainNetwork3DProps> = ({
  nodes,
  activeHopLabel = null,
  activeHopChainId = null,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasWrapRef = useRef<HTMLDivElement | null>(null);

  const webglInfo = useMemo(() => detectWebGLSupport(), []);
  const [webglFailed, setWebglFailed] = useState(false);
  const [selectedId, setSelectedId] = useState<ChainNetworkNodeData['id']>('ALPHA_ZONE');

  const prefersReducedMotion = usePrefersReducedMotion();
  const isVisibleOnScreen = useCanvasVisibility(containerRef);
  const activeRef = useRef(true);
  const reducedMotionRef = useRef(prefersReducedMotion);
  const activeHopChainRef = useRef<ChainNetworkNodeData['id'] | null>(activeHopChainId);
  const selectedIdRef = useRef<ChainNetworkNodeData['id']>(selectedId);

  useEffect(() => {
    reducedMotionRef.current = prefersReducedMotion;
  }, [prefersReducedMotion]);

  useEffect(() => {
    activeRef.current = isVisibleOnScreen;
  }, [isVisibleOnScreen]);

  useEffect(() => {
    activeHopChainRef.current = activeHopChainId;
  }, [activeHopChainId]);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  const nodesRef = useRef<ChainNetworkNodeData[]>(nodes);
  nodesRef.current = nodes;

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedId) || nodes[0],
    [nodes, selectedId]
  );

  // Sync 3D node status tint colors whenever RPC status updates
  const nodeVisualMapRef = useRef<
    Map<
      ChainNetworkNodeData['id'],
      {
        coreMesh: THREE.Mesh;
        ringMesh: THREE.Mesh;
        spokeLine: THREE.Line;
      }
    >
  >(new Map());

  useEffect(() => {
    const map = nodeVisualMapRef.current;
    for (const node of nodes) {
      const vis = map.get(node.id);
      if (!vis) continue;
      const coreMat = vis.coreMesh.material as THREE.MeshStandardMaterial;
      const ringMat = vis.ringMesh.material as THREE.MeshBasicMaterial;
      const isSelected = node.id === selectedId;
      coreMat.emissiveIntensity = isSelected ? 1.15 : node.status === 'connected' ? 0.72 : 0.35;
      ringMat.opacity = isSelected ? 0.95 : 0.42;
      if (vis.spokeLine) {
        const lineMat = vis.spokeLine.material as THREE.LineBasicMaterial;
        const isHopActive = activeHopChainId === node.id;
        lineMat.opacity = isHopActive ? 0.95 : node.status === 'connected' ? 0.52 : 0.25;
      }
    }
  }, [nodes, selectedId, activeHopChainId]);

  useEffect(() => {
    if (!webglInfo.supported || webglFailed) return;
    const mountEl = canvasWrapRef.current;
    if (!mountEl) return;

    let renderer: THREE.WebGLRenderer | null = null;
    let scene: THREE.Scene | null = null;
    let cancelDraw: (() => void) | null = null;
    let disposed = false;

    const handleContextLost = (ev: Event) => {
      ev.preventDefault();
      if (cancelDraw) {
        cancelDraw();
        cancelDraw = null;
      }
      setWebglFailed(true);
    };

    try {
      const width = Math.max(240, mountEl.clientWidth || 540);
      const height = Math.max(220, mountEl.clientHeight || 280);

      renderer = new THREE.WebGLRenderer({
        antialias: !webglInfo.isSoftwareGl,
        alpha: true,
        powerPreference: 'default',
      });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.shadowMap.enabled = false;
      renderer.setPixelRatio(
        webglInfo.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2)
      );
      renderer.setSize(width, height, false);
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.touchAction = 'pan-y'; // vertical swipe scrolls page; horizontal drag rotates
      renderer.domElement.addEventListener('webglcontextlost', handleContextLost);

      mountEl.innerHTML = '';
      mountEl.appendChild(renderer.domElement);

      scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 40);

      // Orbit spherical camera angles
      let orbitTheta = 0.25;
      let orbitPhi = 1.08;
      let camRadius = 6.2;
      let targetRadius = 6.2;

      const updateCameraFromOrbit = () => {
        const sinPhi = Math.sin(orbitPhi);
        camera.position.set(
          camRadius * sinPhi * Math.sin(orbitTheta),
          camRadius * Math.cos(orbitPhi),
          camRadius * sinPhi * Math.cos(orbitTheta)
        );
        camera.lookAt(0, 0, 0);
      };
      updateCameraFromOrbit();

      // Lightweight lighting
      const hemi = new THREE.HemisphereLight(0xbae6fd, 0x0f172a, 1.0);
      scene.add(hemi);
      const dirLight = new THREE.DirectionalLight(0xffffff, 1.3);
      dirLight.position.set(4, 6, 5);
      scene.add(dirLight);

      const networkGroup = new THREE.Group();
      scene.add(networkGroup);

      const hitTargets: THREE.Mesh[] = [];
      const pulseDescriptors: Array<{
        mesh: THREE.Mesh;
        outerChainId: ChainNetworkNodeData['id'];
        fromPos: THREE.Vector3;
        toPos: THREE.Vector3;
        phaseOffset: number;
      }> = [];

      const centerPos = new THREE.Vector3(...NODE_LAYOUT_COORDS.ALPHA_ZONE);
      const hitGeo = new THREE.SphereGeometry(0.46, 12, 10);
      const hitMat = new THREE.MeshBasicMaterial({ visible: false });
      const pulseGeo = new THREE.SphereGeometry(0.068, 10, 8);

      const outerIds: Array<ChainNetworkNodeData['id']> = ['BTC', 'ETH', 'SOL', 'DOT', 'ATOM'];

      // Build all 6 nodes cleanly
      const currentNodes = nodesRef.current;
      for (const node of currentNodes) {
        const coords = NODE_LAYOUT_COORDS[node.id];
        const pos = new THREE.Vector3(...coords);
        const isCenter = node.id === 'ALPHA_ZONE';
        const radius = isCenter ? 0.34 : 0.23;

        const nodeHolder = new THREE.Group();
        nodeHolder.position.copy(pos);
        networkGroup.add(nodeHolder);

        const coreGeo = new THREE.SphereGeometry(radius, 20, 16);
        const coreMat = new THREE.MeshStandardMaterial({
          color: node.colorHex,
          emissive: node.colorHex,
          emissiveIntensity: node.id === selectedIdRef.current ? 1.15 : 0.65,
          roughness: 0.25,
          metalness: 0.35,
        });
        const coreMesh = new THREE.Mesh(coreGeo, coreMat);
        nodeHolder.add(coreMesh);

        const ringGeo = new THREE.TorusGeometry(radius * 1.48, 0.018, 8, 32);
        const ringMat = new THREE.MeshBasicMaterial({
          color: node.colorHex,
          transparent: true,
          opacity: node.id === selectedIdRef.current ? 0.95 : 0.45,
        });
        const ringMesh = new THREE.Mesh(ringGeo, ringMat);
        ringMesh.rotation.x = Math.PI / 2;
        nodeHolder.add(ringMesh);

        // Crisp readable label sprite above node
        const badgeTex = createNodeBadgeTexture(
          isCenter ? 'ALPHA ZONE' : node.symbol,
          node.cssColor
        );
        const spriteMat = new THREE.SpriteMaterial({
          map: badgeTex,
          transparent: true,
          depthTest: false,
        });
        const sprite = new THREE.Sprite(spriteMat);
        sprite.position.set(0, radius + 0.34, 0);
        sprite.scale.set(isCenter ? 1.15 : 0.9, isCenter ? 0.32 : 0.25, 1);
        nodeHolder.add(sprite);

        // Generous invisible touch hit sphere for mobile finger tapping
        const hitMesh = new THREE.Mesh(hitGeo, hitMat);
        hitMesh.userData.chainId = node.id;
        nodeHolder.add(hitMesh);
        hitTargets.push(hitMesh);

        let spokeLine: THREE.Line | undefined;
        if (!isCenter) {
          const lineGeo = new THREE.BufferGeometry().setFromPoints([centerPos, pos]);
          const lineMat = new THREE.LineBasicMaterial({
            color: node.colorHex,
            transparent: true,
            opacity: 0.45,
          });
          spokeLine = new THREE.Line(lineGeo, lineMat);
          networkGroup.add(spokeLine);

          const pulseMat = new THREE.MeshBasicMaterial({
            color: 0xe0f2fe,
          });
          const pulseMesh = new THREE.Mesh(pulseGeo, pulseMat);
          pulseMesh.position.copy(centerPos);
          networkGroup.add(pulseMesh);

          pulseDescriptors.push({
            mesh: pulseMesh,
            outerChainId: node.id,
            fromPos: pos,
            toPos: centerPos,
            phaseOffset: outerIds.indexOf(node.id) * 0.21,
          });
        }

        nodeVisualMapRef.current.set(node.id, {
          coreMesh,
          ringMesh,
          spokeLine: spokeLine as THREE.Line,
        });
      }

      // Faint outer pentagon ring connecting outer chains visually
      const outerRingPts = [
        ...outerIds.map((id) => new THREE.Vector3(...NODE_LAYOUT_COORDS[id])),
        new THREE.Vector3(...NODE_LAYOUT_COORDS[outerIds[0]]),
      ];
      const outerRingGeo = new THREE.BufferGeometry().setFromPoints(outerRingPts);
      const outerRingMat = new THREE.LineBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.16,
      });
      networkGroup.add(new THREE.Line(outerRingGeo, outerRingMat));

      // Pointer drag-orbit + pinch zoom + tap raycast
      const pointers = new Map<number, { x: number; y: number }>();
      let prevPinchDist: number | null = null;
      let downX = 0;
      let downY = 0;
      let totalDragPx = 0;
      let isDragging = false;

      const raycaster = new THREE.Raycaster();
      const pointerNdc = new THREE.Vector2();
      const canvas = renderer.domElement;

      const getPinchDist = (): number | null => {
        if (pointers.size < 2) return null;
        const pts = Array.from(pointers.values());
        return Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      };

      const onPointerDown = (e: PointerEvent) => {
        try {
          canvas.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pointers.size === 1) {
          isDragging = true;
          downX = e.clientX;
          downY = e.clientY;
          totalDragPx = 0;
          prevPinchDist = null;
        } else if (pointers.size === 2) {
          isDragging = false;
          prevPinchDist = getPinchDist();
        }
      };

      const onPointerMove = (e: PointerEvent) => {
        const prev = pointers.get(e.pointerId);
        if (!prev) return;
        const dx = e.clientX - prev.x;
        const dy = e.clientY - prev.y;
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

        if (pointers.size === 2) {
          const dist = getPinchDist();
          if (dist !== null && prevPinchDist !== null) {
            targetRadius = THREE.MathUtils.clamp(
              targetRadius - (dist - prevPinchDist) * 0.015,
              4.0,
              9.0
            );
          }
          prevPinchDist = dist;
          requestRender();
        } else if (pointers.size === 1 && isDragging) {
          totalDragPx += Math.hypot(dx, dy);
          orbitTheta -= dx * 0.009;
          orbitPhi = THREE.MathUtils.clamp(orbitPhi - dy * 0.007, 0.42, 2.25);
          requestRender();
        }
      };

      const onPointerUp = (e: PointerEvent) => {
        const wasTap = pointers.size === 1 && totalDragPx < 8 && Math.hypot(e.clientX - downX, e.clientY - downY) < 10;
        pointers.delete(e.pointerId);
        if (pointers.size < 2) prevPinchDist = null;
        if (pointers.size === 0) isDragging = false;

        if (wasTap) {
          const rect = canvas.getBoundingClientRect();
          pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
          pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
          raycaster.setFromCamera(pointerNdc, camera);
          const hits = raycaster.intersectObjects(hitTargets, false);
          if (hits.length > 0) {
            const hitId = hits[0].object.userData.chainId as ChainNetworkNodeData['id'] | undefined;
            if (hitId) {
              setSelectedId(hitId);
              requestRender();
            }
          }
        }
      };

      const onWheel = (e: WheelEvent) => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        targetRadius = THREE.MathUtils.clamp(targetRadius + e.deltaY * 0.006, 4.0, 9.0);
        requestRender();
      };

      canvas.addEventListener('pointerdown', onPointerDown);
      canvas.addEventListener('pointermove', onPointerMove);
      canvas.addEventListener('pointerup', onPointerUp);
      canvas.addEventListener('pointercancel', onPointerUp);
      canvas.addEventListener('wheel', onWheel, { passive: false });

      const resizeObserver = new ResizeObserver(() => {
        if (!renderer || disposed) return;
        const w = Math.max(220, mountEl.clientWidth);
        const h = Math.max(200, mountEl.clientHeight);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h, false);
        requestRender();
      });
      resizeObserver.observe(mountEl);

      // Animation loop with zero per-frame allocations
      let lastTimeMs = performance.now();
      let elapsedSec = 0;
      let loopScheduled = false;

      const stepFrame = (nowMs: number) => {
        loopScheduled = false;
        if (disposed || !renderer || !scene) return;

        const dt = Math.min((nowMs - lastTimeMs) / 1000, 0.1);
        lastTimeMs = nowMs;

        if (!activeRef.current) return;

        const reduced = reducedMotionRef.current;
        if (!reduced) {
          elapsedSec += dt;
          if (!isDragging && pointers.size === 0) {
            orbitTheta += dt * 0.08;
          }
        }

        // Move hop light pulses along lines (frozen smoothly at 0.5 when reduced motion enabled)
        for (let i = 0; i < pulseDescriptors.length; i += 1) {
          const p = pulseDescriptors[i];
          const isHopTarget = activeHopChainRef.current === p.outerChainId;
          const speed = isHopTarget ? 0.72 : 0.34;
          const rawT = reduced ? 0.5 : (elapsedSec * speed + p.phaseOffset) % 2;
          // Ping-pong smoothly along the spoke between chain node & Alpha Genesis Zone center
          const t = rawT <= 1 ? rawT : 2 - rawT;
          p.mesh.position.lerpVectors(p.fromPos, p.toPos, t);
          p.mesh.scale.setScalar(isHopTarget ? 1.55 : 1.0);
          p.mesh.visible = !reduced || isHopTarget;
        }

        camRadius = THREE.MathUtils.damp(camRadius, targetRadius, 8.0, dt);
        updateCameraFromOrbit();
        renderer.render(scene, camera);

        if (!reduced || isDragging || pointers.size > 0 || Math.abs(camRadius - targetRadius) > 0.005) {
          scheduleLoop();
        }
      };

      const scheduleLoop = () => {
        if (loopScheduled || disposed || !renderer || !activeRef.current) return;
        loopScheduled = true;
        cancelDraw = scheduleNextDraw(renderer, webglInfo.isSoftwareGl, () => {
          stepFrame(performance.now());
        });
      };

      const requestRender = () => {
        if (disposed || !renderer || !scene || !activeRef.current) return;
        lastTimeMs = performance.now();
        scheduleLoop();
      };

      renderer.render(scene, camera);
      if (!reducedMotionRef.current) {
        scheduleLoop();
      }

      const visPoller = window.setInterval(() => {
        if (activeRef.current && !loopScheduled && (!reducedMotionRef.current || isDragging)) {
          lastTimeMs = performance.now();
          scheduleLoop();
        }
      }, 450);

      return () => {
        disposed = true;
        window.clearInterval(visPoller);
        if (cancelDraw) cancelDraw();
        resizeObserver.disconnect();
        canvas.removeEventListener('pointerdown', onPointerDown);
        canvas.removeEventListener('pointermove', onPointerMove);
        canvas.removeEventListener('pointerup', onPointerUp);
        canvas.removeEventListener('pointercancel', onPointerUp);
        canvas.removeEventListener('wheel', onWheel);
        canvas.removeEventListener('webglcontextlost', handleContextLost);
        nodeVisualMapRef.current.clear();
        if (scene) disposeSceneResources(scene);
        renderer?.dispose();
        if (mountEl) mountEl.innerHTML = '';
      };
    } catch {
      setWebglFailed(true);
      if (renderer) renderer.dispose();
    }
  }, [webglInfo.supported, webglInfo.isSoftwareGl, webglFailed]);

  const useFallback2D = !webglInfo.supported || webglFailed;
  const headerBadge = activeHopLabel
    ? `Live hop: ${activeHopLabel}`
    : 'How cross-chain hops work';

  return (
    <section
      ref={containerRef}
      className="rounded-xl border border-slate-700/70 bg-gradient-to-br from-[#070B14] via-[#0D1526] to-[#111C33] p-4 sm:p-5 text-slate-100 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2.5">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-bold text-white">
              3D Multi-Chain Interledger Network
            </h3>
            <span
              className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                activeHopLabel
                  ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-300'
                  : 'border-sky-400/40 bg-sky-500/15 text-sky-300'
              }`}
            >
              {headerBadge}
            </span>
          </div>
          <p className="text-[11px] text-slate-400 mt-0.5">
            {activeHopLabel
              ? 'Active cross-chain transfer step shown in real time.'
              : 'Pulses illustrate how cross-chain hops pass through Alpha Genesis Zone. Tap any node to inspect live prices and RPC status.'}
          </p>
        </div>

        <span className="font-mono text-[10px] text-slate-400">
          {prefersReducedMotion ? 'Reduced motion on' : 'Drag orbit · Pinch zoom · Tap node'}
        </span>
      </div>

      {/* 3D WebGL Canvas OR Clean 2D Static SVG Network Diagram Fallback */}
      {useFallback2D ? (
        <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
          <svg
            viewBox="0 0 420 230"
            className="w-full h-56 mx-auto"
            role="img"
            aria-label="Static 2D multi-chain network diagram centered on Alpha Genesis Zone"
          >
            {[
              { id: 'BTC' as const, x: 210, y: 36 },
              { id: 'ETH' as const, x: 345, y: 88 },
              { id: 'SOL' as const, x: 300, y: 190 },
              { id: 'DOT' as const, x: 120, y: 190 },
              { id: 'ATOM' as const, x: 75, y: 88 },
            ].map((pt) => {
              const n = nodes.find((item) => item.id === pt.id);
              const color = n?.cssColor || '#38BDF8';
              const isSelected = selectedId === pt.id;
              return (
                <g key={pt.id} onClick={() => setSelectedId(pt.id)} className="cursor-pointer">
                  <line
                    x1={210}
                    y1={115}
                    x2={pt.x}
                    y2={pt.y}
                    stroke={color}
                    strokeWidth={isSelected ? 2.5 : 1.5}
                    strokeOpacity={0.65}
                  />
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={isSelected ? 22 : 18}
                    fill="#0B1120"
                    stroke={color}
                    strokeWidth={isSelected ? 3 : 2}
                  />
                  <text
                    x={pt.x}
                    y={pt.y + 4}
                    textAnchor="middle"
                    fill="#F8FAFC"
                    fontSize="11"
                    fontWeight="700"
                    fontFamily="ui-monospace, monospace"
                  >
                    {n?.symbol || pt.id}
                  </text>
                </g>
              );
            })}
            <g onClick={() => setSelectedId('ALPHA_ZONE')} className="cursor-pointer">
              <circle
                cx={210}
                cy={115}
                r={selectedId === 'ALPHA_ZONE' ? 28 : 25}
                fill="#0F172A"
                stroke="#38BDF8"
                strokeWidth={selectedId === 'ALPHA_ZONE' ? 3.5 : 2.5}
              />
              <text
                x={210}
                y={112}
                textAnchor="middle"
                fill="#F8FAFC"
                fontSize="10"
                fontWeight="700"
                fontFamily="ui-monospace, monospace"
              >
                ALPHA
              </text>
              <text
                x={210}
                y={124}
                textAnchor="middle"
                fill="#7DD3FC"
                fontSize="9"
                fontFamily="ui-monospace, monospace"
              >
                ZONE
              </text>
            </g>
          </svg>
        </div>
      ) : (
        <div
          ref={canvasWrapRef}
          className="h-64 sm:h-72 w-full cursor-grab active:cursor-grabbing select-none rounded-lg border border-slate-800/80 bg-[#050914] overflow-hidden"
          aria-label="Interactive 3D multi-chain network"
        />
      )}

      {/* Node Selector Bar (synced with 3D raycast taps) */}
      <div className="flex flex-wrap gap-1.5">
        {nodes.map((n) => (
          <button
            key={n.id}
            type="button"
            onClick={() => setSelectedId(n.id)}
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-mono transition-colors ${
              selectedId === n.id
                ? 'border-sky-400 bg-sky-500/20 text-white font-semibold'
                : 'border-slate-700/80 bg-slate-900/70 text-slate-300 hover:border-slate-500'
            }`}
          >
            <span
              className="h-2 w-2 rounded-full shrink-0"
              style={{ backgroundColor: n.cssColor }}
            />
            <span>{n.name}</span>
          </button>
        ))}
      </div>

      {/* Selected Node Truth Panel (Same numbers & real RPC status as 2D screen) */}
      {selectedNode && (
        <div className="rounded-lg border border-slate-700/80 bg-slate-900/75 p-3 text-xs grid grid-cols-1 sm:grid-cols-3 gap-3 items-center">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-slate-400">Selected Node</div>
            <div className="font-bold text-white mt-0.5">
              {selectedNode.name}{' '}
              <span className="font-mono text-sky-300 text-[11px]">({selectedNode.symbol})</span>
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">{selectedNode.priceNote}</div>
          </div>

          <div>
            <div className="text-[10px] uppercase tracking-wider text-slate-400">
              Price (Feed Match)
            </div>
            <div className="font-mono font-bold text-slate-100 mt-0.5 tabular-nums">
              {selectedNode.priceText}
            </div>
            {selectedNode.endpointLabel && (
              <div className="font-mono text-[10px] text-slate-400 truncate mt-0.5">
                RPC: {selectedNode.endpointLabel}
              </div>
            )}
          </div>

          <div>
            <div className="text-[10px] uppercase tracking-wider text-slate-400">
              RPC Client Status
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <span
                className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold ${getStatusBadgeClasses(
                  selectedNode.status
                )}`}
              >
                {getStatusText(selectedNode.status)}
              </span>
            </div>
            <div className="text-[11px] text-slate-300 mt-1">{selectedNode.statusDetail}</div>
          </div>
        </div>
      )}
    </section>
  );
};

import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  detectWebGLSupport,
  disposeSceneResources,
  scheduleNextDraw,
  useCanvasVisibility,
  usePrefersReducedMotion,
} from './webglUtils';

const AGW_COIN_ARTWORK_URL = '/assets/aistudio/agw-token-icon-512_ba96518e.png';

interface AgwCoin3DProps {
  /** Honest token label matching 2D Vault screen (e.g. Demo / Sepolia / Mainnet) */
  honestyLabel: string;
  /** Optional subtitle shown beside the coin without altering prices/balances */
  statusDetail: string;
  /** Displayed NAV or $0.00 string copied directly from 2D vault state */
  navDisplay: string;
  /** Pause rendering externally if another 3D canvas temporarily replaces it */
  suspended?: boolean;
}

function createAuroraRimTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 512, 0);
    grad.addColorStop(0.0, '#38BDF8');
    grad.addColorStop(0.25, '#818CF8');
    grad.addColorStop(0.5, '#F59E0B');
    grad.addColorStop(0.75, '#38BDF8');
    grad.addColorStop(1.0, '#6366F1');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 64);

    // Subtle brushed/glassy horizontal specular highlight lines
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.fillRect(0, 12, 512, 6);
    ctx.fillStyle = 'rgba(11,15,25,0.24)';
    ctx.fillRect(0, 48, 512, 10);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function createProceduralCoinFaceFallbackTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const bg = ctx.createRadialGradient(256, 200, 40, 256, 256, 256);
    bg.addColorStop(0, '#16213E');
    bg.addColorStop(1, '#0B0F19');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, size, size);

    const ringGrad = ctx.createLinearGradient(0, 0, size, size);
    ringGrad.addColorStop(0, '#38BDF8');
    ringGrad.addColorStop(0.5, '#818CF8');
    ringGrad.addColorStop(1, '#F59E0B');
    ctx.strokeStyle = ringGrad;
    ctx.lineWidth = 18;
    ctx.beginPath();
    ctx.arc(256, 256, 224, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = ringGrad;
    ctx.font = 'bold 118px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('AGW', 256, 252);

    ctx.fillStyle = '#94A3B8';
    ctx.font = '600 28px ui-monospace, monospace';
    ctx.fillText('ALPHA GENESIS', 256, 355);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export const AgwCoin3D: React.FC<AgwCoin3DProps> = ({
  honestyLabel,
  statusDetail,
  navDisplay,
  suspended = false,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasWrapRef = useRef<HTMLDivElement | null>(null);

  const webglInfo = useMemo(() => detectWebGLSupport(), []);
  const [webglFailed, setWebglFailed] = useState(false);
  const [fallbackImgErr, setFallbackImgErr] = useState(false);
  const [interactionHint, setInteractionHint] = useState('Drag to rotate · Pinch to zoom');

  const prefersReducedMotion = usePrefersReducedMotion();
  const isVisibleOnScreen = useCanvasVisibility(containerRef);
  const activeRef = useRef(true);
  const reducedMotionRef = useRef(prefersReducedMotion);

  useEffect(() => {
    reducedMotionRef.current = prefersReducedMotion;
  }, [prefersReducedMotion]);

  useEffect(() => {
    activeRef.current = isVisibleOnScreen && !suspended;
  }, [isVisibleOnScreen, suspended]);

  useEffect(() => {
    if (!webglInfo.supported || webglFailed) return;
    const mountEl = canvasWrapRef.current;
    if (!mountEl) return;

    let renderer: THREE.WebGLRenderer | null = null;
    let scene: THREE.Scene | null = null;
    let envMap: THREE.Texture | null = null;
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
      const width = Math.max(200, mountEl.clientWidth || 320);
      const height = Math.max(180, mountEl.clientHeight || 240);

      renderer = new THREE.WebGLRenderer({
        antialias: !webglInfo.isSoftwareGl,
        alpha: true,
        powerPreference: 'default',
      });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.12;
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
      const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 30);
      let camZ = 3.65;
      let targetCamZ = 3.65;
      camera.position.set(0, 0.05, camZ);

      // Lightweight procedural studio reflections generated once (zero per-frame cost)
      const pmrem = new THREE.PMREMGenerator(renderer);
      envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = envMap;
      pmrem.dispose();

      // Soft studio 3-point lighting
      const hemi = new THREE.HemisphereLight(0xbae6fd, 0x0f172a, 0.95);
      scene.add(hemi);

      const keyLight = new THREE.DirectionalLight(0xfffbeb, 1.55);
      keyLight.position.set(2.8, 3.2, 4.0);
      scene.add(keyLight);

      const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.35);
      rimLight.position.set(-3.2, -1.5, -2.5);
      scene.add(rimLight);

      // Build AGW Coin composite Group
      const coinGroup = new THREE.Group();
      scene.add(coinGroup);

      const coinThickness = 0.22;
      const coinRadius = 1.0;

      const auroraTex = createAuroraRimTexture();
      const auroraRimMat = new THREE.MeshPhysicalMaterial({
        map: auroraTex,
        color: 0xffffff,
        metalness: 0.45,
        roughness: 0.14,
        clearcoat: 1.0,
        clearcoatRoughness: 0.08,
        iridescence: 0.85,
        iridescenceIOR: 1.35,
        envMapIntensity: 1.2,
      });

      // Cylinder body edge (side of the coin)
      const rimGeo = new THREE.CylinderGeometry(
        coinRadius,
        coinRadius,
        coinThickness,
        48,
        1,
        true
      );
      rimGeo.rotateX(Math.PI / 2);
      const rimMesh = new THREE.Mesh(rimGeo, auroraRimMat);
      coinGroup.add(rimMesh);

      // Glassy aurora outer collar matching 5D logo style
      const bezelGeo = new THREE.TorusGeometry(coinRadius * 1.015, 0.058, 14, 48);
      const bezelMat = new THREE.MeshPhysicalMaterial({
        color: 0x7dd3fc,
        emissive: 0x1e293b,
        emissiveIntensity: 0.35,
        metalness: 0.22,
        roughness: 0.12,
        clearcoat: 1.0,
        clearcoatRoughness: 0.06,
        iridescence: 1.0,
        iridescenceIOR: 1.45,
        transparent: true,
        opacity: 0.88,
      });
      const bezelMesh = new THREE.Mesh(bezelGeo, bezelMat);
      coinGroup.add(bezelMesh);

      // Slim inner metallic chamfer trim rings on front & back
      const trimGeo = new THREE.TorusGeometry(coinRadius * 0.96, 0.018, 10, 48);
      const trimMat = new THREE.MeshStandardMaterial({
        color: 0xfbbf24,
        metalness: 0.85,
        roughness: 0.22,
      });
      const frontTrim = new THREE.Mesh(trimGeo, trimMat);
      frontTrim.position.z = coinThickness / 2;
      coinGroup.add(frontTrim);

      const backTrim = new THREE.Mesh(trimGeo, trimMat);
      backTrim.position.z = -coinThickness / 2;
      coinGroup.add(backTrim);

      // Front & back circular artwork faces
      const initialFaceTex = createProceduralCoinFaceFallbackTexture();
      const faceMat = new THREE.MeshStandardMaterial({
        map: initialFaceTex,
        metalness: 0.18,
        roughness: 0.32,
        envMapIntensity: 0.85,
      });

      const faceGeo = new THREE.CircleGeometry(coinRadius * 0.96, 48);
      const frontFace = new THREE.Mesh(faceGeo, faceMat);
      frontFace.position.z = coinThickness / 2 + 0.002;
      coinGroup.add(frontFace);

      const backFace = new THREE.Mesh(faceGeo, faceMat);
      backFace.position.z = -(coinThickness / 2 + 0.002);
      backFace.rotation.y = Math.PI;
      coinGroup.add(backFace);

      // Load real agw-token-icon-512 artwork onto both faces
      const texLoader = new THREE.TextureLoader();
      const maxAniso = Math.min(renderer.capabilities.getMaxAnisotropy() || 1, 4);
      texLoader.load(
        AGW_COIN_ARTWORK_URL,
        (loadedTex) => {
          if (disposed) {
            loadedTex.dispose();
            return;
          }
          loadedTex.colorSpace = THREE.SRGBColorSpace;
          loadedTex.anisotropy = maxAniso;
          loadedTex.needsUpdate = true;
          const oldMap = faceMat.map;
          faceMat.map = loadedTex;
          faceMat.needsUpdate = true;
          if (oldMap && oldMap !== loadedTex) {
            oldMap.dispose();
          }
          requestRender();
        },
        undefined,
        () => {
          // Keep procedural AGW coin face fallback silently with no error screen
        }
      );

      coinGroup.rotation.set(0.14, -0.25, 0);

      // Interactive pointer state (drag to rotate, pinch to zoom, release eases back to idle spin)
      const pointers = new Map<number, { x: number; y: number }>();
      let prevPinchDist: number | null = null;
      let isDragging = false;
      let rotX = 0.14;
      let rotY = -0.25;
      let velX = 0;
      let velY = 0;
      const IDLE_SPIN_Y = 0.42; // rad/s
      const REST_TILT_X = 0.14;

      const getPinchDistance = (): number | null => {
        if (pointers.size < 2) return null;
        const pts = Array.from(pointers.values());
        return Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      };

      const canvas = renderer.domElement;

      const onPointerDown = (e: PointerEvent) => {
        try {
          canvas.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pointers.size === 1) {
          isDragging = true;
          prevPinchDist = null;
          setInteractionHint('Rotating · Release to ease back');
        } else if (pointers.size === 2) {
          isDragging = false;
          prevPinchDist = getPinchDistance();
          setInteractionHint('Pinching to zoom');
        }
      };

      const onPointerMove = (e: PointerEvent) => {
        const prev = pointers.get(e.pointerId);
        if (!prev) return;
        const dx = e.clientX - prev.x;
        const dy = e.clientY - prev.y;
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

        if (pointers.size === 2) {
          const dist = getPinchDistance();
          if (dist !== null && prevPinchDist !== null) {
            const delta = dist - prevPinchDist;
            targetCamZ = THREE.MathUtils.clamp(targetCamZ - delta * 0.012, 2.4, 5.2);
          }
          prevPinchDist = dist;
          requestRender();
        } else if (pointers.size === 1 && isDragging) {
          rotY += dx * 0.012;
          rotX = THREE.MathUtils.clamp(rotX + dy * 0.01, -0.82, 0.82);
          velY = THREE.MathUtils.clamp(dx * 0.35, -5.5, 5.5);
          velX = THREE.MathUtils.clamp(dy * 0.25, -3.5, 3.5);
          coinGroup.rotation.set(rotX, rotY, 0);
          requestRender();
        }
      };

      const onPointerUp = (e: PointerEvent) => {
        pointers.delete(e.pointerId);
        if (pointers.size < 2) prevPinchDist = null;
        if (pointers.size === 0) {
          isDragging = false;
          setInteractionHint('Drag to rotate · Pinch to zoom');
          requestRender();
        }
      };

      const onWheel = (e: WheelEvent) => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        targetCamZ = THREE.MathUtils.clamp(targetCamZ + e.deltaY * 0.004, 2.4, 5.2);
        requestRender();
      };

      canvas.addEventListener('pointerdown', onPointerDown);
      canvas.addEventListener('pointermove', onPointerMove);
      canvas.addEventListener('pointerup', onPointerUp);
      canvas.addEventListener('pointercancel', onPointerUp);
      canvas.addEventListener('wheel', onWheel, { passive: false });

      // ResizeObserver for crisp viewport sizing
      const resizeObserver = new ResizeObserver(() => {
        if (!renderer || disposed) return;
        const w = Math.max(180, mountEl.clientWidth);
        const h = Math.max(160, mountEl.clientHeight);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h, false);
        requestRender();
      });
      resizeObserver.observe(mountEl);

      // Render loop (pauses when off-screen, tab hidden, or suspended)
      let lastTimeMs = performance.now();
      let loopScheduled = false;

      const stepFrame = (nowMs: number) => {
        loopScheduled = false;
        if (disposed || !renderer || !scene) return;

        const dt = Math.min((nowMs - lastTimeMs) / 1000, 0.1);
        lastTimeMs = nowMs;

        if (!activeRef.current) {
          return;
        }

        const reduced = reducedMotionRef.current;

        if (!isDragging && pointers.size === 0) {
          // Ease pitch back to subtle tilt, and spin velocity back to gentle idle spin
          rotX = THREE.MathUtils.damp(rotX, REST_TILT_X, 2.8, dt);
          const targetSpin = reduced ? 0 : IDLE_SPIN_Y;
          velY = THREE.MathUtils.damp(velY, targetSpin, 2.6, dt);
          velX = THREE.MathUtils.damp(velX, 0, 4.0, dt);
          rotY += velY * dt;
          rotX = THREE.MathUtils.clamp(rotX + velX * dt * 0.25, -0.82, 0.82);
        }

        camZ = THREE.MathUtils.damp(camZ, targetCamZ, 8.0, dt);
        camera.position.z = camZ;
        coinGroup.rotation.set(rotX, rotY, 0);

        renderer.render(scene, camera);

        const stillSettling =
          Math.abs(camZ - targetCamZ) > 0.004 ||
          Math.abs(rotX - REST_TILT_X) > 0.004 ||
          Math.abs(velY) > 0.01;

        if (!reduced || isDragging || pointers.size > 0 || stillSettling) {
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

      // Initial render + watch visibility changes to pause/resume cleanly without reload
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
        if (scene) {
          disposeSceneResources(scene);
        }
        if (envMap) envMap.dispose();
        renderer?.dispose();
        if (mountEl) mountEl.innerHTML = '';
      };
    } catch {
      setWebglFailed(true);
      if (renderer) renderer.dispose();
    }
  }, [webglInfo.supported, webglInfo.isSoftwareGl, webglFailed]);

  const useFallback2D = !webglInfo.supported || webglFailed;

  return (
    <div
      ref={containerRef}
      className="rounded-xl border border-sky-500/25 bg-gradient-to-br from-slate-950 via-[#0E172A] to-[#16213E] p-4 text-slate-100 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold tracking-tight text-white">
              AGW Coin (3D Preview)
            </span>
            <span className="rounded bg-amber-500/15 border border-amber-400/35 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-300">
              {honestyLabel}
            </span>
          </div>
          <p className="text-[11px] text-slate-400 mt-0.5">{statusDetail}</p>
        </div>
        <div className="text-right font-mono tabular-nums">
          <div className="text-xs font-bold text-sky-300">{navDisplay}</div>
          <div className="text-[10px] text-slate-400">Visual only · Use buttons below to wrap</div>
        </div>
      </div>

      {useFallback2D ? (
        <div className="h-52 sm:h-56 flex flex-col items-center justify-center gap-3 py-4">
          {!fallbackImgErr ? (
            <div className="h-32 w-32 rounded-full overflow-hidden ring-2 ring-sky-400/60 shadow-lg bg-[#0B0F19]">
              <img
                src={AGW_COIN_ARTWORK_URL}
                alt="AGW Wrapped Token"
                referrerPolicy="no-referrer"
                onError={() => setFallbackImgErr(true)}
                className="h-full w-full object-cover"
              />
            </div>
          ) : (
            <div className="h-32 w-32 rounded-full border-2 border-sky-400/60 bg-slate-900 flex items-center justify-center font-mono text-2xl font-bold text-sky-300">
              AGW
            </div>
          )}
          <span className="text-[11px] text-slate-400">
            AGW 2D Coin Artwork (WebGL unavailable on this browser)
          </span>
        </div>
      ) : (
        <div className="relative mt-2">
          <div
            ref={canvasWrapRef}
            className="h-52 sm:h-60 w-full cursor-grab active:cursor-grabbing select-none rounded-lg overflow-hidden bg-radial from-sky-950/35 via-slate-950/40 to-transparent"
            aria-label="Interactive 3D AGW coin — visual only"
          />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400 font-mono">
            <span>{prefersReducedMotion ? 'Reduced motion on (drag still works)' : interactionHint}</span>
            <span>Pauses automatically off-screen</span>
          </div>
        </div>
      )}
    </div>
  );
};

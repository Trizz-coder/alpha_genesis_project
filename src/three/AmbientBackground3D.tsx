import React, { useEffect, useRef, useState } from 'react';

/**
 * Global "5D" layered ambient Three.js background for the whole Alpha
 * Genesis app. Five depth layers, each moving at its own speed:
 *   1. Far starfield      — tiny, dim, barely moves
 *   2. Mid nebula         — soft colored dust, slow drift
 *   3. Near particles     — brighter, larger, faster
 *   4. Wireframe geometry — icosahedrons + orbit rings, closest
 *   5. Glass UI panels    — float above (CSS), background shows through
 * Mouse/touch parallax tilts the camera; scroll adds a subtle vertical
 * parallax. Depth fog fades far layers into the navy background.
 *
 * Performance / accessibility safeguards:
 * - `three` is loaded with a dynamic import inside the effect, so it never
 *   blocks the initial bundle / first paint.
 * - devicePixelRatio is capped at 1.5 and particle counts scale down on
 *   small screens (modest phones).
 * - Animation is throttled to ~30fps, paused while the tab is hidden, and
 *   paused via the `paused` prop on screens that mount their own heavy
 *   WebGL scene (AGW Wrap coin, Interledger chain network).
 * - `prefers-reduced-motion` renders a single static frame, no animation
 *   and no parallax listeners.
 * - If WebGL is unavailable the CSS starfield fallback remains.
 * - The canvas is fixed, behind content, and pointer-events: none, so it
 *   can never intercept clicks or affect layout.
 */
interface AmbientBackground3DProps {
  paused?: boolean;
  darkMode?: boolean;
}

export const AmbientBackground3D: React.FC<AmbientBackground3DProps> = ({
  paused = false,
  darkMode = true,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [webglFailed, setWebglFailed] = useState(false);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof window === 'undefined') return;

    let disposed = false;
    let rafId = 0;
    let cleanup: (() => void) | null = null;

    const reducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    import('three')
      .then((THREE) => {
        if (disposed || !canvasRef.current) return;

        let renderer: InstanceType<typeof THREE.WebGLRenderer>;
        try {
          renderer = new THREE.WebGLRenderer({
            canvas,
            alpha: true,
            antialias: false,
            powerPreference: 'low-power',
          });
        } catch {
          setWebglFailed(true);
          return;
        }
        canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); setWebglFailed(true); });

        const scene = new THREE.Scene();
        // Depth fog: far layers fade into the navy background.
        scene.fog = new THREE.FogExp2(darkMode ? 0x050914 : 0xdbeafe, 0.028);
        const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 120);
        camera.position.z = 14;

        const isSmallScreen = window.innerWidth < 768;
        const palette = [
          new THREE.Color('#38bdf8'),
          new THREE.Color('#818cf8'),
          new THREE.Color('#f59e0b'),
          new THREE.Color('#34d399'),
          new THREE.Color('#e879f9'),
        ];

        // One particle layer at a given depth band.
        const makeLayer = (
          count: number,
          spreadX: number,
          spreadY: number,
          zMin: number,
          zMax: number,
          size: number,
          opacity: number
        ) => {
          const positions = new Float32Array(count * 3);
          const colors = new Float32Array(count * 3);
          for (let i = 0; i < count; i++) {
            positions[i * 3] = (Math.random() - 0.5) * spreadX;
            positions[i * 3 + 1] = (Math.random() - 0.5) * spreadY;
            positions[i * 3 + 2] = zMin + Math.random() * (zMax - zMin);
            const c = palette[Math.floor(Math.random() * palette.length)];
            colors[i * 3] = c.r;
            colors[i * 3 + 1] = c.g;
            colors[i * 3 + 2] = c.b;
          }
          const geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
          geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
          const mat = new THREE.PointsMaterial({
            size,
            blending: THREE.AdditiveBlending,
            vertexColors: true,
            transparent: true,
            opacity,
            depthWrite: false,
          });
          return new THREE.Points(geo, mat);
        };

        // Layer 1 — far starfield: many, tiny, dim, deep.
        const farStars = makeLayer(
          isSmallScreen ? 260 : 620, 70, 42, -34, -18,
          0.07, darkMode ? 0.55 : 0.35
        );
        scene.add(farStars);

        // Layer 2 — mid nebula dust: soft, colored, slow.
        const nebula = makeLayer(
          isSmallScreen ? 180 : 420, 48, 28, -16, -7,
          0.16, darkMode ? 0.5 : 0.3
        );
        scene.add(nebula);

        // Layer 3 — near particles: brighter, larger, closest dust.
        const nearParticles = makeLayer(
          isSmallScreen ? 110 : 260, 34, 20, -6, 1,
          0.13, darkMode ? 0.95 : 0.6
        );
        scene.add(nearParticles);

        // Layer 4 — wireframe geometry + orbit rings (closest).
        const wireGroup = new THREE.Group();
        const icoGeo = new THREE.IcosahedronGeometry(3.4, 1);
        const icoMat = new THREE.LineBasicMaterial({
          color: 0x38bdf8,
          transparent: true,
          opacity: darkMode ? 0.34 : 0.18,
        });
        const ico = new THREE.LineSegments(new THREE.EdgesGeometry(icoGeo), icoMat);
        ico.position.set(7.5, 2.2, -3);
        wireGroup.add(ico);

        // Inner core glow for the main icosahedron.
        const core = new THREE.Mesh(
          new THREE.IcosahedronGeometry(1.1, 1),
          new THREE.MeshBasicMaterial({
            color: 0x38bdf8,
            transparent: true,
            opacity: darkMode ? 0.1 : 0.05,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          })
        );
        core.position.copy(ico.position);
        wireGroup.add(core);

        const ringGeo = new THREE.TorusGeometry(2.4, 0.012, 8, 90);
        const ringMat = new THREE.MeshBasicMaterial({
          color: 0xf59e0b,
          transparent: true,
          opacity: darkMode ? 0.45 : 0.25,
        });
        const ring = new THREE.Mesh(ringGeo, ringMat);
        ring.position.copy(ico.position);
        ring.rotation.x = Math.PI / 2.6;
        wireGroup.add(ring);

        const ring2 = new THREE.Mesh(
          new THREE.TorusGeometry(3.0, 0.01, 8, 90),
          new THREE.MeshBasicMaterial({
            color: 0x818cf8,
            transparent: true,
            opacity: darkMode ? 0.34 : 0.18,
          })
        );
        ring2.position.copy(ico.position);
        ring2.rotation.x = Math.PI / 1.7;
        ring2.rotation.y = 0.5;
        wireGroup.add(ring2);

        const ring3 = new THREE.Mesh(
          new THREE.TorusGeometry(3.7, 0.008, 8, 90),
          new THREE.MeshBasicMaterial({
            color: 0x34d399,
            transparent: true,
            opacity: darkMode ? 0.22 : 0.12,
          })
        );
        ring3.position.copy(ico.position);
        ring3.rotation.x = Math.PI / 2.1;
        ring3.rotation.y = -0.4;
        wireGroup.add(ring3);

        const icoSmall = new THREE.LineSegments(
          new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(1.7, 0)),
          new THREE.LineBasicMaterial({
            color: 0x818cf8,
            transparent: true,
            opacity: darkMode ? 0.3 : 0.16,
          })
        );
        icoSmall.position.set(-8.5, -3.2, -4);
        wireGroup.add(icoSmall);

        const icoFar = new THREE.LineSegments(
          new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(2.6, 0)),
          new THREE.LineBasicMaterial({
            color: 0xf59e0b,
            transparent: true,
            opacity: darkMode ? 0.16 : 0.08,
          })
        );
        icoFar.position.set(-11, 5.5, -14);
        wireGroup.add(icoFar);
        scene.add(wireGroup);

        const resize = () => {
          const w = window.innerWidth;
          const h = window.innerHeight;
          renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
          renderer.setSize(w, h, false);
          camera.aspect = w / Math.max(h, 1);
          camera.updateProjectionMatrix();
        };
        resize();
        window.addEventListener('resize', resize);

        // Parallax state: pointer target + smoothed current, scroll offset.
        let targetX = 0;
        let targetY = 0;
        let currentX = 0;
        let currentY = 0;
        let scrollY = 0;

        const onPointerMove = (e: PointerEvent) => {
          targetX = (e.clientX / Math.max(window.innerWidth, 1) - 0.5) * 2;
          targetY = (e.clientY / Math.max(window.innerHeight, 1) - 0.5) * 2;
        };
        const onScroll = () => {
          scrollY = window.scrollY || 0;
        };
        if (!reducedMotion) {
          window.addEventListener('pointermove', onPointerMove, { passive: true });
          window.addEventListener('scroll', onScroll, { passive: true });
          onScroll();
        }

        const renderFrame = (t: number) => {
          // Smooth the parallax so motion feels like floating, not snapping.
          currentX += (targetX - currentX) * 0.045;
          currentY += (targetY - currentY) * 0.045;
          const scrollOffset = Math.min(scrollY, 2400) * 0.00045;

          // Each layer parallaxes by its depth: far barely moves,
          // near moves most — that's the 5D depth feel.
          farStars.position.x = currentX * -0.25;
          farStars.position.y = currentY * 0.15 + scrollOffset * 0.4;
          farStars.rotation.y = t * 0.0025;

          nebula.position.x = currentX * -0.6;
          nebula.position.y = currentY * 0.35 + scrollOffset * 0.9;
          nebula.rotation.y = t * 0.0045;
          nebula.rotation.x = Math.sin(t * 0.04) * 0.02;

          nearParticles.position.x = currentX * -1.15;
          nearParticles.position.y = currentY * 0.65 + scrollOffset * 1.6;
          nearParticles.rotation.y = t * 0.008;
          nearParticles.rotation.x = Math.sin(t * 0.05) * 0.03;

          wireGroup.position.x = currentX * -1.7;
          wireGroup.position.y = currentY * 0.95 + scrollOffset * 2.2;

          ico.rotation.y = t * 0.05;
          ico.rotation.x = t * 0.03;
          core.rotation.y = -t * 0.08;
          core.rotation.x = t * 0.05;
          const pulse = 1 + Math.sin(t * 0.9) * 0.08;
          core.scale.setScalar(pulse);
          ring.rotation.z = t * 0.07;
          ring2.rotation.z = -t * 0.05;
          ring3.rotation.z = t * 0.032;
          icoSmall.rotation.y = -t * 0.04;
          icoSmall.rotation.z = t * 0.025;
          icoFar.rotation.y = t * 0.02;
          icoFar.rotation.x = -t * 0.012;

          // Gentle camera tilt toward the pointer.
          camera.position.x = currentX * 0.55;
          camera.position.y = currentY * -0.35;
          camera.lookAt(0, 0, -4);

          renderer.render(scene, camera);
        };

        renderFrame(0);
        if (!reducedMotion) {
          let last = 0;
          const loop = (now: number) => {
            if (disposed) return;
            rafId = window.requestAnimationFrame(loop);
            if (pausedRef.current || document.visibilityState !== 'visible') return;
            if (now - last < 33) return;
            last = now;
            renderFrame(now / 1000);
          };
          rafId = window.requestAnimationFrame(loop);
        }

        cleanup = () => {
          window.removeEventListener('resize', resize);
          window.removeEventListener('pointermove', onPointerMove);
          window.removeEventListener('scroll', onScroll);
          scene.traverse((obj) => {
            const anyObj = obj as unknown as {
              geometry?: { dispose: () => void };
              material?: { dispose: () => void } | Array<{ dispose: () => void }>;
            };
            anyObj.geometry?.dispose();
            if (Array.isArray(anyObj.material)) {
              anyObj.material.forEach((m) => m.dispose());
            } else {
              anyObj.material?.dispose();
            }
          });
          renderer.dispose();
        };
      })
      .catch(() => setWebglFailed(true));

    return () => {
      disposed = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      cleanup?.();
    };
  }, [darkMode]);

  return (
    <>
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0"
        style={{
          pointerEvents: 'none',
          opacity: darkMode ? 0.85 : 0.5,
          backgroundImage:
            'radial-gradient(2px 2px at 12% 22%, rgba(56,189,248,.9), transparent),radial-gradient(1.5px 1.5px at 78% 14%, rgba(245,158,11,.9), transparent),radial-gradient(1.5px 1.5px at 34% 68%, rgba(129,140,248,.9), transparent),radial-gradient(2px 2px at 88% 74%, rgba(52,211,153,.85), transparent),radial-gradient(1px 1px at 56% 38%, rgba(255,255,255,.8), transparent),radial-gradient(1px 1px at 22% 88%, rgba(56,189,248,.8), transparent),radial-gradient(900px 700px at 82% 12%, rgba(56,189,248,.14), transparent 60%),radial-gradient(800px 650px at 8% 88%, rgba(129,140,248,.14), transparent 60%),radial-gradient(600px 600px at 85% 20%, transparent 58%, rgba(245,158,11,.12) 59%, transparent 60%),radial-gradient(500px 500px at 10% 85%, transparent 58%, rgba(129,140,248,.12) 59%, transparent 60%)',
          backgroundSize: '520px 520px, 640px 640px, 580px 580px, 700px 700px, 420px 420px, 480px 480px, 100% 100%, 100% 100%, 100% 100%, 100% 100%',
        }}
      />
      {!webglFailed && (
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-[1] h-full w-full"
          style={{ pointerEvents: 'none', opacity: darkMode ? 1 : 0.75 }}
        />
      )}
    </>
  );
};

export default AmbientBackground3D;

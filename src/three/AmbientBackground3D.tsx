import React, { useEffect, useRef } from 'react';

/**
 * Global ambient Three.js background for the whole Alpha Genesis app.
 *
 * Performance / accessibility safeguards:
 * - `three` is loaded with a dynamic import inside the effect, so it never
 *   blocks the initial bundle / first paint.
 * - devicePixelRatio is capped at 1.5 and particle count scales down on
 *   small screens (modest phones).
 * - Animation is throttled to ~30fps, paused while the tab is hidden, and
 *   paused via the `paused` prop on screens that mount their own heavy
 *   WebGL scene (AGW Wrap coin, Interledger chain network).
 * - `prefers-reduced-motion` renders a single static frame, no animation.
 * - If WebGL is unavailable the component renders nothing and the existing
 *   CSS aurora background remains.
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
          return;
        }

        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
        camera.position.z = 14;

        const isSmallScreen = window.innerWidth < 768;
        const particleCount = isSmallScreen ? 320 : 750;

        const positions = new Float32Array(particleCount * 3);
        const colors = new Float32Array(particleCount * 3);
        const palette = [
          new THREE.Color('#38bdf8'),
          new THREE.Color('#818cf8'),
          new THREE.Color('#f59e0b'),
          new THREE.Color('#34d399'),
        ];
        for (let i = 0; i < particleCount; i++) {
          positions[i * 3] = (Math.random() - 0.5) * 34;
          positions[i * 3 + 1] = (Math.random() - 0.5) * 20;
          positions[i * 3 + 2] = (Math.random() - 0.5) * 10 - 2;
          const c = palette[Math.floor(Math.random() * palette.length)];
          colors[i * 3] = c.r;
          colors[i * 3 + 1] = c.g;
          colors[i * 3 + 2] = c.b;
        }
        const particleGeo = new THREE.BufferGeometry();
        particleGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        particleGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        const particleMat = new THREE.PointsMaterial({
          size: 0.055,
          vertexColors: true,
          transparent: true,
          opacity: darkMode ? 0.75 : 0.45,
          depthWrite: false,
        });
        const particles = new THREE.Points(particleGeo, particleMat);
        scene.add(particles);

        const wireGroup = new THREE.Group();
        const icoGeo = new THREE.IcosahedronGeometry(3.4, 1);
        const icoMat = new THREE.LineBasicMaterial({
          color: 0x38bdf8,
          transparent: true,
          opacity: darkMode ? 0.16 : 0.1,
        });
        const ico = new THREE.LineSegments(new THREE.EdgesGeometry(icoGeo), icoMat);
        ico.position.set(7.5, 2.2, -3);
        wireGroup.add(ico);

        const ringGeo = new THREE.TorusGeometry(2.4, 0.012, 8, 90);
        const ringMat = new THREE.MeshBasicMaterial({
          color: 0xf59e0b,
          transparent: true,
          opacity: darkMode ? 0.22 : 0.13,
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
            opacity: darkMode ? 0.16 : 0.09,
          })
        );
        ring2.position.copy(ico.position);
        ring2.rotation.x = Math.PI / 1.7;
        ring2.rotation.y = 0.5;
        wireGroup.add(ring2);

        const icoSmall = new THREE.LineSegments(
          new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(1.7, 0)),
          new THREE.LineBasicMaterial({
            color: 0x818cf8,
            transparent: true,
            opacity: darkMode ? 0.13 : 0.08,
          })
        );
        icoSmall.position.set(-8.5, -3.2, -4);
        wireGroup.add(icoSmall);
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

        const renderFrame = (t: number) => {
          particles.rotation.y = t * 0.008;
          particles.rotation.x = Math.sin(t * 0.05) * 0.03;
          ico.rotation.y = t * 0.05;
          ico.rotation.x = t * 0.03;
          ring.rotation.z = t * 0.07;
          ring2.rotation.z = -t * 0.05;
          icoSmall.rotation.y = -t * 0.04;
          icoSmall.rotation.z = t * 0.025;
          renderer.render(scene, camera);
        };

        if (reducedMotion) {
          renderFrame(0);
        } else {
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
      .catch(() => {});

    return () => {
      disposed = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      cleanup?.();
    };
  }, [darkMode]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 h-full w-full"
      style={{ opacity: darkMode ? 0.9 : 0.65 }}
    />
  );
};

export default AmbientBackground3D;

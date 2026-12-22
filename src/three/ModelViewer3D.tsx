import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  detectWebGLSupport,
  disposeSceneResources,
  scheduleNextDraw,
  useCanvasVisibility,
} from './webglUtils';

interface ModelViewer3DProps {
  onClose?: () => void;
}

export const ModelViewer3D: React.FC<ModelViewer3DProps> = ({ onClose }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasWrapRef = useRef<HTMLDivElement | null>(null);
  const sceneObjectsRef = useRef<{
    scene: THREE.Scene;
    modelRoot: THREE.Group;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    requestRender: () => void;
  } | null>(null);

  const webglInfo = useMemo(() => detectWebGLSupport(), []);
  const [webglFailed, setWebglFailed] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isVisibleOnScreen = useCanvasVisibility(containerRef);
  const activeRef = useRef(true);
  useEffect(() => {
    activeRef.current = isVisibleOnScreen;
  }, [isVisibleOnScreen]);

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
      const width = Math.max(220, mountEl.clientWidth || 340);
      const height = Math.max(180, mountEl.clientHeight || 240);

      renderer = new THREE.WebGLRenderer({
        antialias: !webglInfo.isSoftwareGl,
        alpha: true,
        powerPreference: 'default',
      });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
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
      const camera = new THREE.PerspectiveCamera(42, width / height, 0.05, 100);
      camera.position.set(2.2, 1.5, 2.8);

      const pmrem = new THREE.PMREMGenerator(renderer);
      envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = envMap;
      pmrem.dispose();

      scene.add(new THREE.HemisphereLight(0xdbeafe, 0x0f172a, 0.9));
      const key = new THREE.DirectionalLight(0xffffff, 1.4);
      key.position.set(3, 5, 4);
      scene.add(key);

      const modelRoot = new THREE.Group();
      scene.add(modelRoot);

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enablePan = false;
      controls.enableDamping = !webglInfo.isSoftwareGl;
      controls.dampingFactor = 0.08;
      controls.minDistance = 0.8;
      controls.maxDistance = 10;

      // Coalesced on-demand rendering
      let renderBusy = false;
      let renderDirty = false;
      const requestRender = () => {
        if (disposed || !renderer || !scene || !activeRef.current) return;
        if (renderBusy) {
          renderDirty = true;
          return;
        }
        renderBusy = true;
        cancelDraw = scheduleNextDraw(renderer, webglInfo.isSoftwareGl, () => {
          renderBusy = false;
          if (disposed || !renderer || !scene || !activeRef.current) return;
          const moving = controls.update();
          renderer.render(scene, camera);
          if (renderDirty || moving) {
            renderDirty = false;
            requestRender();
          }
        });
      };

      controls.addEventListener('change', requestRender);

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

      sceneObjectsRef.current = {
        scene,
        modelRoot,
        camera,
        controls,
        requestRender,
      };

      renderer.render(scene, camera);

      return () => {
        disposed = true;
        sceneObjectsRef.current = null;
        if (cancelDraw) cancelDraw();
        controls.removeEventListener('change', requestRender);
        controls.dispose();
        resizeObserver.disconnect();
        renderer?.domElement.removeEventListener('webglcontextlost', handleContextLost);
        if (scene) disposeSceneResources(scene);
        if (envMap) envMap.dispose();
        renderer?.dispose();
        if (mountEl) mountEl.innerHTML = '';
      };
    } catch {
      setWebglFailed(true);
      if (renderer) renderer.dispose();
    }
  }, [webglInfo.supported, webglInfo.isSoftwareGl, webglFailed]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);

    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.glb') && !lower.endsWith('.gltf') && !lower.endsWith('.stl')) {
      setErrorMsg('Choose a .glb, .gltf, or .stl 3D file.');
      return;
    }

    if (file.size > 25 * 1024 * 1024) {
      setErrorMsg('File exceeds 25 MB mobile safety limit.');
      return;
    }

    const rig = sceneObjectsRef.current;
    if (!rig) {
      setErrorMsg('3D WebGL viewer is unavailable on this device.');
      return;
    }

    setLoading(true);
    try {
      const buffer = await file.arrayBuffer();

      // Dispose previously loaded model
      while (rig.modelRoot.children.length > 0) {
        const child = rig.modelRoot.children[0];
        rig.modelRoot.remove(child);
        disposeSceneResources(child);
      }

      let addedObject: THREE.Object3D;

      if (lower.endsWith('.stl')) {
        const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js');
        const stlLoader = new STLLoader();
        const geometry = stlLoader.parse(buffer);
        geometry.computeVertexNormals();
        const material = new THREE.MeshStandardMaterial({
          color: 0x38bdf8,
          metalness: 0.45,
          roughness: 0.35,
        });
        addedObject = new THREE.Mesh(geometry, material);
      } else {
        const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
        const gltfLoader = new GLTFLoader();
        const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
          gltfLoader.parse(buffer, '', (res) => resolve(res), (err) => reject(err));
        });
        addedObject = gltf.scene;
      }

      // Auto-center and normalize scale cleanly inside viewport
      const box = new THREE.Box3().setFromObject(addedObject);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);

      const maxDim = Math.max(size.x, size.y, size.z) || 1;
      const scale = 1.9 / maxDim;
      addedObject.position.sub(center);
      const wrapper = new THREE.Group();
      wrapper.add(addedObject);
      wrapper.scale.setScalar(scale);

      rig.modelRoot.add(wrapper);
      rig.camera.position.set(2.1, 1.4, 2.7);
      rig.controls.target.set(0, 0, 0);
      rig.controls.update();
      rig.requestRender();
      setFileName(file.name);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load 3D model file.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      ref={containerRef}
      className="rounded-xl border border-sky-500/25 bg-gradient-to-br from-slate-950 via-[#0E172A] to-[#16213E] p-4 text-slate-100 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-white">3D Model Viewer (.glb / .stl)</span>
            <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
              View-only
            </span>
          </div>
          <p className="text-[11px] text-slate-400 mt-0.5">
            {fileName ? `Loaded: ${fileName}` : 'Open a .glb or .stl file from your device to orbit and zoom.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label className="cursor-pointer rounded-md bg-sky-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-sky-500">
            {loading ? 'Loading...' : 'Choose .glb / .stl'}
            <input
              type="file"
              accept=".glb,.gltf,.stl"
              onChange={(e) => void handleFileChange(e)}
              className="hidden"
            />
          </label>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-800"
            >
              Back to AGW Coin
            </button>
          )}
        </div>
      </div>

      {!webglInfo.supported || webglFailed ? (
        <div className="h-52 flex items-center justify-center text-xs text-slate-400">
          WebGL 3D view is unavailable on this browser.
        </div>
      ) : (
        <div className="relative">
          <div
            ref={canvasWrapRef}
            className="h-52 sm:h-60 w-full cursor-grab active:cursor-grabbing select-none rounded-lg overflow-hidden bg-slate-950/60"
          />
          {!fileName && !loading && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-slate-400">
              Select a local .glb or .stl file above to preview in 3D
            </div>
          )}
        </div>
      )}

      {errorMsg && (
        <div className="rounded border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300">
          {errorMsg}
        </div>
      )}
    </div>
  );
};

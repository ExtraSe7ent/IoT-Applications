// Only ever given confirmed state: a requested Command must not move the model.
import { useCallback, useEffect, useRef, useState } from "react";
import { createScene, type SceneState } from "./scene.ts";

export default function GreenhouseModel({ state, description }: { state: SceneState; description: string }) {
  const scene = useRef<ReturnType<typeof createScene> | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const draw = useCallback((canvas: HTMLCanvasElement) => {
    try { scene.current = createScene(canvas, matchMedia("(prefers-reduced-motion: reduce)").matches); } catch { setHasFailed(true); }
    return () => { scene.current?.dispose(); scene.current = null; };
  }, []);
  const key = JSON.stringify(state);
  useEffect(() => { scene.current?.update(JSON.parse(key) as SceneState); }, [key]);
  if (hasFailed) return <p className="model-wait">Trình duyệt này không hiển thị được mô hình 3D. Các số đo và nút điều khiển vẫn dùng bình thường.</p>;
  return (
    <canvas
      ref={draw} tabIndex={0} role="img" aria-label={`Mô hình nhà kính. ${description} Phím mũi tên trái, phải để xoay.`}
      onKeyDown={(e) => { const d = { ArrowLeft: -0.2, ArrowRight: 0.2 }[e.key]; if (d) { e.preventDefault(); scene.current?.turn(d); } }}
    />
  );
}

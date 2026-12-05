"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Flex, Text } from "@radix-ui/themes";
import { useLightboxLayout } from "@/app/_components/use-lightbox-layout";
import { rotatedBbox, type Crop, type ImageEdit } from "@/lib/image-edit-geometry";
import { renderImageEdit, type RenderFailure, type RenderedEdit } from "@/lib/image-edit-render";

interface Props {
  /** The stored cleaned image, served from this origin (`editableImageUrl`),
   *  so the canvas that draws the edit can be read back. */
  imageUrl: string;
  onCancel: () => void;
  /** Called once the browser has drawn the edit at full size (or failed to:
   *  then the server makes it, lib/image-edit-save.ts). Nothing is stored
   *  yet. */
  onSave: (edit: ImageEdit, rendered: RenderedEdit | RenderFailure) => void;
}

type DragMode =
  | { kind: "move"; startX: number; startY: number; orig: Crop }
  | {
      kind: "resize";
      anchorX: number;
      anchorY: number;
      orig: Crop;
      dirX: -1 | 0 | 1;
      dirY: -1 | 0 | 1;
    };

export function ImageEditor({ imageUrl, onCancel, onSave }: Props) {
  const { touch } = useLightboxLayout();
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [rotation, setRotation] = useState(0);
  const [crop, setCrop] = useState<Crop | null>(null);
  const [saving, setSaving] = useState(false);
  const [viewport, setViewport] = useState<{ w: number; h: number }>({
    w: 800,
    h: 800,
  });

  const stageRef = useRef<HTMLDivElement | null>(null);
  const sourceRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<DragMode | null>(null);

  useEffect(() => {
    function measure() {
      const el = stageRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      setViewport({ w: rect.width, h: rect.height });
    }
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  const bbox = natural
    ? rotatedBbox(natural.w, natural.h, rotation)
    : { width: 0, height: 0 };
  const scale = natural
    ? Math.min(viewport.w / bbox.width, viewport.h / bbox.height)
    : 1;

  useEffect(() => {
    if (!natural) return;
    setCrop({ left: 0, top: 0, width: bbox.width, height: bbox.height });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rotation, natural?.w, natural?.h]);

  const clamp = useCallback(
    (c: Crop): Crop => {
      const minSize = 10;
      const left = Math.max(0, Math.min(c.left, bbox.width - minSize));
      const top = Math.max(0, Math.min(c.top, bbox.height - minSize));
      const width = Math.max(minSize, Math.min(c.width, bbox.width - left));
      const height = Math.max(minSize, Math.min(c.height, bbox.height - top));
      return { left, top, width, height };
    },
    [bbox.width, bbox.height],
  );

  const onPointerMove = useCallback(
    (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || !crop) return;
      if (drag.kind === "move") {
        const dx = (e.clientX - drag.startX) / scale;
        const dy = (e.clientY - drag.startY) / scale;
        setCrop(
          clamp({
            left: drag.orig.left + dx,
            top: drag.orig.top + dy,
            width: drag.orig.width,
            height: drag.orig.height,
          }),
        );
      } else {
        const dx = (e.clientX - drag.anchorX) / scale;
        const dy = (e.clientY - drag.anchorY) / scale;
        let { left, top, width, height } = drag.orig;
        if (drag.dirX === -1) {
          left = drag.orig.left + dx;
          width = drag.orig.width - dx;
        } else if (drag.dirX === 1) {
          width = drag.orig.width + dx;
        }
        if (drag.dirY === -1) {
          top = drag.orig.top + dy;
          height = drag.orig.height - dy;
        } else if (drag.dirY === 1) {
          height = drag.orig.height + dy;
        }
        setCrop(clamp({ left, top, width, height }));
      }
    },
    [crop, scale, clamp],
  );

  const endDrag = useCallback(() => {
    dragRef.current = null;
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", endDrag);
  }, [onPointerMove]);

  const startDrag = useCallback(
    (mode: DragMode) => {
      dragRef.current = mode;
      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", endDrag);
    },
    [onPointerMove, endDrag],
  );

  function rotateBy(delta: number) {
    setRotation((r) => {
      const next = r + delta;
      return ((next % 360) + 360) % 360;
    });
  }

  function reset() {
    setRotation(0);
  }

  const isNoop =
    rotation === 0 &&
    crop !== null &&
    natural !== null &&
    crop.left < 0.5 &&
    crop.top < 0.5 &&
    Math.abs(crop.width - natural.w) < 0.5 &&
    Math.abs(crop.height - natural.h) < 0.5;

  async function save() {
    if (!crop || !natural || isNoop) return;
    setSaving(true);
    try {
      const cropIsFull =
        crop.left < 0.5 &&
        crop.top < 0.5 &&
        Math.abs(crop.width - bbox.width) < 0.5 &&
        Math.abs(crop.height - bbox.height) < 0.5;
      const edit: ImageEdit = { rotation, crop: cropIsFull ? null : crop };
      const img = sourceRef.current;
      const rendered = img ? await renderImageEdit(img, edit) : "not-loaded";
      onSave(edit, rendered);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Flex
      direction="column"
      gap="3"
      style={{ flex: 1, minWidth: 0, padding: "var(--space-4)", height: "100%" }}
    >
      <div
        ref={stageRef}
        style={{
          flex: 1,
          minHeight: 0,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          position: "relative",
        }}
      >
        <img
          ref={sourceRef}
          src={imageUrl}
          alt=""
          aria-hidden
          onLoad={(e) => {
            const img = e.currentTarget;
            setNatural({ w: img.naturalWidth, h: img.naturalHeight });
          }}
          style={{ position: "absolute", visibility: "hidden", pointerEvents: "none" }}
        />
        {natural && crop && scale > 0 && (
          <div
            style={{
              position: "relative",
              width: bbox.width * scale,
              height: bbox.height * scale,
              overflow: "hidden",
              userSelect: "none",
              background: "white",
            }}
          >
            <div
              style={{
                position: "absolute",
                left: "50%",
                top: "50%",
                width: natural.w * scale,
                height: natural.h * scale,
                transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
                transformOrigin: "center center",
              }}
            >
              <img
                src={imageUrl}
                alt=""
                draggable={false}
                style={{
                  width: "100%",
                  height: "100%",
                  display: "block",
                  pointerEvents: "none",
                }}
              />
            </div>
            <div
              style={{
                position: "absolute",
                inset: 0,
                boxShadow: `0 0 0 9999px rgba(0, 0, 0, 0.55)`,
                clipPath: `polygon(
                  0 0, 100% 0, 100% 100%, 0 100%, 0 0,
                  ${(crop.left / bbox.width) * 100}% ${(crop.top / bbox.height) * 100}%,
                  ${(crop.left / bbox.width) * 100}% ${((crop.top + crop.height) / bbox.height) * 100}%,
                  ${((crop.left + crop.width) / bbox.width) * 100}% ${((crop.top + crop.height) / bbox.height) * 100}%,
                  ${((crop.left + crop.width) / bbox.width) * 100}% ${(crop.top / bbox.height) * 100}%,
                  ${(crop.left / bbox.width) * 100}% ${(crop.top / bbox.height) * 100}%
                )`,
                pointerEvents: "none",
              }}
            />
            <div
              onPointerDown={(e) => {
                e.preventDefault();
                startDrag({
                  kind: "move",
                  startX: e.clientX,
                  startY: e.clientY,
                  orig: crop,
                });
              }}
              style={{
                position: "absolute",
                left: crop.left * scale,
                top: crop.top * scale,
                width: crop.width * scale,
                height: crop.height * scale,
                border: "1px solid rgba(255, 255, 255, 0.95)",
                outline: "1px solid rgba(0, 0, 0, 0.4)",
                cursor: "move",
                touchAction: "none",
              }}
            >
              {(
                [
                  [-1, -1, "nw-resize"],
                  [1, -1, "ne-resize"],
                  [-1, 1, "sw-resize"],
                  [1, 1, "se-resize"],
                  [0, -1, "n-resize"],
                  [0, 1, "s-resize"],
                  [-1, 0, "w-resize"],
                  [1, 0, "e-resize"],
                ] as const
              ).map(([dx, dy, cursor]) => {
                const size = touch ? 28 : 12;
                const x =
                  dx === -1
                    ? -size / 2
                    : dx === 1
                      ? crop.width * scale - size / 2
                      : (crop.width * scale) / 2 - size / 2;
                const y =
                  dy === -1
                    ? -size / 2
                    : dy === 1
                      ? crop.height * scale - size / 2
                      : (crop.height * scale) / 2 - size / 2;
                return (
                  <div
                    key={`${dx},${dy}`}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      startDrag({
                        kind: "resize",
                        anchorX: e.clientX,
                        anchorY: e.clientY,
                        orig: crop,
                        dirX: dx,
                        dirY: dy,
                      });
                    }}
                    style={{
                      position: "absolute",
                      left: x,
                      top: y,
                      width: size,
                      height: size,
                      background: "white",
                      border: "1px solid rgba(0, 0, 0, 0.5)",
                      borderRadius: 2,
                      cursor,
                      touchAction: "none",
                    }}
                  />
                );
              })}
            </div>
          </div>
        )}
        {!natural && (
          <Text size="2" style={{ color: "rgba(255, 240, 220, 0.6)" }}>
            Laster bilde…
          </Text>
        )}
      </div>

      <Flex
        direction="column"
        gap="3"
        style={{
          background: "rgba(255, 248, 235, 0.04)",
          border: "1px solid rgba(255, 240, 220, 0.08)",
          borderRadius: "var(--radius-3)",
          padding: "var(--space-3)",
        }}
      >
        <Flex gap="3" align="center" wrap="wrap">
          <Text size="1" style={{ color: "rgba(255, 240, 220, 0.7)", minWidth: 70 }}>
            Rotasjon
          </Text>
          <input
            type="range"
            min={-180}
            max={180}
            step={0.5}
            value={rotation > 180 ? rotation - 360 : rotation}
            onChange={(e) => {
              const v = Number(e.target.value);
              setRotation(((v % 360) + 360) % 360);
            }}
            style={{ flex: 1, minWidth: 200 }}
          />
          <Text
            size="1"
            style={{
              color: "white",
              fontVariantNumeric: "tabular-nums",
              minWidth: 60,
              textAlign: "right",
            }}
          >
            {(rotation > 180 ? rotation - 360 : rotation).toFixed(1)}°
          </Text>
          <Button size={touch ? "3" : "1"} variant="soft" onClick={() => rotateBy(-90)}>
            ⟲ 90°
          </Button>
          <Button size={touch ? "3" : "1"} variant="soft" onClick={() => rotateBy(90)}>
            ⟳ 90°
          </Button>
          <Button size={touch ? "3" : "1"} variant="outline" color="gray" onClick={reset}>
            Nullstill
          </Button>
        </Flex>

        <Flex gap="2" align="center" justify="between">
          <Text size="1" style={{ color: "rgba(255, 240, 220, 0.5)" }}>
            {crop
              ? `${Math.round(crop.width)} × ${Math.round(crop.height)} px`
              : ""}
          </Text>
          <Flex gap="2">
            <Button
              variant="outline"
              color="gray"
              onClick={onCancel}
              disabled={saving}
            >
              Avbryt
            </Button>
            <Button onClick={save} disabled={saving || isNoop || !natural}>
              {saving ? "Lagrer…" : "Lagre"}
            </Button>
          </Flex>
        </Flex>
      </Flex>
    </Flex>
  );
}

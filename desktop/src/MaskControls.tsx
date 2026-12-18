import { Aperture, Check, Eye, EyeOff, Layers, Plus, Sparkles, Trash2, X } from "lucide-react";
import { Section, Slider } from "./AdjustmentControls";
import DepthRangeControls from "./DepthRangeControls";
import IconButton from "./IconButton";
import { initialLayer } from "./usePhotoPersistence";
import type { useMaskEditor } from "./useMaskEditor";
import type { useRecipeHistory } from "./useRecipeHistory";

type Props = ReturnType<typeof useMaskEditor>["controls"] & {
  history: ReturnType<typeof useRecipeHistory>;
  setAdjusting: (active: boolean) => void;
};

export default function MaskControls({ photo, active, editingMask, setEditingMask, setLayerId,
  nextLayer, maskTool, setMaskTool, processing, brushKind, brushSize, setBrushSizes, depthDraft,
  setDepthDraft, depthError, setDepthError, addDepthMask, clearMask, change, patchPhoto,
  setNotice, history, setAdjusting }: Props) {
  const { canUndo, canRedo, restoreHistory } = history;
  return <>
    <Section title="Layers" icon={<Layers size={16} />}>
      <div className="layer-list">
        {photo.layers.map((layer) => (
          <div
            key={layer.id}
            className={`layer ${active.id === layer.id ? "selected" : ""}`}
          >
            <button
              className="layer-select"
              onClick={() => { setLayerId(layer.id); setEditingMask(false); }}
            >
              <Aperture size={17} />
              <span>
                {layer.name}
                <small>
                  {layer.id === 0
                    ? "Entire photograph"
                    : "Local adjustment"}
                </small>
              </span>
            </button>
            <IconButton
              label={
                layer.enabled
                  ? `Disable ${layer.name}`
                  : `Enable ${layer.name}`
              }
              onClick={() =>
                patchPhoto({
                  layers: photo.layers.map((l) =>
                    l.id === layer.id
                      ? { ...l, enabled: !l.enabled }
                      : l,
                  ),
                  dirty: true,
                })
              }
            >
              {layer.enabled ? (
                <Eye size={16} />
              ) : (
                <EyeOff size={16} />
              )}
            </IconButton>
          </div>
        ))}
      </div>
      <div className="layer-actions">
        <button
          className="subtle"
          onClick={() => {
            const id = nextLayer.current++;
            patchPhoto({
              layers: [
                ...photo.layers,
                { ...initialLayer(), id, name: `Mask ${id}` },
              ],
              dirty: true,
            });
            setLayerId(id);
            setEditingMask(true);
          }}
        >
          <Plus size={14} /> Add mask
        </button>
        <button
          className="subtle"
          disabled={active.id === 0}
          onClick={() => { setEditingMask(true); if (active.depth) setMaskTool("Depth"); }}
        >
          <Sparkles size={14} /> Edit Mask
        </button>
        <button
          className="icon"
          aria-label="Delete selected mask"
          title="Delete selected mask"
          disabled={active.id === 0}
          onClick={() => {
            patchPhoto({
              layers: photo.layers.filter(
                (l) => l.id !== active.id,
              ),
              dirty: true,
            });
            setLayerId(0);
          }}
        >
          <Trash2 size={15} />
        </button>
      </div>
    </Section>
    {editingMask && active.id !== 0 && (
      <section
        className="mask-edit-panel"
        aria-label="Mask editing"
      >
        <div className="mask-edit-heading">
          <strong>Editing {active.name}</strong>
          <button
            className="subtle"
            onClick={() => setEditingMask(false)}
          >
            <Check size={14} /> Done
          </button>
        </div>
        <div
          className="mask-tools segmented"
          role="group"
          aria-label="Mask tools"
        >
          {["AI", "Depth", "Brush", "Erase", "Gradient", "Ellipse"].map(
            (tool) => (
              <button
                className={maskTool === tool ? "chosen" : ""}
                aria-pressed={maskTool === tool}
                key={tool}
                disabled={processing}
                onClick={() => {
                  setMaskTool(tool);
                  if (tool === "Depth") { void addDepthMask(); return; }
                  setNotice(
                    "Draw on the image. Hold Space to pan; Shift-click adds a negative point.",
                  );
                }}
              >
                {tool === "AI" ? "Point" : tool}
              </button>
            ),
          )}
        </div>
        {(maskTool === "Brush" || maskTool === "Erase") && <label className="brush-size">
          <span>Size <output>{brushSize.toFixed(1)}%</output></span>
          <input type="range" aria-label="Brush size" min="0.2" max="50" step="0.2"
            value={brushSize} onChange={(event) => setBrushSizes((sizes) => ({ ...sizes, [brushKind]: +event.target.value }))} />
        </label>}
        {maskTool === "Depth" ? active.depth ? <DepthRangeControls
          key={`${photo.id}:${active.id}`} value={depthDraft ?? active.depth.range}
          preview={setDepthDraft} disabled={processing}
          commit={range => {
            if (active.depth && range.some((v, i) => v !== active.depth!.range[i]))
              change({ depth: { ...active.depth, range } });
          }} /> : !processing && <button className="subtle" onClick={() => void addDepthMask()}>Create depth mask</button> : <>{!active.depth && <Slider
          label="Feather"
          adjusting={setAdjusting}
          value={active.feather}
          change={(feather) => change({ feather })}
        />}
        <Slider
          label="Blur"
          adjusting={setAdjusting}
          value={active.blur}
          change={(blur) => change({ blur })}
        /></>}
        {maskTool === "Depth" && depthError?.key === `${photo.id}:${active.id}` && (
          <div className="field-error dismissible-error" role="alert" aria-label="Depth mask error">
            <span>{depthError.message}</span>
            <IconButton label="Dismiss depth error" onClick={() => setDepthError(null)}><X size={14} /></IconButton>
          </div>
        )}
        <button type="button" role="switch" aria-checked={active.inverted}
          className={`quality-toggle ${active.inverted ? "on" : ""}`}
          onClick={() => change({ inverted: !active.inverted })}>
          <span className="quality-track"><span /></span><span>Invert mask</span>
        </button>
        <button type="button" role="switch" aria-checked={active.showMask}
          className={`quality-toggle ${active.showMask ? "on" : ""}`}
          onClick={() => change({ showMask: !active.showMask })}>
          <span className="quality-track"><span /></span><span>Show mask</span>
        </button>
        <div className="mask-history" role="group" aria-label="Mask history">
          <button className="subtle" disabled={processing || !canUndo}
            onClick={() => restoreHistory()}>Undo</button>
          <button className="subtle" disabled={processing || !canRedo}
            onClick={() => restoreHistory(true)}>Redo</button>
          <button className="subtle" disabled={processing || (!active.marks.length && !active.points.length && !active.aiMask && !active.depth)}
            onClick={clearMask}>
            Clear mask
          </button>
        </div>
      </section>
    )}
  </>;
}

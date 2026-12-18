import { useEffect, useRef, useState } from "react";
import { Blend, ChevronDown } from "lucide-react";
import type { ResidualSettings } from "./desktop";

export default function ResidualControls({ active, disabled, settings, toggle, select }: {
  active: boolean;
  disabled: boolean;
  settings: ResidualSettings;
  toggle: () => void;
  select: (settings: ResidualSettings) => void;
}) {
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!panel.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    <div className="residual-controls" ref={panel}>
      <button className={`icon ${active ? "active" : ""}`} aria-label="Denoise residual"
        title="Denoise residual" aria-pressed={active} disabled={disabled} onClick={toggle}>
        <Blend size={18} />
      </button>
      <button ref={trigger} className="icon residual-options" aria-label="Residual settings"
        title="Residual settings" aria-expanded={open} aria-controls="residual-settings"
        disabled={disabled} onClick={() => setOpen(!open)}>
        <ChevronDown size={14} />
      </button>
      {open && !disabled && (
        <div className="preset-popover residual-popover" id="residual-settings" role="region" aria-label="Denoise residual settings">
          <strong>Denoise residual</strong>
          <div className="segmented" role="group" aria-label="Residual view">
            {([["luminance", "Luminance"], ["chroma", "Chroma"], ["rgb", "RGB"]] as const).map(([mode, label]) => (
              <button key={mode} className={settings.mode === mode ? "chosen" : ""} aria-pressed={settings.mode === mode}
                onClick={() => select({ ...settings, mode })}>{label}</button>
            ))}
          </div>
          <strong>Amplification</strong>
          <div className="segmented" role="group" aria-label="Amplification">
            {([2, 4, 8, 16] as const).map((gain) => (
              <button key={gain} className={settings.gain === gain ? "chosen" : ""} aria-pressed={settings.gain === gain}
                onClick={() => select({ ...settings, gain })}>{gain}×</button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

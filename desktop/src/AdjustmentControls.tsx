import React from "react";
import { ChevronDown } from "lucide-react";

export function Section({
  title,
  icon,
  children,
}: {
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <details className="section" open>
      <summary>
        {icon}
        <span>{title}</span>
        <ChevronDown size={14} />
      </summary>
      <div className="section-content">{children}</div>
    </details>
  );
}
export function Slider({
  label,
  value,
  change,
  adjusting,
  disabled = false,
}: {
  label: string;
  value: number;
  change: (value: number) => void;
  adjusting: (active: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className={`slider-field ${disabled ? "disabled" : ""}`}>
      <span>
        {label}
        <output>{Math.round(value)}%</output>
      </span>
      <input
        type="range"
        aria-label={label}
        min="0"
        max="100"
        value={value}
        disabled={disabled}
        onPointerDown={(event) => { if (event.button === 0) adjusting(true); }}
        onLostPointerCapture={() => adjusting(false)}
        onBlur={() => adjusting(false)}
        onKeyDown={(event) => {
          if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"].includes(event.key))
            adjusting(true);
          else if (event.key === "Escape") adjusting(false);
        }}
        onKeyUp={() => adjusting(false)}
        onChange={(e) => change(+e.target.value)}
      />
    </label>
  );
}

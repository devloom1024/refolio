import { createContext, useContext, useEffect, useId, useRef } from "react";
import type { DilControlProps, DilControls } from "@refolio/core/dil";
import { cn } from "cn";
import { Button } from "#ui/button";
import { Checkbox } from "#ui/checkbox";
import { Input } from "#ui/input";
import { NativeSelect, NativeSelectOption } from "#ui/native-select";
import { RadioGroup, RadioGroupItem } from "#ui/radio-group";
import { Slider } from "#ui/slider";
import { ToggleGroup, ToggleGroupItem } from "#ui/toggle-group";
import "./dil-controls.css";

function DilButton({ children, variant, color, size, block, label, disabled, onClick }: DilControlProps["button"]) {
  const appearance = variant === "outline" || variant === "ghost" || variant === "link"
    ? variant
    : ["danger", "error", "destructive"].includes(color) ? "destructive"
      : color === "secondary" ? "secondary" : "default";
  const buttonSize = size === "xs" || size === "sm" || size === "lg" ? size : "default";
  return (
    <Button type="button" variant={appearance} size={buttonSize} aria-label={label} disabled={disabled}
      className={block ? "w-full" : undefined} onClick={onClick}>
      {children}
    </Button>
  );
}

function DilSlider({ label, disabled, min, max, step, value, marks, onChange }: DilControlProps["slider"]) {
  const labelId = useId();
  const start = Number.isFinite(min) ? min : 0;
  const hasRange = Number.isFinite(max) && max > start;
  const end = hasRange ? max : start + 1;
  const increment = Number.isFinite(step) && step > 0 ? step : 1;
  return (
    <div className="dil-slider-wrap">
      <span id={labelId} className="sr-only">{label || "数值"}</span>
      <Slider
        className="w-full"
        aria-labelledby={labelId}
        min={start}
        max={end}
        step={increment}
        value={[Math.min(end, Math.max(start, Number.isFinite(value) ? value : start))]}
        disabled={disabled || !hasRange}
        onValueChange={(next) => onChange?.(typeof next === "number" ? next : next[0] ?? start)}
      />
      {marks.length > 0 && (
        <div className="dil-slider-marks">
          {marks.map((mark, index) => <span key={index}>{mark.label ?? String(mark.value)}</span>)}
        </div>
      )}
    </div>
  );
}

function DilCheckbox({ children, label, checked, lineThrough, disabled, onChange }: DilControlProps["checkbox"]) {
  return (
    <label className="inline-flex items-center gap-2">
      <Checkbox aria-label={label} checked={checked} disabled={disabled} onCheckedChange={(next) => onChange?.(next)} />
      {children != null && <span className={cn(lineThrough && "text-muted-foreground line-through")}>{children}</span>}
    </label>
  );
}

const RadioCallbacks = createContext<Map<string, (value: string) => void> | null>(null);

function DilRadioGroup({ children, label, value, onChange, direction, gap, disabled }: DilControlProps["radioGroup"]) {
  const callbacks = useRef(new Map<string, (value: string) => void>());
  return (
    <RadioCallbacks.Provider value={callbacks.current}>
      <RadioGroup
        aria-label={label}
        value={value}
        disabled={disabled}
        className="flex"
        style={{ flexDirection: direction, gap }}
        onValueChange={(next: string) => {
          onChange?.(next);
          callbacks.current.get(next)?.(next);
        }}
      >
        {children}
      </RadioGroup>
    </RadioCallbacks.Provider>
  );
}

function DilRadio({ children, label, value, checked, disabled, onChange }: DilControlProps["radio"]) {
  const callbacks = useContext(RadioCallbacks);
  useEffect(() => {
    if (!onChange || !callbacks) return;
    callbacks.set(value, onChange);
    return () => {
      if (callbacks.get(value) === onChange) callbacks.delete(value);
    };
  }, [callbacks, onChange, value]);

  const item = (
    <label className="inline-flex items-center gap-2">
      <RadioGroupItem aria-label={label} value={value} disabled={disabled} />
      {children}
    </label>
  );
  return callbacks ? item : (
    <RadioGroup value={checked ? value : null} onValueChange={onChange}>
      {item}
    </RadioGroup>
  );
}

function DilSegmented({ label, value, disabled, onChange, options }: DilControlProps["segmented"]) {
  return (
    <ToggleGroup aria-label={label} value={[`option:${value}`]} disabled={disabled}
      variant="outline" size="sm" className="max-w-full flex-wrap">
      {options.map((option) => (
        <ToggleGroupItem
          key={option.value}
          value={`option:${option.value}`}
          disabled={option.disabled}
          onPressedChange={(pressed, event) => {
            if (!pressed) event.cancel();
            onChange?.(option.value);
          }}
        >
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

function DilSelect({ label, value, disabled, onChange, options }: DilControlProps["select"]) {
  return (
    <NativeSelect className="w-full" aria-label={label || "选择选项"} value={value} disabled={disabled}
      onChange={(event) => onChange?.(event.target.value)}>
      {options.map((option) => (
        <NativeSelectOption key={option.value} value={option.value} disabled={option.disabled}>
          {option.label}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  );
}

function DilInput({ label, type, value, disabled, readOnly, placeholder, onChange }: DilControlProps["input"]) {
  return (
    <Input aria-label={label || placeholder || "输入值"} type={type} value={value} disabled={disabled} readOnly={readOnly}
      placeholder={placeholder} onChange={(event) => onChange?.(event.target.value)} />
  );
}

export const shadcnDilControls: DilControls = {
  button: DilButton,
  slider: DilSlider,
  checkbox: DilCheckbox,
  radioGroup: DilRadioGroup,
  radio: DilRadio,
  segmented: DilSegmented,
  select: DilSelect,
  input: DilInput
};

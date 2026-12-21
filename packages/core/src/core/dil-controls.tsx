import { createContext, createElement, useContext, type ComponentType, type ReactNode } from "react";

type AccessibleControl = { label?: string; disabled: boolean };
type ValueControl<T> = AccessibleControl & { value: T; onChange?: (value: T) => void };

export type DilOption = { value: string; label: string; disabled?: boolean };

export type DilControlProps = {
  button: AccessibleControl & {
    children: ReactNode;
    variant: string;
    color: string;
    size: string;
    block: boolean;
    onClick?: () => void;
  };
  slider: ValueControl<number> & {
    min: number;
    max: number;
    step: number;
    marks: readonly { value: number; label?: string }[];
  };
  checkbox: AccessibleControl & {
    children: ReactNode;
    checked: boolean;
    lineThrough: boolean;
    onChange?: (checked: boolean) => void;
  };
  radioGroup: ValueControl<string> & {
    children: ReactNode;
    direction: "row" | "column";
    gap: string;
  };
  radio: ValueControl<string> & { children: ReactNode; checked: boolean };
  segmented: ValueControl<string> & { options: readonly DilOption[] };
  select: ValueControl<string> & { options: readonly DilOption[] };
  input: ValueControl<string> & { type: string; placeholder?: string; readOnly: boolean };
};

export type DilControls = {
  [Name in keyof DilControlProps]: ComponentType<DilControlProps[Name]>;
};

const DilControlsContext = createContext<DilControls | null>(null);

export function DilControlsProvider({ controls, children }: { controls: DilControls; children: ReactNode }) {
  return <DilControlsContext.Provider value={controls}>{children}</DilControlsContext.Provider>;
}

export function DilControl<Name extends keyof DilControlProps>({
  name,
  controlProps,
  fallback
}: {
  name: Name;
  controlProps: DilControlProps[Name];
  fallback: ReactNode;
}) {
  const controls = useContext(DilControlsContext);
  const Control = controls?.[name];
  return Control ? createElement<DilControlProps[Name]>(Control, controlProps) : fallback;
}

// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DilControlsProvider, DilRenderer } from "@refolio/core/dil";
import { shadcnDilControls } from "@refolio/ui/dil-controls";
import { controlsFixture } from "./fixtures/dil-controls";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("DIL 控件适配", () => {
  beforeEach(() => {
    if (!window.PointerEvent) vi.stubGlobal("PointerEvent", window.MouseEvent);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("用 shadcn 渲染并保持 DIL 的值、事件和禁用状态", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const get = <T extends HTMLElement>(selector: string) => {
      const element = container.querySelector<T>(selector);
      expect(element, selector).not.toBeNull();
      return element!;
    };

    try {
      await act(async () => root.render(
        <DilControlsProvider controls={shadcnDilControls}>
          <DilRenderer interactive={controlsFixture} />
        </DilControlsProvider>
      ));

      const disabledButton = [...container.querySelectorAll<HTMLButtonElement>('button[data-slot="button"]')]
        .find((button) => button.textContent === "禁用操作")!;
      expect(disabledButton.disabled).toBe(true);
      expect(get<HTMLInputElement>('[aria-label="只读备注"]').readOnly).toBe(true);
      expect(get<HTMLOptionElement>('option[value="c"]').disabled).toBe(true);
      expect(get('input[type="range"]').getAttribute("aria-labelledby")).toBeTruthy();
      expect(container.textContent).toContain("零十");

      await act(async () => {
        get('button[data-slot="button"]').click();
        disabledButton.click();
        get('[role="checkbox"]').click();
        const input = get<HTMLInputElement>('[aria-label="备注"]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "核对");
        input.dispatchEvent(new Event("input", { bubbles: true }));
        const select = get<HTMLSelectElement>('select[data-slot="native-select"]');
        select.value = "b";
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
      const radios = container.querySelectorAll<HTMLElement>('[role="radio"]');
      await act(async () => { radios[1].click(); });
      const right = [...container.querySelectorAll<HTMLElement>('[data-slot="toggle-group-item"]')]
        .find((button) => button.textContent === "右")!;
      await act(async () => { right.click(); });
      await act(async () => { right.click(); });

      expect(get('[role="checkbox"]').getAttribute("aria-checked")).toBe("true");
      expect(radios[1].getAttribute("aria-checked")).toBe("true");
      expect(right.getAttribute("aria-pressed")).toBe("true");
      expect(get(".dil-text").textContent).toBe("1|true|核对|b|2|b|1|1|right|2");
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it("静态 DIL 根也能使用适配器，默认运行时仍输出原生按钮", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    const widget = { kind: "dil" as const, code: 'DIL.render(__dil.jsx("button", {}, "静态按钮"));' };
    try {
      await act(async () => root.render(<DilRenderer interactive={widget} />));
      expect(container.querySelector("button.dil-button")?.textContent).toBe("静态按钮");

      await act(async () => root.render(
        <DilControlsProvider controls={shadcnDilControls}>
          <DilRenderer interactive={widget} />
        </DilControlsProvider>
      ));
      expect(container.querySelector('button[data-slot="button"]')?.textContent).toBe("静态按钮");
    } finally {
      await act(async () => root.unmount());
    }
  });
});

import type { InteractiveData } from "@core/contracts";

export const controlsFixture: InteractiveData = {
  kind: "dil",
  code: `
    DIL.render(__dil.jsx(() => {
      const [count, setCount] = DIL.useState(0);
      const [checked, setChecked] = DIL.useState(false);
      const [text, setText] = DIL.useState("");
      const [select, setSelect] = DIL.useState("a");
      const [slider, setSlider] = DIL.useState(2);
      const [radio, setRadio] = DIL.useState("a");
      const [radioEvents, setRadioEvents] = DIL.useState(0);
      const [itemEvents, setItemEvents] = DIL.useState(0);
      const [segment, setSegment] = DIL.useState("left");
      const [segmentEvents, setSegmentEvents] = DIL.useState(0);
      return __dil.jsx("card", { theme: "dark" },
        __dil.jsx("text", null, [count, checked, text, select, slider, radio, radioEvents, itemEvents, segment, segmentEvents].join("|")),
        __dil.jsx("button", { onClick: () => setCount(n => n + 1) }, "增加"),
        __dil.jsx("button", { disabled: true, onClick: () => setCount(n => n + 100) }, "禁用操作"),
        __dil.jsx("checkbox", { checked, onChange: setChecked, lineThrough: true }, "已完成"),
        __dil.jsx("input", { label: "备注", value: text, onChange: setText }),
        __dil.jsx("input", { label: "只读备注", value: "固定", readOnly: true }),
        __dil.jsx("select", { label: "档位", value: select, onChange: setSelect, options: [
          { value: "a", label: "低" }, { value: "b", label: "高" }, { value: "c", label: "禁用档", disabled: true }
        ]}),
        __dil.jsx("slider", { label: "电阻", min: 0, max: 10, step: 2, value: slider, onChange: setSlider,
          marks: [{ value: 0, label: "零" }, { value: 10, label: "十" }]
        }),
        __dil.jsx("radio-group", { label: "接法", value: radio, onChange: (value) => { setRadio(value); setRadioEvents(n => n + 1); } },
          __dil.jsx("radio", { value: "a" }, "串联"),
          __dil.jsx("radio", { value: "b", onChange: () => setItemEvents(n => n + 1) }, "并联")
        ),
        __dil.jsx("segmented-control", { label: "方向", value: segment, onChange: (value) => { setSegment(value); setSegmentEvents(n => n + 1); },
          options: [{ value: "left", label: "左" }, { value: "right", label: "右" }]
        })
      );
    }));
  `
};

import { afterEach, expect, it, vi } from "vitest";
import type { PerspectiveCamera, Points, Scene } from "three";
import { HeroProductMap } from "@/components/home/hero-product-map";

const hooks = vi.hoisted(() => ({
  useRef: vi.fn(),
  useState: vi.fn(),
  effect: vi.fn(),
}));
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useRef: hooks.useRef,
  useState: hooks.useState,
  useEffect: hooks.effect,
  useLayoutEffect: hooks.effect,
}));
vi.mock("@/components/ui/toggle-group", () => ({ ToggleGroup: "div", ToggleGroupItem: "button" }));

const renderer = vi.hoisted(() => ({
  setPixelRatio: vi.fn(),
  setSize: vi.fn(),
  render: vi.fn(),
  dispose: vi.fn(),
}));
vi.mock("three", async (original) => ({
  ...await original<typeof import("three")>(),
  WebGLRenderer: class {
    constructor() { return renderer; }
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

function portrait(reducedMotion: boolean, response: Promise<Response>) {
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  const container = Object.assign(new EventTarget(), {
    clientWidth: 400, clientHeight: 400, appendChild: vi.fn(), replaceChildren: vi.fn(),
  });
  const tab = Object.assign(new EventTarget(), {
    hidden: false, documentElement: { scrollHeight: 2000 },
    createElement: () => ({
      getContext: () => ({
        createRadialGradient: () => ({ addColorStop: vi.fn() }),
        fillRect: vi.fn(),
      }),
    }),
  });
  const viewport = Object.assign(new EventTarget(), {
    innerHeight: 1000, scrollY: 0, devicePixelRatio: 1,
    matchMedia: () => ({ matches: reducedMotion }),
    requestAnimationFrame: (cb: FrameRequestCallback) => {
      frames.set(++id, cb);
      return id;
    },
    cancelAnimationFrame: (key: number) => frames.delete(key),
  });
  vi.stubGlobal("window", viewport);
  vi.stubGlobal("document", tab);
  vi.stubGlobal("fetch", vi.fn(() => response));

  // Keep the island's refs and state across mode changes without mounting a browser DOM.
  const slots: { current: unknown }[] = [];
  let index = 0;
  hooks.useRef.mockImplementation((value) => slots[index++] ??= { current: value });
  hooks.useState.mockImplementation((initial) => {
    const slot = hooks.useRef(initial);
    return [slot.current, (value: unknown) => { slot.current = value; }];
  });

  const image = { src: "", srcSet: "", width: 1, height: 1 };
  let unmount: () => void;
  function render() {
    index = 0;
    hooks.effect.mockClear();
    const tree = HeroProductMap({ portrait: image, depth: image });
    tree.props.children[1].props.ref.current = container;
    const [[applyMode], , [load, [wantsThree]]] = hooks.effect.mock.calls;
    applyMode();
    if (wantsThree && !unmount) unmount = load();
    return tree.props.children.at(-1).props;
  }
  const controls = render();
  expect(fetch).not.toHaveBeenCalled();
  controls.onPointerEnter();
  render();

  function select(mode: "original" | "depth" | "three") {
    controls.children.props.onValueChange(mode);
    render();
  }

  function advance(count: number) {
    for (let i = 0; i < count; i++) {
      expect(frames.size).toBe(1);
      const [key, callback] = frames.entries().next().value!;
      frames.delete(key);
      callback(i);
    }
  }
  return { select, advance, tab, viewport, container, frames, unmount: () => unmount() };
}

it.each([false, true])("draws only visible 3D frames with reduced motion %s", async (reduced) => {
  const bytes = new ArrayBuffer(19);
  new DataView(bytes).setUint32(0, 1, true);
  const view = portrait(reduced, Promise.resolve(new Response(bytes)));
  await vi.waitFor(() => expect(view.frames.size).toBe(1));
  view.advance(300);
  expect(renderer.render).not.toHaveBeenCalled();
  view.select("three");
  view.advance(60);
  expect(renderer.render).toHaveBeenCalledTimes(60);
  view.select("original");
  view.viewport.scrollY = 500;
  view.viewport.dispatchEvent(new Event("scroll"));
  view.container.clientWidth = 800;
  view.viewport.dispatchEvent(new Event("resize"));
  view.advance(300);
  expect(renderer.render).toHaveBeenCalledTimes(60);
  view.select("depth");
  view.advance(1);
  view.select("three");
  view.advance(1);
  expect(renderer.render).toHaveBeenCalledTimes(61);
  const [scene, camera] = renderer.render.mock.lastCall as [Scene, PerspectiveCamera];
  expect(camera.aspect).toBe(2);
  expect(scene.children[0].rotation.y).toBeCloseTo(reduced ? 0 : 0.18 + 0.35, 8);
  const points = scene.children[0].children[0] as Points;
  expect(points.geometry.getAttribute("position").count).toBe(1);
  expect(points.visible).toBe(true);
  view.tab.hidden = true;
  view.advance(2);
  expect(renderer.render).toHaveBeenCalledTimes(61);
  view.tab.hidden = false;
  view.advance(1);
  expect(renderer.render).toHaveBeenCalledTimes(62);
  expect(fetch).toHaveBeenCalledTimes(1);
  view.unmount();
  expect(view.frames.size).toBe(0);
  expect(renderer.dispose).toHaveBeenCalledTimes(1);
});

it("draws the first frame immediately if 3D is selected during preload", async () => {
  const view = portrait(false, Promise.resolve(new Response(null, { status: 404 })));
  view.select("three");
  await vi.waitFor(() => expect(view.frames.size).toBe(1));
  expect(renderer.render).toHaveBeenCalledTimes(1);
  view.unmount();
});

it("uses the latest mode when the fallback finishes loading", async () => {
  const view = portrait(false, Promise.resolve(new Response(null, { status: 404 })));
  view.select("three");
  view.select("depth");
  await vi.waitFor(() => expect(view.frames.size).toBe(1));
  view.advance(1);
  expect(renderer.render).not.toHaveBeenCalled();
  view.select("three");
  view.advance(1);
  const [scene] = renderer.render.mock.lastCall as [Scene];
  const points = scene.children[0].children[0] as Points;
  expect(points.geometry.getAttribute("position").count).toBe(1800);
  expect(points.visible).toBe(true);
  view.unmount();
});

it("does not start a loop after unmount during preload", async () => {
  const view = portrait(false, Promise.resolve(new Response(null, { status: 404 })));
  view.unmount();
  await vi.dynamicImportSettled();
  expect(fetch).not.toHaveBeenCalled();
  expect(view.frames.size).toBe(0);
});

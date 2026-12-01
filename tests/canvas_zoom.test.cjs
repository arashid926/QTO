const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");

function createCanvas() {
  const listeners = {};
  const elements = new Map();
  const context = {
    setTransform() {},
    fillRect() {},
    drawImage() {},
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    fill() {},
    stroke() {},
    arc() {},
    fillText() {},
    strokeRect() {},
    setLineDash() {},
    save() {},
    restore() {},
    measureText: (text) => ({ width: text.length * 6 }),
  };
  const element = (id) => {
    if (!elements.has(id)) {
      const el = {
        id,
        style: {},
        classList: { toggle() {} },
        listeners: {},
        addEventListener(type, handler) { this.listeners[type] = handler; },
        focus() {},
        getContext: () => context,
        parentElement: { clientWidth: 800, clientHeight: 600 },
        offsetHeight: id === "tools" ? 40 : 20,
      };
      elements.set(id, el);
    }
    return elements.get(id);
  };
  const canvas = element("c");
  Object.defineProperty(canvas, "clientHeight", { get: () => canvas.height });
  const windowListeners = {};
  class MockImage {
    width = 1000;
    height = 800;
    set src(value) {
      this._src = value;
      this.onload();
    }
  }
  const window = {
    parent: { postMessage() {}, addEventListener() {}, scrollY: 0, innerHeight: 600 },
    frameElement: { getBoundingClientRect: () => ({ top: 0 }) },
    addEventListener(type, handler) { windowListeners[type] = handler; },
  };
  const document = {
    getElementById: element,
    createElement: (tag) => tag === "canvas" ? element(`offscreen-${elements.size}`) : element(tag),
  };
  const html = fs.readFileSync(
    path.join(__dirname, "../qto/canvas/frontend/index.html"),
    "utf8",
  );
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const contextGlobal = vm.createContext({ window, document, Image: MockImage, Math, Date, Set });
  vm.runInContext(script, contextGlobal);
  windowListeners.message({
    data: {
      type: "streamlit:render",
      args: {
        image_key: "test-drawing",
        image: "data:image/png;base64,",
        mode: "line",
        shapes: [],
        guides: [],
        snap: [],
        m_per_px: 0.5,
      },
    },
  });
  return {
    canvas,
    element,
    run: (source) => vm.runInContext(source, contextGlobal),
    wheel: (deltaY, offsetX, offsetY, deltaMode = 0) => {
      let prevented = false;
      canvas.listeners.wheel({
        deltaY, deltaMode, offsetX, offsetY,
        preventDefault() { prevented = true; },
      });
      return prevented;
    },
  };
}

test("wheel direction, cursor anchoring, and measurement coordinates", () => {
  const app = createCanvas();
  const cursors = [[180, 120], [620, 420]];
  for (const [x, y] of cursors) {
    const point = app.run(`toImage(${x}, ${y})`);
    const scale = app.run("view.s");
    assert.equal(app.wheel(-100, x, y), true);
    assert.ok(app.run("view.s") > scale);
    assert.deepEqual(Array.from(app.run(`toImage(${x}, ${y})`)), Array.from(point));
    assert.equal(app.wheel(100, x, y), true);
    assert.ok(Math.abs(app.run("view.s") - scale) < 1e-12);
    assert.ok(Math.abs(app.run(`toScreen([${point[0]}, ${point[1]}])[0]`) - x) < 1e-9);
    assert.ok(Math.abs(app.run(`toScreen([${point[0]}, ${point[1]}])[1]`) - y) < 1e-9);
  }
  app.run("pts = [toImage(180, 120), toImage(220, 120)]");
  const before = app.run("dist(pts[0], pts[1]) * args.m_per_px");
  app.wheel(-100, 200, 120);
  const after = app.run("dist(pts[0], pts[1]) * args.m_per_px");
  assert.ok(Math.abs(after - before) < 1e-9);
});

test("wheel sensitivity supports fine, conventional, and large deltas", () => {
  const app = createCanvas();
  const initial = app.run("view.s");
  app.wheel(-1, 200, 200);
  const fine = app.run("view.s");
  assert.ok(fine > initial && fine / initial < 1.01);
  app.wheel(-100, 200, 200);
  const conventional = app.run("view.s");
  assert.ok(conventional / fine > 1.1 && conventional / fine < 1.25);
  app.wheel(-1e6, 200, 200);
  assert.ok(app.run("view.s") / conventional <= 1.25 + 1e-12);
  const lineMode = app.run("wheelZoomFactor({ deltaY: -1, deltaMode: 1 })");
  const pixelMode = app.run("wheelZoomFactor({ deltaY: -16, deltaMode: 0 })");
  assert.ok(Math.abs(lineMode - pixelMode) < 1e-12);
  assert.equal(app.run("wheelZoomFactor({ deltaY: -1, deltaMode: 2 })"), 1.25);
});

test("wheel zoom respects minimum and maximum scales", () => {
  const app = createCanvas();
  for (let i = 0; i < 100; i++) app.wheel(100, 400, 300);
  assert.equal(app.run("view.s"), 0.02);
  app.wheel(100, 400, 300);
  assert.equal(app.run("view.s"), 0.02);
  for (let i = 0; i < 100; i++) app.wheel(-100, 400, 300);
  assert.equal(app.run("view.s"), 40);
  app.wheel(-100, 400, 300);
  assert.equal(app.run("view.s"), 40);
});

test("repeated opposite wheel events do not accumulate viewport drift", () => {
  const app = createCanvas();
  const initial = app.run("({ ...view })");
  for (let i = 0; i < 100; i++) {
    app.wheel(-100, 273, 191);
    app.wheel(100, 273, 191);
  }
  const final = app.run("view");
  assert.ok(Math.abs(final.s - initial.s) < 1e-12);
  assert.ok(Math.abs(final.x - initial.x) < 1e-9);
  assert.ok(Math.abs(final.y - initial.y) < 1e-9);
});

test("wheel events outside the drawing canvas are not intercepted", () => {
  const app = createCanvas();
  const scale = app.run("view.s");
  const button = app.element("zin");
  assert.equal(button.listeners.wheel, undefined);
  assert.equal(app.wheel(0, 400, 300), true);
  assert.equal(app.run("view.s"), scale);
});

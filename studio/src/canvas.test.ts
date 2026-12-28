import { expect, test, vi } from "vitest";

vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
const { fitting, zoomStep } = await import("./Canvas"), { largeFor } = await import("./ui");

test("the flow is as big as fits in both directions, within what can be read", () => {
  expect(fitting({ width: 1200, height: 900 }, 1000, 500)).toBe(1.2);
  expect(fitting({ width: 1200, height: 550 }, 1000, 500)).toBe(1.1);
  expect(fitting({ width: 300, height: 900 }, 1000, 500)).toBe(0.7);
  expect(fitting({ width: 9000, height: 9000 }, 1000, 500)).toBe(1.5);
  // Fit was pressed: then all of it counts more than reading it.
  expect(fitting({ width: 500, height: 900 }, 1000, 500, 0.4)).toBe(0.5);
  // Where it is only a picture there is no height to fit in.
  expect(fitting({ width: 1200, height: Infinity }, 1000, 500)).toBe(1.2);
});

test("the buttons go to the next round number, and stop at the ends", () => {
  expect([zoomStep(1.03, 1), zoomStep(1.1, 1), zoomStep(1.03, -1), zoomStep(1, -1)]).toEqual([1.1, 1.2, 1, 0.9]);
  expect([zoomStep(3, 1), zoomStep(0.4, -1)]).toEqual([3, 0.4]);
  // Whatever the size, a press always changes it.
  for (let scale = 0.4; scale <= 3; scale += 0.01) { if (scale < 2.99) expect(zoomStep(scale, 1)).toBeGreaterThan(scale); if (scale > 0.41) expect(zoomStep(scale, -1)).toBeLessThan(scale); }
});

test("the page is only drawn larger in a window that is big in both directions", () => {
  expect([largeFor(2560, 1415), largeFor(1920, 1055), largeFor(1728, 1085), largeFor(2560, 700), largeFor(390, 844)]).toEqual([1.2, 1.1, 1, 1, 1]);
});

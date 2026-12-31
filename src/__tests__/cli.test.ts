import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Plan } from "../planning.js";
import { Device, XYMotion } from "../planning.js";

const { executePlan, connectEBB } = vi.hoisted(() => {
  const executePlan = vi.fn();
  return {
    executePlan,
    connectEBB: vi.fn(async () => ({ executePlan, close: vi.fn() })),
  };
});

// Never touch real hardware from the tests
vi.mock("../server", () => ({ connectEBB, startServer: vi.fn() }));

import { cli } from "../cli.js";

const { stepsPerMm } = Device("v3");

describe("plot command", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "saxi-cli-"));
    vi.clearAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  /** Plot an SVG at its real size, and return the bounds (in mm) of the single shape that gets drawn. */
  async function plotSingleShape(svg: string) {
    const file = join(dir, "drawing.svg");
    writeFileSync(file, svg);

    cli(["plot", file, "--paper-size", "USLetter", "--no-fit-page"]);
    await vi.waitFor(() => expect(executePlan).toHaveBeenCalledOnce());

    const plan = executePlan.mock.calls[0][0] as Plan;
    // travel, pen down, draw, pen up, return home
    expect(plan.motions).toHaveLength(5);
    const shape = plan.motions[2] as XYMotion;
    expect(shape).toBeInstanceOf(XYMotion);

    const blocks = Array.from({ length: shape.length }, (_, i) => i);
    const xs = blocks.flatMap((i) => [shape.p1x(i), shape.p2x(i)]).map((x) => x / stepsPerMm);
    const ys = blocks.flatMap((i) => [shape.p1y(i), shape.p2y(i)]).map((y) => y / stepsPerMm);
    return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
  }

  // A US Letter page, sized in each of the absolute units that SVG allows
  test.each([
    ["816", "1056"],
    ["816px", "1056px"],
    ["8.5in", "11in"],
    ["21.59cm", "27.94cm"],
    ["215.9mm", "279.4mm"],
    ["863.6Q", "1117.6Q"],
    ["612pt", "792pt"],
    ["51pc", "66pc"],
  ])("plots a %s x %s SVG at its real size", async (width, height) => {
    // 96 SVG units = 1in, so this is a 1in radius circle centered at (3in, 4in)
    const bounds = await plotSingleShape(`<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 816 1056">
  <circle cx="288" cy="384" r="96" fill="none" stroke="black"/>
</svg>`);

    expect(bounds.minX).toBeCloseTo(2 * 25.4, 0);
    expect(bounds.maxX).toBeCloseTo(4 * 25.4, 0);
    expect(bounds.minY).toBeCloseTo(3 * 25.4, 0);
    expect(bounds.maxY).toBeCloseTo(5 * 25.4, 0);
  });

  test("respects units on a nested <svg>", async () => {
    const bounds = await plotSingleShape(
      `<svg xmlns="http://www.w3.org/2000/svg" width="8.5in" height="11in">
  <svg x="50mm" y="6cm" width="1in" height="2in" viewBox="0 0 10 20">
    <rect x="0" y="0" width="10" height="20" fill="none" stroke="black"/>
  </svg>
</svg>`,
    );

    expect(bounds.minX).toBeCloseTo(50, 0);
    expect(bounds.maxX).toBeCloseTo(75.4, 0);
    expect(bounds.minY).toBeCloseTo(60, 0);
    expect(bounds.maxY).toBeCloseTo(110.8, 0);
  });
});

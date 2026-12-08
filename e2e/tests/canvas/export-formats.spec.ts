import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { button, drag, newCanvas, trackErrors } from "../../lib/canvas";

/** Exports through the Export-as menu (or the Export button, for PNG) and returns the file. */
async function exportAs(page: Page, format: "png" | "svg" | "pdf") {
  const download = page.waitForEvent("download", { timeout: 5000 });
  if (format === "png") {
    await button(page, "Export").click();
  } else {
    await button(page, "Export as").click();
    await page.getByRole("menu", { name: "Export as" }).getByRole("menuitem", { name: new RegExp(`^${format}`, "i") }).click();
  }
  const file = await download;
  return { name: file.suggestedFilename(), bytes: readFileSync((await file.path())!) };
}

/** Draws an image file in the page and reads pixels back from it. */
function rendered(page: Page, bytes: Buffer, type: string, points: [number, number][]) {
  return page.evaluate(
    async ([b64, type, points]) => {
      const img = new Image();
      img.src = `data:${type};base64,${b64}`;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      return {
        width: c.width,
        height: c.height,
        pixels: (points as [number, number][]).map(([x, y]) => Array.from(ctx.getImageData(x, y, 1, 1).data)),
      };
    },
    [bytes.toString("base64"), type, points] as const
  );
}

test("export: a frame as SVG (vectors, real text, fonts inside) and PDF", async ({ page }) => {
  const errors = trackErrors(page);
  const { room } = await newCanvas(page);

  // A frame named "User flow" around a rectangle and a sticky note.
  await page.keyboard.press("f");
  await drag(page, [200, 150], [800, 550]);
  await page.keyboard.press("v");
  await page.mouse.dblclick(220, 138);
  await page.keyboard.press("Control+A");
  await page.keyboard.type("User flow");
  await page.keyboard.press("Escape");
  await page.keyboard.press("r");
  await drag(page, [250, 200], [400, 300]);
  await page.keyboard.press("n");
  await page.mouse.click(600, 400);
  await page.keyboard.type("Ship it");
  await page.keyboard.press("Escape");
  await page.mouse.click(1000, 650);
  await page.mouse.click(220, 138); // select the frame by its name

  await test.step("SVG: the frame's area in vectors, its text as text, its fonts inlined", async () => {
    const svg = await exportAs(page, "svg");
    expect(svg.name).toBe(`draw-app-room-${room.id}-user-flow.svg`);
    const text = svg.bytes.toString("utf8");
    expect(text).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="600" height="400" viewBox="0 0 600 400">/);
    expect(text).toContain(">Ship it</text>");
    // Clipped text is clipped by a group: a clip on the (transformed) text
    // itself would be shifted and cut it short.
    expect(text).toMatch(/<g clip-path="url\(#c\d+\)"><text [^>]*>Ship it<\/text><\/g>/);
    expect(text, "the frame's own name is left out").not.toContain(">User flow</text>");
    expect(text).toMatch(/@font-face\{[^}]*src:url\(data:font\/woff2;base64,/);
    expect(text, "the sticky note's shadow").toContain("<feDropShadow");
    // It draws: the note is yellow where it should be, the background dark.
    const r = await rendered(page, svg.bytes, "image/svg+xml", [
      [320, 300], // inside the note (world 420, 450)
      [10, 390], // empty corner
      [50, 50], // the rectangle's top edge (world 250, 200)
      ...Array.from({ length: 50 }, (_, i) => [400 + i * 2, 252] as [number, number]), // the right half of "Ship it"
    ]);
    expect([r.width, r.height]).toEqual([600, 400]);
    const [note, empty, edge] = r.pixels;
    expect(note![0]).toBeGreaterThan(200);
    expect(note![2], "yellow").toBeLessThan(120);
    expect(empty!.slice(0, 3)).toEqual([0x17, 0x16, 0x1b]);
    expect(edge![0], "white stroke").toBeGreaterThan(200);
    expect(r.pixels.slice(3).some(([red]) => red! < 90), "the whole label shows").toBe(true);
  });

  await test.step("PDF: one page the frame's size, holding the 2x image losslessly", async () => {
    const pdf = await exportAs(page, "pdf");
    expect(pdf.name).toBe(`draw-app-room-${room.id}-user-flow.pdf`);
    const raw = pdf.bytes.toString("latin1");
    expect(raw.startsWith("%PDF-1.4")).toBe(true);
    expect(raw.trimEnd().endsWith("%%EOF")).toBe(true);
    expect(raw).toContain("/MediaBox [0 0 450 300]"); // 600 x 400 px at 96 dpi, in points
    // The index points at each object exactly.
    const xref = Number(/startxref\n(\d+)/.exec(raw)![1]);
    const offsets = raw.slice(xref).split("\n").slice(3, 8).map((l) => Number(l.slice(0, 10)));
    offsets.forEach((o, i) => expect(raw.slice(o, o + 7)).toBe(`${i + 1} 0 obj`));
    // The image: 1200 x 800 RGB, deflated.
    const head = /\/Width (\d+) \/Height (\d+)[^>]*\/Length (\d+) >>\nstream\n/.exec(raw)!;
    const [w, h, len] = [Number(head[1]), Number(head[2]), Number(head[3])];
    expect([w, h]).toEqual([1200, 800]);
    const start = head.index + head[0].length;
    const pixels = inflateSync(pdf.bytes.subarray(start, start + len));
    expect(pixels.length).toBe(w * h * 3);
    const at = (x: number, y: number) => Array.from(pixels.subarray((y * w + x) * 3, (y * w + x) * 3 + 3));
    expect(at(640, 600)[2], "the note, yellow").toBeLessThan(120);
    expect(at(20, 780)).toEqual([0x17, 0x16, 0x1b]);
  });

  await test.step("zoomed far out, exports still draw everything in full", async () => {
    await page.mouse.click(1000, 650);
    for (let i = 0; i < 4; i++) await page.keyboard.press("-");
    await page.waitForTimeout(400);
    await page.keyboard.press("Control+a");
    const png = await exportAs(page, "png");
    expect(png.name).toBe(`draw-app-room-${room.id}.png`);
    // The export starts at world (167, 93): the frame (200, 150) less its
    // half-stroke, the 32px margin and, above, the 24px name strip. At 2x.
    // Across the middle of the note (world 540..660, 395..405): its text's ink.
    const px = (x: number, y: number): [number, number] => [(x - 167) * 2, (y - 93) * 2];
    const row = [395, 400, 405].flatMap((y) => Array.from({ length: 60 }, (_, i) => px(540 + i * 2, y)));
    const r = await rendered(page, png.bytes, "image/png", row);
    expect(r.pixels.some(([red]) => red! < 90), "the label is drawn").toBe(true);
  });

  expect(errors).toEqual([]);
});

import { expect, test } from "@playwright/test";

test("evicted photos keep edits and offer Update while recent previews remain usable", async ({ page }) => {
  await page.addInitScript(() => {
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
    const preview = { version: 1, width: 100, height: 80, png, metadata: {}, sourceVersion: "v1" };
    Object.assign(window, { isTauri: true, __TAURI_INTERNALS__: {
      invoke: async (command: string, args: any) => {
        switch (command) {
          case "processing_models": return { models: {
            denoise: [{ id: "hf:rawdenoise-okeinla-v1.1", name: "Okeinla 1.1", available: true }],
            sharpen: [], provider: "cpu",
          } };
          case "raw_source_version": return "v1";
          case "render_raw_preview": return preview;
          case "process_raw":
            if (args.operation === "recompose") throw new Error("Processed result is stale or was evicted");
            return { ...preview, before: png, png: png + "P", resultId: args.path };
          case "render_processed": throw new Error("Processed result is stale or was evicted");
          case "desktop_control":
            switch (args.request.operation) {
              case "library_list": return { paths: ["/a.ARW", "/b.ARW", "/c.ARW"] };
              case "preset_list": return { names: [] };
              case "recipe_load": return { outcome: "missing", recipe: null };
              case "recipe_save": return { saved: true };
              default: return { rating: 0, labels: [] };
            }
          default: return null;
        }
      },
    } });
  });
  await page.goto("/");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const blend = page.getByRole("slider", { name: "Blend with denoised" });
  const image = page.locator(".main-photo");
  await button("Select a.ARW").dblclick();
  await blend.fill("41");
  for (const name of ["a", "b", "c"]) {
    if (name !== "a") await button(`Edit ${name}.ARW`).click();
    await button("Update").click();
    await expect(image).toHaveAttribute("src", /P$/);
  }
  await button("Edit a.ARW").click();
  await expect(blend).toHaveValue("41");
  await expect(button("Update")).toBeVisible();
  await expect(image).not.toHaveAttribute("src", /P$/);
  await button("Edit b.ARW").click();
  await expect(image).toHaveAttribute("src", /P$/);
  await blend.fill("52");
  await expect(button("Update")).toBeVisible();
  await expect(image).not.toHaveAttribute("src", /P$/);
  await expect(blend).toHaveValue("52");
});

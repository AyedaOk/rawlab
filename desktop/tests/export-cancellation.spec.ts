import { expect, test } from "@playwright/test";

for (const stage of ["batch download", "batch create", "Darktable download", "Darktable run"]) {
  test(`cancel during ${stage} stops the requested work`, async ({ page }) => {
    await page.addInitScript((stage) => {
      const paths = ["/photos/a.ARW", "/photos/b.ARW"];
      const calls: string[] = [];
      const queue = { snapshot: "new", completed: 0, remaining: 2, jobs: paths.map(source =>
        ({source, output: source + ".dng", state: 0, message: "", completed: false})) };
      let release: () => void;
      const blocked = new Promise<void>(resolve => { release = resolve; });
      Object.assign(window, { isTauri: true, calls, __TAURI_INTERNALS__: { invoke: async (command: string, args: any) => {
        if (command === "external_session") return stage.startsWith("Darktable")
          ? { mode: "batch", sources: paths, request: "/photos/request.json" } : null;
        if (command === "processing_models") return {models: {denoise: stage.endsWith("download") ? [] :
          [{id:"hf:rawdenoise-okeinla-v1.1", name:"Okeinla 1.1", available:true}], sharpen:[], provider:"cpu"}};
        if (command === "render_raw_preview") return {version:1,width:100,height:80,png:"",metadata:{}};
        if (command === "plugin:dialog|open") return "/out";
        if (command === "cancel_processing" || command === "cancel_batch_processing") {
          calls.push(args?.scope ?? command);
          release();
          return;
        }
        if (command === "run_external_batch") {
          calls.push(command);
          await blocked;
          return {complete:false};
        }
        if (command === "finish_external") calls.push(`exit:${args.code}`);
        if (command === "desktop_control") {
          const op = args.request.operation;
          if (op === "library_list") return {paths};
          if (op === "preset_list") return {names:[]};
          if (op === "recipe_load") return {outcome:"missing",recipe:null};
          if (op === "library_metadata") return {rating:0,labels:[]};
          if (op === "batch_status") return {snapshot:null,jobs:[],completed:0,remaining:0};
          if (op === "model_download") {
            calls.push(`download:${args.request.scope}`);
            await blocked;
            throw Error("Download cancelled");
          }
          if (op.startsWith("batch_")) {
            calls.push(op);
            if (op === "batch_create") await blocked;
            return queue;
          }
        }
        return {saved:true};
      }}});
    }, stage);
    await page.goto("/");
    const calls = () => page.evaluate(() => (window as any).calls);
    if (stage.startsWith("Darktable")) {
      await page.getByRole("button", {name:/Export.*Darktable/}).click();
      const download = stage.endsWith("download");
      await expect.poll(calls).toEqual([download ? "download:editor" : "run_external_batch"]);
      await page.locator(".raw-progress").getByRole("button", {name:"Cancel"}).click();
      await expect.poll(calls).toEqual(download ? ["download:editor","editor"] : ["run_external_batch","external","exit:3"]);
    } else {
      await page.getByRole("button", {name:"Select a.ARW", exact:true}).click();
      await page.getByRole("button", {name:"Select b.ARW", exact:true}).click({modifiers:["Control"]});
      await page.getByRole("button", {name:"Edit", exact:true}).click();
      await page.getByRole("button", {name:"Export selected (2)"}).click();
      const op = stage.endsWith("download") ? "download:batch" : "batch_create";
      await expect.poll(calls).toEqual([op]);
      const dialog = page.getByRole("dialog", {name:"Batch export"});
      await dialog.getByRole("button", {name:"Cancel"}).click();
      await expect(dialog.getByRole("button", {name:"Cancel"})).toHaveCount(0);
      expect(await calls()).toEqual([op,"cancel_batch_processing",...(op === "batch_create" ? ["batch_cancel"] : [])]);
    }
  });
}

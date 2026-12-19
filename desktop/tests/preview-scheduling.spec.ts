import {expect, test} from '@playwright/test';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';

test('the latest active photograph owns the visible preview', async ({page}) => {
  await page.addInitScript((png) => {
    const active = new Map<string,(value:unknown)=>void>();
    const calls:any[]=[];
    Object.assign(window,{isTauri:true,__previewCalls:calls,
      __resolveActive:(path:string) => active.get(path)?.({version:1,width:100,height:80,sourceWidth:6000,sourceHeight:4000,png:`${png}${path.endsWith('b.ARW')?'B':'A'}`,quality:'high',metadata:{model:path,rawWidth:6000,rawHeight:4000}}),
      __TAURI_INTERNALS__:{invoke:async(command:string,args:any)=>{
        if(command==='external_session'||command==='supersede_previews') return null;
       if(command==='processing_models') return {models:{denoise:[{id:'hf:rawdenoise-okeinla-v1.1',name:'Okeinla 1.1',available:true}],sharpen:[],provider:'cpu'}};
        if(command==='render_raw_preview') {
          calls.push(structuredClone(args));
          if(args.background) return {version:1,width:100,height:80,sourceWidth:6000,sourceHeight:4000,png,quality:'fast',metadata:{model:args.path,rawWidth:6000,rawHeight:4000}};
          return new Promise((resolve)=>active.set(args.path,resolve));
        }
        if(command==='desktop_control') {
          const request=args.request;
          if(request.operation==='library_list') return {paths:['/photos/a.ARW','/photos/b.ARW']};
          if(request.operation==='preset_list') return {names:[]};
          if(request.operation==='recipe_load') return {outcome:'missing',recipe:null};
          if(request.operation==='recipe_save') return {saved:true};
          if(request.operation==='library_metadata'||request.operation==='library_metadata_save') return {rating:0,labels:[]};
        }
        throw new Error(`Unexpected native command: ${command}`);
      }}});
  },png);
  await page.goto('/');
  await expect(page.getByRole('button',{name:'Select a.ARW',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Select a.ARW',exact:true}).dblclick();
  await expect.poll(() => page.evaluate(() => (window as any).__previewCalls.filter((call:any)=>!call.background&&call.path.endsWith('a.ARW')).length)).toBe(1);
  await page.getByRole('button',{name:'Edit b.ARW',exact:true}).click();
  await expect.poll(() => page.evaluate(() => (window as any).__previewCalls.filter((call:any)=>!call.background&&call.path.endsWith('b.ARW')).length)).toBe(1);
  await page.evaluate(() => (window as any).__resolveActive('/photos/b.ARW'));
  await page.evaluate(() => (window as any).__resolveActive('/photos/a.ARW'));
  await expect(page.locator('.main-photo')).toHaveAttribute('src',/B$/);
  expect(await page.evaluate(() => (window as any).__previewCalls.some((call:any)=>call.background===true))).toBe(true);
});

test('quality changes issue one source request and reuse processed derivatives', async ({page}) => {
  await page.addInitScript((png) => {
    const calls:any[]=[];
    let resolveFirst!:(value:unknown)=>void;
    let holdProcessed=false;
    let sourceVersion='v1';
    Object.assign(window,{isTauri:true,__previewCalls:calls,
      __holdProcessed:()=>{holdProcessed=true;},
      __setSourceVersion:(value:string)=>{sourceVersion=value;},
      __resolveProcessed:()=>resolveFirst({version:1,width:100,height:80,sourceWidth:6000,sourceHeight:4000,sourceVersion:'v1',png:`${png}H`,quality:'high',metadata:{rawWidth:6000,rawHeight:4000}}),
      __TAURI_INTERNALS__:{invoke:async(command:string,args:any)=>{
      if(command==='external_session'||command==='supersede_previews') return null;
      calls.push({command,args:structuredClone(args)});
      if(command==='processing_models') return {models:{denoise:[{id:'hf:rawdenoise-okeinla-v1.1',name:'Okeinla 1.1',available:true}],sharpen:[],provider:'cpu'}};
      if(command==='raw_source_version') return sourceVersion;
      if(command==='render_raw_preview') return {version:1,width:100,height:80,sourceWidth:6000,sourceHeight:4000,sourceVersion,png,quality:args.highQuality?'high':'fast',metadata:{rawWidth:6000,rawHeight:4000}};
      if(command==='process_raw') return {version:1,width:100,height:80,sourceWidth:6000,sourceHeight:4000,sourceVersion:'v1',resultId:'result-1',png,before:png,quality:'high',metadata:{rawWidth:6000,rawHeight:4000}};
      if(command==='render_processed') {
        if(holdProcessed) {holdProcessed=false;return new Promise((resolve)=>{resolveFirst=resolve;});}
        return {version:1,width:100,height:80,sourceWidth:6000,sourceHeight:4000,sourceVersion:'v1',png:`${png}${args.highQuality?'H':'F'}`,quality:args.highQuality?'high':'fast',metadata:{rawWidth:6000,rawHeight:4000}};
      }
      if(command==='desktop_control') {
        const request=args.request;
        if(request.operation==='library_list') return {paths:['/photos/a.ARW']};
        if(request.operation==='preset_list') return {names:[]};
        if(request.operation==='recipe_load') return {outcome:'missing',recipe:null};
        if(request.operation==='recipe_save') return {saved:true};
        if(request.operation==='library_metadata'||request.operation==='library_metadata_save') return {rating:0,labels:[]};
      }
      throw new Error(`Unexpected native command: ${command}`);
    }}});
  },png);
  await page.goto('/');
  await page.getByRole('button',{name:'Select a.ARW',exact:true}).dblclick();
  await page.getByRole('button',{name:'Update',exact:true}).click();
  await expect(page.getByText('Processing complete.',{exact:false})).toBeVisible();
  await page.evaluate(() => ((window as any).__previewCalls.length=0));
  await page.getByRole('slider',{name:'Blend with denoised'}).fill('55');
  await expect.poll(() => page.evaluate(() => (window as any).__previewCalls.filter((call:any)=>call.command==='process_raw'&&call.args.operation==='recompose').length)).toBe(1);
  expect(await page.evaluate(() => {
    const call=(window as any).__previewCalls.find((item:any)=>item.command==='process_raw'&&item.args.operation==='recompose');
    return call.args.previewSize >= 128 && call.args.previewSize <= 4096
      && call.args.resultId === 'result-1';
  })).toBe(true);
  await expect(page.locator('.update-pill')).toHaveCount(0);
  await page.evaluate(() => { (window as any).__previewCalls.length=0; (window as any).__holdProcessed(); });
  const quality=page.getByRole('switch',{name:'High Quality'});
  await quality.click();
  await expect.poll(() => page.evaluate(() => (window as any).__previewCalls.filter((call:any)=>call.command==='render_processed').length)).toBe(1);
  await expect(page.getByRole('button',{name:'Update',exact:true})).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__previewCalls.filter((call:any)=>call.command==='render_raw_preview'&&!call.args.background).length)).toBe(1);
  await quality.click();
  await quality.click();
  await page.evaluate(() => (window as any).__resolveProcessed());
  await expect(page.locator('.main-photo')).toHaveAttribute('src',/H$/);
  expect(await page.evaluate(() => (window as any).__previewCalls.filter((call:any)=>call.command==='render_processed').length)).toBe(1);
  await quality.click();
  await expect(page.locator('.main-photo')).not.toHaveAttribute('src',/H$/);
  await quality.click();
  await expect(page.locator('.main-photo')).toHaveAttribute('src',/H$/);
  expect(await page.evaluate(() => (window as any).__previewCalls.filter((call:any)=>call.command==='render_processed').length)).toBe(1);
  await page.getByRole('button',{name:'Linear RGB',exact:true}).click();
  await page.getByRole('button',{name:'Normal',exact:true}).click();
  await expect(page.getByRole('button',{name:'Update',exact:true})).toHaveCount(0);
  await page.evaluate(() => ((window as any).__previewCalls.length=0));
  await page.getByRole('slider',{name:'Strength'}).fill('65');
  await expect.poll(() => page.evaluate(() => (window as any).__previewCalls.filter((call:any)=>call.command==='process_raw'&&call.args.operation==='recompose').length)).toBe(1);
  await expect(page.getByRole('button',{name:'Update',exact:true})).toHaveCount(0);
  await page.evaluate(() => ((window as any).__previewCalls.length=0));
  await page.getByRole('slider',{name:'Strength'}).fill('70');
  await expect.poll(() => page.evaluate(() => (window as any).__previewCalls.filter((call:any)=>call.command==='process_raw'&&call.args.operation==='recompose').length)).toBe(1);
  await expect(page.locator('.update-pill')).toHaveCount(0);
  await page.evaluate(() => ((window as any).__previewCalls.length=0));
  await page.getByRole('button',{name:'Add mask',exact:true}).click();
  await page.getByRole('switch',{name:'Invert mask',exact:true}).click();
  await expect(page.locator('.update-pill')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => (window as any).__previewCalls.filter((call:any)=>call.command==='render_processed').at(-1)?.args.recipe.layers[1].inverted)).toBe(true);
  await page.getByRole('button',{name:'Done',exact:true}).click();
  await page.getByRole('button',{name:'Disable Mask 1',exact:true}).click();
  await expect(page.locator('.update-pill')).toHaveCount(0);
  await page.getByRole('button',{name:'Enable Mask 1',exact:true}).click();
  await expect(page.locator('.update-pill')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__previewCalls.some((call:any)=>call.command==='process_raw'&&call.args.operation!=='recompose'))).toBe(false);
  await page.evaluate(() => ((window as any).__previewCalls.length=0));
  await page.evaluate(() => (window as any).__setSourceVersion('v2'));
  await page.getByRole('button',{name:'Back to library'}).click();
  await page.getByRole('button',{name:'Select a.ARW',exact:true}).dblclick();
  await expect.poll(() => page.evaluate(() => (window as any).__previewCalls.filter((call:any)=>call.command==='render_raw_preview'&&!call.args.background).length)).toBe(1);
  await expect(page.getByRole('button',{name:'Update',exact:true})).toBeVisible();
});

test('Normal sharpening starts automatically and keeps the detail tile during strength changes', async ({page}) => {
  await page.addInitScript((png) => {
    const calls:any[]=[];
    let delayed = false;
    const pending = new Map<number,()=>void>();
    let finishBefore: (()=>void) | undefined;
    let delayBefore = false;
    let finishOverview: (()=>void) | undefined;
    let delayOverview = false;
    let failOverview = false;
    let results = 0;
    const image = {version:1,width:100,height:80,sourceWidth:6000,sourceHeight:4000,sourceVersion:'v1',png,before:png,resultId:'r1',metadata:{rawWidth:6000,rawHeight:4000}};
    Object.assign(window,{isTauri:true,__sharpCalls:calls,__delayDetail:()=>{delayed=true;},
      __finishDetail:(strength:number)=>{delayed=false;pending.get(strength)?.();},
      __delayBefore:()=>{delayBefore=true;},__finishBefore:()=>{delayBefore=false;finishBefore?.();},
      __delayOverview:()=>{delayOverview=true;},__finishOverview:()=>{delayOverview=false;finishOverview?.();},
      __failOverview:()=>{failOverview=true;},
      __TAURI_INTERNALS__:{invoke:async(command:string,args:any)=>{
        calls.push({command,args:structuredClone(args)});
        if(command==='external_session'||command==='supersede_previews') return null;
        if(command==='raw_source_version') return 'v1';
        if(command==='processing_models') return {models:{denoise:[{id:'hf:rawdenoise-okeinla-v1.1',name:'Okeinla 1.1',available:true}],sharpen:[],provider:'cpu'}};
        if(command==='process_raw'&&args.operation!=='recompose') return {...image,resultId:`r${++results}`,quality:args.highQuality?'high':'fast'};
        if(command==='process_raw'&&args.operation==='recompose') {
          if(failOverview) {failOverview=false;throw new Error('Preview cache expired');}
          if(delayOverview) await new Promise<void>(resolve=>{finishOverview=resolve;});
          return {...image,png:`${png}#draft-${args.recipe.layers[0].blend}`,quality:args.highQuality?'high':'fast'};
        }
        if(command==='render_raw_preview'||command==='render_processed'||command==='process_raw') return {...image,quality:args.highQuality?'high':'fast'};
        if(command==='render_raw_detail') {
          const strength = args.recipe.layers[0].strength;
          if(delayed && args.target==='processed') await new Promise<void>(resolve=>{pending.set(strength,resolve);});
          if(delayBefore && args.target==='original') await new Promise<void>(resolve=>{finishBefore=resolve;});
          return {...image,png:`${png}#${strength}`,x:args.x,y:args.y,width:args.width,height:args.height};
        }
        if(command==='desktop_control') {
          const op=args.request.operation;
          if(op==='library_list')return {paths:['/photos/a.ARW']};
          if(op==='preset_list')return {names:[]};
          if(op==='recipe_load')return {outcome:'missing',recipe:null};
          if(op==='recipe_save')return {saved:true};
          if(op==='library_metadata'||op==='library_metadata_save')return {rating:0,labels:[]};
        }
        throw new Error(`Unexpected ${command}`);
      }}});
  },png);
  await page.goto('/');
  await page.getByRole('button',{name:'Select a.ARW',exact:true}).dblclick();
  await page.getByRole('button',{name:'Normal',exact:true}).click();
  await expect(page.getByRole('button',{name:'Update',exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'1:1',exact:true}).click();
  await expect(page.locator('.detail-tile').first()).toBeVisible();
  expect(await page.evaluate(() => (window as any).__sharpCalls.find((c:any)=>c.command==='process_raw').args.recipe.outputKind)).toBe('cfa');
  expect(await page.evaluate(() => (window as any).__sharpCalls.find((c:any)=>c.command==='render_raw_detail').args.highQuality)).toBe(false);
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now()+1000));
  await page.evaluate(()=>{(window as any).__sharpCalls.length=0;(window as any).__delayDetail();(window as any).__delayOverview();});
  await page.getByRole('slider',{name:'Strength',exact:true}).fill('65');
  const update=page.getByRole('button',{name:'Update',exact:true});
  const status=page.locator('.update-pill');
  await expect(status).toHaveText('Updating preview…');
  await expect(update).toHaveCount(0);
  expect(await page.evaluate(()=>(window as any).__sharpCalls.some((c:any)=>c.command==='render_raw_detail'))).toBe(false);
  await page.clock.resume();
  await expect.poll(()=>page.evaluate(()=>(window as any).__sharpCalls.filter((c:any)=>c.command==='render_raw_detail'&&c.args.target==='processed').length)).toBe(1);
  await expect(status).toHaveText('Updating preview…');
  await expect(update).toHaveCount(0);
  await expect(page.locator('.detail-tile').first()).toBeVisible();
  await page.getByRole('slider',{name:'Strength',exact:true}).fill('75');
  await page.getByRole('slider',{name:'Strength',exact:true}).fill('85');
  await expect.poll(()=>page.evaluate(()=>(window as any).__sharpCalls.filter((c:any)=>c.command==='render_raw_detail'&&c.args.target==='processed').at(-1)?.args.recipe.layers[0].strength)).toBe(85);
  await page.evaluate(()=>(window as any).__finishDetail(85));
  await expect(page.getByAltText('Source-resolution detail')).toHaveAttribute('src',/85$/);
  await page.evaluate(()=>(window as any).__finishDetail(65));
  await expect(page.getByAltText('Source-resolution detail')).toHaveAttribute('src',/85$/);
  expect(await page.evaluate(()=>(window as any).__sharpCalls.filter((c:any)=>c.command==='render_raw_detail'&&c.args.target==='original').length)).toBe(0);
  expect(await page.evaluate(()=>(window as any).__sharpCalls.filter((c:any)=>c.command==='process_raw'&&c.args.operation!=='recompose').length)).toBe(0);
  await expect.poll(()=>page.evaluate(()=>(window as any).__sharpCalls.filter((c:any)=>c.command==='process_raw'&&c.args.operation==='recompose').at(-1)?.args.recipe.layers[0].strength)).toBe(85);
  await expect(status).toHaveText('Updating preview…');
  await expect(update).toHaveCount(0);
  await page.evaluate(()=>(window as any).__finishOverview());
  await expect(status).toHaveCount(0);
  expect(await page.evaluate(()=>(window as any).__sharpCalls.some((c:any)=>c.command==='process_raw'&&c.args.recipe?.layers[0].strength===65))).toBe(false);
  await page.evaluate(()=>(window as any).__delayBefore());
  await page.getByRole('button',{name:'Before and after'}).click();
  await expect.poll(()=>page.evaluate(()=>(window as any).__sharpCalls.filter((c:any)=>c.command==='render_raw_detail'&&c.args.target==='original').length)).toBe(1);
  await expect(page.getByAltText('Source-resolution detail')).toHaveAttribute('src',/85$/);
  await page.evaluate(()=>(window as any).__finishBefore());
  await expect(page.locator('.detail-tile')).toHaveCount(2);
  await page.getByRole('button',{name:'Before and after'}).click();
  await page.getByRole('button',{name:'Linear RGB',exact:true}).click();
  await page.getByRole('group',{name:'Sharpening mode'}).getByRole('button',{name:'AI',exact:true}).click();
  await page.getByRole('button',{name:'Update',exact:true}).click();
  await expect(page.getByRole('button',{name:'Update',exact:true})).toHaveCount(0);
  await page.evaluate(()=>{(window as any).__sharpCalls.length=0;(window as any).__delayDetail();});
  await page.getByRole('button',{name:'Normal',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>(window as any).__sharpCalls.some((c:any)=>c.command==='render_raw_detail'&&c.args.target==='processed'))).toBe(true);
  await page.getByRole('slider',{name:'Strength',exact:true}).fill('95');
  await expect.poll(()=>page.evaluate(()=>(window as any).__sharpCalls.filter((c:any)=>c.command==='render_raw_detail'&&c.args.target==='processed').at(-1)?.args.recipe.layers[0].strength)).toBe(95);
  await page.evaluate(()=>(window as any).__finishDetail(95));
  await expect(page.getByAltText('Source-resolution detail')).toHaveAttribute('src',/95$/);
  expect(await page.evaluate(()=>(window as any).__sharpCalls.filter((c:any)=>c.command==='process_raw'&&c.args.operation!=='recompose').length)).toBe(0);
  await expect(status).toHaveCount(0);
  await page.evaluate(()=>(window as any).__failOverview());
  await page.getByRole('slider',{name:'Strength',exact:true}).fill('90');
  await expect(page.locator('.raw-progress')).toContainText('Preview cache expired');
  await expect(update).toBeVisible();
  await expect(status).toContainText('Changes pending');
  await update.click();
  await expect(status).toHaveCount(0);

  await page.getByRole('switch',{name:'High Quality'}).click();
  await page.getByRole('button',{name:'Original blend'}).click();
  await expect(page.getByRole('button',{name:'Original blend'})).toHaveAttribute('aria-pressed','true');
  await page.getByRole('button',{name:'Smart blend'}).click();
  await expect(status).toHaveCount(0);
  const blend = page.getByRole('slider',{name:'Blend with denoised'});
  const requests = () => page.evaluate(() => (window as any).__sharpCalls.filter((c:any) =>
    ['process_raw','render_processed','render_raw_detail'].includes(c.command)));
  const reset = () => page.evaluate(() => { (window as any).__sharpCalls.length = 0; });
  await reset();
  const box = (await blend.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect.poll(requests).toMatchObject([{command:'process_raw',args:{operation:'recompose',highQuality:false}}]);
  await expect(page.locator('.main-photo')).toHaveAttribute('src',/#draft-/);
  expect((await requests())[0].args.previewSize).toBeLessThanOrEqual(1024);
  await expect(page.locator('.detail-tile')).toHaveCount(0);
  await page.evaluate(() => (window as any).__delayOverview());
  await blend.fill('35');
  await expect.poll(async () => (await requests()).length).toBe(2);
  for (const value of ['40', '45', '60']) await blend.fill(value);
  await page.evaluate(() => (window as any).__finishOverview());
  await expect(page.locator('.main-photo')).toHaveAttribute('src', /#draft-60$/);
  expect((await requests()).slice(1).map((call:any) => call.args.recipe.layers[0].blend)).toEqual([35, 60]);
  await page.mouse.up();
  await expect(status).toHaveCount(0);
  await expect(page.locator('.detail-tile')).toHaveCount(1);
  expect((await requests()).slice(3)).toMatchObject([
    {command:'render_raw_detail',args:{highQuality:true}},
    {command:'render_processed',args:{highQuality:true,recipe:{layers:[{blend:60}]}}},
  ]);
  await reset();
  await blend.press('ArrowRight');
  await expect.poll(async () => (await requests()).at(-1)).toMatchObject({command:'render_processed',args:{highQuality:true}});
  await reset();
  await page.evaluate(() => (window as any).__delayOverview());
  await blend.dispatchEvent('pointerdown',{button:0});
  await blend.fill('25');
  await expect.poll(requests).toMatchObject([{command:'process_raw',args:{operation:'recompose'}}]);
  await blend.dispatchEvent('pointercancel');
  await expect.poll(async () => (await requests()).at(-1)).toMatchObject({command:'render_processed',args:{highQuality:true}});
  await expect(status).toHaveCount(0);
  await page.evaluate(() => (window as any).__finishOverview());
  await expect(page.locator('.main-photo')).not.toHaveAttribute('src',/#draft-/);
  await expect(page.locator('.detail-tile')).toHaveCount(1);

  await reset();
  const residual = page.getByRole('button', {name:'Denoise residual', exact:true});
  const options = page.getByRole('button', {name:'Residual settings', exact:true});
  await residual.click();
  await expect(status).toHaveCount(0);
  await expect(page.locator('.main-photo')).toHaveAttribute('alt', 'Denoise residual for a.ARW');
  expect(await requests()).toMatchObject([
    {command:'render_raw_detail',args:{target:'residual',residual:{mode:'luminance',gain:8},highQuality:true}},
    {command:'render_processed',args:{residual:{mode:'luminance',gain:8},highQuality:true}},
  ]);
  await residual.click();
  await expect(residual).toHaveAttribute('aria-pressed', 'false');
  await reset();
  await options.click();
  await page.getByRole('button',{name:'Chroma',exact:true}).click();
  await page.getByRole('button',{name:'16×',exact:true}).click();
  await expect(residual).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await requests()).at(-1)).toMatchObject(
    {command:'render_processed',args:{residual:{mode:'chroma',gain:16},highQuality:true}},
  );
  await expect(status).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(options).toBeFocused();
  await expect(options).toHaveAttribute('aria-expanded', 'false');
  await options.click();
  await page.locator('.breadcrumb span').click();
  await expect(options).toHaveAttribute('aria-expanded', 'false');
  await reset();
  await blend.dispatchEvent('pointerdown',{button:0});
  await blend.fill('60');
  await expect(page.locator('.main-photo')).toHaveAttribute('src', /#draft-60$/);
  const drafts = await requests();
  for (const draft of drafts) expect(draft).toMatchObject(
    {command:'process_raw',args:{operation:'recompose',residual:{mode:'chroma',gain:16},highQuality:false}},
  );
  await blend.dispatchEvent('pointerup');
  await expect(status).toHaveCount(0);
  expect((await requests()).slice(drafts.length)).toMatchObject([
    {command:'render_raw_detail',args:{target:'residual',residual:{mode:'chroma',gain:16},highQuality:true}},
    {command:'render_processed',args:{residual:{mode:'chroma',gain:16},highQuality:true}},
  ]);
  const finalResidual = await page.locator('.main-photo').getAttribute('src');
  await blend.dispatchEvent('pointerdown',{button:0});
  await blend.fill('45');
  await expect(page.locator('.main-photo')).toHaveAttribute('src', /#draft-45$/);
  await blend.fill('60');
  await expect(page.locator('.main-photo')).toHaveAttribute('src', /#draft-60$/);
  await blend.dispatchEvent('pointerup');
  await expect(page.locator('.main-photo')).toHaveAttribute('src', finalResidual!);
  await page.getByRole('button',{name:'Before and after'}).click();
  await expect(page.locator('.main-photo')).toHaveAttribute('alt', 'a.ARW');
});

test('wheel zoom uses oriented source dimensions and requests a bounded detail region', async ({page}) => {
  await page.setViewportSize({width:3840,height:2160});
  await page.addInitScript((png) => {
    const details:any[]=[];
    Object.assign(window,{isTauri:true,__details:details,__TAURI_INTERNALS__:{invoke:async(command:string,args:any)=>{
      if(command==='external_session'||command==='supersede_previews') return null;
      if(command==='processing_models') return {models:{denoise:[{id:'denoise',name:'Denoise',available:true}],sharpen:[],provider:'cpu'}};
      if(command==='render_raw_preview') return {version:1,width:1400,height:934,sourceWidth:7008,sourceHeight:4672,sourceVersion:'v1',png,quality:'high',metadata:{rawWidth:7008,rawHeight:4672}};
      if(command==='render_raw_detail') {details.push(structuredClone(args));return {version:1,x:args.x,y:args.y,width:args.width,height:args.height,sourceWidth:7008,sourceHeight:4672,png};}
      if(command==='desktop_control') {
        const request=args.request;
        if(request.operation==='library_list') return {paths:['/photos/a.ARW']};
        if(request.operation==='preset_list') return {names:[]};
        if(request.operation==='recipe_load') return {outcome:'missing',recipe:null};
        if(request.operation==='recipe_save') return {saved:true};
        if(request.operation==='library_metadata'||request.operation==='library_metadata_save') return {rating:0,labels:[]};
      }
      throw new Error(`Unexpected native command: ${command}`);
    }}});
  },png);
  await page.goto('/');
  await page.getByRole('button',{name:'Select a.ARW',exact:true}).dblclick();
  await page.locator('.canvas').hover();
  await page.keyboard.down('Control');
  await page.mouse.wheel(0,-300);
  await page.keyboard.up('Control');
  await expect.poll(() => page.evaluate(() => (window as any).__details.length)).toBe(1);
  await expect(page.locator('.photo-frame')).toHaveCSS('width','7008px');
  await expect(page.getByAltText('Source-resolution detail')).toBeVisible();
   const request=await page.evaluate(() => (window as any).__details[0]);
   expect(request.target).toBe('original');
   expect(request.recipe.outputKind).toBe('cfa');
  expect(request.width*request.height).toBeGreaterThan(4*1024*1024);
  expect(request.width*request.height).toBeLessThanOrEqual(16*1024*1024);
  expect(request.width).toBeLessThan(7008);
});

test('comparison uses matching geometry while editing corrected masks and refreshing blend', async ({page}) => {
  await page.addInitScript((png) => {
    let finish: (() => void) | undefined;
    const state = {hold: false, release: () => { state.hold = false; finish?.(); }};
    const metadata = {rawWidth:6000,rawHeight:4000,optics:{lensfunAvailable:true,profileMatched:true,
      lensCorrectionAvailable:true,chromaticAberrationAvailable:true,message:'Test lens'}};
    const image = {version:1,width:100,height:80,sourceWidth:6000,sourceHeight:4000,sourceVersion:'v1',metadata};
    Object.assign(window,{isTauri:true,__geometry:state,__TAURI_INTERNALS__:{invoke:async(command:string,args:any)=>{
      if(command==='external_session'||command==='supersede_previews') return null;
      if(command==='processing_models') return {models:{denoise:[{id:'hf:rawdenoise-okeinla-v1.1',name:'Okeinla 1.1',available:true}],sharpen:[],provider:'cpu'}};
      if(command==='render_raw_preview') return {...image,png:`${png}#unwarped-before`,quality:args.highQuality?'high':'fast'};
      if(command==='process_raw'||command==='render_processed'||command==='render_raw_detail') {
        if(state.hold) await new Promise<void>(resolve => { finish = resolve; });
        const geometry=args.recipe.lensCorrection?'corrected':'unwarped';
        return {...image,resultId:'r1',quality:args.highQuality?'high':'fast',x:args.x,y:args.y,
          width:args.width??100,height:args.height??80,
          png:`${png}#${geometry}-${args.target==='original'?'before':'after'}`,before:`${png}#${geometry}-before`};
      }
      if(command==='desktop_control') {
        const op=args.request.operation;
        if(op==='library_list') return {paths:['/photos/a.ARW']};
        if(op==='preset_list') return {names:[]};
        if(op==='recipe_load') return {outcome:'missing',recipe:null};
        if(op==='recipe_save') return {saved:true};
        if(op==='library_metadata'||op==='library_metadata_save') return {rating:0,labels:[]};
      }
      throw new Error(`Unexpected ${command}`);
    }}});
  }, png);
  await page.goto('/');
  await page.getByRole('button',{name:'Select a.ARW',exact:true}).dblclick();
  await page.getByRole('button',{name:'Linear RGB',exact:true}).click();
  await page.getByRole('group',{name:'Lens correction'}).getByRole('button',{name:'On',exact:true}).click();
  await page.getByRole('button',{name:'Update',exact:true}).click();
  await page.getByRole('button',{name:'Before and after'}).click();
  const after=page.locator('.main-photo'), before=page.getByAltText('Original before processing',{exact:true});
  await expect(after).toHaveAttribute('src',/#corrected-after$/);
  await expect(before).toHaveAttribute('src',/#corrected-before$/);
  await page.getByRole('button',{name:'Add mask',exact:true}).click();
  await expect(after).toHaveAttribute('src',/#unwarped-after$/);
  await expect(page.locator('.update-pill')).toHaveCount(0);
  await expect(before).toHaveAttribute('src',/#unwarped-before$/);
  await page.getByRole('button',{name:'1:1',exact:true}).click();
  await expect(page.getByAltText('Source-resolution detail',{exact:true})).toHaveAttribute('src',/#unwarped-after$/);
  await expect(page.getByAltText('Original source-resolution detail',{exact:true})).toHaveAttribute('src',/#unwarped-before$/);
  await page.evaluate(() => { (window as any).__geometry.hold=true; });
  await page.getByRole('button',{name:'Done',exact:true}).click();
  await expect(page.locator('.detail-tile')).toHaveCount(0);
  await expect(after).toHaveAttribute('src',/#corrected-after$/);
  await expect(before).toHaveAttribute('src',/#corrected-before$/);
  await page.evaluate(() => (window as any).__geometry.release());
  await expect(page.getByAltText('Source-resolution detail',{exact:true})).toHaveAttribute('src',/#corrected-after$/);
  await expect(page.getByAltText('Original source-resolution detail',{exact:true})).toHaveAttribute('src',/#corrected-before$/);
  await page.getByRole('button',{name:'Fit image',exact:true}).click();
  await expect(after).toHaveAttribute('src',/#corrected-after$/);
  await expect(before).toHaveAttribute('src',/#corrected-before$/);
  await page.evaluate(() => { (window as any).__geometry.hold=true; });
  await page.getByRole('slider',{name:'Blend with denoised'}).fill('45');
  await expect(page.locator('.update-pill')).toHaveText('Updating preview…');
  await expect(after).toHaveAttribute('src',/#corrected-after$/);
  await expect(before).toHaveAttribute('src',/#corrected-before$/);
  await page.evaluate(() => (window as any).__geometry.release());
  await expect(page.locator('.update-pill')).toHaveCount(0);
  await page.getByRole('group',{name:'Lens correction'}).getByRole('button',{name:'Off',exact:true}).click();
  await expect(after).toHaveAttribute('src',/#unwarped-after$/);
  await expect(before).toHaveAttribute('src',/#unwarped-before$/);
  await expect(page.locator('.update-pill')).toHaveCount(0);
  await page.evaluate(() => { (window as any).__geometry.hold=true; });
  await page.getByRole('slider',{name:'Blend with denoised'}).fill('55');
  await expect(page.locator('.update-pill')).toHaveText('Updating preview…');
  await expect(after).toHaveAttribute('src',/#unwarped-after$/);
  await expect(before).toHaveAttribute('src',/#unwarped-before$/);
  await page.evaluate(() => (window as any).__geometry.release());
  await expect(page.locator('.update-pill')).toHaveCount(0);
});

import { test, expect } from '@playwright/test';

test('Preferences shows Okeinla 1.1 once and lists it first in Model manager', async ({page}) => {
  const id = 'hf:rawdenoise-okeinla-v1.1';
  await page.addInitScript((id) => {
    let installed = false;
    const other = {id:'hf:other',name:'Other denoiser',available:true};
    const okeinla = {id,name:'Okeinla 1.1',available:true};
    const models = () => ({denoise:installed ? [other,okeinla] : [other],sharpen:[],provider:'cpu',
      defaultDenoiseModelId:installed ? id : ''});
    Object.assign(window,{isTauri:true,__TAURI_INTERNALS__:{invoke:async(command:string,args:any) => {
      if(command === 'processing_models') return {models:models()};
      if(command !== 'desktop_control') return null;
      switch(args.request.operation) {
        case 'library_list': return {paths:[]};
        case 'preset_list': return {names:[]};
        case 'settings': return {...models(),sam:[],activeSamModelId:'',runtimeLibrary:'',deviceId:0,
          providers:[],runtimeError:''};
        case 'catalog':
          installed = true;
          return {catalog:[other,okeinla].map(model => ({...model,id:model.id.slice(3),task:'denoise',installed:true}))};
      }
    }}});
  }, id);
  await page.goto('/');
  await page.getByRole('button',{name:'Preferences',exact:true}).click();
  const activeModels = page.getByRole('button',{name:'Active models',exact:true});
  await activeModels.click();
  const denoiser = page.getByLabel('Default denoise model');
  await expect(denoiser.locator('option')).toHaveText(['Okeinla 1.1 (download on demand)','Other denoiser']);
  await expect(denoiser).toHaveValue('');

  await page.getByRole('button',{name:'Browse available models'}).click();
  await page.getByRole('button',{name:'Refresh catalog'}).click();
  const denoiseRows = page.locator('.model-group').filter({has:page.getByRole('heading',{name:'Denoising',exact:true})})
    .locator('.model-row span');
  await expect(denoiseRows).toHaveText(['Okeinla 1.1','Other denoiser']);
  await page.getByRole('button',{name:'Installed',exact:true}).click();
  await expect(denoiseRows).toHaveText(['Okeinla 1.1','Other denoiser']);
  await activeModels.click();
  await expect(denoiser.locator('option')).toHaveText(['Okeinla 1.1','Other denoiser']);
  await expect(denoiser).toHaveValue(id);
});

test('Linear RGB DNG compression uses the saved preference', async ({page}) => {
  await page.addInitScript(() => {
    let linearDngJpegXl = false;
    const models = {denoise:[],sharpen:[],provider:'cpu'};
    Object.assign(window,{isTauri:true,__TAURI_INTERNALS__:{invoke:async(command:string,args:any) => {
      if(command === 'processing_models') return {models};
      if(command !== 'desktop_control') return null;
      switch(args.request.operation) {
        case 'library_list': return {paths:[]};
        case 'preset_list': return {names:[]};
        case 'settings': return {...models,sam:[],activeSamModelId:'',runtimeLibrary:'',deviceId:0,
          providers:[],runtimeError:'',linearDngJpegXl};
        case 'settings_save': linearDngJpegXl = args.request.linearDngJpegXl; return {saved:true};
      }
    }}});
  });
  await page.goto('/');
  const preferences = page.getByRole('button',{name:'Preferences',exact:true});
  await preferences.click();
  const compression = page.getByLabel('Linear RGB DNG compression');
  await expect(compression).toHaveValue('jpeg');
  await compression.selectOption('jxl');
  await page.getByRole('button',{name:'Discard changes'}).click();
  await expect(compression).toHaveValue('jpeg');
  await compression.selectOption('jxl');
  await page.getByRole('button',{name:'Save changes'}).click();
  await expect(page.getByText('Settings saved',{exact:true})).toBeVisible();
  await page.getByRole('dialog',{name:'Preferences'}).getByRole('button',{name:'Close',exact:true}).click();
  await preferences.click();
  await expect(compression).toHaveValue('jxl');
});

test('CUDA and settings errors have dismiss buttons', async ({page}) => {
  await page.addInitScript(() => {
    const models = {denoise:[],sharpen:[],provider:'cpu'};
    Object.assign(window, {isTauri:true,__TAURI_INTERNALS__:{invoke:async (command:string,args:any) => {
      if(command === 'external_session' || command === 'supersede_previews') return null;
      if(command === 'processing_models') return {models};
      if(command === 'desktop_control') {
        switch(args.request.operation) {
          case 'library_list': return {paths:[]};
          case 'preset_list': return {names:[]};
          case 'settings': return {...models,sam:[],activeSamModelId:'',runtimeLibrary:'',deviceId:0,
            providers:[],runtimeError:'Could not enable CUDA'};
          case 'settings_save': throw new Error('Could not save processing settings');
        }
      }
      return null;
    }}});
  });
  await page.goto('/');
  await page.getByRole('button', {name:'Preferences',exact:true}).click();
  await expect(page.getByText('Could not enable CUDA')).toBeVisible();
  await page.getByRole('button', {name:'Dismiss runtime error'}).click();
  await expect(page.getByText('Could not enable CUDA')).toHaveCount(0);
  await page.getByRole('button', {name:'Save changes'}).click();
  await expect(page.getByRole('alert')).toContainText('Could not save processing settings');
  await page.getByRole('button', {name:'Dismiss settings error'}).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('GPU inference test uses the draft provider and device without saving', async ({page}) => {
  await page.addInitScript(() => {
    const models = {denoise:[],sharpen:[],provider:'cpu'};
    Object.assign(window,{isTauri:true,__gpuTest:null,__TAURI_INTERNALS__:{invoke:async(command:string,args:any) => {
      if(command === 'processing_models') return {models};
      if(command !== 'desktop_control') return null;
      switch(args.request.operation) {
        case 'library_list': return {paths:[]};
        case 'preset_list': return {names:[]};
        case 'settings': return {...models,sam:[],activeSamModelId:'',runtimeLibrary:'',deviceId:0,
          providers:[{id:'cuda',name:'CUDA'}],runtimeError:''};
        case 'settings_test_gpu':
          (window as any).__gpuTest=args.request;
          return {provider:'CUDA',deviceId:args.request.deviceId};
        case 'settings_save': throw new Error('Unexpected save');
        default: return null;
      }
    }}});
  });
  await page.goto('/');
  await page.getByRole('button',{name:'Preferences',exact:true}).click();
  const testGpu = page.getByRole('button',{name:'Test GPU inference'});
  await expect(testGpu).toBeDisabled();
  await page.getByRole('combobox',{name:'Provider'}).selectOption('cuda');
  const device = page.getByLabel('GPU device ID');
  await device.fill('2');
  await testGpu.click();
  const result = page.getByText('GPU inference passed on CUDA, device 2.');
  await expect(result).toBeVisible();
  expect(await page.evaluate(() => (window as any).__gpuTest)).toEqual({
    operation:'settings_test_gpu',provider:'cuda',deviceId:2,
  });
  await device.fill('3');
  await expect(result).toHaveCount(0);
  await page.getByRole('button',{name:'Discard changes'}).click();
  await expect(testGpu).toBeDisabled();
});

test('catalog refresh exposes an already downloaded depth model for selection', async ({page}) => {
  await page.addInitScript(() => {
    let discovered=false, activeDepthModelId='', provider='cpu';
    const models=() => ({denoise:[],sharpen:[],provider,activeDepthModelId,
      depth:discovered ? [{id:'small',name:'Depth Anything V2 Small',path:'/models/model.onnx',origin:'verified',available:true}] : []});
    Object.assign(window,{isTauri:true,__TAURI_INTERNALS__:{invoke:async (command:string,args:any) => {
      if(command === 'processing_models') return {models:models()};
      if(command === 'desktop_control') {
        switch(args.request.operation) {
          case 'library_list': return {paths:[]};
          case 'preset_list': return {names:[]};
          case 'settings': return {...models(),sam:[],activeSamModelId:'',runtimeLibrary:'',deviceId:0,providers:[],runtimeError:''};
          case 'catalog':
            await new Promise<void>(resolve => { (window as any).__finishCatalog = resolve; });
            discovered=true;
            return {catalog:[{id:'small',name:'Depth Anything V2 Small',task:'depth',installed:true}]};
          case 'settings_save': ({activeDepthModelId,provider}=args.request); return {saved:true};
        }
      }
      return null;
    }}});
  });
  await page.goto('/');
  await page.getByRole('button',{name:'Preferences',exact:true}).click();
  const provider = page.getByRole('combobox',{name:'Provider'});
  await provider.selectOption('auto');
  await page.getByRole('button',{name:'Active models',exact:true}).click();
  const selector=page.getByRole('combobox',{name:'Active depth model'});
  const configured=page.getByRole('group',{name:'Configured models'});
  await expect(selector.locator('option')).toHaveCount(1);
  await page.getByRole('button',{name:'Browse available models'}).click();
  await page.getByRole('button',{name:'Refresh catalog'}).click();
  const preferences = page.getByRole('dialog',{name:'Preferences'});
  await expect(preferences.getByRole('button',{name:'Close',exact:true})).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(preferences).toBeVisible();
  await expect(preferences.getByRole('button',{name:'Cancel request'})).toBeVisible();
  await page.evaluate(() => (window as any).__finishCatalog());
  await expect(page.getByText('Installed',{exact:true}).last()).toBeVisible();
  await page.getByRole('button',{name:'Installed',exact:true}).click();
  await expect(configured.getByText('Depth Anything V2 Small',{exact:true})).toBeVisible();
  await expect(configured.getByRole('button',{name:'Remove',exact:true})).toBeVisible();
  await configured.getByRole('button',{name:'Set as active: Depth Anything V2 Small'}).click();
  await page.getByRole('button',{name:'Active models',exact:true}).click();
  await expect(selector).toHaveValue('small');
  await page.getByRole('button',{name:'Save changes'}).click();
  await expect(selector).toBeEnabled();
  await expect(selector).toHaveValue('small');
  await selector.selectOption('');
  await page.getByRole('button',{name:'Save changes'}).click();
  await expect(selector).toBeEnabled();
  await expect(selector).toHaveValue('');
  await page.getByRole('button',{name:'Processing',exact:true}).click();
  await expect(provider).toHaveValue('auto');
});

test('local depth models offer removal from the list', async ({page}) => {
  await page.addInitScript(() => {
    let removed = false;
    const models = () => ({denoise:[],sharpen:[],provider:'cpu',activeDepthModelId:removed?'':'local:depth',
      depth:removed?[]:[{id:'local:depth',name:'Local depth',path:'/models/depth.onnx',origin:'manual',available:true,
        modelFolder:'/models',sizeBytes:2048,files:[{path:'/models/depth.onnx',sizeBytes:2048}]}]});
    Object.assign(window,{isTauri:true,__modelActions:[],__TAURI_INTERNALS__:{invoke:async(command:string,args:any)=>{
      if(command==='processing_models') return {models:models()};
      if(command==='desktop_control') {
        switch(args.request.operation) {
          case 'library_list': return {paths:[]};
          case 'preset_list': return {names:[]};
          case 'settings': return {...models(),sam:[],activeSamModelId:'',runtimeLibrary:'',deviceId:0,providers:[],runtimeError:'',
            modelDiskUsageBytes:removed?0:2048};
          case 'model_open_folder': (window as any).__modelActions.push(args.request); return {opened:true};
          case 'model_remove': (window as any).__modelActions.push(args.request); removed=true; return {saved:true};
        }
      }
      return null;
    }}});
  });
  await page.goto('/');
  await page.getByRole('button',{name:'Preferences',exact:true}).click();
  await page.getByRole('button',{name:'Model manager',exact:true}).click();
  const configured = page.getByRole('group',{name:'Configured models'});
  await expect(configured.getByRole('button',{name:'Forget',exact:true})).toHaveCount(0);
  await expect(page.getByText(/2 KiB/).first()).toBeVisible();
  await configured.getByLabel('Model details for Local depth').click();
  await expect(configured.getByText('/models/depth.onnx · 2 KiB')).toBeVisible();
  await configured.getByRole('button',{name:'Open model folder for Local depth'}).click();
  await configured.getByRole('button',{name:'Remove from list',exact:true}).click();
  await expect(configured.getByText('Local depth',{exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Active models',exact:true}).click();
  await expect(page.getByRole('combobox',{name:'Active depth model'})).toHaveValue('');
  expect(await page.evaluate(() => (window as any).__modelActions)).toEqual([
    {operation:'model_open_folder',task:'depth',id:'local:depth'},
    {operation:'model_remove',task:'depth',id:'local:depth'},
  ]);
});

test('model update clears a pending removal and invalidates the processed preview', async ({page}) => {
  await page.addInitScript(() => {
    let installed = false;
    const catalog = () => ({catalog:[{id:'example',task:'denoise',name:'Example model',version:'2.0',
      description:'A Bayer denoiser.',installed,installedVersion:installed?'2.0':'1.0',updateAvailable:!installed}]});
    const models = () => ({denoise:[{id:'hf:example',name:'Example model',origin:'verified',sourceId:'example',
      version:installed?'2.0':'1.0',available:true}],sharpen:[],provider:'cpu',defaultDenoiseModelId:'hf:example'});
    const callbacks: ((event:any) => void)[] = [];
    Object.assign(window,{isTauri:true,__TAURI_INTERNALS__:{
      transformCallback:(callback:(event:any) => void) => callbacks.push(callback)-1,
      invoke:async(command:string,args:any) => {
        if(command === 'plugin:event|listen' && args.event === 'rawlab-model-progress') {
          (window as any).__modelProgress = callbacks[args.handler];
          return 1;
        }
        if(command === 'processing_models') return {models:models()};
        if(command === 'render_raw_preview' || command === 'process_raw') {
          return {width:2,height:2,png:'',before:'',resultId:'preview-result',metadata:{}};
        }
        if(command !== 'desktop_control') return null;
        switch(args.request.operation) {
          case 'library_list': return {paths:['/photos/model-update.ARW']};
          case 'preset_list': return {names:[]};
          case 'recipe_load': return {outcome:'missing',recipe:null};
          case 'settings': return {...models(),sam:[],activeSamModelId:'',runtimeLibrary:'',deviceId:0,providers:[],runtimeError:''};
          case 'catalog': return catalog();
          case 'model_download':
            if(args.request.id !== 'example' || args.request.modelVersion !== '2.0') throw new Error('Wrong model release');
            await new Promise<void>(resolve => { (window as any).__finishUpdate = resolve; });
            installed = true;
            return catalog();
          default: return null;
        }
      },
    }});
  });
  await page.goto('/');
  await page.getByRole('button',{name:'Select model-update.ARW',exact:true}).dblclick();
  const update = page.getByRole('button',{name:'Update',exact:true});
  await expect(page.getByLabel('Denoise model')).toHaveValue('hf:example');
  await update.click();
  await expect(update).toHaveCount(0);
  await page.getByRole('button',{name:'Preferences',exact:true}).click();
  await page.getByRole('button',{name:'Model manager',exact:true}).click();
  await page.getByRole('button',{name:'Remove',exact:true}).click();
  await expect(page.getByRole('button',{name:'Delete files'})).toBeVisible();
  await page.getByRole('button',{name:'Catalog',exact:true}).click();
  await page.getByRole('button',{name:'Refresh catalog'}).click();
  await expect(page.getByText('A Bayer denoiser.')).toBeVisible();
  await expect(page.getByText(/Update available · 1\.0 installed/)).toBeVisible();
  await page.getByRole('button',{name:'Update Example model'}).click();
  const progress = page.getByRole('progressbar',{name:'Model download progress'});
  await expect(progress).not.toHaveAttribute('value');
  await page.evaluate(() => (window as any).__modelProgress({payload:{progress:42}}));
  await expect(progress).toHaveAttribute('value','42');
  await page.evaluate(() => (window as any).__finishUpdate());
  await expect(progress).toHaveCount(0);
  await expect(page.getByText('2.0 · Installed',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Installed',exact:true}).click();
  await expect(page.getByRole('button',{name:'Delete files'})).toHaveCount(0);
  await page.getByRole('dialog',{name:'Preferences'}).getByRole('button',{name:'Close',exact:true}).click();
  await expect(update).toBeVisible();
});

test('Preferences saves model defaults and keeps local model controls in the add form', async ({page}) => {
  await page.addInitScript(() => {
    const model = {id:'local:denoise', name:'Local denoiser', available:true};
    const sharp = {id:'local:sharp', name:'Local sharpener', available:true};
    const models = {denoise:[model], sharpen:[sharp], provider:'cpu', defaultDenoiseModelId:'', defaultSharpenModelId:''};
    Object.assign(window, {isTauri:true, __savedRecipe:null, __TAURI_INTERNALS__:{invoke:async(command:string,args:any) => {
      if(command === 'processing_models') return {models};
      if(command === 'render_raw_preview') return {width:2,height:2,png:'',metadata:{}};
      if(command !== 'desktop_control') return null;
      switch(args.request.operation) {
        case 'library_list': return {paths:['/photos/new.ARW']};
        case 'preset_list': return {names:[]};
        case 'recipe_load': return {outcome:'missing',recipe:null};
        case 'recipe_save': (window as any).__savedRecipe=args.request.recipe; return {saved:true};
        case 'settings': return {...models,sam:[],activeSamModelId:'',runtimeLibrary:'',deviceId:0,providers:[],runtimeError:''};
        case 'settings_probe': return {providers:[{id:'cuda',name:'CUDA'}],runtimeVersion:'1.22.0',runtimeError:''};
        case 'settings_save':
          models.defaultDenoiseModelId=args.request.defaultDenoiseModelId;
          models.defaultSharpenModelId=args.request.defaultSharpenModelId;
          return {saved:true};
        default: return {};
      }
    }}});
  });
  await page.goto('/');
  await page.getByRole('button',{name:'Preferences',exact:true}).click();
  await page.getByRole('button',{name:'Check runtime'}).click();
  await expect(page.getByText('ONNX Runtime 1.22.0 · Detected providers: CUDA')).toBeVisible();
  await page.getByRole('button',{name:'Model manager',exact:true}).click();
  await expect(page.getByRole('combobox',{name:'Model type'})).toHaveCount(0);
  await page.getByRole('button',{name:'Add local model…'}).click();
  await expect(page.getByRole('combobox',{name:'Model format'})).toBeVisible();
  await page.getByRole('combobox',{name:'Model type'}).selectOption('depth');
  await expect(page.getByRole('combobox',{name:'Model format'})).toHaveCount(0);
  await page.getByRole('button',{name:'Active models',exact:true}).click();
  await page.getByLabel('Default denoise model').selectOption('local:denoise');
  await page.getByLabel('Default AI sharpening model').selectOption('local:sharp');
  await page.getByRole('button',{name:'Save changes'}).click();
  await expect(page.getByText('Settings saved')).toBeVisible();
  await page.getByRole('dialog',{name:'Preferences'}).getByRole('button',{name:'Close',exact:true}).click();
  await page.getByRole('button',{name:'Select new.ARW',exact:true}).dblclick();
  await expect(page.getByLabel('Denoise model')).toHaveValue('local:denoise');

  await page.getByRole('button',{name:'Presets',exact:true}).click();
  await page.getByRole('button',{name:'Save current settings…'}).click();
  await page.getByRole('textbox',{name:'Preset name'}).fill('Local default');
  await page.getByRole('dialog',{name:'Save preset'}).getByRole('button',{name:'Save',exact:true}).click();
  await expect.poll(() => page.evaluate(() => (window as any).__savedRecipe?.layers[0].modelId)).toBe('local:denoise');
  await page.getByRole('button',{name:'Preferences',exact:true}).click();
  await page.getByRole('button',{name:'Active models',exact:true}).click();
  await page.getByLabel('Default denoise model').selectOption('');
  await page.getByRole('button',{name:'Save changes'}).click();
  await expect(page.getByText('Settings saved')).toBeVisible();
  await page.getByRole('dialog',{name:'Preferences'}).getByRole('button',{name:'Close',exact:true}).click();
  await expect(page.getByLabel('Denoise model')).toHaveValue('local:denoise');
  await page.getByLabel('Denoise model').selectOption('hf:rawdenoise-okeinla-v1.1');
  // A failed preset read falls back to the snapshot saved in this session.
  await page.getByRole('button',{name:'Presets',exact:true}).click();
  await page.getByRole('button',{name:'Local default',exact:true}).click();
  await expect(page.getByLabel('Denoise model')).toHaveValue('local:denoise');
});

test('editor renders, recipe changes and preset naming dialog works', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible();
  await expect(page.getByRole('complementary', {name: 'Library imports'})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Import Pictures', exact: true})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Import Folder', exact: true})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Open in Edit'})).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Fit image' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Export DNG' })).toHaveCount(0);
  if (process.env.PROTOTYPE_SCREENSHOT) await page.screenshot({path: process.env.PROTOTYPE_SCREENSHOT + '-library.png'});
  await page.locator('.photo-card').first().dblclick();
  await expect(page.locator('.main-photo')).toBeVisible();
  await expect(page.getByRole('switch', {name:'High Quality'})).toHaveAttribute('aria-checked', 'false');
  if (process.env.PROTOTYPE_SCREENSHOT) await page.screenshot({path: process.env.PROTOTYPE_SCREENSHOT});
  await expect(page.getByRole('button', {name: 'Edit Mask', exact: true})).toBeDisabled();
  await expect(page.getByRole('button', {name: 'Delete selected mask'})).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Normal', exact: true })).toBeEnabled();
  await expect(page.getByRole('group', {name:'Sharpening mode'}).getByRole('button', {name:'AI',exact:true})).toBeDisabled();
  await expect(page.getByRole('group', { name: 'Chromatic aberration' }).getByRole('button', { name: 'On' })).toBeDisabled();
  await expect(page.getByText(/mock/i)).toHaveCount(0);
  await page.getByRole('button', { name: 'Add mask', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Disable Mask 1' })).toBeVisible();
  await page.getByRole('button', { name: 'Linear RGB' }).click();
  await expect(page.getByRole('group', { name: 'Chromatic aberration' }).getByRole('button', { name: 'On' })).toBeEnabled();
  await page.getByRole('button', { name: 'Normal', exact: true }).click();
  await expect(page.getByRole('slider', { name: 'Strength' })).toBeEnabled();
  await expect(page.locator('.layer-actions').getByRole('button', {name: 'Edit Mask', exact: true})).toBeEnabled();
  const highlights = page.getByRole('group', {name: 'Preserve highlights'});
  await expect(highlights.getByRole('button', {name: 'On', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await highlights.getByRole('button', {name: 'Off', exact: true}).click();
  await page.getByRole('button', {name:'Presets', exact:true}).click();
  await expect(page.getByRole('button', {name:'Delete selected preset'})).toBeDisabled();
  await page.getByRole('button', {name:'Save current settings…'}).click();
  await expect(page.getByRole('dialog', {name: 'Save preset'})).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('button', {name: 'Save', exact: true})).toBeDisabled();
  await page.getByRole('textbox', { name: 'Preset name' }).fill('Landscape');
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', {name:'Presets', exact:true}).click();
  await expect(page.getByRole('button', {name:'Landscape', exact:true})).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', {name:'Save current settings…'}).click();
  await expect(page.getByRole('textbox', {name:'Preset name'})).toHaveValue('Landscape');
  await page.getByRole('button', {name:'Cancel', exact:true}).click();
  await page.getByRole('button', { name: 'Delete selected mask' }).click();
  await expect(page.getByRole('combobox', {name:'Preset', exact:true})).toHaveCount(0);
  await page.getByRole('button', {name:'Presets', exact:true}).click();
  await page.getByRole('button', {name:'Landscape', exact:true}).click();
  await expect(page.getByRole('button', { name: 'Disable Mask 1' })).toBeVisible();
  await page.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(page.getByText('No denoise or sharpening was performed.', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Update', exact: true })).toHaveCount(0);
  await page.getByRole('button', {name:'Presets', exact:true}).click();
  await page.getByRole('button', {name:'Delete selected preset'}).click();
  await expect(page.getByRole('button', {name:'Landscape', exact:true})).toHaveCount(0);
  await expect(page.getByRole('button', {name:'Disable Mask 1'})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', {name:'Saved presets'})).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('mask editing is contextual and Done preserves changes', async ({page}) => {
  await page.goto('/');
  await page.locator('.photo-card').first().dblclick();
  await expect(page.getByRole('region', {name:'Mask editing'})).toHaveCount(0);
  await expect(page.getByRole('slider', {name:'Feather'})).toHaveCount(0);
  await page.getByRole('button', {name:'Add mask', exact:true}).click();
  await page.getByRole('button', {name:'Edit Mask', exact:true}).click();
  await expect(page.getByRole('region', {name:'Mask editing'})).toBeVisible();
  await page.getByRole('button', {name:'Brush', exact:true}).click();
  await expect(page.getByRole('button', {name:'Brush', exact:true})).toHaveAttribute('aria-pressed','true');
  const photoBounds = await page.locator('.photo-frame').boundingBox();
  if(!photoBounds) throw new Error('Missing mask drawing surface');
  await page.mouse.move(photoBounds.x + photoBounds.width*.4, photoBounds.y + photoBounds.height*.4);
  await page.mouse.down();
  await page.mouse.move(photoBounds.x + photoBounds.width*.5, photoBounds.y + photoBounds.height*.5, {steps:5});
  await page.mouse.up();
  await expect(page.locator('.mask-overlay')).toHaveAttribute('data-mark-count', '1');
  await page.getByRole('button', {name:'Preferences'}).click();
  const closeSettings = page.locator('.settings-modal').getByRole('button', {name:'Close'});
  await closeSettings.focus();
  await page.keyboard.press('Control+z');
  await closeSettings.click();
  await expect(page.locator('.mask-overlay')).toHaveAttribute('data-mark-count', '1');
  await page.keyboard.press('Control+z');
  await expect(page.getByRole('region', {name:'Mask editing'})).toBeVisible();
  await expect(page.locator('.mask-overlay')).toHaveAttribute('data-mark-count', '0');
  await page.keyboard.press('Control+Shift+z');
  await expect(page.locator('.mask-overlay')).toHaveAttribute('data-mark-count', '1');
  await page.getByRole('slider', {name:'Feather', exact:true}).fill('42');
  await page.getByRole('switch', {name:'Invert mask', exact:true}).click();
  await page.getByRole('button', {name:'Done', exact:true}).click();
  await expect(page.getByRole('slider', {name:'Feather'})).toHaveCount(0);
  await page.getByRole('button', {name:'Edit Mask', exact:true}).click();
  await expect(page.getByRole('slider', {name:'Feather'})).toHaveValue('42');
  await expect(page.getByRole('switch', {name:'Invert mask', exact:true})).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('button', {name:'Add mask', exact:true}).click();
  await expect(page.getByRole('region', {name:'Mask editing'})).toBeVisible();
  await expect(page.getByRole('slider', {name:'Feather'})).toHaveValue('0');
  await page.getByRole('button', {name:'Delete selected mask'}).click();
  await expect(page.getByRole('region', {name:'Mask editing'})).toHaveCount(0);
});

test('comparison, export explanation and narrow layout', async ({ page }) => {
  await page.goto('/');
  await page.locator('.photo-card').first().dblclick();
  await expect(page.getByRole('complementary')).toHaveCount(1);
  await expect(page.locator('.topbar').getByRole('button', {name: 'Export DNG'})).toHaveCount(0);
  await page.getByRole('button', { name: 'Before and after' }).click();
  await page.getByRole('button', {name:'Zoom in',exact:true}).click();
  await page.getByRole('button', {name:'1:1', exact:true}).click();
  const enlarged = await page.locator('.main-photo').boundingBox();
  if(!enlarged) throw new Error('Missing image');
  const startX = enlarged.x + enlarged.width * .3, startY = enlarged.y + enlarged.height * .4;
  await page.mouse.move(startX, startY); await page.mouse.down();
  await page.mouse.move(startX + 40, startY + 30, {steps:5}); await page.mouse.up();
  await expect(page.locator('.photo-frame')).not.toHaveCSS('transform', 'matrix(1.25, 0, 0, 1.25, 0, 0)');
  await page.getByRole('button', {name:'Fit image',exact:true}).click();
  await expect(page.locator('.photo-frame')).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)');
  const divider = page.getByRole('separator', { name: 'Before after divider' });
  await expect(divider).toBeVisible();
  await expect(page.getByRole('slider', { name: 'Before after divider' })).toHaveCount(0);
  const bounds = await page.locator('.photo-frame').boundingBox();
  const handle = await divider.boundingBox();
  if (!bounds || !handle) throw new Error('Missing comparison geometry');
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * .75, handle.y + handle.height / 2, {steps: 8});
  await page.mouse.up();
  await expect(divider).toHaveAttribute('aria-valuenow', '75');
  await divider.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(divider).toHaveAttribute('aria-valuenow', '73');
  await page.getByRole('button', { name: 'Export DNG', exact: true }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Preferences', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.setViewportSize({ width: 1000, height: 700 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('local preview file stays local and library opens', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Import picture files').setInputFiles({name: 'test.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64')});
  await expect(page.getByRole('button', {name: 'Select test.png', exact: true})).toBeVisible();
  await expect(page.getByRole('button', {name: /Alpine lake/})).toHaveCount(0);
  await page.getByRole('button', {name: 'Select test.png', exact:true}).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.main-photo')).toHaveAttribute('src', /^blob:/);
  await page.getByRole('button', { name: 'Library', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible();
});

test('folder import supports multiple files and filtering', async ({ page }, testInfo) => {
  const { mkdir, writeFile } = await import('node:fs/promises');
  const folder = testInfo.outputPath('photos');
  await mkdir(folder, {recursive:true});
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
  await writeFile(folder + '/one.png', png);
  await writeFile(folder + '/two.png', png);
  await writeFile(folder + '/three.png', png);
  await writeFile(folder + '/unsupported.ARW', 'not a preview');
  await page.goto('/');
  await page.getByLabel('Import folder files').setInputFiles(folder);
  await expect(page.locator('.photo-card')).toHaveCount(3);
  await page.locator('.photo-card').nth(0).click();
  await page.locator('.photo-card').nth(2).click({modifiers:['Shift']});
  await expect(page.locator('.selection-check')).toHaveCount(3);
  await page.locator('.photo-card').nth(1).click();
  await expect(page.locator('.selection-check')).toHaveCount(1);
  await expect(page.locator('.photo-card').nth(1).locator('.selection-check')).toBeVisible();
  await page.locator('.photo-card').nth(0).click();
  await page.locator('.photo-card').nth(2).click({modifiers:['Shift']});
  await page.keyboard.press('Enter');
  await expect(page.locator('.filmstrip-selection-check')).toHaveCount(3);
  await page.getByRole('button', {name:'Back to library'}).click();
  await expect(page.getByText('Rate selected 5', {exact:true})).toHaveCount(0);
  await expect(page.getByText('Imported 3 previews', {exact:false})).toBeVisible();
  await expect(page.getByRole('textbox', {name:'Filter filename'})).toHaveCount(0);
  await page.getByRole('button', {name:'Filter photographs'}).click();
  await page.getByRole('textbox', {name:'Filter filename'}).fill('two.png');
  await expect(page.locator('.photo-card')).toHaveCount(1);
  await page.getByRole('textbox', {name:'Filter filename'}).clear();
  await page.getByRole('combobox', {name:'File type'}).selectOption('png');
  await expect(page.locator('.photo-card')).toHaveCount(3);
  await page.getByRole('combobox', {name:'Minimum rating'}).selectOption('3');
  await expect(page.locator('.photo-card')).toHaveCount(0);
  await page.getByRole('button', {name:'Reset filters'}).click();
  await expect(page.getByRole('button', {name:'Filter photographs'})).not.toHaveClass(/active/);
  await page.getByRole('textbox', {name:'Filter filename'}).fill('one');
  await expect(page.getByRole('button', {name:'Filter photographs'})).toHaveClass(/active/);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', {name:'Filter photographs'})).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.photo-card')).toHaveCount(1);
  await page.getByRole('button', {name:'Filter photographs'}).click();
  await page.getByRole('button', {name:'Reset filters'}).click();
  await page.getByRole('heading', {name:'Library', exact:true}).click();
  await expect(page.getByRole('button', {name:'Filter photographs'})).toHaveAttribute('aria-expanded', 'false');
  await page.getByLabel('Import folder files').setInputFiles(folder);
  await expect(page.locator('.photo-card')).toHaveCount(3);
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

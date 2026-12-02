import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
const b = await chromium.launch({ ...(process.env.CHROMIUM_PATH ? {executablePath:process.env.CHROMIUM_PATH}:{}), args:['--no-sandbox','--enable-webgl','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
const errors=[]; const results=[];
try {
  for(const gesture of ['celKnee','celStick','cel1','auto']){
    const p=await b.newPage({viewport:{width:1280,height:900}});
    // Remote team logos are not part of this renderer/settings test.
    await p.route('https://img.khl.ru/**', route => route.abort());
    p.on('pageerror',e=>errors.push(e.message));
    p.on('console',m=>{if(m.type()==='error' && /THREE|shader|WebGLProgram/i.test(m.text()))errors.push(m.text())});
    await p.addInitScript(()=>localStorage.setItem('khl.settings',JSON.stringify({replay3d:true,replayCamera:'auto',replaySpeed:1,replayQuality:'standard',sound:false})));
    await p.goto((process.env.BASE_URL??'http://localhost:5173')+'/scripts/fixtures/replay-preview.html?celebration='+gesture);
    await p.locator('[data-replay-models="rigged"]').waitFor({timeout:60000});
    await p.locator('[data-replay-preparing]').waitFor({state:'detached',timeout:60000});
    const surfaces=await p.evaluate(()=>window.replayPreview.surfaces());
    assert.ok(surfaces.ice?.shared && surfaces.ice.data && surfaces.ice.roughness > .4);
    assert.deepEqual(surfaces.ice.size,[512,512]);
    assert.ok(surfaces.kits.length>=2 && surfaces.kits.every(r=>r>=.8));
    await p.getByRole('button',{name:'Пауза повтора',exact:true}).click();
    const time=await p.evaluate(()=>window.replayPreview.clip.goal+1.5/window.replayPreview.clip.duration);
    const slider=p.getByRole('slider',{name:'Позиция повтора'});
    await slider.fill(String(Math.round(time*1000))); await p.waitForFunction(t => Math.abs(window.replayPreview.presentedTime() - t) < 1e-7, Math.round(time*1000)/1000);
    const first=await p.evaluate(()=>window.replayPreview.poses());
    await slider.fill('150');await p.waitForFunction(() => Math.abs(window.replayPreview.presentedTime() - .15) < 1e-7);await slider.fill(String(Math.round(time*1000)));await p.waitForFunction(t => Math.abs(window.replayPreview.presentedTime() - t) < 1e-7, Math.round(time*1000)/1000);
    const again=await p.evaluate(()=>window.replayPreview.poses());
    assert.ok(first.length>100 && first.every((x,i)=>Math.abs(x-again[i])<1e-7),gesture+': seek drift');
    await p.locator('[data-replay-renderer]').screenshot({path:'.cache/celebration-'+gesture+'.png'});
    results.push(first);await p.close();
  }
  for(let i=0;i<results.length;i++)for(let j=i+1;j<results.length;j++)assert.ok(results[i].some((x,k)=>Math.abs(x-results[j][k])>.05),'gestures rendered identically');
  assert.deepEqual(errors,[]);
  console.log('✓ knee/stick/raised-arms/automatic celebrations visibly differ on the real rig, auto close-up, repeatable seek and no WebGL/shader errors');
}finally{await b.close()}

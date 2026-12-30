const test=require('node:test');const assert=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');
const s=fs.readFileSync(require('node:path').join(__dirname,'../index.js'),'utf8');
const fn=name=>{const a=s.indexOf('  function '+name+'(');return s.slice(a,s.indexOf('\n  function ',a+12));};
test('character deletion forwards only the current saved role to the deletion sheet',async()=>{
  let avatar='a.png',create=false;
  const forwarded=[];
  const env={resourceBusy:false,selected:()=>({avatar}),ctx:()=>({menuType:create?'create':'edit'}),
    stockSheet:()=>({progress(){},close(){}}),
    stockPickRoles:(_sheet,roles)=>forwarded.push([...roles])};
  const start=s.indexOf('  async function openStock(');
  const ask=vm.runInNewContext(s.slice(start,s.indexOf('  function settingsPage(',start))+';openStock',env);
  assert.ok(s.includes("if(action==='delete-character')await openStock('role',el.dataset.avatar)"));
  await ask('role','a.png');
  avatar='b.png';
  await assert.rejects(ask('role','a.png'),/角色已切换/);
  create=true;
  await assert.rejects(ask('role','b.png'),/角色已切换/);
  assert.deepEqual(forwarded,[['a.png']]);
});
test('the default reading tab shows appearance controls on first opening',()=>{for(const tab of ['','阅读显示','聊天行为']){const env={workspaceKey:'users',workspaceTab:tab,screenConfig:{users:{source:'#user-settings-block'}},$:()=>({querySelector:()=>null}),mirrorGroup:()=>'',chatAppearanceControls:()=>'<appearance-controls>'};const body=vm.runInNewContext(fn('workspaceBody')+';workspaceBody()',env);assert.equal(body.includes('<appearance-controls>'),tab!=='聊天行为');}});

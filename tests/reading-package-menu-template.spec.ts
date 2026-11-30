import{it,expect,vi}from'vitest';import{createApplicationMenu}from'../src/main/menu/createApplicationMenu';
it('a menu opened in a separate native note window cannot send a stale main-workbench save or close the wrong window',()=>{const send=vi.fn(),close=vi.fn(),menu=createApplicationMenu({scope:{projectKey:'path_'+'1'.repeat(24),workspaceId:'ws_main'},focusedViewId:'view_main',available:['file.save']},send,close,()=>false),file=menu[0].submenu as any[];file.find(i=>i.id==='file.save').click();file.at(-1).click();expect(send).not.toHaveBeenCalled();expect(close).not.toHaveBeenCalled();});
it('builds five actual Electron menu sections, native edit roles and bounded scoped actions, never editable script text',()=>{const send=vi.fn(),close=vi.fn(),scope={projectKey:'path_'+'1'.repeat(24),workspaceId:'ws_one'},template=createApplicationMenu({scope,focusedViewId:'view_a',available:['file.save','help.agent']},send,close);expect(template.map(t=>t.label)).toEqual(['文件(&F)','编辑(&E)','视图(&V)','工具(&T)','帮助(&H)']);const file=template[0].submenu as any[],save=file.find(i=>i.id==='file.save'),open=file.find(i=>i.id==='file.open');expect(save.accelerator).toBe('Ctrl+S');save.click();expect(send).toHaveBeenCalledWith({id:'file.save',scope,targetViewId:'view_a'});expect(open.enabled).toBe(false);open.click();expect(send).toHaveBeenCalledOnce();expect((template[1].submenu as any[]).map(i=>i.role).filter(Boolean)).toEqual(['undo','redo','cut','copy','paste','selectAll']);file.at(-1).click();expect(close).toHaveBeenCalledOnce();});

it('routes Help > Check for Updates through the native main window even before a project is ready',()=>{
 const check=vi.fn(),send=vi.fn(),close=vi.fn();
 let focused=false;
 const template=createApplicationMenu(null,send,close,()=>focused,check);
 const help=template.find(item=>item.label==='帮助(&H)')?.submenu as any[];
 const update=help.find(item=>item.id==='help.checkUpdates');
 expect(update).toMatchObject({label:'检查更新…'});
 update.click();expect(check).not.toHaveBeenCalled();
 focused=true;update.click();
 expect(check).toHaveBeenCalledOnce();
 expect(send).not.toHaveBeenCalled();
});

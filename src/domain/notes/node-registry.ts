/** Pure capability descriptions. No renderer, Electron or storage imports.
 * Persisted AST contracts stay versioned; unknown attributes are never dropped
 * merely to make a document editable. Renderer adapters consume these IDs. */
export interface NoteNodeCapability {
 readonly astType:string;
 readonly editorNodes:readonly string[];
 readonly defaultEditorNode:string;
 readonly htmlRequired:boolean;
 readonly textAllowed:boolean;
 readonly attributes:Readonly<Record<string,(value:string,node:Record<string,any>)=>boolean>>;
}
import {isValidEntityId} from '../../shared/domain';
import {CANDIDATE_ATTRIBUTES,CANDIDATE_ATTRIBUTE_KEYS,candidateAttributesValid} from './candidate-attributes';
const marks=['bold','italic','code','strike','underline'] as const;
export const NOTE_MARKS=marks;
const none={};
const definitions=[
 {astType:'doc',editorNodes:['doc'],defaultEditorNode:'doc',htmlRequired:false,textAllowed:false,attributes:none},
 {astType:'paragraph',editorNodes:['paragraph'],defaultEditorNode:'paragraph',htmlRequired:true,textAllowed:false,attributes:none},
 {astType:'heading',editorNodes:['heading'],defaultEditorNode:'heading',htmlRequired:true,textAllowed:false,attributes:none},
 {astType:'text',editorNodes:['text','hardBreak'],defaultEditorNode:'text',htmlRequired:false,textAllowed:true,attributes:{marks:value=>value.split(',').every(m=>(marks as readonly string[]).includes(m))}},
 {astType:'formula',editorNodes:['inlineMath','blockMath'],defaultEditorNode:'inlineMath',htmlRequired:true,textAllowed:true,attributes:{display:value=>value==='inline'||value==='block',source_asset_id:value=>isValidEntityId(value),source_asset_sha256:value=>/^[a-f0-9]{64}$/.test(value),recognizer:value=>value.trim().length>0&&value.length<=200,recognition_verification:value=>value==='unreviewed'}},
 {astType:'image',editorNodes:['assetImage'],defaultEditorNode:'assetImage',htmlRequired:true,textAllowed:false,attributes:{width:value=>/^\d+(?:\.\d+)?$/.test(value)&&Number(value)>0&&Number(value)<=20000,height:value=>/^\d+(?:\.\d+)?$/.test(value)&&Number(value)>0&&Number(value)<=20000,caption:value=>value.length<=500,media_type:value=>value==='image/png'||value==='image/jpeg'}},
 {astType:'bullet_list',editorNodes:['bulletList','orderedList'],defaultEditorNode:'bulletList',htmlRequired:true,textAllowed:false,attributes:{list_kind:value=>value==='ordered',start:(value,node)=>node.attributes?.list_kind==='ordered'&&/^\d+$/.test(value)&&Number.isSafeInteger(Number(value))}},
 {astType:'list_item',editorNodes:['listItem'],defaultEditorNode:'listItem',htmlRequired:true,textAllowed:false,attributes:none},
 {astType:'blockquote',editorNodes:['blockquote','aiCandidate'],defaultEditorNode:'blockquote',htmlRequired:true,textAllowed:false,attributes:CANDIDATE_ATTRIBUTES},
 {astType:'code_block',editorNodes:['codeBlock'],defaultEditorNode:'codeBlock',htmlRequired:true,textAllowed:false,attributes:{language:()=>true}},
 {astType:'evidence_ref',editorNodes:['evidenceRef'],defaultEditorNode:'evidenceRef',htmlRequired:true,textAllowed:true,attributes:none},
 {astType:'link',editorNodes:[],defaultEditorNode:'text',htmlRequired:false,textAllowed:false,attributes:{marks:value=>value.split(',').every(m=>(marks as readonly string[]).includes(m))}},
] as const satisfies readonly NoteNodeCapability[];
export const NOTE_NODE_CAPABILITIES:readonly NoteNodeCapability[]=Object.freeze(definitions.map((c):NoteNodeCapability=>Object.freeze({...c,editorNodes:Object.freeze(c.editorNodes),attributes:Object.freeze(c.attributes) as NoteNodeCapability['attributes']})));

export const AST_NODE_TYPES=Object.freeze(definitions.map(c=>c.astType));
export const PM_TO_AST:Readonly<Record<string,string>>=Object.freeze(Object.fromEntries(NOTE_NODE_CAPABILITIES.flatMap(c=>c.editorNodes.map(name=>[name,c.astType]))));
export const AST_TO_PM:Readonly<Record<string,string>>=Object.freeze(Object.fromEntries(NOTE_NODE_CAPABILITIES.map(c=>[c.astType,c.defaultEditorNode])));
const byAst=new Map(NOTE_NODE_CAPABILITIES.map(c=>[c.astType,c]));
export const IMAGE_ATTRIBUTE_KEYS=Object.freeze(Object.keys(byAst.get('image')!.attributes));
export const FORMULA_METADATA_KEYS=Object.freeze(Object.keys(byAst.get('formula')!.attributes).filter(key=>key!=='display'));

/** Keep the entire document protected if editing would erase unknown metadata. */
export function hasProtectedNoteContent(raw:unknown,depth=0):boolean{
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||depth>64)return true;
 const node=raw as Record<string,any>,capability=byAst.get(node.node_type);
 if(!capability||node.text!==undefined&&!capability.textAllowed)return true;
 if(['formula','image','evidence_ref','text'].includes(node.node_type)&&node.children!==undefined)return true;
 if(node.attributes!==undefined){
  if(!node.attributes||typeof node.attributes!=='object'||Array.isArray(node.attributes))return true;
  for(const [key,value]of Object.entries(node.attributes)){
   const allowed=Object.hasOwn(capability.attributes,key)?capability.attributes[key]:undefined;
   if(typeof value!=='string'||!allowed||!allowed(value,node))return true;
  }
  if(node.node_type==='formula'&&FORMULA_METADATA_KEYS.some(key=>Object.hasOwn(node.attributes,key))&&FORMULA_METADATA_KEYS.some(key=>!Object.hasOwn(node.attributes,key)))return true;
  if(node.node_type==='blockquote'&&CANDIDATE_ATTRIBUTE_KEYS.some(key=>Object.hasOwn(node.attributes,key))&&!candidateAttributesValid(node.attributes))return true;
 }
 if(node.node_type==='link'&&(!Array.isArray(node.children)||node.children.length!==1||node.children[0]?.node_type!=='text'))return true;
 if(node.children!==undefined&&!Array.isArray(node.children))return true;
 return(node.children??[]).some((child:unknown)=>hasProtectedNoteContent(child,depth+1));
}

export function isEditableNoteTree(raw:unknown,depth=0):boolean{
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||depth>64)return false;
 const node=raw as {type?:string;content?:unknown[]};
 return typeof node.type==='string'&&Object.hasOwn(PM_TO_AST,node.type)&&
  (node.content===undefined||Array.isArray(node.content)&&node.content.every(child=>isEditableNoteTree(child,depth+1)));
}

/** Only an explicit, complete formula paste is converted. Ordinary prose and
 * currency retain normal paste semantics; no clipboard polling is involved. */
export function parseNoteFormulaPaste(text:string):{latex:string;display:'inline'|'block'}|null{
 if(text.length>20016)return null;
 const input=text.trim(),block=input.match(/^\$\$([\s\S]+)\$\$$/),inline=input.match(/^\$([^$\r\n]+)\$$/),texInline=input.match(/^\\\(([\s\S]+)\\\)$/),texBlock=input.match(/^\\\[([\s\S]+)\\\]$/);
 const match=block??inline??texInline??texBlock;if(!match)return null;
 const latex=match[1].trim();
 if(!latex||latex.length>20000||inline&&/^\d+(?:[.,]\d+)?$/.test(latex))return null;
 return{latex,display:block||texBlock?'block':'inline'};
}

/** Structural schema check used at editor startup and by round-trip tests.
 * doc/text are intrinsic nodes; they do not need their own toolbar buttons. */
export function assertNoteEditorSchema(schema:{nodes:Record<string,{spec:any}>},capabilities:readonly NoteNodeCapability[]=NOTE_NODE_CAPABILITIES):void{
 const types=new Set<string>(),editorNames=new Set<string>();
 for(const capability of capabilities){
  if(types.has(capability.astType))throw Error('NOTE_CAPABILITY_DUPLICATE: '+capability.astType);
  types.add(capability.astType);
  for(const name of capability.editorNodes){
   if(editorNames.has(name))throw Error('NOTE_CAPABILITY_DUPLICATE_EDITOR: '+name);
   editorNames.add(name);
   const spec=schema.nodes[name]?.spec;
   if(!spec)throw Error('NOTE_CAPABILITY_MISSING_NODE: '+capability.astType+' / '+name);
   if(capability.htmlRequired&&(typeof spec.toDOM!=='function'||!Array.isArray(spec.parseDOM)||!spec.parseDOM.length))
    throw Error('NOTE_CAPABILITY_HTML_MISSING: '+capability.astType+' / '+name);
  }
 }
}

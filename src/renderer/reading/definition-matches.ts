import type {SymbolRecord} from '../../shared/symbol-review-api';import type {PaperAsset} from '../../shared/workspace-api';import {SourceAnchorSchema} from '../../shared/evidence-api';
const subscripts = new Map(Object.entries({
 '0':'₀','1':'₁','2':'₂','3':'₃','4':'₄','5':'₅','6':'₆','7':'₇','8':'₈','9':'₉',
 a:'ₐ',e:'ₑ',h:'ₕ',i:'ᵢ',j:'ⱼ',k:'ₖ',l:'ₗ',m:'ₘ',n:'ₙ',o:'ₒ',p:'ₚ',r:'ᵣ',s:'ₛ',t:'ₜ',u:'ᵤ',v:'ᵥ',x:'ₓ',
}));
const plainSubscript = new Map(Array.from(subscripts,([plain,glyph])=>[glyph,plain]));
const identifier=(s:string)=>plainSubscript.has(s)||/[\p{Script=Latin}\p{Script=Greek}\p{N}\p{M}_]/u.test(s);
const greek:Record<string,string[]>={alpha:['α'],beta:['β'],gamma:['γ'],Gamma:['Γ'],delta:['δ'],Delta:['Δ'],epsilon:['ε','ϵ'],varepsilon:['ε','ϵ'],zeta:['ζ'],eta:['η'],theta:['θ','ϑ'],vartheta:['θ','ϑ'],Theta:['Θ'],iota:['ι'],kappa:['κ'],lambda:['λ'],Lambda:['Λ'],mu:['μ','µ'],nu:['ν'],xi:['ξ'],Xi:['Ξ'],pi:['π'],Pi:['Π'],rho:['ρ'],sigma:['σ'],Sigma:['Σ'],tau:['τ'],upsilon:['υ'],Upsilon:['Υ'],phi:['φ','ϕ'],varphi:['φ','ϕ'],Phi:['Φ'],chi:['χ'],psi:['ψ'],Psi:['Ψ'],omega:['ω'],Omega:['Ω']};
const simpleGreek=(text:string)=>{
 const command=text.match(/^\\([a-zA-Z]+)$/);
 return command?greek[command[1]]??[]:[];
};
function aliases(notation:string){
 const plain=notation.trim().replace(/^\$([^$]+)\$$/,'$1').trim();
 const result=new Set([notation,plain,...simpleGreek(plain)]);
 // Keep both recorded notation and PDF offsets intact. Only these simple
 // display variants can be matched without inferring formula equivalence.
 const tex=plain.match(/^(\\[a-zA-Z]+|\p{L})_(?:\{([a-z0-9]+)\}|([a-z0-9]))$/u);
 const [base,...tail]=plain;
 const unicodeIndex=tail.length&&tail.every(char=>plainSubscript.has(char))
  ?tail.map(char=>plainSubscript.get(char)!).join(''):'';
 const head=tex?.[1]??(unicodeIndex&&/\p{L}/u.test(base??'')?base:'');
 const index=tex?.[2]??tex?.[3]??unicodeIndex;
 if(head&&index){
  const glyphs=Array.from(index,char=>subscripts.get(char));
  for(const value of [head,...simpleGreek(head)]){
   result.add(value+'_{'+index+'}');
   if(index.length===1)result.add(value+'_'+index);
   if(glyphs.every(Boolean))result.add(value+glyphs.join(''));
  }
 }
 return [...result];
}
export function definitionsForPaper(records:readonly SymbolRecord[],paper:PaperAsset):SymbolRecord[]{return records.filter(r=>{const a=SourceAnchorSchema.safeParse(r.anchor);return r.paperVersionId===paper.paperVersionId&&a.success&&a.data.paper_version_id===paper.paperVersionId&&a.data.asset_sha256===paper.sha256&&a.data.page_index<paper.pageCount;});}
function occurrence(text:string,term:string,offset:number|null){if(!term||term.length>200)return false;if(offset===null&&/^\p{Script=Han}$/u.test(term))return text===term;for(let at=text.indexOf(term);at>=0;at=text.indexOf(term,at+term.length)){const end=at+term.length;if(offset!==null&&(offset<at||offset>end))continue;if(identifier(term[0])&&identifier(text[at-1]??'')||identifier(term.at(-1)!)&&identifier(text[end]??''))continue;return true;}return false;}
/** Exact recorded notation/alias only. No stemming, cross-paper equivalence,
 * generated translation or deduction from prose. UTF16 offsets follow DOM Range. */
export function definitionsAtText(records:readonly SymbolRecord[],text:string,offset:number|null):SymbolRecord[]{if(text.length>8000||offset!==null&&(!Number.isInteger(offset)||offset<0||offset>text.length))return[];return records.filter(r=>[...aliases(r.notation),...(r.personalNotation?aliases(r.personalNotation):[])].some(term=>occurrence(text,term,offset)));}
export function pdfTextAtPointer(container:HTMLElement,x:number,y:number):{text:string;offset:number;pageIndex:number}|null{
 const doc=container.ownerDocument as Document&{caretRangeFromPoint?:(x:number,y:number)=>Range|null;caretPositionFromPoint?:(x:number,y:number)=>{offsetNode:Node;offset:number}|null};
 let node:Node|undefined,offset:number|undefined;const p=doc.caretPositionFromPoint?.(x,y);if(p){node=p.offsetNode;offset=p.offset;}else{const r=doc.caretRangeFromPoint?.(x,y);node=r?.startContainer;offset=r?.startOffset;}
 if(!node||node.nodeType!==3||offset===undefined||!container.contains(node))return null;const element=node.parentElement;if(!element?.closest('.pdf-tool-text-host')||element.closest('[aria-hidden="true"]'))return null;const page=element.closest<HTMLElement>('[data-slot-page]'),pageIndex=Number(page?.dataset.slotPage);if(!page||!Number.isSafeInteger(pageIndex)||pageIndex<0)return null;return{text:node.textContent??'',offset,pageIndex};
}

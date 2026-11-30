/** Fixed, local presentation script. Never edits the canonical note or interprets its claims. */
export const TEXT_NAVIGATION_SCRIPT=String.raw`
(()=>{
 'use strict';
 const main=document.getElementById('pb-reader-main'),toc=document.getElementById('pb-reader-toc'),search=document.getElementById('pb-reader-search');
 if(!main||!toc||!search)return;
 const group=document.createElement('div'),title=document.createElement('strong');
 group.className='text-line-toc';group.setAttribute('role','group');group.setAttribute('aria-label','笔记文本小节');title.textContent='文本小节（按已有标记）';group.append(title);
 let count=0;
 function labelFor(value){
  const text=value.trim();
  if(!text)return null;
  const field=text.match(/^([\u4e00-\u9fffA-Za-z][\u4e00-\u9fffA-Za-z0-9 -]{1,15})[：:]\s*\S/);
  if(field&&!/^第\s*\d/.test(field[1])&&!['来源','文献','整理','注'].includes(field[1].trim()))return field[1].trim();
  if(text.length>80)return null;
  if(/^(?:\d{1,2}[.、)）]\s+|[一二三四五六七八九十百]{1,3}[、.）]\s*)\S/.test(text)&&!/[。！？.!?；;]$/.test(text))return text;
  if(/^第\s*\d{1,3}\s*(?:[–—-]\s*\d{1,3}\s*)?页\s*[｜|·]\s*\S/.test(text))return text;
  return null;
 }
 for(const paragraph of main.querySelectorAll('.section-content > p')){
  if(count>=200)break;
  const children=[...paragraph.childNodes];
  // Inline formatting, literal HTML spans, citations and code retain their own structure.
  if(children.some(n=>n.nodeType!==3&&n.nodeName!=='BR'))continue;
  const lines=[];let nodes=[];
  for(const node of children){if(node.nodeName==='BR'){lines.push({nodes,br:node});nodes=[];}else nodes.push(node);}
  lines.push({nodes,br:null});
  if(!lines.some(line=>labelFor(line.nodes.map(n=>n.textContent).join(''))))continue;
  paragraph.replaceChildren();
  for(const line of lines){
   const label=count<200?labelFor(line.nodes.map(n=>n.textContent).join('')):null;
   if(label){
    const span=document.createElement('span'),link=document.createElement('a');span.id='pb-text-section-'+count++;span.className='reader-text-anchor';span.append(...line.nodes);paragraph.append(span);
    link.href='#'+span.id;link.textContent=label;link.dataset.textSection='true';
    link.addEventListener('click',()=>{search.value='';search.dispatchEvent(new Event('input'));const section=span.closest('details');if(section)section.open=true;});group.append(link);
   }else paragraph.append(...line.nodes);
   if(line.br)paragraph.append(line.br);
  }
 }
 if(count){group.dataset.sectionCount=String(count);toc.append(group);}
})();
`;

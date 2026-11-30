import type {Entity} from '../store/VaultStore';
import {StoreError} from '../store/storage-io';
import {CITATION_KEY_CONFLICT,foldCitationKey} from '../../shared/citation-key';

const effectiveKey=(paper:Entity):string=>paper.bibliography_details?.citation_key??paper.id;

/** All lifecycle states reserve their keys, so recycling does not break restoration. */
export function citationKeyWarning(paper:Entity,entities:Readonly<Record<string,Entity>>):string|undefined {
 const key=effectiveKey(paper),identity=foldCitationKey(key);
 const others=Object.values(entities).filter(item=>item.entity_type==='paper'&&item.id!==paper.id&&foldCitationKey(effectiveKey(item))===identity);
 if(!others.length)return undefined;
 const labels=others.slice(0,3).map(item=>'《'+String(item.title??item.id).slice(0,80)+'》'+(item.lifecycle==='deleted'?'（回收站）':''));
 return '引用键「'+key+'」与'+labels.join('、')+(others.length>3?'等'+others.length+'篇论文':'')+'重复（字母大小写差异也视为重复）。请修改当前引用键后再保存或导出；原记录和输入保持。';
}

/** Called inside the existing writer after revision/idempotency validation.
 * Only newly assigned/changed keys are rejected. Old ambiguous libraries remain
 * readable, and unrelated edits may proceed while the reader explicitly repairs keys.
 * Validate the final batch, allowing an atomic swap of two otherwise unique keys.
 */
export function assertCitationKeyChanges(changes:readonly Entity[],previous:Readonly<Record<string,Entity>>,combined:Readonly<Record<string,Entity>>):void {
 const changed=changes.filter(item=>item.entity_type==='paper'&&(!previous[item.id]||effectiveKey(item)!==effectiveKey(previous[item.id])));
 if(!changed.length)return;
 const owners=new Map<string,string>();
 const collisions=new Set<string>();
 for(const item of Object.values(combined)){
  if(item.entity_type!=='paper')continue;
  const identity=foldCitationKey(effectiveKey(item)),owner=owners.get(identity);
  if(owner!==undefined&&owner!==item.id)collisions.add(identity);
  else owners.set(identity,item.id);
 }
 for(const item of changed)if(collisions.has(foldCitationKey(effectiveKey(item))))throw new StoreError(CITATION_KEY_CONFLICT);
}

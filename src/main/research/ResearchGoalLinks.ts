import type{Entity}from'../store/VaultStore';import{StoreError}from'../store/storage-io';
/** The same read-only relation guard is used on saves and on every package commit. */
export function assertResearchGoalLinks(entities:Record<string,Entity>,validate:(v:unknown)=>boolean):void{
 const memberships=new Set<string>();
 const fail=()=>{throw new StoreError('RESEARCH_RELATION_READ_ONLY');};
 const target=(id:unknown,type:string):Entity=>{const e=typeof id==='string'?entities[id]:null;if(!e||e.entity_type!==type||e.lifecycle!=='active'||!validate(e))return fail();return e;};
 for(const e of Object.values(entities)){
  if(!['dossier','goal','membership'].includes(e.entity_type))continue;
  if(!validate(e))throw new StoreError('RESEARCH_FUTURE_READ_ONLY');
  if(e.lifecycle!=='active')continue;
  if(e.entity_type==='goal')for(const id of e.dossier_ids??[])target(id,'dossier');
  if(e.entity_type==='membership'){
   const dossier=target(e.dossier_id,'dossier'),goal=target(e.goal_id,'goal'),paper=target(e.paper_id,'paper');
   if(!(goal.dossier_ids??[]).includes(dossier.id))fail();
   if(e.paper_version_id!==undefined){const version=target(e.paper_version_id,'paper_version'),asset=target(version.asset_id,'asset');if(version.paper_id!==paper.id||!/^[a-f0-9]{64}$/.test(asset.sha256))fail();
    const key=JSON.stringify([dossier.id,goal.id,version.id]);if(memberships.has(key))fail();memberships.add(key);
    if(e.membership_state==='excluded'&&(typeof e.exclusion_reason!=='string'||!e.exclusion_reason.trim()))fail();
   }
  }
 }
}

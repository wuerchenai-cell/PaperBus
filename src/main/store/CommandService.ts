import {assertCitationKeyChanges} from '../bibliography/CitationKeys';
import {assertNoteLinkTargets} from '../../domain/notes/note-cross-links';
import {assertAnnotationLinks} from '../annotations/AnnotationLinks';
import {assertPdfAnnotationBirth} from '../annotations/PdfAnnotationProvenance';
import {assertPackageImportLinks,assertPackageImportSources} from '../reading-packages/ReadingPackageImportJournal';
import {ReadingPackageImportRecordSchema} from '../../shared/package-import-api';
import {assertReadingPackageLinks} from '../reading-packages/ReadingPackageLinks';
import{assertManualAnswerBirth}from'../ai/ManualAnswerProvenance';
import{assetEntityLocation}from'./asset-location';
import {isDeepStrictEqual} from 'node:util';
import {assertNoteCopyHistory} from '../notes/NoteCopyHistory';
import { randomUUID } from 'node:crypto';
import { checkCommandEnvelope, isValidEntityId, type CommandEnvelope, type CommandReceipt, type CommandStatus } from '../../shared/domain';
import { VaultStore, type Entity, type Snapshot } from './VaultStore';
import { digest, encode,checkedPath } from './storage-io';
import{readBoundedFile}from'./bounded-file';import{assertAiMapHistory}from'../maps/AiMapHistory';
import { entityValidator } from './EntityValidator';
import {assertParseTextSnapshot,assertParseRevisionLinks} from '../parse/ParseTextSnapshot';

export interface PutEntities extends CommandEnvelope { type: 'put_entities'; origin: 'local_user'; entities: Entity[] }
type CommandGuard = (snapshot: Snapshot) => Promise<{ status: 'conflict' | 'permission_denied' | 'invalid_input' | 'failed'; code: string } | null>;

export class CommandService {
  private readonly vault: VaultStore;
  private readonly validateEntity: (value: unknown) => boolean;
  constructor(vault: VaultStore, schema: Record<string, unknown>) { this.vault = vault; this.validateEntity = entityValidator(schema); }

  async execute(input: PutEntities): Promise<CommandReceipt> {
    return this.executeCommand(input);
  }

  /** Main-process capability only; the guard is supplied by trusted code, never command JSON. */
  async executeGuarded(input: PutEntities, guard: CommandGuard): Promise<CommandReceipt> {
    return this.executeCommand(input, guard);
  }

  private async executeCommand(input: PutEntities, guard?: CommandGuard): Promise<CommandReceipt> {
    const base_revision = input?.base_revision;
    const idempotency_key = input?.idempotency_key;
    let affected: string[] = [];
    const reply = (status: CommandStatus, code: string | null, commit_id: string | null = null): CommandReceipt => ({
      base_revision, idempotency_key,
      status, commit_id, affected_entity_ids: status === 'applied' ? [...affected] : [],
      next_action: status === 'applied' ? '从已提交修订刷新视图。' : code === 'CANONICAL_FORMAT_READ_ONLY' ? '项目包含当前版本无法识别的资料格式，已停止规范写入；原资料和本地编辑保持。请使用兼容的软件版本核对，勿手动修改项目文件。' : code === 'WRITER_BUSY' ? '保留编辑，等待原写入者结束；确认其停止前不要移除锁。' : '保留编辑，检查当前修订后使用相同幂等键重试；冲突须人工合并。',
      error_code: code,
    });
    try {
      if (!input || !checkCommandEnvelope(input).ok) return reply('invalid_input', 'INVALID_ENVELOPE');
      if (input.origin !== 'local_user') return reply('permission_denied', 'LOCAL_USER_ONLY');
      if (input.type !== 'put_entities') return reply('unsupported', 'UNSUPPORTED_COMMAND');
      if (Object.keys(input).some(key => !['type', 'origin', 'entities', 'base_revision', 'idempotency_key'].includes(key))) return reply('invalid_input', 'UNKNOWN_COMMAND_FIELD');
      if (!Array.isArray(input.entities) || input.entities.length === 0 || input.entities.length > 500 || Buffer.byteLength(encode(input)) > 8 * 1024 * 1024) return reply('invalid_input', 'INVALID_ENTITIES');
      const entities = JSON.parse(JSON.stringify(input.entities)) as Entity[];
      if (entities.some(entity => !this.validateEntity(entity) || !isValidEntityId(entity.id)) || new Set(entities.map(entity => entity.id)).size !== entities.length) return reply('invalid_input', 'ENTITY_SCHEMA');
      try{for(const entity of entities)assertParseTextSnapshot(entity);}catch(error){return reply('invalid_input',(error as{code?:string}).code??'PARSE_TEXT_SNAPSHOT_INVALID');}
      affected = entities.map(entity => entity.id);
      const fingerprint = digest(encode({ type: input.type, origin: input.origin, entities }));
      return await this.vault.withWriter(async () => {
        const snapshot = await this.vault.readSnapshot();
        if (snapshot.recovered) return reply('failed', 'RECOVERY_REVIEW_REQUIRED');
        // Recheck the current authoritative state while holding the writer,
        // including requests that were queued before a format change.
        if (Object.values(snapshot.entities).some(entity => !this.validateEntity(entity))) {
          return reply('failed', 'CANONICAL_FORMAT_READ_ONLY');
        }
        const known = Object.prototype.hasOwnProperty.call(snapshot.commit.ledger, idempotency_key) ? snapshot.commit.ledger[idempotency_key] : undefined;
        if (known) return known.fingerprint === fingerprint ? structuredClone(known.receipt) : reply('conflict', 'IDEMPOTENCY_REUSE');
        if (base_revision !== snapshot.revision) return reply('conflict', 'STALE_REVISION');
        for (const entity of entities) {
          const prior = snapshot.entities[entity.id];
          if (prior && prior.entity_type !== entity.entity_type) return reply('conflict', 'ENTITY_TYPE_CHANGE');
          if (entity.revision !== (prior ? prior.revision + 1 : 1) || prior && prior.created_at !== entity.created_at) return reply('conflict', 'ENTITY_REVISION');
          if(prior&&!isDeepStrictEqual(prior.package_import,entity.package_import))return reply('invalid_input','IMMUTABLE_PACKAGE_ORIGIN');
          if(prior&&entity.entity_type==='reading_package_import'&&['package_id','request_id','preview_id','expected_project_revision','content_fingerprint','manifest_sha256','source_bundle_id','source_bundle_revision','verification','source_kind','markdown_adapter','files','papers','outputs','counts'].some(key=>!isDeepStrictEqual(prior[key],entity[key])))return reply('invalid_input','IMMUTABLE_PACKAGE_IMPORT');
          if(prior&&entity.entity_type==='note'&&!isDeepStrictEqual(prior.manual_answer,entity.manual_answer))return reply('invalid_input','IMMUTABLE_MANUAL_ANSWER');
          if(!prior&&entity.entity_type==='note'&&entity.manual_answer)await assertManualAnswerBirth(entity,snapshot,async name=>readBoundedFile(await checkedPath(this.vault.root,name),128*1024*1024));
          if(prior&&entity.entity_type==='note'&&!isDeepStrictEqual(prior.copied_from,entity.copied_from))return reply('invalid_input','IMMUTABLE_NOTE_COPY_ORIGIN');
          if(!prior&&entity.entity_type==='note'&&entity.copied_from){
            if(entity.copied_from.source_commit_id!==snapshot.commit_id||entity.note_scope!=='standalone'||entity.lifecycle!=='active')return reply('invalid_input','NOTE_COPY_ORIGIN_NOT_CURRENT');
            await assertNoteCopyHistory(entity,snapshot,async name=>readBoundedFile(await checkedPath(this.vault.root,name),32*1024*1024));
          }
          if(prior?.entity_type==='paper_map'&&prior.graph?.version===3&&['graph','title','package_import','paper_bindings','paper_version_id','asset_sha256','creation_request_id','registration_fingerprint','last_request_id'].some(key=>!isDeepStrictEqual(prior[key],entity[key])))return reply('invalid_input','IMMUTABLE_PACKAGE_MAP');
          if(prior?.entity_type==='paper_map'&&(prior.ai_from||prior.graph?.version===2)&&['graph','title','ai_from','source_kind','verification','creation_request_id','registration_fingerprint','paper_version_id','asset_sha256'].some(key=>encode(prior[key])!==encode(entity[key])))return reply('invalid_input','IMMUTABLE_AI_MAP');
          if(!prior&&entity.entity_type==='paper_map'&&entity.ai_from)await assertAiMapHistory(entity,snapshot.commit_id,async name=>readBoundedFile(await checkedPath(this.vault.root,name),name.startsWith('assets/')?50*1024*1024:32*1024*1024),snapshot);
          if (prior && entity.entity_type === 'paper_map' && (prior.generated_from || entity.generated_from) && ['generated_from','creation_request_id','registration_fingerprint','paper_version_id','asset_sha256'].some(key=>encode(prior[key])!==encode(entity[key]))) return reply('invalid_input', 'IMMUTABLE_MAP_GENERATION');
          if (entity.entity_type === 'asset' && (!assetEntityLocation(entity) || prior && (prior.sha256 !== entity.sha256 || assetEntityLocation(prior)!==assetEntityLocation(entity) || prior.byte_size!==entity.byte_size || prior.media_type!==entity.media_type))) return reply('invalid_input', 'IMMUTABLE_ASSET_ID');
        }
        if(entities.some(e=>e.entity_type==='annotation'&&e.pdf_origin&&!snapshot.entities[e.id])){
          try{await assertPdfAnnotationBirth(entities,snapshot.entities,async asset=>{
            const location=assetEntityLocation(asset);if(!location)throw new Error('Invalid PDF asset location');
            return readBoundedFile(await checkedPath(this.vault.root,location),256*1024*1024,asset.byte_size);
          });}catch(error){return reply('invalid_input',(error as{code?:string}).code??'ANNOTATION_PDF_SOURCE_UNAVAILABLE');}
        }
        if(entities.some(e=>['parse_revision','paper','paper_version','asset'].includes(e.entity_type))){try{assertParseRevisionLinks({...snapshot.entities,...Object.fromEntries(entities.map(e=>[e.id,e]))});}catch(error){return reply('invalid_input',(error as{code?:string}).code??'PARSE_SOURCE_MISMATCH');}}
        try{assertReadingPackageLinks({...snapshot.entities,...Object.fromEntries(entities.map(e=>[e.id,e]))});}catch(error){return reply('invalid_input',(error as {code?:string}).code??'INVALID_PACKAGE_RECORD');}
        const combined={...snapshot.entities,...Object.fromEntries(entities.map(e=>[e.id,e]))};
        try{assertNoteLinkTargets(entities,combined);}catch(error){return reply('invalid_input',(error as{code?:string}).code??'NOTE_LINK_TARGET');}
        try{assertAnnotationLinks(combined,snapshot.entities);}catch(error){return reply('invalid_input',(error as{code?:string}).code??'ANNOTATION_INVALID');}
        try{assertPackageImportLinks(combined);for(const e of entities)if(e.entity_type==='reading_package_import'&&!snapshot.entities[e.id])await assertPackageImportSources(ReadingPackageImportRecordSchema.parse(e),combined,async name=>readBoundedFile(await checkedPath(this.vault.root,name),50*1024*1024));}catch(error){return reply('invalid_input',(error as {code?:string}).code??'PACKAGE_IMPORT_PROVENANCE_INVALID');}
        try{assertCitationKeyChanges(entities,snapshot.entities,combined);}catch(error){return reply('invalid_input',(error as{code?:string}).code??'BIBLIOGRAPHY_CITATION_KEY_CONFLICT');}
        if (guard) {
          const rejection = await guard(snapshot);
          if (rejection) return reply(rejection.status, rejection.code);
        }
        const receipt = reply('applied', null, 'c_' + randomUUID().replace(/-/g, ''));
        await this.vault.commitFromCommand(snapshot, entities, idempotency_key, fingerprint, receipt);
        return receipt;
      });
    } catch (error) {
      return reply('failed', (error as { code?: string }).code || 'WRITE_FAILED');
    }
  }
}

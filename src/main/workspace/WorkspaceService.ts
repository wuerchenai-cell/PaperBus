import { readFile } from "node:fs/promises";
import {isCanonicalTimestamp} from '../../shared/canonical-timestamp';
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import path from "node:path";
import type { EvidenceAnchor } from "../../shared/domain";
import { isValidEntityId } from "../../shared/domain";
import type {
  NoteRecord,
  PaperAsset,
  SaveNoteInput,
  SaveNoteResult,
  WorkspaceSnapshot,
} from "../../shared/workspace-api";
import { VaultStore, type Entity, type Snapshot } from "../store/VaultStore";
import { CommandService } from "../store/CommandService";
import { entityValidator } from "../store/EntityValidator";
import { AssetStore } from "../store/AssetStore";
import {assetEntityLocation} from "../store/asset-location";
import {readBoundedFile} from "../store/bounded-file";
import {
  atomic,
  checkedPath,
  digest,
  encode,
  StoreError,
} from "../store/storage-io";
import { PdfImportService } from "../import/PdfImportService";
import { resolveAnchor } from "../../domain/evidence/AnchorService";
import {CaptureEvidenceSchema,type CaptureEvidenceInput,type CaptureEvidenceResult,type EvidenceRecord} from '../../shared/evidence-api';
import {assertJson} from '../../shared/workspace';
import type {WriteAssetResult} from '../../shared/note-image-api';
import {ImportPaperVersionSchema} from '../../shared/paper-version-api';

import{inspectImageHeader,prepareImageDocument,type ImageDecoder}from'../import/ImageDocumentAdapter';
import{readDocumentSource}from'../import/read-source-file';
import{decodeTextSource,prepareTextDocument,type TextPdfRenderer}from'../import/TextDocumentAdapter';
import{inspectDocxSource,prepareDocxDocument}from'../import/DocxDocumentAdapter';
import type{DocxPdfRenderer}from'../import/DocxTypes';
import{decodeMarkdownSource,prepareMarkdownDocument}from'../import/MarkdownDocumentAdapter';
import{paperSourceInfo,checkedSourceProvenance}from'./SourceProvenance';
import{OriginalSourceRequestSchema}from'../../shared/source-api';
import {readWriterRecovery,recoverWriter} from './WriterRecovery';
import {NoteHistoryService} from '../notes/NoteHistoryService';
import {FormulaOcrService} from '../formulas/FormulaOcrService';
import {localFormulaRunner} from '../formulas/LocalFormulaProcess';
const header = (type: string, id: string) => ({
  schema_version: "1.0",
  entity_type: type,
  id,
  revision: 1,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
  lifecycle: "active",
});
const headerEntity=header;
const toPaper = (
  version: Entity,
  entities: Record<string, Entity>,
): PaperAsset => {
  const asset = entities[version.asset_id];
  if (!asset || asset.entity_type !== "asset")
    throw new StoreError("MISSING_PAPER_ASSET");
  return {
    paperId: version.paper_id,
    paperVersionId: version.id,
    assetId: asset.id,
    sha256: asset.sha256,
    fileName: version.source_provenance?.original_filename??version.original_filename??asset.original_filename,
    ...(version.source_provenance?{source:paperSourceInfo(version,entities)}:{}),
    pageCount: version.page_count,
  };
};
import {NoteConnectionsService} from '../notes/NoteConnectionsService';
export class WorkspaceService {
  listNoteConnections(raw:unknown){return new NoteConnectionsService(this.vault).list(raw);}
  resolveNoteConnection(raw:unknown){return new NoteConnectionsService(this.vault).resolve(raw);}
  private queue: Promise<unknown> = Promise.resolve();
  private readonly commands: CommandService;
  private readonly validate: (value: unknown) => boolean;
  private constructor(
    private readonly vault: VaultStore,
    schema: Record<string, unknown>,
    private readonly options:{formulaResourcesDir?:string;formulaScratchDir?:string;decodeImage?:ImageDecoder;renderTextPdf?:TextPdfRenderer;renderMarkdownPdf?:TextPdfRenderer;renderDocxPdf?:DocxPdfRenderer}={},
  ) {
    this.commands = new CommandService(vault, schema);
    this.validate = entityValidator(schema);
  }
  static async open(root: string, schema: Record<string, unknown>,options:{formulaResourcesDir?:string;formulaScratchDir?:string;decodeImage?:ImageDecoder;renderTextPdf?:TextPdfRenderer;renderMarkdownPdf?:TextPdfRenderer;renderDocxPdf?:DocxPdfRenderer}={}) {
    return new WorkspaceService(await VaultStore.open(root), schema,options);
  }
  private serial<T>(job: () => Promise<T>): Promise<T> {
    const current = this.queue.then(job);
    this.queue = current.catch(() => undefined);
    return current;
  }
  readWriterRecovery(){return readWriterRecovery(this.vault);}
  private formulaOcr?:FormulaOcrService;
  private formulaService(){return this.formulaOcr??=new FormulaOcrService(id=>this.readAsset(id),this.options.formulaResourcesDir?localFormulaRunner(this.options.formulaResourcesDir,this.options.formulaScratchDir??path.join(this.vault.root,'index/formula-tmp')):async()=>{throw new StoreError('FORMULA_COMPONENT_UNAVAILABLE');});}
  recognizeFormula(raw:unknown,owner='main'){return this.formulaService().recognize(raw,owner);}
  cancelFormulaRecognition(raw:unknown,owner='main'){return this.formulaService().cancel(raw,owner);}
  cancelFormulaRecognitionOwner(owner?:string){this.formulaOcr?.cancelOwner(owner);}
  private noteHistory?:NoteHistoryService;
  listNoteHistory(raw:unknown){return(this.noteHistory??=new NoteHistoryService(this.vault)).list(raw);}
  readNoteHistory(raw:unknown){return(this.noteHistory??=new NoteHistoryService(this.vault)).read(raw);}
  recoverWriter(raw:unknown){return recoverWriter(this.vault,raw);}
  async snapshot(): Promise<WorkspaceSnapshot> {
    const state = await this.vault.readSnapshot();
    const unsupportedEntityIds: string[] = [];
    const invalidTimestampEntityIds: string[] = [];
    const readable: Entity[] = [];
    for (const entity of Object.values(state.entities)) {
      if (['created_at','updated_at'].some(key=>Object.hasOwn(entity,key)&&!isCanonicalTimestamp(entity[key]))) {
        invalidTimestampEntityIds.push(entity.id);
      }
      if (this.validate(entity)) {
        readable.push(entity);
        continue;
      }
      unsupportedEntityIds.push(entity.id);
      if (this.readableLegacyTimestampHeader(entity)) readable.push(entity);
    }
    return {
      ...(unsupportedEntityIds.length?{compatibility:{readOnly:true as const,code:'CANONICAL_FORMAT_READ_ONLY' as const,unsupportedEntityIds,...(invalidTimestampEntityIds.length?{invalidTimestampEntityIds}:{})}}:{}),
      revision: state.revision,
      recovered: state.recovered,
      notes: readable.filter(
        (e) => e.entity_type === "note" && e.lifecycle === "active",
      ) as NoteRecord[],
      papers: readable
        .filter(
          (e) => e.entity_type === "paper_version" && e.lifecycle === "active",
        )
        .map((e) => toPaper(e, state.entities)),
    };
  }
  /** Read-only projection only: validate the rest of a known entity shape
   * without silently rewriting legacy header dates. Commands still use the
   * strict validator and reject every write to this incompatible snapshot. */
  private readableLegacyTimestampHeader(entity:Entity):boolean{
    const dates=[entity.created_at,entity.updated_at];
    if(!dates.every(v=>typeof v==='string'&&Number.isFinite(Date.parse(v)))||dates.every(isCanonicalTimestamp))return false;
    const validationOnlyDate='2000-01-01T00:00:00.000Z';
    return this.validate({...entity,created_at:validationOnlyDate,updated_at:validationOnlyDate});
  }
  async saveNote(input: SaveNoteInput): Promise<SaveNoteResult> {
    // Capture before queueing: UI edits after a click must not mutate the in-flight write.
    let value: SaveNoteInput;
    try {
      value = JSON.parse(JSON.stringify(input));
    } catch {
      return { status: "error", message: "笔记输入无法读取，正文仍保留。" };
    }
    return this.serial(async () => {
      try {
        if (
          !value ||
          Object.keys(value).some(
            (k) =>
              ![
                "noteId",
                "title",
                "body",
                "expectedRevision",
                "idempotencyKey",
                "paperVersionId",
              ].includes(k),
          ) ||
          !isValidEntityId(value.idempotencyKey) ||
          typeof value.title !== "string" ||
          value.title.length > 300 ||
          !Number.isInteger(value.expectedRevision) ||
          value.expectedRevision < 0 ||
          (value.noteId && !isValidEntityId(value.noteId)) ||
          (Object.hasOwn(value,'paperVersionId')&&(Boolean(value.noteId)||!isValidEntityId(value.paperVersionId!)))
        )
          return { status: "error", message: "笔记请求无效，正文仍保留。" };
        const state = await this.vault.readNoteSaveBase(value);
        if(value.paperVersionId){const version=state.entities[value.paperVersionId];if(!version||version.entity_type!=='paper_version'||version.lifecycle!=='active')return{status:'error',message:'论文版本不存在或已停用，未创建笔记。'};toPaper(version,state.entities);}
        if (state.recovered)
          return {
            status: "error",
            code:'RECOVERY_REVIEW_REQUIRED',
            message: "工作区已从上一提交恢复，请先检查恢复状态，正文仍保留。",
          };
        const known = Object.prototype.hasOwnProperty.call(
          state.commit.ledger,
          value.idempotencyKey,
        )
          ? state.commit.ledger[value.idempotencyKey]
          : undefined;
        if (known) {
          const receipt = known.receipt;
          if (!receipt.commit_id || !/^c_[a-f0-9]{32}$/.test(receipt.commit_id))
            throw new StoreError("INVALID_RECEIPT");
          const commit = JSON.parse(
            await readFile(
              await checkedPath(
                this.vault.root,
                `commits/${receipt.commit_id}.json`,
              ),
              "utf8",
            ),
          );
          const id = receipt.affected_entity_ids[0],
            ref = commit.objects[id];
          if (!ref || typeof ref.path !== "string")
            throw new StoreError("MISSING_RETRY_OBJECT");
          const raw = await readFile(
            await checkedPath(this.vault.root, ref.path),
          );
          if (digest(raw) !== ref.sha256)
            throw new StoreError("RETRY_OBJECT_MISMATCH");
          const note = JSON.parse(raw.toString("utf8")) as NoteRecord;
          if (
            note.entity_type === "note" &&
            (!value.noteId || note.id === value.noteId) &&
            note.revision === value.expectedRevision + 1 &&
            note.title === value.title &&
            (value.paperVersionId===undefined||note.paper_version_id===value.paperVersionId&&note.note_scope==='paper') &&
            isDeepStrictEqual(note.body, value.body)
          )
            return { status: "saved", note };
          return {
            status: "conflict",
            message: "该重试标识已用于其他内容，请保留本地编辑。",
          };
        }
        const prior = value.noteId ? state.entities[value.noteId] : undefined;
        if (
          (value.noteId && (!prior || prior.entity_type !== "note")) ||
          (prior ? prior.revision : 0) !== value.expectedRevision
        )
          return {
            status: "conflict",
            message: "笔记已在其他视图修改，请保留本地编辑并重新比较。",
          };
        const entity = prior
          ? {
              ...prior,
              title: value.title,
              body: value.body,
              revision: prior.revision + 1,
              updated_at: new Date().toISOString(),
            }
          : {
              ...header("note", "n_" + randomUUID().replace(/-/g, "")),
              title: value.title,
              note_scope: value.paperVersionId?'paper':"standalone",
              ...(value.paperVersionId?{paper_version_id:value.paperVersionId}:{}),
              body: value.body,
            };
        if (!this.validate(entity))
          return {
            status: "error",
            message: "笔记正文不符合格式，未写入，编辑内容仍保留。",
          };
        const receipt = await this.commands.execute({
          type: "put_entities",
          origin: "local_user",
          base_revision: state.revision,
          idempotency_key: value.idempotencyKey,
          entities: [entity],
        });
        return receipt.status === "applied"
          ? { status: "saved", note: entity as NoteRecord }
          : {
              status: receipt.status === "conflict" ? "conflict" : "error",
              code:receipt.error_code??undefined,
              message: receipt.next_action || "保存失败，请保留本地编辑。",
            };
      } catch(error) {
        const candidate=(error as NodeJS.ErrnoException)?.code,code=typeof candidate==='string'&&/^[A-Z0-9_]{1,80}$/.test(candidate)?candidate:'NOTE_SAVE_FAILED';
        const message=code==='WRITER_BUSY'?'另一项保存正在占用项目，正文未提交，本地编辑保留。请等待后重试；不要强制解除正在运行的写锁。':
          code==='ENOSPC'?'磁盘空间不足，正文保存未确认，本地编辑保留。请释放空间后重试。':
          ['EACCES','EPERM','EBUSY'].includes(code)?'文件暂时不可写或被占用，正文保存未确认，本地编辑保留。请检查文件访问后重试。':
          `正文保存未确认（${code}），本地编辑保留，请重试或查看项目健康状态。`;
        return { status: "error",code,message };
      }
    });
  }
  private assertAssetImportWritable(state:Snapshot):void {
    if(state.recovered)throw new StoreError('RECOVERY_REVIEW_REQUIRED');
    if(Object.values(state.entities).some(entity=>!this.validate(entity)))throw new StoreError('CANONICAL_FORMAT_READ_ONLY');
  }
  async importDocumentFile(file:string):Promise<PaperAsset>{
    if(path.extname(file).toLowerCase()==='.pdf')return this.importPdfFile(file);
    return this.serial(async()=>{const state=await this.vault.readSnapshot();this.assertAssetImportWritable(state);const input=await readDocumentSource(file),extension=path.extname(input.fileName).toLowerCase(),isDocx=extension==='.docx',isMarkdown=['.md','.markdown'].includes(extension),isText=extension==='.txt',header=isDocx?inspectDocxSource(input.bytes,input.fileName):isMarkdown?(decodeMarkdownSource(input.bytes,input.fileName),{format:'md' as const}):isText?(decodeTextSource(input.bytes,input.fileName),{format:'txt' as const}):inspectImageHeader(input.bytes,input.fileName),sourceSha=digest(input.bytes);
      const existing=Object.values(state.entities).find(e=>e.entity_type==='paper_version'&&e.lifecycle==='active'&&e.source_provenance?.format===header.format&&e.source_provenance?.source_sha256===sourceSha);if(existing){checkedSourceProvenance(existing,state.entities);return toPaper(existing,state.entities);}
      if(isDocx?!this.options.renderDocxPdf:isMarkdown?!this.options.renderMarkdownPdf:isText?!this.options.renderTextPdf:!this.options.decodeImage)throw new StoreError(isDocx?'DOCX_RENDERER_UNAVAILABLE':isMarkdown?'MARKDOWN_RENDERER_UNAVAILABLE':isText?'TEXT_RENDERER_UNAVAILABLE':'IMAGE_DECODER_UNAVAILABLE');const prepared=isDocx?await prepareDocxDocument(input.bytes,input.fileName,this.options.renderDocxPdf!):isMarkdown?await prepareMarkdownDocument(input.bytes,input.fileName,this.options.renderMarkdownPdf!):isText?await prepareTextDocument(input.bytes,input.fileName,this.options.renderTextPdf!):await prepareImageDocument(input.bytes,input.fileName,this.options.decodeImage!),assets=new AssetStore(this.vault.root),sourceAsset=await assets.importBytes(prepared.source,'bin'),readingAsset=await assets.importBytes(prepared.pdf,'pdf'),suffix=digest(header.format+':'+sourceSha).slice(0,32),sourceId='source_'+suffix,assetId='asset_'+readingAsset.sha256.slice(0,32),paperId='paper_'+suffix,versionId='pv_'+suffix;
      const original={...headerEntity('asset',sourceId),...sourceAsset,media_type:prepared.mediaType,original_filename:input.fileName},reading={...headerEntity('asset',assetId),...readingAsset,media_type:'application/pdf',original_filename:(input.fileName+'.pdf').slice(0,255)},paper={...headerEntity('paper',paperId),title:input.fileName,authors:[]},version={...headerEntity('paper_version',versionId),paper_id:paperId,asset_id:assetId,version_label:(isDocx?'DOCX 原件':isMarkdown?'Markdown 原件':isText?'文本原件':'图像原件')+' · PDF 阅读副本',page_count:prepared.pageCount,parse_state:'not_parsed',source_provenance:{version:1,format:prepared.format,source_asset_id:sourceId,source_sha256:sourceSha,original_filename:input.fileName,adapter:prepared.adapter,reading_sha256:readingAsset.sha256}};
      const fresh=[original,reading].filter(e=>!state.entities[e.id]);for(const e of[original,reading]){const known=state.entities[e.id];if(known&&(known.sha256!==e.sha256||known.stored_path!==e.stored_path||known.byte_size!==e.byte_size||known.media_type!==e.media_type))throw new StoreError('SOURCE_ASSET_ID_COLLISION');}
      const result=await this.commands.execute({type:'put_entities',origin:'local_user',base_revision:state.revision,idempotency_key:'import_source_'+digest(header.format+':'+sourceSha),entities:[...fresh,paper,version]});if(result.status!=='applied')throw new StoreError(result.error_code||'DOCUMENT_IMPORT_FAILED');return toPaper(version,{...state.entities,[sourceId]:original,[assetId]:reading});
    });
  }
  async originalSource(raw:unknown):Promise<{bytes:Buffer;fileName:string;sha256:string}>{
    assertJson(raw);const request=OriginalSourceRequestSchema.parse(raw),state=await this.vault.readSnapshot(),version=state.entities[request.paperVersionId];if(!version||version.entity_type!=='paper_version'||version.lifecycle!=='active')throw new StoreError('MISSING_PAPER');const original=version.source_provenance?checkedSourceProvenance(version,state.entities).source:state.entities[version.asset_id],fileName=version.source_provenance?checkedSourceProvenance(version,state.entities).provenance.original_filename:version.original_filename??original?.original_filename;
    if(!original||original.lifecycle!=='active'||original.sha256!==request.expectedSha256)throw new StoreError('SOURCE_SHA_MISMATCH');const bytes=await this.readVerifiedAssetBytes(original,'SOURCE_SHA_MISMATCH');return{bytes,fileName,sha256:original.sha256};
  }

  /** Explicitly adds an immutable PDF version; never reparents an existing version. */
  async importPdfVersion(file:string,raw:unknown):Promise<{status:'imported'|'duplicate';paper:PaperAsset}> {
    assertJson(raw);
    const request=ImportPaperVersionSchema.parse(raw);
    return this.serial(async()=>{
      const checkedSource=(state:Snapshot)=>{
        this.assertAssetImportWritable(state);
        const source=state.entities[request.paperVersionId];
        if(!source||source.entity_type!=='paper_version'||source.lifecycle!=='active')throw new StoreError('VERSION_SOURCE_UNAVAILABLE');
        const paper=state.entities[source.paper_id],asset=state.entities[source.asset_id];
        if(!paper||paper.entity_type!=='paper'||paper.lifecycle!=='active'||!asset||asset.entity_type!=='asset'||asset.lifecycle!=='active')throw new StoreError('VERSION_SOURCE_UNAVAILABLE');
        if(toPaper(source,state.entities).sha256!==request.expectedSha256)throw new StoreError('VERSION_SOURCE_CHANGED');
        return source;
      };
      // Reject stale or invalid targets before touching the selected file.
      checkedSource(await this.vault.readSnapshot());
      const prepared=await new PdfImportService(new AssetStore(this.vault.root)).prepare(file);
      const state=await this.vault.readSnapshot(),source=checkedSource(state),sha=prepared.asset.sha256;
      const same=Object.values(state.entities).find(e=>e.entity_type==='asset'&&e.lifecycle==='active'&&e.media_type==='application/pdf'&&e.sha256===sha);
      const existing=Object.values(state.entities).find(e=>e.entity_type==='paper_version'&&e.lifecycle==='active'&&e.paper_id===source.paper_id&&e.asset_id===same?.id&&!e.source_provenance);
      if(existing)return{status:'duplicate',paper:toPaper(existing,state.entities)};
      const assetId=same?.id??('asset_'+sha.slice(0,32)),versionId='pv_'+digest('paper-version:'+source.paper_id+':'+sha).slice(0,32);
      if(state.entities[versionId]||(!same&&state.entities[assetId]))throw new StoreError('VERSION_ID_UNAVAILABLE');
      const asset={...header('asset',assetId),...prepared.asset,media_type:'application/pdf',original_filename:prepared.fileName};
      const version={...header('paper_version',versionId),paper_id:source.paper_id,asset_id:assetId,version_label:'另存版本',original_filename:prepared.fileName,page_count:prepared.pageCount,parse_state:'not_parsed'};
      const result=await this.commands.execute({type:'put_entities',origin:'local_user',base_revision:state.revision,idempotency_key:'import_version_'+digest(source.paper_id+':'+sha),entities:[...(same?[]:[asset]),version]});
      if(result.status!=='applied')throw new StoreError(result.error_code||'VERSION_IMPORT_CONFLICT');
      return{status:'imported',paper:toPaper(version,{...state.entities,[assetId]:asset})};
    });
  }

  async importPdfFile(file: string): Promise<PaperAsset> {
    return this.serial(async () => {
      // Refuse before asset preparation can publish an unregistered file in
      // an already recovered vault. The later snapshot and CAS remain intact.
      this.assertAssetImportWritable(await this.vault.readSnapshot());
      const prepared = await new PdfImportService(
        new AssetStore(this.vault.root),
      ).prepare(file);
      const state = await this.vault.readSnapshot(),
        sha = prepared.asset.sha256;
      this.assertAssetImportWritable(state);
      const same = Object.values(state.entities).find(
        (e) => e.entity_type === "asset" && e.sha256 === sha && e.media_type==='application/pdf',
      );
      const existing =
        same &&
        Object.values(state.entities).find(
          (e) => e.entity_type === "paper_version" && e.asset_id === same.id && !e.source_provenance,
        );
      if (existing) return toPaper(existing, state.entities);
      const suffix = sha.slice(0, 32),
        assetId = same?.id??("asset_" + suffix),
        paperId = "paper_" + suffix,
        versionId = "pv_" + suffix;
      const asset = {
        ...header("asset", assetId),
        ...prepared.asset,
        media_type: "application/pdf",
        original_filename: prepared.fileName,
      };
      const paper = {
        ...header("paper", paperId),
        title: prepared.fileName.replace(/\.pdf$/i, ""),
        authors: [],
      };
      const version = {
        ...header("paper_version", versionId),
        paper_id: paperId,
        asset_id: assetId,
        version_label: "原始文件",
        original_filename: prepared.fileName,
        page_count: prepared.pageCount,
        parse_state: "not_parsed",
      };
      const r = await this.commands.execute({
        type: "put_entities",
        origin: "local_user",
        base_revision: state.revision,
        idempotency_key: "import_" + sha,
        entities: [...(same?[]:[asset]), paper, version],
      });
      if (r.status !== "applied")
        throw new StoreError(r.error_code || "IMPORT_FAILED");
      return toPaper(version, { ...state.entities, [assetId]: asset });
    });
  }
  async writeAsset(raw:unknown):Promise<WriteAssetResult>{
    let bytes:Buffer;
    try{
      if(!raw||typeof raw!=='object'||Object.keys(raw).length!==1||!Object.hasOwn(raw,'bytes'))throw new StoreError('INVALID_IMAGE_REQUEST');
      const input=(raw as {bytes:unknown}).bytes;
      if(!ArrayBuffer.isView(input)||Object.prototype.toString.call(input)!=='[object Uint8Array]'||input.byteLength<1||input.byteLength>20*1024*1024)throw new StoreError('IMAGE_SIZE_LIMIT');
      bytes=Buffer.from(input as Uint8Array);
    }catch(error){return{status:'error',code:(error as {code?:string}).code??'INVALID_IMAGE_REQUEST',message:'图片请求无效；仅接受当前明确选择的 PNG/JPEG 字节，不接受路径或网址。原文件与正文保留。'};}
    return this.serial(async()=>{try{
      const state=await this.vault.readSnapshot();this.assertAssetImportWritable(state);
      const image=inspectImageHeader(bytes,bytes[0]===137?'note.png':'note.jpeg');
      if(!this.options.decodeImage)throw new StoreError('IMAGE_DECODER_UNAVAILABLE');
      const decoded=this.options.decodeImage(bytes);if(!decoded||decoded.width!==image.width||decoded.height!==image.height)throw new StoreError('IMAGE_DECODE_FAILED');
      const sha256=digest(bytes),assets=new AssetStore(this.vault.root),matches=Object.values(state.entities).filter(e=>e.entity_type==='asset'&&e.sha256===sha256),same=matches.find(e=>e.lifecycle==='active');
      if(same){await assets.verify(same as any);return{status:'saved',assetId:same.id,sha256,mediaType:image.mediaType,width:image.width,height:image.height};}
      if(matches.length)throw new StoreError('IMAGE_ASSET_RECYCLED');
      const id='asset_'+sha256.slice(0,32);if(state.entities[id])throw new StoreError('IMAGE_ASSET_ID_CONFLICT');
      const descriptor=await assets.importBytes(bytes,'bin'),entity={...header('asset',id),...descriptor,media_type:image.mediaType,original_filename:`note-image-${sha256.slice(0,8)}.${image.format==='png'?'png':'jpg'}`};
      const result=await this.commands.execute({type:'put_entities',origin:'local_user',base_revision:state.revision,idempotency_key:'note_image_'+sha256,entities:[entity]});
      if(result.status!=='applied')return{status:result.status==='conflict'?'conflict':'error',code:result.error_code??'IMAGE_WRITE_UNCONFIRMED',message:'图片入库回执未确认，原文件与正文保持。请明确重试，将复用相同内容。'};
      return{status:'saved',assetId:id,sha256,mediaType:image.mediaType,width:image.width,height:image.height};
    }catch(error){const code=(error as {code?:string}).code??'IMAGE_WRITE_FAILED';const messages:Record<string,string>={CANONICAL_FORMAT_READ_ONLY:'项目包含当前版本无法识别的资料，图片未写入。请使用兼容版本核对；正文及原文件保留。',RECOVERY_REVIEW_REQUIRED:'项目处于恢复只读状态，图片未写入；请先处理恢复。',IMAGE_ASSET_RECYCLED:'相同图片在回收站中，请先明确恢复它，软件没有自动还原。',IMAGE_DECODER_UNAVAILABLE:'图片解码器尚不可用，未写入图片或修改笔记。',IMAGE_ORIENTATION_REQUIRES_NORMALIZATION:'图片包含尚未归一化的旋转方向，请另存为已旋转的 PNG/JPEG 后重试；原文件与正文保留。',IMAGE_DIMENSION_LIMIT:'图片超过1600万像素或单边16000像素，未写入；请使用较小的图片。',IMAGE_CHECKSUM_MISMATCH:'图片数据校验未通过，未导入或修改正文。请核对文件后重试。',ENOSPC:'项目磁盘空间不足，图片未确认写入。原文件与正文保留，请清理空间后明确重试。',EACCES:'当前项目没有图片写入权限，原文件与正文保持，请处理权限后重试。'};return{status:'error',code,message:messages[code]??'图片未通过格式、大小、解码或写入校验；仅支持不超过20MB、1600万像素的 PNG/JPEG。原文件与正文保留，可重试。'};}});
  }
  /** Read bytes for this request, not a path previously verified by another
   * read. The authenticated legacy byte count remains the allocation bound. */
  private async readVerifiedAssetBytes(asset:Entity,mismatchCode='ASSET_MISMATCH'):Promise<Buffer> {
    const location=assetEntityLocation(asset);
    if(asset.entity_type!=='asset'||!location||!Number.isSafeInteger(asset.byte_size)||asset.byte_size<0)throw new StoreError('INVALID_ASSET');
    let bytes:Buffer;
    try {
      bytes=await readBoundedFile(await checkedPath(this.vault.root,location),Math.max(1,asset.byte_size),asset.byte_size);
    } catch(error) {
      if(['FILE_CHANGED','FILE_READ_LIMIT'].includes((error as {code?:string}).code??''))throw new StoreError(mismatchCode);
      throw error;
    }
    if(digest(bytes)!==asset.sha256)throw new StoreError(mismatchCode);
    return bytes;
  }
  async readAsset(id: string): Promise<Uint8Array> {
    if (!isValidEntityId(id)) throw new StoreError("INVALID_ASSET_ID");
    const state = await this.vault.readSnapshot(),
      asset = state.entities[id];
    if (!asset || asset.entity_type !== "asset" || asset.lifecycle !== "active")
      throw new StoreError("MISSING_ASSET");
    return new Uint8Array(await this.readVerifiedAssetBytes(asset));
  }
  async loadLayout(): Promise<{ ratio: number }> {
    try {
      const value = JSON.parse(
        await readFile(
          await checkedPath(this.vault.root, "layout.json"),
          "utf8",
        ),
      );
      if (
        Number.isFinite(value.ratio) &&
        value.ratio >= 0.2 &&
        value.ratio <= 0.8
      )
        return { ratio: value.ratio };
    } catch {
      /* A derived view failure must not prevent loading the authoritative body. */
    }
    return { ratio: 0.5 };
  }
  async saveLayout(input: { ratio: number }): Promise<void> {
    const ratio = input?.ratio;
    if (!Number.isFinite(ratio) || ratio < 0.2 || ratio > 0.8)
      throw new StoreError("INVALID_LAYOUT");
    return this.serial(async () =>
      atomic(this.vault.root, "layout.json", encode({ ratio })),
    );
  }
  async listEvidence():Promise<EvidenceRecord[]> {
    const state=await this.vault.readSnapshot();
    return Object.values(state.entities).filter(entity=>entity.entity_type==='evidence'&&entity.lifecycle==='active').map(entity=>{
      if(!this.validate(entity))throw new Error('来源记录格式不受支持，原数据保留。');
      return structuredClone(entity) as EvidenceRecord;
    }).sort((a,b)=>b.created_at.localeCompare(a.created_at)||a.id.localeCompare(b.id));
  }

  async captureEvidence(raw:CaptureEvidenceInput):Promise<CaptureEvidenceResult> {
    try {
      assertJson(raw);const input=CaptureEvidenceSchema.parse(raw);
      return await this.serial(async()=>{
        const state=await this.vault.readSnapshot(),id='ev_'+digest('capture:'+input.idempotencyKey).slice(0,32),existing=state.entities[id];
        if(existing){
          if(existing.entity_type==='evidence'&&this.validate(existing)&&existing.lifecycle==='active'&&isDeepStrictEqual(existing.anchor,input.anchor))return{status:'saved',evidence:structuredClone(existing) as EvidenceRecord};
          return{status:'conflict',message:'此摘录请求已用于另一项内容，请保留当前选区。'};
        }
        const version=state.entities[input.anchor.paper_version_id],paper=version?.entity_type==='paper_version'?toPaper(version,state.entities):null;
        if(resolveAnchor(input.anchor,paper).status!=='resolved')return{status:'error',message:'来源版本、原件摘要或页内坐标不匹配，未保存摘录。'};
        const entity={...header('evidence',id),source_kind:'direct_excerpt',verification:'source_checked',anchor:structuredClone(input.anchor)};
        const result=await this.commands.execute({type:'put_entities',origin:'local_user',base_revision:state.revision,idempotency_key:'capture_'+digest(input.idempotencyKey),entities:[entity]});
        // A different owner may have committed this exact new item while this caller waited.
        const confirmed=(await this.vault.readSnapshot()).entities[id];
        if(confirmed?.entity_type==='evidence'&&this.validate(confirmed)&&isDeepStrictEqual(confirmed.anchor,input.anchor))return{status:'saved',evidence:structuredClone(confirmed) as EvidenceRecord};
        return{status:result.status==='conflict'?'conflict':'error',message:'摘录保存未确认，选区仍保留，可以使用原请求重试。'};
      });
    }catch{return{status:'error',message:'摘录来源格式无效或保存失败，选区仍保留。'};}
  }

  async saveEvidence(
    anchor: EvidenceAnchor,
  ): Promise<{ status: "saved" | "error"; message?: string }> {
    return this.serial(async () => {
      const state = await this.vault.readSnapshot();
      const version = state.entities[anchor.paper_version_id];
      const paper =
        version?.entity_type === "paper_version"
          ? toPaper(version, state.entities)
          : null;
      if (resolveAnchor(anchor, paper).status !== "resolved")
        return {
          status: "error",
          message: "来源版本或坐标不匹配，引用仍待修复。",
        };
      const entity = {
        ...header("evidence", "ev_" + randomUUID().replace(/-/g, "")),
        source_kind: "direct_excerpt",
        verification: "source_checked",
        anchor,
      };
      const r = await this.commands.execute({
        type: "put_entities",
        origin: "local_user",
        base_revision: state.revision,
        idempotency_key: "evidence_" + randomUUID().replace(/-/g, ""),
        entities: [entity],
      });
      return r.status === "applied"
        ? { status: "saved" }
        : { status: "error", message: "引用保存失败，未更改已有正文。" };
    });
  }
}

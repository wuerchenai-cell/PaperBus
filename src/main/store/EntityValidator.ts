import {PackagePaperMapSchema} from '../../shared/package-map-api';
import {isCanonicalTimestamp} from '../../shared/canonical-timestamp';
import {ReadingPackageImportRecordSchema,PackageImportOriginSchema} from '../../shared/package-import-api';
import {ReadingCatalogSchema} from '../../shared/reading-package-api';
import{validManualAnswerEntity}from'../ai/ManualAnswerProvenance';
import{ReferenceDetailsSchema}from'../../shared/reference-details';
import{AiPaperMapSchema}from'../../shared/ai-map-canonical';
import { isDeepStrictEqual } from 'node:util';

type Schema = Record<string, any>;
// Executes the existing PB-005 schema; it does not define a second set of entity rules.
export function entityValidator(document: Schema): (value: unknown) => boolean {
  if (!document.$defs || !document.oneOf) throw new Error('Invalid entity schema document');
  const keywords = new Set(['$schema', '$id', '$comment', '$defs', '$ref', 'title', 'description', 'default', 'examples', 'type', 'const', 'enum', 'allOf', 'oneOf', 'anyOf', 'properties', 'required', 'additionalProperties', 'minProperties', 'maxProperties', 'items', 'prefixItems', 'minItems', 'maxItems', 'uniqueItems', 'minLength', 'maxLength', 'pattern', 'format', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum']);
  const inspect = (node: any): void => {
    if (typeof node === 'boolean') return;
    for (const key of Object.keys(node)) if (!keywords.has(key)) throw new Error(`Unsupported schema keyword: ${key}`);
    if (node.$ref && !node.$ref.startsWith('#/')) throw new Error('External schema references are not permitted');
    if (node.format && node.format !== 'date-time') throw new Error(`Unsupported schema keyword format: ${node.format}`);
    for (const key of ['$defs', 'properties']) for (const child of Object.values(node[key] || {})) inspect(child);
    for (const key of ['allOf', 'oneOf', 'anyOf', 'prefixItems']) for (const child of node[key] || []) inspect(child);
    for (const key of ['items', 'additionalProperties']) if (node[key] && typeof node[key] === 'object') inspect(node[key]);
  };
  inspect(document);
  const references = new Map<string, Schema>();
  const patterns = new Map<string, RegExp>();
  const visit = (s: Schema, value: any, depth: number): boolean => {
    if (typeof s === 'boolean') return s;
    if (depth > 128) return false;
    if (s.$ref) {
      if (!s.$ref.startsWith('#/')) throw new Error('External schema references are not permitted');
      let resolved = references.get(s.$ref);
      if (!resolved) {
        resolved = s.$ref.slice(2).split('/').reduce((node: any, part: string) => node?.[part.replace(/~1/g, '/').replace(/~0/g, '~')], document);
        if (!resolved) throw new Error('Unknown entity schema reference');
        references.set(s.$ref, resolved);
      }
      return visit(resolved, value, depth + 1);
    }
    if (s.allOf && !s.allOf.every((part: Schema) => visit(part, value, depth + 1))) return false;
    if (s.oneOf && s.oneOf.filter((part: Schema) => visit(part, value, depth + 1)).length !== 1) return false;
    if (s.anyOf && !s.anyOf.some((part: Schema) => visit(part, value, depth + 1))) return false;
    if ('const' in s && !isDeepStrictEqual(s.const, value)) return false;
    if (s.enum && !s.enum.some((item: unknown) => isDeepStrictEqual(item, value))) return false;
    const type = (name: string): boolean => name === 'null' ? value === null : name === 'array' ? Array.isArray(value) : name === 'object' ? value !== null && typeof value === 'object' && !Array.isArray(value) : name === 'integer' ? Number.isSafeInteger(value) : name === 'number' ? typeof value === 'number' && Number.isFinite(value) : typeof value === name;
    if (s.type && !(Array.isArray(s.type) ? s.type : [s.type]).some(type)) return false;
    if (typeof value === 'string') {
      if (s.minLength !== undefined || s.maxLength !== undefined) {
        let length = 0;
        for (const _ of value) {
          length++;
          if (s.maxLength !== undefined && length > s.maxLength) return false;
        }
        if (s.minLength !== undefined && length < s.minLength) return false;
      }
      if (s.pattern) {
        let pattern = patterns.get(s.pattern);
        if (!pattern) {
          pattern = new RegExp(s.pattern);
          patterns.set(s.pattern, pattern);
        }
        if (!pattern.test(value)) return false;
      }
      if (s.format === 'date-time' && !isCanonicalTimestamp(value)) return false;
    }
    if (typeof value === 'number') {
      if (s.minimum !== undefined && value < s.minimum || s.maximum !== undefined && value > s.maximum || s.exclusiveMinimum !== undefined && value <= s.exclusiveMinimum || s.exclusiveMaximum !== undefined && value >= s.exclusiveMaximum) return false;
    }
    if (Array.isArray(value)) {
      if (s.minItems !== undefined && value.length < s.minItems || s.maxItems !== undefined && value.length > s.maxItems) return false;
      if (s.uniqueItems && value.some((item, index) => value.slice(0, index).some(other => isDeepStrictEqual(item, other)))) return false;
      const prefix = s.prefixItems || [];
      if (!prefix.every((part: Schema, index: number) => index >= value.length || visit(part, value[index], depth + 1))) return false;
      if (s.items === false && value.length > prefix.length) return false;
      if (s.items && typeof s.items === 'object' && !value.slice(prefix.length).every(item => visit(s.items, item, depth + 1))) return false;
    } else if (value !== null && typeof value === 'object') {
      const keys = Object.keys(value), properties = s.properties || {};
      if (s.required && !s.required.every((key: string) => Object.prototype.hasOwnProperty.call(value, key))) return false;
      if (s.minProperties !== undefined && keys.length < s.minProperties || s.maxProperties !== undefined && keys.length > s.maxProperties) return false;
      for (const key of keys) {
        if (Object.prototype.hasOwnProperty.call(properties, key)) { if (!visit(properties[key], value[key], depth + 1)) return false; }
        else if (s.additionalProperties === false) return false;
        else if (s.additionalProperties && typeof s.additionalProperties === 'object' && !visit(s.additionalProperties, value[key], depth + 1)) return false;
      }
    }
    return true;
  };
  return value => {if(!visit(document,value,0))return false;const entity=value as Record<string,any>;if(entity?.entity_type==='reading_package_import'&&!ReadingPackageImportRecordSchema.safeParse(entity).success)return false;if(entity?.package_import!==undefined&&!PackageImportOriginSchema.safeParse(entity.package_import).success)return false;if(entity?.entity_type==='reading_package'&&!ReadingCatalogSchema.safeParse(entity).success)return false;if(entity?.entity_type==='note'&&Object.hasOwn(entity,'manual_answer')&&!validManualAnswerEntity(entity))return false;if(entity?.entity_type==='paper_map'&&entity.graph?.version===3)return PackagePaperMapSchema.safeParse(entity).success;if(entity?.entity_type==='paper_map'&&(entity.graph?.version===2||entity.ai_from!==undefined))return AiPaperMapSchema.safeParse(entity).success;return entity?.entity_type!=='paper'||!Object.hasOwn(entity,'bibliography_details')||ReferenceDetailsSchema.safeParse(entity.bibliography_details).success;};
}

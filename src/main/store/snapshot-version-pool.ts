import {readFileSync, type BigIntStats} from 'node:fs';
import {availableParallelism} from 'node:os';
import path from 'node:path';
import {Worker} from 'node:worker_threads';
import type {SnapshotFiles} from './snapshot-file-versions';

export interface VersionShard extends SnapshotFiles {
  versions: BigUint64Array;
  fields: readonly (keyof BigIntStats)[];
}
type Reply = (match: boolean | null) => void;

class Shard {
  private readonly worker: Worker;
  private reply?: Reply;
  private dead = false;

  constructor(source: string, data: VersionShard) {
    // The program is read from our packaged JS, including inside app.asar.
    // Paths and expected values travel separately as structured data.
    this.worker = new Worker(source, {eval:true, workerData:data, resourceLimits:{maxOldGenerationSizeMb:32}});
    this.worker.on('message', (result:unknown) => this.finish(typeof result === 'boolean' ? result : null));
    this.worker.on('error', () => this.unavailable());
    this.worker.on('exit', () => this.unavailable());
    this.worker.unref();
  }

  private finish(value:boolean | null) {
    const reply = this.reply;
    this.reply = undefined;
    this.worker.unref();
    reply?.(value);
  }
  private unavailable() { this.dead = true; this.finish(null); }

  scan(): Promise<boolean | null> {
    if (this.dead) return Promise.resolve(null);
    return new Promise(resolve => {
      this.reply = resolve;
      this.worker.ref();
      try { this.worker.postMessage(1); } catch { this.unavailable(); }
    });
  }
  async close() {
    this.unavailable();
    await this.worker.terminate().catch(() => undefined);
  }
}

interface Pool { files: SnapshotFiles; versions: BigUint64Array; shards: Shard[] }
let active: Pool | undefined;
let busy = false;
let idle: NodeJS.Timeout | undefined;
let retryAfter = 0;
let workerSource: string | undefined;

async function closePool() {
  const pool = active;
  active = undefined;
  if (pool) await Promise.all(pool.shards.map(shard => shard.close()));
}

// One bounded pool across all windows and projects. Competing snapshots and
// small libraries use the existing asynchronous scan. null requests that fallback.
export async function checkLargeSnapshot(files:SnapshotFiles, versions:BigUint64Array,
  fields:VersionShard['fields']): Promise<boolean | null> {
  if (files.paths.length < 8000 || busy || performance.now() < retryAfter) return null;
  const threads = Math.min(8, availableParallelism() - 1);
  if (threads < 2) return null;
  busy = true;
  clearTimeout(idle);
  let deadline: NodeJS.Timeout | undefined;
  try {
    if (active?.files !== files || active.versions !== versions) {
      await closePool();
      workerSource ??= readFileSync(path.join(__dirname, 'snapshot-version-worker.js'), 'utf8');
      active = {files, versions, shards:[]};
      const width = Math.ceil(files.paths.length / threads);
      for (let i=0; i<files.paths.length; i+=width) {
        const paths=files.paths.slice(i,i+width);
        active.shards.push(new Shard(workerSource,{
          paths, device:files.device, fields, versions:versions.slice(i*fields.length,(i+paths.length)*fields.length),
        }));
      }
    }
    const answers = await Promise.race([
      Promise.all(active.shards.map(shard=>shard.scan())),
      new Promise<null>(resolve=>{deadline=setTimeout(()=>resolve(null),5000);}),
    ]);
    if (!answers || answers.includes(null)) throw new Error('Worker unavailable');
    return answers.every(answer=>answer === true);
  } catch {
    await closePool();
    retryAfter = performance.now()+15000;
    return null;
  } finally {
    clearTimeout(deadline);
    busy=false;
    if (active) idle=setTimeout(async()=>{
      busy=true;
      try {await closePool();} finally {busy=false;}
    },15000).unref();
  }
}

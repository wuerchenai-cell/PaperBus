export type VaultHeadHealth={status:'valid';commitId:string;revision:number}|{status:'invalid';code:string};
export interface VaultRecoveryHealth{
 status:'healthy'|'recovered'|'unavailable';
 current:VaultHeadHealth;
 previous:VaultHeadHealth;
 available:{commitId:string;revision:number;entities:number;assets:number}|null;
 message:string;
}
import type {VerifiedRecoveryApi} from './verified-recovery-api';
export interface VaultRecoveryApi extends VerifiedRecoveryApi {readVaultRecovery():Promise<VaultRecoveryHealth>}

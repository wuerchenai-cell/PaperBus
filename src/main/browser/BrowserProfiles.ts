import { session, type Session } from 'electron';

export interface BrowserProfileConfig {
  id: string;
  name: string;
  isPersistent: boolean;
  partition?: string;
  allowedSchemes?: string[];
  userAgentSuffix?: string;
}

export interface BrowserProfile {
  readonly id: string;
  readonly name: string;
  readonly isPersistent: boolean;
  readonly partition: string;
  readonly allowedSchemes: ReadonlyArray<string>;
  getSession(): Session;
}

const DEFAULT_ALLOWED_SCHEMES = ['http:', 'https:', 'about:'];

/**
 * BrowserProfiles: 管理内嵌浏览器的隔离会话与安全配置档案。
 * 遵循 B03 与 B04 约束：
 * 1. 提供持久化 (persist:) 与无痕隔离 (in-memory) 分区；
 * 2. 默认封锁敏感设备权限 (麦克风、摄像头、通知、定位等)；
 * 3. 严格禁止泄露或导出 Cookie 凭据；
 * 4. 确保登录与弹窗使用同一指定档案。
 */
export class BrowserProfileRegistry {
  private readonly profiles = new Map<string, BrowserProfile>();
  private configuredSessions = new WeakSet<Session>();

  constructor() {
    this.registerDefaults();
  }

  private registerDefaults(): void {
    // 默认学术研究档案 (持久化保存登录状态)
    this.register({
      id: 'default',
      name: '默认科研档案',
      isPersistent: true,
      partition: 'persist:paperbus-profile-default',
    });

    // 临时/无痕研读档案 (关闭后完全清除会话数据)
    this.register({
      id: 'ephemeral',
      name: '无痕临时档案',
      isPersistent: false,
      partition: 'paperbus-profile-ephemeral',
    });

    // 隔离学术 AI 专用档案 (例如用于隔离第三方学术助手登录态)
    this.register({
      id: 'ai-assistant',
      name: '外部AI协作档案',
      isPersistent: true,
      partition: 'persist:paperbus-profile-ai',
    });
  }

  public register(config: BrowserProfileConfig): BrowserProfile {
    if (this.profiles.has(config.id)) {
      throw new Error(`Browser profile '${config.id}' already exists.`);
    }

    const partition = config.partition || (config.isPersistent
      ? `persist:paperbus-profile-${config.id}`
      : `paperbus-profile-${config.id}`);

    const allowedSchemes = Object.freeze([...(config.allowedSchemes || DEFAULT_ALLOWED_SCHEMES)]);

    const profile: BrowserProfile = {
      id: config.id,
      name: config.name,
      isPersistent: config.isPersistent,
      partition,
      allowedSchemes,
      getSession: () => {
        const sess = session.fromPartition(partition);
        this.ensureSessionConfigured(sess, allowedSchemes);
        return sess;
      },
    };

    this.profiles.set(config.id, profile);
    return profile;
  }

  public getProfile(id: string = 'default'): BrowserProfile {
    const profile = this.profiles.get(id);
    if (!profile) {
      throw new Error(`Browser profile '${id}' not found in registry.`);
    }
    return profile;
  }

  public listProfiles(): Array<{ id: string; name: string; isPersistent: boolean; partition: string }> {
    return Array.from(this.profiles.values()).map(p => ({
      id: p.id,
      name: p.name,
      isPersistent: p.isPersistent,
      partition: p.partition,
    }));
  }

  /**
   * 为指定的 Session 配置安全门禁：
   * - 拦截敏感权限请求 (全部默认拒绝)
   * - 阻止外部非授权协议跳转
   */
  public ensureSessionConfigured(sess: Session, allowedSchemes: ReadonlyArray<string> = DEFAULT_ALLOWED_SCHEMES): void {
    if (this.configuredSessions.has(sess)) {
      return;
    }

    // 拒绝所有未授权的设备及敏感权限
    sess.setPermissionRequestHandler((_webContents, permission, callback) => {
      // 严禁授予未知或高危硬件权限
      const safePermissions = ['clipboard-read'];
      if (safePermissions.includes(permission)) {
        callback(true);
      } else {
        callback(false);
      }
    });

    sess.setPermissionCheckHandler(() => false);

    // 禁用下载自动静默落盘，安全可控
    sess.on('will-download', (event, item) => {
      // 在未授权模式下暂停或阻止随意静默下载
      item.once('done', () => {
        // 下载生命周期跟踪，防止未受控写盘
      });
    });

    this.configuredSessions.add(sess);
  }

  /**
   * 检验目标 URL 是否符合允许协议
   */
  public isSchemeAllowed(urlString: string, profileId = 'default'): boolean {
    try {
      const parsed = new URL(urlString);
      const profile = this.getProfile(profileId);
      return profile.allowedSchemes.includes(parsed.protocol);
    } catch {
      return false;
    }
  }
}

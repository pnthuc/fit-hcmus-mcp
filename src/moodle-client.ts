import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  type FitMoodleConfig,
  clearPersistedCredentials,
  normalizeBaseUrl,
  readPersistedCredentials,
  writePersistedCredentials,
} from './config.js';
import type {
  MoodleDraftUploadedFile,
  MoodlePublicConfig,
  MoodleSiteInfo,
} from './types.js';

export class MoodleApiError extends Error {
  public readonly errorcode?: string;
  public readonly exception?: string;

  constructor(message: string, errorcode?: string, exception?: string) {
    super(message);
    this.name = 'MoodleApiError';
    this.errorcode = errorcode;
    this.exception = exception;
  }
}

/**
 * Serializes nested JavaScript objects/arrays into Moodle's strict PHP
 * application/x-www-form-urlencoded bracket notation:
 * - Booleans -> '1' | '0' (Moodle PARAM_BOOL rejects 'true'/'false')
 * - Arrays   -> key[0]=a&key[1]=b (Moodle rejects key[]=a)
 * - Objects  -> key[subkey]=val
 */
export function flattenMoodleParams(
  input: Record<string, unknown>,
  prefix = '',
  out: URLSearchParams = new URLSearchParams()
): URLSearchParams {
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null) continue;
    const paramKey = prefix ? `${prefix}[${key}]` : key;

    if (typeof value === 'boolean') {
      out.append(paramKey, value ? '1' : '0');
    } else if (typeof value === 'number' || typeof value === 'string') {
      out.append(paramKey, String(value));
    } else if (Array.isArray(value)) {
      value.forEach((item, index) => {
        const indexedKey = `${paramKey}[${index}]`;
        if (item === undefined || item === null) return;
        if (typeof item === 'boolean') {
          out.append(indexedKey, item ? '1' : '0');
        } else if (typeof item === 'number' || typeof item === 'string') {
          out.append(indexedKey, String(item));
        } else if (typeof item === 'object') {
          flattenMoodleParams(
            item as Record<string, unknown>,
            indexedKey,
            out
          );
        }
      });
    } else if (typeof value === 'object') {
      flattenMoodleParams(value as Record<string, unknown>, paramKey, out);
    }
  }
  return out;
}

export function normalizeCookieHeader(rawCookie: string): string {
  const trimmed = rawCookie.trim();
  if (trimmed.includes('MoodleSession=')) {
    return trimmed;
  }
  return `MoodleSession=${trimmed}`;
}

export class FitMoodleClient {
  private baseUrl: string;
  private token?: string;
  private privateToken?: string;
  private username?: string;
  private password?: string;
  private cookie?: string;
  private downloadDir: string;
  private cachedSiteInfo?: MoodleSiteInfo;

  constructor(config: FitMoodleConfig) {
    this.baseUrl = normalizeBaseUrl(config.baseUrl);
    this.token = config.token;
    this.username = config.username;
    this.password = config.password;
    this.cookie = config.cookie;
    this.downloadDir = config.downloadDir;
  }

  public getBaseUrl(): string {
    return this.baseUrl;
  }

  public getDownloadDir(): string {
    return this.downloadDir;
  }

  public hasToken(): boolean {
    return Boolean(this.token);
  }

  /**
   * Queries Moodle's unauthenticated public config endpoint
   * (/lib/ajax/service-nologin.php?info=tool_mobile_get_public_config).
   */
  public async getPublicConfig(): Promise<MoodlePublicConfig> {
    const url = `${this.baseUrl}/lib/ajax/service-nologin.php?info=tool_mobile_get_public_config`;
    const body = JSON.stringify([
      {
        index: 0,
        methodname: 'tool_mobile_get_public_config',
        args: {},
      },
    ]);

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body,
    });

    if (!res.ok) {
      throw new MoodleApiError(
        `HTTP ${res.status} khi truy vấn cấu hình công khai tại ${url}`
      );
    }

    const payload = (await res.json()) as Array<{
      error: boolean;
      data?: MoodlePublicConfig;
      exception?: { message?: string; errorcode?: string };
    }>;

    const first = payload?.[0];
    if (!first || first.error || !first.data) {
      throw new MoodleApiError(
        first?.exception?.message ||
          'Không đọc được tool_mobile_get_public_config',
        first?.exception?.errorcode
      );
    }

    return first.data;
  }

  /**
   * Authenticates using Moodle's /login/token.php endpoint (standard username/password).
   */
  public async loginWithPassword(
    username: string,
    password: string,
    persist = false,
    service = 'moodle_mobile_app'
  ): Promise<{ token: string; privateToken?: string; siteInfo: MoodleSiteInfo }> {
    const url = `${this.baseUrl}/login/token.php`;
    const form = new URLSearchParams({
      username,
      password,
      service,
    });

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: form.toString(),
    });

    if (!res.ok) {
      throw new MoodleApiError(`HTTP ${res.status} khi gọi /login/token.php`);
    }

    const data = (await res.json()) as {
      token?: string;
      privatetoken?: string;
      error?: string;
      errorcode?: string;
    };

    if (data.error || !data.token) {
      const hint =
        data.errorcode === 'invalidlogin'
          ? ' (Lưu ý: Nếu bạn đăng nhập bằng SSO Microsoft/Google của trường, hãy lấy Security Key tại https://courses.fit.hcmus.edu.vn/user/managetoken.php hoặc dùng MoodleSession cookie).'
          : '';
      throw new MoodleApiError(
        `${data.error || 'Không nhận được wstoken từ /login/token.php'}${hint}`,
        data.errorcode
      );
    }

    this.token = data.token;
    this.privateToken = data.privatetoken;
    this.username = username;
    this.password = password;
    this.cachedSiteInfo = undefined;

    const siteInfo = await this.getSiteInfo(true);

    if (persist) {
      writePersistedCredentials({
        baseUrl: this.baseUrl,
        token: this.token,
        privateToken: this.privateToken,
        username,
        updatedAt: new Date().toISOString(),
      });
    }

    return {
      token: this.token,
      privateToken: this.privateToken,
      siteInfo,
    };
  }

  /**
   * Sets a Moodle Web Service token directly and validates it via core_webservice_get_site_info.
   */
  public async setToken(
    token: string,
    persist = false
  ): Promise<MoodleSiteInfo> {
    this.token = token.trim();
    this.cachedSiteInfo = undefined;
    const siteInfo = await this.getSiteInfo(true);

    if (persist) {
      writePersistedCredentials({
        baseUrl: this.baseUrl,
        token: this.token,
        username: siteInfo.username,
        updatedAt: new Date().toISOString(),
      });
    }

    return siteInfo;
  }

  /**
   * Exchanges a browser MoodleSession cookie (especially convenient for Microsoft/Google SSO users)
   * into a Moodle Mobile Web Service token (wstoken) by trying:
   * 1. /admin/tool/mobile/launch.php redirect scheme
   * 2. /user/managetoken.php Security Keys table extraction
   */
  public async loginWithCookie(
    rawCookie: string,
    persist = false
  ): Promise<{ token: string; siteInfo: MoodleSiteInfo }> {
    const cookieHeader = normalizeCookieHeader(rawCookie);

    // Attempt 1: /admin/tool/mobile/launch.php
    try {
      const passport = crypto.randomBytes(16).toString('hex');
      const launchUrl = `${this.baseUrl}/admin/tool/mobile/launch.php?service=moodle_mobile_app&passport=${passport}&urlscheme=moodlemobile`;
      const launchRes = await fetch(launchUrl, {
        method: 'GET',
        headers: { Cookie: cookieHeader },
        redirect: 'manual',
      });
      const location = launchRes.headers.get('location') || '';
      const tokenMatch = location.match(/token=([A-Za-z0-9+/=%]+)/);
      if (tokenMatch?.[1]) {
        const decoded = Buffer.from(
          decodeURIComponent(tokenMatch[1]),
          'base64'
        ).toString('utf8');
        const parts = decoded.split(':::');
        if (parts.length >= 2 && /^[a-f0-9]{32}$/i.test(parts[1])) {
          this.token = parts[1];
          this.privateToken = parts[2];
          this.cookie = rawCookie;
          this.cachedSiteInfo = undefined;
          const siteInfo = await this.getSiteInfo(true);
          if (persist) {
            writePersistedCredentials({
              baseUrl: this.baseUrl,
              token: this.token,
              privateToken: this.privateToken,
              cookie: rawCookie,
              username: siteInfo.username,
              updatedAt: new Date().toISOString(),
            });
          }
          return { token: this.token, siteInfo };
        }
      }
    } catch {
      // Fall through to /user/managetoken.php parsing
    }

    // Attempt 2: Parse /user/managetoken.php
    const manageUrl = `${this.baseUrl}/user/managetoken.php`;
    const res = await fetch(manageUrl, {
      method: 'GET',
      headers: { Cookie: cookieHeader },
      redirect: 'follow',
    });

    const html = await res.text();
    if (res.url.includes('/login/index.php') || html.includes('notloggedin')) {
      throw new MoodleApiError(
        'Cookie MoodleSession không hợp lệ hoặc đã hết hạn (bị chuyển hướng về trang đăng nhập).',
        'invalidsession'
      );
    }

    // Find all 32-char hex tokens displayed on /user/managetoken.php
    const candidates = Array.from(
      new Set(html.match(/\b[a-f0-9]{32}\b/gi) ?? [])
    );

    for (const candidate of candidates) {
      try {
        this.token = candidate;
        this.cachedSiteInfo = undefined;
        const siteInfo = await this.getSiteInfo(true);
        this.cookie = rawCookie;
        if (persist) {
          writePersistedCredentials({
            baseUrl: this.baseUrl,
            token: candidate,
            cookie: rawCookie,
            username: siteInfo.username,
            updatedAt: new Date().toISOString(),
          });
        }
        return { token: candidate, siteInfo };
      } catch {
        this.token = undefined;
      }
    }

    throw new MoodleApiError(
      `Đã đăng nhập được vào trang Khóa bảo mật (${manageUrl}) nhưng chưa tìm thấy khóa 32 ký tự cho 'Moodle mobile web service'. Hãy mở ${manageUrl} trên trình duyệt để xem hoặc tạo khóa rồi truyền vào fit_login(token=...).`,
      'tokennotfound'
    );
  }

  public logout(removePersisted = true): boolean {
    this.token = undefined;
    this.privateToken = undefined;
    this.cookie = undefined;
    this.cachedSiteInfo = undefined;
    return removePersisted ? clearPersistedCredentials() : false;
  }

  /**
   * Ensures a valid wstoken is available, attempting configured cookie or username/password if needed.
   */
  public async ensureToken(): Promise<string> {
    if (this.token) return this.token;

    const persisted = readPersistedCredentials();
    if (
      persisted?.token &&
      (!persisted.baseUrl || normalizeBaseUrl(persisted.baseUrl) === this.baseUrl)
    ) {
      this.token = persisted.token;
      return this.token;
    }

    if (this.cookie) {
      const { token } = await this.loginWithCookie(this.cookie, false);
      return token;
    }

    if (this.username && this.password) {
      const { token } = await this.loginWithPassword(
        this.username,
        this.password,
        false
      );
      return token;
    }

    throw new MoodleApiError(
      [
        'Chưa cấu hình thông tin xác thực cho FIT@HCMUS Moodle (https://courses.fit.hcmus.edu.vn).',
        'Bạn có thể xác thực bằng 1 trong 3 cách (qua biến môi trường hoặc gọi tool `fit_login`):',
        '1. [Khuyên dùng - Hỗ trợ cả SSO Microsoft/Google] Mở https://courses.fit.hcmus.edu.vn/user/managetoken.php sau khi đăng nhập trên trình duyệt -> copy khóa "Moodle mobile web service" -> truyền vào `FIT_MOODLE_TOKEN` hoặc gọi `fit_login` với `token`.',
        '2. Tài khoản Moodle trực tiếp: truyền `FIT_MOODLE_USERNAME` + `FIT_MOODLE_PASSWORD` hoặc gọi `fit_login` với `username` & `password`.',
        '3. Cookie trình duyệt: copy giá trị cookie `MoodleSession` -> truyền vào `FIT_MOODLE_COOKIE` hoặc gọi `fit_login` với `cookie`.',
      ].join('\n'),
      'notauthenticated'
    );
  }

  /**
   * Executes a Moodle REST Web Service function against /webservice/rest/server.php.
   */
  public async callWs<T = unknown>(
    wsfunction: string,
    params: Record<string, unknown> = {},
    allowRetry = true
  ): Promise<T> {
    const token = await this.ensureToken();
    const url = `${this.baseUrl}/webservice/rest/server.php`;

    const form = flattenMoodleParams({
      wstoken: token,
      wsfunction,
      moodlewsrestformat: 'json',
      ...params,
    });

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: form.toString(),
    });

    if (!res.ok) {
      throw new MoodleApiError(
        `HTTP ${res.status} khi gọi Moodle Web Service ${wsfunction}`
      );
    }

    const data = (await res.json()) as unknown;

    if (
      data &&
      typeof data === 'object' &&
      !Array.isArray(data) &&
      ('exception' in data || 'errorcode' in data)
    ) {
      const errObj = data as {
        exception?: string;
        errorcode?: string;
        message?: string;
      };

      // Auto-refresh once if token expired and fallback credentials exist
      if (
        allowRetry &&
        errObj.errorcode === 'invalidtoken' &&
        (this.cookie || (this.username && this.password))
      ) {
        this.token = undefined;
        return this.callWs<T>(wsfunction, params, false);
      }

      throw new MoodleApiError(
        `[${wsfunction}] ${errObj.message || 'Lỗi từ Moodle Web Service'} (${errObj.errorcode || 'unknown'})`,
        errObj.errorcode,
        errObj.exception
      );
    }

    return data as T;
  }

  public async getSiteInfo(forceRefresh = false): Promise<MoodleSiteInfo> {
    if (this.cachedSiteInfo && !forceRefresh) {
      return this.cachedSiteInfo;
    }
    const info = await this.callWs<MoodleSiteInfo>(
      'core_webservice_get_site_info'
    );
    this.cachedSiteInfo = info;
    return info;
  }

  /**
   * Rewrites a Moodle pluginfile URL to /webservice/pluginfile.php with token attached,
   * strictly enforcing that the host matches this Moodle server to prevent token leakage.
   */
  public buildAuthenticatedFileUrl(rawFileUrl: string, token: string): URL {
    const target = new URL(rawFileUrl);
    const base = new URL(this.baseUrl);

    if (target.origin !== base.origin) {
      throw new MoodleApiError(
        `Từ chối đính kèm token vào URL ngoài hệ thống FIT@HCMUS (${target.origin} !== ${base.origin}).`,
        'externalurl'
      );
    }

    if (
      target.pathname.includes('/pluginfile.php/') &&
      !target.pathname.includes('/webservice/pluginfile.php/')
    ) {
      target.pathname = target.pathname.replace(
        '/pluginfile.php/',
        '/webservice/pluginfile.php/'
      );
    }

    target.searchParams.set('token', token);
    return target;
  }

  /**
   * Downloads a course resource / slide / lab specification / attachment to disk.
   */
  public async downloadResourceFile(
    fileUrl: string,
    options?: { destDir?: string; filename?: string }
  ): Promise<{
    savedPath: string;
    filename: string;
    sizeBytes: number;
    contentType: string;
  }> {
    const token = await this.ensureToken();
    const authedUrl = this.buildAuthenticatedFileUrl(fileUrl, token);

    const res = await fetch(authedUrl.toString(), {
      method: 'GET',
      redirect: 'follow',
    });

    if (!res.ok || !res.body) {
      throw new MoodleApiError(
        `Không thể tải tệp (HTTP ${res.status}): ${fileUrl}`
      );
    }

    const contentType = res.headers.get('content-type') || 'application/octet-stream';

    // Detect if Moodle returned a JSON error object instead of the binary file
    if (contentType.includes('application/json')) {
      const cloned = res.clone();
      try {
        const json = (await cloned.json()) as {
          error?: string;
          message?: string;
          errorcode?: string;
        };
        if (json.error || json.errorcode) {
          throw new MoodleApiError(
            `Moodle từ chối tải tệp: ${json.error || json.message} (${json.errorcode})`,
            json.errorcode
          );
        }
      } catch (err) {
        if (err instanceof MoodleApiError) throw err;
      }
    }

    // Derive safe filename
    const urlBasename = decodeURIComponent(
      path.posix.basename(authedUrl.pathname)
    );
    const rawName = options?.filename?.trim() || urlBasename || 'downloaded_file';
    const safeFilename = path
      .basename(rawName)
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_');

    const targetDir = path.resolve(options?.destDir || this.downloadDir);
    fs.mkdirSync(targetDir, { recursive: true });

    const savedPath = path.join(targetDir, safeFilename);
    const fileStream = fs.createWriteStream(savedPath);
    await pipeline(Readable.fromWeb(res.body as never), fileStream);

    const stat = fs.statSync(savedPath);
    return {
      savedPath,
      filename: safeFilename,
      sizeBytes: stat.size,
      contentType,
    };
  }

  /**
   * Allocates an unused draft itemid in the current user's draft file area.
   */
  public async getUnusedDraftItemId(): Promise<number> {
    try {
      const res = await this.callWs<{ itemid: number }>(
        'core_files_get_unused_draft_itemid'
      );
      if (typeof res?.itemid === 'number' && res.itemid > 0) {
        return res.itemid;
      }
    } catch {
      // Fallback to 0 (Moodle upload.php allocates a new itemid when itemid=0)
    }
    return 0;
  }

  /**
   * Uploads one or more local files into a single Moodle user draft area (/webservice/upload.php)
   * and returns the shared draft itemid ready for mod_assign_save_submission.
   */
  public async uploadFilesToDraftArea(
    filePaths: string[]
  ): Promise<{
    itemid: number;
    uploaded: Array<MoodleDraftUploadedFile & { sizeBytes: number }>;
  }> {
    if (filePaths.length === 0) {
      throw new MoodleApiError('Danh sách tệp tải lên trống.', 'nofiles');
    }

    // Validate all local files exist before starting network uploads
    const resolvedFiles = filePaths.map((fp) => {
      const absPath = path.resolve(fp);
      if (!fs.existsSync(absPath)) {
        throw new MoodleApiError(
          `Không tìm thấy tệp trên máy tính: ${absPath}`,
          'filenotfound'
        );
      }
      const stat = fs.statSync(absPath);
      if (!stat.isFile()) {
        throw new MoodleApiError(
          `Đường dẫn không phải là tệp hợp lệ: ${absPath}`,
          'notaregularfile'
        );
      }
      return {
        absPath,
        filename: path.basename(absPath),
        sizeBytes: stat.size,
      };
    });

    const token = await this.ensureToken();
    let draftItemId = await this.getUnusedDraftItemId();
    const uploaded: Array<MoodleDraftUploadedFile & { sizeBytes: number }> = [];
    const uploadUrl = `${this.baseUrl}/webservice/upload.php`;

    for (const fileInfo of resolvedFiles) {
      const blob = await fs.openAsBlob(fileInfo.absPath);
      const form = new FormData();
      form.append('token', token);
      form.append('filearea', 'draft');
      form.append('itemid', String(draftItemId));
      form.append('filepath', '/');
      form.append('file_1', blob, fileInfo.filename);

      const res = await fetch(uploadUrl, {
        method: 'POST',
        body: form,
      });

      if (!res.ok) {
        throw new MoodleApiError(
          `HTTP ${res.status} khi tải tệp "${fileInfo.filename}" lên /webservice/upload.php`
        );
      }

      const payload = (await res.json()) as unknown;

      if (
        payload &&
        typeof payload === 'object' &&
        !Array.isArray(payload) &&
        ('error' in payload || 'exception' in payload || 'errorcode' in payload)
      ) {
        const errObj = payload as {
          error?: string;
          message?: string;
          errorcode?: string;
          exception?: string;
        };
        throw new MoodleApiError(
          `Moodle từ chối tệp "${fileInfo.filename}": ${errObj.error || errObj.message || 'Lỗi tải tệp'} (${errObj.errorcode || 'uploaderror'})`,
          errObj.errorcode,
          errObj.exception
        );
      }

      if (!Array.isArray(payload) || payload.length === 0) {
        throw new MoodleApiError(
          `Phản hồi không hợp lệ từ /webservice/upload.php cho tệp "${fileInfo.filename}"`
        );
      }

      const first = payload[0] as MoodleDraftUploadedFile;
      draftItemId = first.itemid;
      uploaded.push({
        ...first,
        sizeBytes: fileInfo.sizeBytes,
      });
    }

    return { itemid: draftItemId, uploaded };
  }
}

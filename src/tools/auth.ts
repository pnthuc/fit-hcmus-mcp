import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { FitMoodleClient } from '../moodle-client.js';
import { runTool } from './helpers.js';

export function registerAuthTools(
  server: McpServer,
  client: FitMoodleClient
): void {
  server.tool(
    'fit_get_public_config',
    'Lấy thông tin cấu hình công khai của hệ thống Moodle FIT@HCMUS (https://courses.fit.hcmus.edu.vn) mà không cần đăng nhập: tên hệ thống, trạng thái bảo trì, Web Services và các nhà cung cấp SSO (Microsoft/Google).',
    {},
    async () =>
      runTool(async () => {
        const cfg = await client.getPublicConfig();
        const idps =
          cfg.identityproviders && cfg.identityproviders.length > 0
            ? cfg.identityproviders
                .map((p) => `- **${p.name}**: ${p.url}`)
                .join('\n')
            : '- Không có';

        return [
          `# Cấu hình hệ thống: ${cfg.sitename}`,
          `- **URL**: ${cfg.httpswwwroot || cfg.wwwroot}`,
          `- **Ngôn ngữ mặc định**: ${cfg.lang || 'vi'}`,
          `- **Bảo trì**: ${cfg.maintenanceenabled ? `Đang bảo trì (${cfg.maintenancemessage})` : 'Hoạt động bình thường'}`,
          `- **Web Services**: ${cfg.enablewebservices ? 'Bật' : 'Tắt'}`,
          `- **Mobile Web Service (moodle_mobile_app)**: ${cfg.enablemobilewebservice ? 'Bật' : 'Tắt'}`,
          `- **Cho phép khách (Guest)**: ${cfg.guestlogin ? 'Có' : 'Không (yêu cầu đăng nhập)'}`,
          `- **Đăng nhập qua Form chuẩn**: ${cfg.showloginform ? 'Có' : 'Không'}`,
          `## Các cổng xác thực SSO của Trường:`,
          idps,
        ].join('\n');
      })
  );

  server.tool(
    'fit_auth_status',
    'Kiểm tra trạng thái đăng nhập hiện tại trên FIT@HCMUS Moodle và hiển thị thông tin tài khoản sinh viên/giảng viên (họ tên, username/MSSV, userid, quyền hạn API).',
    {},
    async () =>
      runTool(async () => {
        const info = await client.getSiteInfo(true);
        return [
          `# Đã xác thực thành công với ${info.sitename}`,
          `- **Họ và tên**: ${info.fullname}`,
          `- **Tài khoản / MSSV**: \`${info.username}\``,
          `- **User ID**: \`${info.userid}\``,
          `- **URL hệ thống**: ${info.siteurl}`,
          `- **Ngôn ngữ**: ${info.lang}`,
          info.release ? `- **Phiên bản Moodle**: ${info.release}` : '',
          `- **Tải tệp (downloadfiles)**: ${info.downloadfiles ? 'Được phép' : 'Không rõ'}`,
          `- **Số hàm Web Service khả dụng**: ${info.functions?.length ?? 0}`,
        ]
          .filter(Boolean)
          .join('\n');
      })
  );

  server.tool(
    'fit_login',
    'Đăng nhập vào FIT@HCMUS Moodle bằng 1 trong 3 phương thức: (1) `token` (Security Key "Moodle mobile web service" lấy tại https://courses.fit.hcmus.edu.vn/user/managetoken.php - khuyên dùng cho cả tài khoản SSO Microsoft/Google), (2) `username` + `password`, hoặc (3) `cookie` (`MoodleSession` từ trình duyệt).',
    {
      token: z
        .string()
        .optional()
        .describe(
          'Khóa bảo mật 32 ký tự (wstoken) của "Moodle mobile web service" lấy tại /user/managetoken.php'
        ),
      username: z
        .string()
        .optional()
        .describe('Tên đăng nhập Moodle (nếu đăng nhập bằng mật khẩu riêng)'),
      password: z
        .string()
        .optional()
        .describe('Mật khẩu Moodle (đi kèm với username)'),
      cookie: z
        .string()
        .optional()
        .describe(
          'Giá trị cookie MoodleSession đang đăng nhập trên trình duyệt để tự động lấy wstoken'
        ),
      persist: z
        .boolean()
        .default(true)
        .describe(
          'Lưu token vào ~/.fit-hcmus-mcp/credentials.json để tự động dùng cho các phiên sau'
        ),
    },
    async ({ token, username, password, cookie, persist }) =>
      runTool(async () => {
        if (token) {
          const info = await client.setToken(token, persist);
          return `Đăng nhập bằng token thành công! Xin chào **${info.fullname}** (\`${info.username}\`, User ID: \`${info.userid}\`).${persist ? ' Đã lưu thông tin xác thực cục bộ.' : ''}`;
        }

        if (cookie) {
          const { siteInfo } = await client.loginWithCookie(cookie, persist);
          return `Đã đổi cookie MoodleSession sang wstoken thành công! Xin chào **${siteInfo.fullname}** (\`${siteInfo.username}\`, User ID: \`${siteInfo.userid}\`).${persist ? ' Đã lưu thông tin xác thực cục bộ.' : ''}`;
        }

        if (username && password) {
          const { siteInfo } = await client.loginWithPassword(
            username,
            password,
            persist
          );
          return `Đăng nhập bằng tài khoản/mật khẩu thành công! Xin chào **${siteInfo.fullname}** (\`${siteInfo.username}\`, User ID: \`${siteInfo.userid}\`).${persist ? ' Đã lưu thông tin xác thực cục bộ.' : ''}`;
        }

        throw new Error(
          'Vui lòng cung cấp `token`, hoặc `cookie` (MoodleSession), hoặc cặp `username` + `password`.'
        );
      })
  );

  server.tool(
    'fit_logout',
    'Đăng xuất khỏi phiên FIT@HCMUS Moodle hiện tại và xóa thông tin xác thực lưu cục bộ.',
    {
      remove_persisted: z
        .boolean()
        .default(true)
        .describe('Xóa luôn tệp ~/.fit-hcmus-mcp/credentials.json nếu có'),
    },
    async ({ remove_persisted }) =>
      runTool(async () => {
        const removedFile = client.logout(remove_persisted);
        return `Đã xóa phiên xác thực trong bộ nhớ.${removedFile ? ' Đã xóa tệp credentials.json cục bộ.' : ''}`;
      })
  );
}

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { formatTimestampVN, htmlToMarkdown } from '../html.js';
import type { FitMoodleClient } from '../moodle-client.js';
import type { MoodleNotification, MoodleQuiz } from '../types.js';
import { runTool } from './helpers.js';

export function registerMiscTools(
  server: McpServer,
  client: FitMoodleClient
): void {
  server.tool(
    'fit_list_quizzes',
    'Liệt kê danh sách các bài kiểm tra trắc nghiệm / bài thi trực tuyến (Quizzes) của một hoặc nhiều môn học trên FIT@HCMUS Moodle, kèm giờ mở đề, giờ đóng đề, thời gian làm bài và lịch sử làm bài.',
    {
      course_ids: z
        .array(z.number().int().positive())
        .optional()
        .describe(
          'Danh sách Course ID (bỏ trống để lấy trên tất cả các môn đã ghi danh)'
        ),
      include_attempts: z
        .boolean()
        .default(false)
        .describe('Lấy thêm lịch sử các lần làm bài (attempts) của bạn cho từng quiz'),
    },
    async ({ course_ids, include_attempts }) =>
      runTool(async () => {
        const res = await client.callWs<{ quizzes: MoodleQuiz[] }>(
          'mod_quiz_get_quizzes_by_courses',
          {
            ...(course_ids && course_ids.length > 0
              ? { courseids: course_ids }
              : {}),
          }
        );

        const quizzes = res.quizzes || [];
        if (quizzes.length === 0) {
          return 'Không có bài kiểm tra (Quiz) nào trong các môn đã chọn.';
        }

        const lines: string[] = [
          `# Danh sách Bài kiểm tra / Trắc nghiệm (${quizzes.length} quiz)`,
          '',
        ];

        for (const q of quizzes) {
          const limitMin =
            q.timelimit > 0
              ? `${Math.round(q.timelimit / 60)} phút`
              : 'Không giới hạn';
          const attemptsAllowed =
            q.attempts > 0 ? `${q.attempts} lần` : 'Không giới hạn';

          lines.push(
            `## [quiz_id: \`${q.id}\` | cmid: \`${q.coursemodule}\`] ${q.name}`
          );
          lines.push(`- **Course ID**: \`${q.course}\``);
          lines.push(
            `- **Link**: ${client.getBaseUrl()}/mod/quiz/view.php?id=${q.coursemodule}`
          );
          lines.push(
            `- **Mở đề**: ${formatTimestampVN(q.timeopen)} | **Đóng đề**: **${formatTimestampVN(q.timeclose, true)}**`
          );
          lines.push(
            `- **Thời gian làm bài**: ${limitMin} | **Số lần làm cho phép**: ${attemptsAllowed}${q.grade !== undefined ? ` | **Thang điểm**: ${q.grade}` : ''}`
          );

          const intro = htmlToMarkdown(q.intro);
          if (intro) {
            lines.push(`- **Mô tả**: ${intro}`);
          }

          if (include_attempts) {
            try {
              const attRes = await client.callWs<{
                attempts: Array<{
                  id: number;
                  attempt: number;
                  state: string;
                  timestart: number;
                  timefinish: number;
                  sumgrades?: number | null;
                }>;
              }>('mod_quiz_get_user_attempts', {
                quizid: q.id,
                status: 'all',
              });
              if (attRes.attempts && attRes.attempts.length > 0) {
                lines.push(`- **Lịch sử làm bài**:`);
                for (const att of attRes.attempts) {
                  lines.push(
                    `  - Lần ${att.attempt} (\`${att.state}\`): bắt đầu ${formatTimestampVN(att.timestart)}${att.timefinish ? `, nộp ${formatTimestampVN(att.timefinish)}` : ''}${att.sumgrades !== undefined && att.sumgrades !== null ? ` | Tổng điểm thô: ${att.sumgrades}` : ''}`
                  );
                }
              }
            } catch {
              // Ignore per-quiz attempt fetch error
            }
          }

          lines.push('');
        }

        return lines.join('\n');
      })
  );

  server.tool(
    'fit_get_notifications',
    'Lấy danh sách các thông báo hệ thống mới nhất trên FIT@HCMUS Moodle (điểm số mới, bài tập mới, thông báo từ giảng viên).',
    {
      limit: z
        .number()
        .int()
        .min(1)
        .max(50)
        .default(15)
        .describe('Số lượng thông báo cần lấy'),
      unread_only: z
        .boolean()
        .default(false)
        .describe('Chỉ lọc thông báo chưa đọc'),
    },
    async ({ limit, unread_only }) =>
      runTool(async () => {
        const siteInfo = await client.getSiteInfo();
        const res = await client.callWs<{
          notifications: MoodleNotification[];
          unreadcount?: number;
        }>('message_popup_get_popup_notifications', {
          useridto: siteInfo.userid,
          limit,
          offset: 0,
        });

        let list = res.notifications || [];
        if (unread_only) {
          list = list.filter((n) => !n.read);
        }

        if (list.length === 0) {
          return unread_only
            ? 'Bạn không có thông báo chưa đọc nào.'
            : 'Chưa có thông báo nào.';
        }

        const lines: string[] = [
          `# Thông báo hệ thống (${list.length} mục${res.unreadcount !== undefined ? ` | Chưa đọc: ${res.unreadcount}` : ''})`,
          '',
        ];

        for (const n of list) {
          const icon = n.read ? '📭' : '📬 **[MỚI]**';
          lines.push(
            `## ${icon} ${n.subject || n.shortenedsubject || `Thông báo #${n.id}`}`
          );
          lines.push(`- **Thời gian**: ${formatTimestampVN(n.timecreated, true)}`);
          if (n.contexturl) {
            lines.push(
              `- **Liên kết**: ${n.contexturlname ? `[${n.contexturlname}](${n.contexturl})` : n.contexturl}`
            );
          }
          const body =
            htmlToMarkdown(n.fullmessagehtml) ||
            htmlToMarkdown(n.smallmessage) ||
            htmlToMarkdown(n.text);
          if (body) {
            lines.push(`- **Nội dung**:\n${body.slice(0, 600)}`);
          }
          lines.push('');
        }

        return lines.join('\n');
      })
  );

  server.tool(
    'fit_call_moodle_ws',
    'Công cụ nâng cao: Gọi trực tiếp bất kỳ hàm Moodle REST Web Service (`wsfunction`) nào được bật trên https://courses.fit.hcmus.edu.vn và trả về JSON nguyên bản.',
    {
      wsfunction: z
        .string()
        .min(3)
        .describe(
          'Tên hàm Moodle Web Service, ví dụ: core_webservice_get_site_info, core_course_get_categories, mod_book_get_books_by_courses'
        ),
      params: z
        .record(z.unknown())
        .default({})
        .describe('Object tham số truyền vào hàm Moodle Web Service'),
    },
    async ({ wsfunction, params }) =>
      runTool(async () => {
        const result = await client.callWs(wsfunction, params);
        return JSON.stringify(result, null, 2);
      })
  );
}

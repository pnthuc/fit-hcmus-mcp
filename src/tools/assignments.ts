import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { formatBytes, formatTimestampVN, htmlToMarkdown } from '../html.js';
import type { FitMoodleClient } from '../moodle-client.js';
import type {
  MoodleAssignment,
  MoodleAssignmentCourse,
  MoodleSubmissionStatus,
} from '../types.js';
import { runTool } from './helpers.js';

interface FlattenedAssignment {
  courseId: number;
  courseName: string;
  courseShortname: string;
  assignment: MoodleAssignment;
}

export function registerAssignmentTools(
  server: McpServer,
  client: FitMoodleClient
): void {
  server.tool(
    'fit_list_assignments',
    'Lấy danh sách bài tập/đồ án (Assignments) của một hoặc tất cả các môn học trên FIT@HCMUS Moodle, kèm hạn nộp (GMT+7 + đếm ngược), đề bài chi tiết và tệp đính kèm.',
    {
      course_ids: z
        .array(z.number().int().positive())
        .optional()
        .describe(
          'Danh sách Course ID cần lấy bài tập (bỏ trống để lấy trên TẤT CẢ các môn đã ghi danh)'
        ),
      status_filter: z
        .enum(['upcoming', 'overdue', 'all'])
        .default('all')
        .describe(
          'Bộ lọc hạn nộp: upcoming (chưa hết hạn), overdue (đã quá hạn), all (tất cả)'
        ),
      include_intro: z
        .boolean()
        .default(true)
        .describe('Hiển thị nội dung yêu cầu đề bài (intro)'),
    },
    async ({ course_ids, status_filter, include_intro }) =>
      runTool(async () => {
        const res = await client.callWs<{
          courses: MoodleAssignmentCourse[];
        }>('mod_assign_get_assignments', {
          ...(course_ids && course_ids.length > 0
            ? { courseids: course_ids }
            : {}),
        });

        const nowSec = Math.floor(Date.now() / 1000);
        const items: FlattenedAssignment[] = [];

        for (const course of res.courses || []) {
          for (const assign of course.assignments || []) {
            if (status_filter === 'upcoming') {
              if (assign.duedate > 0 && assign.duedate < nowSec) continue;
            } else if (status_filter === 'overdue') {
              if (!assign.duedate || assign.duedate >= nowSec) continue;
            }
            items.push({
              courseId: course.id,
              courseName: course.fullname,
              courseShortname: course.shortname,
              assignment: assign,
            });
          }
        }

        // Sort: upcoming / positive duedates ascending first, 0 (no due date) at the end
        items.sort((a, b) => {
          const da = a.assignment.duedate || Number.MAX_SAFE_INTEGER;
          const db = b.assignment.duedate || Number.MAX_SAFE_INTEGER;
          return da - db;
        });

        if (items.length === 0) {
          return `Không có bài tập nào khớp với bộ lọc \`${status_filter}\`.`;
        }

        const lines: string[] = [
          `# Danh sách Bài tập / Đồ án (${items.length} mục - lọc: \`${status_filter}\`)`,
          '',
        ];

        for (const { courseId, courseName, assignment: a } of items) {
          lines.push(
            `## [assign_id: \`${a.id}\` | cmid: \`${a.cmid}\`] ${a.name}`
          );
          lines.push(
            `- **Môn học**: ${courseName} (Course ID: \`${courseId}\`)`
          );
          lines.push(
            `- **Link nộp bài**: ${client.getBaseUrl()}/mod/assign/view.php?id=${a.cmid}`
          );
          if (a.allowsubmissionsfromdate > 0) {
            lines.push(
              `- **Mở nộp từ**: ${formatTimestampVN(a.allowsubmissionsfromdate)}`
            );
          }
          lines.push(
            `- **Hạn chót (Due date)**: **${formatTimestampVN(a.duedate, true)}**`
          );
          if (a.cutoffdate > 0) {
            lines.push(
              `- **Khóa sổ (Cut-off date)**: ${formatTimestampVN(a.cutoffdate, true)}`
            );
          }

          const attachments = [
            ...(a.introattachments || []),
            ...(a.introfiles || []),
          ];
          if (attachments.length > 0) {
            lines.push(`- **Tệp đính kèm đề bài**:`);
            for (const f of attachments) {
              lines.push(
                `  - 📄 **${f.filename}** (${formatBytes(f.filesize)}) -> \`${f.fileurl}\``
              );
            }
          }

          if (include_intro && a.intro) {
            const introMd = htmlToMarkdown(a.intro);
            if (introMd) {
              lines.push(`- **Nội dung yêu cầu**:\n\n${introMd}`);
            }
          }
          lines.push('');
        }

        return lines.join('\n');
      })
  );

  server.tool(
    'fit_get_assignment_status',
    'Kiểm tra trạng thái nộp bài và chấm điểm chi tiết của một bài tập cụ thể (`assign_id`, lấy từ `fit_list_assignments` hoặc `instance` trong `fit_get_course_contents`).',
    {
      assign_id: z
        .number()
        .int()
        .positive()
        .describe('Assignment instance ID (`assign_id`, KHÔNG phải cmid)'),
    },
    async ({ assign_id }) =>
      runTool(async () => {
        const status = await client.callWs<MoodleSubmissionStatus>(
          'mod_assign_get_submission_status',
          { assignid: assign_id }
        );

        const attempt = status.lastattempt;
        const sub = attempt?.submission;

        const statusMap: Record<string, string> = {
          submitted: '✅ Đã nộp (Submitted for grading)',
          draft: '📝 Bản nháp (Draft - chưa bấm nộp chính thức)',
          new: '⏳ Chưa nộp bài (No attempt)',
        };

        const lines: string[] = [
          `# Trạng thái bài tập (assign_id: \`${assign_id}\`)`,
          `- **Trạng thái nộp**: ${sub?.status ? statusMap[sub.status] || sub.status : 'Chưa có dữ liệu'}`,
          `- **Trạng thái chấm điểm**: \`${attempt?.gradingstatus || 'notgraded'}\` (${attempt?.graded ? 'Đã chấm' : 'Chưa chấm'})`,
          `- **Cho phép sửa bài**: ${attempt?.canedit ? 'Có' : 'Không'}${attempt?.locked ? ' (Đã khóa)' : ''}`,
        ];

        if (attempt?.extensionduedate) {
          lines.push(
            `- **Gia hạn riêng đến**: ${formatTimestampVN(attempt.extensionduedate, true)}`
          );
        }

        if (sub?.timemodified && sub.status !== 'new') {
          lines.push(
            `- **Cập nhật bài nộp lúc**: ${formatTimestampVN(sub.timemodified)}`
          );
        }

        if (sub?.plugins) {
          for (const plugin of sub.plugins) {
            if (plugin.fileareas) {
              for (const area of plugin.fileareas) {
                if (area.files && area.files.length > 0) {
                  lines.push(`## Tệp đã tải lên (${plugin.name}):`);
                  for (const f of area.files) {
                    lines.push(
                      `- 📄 **${f.filename}** (${formatBytes(f.filesize)}, nộp lúc ${formatTimestampVN(f.timemodified)}) -> \`${f.fileurl}\``
                    );
                  }
                }
              }
            }
            if (plugin.editorfields) {
              for (const field of plugin.editorfields) {
                const textMd = htmlToMarkdown(field.text);
                if (textMd) {
                  lines.push(
                    `## Văn bản nộp trực tuyến (${field.name}):`,
                    textMd
                  );
                }
              }
            }
          }
        }

        if (status.feedback) {
          const fb = status.feedback;
          lines.push(`## Kết quả & Phản hồi từ Giảng viên / Trợ giảng:`);
          if (fb.gradefordisplay) {
            lines.push(
              `- **Điểm số**: **${htmlToMarkdown(fb.gradefordisplay)}**`
            );
          }
          if (fb.gradeddate) {
            lines.push(`- **Ngày chấm**: ${formatTimestampVN(fb.gradeddate)}`);
          }
          if (fb.plugins) {
            for (const p of fb.plugins) {
              for (const ef of p.editorfields || []) {
                const commentMd = htmlToMarkdown(ef.text);
                if (commentMd) {
                  lines.push(`- **Nhận xét**:\n${commentMd}`);
                }
              }
              for (const area of p.fileareas || []) {
                for (const f of area.files || []) {
                  lines.push(
                    `- **Tệp phản hồi**: **${f.filename}** -> \`${f.fileurl}\``
                  );
                }
              }
            }
          }
        }

        return lines.join('\n');
      })
  );
}

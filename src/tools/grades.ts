import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { formatTimestampVN, htmlToMarkdown } from '../html.js';
import type { FitMoodleClient } from '../moodle-client.js';
import type { MoodleGradeItem } from '../types.js';
import { fetchUserCourses } from './courses.js';
import { runTool } from './helpers.js';

export function registerGradeTools(
  server: McpServer,
  client: FitMoodleClient
): void {
  server.tool(
    'fit_get_grades_overview',
    'Xem bảng tổng hợp điểm tổng kết của tất cả các môn học trên FIT@HCMUS Moodle.',
    {},
    async () =>
      runTool(async () => {
        const [overviewRes, courses] = await Promise.all([
          client.callWs<{
            grades: Array<{
              courseid: number;
              grade: string;
              rawgrade?: string | null;
              rank?: number;
            }>;
          }>('gradereport_overview_get_course_grades'),
          fetchUserCourses(client, 'all'),
        ]);

        const courseMap = new Map(courses.map((c) => [c.id, c]));
        const grades = overviewRes.grades || [];

        if (grades.length === 0) {
          return 'Chưa có dữ liệu điểm tổng quan môn học nào.';
        }

        const lines: string[] = [
          `# Tổng quan điểm các môn học (${grades.length} môn)`,
          '',
        ];

        for (const g of grades) {
          const course = courseMap.get(g.courseid);
          const title = course
            ? `${course.fullname} (\`${course.shortname}\`)`
            : `Course ID ${g.courseid}`;
          const cleanGrade = htmlToMarkdown(g.grade) || '-';
          const rankInfo = g.rank ? ` | Hạng: ${g.rank}` : '';
          lines.push(
            `- **[ID: \`${g.courseid}\`] ${title}**: **${cleanGrade}**${rankInfo}`
          );
        }

        return lines.join('\n');
      })
  );

  server.tool(
    'fit_get_course_grades',
    'Xem bảng điểm chi tiết từng hạng mục (Lab, Bài tập, Quiz, Giữa kỳ, Đồ án, Cuối kỳ) và nhận xét của giảng viên trong một môn học cụ thể (`course_id`).',
    {
      course_id: z
        .number()
        .int()
        .positive()
        .describe('Course ID của môn học cần xem điểm'),
    },
    async ({ course_id }) =>
      runTool(async () => {
        const siteInfo = await client.getSiteInfo();
        const res = await client.callWs<{
          usergrades: Array<{
            courseid: number;
            userfullname?: string;
            gradeitems: MoodleGradeItem[];
          }>;
        }>('gradereport_user_get_grade_items', {
          courseid: course_id,
          userid: siteInfo.userid,
        });

        const userGrade = res.usergrades?.[0];
        const items = userGrade?.gradeitems || [];

        if (items.length === 0) {
          return `Chưa có cột điểm nào được công bố trong môn học ID \`${course_id}\`.`;
        }

        const lines: string[] = [
          `# Bảng điểm chi tiết môn học (Course ID: \`${course_id}\`)`,
          `- **Sinh viên**: ${userGrade?.userfullname || siteInfo.fullname}`,
          '',
        ];

        for (const item of items) {
          const isTotal = item.itemtype === 'course';
          const label = isTotal
            ? '🏆 **TỔNG KẾT MÔN HỌC**'
            : `**${item.itemname || `Mục ${item.id}`}**${item.itemmodule ? ` [${item.itemmodule.toUpperCase()}]` : ''}`;

          const score = htmlToMarkdown(item.gradeformatted) || '-';
          const range =
            item.grademin !== undefined && item.grademax !== undefined
              ? ` (Thang: ${item.grademin}–${item.grademax})`
              : '';
          const pct = item.percentageformatted
            ? ` | Tỉ lệ: ${htmlToMarkdown(item.percentageformatted)}`
            : '';
          const gradedAt = item.gradedategraded
            ? ` | Ngày chấm: ${formatTimestampVN(item.gradedategraded)}`
            : '';

          lines.push(`- ${label}: **${score}**${range}${pct}${gradedAt}`);

          const feedback = htmlToMarkdown(item.feedback);
          if (feedback) {
            lines.push(`  - 💬 Nhận xét: ${feedback}`);
          }
        }

        return lines.join('\n');
      })
  );
}

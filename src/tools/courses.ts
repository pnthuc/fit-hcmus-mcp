import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { formatBytes, formatTimestampVN, htmlToMarkdown } from '../html.js';
import type { FitMoodleClient } from '../moodle-client.js';
import type { MoodleCourse, MoodleCourseSection } from '../types.js';
import { runTool } from './helpers.js';

export async function fetchUserCourses(
  client: FitMoodleClient,
  classification:
    | 'all'
    | 'inprogress'
    | 'future'
    | 'past'
    | 'favourites'
    | 'hidden' = 'all'
): Promise<MoodleCourse[]> {
  if (classification !== 'all') {
    try {
      const res = await client.callWs<{ courses: MoodleCourse[] }>(
        'core_course_get_enrolled_courses_by_timeline_classification',
        { classification }
      );
      if (Array.isArray(res?.courses)) {
        return res.courses;
      }
    } catch {
      // Fallback to core_enrol_get_users_courses below
    }
  }

  const siteInfo = await client.getSiteInfo();
  const courses = await client.callWs<MoodleCourse[]>(
    'core_enrol_get_users_courses',
    {
      userid: siteInfo.userid,
      returnusercount: false,
    }
  );
  return Array.isArray(courses) ? courses : [];
}

export function registerCourseTools(
  server: McpServer,
  client: FitMoodleClient
): void {
  server.tool(
    'fit_list_courses',
    'Liệt kê danh sách các môn học đã ghi danh của người dùng trên FIT@HCMUS Moodle. Có thể lọc theo học kỳ đang học (`inprogress`), đã qua (`past`), yêu thích (`favourites`) hoặc tìm theo tên/mã môn.',
    {
      classification: z
        .enum(['all', 'inprogress', 'future', 'past', 'favourites', 'hidden'])
        .default('all')
        .describe(
          'Phân loại thời gian môn học: inprogress (đang học), past (đã kết thúc), future (sắp mở), favourites (đánh dấu sao), all (tất cả)'
        ),
      query: z
        .string()
        .optional()
        .describe('Từ khóa lọc theo tên môn học hoặc mã lớp/môn (tùy chọn)'),
    },
    async ({ classification, query }) =>
      runTool(async () => {
        let courses = await fetchUserCourses(client, classification);

        if (query?.trim()) {
          const q = query.trim().toLowerCase();
          courses = courses.filter(
            (c) =>
              c.fullname.toLowerCase().includes(q) ||
              c.shortname.toLowerCase().includes(q) ||
              (c.coursecategory || '').toLowerCase().includes(q)
          );
        }

        // Sort by most recently accessed, then by startdate descending
        courses.sort(
          (a, b) =>
            (b.lastaccess || 0) - (a.lastaccess || 0) ||
            (b.startdate || 0) - (a.startdate || 0)
        );

        if (courses.length === 0) {
          return `Không tìm thấy môn học nào khớp với bộ lọc (classification=${classification}${query ? `, query="${query}"` : ''}).`;
        }

        const lines: string[] = [
          `# Danh sách môn học (${courses.length} môn - phân loại: \`${classification}\`)`,
          '',
        ];

        for (const c of courses) {
          const fav = c.isfavourite ? ' ⭐' : '';
          const cat = c.coursecategory ? ` | Danh mục: ${c.coursecategory}` : '';
          const prog =
            c.progress !== undefined && c.progress !== null
              ? ` | Tiến độ: ${Math.round(c.progress)}%`
              : '';
          const lastAcc = c.lastaccess
            ? ` | Truy cập cuối: ${formatTimestampVN(c.lastaccess)}`
            : '';

          lines.push(
            `- **[ID: \`${c.id}\`] ${c.fullname}** (\`${c.shortname}\`)${fav}`
          );
          lines.push(
            `  - Link: ${client.getBaseUrl()}/course/view.php?id=${c.id}${cat}${prog}${lastAcc}`
          );
        }

        return lines.join('\n');
      })
  );

  server.tool(
    'fit_search_courses',
    'Tìm kiếm môn học trên toàn hệ thống FIT@HCMUS Moodle theo từ khóa (tên môn, mã học phần, tên giảng viên).',
    {
      query: z.string().min(1).describe('Từ khóa tìm kiếm môn học'),
      page: z.number().int().min(0).default(0).describe('Trang kết quả (từ 0)'),
      per_page: z
        .number()
        .int()
        .min(1)
        .max(50)
        .default(20)
        .describe('Số lượng kết quả mỗi trang'),
    },
    async ({ query, page, per_page }) =>
      runTool(async () => {
        const res = await client.callWs<{
          total: number;
          courses: Array<{
            id: number;
            fullname: string;
            shortname: string;
            categoryname?: string;
            summary?: string;
            contacts?: Array<{ fullname: string }>;
          }>;
        }>('core_course_search_courses', {
          criterianame: 'search',
          criteriavalue: query,
          page,
          perpage: per_page,
        });

        if (!res.courses || res.courses.length === 0) {
          return `Không tìm thấy môn học nào cho từ khóa "${query}".`;
        }

        const lines: string[] = [
          `# Kết quả tìm kiếm "${query}" (${res.courses.length}/${res.total} môn)`,
          '',
        ];

        for (const c of res.courses) {
          const teachers =
            c.contacts && c.contacts.length > 0
              ? c.contacts.map((t) => t.fullname).join(', ')
              : 'Chưa cập nhật';
          const summary = htmlToMarkdown(c.summary);
          lines.push(
            `## [ID: \`${c.id}\`] ${c.fullname} (\`${c.shortname}\`)`,
            `- **Danh mục**: ${c.categoryname || 'N/A'}`,
            `- **Giảng viên**: ${teachers}`,
            `- **Link**: ${client.getBaseUrl()}/course/view.php?id=${c.id}`,
            summary ? `- **Mô tả**: ${summary.slice(0, 300)}` : '',
            ''
          );
        }

        return lines.filter((l, i, arr) => !(l === '' && arr[i - 1] === '')).join('\n');
      })
  );

  server.tool(
    'fit_get_course_contents',
    'Xem chi tiết toàn bộ nội dung một môn học (`course_id`): các tuần/chủ đề, slide bài giảng, tài liệu đính kèm (kèm `fileurl` để tải về), bài tập, quiz và diễn đàn.',
    {
      course_id: z
        .number()
        .int()
        .positive()
        .describe('Course ID của môn học (lấy từ fit_list_courses)'),
      section_number: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe('Chỉ lấy 1 tuần/chương cụ thể (tùy chọn, ví dụ 0 là phần Chung)'),
      modname_filter: z
        .string()
        .optional()
        .describe(
          'Chỉ lọc một loại hoạt động: resource (tệp), folder (thư mục), assign (bài tập), quiz (trắc nghiệm), forum (diễn đàn), url, page'
        ),
    },
    async ({ course_id, section_number, modname_filter }) =>
      runTool(async () => {
        const options: Array<{ name: string; value: string }> = [];
        if (section_number !== undefined) {
          options.push({
            name: 'sectionnumber',
            value: String(section_number),
          });
        }
        if (modname_filter?.trim()) {
          options.push({
            name: 'modname',
            value: modname_filter.trim().toLowerCase(),
          });
        }

        const sections = await client.callWs<MoodleCourseSection[]>(
          'core_course_get_contents',
          {
            courseid: course_id,
            ...(options.length > 0 ? { options } : {}),
          }
        );

        if (!Array.isArray(sections) || sections.length === 0) {
          return `Không có nội dung nào trong môn học ID \`${course_id}\`.`;
        }

        const lines: string[] = [
          `# Nội dung môn học (Course ID: \`${course_id}\`)`,
          `Link môn học: ${client.getBaseUrl()}/course/view.php?id=${course_id}`,
          '',
        ];

        for (const sec of sections) {
          if (sec.uservisible === false) continue;
          const secTitle = sec.name?.trim() || `Phần ${sec.section ?? sec.id}`;
          lines.push(`## ${secTitle}`);

          const secSummary = htmlToMarkdown(sec.summary);
          if (secSummary) {
            lines.push(secSummary, '');
          }

          if (!sec.modules || sec.modules.length === 0) {
            lines.push('_(Chưa có hoạt động/tài liệu)_', '');
            continue;
          }

          for (const mod of sec.modules) {
            if (mod.uservisible === false) continue;
            const instInfo = mod.instance ? `, instance=\`${mod.instance}\`` : '';
            lines.push(
              `- **[${mod.modname.toUpperCase()}] ${mod.name}** (cmid=\`${mod.id}\`${instInfo})`
            );
            if (mod.url) {
              lines.push(`  - Link web: ${mod.url}`);
            }

            if (mod.dates && mod.dates.length > 0) {
              for (const d of mod.dates) {
                lines.push(
                  `  - ${d.label}: ${formatTimestampVN(d.timestamp, true)}`
                );
              }
            }

            const desc = htmlToMarkdown(mod.description);
            if (desc) {
              const indented = desc
                .split('\n')
                .map((l) => `    ${l}`)
                .join('\n');
              lines.push(`  - Mô tả:\n${indented}`);
            }

            if (mod.contents && mod.contents.length > 0) {
              for (const item of mod.contents) {
                if (item.type === 'file' && item.fileurl) {
                  lines.push(
                    `  - 📄 Tệp: **${item.filename}** (${formatBytes(item.filesize)}${item.timemodified ? `, cập nhật ${formatTimestampVN(item.timemodified)}` : ''})`
                  );
                  lines.push(`    - \`fileurl\`: ${item.fileurl}`);
                } else if (item.type === 'url' && item.fileurl) {
                  lines.push(`  - 🔗 Liên kết ngoài: ${item.fileurl}`);
                }
              }
            }
          }
          lines.push('');
        }

        return lines.join('\n');
      })
  );

  server.tool(
    'fit_download_file',
    'Tải tệp bài giảng, slide PDF, đề Lab/Đồ án hoặc tệp đính kèm từ FIT@HCMUS Moodle về máy tính (tự động gắn token xác thực). Dùng `file_url` lấy từ `fit_get_course_contents`, `fit_list_assignments` hoặc `fit_get_discussion_posts`.',
    {
      file_url: z
        .string()
        .url()
        .describe(
          'URL tệp trên courses.fit.hcmus.edu.vn (pluginfile.php hoặc webservice/pluginfile.php)'
        ),
      dest_dir: z
        .string()
        .optional()
        .describe('Thư mục lưu tệp trên máy (bỏ trống sẽ dùng thư mục downloads mặc định)'),
      filename: z
        .string()
        .optional()
        .describe('Tên tệp lưu tùy chọn (bỏ trống sẽ giữ nguyên tên gốc trên Moodle)'),
    },
    async ({ file_url, dest_dir, filename }) =>
      runTool(async () => {
        const result = await client.downloadResourceFile(file_url, {
          destDir: dest_dir,
          filename,
        });

        return [
          `# Tải tệp thành công`,
          `- **Tên tệp**: \`${result.filename}\``,
          `- **Đường dẫn lưu**: \`${result.savedPath}\``,
          `- **Dung lượng**: ${formatBytes(result.sizeBytes)}`,
          `- **Loại tệp (MIME)**: \`${result.contentType}\``,
        ].join('\n');
      })
  );
}

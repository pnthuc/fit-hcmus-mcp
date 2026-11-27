import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { formatBytes, formatTimestampVN, htmlToMarkdown } from '../html.js';
import type { FitMoodleClient } from '../moodle-client.js';
import type {
  MoodleForum,
  MoodleForumDiscussion,
  MoodleForumPost,
} from '../types.js';
import { runTool } from './helpers.js';

export function registerForumTools(
  server: McpServer,
  client: FitMoodleClient
): void {
  server.tool(
    'fit_list_forums',
    'Liệt kê danh sách các diễn đàn (bao gồm diễn đàn Thông báo của giảng viên và diễn đàn hỏi đáp môn học) trong một hoặc tất cả các môn học.',
    {
      course_ids: z
        .array(z.number().int().positive())
        .optional()
        .describe(
          'Danh sách Course ID cần lấy diễn đàn (bỏ trống để lấy trên tất cả các môn đã ghi danh)'
        ),
    },
    async ({ course_ids }) =>
      runTool(async () => {
        const forums = await client.callWs<MoodleForum[]>(
          'mod_forum_get_forums_by_courses',
          {
            ...(course_ids && course_ids.length > 0
              ? { courseids: course_ids }
              : {}),
          }
        );

        if (!Array.isArray(forums) || forums.length === 0) {
          return 'Không tìm thấy diễn đàn nào.';
        }

        const lines: string[] = [
          `# Danh sách Diễn đàn & Kênh Thông báo (${forums.length} mục)`,
          '',
        ];

        for (const f of forums) {
          const badge = f.type === 'news' ? '📢 [THÔNG BÁO]' : '💬 [THẢO LUẬN]';
          const count =
            f.numdiscussions !== undefined
              ? ` | Số chủ đề: ${f.numdiscussions}`
              : '';
          lines.push(
            `- **${badge} ${f.name}** (forum_id=\`${f.id}\`, course_id=\`${f.course}\`, cmid=\`${f.cmid}\`${count})`
          );
          const intro = htmlToMarkdown(f.intro);
          if (intro) {
            lines.push(`  - Mô tả: ${intro.slice(0, 200)}`);
          }
        }

        return lines.join('\n');
      })
  );

  server.tool(
    'fit_list_forum_discussions',
    'Liệt kê các bài thông báo / chủ đề thảo luận mới nhất trong một diễn đàn (`forum_id` lấy từ `fit_list_forums` hoặc `instance` của module forum).',
    {
      forum_id: z
        .number()
        .int()
        .positive()
        .describe('Forum instance ID (`forum_id`)'),
      page: z.number().int().min(0).default(0).describe('Trang kết quả (từ 0)'),
      per_page: z
        .number()
        .int()
        .min(1)
        .max(50)
        .default(15)
        .describe('Số chủ đề mỗi trang'),
    },
    async ({ forum_id, page, per_page }) =>
      runTool(async () => {
        const res = await client.callWs<{
          discussions: MoodleForumDiscussion[];
        }>('mod_forum_get_forum_discussions', {
          forumid: forum_id,
          page,
          perpage: per_page,
        });

        const discussions = res.discussions || [];
        if (discussions.length === 0) {
          return `Chưa có bài đăng nào trong diễn đàn \`${forum_id}\`.`;
        }

        const lines: string[] = [
          `# Danh sách Chủ đề / Thông báo trong Forum \`${forum_id}\` (${discussions.length} bài)`,
          '',
        ];

        for (const d of discussions) {
          const discId = d.discussion || d.id;
          const pin = d.pinned ? '📌 ' : '';
          lines.push(
            `## ${pin}[discussion_id: \`${discId}\`] ${d.name || d.subject}`
          );
          lines.push(
            `- **Người đăng**: ${d.userfullname} | **Đăng lúc**: ${formatTimestampVN(d.created)} | **Cập nhật**: ${formatTimestampVN(d.timemodified)} | **Phản hồi**: ${d.numreplies}`
          );
          lines.push(
            `- **Link web**: ${client.getBaseUrl()}/mod/forum/discuss.php?d=${discId}`
          );

          const snippet = htmlToMarkdown(d.message);
          if (snippet) {
            lines.push(
              `- **Tóm tắt nội dung**:\n${snippet.length > 500 ? `${snippet.slice(0, 500)}…` : snippet}`
            );
          }

          if (d.attachments && d.attachments.length > 0) {
            for (const att of d.attachments) {
              lines.push(
                `- 📎 Đính kèm: **${att.filename}** (${formatBytes(att.filesize)}) -> \`${att.fileurl}\``
              );
            }
          }
          lines.push('');
        }

        return lines.join('\n');
      })
  );

  server.tool(
    'fit_get_discussion_posts',
    'Đọc toàn bộ nội dung bài thông báo gốc và tất cả các bình luận phản hồi trong một chủ đề diễn đàn (`discussion_id`).',
    {
      discussion_id: z
        .number()
        .int()
        .positive()
        .describe('Discussion ID (lấy từ fit_list_forum_discussions)'),
    },
    async ({ discussion_id }) =>
      runTool(async () => {
        const res = await client.callWs<{ posts: MoodleForumPost[] }>(
          'mod_forum_get_discussion_posts',
          { discussionid: discussion_id }
        );

        const posts = (res.posts || []).slice().sort((a, b) => a.timecreated - b.timecreated);
        if (posts.length === 0) {
          return `Không tìm thấy bài viết nào trong chủ đề \`${discussion_id}\`.`;
        }

        const lines: string[] = [
          `# Chi tiết Chủ đề Thảo luận / Thông báo (discussion_id: \`${discussion_id}\` - ${posts.length} bài viết)`,
          `Link: ${client.getBaseUrl()}/mod/forum/discuss.php?d=${discussion_id}`,
          '',
        ];

        for (const p of posts) {
          const author = p.author?.fullname || p.userfullname || 'Người dùng';
          const roleTag = p.hasparent ? '↳ Phản hồi' : '📝 Bài gốc';
          lines.push(
            `## ${roleTag}: ${p.subject} (post_id: \`${p.id}\`)`,
            `- **Tác giả**: **${author}** | **Thời gian**: ${formatTimestampVN(p.timecreated)}`,
            '',
            htmlToMarkdown(p.message) || '_(Trống)_',
            ''
          );

          if (p.attachments && p.attachments.length > 0) {
            lines.push(`**Tệp đính kèm:**`);
            for (const att of p.attachments) {
              lines.push(
                `- 📎 **${att.filename}** (${formatBytes(att.filesize)}) -> \`${att.fileurl}\``
              );
            }
            lines.push('');
          }
        }

        return lines.join('\n');
      })
  );
}
